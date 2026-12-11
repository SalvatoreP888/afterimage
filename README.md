# Afterimage — live spatial capture prototype

Turn one or two fixed webcam views into an estimated 3D room. The viewer
learns stationary surfaces, highlights the current person in mint, and traces
their recent path. The synthetic demo needs no camera access. Webcam mode uses
only observed data and can leave gaps where the cameras cannot see.

Scale is approximate. The viewer follows one person at a time and exports a
colored point cloud.

## Run on your computer

Use a desktop or laptop with **Node.js 22.12 or newer** and a current version of
Chrome. WebGL2 accelerates the viewer; a software preview is available
when WebGL2 cannot start or loses its context. WebGPU with hardware acceleration is recommended for depth inference. A CPU/WASM mode is available, but it can be much
slower. No paid API key is required.

1. Extract the entire project folder. Choose **Download source** in the hosted app to get the ZIP.
2. Open a terminal in that folder.
3. Run:

```bash
npm ci
npm start
```

The local app opens in your browser, normally at `http://localhost:5173`.
If port 5173 is occupied, stop the other server or run `npm start -- --port 5174`.
Keep the terminal running while using the app; press **Ctrl+C** to stop it.

**Mac shortcut:** double-click `launch.command`. If the downloaded file is not
executable, run `chmod +x launch.command` once, then run `./launch.command`.
The shortcut checks Node/npm, installs the pinned dependencies with `npm ci`,
and starts the local app. It does not install Node itself.

**Windows shortcut:** double-click `start-windows.cmd`. It performs the same
checks and setup. Node installation guidance is at [nodejs.org](https://nodejs.org/).

Do not open `index.html` directly as a `file://` URL. The app needs its local
server and bundled worker. For a hosted copy, use HTTPS. Camera permission is
requested only after you choose **Start webcam**.

## First use

### Explore the demo

The demo shows a **synthetic** person walking in a furnished room. It uses the
same surface renderer as the live view. Its geometry and walk are generated in code.

- Drag to orbit. Scroll, pinch, or use the zoom buttons. **Fit scene** restores the selected angle.
- Choose **Top** for a floor plan or **Front** for a straight view.
- Pause to freeze both the room and the person while exploring the scene.
- Switch on **Skeleton**, **Follow person**, or **Person only**. The movement trail is separate from the body.
- Use **Reset scene** to clear learned surfaces and the trail. The demo restarts its walk.

### Start the webcam

The camera input selectors automatically list video devices available to your browser and
refresh as devices connect or disconnect. Some browsers hide the full list
until you allow camera access. Stop a camera before changing its input.

1. Select your preferred inference device, then choose **Start webcam**.
2. Allow the browser to use your camera. Audio is never requested.
3. Wait for the depth and optional pose models to download on first use. This
   can take a few minutes. Network access to Hugging Face, jsDelivr and Google's
   model storage must be available.
4. Keep the camera fixed. Stand where the camera can see your body; enough light,
   a sharp image and a clear view of your torso help tracking.
5. Webcam mode starts in **Front**, aligned with Camera 1. Drag or select **Orbit** to inspect the 3D shape. For diagnostics, expand a camera preview to compare **RGB / Depth**.
6. Try **Follow person**, then move sideways and toward or away from the camera.

### Combine two cameras

1. On your Mac, open Afterimage in your browser and select the built-in webcam
   under **Camera 1 input** and the Logitech under **Camera 2 input**. Start both
   and allow camera access.
2. Keep both cameras fixed and pointed at an overlapping area with visible
   details at different depths, such as door frames, shelves, or furniture.
   Afterimage automatically compares stable features across both camera feeds.
3. **Both** starts in **Orbit**. While **Unaligned scans** is visible, Orbit
   and Top place both reconstructions on the same grid with a temporary gap.
   Their relative positions are unknown. Front shows each view head-on.
   **Two cameras combined** means the app has estimated their relative positions.
   If the shared point count stays low, improve lighting or overlap. After
   moving a camera, choose **Retry room alignment**.
4. Choose **Camera 1** or **Camera 2** to inspect and export one view while both
   continue capturing. Use **Both** to return. Until alignment succeeds, select
   one camera before exporting. **Swap camera inputs** reopens the webcams in
   reverse order and starts a new alignment. The input menus also work live.

The number beside each camera preview is its depth update rate in Hz. If a
camera stops sending frames, the other view stays available. **Copy camera status**
copies local troubleshooting details without images or device identifiers. For a muted or
unavailable input, check camera permissions and close other apps using it.
If a WebGPU model fails before its first frame, that camera retries on CPU.

Afterimage estimates relative camera pose from matching fixed image features
and inferred depth. Each feed contributes its own stationary surface. To avoid duplicate bodies from
different exposure times, the app uses a single current silhouette, preferring
Camera 1 when both cameras detect a person.
The floor height and absolute scale are estimates. Use **Reset scene** to rebuild
the background after moving furniture. Two feeds can lower the depth update rate.

The depth model is approximately 99 MB in the WebGPU configuration or 27 MB in
the CPU configuration, plus the pose model and runtime files. Download progress
is per file. Browser caches can reduce later downloads; offline startup is not
guaranteed and cached data may be evicted.

If WebGPU fails, stop capture, select **CPU / WASM**, and start again. CPU mode is
useful for compatibility checks and may update too slowly for convincing motion.
The interface reports rendering frame rate separately from inference update rate;
a smooth viewer does not mean the depth model is processing 30 frames per second.

## What the controls mean

| Control | Effect |
| --- | --- |
| Room & person | Blue represents room samples, mint represents the current person mask. |
| Original color | Surface colors come from the camera or synthetic fixture. |
| Depth | Estimated distance along Camera 1’s forward axis from near to far. |
| Recency | Time since the last observation, from fresh to three seconds old. |
| Camera guides | Shows estimated camera positions in the 3D view when they fit. Choose Top to see the cameras clearly. |
| Floor grid | Toggles the reference grid in Orbit and Top. |
| Person only | Isolates the detected person mask. Turning it off restores the room. |
| Follow person | Moves the virtual camera with the track. |
| Skeleton | Connects visible body landmarks when a pose is available. |
| Movement trail | Shows recent estimated positions on the ground. |
| Point size | Controls the sample dots over the continuous surfaces. Zero hides dots on connected surfaces. |
| Near / Far | Defines how relative inverse depth maps to the approximate display range. |
| Field of view / Height | Sets the assumed fixed-camera geometry. |
| Export PLY | Downloads current samples with source colors, approximate coordinates, age and person flags. |

Changing camera geometry restarts background learning. Backgrounding the page
pauses capture. Resume when you return. Reduced-motion preferences start the
demo paused with its first frame visible.

## How it works

The browser captures one unmirrored RGB frame, estimates relative inverse depth
with **Depth Anything V2 Small**, and optionally detects a person with **MediaPipe
Pose Landmarker**. RGB, depth and pose refer to the same frozen image. A worker
runs depth inference with one frame in flight so old frames cannot build up in
an unbounded processing queue.

Afterimage backprojects the depth image into a grid of 3D vertices. Adjacent
samples form triangles where depth and mask boundaries allow it. Camera frames
replace the current person while learned room samples survive occlusion. Both
WebGL2 and Canvas2D draw these same surfaces.
See [the architecture](docs/ARCHITECTURE.md) and
[the engine contract](docs/ENGINE.md) for the exact model.

### Where it is approximate

- Relative monocular depth has unknown metric scale. Near/far mapping makes it
  useful to view, but distances and walking trajectories can expand, contract or
  drift as the scene changes.
- Unseen surfaces are absent. Orbiting behind a person reveals incomplete
  geometry, not a recovered back view.
- This version assumes the physical camera remains stationary. Moving it creates
  inconsistent world coordinates; there is no visual SLAM or camera pose tracking.
- Person landmarks are estimates. The viewer projects image landmarks using
  estimated local depth and anchors the track at the hips or visible shoulders.
- A person mask separates people from the scene. Other moving objects are not
  automatically tracked as dynamic objects and may leave longer trails.
- No photometric optimization, learned Gaussian covariance, spherical harmonics,
  multi-view densification or full dynamic 3DGS training is performed.
- A PLY point export is not a watertight mesh or a print-ready model. It also is
  not an optimized Gaussian scene file for standard 3DGS viewers.

## Four cameras in a room

The accompanying [multi-camera toolkit](docs/MULTICAMERA.md) is a separate,
executable Python foundation. It fits lens intrinsics, places fixed cameras into
one room coordinate system, and triangulates matched synchronized 2D landmarks.
It includes a printable board and an explicitly synthetic four-camera fixture.

For a real four-camera system, the next work is simultaneous capture, a shared
exposure clock, cross-view person matching, live track streaming and consistent
metric depth for accurate dense surface fusion. The browser can combine two
calibrated cameras in a shared viewer with estimated depth.
Do not expect four independently inferred relative-depth images to align merely
because their camera poses are known.

## Privacy and network behavior

Camera images and inferred geometry are processed on your device. The application
contains no frame-upload endpoint, remote inference call, analytics or recording
service. Internet requests fetch app dependencies and model/runtime assets.
Exporting a PLY downloads a file locally. Stop webcam releases the camera tracks.

This is source code you can inspect and run locally. A third-party server hosting
a modified version could change that behavior; these statements describe the
included code. Browser/OS camera permission and hardware access remain under
your control.

## Verification and development

```bash
npm test
npm run typecheck
npm run build
npm run preview
```

The TypeScript suite covers projection, temporal memory, export structure,
synthetic demo behavior, depth normalization, and two-camera calibration.
An optional visual regression check uses Python Playwright, Pillow and Chromium.
With the preview running, run `python tests/check_viewer.py` to check real pixels
on both renderer paths. Run `python tests/check_cameras.py` to test two simulated
webcams, input switching, automatic alignment and export. Both scripts accept
an alternate local URL.

The Python toolkit contains **12 tests** for coordinate transforms, metric
triangulation, distortion and invalid-observation rejection:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r calibration/requirements.txt
python -m unittest discover -s tests -p test_calibration.py -v
```

Synthetic numerical tests validate the mathematics and failure gates. They do
not establish physical-room accuracy, real-camera latency, or compatibility with
every GPU/browser. The webcam needs testing on your actual machine and camera.

`npm run dev` and `npm run preview` listen on all interfaces for development.
Use `npm start` for the default loopback-only local launch. Avoid exposing a
development server to an untrusted network.

## Sources and upstream components

- [Depth Anything V2 repository](https://github.com/DepthAnything/Depth-Anything-V2)
- [ONNX Depth Anything V2 Small model](https://huggingface.co/onnx-community/depth-anything-v2-small)
- [Transformers.js WebGPU guide](https://huggingface.co/docs/transformers.js/guides/webgpu)
- [MediaPipe Pose Landmarker for Web](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js)
- [Three.js documentation](https://threejs.org/docs/)
- [Original 3D Gaussian Splatting project](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/)
- [OpenCV camera calibration](https://docs.opencv.org/4.13.0/d9/d0c/group__calib3d.html)

Dependencies and model weights retain their upstream licenses. This prototype
uses the Small depth model; licensing differs for other model sizes.
