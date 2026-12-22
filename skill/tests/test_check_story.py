"""check.py 的 kind=story（信、故事、访谈、音乐片、长镜头）和剪辑表写明的开头结尾留黑。

全部用测试自己画的小片（640x360、24fps），不依赖外部素材。守住三件事：
  - 长镜头和说话的人不因为「刀太长」「一镜太长」没过；
  - 静图片子换成 story 也过不了：定住、缓推、平移、加颗粒、飘小点、逐字出字幕都算没动；
  - 留黑只认剪辑表写明的帧数，而且黑场里有没有声音要和写明的一样。
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2 as cv
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import check  # noqa: E402
import deliver  # noqa: E402
import splice  # noqa: E402
from _media import FFMPEG  # noqa: E402

CHECK = SCRIPTS / "check.py"
W, H, FPS = 640, 360, 24
rng = np.random.default_rng(11)


def scene(seed: int, w: int = W, h: int = H) -> np.ndarray:
    """一张有细节的画：渐变底加几十个色块，够对齐用。"""
    r = np.random.default_rng(seed)
    img = np.zeros((h, w, 3), np.uint8)
    img[:] = np.linspace(60, 120, h, dtype=np.uint8)[:, None, None]
    for _ in range(70):
        x, y = int(r.integers(0, w - 30)), int(r.integers(0, h - 24))
        cv.rectangle(img, (x, y), (x + int(r.integers(10, 60)), y + int(r.integers(8, 40))),
                     tuple(int(v) for v in r.integers(40, 170, 3)), -1)
    return cv.GaussianBlur(img, (0, 0), 0.8)


def view(big: np.ndarray, cx: float, cy: float, zoom: float = 1.0) -> np.ndarray:
    m = np.float32([[zoom, 0, W / 2 - cx * zoom], [0, zoom, H / 2 - cy * zoom]])
    return cv.warpAffine(big, m, (W, H), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REFLECT)


def long_take(seconds: float = 12) -> list[np.ndarray]:
    """一镜到底：镜头一路往右走，一个小人在画面里迈步，近处的柱子比远处走得快。"""
    n = int(seconds * FPS)
    big, out = scene(1, W + n * 2 + 40), []
    for i in range(n):
        im = view(big, W / 2 + i * 2, H / 2)
        for k in range(4):
            x = (k * 260 - i * 6) % (W + 200) - 60
            cv.rectangle(im, (x, 120), (x + 34, H), (52, 44, 40), -1)
        leg = int(14 * np.sin(i / 3))
        cv.rectangle(im, (300, 200), (330, 270), (210, 90, 70), -1)
        cv.line(im, (308, 270), (308 + leg, 312), (230, 210, 190), 8)
        cv.line(im, (322, 270), (322 - leg, 312), (230, 210, 190), 8)
        out.append(im)
    return out


def talking(seconds: float = 12) -> list[np.ndarray]:
    """机位不动的访谈：背景定住，只有头和嘴在动。"""
    base, out = scene(2), []
    for i in range(int(seconds * FPS)):
        im = base.copy()
        dx, dy = int(5 * np.sin(i / 7)), int(4 * np.sin(i / 5))
        cv.ellipse(im, (320 + dx, 170 + dy), (62, 80), 0, 0, 360, (205, 170, 145), -1)
        cv.ellipse(im, (320 + dx, 212 + dy), (24, 3 + int(9 * abs(np.sin(i / 2.3)))), 0, 0, 360, (70, 30, 34), -1)
        out.append(im)
    return out


def slides(how: str, each: float = 3.0, count: int = 4) -> list[np.ndarray]:
    """静图片子：几张画轮流放，每张只做一种「看着像在动」的处理。"""
    n, out = int(each * FPS), []
    dots = np.random.default_rng(5).uniform(0, 1, (40, 3))
    for s in range(count):
        big = scene(20 + s, W * 2, H * 2)
        for i in range(n):
            u = i / n
            im = view(big, W, H)
            if how == "push":
                im = view(big, W, H, 1.0 + 0.15 * u)
            elif how == "pan":
                im = view(big, W - 90 + 180 * u, H)
            elif how == "grain":
                im = np.clip(im + rng.normal(0, 16, (H, W, 1)), 0, 255).astype(np.uint8)
            elif how == "dust":
                for a, b, c in dots:
                    cv.circle(im, (int((a + i * .002 * (c - .5)) % 1 * W), int((b - i * .003 * c) % 1 * H)), 1 + int(c * 2),
                              (250, 245, 235), -1, cv.LINE_AA)
            elif how == "caption":
                cv.putText(im, "nobody came to the sea"[:1 + int(u * 22)], (120, 330), cv.FONT_HERSHEY_SIMPLEX, 0.7,
                           (255, 255, 255), 2, cv.LINE_AA)
            out.append(im)
    return out


def black(n: int) -> list[np.ndarray]:
    return [np.zeros((H, W, 3), np.uint8)] * n


def write_video(path: Path, frames: list[np.ndarray], sound: str = "1") -> None:
    """sound：什么时候有声，ffmpeg 表达式（1 = 全程，0 = 全程没有，gt(t,2) = 两秒以后）。"""
    cmd = [
        FFMPEG, "-v", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-framerate", str(FPS), "-i", "pipe:0",
        "-f", "lavfi", "-i", f"aevalsrc='0.2*sin(2*PI*220*t)*({sound})':s=48000:c=stereo",
        "-map", "0:v:0", "-map", "1:a:0", "-shortest",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,setsar=1,"
               "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", str(path),
    ]
    r = subprocess.run(cmd, input=b"".join(np.ascontiguousarray(f).tobytes() for f in frames),
                       capture_output=True, timeout=180)
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace")[:400])


class Films(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls._tmp.cleanup)
        cls.dir = Path(cls._tmp.name)

    def film(self, name: str, frames, sound: str = "1") -> Path:
        path = self.dir / f"{name}.mp4"
        if not path.exists():
            write_video(path, frames() if callable(frames) else frames, sound)
        return path

    def check(self, video: Path, kind: str | None, *extra, top: dict | None = None, ui: bool = False,
              frames: int | None = None, shots: int = 1):
        n = frames or int(subprocess.run(
            ["ffprobe", "-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries",
             "stream=nb_read_packets", "-of", "csv=p=0", str(video)], capture_output=True, text=True).stdout.strip(" ,\n"))
        folder = Path(tempfile.mkdtemp(dir=self.dir))
        edges = [round(n * i / shots) for i in range(shots + 1)]
        rows = [{"id": f"s{i + 1}", "src": str(video), "kind": "code", "motion": "info", "start": a, "end": b,
                 "frames": b - a} for i, (a, b) in enumerate(zip(edges, edges[1:]))]
        cut = {"fps": FPS, "size": [W, H], **({"kind": kind} if kind else {}), **(top or {}),
               "shots": [{"id": r["id"], "src": r["src"], "kind": "code", "in": r["start"], "frames": r["frames"],
                          "motion": "info", **({"ui": True} if ui else {})} for r in rows]}
        (folder / "cut.json").write_text(json.dumps(cut), encoding="utf-8")
        (folder / "timeline.json").write_text(json.dumps(
            {"fps": FPS, "size": [W, H], "frames": n, "cut": str(folder / "cut.json"), "shots": rows}), encoding="utf-8")
        r = subprocess.run([sys.executable, str(CHECK), str(video), "--timeline", str(folder / "timeline.json"),
                            "--fps", str(FPS), "--size", f"{W}x{H}", "--report", str(folder / "report.json"),
                            *map(str, extra)], capture_output=True, text=True, timeout=300)
        self.folder, self.out = folder, r.stdout
        self.report = json.loads((folder / "report.json").read_text()) if (folder / "report.json").exists() else None
        return r.returncode, r.stdout + r.stderr

    def status(self, name: str):
        return next((i["status"] for i in self.report["items"] if i["name"] == name), None)


class StoryKind(Films):
    def test_a_long_take_is_not_judged_by_the_length_of_its_shots(self):
        video = self.film("long", long_take)
        rc, out = self.check(video, "story")
        self.assertEqual(rc, 0, out)
        self.assertEqual(self.status("刀长"), "N/A")
        self.assertEqual(self.status("刀长变化"), "N/A")
        self.assertIn("不适用  刀长", out)
        self.assertNotIn("FAIL", out)
        self.assertEqual(self.report["film_kind"], "story")
        self.assertEqual(self.report["result"], "PASS")
        rc, out = self.check(video, None)          # 同一条片按快剪片：照旧没过
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("刀长"), "FAIL")

    def test_a_person_talking_to_a_fixed_camera_is_moving(self):
        rc, out = self.check(self.film("talk", talking), "story")
        self.assertEqual(rc, 0, out)
        self.assertEqual((self.status("最长不动"), self.status("不动占比")), ("PASS", "PASS"))

    def test_still_pictures_fail_whatever_is_laid_over_them(self):
        for how in ("frozen", "push", "pan", "grain", "dust", "caption"):
            with self.subTest(how=how):
                rc, out = self.check(self.film(f"slides_{how}", lambda: slides(how)), "story", shots=4)
                self.assertEqual(rc, 1, out)
                self.assertEqual(self.status("不动占比"), "FAIL", out)

    def test_one_picture_held_too_long_fails_even_in_a_moving_film(self):
        still = [scene(9)] * (5 * FPS)
        rc, out = self.check(self.film("held", lambda: long_take(12) + still + long_take(12)), "story")
        self.assertEqual(rc, 1, out)
        self.assertEqual((self.status("最长不动"), self.status("不动占比")), ("FAIL", "PASS"))
        self.assertIn("12.0", next(i["message"] for i in self.report["items"] if i["name"] == "最长不动"))

    def test_marking_pictures_as_interface_does_not_open_a_side_door(self):
        rc, out = self.check(self.film("slides_caption", lambda: slides("caption")), "story", ui=True, shots=4)
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("不动占比"), "FAIL")
        self.assertEqual(self.status("界面镜"), "N/A")

    def test_flash_and_loudness_are_still_judged(self):
        frames = lambda: [np.uint8(f * 0.35) for f in long_take(4)] + [np.full((H, W, 3), 245, np.uint8)] * 2 + long_take(6)  # noqa: E731
        rc, out = self.check(self.film("flash", frames), "story", "--lufs", -40)
        self.assertEqual(rc, 1, out)
        self.assertEqual((self.status("闪切"), self.status("响度")), ("FAIL", "FAIL"))

    def test_a_number_given_on_purpose_is_judged(self):
        rc, out = self.check(self.film("long", long_take), "story", "--max-median-shot", 5)
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("刀长"), "FAIL")

    def test_the_shot_table_has_to_belong_to_this_film(self):
        rc, out = self.check(self.film("long", long_take), "story", frames=200)
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("镜头表"), "FAIL")


class DeclaredBlack(Films):
    HEAD, TAIL = 5 * FPS, 40

    def video(self, sound: str = "1") -> Path:
        name = "black_" + "".join(c if c.isalnum() else "_" for c in sound)
        return self.film(name, lambda: black(self.HEAD) + long_take(12) + black(self.TAIL), sound)

    def declare(self, head=(HEAD, True), tail=(TAIL, True)) -> dict:
        return {"black": {k: {"frames": v[0], "sound": v[1]} for k, v in (("head", head), ("tail", tail)) if v}}

    def test_black_nobody_wrote_down_fails(self):
        rc, out = self.check(self.video(), "story")
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("黑帧"), "FAIL")
        self.assertIn("开头 120 帧、结尾 40 帧", out)

    def test_black_written_down_with_its_sound_passes_and_is_not_counted_as_a_held_picture(self):
        rc, out = self.check(self.video(), "story", top=self.declare())
        self.assertEqual(rc, 0, out)
        self.assertEqual((self.status("黑帧"), self.status("最长不动")), ("PASS", "PASS"))

    def test_more_black_than_written_fails(self):
        rc, out = self.check(self.video(), "story", top=self.declare(head=(self.HEAD - 10, True)))
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("黑帧"), "FAIL")
        rc, out = self.check(self.video(), "story", top=self.declare(tail=None))   # 只写了开头，结尾照旧 12 帧
        self.assertEqual(self.status("黑帧"), "FAIL", out)

    def test_sound_in_the_black_has_to_match_what_was_written(self):
        silent_head = "gt(t,5)"
        for top, sound, ok in ((self.declare(), silent_head, False),
                               (self.declare(head=(self.HEAD, False)), silent_head, True),
                               (self.declare(head=(self.HEAD, False)), "1", False)):
            with self.subTest(top=top, sound=sound):
                rc, out = self.check(self.video(sound), "story", top=top)
                self.assertEqual(self.status("黑帧"), "PASS" if ok else "FAIL", out)

    def test_a_film_that_is_mostly_black_cannot_be_written_away(self):
        video = self.film("mostly", lambda: black(10 * FPS) + long_take(6))
        rc, out = self.check(video, "story", top=self.declare(head=(10 * FPS, True), tail=None))
        self.assertEqual(rc, 1, out)
        self.assertEqual(self.status("不动占比"), "FAIL")
        video = self.film("allblack", lambda: black(6 * FPS))
        rc, out = self.check(video, "story", top=self.declare(head=(999, True), tail=(999, True)))
        self.assertEqual((rc, self.status("黑帧")), (1, "FAIL"), out)

    def test_the_other_kinds_read_it_too_and_a_bad_line_is_named(self):
        self.check(self.video(), None, top=self.declare())
        self.assertEqual(self.status("黑帧"), "PASS")
        for bad in ({"black": 120}, {"black": {"head": 120}}, {"black": {"head": {"frames": 120}}},
                    {"black": {"start": {"frames": 1, "sound": True}}}, {"black": {"head": {"frames": -1, "sound": True}}}):
            with self.subTest(bad=bad):
                rc, out = self.check(self.video(), "story", top=bad)
                self.assertNotEqual(rc, 0)
                self.assertIn("black", out)
                self.assertIn('"frames"', out)


class WhatHeIsTold(Films):
    def test_not_applicable_is_not_a_failure_in_the_delivery(self):
        video = self.film("long", long_take)
        self.check(video, "story")
        gates = self.folder / "gates"
        gates.mkdir()
        (gates / "check.txt").write_text(self.out, encoding="utf-8")
        (gates / "form_check.txt").write_text("结果：不适用（没有叠字）\n", encoding="utf-8")
        out = self.folder / "delivery.json"
        r = subprocess.run([sys.executable, str(SCRIPTS / "deliver.py"), str(video), "--film", "demo", "--label", "v01",
                            "--timeline", str(self.folder / "timeline.json"), "--gates", str(gates), "-o", str(out)],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("过 1，没过 0，未判定 0，不适用 1", r.stdout)
        data = json.loads(out.read_text())
        self.assertEqual(data["open"], [])
        self.assertIs(next(g for g in data["gates"] if g["name"] == "check")["ok"], True)

    def test_a_real_failure_in_a_story_film_is_still_told(self):
        self.check(self.film("slides_frozen", lambda: slides("frozen")), "story", shots=4)
        gates = self.folder / "gates"
        gates.mkdir()
        (gates / "check.txt").write_text(self.out, encoding="utf-8")
        self.assertIs(deliver.read_gates(gates)[0]["ok"], False)


class Recut(Films):
    """板子上重剪：没有剪辑表，只有存下来的镜头表。片种、留黑和界面镜的标记要原样跟着走，否则检查会拿错标准。"""

    def recut(self, table: dict, extra_clip: dict | None = None):
        """两镜各 4 秒、只有小光标在动的片子，前后对调。返回 (拼出来的镜头表, 检查报告)。"""
        def cursor():
            base, out = scene(3), []
            for i in range(8 * FPS):
                im = base.copy()
                x, y = 60 + i * 5 % 420, 60 + i * 3 % 200
                cv.rectangle(im, (x, y), (x + 14, y + 14), (240, 240, 246), -1)
                out.append(im)
            return out
        video, n = self.film("cursor", cursor), 4 * FPS
        folder = Path(tempfile.mkdtemp(dir=self.dir))
        (folder / "base.json").write_text(json.dumps({"fps": FPS, "size": [W, H], "frames": 2 * n, **table, "shots": [
            {"id": "a", "start": 0, "end": n, "ui": True}, {"id": "b", "start": n, "end": 2 * n}]}), encoding="utf-8")
        clips = [{"id": "b", "src": str(video), "in": n, "out": 2 * n, "from": "v01"},
                 {"id": "a", "src": str(video), "in": 0, "out": n, "from": "v01"}]
        if extra_clip:
            clips.append({"id": "c", "src": str(video), "in": 0, "out": n, **extra_clip})
        (folder / "edl.json").write_text(json.dumps({
            "fps": FPS, "size": [W, H], "audio": {"music": None, "keep_clip_audio": True}, "color_match": {"on": True},
            "base": {"version": "v01", "video": str(video), "timeline": str(folder / "base.json")}, "clips": clips}), encoding="utf-8")
        r = subprocess.run([sys.executable, str(SCRIPTS / "splice.py"), "--edl", str(folder / "edl.json"), "--out", str(folder / "o.mp4"),
                            "--timeline-out", str(folder / "tl.json"), "--report", str(folder / "splice.json")],
                           capture_output=True, text=True, timeout=300)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        subprocess.run([sys.executable, str(CHECK), str(folder / "o.mp4"), "--timeline", str(folder / "tl.json"), "--fps", str(FPS),
                        "--size", f"{W}x{H}", "--report", str(folder / "report.json")], capture_output=True, text=True, timeout=300)
        self.report = json.loads((folder / "report.json").read_text())
        return json.loads((folder / "tl.json").read_text()), self.report

    def test_every_kind_is_kept_as_written(self):
        black_ = {"head": {"frames": 30, "sound": True}}
        for kind in (*check.PRESETS, "a kind added later"):
            self.assertEqual(splice._film_of({"kind": kind, "black": black_, "fps": 24, "shots": []}), {"kind": kind, "black": black_})
        self.assertEqual(splice._film_of({"fps": 24, "shots": []}), {})
        for kind in check.PRESETS:
            with self.subTest(kind=kind):
                tl, report = self.recut({"kind": kind})
                self.assertEqual((tl["kind"], report["film_kind"]), (kind, kind))

    def test_an_interface_film_is_measured_as_one_after_a_recut(self):
        # b 没标界面镜，a 标了，另一版拿来的 c 由拼接单标：各镜照原来的量法。
        tl, report = self.recut({"kind": "ui"}, {"from": "v00", "ui": True})
        self.assertEqual([(s["id"], s.get("ui")) for s in tl["shots"]], [("b", None), ("a", True), ("c", True)])
        self.assertEqual([(s["id"], s["metric"]) for s in report["shots"]], [("b", "old"), ("a", "ui"), ("c", "ui")])
        self.assertEqual(self.status("界面镜"), "PASS")

    def test_a_film_that_never_wrote_a_kind_gets_nothing_added(self):
        # 底版的 a 带着 ui 标记也不抄：没写片种的片子，拼出来的表和原来逐项一样。
        tl, report = self.recut({})
        self.assertEqual(set(tl), {"fps", "size", "frames", "duration", "output", "edl", "shots"})
        self.assertFalse([s for s in tl["shots"] if "ui" in s])
        self.assertEqual(report["film_kind"], "promo")


if __name__ == "__main__":
    unittest.main()
