import type { CaptureSettings, DepthFrame, SplatSample, TrackState, Vec3 } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Relative inverse depth is mapped to user-selected near/far distances, not recovered metric scale. */
export function depthToDistance(inverseDepth: number, near: number, far: number): number {
  const n = Math.max(0.1, near);
  const f = Math.max(n + 0.1, far);
  return 1 / (1 / f + clamp(inverseDepth, 0, 1) * (1 / n - 1 / f));
}

export function backproject(u: number, v: number, depth: number, width: number, height: number, horizontalFov: number, cameraHeight: number): Vec3 {
  const focal = width / (2 * Math.tan(clamp(horizontalFov, 20, 130) * Math.PI / 360));
  return [((u + 0.5) - width / 2) * depth / focal, cameraHeight - ((v + 0.5) - height / 2) * depth / focal, -depth];
}

export function projectFrame(frame: DepthFrame, settings: CaptureSettings): { samples: SplatSample[]; track?: TrackState } {
  const { width, height, depth, rgba, mask, pose } = frame;
  if (!width || !height || depth.length !== width * height || rgba.length !== width * height * 4 || (mask && mask.length !== width * height)) throw new Error('Depth frame dimensions do not match its buffers.');
  const samples: SplatSample[] = [];
  const stride = Math.max(1, Math.floor(settings.stride));
  const focal = width / (2 * Math.tan(clamp(settings.horizontalFov, 20, 130) * Math.PI / 360));
  for (let v = stride; v < height - stride; v += stride) {
    for (let u = stride; u < width - stride; u += stride) {
      const i = v * width + u;
      const d = depth[i];
      if (!Number.isFinite(d)) continue;
      const foreground = mask ? mask[i] : 0;
      if (settings.personOnly && (!mask || foreground < 0.55)) continue;
      if (mask && foreground > 0.18 && foreground < 0.55) continue;
      const difference = Math.max(Math.abs(d - depth[i - stride]), Math.abs(d - depth[i + stride]), Math.abs(d - depth[i - stride * width]), Math.abs(d - depth[i + stride * width]));
      // Do not draw long bridging surfaces across depth discontinuities.
      if (!Number.isFinite(difference) || difference > 0.16) continue;
      const distance = depthToDistance(d, settings.near, settings.far);
      samples.push({
        position: backproject(u, v, distance, width, height, settings.horizontalFov, settings.cameraHeight),
        color: [rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255],
        radius: Math.max(0.006, distance * stride / focal * 0.9),
        confidence: clamp(0.88 - difference * 2.3, 0.35, 0.88),
        dynamic: foreground >= 0.55,
      });
    }
  }

  let track: TrackState | undefined;
  if (pose && pose.imageLandmarks.length >= 25 && pose.confidence >= 0.35) {
    const left = pose.imageLandmarks[23], right = pose.imageLandmarks[24];
    const visibility = Math.min(left.visibility ?? 1, right.visibility ?? 1);
    const u = (left.x + right.x) * 0.5, v = (left.y + right.y) * 0.5;
    if (visibility >= 0.35 && u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      const px = clamp(Math.round(u * width - 0.5), 0, width - 1), py = clamp(Math.round(v * height - 0.5), 0, height - 1);
      const patch: number[] = [];
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const ix = clamp(px + dx, 0, width - 1), iy = clamp(py + dy, 0, height - 1);
        const value = depth[iy * width + ix];
        if (Number.isFinite(value)) patch.push(value);
      }
      if (patch.length) {
        patch.sort((a, b) => a - b);
        const distance = depthToDistance(patch[Math.floor(patch.length / 2)], settings.near, settings.far);
        const position = backproject(u * width - 0.5, v * height - 0.5, distance, width, height, settings.horizontalFov, settings.cameraHeight);
        const joints = pose.worldLandmarks.length >= 33 ? pose.worldLandmarks.map(p => [position[0] + p.x, position[1] - p.y, position[2] - p.z] as Vec3) : pose.imageLandmarks.map(p => {
          const x = clamp(Math.round(p.x * width - 0.5), 0, width - 1), y = clamp(Math.round(p.y * height - 0.5), 0, height - 1);
          const sampled = depth[y * width + x];
          return backproject(p.x * width - 0.5, p.y * height - 0.5, Number.isFinite(sampled) ? depthToDistance(sampled, settings.near, settings.far) : distance, width, height, settings.horizontalFov, settings.cameraHeight);
        });
        track = { position, confidence: Math.min(pose.confidence, visibility), timestamp: frame.timestamp, joints };
      }
    }
  }
  return { samples, track };
}
