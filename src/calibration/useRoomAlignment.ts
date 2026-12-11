import { useEffect, useState, type RefObject } from 'react';
import type { DepthFrame } from '../core/types';
import type { RoomRequest, RoomResult, RoomSettings } from './roomAlignment';

const INITIAL = 'Looking for fixed features in the area both cameras can see…';

export function useRoomAlignment(first: RefObject<DepthFrame | undefined>, second: RefObject<DepthFrame | undefined>,
  enabled: boolean, key: string, { near, far, cameraHeight, horizontalFov }: RoomSettings) {
  const [state, setState] = useState<{ session: string; result: RoomResult }>();
  const session = JSON.stringify([key, near, far, cameraHeight, horizontalFov]);
  useEffect(() => {
    if (!enabled) return;
    setState({ session, result: { message: INITIAL } });
    let worker: Worker;
    try { worker = new Worker(new URL('./roomAlignment.worker.ts', import.meta.url), { type: 'module' }); }
    catch {
      setState({ session, result: { message: 'Room alignment could not start. Choose Retry room alignment.' } });
      return;
    }
    let last = [-Infinity, -Infinity];
    let sentAt = 0, finished = false;
    const timer = window.setInterval(() => {
      if (finished || document.hidden) return;
      if (sentAt && performance.now() - sentAt > 30000) {
        finished = true;
        worker.terminate();
        setState({ session, result: { message: 'Room alignment timed out. Choose Retry room alignment.' } });
        return;
      }
      const a = first.current, b = second.current;
      if (sentAt || !a || !b || a.timestamp <= last[0] || b.timestamp <= last[1]) return;
      if (Math.abs(a.timestamp - b.timestamp) > 2.5) {
        setState({ session, result: { message: 'Waiting for frames closer together in time. Check the depth rate for each camera.' } });
        return;
      }
      last = [a.timestamp, b.timestamp];
      sentAt = performance.now();
      const request: RoomRequest = { frames: [a, b], settings: { near, far, cameraHeight, horizontalFov } };
      worker.postMessage(request);
    }, 800);
    worker.onmessage = ({ data }: MessageEvent<RoomResult>) => {
      sentAt = 0;
      if ('cameras' in data) {
        finished = true;
        worker.terminate();
      }
      setState({ session, result: data });
    };
    worker.onerror = () => {
      finished = true;
      worker.terminate();
      setState({ session, result: { message: 'Room alignment could not load. Choose Retry room alignment.' } });
    };
    return () => { clearInterval(timer); worker.terminate(); };
  }, [enabled, session, first, second, near, far, cameraHeight, horizontalFov]);
  return enabled && state?.session === session ? state.result : undefined;
}
