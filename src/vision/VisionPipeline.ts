import type { PoseLandmarker, PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import type { DepthFrame, PoseObservation } from '../core/types';
import type { InferenceDevice, VisionStatus, WorkerRequest, WorkerResponse } from './protocol';
import { resizeMask } from './normalization';

export type { VisionStatus } from './protocol';
interface PipelineCallbacks {
  matching?(): boolean;
  onFrame(frame: DepthFrame): void;
  onStatus(status: VisionStatus): void;
  onError(error: Error): void;
}
type WorkerFrame = Extract<WorkerResponse, { type: 'frame' }>;

/**
 * Single-source inference with one frame in flight, bounded memory, and no frame
 * uploads. RGB, pose, mask and depth all originate from one frozen canvas image.
 * The parent owns camera permission, the video element and stopping its tracks.
 */
export class VisionPipeline {
  private callbacks: PipelineCallbacks;
  private worker: Worker | null = null;
  private pose: PoseLandmarker | null = null;
  private poseLoading: Promise<void> | null = null;
  private poseWarning: string | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private detail: CanvasRenderingContext2D | null = null;
  private generation = 0;
  private frameEpoch = 0;
  private running = false;
  private paused = false;
  private personTracking = true;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private requestId = 0;
  private backend = '';
  private lastVideoTime = -1;
  private pendingFrame: { id: number; resolve(frame: WorkerFrame): void; reject(error: Error): void } | null = null;
  private pendingInit: { resolve(): void; reject(error: Error): void } | null = null;

  constructor(callbacks: PipelineCallbacks) { this.callbacks = callbacks; }

  async start(video: HTMLVideoElement, options: { device?: InferenceDevice } = {}): Promise<void> {
    this.stop();
    const generation = ++this.generation;
    if (!window.isSecureContext) throw new Error('Camera capture requires HTTPS or localhost.');
    if (!('Worker' in window) || !('OffscreenCanvas' in window)) {
      throw new Error('This browser is missing worker canvas support. Open the prototype in current desktop Chrome.');
    }
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      throw new Error('The webcam has not produced a frame yet. Allow camera access and try again.');
    }
    this.running = true;
    this.paused = false;
    this.lastVideoTime = -1;
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!this.context) {
      this.stop();
      throw new Error('Unable to create a camera sampling canvas.');
    }
    const device: InferenceDevice = options.device ?? ('gpu' in navigator ? 'webgpu' : 'wasm');
    this.backend = device === 'webgpu' ? 'WebGPU · Depth Anything V2' : 'WASM CPU · Depth Anything V2';
    try {
      this.worker = new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module', name: 'afterimage-depth' });
    } catch (error) {
      this.stop();
      throw new Error(`Could not start local inference. Check that this site permits module workers. ${error instanceof Error ? error.message : String(error)}`);
    }
    const worker = this.worker;
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (generation !== this.generation) return;
      if (data.type === 'status') this.callbacks.onStatus(data.status);
      else if (data.type === 'ready') {
        this.backend = data.backend;
        this.pendingInit?.resolve();
        this.pendingInit = null;
      } else if (data.type === 'frame') {
        if (this.pendingFrame?.id === data.id) {
          this.pendingFrame.resolve(data);
          this.pendingFrame = null;
        }
      } else {
        const error = new Error(data.message);
        if (data.id !== undefined && this.pendingFrame?.id === data.id) {
          this.pendingFrame.reject(error);
          this.pendingFrame = null;
        } else {
          this.pendingInit?.reject(error);
          this.pendingInit = null;
        }
      }
    };
    worker.onerror = (event) => {
      const error = new Error(`The inference worker could not run. ${event.message || 'Check your connection and reload.'}`);
      this.pendingInit?.reject(error);
      this.pendingInit = null;
      this.pendingFrame?.reject(error);
      this.pendingFrame = null;
    };
    const ready = new Promise<void>((resolve, reject) => { this.pendingInit = { resolve, reject }; });
    worker.postMessage({ type: 'init', device } satisfies WorkerRequest);
    try {
      // Pose is optional: failure is reported visibly, and genuine depth can continue.
      await Promise.all([ready, this.personTracking ? this.initializePose(generation) : Promise.resolve()]);
      if (!this.running || generation !== this.generation) return;
      this.callbacks.onStatus({ phase: 'ready', backend: this.backend,
        message: this.personTracking && !this.pose
          ? this.poseWarning ?? 'Depth ready. Person tracking could not load; stop and restart the webcam to retry.'
          : 'Camera ready. Depth is estimated locally; scale is approximate.',
      });
      this.schedule(video, generation, 0);
    } catch (error) {
      if (generation !== this.generation || !this.running) return;
      this.stop();
      throw error;
    }
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    ++this.frameEpoch; // An already-running inference must not flash after resume.
  }

  setPersonTracking(enabled: boolean): void {
    this.personTracking = enabled;
    if (enabled && this.running && !this.pose && !this.poseLoading) void this.initializePose(this.generation);
  }

  stop(): void {
    this.running = false;
    this.paused = false;
    ++this.generation;
    ++this.frameEpoch;
    if (this.timeout !== null) clearTimeout(this.timeout);
    this.timeout = null;
    const cancellation = new DOMException('Capture stopped.', 'AbortError');
    this.pendingInit?.reject(cancellation);
    this.pendingInit = null;
    this.pendingFrame?.reject(cancellation);
    this.pendingFrame = null;
    this.worker?.terminate();
    this.worker = null;
    this.pose?.close();
    this.pose = null;
    this.poseLoading = null;
    this.poseWarning = null;
    this.context = null;
    this.detail = null;
    this.canvas = null;
  }

  async dispose(): Promise<void> { this.stop(); }

  private async initializePose(generation: number): Promise<void> {
    if (this.pose || this.poseLoading) return this.poseLoading ?? Promise.resolve();
    const load = (async () => {
      try {
        const { FilesetResolver, PoseLandmarker: Landmarker } = await import('@mediapipe/tasks-vision');
        const fileset = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm');
        const pose = await Landmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: true,
        });
        if (!this.running || generation !== this.generation) pose.close();
        else { this.pose = pose; this.poseWarning = null; }
      } catch (error) {
        if (generation === this.generation && this.running) {
          this.poseWarning = `Depth can run, but person tracking could not load. Check the connection, then stop and restart the webcam. ${error instanceof Error ? error.message : String(error)}`;
          this.callbacks.onStatus({ phase: 'warning', backend: this.backend,
            message: this.poseWarning });
        }
      }
    })();
    this.poseLoading = load;
    await load;
    if (this.poseLoading === load) this.poseLoading = null;
  }

  private schedule(video: HTMLVideoElement, generation: number, delay: number): void {
    if (!this.running || generation !== this.generation) return;
    this.timeout = setTimeout(() => { this.timeout = null; void this.capture(video, generation); }, delay);
  }

  private async capture(video: HTMLVideoElement, generation: number): Promise<void> {
    if (!this.running || generation !== this.generation) return;
    if (this.paused || document.hidden || video.readyState < 2 || video.currentTime === this.lastVideoTime) {
      this.schedule(video, generation, 60);
      return;
    }
    const canvas = this.canvas, context = this.context, worker = this.worker;
    if (!canvas || !context || !worker) return;
    const epoch = this.frameEpoch;
    const timestamp = performance.now() / 1000;
    const started = performance.now();
    this.lastVideoTime = video.currentTime;
    const scale = Math.min(192 / video.videoWidth, 144 / video.videoHeight);
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    try {
      // Preserve corners and texture for matching different lenses. Depth,
      // masks and the RGB used for matching must all refer to one exposure.
      let detail: DepthFrame['detail'];
      if (this.callbacks.matching?.() && scale < 1) {
        this.detail ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        if (this.detail) {
          const image = this.detail.canvas;
          const w = Math.min(video.videoWidth, width * 3), h = Math.min(video.videoHeight, height * 3);
          if (image.width !== w || image.height !== h) { image.width = w; image.height = h; }
          this.detail.drawImage(video, 0, 0, w, h);
          detail = { width: w, height: h, rgba: this.detail.getImageData(0, 0, w, h).data };
        }
      }
      context.drawImage(detail ? this.detail!.canvas : video, 0, 0, width, height);
      const rgba = context.getImageData(0, 0, width, height).data;
      // The worker gets a copy; the original synchronized RGB remains for surface colors.
      const workerPixels = new Uint8ClampedArray(rgba);
      const id = ++this.requestId;
      const inferred = new Promise<WorkerFrame>((resolve, reject) => { this.pendingFrame = { id, resolve, reject }; });
      worker.postMessage({ type: 'frame', id, width, height, rgba: workerPixels, timestamp } satisfies WorkerRequest, [workerPixels.buffer]);
      const person = this.personTracking && this.pose ? this.detectPose(canvas, timestamp, width, height) : {};
      const result = await inferred;
      if (!this.running || this.paused || epoch !== this.frameEpoch || generation !== this.generation) {
        this.schedule(video, generation, 0);
        return;
      }
      this.callbacks.onFrame({
        timestamp, width, height, rgba, detail, depth: result.depth,
        ...person,
        inferenceMs: performance.now() - started,
        backend: result.backend,
      });
      this.schedule(video, generation, 0);
    } catch (error) {
      if (!this.running || generation !== this.generation) return;
      this.stop();
      this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private detectPose(canvas: HTMLCanvasElement, timestamp: number, width: number, height: number): {
    pose?: PoseObservation; mask?: Float32Array;
  } {
    let result: PoseLandmarkerResult | undefined;
    try {
      result = this.pose!.detectForVideo(canvas, timestamp * 1000);
      const image = result.landmarks[0], world = result.worldLandmarks[0];
      const segmentation = result.segmentationMasks?.[0];
      const mask = segmentation
        ? resizeMask(segmentation.getAsFloat32Array(), segmentation.width, segmentation.height, width, height)
        : new Float32Array(width * height);
      if (!image?.length || !world?.length) return { mask };
      const keyJoints = [11, 12, 23, 24];
      const confidence = keyJoints.reduce((total, index) => total + (image[index]?.visibility ?? 0), 0) / keyJoints.length;
      return {
        mask,
        pose: {
          imageLandmarks: image.map((point) => ({ ...point })),
          worldLandmarks: world.map((point) => ({ ...point })),
          confidence,
        },
      };
    } catch (error) {
      this.pose?.close();
      this.pose = null;
      this.poseWarning = `Person tracking stopped; estimated depth remains active. Stop and restart the webcam to retry. ${error instanceof Error ? error.message : String(error)}`;
      this.callbacks.onStatus({ phase: 'warning', backend: this.backend,
        message: this.poseWarning });
      return {};
    } finally {
      result?.close();
    }
  }
}
