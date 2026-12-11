import type { useCapture } from '../useCapture';
import { Icon } from './Icon';

export type PreviewMode = 'rgb' | 'depth';

interface CameraPreviewProps {
  camera: 1 | 2;
  model: ReturnType<typeof useCapture>;
  preview: PreviewMode;
  onPreview: (preview: PreviewMode) => void;
  hidden?: boolean;
}

export function CameraPreview({ camera, model, preview, onPreview, hidden }: CameraPreviewProps) {
  const demo = model.source === 'demo';
  const { status, videoRef, previewRef } = model;
  const { cameraActive, live, loading } = model.activity;
  const showVideo = !demo && cameraActive && (preview === 'rgb' || !live);
  const showCanvas = demo || (preview === 'depth' && live);
  const name = `Camera ${camera}`;

  return <div hidden={hidden}>
    <div className="camera-preview">
      <video ref={videoRef} autoPlay muted playsInline className={showVideo ? '' : 'media-hidden'} aria-label={`${name} live preview, unmirrored`} />
      <canvas ref={previewRef} className={showCanvas ? '' : 'media-hidden'} aria-label={demo ? 'Synthetic scene preview' : `${name} estimated relative depth`} />
      {!demo && !cameraActive && <div className="camera-empty"><Icon name="camera" /><span>Camera is off</span></div>}
      {live && <div className="segmented preview-switch" role="group" aria-label={`${name} preview mode`}>
        <button aria-pressed={preview === 'rgb'} onClick={() => onPreview('rgb')}>RGB</button>
        <button aria-pressed={preview === 'depth'} onClick={() => onPreview('depth')}>Depth</button>
      </div>}
    </div>
    <div className="preview-caption">
      <strong>{demo ? 'Synthetic room' : name}</strong>
      <span>{live ? preview === 'rgb' ? 'Unmirrored video' : 'Estimated depth' : loading ? 'Preparing' : 'Camera off'}</span>
    </div>
    {!demo && <div className={`model-status ${status.phase === 'error' ? 'error' : ''}`} role="status" aria-label={`${name} status`}>
      <span>{status.message}</span>
      {status.backend && <span className="backend-label">{status.backend}</span>}
      {loading && status.progress !== undefined && <progress max="100" value={Math.min(100, Math.max(0, status.progress))} aria-label={`${name} model download progress`} />}
    </div>}
  </div>;
}
