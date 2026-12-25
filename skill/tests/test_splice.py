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
import splice  # noqa: E402
from _media import FFMPEG, astream, packet_times, probe, vstream  # noqa: E402


def write_video(path: Path, frames: list[np.ndarray], fps: float = 24) -> None:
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


def solid_frames(colors: list[tuple[int, int, int]], w: int = 64, h: int = 36) -> list[np.ndarray]:
    out = []
    for c in colors:
        img = np.zeros((h, w, 3), dtype=np.uint8)
        img[..., :] = c
        out.append(img)
    return out


def read_frames(path: Path) -> list[np.ndarray]:
    info = probe(path)
    vs = vstream(info)
    w, h = int(vs["width"]), int(vs["height"])
    r = subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True, timeout=120,
    )
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace")[:300])
    arr = np.frombuffer(r.stdout, dtype=np.uint8)
    n = arr.size // (w * h * 3)
    return [arr[i * w * h * 3:(i + 1) * w * h * 3].reshape(h, w, 3).copy() for i in range(n)]


def pattern_frame(w: int, h: int, seed: int, base=(165, 130, 100), amp: float = 42.0) -> np.ndarray:
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    x = xs / max(w - 1, 1) * 2.0 - 1.0
    y = ys / max(h - 1, 1) * 2.0 - 1.0
    ph = seed * 0.73
    v = np.sin(3.0 * x + ph) * np.cos(2.0 * y - ph * 0.5)
    r = base[0] + amp * v + 12.0 * np.sin(5.0 * x + ph)
    g = base[1] + amp * 0.7 * np.cos(3.0 * y + ph * 0.4)
    b = base[2] + amp * 0.8 * np.cos(2.0 * x + 3.0 * y + ph)
    img = np.stack([r, g, b], axis=-1)
    return np.clip(np.rint(img), 0, 255).astype(np.uint8)


def shift_frames(frames: list[np.ndarray]) -> list[np.ndarray]:
    """故意调暗调偏，模拟 v27b 换进来的镜头。"""
    out = []
    for fr in frames:
        f = fr.astype(np.float32) * np.array([0.42, 0.52, 0.68], np.float32) + np.array([-4, 8, 22], np.float32)
        out.append(np.clip(np.rint(f), 0, 255).astype(np.uint8))
    return out


def lab_stats(frames: list[np.ndarray]) -> dict:
    n = 0
    s = np.zeros(3, np.float64)
    ss = np.zeros(3, np.float64)
    for fr in frames:
        f = fr.astype(np.float32) / 255.0
        lab = cv.cvtColor(f, cv.COLOR_RGB2Lab).reshape(-1, 3).astype(np.float64)
        s += lab.sum(0)
        ss += (lab * lab).sum(0)
        n += lab.shape[0]
    mu = s / n
    sd = np.sqrt(np.maximum(ss / n - mu * mu, 0))
    return {"mean": mu, "std": sd}


class SpliceTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def write_json(self, path: Path, data: dict) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    def run_splice(self, args: list[str]):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            try:
                rc = splice.main(args)
            except SystemExit as e:
                rc = e.code if isinstance(e.code, int) else 1
        return rc, out.getvalue(), err.getvalue()

    def base_edl(self, clips: list[dict], **kw) -> dict:
        edl = {
            "fps": 24,
            "size": [64, 36],
            "audio": {"music": None, "keep_clip_audio": False},
            "color_match": {"on": False},
            "clips": clips,
        }
        edl.update(kw)
        return edl

    def make_base(self, video: Path, shots: list[dict], version: str = "v28", name: str = "base_timeline.json") -> dict:
        tl = self.dir / name
        self.write_json(tl, {"fps": 24, "size": [64, 36], "shots": shots})
        return {"version": version, "video": str(video), "timeline": str(tl)}

    def probe_output(self, path: Path):
        info = probe(path)
        vs = vstream(info)
        self.assertIsNotNone(vs)
        return info, vs

    # ------------------------------------------------------------ 顺序/帧数/hold

    def test_burned_progress_reordered_fails_before_render(self):
        frames = solid_frames([(11, 11, 13)] * 3, 1920, 1080)
        for i, f in enumerate(frames):
            f[1058:1062, 48:1872] = [40, 42, 48]
            f[1058:1062, 48:48 + 608 * (i + 1)] = [65, 118, 230]
        video = self.dir / 'ui.mp4'
        write_video(video, frames)
        edl = self.dir / 'edl.json'
        self.write_json(edl, self.base_edl([
            {'id': 'b', 'src': str(video), 'in': 1, 'out': 3, 'from': 'v1'},
            {'id': 'a', 'src': str(video), 'in': 0, 'out': 1, 'from': 'v1'},
        ], size=[1920, 1080]))
        out, tl = self.dir / 'new.mp4', self.dir / 'new.json'
        rc, _, err = self.run_splice(['--edl', str(edl), '--out', str(out), '--timeline-out', str(tl)])
        self.assertNotEqual(rc, 0)
        self.assertIn('全片进度线', err)
        self.assertFalse(out.exists() or tl.exists())

    def test_exact_frame_count_and_order_with_hold(self):
        src_a = self.dir / "a.mp4"
        src_b = self.dir / "b.mp4"
        colors_a = [(20 + 22 * i, 40, 60) for i in range(10)]
        colors_b = [(30, 20 + 22 * i, 80) for i in range(10)]
        write_video(src_a, solid_frames(colors_a))
        write_video(src_b, solid_frames(colors_b))
        edl = self.base_edl([
            {"id": "s1", "src": str(src_a), "in": 4, "out": 7, "from": "v2", "hold": 2, "caption": "第一镜的话"},
            {"id": "s2", "src": str(src_b), "in": 2, "out": 5, "from": "v1"},
        ])
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, edl)
        out = self.dir / "out.mp4"
        tl = self.dir / "timeline.json"
        rep = self.dir / "report.json"
        rc, stdout, stderr = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, stderr)
        self.assertEqual(stderr, "")
        self.assertTrue(out.is_file() and tl.is_file() and rep.is_file())

        frames = read_frames(out)
        self.assertEqual(len(frames), 8)
        self.assertEqual(len(packet_times(out)), 8)
        expected_colors = colors_a[4:7] + [colors_a[6]] * 2 + colors_b[2:5]
        for fr, expect in zip(frames, expected_colors):
            mean = fr.reshape(-1, 3).mean(0)
            self.assertLess(float(np.abs(mean - np.array(expect)).max()), 6.0)

        timeline = json.loads(tl.read_text(encoding="utf-8"))
        self.assertEqual(timeline["frames"], 8)
        self.assertEqual([s["id"] for s in timeline["shots"]], ["s1", "s2"])
        self.assertEqual([(s["start"], s["end"]) for s in timeline["shots"]], [(0, 5), (5, 8)])
        self.assertEqual([s["from"] for s in timeline["shots"]], ["v2", "v1"])
        self.assertEqual(timeline["shots"][0]["caption"], "第一镜的话")
        self.assertNotIn("caption", timeline["shots"][1])
        self.assertEqual(timeline["shots"][0]["hold"], 2)

        report = json.loads(rep.read_text(encoding="utf-8"))
        self.assertEqual(report["frames"], 8)
        self.assertEqual([c["frames"] for c in report["clips"]], [5, 3])
        self.assertTrue(report["ok"])
        self.assertEqual(len(report["junctions"]), 1)

    def test_speed_resampling_and_caption_from_timeline(self):
        src = self.dir / "a.mp4"
        colors = [(15 + 25 * i, 50, 70) for i in range(8)]
        write_video(src, solid_frames(colors))
        src_tl = self.dir / "tl_v10.json"
        self.write_json(src_tl, {"frames": 8, "shots": [{"id": "x", "start": 0, "end": 8, "caption": "源时间线的字"}]})
        edl = self.base_edl([
            {"id": "x", "src": str(src), "in": 0, "out": 6, "from": "v10", "speed": 2},
        ], timelines={"v10": str(src_tl)})
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, edl)
        out, tl = self.dir / "out.mp4", self.dir / "timeline.json"
        rc, _, err = self.run_splice(["--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl)])
        self.assertEqual(rc, 0, err)
        frames = read_frames(out)
        self.assertEqual(len(frames), 3)  # ceil(6 / 2)
        expected = [colors[0], colors[2], colors[4]]
        for fr, exp in zip(frames, expected):
            self.assertLess(float(np.abs(fr.reshape(-1, 3).mean(0) - np.array(exp)).max()), 6.0)
        timeline = json.loads(tl.read_text(encoding="utf-8"))
        self.assertEqual(timeline["shots"][0]["caption"], "源时间线的字")

    # ------------------------------------------------------------ 失败：整体失败不留输出

    def test_out_of_range_fails_wholly_without_outputs(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(30, 60, 90)] * 6))
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "ok", "src": str(src), "in": 0, "out": 3, "from": "v1"},
            {"id": "bad", "src": str(src), "in": 2, "out": 9, "from": "v1"},
        ]))
        outdir = self.dir / "outdir"
        out, tl, rep = outdir / "o.mp4", outdir / "t.json", outdir / "r.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 1)
        self.assertIn("错误：", err)
        self.assertIn("第 2 镜", err)
        self.assertIn("bad", err)
        self.assertIn("帧越界", err)
        self.assertFalse(out.exists())
        self.assertFalse(tl.exists())
        self.assertFalse(rep.exists())
        self.assertFalse(outdir.exists())
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["a.mp4", "edl.json"])

    def test_missing_file_fails_wholly_without_outputs(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(30, 60, 90)] * 4))
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "ok", "src": str(src), "in": 0, "out": 2, "from": "v1"},
            {"id": "missing", "src": str(self.dir / "nope.mp4"), "in": 0, "out": 2, "from": "v2"},
        ]))
        out = self.dir / "out.mp4"
        tl = self.dir / "timeline.json"
        rep = self.dir / "report.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 1)
        self.assertIn("第 2 镜", err)
        self.assertIn("missing", err)
        self.assertIn("文件不存在", err)
        self.assertFalse(out.exists())
        self.assertFalse(tl.exists())
        self.assertFalse(rep.exists())
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["a.mp4", "edl.json"])

    # ------------------------------------------------------------ dry-run

    def test_dry_run_writes_nothing(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(40, 70, 100)] * 6))
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "a", "src": str(src), "in": 1, "out": 4, "from": "v1", "hold": 2},
        ]))
        outdir = self.dir / "newdir"
        out, tl, rep = outdir / "o.mp4", outdir / "t.json", outdir / "r.json"
        rc, stdout, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl),
            "--report", str(rep), "--dry-run",
        ])
        self.assertEqual(rc, 0, err)
        self.assertIn("dry-run", stdout)
        self.assertIn("5 帧", stdout)
        self.assertFalse(out.exists())
        self.assertFalse(tl.exists())
        self.assertFalse(rep.exists())
        self.assertFalse(outdir.exists())

    # ------------------------------------------------------------ 色调对齐

    def test_color_match_base_same_id_and_base_clip_frames_unchanged(self):
        base_frames = [pattern_frame(64, 36, i, base=(165, 132, 102)) for i in range(24)]
        raw_frames = [pattern_frame(64, 36, i + 70, base=(160, 128, 100)) for i in range(8)]
        dark_frames = shift_frames([pattern_frame(64, 36, i + 3, base=(165, 132, 102)) for i in range(12)])
        base_video = self.dir / "base.mp4"
        src_raw = self.dir / "v28_raw.mp4"
        src_dark = self.dir / "v27b_dark.mp4"
        write_video(base_video, base_frames)
        write_video(src_raw, raw_frames)
        write_video(src_dark, dark_frames)
        base_cfg = self.make_base(base_video, [
            {"id": "g1", "start": 0, "end": 8},
            {"id": "g2", "start": 8, "end": 24},
        ])
        clips = [
            {"id": "g1", "src": str(src_raw), "in": 0, "out": 8, "from": "v28"},
            {"id": "g2", "src": str(src_dark), "in": 0, "out": 12, "from": "v27b"},
        ]
        edl_on = self.base_edl(clips, base=base_cfg, color_match={"on": True})
        edl_off = self.base_edl(clips, base=base_cfg, color_match={"on": False})
        edl_on_path = self.dir / "edl_on.json"
        edl_off_path = self.dir / "edl_off.json"
        self.write_json(edl_on_path, edl_on)
        self.write_json(edl_off_path, edl_off)
        out_on, out_off = self.dir / "on.mp4", self.dir / "off.mp4"
        tl, rep = self.dir / "timeline.json", self.dir / "report.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_on_path), "--out", str(out_on), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        rc, _, err = self.run_splice([
            "--edl", str(edl_off_path), "--out", str(out_off),
            "--timeline-out", str(self.dir / "tl_off.json"),
        ])
        self.assertEqual(rc, 0, err)

        report = json.loads(rep.read_text(encoding="utf-8"))
        cm = {c["id"]: c["color_match"] for c in report["clips"]}
        self.assertFalse(cm["g1"]["applied"])
        self.assertEqual(cm["g1"]["reason"], "base_version")
        self.assertTrue(cm["g2"]["applied"])
        self.assertEqual(cm["g2"]["reason"], "base_shot")
        self.assertEqual(cm["g2"]["reference_kind"], "base_shot")
        self.assertEqual(cm["g2"]["reference"]["start"], 8)
        self.assertEqual(cm["g2"]["reference"]["end"], 20)  # 取底版该镜开头同帧数

        # 参考统计来自底版成片里同号镜头的前 12 帧
        base_decoded = read_frames(base_video)
        ref_stats = lab_stats(base_decoded[8:20])
        self.assertLess(float(np.abs(np.array(cm["g2"]["reference_stats"]["mean"]) - ref_stats["mean"]).max()), 0.05)
        self.assertLess(float(np.abs(np.array(cm["g2"]["reference_stats"]["std"]) - ref_stats["std"]).max()), 0.05)

        # 换进来的片段对齐后 Lab 均值/方差落在底版参考附近
        frames_on, frames_off = read_frames(out_on), read_frames(out_off)
        self.assertEqual(len(frames_on), 20)
        after_stats = lab_stats(frames_on[8:])
        before_stats = lab_stats(dark_frames)
        self.assertGreater(abs(float(before_stats["mean"][0] - ref_stats["mean"][0])), 8.0)
        self.assertLess(float(np.abs(after_stats["mean"] - ref_stats["mean"]).max()), 2.5)
        self.assertLess(float(np.abs(after_stats["std"] - ref_stats["std"]).max()), 2.5)

        # 底版片段逐帧不变
        for k in range(8):
            self.assertTrue(np.array_equal(frames_on[k], frames_off[k]), f"底版片段第 {k} 帧变了")

        # 接点报告写了底版同位置原来的差
        j = report["junctions"][0]
        self.assertTrue(j["involves_replaced"])
        self.assertIsNotNone(j["base_original"])
        self.assertIn("L_diff", j["base_original"])

    def test_a_shot_he_split_before_can_be_cut_again(self):
        base = self.dir / "base.mp4"
        write_video(base, solid_frames([(200, 60, 60)] * 6 + [(60, 200, 60)] * 6 + [(200, 60, 60)] * 6))
        take = self.dir / "take.mp4"
        write_video(take, solid_frames([(150, 90, 60)] * 6))
        spec = self.make_base(base, [{"id": "a", "start": 0, "end": 6}, {"id": "b", "start": 6, "end": 12}, {"id": "a", "start": 12, "end": 18}])
        edl = self.base_edl([
            {"id": "a", "src": str(base), "in": 0, "out": 6, "from": "v28"},
            {"id": "a", "src": str(take), "in": 0, "out": 6, "from": "v29"},
            {"id": "b", "src": str(base), "in": 6, "out": 12, "from": "v28"},
        ], base=spec)
        path = self.dir / "edl.json"
        self.write_json(path, edl)
        out = self.dir / "out.mp4"
        rc, _, err = self.run_splice(["--edl", str(path), "--out", str(out), "--timeline-out", str(self.dir / "t.json")])
        self.assertEqual(rc, 0, err)
        self.assertEqual([(s["id"], s["end"] - s["start"]) for s in json.loads((self.dir / "t.json").read_text("utf-8"))["shots"]], [("a", 6), ("a", 6), ("b", 6)])

    def test_color_match_reference_from_match(self):
        base_video = self.dir / "base.mp4"
        write_video(base_video, [pattern_frame(64, 36, i, base=(120, 120, 120)) for i in range(8)])
        base_cfg = self.make_base(base_video, [{"id": "unrelated", "start": 0, "end": 8}])
        match_frames = [pattern_frame(64, 36, i, base=(196, 108, 70)) for i in range(16)]
        match_video = self.dir / "match.mp4"
        write_video(match_video, match_frames)
        dark_frames = shift_frames([pattern_frame(64, 36, i + 10, base=(150, 130, 100)) for i in range(10)])
        src_dark = self.dir / "v27b_match.mp4"
        write_video(src_dark, dark_frames)
        clips = [{
            "id": "x", "src": str(src_dark), "in": 0, "out": 10, "from": "v27b",
            "match": {"src": str(match_video), "in": 2, "out": 14},
        }]
        edl_path = self.dir / "edl_match.json"
        self.write_json(edl_path, self.base_edl(clips, base=base_cfg, color_match={"on": True}))
        out, tl, rep = self.dir / "match_out.mp4", self.dir / "tl_match.json", self.dir / "rep_match.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        report = json.loads(rep.read_text(encoding="utf-8"))
        cm = report["clips"][0]["color_match"]
        self.assertTrue(cm["applied"])
        self.assertEqual(cm["reason"], "match")
        self.assertEqual(cm["reference_kind"], "match")
        self.assertEqual(cm["reference"]["in"], 2)
        self.assertEqual(cm["reference"]["out"], 14)
        ref_stats = lab_stats(read_frames(match_video)[2:14])
        self.assertLess(float(np.abs(np.array(cm["reference_stats"]["mean"]) - ref_stats["mean"]).max()), 0.05)
        after_stats = lab_stats(read_frames(out))
        self.assertLess(float(np.abs(after_stats["mean"] - ref_stats["mean"]).max()), 2.5)
        before_stats = lab_stats(dark_frames)
        self.assertGreater(abs(float(before_stats["mean"][0] - ref_stats["mean"][0])), 8.0)

    def test_color_match_reference_from_adjacent_base_clips_merged(self):
        base_video = self.dir / "base.mp4"
        write_video(base_video, [pattern_frame(64, 36, i, base=(100, 110, 120)) for i in range(8)])
        base_cfg = self.make_base(base_video, [{"id": "unrelated", "start": 0, "end": 8}])
        prev_frames = [pattern_frame(64, 36, i, base=(190, 150, 110)) for i in range(8)]
        next_frames = [pattern_frame(64, 36, i + 20, base=(90, 120, 170)) for i in range(6)]
        prev_video, next_video = self.dir / "prev.mp4", self.dir / "next.mp4"
        write_video(prev_video, prev_frames)
        write_video(next_video, next_frames)
        dark1 = shift_frames([pattern_frame(64, 36, i + 5, base=(150, 130, 100)) for i in range(10)])
        dark2 = shift_frames([pattern_frame(64, 36, i + 8, base=(140, 120, 90)) for i in range(8)])
        src_dark1, src_dark2 = self.dir / "new1.mp4", self.dir / "new2.mp4"
        write_video(src_dark1, dark1)
        write_video(src_dark2, dark2)
        clips = [
            {"id": "p", "src": str(prev_video), "in": 0, "out": 8, "from": "v28"},
            {"id": "new1", "src": str(src_dark1), "in": 0, "out": 10, "from": "v27b"},
            {"id": "n", "src": str(next_video), "in": 0, "out": 6, "from": "v28"},
            {"id": "new2", "src": str(src_dark2), "in": 0, "out": 8, "from": "v27b"},
        ]
        edl_path = self.dir / "edl_neighbors.json"
        self.write_json(edl_path, self.base_edl(clips, base=base_cfg, color_match={"on": True}))
        out, tl, rep = self.dir / "nb_out.mp4", self.dir / "tl_nb.json", self.dir / "rep_nb.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        report = json.loads(rep.read_text(encoding="utf-8"))
        cm = {c["id"]: c["color_match"] for c in report["clips"]}
        self.assertEqual(cm["new1"]["reason"], "neighbor_base")
        self.assertEqual(cm["new1"]["reference_kind"], "neighbor_base")
        self.assertEqual([n["id"] for n in cm["new1"]["reference"]["neighbors"]], ["p", "n"])
        self.assertEqual(cm["new1"]["reference"]["side"], "both")
        self.assertEqual(cm["new2"]["reason"], "neighbor_base")
        self.assertEqual([n["id"] for n in cm["new2"]["reference"]["neighbors"]], ["n"])
        self.assertEqual(cm["new2"]["reference"]["side"], "prev")

        # 预期参考统计 = 前后相邻底版片段（解码后帧）合并的全部像素
        prev_dec = read_frames(prev_video)
        next_dec = read_frames(next_video)
        merged = lab_stats(prev_dec + next_dec)
        self.assertLess(float(np.abs(np.array(cm["new1"]["reference_stats"]["mean"]) - merged["mean"]).max()), 0.05)
        one_side = lab_stats(next_dec)
        self.assertLess(float(np.abs(np.array(cm["new2"]["reference_stats"]["mean"]) - one_side["mean"]).max()), 0.05)

        frames = read_frames(out)
        # 片段范围：p 8、new1 10、n 6、new2 8
        self.assertEqual(len(frames), 32)
        new1_after = lab_stats(frames[8:18])
        self.assertLess(float(np.abs(new1_after["mean"] - merged["mean"]).max()), 2.5)
        new2_after = lab_stats(frames[24:32])
        self.assertLess(float(np.abs(new2_after["mean"] - one_side["mean"]).max()), 2.5)

    def test_color_match_no_reference_leaves_clip_unchanged(self):
        base_video = self.dir / "base.mp4"
        write_video(base_video, [pattern_frame(64, 36, i, base=(110, 110, 110)) for i in range(8)])
        base_cfg = self.make_base(base_video, [{"id": "unrelated", "start": 0, "end": 8}])
        dark1 = shift_frames([pattern_frame(64, 36, i, base=(160, 130, 100)) for i in range(6)])
        dark2 = shift_frames([pattern_frame(64, 36, i + 10, base=(140, 120, 90)) for i in range(5)])
        src1, src2 = self.dir / "a.mp4", self.dir / "b.mp4"
        write_video(src1, dark1)
        write_video(src2, dark2)
        clips = [
            {"id": "a", "src": str(src1), "in": 0, "out": 6, "from": "v27b"},
            {"id": "b", "src": str(src2), "in": 0, "out": 5, "from": "v27b"},
        ]
        edl_on = self.base_edl(clips, base=base_cfg, color_match={"on": True})
        edl_off = self.base_edl(clips, base=base_cfg, color_match={"on": False})
        edl_on_path, edl_off_path = self.dir / "edl_nr_on.json", self.dir / "edl_nr_off.json"
        self.write_json(edl_on_path, edl_on)
        self.write_json(edl_off_path, edl_off)
        out_on, out_off = self.dir / "nr_on.mp4", self.dir / "nr_off.mp4"
        rep = self.dir / "rep_nr.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_on_path), "--out", str(out_on),
            "--timeline-out", str(self.dir / "tl_nr_on.json"), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        rc, _, err = self.run_splice([
            "--edl", str(edl_off_path), "--out", str(out_off), "--timeline-out", str(self.dir / "tl_nr_off.json"),
        ])
        self.assertEqual(rc, 0, err)
        report = json.loads(rep.read_text(encoding="utf-8"))
        for clip in report["clips"]:
            cm = clip["color_match"]
            self.assertFalse(cm["applied"])
            self.assertEqual(cm["reason"], "no_reference")
            self.assertEqual(cm["reference_kind"], "none")
            self.assertEqual(cm["reference"]["note"], "没有参考")
            self.assertIsNone(cm["reference_stats"])
            self.assertEqual(cm["stats_after"], cm["stats_before"])
        frames_on, frames_off = read_frames(out_on), read_frames(out_off)
        self.assertEqual(len(frames_on), 11)
        for k in range(11):
            self.assertTrue(np.array_equal(frames_on[k], frames_off[k]), f"没有参考时第 {k} 帧变了")

    def test_color_match_ref_rejected_use_base(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(40, 70, 100)] * 4))
        clips = [{"id": "a", "src": str(src), "in": 0, "out": 4, "from": "v27b"}]
        for bad_ref in ("first", 0):
            edl_path = self.dir / f"edl_bad_{bad_ref}.json"
            self.write_json(edl_path, self.base_edl(
                clips, color_match={"on": True, "ref": bad_ref},
            ))
            out, tl, rep = self.dir / "bad.mp4", self.dir / "bad_tl.json", self.dir / "bad_rep.json"
            rc, _, err = self.run_splice([
                "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
            ])
            self.assertEqual(rc, 1)
            self.assertIn("color_match.ref", err)
            self.assertIn("base", err)
            self.assertFalse(out.exists())
            self.assertFalse(tl.exists())
            self.assertFalse(rep.exists())

    # ------------------------------------------------------------ fps / 尺寸统一

    def test_fps_and_size_conform_letterbox_reported(self):
        src = self.dir / "wide12.mp4"
        frames = solid_frames([(180, 60, 40)] * 12, w=240, h=120)
        write_video(src, frames, fps=12)
        edl = self.base_edl([
            {"id": "wide", "src": str(src), "in": 0, "out": 12, "from": "v1"},
        ], size=[160, 90], fps=24)
        edl_path = self.dir / "edl.json"
        self.write_json(edl_path, edl)
        out, tl, rep = self.dir / "out.mp4", self.dir / "timeline.json", self.dir / "report.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        info, vs = self.probe_output(out)
        self.assertEqual((int(vs["width"]), int(vs["height"])), (160, 90))
        self.assertEqual(len(packet_times(out)), 24)
        frames_out = read_frames(out)
        self.assertEqual(len(frames_out), 24)
        mid = frames_out[10]
        self.assertEqual(mid.shape, (90, 160, 3))
        # 2:1 素材放进 16:9 -> 160x80 居中，上下各 5 行黑边
        self.assertLess(float(mid[:4].mean()), 25.0)
        self.assertLess(float(mid[-4:].mean()), 25.0)
        self.assertGreater(float(mid[20:70, 20:140].mean()), 60.0)
        report = json.loads(rep.read_text(encoding="utf-8"))
        self.assertEqual(report["conformed_clips"], ["wide"])
        c = report["clips"][0]["conform"]
        self.assertTrue(c["changed"])
        self.assertTrue(c["fps_changed"])
        self.assertTrue(c["size_changed"])
        self.assertEqual(c["src_fps"], 12.0)
        self.assertEqual(c["src_size"], [240, 120])
        self.assertEqual(report["clips"][0]["frames"], 24)

    # ------------------------------------------------------------ 音频

    def test_music_trimmed_fade_out_and_silent_by_default(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(80, 100, 120)] * 24))
        music = self.dir / "music.wav"
        r = subprocess.run([
            FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i",
            "sine=frequency=440:sample_rate=48000:duration=2", "-ac", "2", str(music),
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))

        # 没给音乐：输出带静音轨
        edl_silent = self.base_edl([
            {"id": "a", "src": str(src), "in": 0, "out": 24, "from": "v1"},
        ])
        edl_s = self.dir / "edl_silent.json"
        self.write_json(edl_s, edl_silent)
        out_s = self.dir / "silent.mp4"
        rc, _, err = self.run_splice([
            "--edl", str(edl_s), "--out", str(out_s), "--timeline-out", str(self.dir / "tl_s.json"),
        ])
        self.assertEqual(rc, 0, err)
        info_s = probe(out_s)
        self.assertIsNotNone(astream(info_s))
        pcm = self.decode_pcm(out_s)
        self.assertLess(float(np.abs(pcm).max()), 200.0)

        # 给 2s 音乐，成片只有 0.5s：截到总长 + 末尾 0.5s 淡出
        edl_music = self.base_edl([
            {"id": "a", "src": str(src), "in": 0, "out": 12, "from": "v1"},
        ], audio={"music": str(music), "keep_clip_audio": False})
        edl_m = self.dir / "edl_music.json"
        self.write_json(edl_m, edl_music)
        out_m = self.dir / "music.mp4"
        rep_m = self.dir / "rep_m.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_m), "--out", str(out_m), "--timeline-out", str(self.dir / "tl_m.json"),
            "--report", str(rep_m),
        ])
        self.assertEqual(rc, 0, err)
        self.assertIsNotNone(astream(probe(out_m)))
        self.assertAlmostEqual(len(packet_times(out_m)), 12, delta=0)
        pcm_m = self.decode_pcm(out_m)
        self.assertAlmostEqual(len(pcm_m) / 2 / 48000, 0.5, delta=0.05)
        early = float(np.sqrt(np.mean(pcm_m[: int(0.1 * 48000) * 2] ** 2)))
        tail = float(np.sqrt(np.mean(pcm_m[-int(0.05 * 48000) * 2:] ** 2)))
        self.assertGreater(early, 500.0)
        self.assertLess(tail, early * 0.25)
        report = json.loads(rep_m.read_text(encoding="utf-8"))
        self.assertEqual(report["audio"]["mode"], "music")

    def decode_pcm(self, path: Path) -> np.ndarray:
        r = subprocess.run([
            FFMPEG, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "2", "-ar", "48000", "-",
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return np.frombuffer(r.stdout, dtype=np.int16).astype(np.float32)

    def test_keep_clip_audio_keeps_source_under_hold_silence(self):
        src = self.dir / "with_audio.mp4"
        r = subprocess.run([
            FFMPEG, "-v", "error", "-y",
            "-f", "lavfi", "-i", "color=c=red:s=64x36:r=24:d=1",
            "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=1",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(src),
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        edl = self.base_edl(
            [{"id": "a", "src": str(src), "in": 0, "out": 12, "from": "v1", "hold": 4}],
            audio={"music": None, "keep_clip_audio": True},
        )
        edl_path = self.dir / "edl_audio.json"
        self.write_json(edl_path, edl)
        out = self.dir / "out_audio.mp4"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_a.json"),
        ])
        self.assertEqual(rc, 0, err)
        self.assertEqual(len(read_frames(out)), 16)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(len(pcm) / 2 / 48000, 16 / 24, delta=0.05)
        self.assertGreater(float(np.sqrt(np.mean(pcm[: int(0.4 * 48000) * 2] ** 2))), 500.0)
        self.assertLess(float(np.sqrt(np.mean(pcm[-int(0.05 * 48000) * 2:] ** 2))), 100.0)

    def _tone_clip(self, name: str, color: str, hz: int | None, seconds: float = 0.5) -> Path:
        src = self.dir / name
        cmd = [FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s=64x36:r=24:d={seconds}"]
        if hz is not None:
            cmd += ["-f", "lavfi", "-i", f"sine=frequency={hz}:sample_rate=48000:duration={seconds}"]
        cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p"]
        cmd += ["-c:a", "aac", "-shortest"] if hz is not None else ["-an"]
        r = subprocess.run(cmd + [str(src)], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return src

    @staticmethod
    def _dominant_hz(pcm: np.ndarray) -> float:
        mono = pcm.reshape(-1, 2).mean(axis=1)
        mono = mono * np.hanning(len(mono))
        return float(np.fft.rfftfreq(len(mono), 1 / 48000)[int(np.argmax(np.abs(np.fft.rfft(mono))))])

    def test_board_cut_reordered_shots_bring_their_own_sound(self):
        # 板子来的拼接单：music null、keep_clip_audio true。两镜换了顺序，声音跟着各自的镜走，不是静音。
        low = self._tone_clip("low.mp4", "red", 440)
        high = self._tone_clip("high.mp4", "blue", 880)
        edl = self.base_edl(
            [{"id": "b", "src": str(high), "in": 0, "out": 12, "from": "v1"},
             {"id": "a", "src": str(low), "in": 0, "out": 12, "from": "v1"}],
            audio={"music": None, "keep_clip_audio": True},
        )
        edl_path = self.dir / "edl_board.json"
        self.write_json(edl_path, edl)
        out = self.dir / "out_board.mp4"
        rc, _, err = self.run_splice(["--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_b.json")])
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        half = (len(pcm) // 4) * 2
        edge = int(0.05 * 48000) * 2
        self.assertAlmostEqual(self._dominant_hz(pcm[edge: half - edge]), 880.0, delta=30.0)
        self.assertAlmostEqual(self._dominant_hz(pcm[half + edge: 2 * half - edge]), 440.0, delta=30.0)
        self.assertGreater(float(np.sqrt(np.mean(pcm ** 2))), 500.0)

    def test_board_cut_with_a_silent_source_still_cuts(self):
        # 源没有音轨的镜那一段静音，旁边带声音的镜（比如从收藏插进来的）照常有声，整条不失败。
        mute = self._tone_clip("mute.mp4", "red", None)
        loud = self._tone_clip("loud.mp4", "blue", 880)
        edl = self.base_edl(
            [{"id": "a", "src": str(mute), "in": 0, "out": 12, "from": "v1"},
             {"id": "x", "src": str(loud), "in": 0, "out": 12, "from": "shelf"}],
            audio={"music": None, "keep_clip_audio": True},
        )
        edl_path = self.dir / "edl_mixed.json"
        self.write_json(edl_path, edl)
        out = self.dir / "out_mixed.mp4"
        rc, _, err = self.run_splice(["--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_m.json")])
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        half = (len(pcm) // 4) * 2
        edge = int(0.05 * 48000) * 2
        self.assertLess(float(np.sqrt(np.mean(pcm[: half - edge] ** 2))), 100.0)
        self.assertGreater(float(np.sqrt(np.mean(pcm[half + edge:] ** 2))), 500.0)

    # ------------------------------------------------------------ 配乐连续（audio.bed = "base"）

    SWEEP_F0 = 300.0   # 底版配乐是一条 300Hz 起、每秒升 800Hz 的扫频：任何一处被切开重排都听得出跳
    SWEEP_K = 800.0

    def _scored_base(self, name: str = "scored.mp4", audio: bool = True) -> Path:
        """底版成片：三镜各 12 帧（红/绿/蓝），音轨是一条贯穿全片的上行扫频（当配乐）。"""
        colors = [(200, 40, 40)] * 12 + [(40, 200, 40)] * 12 + [(40, 40, 200)] * 12
        silent = self.dir / f"picture_{name}"
        write_video(silent, solid_frames(colors))
        if not audio:
            return silent
        out = self.dir / name
        r = subprocess.run([
            FFMPEG, "-v", "error", "-y", "-i", str(silent),
            "-f", "lavfi", "-i",
            f"aevalsrc=0.5*sin(2*PI*({self.SWEEP_F0:g}*t+{self.SWEEP_K / 2:g}*t*t)):s=48000:d=1.5",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", str(out),
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return out

    SHOTS_ABC = [
        {"id": "a", "start": 0, "end": 12},
        {"id": "b", "start": 12, "end": 24},
        {"id": "c", "start": 24, "end": 36},
    ]

    def _bed_edl(self, base_video: Path, order: str, audio: dict, hold_last: int = 0) -> dict:
        spans = {"a": (0, 12), "b": (12, 24), "c": (24, 36)}
        clips = [
            {"id": k, "src": str(base_video), "in": spans[k][0], "out": spans[k][1], "from": "v28"}
            for k in order
        ]
        if hold_last:
            clips[-1]["hold"] = hold_last
        return self.base_edl(clips, audio=audio, base=self.make_base(base_video, self.SHOTS_ABC))

    def _window_hz(self, pcm: np.ndarray, t0: float, t1: float) -> float:
        return self._dominant_hz(pcm[int(t0 * 48000) * 2: int(t1 * 48000) * 2])

    @staticmethod
    def _lagged_corr(a: np.ndarray, b: np.ndarray, max_lag: int = 2400) -> float:
        """两条立体声 PCM 的单声道归一化互相关，允许 ±max_lag 个采样的整体错位（编码器起始延迟）。"""
        a = a.reshape(-1, 2).mean(axis=1)
        b = b.reshape(-1, 2).mean(axis=1)
        n = min(len(a), len(b))
        a, b = a[:n], b[:n]
        size = 1 << (2 * n - 1).bit_length()
        c = np.fft.irfft(np.fft.rfft(a, size) * np.conj(np.fft.rfft(b, size)), size)
        best = max(float(c[: max_lag + 1].max()), float(c[-max_lag:].max()))
        return best / (float(np.linalg.norm(a)) * float(np.linalg.norm(b)) + 1e-9)

    def test_base_bed_keeps_score_continuous_when_shots_reordered(self):
        # 负责人把第 2 镜拖到第 3 镜后面：画面按 a、c、b 走，配乐整条沿用底版音轨从头走，不跟着镜头搬。
        base = self._scored_base()
        edl_path = self.dir / "edl_bed.json"
        self.write_json(edl_path, self._bed_edl(
            base, "acb", {"music": None, "keep_clip_audio": False, "bed": "base"}))
        out = self.dir / "out_bed.mp4"
        rep = self.dir / "rep_bed.json"
        rc, stdout, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_bed.json"),
            "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        self.assertIn("沿用底版", stdout)

        # 画面确实换了序：红、蓝、绿
        frames = read_frames(out)
        self.assertEqual(len(frames), 36)
        self.assertEqual([int(np.argmax(frames[i].reshape(-1, 3).mean(axis=0))) for i in (2, 14, 26)], [0, 2, 1])

        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(len(pcm) / 2 / 48000, 1.5, delta=0.05)
        # 音轨和底版音轨近似逐样本相同
        self.assertGreater(self._lagged_corr(pcm, self.decode_pcm(base)), 0.9)
        # 两个剪点（0.5s、1.0s）两侧各 0.1s：扫频接着往上走（相邻窗只差 80Hz），没有跳
        for cut in (0.5, 1.0):
            before = self._window_hz(pcm, cut - 0.1, cut)
            after = self._window_hz(pcm, cut, cut + 0.1)
            self.assertAlmostEqual(before, self.SWEEP_F0 + self.SWEEP_K * (cut - 0.05), delta=60.0)
            self.assertAlmostEqual(after, self.SWEEP_F0 + self.SWEEP_K * (cut + 0.05), delta=60.0)
        report = json.loads(rep.read_text(encoding="utf-8"))
        self.assertEqual(report["audio"]["mode"], "base_bed")
        self.assertEqual(report["audio"]["bed"], "base")

        # 对照：同一张单写 keep_clip_audio（老模式），配乐被按镜切开跟着搬，第一个剪点就跳（行为保持不变）
        edl_old = self.dir / "edl_old.json"
        self.write_json(edl_old, self._bed_edl(base, "acb", {"music": None, "keep_clip_audio": True}))
        out_old = self.dir / "out_old.mp4"
        rep_old = self.dir / "rep_old.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_old), "--out", str(out_old), "--timeline-out", str(self.dir / "tl_old.json"),
            "--report", str(rep_old),
        ])
        self.assertEqual(rc, 0, err)
        old = self.decode_pcm(out_old)
        jump = self._window_hz(old, 0.5, 0.6) - self._window_hz(old, 0.4, 0.5)
        self.assertGreater(jump, 300.0)
        report_old = json.loads(rep_old.read_text(encoding="utf-8"))
        self.assertEqual(report_old["audio"], {"music": None, "keep_clip_audio": True, "mode": "clip_audio"})

    def test_base_bed_shorter_cut_truncates_with_fade(self):
        # 新片比底版短（拿掉一镜）：配乐从头走，按新片总长截断，末尾 0.5 秒淡出（和 music 的处理一致）。
        base = self._scored_base()
        edl_path = self.dir / "edl_short.json"
        self.write_json(edl_path, self._bed_edl(
            base, "ac", {"music": None, "keep_clip_audio": False, "bed": "base"}))
        out = self.dir / "out_short.mp4"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_short.json"),
        ])
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(len(pcm) / 2 / 48000, 1.0, delta=0.05)
        # 第二镜画面是底版第三镜，但这一段的音乐仍是底版 0.5–0.6s 那一段（没有跟着镜头搬）
        self.assertAlmostEqual(self._window_hz(pcm, 0.5, 0.6), self.SWEEP_F0 + self.SWEEP_K * 0.55, delta=60.0)
        early = float(np.sqrt(np.mean(pcm[: int(0.3 * 48000) * 2] ** 2)))
        tail = float(np.sqrt(np.mean(pcm[-int(0.05 * 48000) * 2:] ** 2)))
        self.assertGreater(early, 500.0)
        self.assertLess(tail, early * 0.25)

    def test_base_bed_longer_cut_keeps_ending_then_silence(self):
        # 新片比底版长（末镜定格 12 帧）：配乐原样走完（结尾不另加淡出），多出来的 0.5 秒静音，不循环。
        base = self._scored_base()
        edl_path = self.dir / "edl_long.json"
        self.write_json(edl_path, self._bed_edl(
            base, "acb", {"music": None, "keep_clip_audio": False, "bed": "base"}, hold_last=12))
        out = self.dir / "out_long.mp4"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_long.json"),
        ])
        self.assertEqual(rc, 0, err)
        self.assertEqual(len(read_frames(out)), 48)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(len(pcm) / 2 / 48000, 2.0, delta=0.05)
        early = float(np.sqrt(np.mean(pcm[: int(0.3 * 48000) * 2] ** 2)))
        ending = float(np.sqrt(np.mean(pcm[int(1.3 * 48000) * 2: int(1.45 * 48000) * 2] ** 2)))
        extra = float(np.sqrt(np.mean(pcm[int(1.6 * 48000) * 2:] ** 2)))
        self.assertGreater(early, 500.0)
        self.assertGreater(ending, early * 0.7)
        self.assertLess(extra, 100.0)

    def test_base_bed_same_length_keeps_original_ending(self):
        # 只换顺序、总长不变：底版配乐的结尾原样保留，不再加一次淡出。
        base = self._scored_base()
        edl_path = self.dir / "edl_same.json"
        self.write_json(edl_path, self._bed_edl(
            base, "bca", {"music": None, "keep_clip_audio": False, "bed": "base"}))
        out = self.dir / "out_same.mp4"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_same.json"),
        ])
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        early = float(np.sqrt(np.mean(pcm[: int(0.3 * 48000) * 2] ** 2)))
        ending = float(np.sqrt(np.mean(pcm[int(1.3 * 48000) * 2: int(1.45 * 48000) * 2] ** 2)))
        self.assertGreater(ending, early * 0.7)

    def test_base_bed_on_a_base_without_audio_is_silent_not_a_failure(self):
        base = self._scored_base(audio=False)
        edl_path = self.dir / "edl_mute_bed.json"
        self.write_json(edl_path, self._bed_edl(
            base, "acb", {"music": None, "keep_clip_audio": False, "bed": "base"}))
        out = self.dir / "out_mute_bed.mp4"
        rep = self.dir / "rep_mute_bed.json"
        rc, stdout, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / "tl_mute_bed.json"),
            "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        self.assertIn("底版没有音轨", stdout)
        self.assertIsNotNone(astream(probe(out)))
        self.assertLess(float(np.abs(self.decode_pcm(out)).max()), 200.0)
        report = json.loads(rep.read_text(encoding="utf-8"))
        self.assertEqual(report["audio"]["mode"], "base_bed")
        self.assertIs(report["audio"]["bed_has_audio"], False)

    # ------------------------------------------------------------ 板子的单：声音默认跟着镜头走（12-20 复核 r12 P1 第 6 条）

    BOARD_AUDIO = {"music": None, "keep_clip_audio": True}   # host/cut.js 给板子的拼接单写的就是这一个

    def _talk_base(self, name: str = "talk.mp4") -> Path:
        """底版成片：三镜各 12 帧（红/绿/蓝）。甲镜（红）里是 440Hz，乙镜（绿）里是 880Hz，丙镜（蓝）没声音：
        两段声音各属于自己的镜头，当成两个人各说一句。"""
        colors = [(200, 40, 40)] * 12 + [(40, 200, 40)] * 12 + [(40, 40, 200)] * 12
        silent = self.dir / f"picture_{name}"
        write_video(silent, solid_frames(colors))
        out = self.dir / name
        r = subprocess.run([
            FFMPEG, "-v", "error", "-y", "-i", str(silent),
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.5",
            "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=0.5",
            "-f", "lavfi", "-t", "0.5", "-i", "anullsrc=r=48000:cl=mono",
            "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]", "-map", "0:v", "-map", "[a]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", str(out),
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return out

    def _splice_to(self, tag: str, edl: dict, *extra: str):
        edl_path = self.dir / f"edl_{tag}.json"
        self.write_json(edl_path, edl)
        out, rep = self.dir / f"out_{tag}.mp4", self.dir / f"rep_{tag}.json"
        rc, stdout, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(self.dir / f"tl_{tag}.json"),
            "--report", str(rep), *extra,
        ])
        return rc, stdout, err, out, rep, edl_path

    def test_board_sheet_two_voices_stay_with_their_shots_when_swapped_trimmed_or_one_is_inserted(self):
        base = self._talk_base()
        spans = {"a": (0, 12), "b": (12, 24), "c": (24, 36)}
        clip = lambda k, **kw: {"id": k, "src": str(base), "in": spans[k][0], "out": spans[k][1], "from": "v28", **kw}
        board = lambda clips: self.base_edl(clips, audio=dict(self.BOARD_AUDIO), base=self.make_base(base, self.SHOTS_ABC))

        # 互换：乙、甲、丙。乙的声音跟着乙的画面到了前面。
        rc, stdout, err, out, rep, _ = self._splice_to("swap", board([clip("b"), clip("a"), clip("c")]))
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(self._window_hz(pcm, 0.1, 0.4), 880, delta=40)
        self.assertAlmostEqual(self._window_hz(pcm, 0.6, 0.9), 440, delta=40)
        self.assertEqual(json.loads(rep.read_text(encoding="utf-8"))["audio"]["mode"], "clip_audio")

        # 剪短甲（只留前 6 帧）：乙提前 0.25 秒开始，它的声音也提前。
        rc, _, err, out, _, _ = self._splice_to("trim", board([clip("a", out=6), clip("b"), clip("c")]))
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(self._window_hz(pcm, 0.05, 0.2), 440, delta=40)
        self.assertAlmostEqual(self._window_hz(pcm, 0.35, 0.7), 880, delta=40)

        # 在甲乙之间插进一镜别处来的、自己带声音的镜头：它的声音在，乙的声音跟着乙往后挪。
        ins = self._tone_clip("inserted.mp4", "white", 1320)
        inserted = {"id": "x", "src": str(ins), "in": 0, "out": 12, "from": "shelf:other/v03"}
        rc, _, err, out, _, _ = self._splice_to("insert", board([clip("a"), inserted, clip("b"), clip("c")]))
        self.assertEqual(rc, 0, err)
        pcm = self.decode_pcm(out)
        self.assertAlmostEqual(self._window_hz(pcm, 0.1, 0.4), 440, delta=40)
        self.assertAlmostEqual(self._window_hz(pcm, 0.6, 0.9), 1320, delta=40)
        self.assertAlmostEqual(self._window_hz(pcm, 1.1, 1.4), 880, delta=40)

        # 对照（这就是那条 P1）：同一张互换的单按「配乐连续」合成，乙的画面上响的是甲的声音。所以它不能是默认。
        rc, _, err, out, _, _ = self._splice_to(
            "swap_bed", board([clip("b"), clip("a"), clip("c")]), "--score-continuous")
        self.assertEqual(rc, 0, err)
        self.assertAlmostEqual(self._window_hz(self.decode_pcm(out), 0.1, 0.4), 440, delta=40)

    def test_score_continuous_flag_keeps_a_pure_score_whole_and_leaves_the_sheet_alone(self):
        # 纯配乐的片：导演判断过之后加 --score-continuous，配乐整条连续；单子文件一个字节不动。
        base = self._scored_base()
        edl = self._bed_edl(base, "acb", dict(self.BOARD_AUDIO))
        rc, stdout, err, out, rep, edl_path = self._splice_to("flag", edl, "--score-continuous")
        self.assertEqual(rc, 0, err)
        self.assertIn("沿用底版", stdout)
        pcm = self.decode_pcm(out)
        self.assertGreater(self._lagged_corr(pcm, self.decode_pcm(base)), 0.9)
        for cut in (0.5, 1.0):
            self.assertAlmostEqual(self._window_hz(pcm, cut, cut + 0.1) - self._window_hz(pcm, cut - 0.1, cut), 80, delta=60)
        self.assertEqual(json.loads(rep.read_text(encoding="utf-8"))["audio"]["mode"], "base_bed")
        self.assertEqual(json.loads(edl_path.read_text(encoding="utf-8"))["audio"], self.BOARD_AUDIO)

        # 不加：照单，声音随镜头走（配乐在第一个剪点跳）；预演那一行告诉导演还有另一种铺法。
        rc, stdout, err, out, rep, _ = self._splice_to("noflag", edl)
        self.assertEqual(rc, 0, err)
        self.assertIn("--score-continuous", stdout)
        old = self.decode_pcm(out)
        self.assertGreater(self._window_hz(old, 0.5, 0.6) - self._window_hz(old, 0.4, 0.5), 300.0)

        # 单子另铺了音乐文件：不能再加
        music = self.dir / "music.wav"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=500:duration=2", str(music)], check=True)
        rc, _, err, out, _, _ = self._splice_to(
            "flag_music", self._bed_edl(base, "acb", {"music": str(music), "keep_clip_audio": False}), "--score-continuous")
        self.assertNotEqual(rc, 0)
        self.assertIn("--score-continuous", err)
        self.assertFalse(out.exists())

    def test_score_continuous_refuses_to_drop_the_sound_of_a_shot_that_is_not_from_the_base(self):
        ins = self._tone_clip("inserted.mp4", "white", 1320)
        mute = self._tone_clip("inserted_mute.mp4", "white", None)
        for label, base in (("scored", self._scored_base()), ("silent", self._scored_base("mute.mp4", audio=False))):
            spans = {"a": (0, 12), "b": (12, 24)}
            own = [{"id": k, "src": str(base), "in": spans[k][0], "out": spans[k][1], "from": "v28"} for k in "ab"]
            with_sound = [own[0], {"id": "x", "src": str(ins), "in": 0, "out": 12, "from": "shelf:other/v03"}, own[1]]
            make = lambda clips, audio: self.base_edl(clips, audio=audio, base=self.make_base(base, self.SHOTS_ABC))
            for how, audio, extra in (("sheet", {"music": None, "keep_clip_audio": False, "bed": "base"}, ()),
                                      ("flag", dict(self.BOARD_AUDIO), ("--score-continuous",))):
                with self.subTest(base=label, how=how):
                    rc, _, err, out, _, _ = self._splice_to(f"lost_{label}_{how}", make(with_sound, audio), *extra)
                    self.assertNotEqual(rc, 0)
                    for word in ("x", "声音会被丢掉", "keep_clip_audio"):
                        self.assertIn(word, err)
                    self.assertFalse(out.exists())
                    rc, _, err, _, _, _ = self._splice_to(f"lost_{label}_{how}_dry", make(with_sound, audio), *extra, "--dry-run")
                    self.assertNotEqual(rc, 0, "预演就该拦住")
            # 板子默认的单：插进来那一镜的声音在（底版没声音也一样，不被吞掉）
            rc, _, err, out, _, _ = self._splice_to(f"kept_{label}", make(with_sound, dict(self.BOARD_AUDIO)))
            self.assertEqual(rc, 0, err)
            self.assertAlmostEqual(self._window_hz(self.decode_pcm(out), 0.6, 0.9), 1320, delta=40)
            # 插进来的镜头自己没有声音：配乐连续照常能用（没有东西会被丢）
            silent_in = [own[0], {"id": "y", "src": str(mute), "in": 0, "out": 12, "from": "shelf:other/v03"}, own[1]]
            rc, _, err, _, _, _ = self._splice_to(f"ok_{label}", make(silent_in, dict(self.BOARD_AUDIO)), "--score-continuous")
            self.assertEqual(rc, 0, err)

    def test_base_bed_bad_combinations_rejected_without_outputs(self):
        base = self._scored_base()
        music = self.dir / "music.wav"
        r = subprocess.run([
            FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i",
            "sine=frequency=440:sample_rate=48000:duration=1", "-ac", "2", str(music),
        ], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        cases = {
            "unknown": ({"music": None, "keep_clip_audio": False, "bed": "loop"}, True, "audio.bed"),
            "with_music": ({"music": str(music), "keep_clip_audio": False, "bed": "base"}, True, "audio.music"),
            "with_clip": ({"music": None, "keep_clip_audio": True, "bed": "base"}, True, "keep_clip_audio"),
            "no_base": ({"music": None, "keep_clip_audio": False, "bed": "base"}, False, "base"),
        }
        for name, (audio, with_base, needle) in cases.items():
            with self.subTest(name):
                edl = self._bed_edl(base, "acb", audio)
                if not with_base:
                    del edl["base"]
                edl_path = self.dir / f"edl_bad_{name}.json"
                self.write_json(edl_path, edl)
                out = self.dir / f"out_bad_{name}.mp4"
                tl = self.dir / f"tl_bad_{name}.json"
                rc, _, err = self.run_splice(["--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl)])
                self.assertEqual(rc, 1)
                self.assertIn("audio.bed", err)
                self.assertIn(needle, err)
                self.assertFalse(out.exists())
                self.assertFalse(tl.exists())

    # ------------------------------------------------------------ cover fit / 收藏段

    def test_cover_fit_scales_and_center_crops_to_base_size(self):
        src = self.dir / "wide_stripes.mp4"
        w, h = 128, 36
        frames = []
        for _ in range(6):
            img = np.zeros((h, w, 3), dtype=np.uint8)
            img[:, :32] = (220, 0, 0)
            img[:, 32:96] = (0, 200, 0)
            img[:, 96:] = (0, 0, 220)
            frames.append(img)
        write_video(src, frames)
        edl_path = self.dir / "edl_cover.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "wide", "src": str(src), "in": 0, "out": 4, "from": "other", "fit": "cover"},
        ]))
        out, tl, rep = self.dir / "cover.mp4", self.dir / "cover_tl.json", self.dir / "cover_rep.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        got = read_frames(out)
        self.assertEqual(len(got), 4)
        self.assertEqual(got[0].shape, (36, 64, 3))
        for fr in got:
            # 居中裁切后只剩中间绿色，没有黑边也没有左右红蓝色条
            self.assertLess(float(fr[..., 0].mean()), 60.0)
            self.assertLess(float(fr[..., 2].mean()), 60.0)
            self.assertGreater(float(fr[..., 1].mean()), 150.0)
            self.assertGreater(float(fr[0, :, 1].mean()), 150.0)
            self.assertGreater(float(fr[-1, :, 1].mean()), 150.0)
        report = json.loads(rep.read_text(encoding="utf-8"))
        c = report["clips"][0]["conform"]
        self.assertTrue(c["size_changed"])
        self.assertEqual(c["fit"], "cover")
        self.assertTrue(c["changed"])

    def test_shelf_edl_segments_cover_fit_and_total_frames(self):
        base_video = self.dir / "base_shelf.mp4"
        write_video(base_video, solid_frames([(40, 60, 80)] * 24))
        base_cfg = self.make_base(base_video, [{"id": "a", "start": 0, "end": 12}])
        shelf_video = self.dir / "shelf_media.mp4"
        write_video(shelf_video, solid_frames(
            [(200, 40, 40)] * 4 + [(40, 200, 40)] * 6 + [(40, 40, 200)] * 6,
            w=96, h=36,
        ))
        edl_path = self.dir / "edl_shelf.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "a", "src": str(base_video), "in": 0, "out": 8, "from": "v10", "caption": "底版镜头"},
            {
                "id": "shelf-sh1", "src": str(shelf_video), "in": 4, "out": 8,
                "from": "shelf:other/v01", "caption": "别的片的镜头", "fit": "cover",
            },
            {
                "id": "shelf-sh1-2", "src": str(shelf_video), "in": 10, "out": 13,
                "from": "shelf:other/v01", "hold": 2,
            },
        ], base=base_cfg, color_match={"on": False}))
        out, tl, rep = self.dir / "shelf_out.mp4", self.dir / "shelf_tl.json", self.dir / "shelf_rep.json"
        rc, _, err = self.run_splice([
            "--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl), "--report", str(rep),
        ])
        self.assertEqual(rc, 0, err)
        frames = read_frames(out)
        # 8 + (8-4) + ((13-10)+2) = 17
        self.assertEqual(len(frames), 17)
        self.assertEqual(len(packet_times(out)), 17)
        timeline = json.loads(tl.read_text(encoding="utf-8"))
        self.assertEqual(timeline["frames"], 17)
        self.assertEqual([s["id"] for s in timeline["shots"]], ["a", "shelf-sh1", "shelf-sh1-2"])
        self.assertEqual([s["frames"] for s in timeline["shots"]], [8, 4, 5])
        self.assertEqual(timeline["shots"][1]["caption"], "别的片的镜头")
        self.assertEqual(timeline["shots"][1]["from"], "shelf:other/v01")
        report = json.loads(rep.read_text(encoding="utf-8"))
        self.assertEqual(report["frames"], 17)
        self.assertEqual(report["clips"][1]["conform"]["fit"], "cover")
        self.assertEqual(report["clips"][1]["src"], str(shelf_video.resolve()))
        self.assertEqual(report["clips"][1]["conform"]["src_size"], [96, 36])

    def test_invalid_fit_rejected(self):
        src = self.dir / "a.mp4"
        write_video(src, solid_frames([(30, 60, 90)] * 4))
        edl_path = self.dir / "edl_badfit.json"
        self.write_json(edl_path, self.base_edl([
            {"id": "a", "src": str(src), "in": 0, "out": 2, "from": "v1", "fit": "stretch"},
        ]))
        out, tl = self.dir / "badfit.mp4", self.dir / "badfit_tl.json"
        rc, _, err = self.run_splice(["--edl", str(edl_path), "--out", str(out), "--timeline-out", str(tl)])
        self.assertEqual(rc, 1)
        self.assertIn("fit", err)
        self.assertFalse(out.exists())
        self.assertFalse(tl.exists())

    # ------------------------------------------------------------ 模板

    def test_template_shape(self):
        tpl_path = Path(__file__).resolve().parents[1] / "templates" / "edl.json"
        tpl = json.loads(tpl_path.read_text(encoding="utf-8"))
        self.assertEqual(set(tpl.keys()), {"fps", "size", "audio", "base", "color_match", "clips"})
        self.assertEqual(set(tpl["audio"].keys()), {"music", "keep_clip_audio"})
        # 模板和板子的单一样：声音随镜头走。配乐连续是判断过之后才加的 --score-continuous，不是模板默认。
        self.assertEqual(tpl["audio"], {"music": None, "keep_clip_audio": True})
        self.assertEqual(set(tpl["base"].keys()), {"version", "video", "timeline"})
        self.assertEqual(set(tpl["color_match"].keys()), {"on"})
        self.assertTrue(tpl["clips"])
        for clip in tpl["clips"]:
            for key in ("id", "src", "in", "out", "from"):
                self.assertIn(key, clip)
            self.assertLess(clip["in"], clip["out"])


if __name__ == "__main__":
    unittest.main()
