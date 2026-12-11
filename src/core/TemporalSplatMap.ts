import type { FadeSettings, SplatBuffers, SplatSample } from './types';

interface Cell extends SplatSample { born: number; lastSeen: number }
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** The same age/visibility function used by the GPU shader, useful for export and tests. */
export function opacityAt(born: number, lastSeen: number, confidence: number, dynamic: boolean, now: number, fade: FadeSettings, fixed = false): number {
  const halfLife = Math.max(0.02, dynamic ? fade.motionHalfLife : fade.halfLife);
  const t = fade.fadeIn > 0 ? clamp((now - born) / fade.fadeIn, 0, 1) : 1;
  const appear = t * t * (3 - 2 * t);
  return clamp(confidence, 0, 1) * appear * (fixed ? 1 : Math.pow(0.5, Math.max(0, now - lastSeen) / halfLife));
}

/** A bounded, world-space voxel cache. Person observations have separate, shorter-lived cells. */
export class TemporalSplatMap {
  readonly capacity: number;
  readonly voxelSize: number;
  private cells = new Map<string, Cell>();
  private dirty = true;
  private transient = new Set<string>();
  private cached: SplatBuffers;

  constructor({ capacity = 65000, voxelSize = 0.028 }: { capacity?: number; voxelSize?: number } = {}) {
    if (!Number.isFinite(capacity) || capacity < 1 || !Number.isFinite(voxelSize) || voxelSize <= 0) throw new Error('Invalid splat cache size.');
    this.capacity = Math.floor(capacity);
    this.voxelSize = voxelSize;
    this.cached = {
      positions: new Float32Array(this.capacity * 3), colors: new Float32Array(this.capacity * 3),
      radii: new Float32Array(this.capacity), born: new Float32Array(this.capacity),
      lastSeen: new Float32Array(this.capacity), confidence: new Float32Array(this.capacity),
      dynamic: new Float32Array(this.capacity), fixed: new Float32Array(this.capacity), count: 0,
    };
  }

  get count(): number { return this.cells.size; }

  ingest(samples: SplatSample[], now: number): void {
    if (!Number.isFinite(now)) return;
    for (const sample of samples) {
      if (!sample.position.every(Number.isFinite) || !sample.color.every(Number.isFinite) || !Number.isFinite(sample.radius) || !Number.isFinite(sample.confidence) || sample.confidence <= 0 || sample.radius <= 0) continue;
      const [x, y, z] = sample.position;
      const size = this.voxelSize;
      const key = `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)},${sample.dynamic ? 1 : 0}`;
      const old = this.cells.get(key);
      if (old) {
        // Reject out-of-order observations instead of making old geometry fresh again.
        if (now < old.lastSeen) continue;
        const blend = sample.dynamic ? 0.75 : 0.38;
        for (let i = 0; i < 3; i++) {
          if (!old.fixed) old.position[i] += (sample.position[i] - old.position[i]) * blend;
          old.color[i] += (clamp(sample.color[i], 0, 1) - old.color[i]) * blend;
        }
        if (!old.fixed) old.radius += (sample.radius - old.radius) * blend;
        old.confidence += (clamp(sample.confidence, 0, 1) - old.confidence) * blend;
        old.lastSeen = now;
        this.cells.delete(key);
        this.cells.set(key, old);
        if (this.transient.delete(key)) this.transient.add(key);
      } else {
        if (this.cells.size >= this.capacity) {
          // Map insertion order is an LRU queue, refreshed when an observation returns.
          const temporary = this.transient.values().next().value;
          if (sample.dynamic && temporary === undefined) continue;
          const oldest = temporary ?? this.cells.keys().next().value;
          if (oldest !== undefined) { this.cells.delete(oldest); this.transient.delete(oldest); }
        }
        if (sample.dynamic) this.transient.add(key);
        this.cells.set(key, {
          position: [...sample.position], color: sample.color.map(c => clamp(c, 0, 1)) as [number, number, number],
          radius: clamp(sample.radius, 0.001, 0.5), confidence: clamp(sample.confidence, 0, 1),
          dynamic: sample.dynamic, fixed: sample.fixed, born: now, lastSeen: now,
        });
      }
      this.dirty = true;
    }
  }

  prune(now: number, settings: FadeSettings): void {
    for (const [key, cell] of this.cells) {
      if (cell.fixed) continue;
      // Fade-in starts at zero; it must not cause a fresh cell to be deleted.
      const halfLife = Math.max(0.02, cell.dynamic ? settings.motionHalfLife : settings.halfLife);
      const stale = Math.max(0, now - cell.lastSeen);
      if (stale > halfLife * 7 || (stale > Math.max(settings.fadeIn, 0.1) && cell.confidence * Math.pow(0.5, stale / halfLife) < 0.012)) {
        this.cells.delete(key);
        this.transient.delete(key);
        this.dirty = true;
      }
    }
  }

  buffers(): SplatBuffers {
    if (!this.dirty) return this.cached;
    const out = this.cached;
    let i = 0;
    for (const cell of this.cells.values()) {
      out.positions.set(cell.position, i * 3);
      out.colors.set(cell.color, i * 3);
      out.radii[i] = cell.radius;
      out.born[i] = cell.born;
      out.lastSeen[i] = cell.lastSeen;
      out.confidence[i] = cell.confidence;
      out.dynamic[i] = cell.dynamic ? 1 : 0;
      out.fixed[i] = cell.fixed ? 1 : 0;
      i++;
    }
    out.count = i;
    this.dirty = false;
    return out;
  }

  clear(): void { this.cells.clear(); this.transient.clear(); this.cached.count = 0; this.dirty = true; }

  /** Standard ASCII PLY point cloud. This is not the learned 3DGS PLY parameter format. */
  exportPLY(now: number, settings: FadeSettings): string {
    const rows: string[] = [];
    for (const cell of this.cells.values()) {
      const alpha = opacityAt(cell.born, cell.lastSeen, cell.confidence, cell.dynamic, now, settings, cell.fixed);
      if (alpha < 0.012) continue;
      rows.push([
        ...cell.position.map(v => v.toFixed(5)), ...cell.color.map(v => Math.round(clamp(v, 0, 1) * 255)),
        Math.round(alpha * 255), cell.radius.toFixed(5), Math.max(0, now - cell.lastSeen).toFixed(4), cell.dynamic ? 1 : 0,
      ].join(' '));
    }
    return [
      'ply', 'format ascii 1.0', 'comment Afterimage inferred Gaussian surfel point cloud',
      'comment Not an optimized 3D Gaussian Splatting radiance field',
      'comment Coordinates: right +X, up +Y, backward +Z; monocular scale is approximate',
      `element vertex ${rows.length}`, 'property float x', 'property float y', 'property float z',
      'property uchar red', 'property uchar green', 'property uchar blue', 'property uchar alpha',
      'property float radius', 'property float age_seconds', 'property uchar dynamic', 'end_header', ...rows, '',
    ].join('\n');
  }
}
