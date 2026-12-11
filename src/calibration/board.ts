import type { CameraCalibration, Vec3 } from '../core/types';

// Matches the printable ChArUco checkerboard in public/calibration.
export const BOARD_COLUMNS = 7;
export const BOARD_ROWS = 5;
export const SQUARE_METERS = 0.035;
export const MARKER_METERS = 0.025;
export const CALIBRATION_VIEWS = 12;

export type CalibrationPair = [CameraCalibration, CameraCalibration];
export type CalibrationMessage =
  | { type: 'sample'; accepted: number; message: string }
  | { type: 'floor'; message: string }
  | { type: 'result'; cameras: CalibrationPair }
  | { type: 'error'; message: string };

export function screenSquareMeters(widthMillimeters: string): number | undefined {
  const width = Number(widthMillimeters);
  return Number.isFinite(width) && width >= 1 && width <= 1000 ? width / (1000 * BOARD_COLUMNS) : undefined;
}

export interface CalibrationSample {
  images: [ImageData, ImageData];
  squareMeters: number;
  screen: boolean;
}

export function boardCorner(id: number, squareMeters = SQUARE_METERS): Vec3 {
  const width = BOARD_COLUMNS - 1;
  return [(id % width + 1) * squareMeters, (Math.floor(id / width) + 1) * squareMeters, 0];
}
