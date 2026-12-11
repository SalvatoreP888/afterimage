# Afterimage — live spatial capture prototype

Turn one or two webcam views into a live, estimated 3D surface. Fresh observations fade
in, old observations fade out, and a person can be followed in the 3D viewer.
The included synthetic demo lets you explore the interface before using a camera.

**This is a working prototype of temporal Gaussian surfels from inferred depth.**
It is not a trained 3D Gaussian Splatting radiance field, an accurate room scanner,
or a finished four-camera capture system. One ordinary webcam cannot directly
measure absolute depth or observe surfaces hidden behind you.

## Run on your computer

Use a desktop or laptop with **Node.js 22.12 or newer** and a current version of
Chrome. WebGL2 accelerates the viewer; a reduced-density software preview is available
when WebGL2 cannot start. WebGPU with hardware acceleration is recommended for depth inference. A CPU/WASM mode is available, but it can be much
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

The first screen shows a **synthetic** person moving in a synthetic room. It uses
the real temporal map and splat renderer, but neither the scene nor its motion is
a webcam measurement. No camera permission is needed for Demo.

- Drag the scene to orbit. Scroll, pinch, or use the zoom buttons.
- Choose **Front** or **Top** to understand the depth and trajectory.
- Use **Fit scene** to center visible points after zooming or panning. The floor
  and forward arrow help you stay oriented. **Reduce trails** fades moving-person
  points faster in the viewer without changing exports.
- At **Color by**, try **Original color** or **Recency**. Both modes preserve the same
  opacity and geometry as the original RGB view.
- Pause observations to watch stored surfaces fade.
- Increase **Scene half-life** to keep room observations visible longer.
- Increase **Motion half-life** to leave longer afterimages of the person.
- Enable **Follow person**, **Skeleton**, or **Movement trail**.
- Use the framing button to restore the orbit view without clearing observations.
  Use **Reset scene** to clear history too.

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
5. Use **RGB / Depth** to compare the input with the estimated relative depth.
6. Try **Follow person**, then move sideways and toward or away from the camera.

### Combine two cameras

1. Choose a different device under **Camera 2 input**. Use **Start webcams** to
   start both, or **Start camera 2** to add a feed while Camera 1 is running.
2. Mount both cameras so they can see the same area. Under **Camera rig**, open
   the screen pattern on a phone or tablet, or transfer the offline HTML file.
   If using full screen, enter it before measuring. Measure the seven squares
   across in millimeters, excluding the white border, and enter **Grid width**.
   Keep screen zoom and orientation fixed. For paper, turn off **Use a screen**,
   print the board at 100% scale, and check that one square is 35 mm wide.
3. Choose **Calibrate cameras**. Move and tilt the pattern through different
   positions where both cameras can see it. After 12 views, place the screen or
   board flat on the floor, pattern up, and confirm in the app. Hold it still
   until calibration completes.
4. Use the shared 3D viewer or **Export PLY**. Recalibrate if you move a camera
   or change its zoom or capture format.

The app fits lens parameters and the relative camera poses locally from the
ChArUco checkerboard. It projects each feed's estimated depth into the
same room frame and blends observations that land in the same voxel. Independent
monocular depth estimates and different capture times can leave offsets or
ghosting. Two feeds require more processing and can lower the depth update rate.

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
| Scene half-life | Time for the opacity of an unobserved room sample to halve. |
| Motion half-life | The equivalent decay time for person-mask samples. Short values reduce ghosting. |
| Fade in | How quickly a newly created sample becomes visible. |
| Color by | Original uses captured RGB. Depth uses estimated distance along the capture camera's forward axis, even while orbiting. Recency maps the time since a sample was last seen over three half-lives for that sample's class. |
| Person only | Keeps samples inside the detected person mask. Requires working person segmentation. |
| Follow person | Moves the viewer's focus with the estimated hip position; it does not physically move a camera. |
| Skeleton | Shows approximate body landmarks when pose detection succeeds. |
| Movement trail | Shows recent estimated ground-projected positions. |
| Splat size | Changes the visible footprint of samples without changing their inferred positions. |
| Near / Far | Defines the approximate display range of relative depth. It is not a measurement calibration. |
| Field of view / Height | Sets the assumed stationary camera geometry for projection. |
| Export .ply | Downloads the currently visible point samples, colors and supporting attributes. |

Changing geometry or person-only settings clears the existing reconstruction to
avoid mixing samples produced with different assumptions. Pausing stops new
observations while stored observations continue to age. Backgrounding the page
pauses observations; resume when you return. Reduced-motion preferences start
the demo paused.

## How it works

The browser captures one unmirrored RGB frame, estimates relative inverse depth
with **Depth Anything V2 Small**, and optionally detects a person with **MediaPipe
Pose Landmarker**. RGB, depth and pose refer to the same frozen image. A worker
runs depth inference with one frame in flight so old frames cannot build up in
an unbounded processing queue.

Depth samples are projected through an assumed pinhole camera into a bounded
temporal voxel map. Each stored sample has a position, color, size, birth time,
last-seen time and heuristic confidence. A Three.js shader draws soft Gaussian
footprints and changes their opacity and recency color continuously between
inference updates. WebGL and the software preview share the color ramps and
perspective presets. Depth colors follow the capture camera, and the floor grid
and source camera guide show the coordinate frame used by the reconstruction.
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
- Person landmarks are estimates. MediaPipe's world landmarks have their origin
  at the hips, so the prototype anchors them using inferred image depth.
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
