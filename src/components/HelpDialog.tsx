import { useEffect, useRef } from 'react';

export function HelpDialog({ open, onClose, section = 'overview' }: { open: boolean; onClose: () => void; section?: 'overview' | 'rig' }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose(); }} aria-labelledby="help-title">
    <div className="dialog-inner">
      <div className="dialog-heading">
        <h2 id="help-title">{section === 'rig' ? 'Align two webcams' : 'Reading the room'}</h2>
        <button className="icon-button" aria-label="Close help" onClick={onClose}>×</button>
      </div>
      <p className="lead">Blue shows the room. Mint highlights the current person. The dotted line traces recent movement. Demo uses a synthetic room and a simulated walk.</p>
      <section>
        <h3>Set up your cameras</h3>
        <p>Choose <strong>Start webcam</strong> and allow camera access. The depth and pose models download on first use. Frames stay on this device.</p>
        <p>To add another view, choose a different device under <strong>Camera 2 input</strong> and start it. Keep both cameras still and aim them at an overlapping area. Doors, shelves and furniture at different depths give the app fixed points to match.</p>
        <p>Camera 1 stays visible while alignment runs. After moving a camera, choose <strong>Retry room alignment</strong>. Use <strong>Reset scene</strong> to relearn the background.</p>
      </section>
      <section>
        <h3>Explore the view</h3>
        <p><strong>Front</strong> lines up with Camera 1. Drag to rotate the room, or choose <strong>Top</strong> for the path and camera positions. Scroll or pinch to zoom. <strong>Fit scene</strong> restores the selected angle.</p>
        <p>Pause freezes the surfaces and tracking while you explore. Choose <strong>Original color</strong> for camera colors, <strong>Depth</strong> for approximate distance from Camera 1, or <strong>Recency</strong> to see when a surface was last observed.</p>
      </section>
      <section>
        <h3>What the cameras can see</h3>
        <p>The app can follow one person at a time. A clear view of the shoulders or hips helps. Stable surfaces stay in place behind moving people. Gaps indicate areas the cameras have yet to observe or where depth changes sharply.</p>
        <p>Depth, scale and floor height are estimates. Export PLY saves a colored point cloud. If WebGPU is unavailable, stop capture, choose CPU / WASM under Depth inference and start again.</p>
      </section>
      <div className="dialog-actions"><button className="button primary" onClick={onClose}>Back to capture</button></div>
    </div>
  </dialog>;
}
