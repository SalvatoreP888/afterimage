import { CALIBRATION_VIEWS, type CalibrationMessage, type CalibrationSample } from './board';
import { boardMovement, createBoardDetector, detectBoard, fitFloorPose, fitLens, loadOpenCV, orientRoom } from './solve';

type BoardView = ReturnType<typeof detectBoard>;
type Lens = ReturnType<typeof fitLens>;
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CalibrationSample>) => void) | null;
  postMessage: (message: CalibrationMessage) => void;
};
const ready = loadOpenCV().then(({ cv }) => ({ cv, detector: createBoardDetector(cv) }));
const captured: [BoardView[], BoardView[]] = [[], []];
let lenses: [Lens, Lens] | undefined;
let still: [BoardView, BoardView] | undefined;
let stillCount = 0;

scope.onmessage = async ({ data }) => {
  try {
    const { cv, detector } = await ready;
    const { images, squareMeters, screen } = data;
    const target = screen ? 'screen' : 'checkerboard';
    const pair: [BoardView, BoardView] = [detectBoard(cv, detector, images[0]), detectBoard(cv, detector, images[1])];
    const changedSize = pair.some((view, i) => captured[i][0] &&
      (view.width !== captured[i][0].width || view.height !== captured[i][0].height));
    if (changedSize) throw new Error('Camera resolution changed. Restart calibration.');
    const visible = pair.every(view => view.ids.length >= 10);

    if (!lenses) {
      if (visible && pair.every((view, i) => captured[i].every(old => boardMovement(view, old) >= view.width * 0.035))) {
        captured[0].push(pair[0]);
        captured[1].push(pair[1]);
      }
      if (captured[0].length < CALIBRATION_VIEWS) {
        scope.postMessage({ type: 'sample', accepted: captured[0].length,
          message: visible ? 'Move and tilt the board through different positions in both views.' : `Show the ${target} clearly to both cameras.` });
        return;
      }
      lenses = [fitLens(cv, captured[0]), fitLens(cv, captured[1])];
      scope.postMessage({ type: 'floor', message: `Place the ${target} flat on the floor, pattern up, then hold it still in both views.` });
      return;
    }

    if (!visible) {
      still = undefined;
      stillCount = 0;
      scope.postMessage({ type: 'floor', message: `Keep the ${target} flat on the floor and visible to both cameras.` });
      return;
    }
    if (!still || pair.some((view, i) => boardMovement(view, still![i]) > 1.5)) {
      still = pair;
      stillCount = 0;
    }
    if (++stillCount < 4) {
      scope.postMessage({ type: 'floor', message: `Place the ${target} flat on the floor, pattern up, then hold it still in both views.` });
      return;
    }
    try {
      const cameras = orientRoom([fitFloorPose(cv, lenses[0], pair[0], 'cam-1', squareMeters), fitFloorPose(cv, lenses[1], pair[1], 'cam-2', squareMeters)]);
      scope.postMessage({ type: 'result', cameras });
    } catch (error) {
      still = undefined;
      stillCount = 0;
      scope.postMessage({ type: 'floor', message: error instanceof Error ? error.message : 'The board pose could not be calculated. Reposition it, then hold it still.' });
    }
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Calibration could not fit the lenses. Try again with clearer, more varied images of the board.' });
  }
};
