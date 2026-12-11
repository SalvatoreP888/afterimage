import type { Vec3 } from '../core/types';

export type SceneView = 'orbit' | 'front' | 'top';
export type ColorMode = 'rgb' | 'depth' | 'recency';
type Ramp = [Vec3, Vec3, Vec3];

const rgb = (color: number): Vec3 => [(color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];

export const COLOR_RAMPS: Record<Exclude<ColorMode, 'rgb'>, Ramp> = {
  depth: [rgb(0xffd07c), rgb(0x57d9c0), rgb(0x6b83e8)],
  recency: [rgb(0xc4f58b), rgb(0x56b9ad), rgb(0xb187df)],
};
export const COLOR_MODES = { rgb: 0, depth: 1, recency: 2 } as const;
export const RECENCY_SPAN = 3;
export const VIEW_TARGET: Vec3 = [0, 1.0, -2.7];
export const VIEW_OFFSETS: Record<SceneView, Vec3> = {
  orbit: [4.25, 2.95, 6.25],
  front: [0, 0.32, 7.7],
  top: [0, 8.35, 0.008],
};
export const VIEW_MIN_DISTANCE = 1;
export const VIEW_MAX_DISTANCE = 23;
export const VIEW_ZOOM_STEP = 1.22;
export const SCENE_BACKGROUND = 0x0a121a;
export const TRACK_COLOR = 0xc4f58b;

// All renderers, legends and the image preview use the same encoded RGB stops.
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
export function rampAt(mode: Exclude<ColorMode, 'rgb'>, amount: number): Vec3 {
  const [start, middle, end] = COLOR_RAMPS[mode];
  const t = clamp01(amount) * 2;
  const a = t < 1 ? start : middle;
  const b = t < 1 ? middle : end;
  const blend = t < 1 ? t : t - 1;
  return [a[0] + (b[0] - a[0]) * blend, a[1] + (b[1] - a[1]) * blend, a[2] + (b[2] - a[2]) * blend];
}

export function rampGradient(mode: Exclude<ColorMode, 'rgb'>): string {
  const stops = COLOR_RAMPS[mode].map(color => `rgb(${color.map(value => Math.round(value * 255)).join(' ')})`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export const DEPTH_PREVIEW_COLORS = Array.from({ length: 256 }, (_, index) => rampAt('depth', index / 255));

/** Give portrait viewports extra horizontal coverage without changing capture geometry. */
export function viewerFov(aspect: number): number {
  return 42 + Math.max(0, 1 - aspect) * 24;
}

export const POSE_EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32],[7,8],[7,11],[8,12]] as const;

export const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
type Segment = [Vec3, Vec3];

const GRID_Y = -0.035;
export const GRID_LAYERS = [
  { color: 0x466171, opacity: 0.31, segments: [] as Segment[] },
  { color: 0x5b7d91, opacity: 0.45, segments: [] as Segment[] },
  { color: 0x79a39b, opacity: 0.50, segments: [
    [[-5, GRID_Y, 0], [5, GRID_Y, 0]],
    [[0, GRID_Y, -8], [0, GRID_Y, 2]],
  ] as Segment[] },
];

for (let i = -10; i <= 10; i++) {
  const layer = GRID_LAYERS[i % 2 === 0 ? 1 : 0];
  const x = i / 2;
  const z = x - 3;
  if (x !== 0) layer.segments.push([[x, GRID_Y, -8], [x, GRID_Y, 2]]);
  if (z !== 0) layer.segments.push([[-5, GRID_Y, z], [5, GRID_Y, z]]);
}

export function cameraFrustum(horizontalFov: number): Segment[] {
  const length = 0.48;
  const width = length * Math.tan(horizontalFov * Math.PI / 360);
  const height = width * 0.7;
  const corners: Vec3[] = [
    [-width, -height, -length], [width, -height, -length],
    [width, height, -length], [-width, height, -length],
  ];
  const origin: Vec3 = [0, 0, 0];
  return corners.flatMap((corner, i) => [[origin, corner], [corner, corners[(i + 1) % corners.length]]] as Segment[]);
}

export const TRACK_RING: Vec3[] = Array.from({ length: 48 }, (_, i) => {
  const angle = i * Math.PI * 2 / 48;
  return [Math.cos(angle) * 0.28, 0.025, Math.sin(angle) * 0.28];
});
