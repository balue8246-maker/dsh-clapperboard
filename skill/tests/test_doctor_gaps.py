"""自检说「缺」时要说对：差哪一步、哪条路线、怎么补；装在别的机器上的要认得出来。

2026-12-22 真做片时撞上的：能用的东西被报成「缺」，导演信了，悄悄换了一种做法。
"""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import doctor  # noqa: E402
import gen  # noqa: E402

CAT = doctor.load_catalog()
BARE = {"_where": "本机", "host": "here", "ffmpeg": "/x/ffmpeg", "ffmpeg_ver": "9", "ff_filters": [], "ff_encoders": ["libx264", "prores"],
        "uv": "/x/uv", "font": "/x/f.ttc", "arch": "arm64", "comfyui": "000"}
BOX = {"_where": "box", "host": "box", "uv": "/x/uv", "arch": "arm64", "codex": "/x/codex", "codex_login": "yes",
       "whisper_model": "/m/whisper-large-v3-turbo", "acestep": "/m/ACE-Step-1.5"}
DOWN = {"_where": "box", "_error": "30s 没回应"}
KEY = {"MOPASS_API_KEY": "sk-CBTEST-gateway"}


def judge_all(routes, env=None, box=BOX, films=("promo", "voice"), hosts=None, gateway=None, probes=None):
    cfg = {"hosts": {"box": {"run": "false"}} if hosts is None else hosts, "routes": routes}
    level, _ = doctor.expand_film(CAT, list(films), [])
    environ = {k: v for k, v in os.environ.items() if k != "MOPASS_BASE_URL"}
    if gateway:
        environ["MOPASS_BASE_URL"] = gateway
    names = {h for lst in routes.values() for r in lst if (h := doctor.parse_route(r)[1])}
    with mock.patch.dict(os.environ, environ, clear=True), mock.patch.object(doctor, "detect", return_value=box), \
            mock.patch.object(gen, "local_codex_ok", return_value=(False, "")):
        rows = doctor.evaluate(CAT, cfg, env or {}, level, BARE, doctor.detect_hosts(cfg, names, {}), probes or {}, {})
        for r in rows:
            if r["kind"] == "gen" and r["state"] == "缺":
                r["alts"] = doctor.alternatives(CAT, r["cap"], env or {})
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = doctor.print_report(rows, CAT, "meta", [], False, det=BARE, films=list(films), need=[])
    return {r["cap"]: r for r in rows}, buf.getvalue(), code


def steps(row):
    return [g["step"] for g in row["gaps"]]


class SaysWhichStep(unittest.TestCase):
    def test_key_there_only_the_address_missing(self):
        for routes in ({"vid.i2v": ["mopass:seedance", "mopass:h3"]}, {}):       # 点了名的、没写路由的都一样
            with self.subTest(routes=routes):
                rows, text, _ = judge_all(routes, KEY)
                self.assertEqual(steps(rows["vid.i2v"]), ["gateway"])
                part = text[text.index("］vid.i2v"):]
                self.assertLess(part.index("密钥已经有了，还差网关地址"), part.index("ARK_API_KEY"))   # 排在申请新密钥前面
        rows, _, _ = judge_all({"vid.i2v": ["mopass:seedance"]}, KEY, gateway="https://gateway.invalid")
        self.assertEqual((rows["vid.i2v"]["state"], rows["vid.i2v"]["gaps"]), ("有", []))

    def test_nothing_is_said_to_be_there_when_it_is_not(self):
        rows, text, _ = judge_all({"vid.i2v": ["mopass:seedance"]})
        self.assertEqual(steps(rows["vid.i2v"]), ["gateway_key"])
        self.assertNotIn("密钥已经有了", text)
        rows, text, _ = judge_all({})                                            # 没配过这家，就不提它
        self.assertNotIn("Mopass", text)

    def test_other_services_get_the_same_treatment(self):
        rows, _, _ = judge_all({"vid.i2v": ["ark:seedance"], "vid.flf": ["nobody:video"], "aud.music": ["openrouter:lyria"], "img.gen": ["fal:image"]},
                               {"OPENROUTER_API_KEY": "sk-CBTEST"}, probes={"openrouter": ("bad_key", "401")})
        self.assertEqual([steps(rows[c]) for c in ("vid.i2v", "vid.flf", "aud.music", "img.gen")], [["key"], ["unknown"], ["key_bad"], ["no_adapter"]])

    def test_a_broken_first_choice_is_told_even_when_another_route_works(self):
        rows, text, _ = judge_all({"img.gen": ["mopass:image", "codex-cli@box"]}, KEY)
        self.assertEqual((rows["img.gen"]["state"], steps(rows["img.gen"])), ("有", ["gateway"]))
        self.assertIn("现在走 codex-cli@box", text)


class OtherMachines(unittest.TestCase):
    ROUTES = {"asr": ["whisper@box"], "aud.music": ["acestep@box"], "img.gen": ["codex-cli@box"]}

    def test_installed_there_counts(self):
        rows, text, _ = judge_all(self.ROUTES)
        for cap in self.ROUTES:
            self.assertEqual(rows[cap]["state"], "有", cap)
            self.assertEqual(rows[cap]["usable"][0]["host"], "box", cap)
        self.assertNotIn("git clone", text)
        self.assertIn("要在 box 上自己跑", text)

    def test_off_and_not_installed_and_never_described_are_three_answers(self):
        off, _, _ = judge_all(self.ROUTES, box=DOWN)
        empty, text, _ = judge_all(self.ROUTES, box={"_where": "box", "host": "box", "uv": "/x/uv", "arch": "arm64"})
        nohow, _, _ = judge_all(self.ROUTES, hosts={"box": {}})
        nobody, _, _ = judge_all(self.ROUTES, hosts={})
        for cap in self.ROUTES:
            self.assertEqual([steps(x[cap]) for x in (off, empty, nohow, nobody)], [["host_down"], ["not_installed"], ["host_unset"], ["host_unset"]], cap)
            self.assertIn("连不上", off[cap]["gaps"][0]["say"])
            self.assertNotIn("连不上", empty[cap]["gaps"][0]["say"])
        self.assertIn("装法：", text)

    def test_the_same_service_here_is_told_apart_from_the_one_there(self):
        level, _ = doctor.expand_film(CAT, ["promo"], [])
        cfg = {"hosts": {"box": {"run": "x"}}, "routes": {"img.gen": ["codex-cli@box"]}}
        rows = doctor.evaluate(CAT, cfg, {}, level, dict(BARE, codex="/x/codex", codex_login="yes"), {"box": DOWN}, {}, {})
        row = next(r for r in rows if r["cap"] == "img.gen")
        self.assertEqual(doctor.route_text(row, CAT), "box 现在连不上，不知道那边的 Codex 能不能用；可以改用这台电脑上的 Codex")

    def test_the_check_does_not_wait_on_an_input_nobody_closes(self):
        """连主机的命令会先读完标准输入；板子给的管道不关，以前每次都等到超时，再把那台机器上的全说成缺。"""
        with tempfile.TemporaryDirectory() as d:
            run = Path(d) / "reach"
            run.write_text('#!/bin/sh\ncat >/dev/null\nexec sh -c "$1"\n')
            run.chmod(0o755)
            code = f"import sys,json;sys.path.insert(0,{str(SCRIPTS)!r});import doctor;print(json.dumps(doctor.detect({{'hosts':{{'box':{{'run':{str(run)!r}}}}}}},'box',timeout=25)))"
            t = time.time()
            p = subprocess.Popen([sys.executable, "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=dict(os.environ, CTV_CODEX_WAIT="2"))
            try:
                out = p.stdout.read()
            finally:
                p.kill(); p.stdin.close(); p.stdout.close(); p.wait()
        self.assertNotIn("_error", json.loads(out), out)
        self.assertLess(time.time() - t, 24)

    def test_several_machines_are_asked_at_once(self):
        cfg = {"hosts": {h: {"run": "x"} for h in "abc"}}
        with mock.patch.object(doctor, "detect", side_effect=lambda c, h: time.sleep(0.4) or {"_where": h}):
            t = time.time()
            self.assertEqual(list(doctor.detect_hosts(cfg, "cab", {})), ["a", "b", "c"])
        self.assertLess(time.time() - t, 1)


class TellsTheOwner(unittest.TestCase):
    def test_every_gap_says_what_to_tell_him_and_the_report_reaches_its_end(self):
        rows, text, code = judge_all({"vid.i2v": ["mopass:seedance"], "vid.t2v": ["mopass:seedance"]}, KEY)
        gaps = text[text.index("缺口："):]
        self.assertEqual(gaps.count("\n  ［"), gaps.count("先告诉用户："))
        self.assertIn("不能把选好的图拍成视频；补上以后，", gaps)
        self.assertIn("［可选］vid.t2v", gaps)                                    # 自己配了路线的，可选也要说
        self.assertEqual(code, 2)
        self.assertTrue(text.strip().splitlines()[-1].startswith("必配缺口"))      # 以前列完替代就崩了，结论从没打印过

    def test_words_exist_for_every_ability(self):
        for cap, c in CAT["capabilities"].items():
            if not c.get("local"):
                self.assertTrue(all(c["owner"].get(k) for k in ("name", "without", "gain")), cap)


if __name__ == "__main__":
    unittest.main()
