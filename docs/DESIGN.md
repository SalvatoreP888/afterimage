# Interface and visualization contract

Afterimage is a working capture tool with a single primary scene, two narrow rails,
and live performance readouts. The concept uses charcoal surfaces, thin blue-gray
borders, mint actions, and readable sans-serif typography. The input preview is
synthetic only in Demo; webcam RGB and depth previews use captured/inferred data.

## Design tokens and components

- Background #0b1015; panel #0c141a; text #edf3f6; muted #a4b1ba; border #293740.
- Mint #a3f2cf marks selected controls and fresh observation status.
- DM Sans with local system fallback; heading 19–30 px; control labels 14–16 px;
  secondary compact performance metadata 12–13 px.
- Layout: 88 px header; input rail 264 px, flexible scene, controls rail 282 px.
  Medium and narrow screens place the scene before controls in document layout.
- Shared buttons, segmented switches, sliders, number fields, toggle controls,
  modal instructions, camera/status rows. No inert controls or displayed fake FPS.

## Functional deviations from the generated visual reference

The reference is a UI layout brief, not captured sensor data. Necessary refinements:

1. Camera rig reports zero active cameras in Demo instead of a misleading active camera.
2. Pausing observations is explicit so recency fading can be demonstrated.
3. Inference selector distinguishes WebGPU and CPU; initialization errors stay visible.
4. RGB/depth switching, Person only, and camera geometry help diagnose real capture.
5. Live telemetry replaces reference dashes only when actual values exist.
6. Synthetic geometry is deterministic code rather than a raster stand-in for 3D data.
7. GPU-unavailable environments get a visibly identified software renderer, using the
   same actual 3D data. It is a reduced-density preview, not a performance substitute.

## 3D contract

- One primary renderer owns the scene. Three.js is selected because the task needs
  true perspective, orbiting, depth, and many temporally fading observations.
- Room axes: +X right, +Y up, -Z forward. Single-camera metric scale is illustrative.
- Initial view is an oblique room view; Front and Top are explicit camera states.
- Splats represent sampled observed surfaces. Empty space is not evidence of absence;
  unobserved surfaces are not generated or filled in.
- Opacity encodes initial appearance, time since last observation, and a heuristic
  observation weight. This weight is not calibrated model uncertainty.
- Follow retargets the virtual camera, without moving or commanding a physical camera.
- Render frames and inference rate are distinct telemetry. Frames are not uploaded.
- CPU cache is bounded. GPU buffers are bounded by peak cache capacity. The software
  view selects a smaller display subset while leaving the actual cache/export intact.
- Real detections and shader timestamps share a monotonic seconds clock. Pausing
  observations lets aging continue; stopping the camera releases media tracks.
- Background tabs stop observations and require Resume on return. Reduced-motion
  users begin with observations paused and may explicitly start the demo.
- PLY export contains 3D positions, colors, opacity, approximate radii and sample ages;
  it is a point-cloud snapshot, not a learned radiance field or printable solid mesh.

See VALIDATION.md for observed browser checks and environmental limitations.
