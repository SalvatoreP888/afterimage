import { depthToDistance } from '../core/projection';
import type { CameraCalibration, DepthFrame, Vec3 } from '../core/types';
import type { CalibrationPair } from './board';
import { loadOpenCV } from './solve';

export interface RoomSettings { near: number; far: number; horizontalFov: number; cameraHeight: number }
export type RoomFrame = Pick<DepthFrame, 'width' | 'height' | 'rgba' | 'detail' | 'depth' | 'mask'>;
export type RoomRequest = { frames: [RoomFrame, RoomFrame]; settings: RoomSettings };
export type RoomResult = { cameras: CalibrationPair; anchors: number } | { message: string };
type CV = Awaited<ReturnType<typeof loadOpenCV>>['cv'];
export type Pixel = [number, number];
export interface RoomAnchor { first: Pixel; second: Pixel; firstDepth: number; secondDepth: number }

function cameraFor(frame: Pick<RoomFrame, 'width' | 'height'>, settings: RoomSettings, id: string): CameraCalibration {
  const { width, height } = frame;
  const focal = width / (2 * Math.tan(settings.horizontalFov * Math.PI / 360));
  return { id, width, height, intrinsics: { fx: focal, fy: focal, cx: (width - 1) / 2, cy: (height - 1) / 2 },
    worldFromCamera: [1, 0, 0, 0, 0, -1, 0, settings.cameraHeight, 0, 0, -1, 0, 0, 0, 0, 1] };
}

function hasCoverage(points: Pixel[], width: number, height: number): boolean {
  const bins = new Set(points.map(([x, y]) => Math.floor(x * 4 / width) + 4 * Math.floor(y * 4 / height)));
  return bins.size >= 5 && [0, 1].every(axis => {
    const values = points.map(point => point[axis]);
    return Math.max(...values) - Math.min(...values) > (axis ? height : width) * 0.3;
  });
}

function depthCurve(values: [number, number][]): [number, number] | undefined {
  const slopes: number[] = [];
  for (let i = 0; i < values.length; i++) for (let j = 0; j < i; j++) {
    const delta = values[i][0] - values[j][0];
    if (Math.abs(delta) > 0.08) slopes.push((values[i][1] - values[j][1]) / delta);
  }
  const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const slope = median(slopes);
  const offset = median(values.map(([depth, inverse]) => inverse - slope * depth));
  if (!(slope > 0) || !(offset > 0)) return;
  const error = median(values.map(([depth, inverse]) => Math.abs((offset + slope * depth) / inverse - 1)));
  if (error > 0.18) return;
  return [offset, slope];
}

export function solveRoomPose(cv: CV, anchors: RoomAnchor[], frames: RoomRequest['frames'], settings: RoomSettings): RoomResult {
  const waiting = { message: `${anchors.length} shared points found. Keep both cameras still while checking the fit.` };
  if (anchors.length < 18) return { message: `${anchors.length} of 18 shared points found. Aim both cameras at the same shelves, furniture or door frames.` };
  const first = cameraFor(frames[0], settings, 'cam-1'), second = cameraFor(frames[1], settings, 'cam-2');
  const { fx, fy, cx, cy } = first.intrinsics;
  if (![first, second].every((camera, i) => hasCoverage(anchors.map(a => i === 0 ? a.first : a.second), camera.width, camera.height))) {
    return { message: `${anchors.length} shared points are clustered together. Include more of the same room in both views.` };
  }
  const points = anchors.map(({ first: [x, y], firstDepth }): Vec3 => {
    const z = depthToDistance(firstDepth, settings.near, settings.far);
    return [(x - cx) * z / fx, (y - cy) * z / fy, z];
  });
  if (Math.max(...points.map(p => p[2])) - Math.min(...points.map(p => p[2])) < 0.18) {
    return { message: 'Shared points are at one depth. Include nearby furniture and the far wall in both views.' };
  }
  const k = second.intrinsics;
  const object = cv.matFromArray(anchors.length, 1, cv.CV_32FC3, points.flat());
  const image = cv.matFromArray(anchors.length, 1, cv.CV_32FC2, anchors.flatMap(a => a.second));
  const matrix = cv.matFromArray(3, 3, cv.CV_64F, [k.fx, 0, k.cx, 0, k.fy, k.cy, 0, 0, 1]);
  const distortion = new cv.Mat(), rotation = new cv.Mat(), translation = new cv.Mat(), inliers = new cv.Mat(), basis = new cv.Mat();
  try {
    // Search around the nominal focal length because different webcams can have different fields of view.
    let best: { r: number[]; translation: number[]; curve: [number, number]; scale: number; score: number; count: number } | undefined;
    for (const scale of [1, 0.82, 0.92, 1.1, 1.23, 1.38]) {
      matrix.data64F[0] = k.fx * scale;
      matrix.data64F[4] = k.fy * scale;
      if (!cv.solvePnPRansac(object, image, matrix, distortion, rotation, translation, false, 160, 2.5, 0.995, inliers, cv.SOLVEPNP_EPNP)) continue;
      const good = Array.from(inliers.data32S);
      if (good.length < Math.max(16, anchors.length * 0.5) ||
        !hasCoverage(good.map(i => anchors[i].second), second.width, second.height)) continue;
      cv.Rodrigues(rotation, basis);
      const r = Array.from(basis.data64F), t = Array.from(translation.data64F);
      const depths: [number, number][] = [];
      let error = 0;
      for (const i of good) {
        const [x, y, z] = points[i];
        const forward = r[6] * x + r[7] * y + r[8] * z + t[2];
        if (forward <= 0.08) break;
        const [u, v] = anchors[i].second;
        const projectedX = k.cx + matrix.data64F[0] * (r[0] * x + r[1] * y + r[2] * z + t[0]) / forward;
        const projectedY = k.cy + matrix.data64F[4] * (r[3] * x + r[4] * y + r[5] * z + t[1]) / forward;
        error += (u - projectedX) ** 2 + (v - projectedY) ** 2;
        depths.push([anchors[i].secondDepth, 1 / forward]);
      }
      if (depths.length !== good.length) continue;
      const curve = depthCurve(depths);
      if (!curve) continue;
      const score = good.length / (1 + 0.3 * error / good.length);
      if (!best || score > best.score) best = { r, translation: t, curve, scale, score, count: good.length };
    }
    if (!best) return waiting;
    const { r, translation: [tx, ty, tz], curve, scale } = best;
    second.intrinsics = { ...k, fx: k.fx * scale, fy: k.fy * scale };
    const row = (x: number, y: number, z: number, offset = 0) => [x, y, z, offset - (x * tx + y * ty + z * tz)];
    second.worldFromCamera = [...row(r[0], r[3], r[6]), ...row(-r[1], -r[4], -r[7], settings.cameraHeight),
      ...row(-r[2], -r[5], -r[8]), 0, 0, 0, 1];
    if (!second.worldFromCamera.every(Number.isFinite) || Math.hypot(tx, ty, tz) < 0.015) return waiting;
    second.inverseDepth = curve;
    return { cameras: [first, second], anchors: best.count };
  } catch {
    return waiting;
  } finally {
    [basis, inliers, translation, rotation, distortion, matrix, image, object].forEach(mat => mat.delete());
  }
}

export { loadOpenCV };
