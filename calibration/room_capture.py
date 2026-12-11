#!/usr/bin/env python3
"""Calibrate stationary RGB cameras and triangulate matched, synchronized landmarks.

This is an offline preparation/verification tool, not a live multi-camera driver.
Pixels are unmirrored and use the calibration image resolution. World units are
meters. See docs/MULTICAMERA.md for board orientation and clock requirements.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import glob
import itertools
import json
from pathlib import Path
import sys
from typing import Any

import cv2
import numpy as np


SCHEMA = "afterimage-camera-rig/v1"
# Board columns -> room +X, board rows -> room +Z, board normal -> room -Y.
# This is a proper rotation (det = +1), not a left-handed axis reflection.
WORLD_FROM_BOARD = np.array([[1., 0., 0., 0.], [0., 0., -1., 0.],
                             [0., 1., 0., 0.], [0., 0., 0., 1.]])


def finite_array(value: Any, shape: tuple[int, ...], label: str) -> np.ndarray:
    a = np.asarray(value, dtype=np.float64)
    if a.size != int(np.prod(shape)):
        raise ValueError(f"{label}: expected {int(np.prod(shape))} values")
    a = a.reshape(shape)
    if not np.all(np.isfinite(a)):
        raise ValueError(f"{label}: values must be finite")
    return a


@dataclass
class Camera:
    id: str
    width: int
    height: int
    K: np.ndarray
    distortion: np.ndarray
    world_from_camera: np.ndarray

    @classmethod
    def from_json(cls, obj: dict) -> "Camera":
        intr = obj["intrinsics"]
        K = finite_array([[intr["fx"], 0, intr["cx"]],
                          [0, intr["fy"], intr["cy"]], [0, 0, 1]], (3, 3), "intrinsics")
        width, height = int(obj["width"]), int(obj["height"])
        if width <= 0 or height <= 0 or K[0, 0] <= 0 or K[1, 1] <= 0:
            raise ValueError("Camera dimensions and focal lengths must be positive")
        W = finite_array(obj["worldFromCamera"], (4, 4), "worldFromCamera")
        R = W[:3, :3]
        if not np.allclose(W[3], [0, 0, 0, 1], atol=1e-6):
            raise ValueError("worldFromCamera must be an affine rigid transform")
        if not np.allclose(R.T @ R, np.eye(3), atol=1e-5) or not np.isclose(np.linalg.det(R), 1., atol=1e-5):
            raise ValueError("worldFromCamera rotation must be orthonormal, right-handed")
        distortion = np.asarray(obj.get("distortion", [0] * 5), dtype=np.float64).reshape(-1)
        if len(distortion) not in (4, 5, 8, 12, 14) or not np.all(np.isfinite(distortion)):
            raise ValueError("distortion must have 4, 5, 8, 12, or 14 finite OpenCV coefficients")
        if not str(obj["id"]):
            raise ValueError("Camera id cannot be empty")
        return cls(str(obj["id"]), width, height, K, distortion, W)

    @property
    def camera_from_world(self) -> np.ndarray:
        return np.linalg.inv(self.world_from_camera)

    def normalized(self, xy: np.ndarray) -> np.ndarray:
        # Tight iterative inversion also handles strong but valid radial distortion.
        return cv2.undistortPointsIter(
            np.asarray(xy, np.float64).reshape(-1, 1, 2), self.K, self.distortion,
            None, None, (cv2.TERM_CRITERIA_COUNT + cv2.TERM_CRITERIA_EPS, 50, 1e-12)
        ).reshape(-1, 2)

    def project(self, xyz: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        E = self.camera_from_world
        points = np.asarray(xyz, np.float64).reshape(-1, 3)
        rvec = cv2.Rodrigues(E[:3, :3])[0]
        pixels = cv2.projectPoints(points, rvec, E[:3, 3], self.K, self.distortion)[0].reshape(-1, 2)
        depth = (points @ E[:3, :3].T + E[:3, 3])[:, 2]
        return pixels, depth


def board_points(cols: int, rows: int, square_m: float) -> np.ndarray:
    if cols < 3 or rows < 3 or cols == rows or not np.isfinite(square_m) or square_m <= 0:
        raise ValueError("Use a rectangular board with >=3 inner corners per side and a positive square size")
    points = np.zeros((rows * cols, 3), dtype=np.float32)
    points[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * square_m
    return points


def detect_board(image: np.ndarray, cols: int, rows: int) -> np.ndarray:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    flags = cv2.CALIB_CB_NORMALIZE_IMAGE + cv2.CALIB_CB_EXHAUSTIVE
    ok, corners = cv2.findChessboardCornersSB(gray, (cols, rows), flags)
    if not ok:
        ok, corners = cv2.findChessboardCorners(gray, (cols, rows))
        if ok:
            corners = cv2.cornerSubPix(gray, corners, (7, 7), (-1, -1),
                                      (cv2.TERM_CRITERIA_COUNT + cv2.TERM_CRITERIA_EPS, 50, 1e-4))
    if not ok or corners is None:
        raise ValueError(f"Could not find all {cols} x {rows} inner corners")
    return corners.astype(np.float32)


def write_json(path: str | Path, value: Any) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def read_json(path: str | Path) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def intrinsic_calibration(args: argparse.Namespace) -> None:
    obj = board_points(args.cols, args.rows, args.square_m)
    paths = sorted(set(p for pattern in args.images for p in glob.glob(pattern)))
    images, objects, good, skipped = [], [], [], []
    size = None
    for path in paths:
        image = cv2.imread(path)
        if image is None:
            skipped.append({"file": path, "reason": "Unreadable image"})
            continue
        current_size = (image.shape[1], image.shape[0])
        if size is not None and current_size != size:
            raise ValueError(f"Image resolution changed: {path}; every image must have the same size")
        try:
            corners = detect_board(image, args.cols, args.rows)
        except ValueError as exc:
            skipped.append({"file": path, "reason": str(exc)})
            continue
        size = current_size
        objects.append(obj.copy())
        images.append(corners)
        good.append(path)
    if len(good) < 8:
        raise ValueError(f"Found {len(good)} usable views; need at least 8 (15–25 diverse angles recommended)")
    rms, K, D, rvecs, tvecs = cv2.calibrateCamera(objects, images, size, None, None)
    per_view = []
    for path, corners, rvec, tvec in zip(good, images, rvecs, tvecs):
        fitted = cv2.projectPoints(obj, rvec, tvec, K, D)[0]
        error = np.sqrt(np.mean(np.sum((corners.reshape(-1, 2) - fitted.reshape(-1, 2)) ** 2, axis=1)))
        per_view.append({"file": path, "rmsPixels": float(error)})
    if not np.isfinite(rms) or rms > args.max_rms:
        raise ValueError(f"Calibration RMS {rms:.3f}px exceeds {args.max_rms}px; capture sharper, more varied views")
    output = {"id": args.id, "width": size[0], "height": size[1],
              "intrinsics": {"fx": float(K[0, 0]), "fy": float(K[1, 1]), "cx": float(K[0, 2]), "cy": float(K[1, 2])},
              "distortion": D.reshape(-1).tolist(),
              "calibration": {"rmsPixels": float(rms), "perView": per_view, "skipped": skipped,
                              "board": {"cols": args.cols, "rows": args.rows, "squareMeters": args.square_m}}}
    write_json(args.output, output)
    print(f"Saved intrinsics: {len(good)} views, RMS {rms:.3f}px -> {args.output}")


def solve_room_pose(corners: np.ndarray, obj: np.ndarray, K: np.ndarray, D: np.ndarray) -> tuple[np.ndarray, float]:
    ok, rvec, tvec = cv2.solvePnP(obj, corners, K, D, flags=cv2.SOLVEPNP_ITERATIVE)
    if not ok:
        raise ValueError("Room pose solver failed")
    rvec, tvec = cv2.solvePnPRefineLM(obj, corners, K, D, rvec, tvec)
    C = np.eye(4)
    C[:3, :3] = cv2.Rodrigues(rvec)[0]
    C[:3, 3] = tvec.reshape(3)
    depths = (obj @ C[:3, :3].T + C[:3, 3])[:, 2]
    if np.any(depths <= 0):
        raise ValueError("Board pose lies behind the camera")
    W = WORLD_FROM_BOARD @ np.linalg.inv(C)
    if W[1, 3] <= .05:
        raise ValueError("Camera is not above the board plane; verify board orientation and floor placement")
    fitted = cv2.projectPoints(obj, rvec, tvec, K, D)[0].reshape(-1, 2)
    rms = float(np.sqrt(np.mean(np.sum((fitted - corners.reshape(-1, 2)) ** 2, axis=1))))
    return W, rms


def extrinsic_calibration(args: argparse.Namespace) -> None:
    data = read_json(args.intrinsics)
    image = cv2.imread(args.image)
    if image is None:
        raise ValueError(f"Cannot read {args.image}")
    if image.shape[:2] != (data["height"], data["width"]):
        raise ValueError("Room image dimensions do not match intrinsic calibration; do not crop or mirror")
    obj = board_points(args.cols, args.rows, args.square_m)
    corners = detect_board(image, args.cols, args.rows)
    if args.reverse_corners:
        corners = corners[::-1].copy()
    annotated = image.copy()
    cv2.drawChessboardCorners(annotated, (args.cols, args.rows), corners, True)
    for idx, label, color in [(0, "ORIGIN", (0, 0, 255)), (args.cols - 1, "+X", (0, 200, 255)),
                               ((args.rows - 1) * args.cols, "+Z", (255, 200, 0))]:
        pixel = tuple(np.round(corners[idx, 0]).astype(int))
        cv2.circle(annotated, pixel, 9, color, 3)
        cv2.putText(annotated, label, (pixel[0] + 12, pixel[1] - 12), cv2.FONT_HERSHEY_SIMPLEX, .7, color, 2)
    if args.preview:
        Path(args.preview).parent.mkdir(parents=True, exist_ok=True)
        if not cv2.imwrite(args.preview, annotated):
            raise ValueError("Failed to write corner-order preview")
    if args.inspect_only:
        if not args.preview:
            raise ValueError("--inspect-only requires --preview")
        print(f"Inspect ORIGIN, +X, +Z against the same physical marks for every camera: {args.preview}")
        return
    if not args.confirm_corner_order:
        raise ValueError("First inspect --preview; pass --confirm-corner-order only after physical origin/axes agree")
    intr = data["intrinsics"]
    K = np.array([[intr["fx"], 0, intr["cx"]], [0, intr["fy"], intr["cy"]], [0, 0, 1]], np.float64)
    D = np.array(data["distortion"], np.float64)
    W, rms = solve_room_pose(corners, obj, K, D)
    if rms > args.max_rms:
        raise ValueError(f"Room pose RMS {rms:.3f}px exceeds {args.max_rms}px")
    data["worldFromCamera"] = W.reshape(-1).tolist()
    data["roomCalibration"] = {"rmsPixels": rms, "origin": "marked floor-board first inner corner",
                               "axes": "X=columns; Y=up; Z=rows", "units": "meters",
                               "cornerOrderConfirmed": True, "squareMeters": args.square_m,
                               "boardCols": args.cols, "boardRows": args.rows}
    Camera.from_json(data)
    write_json(args.output, data)
    print(f"Saved camera {data['id']}: RMS {rms:.3f}px, height {W[1, 3]:.3f}m -> {args.output}")


def combine(args: argparse.Namespace) -> None:
    cameras = [read_json(path) for path in args.cameras]
    ids = [Camera.from_json(c).id for c in cameras]
    if len(set(ids)) != len(ids):
        raise ValueError("Every camera needs a unique id")
    if len(ids) < 2:
        raise ValueError("A triangulation rig needs at least two cameras")
    write_json(args.output, {"schema": SCHEMA, "units": "meters", "cameras": cameras})
    print(f"Saved {len(cameras)} cameras -> {args.output}")


def _weighted_dlt(views: list[tuple[Camera, np.ndarray, float]]) -> np.ndarray:
    rows = []
    for cam, pixel, confidence in views:
        x, y = cam.normalized(pixel)[0]
        P = cam.camera_from_world[:3]
        scale = np.sqrt(confidence)
        rows.extend([(x * P[2] - P[0]) * scale, (y * P[2] - P[1]) * scale])
    _, _, vh = np.linalg.svd(np.asarray(rows))
    h = vh[-1]
    if abs(h[3]) < 1e-10:
        raise ValueError("Rays meet at infinity or baseline is degenerate")
    return h[:3] / h[3]


def triangulate_landmark(cameras: dict[str, Camera], observations: list[dict], *,
                         max_skew_ms: float = 35., min_confidence: float = .5,
                         max_reprojection_px: float = 4., min_ray_angle_deg: float = 2.) -> dict:
    """Triangulate one already matched landmark/person using one observation per camera.

    No cross-camera person identity matching is attempted. Timestamp seconds must
    share a capture clock; arrival times or separate performance.now() clocks are invalid.
    Failed geometry is returned as invalid, never a fabricated room position.
    """
    if max_skew_ms < 0 or not 0 <= min_confidence <= 1 or max_reprojection_px <= 0 or not 0 < min_ray_angle_deg < 90:
        raise ValueError("Invalid triangulation thresholds")
    used, times, ids = [], [], set()
    for obs in observations:
        cid = str(obs["cameraId"])
        if cid not in cameras:
            raise ValueError(f"Unknown camera {cid}")
        if cid in ids:
            raise ValueError(f"Duplicate camera observation {cid}")
        ids.add(cid)
        cam = cameras[cid]
        pixel = finite_array(obs["pixel"], (2,), "pixel")
        confidence = float(obs.get("confidence", 1.))
        timestamp = float(obs["timestamp"])
        if not np.isfinite(timestamp) or not np.isfinite(confidence) or not 0 <= confidence <= 1:
            raise ValueError("Timestamps must be finite and confidences must be between 0 and 1")
        if confidence < min_confidence:
            continue
        if not (0 <= pixel[0] < cam.width and 0 <= pixel[1] < cam.height):
            continue
        if "width" in obs and (int(obs["width"]) != cam.width or int(obs.get("height", -1)) != cam.height):
            raise ValueError(f"Observation resolution differs from calibration for {cid}")
        used.append((cam, pixel, confidence))
        times.append(timestamp)
    if len(used) < 2:
        return {"valid": False, "reason": "fewer_than_two_confident_views"}
    skew = (max(times) - min(times)) * 1000
    if skew > max_skew_ms:
        return {"valid": False, "reason": "unsynchronized_views", "skewMs": skew}
    try:
        point = _weighted_dlt(used)
    except (ValueError, np.linalg.LinAlgError):
        return {"valid": False, "reason": "degenerate_geometry"}
    directions = [point - c.world_from_camera[:3, 3] for c, _, _ in used]
    directions = [v / np.linalg.norm(v) for v in directions if np.linalg.norm(v) > 1e-9]
    angles = [np.degrees(np.arccos(np.clip(abs(np.dot(a, b)), 0., 1.)))
              for a, b in itertools.combinations(directions, 2)]
    if not angles or max(angles) < min_ray_angle_deg:
        return {"valid": False, "reason": "insufficient_ray_angle"}
    errors = {}
    for cam, pixel, _ in used:
        projected, depth = cam.project(point)
        if depth[0] <= .001:
            return {"valid": False, "reason": "point_behind_camera"}
        errors[cam.id] = float(np.linalg.norm(projected[0] - pixel))
    worst = max(errors.values())
    if worst > max_reprojection_px:
        return {"valid": False, "reason": "reprojection_error", "reprojectionPixels": errors}
    return {"valid": True, "position": point.tolist(), "units": "meters",
            "timestamp": float(np.mean(times)), "skewMs": skew,
            "cameraIds": [cam.id for cam, _, _ in used],
            "detectionConfidence": float(min(conf for _, _, conf in used)),
            "reprojectionPixels": errors, "maxRayAngleDegrees": float(max(angles))}


def triangulate_file(args: argparse.Namespace) -> None:
    rig = read_json(args.rig)
    if rig.get("schema") != SCHEMA or rig.get("units") != "meters":
        raise ValueError(f"Expected rig schema {SCHEMA} with meter units")
    cams = [Camera.from_json(c) for c in rig["cameras"]]
    cameras = {cam.id: cam for cam in cams}
    if len(cameras) != len(cams):
        raise ValueError("Duplicate camera ids in rig")
    data = read_json(args.observations)
    output = []
    for group in data["landmarks"]:
        item = triangulate_landmark(cameras, group["observations"], max_skew_ms=args.max_skew_ms,
                                    min_confidence=args.min_confidence, max_reprojection_px=args.max_error_px,
                                    min_ray_angle_deg=args.min_angle_deg)
        output.append({"name": group["name"], "personId": group.get("personId", "subject-1"), **item})
    write_json(args.output, {"schema": "afterimage-triangulated-landmarks/v1", "landmarks": output})
    print(f"Triangulated {sum(bool(i['valid']) for i in output)}/{len(output)} landmarks -> {args.output}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    def board_options(p: argparse.ArgumentParser) -> None:
        p.add_argument("--cols", type=int, default=9, help="Inner corners across, not squares")
        p.add_argument("--rows", type=int, default=6, help="Inner corners down, not squares")
        p.add_argument("--square-m", type=float, required=True, help="Measured edge of one printed square, meters")
    p = sub.add_parser("calibrate", help="Fit lens intrinsics from varied checkerboard views")
    board_options(p)
    p.add_argument("--id", required=True)
    p.add_argument("--images", nargs="+", required=True, help="Quoted globs or filenames")
    p.add_argument("--output", required=True)
    p.add_argument("--max-rms", type=float, default=2.)
    p.set_defaults(func=intrinsic_calibration)
    p = sub.add_parser("extrinsics", help="Place one fixed camera relative to the marked floor board")
    board_options(p)
    p.add_argument("--intrinsics", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--output", default="camera.json")
    p.add_argument("--preview")
    p.add_argument("--inspect-only", action="store_true")
    p.add_argument("--confirm-corner-order", action="store_true")
    p.add_argument("--reverse-corners", action="store_true")
    p.add_argument("--max-rms", type=float, default=2.)
    p.set_defaults(func=extrinsic_calibration)
    p = sub.add_parser("combine", help="Combine already checked camera poses into one rig")
    p.add_argument("--cameras", nargs="+", required=True)
    p.add_argument("--output", required=True)
    p.set_defaults(func=combine)
    p = sub.add_parser("triangulate", help="Reconstruct matched synchronized 2D landmarks offline")
    p.add_argument("--rig", required=True)
    p.add_argument("--observations", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--max-skew-ms", type=float, default=35.)
    p.add_argument("--min-confidence", type=float, default=.5)
    p.add_argument("--max-error-px", type=float, default=4.)
    p.add_argument("--min-angle-deg", type=float, default=2.)
    p.set_defaults(func=triangulate_file)
    args = parser.parse_args(argv)
    try:
        args.func(args)
    except (ValueError, KeyError, OSError, cv2.error) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
