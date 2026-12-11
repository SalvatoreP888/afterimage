# Architecture and boundaries

Afterimage is a local browser application built with React, TypeScript, Vite and
Three.js. One or two fixed cameras feed a shared viewer. Camera 1 defines the
room coordinate system. Camera 2 contributes geometry after the automatic
room-anchor solver accepts a consistent pose.

## Runtime components

| Component | Responsibility |
| --- | --- |
| `src/App.tsx` | Source selection, settings, camera controls, status and help. |
| `src/useCapture.ts` | Camera stream ownership, capture generation guards, scene lifecycle, display metrics and export. |
| `src/vision/VisionPipeline.ts` | Frozen-frame capture, optional person pose/mask, one inference request in flight, pause/stop lifecycle. |
| `src/vision/depth.worker.ts` | Loads the pinned depth model and runs ONNX inference away from the UI thread. |
| `src/vision/normalization.ts` | Robust relative inverse-depth normalization and mask resizing. |
| `src/core/projection.ts` | Pinhole projection and pose anchoring using local depth. |
| `src/core/RoomStability.ts` | Identifies fixed samples over time and excludes people from background learning. |
| `src/core/surfaces.ts` | Retained room and current silhouette grids, triangles, two-view selection and point export. |
| `src/calibration/roomAlignment.worker.ts` | Matches stationary image features, estimates relative pose and checks consistency. |
| `src/scene/RoomScene.ts` | Owns the camera, controls, overlays, observed layers and renderer lifetime. |
| `src/scene/SurfaceRenderer.ts` | Indexed WebGL2 geometry and a software rasterizer sharing color and topology. |
| `src/core/demo.ts` | Explicitly synthetic geometry and motion, independent of camera/model availability. |
| `calibration/room_capture.py` | Offline lens calibration, common-room pose and synchronized landmark triangulation. |

## Single-camera data flow

```mermaid
flowchart TD
    A["Webcam frame"] --> B["Frozen RGB image"]
    B --> C["Depth worker"]
    B --> D["Person pose and mask"]
    C --> E["Approximate 3D projection"]
    D --> E
    E --> F["Fixed room and current person grids"]
    F --> G["3D surface viewer"]
```

Camera permission starts from a user action. The requested media stream contains
video only. The RGB preview is unmirrored, matching the projection coordinates.
The capture canvas is at most 192 × 144 pixels while preserving source aspect
ratio. The model's working image size is reduced for latency; this sacrifices
fine detail and is a prototype choice, not a claim of full-resolution capture.

One frozen canvas frame produces RGB, pose and mask. A copy of its RGBA buffer is
transferred to the depth worker. The frame timestamp is taken before inference,
so the system ages observations from capture time instead of pretending slow
results are newly observed. No new frame is submitted while a depth result is
pending. This favors freshness over processing every webcam frame.

Depth inference runs in a worker. MediaPipe pose runs on the main thread in this
version and may briefly block input/rendering on slow machines. Using a worker
for pose is a future performance improvement. Rendering, inference and capture
have different rates; the UI exposes render fps and inference Hz separately.

## Depth and coordinate conventions

Depth Anything V2 Small produces a relative inverse-depth estimate. The code
uses robust percentiles and gradual normalization to reduce abrupt range changes.
This is still a relative estimate: normalization cannot recover absolute scale.

The display mapping is:

```text
distance = 1 / (1/far + normalizedInverseDepth × (1/near − 1/far))
```

The viewer uses a right-handed room frame: +X right, +Y up, +Z back. The webcam
is assumed fixed at `(0, cameraHeight, 0)` looking toward −Z. The horizontal field
of view supplies an assumed focal length, and pixels are treated as square.
There is no lens distortion correction in the monocular browser path and no
camera-motion estimator. User-supplied FOV/height values do not make depth metric.

MediaPipe image landmarks use depth from the same frame. The track starts
at the midpoint of visible hips or shoulders. These estimates are for viewing
movement, with no guarantee of metric accuracy.

## Temporal representation and output

Each camera has one bounded background grid. Repeated stable observations lock
the depth of a ray. A person passing in front of the ray leaves the stored
background intact. Current silhouettes replace the previous frame. A separate
short path records movement. Pausing freezes the observation timestamp, so
reframing or exporting while paused uses the same data.

The viewer renders indexed surface meshes with a point overlay. See
[ENGINE.md](ENGINE.md) for the rendering contract. The standalone temporal
voxel cache remains available for experiments and its numerical tests run
independently of this viewer.

PLY export serializes visible colored point samples and supporting attributes.
It is not a closed mesh, a print-ready object, a saved video, or a standard trained
Gaussian radiance-field asset. Export is performed entirely in the browser.

## Lifecycle and resource ownership

- The React capture hook owns the `MediaStream`, active pipeline and scene.
- Each camera start is guarded by a generation counter. Late results from a
  stopped/replaced capture must be ignored.
- The pipeline permits only one inference frame in flight, uses a pause epoch to
  reject late pre-pause results, and terminates its worker on stop.
- Segmentation results are copied before MediaPipe result resources are closed.
- The renderer disposes controls, resize observer, geometries, materials and the
  WebGL context on teardown.
- Backgrounding the page pauses new observations. Returning requires a deliberate
  resume so a backgrounded task does not silently restart motion capture.

Model/runtime downloads happen at initialization; model inference does not upload
frames. Browser caches are opportunistic, so later runs can still need a network
connection. The prototype has no remote inference backend, image upload endpoint,
analytics client, authentication service or long-term recording database.

## Four-camera boundary

`CameraCalibration` represents lens intrinsics, optional distortion coefficients,
image dimensions and a row-major `worldFromCamera` transform. This is enough to
describe a camera geometrically, not enough to guarantee synchronized capture.

The Python tool calibrates lenses from a checkerboard, finds fixed camera poses
relative to a common stationary floor board, and triangulates corresponding image
landmarks. It validates capture-time skew, confidence, positive depth, ray angle
and reprojection error. Its fixture is explicitly synthetic. See
[MULTICAMERA.md](MULTICAMERA.md) for practical steps and caveats.

Live four-camera operation still needs:

1. A capture service and an exposure-time clock shared by the cameras.
2. Cross-view identity/landmark matching with occlusion handling.
3. Live triangulated track streaming into the viewer.
4. Metric depth consistency for dense fusion, followed by dynamic-surface handling.

The browser prototype does not perform these steps automatically. Four RGB
cameras may improve coverage and permit triangulation where views overlap;
they do not supply unseen geometry or a consistent metric depth map by themselves.

## Verification and remaining evidence

The TypeScript suite covers temporal map behavior, geometry,
point export and depth normalization. The Python suite has 12 tests covering
calibration transforms, metric triangulation, distortion and rejection gates.
The synthetic four-camera CLI fixture reconstructs its expected known points.

These tests verify numerical behavior and software contracts. Hardware-specific
inference throughput, camera latency, physical calibration accuracy, occlusion
robustness and prolonged browser memory behavior require measurements on the
actual deployment machine. No fixed real-time fps or centimeter-level room
accuracy is promised by this prototype.

## Primary references

- [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2)
- [Transformers.js WebGPU](https://huggingface.co/docs/transformers.js/guides/webgpu)
- [MediaPipe Pose Landmarker for Web](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js)
- [Three.js documentation](https://threejs.org/docs/)
- [Original 3D Gaussian Splatting](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/)
- [OpenCV pinhole camera model and calibration](https://docs.opencv.org/4.13.0/d9/d0c/group__calib3d.html)
- [OpenCV camera pose conventions](https://docs.opencv.org/4.13.0/d5/d1f/calib3d_solvePnP.html)
