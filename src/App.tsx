import { useEffect, useState } from 'react';
import { NumberField, Slider, Toggle } from './components/Controls';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { Viewport } from './components/Viewport';
import type { CaptureSettings, FadeSettings } from './core/types';
import type { ColorMode, SceneView } from './scene/visualization';
import { useCapture } from './useCapture';

const DEFAULT_FADE: FadeSettings = { halfLife: 4, motionHalfLife: .6, fadeIn: .2, splatSize: 1.4 };
const DEFAULT_CAPTURE: CaptureSettings = { near: .5, far: 5, horizontalFov: 65, cameraHeight: 1.4, stride: 2, personOnly: false };
const SOURCE_ARCHIVE = '/downloads/Afterimage_Prototype.zip';
const IS_LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

export function App() {
  const [fade, setFade] = useState<FadeSettings>(DEFAULT_FADE);
  const [capture, setCapture] = useState<CaptureSettings>(DEFAULT_CAPTURE);
  const model = useCapture(fade, capture);
  const [view, setView] = useState<SceneView>('orbit');
  const [colorMode, setColorMode] = useState<ColorMode>('rgb');
  const [follow, setFollow] = useState(false);
  const [skeleton, setSkeleton] = useState(false);
  const [trail, setTrail] = useState(true);
  const [deviceId, setDeviceId] = useState('');
  const [backend, setBackend] = useState<'webgpu' | 'wasm'>(() => 'gpu' in navigator ? 'webgpu' : 'wasm');
  const [preview, setPreview] = useState<'rgb' | 'depth'>('rgb');
  const [help, setHelp] = useState<'overview' | 'rig' | null>(null);
  const [exported, setExported] = useState(false);
  const { source, status, metrics, paused, sceneRef } = model;
  const requesting = status.phase === 'requesting';
  const loading = requesting || status.phase === 'loading';
  const live = source === 'webcam' && status.phase === 'running';
  const cameraActive = loading || live;
  const { near, far, cameraHeight, horizontalFov } = capture;
  const guide = source === 'demo' ? DEFAULT_CAPTURE : capture;

  useEffect(() => { sceneRef.current?.setFollow(follow); }, [follow, sceneRef]);
  useEffect(() => { sceneRef.current?.setSkeleton(skeleton); }, [skeleton, sceneRef]);
  useEffect(() => { sceneRef.current?.setTrail(trail); }, [trail, sceneRef]);
  useEffect(() => { sceneRef.current?.setColorMode(colorMode, near, far); }, [colorMode, near, far, sceneRef]);
  useEffect(() => {
    sceneRef.current?.setCameraGuide(guide.cameraHeight, guide.horizontalFov);
  }, [guide.cameraHeight, guide.horizontalFov, sceneRef]);

  const changeCapture = (patch: Partial<CaptureSettings>) => {
    setCapture(previous => ({ ...previous, ...patch }));
    model.clearScene();
  };
  const changeView = (next: SceneView) => {
    setView(next);
    sceneRef.current?.setView(next);
  };
  const startCamera = () => {
    setPreview('rgb');
    void model.startCamera(deviceId, backend);
  };
  const exportScene = () => {
    model.exportPLY();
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
        <button className={`button camera-button ${cameraActive ? 'stop-button' : 'primary'}`} onClick={cameraActive ? model.stopCamera : startCamera}>
          <Icon name="camera" />{cameraActive ? 'Stop webcam' : 'Start webcam'}
        </button>
      </nav>
    </header>

    <main className="workbench">
      <Viewport
        stageRef={model.stageRef} view={view} onView={changeView} onZoom={direction => sceneRef.current?.zoomBy(direction)}
        colorMode={colorMode} onColorMode={setColorMode} range={capture} source={source} paused={paused}
        onPause={() => model.setPaused(!paused)} onStart={startCamera} activity={{ cameraActive, live, loading, requesting }}
        rendererMode={model.rendererMode} sceneError={model.sceneError} metrics={metrics}
      />

      <aside className="rail input-rail" aria-label="Capture input">
        <section className="input-section">
          <h2>Capture source</h2>
          <div className="segmented source-tabs" role="group" aria-label="Capture source">
            <button aria-pressed={source === 'demo'} onClick={() => model.setSource('demo')}>Demo</button>
            <button aria-pressed={source === 'webcam'} onClick={() => model.setSource('webcam')}>Webcam</button>
          </div>
          <div className="camera-preview">
            <video ref={model.videoRef} autoPlay muted playsInline className={source === 'webcam' && cameraActive && (preview === 'rgb' || !live) ? '' : 'media-hidden'} aria-label="Live webcam preview, unmirrored" />
            <canvas ref={model.previewRef} className={source === 'demo' || (preview === 'depth' && live) ? '' : 'media-hidden'} aria-label={source === 'demo' ? 'Synthetic scene preview' : 'Estimated relative depth preview'} />
            {source === 'webcam' && !cameraActive && <div className="camera-empty"><Icon name="camera" /><span>Camera is off</span></div>}
            {live && <div className="segmented preview-switch" role="group" aria-label="Webcam preview">
              <button aria-pressed={preview === 'rgb'} onClick={() => setPreview('rgb')}>RGB</button>
              <button aria-pressed={preview === 'depth'} onClick={() => setPreview('depth')}>Depth</button>
            </div>}
          </div>
          <div className="preview-caption">
            <strong>{source === 'demo' ? 'Synthetic room' : 'Webcam preview'}</strong>
            <span>{source === 'demo' ? 'Camera off' : live ? preview === 'rgb' ? 'Unmirrored video' : 'Estimated depth' : loading ? 'Preparing' : 'Camera off'}</span>
          </div>
        </section>

        <section className="input-section device-section" aria-label="Camera settings">
          <label className="field-label" htmlFor="camera-input">Camera input</label>
          <select id="camera-input" value={deviceId} disabled={cameraActive} onChange={event => setDeviceId(event.target.value)}>
            <option value="">Default camera</option>
            {model.devices.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}
          </select>

          <label className="field-label inference-label" htmlFor="inference-device">Depth inference</label>
          <select id="inference-device" value={backend} disabled={cameraActive} onChange={event => setBackend(event.target.value as 'webgpu' | 'wasm')}>
            <option value="webgpu">WebGPU</option>
            <option value="wasm">CPU / WASM</option>
          </select>
          <div className={`model-status ${status.phase === 'error' ? 'error' : ''}`} role="status">
            {source === 'webcam' && <span>{status.message}</span>}
            {status.backend && <span className="backend-label">{status.backend}</span>}
            {loading && status.progress !== undefined && <progress max="100" value={Math.min(100, Math.max(0, status.progress))} aria-label="Model download progress" />}
          </div>
        </section>

        <section className="input-section rig-section">
          <div className="section-heading"><h3>Camera rig</h3><span>{status.phase === 'loading' || live ? '1 active' : '0 active'}</span></div>
          <button className="inline-link" onClick={() => setHelp('rig')}>Four-camera setup</button>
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
          <details className="advanced">
            <summary>Camera geometry</summary>
            <div>
              <NumberField label="Field of view" value={horizontalFov} min={30} max={110} step={1} unit="°" onChange={horizontalFov => changeCapture({ horizontalFov })} />
              <NumberField label="Height" value={cameraHeight} min={0} max={4} unit="m" onChange={cameraHeight => changeCapture({ cameraHeight })} />
              <p className="muted small-note">Set these to match your fixed webcam. Depth is estimated.</p>
            </div>
          </details>
        </section>

        <div className="reset-area">
          <button className="button secondary full" onClick={() => { model.clearScene(); changeView('orbit'); }}>Reset scene</button>
        </div>
      </aside>
    </main>

    <HelpDialog open={help !== null} section={help || 'overview'} onClose={() => setHelp(null)} />
  </div>;
}
