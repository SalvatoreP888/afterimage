export type Vec3 = [number, number, number];
export interface Landmark { x: number; y: number; z: number; visibility?: number; presence?: number; }
export interface PoseObservation {
  imageLandmarks: Landmark[];
  worldLandmarks: Landmark[];
  confidence: number;
}
/** Time is monotonic seconds, RGB is unmirrored; relative inverse depth 0=far, 1=near. */
export interface DepthFrame {
  timestamp: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Higher resolution pixels from this same exposure, only while aligning. */
  detail?: { width: number; height: number; rgba: Uint8ClampedArray };
  depth: Float32Array;
  mask?: Float32Array;
  pose?: PoseObservation;
  inferenceMs: number;
  backend: string;
}
export interface SplatSample { position: Vec3; color: Vec3; radius: number; confidence: number; dynamic: boolean; fixed?: boolean; }
export interface SplatBuffers {
  positions: Float32Array; colors: Float32Array; radii: Float32Array;
  born: Float32Array; lastSeen: Float32Array; confidence: Float32Array;
  dynamic: Float32Array; fixed: Float32Array; count: number;
}
export interface CaptureSettings {
  near: number; far: number; horizontalFov: number; cameraHeight: number;
  stride: number; personOnly: boolean;
}
export interface FadeSettings { halfLife: number; motionHalfLife: number; fadeIn: number; splatSize: number; }
export interface TrackState { position: Vec3; confidence: number; timestamp: number; joints?: Vec3[]; visible?: boolean[]; }
export interface CameraCalibration {
  id: string; width: number; height: number;
  intrinsics: { fx: number; fy: number; cx: number; cy: number };
  distortion?: number[];
  /** Optional offset and slope for relative inverse depth mapped into the shared scene scale. */
  inverseDepth?: [number, number];
  /** Row-major rigid transform from OpenCV camera (right,down,forward) to room (right,up,back). */
  worldFromCamera: number[];
}
