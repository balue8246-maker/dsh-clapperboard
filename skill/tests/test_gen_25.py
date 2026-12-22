#!/usr/bin/env python3
"""Seedance 2.5 离线验收：假接口 / 截住子进程，绝不发真实生成请求。

覆盖：
- 六种新字段（reference_videos、task/target_video、draft/from_draft、seed、region、camera_lock）
  在 mopass:seedance / ark:seedance 两条适配器上的请求体逐字段正确；
- 型号 / 时长 / 段数 / edit 目标 / 互斥组合 / 不认识字段在发请求前被拒，报错带限制数字；
- 本地参考视频没配 upload_cmd 被拒，配了就用 upload_cmd 返回的公网地址；
- 短镜规划 plan_edit_window 的够长 / 凑够 / 不可行 / 禁用区间四种情况；
- calls.jsonl 完整提示词、全部参考摘要、请求和返回的种子、任务号、样片号、型号、时长、是否样片，
  不出现上传链接里的令牌；
- 老任务文件（不带新字段）请求体和改之前逐字节一样；
- --dry-run 打印完整请求体并把地址里的令牌打码。
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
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
from providers import common  # noqa: E402

_REAL_RUN = subprocess.run
_ALL_ENV = {
    "SEEDANCE_API_KEY": "test-seedance-secret",
    "MOPASS_API_KEY": "test-mopass-secret",
    "MOPASS_IMAGE_AUTH": "test-image-secret",
    "ARK_API_KEY": "test-ark-secret",
    "OPENAI_API_KEY": "test-openai",
    "OPENROUTER_API_KEY": "test-openrouter",
    "ELEVENLABS_API_KEY": "test-eleven",
}


class _Out(io.StringIO):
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


class Seedance25Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._fixtures_tmp = tempfile.TemporaryDirectory()
        fdir = Path(cls._fixtures_tmp.name)
        cls.fixtures = {}
        for key, secs in (("v1", 1.0), ("v2", 2.5), ("v4", 4.5), ("v10", 10.5),
                          ("v16", 16.5), ("v31", 31.0)):
            p = fdir / f"{key}.mp4"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=64x64:r=24",
                 "-t", str(secs), "-c:v", "libx264", "-pix_fmt", "yuv420p", str(p)],
                check=True, capture_output=True, text=True)
            cls.fixtures[key] = p

    @classmethod
    def tearDownClass(cls):
        cls._fixtures_tmp.cleanup()

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.cfg = self.root / "config.json"
        self.cfg.write_text("{}", encoding="utf-8")
        self.ark_seed = 77777
        self.mopass_seed = 88888
        self.task_id = "TASK-25-001"
        self.http_bodies = []
        self.requests = []
        self.commands = []
        self.last = None

    def place(self, proj: Path, fixture_key: str, rel: str) -> str:
        dst = proj / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self.fixtures[fixture_key], dst)
        return rel

    def setup_case(self, job, name="shot", subdir="case", config=None):
        proj = self.root / subdir
        proj.mkdir(parents=True, exist_ok=True)
        jobs = proj / "jobs.json"
        jobs.write_text(json.dumps({name: job}, ensure_ascii=False), encoding="utf-8")
        self.cfg.write_text(json.dumps(config or {}, ensure_ascii=False), encoding="utf-8")
        return proj, jobs

    def calls(self, proj: Path) -> list[dict]:
        p = proj / "gen" / "calls.jsonl"
        if not p.exists():
            return []
        return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]

    def default_sub(self, cmd, *args, **kwargs):
        cmd = [str(c) for c in cmd]
        if cmd and Path(cmd[0]).name == "ffprobe":
            return _REAL_RUN(cmd, *args, **kwargs)
        if cmd and cmd[0] in ("echo", "printf"):
            return _Completed(0, (cmd[1] if len(cmd) > 1 else "") + "\n")
        if cmd and cmd[0] == "codex":
            return _Completed(0, "")
        return _Completed(0, "")

    def default_http(self, req, *args, **kwargs):
        if isinstance(req, str):
            self.requests.append(("DOWNLOAD", req))
            return _FakeResp(b"fake-mp4")
        method, url = req.get_method(), req.full_url
        data = req.data
        self.requests.append((method, url, data))
        if method == "POST":
            body = json.loads(data.decode("utf-8")) if data else None
            self.http_bodies.append(body)
            if "/contents/generations/tasks" in url:
                return _FakeResp(json.dumps({"id": self.task_id}).encode("utf-8"), 200)
            return _FakeResp(json.dumps({"error": "unexpected POST"}).encode("utf-8"), 400)
        if method == "GET":
            if "gateway.example" in url and "/contents/generations/tasks/" in url:
                payload = {"status": "succeeded", "seed": self.mopass_seed, "duration": 5,
                           "content": {"video_url": "https://cdn.example/out.mp4"}}
            else:
                payload = {"status": "succeeded", "seed": self.ark_seed, "duration": 5,
                           "model": "doubao-seedance-2-5-260628",
                           "content": {"video_url": "https://cdn.example/out.mp4"}}
            return _FakeResp(json.dumps(payload).encode("utf-8"), 200)
        return _FakeResp(b"{}", 200)

    def run_cli(self, proj, jobs, name="shot", extra=(), env=None, sub_handler=None, http_handler=None):
        stdout, stderr = _Out(), io.StringIO()
        self.http_bodies, self.requests, self.commands = [], [], []

        def fake_run(cmd, *args, **kwargs):
            self.commands.append([str(c) for c in cmd])
            if sub_handler is not None:
                return sub_handler(cmd, *args, **kwargs)
            return self.default_sub(cmd, *args, **kwargs)

        def fake_urlopen(req, *args, **kwargs):
            if http_handler is not None:
                return http_handler(req, *args, **kwargs)
            return self.default_http(req, *args, **kwargs)

        argv = ["gen.py", str(proj), str(jobs), name, *extra, "--config", str(self.cfg)]
        with mock.patch.object(sys, "argv", argv), \
                mock.patch.object(gen, "missing_paths", lambda ad: []), \
                mock.patch.object(gen, "local_codex_ok", lambda: (True, "ok")), \
                mock.patch("subprocess.run", side_effect=fake_run), \
                mock.patch('providers.common._check_media_url'), \
                mock.patch('urllib.request.OpenerDirector.open', side_effect=lambda *a, **kw: _FakeResp(b'\0\0\0\x18ftypisom')), \
                mock.patch('providers.common.open_provider', side_effect=fake_urlopen), \
                mock.patch("time.sleep", lambda *_: None), \
                mock.patch.dict(os.environ, {**_ALL_ENV, **(env or {})}, clear=False), \
                redirect_stdout(stdout), redirect_stderr(stderr):
            rc = gen.main()
        result = {"rc": rc, "out": stdout.getvalue(), "err": stderr.getvalue(), "proj": proj,
                  "proj_dir": proj, "bodies": self.http_bodies}
        self.last = result
        return result

    def run_job(self, adapter, job, subdir=None, config=None, dry=False, name="shot"):
        if subdir is None:
            subdir = f"{adapter.replace(':', '-')}-{len(list(self.root.iterdir()))}"
        job = dict(job)
        job.setdefault("kind", "vid.i2v" if job.get("first_frame") else "vid.t2v")
        job.setdefault("provider", adapter)
        proj, jobs = self.setup_case(job, name=name, subdir=subdir, config=config)
        extra = ("--dry-run",) if dry else ()
        res = self.run_cli(proj, jobs, name=name, extra=extra)
        res["bodies"] = self.http_bodies
        res["proj_dir"] = proj
        return res

    def one_body(self, res):
        self.assertEqual(res["rc"], 0, f"应该成功：{res['err']}\n{res['out']}")
        self.assertTrue(res["bodies"], f"没截到请求体：{res['out']}\n{res['err']}")
        return res["bodies"][-1]

    # ------------------------------------------------------------------ 基础设施 / 基线
    def test_00_old_job_request_body_byte_identical(self):
        # ark:seedance 老任务：POST body 字节和改之前一样（key 顺序、ASCII 转义都一样）
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "prompt": " 文生视频测试 ", "duration": 5},
            subdir="baseline-ark")
        res = self.run_cli(proj, jobs)
        self.assertEqual(res["rc"], 0, res["err"])
        self.assertTrue(self.http_bodies)
        raw_posts = [r[-1] for r in self.requests if r and r[0] == "POST"]
        expected = (b'{"model": "doubao-seedance-2-5-260628", "content": [{"type": "text", '
                    b'"text": "\\u6587\\u751f\\u89c6\\u9891\\u6d4b\\u8bd5"}], "resolution": "1080p", '
                    b'"ratio": "16:9", "duration": 5, "generate_audio": false, "watermark": false}')
        self.assertEqual(raw_posts[0], expected)

        # mopass:seedance 老任务：请求体逐字节一样，不再落中转文件
        proj, jobs = self.setup_case(
            {"kind": "vid.i2v", "provider": "mopass:seedance", "prompt": " 一个测试镜头 ",
             "first_frame": "frames/ff.png", "last_frame": "frames/lf.png",
             "duration": 6, "ratio": "adaptive", "generate_audio": False, "resolution": "720p"},
            subdir="baseline-mopass")
        (proj / "frames").mkdir(parents=True, exist_ok=True)
        (proj / "frames/ff.png").write_bytes(b"PNGDATA")
        (proj / "frames/lf.png").write_bytes(b"PNGDATA2")
        res = self.run_cli(proj, jobs)
        self.assertEqual(res["rc"], 0, res["err"])
        expected_text = (
            '{"model": "doubao-seedance-2.0", "content": [{"type": "text", "text": "一个测试镜头"}, '
            '{"type": "image_url", "image_url": {"url": "data:image/png;base64,UE5HREFUQQ=="}, '
            '"role": "first_frame"}, {"type": "image_url", "image_url": '
            '{"url": "data:image/png;base64,UE5HREFUQTI="}, "role": "last_frame"}], '
            '"ratio": "adaptive", "duration": 6, "generate_audio": false, "watermark": false, '
            '"resolution": "720p"}')
        self.assertFalse((proj / 'gen/payloads').exists())
        self.assertEqual(self.requests[0][-1], expected_text.encode())

        # 老文本任务（mopass 简单路径）请求体也和改之前一样，不写 payload 文件
        proj, jobs = self.setup_case(
            {"kind": "seedance", "prompt": " 文生视频测试 ", "duration": 5},
            subdir="baseline-mopass-cli")
        res = self.run_cli(proj, jobs)
        self.assertEqual(res["rc"], 0, res["err"])
        self.assertEqual(self.http_bodies, [dict(model='doubao-seedance-2.0',
            content=[dict(type='text', text='文生视频测试')], duration=5, ratio='16:9',
            watermark=False, generate_audio=False)])
        self.assertFalse((proj / "gen" / "payloads").exists())

    # ------------------------------------------------------------------ 六种字段
    def test_01_reference_videos_url_and_local_upload(self):
        # 公网 URL：原样进 video_url，role=reference_video，顺序保留
        job = {"prompt": "照着参考拍", "model": "doubao-seedance-2.5",
               "reference_videos": [{"url": "https://cdn.example/a.mp4", "role": "reference_video"},
                                    {"url": "https://cdn.example/b.mp4?token=URL-TOKEN-X"}]}
        for adapter, sub in (("ark:seedance", "ref-url-ark"), ("mopass:seedance", "ref-url-mp")):
            with self.subTest(adapter=adapter):
                res = self.run_job(adapter, job, subdir=sub)
                body = self.one_body(res)
                vids = [b for b in body["content"] if b["type"] == "video_url"]
                self.assertEqual([b["video_url"]["url"] for b in vids],
                                 ["https://cdn.example/a.mp4", "https://cdn.example/b.mp4?token=URL-TOKEN-X"])
                self.assertEqual([b["role"] for b in vids], ["reference_video", "reference_video"])
                rec = self.calls(res["proj_dir"])[-1]
                self.assertEqual([r["role"] for r in rec["references"]], ["reference_video", "reference_video"])
                self.assertEqual(rec["references"][0]["order"], 1)
                self.assertEqual(rec["references"][1]["order"], 2)
                text = (res["proj_dir"] / "gen/calls.jsonl").read_text(encoding="utf-8")
                self.assertNotIn("URL-TOKEN-X", text)

        # 本地路径：没配 upload_cmd 在发请求前拒
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "prompt": "本地参考",
             "model": "doubao-seedance-2.5", "reference_videos": [{"path": "media/v4.mp4"}]},
            subdir="ref-local-noupload")
        self.place(proj, "v4", "media/v4.mp4")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("upload_cmd", res["err"])
        self.assertIn("reference_videos", res["err"])
        self.assertEqual(self.http_bodies, [])
        self.assertFalse(any(r[0] == "POST" for r in self.requests))

        # 本地路径：配了 upload_cmd（配置项）就用回来的公网地址；不记令牌进 calls.jsonl
        for adapter, sub in (("ark:seedance", "ref-local-ark"), ("mopass:seedance", "ref-local-mp")):
            with self.subTest(adapter=adapter):
                proj, jobs = self.setup_case(
                    {"kind": "vid.t2v", "provider": adapter, "prompt": "本地参考",
                     "model": "doubao-seedance-2.5", "reference_videos": [{"path": "media/v4.mp4"}]},
                    subdir=sub,
                    config={"upload_cmd": "echo https://uploads.example/u.mp4?token=UPLOAD-TOKEN-Y"})
                rel = self.place(proj, "v4", "media/v4.mp4")
                res = self.run_cli(proj, jobs)
                body = self.one_body(res)
                vids = [b for b in body["content"] if b["type"] == "video_url"]
                self.assertEqual(vids[0]["video_url"]["url"],
                                 "https://uploads.example/u.mp4?token=UPLOAD-TOKEN-Y")
                upload_cmds = [c for c in self.commands if c and c[0] == "echo"]
                self.assertTrue(upload_cmds, f"应该调用 upload_cmd：{self.commands}")
                self.assertEqual(len(upload_cmds), 1, f"同一路径只应上传一次：{upload_cmds}")
                self.assertEqual(Path(upload_cmds[0][-1]).resolve(), (proj / rel).resolve())
                rec = self.calls(proj)[-1]
                ref = rec["references"][0]
                self.assertEqual(ref["type"], "video")
                self.assertEqual(ref["role"], "reference_video")
                self.assertEqual(ref["path"], rel)
                self.assertEqual(ref["sha256"], hashlib.sha256((proj / rel).read_bytes()).hexdigest())
                self.assertEqual(ref["bytes"], (proj / rel).stat().st_size)
                raw = (proj / "gen/calls.jsonl").read_text(encoding="utf-8")
                self.assertNotIn("UPLOAD-TOKEN-Y", raw)

        # 不许用 data URL
        res = self.run_job("ark:seedance",
                           {"prompt": "x", "model": "doubao-seedance-2.5",
                            "reference_videos": [{"url": "data:video/mp4;base64,AAAA"}]},
                           subdir="ref-dataurl")
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("data URL", res["err"])
        self.assertEqual(self.http_bodies, [])

        # 任务参数 upload_cmd 也可以（覆盖配置），stdout 里的地址原样用；task=reference 写进请求体
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "mopass:seedance", "prompt": "照参考拍",
             "model": "doubao-seedance-2.5", "reference_videos": [{"path": "media/v4.mp4"}],
             "task": "reference", "upload_cmd": "echo https://job-upload.example/x.mp4"},
            subdir="ref-job-upload",
            config={"upload_cmd": "echo https://wrong.example/y.mp4"})
        self.place(proj, "v4", "media/v4.mp4")
        res = self.run_cli(proj, jobs)
        body = self.one_body(res)
        self.assertEqual(body["omni_reference_task_type"], "reference")
        vids = [b for b in body["content"] if b["type"] == "video_url"]
        self.assertEqual(vids[0]["video_url"]["url"], "https://job-upload.example/x.mp4")

    def test_02_task_edit_and_extend_with_target_video(self):
        for adapter, sub in (("ark:seedance", "edit-ark"), ("mopass:seedance", "edit-mp")):
            with self.subTest(adapter=adapter):
                proj, jobs = self.setup_case(
                    {"kind": "vid.t2v", "provider": adapter, "model": "doubao-seedance-2.5",
                     "prompt": "只把帽子换成蓝的", "reference_videos": [{"path": "media/v4.mp4"}],
                     "task": "edit", "target_video": "media/v4.mp4"},
                    subdir=sub, config={"upload_cmd": "echo https://uploads.example/v.mp4"})
                self.place(proj, "v4", "media/v4.mp4")
                res = self.run_cli(proj, jobs)
                body = self.one_body(res)
                self.assertEqual(body["omni_reference_task_type"], "edit")
                self.assertEqual(body["duration"], -1)
                self.assertEqual(body["ratio"], "adaptive")
                vids = [b for b in body["content"] if b["type"] == "video_url"]
                self.assertEqual(vids[0]["video_url"]["url"], "https://uploads.example/v.mp4")
                self.assertIn("@视频1", body["content"][0]["text"])
                rec = self.calls(proj)[-1]
                self.assertEqual(rec["duration"], -1)
                self.assertTrue(rec["references"][0].get("target"))

        # extend：target_video 不在 reference_videos 时自动补进参考列表，ratio 锁 adaptive
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "往后延长一点", "reference_videos": [{"path": "media/v10.mp4"}],
             "task": "extend", "target_video": "media/v4.mp4", "duration": 6},
            subdir="extend-ark", config={"upload_cmd": "echo https://uploads.example/v.mp4"})
        self.place(proj, "v10", "media/v10.mp4")
        self.place(proj, "v4", "media/v4.mp4")
        res = self.run_cli(proj, jobs)
        body = self.one_body(res)
        self.assertEqual(body["omni_reference_task_type"], "extend")
        self.assertEqual(body["ratio"], "adaptive")
        self.assertEqual(body["duration"], 6)
        vids = [b for b in body["content"] if b["type"] == "video_url"]
        self.assertEqual(len(vids), 2)
        self.assertIn("@视频2", body["content"][0]["text"])

        # edit 显式 duration 不是 -1、ratio 不是 adaptive、目标太短都提前拒
        cases = [
            ("edit-dur", {"task": "edit", "target_video": "media/v4.mp4", "duration": 5,
                          "reference_videos": [{"path": "media/v4.mp4"}]}, ["-1", "4", "30"]),
            ("edit-ratio", {"task": "edit", "target_video": "media/v4.mp4", "ratio": "16:9",
                            "reference_videos": [{"path": "media/v4.mp4"}]}, ["adaptive"]),
            ("edit-short", {"task": "edit", "target_video": "media/v2.mp4",
                            "reference_videos": [{"path": "media/v2.mp4"}]}, ["4", "30", "2.5"]),
        ]
        for sub, extra_job, needles in cases:
            with self.subTest(case=sub):
                proj, jobs = self.setup_case(
                    {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
                     "prompt": "改一处", **extra_job},
                    subdir=sub, config={"upload_cmd": "echo https://uploads.example/v.mp4"})
                self.place(proj, "v4", "media/v4.mp4")
                self.place(proj, "v2", "media/v2.mp4")
                res = self.run_cli(proj, jobs)
                self.assertNotEqual(res["rc"], 0)
                for needle in needles:
                    self.assertIn(needle, res["err"])
                self.assertEqual(self.http_bodies, [])
                self.assertFalse(any(r[0] == "POST" for r in self.requests))

    def test_03_draft_and_from_draft(self):
        for adapter, sub in (("ark:seedance", "draft-ark"), ("mopass:seedance", "draft-mp")):
            with self.subTest(adapter=adapter, field="draft"):
                res = self.run_job(adapter, {"prompt": "出个 480p 样片", "model": "doubao-seedance-2.5",
                                             "draft": True}, subdir=sub)
                body = self.one_body(res)
                self.assertIs(body["draft"], True)
                self.assertEqual(body["resolution"], "480p")
                rec = self.calls(res["proj_dir"])[-1]
                self.assertIs(rec["draft"], True)
                self.assertEqual(rec["draft_id"], self.task_id)
                self.assertEqual(rec["task_id"], self.task_id)

        for adapter, sub in (("ark:seedance", "fromdraft-ark"), ("mopass:seedance", "fromdraft-mp")):
            with self.subTest(adapter=adapter, field="from_draft"):
                res = self.run_job(adapter, {"prompt": "把这条样片升成正片", "model": "doubao-seedance-2.5",
                                             "from_draft": "DRAFT-TASK-42"}, subdir=sub)
                body = self.one_body(res)
                blocks = [b for b in body["content"] if b["type"] == "draft_task"]
                self.assertEqual(blocks, [{"type": "draft_task", "draft_task": {"id": "DRAFT-TASK-42"}}])
                self.assertNotIn("draft", body)
                rec = self.calls(res["proj_dir"])[-1]
                self.assertIs(rec["draft"], False)
                self.assertEqual(rec["draft_id"], "DRAFT-TASK-42")
                self.assertEqual(rec["from_draft"], "DRAFT-TASK-42")

        # draft 只支持 480p；draft 与 from_draft 互斥；2.0 不支持 draft/from_draft
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "draft": True, "resolution": "1080p"}, subdir="draft-res")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("480p", res["err"])
        self.assertEqual(self.http_bodies, [])

        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "draft": True, "from_draft": "D1"}, subdir="draft-from")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("互斥", res["err"])

        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.0",
             "prompt": "x", "from_draft": "D1"}, subdir="from-20")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("2.5", res["err"])
        self.assertIn("480p", res["err"])

    def test_04_seed_and_calls_jsonl_fields(self):
        long_prompt = "这是一个超过八十个字的完整提示词，" + "镜头里的人物从左向右走，帽子在画面左上角，背景是傍晚的街道。" * 4
        # ark：请求带请求种子，记接口返回的实际种子
        res = self.run_job("ark:seedance", {"prompt": long_prompt, "model": "doubao-seedance-2.5",
                                            "seed": 12345, "duration": 6}, subdir="seed-ark")
        body = self.one_body(res)
        self.assertEqual(body["seed"], 12345)
        rec = self.calls(res["proj_dir"])[-1]
        self.assertEqual(rec["prompt"], long_prompt)
        self.assertEqual(rec["params"]["prompt"], long_prompt)
        self.assertEqual(rec["seed_requested"], 12345)
        self.assertEqual(rec["seed_returned"], self.ark_seed)
        self.assertEqual(rec["model"], "doubao-seedance-2-5-260628")
        self.assertEqual(rec["duration"], 6)
        self.assertEqual(rec["task_id"], self.task_id)
        self.assertIs(rec["draft"], False)
        self.assertIsNone(rec["draft_id"])
        raw = (res["proj_dir"] / "gen/calls.jsonl").read_text(encoding="utf-8")
        self.assertIn(long_prompt, raw)
        for secret in ("test-ark-secret", "test-seedance-secret", "test-mopass-secret"):
            self.assertNotIn(secret, raw)

        # mopass：成功后查一次任务补记返回种子
        res = self.run_job("mopass:seedance", {"prompt": long_prompt, "model": "doubao-seedance-2.5",
                                               "seed": 54321}, subdir="seed-mp")
        body = self.one_body(res)
        self.assertEqual(body["seed"], 54321)
        rec = self.calls(res["proj_dir"])[-1]
        self.assertEqual(rec["prompt"], long_prompt)
        self.assertEqual(rec["seed_requested"], 54321)
        self.assertEqual(rec["seed_returned"], self.mopass_seed)
        self.assertEqual(rec["model"], "doubao-seedance-2.5")
        self.assertEqual(rec["duration"], 5)
        self.assertEqual(rec["task_id"], self.task_id)
        self.assertTrue(any(m == "GET" and "gateway.example" in u for m, u, _ in self.requests))

    def test_05_region_and_camera_lock(self):
        job = {"prompt": "把帽子改成蓝的", "model": "doubao-seedance-2.5",
               "region": {"box": [0.05, 0.05, 0.30, 0.25], "frames": [12, 24],
                          "say": "帽子换成蓝的"}, "camera_lock": True}
        for adapter, sub in (("ark:seedance", "region-ark"), ("mopass:seedance", "region-mp")):
            with self.subTest(adapter=adapter):
                res = self.run_job(adapter, job, subdir=sub)
                body = self.one_body(res)
                self.assertNotIn("region", body)
                self.assertNotIn("camera_lock", body)
                text = body["content"][0]["text"]
                self.assertIn("画面左上角", text)
                self.assertIn("帽子换成蓝的", text)
                self.assertIn("第 12 至 24 帧", text)
                self.assertTrue(text.endswith(common.CAMERA_LOCK_TEXT))
                self.assertEqual(text.count(common.CAMERA_LOCK_TEXT), 1)

        # 固定句只在 providers/common.py 定义一次
        literal_hits = []
        for p in (SCRIPTS / "providers").glob("*.py"):
            if common.CAMERA_LOCK_TEXT in p.read_text(encoding="utf-8"):
                literal_hits.append(p.name)
        self.assertEqual(literal_hits, ["common.py"])

        # region 非法在发请求前拒
        res = self.run_job("ark:seedance", {"prompt": "x", "model": "doubao-seedance-2.5",
                                            "region": {"box": [0.2, 0.2, 0.1, 0.3], "say": "x"}},
                           subdir="region-bad")
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("region.box", res["err"])
        self.assertEqual(self.http_bodies, [])

    # ------------------------------------------------------------------ 限制与校验
    def test_06_model_limits_and_mutual_exclusion(self):
        # 不认识的型号：两条适配器都在请求前拒
        for adapter, sub in (("ark:seedance", "badmodel-ark"), ("mopass:seedance", "badmodel-mp")):
            with self.subTest(adapter=adapter):
                res = self.run_job(adapter, {"prompt": "x", "model": "doubao-seedance-1-5-pro-251215"},
                                   subdir=sub)
                self.assertNotEqual(res["rc"], 0)
                self.assertIn("doubao-seedance-1-5-pro-251215", res["err"])
                self.assertIn("30", res["err"])
                self.assertEqual(self.http_bodies, [])
                self.assertFalse(any(r[0] == "POST" for r in self.requests))

        # 越限的时长 / 段数 / 单段与合计 / 2.0 限制
        def rejected(subdir, job, needles, config=None):
            proj, jobs = self.setup_case(
                {"kind": "vid.t2v", "provider": "ark:seedance", **job},
                subdir=subdir, config=config or {"upload_cmd": "echo https://uploads.example/v.mp4"})
            return self.run_cli(proj, jobs)

        res = rejected("dur-25-hi", {"model": "doubao-seedance-2.5", "prompt": "x", "duration": 31},
                       ["31", "30"])
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("30", res["err"])
        self.assertIn("31", res["err"])
        self.assertEqual(self.http_bodies, [])

        res = rejected("dur-25-lo", {"model": "doubao-seedance-2.5", "prompt": "x", "duration": 3},
                       ["3", "4"])
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("4", res["err"])

        res = rejected("dur-20-hi", {"model": "doubao-seedance-2.0", "prompt": "x", "duration": 16},
                       ["16", "15"])
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("15", res["err"])

        # 2.0 参考视频最多 3 段
        res = rejected("ref-count-20",
                       {"model": "doubao-seedance-2.0", "prompt": "x",
                        "reference_videos": [{"url": f"https://cdn.example/{i}.mp4"} for i in range(4)]},
                       ["4", "3"])
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("3", res["err"])
        self.assertIn("最多", res["err"])
        self.assertEqual(self.http_bodies, [])

        # 单段 31 秒 > 30；单段 1 秒 < 2；合计 33 秒 > 30
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "reference_videos": [{"path": "media/v31.mp4"}]},
            subdir="ref-31", config={"upload_cmd": "echo https://uploads.example/v.mp4"})
        self.place(proj, "v31", "media/v31.mp4")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("31", res["err"])
        self.assertIn("30", res["err"])
        self.assertEqual(self.http_bodies, [])

        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "reference_videos": [{"path": "media/v1.mp4"}]},
            subdir="ref-1", config={"upload_cmd": "echo https://uploads.example/v.mp4"})
        self.place(proj, "v1", "media/v1.mp4")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("2", res["err"])
        self.assertIn("1.0", res["err"])

        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "reference_videos": [{"path": "media/v16.mp4"}, {"path": "media/v16b.mp4"}]},
            subdir="ref-total", config={"upload_cmd": "echo https://uploads.example/v.mp4"})
        self.place(proj, "v16", "media/v16.mp4")
        self.place(proj, "v16", "media/v16b.mp4")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("合计", res["err"])
        self.assertIn("30", res["err"])

        # 2.0 的合计限制 15 秒
        proj, jobs = self.setup_case(
            {"kind": "vid.t2v", "provider": "ark:seedance", "model": "doubao-seedance-2.0",
             "prompt": "x", "reference_videos": [{"path": "media/v10.mp4"}, {"path": "media/v10b.mp4"}]},
            subdir="ref-total-20", config={"upload_cmd": "echo https://uploads.example/v.mp4"})
        self.place(proj, "v10", "media/v10.mp4")
        self.place(proj, "v10", "media/v10b.mp4")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("合计", res["err"])
        self.assertIn("15", res["err"])

        # 首帧 / 尾帧和全模态参考（refs / reference_videos）互斥
        proj, jobs = self.setup_case(
            {"kind": "vid.i2v", "provider": "ark:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "first_frame": "f.png",
             "reference_videos": [{"url": "https://cdn.example/v.mp4"}]},
            subdir="mutex-ark")
        (proj / "f.png").write_bytes(b"PNG")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("互斥", res["err"])
        self.assertEqual(self.http_bodies, [])

        proj, jobs = self.setup_case(
            {"kind": "vid.i2v", "provider": "mopass:seedance", "model": "doubao-seedance-2.5",
             "prompt": "x", "first_frame": "f.png", "refs": ["r.png"]},
            subdir="mutex-mp")
        (proj / "f.png").write_bytes(b"PNG")
        (proj / "r.png").write_bytes(b"PNG")
        res = self.run_cli(proj, jobs)
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("互斥", res["err"])
        self.assertFalse(any(r[0] == "POST" for r in self.requests))

        # 任何不认识 / 不支持的字段不悄悄丢掉
        res = self.run_job("ark:seedance", {"prompt": "x", "model": "doubao-seedance-2.5",
                                           "mystery_field": 1}, subdir="unknown-field")
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("mystery_field", res["err"])
        self.assertEqual(self.http_bodies, [])

        # 2.0 不支持 task / draft
        res = self.run_job("ark:seedance", {"prompt": "x", "model": "doubao-seedance-2.0",
                                           "task": "edit", "target_video": "https://cdn.example/v4.mp4",
                                           "reference_videos": [{"url": "https://cdn.example/v4.mp4"}]},
                           subdir="task-20")
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("2.5", res["err"])
        self.assertIn("4", res["err"])
        self.assertEqual(self.http_bodies, [])

        # 样片模式型号限制
        res = self.run_job("ark:seedance", {"prompt": "x", "model": "doubao-seedance-2.0",
                                           "draft": True}, subdir="draft-20")
        self.assertNotEqual(res["rc"], 0)
        self.assertIn("480p", res["err"])
        self.assertIn("2.5", res["err"])

    # ------------------------------------------------------------------ 短镜规划
    def test_07_plan_edit_window(self):
        # 够长：直接送原段，回来后不用截
        r = gen.plan_edit_window(200, 50, 150, 24, 4)
        self.assertTrue(r["ok"])
        self.assertEqual((r["send"]["start_frame"], r["send"]["end_frame"]), (50, 150))
        self.assertEqual((r["trim"]["start_frame"], r["trim"]["end_frame"]), (0, 100))

        # 凑够：向两边取干净余量，send 映射 + trim 能对上原使用段
        r = common.plan_edit_window(200, 50, 90, 24, 4)
        self.assertTrue(r["ok"])
        self.assertEqual(r["send"]["frames"], 96)
        self.assertEqual(r["send"]["start_frame"], 22)
        self.assertEqual(r["send"]["end_frame"], 118)
        self.assertEqual(r["padding_before_frames"], 28)
        self.assertEqual(r["padding_after_frames"], 28)
        self.assertEqual(r["send"]["start_frame"] + r["trim"]["start_frame"], 50)
        self.assertEqual(r["send"]["start_frame"] + r["trim"]["end_frame"], 90)
        self.assertEqual(r["trim"]["frames"], 40)

        # 不可行：原片本身不够长
        r = gen.plan_edit_window(80, 10, 40, 24, 4)
        self.assertFalse(r["ok"])
        self.assertIn("不够长", r["reason"])
        self.assertIn("80", r["reason"])
        self.assertIn("96", r["reason"])

        # 碰到禁用区间：可行时绝不跨进去
        r = gen.plan_edit_window(200, 50, 90, 24, 4, forbidden=[[0, 40]])
        self.assertTrue(r["ok"])
        a, b = r["send"]["start_frame"], r["send"]["end_frame"]
        self.assertGreaterEqual(a, 40)
        self.assertEqual(b - a, 96)
        self.assertFalse(a < 40 and b > 0)

        # 碰到禁用区间：余量被占住 -> 不可行
        r = gen.plan_edit_window(200, 50, 90, 24, 4, forbidden=[[0, 20], [100, 200]])
        self.assertFalse(r["ok"])
        self.assertIn("禁用", r["reason"])

        # 使用区间本身碰到禁用区间 -> 不可行
        r = gen.plan_edit_window(200, 50, 90, 24, 4, forbidden=[[60, 70]])
        self.assertFalse(r["ok"])
        self.assertIn("重叠", r["reason"])

    # ------------------------------------------------------------------ dry-run
    def test_08_dry_run_full_body_masks_tokens(self):
        long_prompt = "这是一个完整的提示词，" * 10 + "结尾这句也要打印出来"
        for adapter, sub in (("ark:seedance", "dry-ark"), ("mopass:seedance", "dry-mp")):
            with self.subTest(adapter=adapter):
                proj, jobs = self.setup_case(
                    {"kind": "vid.t2v", "provider": adapter, "model": "doubao-seedance-2.5",
                     "prompt": long_prompt, "reference_videos": [{"path": "media/v4.mp4"}],
                     "region": {"box": [0.05, 0.05, 0.3, 0.25], "say": "帽子换成蓝的"},
                     "camera_lock": True, "seed": 99},
                    subdir=sub,
                    config={"upload_cmd": "echo https://uploads.example/u.mp4?token=DRY-TOKEN-Z"})
                self.place(proj, "v4", "media/v4.mp4")
                res = self.run_cli(proj, jobs, extra=("--dry-run",))
                self.assertEqual(res["rc"], 0, res["err"])
                self.assertIn('"video_url"', res["out"])
                self.assertIn('"role": "reference_video"', res["out"])
                self.assertIn('"<上传后填：media/v4.mp4>"', res["out"])
                self.assertIn("真跑时会上传这几个文件", res["out"])
                self.assertNotIn("uploads.example", res["out"])
                self.assertIn(long_prompt, res["out"])
                self.assertIn(common.CAMERA_LOCK_TEXT, res["out"])
                self.assertIn('"seed": 99', res["out"])
                self.assertNotIn("DRY-TOKEN-Z", res["out"])
                self.assertEqual(self.http_bodies, [])
                self.assertFalse(self.requests)
                self.assertFalse(any(c and c[0] == "echo" for c in self.commands))
                self.assertFalse((proj / "gen" / "calls.jsonl").exists())
                self.assertFalse((proj / "gen" / "payloads").exists())

    def test_09_dry_run_never_runs_upload_and_real_run_uploads_same_video_once(self):
        for adapter, sub in (("ark:seedance", "upload-ark"), ("mopass:seedance", "upload-mp")):
            with self.subTest(adapter=adapter):
                uploader = self.root / f"fake_uploader_{sub}.py"
                log = self.root / f"upload_calls_{sub}.log"
                uploader.write_text(
                    "import sys\n"
                    "from pathlib import Path\n"
                    f"log = Path({str(log)!r})\n"
                    "with log.open('a', encoding='utf-8') as f:\n"
                    "    f.write(sys.argv[1] + '\\n')\n"
                    "print('https://uploads.example/u.mp4?token=FAKE-UPLOAD-TOKEN')\n",
                    encoding="utf-8",
                )
                job = {
                    "kind": "vid.t2v", "provider": adapter, "model": "doubao-seedance-2.5",
                    "prompt": "照着这段参考拍",
                    "reference_videos": [{"path": "media/v4.mp4"}, {"path": "media/v4.mp4"}],
                    "upload_cmd": [sys.executable, str(uploader)],
                }
                proj, jobs = self.setup_case(job, subdir=sub, config={})
                rel = self.place(proj, "v4", "media/v4.mp4")

                def sub_handler(cmd, *args, **kwargs):
                    if any(str(part) == str(uploader) for part in cmd):
                        return _REAL_RUN(cmd, *args, **kwargs)
                    return self.default_sub(cmd, *args, **kwargs)

                dry = self.run_cli(proj, jobs, extra=("--dry-run",), sub_handler=sub_handler)
                self.assertEqual(dry["rc"], 0, dry["err"])
                self.assertFalse(
                    log.exists(),
                    "dry-run 执行了上传程序：" + (log.read_text(encoding="utf-8") if log.exists() else ""),
                )
                self.assertFalse(any(str(uploader) in c for c in self.commands),
                                 f"dry-run 调了 upload_cmd：{self.commands}")
                self.assertIn("<上传后填：", dry["out"])
                self.assertIn("真跑时会上传这几个文件", dry["out"])
                self.assertIn(rel, dry["out"])
                self.assertNotIn("FAKE-UPLOAD-TOKEN", dry["out"])
                self.assertNotIn("uploads.example", dry["out"])
                self.assertEqual(self.http_bodies, [])
                self.assertFalse(self.requests)
                self.assertFalse((proj / "gen" / "calls.jsonl").exists())
                self.assertFalse((proj / "gen" / "payloads").exists())

                real = self.run_cli(proj, jobs, sub_handler=sub_handler)
                self.assertEqual(real["rc"], 0, real["err"])
                self.assertNotIn('FAKE-UPLOAD-TOKEN', real['out'] + real['err'])
                for path in (proj / 'gen').rglob('*'):
                    if path.is_file():
                        self.assertFalse(b'FAKE-UPLOAD-TOKEN' in path.read_bytes(), path.name)
                self.assertTrue(log.exists(), "真跑没执行上传程序")
                calls = log.read_text(encoding="utf-8").splitlines()
                self.assertEqual(len(calls), 1, f"同一段视频真跑应只上传一次：{calls}")
                self.assertEqual(Path(calls[0]).resolve(), (proj / rel).resolve())
                upload_cmds = [c for c in self.commands if str(uploader) in c]
                self.assertEqual(len(upload_cmds), 1)
                body = self.http_bodies[-1]
                vids = [b for b in body["content"] if b["type"] == "video_url"]
                self.assertEqual(len(vids), 2)
                self.assertEqual(
                    [b["video_url"]["url"] for b in vids],
                    ["https://uploads.example/u.mp4?token=FAKE-UPLOAD-TOKEN"] * 2,
                )


if __name__ == "__main__":
    unittest.main()
