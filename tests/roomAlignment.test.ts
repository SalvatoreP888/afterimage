import test from 'node:test';
import assert from 'node:assert/strict';
import { loadOpenCV, solveRoomPose, type RoomAnchor, type RoomFrame } from '../src/calibration/roomAlignment';
import { RoomStability } from '../src/core/RoomStability';
import { TemporalSplatMap } from '../src/core/TemporalSplatMap';
import { backprojectCalibrated } from '../src/core/projection';

test('room features recover relative pose and bring both depth rays to the same point', async () => {
  const { cv } = await loadOpenCV();
  const width = 192, height = 144;
  const settings = { near: 0.5, far: 5, horizontalFov: 65, cameraHeight: 1.4 };
  const f = width / (2 * Math.tan(65 * Math.PI / 360));
  const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
  const frame: RoomFrame = { width, height, depth: new Float32Array(width * height), rgba: new Uint8ClampedArray(width * height * 4) };
  const anchors: RoomAnchor[] = [];
  const depth = (z: number) => (1 / z - 0.2) / 1.8;
  for (let i = 0; i < 48; i++) {
    const u = 26 + i % 8 * 19, v = 23 + Math.floor(i / 8) * 17;
    const z = 1.1 + (i * 13 % 17) * 0.11;
    anchors.push({ first: [u, v], second: [u - 0.22 * f / z, v], firstDepth: depth(z), secondDepth: (1 / z - 0.24) / 1.2 });
  }
  assert.ok('message' in solveRoomPose(cv, anchors.slice(0, 10), [frame, frame], settings));
  const result = solveRoomPose(cv, anchors, [frame, frame], settings);
  assert.ok('cameras' in result, JSON.stringify(result));
  assert.ok(Math.abs(result.cameras[1].worldFromCamera[3] - 0.22) < 0.01);
  const a = anchors[24];
  const room1 = backprojectCalibrated(...a.first, 1 / (0.2 + 1.8 * a.firstDepth), width, height, result.cameras[0]);
  const [offset, slope] = result.cameras[1].inverseDepth!;
  const room2 = backprojectCalibrated(...a.second, 1 / (offset + slope * a.secondDepth), width, height, result.cameras[1]);
  assert.ok(Math.hypot(...room1.map((value, i) => value - room2[i])) < 0.02);
});

test('fixed background preserves its depth through movement, person occlusion, and model drift', () => {
  const room = new RoomStability();
  function classify(timestamp: number, color: number, depth: number, mask = 0) {
    return room.classify({ timestamp, width: 1, height: 1, rgba: new Uint8ClampedArray([color, color, color, 255]),
      depth: new Float32Array([depth]), mask: new Float32Array([mask]), inferenceMs: 0, backend: 'test' })(0)!;
  }
  for (let i = 0; i < 4; i++) assert.equal(classify(i / 2, 30, 0.5).dynamic, true);
  assert.equal(classify(2, 30, 0.5).fixed, true);
  assert.equal(classify(3, 130, 0.4).dynamic, true);
  assert.equal(classify(4, 30, 0.1, 0.7).dynamic, true);
  assert.deepEqual(classify(5, 30, 0.2), { fixed: true, dynamic: false, depth: 0.5 });
  const map = new TemporalSplatMap({ capacity: 2 });
  map.ingest([{ position: [0, 0, 0], color: [1, 1, 1], radius: 0.01, confidence: 1, dynamic: false, fixed: true }], 1);
  for (let i = 1; i <= 3; i++) map.ingest([{ position: [i, 0, 0], color: [1, 1, 1], radius: 0.01, confidence: 1, dynamic: true }], i + 1);
  map.prune(60, { halfLife: 1, motionHalfLife: 0.4, fadeIn: 0, splatSize: 1 });
  assert.equal(map.count, 1);
  assert.equal(map.buffers().fixed[0], 1);
});
