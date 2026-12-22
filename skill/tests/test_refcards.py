"""refcards.py 的离线验收：用几秒钟的合成视频（几段纯色 + 一段平移 + 一段放大）。"""
from __future__ import annotations

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import cv2 as cv
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import refcards  # noqa: E402
import take_segs  # noqa: E402
from _media import FFMPEG  # noqa: E402

W, H, FPS = 320, 180, 24
RED = (200, 40, 40)
WHITE = (235, 235, 235)
BLUE = (25, 45, 190)


def block_pattern(w: int, h: int, seed: int, palette) -> np.ndarray:
    r = np.random.default_rng(seed)
    img = np.zeros((h, w, 3), np.uint8)
    img[:] = palette[0]
    for _ in range(40):
        x = int(r.integers(0, w))
        y = int(r.integers(0, h))
        bw = int(r.integers(20, 80))
        bh = int(r.integers(15, 60))
        c = palette[int(r.integers(0, len(palette)))]
        cv.rectangle(img, (x, y), (min(w - 1, x + bw), min(h - 1, y + bh)), c, -1)
        cv.rectangle(img, (x, y), (min(w - 1, x + bw), min(h - 1, y + bh)), (20, 20, 20), 2)
    for y in range(0, h, 30):
        for x in range(0, w, 30):
            if (x // 30 + y // 30) % 2 == 0:
                cv.circle(img, (x + 15, y + 15), 5, (255, 255, 255), -1)
    return img


def make_synth_frames():
    frames = []
    frames += [np.full((H, W, 3), RED, np.uint8)] * 30
    frames += [np.full((H, W, 3), WHITE, np.uint8)] * 20
    frames += [np.full((H, W, 3), BLUE, np.uint8)] * 20
    pan_base = block_pattern(430, H, 1, [(80, 160, 200), (200, 120, 60), (60, 180, 100), (230, 220, 180)])
    for i in range(30):
        off = int(round(i * 3))
        frames.append(pan_base[:, off:off + W].copy())
    zoom_base = block_pattern(400, 225, 2, [(30, 120, 70), (220, 180, 50), (120, 40, 140), (230, 230, 230)])
    for i in range(30):
        s = 1.0 + 0.30 * i / 29.0
        cw, ch = int(round(400 / s)), int(round(225 / s))
        x0, y0 = (400 - cw) // 2, (225 - ch) // 2
        crop = zoom_base[y0:y0 + ch, x0:x0 + cw]
        frames.append(cv.resize(crop, (W, H), interpolation=cv.INTER_LINEAR))
    return frames


def write_video(path: Path, frames: list[np.ndarray], fps: float = FPS) -> None:
    h, w = frames[0].shape[:2]
    raw = b"".join(np.ascontiguousarray(f, dtype=np.uint8).tobytes() for f in frames)
    cmd = [
        FFMPEG, "-v", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-framerate", f"{fps:g}",
        "-i", "pipe:0",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", str(path),
    ]
    r = subprocess.run(cmd, input=raw, capture_output=True, timeout=120)
    if r.returncode:
        raise RuntimeError(f"造测试视频失败：{r.stderr.decode(errors='replace')[:300]}")


class RefcardsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls._tmp.name)
        cls.video = cls.root / "synth.mp4"
        write_video(cls.video, make_synth_frames())
        cls.out = cls.root / "out"
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            rc = refcards.main(["--video", str(cls.video), "--out-dir", str(cls.out)])
        if rc != 0:
            raise RuntimeError(f"refcards 退出码 {rc}：{err.getvalue()}")
        cls.result = json.loads((cls.out / "refcards.json").read_text(encoding="utf-8"))
        cls.cards = {c["id"]: c for c in cls.result["cards"]}

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_synthetic_shot_count(self):
        scan = take_segs.scan(str(self.video))
        self.assertEqual(scan["cuts"], [30, 50, 70, 100])
        self.assertEqual(self.result["shot_count"], 5)
        self.assertEqual(self.cards["rhythm"]["numbers"]["n_shots"], 5)

    def test_pan_and_zoom_are_classified(self):
        motion = self.cards["motion"]["numbers"]
        shots = {s["shot"]: s for s in motion["shots"]}
        # 前三段纯色不动；第 4 段平移；第 5 段放大
        for sid in (1, 2, 3):
            self.assertEqual(shots[sid]["bucket"], "static", shots[sid])
        self.assertEqual(shots[4]["bucket"], "pan", shots[4])
        self.assertEqual(shots[5]["bucket"], "zoom", shots[5])
        self.assertGreater(shots[5]["zoom_pct"], 10.0)
        self.assertEqual(motion["classes"]["pan"]["shots"], 1)
        self.assertEqual(motion["classes"]["zoom"]["shots"], 1)
        # 每类有代表镜和首中尾三帧
        for key in ("static", "pan", "zoom"):
            rep = motion["classes"][key]["representative"]
            self.assertIsNotNone(rep)
            self.assertEqual(len(rep["frames"]), 3)
            self.assertGreaterEqual(rep["start"], 0.0)

    def test_main_color_matches_red_segment(self):
        color = self.cards["color"]["numbers"]
        primary = color["primary"]
        self.assertIsNotNone(primary)
        rgb = np.array(primary["rgb"], dtype=float)
        # 最长的一段纯色是红色（30 帧），主色应贴近红色（经过 yuv420p 压缩留点余量）
        self.assertLess(float(np.linalg.norm(rgb - np.array(RED, dtype=float))), 40.0, primary)
        self.assertIn("红色", self.cards["color"]["say"])
        # 明暗、饱和、冷暖数都在
        for key in ("main_colors", "lightness", "saturation", "warm_cool"):
            self.assertIn(key, color)
        self.assertGreaterEqual(len(color["main_colors"]), 2)

    def test_all_four_cards_have_images_and_plain_say(self):
        self.assertEqual(set(self.cards), {"rhythm", "color", "motion", "composition"})
        for cid, card in self.cards.items():
            self.assertTrue(card["name"])
            self.assertTrue(card["say"])
            self.assertTrue(2 <= len(card["images"]) <= 4, (cid, card["images"]))
            self.assertEqual(len(card["image_meta"]), len(card["images"]), cid)
            for p in card["images"]:
                path = Path(p)
                self.assertTrue(path.exists(), f"{cid} 缺图：{p}")
                self.assertGreater(path.stat().st_size, 0)
            for meta in card["image_meta"]:
                self.assertIn("frame", meta)
                self.assertIn("unstable", meta)
                self.assertIn("dist_start", meta)
                self.assertIn("dist_end", meta)
            self.assertTrue(Path(card["sheet"]).exists(), f"{cid} 缺卡拼图")
            # 大白话里不许出现行话
            hits = refcards.has_jargon(card["say"])
            self.assertEqual(hits, [], f"{cid} 那句话有行话：{card['say']} -> {hits}")
            for word in ("景别", "运镜", "LUT"):
                self.assertIn(word, refcards.JARGON_WORDS)
                self.assertNotIn(word, card["say"])
        self.assertTrue(Path(self.result["cards_sheet"]).exists())

    def test_precise_numbers_present(self):
        r = self.cards["rhythm"]["numbers"]
        for key in ("n_shots", "median_s", "min_s", "max_s", "fastest", "slowest",
                    "has_fast_section", "has_slow_section"):
            self.assertIn(key, r)
        self.assertAlmostEqual(r["median_s"], 30 / FPS, places=2)
        c = self.cards["composition"]["numbers"]
        self.assertIn("center", c)
        self.assertIn("size", c)
        self.assertIn("whitespace", c)
        self.assertEqual(len(c["center"]["mean"]), 2)
        self.assertEqual(set(c["whitespace"]["scores"].keys()), {"left", "right", "top", "bottom"})

    def test_samples_input_is_ready_for_wall(self):
        samples = json.loads((self.out / "samples_input.json").read_text(encoding="utf-8"))
        self.assertTrue(samples.get("kind"))
        items = samples["items"]
        self.assertTrue(2 <= len(items) <= 6)
        self.assertEqual(len(items), 4)
        for item in items:
            self.assertTrue(item.get("label"))
            self.assertTrue(Path(item["image"]).exists())
        self.assertIn("shot", samples)
        self.assertTrue(samples.get("say"))

    def test_every_selected_frame_keeps_away_from_shot_edges(self):
        for cid, card in self.cards.items():
            for meta in card["image_meta"]:
                self.assertGreaterEqual(meta["dist_start"], meta["margin"], (cid, meta))
                self.assertGreaterEqual(meta["dist_end"], meta["margin"], (cid, meta))


def _run_synth(frames: list[np.ndarray], tag: str):
    td = tempfile.TemporaryDirectory()
    root = Path(td.name)
    video = root / f"{tag}.mp4"
    write_video(video, frames)
    out = root / f"{tag}_out"
    out_s, err_s = io.StringIO(), io.StringIO()
    with redirect_stdout(out_s), redirect_stderr(err_s):
        rc = refcards.main(["--video", str(video), "--out-dir", str(out)])
    if rc != 0:
        td.cleanup()
        raise RuntimeError(f"refcards 退出码 {rc}：{err_s.getvalue()}")
    result = json.loads((out / "refcards.json").read_text(encoding="utf-8"))
    return result, td  # caller keeps td alive until files checked, then cleans up


class StableFrameAndColorTest(unittest.TestCase):
    def test_flyin_frames_are_not_picked(self):
        base = block_pattern(W, H, 11, [(70, 90, 120), (140, 160, 190),
                                        (40, 50, 70), (200, 200, 200)])
        frames = [base.copy() for _ in range(84)]
        fly_lo, fly_hi = 34, 53
        for f in range(fly_lo, fly_hi + 1):
            img = base.copy()
            x = int(-60 + (f - fly_lo) * (W + 120) / (fly_hi - fly_lo))
            cv.rectangle(img, (x, 45), (x + 60, 115), (255, 180, 30), -1)
            frames[f] = img
        res, td = _run_synth(frames, "flyin")
        try:
            self.assertEqual(res["shot_count"], 1)
            # 84 帧的一镜：两头各留 max(4, ceil(84*0.15)) = 13 帧
            picked = []
            for c in res["cards"]:
                for m in c["image_meta"]:
                    picked.append(m["frame"])
                    self.assertNotIn(m["frame"], range(fly_lo, fly_hi + 1), (c["id"], m))
                    self.assertGreaterEqual(m["frame"], 13, (c["id"], m))
                    self.assertLessEqual(m["frame"], 70, (c["id"], m))
            self.assertTrue(picked)
        finally:
            td.cleanup()

    def test_fully_moving_shot_is_marked_unstable(self):
        pan_base = block_pattern(620, H, 3, [(80, 160, 200), (200, 120, 60),
                                             (60, 180, 100), (230, 220, 180)])
        frames = [pan_base[:, i * 4:i * 4 + W].copy() for i in range(40)]
        res, td = _run_synth(frames, "moving")
        try:
            self.assertEqual(res["shot_count"], 1)
            cards = {c["id"]: c for c in res["cards"]}
            self.assertTrue(any(m["unstable"] for m in cards["motion"]["image_meta"]))
            self.assertTrue(cards["motion"]["numbers"]["classes"]["pan"]["representative"]["unstable"])
        finally:
            td.cleanup()

    def test_dark_with_orange_says_orange_not_black(self):
        dark = np.full((H, W, 3), (8, 9, 12), np.uint8)
        orange = np.full((H, W, 3), (225, 120, 35), np.uint8)
        frames = [dark] * 60 + [orange] * 30
        res, td = _run_synth(frames, "darkorange")
        try:
            color = {c["id"]: c for c in res["cards"]}["color"]
            say = color["say"]
            self.assertIn("橙色", say)
            self.assertNotIn("主色是黑色", say)
            self.assertIn("整体偏暗", say)
            self.assertIsNotNone(color["numbers"]["primary"])
        finally:
            td.cleanup()

    def test_all_black_says_dark_honestly(self):
        frames = [np.full((H, W, 3), (6, 6, 6), np.uint8)] * 30
        res, td = _run_synth(frames, "allblack")
        try:
            color = {c["id"]: c for c in res["cards"]}["color"]
            say = color["say"]
            self.assertIn("暗", say)
            self.assertNotIn("主色是黑色", say)
            self.assertIsNone(color["numbers"]["primary"])
        finally:
            td.cleanup()


if __name__ == "__main__":
    unittest.main()
