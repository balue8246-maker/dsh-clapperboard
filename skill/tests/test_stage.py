"""stage.py / assemble.py 第二轮验收：单镜合成落盘、指纹复用、取帧公式。

夹具：测试自己生成的六镜小夹具，原件全是程序画的色块（64×36 的 PNG 序列）。
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import record  # noqa: E402
import stage  # noqa: E402
from _media import FFMPEG, CtvError, Source, astream, probe  # noqa: E402

W, H = 64, 36
FPS = 24

# 六镜：(镜头 id, 原件名, 原件帧数, plate.in, plate.out, 使用 in, 使用 out, len, hold)
SHOTS = [
    ("s1", "m1", 16, 0, 12, 0, 12, 12, 0),
    ("s2", "m2", 16, 0, 12, 0, 12, 12, 0),
    ("s3", "m3", 16, 0, 10, 0, 10, 12, 2),   # 慢放 + 停帧
    ("s4", "m4", 16, 2, 14, 1, 7, 9, 0),    # 慢放 + plate 偏移
    ("s5", "m5", 16, 0, 12, 0, 12, 12, 0),
    ("s6", "m6", 16, 0, 12, 0, 12, 12, 0),
]


def _draw_frame(media_idx: int, frame_idx: int) -> np.ndarray:
    """程序画的色块：保证每一镜每一帧像素可区分。"""
    a = np.zeros((H, W, 3), dtype=np.uint8)
    base_r = (17 + media_idx * 29) % 256
    base_g = (23 + frame_idx * 13) % 256
    base_b = (31 + media_idx * 7 + frame_idx * 3) % 256
    a[...] = (base_r, base_g, base_b)
    # 四个色块 + 一条随帧移动的竖条
    a[: H // 2, : W // 2] = (255 - base_r, base_g, 200)
    a[H // 2:, W // 2:] = (base_r, 255 - base_g, base_b)
    x = (frame_idx * 5) % W
    a[:, x:x + 3] = (250, 5, 245)
    return a


def build_fixture(project: Path) -> dict:
    project.mkdir(parents=True, exist_ok=True)
    media_map = {}
    shots_map = {}
    seq = []
    for i, (sid, mname, nframes, pin, pout, uin, uout, length, hold) in enumerate(SHOTS):
        mdir = project / "media" / mname
        mdir.mkdir(parents=True, exist_ok=True)
        for j in range(nframes):
            arr = _draw_frame(i, j)
            Image.fromarray(arr, "RGB").save(mdir / f"f{j:04d}.png", format="PNG")
        media_map[mname] = {
            "file": f"media/{mname}",
            "sha256": record._sha256_path(mdir),
            "frames": nframes,
            "made": {"by": "code"},
        }
        shots_map[sid] = {
            "intent": f"色块 {sid}",
            "keep": [],
            "caption": "",
            "takes": {"a": {"plate": {"media": mname, "in": pin, "out": pout}}},
        }
        seq.append({
            "shot": sid, "take": "a", "in": uin, "out": uout,
            "len": length, "hold": hold,
        })
    rec = {
        "record": 1,
        "film": "six-block-fixture",
        "version": {"label": None, "parent": None, "sealed": None, "because": {}},
        "format": {"fps": FPS, "size": [W, H]},
        "look": {"print": {"grade": False, "soften": 0.0, "grain": 0.0, "grain_seed": 7},
                 "lens": {"vignette": 0, "ca": 0}},
        "sound": {},
        "media": media_map,
        "shots": shots_map,
        "sequence": seq,
        "owner": [],
    }
    record.save(rec, project)
    return rec


def run_tool(script: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / script), *[str(a) for a in args]],
        capture_output=True, text=True, cwd=str(SCRIPTS),
    )


def read_hashes(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def load_source_frame(project: Path, mname: str, idx: int) -> np.ndarray:
    im = Image.open(project / "media" / mname / f"f{idx:04d}.png").convert("RGB")
    return np.asarray(im, dtype=np.uint8)


class SixShotFixtureTest(unittest.TestCase):
    def _fixture(self, td: str):
        project = Path(td)
        build_fixture(project)
        out = project / "out" / "film.mov"
        return project, out

    def _assemble(self, project: Path, out: Path, hashes: Path):
        r = run_tool("assemble.py", str(project), "-o", str(out), "--hashes-out", str(hashes))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return r

    def test_assemble_twice_second_run_zero_synthesis_same_hashes(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            h1 = project / "out" / "h1.json"
            r1 = self._assemble(project, out, h1)
            self.assertIn("单镜合成：新合 6 镜，复用 0 镜", r1.stdout)
            self.assertTrue(out.is_file())
            hashes1 = read_hashes(h1)
            self.assertEqual(set(hashes1), {s[0] for s in SHOTS})
            for sid, entry in hashes1.items():
                self.assertIsInstance(entry["sha256"], str)
                self.assertIsInstance(entry["final"], str)
                self.assertEqual(len(entry["sha256"]), 64)
                self.assertEqual(len(entry["final"]), 64)
            stage_root = project / "edit" / "stage"
            stage_dirs = [p for p in stage_root.iterdir() if p.is_dir()]
            self.assertEqual(len(stage_dirs), 6)
            mt_before = {str(p): (p / "frames.mkv").stat().st_mtime_ns for p in stage_dirs}
            for p in stage_dirs:
                meta = json.loads((p / "stage.json").read_text(encoding="utf-8"))
                self.assertEqual(meta["fingerprint"], p.name)
                self.assertEqual(meta["format"], "ffv1")
                self.assertEqual(meta["pix_fmt"], "gbrp16le")
                self.assertEqual(meta["size"], [W, H])
                self.assertEqual(meta["frames"], len(meta["frame_hashes"]))
            time.sleep(0.02)
            h2 = project / "out" / "h2.json"
            r2 = self._assemble(project, out, h2)
            self.assertIn("单镜合成：新合 0 镜，复用 6 镜", r2.stdout)
            hashes2 = read_hashes(h2)
            self.assertEqual(hashes2, hashes1)
            mt_after = {str(p): (p / "frames.mkv").stat().st_mtime_ns for p in stage_dirs}
            self.assertEqual(mt_after, mt_before)
            # 第二遍逐镜都是「复用」
            reuse_lines = [ln for ln in r2.stdout.splitlines() if " 复用 " in ln and "指纹" in ln]
            self.assertEqual(len(reuse_lines), 6)

    def test_change_one_len_resynthesizes_only_that_shot(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            h1 = project / "out" / "h1.json"
            self._assemble(project, out, h1)
            hashes1 = read_hashes(h1)
            stage_root = project / "edit" / "stage"
            mtimes1 = {p.name: (p / "frames.mkv").stat().st_mtime_ns
                       for p in stage_root.iterdir() if p.is_dir()}
            rec = json.loads((project / "edit" / "record.json").read_text(encoding="utf-8"))
            for item in rec["sequence"]:
                if item["shot"] == "s2":
                    item["len"] = 10
            record.save(rec, project)
            time.sleep(0.02)
            h2 = project / "out" / "h2.json"
            r2 = self._assemble(project, out, h2)
            self.assertIn("单镜合成：新合 1 镜，复用 5 镜", r2.stdout)
            hashes2 = read_hashes(h2)
            for sid in ("s1", "s3", "s4", "s5", "s6"):
                self.assertEqual(hashes2[sid], hashes1[sid], sid)
            self.assertNotEqual(hashes2["s2"]["sha256"], hashes1["s2"]["sha256"])
            # 没动的五镜目录 mtime 不变，s2 多了一个新指纹目录
            mtimes2 = {p.name: (p / "frames.mkv").stat().st_mtime_ns
                       for p in stage_root.iterdir() if p.is_dir()}
            for name, mt in mtimes1.items():
                self.assertEqual(mtimes2[name], mt)
            self.assertEqual(len(mtimes2), len(mtimes1) + 1)
            synth_lines = [ln for ln in r2.stdout.splitlines() if " 新合 " in ln and "指纹" in ln]
            self.assertEqual(len(synth_lines), 1)
            self.assertIn("s2", synth_lines[0])

    def test_clear_products_rebuild_same_hashes(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            h1 = project / "out" / "h1.json"
            self._assemble(project, out, h1)
            hashes1 = read_hashes(h1)
            shutil.rmtree(project / "edit" / "stage")
            h2 = project / "out" / "h2.json"
            r2 = self._assemble(project, out, h2)
            self.assertIn("单镜合成：新合 6 镜，复用 0 镜", r2.stdout)
            self.assertEqual(read_hashes(h2), hashes1)

    def test_slow_motion_frames_match_formula_exactly(self):
        with tempfile.TemporaryDirectory() as td:
            project, _ = self._fixture(td)
            r = run_tool("stage.py", str(project), "--json")
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            summary = json.loads(r.stdout)
            self.assertEqual(summary["synthesized"], 6)
            by_shot = {s["shot"]: s for s in summary["shots"]}
            rec = record.load(project)
            eff = record.effective(rec)
            uses = {u["shot"]: u for u in eff["sequence"]}
            for sid, mname, nframes, pin, pout, uin, uout, length, hold in SHOTS:
                st = by_shot[sid]
                use = uses[sid]
                self.assertEqual(st["frames"], length + hold)
                frames = list(stage.iter_ffv1_frames(
                    Path(st["dir"]) / stage.FFV1_FILE, W, H, expected=length + hold, label=sid))
                self.assertEqual(len(frames), length + hold)
                for j in range(length + hold):
                    # 第 2 节公式；record.source_frame 是同一份算法
                    src_idx = record.source_frame(use, j)
                    expect_idx = pin + uin + (min(j, length - 1) * (uout - uin)) // length
                    self.assertEqual(src_idx, expect_idx)
                    src = load_source_frame(project, mname, src_idx)
                    expect16 = (src.astype(np.uint16) * 257)
                    got = frames[j]
                    self.assertEqual(got.dtype, np.uint16)
                    self.assertTrue(np.array_equal(got, expect16),
                                    f"{sid} 第 {j} 帧不等于原件第 {src_idx} 帧")
            # 慢放镜 s3：10 个源帧放 12 帧 + 停 2 帧，逐帧偏移就是公式
            s3 = uses["s3"]
            self.assertEqual([record.source_frame(s3, j) for j in range(14)],
                             [0, 0, 1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 9, 9])

    def test_record_path_and_legacy_cut_path_use_same_frames(self):
        with tempfile.TemporaryDirectory() as td:
            project, out_rec = self._fixture(td)
            # 旧路 cut.json：拿 s1（原速）和 s4（慢放，plate.in=2 + 使用 in=1..7 → 源 3..9）
            cut = {
                "fps": FPS,
                "size": [W, H],
                "print": {"grade": False, "soften": 0.0, "grain": 0.0, "grain_seed": 7},
                "lens": {"vignette": 0, "ca": 0},
                "shots": [
                    {"id": "s1", "src": "media/m1", "kind": "code", "in": 0,
                     "frames": 12, "motion": "info"},
                    {"id": "s4", "src": "media/m4", "kind": "code", "in": 3,
                     "frames": 9, "speed": 6 / 9, "motion": "info"},
                ],
            }
            cut_path = project / "cut.json"
            cut_path.write_text(json.dumps(cut, ensure_ascii=False), encoding="utf-8")
            out_cut = project / "out" / "cut.mov"
            r_cut = run_tool("assemble.py", str(cut_path), "-o", str(out_cut))
            self.assertEqual(r_cut.returncode, 0, r_cut.stdout + r_cut.stderr)
            # 记录路：只留 s1 和 s4（s4 取源 3..9，len=9 原速？注意 record 公式 len=9,out-in=6 是慢放）
            # 用同一条公式的等价参数：s4 使用 out-in=6,len=9 → 源 3 + floor(j*6/9)
            rec = json.loads((project / "edit" / "record.json").read_text(encoding="utf-8"))
            rec["sequence"] = [
                {"shot": "s1", "take": "a", "in": 0, "out": 12, "len": 12, "hold": 0},
                {"shot": "s4", "take": "a", "in": 1, "out": 7, "len": 9, "hold": 0},
            ]
            record.save(rec, project)
            r_rec = self._assemble(project, out_rec, project / "out" / "hs.json")
            from _media import decode
            frames_rec = list(decode(out_rec, pix="rgb24"))
            frames_cut = list(decode(out_cut, pix="rgb24"))
            self.assertEqual(len(frames_rec), len(frames_cut))
            self.assertEqual(len(frames_rec), 21)
            for i, (a, b) in enumerate(zip(frames_rec, frames_cut)):
                self.assertTrue(np.array_equal(a, b), f"第 {i} 帧两条路不同")

    def test_grain_is_shot_local_and_keeps_final_when_shots_move(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            rec = record.load(project)
            rec["look"]["print"].update({"grade": False, "soften": 0.0, "grain": 0.035, "grain_seed": 7})
            record.save(rec, project)
            h1 = project / "out" / "h1.json"
            self._assemble(project, out, h1)
            hashes1 = read_hashes(h1)
            rec = record.load(project)
            seq = rec["sequence"]
            # 互换前两镜：内容和长度都不变，只挪位置
            seq[0], seq[1] = seq[1], seq[0]
            record.save(rec, project)
            h2 = project / "out" / "h2.json"
            r2 = self._assemble(project, out, h2)
            self.assertIn("单镜合成：新合 0 镜，复用 6 镜", r2.stdout)
            self.assertEqual(read_hashes(h2), hashes1)

    def test_legacy_cut_path_uses_same_shot_local_grain(self):
        with tempfile.TemporaryDirectory() as td:
            project, out_rec = self._fixture(td)
            rec = record.load(project)
            rec["look"]["print"].update({"grade": False, "soften": 0.0, "grain": 0.035, "grain_seed": 7})
            rec["sequence"] = rec["sequence"][:2]
            record.save(rec, project)
            self._assemble(project, out_rec, project / "out" / "hs.json")
            cut = {
                "fps": FPS, "size": [W, H],
                "print": {"grade": False, "soften": 0.0, "grain": 0.035, "grain_seed": 7},
                "lens": {"vignette": 0, "ca": 0},
                "shots": [
                    {"id": "s1", "src": "media/m1", "kind": "code", "in": 0, "frames": 12, "motion": "info"},
                    {"id": "s2", "src": "media/m2", "kind": "code", "in": 0, "frames": 12, "motion": "info"},
                ],
            }
            cut_path = project / "cut.json"
            cut_path.write_text(json.dumps(cut), encoding="utf-8")
            out_cut = project / "out" / "cut.mov"
            r = run_tool("assemble.py", str(cut_path), "-o", str(out_cut))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            from _media import decode
            frames_rec = list(decode(out_rec, pix="rgb24"))
            frames_cut = list(decode(out_cut, pix="rgb24"))
            self.assertEqual(len(frames_rec), len(frames_cut))
            for i, (a, b) in enumerate(zip(frames_rec, frames_cut)):
                self.assertTrue(np.array_equal(a, b), f"第 {i} 帧两条路颗粒不同")

    def test_legacy_cut_path_writes_board_caption_into_timeline(self):
        """旧路剪辑表每镜的 caption（板子上的镜头名）要进 timeline.json；超过 20 字的直接拒。"""
        with tempfile.TemporaryDirectory() as td:
            project, _ = self._fixture(td)
            shots = [
                {"id": "s1", "src": "media/m1", "kind": "code", "frames": 12, "motion": "info",
                 "caption": " 满墙的便签 "},
                {"id": "s2", "src": "media/m2", "kind": "code", "frames": 12, "motion": "info"},
            ]
            cut_path = project / "cut.json"
            cut_path.write_text(json.dumps({"fps": FPS, "size": [W, H], "shots": shots}, ensure_ascii=False),
                                encoding="utf-8")
            out_cut = project / "out" / "cut.mov"
            r = run_tool("assemble.py", str(cut_path), "-o", str(out_cut))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            tl = json.loads((project / "out" / "timeline.json").read_text(encoding="utf-8"))
            self.assertEqual([(s["id"], s.get("caption")) for s in tl["shots"]], [("s1", "满墙的便签"), ("s2", "")])
            self.assertEqual(tl["cut"], str(cut_path.resolve()))
            shots[0]["caption"] = "这一镜的名字写得太长了超过二十个字板子上放不下"
            cut_path.write_text(json.dumps({"fps": FPS, "size": [W, H], "shots": shots}, ensure_ascii=False),
                                encoding="utf-8")
            r2 = run_tool("assemble.py", str(cut_path), "-o", str(project / "out" / "cut2.mov"))
            self.assertNotEqual(r2.returncode, 0, r2.stdout + r2.stderr)
            self.assertIn("caption", r2.stdout + r2.stderr)

    def test_film_original_bypasses_look_and_lens(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            rec = record.load(project)
            rec["media"]["m1"]["made"] = {"by": "film", "version": "v0"}
            rec["look"]["print"].update({"grade": False, "soften": 0.0, "grain": 0.035, "grain_seed": 7})
            rec["look"]["lens"] = {"vignette": 0.2, "ca": 0}
            record.save(rec, project)
            h1 = project / "out" / "h1.json"
            self._assemble(project, out, h1)
            first = read_hashes(h1)
            rec = record.load(project)
            rec["look"]["print"]["grain"] = 0.08
            rec["look"]["lens"] = {"vignette": 0.4, "ca": 0}
            record.save(rec, project)
            h2 = project / "out" / "h2.json"
            self._assemble(project, out, h2)
            second = read_hashes(h2)
            self.assertEqual(second["s1"]["final"], first["s1"]["final"])
            self.assertEqual(second["s1"]["sha256"], first["s1"]["sha256"])
            self.assertNotEqual(second["s2"]["final"], first["s2"]["final"])

    def test_record_audio_mix_cached_and_reused_when_music_unchanged(self):
        with tempfile.TemporaryDirectory() as td:
            project, out = self._fixture(td)
            music = project / "music.wav"
            r = subprocess.run([
                FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i",
                "sine=frequency=330:sample_rate=48000:duration=1", "-ac", "2", str(music),
            ], capture_output=True)
            self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
            rec = record.load(project)
            rec["sound"] = {"music": {"file": "music.wav"}, "offset": 0, "clip_audio": False}
            record.save(rec, project)
            h1 = project / "out" / "h1.json"
            self._assemble(project, out, h1)
            self.assertIsNotNone(astream(probe(out)))
            cache_dir = project / "edit" / "audio"
            files = sorted(p for p in cache_dir.iterdir() if p.suffix == ".wav")
            self.assertEqual(len(files), 1)
            before = (files[0].stat().st_mtime_ns, files[0].read_bytes())
            time.sleep(0.02)
            h2 = project / "out" / "h2.json"
            self._assemble(project, out, h2)
            self.assertEqual(read_hashes(h2), read_hashes(h1))
            after = (files[0].stat().st_mtime_ns, files[0].read_bytes())
            self.assertEqual(after, before)


class MediaFormulaTest(unittest.TestCase):
    def _seq(self, td: str):
        d = Path(td) / "seq"
        d.mkdir()
        for i in range(5):
            a = np.full((8, 8, 3), (i * 40, i * 30, i * 20), dtype=np.uint8)
            Image.fromarray(a, "RGB").save(d / f"f{i:04d}.png")
        return d

    def test_slow_formula_and_hold(self):
        with tempfile.TemporaryDirectory() as td:
            src = Source(self._seq(td), 24)
            vals = [int(fr[0, 0, 0]) for fr in src.frames_range(0, 4, 6, hold=2)]
            # 公式：j=0..5 → floor(j*4/6) = 0,0,1,2,2,3；停 2 帧停在 3
            self.assertEqual(vals, [0, 0, 40, 80, 80, 120, 120, 120])
            # 旧的 frames(start,count,speed) 走同一份公式：0.75 倍速 4 帧=源 3 帧
            legacy = [int(fr[0, 0, 0]) for fr in src.frames(0, 4, 0.75)]
            self.assertEqual(legacy, [0, 0, 40, 80])

    def test_out_of_range_rejected_not_clamped(self):
        with tempfile.TemporaryDirectory() as td:
            src = Source(self._seq(td), 24)
            with self.assertRaises(CtvError) as cm:
                list(src.frames_range(0, 6, 4))
            self.assertIn("越界", str(cm.exception))
            with self.assertRaises(CtvError) as cm2:
                list(src.frames(3, 4, 1.0))
            self.assertIn("越界", str(cm2.exception))
            with self.assertRaises(CtvError):
                list(src.frames_range(-1, 3, 2))


if __name__ == "__main__":
    unittest.main()
