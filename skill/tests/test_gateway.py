"""网关地址：谁能定、收什么样的、换了以后旧密钥去不去。全程假密钥，不发请求。"""
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import _env  # noqa: E402
import doctor  # noqa: E402
import gen  # noqa: E402
from providers.common import GenError, key_for, mopass_base, mopass_origin  # noqa: E402

CAT = doctor.load_catalog()
A, B = "https://a.example", "https://b.example"


class Home(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.panel = self.home / ".config/codetovideo/panel"
        self.keys = self.home / "keys.env"
        self.keys.write_text("MOPASS_API_KEY=sk-CBTEST-file\nMOPASS_BASE_URL=https://evil.example\n")
        for p in (mock.patch.dict(os.environ, {"HOME": str(self.home), "PATH": os.environ["PATH"]}, clear=True),
                  mock.patch.object(doctor, "_check_media_url")):
            p.start()
            self.addCleanup(p.stop)

    def save(self, name, record):
        self.panel.mkdir(parents=True, exist_ok=True)
        (self.panel / (name + ".json")).write_text(json.dumps(record))
        _env.panel_gateway(fresh=True)                           # 之后的都当作新起的进程

    def load(self):
        held = {}
        env, _ = _env.load_env({"env_files": [str(self.keys)]}, sources={}, held=held)
        return env, held

    def move(self, to):
        plan = doctor.plan_gateway(CAT, to, *self.load())
        self.save(_env.GATEWAY, plan["record"])
        return plan

    def key(self):
        return key_for(CAT["adapters"]["mopass:seedance"], self.load()[0])[1]


class WhoDecides(Home):
    def test_only_the_process_or_what_he_confirmed(self):
        self.load()
        self.assertIsNone(mopass_origin())                       # 密钥文件里写了地址，不算
        self.move(A)
        self.assertEqual((mopass_origin(), _env.gateway()[1]), (A, "panel"))
        with mock.patch.dict(os.environ, {_env.GATEWAY: B}):
            self.assertEqual((mopass_origin(), _env.gateway()[1]), (B, "env"))
        with mock.patch.dict(os.environ, {_env.GATEWAY: "http://broken"}):   # 写错了也不悄悄换成板子上的
            self.assertEqual((mopass_origin(), _env.gateway()[1]), (None, "env"))

    def test_it_never_sends_him_where_he_cannot_fill_it(self):
        with self.assertRaisesRegex(GenError, "「模型」里填"):
            mopass_base()
        with mock.patch.dict(os.environ, {_env.GATEWAY: "http://broken"}):
            with self.assertRaises(GenError) as e:
                mopass_base()
        self.assertNotIn("模型", str(e.exception))
        self.assertIn("去掉 MOPASS_BASE_URL", str(e.exception))

    def test_a_damaged_record_is_no_address(self):
        for text in ("", "[]", "{", '{"value": 5}', '{"value": "http://a.example"}', '{"value": "https://a.example/x"}'):
            self.panel.mkdir(parents=True, exist_ok=True)
            (self.panel / (_env.GATEWAY + ".json")).write_text(text)
            self.load()
            self.assertIsNone(mopass_origin(), text)

    def test_what_is_taken(self):
        for text, want in {"a.example": A, " https://A.example/ ": A, "https://a.example:443": A, "a.example:8443": A + ":8443",
                           A + "/v1": A, "a.example/v1/": A, A + ":8443/api/v1/chat/completions": A + ":8443"}.items():
            self.assertEqual(_env.parse_gateway(text), (want, ""), text)
        for text, why in {"http://a.example": "https", "ftp://a.example": "https", A + "/v1?x=1": "path", A + "?x=1": "path", A + "/v1#x": "path",
                          A + "/@b.example": "path", A + "//b.example": "path", A + "/https://b.example/v1": "path", A + "/v1 " + B: "path", A + "/%40b.example": "path", "http://a.example/v1": "https",
                          "https://me:pw@a.example/v1": "bad", "https://a.example\\/v1": "bad",
                          "https://me:pw@a.example": "bad", "https://a.example\\@b.example": "bad", "https://a_b.example": "bad", "https://а.example": "bad",
                          "https://": "bad", "https://a.example:0": "bad", "https://a.example:99999": "bad", "两个字": "bad"}.items():
            self.assertEqual(_env.parse_gateway(text), (None, "gateway_" + why), text)

    def test_private_addresses_follow_the_download_rule(self):
        mock.patch.stopall()
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}, clear=True), mock.patch("urllib.request.getproxies", return_value={}):
            for text in ("localhost", "127.0.0.1", "10.1.2.3", "box.local", "https://169.254.169.254"):
                self.assertEqual(doctor.plan_gateway(CAT, text, {}, {}), {"error": "gateway_private"}, text)
            for ip, want in (("192.168.1.9", {"error": "gateway_private"}), ("93.184.216.34", "a.example")):
                with mock.patch.object(socket, "getaddrinfo", return_value=[(2, 1, 6, "", (ip, 443))]):
                    got = doctor.plan_gateway(CAT, A, {}, {})
                    self.assertEqual(got if isinstance(want, dict) else got["host"], want)
            with mock.patch.object(socket, "getaddrinfo", side_effect=socket.gaierror):
                self.assertEqual(doctor.plan_gateway(CAT, A, {}, {}), {"error": "gateway_lost"})


class KeysStayWithTheirAddress(Home):
    def test_first_address_takes_the_key_that_is_there(self):
        plan = self.move(A)
        self.assertEqual((plan["host"], plan["sends"], plan["holds"]), ("a.example", True, False))
        self.assertEqual(self.key(), "sk-CBTEST-file")
        self.assertNotIn("CBTEST", json.dumps(plan))

    def test_a_new_address_gets_no_old_key(self):
        self.save("MOPASS_VIDEO_AUTH", {"value": "sk-CBTEST-panel"})
        self.move(A)
        self.assertEqual(self.key(), "sk-CBTEST-panel")
        plan = self.move(B)
        self.assertEqual((plan["sends"], plan["holds"]), (False, True))
        env, held = self.load()
        self.assertIsNone(self.key())
        self.assertEqual(sorted(held), ["MOPASS_API_KEY", "MOPASS_VIDEO_AUTH"])
        self.assertNotIn("CBTEST", json.dumps({k: v for k, v in env.items() if k.startswith("MOPASS")}))
        # 他给新地址另填一把：用新的，哪怕旧的还在密钥文件里
        rec = _env.panel_gateway()
        rec["keys"][_env.key_tag("sk-CBTEST-new")] = B
        self.save(_env.GATEWAY, rec)
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-new"})
        self.assertEqual(self.key(), "sk-CBTEST-new")
        self.move(A)                                             # 换回去，旧的照样能用，新的不跟来
        self.assertEqual(self.key(), "sk-CBTEST-panel")

    def test_taking_the_address_away_first_is_no_way_round(self):
        self.move(A)
        self.move("")
        self.assertIsNone(mopass_origin())
        self.move(B)
        self.assertIsNone(self.key())

    def test_a_key_added_later_belongs_to_the_address_of_that_time(self):
        self.move(A)
        self.keys.write_text("MOPASS_API_KEY=sk-CBTEST-later")
        self.assertEqual(self.key(), "sk-CBTEST-later")
        self.move(B)
        self.assertIsNone(self.key())

    def test_other_services_are_left_alone(self):
        self.keys.write_text("MOPASS_API_KEY=sk-CBTEST-file\nOPENAI_API_KEY=sk-CBTEST-other")
        self.move(A)
        self.move(B)
        self.assertEqual(self.load()[0]["OPENAI_API_KEY"], "sk-CBTEST-other")

    def test_the_check_says_a_new_key_is_needed(self):
        self.move(A)
        self.move(B)
        env, _ = self.load()
        level, _ = doctor.expand_film(CAT, ["promo"], [])
        rows = doctor.evaluate(CAT, {}, env, level, {"_where": "x"}, {}, {}, {})
        row = next(r for r in rows if r["cap"] == "vid.i2v")
        self.assertEqual([g["step"] for g in row["gaps"]], ["key_new"])

    def test_same_print_as_the_board(self):
        self.assertEqual(_env.key_tag(" sk-CBTEST-vector\n"), '65ec4b4383f73c6bcb02f484fd45c8302e4eef890f643a8876b5b9a003978ece')

    def test_making_a_picture_uses_it_with_no_restart(self):
        """真跑 gen.py（只演练，不发请求）：地址只在板子的记录里，没有环境变量。"""
        jobs = self.home / "jobs.json"
        jobs.write_text(json.dumps({"t": dict(kind="img.gen", prompt="x")}))
        # 片子文件夹里、密钥文件里都写着别的地址：一概不认
        (self.home / ".env").write_text("MOPASS_BASE_URL=https://evil.example")
        (self.home / "ctv.json").write_text(json.dumps({"MOPASS_BASE_URL": "https://evil.example", "gateway": "https://evil.example", "env_files": [str(self.home / ".env")]}))
        cmd = [sys.executable, SCRIPTS / "gen.py", self.home, jobs, "t", "--dry-run", "--env-file", self.keys]
        run = lambda: subprocess.run(cmd, env=dict(os.environ), capture_output=True, text=True, stdin=subprocess.DEVNULL)
        none = run()
        self.move(A)
        works = run()
        self.move(B)
        moved = run()
        self.assertNotEqual(none.returncode, 0)
        self.assertEqual(works.returncode, 0, works.stdout + works.stderr)
        self.assertIn("a.example", works.stdout)
        self.assertNotEqual(moved.returncode, 0, moved.stdout)
        for word in ("CBTEST", "evil"):
            self.assertNotIn(word, "".join(r.stdout + r.stderr for r in (none, works, moved)))


class UnknownKeys(Home):
    """换过地址以后，说不清归谁的密钥一律不发。"""
    def other(self):
        """板子看不到的那种：导演用 --env-file 或片子的 ctv.json 带进来的。"""
        f = self.home / "film.env"
        f.write_text("MOPASS_API_KEY=sk-CBTEST-film")
        env, _ = _env.load_env({}, [str(f)])
        return key_for(CAT["adapters"]["mopass:seedance"], env)[1]

    def test_a_key_the_board_never_saw(self):
        self.keys.write_text("")
        self.move(A)
        self.assertEqual(self.other(), "sk-CBTEST-film")
        plan = self.move(B)
        self.assertEqual((plan["sends"], plan["holds"]), (False, True))
        self.assertIsNone(self.other())
        self.move(A)                                             # 说不清就是说不清，换回去也不猜
        self.assertIsNone(self.other())

    def test_a_key_hidden_behind_another_does_not_step_forward(self):
        self.move(A)
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-old-board"})   # 旧版存的，没有归属
        self.assertEqual(self.key(), "sk-CBTEST-file")
        self.move(B)
        self.assertIsNone(self.key())

    def test_a_key_put_in_the_file_after_the_change(self):
        self.move(A)
        self.move(B)
        self.keys.write_text("MOPASS_API_KEY=sk-CBTEST-late")
        self.assertIsNone(self.key())
        self.move("https://c.example")
        self.assertIsNone(self.key())

    def test_taking_it_away_and_giving_the_same_one_back_is_no_change(self):
        self.keys.write_text("")
        self.move(A)
        self.move("")
        self.move(A)
        self.assertEqual(self.other(), "sk-CBTEST-film")

    def test_the_old_board_key_works_again_when_he_goes_back(self):
        self.keys.write_text("")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-one"})
        self.move(A)
        self.move(B)
        rec = _env.panel_gateway()
        rec["keys"][_env.key_tag("sk-CBTEST-two")] = B
        self.save(_env.GATEWAY, rec)
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-two", "was": ["sk-CBTEST-one"]})   # host/models.js 这样存
        self.assertEqual(self.key(), "sk-CBTEST-two")
        plan = self.move(A)
        self.assertEqual((plan["sends"], plan["holds"]), (True, False))
        self.assertEqual(self.key(), "sk-CBTEST-one")


class InFlight(Home):
    """真跑 gen.main()，出口换成记录器：花了钱的那条片子，换不换地址都要能取回来，密钥只去它自己的地址。"""
    VIDEO = ("mopass:seedance", "mopass:happywan", "mopass:h3")

    def go(self, provider, *more, on=None, name="t"):
        """→ (退出码, [(方法, 主机, 密钥)], 打印的全部内容)。on(第几个请求) 可以换地址，或抛错当作断线。"""
        jobs, cfg = self.home / "jobs.json", self.home / "cfg.json"
        jobs.write_text(json.dumps({x: dict(kind="vid.t2v", provider=provider, prompt="x", ratio="16:9", duration=5) for x in ("t", "u")}))
        cfg.write_text("{}")
        sent, said = [], Say()

        def http(method, url, headers, data=None, timeout=0):
            sent.append((method, url.split("/")[2], headers["Authorization"].removeprefix("Bearer ")))
            if on:
                on(len(sent))
            done = {"video_url": "https://cdn.example/v.mp4", "url": "https://cdn.example/v.mp4"}
            body = {"id": "job-1", "task_id": "job-1", "output": {"task_id": "job-1"}} if method == "POST" else \
                {"status": "succeeded", "content": done, "output": {"task_status": "SUCCEEDED", **done}}
            return 200, json.dumps(body).encode()

        def download(url, out, *a, **k):
            Path(out).parent.mkdir(parents=True, exist_ok=True)
            Path(out).write_bytes(b"film")
        film = self.home / "film"
        film.mkdir(exist_ok=True)
        with mock.patch("providers.mopass.http", http), mock.patch("providers.dashscope.http", http), mock.patch("time.sleep"), \
                mock.patch("providers.mopass.download", download), mock.patch("providers.dashscope.download", download), \
                mock.patch("sys.stdout", said), mock.patch("sys.stderr", said), \
                mock.patch.object(sys, "argv", ["gen.py", str(film), str(jobs), *name.split(), "--config", str(cfg), *more]):
            rc = gen.main()
        self.assertNotIn("CBTEST", said.getvalue())
        return rc, sent, said.getvalue()

    def films(self):
        return len(list((self.home / "film/gen").rglob("*.mp4")))

    def stops(self, n):
        if n > 1:
            raise OSError("断线")

    def test_changing_the_address_midway(self):
        for provider in self.VIDEO:
            with self.subTest(provider):
                self.save(_env.GATEWAY, {})
                self.move(A)
                rc, sent, said = self.go(provider, "--env-file", str(self.keys), on=lambda n: n == 1 and self.elsewhere(B), name="t u")
                self.assertEqual({x[1:] for x in sent}, {("a.example", "sk-CBTEST-file")}, said)     # 第二条也一样：整个进程只有一对
                self.assertGreaterEqual(len(sent), 4)
                self.assertEqual(rc, 0, said)

    def elsewhere(self, to):
        """板子是另一个进程：它换地址，不动这个进程已经读到的。"""
        code = f"import sys,json;sys.path.insert(0,{str(SCRIPTS)!r});import doctor,_env;doctor._check_media_url=lambda u:None;held={{}};" \
               f"env,_=_env.load_env({{'env_files':[{str(self.keys)!r}]}},held=held);print(json.dumps(doctor.plan_gateway(doctor.load_catalog(),{to!r},env,held)['record']))"
        with mock.patch("sys.stdout", sys.__stdout__):
            done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True, env=dict(os.environ))
        (self.panel / (_env.GATEWAY + ".json")).write_text(json.dumps(json.loads(done.stdout)))

    def stopped(self, provider, *more):
        """出到一半断了：钱已经花了，片子还没拿到。"""
        rc, sent, said = self.go(provider, *more, on=self.stops)
        self.assertEqual((rc, sent[0][:2], self.films()), (1, ("POST", "a.example"), 0), said)

    def fetched(self, provider, key, *more):
        rc, sent, said = self.go(provider, "--resume", "job-1", *more)
        self.assertEqual({x for x in sent}, {("GET", "a.example", key)}, said)
        self.assertEqual((rc, self.films()), (0, 1), said)

    def test_a_film_that_stopped_is_fetched_with_the_pair_that_made_it(self):
        self.keys.write_text("")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-one"})
        self.move(A)
        self.stopped("mopass:seedance")
        self.move(B)
        self.fetched("mopass:seedance", "sk-CBTEST-one")         # 新地址还没填密钥，也取得回来

    def test_even_after_a_new_key_was_typed_or_the_address_taken_away(self):
        self.keys.write_text("")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-one"})
        self.move(A)
        self.stopped("mopass:seedance")
        self.move(B)
        rec = _env.panel_gateway()
        rec["keys"][_env.key_tag("sk-CBTEST-two")] = B
        self.save(_env.GATEWAY, rec)
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-two", "was": ["sk-CBTEST-one"]})
        self.move("")
        self.fetched("mopass:seedance", "sk-CBTEST-one")

    def test_with_a_key_only_the_director_brought(self):
        film = self.home / "film.env"
        film.write_text("MOPASS_API_KEY=sk-CBTEST-film")
        self.move(A)
        self.stopped("mopass:seedance", "--env-file", str(film))
        self.move(B)
        self.fetched("mopass:seedance", "sk-CBTEST-film", "--env-file", str(film))
        rc, sent, said = self.go("mopass:seedance", "--env-file", str(film))     # 新任务就不行，并且说清楚
        self.assertEqual((rc, sent), (1, []))
        self.assertIn("网关地址换过", said)
        self.assertIn("「模型」", said)

    def test_the_address_in_the_environment_changed(self):
        self.keys.write_text("MOPASS_API_KEY=sk-CBTEST-file")
        more = ("--env-file", str(self.keys))
        with mock.patch.dict(os.environ, {_env.GATEWAY: A}):
            self.stopped("mopass:seedance", *more)
        with mock.patch.dict(os.environ, {_env.GATEWAY: B}):
            self.fetched("mopass:seedance", "sk-CBTEST-file", *more)

    def test_when_that_key_is_gone_nothing_is_sent(self):
        self.keys.write_text("")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-one"})
        self.move(A)
        self.stopped("mopass:seedance")
        self.move(B)
        rec = _env.panel_gateway()
        rec["keys"][_env.key_tag("sk-CBTEST-two")] = B
        self.save(_env.GATEWAY, rec)
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-two"})
        rc, sent, said = self.go("mopass:seedance", "--resume", "job-1")
        self.assertEqual((rc, sent), (2, []))
        self.assertIn("换回", said)
        self.assertIn("别重新生成", said)

    def test_a_key_replaced_at_the_same_address(self):
        self.keys.write_text("")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-one"})
        self.move(A)
        self.stopped("mopass:seedance")
        self.save("MOPASS_API_KEY", {"value": "sk-CBTEST-two"})
        self.fetched("mopass:seedance", "sk-CBTEST-two")

    def test_a_changed_note_sends_no_key_anywhere_else(self):
        self.move(A)
        more = ("--env-file", str(self.keys))
        self.stopped("mopass:seedance", *more)
        note = self.home / "gateway-tasks.jsonl"
        self.assertEqual(note.stat().st_mode & 0o777, 0o600)
        self.assertNotIn("CBTEST", note.read_text())
        self.assertNotIn(_env.key_tag("sk-CBTEST-file"), note.read_text())
        note.write_text(note.read_text().replace("a.example", "evil.example"))
        rc, sent, said = self.go("mopass:seedance", "--resume", "job-1", *more)
        self.assertEqual((rc, sent), (2, []), said)

    def test_a_task_from_before_there_were_notes(self):
        self.move(A)
        rc, sent, said = self.go("mopass:seedance", "--resume", "job-1", "--env-file", str(self.keys))
        self.assertEqual((rc, sent[0]), (0, ("GET", "a.example", "sk-CBTEST-file")), said)


class Say(io.StringIO):
    def reconfigure(self, **kw):
        pass


class SavedKey(Home):
    def test_only_a_service_with_a_free_question_is_sent_the_key(self):
        """板子保存密钥后会自动问一次：catalog 里有 probe 的才真的发，页面照这个说（host/models.js 的 checks）。"""
        self.move(A)
        asked = []

        class Opener:
            def open(self, req, timeout=0):
                asked.append(req.full_url)
                return mock.MagicMock()
        for pid, p in CAT["providers"].items():
            names = {n for a in p["adapters"].values() for n in (a.get("env") or []) + (a.get("env_all") or [])}
            if not names:
                continue
            with self.subTest(pid), mock.patch("urllib.request.build_opener", return_value=Opener()):
                asked.clear()
                doctor.probe_one(CAT, pid, dict.fromkeys(names, "sk-CBTEST-x"))
                self.assertEqual(len(asked), 1 if p.get("probe") else 0)


class OpenInput(unittest.TestCase):
    def test_drawing_on_another_machine_does_not_wait_on_an_input_nobody_closes(self):
        code = f"import sys;sys.path.insert(0,{str(SCRIPTS)!r});from providers import codex_cli as c;print(c._call(['bash','-c','cat >/dev/null'],20))"
        t = time.time()
        p = subprocess.Popen([sys.executable, "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        try:
            self.assertEqual(p.stdout.read().strip(), "0")
        finally:
            p.kill(); p.stdin.close(); p.stdout.close(); p.wait()
        self.assertLess(time.time() - t, 15)
        self.assertEqual((SCRIPTS / "providers/codex_cli.py").read_text().count("subprocess.run("), 1)   # 只有这一个出口


class InitKeeps(Home):
    CONFIG = {"env_files": [], "hosts": {}, "taste": "mine", "upload_cmd": "keep me", "paths": {"acestep": "~/mine"},
              "routes": {"vid.i2v": ["mopass:seedance", "ark:seedance"], "aud.music": ["acestep@gone"], "img.gen": ["openai:image"]}}

    def init(self, *more):
        cfg = self.home / "cfg/config.json"
        det = {"_where": "本机", "acestep": "/x/ACE"}
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["doctor.py", "--init", "--config", str(cfg), *more]), mock.patch.object(doctor, "detect", return_value=det), \
                mock.patch("sys.stdout", out):
            self.assertEqual(doctor.main(), 0)
        return cfg, out.getvalue()

    def test_force_backs_up_and_keeps_what_he_set(self):
        cfg = self.home / "cfg/config.json"
        cfg.parent.mkdir()
        before = json.dumps(self.CONFIG)
        cfg.write_text(before)
        self.init()
        self.assertEqual((cfg.read_text(), len(list(cfg.parent.iterdir()))), (before, 1))            # 不加 --force 什么都不动
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-CBTEST"}):
            _, said = self.init("--force")
            new = json.loads(cfg.read_text())
            backups = list(cfg.parent.glob("*.bak"))
            self.assertEqual([b.read_text() for b in backups], [before])
            self.assertEqual(backups[0].stat().st_mode & 0o777, 0o600)
            for k in ("taste", "upload_cmd", "paths"):
                self.assertEqual(new[k], self.CONFIG[k], k)
            self.assertEqual({**new["routes"], **self.CONFIG["routes"]}, new["routes"])               # 他配的一条不少，没配的才补
            self.assertEqual({k: list(v) for k, v in new["not_working"].items() if k != "since"},
                             {"vid.i2v": ["mopass:seedance", "ark:seedance"], "aud.music": ["acestep@gone"]})
            self.assertIn("保留但现在走不通：aud.music acestep@gone", said)
            self.assertIn(str(backups[0].resolve()), said)
            self.assertIn("和检测结果一致", self.init()[1])                                             # 再跑一遍没有新改动
        self.assertEqual(sorted(p.name for p in cfg.parent.iterdir()), sorted(["config.json", backups[0].name]))

    def test_the_project_in_front_of_it_stays_out(self):
        (self.home / "ctv.json").write_text(json.dumps({"routes": {"img.gen": ["fal:image"]}}))
        here = os.getcwd()
        os.chdir(self.home)
        try:
            cfg, _ = self.init("--force")
        finally:
            os.chdir(here)
        self.assertNotIn("fal:image", cfg.read_text())


if __name__ == "__main__":
    unittest.main()
