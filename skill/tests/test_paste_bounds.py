"""paste_bounds.py / phone_paste.py 贴屏越界检查的离线验收（合成数据，不发任何生成请求）。"""
from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import cv2 as cv
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import paste_bounds as pb  # noqa: E402
import phone_paste as pp  # noqa: E402
import take_segs  # noqa: E402


W, H = 320, 240
SCREEN = (80, 40, 240, 200)          # x0, y0, x1, y1（白屏）
PHONE = (55, 15, 265, 225)           # 手机机身（深色）
FINGER = (90, 155, 125, 205)         # 压在屏幕左下角的手/拇指


def make_base(finger: bool = False) -> np.ndarray:
    img = np.full((H, W, 3), 45, np.uint8)          # 背景
    x0, y0, x1, y1 = PHONE
    cv.rectangle(img, (x0, y0), (x1, y1), (18, 18, 18), -1)   # 手机机身/边框
    x0, y0, x1, y1 = SCREEN
    cv.rectangle(img, (x0, y0), (x1 - 1, y1 - 1), (248, 248, 248), -1)   # 空白屏
    if finger:
        x0, y0, x1, y1 = FINGER
        cv.rectangle(img, (x0, y0), (x1, y1), (25, 25, 25), -1)
    return img


def write_seq(folder: Path, frames: list[np.ndarray]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for i, f in enumerate(frames):
        cv.imwrite(str(folder / f"f{i:04d}.png"), f)


def run_cli(args: list[str]):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        rc = pb.main(args)
    return rc, out.getvalue(), err.getvalue()


class PasteBoundsCliTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.base = make_base()
        self.base_dir = self.dir / "base"
        write_seq(self.base_dir, [self.base.copy() for _ in range(3)])

    def test_content_inside_screen_passes(self):
        frames = []
        for _ in range(3):
            im = self.base.copy()
            cv.rectangle(im, (100, 70), (220, 170), (200, 120, 40), -1)   # 全在屏幕里
            frames.append(im)
        plate_dir = self.dir / "plate_in"
        write_seq(plate_dir, frames)
        sheet = self.dir / "worst_in.jpg"
        rc, out, err = run_cli(["--plate", str(plate_dir), "--base", str(self.base_dir), "--sheet", str(sheet)])
        self.assertEqual(rc, 0, out + err)
        self.assertIn("PASS", out)
        self.assertTrue(sheet.exists() and sheet.stat().st_size > 0)

    def test_content_over_top_edge_rejected_with_frame_and_direction(self):
        frames = []
        for i in range(3):
            im = self.base.copy()
            cv.rectangle(im, (100, 70), (220, 170), (200, 120, 40), -1)
            if i == 1:   # 只有第 1 帧伸到屏幕上沿外
                cv.rectangle(im, (100, 5), (220, 70), (200, 120, 40), -1)
            frames.append(im)
        plate_dir = self.dir / "plate_out"
        write_seq(plate_dir, frames)
        sheet = self.dir / "worst_out.jpg"
        rc, out, err = run_cli(["--plate", str(plate_dir), "--base", str(self.base_dir),
                                "--sheet", str(sheet), "--start-frame", "10"])
        self.assertNotEqual(rc, 0, out + err)
        self.assertIn("帧 1", out)
        self.assertIn("成片 11", out)
        self.assertIn("上", out)
        self.assertIn("FAIL", out)
        self.assertTrue(sheet.exists() and sheet.stat().st_size > 0)

    def test_quad_trace_option(self):
        # 用显式四角轨迹查同一组画面：屏幕四角就是白屏四角
        frames = []
        for _ in range(3):
            im = self.base.copy()
            cv.rectangle(im, (100, 5), (180, 150), (200, 120, 40), -1)
            frames.append(im)
        plate_dir = self.dir / "plate_quad"
        write_seq(plate_dir, frames)
        quad_path = self.dir / "quads.json"
        q = [[80, 40], [240, 40], [240, 200], [80, 200]]
        quad_path.write_text(json.dumps([q, q, q]))
        rc, out, err = run_cli(["--plate", str(plate_dir), "--base", str(self.base_dir),
                                "--quad", str(quad_path), "--sheet", str(self.dir / "q.jpg")])
        self.assertNotEqual(rc, 0)
        self.assertIn("上", out)


class PasteBoundsMaskTest(unittest.TestCase):
    def setUp(self):
        self.screen = np.zeros((H, W), bool)
        self.screen[40:200, 80:240] = True
        self.bezel = np.zeros((H, W), bool)
        self.bezel[15:225, 55:265] = True
        self.bezel &= ~self.screen
        self.hand = np.zeros((H, W), bool)
        self.hand[155:205, 90:125] = True

    def test_offscreen_layer_occluded_by_bezel_passes(self):
        layer = np.zeros((H, W), bool)
        layer[60:90, 0:45] = True          # 屏幕外、机身外（背景里飞进来）
        layer[70:110, 215:255] = True      # 屏幕外、机身内（这一块在 bevel 后被边框遮住）
        # 被边框/手遮住：机身内的那块不落到可见像素上（边框挡掉）
        visible = layer & ~(self.bezel | self.hand)
        row = pb.validate_declared_offscreen(visible, self.screen, self.bezel, self.hand,
                                             reason="文件卡从画面外飞进屏幕", frame=0)
        self.assertTrue(row.ok, row.reason)
        self.assertEqual(row.bezel_px, 0)
        # 没写理由不收
        bad_reason = pb.validate_declared_offscreen(visible, self.screen, self.bezel, self.hand, reason="")
        self.assertFalse(bad_reason.ok)
        self.assertIn("理由", bad_reason.reason)

    def test_declared_layer_covering_bezel_rejected(self):
        layer = np.zeros((H, W), bool)
        layer[70:110, 215:255] = True      # 落在屏幕外、机身内的边框上，没被遮住
        row = pb.validate_declared_offscreen(layer, self.screen, self.bezel, self.hand,
                                             reason="卡片飞进来", frame=4)
        self.assertFalse(row.ok)
        self.assertGreater(row.bezel_frac, 0)
        self.assertIn("边框", row.reason)

    def test_paste_over_finger_region_rejected(self):
        pasted = np.zeros((H, W), bool)
        pasted[60:180, 100:200] = True
        pasted |= self.hand                  # 贴的内容压在手指上
        row = pb.evaluate_masks(pasted, self.screen, hand_mask=self.hand, frame=7)
        self.assertFalse(row.ok)
        self.assertGreater(row.hand_frac, pb.MAX_HAND_FRAC)
        self.assertIn("手", row.reason)
        # 躲开手就是好的
        ok_pasted = pasted & ~self.hand
        self.assertTrue(pb.evaluate_masks(ok_pasted, self.screen, hand_mask=self.hand).ok)


class PhonePasteOffscreenLayerTest(unittest.TestCase):
    """phone_paste.py 里的屏幕外层声明：允许在屏幕外，但不许盖住边框/手，且必须写理由。"""

    def setUp(self):
        self._old = pp.BEZEL_PX[0]
        pp.BEZEL_PX[0] = 8
        self.addCleanup(lambda: pp.BEZEL_PX.__setitem__(0, self._old))
        self.screen = np.zeros((H, W), bool)
        self.screen[40:200, 80:240] = True
        self.hand = np.zeros((H, W), bool)
        self.hand[155:205, 90:125] = True
        self.quad = [[80, 40], [240, 40], [240, 200], [80, 200]]
        self.reason = "文件卡从画面外飞进屏幕"

    def _layer(self, x0, x1, y0, y1):
        im = np.zeros((H, W, 4), np.uint8)
        im[y0:y1, x0:x1] = (255, 255, 255, 255)
        return im

    def test_layer_outside_phone_passes(self):
        layer = self._layer(0, 50, 80, 120)     # 机身外背景，不碰边框
        row = pp.check_declared_offscreen(layer, 3, self.screen, self.quad, self.hand, self.reason)
        self.assertTrue(row.ok, row.reason)

    def test_layer_over_bezel_rejected(self):
        layer = self._layer(241, 250, 80, 120)  # 落在屏幕外、边框带里
        row = pp.check_declared_offscreen(layer, 3, self.screen, self.quad, self.hand, self.reason)
        self.assertFalse(row.ok)
        self.assertIn("边框", row.reason)

    def test_reason_is_required(self):
        layer = self._layer(0, 50, 80, 120)
        with self.assertRaises(SystemExit):
            pp.check_declared_offscreen(layer, 0, self.screen, self.quad, self.hand, "")


class PhonePasteNotchTest(unittest.TestCase):
    def test_declared_notch_is_not_counted_as_hand_in_bounds(self):
        """--notch 声明的顶条黑块不当手/遮挡：贴进去的界面盖过它不该被越界检查拦下。"""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            base = np.full((H, W, 3), 45, np.uint8)
            cv.rectangle(base, (55, 15), (265, 225), (18, 18, 18), -1)
            cv.rectangle(base, (80, 40), (240, 200), (248, 248, 248), -1)
            cv.rectangle(base, (140, 40), (180, 52), (12, 12, 12), -1)   # 顶上的刘海黑块
            frames = [base.copy() for _ in range(3)]
            ui_dir = root / "ui"
            ui_dir.mkdir()
            ui = np.full((120, 120, 3), (200, 120, 40), np.uint8)
            for i in range(3):
                cv.imwrite(str(ui_dir / f"f{i:04d}.png"), ui)
            out = root / "pasted"
            argv = [
                "phone_paste.py", "dummy.mp4", "--in", "0", "--frames", "3",
                "--ui", str(ui_dir), "-o", str(out), "--notch", "0.15",
            ]
            with mock.patch.object(pp, "read_frames", return_value=frames), \
                    mock.patch.object(take_segs, "crossing", return_value=[]), \
                    mock.patch.object(sys, "argv", argv):
                pp.main()
            self.assertTrue((out / "f0002.png").is_file())


class PhonePasteExtraWhiteBlobTest(unittest.TestCase):
    def test_unrelated_white_blob_not_painted_over(self):
        """画面里屏外还有一块白东西时，不能把它连进屏幕凸包、把界面盖到屏幕外去。"""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            base = np.full((H, W, 3), 45, np.uint8)
            cv.rectangle(base, (55, 15), (265, 225), (18, 18, 18), -1)
            cv.rectangle(base, (80, 60), (240, 200), (248, 248, 248), -1)
            cv.rectangle(base, (130, 0), (190, 25), (248, 248, 248), -1)   # 屏外的另一块白
            frames = [base.copy() for _ in range(3)]
            ui_dir = root / "ui"
            ui_dir.mkdir()
            ui = np.full((120, 120, 3), (200, 120, 40), np.uint8)
            for i in range(3):
                cv.imwrite(str(ui_dir / f"f{i:04d}.png"), ui)
            out = root / "pasted"
            argv = [
                "phone_paste.py", "dummy.mp4", "--in", "0", "--frames", "3",
                "--ui", str(ui_dir), "-o", str(out),
            ]
            with mock.patch.object(pp, "read_frames", return_value=frames), \
                    mock.patch.object(take_segs, "crossing", return_value=[]), \
                    mock.patch.object(sys, "argv", argv):
                pp.main()
            comp = cv.imread(str(out / "f0002.png"))
            self.assertTrue(np.array_equal(comp[10, 160], base[10, 160]))
            self.assertTrue((out / "f0002.png").is_file())


if __name__ == "__main__":
    unittest.main()
