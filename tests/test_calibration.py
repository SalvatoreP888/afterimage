"""Run from project root: python -m unittest discover -s tests -p test_calibration.py -v."""
import unittest
import numpy as np
import cv2

from calibration.room_capture import Camera, WORLD_FROM_BOARD, board_points, solve_room_pose, triangulate_landmark


def make_camera(cid, center, target=(0., 1., -3.), distortion=None):
    center, target = np.asarray(center, float), np.asarray(target, float)
    forward = target - center
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, [0, 1, 0])
    right /= np.linalg.norm(right)
    down = np.cross(forward, right)
    W = np.eye(4)
    W[:3, :3] = np.column_stack((right, down, forward))
    W[:3, 3] = center
    return Camera.from_json({"id": cid, "width": 1280, "height": 720,
                             "intrinsics": {"fx": 950, "fy": 960, "cx": 640, "cy": 360},
                             "distortion": distortion or [0] * 5, "worldFromCamera": W.reshape(-1).tolist()})


class TriangulationTests(unittest.TestCase):
    def setUp(self):
        self.cameras = {"left": make_camera("left", (-1.2, 1.4, 0)),
                        "right": make_camera("right", (1.2, 1.4, 0)),
                        "side": make_camera("side", (2., 1.7, -3.), target=(0, 1, -3))}
        self.point = np.array([.24, .92, -3.4])

    def observations(self, point=None, cams=None):
        return [{"cameraId": c.id, "pixel": c.project(self.point if point is None else point)[0][0].tolist(),
                 "confidence": .92, "timestamp": 1234.}
                for c in (self.cameras if cams is None else cams).values()]

    def test_metric_three_camera_reconstruction(self):
        result = triangulate_landmark(self.cameras, self.observations())
        self.assertTrue(result["valid"])
        np.testing.assert_allclose(result["position"], self.point, atol=1e-9)
        self.assertLess(max(result["reprojectionPixels"].values()), 1e-7)

    def test_strong_radial_distortion_is_removed(self):
        cameras = {"a": make_camera("a", (-1.2, 1.4, 0), distortion=[.18, -.06, .002, -.003, .01]),
                   "b": make_camera("b", (1.2, 1.4, 0), distortion=[-.12, .04, -.001, .002, 0])}
        result = triangulate_landmark(cameras, self.observations(cams=cameras))
        self.assertTrue(result["valid"])
        np.testing.assert_allclose(result["position"], self.point, atol=1e-7)

    def test_async_views_are_rejected(self):
        obs = self.observations()
        obs[-1]["timestamp"] += .1
        result = triangulate_landmark(self.cameras, obs)
        self.assertEqual(result["reason"], "unsynchronized_views")

    def test_one_confident_view_is_not_3d(self):
        obs = self.observations()
        obs[0]["confidence"] = obs[1]["confidence"] = .1
        self.assertEqual(triangulate_landmark(self.cameras, obs)["reason"], "fewer_than_two_confident_views")

    def test_outlier_correspondence_fails_reprojection_gate(self):
        obs = self.observations()
        obs[-1]["pixel"][1] += 60
        self.assertEqual(triangulate_landmark(self.cameras, obs)["reason"], "reprojection_error")

    def test_negligible_baseline_is_rejected(self):
        cameras = {"a": make_camera("a", (0, 1.4, 0)),
                   "b": make_camera("b", (.0001, 1.4, 0))}
        result = triangulate_landmark(cameras, self.observations(cams=cameras))
        self.assertFalse(result["valid"])
        self.assertEqual(result["reason"], "insufficient_ray_angle")

    def test_negative_depth_is_rejected(self):
        cameras = {"a": make_camera("a", (-.5, 1, 0), target=(-.5, 1, -3)),
                   "b": make_camera("b", (.5, 1, 0), target=(.5, 1, -3))}
        result = triangulate_landmark(cameras, self.observations(point=np.array([0, 1, 3]), cams=cameras))
        self.assertEqual(result["reason"], "point_behind_camera")

    def test_duplicate_camera_cannot_fake_second_view(self):
        obs = self.observations()
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            triangulate_landmark(self.cameras, [obs[0], obs[0]])

    def test_changed_resolution_rejected(self):
        obs = self.observations()
        obs[0].update(width=640, height=360)
        with self.assertRaisesRegex(ValueError, "resolution"):
            triangulate_landmark(self.cameras, obs)

    def test_reflection_transform_rejected(self):
        W = np.eye(4)
        W[1, 1] = -1
        with self.assertRaisesRegex(ValueError, "right-handed"):
            Camera.from_json({"id": "bad", "width": 640, "height": 480,
                              "intrinsics": {"fx": 500, "fy": 500, "cx": 320, "cy": 240},
                              "worldFromCamera": W.reshape(-1).tolist()})


class BoardPoseTests(unittest.TestCase):
    def test_floor_board_pose_has_correct_meter_scale_and_axes(self):
        camera = make_camera("floor", (.1, 1.8, 1.3), target=(.1, 0, .1))
        obj = board_points(9, 6, .025)
        C = camera.camera_from_world @ WORLD_FROM_BOARD
        pixels = cv2.projectPoints(obj, cv2.Rodrigues(C[:3, :3])[0], C[:3, 3], camera.K, camera.distortion)[0]
        W, error = solve_room_pose(pixels, obj, camera.K, camera.distortion)
        np.testing.assert_allclose(W, camera.world_from_camera, atol=2e-5)
        self.assertLess(error, 1e-3)
        self.assertAlmostEqual(W[1, 3], 1.8, places=4)

    def test_world_board_transform_is_rigid(self):
        self.assertAlmostEqual(np.linalg.det(WORLD_FROM_BOARD[:3, :3]), 1)
        np.testing.assert_allclose(WORLD_FROM_BOARD @ [0, 0, -1, 1], [0, 1, 0, 1])


if __name__ == "__main__":
    unittest.main()
