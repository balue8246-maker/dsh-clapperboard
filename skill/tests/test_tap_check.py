"""tap_check.py：手指按下的时间和位置，和程序打算让按钮变的那一帧、那一点对不对得上（合成画面，不发任何生成请求）。"""
from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2 as cv
import numpy as np

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "tap_check.py"
X0, Y0, X1, Y1 = 240, 60, 400, 380          # 白屏
PRESS, TIP = 20, (0.5, 0.6)                 # 手指从右边伸进来，第 20 帧伸得最深


def clip(path: Path) -> None:
    out = cv.VideoWriter(str(path), cv.VideoWriter_fourcc(*"mp4v"), 24, (640, 440))
    for i in range(40):
        img = np.full((440, 640, 3), 60, np.uint8)
        cv.rectangle(img, (X0 - 14, Y0 - 14), (X1 + 14, Y1 + 14), (18, 18, 18), -1)
        cv.rectangle(img, (X0, Y0), (X1, Y1), (248, 248, 248), -1)
        u = TIP[0] + abs(i - PRESS) * 0.03
        if u < 0.95:
            x, y = X0 + u * (X1 - X0), Y0 + TIP[1] * (Y1 - Y0)
            cv.fillPoly(img, [np.int32([[x, y], [x + 30, y - 24], [X1 + 90, y - 24], [X1 + 90, y + 40], [x + 30, y + 40]])], (70, 90, 150))
        out.write(img)
    out.release()


class TapCheckTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.take = Path(cls._tmp.name) / "take.mp4"
        clip(cls.take)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def run_tap(self, tap: str, press: int):
        r = subprocess.run([sys.executable, str(SCRIPT), str(self.take), "--in", "0", "--frames", "40", "--tap", tap, "--press", str(press)],
                           capture_output=True, text=True)
        return r.returncode, r.stdout + r.stderr

    def test_same_moment_same_place_passes(self):
        rc, out = self.run_tap("0.55,0.63", PRESS)
        self.assertEqual(rc, 0, out)

    def test_button_somewhere_else_fails_and_says_where(self):
        rc, out = self.run_tap("0.20,0.20", PRESS)
        self.assertEqual(rc, 1, out)
        self.assertIn("按点偏", out)

    def test_button_changes_too_late_fails(self):
        rc, out = self.run_tap("0.55,0.63", PRESS + 8)
        self.assertEqual(rc, 1, out)
        self.assertIn("按下帧差", out)


if __name__ == "__main__":
    unittest.main()
