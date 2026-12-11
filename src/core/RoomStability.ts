import type { DepthFrame } from './types';

interface Observation {
  color: number;
  depth: number;
  since: number;
  count: number;
}

function resembles(a: number, b: number) {
  return [0, 8, 16].every(shift => Math.abs(((a >> shift) & 255) - ((b >> shift) & 255)) <= 18);
}

/** Capture-space background model for a fixed camera. Occlusion never updates a learned background ray. */
export class RoomStability {
  private width = 0;
  private height = 0;
  private rays: (Observation | undefined)[] = [];
  private candidates: (Observation | undefined)[] = [];

  classify(frame: DepthFrame) {
    const { width, height, depth, rgba, mask, timestamp } = frame;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.rays = new Array(width * height);
      this.candidates = new Array(width * height);
    }
    return (i: number): { depth: number; dynamic: boolean; fixed?: boolean } | undefined => {
      const current = depth[i];
      if (!Number.isFinite(current)) return;
      if ((mask?.[i] ?? 0) > 0.18) {
        this.candidates[i] = undefined;
        return { depth: current, dynamic: true };
      }
      const offset = i * 4;
      const color = rgba[offset] | (rgba[offset + 1] << 8) | (rgba[offset + 2] << 16);
      const background = this.rays[i];
      if (background && resembles(background.color, color)) {
        this.candidates[i] = undefined;
        return { depth: background.depth, dynamic: false, fixed: true };
      }
      let candidate = this.candidates[i];
      if (!candidate || !resembles(candidate.color, color) || Math.abs(candidate.depth - current) > 0.09) {
        candidate = { color, depth: current, since: timestamp, count: 0 };
        this.candidates[i] = candidate;
      }
      candidate.count++;
      if (candidate.count >= 5 && timestamp - candidate.since >= 1.5) {
        this.rays[i] = candidate;
        this.candidates[i] = undefined;
        return { depth: candidate.depth, dynamic: false, fixed: true };
      }
      return { depth: current, dynamic: true };
    };
  }
}
