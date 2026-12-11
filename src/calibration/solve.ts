import cvModule from '@techstark/opencv-js';
import type { Mat, MatVector, Size, TermCriteria } from '@techstark/opencv-js';
import type { CameraCalibration } from '../core/types';
import { boardCorner, BOARD_COLUMNS, BOARD_ROWS, MARKER_METERS, SQUARE_METERS, type CalibrationPair } from './board';

type Disposable = { delete(): void };
interface CharucoDetector extends Disposable {
  detectBoard(image: Mat, corners: Mat, ids: Mat): void;
}
type OpenCV = typeof cvModule & {
  then?: (ready: (cv: OpenCV) => void, reject: (error: unknown) => void) => void;
  onRuntimeInitialized?: () => void;
  getPredefinedDictionary(type: number): Disposable;
  DICT_4X4_50: number;
  aruco_CharucoBoard: new (size: Size, square: number, marker: number, dictionary: Disposable, ids: Mat) => Disposable;
  aruco_CharucoDetector: new (board: Disposable, charuco: Disposable, detector: Disposable, refine: Disposable) => CharucoDetector;
  aruco_CharucoParameters: new () => Disposable;
  aruco_DetectorParameters: new () => Disposable;
  aruco_RefineParameters: new (distance: number, errorRate: number, checkOrders: boolean) => Disposable;
  calibrateCameraExtended(objects: MatVector, images: MatVector, size: Size, matrix: Mat, distortion: Mat,
    rotations: MatVector, translations: MatVector, intrinsicsError: Mat, extrinsicsError: Mat, perViewError: Mat, flags: number, criteria: TermCriteria): number;
};

interface BoardView {
  width: number;
  height: number;
  ids: number[];
  pixels: number[];
}
type Lens = Omit<CameraCalibration, 'id' | 'worldFromCamera'>;

export function loadOpenCV(): Promise<{ cv: OpenCV }> {
  const binding = cvModule as OpenCV;
  // This runtime is a thenable whose callback receives itself. Wrap it to avoid resolving it recursively.
  return new Promise((resolve, reject) => {
    if (binding.Mat) resolve({ cv: binding });
    else if (binding.then) binding.then(cv => resolve({ cv }), reject);
    else binding.onRuntimeInitialized = () => resolve({ cv: binding });
  });
}

export function createBoardDetector(cv: OpenCV) {
  const dictionary = cv.getPredefinedDictionary(cv.DICT_4X4_50);
  const ids = new cv.Mat();
  const board = new cv.aruco_CharucoBoard({ width: BOARD_COLUMNS, height: BOARD_ROWS }, SQUARE_METERS, MARKER_METERS, dictionary, ids);
  const charuco = new cv.aruco_CharucoParameters();
  const detection = new cv.aruco_DetectorParameters();
  const refine = new cv.aruco_RefineParameters(10, 3, true);
  const detector = new cv.aruco_CharucoDetector(board, charuco, detection, refine);
  [refine, detection, charuco, board, ids, dictionary].forEach(object => object.delete());
  return detector;
}

export function detectBoard(cv: OpenCV, detector: CharucoDetector, image: ImageData): BoardView {
  const rgba = cv.matFromImageData(image);
  const gray = new cv.Mat(), corners = new cv.Mat(), ids = new cv.Mat();
  try {
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    detector.detectBoard(gray, corners, ids);
    return { width: image.width, height: image.height, ids: Array.from(ids.data32S), pixels: Array.from(corners.data32F) };
  } finally {
    [ids, corners, gray, rgba].forEach(object => object.delete());
  }
}

/** RMS movement in pixels across the corners that both observations contain. */
export function boardMovement(first: BoardView, second: BoardView): number {
  let sum = 0, count = 0;
  first.ids.forEach((id, i) => {
    const j = second.ids.indexOf(id);
    if (j < 0) return;
    sum += (first.pixels[2 * i] - second.pixels[2 * j]) ** 2 + (first.pixels[2 * i + 1] - second.pixels[2 * j + 1]) ** 2;
    count++;
  });
  return count >= 6 ? Math.sqrt(sum / count) : Infinity;
}

function points(cv: OpenCV, view: BoardView, squareMeters = SQUARE_METERS): [Mat, Mat] {
  return [cv.matFromArray(view.ids.length, 1, cv.CV_32FC3, view.ids.flatMap(id => boardCorner(id, squareMeters))),
    cv.matFromArray(view.ids.length, 1, cv.CV_32FC2, view.pixels)];
}

export function fitLens(cv: OpenCV, views: BoardView[]): Lens {
  const { width, height } = views[0];
  const objects = new cv.MatVector(), images = new cv.MatVector();
  const rotations = new cv.MatVector(), translations = new cv.MatVector();
  const matrix = new cv.Mat(), distortion = new cv.Mat(), intrinsicsError = new cv.Mat(), extrinsicsError = new cv.Mat(), perViewError = new cv.Mat();
  const rotationMatrix = new cv.Mat();
  try {
    for (const view of views) {
      const [object, image] = points(cv, view);
      objects.push_back(object);
      images.push_back(image);
      object.delete();
      image.delete();
    }
    const criteria = new cv.TermCriteria(3, 45, 1e-8);
    const error = cv.calibrateCameraExtended(objects, images, { width, height }, matrix, distortion,
      rotations, translations, intrinsicsError, extrinsicsError, perViewError, cv.CALIB_FIX_K3, criteria);
    const [fx, , cx, , fy, cy] = matrix.data64F;
    const coefficients = Array.from(distortion.data64F);
    if (![error, fx, fy, cx, cy, ...coefficients].every(Number.isFinite) || error > 2
      || fx < width * 0.3 || fx > width * 3 || fy < width * 0.3 || fy > width * 3
      || cx < width * 0.1 || cx > width * 0.9 || cy < height * 0.1 || cy > height * 0.9) {
      throw new Error('Calibration could not fit the lenses. Try again with sharper views and a wider range of board angles.');
    }
    const tiltX: number[] = [], tiltY: number[] = [];
    for (let i = 0; i < rotations.size(); i++) {
      const rotation = rotations.get(i);
      cv.Rodrigues(rotation, rotationMatrix);
      rotation.delete();
      tiltX.push(rotationMatrix.data64F[2]);
      tiltY.push(rotationMatrix.data64F[5]);
    }
    if ([tiltX, tiltY].some(values => Math.max(...values) - Math.min(...values) < 0.16)) {
      throw new Error('Try again and tilt the board both side to side and up and down.');
    }
    return { width, height, intrinsics: { fx, fy, cx, cy }, distortion: coefficients };
  } finally {
    [rotationMatrix, perViewError, extrinsicsError, intrinsicsError, distortion, matrix, translations, rotations, images, objects].forEach(object => object.delete());
  }
}

export function fitFloorPose(cv: OpenCV, lens: Lens, view: BoardView, id: string, squareMeters = SQUARE_METERS): CameraCalibration {
  const { fx, fy, cx, cy } = lens.intrinsics;
  const [object, image] = points(cv, view, squareMeters);
  const matrix = cv.matFromArray(3, 3, cv.CV_64F, [fx, 0, cx, 0, fy, cy, 0, 0, 1]);
  const distortion = cv.matFromArray(1, 5, cv.CV_64F, lens.distortion!);
  const rotation = new cv.Mat(), translation = new cv.Mat(), rotationMatrix = new cv.Mat(), reprojected = new cv.Mat();
  try {
    if (!cv.solvePnP(object, image, matrix, distortion, rotation, translation)) throw new Error('Could not locate the floor board.');
    cv.projectPoints(object, rotation, translation, matrix, distortion, reprojected);
    const squared = view.pixels.reduce((error, pixel, i) => error + (pixel - reprojected.data32F[i]) ** 2, 0);
    if (!Number.isFinite(squared) || Math.sqrt(squared / view.ids.length) > 2.5) throw new Error('Floor board reprojection error is too high.');
    cv.Rodrigues(rotation, rotationMatrix);
    const r = rotationMatrix.data64F;
    const [tx, ty, tz] = translation.data64F;
    if (tz <= 0) throw new Error('The floor board must be in front of both cameras.');
    const row = (x: number, y: number, z: number) => [x, y, z, -(x * tx + y * ty + z * tz)];
    // Invert OpenCV's board-to-camera pose, then map board +X, +Y and +Z to room +X, +Z and −Y.
    const w = [...row(r[0], r[3], r[6]), ...row(-r[2], -r[5], -r[8]), ...row(r[1], r[4], r[7]), 0, 0, 0, 1];
    if (!w.every(Number.isFinite) || w[7] < 0.05) throw new Error('Place the board flat below both cameras, with its pattern facing up.');
    return { ...lens, id, worldFromCamera: w };
  } finally {
    [reprojected, rotationMatrix, translation, rotation, distortion, matrix, image, object].forEach(value => value.delete());
  }
}

/** Keep the floor at y=0 and orient the viewer along Camera 1's horizontal heading. */
export function orientRoom(cameras: CalibrationPair): CalibrationPair {
  const [first, second] = cameras.map(camera => camera.worldFromCamera);
  if (Math.hypot(first[3] - second[3], first[7] - second[7], first[11] - second[11]) < 0.03) {
    throw new Error('Move the cameras at least 3 cm apart, then recalibrate.');
  }
  const heading = Math.hypot(first[2], first[10]);
  if (heading < 0.1) throw new Error('Point Camera 1 into the room so its forward direction can be determined.');
  const backX = -first[2] / heading, backZ = -first[10] / heading;
  const orient = (camera: CameraCalibration) => {
    const w = camera.worldFromCamera;
    const x = [w[0], w[1], w[2], w[3] - first[3]];
    const z = [w[8], w[9], w[10], w[11] - first[11]];
    return { ...camera, worldFromCamera: [...x.map((value, i) => backZ * value - backX * z[i]),
      ...w.slice(4, 8), ...x.map((value, i) => backX * value + backZ * z[i]), 0, 0, 0, 1] };
  };
  return [orient(cameras[0]), orient(cameras[1])];
}
