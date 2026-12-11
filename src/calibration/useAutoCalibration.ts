import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { SQUARE_METERS, type CalibrationMessage, type CalibrationPair, type CalibrationSample } from './board';

interface Rig {
  firstId: string;
  secondId: string;
  cameras: CalibrationPair;
}

export function useAutoCalibration(first: RefObject<HTMLVideoElement | null>, second: RefObject<HTMLVideoElement | null>,
  firstId: string, secondId: string, ready: boolean) {
  const [rig, setRig] = useState<Rig>();
  const [progress, setProgress] = useState<CalibrationMessage>();
  const [calibrating, setCalibrating] = useState(false);
  const [awaitingFloor, setAwaitingFloor] = useState(false);
  const run = useRef<{ firstId: string; secondId: string; stop(): void; beginFloor(): void } | null>(null);

  const stop = useCallback(() => {
    run.current?.stop();
    run.current = null;
    setCalibrating(false);
    setAwaitingFloor(false);
  }, []);

  useEffect(() => () => run.current?.stop(), []);
  useEffect(() => {
    if (run.current && (!ready || run.current.firstId !== firstId || run.current.secondId !== secondId)) {
      stop();
      setProgress(undefined);
    }
  }, [ready, firstId, secondId, stop]);

  const cancel = () => { stop(); setProgress(undefined); };

  const start = (squareMeters = SQUARE_METERS, screen = false) => {
    const videos = [first.current, second.current];
    if (!Number.isFinite(squareMeters) || squareMeters <= 0 || !ready || !firstId || !secondId || !videos[0] || !videos[1] || run.current) return;
    const streams = [videos[0], videos[1]];
    const canvases = streams.map(() => document.createElement('canvas'));
    const contexts = canvases.map(canvas => canvas.getContext('2d', { willReadFrequently: true }));
    if (contexts.some(context => !context)) {
      setProgress({ type: 'error', message: 'Could not read video frames for calibration.' });
      return;
    }
    let worker: Worker;
    try { worker = new Worker(new URL('./calibration.worker.ts', import.meta.url), { type: 'module' }); }
    catch { setProgress({ type: 'error', message: 'Could not start the calibration worker. Reload the app and try again.' }); return; }
    let timer: number | undefined;
    let replyTimeout: number | undefined;
    let floorConfirmed = false;
    const lastVideoTimes = [-1, -1];

    const failure = (message: string) => { stop(); setProgress({ type: 'error', message }); };
    const schedule = () => { timer = window.setTimeout(sample, 300); };
    const sample = () => {
      if (document.hidden || streams.some((video, i) => video.readyState < 2 || video.currentTime === lastVideoTimes[i])) {
        schedule();
        return;
      }
      try {
        const images = streams.map((video, i) => {
          const canvas = canvases[i], context = contexts[i]!;
          const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          lastVideoTimes[i] = video.currentTime;
          return context.getImageData(0, 0, canvas.width, canvas.height);
        });
        const request: CalibrationSample = { images: [images[0], images[1]], squareMeters, screen };
        worker.postMessage(request, images.map(image => image.data.buffer));
        replyTimeout = window.setTimeout(() => failure('Calibration took too long. Try again after the depth models finish loading.'), 45000);
      } catch {
        failure('Could not sample both cameras. Make sure both feeds are playing, then try again.');
      }
    };

    run.current = {
      firstId, secondId,
      stop() { clearTimeout(timer); clearTimeout(replyTimeout); worker.terminate(); },
      beginFloor() { floorConfirmed = true; setAwaitingFloor(false); schedule(); },
    };
    worker.onerror = () => failure('The calibration worker could not run. Reload the app and try again.');
    worker.onmessage = ({ data }: MessageEvent<CalibrationMessage>) => {
      clearTimeout(replyTimeout);
      setProgress(data);
      if (data.type === 'error') { stop(); return; }
      if (data.type === 'result') {
        setRig({ firstId, secondId, cameras: data.cameras });
        stop();
        return;
      }
      if (data.type === 'floor' && !floorConfirmed) { setAwaitingFloor(true); return; }
      schedule();
    };
    setRig(undefined);
    setCalibrating(true);
    setProgress({ type: 'sample', accepted: 0, message: screen ? 'Show the screen to both cameras.' : 'Show the printed checkerboard to both cameras.' });
    schedule();
  };

  return { rig, progress, calibrating, awaitingFloor, start, cancel, beginFloor: () => run.current?.beginFloor() };
}
