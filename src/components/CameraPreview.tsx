import type { useCapture } from '../useCapture';

export type PreviewMode = 'rgb' | 'depth';

interface CameraPreviewProps {
  camera: 1 | 2;
  model: ReturnType<typeof useCapture>;
  preview: PreviewMode;
  onPreview: (preview: PreviewMode) => void;
  hidden?: boolean;
}

export function CameraPreview({ camera, model, preview, onPreview, hidden }: CameraPreviewProps) {
  const { status, videoRef, previewRef } = model;
  const { cameraActive, live, loading, stalled } = model.activity;
  const showVideo = cameraActive && (preview === 'rgb' || !live);
  const showCanvas = preview === 'depth' && live;
  const name = `Camera ${camera}`;

  return <div hidden={hidden}>
    <details hidden={!cameraActive}><summary aria-label={`${name} preview`}>{name} preview
      {live && <span className="depth-rate">{model.paused ? 'Paused' : model.metrics.captureFps > 0 ? `${model.metrics.captureFps.toFixed(1)} Hz` : 'Depth received'}</span>}
    </summary>
      <div className="camera-preview">
        <video ref={videoRef} autoPlay muted playsInline className={showVideo ? '' : 'media-hidden'} aria-label={`${name} live preview, unmirrored`} />
        <canvas ref={previewRef} className={showCanvas ? '' : 'media-hidden'} aria-label={`${name} estimated relative depth`} />
        {live && <div className="segmented preview-switch" role="group" aria-label={`${name} preview mode`}>
          <button aria-pressed={preview === 'rgb'} onClick={() => onPreview('rgb')}>RGB</button>
          <button aria-pressed={preview === 'depth'} onClick={() => onPreview('depth')}>Depth</button>
        </div>}
      </div>
    </details>
    <div className={`model-status ${status.phase === 'error' || stalled ? 'error' : ''}`} role="status" aria-label={`${name} status`}>
      <span>{status.muted ? `${name} is muted by the browser or device. Check camera access or try desktop Chrome.`
        : stalled ? `${name} stopped sending depth frames. Check the connection or restart capture.`
        : status.phase === 'error' ? `${name} · ${status.message}` : status.message}</span>
      {status.backend && <span className="backend-label">{status.backend}</span>}
      {loading && status.progress !== undefined && <progress max="100" value={Math.min(100, Math.max(0, status.progress))} aria-label={`${name} model download progress`} />}
    </div>
  </div>;
}
