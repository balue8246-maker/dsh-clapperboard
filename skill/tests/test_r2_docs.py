#!/usr/bin/env python3
"""R2 技能文档回归：只断言会坏的事实（脚本路径、参数名、字段名、logger）。

不断言整句文案。`uiframe.py` / `ui-frame.md` 由并行分支新增：这里只查文档有没有指向它们，不查文件在不在。
"""
from __future__ import annotations

import logging
import re
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "skill"
SCRIPTS = SKILL / "scripts"
REFS = SKILL / "references"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))


def help_text(script: str, *args: str) -> str:
    r = subprocess.run([sys.executable, str(SCRIPTS / script), *args, "--help"],
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise AssertionError(f"{script} {' '.join(args)} --help 退出 {r.returncode}：{r.stderr[-300:]}")
    return r.stdout + r.stderr


class ScoreFontLog(unittest.TestCase):
    def test_plt_silences_font_manager_logger_only(self):
        import score
        logger = logging.getLogger("matplotlib.font_manager")
        old = logger.level
        logger.setLevel(logging.WARNING)
        fake = types.ModuleType("matplotlib")
        fake.use = lambda *a, **k: None
        fm = types.ModuleType("matplotlib.font_manager")

        class _FM:
            def addfont(self, *a, **k):
                pass

        class _FP:
            def __init__(self, **k):
                pass

            def get_name(self):
                return "Fake"
        fm.fontManager = _FM()
        fm.FontProperties = _FP
        fake.font_manager = fm
        fake.rcParams = {}
        plt = types.ModuleType("matplotlib.pyplot")
        mods = {"matplotlib": fake, "matplotlib.font_manager": fm, "matplotlib.pyplot": plt}
        saved = {k: sys.modules.get(k) for k in mods}
        try:
            sys.modules.update(mods)
            score._plt()
            self.assertEqual(logger.level, logging.ERROR)
        finally:
            logger.setLevel(old)
            for k, v in saved.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v


class CheckDurExact(unittest.TestCase):
    """文档说 `--dur` 是精确片长（±1 帧、帧数 = round(dur×24)），不是范围：拿 1.000s 小片实测。"""

    def test_dur_is_exact_target_not_a_range(self):
        ff = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "one.mp4"
            cmd = [ff, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=640x360:r=24",
                   "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "1", "-map", "0:v:0", "-map", "1:a:0",
                   "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-pix_fmt", "yuv420p",
                   "-c:a", "aac", "-b:a", "64k", "-shortest",
                   "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                   "-color_range", "tv", str(clip)]
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(r.returncode, 0, r.stderr[-300:])
            base = [sys.executable, str(SCRIPTS / "check.py"), str(clip), "--fps", "24", "--size", "640x360"]
            ok = subprocess.run(base + ["--dur", "1.0"], capture_output=True, text=True, timeout=120).stdout
            self.assertIn("PASS  时长", ok)
            self.assertIn("PASS  帧数", ok)
            bad = subprocess.run(base + ["--dur", "1.5"], capture_output=True, text=True, timeout=120).stdout
            self.assertIn("FAIL  时长", bad)
            self.assertIn("FAIL  帧数", bad)


class RefsAndFlags(unittest.TestCase):
    def test_referenced_skill_scripts_exist(self):
        refs = []
        for p in [SKILL / "SKILL.md", *sorted(REFS.glob("*.md"))]:
            refs += [(p, m) for m in re.findall(r"scripts/([A-Za-z0-9_]+\.(?:py|mjs))", p.read_text())]
        pending = {"uiframe.py"}          # 并行分支（sk-compose）新增，合入前不要求存在
        for p, name in refs:
            if name in pending:
                continue
            self.assertTrue((SCRIPTS / name).exists(), f"{p.name} 指向不存在的 scripts/{name}")

    def test_uiframe_pointer_in_form_docs(self):
        for name in ("SKILL.md", "references/form-lock.md", "references/ui-film.md"):
            t = (SKILL / name).read_text()
            self.assertIn("uiframe.py", t, f"{name} 没指向 uiframe.py")
            self.assertIn("ui-frame.md", t, f"{name} 没指向 ui-frame.md")

    def test_documented_flags_exist(self):
        cases = {
            ("audience.py", "beats"): ["--timeline", "--max-span"],
            ("audience.py", "pack"): ["--timeline", "--out"],
            ("bridges.py", "lint"): ["--hold-end", "--hold-new", "--cps"],
            ("bridges.py", "pace"): ["--hold-end", "--hold-new", "--cps"],
            ("bridges.py", "pack"): ["--timeline", "--out"],
            ("score.py", "analyze"): ["--out", "--png", "--bpm", "--hits"],
            ("score.py", "conform"): ["--to", "--anchor", "--timeline", "--report", "--out", "--max-stretch",
                                      "--bars-only", "--allow-miss", "--png"],
            ("score.py", "snap"): ["--timeline", "--music", "--offset", "--out"],
            ("check.py",): ["--dur", "--lufs", "--timeline", "--max-mb", "--cut", "--report"],
            ("halfcut.py",): ["--timeline", "--cut", "--md"],
        }
        for key, flags in cases.items():
            h = help_text(*key)
            for f in flags:
                self.assertIn(f, h, f"{' '.join(key)} --help 没有 {f}")

    def test_blind_watch_example_fields_match_scripts(self):
        t = (REFS / "blend.md").read_text()
        for field in ('"beats"', '"head"', '"tail"', '"viewer_gets"', '"hands_to"', '"because"',
                      '"pack"', '"cuts"', '"stuck"', '"early"'):
            self.assertIn(field, t, f"blend.md 盲看例子缺字段 {field}")
        import audience
        import bridges
        self.assertTrue(hasattr(audience, "cmd_beats") and hasattr(audience, "cmd_pack") and hasattr(audience, "cmd_score"))
        self.assertTrue(hasattr(bridges, "lint") and hasattr(bridges, "pack") and hasattr(bridges, "score"))

    def test_no_tonight_director_codes_or_report_paths(self):
        for p in [SKILL / "SKILL.md", *sorted(REFS.glob("*.md")), *sorted((SKILL / "templates").rglob("*.md"))]:
            t = p.read_text()
            for bad in ("intro2-", "clapperboard-shots", "kimi3", "opus2", "ds2"):
                self.assertNotIn(bad, t, f"{p.relative_to(ROOT)} 出现了 {bad}")


if __name__ == "__main__":
    unittest.main()
