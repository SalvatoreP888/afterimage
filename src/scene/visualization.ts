import { opacityAt } from '../core/TemporalSplatMap';
import type { FadeSettings, SplatBuffers, Vec3 } from '../core/types';

export type SceneView = 'orbit' | 'front' | 'top';
export type ColorMode = 'room' | 'rgb' | 'depth' | 'recency';
type Ramp = [Vec3, Vec3, Vec3];

const rgb = (color: number): Vec3 => [(color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];

export const COLOR_RAMPS: Record<'depth' | 'recency', Ramp> = {
  depth: [rgb(0xffd07c), rgb(0x57d9c0), rgb(0x6b83e8)],
  recency: [rgb(0xc4f58b), rgb(0x56b9ad), rgb(0xb187df)],
};
export const VIEW_MIN_DISTANCE = 1;
export const VIEW_MAX_DISTANCE = 30;
// All renderers, legends and the image preview use the same encoded RGB stops.
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
export function rampAt(mode: 'depth' | 'recency', amount: number): Vec3 {
  const [start, middle, end] = COLOR_RAMPS[mode];
  const t = clamp01(amount) * 2;
  const a = t < 1 ? start : middle;
  const b = t < 1 ? middle : end;
  const blend = t < 1 ? t : t - 1;
  return [a[0] + (b[0] - a[0]) * blend, a[1] + (b[1] - a[1]) * blend, a[2] + (b[2] - a[2]) * blend];
}

export function rampGradient(mode: 'depth' | 'recency'): string {
  const stops = COLOR_RAMPS[mode].map(color => `rgb(${color.map(value => Math.round(value * 255)).join(' ')})`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export const DEPTH_PREVIEW_COLORS = Array.from({ length: 256 }, (_, index) => rampAt('depth', index / 255));

/** Give portrait viewports extra horizontal coverage without changing capture geometry. */
export function viewerFov(aspect: number): number {
  return 42 + Math.max(0, 1 - aspect) * 24;
}

export const POSE_EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32],[7,8],[7,11],[8,12]] as const;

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
