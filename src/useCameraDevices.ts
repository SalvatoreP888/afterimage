import { useCallback, useEffect, useRef, useState } from 'react';

export function useCameraDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const deviceRefresh = useRef(0);

  const refreshDevices = useCallback(async () => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices || document.hidden) return;
    const request = ++deviceRefresh.current;
    try {
      const available = await media.enumerateDevices();
      if (request === deviceRefresh.current) {
        // Before permission, a browser can return a placeholder with no selectable ID.
        setDevices(available.filter(device => device.kind === 'videoinput' && device.deviceId));
      }
    } catch {
      // Keep the last device list if enumeration is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    void refreshDevices();
    media.addEventListener('devicechange', refreshDevices);
    document.addEventListener('visibilitychange', refreshDevices);
    window.addEventListener('focus', refreshDevices);
    return () => {
      ++deviceRefresh.current;
      media.removeEventListener('devicechange', refreshDevices);
      document.removeEventListener('visibilitychange', refreshDevices);
      window.removeEventListener('focus', refreshDevices);
    };
  }, [refreshDevices]);

  return { devices, refreshDevices };
}
