# Verification report — prototype 0.1.0

## Completed checks

- Production TypeScript check and Vite build pass.
- 15 TypeScript tests pass: opacity half-life and fade-in, stale observations,
  bounded cache eviction, static/person separation, inverse-depth projection,
  malformed data, export, deterministic demo geometry, normalization, mask
  registration, and pause/stop cancellation during an in-flight inference.
- 12 Python numerical calibration/triangulation tests pass.
- The pinned real Depth Anything V2 Small model was executed on a sample image
  using native CPU inference. Its finite output tensor had the expected 144 ×
  192 shape. This validates the model API and processor assumptions, not browser
  GPU or webcam speed. See VISION.md for reproducible details.
- The synthetic four-camera fixture reconstructs three known points to floating-
  point tolerance. This is a consistency check, not a physical accuracy claim.
- Browser: synthetic scene, source switching, pause/resume, fading of old points,
  Front/Top view selection, skeleton and follow switches, help dialog, and PLY
  download were exercised. A browser-exported PLY contained exactly 25,504 vertex
  rows, matching its header.
- Camera startup returned an actionable `No webcam was found` message and restored
  an off state in the remote test environment. It did not silently substitute Demo.
- No horizontal document overflow at the 1363 × 936 desktop viewport.
- A same-origin 390 × 844 iframe exercised the mobile CSS viewport, single-column
  layout, native controls, and Front view selection without horizontal overflow.
  The cloud screenshot path did not display the nested canvas, so mobile 3D
  painting remains unverified on actual mobile hardware.

## Environment limitations

The remote browser reports GL_VENDOR/GL_RENDERER Disabled and cannot create a
WebGL context. It also has no webcam. The software fallback renders the real
synthetic geometry, but the remote browser's observed render rate was around
1 fps. That observation is not a performance estimate for a user's desktop GPU.
No claim of 30/60 fps capture or measured-room accuracy is made.

Still to validate on the target Mac: camera permissions and frame delivery,
browser model downloads, WebGPU shader/ONNX compatibility, MediaPipe detection,
end-to-end capture latency, tracking quality, and sustained thermals. WebGL
shader compilation has not been verified on a live GPU in this environment.
The Windows launcher is provided but has not been run on Windows.

## Visual comparison ledger

The complete generated design reference was inspected with view_image together
with the browser screenshot. The reference is 1536 × 1024; the available browser
viewport was 1363 × 936 and its documented API did not expose viewport resizing.
Responsive layout was checked in the 390 px iframe above.

| Comparison | Result and decision |
| --- | --- |
| Overall layout | Preserved header, source rail, broad 3D scene, temporal controls rail, bottom metrics. |
| Palette | Preserved charcoal surfaces, fine blue-gray borders, pale text, mint selections and main action. |
| Typography | Explicit type rules for headings, labels, inputs, sliders and small metadata; no browser-default chrome. |
| Copy and controls | Core reference labels retained. Functional additions and truthful camera status are recorded in DESIGN.md. |
| Scene asset | Replaced concept-only drawing with actual deterministic 3D sample geometry, never a raster pretending to be data. |
| Overflow | Rails scroll at shorter desktop heights; narrower screens put the scene above controls. No horizontal overflow in checked viewports. |
| State clarity | Demo/Synthetic, Camera off, Software preview, estimated depth, and planned cameras are explicit. |
| Interaction | UI selections update real state; pause ages observations; exported file validated; model/camera errors visible. |

The interface follows the concept's layout and visual system. Exact scene
appearance necessarily differs: generated concept pixels are not measured data,
and the verified browser used the reduced-density software renderer. No claim
of pixel-exact or GPU-path visual verification is made.

Temporary responsive harness and QA screenshots are excluded from the release.
