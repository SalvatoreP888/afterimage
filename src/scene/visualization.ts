import { opacityAt } from '../core/TemporalSplatMap';
import type { CameraCalibration, FadeSettings, SplatBuffers, Vec3 } from '../core/types';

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
  orbit: [2.8, 2.1, 5.4],
  front: [0, 0.48, 7.7],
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
  { color: 0x577587, opacity: 0.42, segments: [] as Segment[] },
  { color: 0x7898a9, opacity: 0.62, segments: [] as Segment[] },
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

export const REDUCED_MOTION_HALF_LIFE = 0.22;
export const FLOOR_ARROW: Segment[] = [
  [[0, GRID_Y, -0.15], [0, GRID_Y, -1.45]],
  [[0, GRID_Y, -1.45], [-0.16, GRID_Y, -1.18]],
  [[0, GRID_Y, -1.45], [0.16, GRID_Y, -1.18]],
];

export function fitVisibleScene(buffers: SplatBuffers | undefined, now: number, fade: FadeSettings, aspect: number) {
  if (!buffers?.count) return;
  const axes: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < buffers.count; i++) {
    if (opacityAt(buffers.born[i], buffers.lastSeen[i], buffers.confidence[i], !!buffers.dynamic[i], now, fade, !!buffers.fixed[i]) < 0.025) continue;
    const point = buffers.positions.subarray(i * 3, i * 3 + 3);
    if (point.every(Number.isFinite)) axes.forEach((values, axis) => values.push(point[axis]));
  }
  const count = axes[0].length;
  if (!count) return;
  const trim = Math.floor(count * 0.025);
  const center: Vec3 = [0, 0, 0];
  const half: Vec3 = [0, 0, 0];
  axes.forEach((values, axis) => {
    values.sort((a, b) => a - b);
    const low = values[trim], high = values[count - 1 - trim];
    center[axis] = (high + low) / 2;
    half[axis] = (high - low) / 2;
  });
  const vertical = viewerFov(aspect) * Math.PI / 360;
  const angle = Math.min(vertical, Math.atan(Math.tan(vertical) * aspect));
  const distance = Math.max(VIEW_MIN_DISTANCE, Math.hypot(...half) * 1.12 / Math.sin(angle));
  return { center, distance: Math.min(VIEW_MAX_DISTANCE, distance) };
}

type ScreenPoint = { x: number; y: number };
export class OrientationGuides {
  private labels: { element: HTMLSpanElement; point: Vec3 }[] = [];

  constructor(private container: HTMLElement) {}

  set(height: number, cameras?: readonly CameraCalibration[]) {
    this.clear();
    const position = ({ worldFromCamera: w }: CameraCalibration): Vec3 => [w[3], w[7], w[11]];
    const anchors: [string, Vec3][] = [['Floor', [-1.35, GRID_Y, -2.2]], ['Forward', [0, GRID_Y, -1.45]],
      [cameras ? 'Camera 1' : 'Camera 1 (estimated)', cameras ? position(cameras[0]) : [0, height, 0]]];
    if (cameras?.[1]) anchors.push(['Camera 2', position(cameras[1])]);
    this.labels = anchors.map(([name, point]) => {
      const element = document.createElement('span');
      element.className = 'scene-guide-label';
      element.textContent = name;
      element.hidden = true;
      this.container.appendChild(element);
      return { element, point };
    });
  }

  draw(project: (point: Vec3) => ScreenPoint | null, width: number, height: number) {
    const occupied: ScreenPoint[] = [];
    for (const { element, point } of this.labels) {
      const p = project(point);
      const visible = p && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
      element.hidden = !visible;
      if (!visible) continue;
      const x = Math.min(width - 58, Math.max(58, p.x));
      let y = Math.min(height - 52, Math.max(52, p.y));
      while (occupied.some(other => Math.abs(other.y - y) < 24 && Math.abs(other.x - x) < 110)) y += 24;
      if (y > height - 40) { element.hidden = true; continue; }
      occupied.push({ x, y });
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  clear() {
    this.labels.forEach(({ element }) => element.remove());
    this.labels = [];
  }
}
