import { useCallback, useEffect, useRef, useState } from 'react';
import { depthToDistance } from './core/projection';
import { sampleDemo } from './core/demo';
import { CameraSurface, combineViews, exportSurfacePLY, previewViews, type Observation, type SceneData } from './core/surfaces';
import { RoomScene } from './scene/RoomScene';
import { clamp01, DEPTH_PREVIEW_COLORS } from './scene/visualization';
import type { CameraCalibration, CaptureSettings, DepthFrame, TrackState } from './core/types';
import { VisionPipeline } from './vision/VisionPipeline';

export type Source = 'demo' | 'webcam';
export type CapturePhase = 'off' | 'requesting' | 'loading' | 'running' | 'error';
export interface CaptureStatus { phase: CapturePhase; message: string; progress?: number; backend?: string; deviceId?: string; muted?: boolean; }
export interface Metrics { points: number; renderFps: number; inferenceMs: number; captureFps: number; track?: TrackState; }
const nowSeconds = () => performance.now() / 1000;

interface CaptureOptions {
  initialSource: Source;
  refreshDevices: () => Promise<void>;
  getCalibration?: () => CameraCalibration | undefined;
  matching: () => boolean;
  onFrame?: (frame: DepthFrame, local: Observation) => void;
}

export function useCapture(capture: CaptureSettings, { initialSource, refreshDevices, getCalibration, matching, onFrame }: CaptureOptions) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<RoomScene | null>(null);
  const cameras = useRef(new Map<string, CameraSurface>());
  const views = useRef(new Map<string, Observation>());
  const sceneMode = useRef<'single' | 'preview' | 'combined'>('single');
  const secondLocal = useRef<Observation | undefined>(undefined);
  const data = useRef<SceneData | undefined>(undefined);
  const demoTime = useRef(0);
  const latestFrame = useRef<DepthFrame | undefined>(undefined);
  const alignmentFrame = useRef<DepthFrame | undefined>(undefined);
  const pipelineRef = useRef<VisionPipeline | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const settingsRef = useRef({ capture, getCalibration, matching, onFrame });
  settingsRef.current = { capture, getCalibration, matching, onFrame };
  const sourceRef = useRef(initialSource);
  const pausedRef = useRef(false);
  const counters = useRef({ inferenceMs: 0, captureFps: 0, previousFrame: 0 });
  const [source, setSourceState] = useState(initialSource);
  const [paused, setPausedState] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [status, setStatus] = useState<CaptureStatus>({ phase: 'off', message: 'Waiting for webcam' });
  const [sceneError, setSceneError] = useState('');
  const [rendererMode, setRendererMode] = useState<'gpu' | 'software'>('gpu');
  const [metrics, setMetrics] = useState<Metrics>({ points: 0, renderFps: 0, inferenceMs: 0, captureFps: 0 });
  const requesting = status.phase === 'requesting';
  const loading = requesting || status.phase === 'loading';
  const live = status.phase === 'running' && !stalled && !status.muted;
  const activity = { cameraActive: loading || status.phase === 'running', live, loading, requesting, stalled: stalled || !!status.muted };

  const clearScene = useCallback(() => {
    cameras.current.clear();
    views.current.clear();
    secondLocal.current = undefined;
    demoTime.current = 0;
    data.current = undefined;
    sceneRef.current?.clear();
    setMetrics(previous => ({ ...previous, points: 0, inferenceMs: 0, captureFps: 0, track: undefined }));
  }, []);

  const releaseCamera = useCallback(() => {
    generation.current += 1;
    latestFrame.current = undefined;
    alignmentFrame.current = undefined;
    void pipelineRef.current?.dispose();
    pipelineRef.current = null;
    if (streamRef.current) for (const track of streamRef.current.getTracks()) {
      track.onended = track.onmute = track.onunmute = null;
      track.stop();
    }
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    counters.current = { inferenceMs: 0, captureFps: 0, previousFrame: 0 };
    setStalled(false);
  }, []);

  const stopCamera = useCallback(() => {
    releaseCamera(); setStatus({ phase: 'off', message: 'Camera is off' });
    clearScene();
  }, [releaseCamera, clearScene]);

  const setSource = useCallback((next: Source) => {
    if (next === sourceRef.current) return;
    stopCamera(); sourceRef.current = next; setSourceState(next); pausedRef.current = false; setPausedState(false);
  }, [stopCamera]);

  const setPaused = useCallback((next: boolean) => {
    if (!next && pausedRef.current) {
      counters.current.previousFrame = latestFrame.current ? nowSeconds() : 0;
      counters.current.captureFps = 0;
    }
    pausedRef.current = next; setPausedState(next); pipelineRef.current?.setPaused(next);
  }, []);

  const refreshScene = useCallback(() => {
    if (sourceRef.current !== 'webcam') return;
    const first = views.current.get('cam-1');
    const settings = settingsRef.current.capture;
    data.current = sceneMode.current === 'preview' && first && secondLocal.current
      ? previewViews(first, secondLocal.current, settings)
      : combineViews(views.current, settings.personOnly, sceneMode.current === 'combined');
    if (!stageRef.current?.hidden) sceneRef.current?.update(data.current);
  }, []);

  const selectScene = useCallback((mode: 'single' | 'preview' | 'combined') => {
    sceneMode.current = mode;
    refreshScene();
  }, [refreshScene]);

  const setSecondLocal = useCallback((local?: Observation) => {
    secondLocal.current = local;
    if (sceneMode.current === 'preview') refreshScene();
  }, [refreshScene]);

  const ingestFrame = useCallback((frame: DepthFrame, camera?: CameraCalibration) => {
    if (sourceRef.current !== 'webcam') return;
    const id = camera?.id ?? 'cam-1';
    let surface = cameras.current.get(id);
    if (!surface) cameras.current.set(id, surface = new CameraSurface());
    const settings = settingsRef.current.capture;
    const local = surface.update(frame, settings, camera);
    views.current.set(id, local);
    if (id === 'cam-1' || sceneMode.current === 'combined') refreshScene();
    return local;
  }, [refreshScene]);

  useEffect(refreshScene, [capture.personOnly, refreshScene]);

  const dropSecondView = useCallback(() => {
    cameras.current.delete('cam-2');
    if (!views.current.delete('cam-2')) return;
    refreshScene();
  }, [refreshScene]);

  const receiveFrame = useCallback((frame: DepthFrame) => {
    if (pausedRef.current || sourceRef.current !== 'webcam') return;
    const { capture, getCalibration, matching, onFrame } = settingsRef.current;
    latestFrame.current = frame;
    if (!matching()) alignmentFrame.current = undefined;
    else if (frame.detail || !alignmentFrame.current || frame.timestamp - alignmentFrame.current.timestamp >= .4) {
      alignmentFrame.current = frame;
    }
    const local = ingestFrame(frame, getCalibration?.());
    if (local) onFrame?.(frame, local);
    setStalled(false);
    const c = counters.current;
    const received = nowSeconds();
    if (c.previousFrame > 0) c.captureFps = c.captureFps ? c.captureFps * .7 + (1 / Math.max(.001, received - c.previousFrame)) * .3 : 1 / Math.max(.001, received - c.previousFrame);
    c.previousFrame = received; c.inferenceMs = frame.inferenceMs;
    const canvas = previewRef.current;
    if (canvas && canvas.closest("details")?.open) {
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
      setStatus({ phase: 'loading', message: 'Waiting for camera video…', deviceId: tracks[0]?.getSettings().deviceId || deviceId,
        muted: tracks[0]?.muted });
      for (const track of tracks) {
        track.onmute = track.onunmute = () => {
          if (ticket === generation.current) setStatus(previous => ({ ...previous, muted: track.muted }));
        };
        track.onended = () => {
          if (ticket !== generation.current) return;
          stopCamera();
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
      let backend = device;
      let trackingWarning: string | undefined;
      // If a second WebGPU session fails, keep both camera streams open and
      // retry only the failing depth model on the CPU.
      const recover = (error: Error) => {
        if (ticket !== generation.current) return;
        if (backend === 'webgpu' && !latestFrame.current) {
          backend = 'wasm';
          setStatus(previous => ({ ...previous, message: 'WebGPU unavailable. Trying CPU depth…' }));
          void startInference();
          return;
        }
        stopCamera();
        setStatus({ phase: 'error', message: error.message });
      };
      const pipeline = new VisionPipeline({
        // The alignment worker polls every 800 ms. Avoid reading a larger
        // image back from the GPU for every depth inference.
        matching: () => settingsRef.current.matching() &&
          (!alignmentFrame.current || nowSeconds() - alignmentFrame.current.timestamp >= .4),
        onFrame: frame => {
          if (ticket !== generation.current) return;
          receiveFrame(frame);
          setStatus(previous => previous.phase === 'running' ? previous : {
            ...previous, phase: 'running', message: trackingWarning ?? 'Live depth estimation', backend: frame.backend,
          });
        },
        onStatus: update => {
          if (ticket !== generation.current) return;
          if (update.phase === 'warning') trackingWarning = update.message;
          setStatus(previous => ({ ...previous, message: update.phase === 'ready' ? 'Waiting for the first depth frame…' : update.message,
            progress: update.progress, backend: update.backend || previous.backend }));
        },
        onError: recover,
      });
      pipelineRef.current = pipeline;
      const startInference = async () => {
        try {
          trackingWarning = undefined;
          await pipeline.start(video, { device: backend });
          if (ticket === generation.current) pipeline.setPaused(pausedRef.current);
        } catch (error) { recover(error as Error); }
      };
      await startInference();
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
  }, [releaseCamera, clearScene, receiveFrame, refreshDevices, stopCamera]);

  const hasRenderer = initialSource === 'demo' || status.phase === 'running';
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !hasRenderer) return;
    setSceneError('');
    try {
      sceneRef.current = new RoomScene(stage, (mode, error) => {
        setRendererMode(mode);
        setSceneError(error ?? '');
      });
    } catch (error) {
      setSceneError(`The 3D view could not initialize. ${(error as Error).message}`);
    }
    return () => { sceneRef.current?.dispose(); sceneRef.current = null; };
  }, [hasRenderer]);

  useEffect(() => {
    let lastStats = 0, lastTick = nowSeconds();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const now = nowSeconds();
      const scene = sceneRef.current;
      if (scene && sourceRef.current === 'demo' && (!pausedRef.current || !data.current ||
          settingsRef.current.capture.personOnly !== (data.current.surfaces.length === 1))) {
        if (!pausedRef.current) demoTime.current += Math.min(.1, now - lastTick);
        data.current = sampleDemo(demoTime.current, settingsRef.current.capture.personOnly);
        scene.update(data.current);
      }
      lastTick = now;
      if (now - lastStats > .32) {
        const c = counters.current;
        if (!pausedRef.current && c.previousFrame && now - c.previousFrame > Math.max(5, 3 * c.inferenceMs / 1000)) setStalled(true);
        const points = data.current?.surfaces.reduce((sum, s) => sum+s.points.length,0) ?? 0;
        setMetrics({ points, renderFps: !pausedRef.current && points ? scene?.fps || 0 : 0, inferenceMs: c.inferenceMs,
          captureFps: !pausedRef.current && c.previousFrame && now - c.previousFrame < 3 ? c.captureFps : 0, track: data.current?.track });
        lastStats = now;
      }
    }, initialSource === 'demo' ? 50 : 350);
    const onVisibility = () => { if (document.hidden) setPaused(true); };
    document.addEventListener('visibilitychange', onVisibility);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); releaseCamera(); };
  }, [releaseCamera, setPaused, initialSource]);

  const exportPLY = useCallback((combined = false) => {
    if (!data.current || data.current.previewOffset) return;
    const body = exportSurfacePLY(data.current);
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const label = combined ? 'combined' : sourceRef.current;
    const link = document.createElement('a'); link.href = url; link.download = `afterimage-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.ply`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, []);

  return { latestFrame, alignmentFrame, stageRef, videoRef, previewRef, sceneRef, source, setSource, paused, setPaused, status, activity, sceneError, rendererMode, metrics, startCamera, stopCamera, clearScene, ingestFrame, dropSecondView, setSecondLocal, selectScene, exportPLY };
}
