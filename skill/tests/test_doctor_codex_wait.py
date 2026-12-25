"""doctor.py 的本地项检测：`codex login status` 挂住不返回时，检测要在限时内给出结果，不能跟着挂住。"""
import importlib.util
import os
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("doctor", HERE.parent / "scripts" / "doctor.py")
doctor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(doctor)


def run_detect(fake_codex: str, wait: str = "1") -> tuple[dict, float]:
    with tempfile.TemporaryDirectory() as d:
        exe = Path(d) / "codex"
        exe.write_text(fake_codex)
        exe.chmod(exe.stat().st_mode | stat.S_IXUSR)
        # 检测脚本会把系统目录排到 PATH 前面；把那一行换掉，保证用到的是假的 codex。
        script = "\n".join(line for line in doctor.detect_script(None).splitlines() if not line.startswith("export PATH="))
        env = dict(os.environ, PATH=f"{d}:/usr/bin:/bin", CTV_CODEX_WAIT=wait)
        t0 = time.time()
        out = subprocess.run(["bash", "-c", script], capture_output=True, text=True, env=env, timeout=60).stdout
        took = time.time() - t0
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line), took


class CodexStatusWait(unittest.TestCase):
    def test_hanging_status_times_out(self):
        got, took = run_detect('#!/bin/sh\ncase "$*" in "login --help") echo "status";; "login status") sleep 30;; esac\n')
        self.assertEqual(got.get("codex_login"), "timeout")
        self.assertLess(took, 15)

    def test_hanging_on_the_first_question_times_out_too(self):
        """有的机器上 codex 连 --help 都不回；以前这一问没有限时，整次自检跟着卡死。"""
        got, took = run_detect('#!/bin/sh\nexec sleep 30\n')
        self.assertEqual(got.get("codex_login"), "timeout")
        self.assertIn("arch", got)
        self.assertLess(took, 15)

    def test_what_was_found_before_the_limit_is_kept(self):
        with mock.patch.object(doctor, "detect_script", return_value="echo host=here\nexec sleep 30\n"):
            got = doctor.detect(None, timeout=1)
        self.assertEqual((got["host"], got["_where"]), ("here", "本机"))

    def test_logged_in_and_not(self):
        got, _ = run_detect('#!/bin/sh\ncase "$*" in "login --help") echo "status";; "login status") exit 0;; esac\n')
        self.assertEqual(got.get("codex_login"), "yes")
        got, _ = run_detect('#!/bin/sh\ncase "$*" in "login --help") echo "status";; "login status") exit 1;; esac\n')
        self.assertEqual(got.get("codex_login"), "no")


if __name__ == "__main__":
    unittest.main()
