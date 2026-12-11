import type { RefObject } from 'react';
import type { SceneView } from '../scene/visualization';
import type { Metrics, Source } from '../useCapture';
import { Icon } from './Icon';

const VIEWS = { orbit: 'Orbit', front: 'Front', top: 'Top' } as const;
interface ViewportProps {
  stageRef: RefObject<HTMLDivElement | null>;
  secondStageRef: RefObject<HTMLDivElement | null>;
  split: boolean;
  preview: boolean;
  showSecond: boolean;
  secondOnly: boolean;
  view: SceneView;
  onView: (view: SceneView) => void;
  onFit: () => void;
  expanded: boolean;
  onExpand: () => void;
  onZoom: (direction: 1 | -1) => void;
  source: Source;
  paused: boolean;
  personOnly: boolean;
  error?: string;
  onPause: () => void;
  onStart: () => void;
  startLabel: string;
  startDisabled: boolean;
  combining: boolean;
  activity: { cameraActive: boolean; live: boolean; loading: boolean; requesting: boolean; stalled: boolean };
  rendererMode: 'gpu' | 'software';
  sceneError: string;
  metrics: Metrics;
}

export function Viewport({ stageRef, secondStageRef, split, preview, secondOnly, showSecond, view, onView, onZoom, onFit, expanded, onExpand, source, paused, onPause,
  onStart, startLabel, startDisabled, combining, activity, rendererMode, sceneError, metrics, error, personOnly }: ViewportProps) {
  const { cameraActive, live, loading, requesting } = activity;
  const demo = source === 'demo';
  const running = !paused && (demo || live);
  const sceneStatus = paused && (demo || cameraActive) ? 'Paused' : demo ? 'Demo running' : combining ? 'Two cameras combined'
    : preview ? 'Unaligned scans' : split ? 'Separate views' : secondOnly ? 'Camera 2 live' : live ? showSecond ? 'Camera 1 live' : 'Webcam running'
    : activity.stalled ? 'Waiting for frames' : loading ? 'Preparing webcam' : 'Webcam off';
  const expandLabel = expanded ? 'Exit expanded view' : 'Expand view';
  const pauseLabel = paused ? 'Resume observations' : 'Pause observations';
  return <section className="viewport-panel" aria-label="3D reconstruction">
    <div className={split ? 'scene-wrap split' : 'scene-wrap'}>
      <div className="scene" ref={stageRef} hidden={secondOnly} />
      <div className="scene scene-secondary" ref={secondStageRef} hidden={!secondOnly && !split} />
      {split && <div className="pane-labels"><span>Camera 1</span><span>Camera 2</span></div>}
      <div className="scene-status">
        <span className={running ? 'dot active' : 'dot'} />
        <span role="status">{sceneStatus}</span>
        <button className="scene-button" disabled={(!demo && !live && !(paused && cameraActive)) || !!sceneError} onClick={onPause} aria-label={pauseLabel} title={pauseLabel}>
          <Icon name={paused ? 'play' : 'pause'} />
        </button>
      </div>
      <div className="segmented view-tabs" role="group" aria-label="View angle">
        {(Object.keys(VIEWS) as SceneView[]).map(name =>
          <button key={name} aria-pressed={view === name} onClick={() => onView(name)}><Icon name={name} />{VIEWS[name]}</button>
        )}
      </div>
      <button className="expand" onClick={onExpand} aria-label={expandLabel} title={expandLabel}>
        <Icon name={expanded ? 'shrink':'expand'} />
      </button>
      {sceneError ? <div className="scene-notice error" role="alert">{sceneError}</div> :
        !demo && !cameraActive ? <div className="scene-notice">
          <Icon name="camera" /><h2>{error ? 'Camera unavailable' : 'Webcam is off'}</h2>
          <p>{error || 'Start your webcam to build a 3D view of your space.'}</p>
          <button className="button primary" onClick={onStart} disabled={startDisabled}>{startLabel}</button>
        </div> :
        loading ? <div className="scene-notice" role="status">{requesting ? 'Allow camera access to begin' : 'Loading depth models on this device…'}</div> :
        activity.stalled ? <div className="scene-notice" role="status">Depth frames have stopped. Check the camera connection or restart capture.</div> :
        !demo && !metrics.points && <div className="scene-notice" role="status">{personOnly ? 'No person visible. Turn off Person only to see the room.' : 'Waiting for the first depth frame…'}</div>}
      <div className="scene-bottom">
        <span className="orbit-hint"><Icon name="mouse" />Drag to orbit<span>·</span>Scroll to zoom</span>
        <div className="zoom-controls" role="group" aria-label="Viewport navigation">
          <button className="scene-button" onClick={() => onZoom(-1)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
          <button className="scene-button" onClick={() => onZoom(1)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
          <button className="scene-button scene-fit" onClick={onFit} disabled={!metrics.points}><Icon name="center" />Fit scene</button>
        </div>
      </div>
    </div>
    <div className="metrics" aria-label="Live performance">
      <div>Points <strong>{metrics.points.toLocaleString()}</strong></div>
      <div>{rendererMode === 'software' ? 'Software' : 'Render'} <strong>{metrics.renderFps ? Math.round(metrics.renderFps)+' FPS' : '—'}</strong></div>
      {live && <div>Depth <strong>{metrics.captureFps.toFixed(1)} Hz</strong></div>}
      <div>Person tracked <strong>{metrics.track ? 1 : 0}</strong></div>
    </div>
  </section>;
}
