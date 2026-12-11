# Local vision pipeline

`VisionPipeline` owns inference, not camera permission. The caller supplies a playing, unmirrored video, handles `getUserMedia`, and stops its media tracks when capture ends.

## Data contract

- RGB, depth, pose, and segmentation correspond to one frozen canvas snapshot.
- Timestamps are the main page's monotonic `performance.now() / 1000` at capture time. Processing latency is included in observation age.
- The returned frame is at most 192 by 144 pixels, preserving camera aspect ratio.
- Depth Anything V2 provides **relative inverse depth**: larger values mean closer. Output is normalized to 0–1 with slowly adapted 2nd/98th percentile bounds. Invalid model values remain `NaN` and should be skipped by projection. This is not a metric room scan.
- Google pose world landmarks are relative to the midpoint of the hips. They do not locate a person in a calibrated room on their own. The foreground mask is registered to the captured RGB pixels.
- One frame is in flight; no camera-frame queue accumulates. Old results are discarded after pause, restart or stop. Background tabs stop taking new snapshots.
- `setPaused(true)` keeps loaded models but drops any already-running frame. `stop()` terminates the worker, closes the pose task and invalidates pending callbacks. The caller still owns camera tracks.

## Models and runtime

- `@huggingface/transformers`: 3.8.1.
- Depth model: `onnx-community/depth-anything-v2-small`, revision `4472b7362082ad9968fee890ca0f1e5aca36b93d`, Apache-2.0.
- GPU path: WebGPU with FP32 weights, about 99 MB on first use. CPU path: single-thread WASM with Q8 weights, about 27 MB. A CPU result can take seconds on slower devices; the UI must show actual capture rate independently of render FPS.
- Model input target: 294 pixels, compatible with 14-pixel patches. This deliberately sacrifices fine detail for latency.
- `@mediapipe/tasks-vision`: 0.10.32; official Pose Landmarker Lite float16 task version 1. One person, CPU delegate, segmentation enabled. Pose runs on the main thread for compatibility; depth runs in a module worker.

The first run downloads code/model assets from Hugging Face, jsDelivr and Google storage. Frames are processed on the device and are never uploaded by this code. Download requests still contact those hosts. Cached depth assets can be reused by the browser; complete offline operation is not guaranteed because the MediaPipe assets are remote.

## Failure behavior

No brightness-to-depth approximation or synthetic scene replaces a failed model. WebGPU initialization errors are surfaced and suggest selecting CPU. Pose failure leaves genuine depth available and is reported separately. Use HTTPS or localhost and a current desktop Chrome build. The build must keep Vite workers in ES module format.

## Validation

Six automated tests pass. Numerical tests cover inverse-depth ordering/outliers, temporal bounds, invalid output handling, reset, mask alignment and pause/stop races with an already-running inference.

A real pinned-model smoke test on the build host used the Transformers.js documentation cats photograph, Q8 weights, native ONNX CPU, a 192×144 RGB image and the 294-pixel processor setting. It returned a finite 144×192 depth tensor spanning 0.7904–3.2927 in the model’s arbitrary inverse-depth units. The measured inference took about 1,201 ms; this is a native CPU build-host measurement, not a browser FPS claim. It verified the actual processor API and model execution. That check does **not** establish webcam accuracy, browser inference speed, WebGPU compatibility or live tracking quality on the user's hardware.

## Primary references

- [Depth model card](https://huggingface.co/onnx-community/depth-anything-v2-small)
- [Transformers.js pipeline API](https://huggingface.co/docs/transformers.js/v3.8.1/en/api/pipelines)
- [Transformers.js WebGPU guide](https://huggingface.co/docs/transformers.js/guides/webgpu)
- [Google Pose Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Web)
- [Transformers.js 3.8.1 pipeline source](https://github.com/huggingface/transformers.js/blob/3.8.1/src/pipelines.js)

Production bundling was checked with Vite 8.4.2. The emitted ONNX WebAssembly file was 21,596,019 bytes, below a 25 MB per-file hosting cap. Model weights remain remote downloads and are not embedded in the static build.
