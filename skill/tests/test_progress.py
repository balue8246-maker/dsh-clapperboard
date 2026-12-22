#!/usr/bin/env python3
"""progress.py：脚本写给板子看的那一行进度（<项目目录>/.cb-progress.json）。离线，不发任何请求。

覆盖：
- note 写的是一行白话 + 时刻 +（可选）还会闷头等几秒；超长截到 40 字；写不成返回 False、不抛错；
- 说法不带能力代号、任务名、英文；
- gen.py 真跑一个任务：等的时候文件里是「在出一段视频」并带着最多等几秒，回来以后是「一段视频出好了」；
  没出成是「有一段视频没出成」；dry-run 一个字不写。
"""
from __future__ import annotations

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import progress  # noqa: E402
import test_gen_resume as base  # noqa: E402


def read(proj: Path):
    p = Path(proj) / progress.NAME
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


class ProgressNoteTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.proj = Path(self._tmp.name)

    def test_00_note_is_one_line_with_a_time(self):
        self.assertTrue(progress.note(self.proj, "  在把镜头\n接起来  "))
        rec = read(self.proj)
        self.assertEqual(rec["say"], "在把镜头 接起来")
        self.assertRegex(rec["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertNotIn("wait", rec)
        self.assertTrue(progress.note(self.proj, "字" * 90, wait=899.6))
        rec = read(self.proj)
        self.assertEqual(len(rec["say"]), 40)
        self.assertEqual(rec["wait"], 900)
        self.assertEqual([p.name for p in self.proj.iterdir()], [progress.NAME], "只留这一个文件，不留临时文件")

    def test_01_never_in_the_way(self):
        self.assertFalse(progress.note(self.proj / "没有这个目录", "在出一张画面"))
        self.assertFalse(progress.note(self.proj, "   "))
        self.assertFalse(progress.note(None, "在出一张画面"))
        self.assertIsNone(read(self.proj))

    def test_02_words_are_plain(self):
        said = []
        for cap in ("img.gen", "img.ref", "vid.i2v", "vid.flf", "vid.t2v", "aud.music", "aud.sfx", "aud.tts", "new.cap", None):
            for status in (None, "ok", "failed"):
                ok = progress.start(self.proj, cap, 900) if status is None else progress.done(self.proj, cap, status)
                self.assertTrue(ok)
                said.append(read(self.proj)["say"])
        for say in said:
            self.assertIsNone(re.search(r"[A-Za-z0-9_.]", say), f"白话里不带代号：{say}")
        self.assertIn("在出一张画面", said)
        self.assertIn("一段视频出好了", said)
        self.assertIn("有一段配乐没出成", said)
        self.assertIn("在出一样东西", said)


class ProgressGenTest(unittest.TestCase):
    """gen.py 真跑时写进度：借 test_gen_resume 的离线台子（截住子进程和 HTTP）。"""

    def setUp(self):
        self.h = base.GenResumeTest("test_00_seedance_resume_queries_old_task")
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)

    def test_00_waiting_then_done(self):
        proj, jobs = self.h.setup_case({"kind": "seedance", "prompt": "一个测试镜头"}, subdir="progress-ok")
        during = []

        def http_handler(method, url, *args, **kwargs):
            during.append(read(proj))
            return self.h.default_http(method, url)

        rc, out, err, requests, commands = self.h.run_cli(proj, jobs, extra=("--timeout", "600"), http_handler=http_handler)
        self.assertEqual(rc, 0, f"{err}\n{out}")
        self.assertTrue(during and during[0], "等模型的时候进度文件已经在了")
        self.assertEqual(during[0]["say"], "在出一段视频")
        self.assertEqual(during[0]["wait"], 600, "带着这个任务最多等几秒，板子据此知道它还活着")
        after = read(proj)
        self.assertEqual(after["say"], "一段视频出好了")
        self.assertNotIn("wait", after)

    def test_01_failed_says_so(self):
        proj, jobs = self.h.setup_case({"kind": "seedance", "prompt": "失败测试"}, subdir="progress-fail")

        def http_handler(method, url, *args, **kwargs):
            return base._FakeResp(json.dumps({"error": {"message": "nope"}}).encode(), 400)

        rc, out, err, requests, commands = self.h.run_cli(proj, jobs, http_handler=http_handler)
        self.assertNotEqual(rc, 0)
        self.assertEqual(read(proj)["say"], "有一段视频没出成")

    def test_02_dry_run_writes_nothing(self):
        proj, jobs = self.h.setup_case({"kind": "seedance", "prompt": "只看路由"}, subdir="progress-dry")
        rc, out, err, requests, commands = self.h.run_cli(proj, jobs, extra=("--dry-run",))
        self.assertEqual(rc, 0, f"{err}\n{out}")
        self.assertIsNone(read(proj))


if __name__ == "__main__":
    unittest.main()
