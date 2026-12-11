import { RoomStability } from './core/RoomStability';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TemporalSplatMap } from './core/TemporalSplatMap';
import { depthToDistance, projectFrame } from './core/projection';
import { sampleDemo } from './core/demo';
import { SplatScene } from './scene/SplatScene';
import { SoftwareSplatScene } from './scene/SoftwareSplatScene';
import { clamp01, DEPTH_PREVIEW_COLORS } from './scene/visualization';
import type { CameraCalibration, CaptureSettings, DepthFrame, FadeSettings, SplatSample, TrackState } from './core/types';
import { VisionPipeline } from './vision/VisionPipeline';

export type Source = 'demo' | 'webcam';
export type CapturePhase = 'off' | 'requesting' | 'loading' | 'running' | 'error';
export interface CaptureStatus { phase: CapturePhase; message: string; progress?: number; backend?: string; deviceId?: string; }
export interface Metrics { splats: number; renderFps: number; inferenceMs: number; captureFps: number; track?: TrackState; }
const nowSeconds = () => performance.now() / 1000;

interface CaptureOptions {
  initialSource: Source;
  refreshDevices: () => Promise<void>;
  getCalibration?: () => CameraCalibration | undefined;
  onFrame?: (frame: DepthFrame) => void;
}

export function useCapture(fade: FadeSettings, capture: CaptureSettings, { initialSource, refreshDevices, getCalibration, onFrame }: CaptureOptions) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SplatScene | SoftwareSplatScene | null>(null);
  const [splatMap] = useState(() => new TemporalSplatMap({ capacity: 70000, voxelSize: 0.035 }));
  const mapRef = useRef(splatMap);
  const room = useRef(new Map<string, RoomStability>());
  const latestFrame = useRef<DepthFrame | undefined>(undefined);
  const pipelineRef = useRef<VisionPipeline | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const renderDirty = useRef(true);
  const settingsRef = useRef({ fade, capture, getCalibration, onFrame });
  settingsRef.current = { fade, capture, getCalibration, onFrame };
  const sourceRef = useRef(initialSource);
  const pausedRef = useRef(false);
  const trackRef = useRef<TrackState | undefined>(undefined);
  const cameraTracks = useRef(new Map<string, TrackState>());
  const counters = useRef({ inferenceMs: 0, captureFps: 0, previousFrame: 0 });
  const [source, setSourceState] = useState(initialSource);
  const [paused, setPausedState] = useState(false);
  const [status, setStatus] = useState<CaptureStatus>({ phase: 'off', message: 'Waiting for webcam' });
  const [sceneError, setSceneError] = useState('');
  const [rendererMode, setRendererMode] = useState<'gpu' | 'software'>('gpu');
  const [metrics, setMetrics] = useState<Metrics>({ splats: 0, renderFps: 0, inferenceMs: 0, captureFps: 0 });
  const requesting = status.phase === 'requesting';
  const loading = requesting || status.phase === 'loading';
  const live = status.phase === 'running';
  const activity = { cameraActive: loading || live, live, loading, requesting };

  const clearScene = useCallback(() => {
    room.current.clear();
    cameraTracks.current.clear();
    mapRef.current.clear(); renderDirty.current = true; trackRef.current = undefined; sceneRef.current?.setTrack(undefined); sceneRef.current?.clearTrail();
    setMetrics(previous => ({ ...previous, splats: 0, inferenceMs: 0, captureFps: 0, track: undefined }));
  }, []);

  const releaseCamera = useCallback(() => {
    generation.current += 1;
    latestFrame.current = undefined;
    void pipelineRef.current?.dispose();
    pipelineRef.current = null;
    if (streamRef.current) for (const track of streamRef.current.getTracks()) { track.onended = null; track.stop(); }
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    counters.current = { inferenceMs: 0, captureFps: 0, previousFrame: 0 };
  }, []);

  const stopCamera = useCallback(() => {
    releaseCamera(); setStatus({ phase: 'off', message: 'Camera is off' });
    trackRef.current = undefined; sceneRef.current?.setTrack(undefined);
  }, [releaseCamera]);

  const setSource = useCallback((next: Source) => {
    if (next === sourceRef.current) return;
    stopCamera(); clearScene(); sourceRef.current = next; setSourceState(next); pausedRef.current = false; setPausedState(false);
  }, [stopCamera, clearScene]);

  const setPaused = useCallback((next: boolean) => {
    pausedRef.current = next; setPausedState(next); pipelineRef.current?.setPaused(next);
  }, []);

  const ingestFrame = useCallback((frame: DepthFrame, camera?: CameraCalibration) => {
    if (pausedRef.current || sourceRef.current !== 'webcam') return;
    const id = camera?.id ?? 'cam-1';
    let stability = room.current.get(id);
    if (!stability) {
      stability = new RoomStability();
      room.current.set(id, stability);
    }
    const { samples, track } = projectFrame(frame, settingsRef.current.capture, camera, stability.classify(frame));
    mapRef.current.ingest(samples, frame.timestamp);
    renderDirty.current = true;
    if (track) cameraTracks.current.set(id, track);
    else cameraTracks.current.delete(id);
    const previousTrack = trackRef.current;
    const fresh = (candidate?: TrackState) => candidate && frame.timestamp - candidate.timestamp < 0.9 ? candidate : undefined;
    const preferred = fresh(cameraTracks.current.get('cam-1')) ?? fresh(cameraTracks.current.get('cam-2'));
    if (preferred !== previousTrack) {
      trackRef.current = preferred;
      sceneRef.current?.setTrack(preferred);
    }
  }, []);

  const receiveFrame = useCallback((frame: DepthFrame) => {
    if (pausedRef.current || sourceRef.current !== 'webcam') return;
    const { capture, getCalibration, onFrame } = settingsRef.current;
    latestFrame.current = frame;
    if (onFrame) onFrame(frame);
    else ingestFrame(frame, getCalibration?.());
    const c = counters.current;
    const received = nowSeconds();
    if (c.previousFrame > 0) c.captureFps = c.captureFps ? c.captureFps * .7 + (1 / Math.max(.001, received - c.previousFrame)) * .3 : 1 / Math.max(.001, received - c.previousFrame);
    c.previousFrame = received; c.inferenceMs = frame.inferenceMs;
    const canvas = previewRef.current;
    if (canvas) {
      canvas.width = frame.width; canvas.height = frame.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const pixels = new Uint8ClampedArray(frame.depth.length * 4);
        for (let i = 0; i < frame.depth.length; i++) {
          if (!Number.isFinite(frame.depth[i])) continue;
          const depth = depthToDistance(frame.depth[i], capture.near, capture.far);
          const index = Math.round(255 * clamp01((depth - capture.near) / (capture.far - capture.near)));
          const [r, g, b] = DEPTH_PREVIEW_COLORS[index];
          pixels[i * 4] = r * 255;
          pixels[i * 4 + 1] = g * 255;
          pixels[i * 4 + 2] = b * 255;
          pixels[i * 4 + 3] = 255;
        }
        ctx.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
      }
    }
  }, [ingestFrame]);

  const startCamera = useCallback(async (deviceId?: string, device: 'webgpu' | 'wasm' = 'webgpu') => {
    releaseCamera(); clearScene();
    sourceRef.current = 'webcam'; setSourceState('webcam'); pausedRef.current = false; setPausedState(false);
    const ticket = generation.current;
    setStatus({ phase: 'requesting', message: 'Waiting for camera permission…' });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access needs HTTPS or localhost. Open this app in a browser on your computer.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } } });
      if (ticket !== generation.current) { stream.getTracks().forEach(t => t.stop()); return; }
      streamRef.current = stream;
      const tracks = stream.getVideoTracks();
      for (const track of tracks) {
        track.onended = () => {
          if (ticket !== generation.current) return;
          releaseCamera();
          void refreshDevices();
          setStatus({ phase: 'error', message: 'The camera disconnected or its permission was removed. Reconnect it and try again.' });
        };
      }
      void refreshDevices();
      const video = videoRef.current;
      if (!video) throw new Error('The camera preview is not ready. Try Start webcam again.');
      video.srcObject = stream;
      await video.play();
      if (ticket !== generation.current) return;
      setStatus({ phase: 'loading', message: 'Loading depth model…', deviceId: tracks[0]?.getSettings().deviceId || deviceId });
      const pipeline = new VisionPipeline({
        onFrame: frame => { if (ticket === generation.current) { receiveFrame(frame); setStatus(previous => previous.phase === 'running' ? previous : { ...previous, phase: 'running', message: 'Live depth estimation', backend: frame.backend }); } },
        onStatus: update => {
          if (ticket !== generation.current) return;
          setStatus(previous => ({ ...previous, phase: update.phase === 'running' || update.phase === 'ready' ? 'running' : previous.phase === 'running' ? 'running' : 'loading', message: update.message, progress: update.progress, backend: update.backend || previous.backend }));
        },
        onError: error => { if (ticket === generation.current) { releaseCamera(); setStatus({ phase: 'error', message: error.message }); } },
      });
      pipelineRef.current = pipeline;
      await pipeline.start(video, { device });
      if (ticket === generation.current) pipeline.setPaused(pausedRef.current);
    } catch (error) {
      if (ticket !== generation.current) return;
      releaseCamera();
      void refreshDevices();
      const e = error as Error;
      let message = e.message;
      if (e.name === 'NotAllowedError') message = 'Camera permission was denied. Allow camera access for this page in your browser settings, then try again.';
      if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') {
        if (deviceId) message = 'The selected camera is unavailable. Choose another camera and try again.';
        else if (e.name === 'NotFoundError') message = 'No webcam was found. Connect a camera and try again, or explore Demo.';
      }
      if (e.name === 'NotReadableError') message = 'The camera is busy or unavailable. Close another app using it, then try again.';
      setStatus({ phase: 'error', message });
    }
  }, [releaseCamera, clearScene, receiveFrame, refreshDevices]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    setSceneError('');
    try {
      sceneRef.current = new SplatScene(stage);
      setRendererMode('gpu');
    } catch {
      try {
        sceneRef.current = new SoftwareSplatScene(stage);
        setRendererMode('software');
      } catch (error) {
        setSceneError(`The 3D preview could not initialize. ${(error as Error).message}`);
      }
    }
    sceneRef.current?.setTrack(trackRef.current);
    renderDirty.current = true;
    return () => { sceneRef.current?.dispose(); sceneRef.current = null; };
  }, []);

  useEffect(() => {
    let lastStats = 0;
    let lastFade: FadeSettings | null = null;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const now = nowSeconds();
      const map = mapRef.current;
      if (sourceRef.current === 'demo' && !pausedRef.current) {
        const frame = sampleDemo(now);
        const samples = settingsRef.current.capture.personOnly ? frame.samples.filter(s => s.dynamic) : frame.samples;
        map.ingest(samples, now);
        renderDirty.current = true;
        const track = { ...frame.track, timestamp: now };
        trackRef.current = track;
        sceneRef.current?.setTrack(track);
        drawDemoPreview(previewRef.current, samples);
      }
      const countBeforePrune = map.count;
      map.prune(now, settingsRef.current.fade);
      if (renderDirty.current || map.count !== countBeforePrune || lastFade !== settingsRef.current.fade) {
        sceneRef.current?.update(map.buffers(), now, settingsRef.current.fade);
        renderDirty.current = false;
        lastFade = settingsRef.current.fade;
      }
      if (now - lastStats > .35) {
        const c = counters.current;
        const track = trackRef.current && now - trackRef.current.timestamp < 1.5 ? trackRef.current : undefined;
        setMetrics({ splats: map.count, renderFps: sceneRef.current?.fps || 0, inferenceMs: c.inferenceMs, captureFps: c.previousFrame && now - c.previousFrame < 3 ? c.captureFps : 0, track });
        lastStats = now;
      }
    }, 125);
    const onVisibility = () => {
      if (document.hidden) { pausedRef.current = true; setPausedState(true); pipelineRef.current?.setPaused(true); }
    };
    document.addEventListener('visibilitychange', onVisibility);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { pausedRef.current = true; setPausedState(true); }
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); releaseCamera(); };
  }, [releaseCamera]);

  const exportPLY = useCallback((combined = false) => {
    const body = mapRef.current.exportPLY(nowSeconds(), settingsRef.current.fade);
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const label = combined ? 'combined' : sourceRef.current;
    const link = document.createElement('a'); link.href = url; link.download = `afterimage-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.ply`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, []);

  return { latestFrame, stageRef, videoRef, previewRef, sceneRef, source, setSource, paused, setPaused, status, activity, sceneError, rendererMode, metrics, startCamera, stopCamera, clearScene, ingestFrame, exportPLY };
}

function drawDemoPreview(canvas: HTMLCanvasElement | null, samples: SplatSample[]) {
  if (!canvas) return;
  if (canvas.width !== 320 || canvas.height !== 200) { canvas.width = 320; canvas.height = 200; }
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.fillStyle = '#09131a'; ctx.fillRect(0, 0, 320, 200);
  ctx.strokeStyle = '#1d323a'; ctx.lineWidth = .7;
  for (let x = -5; x <= 5; x++) { ctx.beginPath(); ctx.moveTo(160 + x * 14, 108); ctx.lineTo(160 + x * 70, 200); ctx.stroke(); }
  for (let y = 115; y < 200; y += 15) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(320, y); ctx.stroke(); }
  for (let i = 0; i < samples.length; i += 4) {
    const s = samples[i]; if (!s.dynamic) continue;
    const [x, y, z] = s.position;
    const scale = 190 / Math.max(1.5, 2 - z);
    const sx = 160 + x * scale; const sy = 152 - y * scale;
    ctx.fillStyle = `rgba(${Math.round(s.color[0] * 255)},${Math.round(s.color[1] * 255)},${Math.round(s.color[2] * 255)},.9)`;
    ctx.fillRect(sx, sy, Math.max(1.3, s.radius * scale * 2), Math.max(1.3, s.radius * scale * 2));
  }
}
