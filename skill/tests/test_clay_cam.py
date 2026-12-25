"""clay_cam.py：已知镜头路线的合成画面，看算不算得回来；镜头不动时照一张画面推，也要压得住原画面。"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2 as cv
import numpy as np

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'clay_cam.py'
W, H, F = 960, 540, 35 / 36 * 960


def noise(seed, w, h):
    rng = np.random.default_rng(seed)
    small = cv.resize(rng.integers(40, 220, (h // 8, w // 8, 3), np.uint8), (w, h), interpolation=cv.INTER_CUBIC)
    return cv.addWeighted(small, 0.7, rng.integers(0, 255, (h, w, 3), np.uint8), 0.3, 0)


def view(at, look):
    w = np.subtract(look, at) / np.linalg.norm(np.subtract(look, at))
    r = np.cross(w, [0, 0, 1])
    r /= np.linalg.norm(r)
    return np.stack([r, -np.cross(r, w), w]), np.array(at, float)


def see(cam, p):
    c = cam[0] @ (np.array(p, float) - cam[1])
    return c[:2] / c[2] * F + [W / 2, H / 2]


# A table 0.8 m high, a wall behind it that is not parallel to it, and a side wall.
SIDES = [([-3, 5, 0], [6, 1.6, 0], [0, 0, 3]), ([2.4, 6, 0], [1.2, -7, 0], [0, 0, 3]), ([-1.5, 1, 0.8], [3, 0, 0], [0, 1.4, 0])]
POSTS = [(-0.8, 3.2), (0.6, 3.4), (1.6, 3.0)]
SIDES[2:2] = [([x, y, 0], [0.4, 0, 0], [0, 0, 2.6]) for x, y in POSTS]      # a dark post in a plain light frame


def picture(cam):
    out = np.zeros((H, W, 3), np.uint8)
    for i, (o, a, b) in enumerate(SIDES):
        tex = noise(i, 900, 450)
        if 2 <= i < 2 + len(POSTS):
            tex[:] = 190
            tex[:, 300:600] = 15
        o, a, b = (np.array(x, float) for x in (o, a, b))
        K = np.array([[F, 0, W / 2], [0, F, H / 2], [0, 0, 1]])
        m = K @ np.column_stack([cam[0] @ a / 900, cam[0] @ b / 450, cam[0] @ (o - cam[1])])
        warped = cv.warpPerspective(tex, m, (W, H))
        mask = cv.warpPerspective(np.full(tex.shape[:2], 255, np.uint8), m, (W, H))
        # Only what is in front of the camera.
        u = np.linalg.inv(m) @ np.stack([*np.meshgrid(np.arange(W), np.arange(H)), np.ones((H, W))]).reshape(3, -1)
        ahead = (1 / np.where(np.abs(u[2]) < 1e-9, 1e-9, u[2]) > 0).reshape(H, W)
        out[(mask > 127) & ahead] = warped[(mask > 127) & ahead]
    return out


class ClayCam(unittest.TestCase):
    def film(self, folder, path):
        out = cv.VideoWriter(str(folder / 'f.mp4'), cv.VideoWriter_fourcc(*'mp4v'), 24, (W, H))
        cams = [view(*path(i / 47)) for i in range(48)]
        for cam in cams:
            out.write(picture(cam))
        out.release()
        return cams

    def run_it(self, folder, cam, *more):
        ring = ' '.join('{:.0f},{:.0f}'.format(*see(cam, p)) for p in ([-0.9, 1.15, 0.8], [0.9, 1.15, 0.8], [1.2, 2.2, 0.8], [-1.2, 2.2, 0.8]))
        edge = ' '.join('{:.0f},{:.0f}'.format(*see(cam, p)) for p in ([-0.8, 1, 0.8], [0.8, 1, 0.8]))
        return subprocess.run([sys.executable, str(SCRIPT), str(folder / 'f.mp4'), '--flat', ring, '--edge', edge, '--height', '0.8',
                               '--size', edge + ' 1.6', '-o', str(folder / 'cam'), *more], capture_output=True, text=True)

    def test_a_known_move_is_found_again_in_metres(self):
        with tempfile.TemporaryDirectory() as t:
            folder = Path(t)
            a, b, look = np.array([-0.9, -1.6, 1.7]), np.array([0.3, -0.9, 1.5]), [0.2, 3, 0.9]
            cams = self.film(folder, lambda s: (a + (b - a) * s, look))
            scene = folder / 's.json'
            scene.write_text(json.dumps({'v': 1, 'camera': {'keys': []}}), 'utf-8')
            r = self.run_it(folder, cams[0], '--lens', '35', '--into', str(scene))
            self.assertEqual(r.returncode, 0, r.stderr)
            keys = json.loads(scene.read_text('utf-8'))['camera']['keys']
            self.assertEqual((keys[0]['f'], keys[-1]['f'], keys[0]['lens']), (0, 47, 35.0))
            # The first edge point is the origin: 0.8 to the left of the middle, 1 metre in.
            for key, true in ((keys[0], a), (keys[-1], b)):
                self.assertLess(np.linalg.norm(np.array(key['at']) - (true - [-0.8, 1, 0])), 0.12, key)
            self.assertTrue((folder / 'cam' / 'grid.jpg').stat().st_size > 10000)
            # The posts are found where they stand, near side of each as good as the far side.
            self.assertIn('竖线定', r.stdout)
            stood = [json.loads(line.split('→')[1].split('，')[0]) for line in r.stdout.splitlines() if '个时刻都对上' in line]
            for x, y in POSTS:
                near = min(np.hypot(p[0] - 0.8 - x - 0.2, p[1] + 1 - y) for p in stood)
                self.assertLess(near, 0.35, (x, y, stood))
            wall = np.array([0.3, 5.7, 1.6])
            asked = subprocess.run([sys.executable, str(SCRIPT), str(folder / 'cam'), '--ask', '{:.0f},{:.0f}'.format(*see(cams[0], wall))], capture_output=True, text=True)
            got = json.loads(asked.stdout.split('→')[1].split('（')[0])
            self.assertLess(np.linalg.norm(np.array(got) - (wall - [-0.8, 1, 0])), 0.5, asked.stdout)

    def test_nothing_pointed_out_the_table_edge_is_found_and_the_room_is_started(self):
        with tempfile.TemporaryDirectory() as t:
            folder = Path(t)
            a, b, look = np.array([-0.9, -1.6, 1.7]), np.array([0.3, -0.9, 1.5]), [0.2, 3, 0.9]
            self.film(folder, lambda s: (a + (b - a) * s, look))
            scene = folder / 'new.json'      # not there yet: it is made
            go = lambda *more: subprocess.run([sys.executable, str(SCRIPT), str(folder / 'f.mp4'), '--height', '0.8', '--lens', '35', '-o', str(folder / 'cam'), '--into', str(scene), *more], capture_output=True, text=True)
            r = go()
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('程序猜的', r.stdout)
            self.assertTrue((folder / 'cam' / 'edges.jpg').stat().st_size > 10000)
            made = json.loads(scene.read_text('utf-8'))
            self.assertEqual((made['frames'], made['size']), (48, [W, H]))
            # Its own scale is a lens 1.5 m up; the true one starts at 1.7. The way it went and turned is what counts.
            first, last = (np.array(made['camera']['keys'][i]['at']) for i in (0, -1))
            went, true = last - first, (b - a) * (1.5 - 0.8) / (1.7 - 0.8)
            self.assertLess(np.linalg.norm(went - true), 0.15, (went, true))
            self.assertGreaterEqual(sum(x['tone'] == 0.28 for x in made['room']), 3, made['room'])
            # What the director has built since is left alone; only the camera is written again.
            made['room'] = made['room'][:1]
            scene.write_text(json.dumps(made), 'utf-8')
            self.assertEqual(go('--edge', '1').returncode, 0)
            self.assertEqual(len(json.loads(scene.read_text('utf-8'))['room']), 1)
            self.assertEqual(go('--edge', '99').returncode, 1)
            lost = subprocess.run([sys.executable, str(SCRIPT), str(folder), '--ask', '10,10'], capture_output=True, text=True)
            self.assertEqual((lost.returncode, 'cam.json' in lost.stderr, 'Traceback' in lost.stderr), (1, True, False))

    def still(self, folder, *more):
        scene = folder / 'still.json'
        scene.unlink(missing_ok=True)
        r = subprocess.run([sys.executable, str(SCRIPT), str(folder / 'f.mp4'), '-o', str(folder / 'cam'), '--into', str(scene), *more], capture_output=True, text=True)
        return r, json.loads(scene.read_text('utf-8')) if scene.is_file() else None

    # Where the camera that was worked out sees a place of its own room, in the pixels of the picture.
    def drawn(self, key, p):
        cam = view(key['at'], key['look'])
        a = np.radians(key.get('roll', 0))
        c = cam[0] @ (np.array(p, float) - cam[1])
        x, y = c[0] * np.cos(a) - c[1] * np.sin(a), c[0] * np.sin(a) + c[1] * np.cos(a)
        return np.array([x, y]) / c[2] * F + [W / 2, H / 2]

    def test_a_camera_that_stands_still_is_worked_out_from_the_picture(self):
        with tempfile.TemporaryDirectory() as t:
            folder, at = Path(t), np.array([-0.3, -3.0, 1.7])
            cams = self.film(folder, lambda s: (at, [0.2, 3, 0.9]))
            r, scene = self.still(folder, '--height', '0.8')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('镜头没动', r.stdout)
            keys = scene['camera']['keys']
            self.assertEqual((len(keys), keys[0]['at'][2], scene['guess']), (1, 1.5, 0.8))
            # Its table edge lies on the one in the picture; its own scale is a lens 1.5 m up instead of 1.7.
            k = (1.7 - 0.8) / (1.5 - 0.8)
            for x in (0.2, 1.2):
                near = min(np.linalg.norm(self.drawn(keys[0], [x / k, 0, 0.8]) - see(cams[0], [e, 1, 0.8])) for e in np.linspace(-1.5, 1.5, 301))
                self.assertLess(near, 4, r.stdout)
            self.assertIn('--flat', r.stdout)
            # Which way the table runs from it is told by drawing round it.
            ring = ' '.join('{:.0f},{:.0f}'.format(*see(cams[0], p)) for p in ([-1.5, 1, 0.8], [1.5, 1, 0.8], [1.5, 2.4, 0.8], [-1.5, 2.4, 0.8]))
            r, scene = self.still(folder, '--height', '0.8', '--flat', ring, '--edge', '1')
            self.assertEqual(r.returncode, 0, r.stderr)
            top = next(x for x in scene['room'] if x['tone'] == 0.57)
            (x, y, _), (w, d, _) = top['at'], top['size']
            self.assertLess(max(abs(w * k - 3), abs(d * k - 1.4)), 0.15, top)
            for true in ([-1.5, 1, 0.8], [1.5, 1, 0.8], [1.5, 2.4, 0.8], [-1.5, 2.4, 0.8]):
                near = min(np.linalg.norm(self.drawn(scene['camera']['keys'][0], [x + i * w / 2, y + j * d / 2, 0.8]) - see(cams[0], true)) for i in (-1, 1) for j in (-1, 1))
                self.assertLess(near, 12, (true, top, r.stdout))
            # Told where the edge is, by its two ends and nothing else.
            ends = ' '.join('{:.0f},{:.0f}'.format(*see(cams[0], p)) for p in ([-0.8, 1, 0.8], [0.8, 1, 0.8]))
            r, scene = self.still(folder, '--height', '0.8', '--edge', ends)
            self.assertEqual(r.returncode, 0, r.stderr)
            went = np.array(scene['camera']['keys'][0]['at'])[:2] * k
            self.assertLess(np.linalg.norm(went - (at[:2] - [-0.8, 1])), 0.25, went)

    def test_a_camera_that_turns_on_its_spot_and_one_that_creeps_closer(self):
        with tempfile.TemporaryDirectory() as t:
            folder, at = Path(t), np.array([-0.5, -1.6, 1.7])
            self.film(folder, lambda s: (at, [0.2 + s * 1.2, 3, 0.9]))
            r, scene = self.still(folder, '--height', '0.8')
            self.assertEqual(r.returncode, 0, r.stderr)
            first, last = (scene['camera']['keys'][i] for i in (0, -1))
            self.assertLess(np.linalg.norm(np.subtract(last['at'], first['at'])), 0.05)
            way = lambda k: np.arctan2(*np.subtract(k['look'], k['at'])[:2])
            true = np.arctan2(1.9, 4.6) - np.arctan2(0.7, 4.6)
            self.assertAlmostEqual(way(last) - way(first), true, delta=0.02)

    def test_no_uprights_it_is_taken_as_level_and_can_be_told(self):
        with tempfile.TemporaryDirectory() as t:
            folder = Path(t)
            global SIDES
            kept, SIDES = SIDES, [([-9, -4, 0], [18, 0, 0], [0, 18, 0])]      # nothing but floor
            try:
                self.film(folder, lambda s: ([0, -1, 1.5], [0, 2, 0]))
            finally:
                SIDES = kept
            r, scene = self.still(folder, '--height', '0')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('--down', r.stdout)
            r, scene = self.still(folder, '--height', '0', '--down', '26.6')
            key = scene['camera']['keys'][0]
            down = np.degrees(np.arcsin(-np.subtract(key['look'], key['at'])[2] / np.linalg.norm(np.subtract(key['look'], key['at']))))
            self.assertAlmostEqual(down, 26.6, delta=0.2)


if __name__ == '__main__':
    unittest.main()
