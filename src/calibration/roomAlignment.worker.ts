import { loadOpenCV, solveRoomPose, type RoomAnchor, type RoomFrame, type RoomRequest, type RoomResult } from './roomAlignment';

const ready = loadOpenCV();
let previous: RoomRequest['frames'] | undefined;
let candidate: Extract<RoomResult, { cameras: unknown }> | undefined;
const scope = self as unknown as { onmessage: (event: MessageEvent<RoomRequest>) => void; postMessage: (result: RoomResult) => void };

function stableDepth(frame: RoomFrame, earlier: RoomFrame, x: number, y: number): number | undefined {
  const { width, height } = frame;
  if (width !== earlier.width || height !== earlier.height || x < 2 || y < 2 || x >= width - 2 || y >= height - 2) return;
  const i = y * width + x;
  const depth = frame.depth[i];
  if (!Number.isFinite(depth)) return;
  let change = 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const index = i + dy * width + dx;
    if ((frame.mask?.[index] ?? 0) > 0.18 || (earlier.mask?.[index] ?? 0) > 0.18) return;
    for (let channel = 0; channel < 3; channel++) change += Math.abs(frame.rgba[index * 4 + channel] - earlier.rgba[index * 4 + channel]);
  }
  if (change / 75 > 12 || Math.abs(depth - earlier.depth[i]) > 0.07) return;
  return depth;
}

async function match(frames: RoomRequest['frames'], older: RoomRequest['frames']): Promise<RoomAnchor[]> {
  const { cv } = await ready;
  const orb = new cv.ORB(1400, 1.2, 8, 15, 0, 2, cv.ORB_HARRIS_SCORE, 21, 12);
  const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const mask = new cv.Mat();
  const matches = new cv.DMatchVectorVector();
  const reverse = new cv.DMatchVectorVector();
  const features = frames.map(() => ({ rgba: new cv.Mat(), gray: new cv.Mat(), points: new cv.KeyPointVector(), desc: new cv.Mat() }));
  try {
    features.forEach(({ rgba, gray, points, desc }, i) => {
      const frame = frames[i].detail ?? frames[i];
      rgba.create(frame.height, frame.width, cv.CV_8UC4);
      rgba.data.set(frame.rgba);
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
      orb.detectAndCompute(gray, mask, points, desc);
    });
    const [first, second] = features;
    if (first.desc.rows < 2 || second.desc.rows < 2) return [];
    matcher.knnMatch(first.desc, second.desc, matches, 2);
    matcher.knnMatch(second.desc, first.desc, reverse, 2);
    const best = (list: typeof matches, index: number) => {
      const items = list.get(index);
      try {
        if (items.size() < 2) return;
        const a = items.get(0), b = items.get(1);
        if (a.distance < 55 && a.distance < b.distance * 0.8) return a;
      } finally { items.delete(); }
    };
    const anchors: RoomAnchor[] = [];
    // PnP, depth stability and person masking use the smaller depth grid.
    const depthPixel = (frame: RoomFrame, p: { x: number; y: number }) => frame.detail ? {
      x: (p.x + .5) * frame.width / frame.detail.width - .5,
      y: (p.y + .5) * frame.height / frame.detail.height - .5,
    } : p;
    const used = new Set<number>();
    for (let i = 0; i < matches.size(); i++) {
      const pair = best(matches, i);
      if (!pair || best(reverse, pair.trainIdx)?.trainIdx !== pair.queryIdx) continue;
      const a = depthPixel(frames[0], first.points.get(pair.queryIdx).pt);
      const b = depthPixel(frames[1], second.points.get(pair.trainIdx).pt);
      const cell = Math.floor(a.y / 3) * frames[0].width + Math.floor(a.x / 3);
      if (used.has(cell)) continue;
      const d1 = stableDepth(frames[0], older[0], Math.round(a.x), Math.round(a.y));
      const d2 = stableDepth(frames[1], older[1], Math.round(b.x), Math.round(b.y));
      if (d1 === undefined || d2 === undefined) continue;
      used.add(cell);
      anchors.push({ first: [a.x, a.y], second: [b.x, b.y], firstDepth: d1, secondDepth: d2 });
      if (anchors.length === 250) break;
    }
    return anchors;
  } finally {
    for (const feature of features) Object.values(feature).forEach(value => value.delete());
    [reverse, matches, mask, matcher, orb].forEach(value => value.delete());
  }
}

scope.onmessage = async ({ data }) => {
  const earlier = previous;
  previous = data.frames;
  try {
    if (!earlier) {
      scope.postMessage({ message: 'Checking which room details stay still…' });
      return;
    }
    const anchors = await match(data.frames, earlier);
    const { cv } = await ready;
    const result = solveRoomPose(cv, anchors, data.frames, data.settings);
    if ('message' in result) {
      candidate = undefined;
      scope.postMessage(result);
      return;
    }
    const first = candidate?.cameras[1].worldFromCamera;
    const next = result.cameras[1].worldFromCamera;
    candidate = result;
    if (!first || first.some((value, i) => Math.abs(value - next[i]) > (i % 4 === 3 ? 0.14 : 0.12))) {
      scope.postMessage({ message: 'Found room anchors. Checking that the alignment stays consistent…' });
      return;
    }
    scope.postMessage(result);
  } catch {
    scope.postMessage({ message: 'Room alignment could not process these frames. Checking the next views…' });
  }
};
