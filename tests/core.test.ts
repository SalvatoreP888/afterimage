import test from 'node:test';
import assert from 'node:assert/strict';
import { TemporalSplatMap, opacityAt } from '../src/core/TemporalSplatMap';
import { backproject, depthToDistance, projectFrame } from '../src/core/projection';
import { sampleDemo } from '../src/core/demo';
import type { DepthFrame, FadeSettings, SplatSample } from '../src/core/types';
import { COLOR_RAMPS, DEPTH_PREVIEW_COLORS, fitVisibleScene, rampAt } from '../src/scene/visualization';

const fade: FadeSettings = { halfLife: 4, motionHalfLife: 0.5, fadeIn: 0, splatSize: 1 };
const point = (x = 0, dynamic = false): SplatSample => ({ position: [x, 1, -2], color: [0.5, 0.8, 0.7], radius: 0.03, confidence: 1, dynamic });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test('opacity is tied to last observation, obeys half-life, and separates moving subjects', () => {
  close(opacityAt(0, 0, 1, false, 4, fade), 0.5);
  close(opacityAt(0, 3, 1, false, 4, fade), Math.pow(0.5, 0.25));
  close(opacityAt(0, 0, 1, true, 0.5, fade), 0.5);
  close(opacityAt(0, 0, 0.4, false, 4, fade), 0.2);
});

test('fresh cells fade in smoothly and are not pruned before appearing', () => {
  const settings = { ...fade, fadeIn: 0.2 };
  close(opacityAt(10, 10, 1, false, 10, settings), 0);
  const map = new TemporalSplatMap(); map.ingest([point()], 10); map.prune(10, settings);
  assert.equal(map.count, 1);
  assert.ok(opacityAt(10, 10.1, 1, false, 10.1, settings) > 0.49);
});

test('voxel cache fuses repeated observations, retains birth time, rejects stale writes', () => {
  const map = new TemporalSplatMap({ voxelSize: 0.1 });
  map.ingest([point()], 1); map.ingest([point(0.01)], 2); map.ingest([point(0.02)], 0.5);
  assert.equal(map.count, 1);
  const buffers = map.buffers();
  close(buffers.born[0], 1); close(buffers.lastSeen[0], 2);
  assert.ok(buffers.positions[0] < 0.01);
});

test('capacity evicts least recently observed cells and memory remains bounded', () => {
  const map = new TemporalSplatMap({ capacity: 2, voxelSize: 0.1 });
  map.ingest([point(0), point(1)], 1); map.ingest([point(0)], 2); map.ingest([point(2)], 3);
  assert.equal(map.count, 2);
  const xs = Array.from(map.buffers().positions).filter((_, i) => i % 3 === 0);
  assert.deepEqual(xs.sort(), [0, 2]);
  map.prune(40, fade); assert.equal(map.count, 0);
});

test('static and dynamic observations in one voxel do not erase one another', () => {
  const map = new TemporalSplatMap(); map.ingest([point(0), point(0, true)], 1);
  assert.equal(map.count, 2); map.prune(6, fade); assert.equal(map.count, 1);
  close(map.buffers().dynamic[0], 0);
});

test('inverse-depth endpoints and pinhole signs are consistent with room coordinates', () => {
  close(depthToDistance(0, 0.5, 5), 5); close(depthToDistance(1, 0.5, 5), 0.5);
  const center = backproject(49.5, 39.5, 2, 100, 80, 90, 1.3);
  assert.deepEqual(center, [0, 1.3, -2]);
  const corner = backproject(99.5, -0.5, 2, 100, 80, 90, 1.3);
  close(corner[0], 2); close(corner[1], 2.9);
});

test('diagnostic palettes preserve their endpoints across the viewer and depth preview', () => {
  for (const mode of ['depth', 'recency'] as const) {
    const [first, middle, last] = COLOR_RAMPS[mode];
    assert.deepEqual(rampAt(mode, -1), first);
    assert.deepEqual(rampAt(mode, 0.5), middle);
    assert.deepEqual(rampAt(mode, 2), last);
  }
  assert.deepEqual(DEPTH_PREVIEW_COLORS[0], COLOR_RAMPS.depth[0]);
  assert.deepEqual(DEPTH_PREVIEW_COLORS.at(-1), COLOR_RAMPS.depth[2]);
});

test('projection rejects malformed frames and person-only requires a real mask', () => {
  const frame: DepthFrame = { width: 8, height: 8, depth: new Float32Array(64).fill(0.5), rgba: new Uint8ClampedArray(256).fill(200), timestamp: 5, inferenceMs: 10, backend: 'test' };
  const settings = { near: 0.5, far: 5, horizontalFov: 70, cameraHeight: 1.3, stride: 1, personOnly: true };
  assert.equal(projectFrame(frame, settings).samples.length, 0);
  assert.equal(projectFrame({ ...frame, mask: new Float32Array(64).fill(1) }, settings).samples.length, 36);
  assert.throws(() => projectFrame({ ...frame, depth: new Float32Array(1) }, settings));
});

test('PLY is a point-cloud snapshot with valid vertex count and age properties', () => {
  const map = new TemporalSplatMap(); map.ingest([point()], 1);
  const ply = map.exportPLY(2, fade);
  assert.match(ply, /element vertex 1/); assert.match(ply, /property float age_seconds/);
  const row = ply.split('end_header\n')[1].trim().split(' ');
  assert.equal(row.length, 10); close(Number(row[8]), 1);
});

test('demo is deterministic, contains finite surface geometry, and moves its tracked subject', () => {
  const a = sampleDemo(1), b = sampleDemo(2);
  assert.ok(a.surfaces[0].points.length > 5000);
  assert.ok(a.surfaces.some(s => s.person)); assert.ok(a.surfaces.some(s => !s.person));
  assert.notEqual(a.track.position[0], b.track.position[0]);
  assert.equal(a.track.joints?.length, 33);
  assert.ok(a.surfaces.every(s => s.positions.every(Number.isFinite)));
  assert.deepEqual(a.track, sampleDemo(1).track);
});

test('scene fit ignores isolated outliers and faded cells and works in portrait', () => {
  const map = new TemporalSplatMap({ voxelSize: 0.01 });
  assert.equal(fitVisibleScene(map.buffers(), 10, fade, 1), undefined);
  map.ingest([point(-200)], 0);
  map.ingest([...Array.from({ length: 80 }, (_, i) => point((i - 39.5) / 20)), point(200)], 60);
  const landscape = fitVisibleScene(map.buffers(), 60, fade, 1.5)!;
  const portrait = fitVisibleScene(map.buffers(), 60, fade, 0.65)!;
  assert.ok(Math.abs(landscape.center[0]) < 0.1);
  close(landscape.center[2], -2);
  assert.ok(landscape.distance < 10 && portrait.distance > landscape.distance);
});
