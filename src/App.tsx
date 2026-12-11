import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CALIBRATION_VIEWS, screenSquareMeters, SQUARE_METERS, type CalibrationPair } from './calibration/board';
import { useAutoCalibration } from './calibration/useAutoCalibration';
import { CameraPreview, type PreviewMode } from './components/CameraPreview';
import { NumberField, Slider, Toggle } from './components/Controls';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { Viewport } from './components/Viewport';
import type { CameraCalibration, CaptureSettings, FadeSettings } from './core/types';
import type { ColorMode, SceneView } from './scene/visualization';
import { useCapture } from './useCapture';
import { useCameraDevices } from './useCameraDevices';

const DEFAULT_FADE: FadeSettings = { halfLife: 4, motionHalfLife: .6, fadeIn: .2, splatSize: 1.4 };
const DEFAULT_CAPTURE: CaptureSettings = { near: .5, far: 5, horizontalFov: 65, cameraHeight: 1.4, stride: 2, personOnly: false };
const SOURCE_ARCHIVE = '/downloads/Afterimage_Prototype.zip';
const IS_LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

function matchesFormat(video: HTMLVideoElement | null, camera: CameraCalibration): boolean {
  return !video?.videoWidth || Math.abs(video.videoWidth * camera.height / (video.videoHeight * camera.width) - 1) < 0.015;
}

export function App() {
  const [fade, setFade] = useState<FadeSettings>(DEFAULT_FADE);
  const [capture, setCapture] = useState<CaptureSettings>(DEFAULT_CAPTURE);
  const { devices, refreshDevices } = useCameraDevices();
  const fusionRef = useRef<CalibrationPair | undefined>(undefined);
  const primary = useCapture(fade, capture, { initialSource: 'demo', refreshDevices, getCalibration: () => fusionRef.current?.[0] });
  const secondary = useCapture(fade, capture, {
    initialSource: 'webcam', refreshDevices,
    onFrame: frame => { if (fusionRef.current) primary.ingestFrame(frame, fusionRef.current[1], false); },
  });
  const [view, setView] = useState<SceneView>('orbit');
  const [colorMode, setColorMode] = useState<ColorMode>('depth');
  const [reduceTrails, setReduceTrails] = useState(false);
  const [screenBoard, setScreenBoard] = useState(true);
  const [boardWidth, setBoardWidth] = useState('');
  const squareMeters = screenBoard ? screenSquareMeters(boardWidth) : SQUARE_METERS;
  const [follow, setFollow] = useState(false);
  const [skeleton, setSkeleton] = useState(false);
  const [trail, setTrail] = useState(true);
  const [preferredDeviceId, setPreferredDeviceId] = useState('');
  const [preferredSecondId, setPreferredSecondId] = useState('');
  const [backend, setBackend] = useState<'webgpu' | 'wasm'>(() => 'gpu' in navigator ? 'webgpu' : 'wasm');
  const [primaryPreview, setPrimaryPreview] = useState<PreviewMode>('rgb');
  const [secondaryPreview, setSecondaryPreview] = useState<PreviewMode>('rgb');
  const [help, setHelp] = useState<'overview' | 'rig' | null>(null);
  const [exported, setExported] = useState(false);
  const { source, metrics, paused, sceneRef, clearScene } = primary;
  const reservedSecondId = secondary.activity.cameraActive ? secondary.status.deviceId || preferredSecondId : '';
  const primaryOptions = devices.filter(camera => camera.deviceId !== reservedSecondId);
  const deviceId = primaryOptions.some(camera => camera.deviceId === preferredDeviceId) ? preferredDeviceId : '';
  // The browser puts the system's default video input first in the device list.
  const pairedPrimaryId = deviceId || primaryOptions[0]?.deviceId || '';
  const secondaryOptions = devices.filter(camera => camera.deviceId !== (primary.status.deviceId || pairedPrimaryId));
  const secondId = secondaryOptions.some(camera => camera.deviceId === preferredSecondId) ? preferredSecondId : '';
  const anyCameraActive = primary.activity.cameraActive || secondary.activity.cameraActive;
  const dualCapture = Boolean(secondId || secondary.activity.cameraActive);
  const showSecond = source === 'webcam' && (Boolean(preferredSecondId) || secondary.activity.cameraActive);
  const activeCount = [primary, secondary].filter(input => input.status.phase === 'loading' || input.activity.live).length;
  const canStartSecond = Boolean(secondId) && !primary.activity.requesting;
  const canStartPrimary = !secondary.activity.cameraActive || Boolean(pairedPrimaryId);
  const firstId = primary.status.deviceId || pairedPrimaryId;
  const actualSecondId = secondary.status.deviceId || preferredSecondId;
  const calibration = useAutoCalibration(primary.videoRef, secondary.videoRef, firstId, actualSecondId,
    activeCount === 2 && Boolean(firstId && actualSecondId && firstId !== actualSecondId));
  const storedCameras = calibration.rig?.firstId === firstId && calibration.rig.secondId === actualSecondId ? calibration.rig.cameras : undefined;
  const formatChanged = storedCameras && (!matchesFormat(primary.videoRef.current, storedCameras[0]) || !matchesFormat(secondary.videoRef.current, storedCameras[1]));
  const aligned = !calibration.calibrating && showSecond && !formatChanged ? storedCameras : undefined;
  const combining = Boolean(aligned && secondary.activity.live);
  const { near, far, cameraHeight, horizontalFov } = capture;
  const guide = source === 'demo' ? DEFAULT_CAPTURE : capture;
  const guideHeight = aligned?.[0].worldFromCamera[7] ?? guide.cameraHeight;
  const guideFov = aligned ? 2 * Math.atan(aligned[0].width / (2 * aligned[0].intrinsics.fx)) * 180 / Math.PI : guide.horizontalFov;

  useLayoutEffect(() => {
    if (fusionRef.current !== aligned) {
      fusionRef.current = aligned;
      clearScene();
    }
  }, [aligned, clearScene]);

  useEffect(() => { sceneRef.current?.setFollow(follow); }, [follow, sceneRef]);
  useEffect(() => { sceneRef.current?.setSkeleton(skeleton); }, [skeleton, sceneRef]);
  useEffect(() => { sceneRef.current?.setTrail(trail); }, [trail, sceneRef]);
  useEffect(() => { sceneRef.current?.setColorMode(colorMode, near, far); }, [colorMode, near, far, sceneRef]);
  useEffect(() => {
    sceneRef.current?.setCameraGuide(guideHeight, guideFov);
  }, [guideHeight, guideFov, sceneRef]);

  useEffect(() => { sceneRef.current?.setReduceTrails(reduceTrails); }, [reduceTrails, sceneRef]);
  useEffect(() => { sceneRef.current?.setOrientationGuides(guideHeight, aligned); }, [guideHeight, aligned, sceneRef]);

  const changeCapture = (patch: Partial<CaptureSettings>) => {
    setCapture(previous => ({ ...previous, ...patch }));
    clearScene();
  };
  const changeView = (next: SceneView) => {
    setView(next);
    sceneRef.current?.setView(next);
  };
  const startPrimary = (pair = false) => {
    if (!canStartPrimary) return;
    setPrimaryPreview('rgb');
    void primary.startCamera(pair || secondary.activity.cameraActive ? pairedPrimaryId : deviceId, backend);
    if (secondary.activity.cameraActive) secondary.setPaused(false);
  };
  const startSecondary = () => {
    if (!canStartSecond) return;
    primary.setSource('webcam');
    setSecondaryPreview('rgb');
    void secondary.startCamera(secondId, backend);
    secondary.setPaused(paused && primary.activity.cameraActive);
  };
  const startWebcams = () => {
    startPrimary(Boolean(secondId));
    if (secondId) startSecondary();
  };
  const stopWebcams = () => {
    calibration.cancel();
    primary.stopCamera();
    secondary.stopCamera();
  };
  const showDemo = () => {
    calibration.cancel();
    secondary.stopCamera();
    primary.setSource('demo');
  };
  const changeSecondInput = (id: string) => {
    setPreferredSecondId(id);
    secondary.stopCamera();
  };
  const exportScene = () => {
    primary.exportPLY(Boolean(aligned));
    setExported(true);
    window.setTimeout(() => setExported(false), 2500);
  };

  return <div className="app-shell">
    <header className="app-header">
      <div className="brand">
        <img src="/favicon.svg" alt="" />
        <div><h1>Afterimage</h1><p>Live spatial capture</p></div>
      </div>
      <nav className="header-actions" aria-label="Capture actions">
        <button className="button text-button" onClick={() => setHelp('overview')}>Help</button>
        {!IS_LOCAL && <a className="button secondary source-download" href={SOURCE_ARCHIVE} download><Icon name="download" />Download source</a>}
        <button className="button secondary export-button" onClick={exportScene} disabled={!metrics.splats}>{exported ? 'Exported' : 'Export PLY'}</button>
        <button className={`button camera-button ${anyCameraActive ? 'stop-button' : 'primary'}`} onClick={anyCameraActive ? stopWebcams : startWebcams}>
          <Icon name="camera" />{anyCameraActive ? 'Stop webcam' : 'Start webcam'}{dualCapture ? 's' : ''}
        </button>
      </nav>
    </header>

    <main className="workbench">
      <Viewport
        stageRef={primary.stageRef} view={view} onView={changeView} onZoom={direction => sceneRef.current?.zoomBy(direction)}
        onFit={() => { setFollow(false); sceneRef.current?.fitScene(); }}
        reduceTrails={reduceTrails} onReduceTrails={setReduceTrails}
        colorMode={colorMode} onColorMode={setColorMode} range={capture} source={source} paused={paused}
        combining={combining}
        onPause={() => { primary.setPaused(!paused); secondary.setPaused(!paused); }}
        onStart={anyCameraActive ? () => startPrimary() : startWebcams}
        startLabel={secondary.activity.cameraActive ? 'Start camera 1' : dualCapture ? 'Start webcams' : 'Start webcam'}
        startDisabled={!canStartPrimary}
        activity={combining ? { ...primary.activity, cameraActive: true, live: true } : primary.activity}
        rendererMode={primary.rendererMode} sceneError={primary.sceneError}
        metrics={combining ? { ...metrics, captureFps: metrics.captureFps + secondary.metrics.captureFps } : metrics}
      />

      <aside className="rail input-rail" aria-label="Capture input">
        <section className="input-section">
          <h2>Capture source</h2>
          <div className="segmented source-tabs" role="group" aria-label="Capture source">
            <button aria-pressed={source === 'demo'} onClick={showDemo}>Demo</button>
            <button aria-pressed={source === 'webcam'} onClick={() => primary.setSource('webcam')}>Webcam</button>
          </div>
          <CameraPreview camera={1} model={primary} preview={primaryPreview} onPreview={setPrimaryPreview} />
          <CameraPreview camera={2} model={secondary} preview={secondaryPreview} onPreview={setSecondaryPreview} hidden={!showSecond} />
        </section>

        <section className="input-section device-section" aria-label="Camera settings">
          <label className="field-label" htmlFor="camera-input">Camera 1 input</label>
          <select id="camera-input" value={deviceId} disabled={primary.activity.cameraActive} onChange={event => setPreferredDeviceId(event.target.value)}>
            <option value="">Default camera</option>
            {primaryOptions.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${devices.indexOf(camera) + 1}`}</option>)}
          </select>
          <label className="field-label camera-secondary-label" htmlFor="camera-input-2">Camera 2 input</label>
          <select id="camera-input-2" value={secondId} disabled={secondary.activity.cameraActive} onChange={event => changeSecondInput(event.target.value)}>
            <option value="">Off</option>
            {secondaryOptions.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${devices.indexOf(camera) + 1}`}</option>)}
          </select>
          {devices.length === 0 && <p className="muted small-note">Choose Start webcam and allow access to list available cameras.</p>}
          {secondary.activity.cameraActive && !primary.activity.cameraActive && <button className="button secondary full camera-action"
            disabled={!canStartPrimary} onClick={() => startPrimary()}>Start camera 1</button>}
          {source === 'webcam' && (secondId || secondary.activity.cameraActive) && <button className="button secondary full camera-action"
            disabled={!secondary.activity.cameraActive && !canStartSecond}
            onClick={secondary.activity.cameraActive ? secondary.stopCamera : startSecondary}>
            {secondary.activity.cameraActive ? 'Stop camera 2' : 'Start camera 2'}
          </button>}

          <label className="field-label inference-label" htmlFor="inference-device">Depth inference</label>
          <select id="inference-device" value={backend} disabled={anyCameraActive} onChange={event => setBackend(event.target.value as 'webgpu' | 'wasm')}>
            <option value="webgpu">WebGPU</option>
            <option value="wasm">CPU / WASM</option>
          </select>
        </section>

        <section className="input-section rig-section">
          <div className="section-heading"><h3>Camera rig</h3><span>{activeCount} active</span></div>
          {(dualCapture || showSecond) && <div className="rig-calibration">
            <label className="screen-choice"><input type="checkbox" checked={screenBoard} disabled={calibration.calibrating}
              onChange={event => setScreenBoard(event.target.checked)} /> Use a screen</label>
            {screenBoard ? <>
              <a className="inline-link" href="/calibration/screen.html" target="_blank" rel="noreferrer">Open screen pattern</a>
              {' · '}<a href="/calibration/screen.html" download="afterimage-screen-pattern.html">Download offline copy</a>
              <p id="screen-width-hint" className="muted small-note">Open the pattern on a phone or tablet. Measure all seven squares edge to edge, excluding the white border. Keep zoom and orientation fixed.</p>
              <label className="screen-choice">Grid width (mm) <input aria-describedby="screen-width-hint" type="number" min="1" max="1000" step="any" value={boardWidth}
                disabled={calibration.calibrating} onChange={event => setBoardWidth(event.target.value)} /></label>
            </> : <a className="inline-link" href="/calibration/afterimage-charuco.svg" download>Download printable board</a>}
            <p className={`small-note ${calibration.progress?.type === 'error' ? 'error' : 'muted'}`} role="status" aria-label="Calibration status">
              {calibration.calibrating && calibration.progress?.type === 'sample'
                ? `${calibration.progress.accepted}/${CALIBRATION_VIEWS} views. ${calibration.progress.message}`
                : calibration.progress?.type === 'floor' || calibration.progress?.type === 'error'
                  ? calibration.progress.message
                  : aligned ? activeCount === 2 ? 'Calibrated. Both feeds share one 3D scene.' : 'Calibrated. Start both cameras to combine their views.'
                    : formatChanged ? 'Camera format changed. Recalibrate to combine the feeds.' : 'Start both cameras and calibrate to combine their views.'}
            </p>
            {calibration.awaitingFloor && <button className="button primary full camera-action" onClick={calibration.beginFloor}>{screenBoard ? 'Screen is on the floor' : 'Board is on the floor'}</button>}
            {calibration.calibrating
              ? <button className="button secondary full camera-action" onClick={calibration.cancel}>Cancel calibration</button>
              : <button className="button secondary full camera-action" disabled={!squareMeters || activeCount !== 2 || !firstId || !actualSecondId || firstId === actualSecondId}
                onClick={() => calibration.start(squareMeters, screenBoard)}>{aligned ? 'Recalibrate cameras' : 'Calibrate cameras'}</button>}
          </div>}
          <button className="inline-link" onClick={() => setHelp('rig')}>Camera rig help</button>
        </section>
        <div className="privacy-note"><Icon name="lock" /><span>Camera frames stay on this device.</span></div>
      </aside>

      <aside className="rail settings-rail" aria-label="Reconstruction settings">
        <section className="settings-section">
          <h2>Splat behavior</h2>
          <p className="muted settings-intro">Half-life is the time it takes an unseen splat to lose half its opacity.</p>
          <Slider label="Scene half-life" value={fade.halfLife} min={.3} max={15} unit="s" onChange={halfLife => setFade(previous => ({ ...previous, halfLife }))} />
          <Slider label="Motion half-life" value={fade.motionHalfLife} min={.1} max={5} unit="s" onChange={motionHalfLife => setFade(previous => ({ ...previous, motionHalfLife }))} />
          <Slider label="Fade in" value={fade.fadeIn} min={0} max={1.5} unit="s" onChange={fadeIn => setFade(previous => ({ ...previous, fadeIn }))} />
          <Slider label="Splat size" value={fade.splatSize} min={.5} max={3} onChange={splatSize => setFade(previous => ({ ...previous, splatSize }))} />
        </section>

        <section className="settings-section">
          <h2>Person tracking</h2>
          <Toggle label="Follow person" checked={follow} onChange={setFollow} />
          <Toggle label="Skeleton" checked={skeleton} onChange={setSkeleton} />
          <Toggle label="Movement trail" checked={trail} onChange={setTrail} />
          <Toggle label="Person only" checked={capture.personOnly} onChange={personOnly => changeCapture({ personOnly })} />
        </section>

        <section className="settings-section">
          <h2>Estimated depth range</h2>
          <NumberField label="Near" value={near} min={.2} max={far - .2} unit="m" onChange={near => changeCapture({ near })} />
          <NumberField label="Far" value={far} min={near + .2} max={12} unit="m" onChange={far => changeCapture({ far })} />
          {aligned ? <p className="muted small-note">Camera position and field of view come from calibration.</p> : <details className="advanced">
            <summary>Camera geometry</summary>
            <div>
              <NumberField label="Field of view" value={horizontalFov} min={30} max={110} step={1} unit="°" onChange={horizontalFov => changeCapture({ horizontalFov })} />
              <NumberField label="Height" value={cameraHeight} min={0} max={4} unit="m" onChange={cameraHeight => changeCapture({ cameraHeight })} />
              <p className="muted small-note">Set these to match your fixed webcam. Depth is estimated.</p>
            </div>
          </details>}
        </section>

        <div className="reset-area">
          <button className="button secondary full" onClick={() => { clearScene(); changeView('orbit'); }}>Reset scene</button>
        </div>
      </aside>
    </main>

    <HelpDialog open={help !== null} section={help || 'overview'} onClose={() => setHelp(null)} />
  </div>;
}
