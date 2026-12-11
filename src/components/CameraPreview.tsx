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
  const { cameraActive, live, loading } = model.activity;
  const showVideo = cameraActive && (preview === 'rgb' || !live);
  const showCanvas = preview === 'depth' && live;
  const name = `Camera ${camera}`;

  return <div hidden={hidden}>
    <details hidden={!cameraActive}><summary>{name} preview</summary>
      <div className="camera-preview">
        <video ref={videoRef} autoPlay muted playsInline className={showVideo ? '' : 'media-hidden'} aria-label={`${name} live preview, unmirrored`} />
        <canvas ref={previewRef} className={showCanvas ? '' : 'media-hidden'} aria-label={`${name} estimated relative depth`} />
        {live && <div className="segmented preview-switch" role="group" aria-label={`${name} preview mode`}>
          <button aria-pressed={preview === 'rgb'} onClick={() => onPreview('rgb')}>RGB</button>
          <button aria-pressed={preview === 'depth'} onClick={() => onPreview('depth')}>Depth</button>
        </div>}
      </div>
    </details>
    <div className={`model-status ${status.phase === 'error' ? 'error' : ''}`} role="status" aria-label={`${name} status`}>
      <span>{status.message}</span>
      {status.backend && <span className="backend-label">{status.backend}</span>}
      {loading && status.progress !== undefined && <progress max="100" value={Math.min(100, Math.max(0, status.progress))} aria-label={`${name} model download progress`} />}
    </div>
  </div>;
}
