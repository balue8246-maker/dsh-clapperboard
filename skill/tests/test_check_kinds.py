"""check.py 片子种类（promo/ui）、界面镜头量法、逐镜报告、源校验、大小默认值的验收。

用测试自己生成的小片（640x360、24fps、带一条静音 AAC 音轨），不依赖外部素材。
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
from _media import FFMPEG  # noqa: E402

CHECK = SCRIPTS / "check.py"
W, H, FPS = 640, 360, 24


def write_video(path: Path, frames: list[np.ndarray], fps: float = FPS) -> None:
    h, w = frames[0].shape[:2]
    raw = b"".join(np.ascontiguousarray(f, dtype=np.uint8).tobytes() for f in frames)
    cmd = [
        FFMPEG, "-v", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-framerate", f"{fps:g}", "-i", "pipe:0",
        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
        "-map", "0:v:0", "-map", "1:a:0", "-shortest",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,setsar=1,"
               "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "64k",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-movflags", "+faststart", str(path),
    ]
    r = subprocess.run(cmd, input=raw, capture_output=True, timeout=180)
    if r.returncode:
        raise RuntimeError(f"造测试视频失败：{r.stderr.decode(errors='replace')[:400]}")


def ui_base(w: int = W, h: int = H) -> np.ndarray:
    """一张静止的深色界面图（侧栏、卡片、工具条）。"""
    img = np.full((h, w, 3), 22, np.uint8)
    cv.rectangle(img, (0, 0), (w // 5, h - 1), (32, 34, 40), -1)
    cv.rectangle(img, (w // 4, 48), (w - 36, h - 48), (40, 43, 52), -1)
    cv.rectangle(img, (w // 4 + 24, 72), (w - 60, 92), (74, 78, 92), -1)
    cv.rectangle(img, (w // 4 + 24, h - 96), (w - 120, h - 72), (58, 62, 74), -1)
    return img


def char_text_frames(n: int = 72, text: str = "CLAPPERBOARD") -> list[np.ndarray]:
    """静止界面上逐字出现一行字：每 5 帧多一个字符。"""
    base = ui_base()
    step = max(1, (n - 6) // len(text))
    out = []
    for i in range(n):
        im = base.copy()
        k = min(len(text), 1 + i // step)
        cv.putText(im, text[:k], (W // 4 + 30, 200), cv.FONT_HERSHEY_SIMPLEX, 1.05, (235, 235, 240), 2, cv.LINE_AA)
        out.append(im)
    return out


def static_ui_frames(n: int) -> list[np.ndarray]:
    base = ui_base()
    return [base.copy() for _ in range(n)]


def moving_cursor_frames(n: int) -> list[np.ndarray]:
    """界面里只有一个小光标在动（局部变化）。"""
    base = ui_base()
    out = []
    for i in range(n):
        im = base.copy()
        x = 150 + int((i * 5) % 260)
        y = 140 + int((i * 3) % 120)
        cv.rectangle(im, (x, y), (x + 16, y + 16), (240, 240, 246), -1)
        out.append(im)
    return out


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")


def make_project(folder: Path, video: Path, shots: list[dict], kind: str | None = None) -> tuple[Path, Path]:
    """按 assemble.py 的格式写 cut.json + timeline.json（timeline.cut 指向 cut.json）。"""
    folder.mkdir(parents=True, exist_ok=True)
    cut_shots, tl_shots, k = [], [], 0
    for s in shots:
        frames = int(s["frames"])
        src = str(s.get("src", video.resolve()))
        cs = {"id": s["id"], "src": src, "kind": s.get("kind", "code"), "in": s.get("in", 0),
              "frames": frames, "motion": s.get("motion", "info")}
        if s.get("ui"):
            cs["ui"] = True
        cut_shots.append(cs)
        tl_shots.append({"id": s["id"], "kind": cs["kind"], "form": None, "motion": cs["motion"],
                         "src": src, "start": k, "end": k + frames, "frames": frames,
                         "start_s": round(k / FPS, 4), "end_s": round((k + frames) / FPS, 4)})
        k += frames
    cut = {"version": "v01", "fps": FPS, "size": [W, H]}
    if kind is not None:
        cut["kind"] = kind
    cut["shots"] = cut_shots
    cut_path = folder / "cut.json"
    write_json(cut_path, cut)
    tl = {"fps": FPS, "size": [W, H], "frames": k, "duration": round(k / FPS, 4),
          "output": str(video), "cut": str(cut_path), "shots": tl_shots}
    tl_path = folder / "timeline.json"
    write_json(tl_path, tl)
    return cut_path, tl_path


def run_check(args: list) -> tuple[int, str, str]:
    r = subprocess.run([sys.executable, str(CHECK), *map(str, args)],
                       capture_output=True, text=True, timeout=180)
    return r.returncode, r.stdout, r.stderr


class CheckKindsTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def base_args(self, video: Path, timeline: Path, *extra):
        return [video, "--timeline", timeline, "--fps", FPS, "--size", f"{W}x{H}", *extra]

    def test_char_by_char_text_is_still_in_promo_and_moving_in_ui(self):
        video = self.dir / "char_text.mp4"
        write_video(video, char_text_frames(72))
        # 快剪口径（不写 kind）
        _, tl = make_project(self.dir / "promo", video, [{"id": "s01", "frames": 72, "kind": "code"}])
        rep = self.dir / "promo_report.json"
        rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
        self.assertNotEqual(rc, 0, out + err)
        self.assertIn("FAIL  最长不动", out)
        self.assertIn("FAIL  不动占比", out)
        rj = json.loads(rep.read_text(encoding="utf-8"))
        s = rj["shots"][0]
        self.assertEqual(s["metric"], "old")
        self.assertGreater(s["still_share"], 0.8)
        self.assertEqual(s["verdict"], "FAIL")
        # 界面产品片口径（kind=ui + 这一镜 ui=true）
        _, tl2 = make_project(self.dir / "ui", video,
                              [{"id": "s01", "frames": 72, "kind": "code", "ui": True}], kind="ui")
        rep2 = self.dir / "ui_report.json"
        rc2, out2, err2 = run_check(self.base_args(video, tl2, "--report", rep2))
        self.assertEqual(rc2, 0, out2 + err2)
        self.assertIn("PASS  最长不动", out2)
        self.assertIn("PASS  不动占比", out2)
        rj2 = json.loads(rep2.read_text(encoding="utf-8"))
        self.assertEqual(rj2["film_kind"], "ui")
        s2 = rj2["shots"][0]
        self.assertEqual(s2["metric"], "ui")
        self.assertLess(s2["still_share"], 0.3)
        self.assertLess(s2["longest_still_s"], 1.5)
        self.assertEqual(s2["verdict"], "PASS")

    def test_static_ui_six_seconds_fails_both(self):
        video = self.dir / "static.mp4"
        write_video(video, static_ui_frames(144))
        for name, kind, ui in (("promo", None, False), ("ui", "ui", True)):
            _, tl = make_project(self.dir / name, video,
                                 [{"id": "s01", "frames": 144, "kind": "code", "ui": ui}], kind=kind)
            rep = self.dir / f"{name}_report.json"
            rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
            self.assertNotEqual(rc, 0, out + err)
            self.assertIn("FAIL  最长不动", out)
            self.assertIn("FAIL  不动占比", out)
            rj = json.loads(rep.read_text(encoding="utf-8"))
            s = rj["shots"][0]
            self.assertGreater(s["still_share"], 0.9)
            self.assertGreater(s["longest_still_s"], 5.0)
            self.assertEqual(s["verdict"], "FAIL")
            if kind == "ui":
                self.assertIn("FAIL  界面镜", out)
                self.assertIn("界面", " ".join(s["reasons"]))

    def test_per_shot_report_points_to_tampered_shot(self):
        video = self.dir / "shots.mp4"
        frames = moving_cursor_frames(36) + static_ui_frames(72) + moving_cursor_frames(108)
        write_video(video, frames)
        _, tl = make_project(self.dir / "proj", video, [
            {"id": "s01", "frames": 36, "kind": "code", "ui": True},
            {"id": "s02", "frames": 72, "kind": "code", "ui": True},
            {"id": "s03", "frames": 108, "kind": "code", "ui": True},
        ], kind="ui")
        rep = self.dir / "shots_report.json"
        rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
        self.assertNotEqual(rc, 0, out + err)
        rj = json.loads(rep.read_text(encoding="utf-8"))
        verdicts = {s["id"]: s["verdict"] for s in rj["shots"]}
        self.assertEqual(verdicts, {"s01": "PASS", "s02": "FAIL", "s03": "PASS"})
        bad = [s for s in rj["shots"] if s["verdict"] == "FAIL"]
        self.assertEqual([s["id"] for s in bad], ["s02"])
        self.assertTrue(bad[0]["reasons"])
        # 控制台逐镜表也要指出这一镜
        lines = [ln for ln in out.splitlines() if ln.strip().startswith(("s01", "s02", "s03"))]
        self.assertEqual(len(lines), 3, out)
        self.assertIn("不过", next(ln for ln in lines if ln.strip().startswith("s02")))
        self.assertIn("过", next(ln for ln in lines if ln.strip().startswith("s01")))

    def test_cut_with_too_few_source_frames_rejected(self):
        video = self.dir / "short.mp4"
        write_video(video, moving_cursor_frames(36))
        seq = self.dir / "frames_only12"
        seq.mkdir()
        base = ui_base()
        for i in range(12):
            cv.imwrite(str(seq / f"f{i:04d}.png"), base)
        missing = self.dir / "no_such_source.mp4"
        _, tl = make_project(self.dir / "srcproj", video, [
            {"id": "s01", "frames": 24, "kind": "code", "src": str(seq)},
            {"id": "s02", "frames": 12, "kind": "gen-video", "src": str(missing)},
        ])
        rep = self.dir / "src_report.json"
        rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
        self.assertNotEqual(rc, 0, out + err)
        self.assertIn("FAIL  源文件", out)
        self.assertIn("s01", out)
        self.assertIn("s02", out)
        self.assertTrue(any(w in out for w in ("不够", "帧数")), out)
        self.assertIn("不存在", out)
        rj = json.loads(rep.read_text(encoding="utf-8"))
        errs = " ".join(str(e) for e in rj["source_errors"])
        self.assertIn("s01", errs)
        self.assertIn("s02", errs)

    def test_help_reports_max_mb_default_and_size_gives_bitrate(self):
        rc, out, err = run_check(["--help"])
        self.assertEqual(rc, 0, out + err)
        self.assertIn("--max-mb", out)
        self.assertIn("默认 200", out)
        rng = np.random.default_rng(7)
        frames = [rng.integers(0, 256, (H, W, 3), dtype=np.uint8) for _ in range(48)]
        video = self.dir / "big.mp4"
        write_video(video, frames)
        size_mb = video.stat().st_size / 1e6
        self.assertGreater(size_mb, 0.2)
        _, tl = make_project(self.dir / "sizeproj", video, [{"id": "s01", "frames": 48, "kind": "code"}])
        rc2, out2, err2 = run_check(self.base_args(video, tl, "--max-mb", 0.1))
        self.assertNotEqual(rc2, 0, out2 + err2)
        self.assertIn("FAIL  大小", out2)
        self.assertIn("压到", out2)
        self.assertIn("kbps", out2)

    def test_kind_defaults_to_promo_and_unknown_kind_reports_choices(self):
        video = self.dir / "def.mp4"
        write_video(video, moving_cursor_frames(36))
        cuts = {}
        for name, kind in (("nokind", None), ("promo", "promo")):
            cp, tl = make_project(self.dir / name, video,
                                  [{"id": "s01", "frames": 36, "kind": "code"}], kind=kind)
            cuts[name] = (cp, tl)
        reps = {}
        outs = {}
        for name, (_, tl) in cuts.items():
            rep = self.dir / f"{name}_report.json"
            rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
            outs[name] = out
            reps[name] = json.loads(rep.read_text(encoding="utf-8"))
            self.assertIn(rc, (0, 1), out + err)
        self.assertEqual(reps["nokind"]["film_kind"], "promo")
        self.assertEqual(reps["promo"]["film_kind"], "promo")
        self.assertEqual(outs["nokind"], outs["promo"])
        cp_bad, tl_bad = make_project(self.dir / "badkind", video,
                                      [{"id": "s01", "frames": 36, "kind": "code"}], kind="bogus")
        rc3, out3, err3 = run_check(self.base_args(video, tl_bad, "--report", self.dir / "bad.json"))
        self.assertNotEqual(rc3, 0)
        msg = out3 + err3
        self.assertIn("bogus", msg)
        self.assertIn("promo", msg)
        self.assertIn("ui", msg)

    def test_ui_static_six_seconds_still_fails_when_tail_off_by_one_or_two(self):
        """压片后成片和镜头表尾差一两帧：表按容差照用，静止六秒的界面片仍 FAIL（不能丢表放过）。"""
        still = self.dir / "ui_still.png"
        cv.imwrite(str(still), ui_base())
        for packets in (143, 146):  # 镜头表尾 144：成片少 1 帧 / 多 2 帧
            with self.subTest(packets=packets):
                video = self.dir / f"static_{packets}.mp4"
                write_video(video, static_ui_frames(packets))
                _, tl = make_project(self.dir / f"off_{packets}", video,
                                     [{"id": "s01", "frames": 144, "kind": "code", "ui": True, "src": str(still)}],
                                     kind="ui")
                rep = self.dir / f"off_{packets}.json"
                rc, out, err = run_check(self.base_args(video, tl, "--report", rep))
                self.assertEqual(rc, 1, out + err)
                self.assertIn("FAIL  最长不动", out)
                self.assertIn("FAIL  界面镜", out)
                self.assertNotIn("FAIL  镜头表", out)
                rj = json.loads(rep.read_text(encoding="utf-8"))
                self.assertEqual([(s["id"], s["verdict"]) for s in rj["shots"]], [("s01", "FAIL")])
                self.assertGreater(rj["shots"][0]["longest_still_s"], 5.0)

    def test_ui_film_without_usable_timeline_fails_and_says_where(self):
        """界面片找不到能用的镜头表（别的版本 / 没有）：报 FAIL 并写清差在哪；快剪片照旧只是不判刀长。"""
        still = self.dir / "ui_still.png"
        cv.imwrite(str(still), ui_base())
        video = self.dir / "static.mp4"
        write_video(video, static_ui_frames(144))
        # 镜头表是别的版本：表尾 200 帧，成片 144 帧
        cut, tl = make_project(self.dir / "other", video,
                               [{"id": "s01", "frames": 200, "kind": "code", "ui": True, "src": str(still)}],
                               kind="ui")
        rc, out, err = run_check(self.base_args(video, tl))
        self.assertEqual(rc, 1, out + err)
        line = next((ln for ln in out.splitlines() if ln.startswith("FAIL  镜头表")), "")
        self.assertIn("200", line, out)
        self.assertIn("144", line, out)
        self.assertIn("差 56 帧", line, out)
        self.assertNotIn("PASS  最长不动", out)
        self.assertNotIn("PASS  不动占比", out)
        # 没有镜头表，只给 --cut（kind=ui）
        rc2, out2, err2 = run_check([video, "--timeline", self.dir / "nope" / "timeline.json", "--cut", cut,
                                     "--fps", FPS, "--size", f"{W}x{H}"])
        self.assertEqual(rc2, 1, out2 + err2)
        line2 = next((ln for ln in out2.splitlines() if ln.startswith("FAIL  镜头表")), "")
        self.assertIn("没找到镜头表", line2, out2)
        # 快剪片（不写 kind）同样对不上：不因镜头表 FAIL，刀长照旧 INFO
        _, tl3 = make_project(self.dir / "promo_other", video,
                              [{"id": "s01", "frames": 200, "kind": "code", "src": str(still)}])
        rc3, out3, err3 = run_check(self.base_args(video, tl3))
        self.assertNotIn("镜头表", "\n".join(ln for ln in out3.splitlines() if ln.startswith("FAIL")), out3)
        self.assertIn("INFO  刀长", out3)


if __name__ == "__main__":
    unittest.main()
