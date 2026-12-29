#!/usr/bin/env python3
"""gen.py --resume 的离线验收：截住子进程和 HTTP，不发任何真实生成请求。

覆盖：
- 每个适配器带 --resume 时绝不创建（命令里没有 create、请求里没有 POST）；
- Seedance / H3 / HappyWan / ark:seedance 续等时发的是带旧任务号的查询；
- 不支持的通道在发出任何命令/请求之前非 0 退出，报错含任务号；
- 不带 --resume 时原有行为不变：create 返回后任务号立刻落进 calls.jsonl，
  再模拟超时，报错里给出完整的续等命令。
"""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.request
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import gen  # noqa: E402
from providers import REGISTRY  # noqa: E402

ALL_ENV = {
    "SEEDANCE_API_KEY": "test-seedance",
    "MOPASS_API_KEY": "test-mopass",
    "MOPASS_IMAGE_AUTH": "test-image-auth",
    "ARK_API_KEY": "test-ark",
    "DASHSCOPE_API_KEY": "test-dashscope",
    "BACH_API_KEY": "test-bach",
    "OPENAI_API_KEY": "test-openai",
    "OPENROUTER_API_KEY": "test-openrouter",
    "ELEVENLABS_API_KEY": "test-eleven",
}
RESUMABLE = {"mopass:seedance", "mopass:h3", "mopass:happywan", "dashscope:happywan", "ark:seedance", "bach:video"}


class _Out(io.StringIO):
    """gen.py 会调 sys.stdout.reconfigure(line_buffering=True)，StringIO 没这个方法。"""

    def reconfigure(self, **kwargs):
        pass


class _Completed:
    def __init__(self, returncode=0, stdout="", stderr=""):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


class _FakeResp(io.BytesIO):
    def __init__(self, body=b"", status=200):
        super().__init__(body)
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class GenResumeTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.cfg = self.root / "config.json"
        self.cfg.write_text("{}", encoding="utf-8")

    def setup_case(self, job, name="shot", subdir="case"):
        proj = self.root / subdir
        proj.mkdir(parents=True, exist_ok=True)
        jobs = proj / "jobs.json"
        jobs.write_text(json.dumps({name: job}, ensure_ascii=False), encoding="utf-8")
        return proj, jobs

    def calls(self, proj: Path) -> list[dict]:
        p = proj / "gen" / "calls.jsonl"
        if not p.exists():
            return []
        return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]

    def default_sub(self, cmd):
        return _Completed(0, "")

    def default_http(self, method, url):
        if method == "POST":
            if url.endswith("/v2/video_generation"):
                body = {"task_id": "NEW-H3"}
            elif url.endswith("/contents/generations/tasks"):
                body = {"id": "NEW-ARK"}
            elif "video-synthesis" in url:
                body = {"output": {"task_id": "NEW-HW"}}
            elif url.endswith("/video/v2"):
                body = {"code": 200, "data": {"task_id": "NEW-BACH"}}
            elif "openrouter.ai" in url:
                return _FakeResp(b"data: [DONE]\n", 200)
            elif "/images/generations" in url or "/images/edits" in url:
                return _FakeResp(json.dumps({"error": {"message": "unexpected create"}}).encode(), 400)
            else:
                return _FakeResp(json.dumps({"error": "unexpected POST"}).encode(), 400)
            return _FakeResp(json.dumps(body).encode(), 200)
        if "/v2/query/video_generation/" in url:
            body = {"status": "succeeded", "content": {"url": "https://cdn.example/out.mp4"}}
        elif "/contents/generations/tasks/" in url:
            body = {"status": "succeeded", "content": {"video_url": "https://cdn.example/out.mp4"}, "model": "test-model"}
        elif "/api/v1/tasks/" in url:
            body = {"output": {"task_status": "SUCCEEDED", "video_url": "https://cdn.example/out.mp4"}, "model": "test-model"}
        elif "/video/v2/" in url:
            body = {"code": 200, "data": {"status": "TASK_SUCCEEDED", "video_url": "https://cdn.example/out.mp4", "usage": {"video_output": 5}}}
        else:
            body = {"error": "unexpected GET"}
        return _FakeResp(json.dumps(body).encode(), 200)

    def run_cli(self, proj, jobs, name="shot", extra=(), env=None, sub_handler=None, http_handler=None):
        stdout, stderr = _Out(), io.StringIO()
        commands, requests = [], []

        def fake_run(cmd, *args, **kwargs):
            commands.append([str(c) for c in cmd])
            if sub_handler is not None:
                return sub_handler(cmd, *args, **kwargs)
            return self.default_sub(cmd)

        def fake_urlopen(req, *args, **kwargs):
            if isinstance(req, str):
                requests.append(("DOWNLOAD", req))
                return _FakeResp(b'\0\0\0\x18ftypisom')
            method, url = req.get_method(), req.full_url
            requests.append((method, url))
            if http_handler is not None:
                return http_handler(method, url, req, *args, **kwargs)
            return self.default_http(method, url)

        argv = ["gen.py", str(proj), str(jobs), name, *extra, "--config", str(self.cfg)]
        with mock.patch.object(sys, "argv", argv), \
                mock.patch.object(gen, "missing_paths", lambda ad: []), \
                mock.patch.object(gen, "local_codex_ok", lambda: (True, "ok")), \
                mock.patch("subprocess.run", side_effect=fake_run), \
                mock.patch('providers.common._check_media_url'), \
                mock.patch('urllib.request.OpenerDirector.open', side_effect=lambda req, **kw: fake_urlopen(req.full_url)), \
                mock.patch('providers.common.open_provider', side_effect=fake_urlopen), \
                mock.patch("time.sleep", lambda *_: None), \
                mock.patch.dict(os.environ, {**ALL_ENV, **(env or {})}, clear=False), \
                redirect_stdout(stdout), redirect_stderr(stderr):
            rc = gen.main()
        return rc, stdout.getvalue(), stderr.getvalue(), requests, commands

    def test_h3_bad_download_retains_task_and_resume_command(self):
        proj, jobs = self.setup_case({'kind': 'vid.t2v', 'provider': 'mopass:h3', 'prompt': 'boat'})
        with mock.patch('providers.common._check_media', side_effect=gen.GenError('下载内容不是视频。', sent=True)):
            rc, out, err, requests, _ = self.run_cli(proj, jobs)
        self.assertEqual(rc, 1)
        self.assertEqual([m for m, _ in requests], ['POST', 'GET', 'DOWNLOAD'])
        self.assertIn('--resume NEW-H3', err)
        self.assertEqual(self.calls(proj)[0]['task_id'], 'NEW-H3')

    def test_00_seedance_resume_queries_old_task(self):
        proj, jobs = self.setup_case({"kind": "seedance", "prompt": "一个测试镜头"}, subdir="seedance-resume")
        rc, out, err, requests, commands = self.run_cli(
            proj, jobs, extra=("--resume", "OLD-SEEDANCE-42"))
        self.assertEqual(commands, [])
        self.assertEqual([m for m, _ in requests], ['GET', 'DOWNLOAD'])
        self.assertTrue(requests[0][1].endswith('/OLD-SEEDANCE-42'))
        self.assertEqual(rc, 0, f"Seedance 续等失败：{err}\n{out}")
        recs = self.calls(proj)
        self.assertTrue(any(r.get("task_id") == "OLD-SEEDANCE-42" and r.get("status") == "ok" for r in recs), recs)

    def test_01_every_adapter_resume_never_creates(self):
        cat = gen.load_catalog()
        cap_order = ("vid.t2v", "img.gen", "aud.music", "aud.sfx", "aud.tts", "vid.i2v", "img.ref", "vid.flf")
        for i, aid in enumerate(sorted(REGISTRY)):
            with self.subTest(adapter=aid):
                caps = cat["adapters"][aid]["caps"]
                cap = next(c for c in cap_order if c in caps)
                proj, jobs = self.setup_case(
                    {"kind": cap, "provider": aid, "prompt": "test"}, subdir=f"all-{i}-{aid.replace(':', '-')}")
                tid = f"OLD-{aid.replace(':', '-').upper()}-01"
                rc, out, err, requests, commands = self.run_cli(proj, jobs, extra=("--resume", tid))
                self.assertFalse(any("create" in c for c in commands),
                                 f"{aid} 续等发出了 create 命令：{commands}")
                self.assertFalse(any(m == "POST" for m, _ in requests),
                                 f"{aid} 续等发出了 POST 创建请求：{requests}")
                if aid in RESUMABLE:
                    self.assertEqual(rc, 0, f"{aid} 续等应该成功：{err}\n{out}")
                    self.assertTrue(any(m == 'GET' and tid in url for m, url in requests), requests)
                    recs = self.calls(proj)
                    self.assertTrue(any(r.get("task_id") == tid for r in recs), recs)
                else:
                    self.assertNotEqual(rc, 0, f"{aid} 不支持续等，应该非 0 退出")
                    self.assertIn("这个通道不支持接着等", err, f"{aid} 报错没写清不支持：{err}")
                    self.assertIn(tid, err, f"{aid} 报错没含任务号：{err}")
                    self.assertIn("没有重发", err, f"{aid} 报错没写没有重发：{err}")
                    self.assertEqual(commands, [], f"{aid} 拒续等前已经发了子进程命令：{commands}")
                    self.assertEqual(requests, [], f"{aid} 拒续等前已经发了请求：{requests}")

    def test_invalid_resume_precedes_any_dispatch(self):
        for aid in sorted(RESUMABLE):
            for i, tid in enumerate(('', ' \t', 'wrong/id', 'x' * 257, 'sk-' + 'a' * 17)):
                with self.subTest(adapter=aid, case=i):
                    proj, jobs = self.setup_case({'kind': 'vid.t2v', 'provider': aid, 'prompt': 'test'},
                                                 subdir=f'invalid-{aid.replace(":", "-")}-{i}')
                    rc, _, err, requests, commands = self.run_cli(proj, jobs, extra=('--resume', tid))
                    self.assertEqual([m for m, _ in requests], [])
                    self.assertEqual(commands, [])
                    self.assertNotEqual(rc, 0)
                    self.assertIn('没有拿到上次的任务号', err)
                    self.assertIn('gen/calls.jsonl', err)
                    self.assertIn('task_id', err)
                    self.assertFalse((proj / 'gen').exists())

    def test_lost_receipt_then_extract_empty_task_id(self):
        proj, jobs = self.setup_case({'kind': 'seedance', 'prompt': 'boat'})
        def lost(*args, **kwargs):
            raise ConnectionResetError()
        rc, _, _, first, _ = self.run_cli(proj, jobs, http_handler=lost)
        self.assertEqual(rc, 1)
        before = self.calls(proj)
        tid = before[-1].get('task_id') or ''
        self.assertEqual(tid, '')
        rc, _, err, second, _ = self.run_cli(proj, jobs, extra=('--resume', tid))
        self.assertEqual([m for m, _ in first + second], ['POST'])
        self.assertNotEqual(rc, 0)
        self.assertIn('扣过', err)
        self.assertEqual(self.calls(proj), before)

    def test_duplicate_names_reject_whole_batch(self):
        job = {'kind': 'vid.t2v', 'provider': 'mopass:h3', 'prompt': 'boat'}
        proj, jobs = self.setup_case(job)
        jobs.write_text(json.dumps({'shot': job, 'next': job}))
        for names in [('shot',), ('next', 'shot')]:
            with self.subTest(names=names):
                rc, _, err, requests, commands = self.run_cli(proj, jobs, extra=names)
                self.assertEqual([m for m, _ in requests], [])
                self.assertNotEqual(rc, 0)
                self.assertIn('重复', err)
                self.assertFalse(self.calls(proj) or commands)
        rc, _, _, requests, _ = self.run_cli(proj, jobs, extra=('next',))
        self.assertEqual(rc, 0)
        self.assertEqual(sum(m == 'POST' for m, _ in requests), 2)

    def test_02_create_records_task_id_before_wait_and_timeout_gives_resume_command(self):
        proj, jobs = self.setup_case({"kind": "seedance", "prompt": "超时测试"}, subdir="seedance-create-timeout")
        snapshots = []

        def http_handler(method, url, *args, **kwargs):
            if method == 'POST':
                return _FakeResp(b'{"id":"NEW-777"}')
            snapshots.append(self.calls(proj))
            raise TimeoutError()

        rc, out, err, requests, commands = self.run_cli(proj, jobs, http_handler=http_handler)
        self.assertEqual(rc, 1)
        self.assertEqual([m for m, _ in requests], ['POST', 'GET'])
        self.assertTrue(requests[1][1].endswith('/NEW-777'))
        during = snapshots[0]
        self.assertTrue(
            any(r.get("task_id") == "NEW-777" and r.get("status") == "created" for r in during),
            f"create 返回后、wait 开始前，calls.jsonl 里还没有任务号：{during}")
        self.assertTrue(any("--resume NEW-777" in err for _ in [0]),
                        f"超时报错里没有完整续等命令：{err}")
        self.assertIn(str(proj), err)
        self.assertIn(str(jobs), err)
        self.assertIn("shot", err)
        recs = self.calls(proj)
        self.assertTrue(any(r.get("task_id") == "NEW-777" and r.get("status") == "failed" for r in recs), recs)

    def test_03_seedance_deadline_reports_resume_command(self):
        proj, jobs = self.setup_case({'kind': 'seedance', 'prompt': '超时'}, subdir='seedance-deadline')
        rc, out, err, requests, commands = self.run_cli(proj, jobs, extra=('--timeout', '0'),
            http_handler=lambda *a, **kw: _FakeResp(b'{"id":"NEW-888"}'))
        self.assertEqual(rc, 1)
        self.assertIn("--resume NEW-888", err)
        self.assertIn("别重发", err)

    def test_04_task_id_survives_kill_after_create(self):
        proj, jobs = self.setup_case({"kind": "seedance", "prompt": "被杀"}, subdir="seedance-killed")

        class Killed(BaseException):
            pass

        def http_handler(method, *args, **kwargs):
            if method == 'POST':
                return _FakeResp(b'{"id":"NEW-KILL"}')
            raise Killed()

        with self.assertRaises(Killed):
            self.run_cli(proj, jobs, http_handler=http_handler)
        recs = self.calls(proj)
        self.assertTrue(any(r.get("task_id") == "NEW-KILL" for r in recs),
                        f"进程被杀后 calls.jsonl 里应该还能找到任务号：{recs}")

    def test_05_resumable_channels_timeout_show_full_resume_command(self):
        cat = gen.load_catalog()
        for aid in ("mopass:seedance", "mopass:h3", "mopass:happywan", "ark:seedance"):
            with self.subTest(adapter=aid):
                caps = cat["adapters"][aid]["caps"]
                cap = "vid.t2v" if "vid.t2v" in caps else "vid.i2v"
                job = {"kind": cap, "provider": aid, "prompt": "超时"}
                if cap == "vid.i2v":
                    job["first_frame"] = "frame.png"
                    (self.root / "frame.png").write_bytes(b"png")
                proj, jobs = self.setup_case(job, subdir=f"timeout-{aid.replace(':', '-')}")

                def http_handler(method, url, req, *args, **kwargs):
                    # HappyWan 的循环先查一次再按 RUNNING 起算超时
                    if method == "GET":
                        if "/v2/query/video_generation/" in url:
                            return _FakeResp(json.dumps({"status": "running"}).encode(), 200)
                        if "/contents/generations/tasks/" in url:
                            return _FakeResp(json.dumps({"status": "running"}).encode(), 200)
                        if "/api/v1/tasks/" in url:
                            return _FakeResp(json.dumps({"output": {"task_status": "RUNNING"}}).encode(), 200)
                    return self.default_http(method, url)

                tid = f"OLD-TIMEOUT-{aid.replace(':', '-')}"
                rc, out, err, requests, commands = self.run_cli(
                    proj, jobs, extra=("--resume", tid, "--timeout", "0"),
                    http_handler=http_handler)
                self.assertEqual(rc, 1)
                self.assertFalse(any(m == "POST" for m, _ in requests), f"{aid} 续等超时前发了 POST：{requests}")
                self.assertIn(f"--resume {tid}", err, f"{aid} 超时报错里没有完整续等命令：{err}")
                self.assertIn(str(proj), err)
                self.assertIn(str(jobs), err)


if __name__ == "__main__":
    unittest.main()
