# Adding four room cameras

The browser prototype currently consumes **one webcam**. Its inferred depth gives
an approximate 3D view. This folder supplies a separate, executable foundation for
measured room coordinates: camera calibration and triangulation of corresponding
2D landmarks. It does **not** open four cameras, synchronize their streams, assign
identities across them, or fuse their dense Gaussian surfaces automatically.

## What this toolkit does

- Fits each camera's lens intrinsics and distortion from checkerboard photographs.
- Places stationary cameras into one metric coordinate system using one marked,
  stationary board on the floor.
- Rejects a bad camera transform, changed image resolution, duplicate camera
  observation, low-confidence detection, excessive capture-time mismatch, weak
  triangulation angle, negative camera depth, or excessive reprojection error.
- Reconstructs already matched landmarks seen in at least two cameras, offline.
  Returned positions are meters relative to the board. Detection confidence is a
  model score, **not** a calibrated probability of geometric accuracy.

These steps use OpenCV's documented pinhole calibration, `solvePnP` and
`undistortPoints` conventions. Sources:

- [OpenCV camera calibration and 3D reconstruction](https://docs.opencv.org/4.13.0/d9/d0c/group__calib3d.html)
- [OpenCV PnP pose conventions](https://docs.opencv.org/4.13.0/d5/d1f/calib3d_solvePnP.html)
- [OpenCV calibration tutorial](https://docs.opencv.org/4.13.0/dc/dbb/tutorial_py_calibration.html)

## Install

From the project folder, use Python 3.10 or newer:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r calibration/requirements.txt
python calibration/room_capture.py --help
```

On Windows activate with `.venv\Scripts\activate` instead. OpenCV is headless;
previews are saved as files instead of opening a window. A fisheye lens requires
a fisheye calibration model, which this initial toolkit does not implement.

## 1. Set up the room

Mount cameras securely around the room, looking toward a shared working volume.
Overlapping views matter more than the raw number of cameras. For measured 3D
positions, the same point must be visible in at least two views with a useful
angle between their sight lines. Four cameras improve coverage when your body
hides a limb from one or two views; they do not eliminate all occlusion.

Keep the resolution, digital crop, zoom, focus, stabilization setting and camera
mount fixed after calibration. Avoid mirrored captures. A preview may be mirrored
for a familiar selfie view, but pixels sent to this toolkit must remain unmirrored.
Recalibrate when those settings or the mount change. Expose sharply enough to
reduce motion blur, and plan sufficient light and USB/network bandwidth.

## 2. Calibrate each lens

Use a flat, rigid, rectangular checkerboard with **9 × 6 inner corners**, meaning
10 × 7 squares. The supplied `calibration/checkerboard-9x6-25mm.svg` has 25 mm
squares when printed at actual size. Disable fit-to-page and measure the printed
square with a ruler; pass the measured value in meters. Warped paper and an
incorrect square size introduce systematic error.

Capture roughly 15–25 clear images for each camera. Move and tilt the board so
corners cover the center, edges and different distances; near-duplicate front-on
images are weak calibration data. The program requires at least eight detections.
These image counts and default thresholds are prototype heuristics, not certified
accuracy guarantees. Place images for `cam-1` under `captures/cam-1/lens/`:

```bash
python calibration/room_capture.py calibrate \
  --id cam-1 --cols 9 --rows 6 --square-m 0.025 \
  --images 'captures/cam-1/lens/*.jpg' \
  --output captures/cam-1/intrinsics.json
```

Repeat for each camera. The JSON includes overall RMS and per-image reprojection
errors in pixels. The default maximum overall RMS is 2 pixels. A low training
error alone does not prove accurate calibration. Check separate images and known
distances; remove blurry or misdetected views and retake varied views when needed.

## 3. Establish one room origin

Place that same board **flat on the floor**, stationary and fully visible in all
cameras. If one small board cannot be resolved in all views, print a larger rigid
one and use its actual square size, or use an explicitly solved camera-calibration
graph in a future version. Do not move the board independently for each camera
and assume the resulting coordinates share an origin.

Mark the first inner corner physically as ORIGIN, the column direction as +X,
and the row direction as +Z. World +Y points up. The output is a right-handed
coordinate system: X right, Y up, Z back; the precise floor orientation is set by
the marked board. All cameras must agree on these same physical points.

A plain checkerboard can be detected in a 180-degree reversed order. Check the
annotated corners for **every camera**. The supplied board's external marker helps
you identify its orientation visually; the marker is not automatically decoded.
Run an inspection first:

```bash
python calibration/room_capture.py extrinsics \
  --intrinsics captures/cam-1/intrinsics.json \
  --image captures/cam-1/floor-board.jpg \
  --cols 9 --rows 6 --square-m 0.025 \
  --inspect-only --preview captures/cam-1/corner-order.png
```

If ORIGIN is on the opposite diagonal corner, repeat with `--reverse-corners`.
Verify that +X and +Z point along the correct physical edges, not merely toward
the same side of the image. Once the preview agrees with the marked board:

```bash
python calibration/room_capture.py extrinsics \
  --intrinsics captures/cam-1/intrinsics.json \
  --image captures/cam-1/floor-board.jpg \
  --cols 9 --rows 6 --square-m 0.025 \
  --confirm-corner-order --preview captures/cam-1/corner-order.png \
  --output captures/cam-1/camera.json
```

Use `--reverse-corners` again if it was needed during inspection. Repeat for all
cameras without moving the board. Check the reported camera height against a
tape measurement. Verify known 3D points away from the board plane: a single
planar pose can be numerically uncertain even with low reprojection error,
especially with a small or nearly frontal pattern. This toolkit is an initial
room-registration method; a marker board or global multi-view bundle adjustment
would be a stronger production calibration workflow.

Combine:

```bash
python calibration/room_capture.py combine \
  --cameras captures/cam-1/camera.json captures/cam-2/camera.json \
            captures/cam-3/camera.json captures/cam-4/camera.json \
  --output captures/room-rig.json
```

Each camera object matches the browser source's `CameraCalibration` type:
`id`, `width`, `height`, `intrinsics`, `distortion`, and `worldFromCamera`.
The last field is a flat, **row-major** 4 × 4 transform from OpenCV camera
coordinates (right, down, forward) to the common room frame (right, up, back).
Lens intrinsics are in pixels. Additional quality metadata can be retained.

## 4. Triangulate matched detections

The input must identify the **same anatomical landmark on the same person** in
all views. Matching only the landmark number is insufficient when multiple people
are present. Start with one person and match anatomical left/right, which changes
apparent screen side as the person turns. Provide raw, distorted image pixel
coordinates; the tool removes the calibrated distortion itself.

The observations file has this structure (numbers here show the format only):

```json
{
  "landmarks": [
    {
      "name": "left_hip",
      "personId": "person-1",
      "observations": [
        {"cameraId": "cam-1", "timestamp": 100.000, "pixel": [400, 350], "confidence": 0.94},
        {"cameraId": "cam-2", "timestamp": 100.006, "pixel": [700, 355], "confidence": 0.92}
      ]
    }
  ]
}
```

Timestamps are **capture timestamps in seconds on a shared clock**, not inference
completion times or packet arrival times. Separate browsers' `performance.now()`
origins are not a shared clock. A capture service must map camera timestamps into
one clock and measure offsets/drift; a common trigger is preferable for precise
motion. The default 35 ms tolerance is a prototype rejection threshold. At 2 m/s,
35 ms corresponds to 7 cm of motion before considering any image/model error.

```bash
python calibration/room_capture.py triangulate \
  --rig captures/room-rig.json \
  --observations captures/matched-landmarks.json \
  --output captures/room-landmarks.json \
  --max-skew-ms 20 --max-error-px 4 --min-angle-deg 2
```

Each output is either `valid: true` with metric position, capture timestamp,
camera IDs and per-view reprojection error, or `valid: false` with a reason. No
point is invented when geometry fails. A bad observation causes the group to
fail its reprojection check; this version does not silently discard outliers or
provide covariance estimates. An epipolar-consistent wrong match can still pass,
so identity checks and spatial/temporal validation remain necessary.

`calibration/example-rig.json` and `calibration/example-observations.json` contain
explicitly synthetic inputs suitable for testing the command without hardware:

```bash
python calibration/room_capture.py triangulate \
  --rig calibration/example-rig.json \
  --observations calibration/example-observations.json \
  --output /tmp/afterimage-triangulation.json
python -m unittest discover -s tests -p test_calibration.py -v
```

## Remaining integration for live four-camera operation

1. A capture service must enumerate and open four feeds at stable settings, attach
   shared-clock exposure timestamps, and drop frames that cannot be aligned.
2. Run per-camera detection and associate the same person across views. Feed the
   matched landmarks through the tested triangulation function.
3. Stream verified room-space tracks to the browser's tracking overlay, including
   stale/occluded states. Store each frame's time independently of inference latency.
4. For dense room surfaces, establish consistent **metric depth** in each camera
   using stereo/multi-view inference or depth sensors, then fuse in the same room
   frame. Independent relative depth maps cannot simply be overlaid using lens
   calibration and expected to agree in scale.
5. Handle visibility, occlusion, dynamic-body separation and stale-surface removal.
   Multi-view image optimization and temporal consistency are additional work for
   high-quality dynamic Gaussian reconstructions.

Calibrated landmarks are a smaller, tractable first milestone for following you
around a room. Dense, textured 360-degree reconstruction is a separate milestone.
