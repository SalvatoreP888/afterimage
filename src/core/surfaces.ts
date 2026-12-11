import { RoomStability } from './RoomStability';
import { backproject, backprojectCalibrated, depthToDistance, trackPose } from './projection';
import type { CameraCalibration, CaptureSettings, DepthFrame, TrackState } from './types';

/** Indices reference the original image grid, including gaps. Only 'points' are valid vertices. */
export interface Surface {
  positions: Float32Array;
  rgb: Uint8Array;
  points: Uint32Array;
  triangles: Uint32Array;
  person: boolean;
  seen?: Float32Array;
}
export interface Observation {
  room: Surface;
  person: Surface;
  track?: TrackState;
  timestamp: number;
}

function grid(count: number, person: boolean): Surface {
  return { positions: new Float32Array(3 * count), rgb: new Uint8Array(3 * count),
    points: new Uint32Array(count), triangles: new Uint32Array(count * 6), seen: new Float32Array(count), person };
}

// Keep surfaces disconnected at silhouettes, invalid predictions and depth jumps.
// Use the shorter diagonal so that a single missing corner leaves one good triangle.
function connect(surface: Surface, distance: Float32Array, width: number, height: number) {
  const triangles = surface.triangles;
  let n = 0, count = 0;
  function triangle(a: number, b: number, c: number) {
    const low = Math.min(distance[a], distance[b], distance[c]);
    if (low <= 0) return;
    const high = Math.max(distance[a], distance[b], distance[c]);
    // Constant changes in inverse depth cover larger distances on a receding floor.
    if (high-low > .028 + low*.075 && (high > low*1.27 || 1/low - 1/high > .085)) return;
    triangles[n++] = a; triangles[n++] = b; triangles[n++] = c;
  }
  for (let i = 0; i < width * height; i++) {
    if (distance[i]) surface.points[count++] = i;
    if (i < width || i % width === 0) continue;
    const a = i - width - 1, b = i - width, c = i - 1;
    if (distance[a] && distance[i] && (!distance[b] || !distance[c] ||
      Math.abs(distance[a] - distance[i]) < Math.abs(distance[b] - distance[c]))) {
      triangle(a, c, i); triangle(a, i, b);
    } else {
      triangle(a, c, b); triangle(b, c, i);
    }
  }
  surface.triangles = triangles.subarray(0, n);
  surface.points = surface.points.subarray(0, count);
}

/** One learned background and one current foreground per stationary camera. */
export class CameraSurface {
  private stable = new RoomStability();
  private width = 0;
  private height = 0;
  private background = grid(0, false);
  private ranges = new Float32Array(0);
  private last?: Observation;

  update(frame: DepthFrame, settings: CaptureSettings, camera?: CameraCalibration): Observation {
    const { width, height, depth, rgba, mask, timestamp } = frame;
    if (this.last && timestamp <= this.last.timestamp) return this.last;
    const count = width * height;
    if (!count || depth.length !== count || rgba.length !== count * 4 || (mask && mask.length !== count)) {
      throw new Error('Depth frame dimensions do not match its buffers.');
    }
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.ranges = new Float32Array(count);
      this.background = grid(count, false);
    }
    const classify = this.stable.classify(frame);
    const fixed = this.background;
    const room = grid(count, false), person = grid(count, true);
    room.positions.set(fixed.positions);
    room.rgb.set(fixed.rgb);
    room.seen!.set(fixed.seen!);
    const ranges = this.ranges.slice(), foreground = new Float32Array(count);
    const positionAt = (u: number, v: number, d: number) => camera
      ? backprojectCalibrated(u, v, d, width, height, camera)
      : backproject(u, v, d, width, height, settings.horizontalFov, settings.cameraHeight);
    const distanceAt = (value: number) => camera?.inverseDepth
      ? 1 / (camera.inverseDepth[0] + camera.inverseDepth[1] * value)
      : depthToDistance(value, settings.near, settings.far);
    for (let i = 0; i < count; i++) {
      const observation = classify(i);
      if (!observation) continue;
      const confidence = mask?.[i] ?? 0;
      if (confidence > 0.18 && confidence < 0.55) continue;
      const isPerson = confidence >= 0.55;
      const d = distanceAt(observation.depth);
      if (!Number.isFinite(d) || d <= 0) continue;
      const p = positionAt(i % width, Math.floor(i / width), d);
      if (!p.every(Number.isFinite)) continue;
      const layer = isPerson ? person : room;
      (isPerson ? foreground : ranges)[i] = d;
      const k = 3 * i;
      layer.positions.set(p, k);
      layer.seen![i] = timestamp;
      for (let c = 0; c < 3; c++) layer.rgb[k + c] = rgba[i * 4 + c];
      if (observation.fixed && !isPerson) {
        this.ranges[i] = d;
        fixed.positions.set(p, k);
        fixed.seen![i] = timestamp;
        for (let c = 0; c < 3; c++) fixed.rgb[k + c] = layer.rgb[k + c];
      }
    }
    connect(room, ranges, width, height);
    connect(person, foreground, width, height);
    return this.last = { room, person, timestamp, track: trackPose(frame, positionAt, distanceAt) };
  }
}

export interface SceneData { surfaces: Surface[]; track?: TrackState; timestamp: number; demo: boolean }

export function combineViews(views: Map<string, Observation>, personOnly: boolean): SceneData {
  const cameras = ['cam-1','cam-2'].map(id => views.get(id)).filter((view): view is Observation => !!view);
  const timestamp = Math.max(0, ...cameras.map(view => view.timestamp));
  const current = cameras.filter(view => timestamp - view.timestamp <= 1);
  // Independent webcams are not synchronized. Choose a single current silhouette
  // and its matching track instead of drawing the same person in two places.
  const subject = current.find(view => view.track && view.person.points.length)
    ?? current.find(view => view.person.points.length) ?? current.find(view => view.track);
  const surfaces = personOnly ? [] : cameras.map(view => view.room);
  if (subject) surfaces.push(subject.person);
  return { surfaces, track: subject?.track, timestamp, demo: false };
}

export function exportSurfacePLY(data: SceneData): string {
  const rows: string[] = [];
  for (const surface of data.surfaces) {
    const { positions, rgb, seen, person } = surface;
    for (const i of surface.points) {
      const k = i * 3;
      const age = seen ? Math.max(0, data.timestamp - seen[i]) : 0;
      rows.push(`${positions[k].toFixed(5)} ${positions[k+1].toFixed(5)} ${positions[k+2].toFixed(5)} ${rgb[k]} ${rgb[k+1]} ${rgb[k+2]} 255 0.01 ${age.toFixed(4)} ${person ? 1 : 0}`);
    }
  }
  return ['ply', 'format ascii 1.0', 'comment Afterimage surface samples, approximate scale',
    'comment Coordinates: right +X, up +Y, backward +Z',
    `element vertex ${rows.length}`, 'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue', 'property uchar alpha',
    'property float radius', 'property float age_seconds', 'property uchar dynamic', 'end_header', ...rows, ''].join('\n');
}
