export type InferenceDevice = 'webgpu' | 'wasm';
export interface VisionStatus {
  phase: string;
  message: string;
  /** Measured per-file model download percentage. Never a fabricated total. */
  progress?: number;
  backend?: string;
}
export type WorkerRequest =
  | { type: 'init'; device: InferenceDevice }
  | { type: 'frame'; id: number; width: number; height: number; rgba: Uint8ClampedArray; timestamp: number };
export type WorkerResponse =
  | { type: 'status'; status: VisionStatus }
  | { type: 'ready'; backend: string }
  | { type: 'frame'; id: number; depth: Float32Array; inferenceMs: number; backend: string }
  | { type: 'error'; message: string; id?: number };
