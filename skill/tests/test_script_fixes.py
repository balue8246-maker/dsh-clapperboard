#!/usr/bin/env python3
"""SK 脚本修复回归：halfcut 默认 in、voice scan 目录、torch 版本、引用路径、
gen 报错/重试/mopass:image 串行、doctor ACE-Step/路由/env 文件、score conform 结尾判据、文档命令统一。

全部离线：不发任何真实模型请求，不读本机钥匙文件内容（只用临时假 env 文件）。
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import textwrap
import time
import tomllib
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "skill"
SCRIPTS = SKILL / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import doctor  # noqa: E402
import gen  # noqa: E402
import halfcut  # noqa: E402
import score  # noqa: E402
import voice  # noqa: E402
from providers import common  # noqa: E402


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


def _ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True,
                   capture_output=True, text=True)


def _env_meta(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    m = re.search(r"^# /// script\n(.*?)\n# ///", text, re.M | re.S)
    block = "\n".join(line[2:] if line.startswith("# ") else line[1:] if line.startswith("#") else line
                      for line in m.group(1).splitlines()) if m else ""
    return tomllib.loads(block) if block else {}


class HalfcutAndVoiceTest(unittest.TestCase):
    def test_01_halfcut_missing_in_uses_shared_default(self):
        """halfcut 读省略 in 的剪辑表不能 KeyError；省略规则在一处定义。"""
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            video = d / "clip.mp4"
            _ffmpeg("-f", "lavfi", "-i", "color=c=black:s=96x54:r=24", "-t", "1", "-pix_fmt", "yuv420p", video)
            video2 = d / "clip2.mp4"
            _ffmpeg("-f", "lavfi", "-i", "color=c=white:s=96x54:r=24", "-t", "1", "-pix_fmt", "yuv420p", video2)
            tl = d / "timeline.json"
            tl.write_text(json.dumps({"fps": 24, "shots": [
                {"id": "a", "start": 0, "end": 12}, {"id": "b", "start": 12, "end": 24}]}), encoding="utf-8")
            cut = d / "cut.json"
            cut.write_text(json.dumps({"fps": 24, "shots": [
                {"id": "a", "kind": "gen-video", "src": "clip.mp4", "frames": 12, "motion": "model"},
                {"id": "b", "kind": "gen-video", "src": "clip2.mp4", "frames": 12, "motion": "model"},
            ]}), encoding="utf-8")
            out, err = io.StringIO(), io.StringIO()
            with mock.patch.object(sys, "argv", ["halfcut.py", str(video), "--timeline", str(tl), "--cut", str(cut)]), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                rc = halfcut.main()
            self.assertEqual(rc, 0, out.getvalue() + err.getvalue())
            self.assertIn("PASS", out.getvalue())

        import _cut  # 修复后应存在的共用模块
        self.assertEqual(_cut.shot_in({}), 0)
        self.assertEqual(_cut.shot_in({"in": 7}), 7)
        self.assertIs(halfcut.shot_in, _cut.shot_in)

    def test_02_voice_scan_rejects_frame_directory(self):
        """voice.py scan 遇到帧图目录必须非 0 退出并说明不是带声音的片，不能假 PASS。"""
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            frames = d / "frames"
            frames.mkdir()
            (frames / "0001.png").write_bytes(b"\x89PNG\r\n\x1a\n")
            cut = d / "cut.json"
            cut.write_text(json.dumps({"fps": 24, "shots": [
                {"id": "s01", "kind": "gen-video", "src": "frames", "in": 0, "frames": 24}]}), encoding="utf-8")
            out_json = d / "voice.json"
            out, err = io.StringIO(), io.StringIO()
            with mock.patch.object(sys, "argv", ["voice.py", "scan", str(cut), "-o", str(out_json)]), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    voice.main()
                    rc = 0
                except SystemExit as e:
                    rc = e.code if isinstance(e.code, int) else 1
            text = out.getvalue() + err.getvalue()
            self.assertNotEqual(rc, 0, f"目录不该通过：{text}")
            self.assertIn("这不是一条带声音的片", text)
            self.assertNotIn("PASS", out.getvalue())
            self.assertFalse(out_json.exists() and '"fail": []' in out_json.read_text(encoding="utf-8"))


class DependencyAndPathTest(unittest.TestCase):
    def test_03_torch_dependency_pinned_with_reason(self):
        """用到 torch/silero-vad 的脚本把 torch 固定在 <2.16，并写明 jit.load 的原因。"""
        for name in ("voice.py", "asr.py"):
            with self.subTest(script=name):
                p = SCRIPTS / name
                meta = _env_meta(p)
                deps = [str(x) for x in meta.get("dependencies", [])]
                torch_specs = [d for d in deps if re.match(r"^torch\b", d, re.I)]
                self.assertTrue(torch_specs, f"{name} 依赖头没有固定 torch：{deps}")
                spec = torch_specs[0].replace(" ", "")
                self.assertRegex(spec, r"^torch(?:>=?[\d.]+)?,?<2\.16$|^torch<2\.16$",
                                 f"{name} 的 torch 没有固定到 <2.16：{spec}")
                header = p.read_text(encoding="utf-8").split('"""', 2)[0]
                self.assertIn("2.16", header)
                self.assertIn("jit.load", header)

    def test_04_skill_relative_references_exist(self):
        """skill/ 文档和脚本里引用的 templates/、references/、scripts/ 相对路径都要存在。"""
        self.assertTrue((SKILL / "templates" / "delivery_note.json").is_file())
        self.assertTrue((SKILL / "templates" / "jobs.json").is_file())
        json.loads((SKILL / "templates" / "delivery_note.json").read_text(encoding="utf-8"))
        json.loads((SKILL / "templates" / "jobs.json").read_text(encoding="utf-8"))
        pat = re.compile(r"(?<![\w/~.-])((?:skill/)?(?:\.\./)?(?:templates|references|scripts)/[A-Za-z0-9_./-]+)")
        missing = []
        for p in SKILL.rglob("*"):
            if not p.is_file() or p.suffix not in (".md", ".py", ".json", ".js", ".txt"):
                continue
            if "__pycache__" in p.parts or "tests" in p.parts:
                continue
            text = p.read_text(encoding="utf-8", errors="replace")
            for m in pat.finditer(text):
                raw = m.group(1).rstrip(".,;:)`'\"")
                if raw.startswith("skill/"):
                    cand = ROOT / raw
                else:
                    cands = [SKILL / raw, p.parent / raw, SCRIPTS / raw]
                    if raw.startswith("scripts/"):
                        cands += [p.parent / raw[len("scripts/"):]]
                    cand = next((c for c in cands if c.exists() or c.resolve().exists()), None)
                    if cand is None:
                        missing.append((str(p.relative_to(ROOT)), raw))
                        continue
                if not cand.exists():
                    missing.append((str(p.relative_to(ROOT)), raw))
        self.assertEqual(missing, [], f"被引用但不存在：{missing}")


class GenBehaviourTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.cfg = self.root / "config.json"
        self.cfg.write_text("{}", encoding="utf-8")
        self._env = mock.patch.dict(os.environ, {
            "SEEDANCE_API_KEY": "fake-seedance-secret",
            "MOPASS_API_KEY": "fake-mopass-secret",
            "MOPASS_IMAGE_AUTH": "fake-image-secret",
            "ARK_API_KEY": "fake-ark-secret",
        }, clear=False)
        self._env.start()
        self.addCleanup(self._env.stop)

    def _run_gen(self, proj, jobs, name="shot", extra=(), sub_handler=None, http_handler=None, sleeps=None):
        stdout, stderr = _Out(), io.StringIO()
        urls = []

        def fake_run(cmd, *args, **kwargs):
            if sub_handler is not None:
                return sub_handler(cmd, *args, **kwargs)
            return _Completed(0, "")

        def fake_urlopen(req, *args, **kwargs):
            if isinstance(req, str):
                urls.append(req)
                return _FakeResp(b"fake-mp4")
            urls.append(req.full_url)
            if http_handler is not None:
                return http_handler(req, *args, **kwargs)
            return _FakeResp(b"{}", 500)

        def fake_sleep(sec):
            if sleeps is not None:
                sleeps.append(sec)

        argv = ["gen.py", str(proj), str(jobs), name, *extra, "--config", str(self.cfg)]
        patches = [
            mock.patch.object(sys, "argv", argv),
            mock.patch.object(gen, "missing_paths", lambda ad: []),
            mock.patch.object(gen, "local_codex_ok", lambda: (True, "ok")),
            mock.patch("subprocess.run", side_effect=fake_run),
            mock.patch('providers.common._check_media_url'),
            mock.patch('urllib.request.OpenerDirector.open', side_effect=lambda *a, **kw: _FakeResp(b'\0\0\0\x18ftypisom')),
            mock.patch('providers.common.open_provider', side_effect=fake_urlopen),
            mock.patch("time.sleep", side_effect=fake_sleep),
            contextlib.redirect_stdout(stdout),
            contextlib.redirect_stderr(stderr),
        ]
        with contextlib.ExitStack() as st:
            for p in patches:
                st.enter_context(p)
            rc = gen.main()
        return rc, stdout.getvalue(), stderr.getvalue(), urls

    def _setup(self, job, name="shot", sub="case"):
        proj = self.root / sub
        proj.mkdir(parents=True, exist_ok=True)
        jobs = proj / "jobs.json"
        jobs.write_text(json.dumps({name: job}, ensure_ascii=False), encoding="utf-8")
        return proj, jobs

    def test_05_gen_failure_shows_only_safe_reason_and_next_step(self):
        """只给白名单化的原因和建议，不给服务方原文。"""
        proj, jobs = self._setup({"kind": "vid.t2v", "provider": "ark:seedance", "prompt": "x",
                                  "model": "doubao-seedance-2.5"}, sub="ark-400")
        marker = "FACE_REASON_MARKER_355"
        raw = json.dumps({"error": {"code": "InputImageSensitiveContentDetected",
                                    "message": "input image contains human face. " + "A" * 300 + marker}}).encode()

        def http_handler(req, *a, **kw):
            if req.get_method() == "POST":
                return _FakeResp(raw, 400)
            return _FakeResp(b"{}", 500)

        rc, out, err, urls = self._run_gen(proj, jobs, http_handler=http_handler)
        self.assertNotEqual(rc, 0)
        self.assertIn("status=400" if "status=400" in err else "HTTP 400", err)
        self.assertIn('人脸审核未通过', err)
        self.assertNotIn(marker, err)
        self.assertIn("肖像授权", err, f"没有给人脸被拒的下一步：{err}")

        # mopass:seedance 同样不回显原文
        proj2, jobs2 = self._setup({"kind": "vid.t2v", "provider": "mopass:seedance", "prompt": "x"},
                                   sub="mp-cli-400")
        detail = "MOPASS_HTTP_ERROR: status=400 " + "B" * 250 + " Human face detected. " + "C" * 250

        rc2, out2, err2, _ = self._run_gen(proj2, jobs2,
            http_handler=lambda *a, **kw: _FakeResp(detail.encode(), 400))
        self.assertNotEqual(rc2, 0)
        self.assertNotIn("Human face detected.", err2)
        self.assertIn('人脸审核未通过', err2)
        self.assertIn("肖像授权", err2)

    def test_06_connect_reset_retries_queries_only(self):
        """连接重置：提交一次即止，查询可递增退避，拿到任务号后不重发。"""
        # 1) 即使第三次提交会成功，也不能再扣一次钱
        proj, jobs = self._setup({"kind": "vid.t2v", "provider": "ark:seedance", "prompt": "x",
                                  "model": "doubao-seedance-2.5"}, sub="reset-create")
        sleeps = []
        posts = {"n": 0}
        gets = {"n": 0}

        def http_handler(req, *a, **kw):
            if req.get_method() == "POST":
                posts["n"] += 1
                if posts["n"] <= 2:
                    raise ConnectionResetError("connection reset by peer")
                return _FakeResp(json.dumps({"id": "T-RESET"}).encode(), 200)
            gets["n"] += 1
            return _FakeResp(json.dumps({"status": "succeeded",
                                         "content": {"video_url": "https://cdn.example/out.mp4"}}).encode(), 200)

        rc, out, err, urls = self._run_gen(proj, jobs, http_handler=http_handler, sleeps=sleeps)
        self.assertEqual(rc, 1, err)
        self.assertIn('先别重发', err)
        self.assertEqual(posts["n"], 1)
        self.assertEqual(sleeps, [])

        # 2) 已经拿到任务号，查询状态重置：只重查，不再 POST
        proj2, jobs2 = self._setup({"kind": "vid.t2v", "provider": "ark:seedance", "prompt": "x",
                                    "model": "doubao-seedance-2.5"}, sub="reset-query")
        sleeps2 = []
        posts2, query_attempts = {"n": 0}, {"n": 0}

        def http_handler2(req, *a, **kw):
            if req.get_method() == "POST":
                posts2["n"] += 1
                return _FakeResp(json.dumps({"id": "T-QUERY"}).encode(), 200)
            query_attempts["n"] += 1
            raise ConnectionResetError("connection reset by peer")

        rc2, out2, err2, _ = self._run_gen(proj2, jobs2, http_handler=http_handler2, sleeps=sleeps2)
        self.assertNotEqual(rc2, 0)
        self.assertEqual(posts2["n"], 1, "拿到任务号后不该再创建")
        self.assertLessEqual(query_attempts["n"], 4, f"查询重试最多 3 次（含首次最多 4 次）：{query_attempts['n']}")
        self.assertGreaterEqual(query_attempts["n"], 3)
        backoff2 = [s for s in sleeps2 if s < 5]
        self.assertTrue(all(backoff2[i] < backoff2[i + 1] for i in range(len(backoff2) - 1)), sleeps2)

        # 3) mopass:seedance 查询重置两次后成功；不重发 create
        proj3, jobs3 = self._setup({"kind": "vid.t2v", "provider": "mopass:seedance", "prompt": "x"},
                                   sub="reset-cli")
        sleeps3 = []
        creates = {"n": 0}
        waits = {"n": 0}

        def http_handler3(req, *a, **kw):
            counter = creates if req.get_method() == 'POST' else waits
            counter['n'] += 1
            if counter is waits and counter['n'] <= 2:
                raise ConnectionResetError('connection reset by peer')
            if counter is creates:
                return _FakeResp(b'{"id":"T-CLI"}', 200)
            return _FakeResp(b'{"status":"succeeded","content":{"video_url":"https://cdn.example/out.mp4"}}', 200)

        rc3, out3, err3, _ = self._run_gen(proj3, jobs3, http_handler=http_handler3, sleeps=sleeps3)
        self.assertEqual(rc3, 0, err3)
        self.assertEqual(creates["n"], 1)
        self.assertEqual(waits["n"], 4)  # 三次轮询 + 一次补记元数据
        self.assertEqual(sleeps3, [0.5, 1])

    def test_07_mopass_image_serialized_help_and_failure_note(self):
        """mopass:image 一次只发一条；--help 和失败提示各有一句；别的路由不被锁住。"""
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "argv", ["gen.py", "--help"]), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                gen.main()
            except SystemExit as e:
                self.assertEqual(e.code, 0)
        self.assertIn("mopass:image", out.getvalue())
        self.assertRegex(out.getvalue(), r"mopass:image[^\n]*一次只发一条")

        # 跨进程锁：两个进程同时进入临界区，时间不能重叠
        cfg = self.root / "lock-cfg.json"
        cfg.write_text("{}", encoding="utf-8")
        stamp = self.root / "stamps.txt"
        code = textwrap.dedent(f"""
            import sys, time
            from pathlib import Path
            sys.path.insert(0, {str(SCRIPTS)!r})
            import gen
            with gen.mopass_image_lock(Path({str(cfg)!r})):
                t0 = time.time(); time.sleep(0.35); t1 = time.time()
            with open({str(stamp)!r}, "a", encoding="utf-8") as f:
                f.write(f"{{t0}} {{t1}}\\n")
        """)
        procs = [subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                 for _ in range(2)]
        for p in procs:
            so, se = p.communicate(timeout=20)
            self.assertEqual(p.returncode, 0, so + se)
        spans = [tuple(map(float, line.split())) for line in stamp.read_text(encoding="utf-8").splitlines()]
        spans.sort()
        self.assertEqual(len(spans), 2)
        self.assertLessEqual(spans[0][1], spans[1][0] + 0.02, f"两个 mopass:image 调用重叠了：{spans}")

        # 失败提示里有那句
        proj, jobs = self._setup({"kind": "img.gen", "provider": "mopass:image", "prompt": "x"}, sub="img-fail")
        old = gen.REGISTRY.get("mopass:image")

        def boom(job, ctx):
            raise common.GenError("模拟失败", sent=True)

        gen.REGISTRY["mopass:image"] = (old[0], boom)
        self.addCleanup(lambda: gen.REGISTRY.__setitem__("mopass:image", old))
        rc, o, e, _ = self._run_gen(proj, jobs)
        self.assertNotEqual(rc, 0)
        self.assertRegex(e, r"mopass:image[^\n]*一次只发一条")


class DoctorTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

    def _det(self, *, codex_login="yes", acestep="/tmp/ACE-Step-1.5"):
        return {
            "_where": "本机", "host": "test-host",
            "ffmpeg": "/usr/bin/ffmpeg", "ffmpeg_ver": "9.1",
            "ff_filters": ["loudnorm", "ebur128", "xfade"], "ff_encoders": ["libx264", "prores"],
            "uv": "/usr/bin/uv", "python3": "/usr/bin/python3", "pymods": "ok",
            "font": "/tmp/Hiragino Sans GB.ttc", "blender": "", "node": "/usr/bin/node",
            "codex": "/usr/bin/codex", "codex_login": codex_login,
            "mlx_whisper": "", "whisper_cli": "", "arch": "arm64", "whisper_model": "",
            "say": "/usr/bin/say", "acestep": acestep, "comfyui": "000",
        }

    def test_08_doctor_acestep_counts_as_controllable_music(self):
        """本机有 ACE-Step 时 aud.music 不能再说缺可控来源。"""
        cat = doctor.load_catalog()
        level, _ = doctor.expand_film(cat, ["promo"], [])
        rows = doctor.evaluate(cat, {}, {}, level, self._det(), {}, {}, {})
        row = next(r for r in rows if r["cap"] == "aud.music")
        self.assertTrue(any(j["id"] == "acestep" and j["usable"] for j in row["providers"]))
        self.assertEqual(row["state"], "有", row)
        self.assertEqual(row["missing_key"], [])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            doctor.print_report(rows, cat, "meta", [], False)
        self.assertNotIn("缺可控来源", buf.getvalue())

    def test_09_doctor_init_prefers_mopass_and_lists_codex_only_when_logged_in(self):
        """--init 默认 img.gen 走 mopass:image；codex-cli 只在本机登录时作为可选项出现。"""
        def setup(sub, login):
            d = self.root / sub
            d.mkdir()
            cfg = d / "config.json"
            envf = d / "keys.env"
            envf.write_text("export MOPASS_IMAGE_AUTH=fake-image-secret\n", encoding="utf-8")
            det = self._det(codex_login=login)
            out, err = io.StringIO(), io.StringIO()
            argv = ["doctor.py", "--init", "--config", str(cfg), "--force", "--env-file", str(envf)]
            with mock.patch.object(sys, "argv", argv), \
                    mock.patch.object(doctor, "detect", side_effect=lambda c, h=None, timeout=40: det), \
                    mock.patch.object(doctor, "missing_paths", lambda ad: []), \
                    mock.patch.dict(os.environ, {"MOPASS_IMAGE_AUTH": "fake-image-secret",
                                                 "SEEDANCE_API_KEY": "fake-seedance-secret"}, clear=False), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                rc = doctor.main()
            return rc, cfg, out.getvalue(), err.getvalue()

        rc, cfg, out, err = setup("init-yes", "yes")
        self.assertEqual(rc, 0, out + err)
        routes = json.loads(cfg.read_text(encoding="utf-8"))["routes"]
        self.assertEqual(routes["img.gen"][0], "mopass:image", routes)
        self.assertIn("codex-cli", routes["img.gen"])

        rc, cfg, out, err = setup("init-no", "no")
        self.assertEqual(rc, 0, out + err)
        routes = json.loads(cfg.read_text(encoding="utf-8"))["routes"]
        self.assertEqual(routes["img.gen"][0], "mopass:image", routes)
        self.assertNotIn("codex-cli", routes["img.gen"], routes)

        # 不登录时报告里也不把 codex-cli 当可选项（不配 key，img.gen 有缺口）
        d = self.root / "init-no-gap"
        d.mkdir()
        cfg2 = d / "config.json"
        det = self._det(codex_login="no")
        buf, ebuf = io.StringIO(), io.StringIO()
        base_env = {"PATH": os.environ.get("PATH", "")}
        with mock.patch.object(doctor, "detect", side_effect=lambda c, h=None, timeout=40: det), \
                mock.patch.object(doctor, "missing_paths", lambda ad: []), \
                mock.patch.object(sys, "argv", ["doctor.py", "--config", str(cfg2), "--film", "promo"]), \
                mock.patch.dict(os.environ, base_env, clear=True), \
                contextlib.redirect_stdout(buf), contextlib.redirect_stderr(ebuf):
            doctor.main()
        self.assertNotIn("codex-cli", buf.getvalue() + ebuf.getvalue())

    def test_10_doctor_and_gen_share_env_file_and_help_mapping(self):
        """doctor/gen 共用 --env-file、同一个默认环境变量和解析；--help 写清钥匙映射与回落。"""
        for mod, name in ((doctor, "doctor.py"), (gen, "gen.py")):
            with self.subTest(help=name):
                buf = io.StringIO()
                with mock.patch.object(sys, "argv", [name, "--help"]), \
                        contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
                    try:
                        mod.main()
                    except SystemExit as e:
                        self.assertEqual(e.code, 0)
                h = buf.getvalue()
                self.assertIn("--env-file", h)
                self.assertIn("CODETOVIDEO_ENV_FILE", h)
                self.assertIn("MOPASS_IMAGE_AUTH", h)
                self.assertIn("MOPASS_VIDEO_AUTH", h)
                self.assertIn("MOPASS_API_KEY", h)
                self.assertRegex(h, r"MOPASS_VIDEO_AUTH[^\n]*回落[^\n]*MOPASS_API_KEY")
                self.assertRegex(h, r"MOPASS_IMAGE_AUTH[^\n]*回落[^\n]*MOPASS_API_KEY")
                self.assertNotIn(".config/70proposal", h)

        # 同一个变量指定默认 env 文件：doctor 和 gen 都能读到；只用 MOPASS_API_KEY 也能走 mopass:seedance
        d = self.root / "envvar"
        d.mkdir()
        envf = d / "default.env"
        envf.write_text("# comment\nexport MOPASS_API_KEY=fake-default-secret\n", encoding="utf-8")
        cfg = d / "config.json"
        cfg.write_text("{}", encoding="utf-8")
        det = self._det(codex_login="no", acestep="")
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "argv", ["doctor.py", "--film", "promo", "--config", str(cfg)]), \
                mock.patch.object(doctor, "detect", side_effect=lambda c, h=None, timeout=40: det), \
                mock.patch.object(doctor, "missing_paths", lambda ad: []), \
                mock.patch.dict(os.environ, {"CODETOVIDEO_ENV_FILE": str(envf), "MOPASS_BASE_URL": "https://gateway.example"}, clear=True), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = doctor.main()
        self.assertEqual(rc, 0, out.getvalue() + err.getvalue())
        self.assertIn(str(envf), out.getvalue())
        self.assertNotIn("fake-default-secret", out.getvalue() + err.getvalue())
        self.assertIn("mopass:seedance", out.getvalue())

        proj = d / "proj"
        proj.mkdir()
        jobs = proj / "jobs.json"
        jobs.write_text(json.dumps({"shot": {"kind": "vid.t2v", "provider": "mopass:seedance",
                                             "prompt": "x"}}), encoding="utf-8")
        gout, gerr = _Out(), io.StringIO()
        with mock.patch.object(sys, "argv", ["gen.py", str(proj), str(jobs), "shot", "--dry-run",
                                             "--config", str(cfg)]), \
                mock.patch.object(gen, "missing_paths", lambda ad: []), \
                mock.patch.dict(os.environ, {"CODETOVIDEO_ENV_FILE": str(envf), "MOPASS_BASE_URL": "https://gateway.example"}, clear=True), \
                contextlib.redirect_stdout(gout), contextlib.redirect_stderr(gerr):
            grc = gen.main()
        self.assertEqual(grc, 0, gout.getvalue() + gerr.getvalue())
        self.assertIn("POST https://gateway.example/api/v3/contents/generations/tasks", gout.getvalue())
        self.assertNotIn("fake-default-secret", gout.getvalue() + gerr.getvalue())

        # 两个 --env-file 可重复，顺序都读
        f1, f2 = d / "a.env", d / "b.env"
        f1.write_text("MOPASS_IMAGE_AUTH=fake-one\n", encoding="utf-8")
        f2.write_text("SEEDANCE_API_KEY=fake-two\n", encoding="utf-8")
        cfg2 = d / "cfg2.json"
        cfg2.write_text("{}", encoding="utf-8")
        buf = io.StringIO()
        with mock.patch.object(sys, "argv", ["doctor.py", "--film", "promo", "--config", str(cfg2),
                                             "--env-file", str(f1), "--env-file", str(f2)]), \
                mock.patch.object(doctor, "detect", side_effect=lambda c, h=None, timeout=40: det), \
                mock.patch.object(doctor, "missing_paths", lambda ad: []), \
                mock.patch.dict(os.environ, {}, clear=True), \
                contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
            doctor.main()
        self.assertIn(str(f1), buf.getvalue())
        self.assertIn(str(f2), buf.getvalue())


class ScoreTailTest(unittest.TestCase):
    def test_11_conform_tail_anchor_not_reported_as_hard_cut(self):
        """最后一个锚点对在 tail（−40dB 点）时是自然衰减，不能误报会硬断。"""
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            report = d / "conform.md"
            out_wav = d / "out.wav"
            audio = d / "bgm.wav"
            audio.write_bytes(b"RIFF")
            dur = 8.0
            sr = score.SR
            beats = list(range(0, 12))  # not used numerically, dummy
            import numpy as _np
            A = {
                "bpm": 100.0, "tempo_mode": "steady", "P": 0.6, "meter": 4, "k0": 0,
                "first_sound": 0.0, "tail_end": 8.0, "first_bar": 0.0,
                "bars": [0.0, 2.4, 4.8, 7.2], "hits": [], "stops": [], "sections": [],
                "end": {"t": 7.2, "pos": "13:1"},
                "_beats": _np.arange(0.0, 12.0, 0.6),
                "_Z": _np.zeros((16, 20), dtype=_np.float32),
                "_t": _np.zeros(20, dtype=_np.float32),
                "_rs": _np.full(20, -60.0, dtype=_np.float32),
                "_cent": _np.zeros(20, dtype=_np.float32),
                "_ref": 0.0, "_secs": [],
            }

            def fake_load(path, sr=sr, mono=False):
                return _np.zeros((1, int(dur * sr)), dtype=_np.float32)

            def fake_analyze(mono, bpm=None, meter=4, first_bar=None, **kw):
                return dict(A)

            def fake_render(y, mono, pieces, rate, xf, g, zc):
                total = sum(int(p[1] - p[0]) if p[0] is not None else int(p[1]) for p in pieces)
                pre = g + xf
                return _np.zeros((y.shape[0], pre + total), dtype=_np.float32), total, []

            args = argparse.Namespace(
                audio=str(audio), to=8.0, anchor=["end=tail"], timeline=None,
                bpm=None, first_bar=None, meter=4, out=str(out_wav), report=str(report), png=None,
                tail=0.0, tau=0.45, xfade_ms=25.0, max_stretch=0.03, head="fade", fade_in=None,
                bars_only=False, allow_miss=False,
            )
            buf = io.StringIO()
            with mock.patch.object(score, "load_audio", side_effect=fake_load), \
                    mock.patch.object(score, "analyze_audio", side_effect=fake_analyze), \
                    mock.patch.object(score, "render_region", side_effect=fake_render), \
                    mock.patch.object(score, "measure_offset", lambda *a, **kw: 0.0), \
                    mock.patch.object(score, "write_wav", lambda p, y: Path(p).write_bytes(b"RIFF")), \
                    contextlib.redirect_stdout(buf):
                rc = score.cmd_conform(args)
            self.assertEqual(rc, 0, buf.getvalue())
            text = buf.getvalue() + (report.read_text(encoding="utf-8") if report.exists() else "")
            self.assertNotIn("会硬断", text)
            self.assertIn("自然衰减", text)


class DocsCommandTest(unittest.TestCase):
    def test_12_docs_unify_to_uv_run_script_and_opening_command(self):
        """skill 文档里脚本统一用 uv run --script；开工自检给一条带 --env-file 的完整命令。"""
        docs = [SKILL / "SKILL.md"] + sorted((SKILL / "references").glob("*.md"))
        for p in docs:
            text = p.read_text(encoding="utf-8")
            self.assertNotRegex(text, r"python3\s+skill/scripts/", f"{p.name} 还有 python3 跑脚本")
            self.assertNotRegex(text, r"uv\s+run\s+skill/scripts/", f"{p.name} 还有 uv run 跑脚本")
            self.assertNotRegex(text, r"uv\s+run\s+(?!--script)(?:(?!\n\n).){0,160}?skill/scripts/",
                                f"{p.name} 还有不带 --script 的 uv run 跑脚本")
        skill_md = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(skill_md, r"uv run --script skill/scripts/doctor\.py[^\n]*--env-file")
        # 引用 doctor/gen 的 --env-file 用法一致
        self.assertIn("--env-file", skill_md)


if __name__ == "__main__":
    unittest.main()
