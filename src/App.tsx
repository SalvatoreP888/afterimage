import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CalibrationPair } from './calibration/board';
import { useRoomAlignment } from './calibration/useRoomAlignment';
import { CameraPreview, type PreviewMode } from './components/CameraPreview';
import { NumberField, Slider, Toggle } from './components/Controls';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { Viewport } from './components/Viewport';
import type { CameraCalibration, CaptureSettings } from './core/types';
import { rampGradient, type ColorMode, type SceneView } from './scene/visualization';
import { useCapture } from './useCapture';
import { useCameraDevices } from './useCameraDevices';

const DEFAULT_CAPTURE: CaptureSettings = { near: .5, far: 5, horizontalFov: 65, cameraHeight: 1.4, stride: 2, personOnly: false };
const SOURCE_ARCHIVE = `${import.meta.env.BASE_URL}downloads/Afterimage_Prototype.zip`;
const IS_LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

function matchesFormat(video: HTMLVideoElement | null, camera: CameraCalibration): boolean {
  return !video?.videoWidth || Math.abs(video.videoWidth * camera.height / (video.videoHeight * camera.width) - 1) < 0.015;
}

export function App() {
  const [dots, setDots] = useState(1.2);
  const [expanded, setExpanded] = useState(false);
  const [grid, setGrid] = useState(true);
  const [guides, setGuides] = useState(true);
  const [capture, setCapture] = useState<CaptureSettings>(DEFAULT_CAPTURE);
  const { devices, refreshDevices } = useCameraDevices();
  const fusionRef = useRef<CalibrationPair | undefined>(undefined);
  const matching = useRef(false);
  const [selection, setSelection] = useState<'Both' | 'Camera 1' | 'Camera 2'>('Both');
  const primary = useCapture(capture, { initialSource: 'demo', refreshDevices, matching: () => matching.current,
    getCalibration: () => fusionRef.current?.[0] });
  const secondary = useCapture(capture, {
    initialSource: 'webcam', refreshDevices, matching: () => matching.current,
    onFrame: (frame, local) => {
      primary.setSecondLocal(local);
      if (fusionRef.current) primary.ingestFrame(frame, fusionRef.current[1]);
    },
  });
  const [view, setView] = useState<SceneView>('orbit');
  const [colorMode, setColorMode] = useState<ColorMode>('room');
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
  const [cameraReport, setCameraReport] = useState('');
  const { source, sceneRef, clearScene, dropSecondView, ingestFrame, selectScene, setSecondLocal } = primary;
  const { sceneRef: secondScene, latestFrame: secondFrame, selectScene: selectSecondScene } = secondary;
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
  const activeCount = Number(primary.activity.live) + Number(secondary.activity.live);
  const canStartSecond = Boolean(secondId) && !primary.activity.requesting;
  const canStartPrimary = !secondary.activity.cameraActive || Boolean(pairedPrimaryId);
  const firstId = primary.status.deviceId || pairedPrimaryId;
  const actualSecondId = secondary.status.deviceId || preferredSecondId;
  const [alignmentAttempt, setAlignmentAttempt] = useState(0);
  const canAlign = activeCount === 2 && Boolean(firstId && actualSecondId && firstId !== actualSecondId);
  const alignment = useRoomAlignment(primary.alignmentFrame, secondary.alignmentFrame, canAlign,
    JSON.stringify([firstId, actualSecondId, alignmentAttempt]), capture);
  const storedCameras = alignment && 'cameras' in alignment ? alignment.cameras : undefined;
  const formatChanged = storedCameras && (!matchesFormat(primary.videoRef.current, storedCameras[0]) || !matchesFormat(secondary.videoRef.current, storedCameras[1]));
  const aligned = canAlign && !formatChanged ? storedCameras : undefined;
  const combining = Boolean(aligned && selection === 'Both');
  const unaligned = activeCount === 2 && selection === 'Both' && !aligned;
  const split = unaligned && view === 'front';
  const preview = unaligned && !split;
  const secondOnly = secondary.activity.live && (!primary.activity.live || selection === 'Camera 2');
  const displayed = secondOnly || (!primary.activity.cameraActive && secondary.activity.loading) ? secondary : primary;
  const { paused, metrics } = displayed;
  const bothVisible = combining || unaligned;
  const alignmentMessage = formatChanged ? 'Camera format changed. Retry alignment.' : aligned
    ? `Cameras aligned using ${alignment && 'anchors' in alignment ? alignment.anchors : 0} fixed room anchors.`
    : activeCount === 2 && !canAlign ? 'Choose two different camera inputs to align the views.'
    : primary.activity.stalled || secondary.activity.stalled ? 'Waiting for both cameras to send depth frames.'
    : alignment && 'message' in alignment ? alignment.message
    : primary.activity.loading || secondary.activity.loading ? 'Waiting for both depth models to start.'
    : 'Start both cameras to align their views automatically.';
  const { near, far, cameraHeight, horizontalFov } = capture;
  const guide = source === 'demo' ? DEFAULT_CAPTURE : capture;
  const guideHeight = aligned?.[0].worldFromCamera[7] ?? guide.cameraHeight;
  const guideFov = aligned ? 2 * Math.atan(aligned[0].width / (2 * aligned[0].intrinsics.fx)) * 180 / Math.PI : guide.horizontalFov;

  useLayoutEffect(() => {
    matching.current = canAlign && !aligned;
    if (fusionRef.current !== aligned) {
      if (fusionRef.current) dropSecondView();
      fusionRef.current = aligned;
      if (aligned && secondFrame.current) ingestFrame(secondFrame.current, aligned[1]);
    }
  }, [aligned, canAlign, dropSecondView, ingestFrame, secondFrame]);

  useEffect(() => {
    const settings = { mode: colorMode, near, far, dots, follow, trail, skeleton, grid, guides };
    sceneRef.current?.configure({ ...settings, cameraHeight: guideHeight, horizontalFov: guideFov,
      cameras: combining ? aligned : undefined });
    secondScene.current?.configure({ ...settings, cameraHeight, horizontalFov, cameraNumber: 2 });
  }, [colorMode, near, far, dots, follow, trail, skeleton, grid, guides, guideHeight, guideFov, aligned, combining,
    cameraHeight, horizontalFov, sceneRef, secondScene, secondary.status.phase]);

  useEffect(() => {
    if (!secondary.activity.cameraActive) setSecondLocal();
    selectScene(combining ? 'combined' : preview ? 'preview' : 'single');
    selectSecondScene('single');
  }, [combining, preview, split, secondOnly, secondary.activity.cameraActive, setSecondLocal, selectScene, selectSecondScene]);

  useEffect(() => {
    secondScene.current?.setView(view);
  }, [secondScene, secondary.status.phase, view]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);

  const changeCapture = (patch: Partial<CaptureSettings>) => {
    setCapture(previous => ({ ...previous, ...patch }));
    if (patch.personOnly === undefined && source === 'webcam') {
      clearScene();
      secondary.clearScene();
      primary.setPaused(false);
      secondary.setPaused(false);
    }
  };
  const changeView = (next: SceneView) => {
    setView(next);
    sceneRef.current?.setView(next);
  };
  const startPrimary = (pair = false) => {
    if (!canStartPrimary) return;
    setSelection('Both');
    setAlignmentAttempt(previous => previous + 1);
    if (source === 'demo') { changeView(pair ? 'orbit' : 'front'); setFollow(false); }
    setPrimaryPreview('rgb');
    void primary.startCamera(pair || secondary.activity.cameraActive ? pairedPrimaryId : deviceId, backend);
    if (secondary.activity.cameraActive) secondary.setPaused(false);
  };
  const startSecondary = () => {
    if (!canStartSecond) return;
    setSelection('Both');
    if (view === 'front') changeView('orbit');
    setAlignmentAttempt(previous => previous + 1);
    primary.setSource('webcam');
    setSecondaryPreview('rgb');
    void secondary.startCamera(secondId, backend);
    primary.setPaused(false);
  };
  const startWebcams = () => {
    startPrimary(Boolean(secondId));
    if (secondId) startSecondary();
  };
  const stopWebcams = () => {
    primary.stopCamera();
    secondary.stopCamera();
  };
  const showDemo = () => {
    setAlignmentAttempt(previous => previous + 1);
    secondary.stopCamera();
    if (source !== 'demo') changeView('orbit');
    primary.setSource('demo');
  };
  const changePrimaryInput = (id: string) => {
    setPreferredDeviceId(id);
    if (id && id === preferredSecondId) setPreferredSecondId('');
    if (!primary.activity.cameraActive) return;
    setAlignmentAttempt(previous => previous + 1);
    setPrimaryPreview('rgb');
    secondary.setPaused(false);
    void primary.startCamera(id || (secondary.activity.cameraActive ? primaryOptions[0]?.deviceId : ''), backend);
  };
  const changeSecondInput = (id: string) => {
    setPreferredSecondId(id);
    if (!id || !secondary.activity.cameraActive) {
      secondary.stopCamera();
      return;
    }
    setAlignmentAttempt(previous => previous + 1);
    setSecondaryPreview('rgb');
    primary.setPaused(false);
    void secondary.startCamera(id, backend);
  };
  const swapInputs = () => {
    // Release both devices before requesting either one again. Some webcam
    // drivers allow only one stream per device at a time.
    stopWebcams();
    setPreferredDeviceId(actualSecondId);
    setPreferredSecondId(firstId);
    setAlignmentAttempt(previous => previous + 1);
    setSelection('Both');
    setPrimaryPreview('rgb');
    setSecondaryPreview('rgb');
    void primary.startCamera(actualSecondId, backend);
    void secondary.startCamera(firstId, backend);
  };
  const exportScene = () => {
    displayed.exportPLY(combining);
    setExported(true);
    window.setTimeout(() => setExported(false), 2500);
  };
  const copyCameraStatus = async () => {
    // Only include capture statistics. Omit images, device labels, IDs and raw browser errors.
    const lines = [`Afterimage · ${view} · ${selection} · ${activeCount} active`];
    [primary, secondary].forEach(({ status, activity, paused, videoRef, metrics, latestFrame }, index) => {
      const video = videoRef.current;
      const state = status.muted ? 'muted' : activity.stalled ? 'stalled' : paused && activity.live ? 'paused' : status.phase;
      const size = video?.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : 'no video';
      const depth = latestFrame.current ? `${metrics.captureFps.toFixed(1)} Hz · ${Math.round(metrics.inferenceMs)} ms` : 'no depth frames';
      lines.push(`Camera ${index + 1} · ${state} · ${size} · ${depth} · ${status.backend ?? 'no model'}`);
    });
    if (showSecond) lines.push(alignmentMessage);
    const report = lines.join('\n');
    try {
      await navigator.clipboard.writeText(report);
      setCameraReport('Camera status copied');
      window.setTimeout(() => setCameraReport(''), 3000);
    } catch { setCameraReport(report); }
  };

  return <div className={expanded ? "app-shell expanded" : "app-shell"}>
    <header className="app-header">
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
        <h1>Afterimage</h1>
      </div>
      <nav className="header-actions" aria-label="Capture actions">
        <button className="help-button" title="Help" aria-label="Help" onClick={() => setHelp('overview')}><Icon name="help" /></button>
        {!IS_LOCAL && <a className="button secondary source-download" href={SOURCE_ARCHIVE} download><Icon name="download" />Download source</a>}
        <button className="button secondary export-button" aria-label="Export PLY" title={unaligned ? 'Select one camera or wait for alignment to export' : 'Export PLY'}
          onClick={exportScene} disabled={unaligned || !metrics.points}><Icon name="download" /><span>{exported ? 'Exported' : 'Export PLY'}</span></button>
        <button className={`button camera-button ${anyCameraActive ? 'stop-button' : 'primary'}`} onClick={anyCameraActive ? stopWebcams : startWebcams}>
          <Icon name="camera" />{anyCameraActive ? 'Stop webcam' : 'Start webcam'}{dualCapture ? 's' : ''}
        </button>
      </nav>
    </header>

    <main className="workbench">
      <Viewport
        stageRef={primary.stageRef} secondStageRef={secondary.stageRef} split={split} secondOnly={secondOnly}
        view={view} onView={changeView} onZoom={direction => { sceneRef.current?.zoomBy(direction); secondScene.current?.zoomBy(direction); }}
        onFit={() => { setFollow(false); sceneRef.current?.fitScene(); secondScene.current?.fitScene(); }}
        expanded={expanded} onExpand={() => setExpanded(!expanded)} personOnly={capture.personOnly}
        error={primary.status.phase === 'error' ? primary.status.message : undefined} source={source} paused={paused}
        combining={combining} preview={preview} showSecond={showSecond}
        onPause={() => { primary.setPaused(!paused); secondary.setPaused(!paused); }}
        onStart={anyCameraActive ? () => startPrimary() : startWebcams}
        startLabel={secondary.activity.cameraActive ? 'Start camera 1' : dualCapture ? 'Start webcams' : 'Start webcam'}
        startDisabled={!canStartPrimary}
        activity={displayed.activity}
        rendererMode={displayed.rendererMode} sceneError={displayed.sceneError || (split ? secondary.sceneError : '')}
        metrics={bothVisible ? { ...metrics, captureFps: metrics.captureFps + secondary.metrics.captureFps,
          points: metrics.points + (split ? secondary.metrics.points : 0),
          track: metrics.track ?? (split ? secondary.metrics.track : undefined) } : metrics}
      />

      <aside className="rail" aria-label="Capture and reconstruction settings">
        <section className="input-section">
          <h2><Icon name="photo" />Capture source</h2>
          <div className="segmented source-tabs" role="group" aria-label="Capture source">
            <button aria-pressed={source === 'demo'} onClick={showDemo}>Demo</button>
            <button aria-pressed={source === 'webcam'} onClick={() => { if (source !== 'webcam') { changeView('front'); setFollow(false); primary.setSource('webcam'); } }}>Webcam</button>
          </div>
          <div hidden={source === 'demo'}>
            {primary.activity.cameraActive && secondary.activity.cameraActive && <div className="segmented camera-tabs" role="group" aria-label="3D camera view">
              {(['Both', 'Camera 1', 'Camera 2'] as const).map(name =>
                <button key={name} aria-pressed={selection === name} onClick={() => setSelection(name)}
                  disabled={name === 'Camera 1' && !primary.activity.live || name === 'Camera 2' && !secondary.activity.live}>{name}</button>)}
            </div>}
            {(dualCapture || showSecond) && <p className="small-note muted" role="status" aria-label="Room alignment">{alignmentMessage}</p>}
            {preview && <p className="small-note">Both scans are live. Their positions are temporary until the room aligns.</p>}
            <CameraPreview camera={1} model={primary} preview={primaryPreview} onPreview={setPrimaryPreview} />
            <CameraPreview camera={2} model={secondary} preview={secondaryPreview} onPreview={setSecondaryPreview} hidden={!showSecond} />
          </div>
        </section>

        <section hidden={source === 'demo'} className="input-section device-section" aria-label="Camera settings">
          <label className="field-label" htmlFor="camera-input">Camera 1 input</label>
          <select id="camera-input" value={primary.status.deviceId || deviceId} disabled={primary.activity.requesting} onChange={event => changePrimaryInput(event.target.value)}>
            <option value="">Default camera</option>
            {primaryOptions.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${devices.indexOf(camera) + 1}`}</option>)}
          </select>
          <label className="field-label camera-secondary-label" htmlFor="camera-input-2">Camera 2 input</label>
          <select id="camera-input-2" value={secondId} disabled={secondary.activity.requesting} onChange={event => changeSecondInput(event.target.value)}>
            <option value="">Off</option>
            {secondaryOptions.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${devices.indexOf(camera) + 1}`}</option>)}
          </select>
          {devices.length === 0 && <p className="muted small-note">Choose Start webcam and allow access to list available cameras.</p>}
          {primary.activity.cameraActive && secondary.activity.cameraActive && firstId && actualSecondId && firstId !== actualSecondId &&
            <button className="button secondary full camera-action" disabled={primary.activity.requesting || secondary.activity.requesting}
              onClick={swapInputs}>Swap camera inputs</button>}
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

        <section hidden={source === 'demo'} className="input-section rig-section">
          <div className="section-heading"><h3>Camera rig</h3><span>{activeCount} active</span></div>
          {canAlign && <button className="button secondary full camera-action" onClick={() => {
            setSelection('Both'); setAlignmentAttempt(previous => previous + 1);
          }}>Retry room alignment</button>}
          <button className="button secondary full camera-action" onClick={copyCameraStatus}>Copy camera status</button>
          {cameraReport && <p className="small-note camera-report" role="status">{cameraReport}</p>}
          <button className="inline-link" onClick={() => setHelp('rig')}>Camera rig help</button>
        </section>
        <section>
          <h2><Icon name="layers" />Scene</h2>
          <label className="field-label" htmlFor="color">Color</label>
          <select id="color" value={colorMode} onChange={event => setColorMode(event.target.value as ColorMode)}>
            <option value="room">Room &amp; person</option>
            <option value="rgb">Original color</option>
            <option value="depth">Depth</option>
            <option value="recency">Recency</option>
          </select>
          {colorMode === 'room' && <div className="legend"><span>Room</span><span>Person</span></div>}
          {(colorMode === 'depth' || colorMode === 'recency') && <div className="scale">
            <span>{colorMode === 'depth' ? `≈ ${near} m` : 'Latest'}</span>
            <i style={{background:rampGradient(colorMode)}} />
            <span>{colorMode === 'depth' ? `≈ ${far} m` : '3 s ago'}</span>
          </div>}
          <Toggle label="Camera guides" checked={guides} onChange={setGuides} />
          <Toggle label="Floor grid" checked={grid} onChange={setGrid} />
        </section>
        <section>
          <h2><Icon name="person" />Tracking</h2>
          <Toggle label="Movement trail" checked={trail} onChange={setTrail} />
          <Toggle label="Skeleton" checked={skeleton} onChange={setSkeleton} />
          <Toggle label="Follow person" checked={follow} onChange={setFollow} />
          <Toggle label="Person only" checked={capture.personOnly} onChange={personOnly => changeCapture({ personOnly })} />
        </section>
        <details className="advanced">
          <summary><Icon name="tune" />Advanced<Icon name="down" /></summary>
          <Slider label="Point size" value={dots} min={0} max={3} onChange={setDots} />
          <h3>Estimated depth range</h3>
          <NumberField label="Near" value={near} min={.2} max={far - .2} unit="m" onChange={near => changeCapture({ near })} />
          <NumberField label="Far" value={far} min={near + .2} max={12} unit="m" onChange={far => changeCapture({ far })} />
          {source === 'webcam' && !aligned && <>
            <NumberField label="Field of view" value={horizontalFov} min={30} max={110} step={1} unit="°" onChange={horizontalFov => changeCapture({ horizontalFov })} />
            <NumberField label="Height" value={cameraHeight} min={0} max={4} unit="m" onChange={cameraHeight => changeCapture({ cameraHeight })} />
          </>}
          <p className="muted">{source === 'demo' ? 'The demo uses simulated geometry. Near and far set the depth colors.' : 'Room scale and floor height are estimates. Camera frames stay on this device.'}</p>
        </details>

        <div className="reset-area">
          {!IS_LOCAL && <a className="mobile-download" href={SOURCE_ARCHIVE} download>Download source</a>}
          <button className="button secondary full" onClick={() => {
            setFollow(false); setCapture(previous => ({...previous, personOnly:false}));
            clearScene(); secondary.clearScene(); changeView(source === 'demo' ? 'orbit' : 'front');
            if (source === 'webcam') { primary.setPaused(false); secondary.setPaused(false); }
          }}><Icon name="reset" />Reset scene</button>
        </div>
      </aside>
    </main>

    <HelpDialog open={help !== null} section={help || 'overview'} onClose={() => setHelp(null)} />
  </div>;
}
