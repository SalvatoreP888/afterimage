import type { RefObject } from 'react';
import type { CaptureSettings } from '../core/types';
import { rampGradient, type ColorMode, type SceneView } from '../scene/visualization';
import type { Metrics, Source } from '../useCapture';
import { Icon } from './Icon';

const VIEWS = { orbit: 'Orbit', front: 'Front', top: 'Top' } as const;
const MODES = { rgb: 'Original color', depth: 'Depth', recency: 'Recency' } as const;

interface ViewportProps {
  stageRef: RefObject<HTMLDivElement | null>;
  view: SceneView;
  onView: (view: SceneView) => void;
  onFit: () => void;
  reduceTrails: boolean;
  onReduceTrails: (on: boolean) => void;
  onZoom: (direction: 1 | -1) => void;
  colorMode: ColorMode;
  onColorMode: (mode: ColorMode) => void;
  range: Pick<CaptureSettings, 'near' | 'far'>;
  source: Source;
  paused: boolean;
  onPause: () => void;
  onStart: () => void;
  startLabel: string;
  startDisabled: boolean;
  combining: boolean;
  activity: { cameraActive: boolean; live: boolean; loading: boolean; requesting: boolean };
  rendererMode: 'gpu' | 'software';
  sceneError: string;
  metrics: Metrics;
}

export function Viewport({
  stageRef, view, onView, onZoom, onFit, reduceTrails, onReduceTrails, colorMode, onColorMode, range, source, paused, onPause, onStart, startLabel, startDisabled, combining,
  activity, rendererMode, sceneError, metrics,
}: ViewportProps) {
  const { cameraActive, live, loading, requesting } = activity;
  const demo = source === 'demo';
  const running = !paused && (demo || live);
  const sceneStatus = paused ? 'Observations paused' : demo ? 'Demo running' : combining ? 'Two cameras combined' : live ? 'Webcam running' : loading ? 'Preparing webcam' : 'Waiting for webcam';
  const track = metrics.track ? (demo ? 'Simulated' : 'Estimated') : '—';

  return <section className="viewport-panel" aria-labelledby="viewport-title">
    <div className="viewport-toolbar">
      <div className="viewport-heading"><span className="viewport-icon"><Icon name="box" /></span><h2 id="viewport-title">3D reconstruction</h2></div>
      <div className="segmented view-tabs" role="group" aria-label="View angle">
        {(Object.keys(VIEWS) as SceneView[]).map(viewName =>
          <button key={viewName} aria-pressed={view === viewName} onClick={() => onView(viewName)}>{VIEWS[viewName]}</button>
        )}
      </div>
    </div>

    <div className="color-toolbar">
      <div className="color-controls">
        <span>Color by</span>
        <div className="segmented color-tabs" role="group" aria-label="Color by">
          {(Object.keys(MODES) as ColorMode[]).map(mode =>
            <button key={mode} aria-pressed={colorMode === mode} onClick={() => onColorMode(mode)}>{MODES[mode]}</button>
          )}
        </div>
      </div>
      {colorMode === 'depth' && <ColorLegend mode="depth" start={`Near · ${range.near} m`} end={`Far · ${range.far} m`} description="Approximate depth along the forward direction of Camera 1" />}
      {colorMode === 'depth' && <span className="scene-explanation">Estimated depth along Camera 1’s forward direction</span>}
      <label className="scene-trail-control"><input type="checkbox" checked={reduceTrails} onChange={event => onReduceTrails(event.target.checked)} /> Reduce trails</label>
      {colorMode === 'recency'  && <ColorLegend mode="recency" start="Latest" end="Older" description="Hue changes over three half-lives since the last observation" />}
    </div>

    <div className="scene-wrap">
      <div className="scene" ref={stageRef} />
      <div className="scene-status" role="status">
        <span className={`dot ${running ? 'active' : ''}`} />
        <span>{sceneStatus}</span>
        {rendererMode === 'software' && <span className="software-label" title="Rendering a sample of up to 7,600 splats on the CPU">Software view</span>}
      </div>
      <button className="scene-button pause-button" disabled={(!demo && !live) || !!sceneError} onClick={onPause} aria-label={paused ? 'Resume observations' : 'Pause observations'} title={paused ? 'Resume observations' : 'Pause observations to see the scene fade'}>
        <Icon name={paused ? 'play' : 'pause'} />
      </button>

      {sceneError && <div className="scene-notice error"><h3>3D view unavailable</h3><p>{sceneError}</p></div>}
      {!sceneError && !demo && !cameraActive && !metrics.splats && <div className="scene-notice">
        <Icon name="camera" />
        <h3>Webcam is off</h3>
        <p>Start your webcam to see an estimated 3D view of your space.</p>
        <button className="button primary" onClick={onStart} disabled={startDisabled}>{startLabel}</button>
      </div>}
      {loading && <div className="loading-notice" role="status"><span className="spinner" />{requesting ? 'Allow camera access to begin' : 'Loading depth models on this device'}</div>}

      <div className="scene-bottom">
        <span className="orbit-hint">Drag to orbit<span className="desktop-hint"> · Scroll to zoom</span><span className="touch-hint"> · Pinch to zoom</span></span>
        <div className="zoom-controls" role="group" aria-label="Viewport navigation">
          <button className="scene-button" onClick={() => onZoom(-1)} disabled={!!sceneError} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
          <button className="scene-button" onClick={() => onZoom(1)} disabled={!!sceneError} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
          <button className="scene-button scene-fit" onClick={onFit} disabled={!!sceneError || !metrics.splats}><Icon name="center" /> Fit scene</button>
        </div>
      </div>
    </div>

    <div className="metrics" aria-label="Live performance">
      <div><span>Splats in scene</span><strong>{metrics.splats.toLocaleString()}</strong></div>
      <div><span>Render rate</span><strong>{metrics.renderFps ? Math.round(metrics.renderFps) : '—'}{metrics.renderFps > 0 && <small>fps</small>}</strong></div>
      <div><span>Depth updates</span><strong>{live && metrics.captureFps ? <>{metrics.captureFps.toFixed(1)}<small>Hz</small></> : '—'}</strong></div>
      <div><span>Person track</span><strong className={metrics.track ? 'track-value tracking' : 'track-value'}>{track}</strong></div>
    </div>
  </section>;
}

function ColorLegend({ mode, start, end, description }: { mode: 'depth' | 'recency'; start: string; end: string; description: string }) {
  return <div className="color-legend" title={description} aria-label={description}>
    <span>{start}</span><i style={{ background: rampGradient(mode) }} aria-hidden="true" /><span>{end}</span>
  </div>;
}
