import test from 'node:test';
import assert from 'node:assert/strict';
import { boardCorner, CALIBRATION_VIEWS, screenSquareMeters } from '../src/calibration/board';
import { fitFloorPose, fitLens, loadOpenCV, orientRoom } from '../src/calibration/solve';
import { backprojectCalibrated } from '../src/core/projection';
import type { Vec3 } from '../src/core/types';

const frame = { width: 640, height: 480 };
const intrinsics = { fx: 600, fy: 620, cx: 323, cy: 237 };
const ids = Array.from({ length: 24 }, (_, index) => index);

function imagePoint([x, y, z]: Vec3): [number, number] {
  return [intrinsics.cx + x / z * intrinsics.fx, intrinsics.cy + y / z * intrinsics.fy];
}

function view(toCamera: (point: Vec3) => Vec3) {
  return { ...frame, ids, pixels: ids.flatMap(id => imagePoint(toCamera(boardCorner(id)))) };
}

function close(actual: number, expected: number, tolerance = 0.001) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('calibrates two lenses and aligns their rays in a shared room frame', async () => {
  const { cv } = await loadOpenCV();
  const views = Array.from({ length: CALIBRATION_VIEWS }, (_, i) => {
    const roll = (i % 4 - 1.5) * 0.21, tilt = (Math.floor(i / 4) - 1) * 0.24;
    const cx = Math.cos(roll), sx = Math.sin(roll), cy = Math.cos(tilt), sy = Math.sin(tilt);
    return view(([x, y]) => [x * cy + y * sx * sy - 0.21 + i % 3 * 0.1,
      y * cx - 0.1 + i % 4 * 0.04, -x * sy + y * sx * cy + 0.6 + (i % 5) * 0.09]);
  });
  const lens = fitLens(cv, views);
  close(lens.intrinsics.fx, intrinsics.fx, 0.05);
  close(lens.intrinsics.fy, intrinsics.fy, 0.05);

  // Two cameras at different positions, both aimed 26° down toward the floor board.
  const angle = 0.45, cosine = Math.cos(angle), sine = Math.sin(angle);
  const fromBoard = (offset: number) => ([x, y, z]: Vec3): Vec3 => [x - offset, cosine * (0.65 + z) - sine * (1.5 - y), sine * (0.65 + z) + cosine * (1.5 - y)];
  const firstView = view(fromBoard(-0.2)), secondView = view(fromBoard(0.2));
  const rig = orientRoom([fitFloorPose(cv, lens, firstView, 'cam-1'), fitFloorPose(cv, lens, secondView, 'cam-2')]);
  close(rig[0].worldFromCamera[3], 0);
  close(rig[0].worldFromCamera[7], 0.65);
  close(rig[1].worldFromCamera[3], 0.4);

  const point: Vec3 = [0.1, 0.1, 0];
  const unprojected = rig.map((camera, index) => {
    const cameraPoint = fromBoard(index === 0 ? -0.2 : 0.2)(point);
    const [u, v] = imagePoint(cameraPoint);
    return backprojectCalibrated(u, v, cameraPoint[2], frame.width, frame.height, camera);
  });
  unprojected.forEach(([x, y, z]) => { close(x, 0.3); close(y, 0); close(z, -1.4); });
});

test('recovers camera separation at two measured screen widths', async () => {
  const { cv } = await loadOpenCV();
  const lens = { ...frame, intrinsics, distortion: [0, 0, 0, 0, 0] };
  const angle = 0.45, cosine = Math.cos(angle), sine = Math.sin(angle);
  const floor = (offset: number) => view(([x, y, z]) =>
    [x - offset, cosine * (0.65 + z) - sine * (1.5 - y), sine * (0.65 + z) + cosine * (1.5 - y)]);
  for (const width of ['105', '175']) {
    const square = screenSquareMeters(width);
    assert.ok(square);
    const rig = orientRoom([fitFloorPose(cv, lens, floor(-0.2), 'cam-1', square), fitFloorPose(cv, lens, floor(0.2), 'cam-2', square)]);
    close(rig[1].worldFromCamera[3], 0.4 * Number(width) / 245);
  }
  for (const invalid of ['', '0', '-35', 'Infinity', 'abc', '1001']) {
    assert.equal(screenSquareMeters(invalid), undefined);
  }
});
