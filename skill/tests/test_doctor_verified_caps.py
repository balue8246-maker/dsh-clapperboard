"""doctor / gen 的实测记录按（适配器, 能力）算，不能拿 img.gen 的一次成功把 img.ref 也标成 tested。

旧格式的 verified.jsonl 行没有 `cap`（或 cap 为空），只到适配器级：
- 单能力适配器（whisper 只挂 asr、mopass:image 以前只挂 img.gen）可以算那一项测过；
- 多能力适配器（codex-cli 同时挂 img.gen / img.ref）不算任何一项测过。
"""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
SCRIPTS = HERE.parent / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import doctor  # noqa: E402
import gen  # noqa: E402
from providers import common  # noqa: E402

CAT = common.load_catalog()

DET = {
    "_where": "本机", "host": "test-host",
    "ffmpeg": "/usr/bin/ffmpeg", "ffmpeg_ver": "9.1",
    "ff_filters": ["loudnorm", "ebur128", "xfade"], "ff_encoders": ["libx264", "prores"],
    "uv": "/usr/bin/uv", "python3": "/usr/bin/python3", "pymods": "ok",
    "font": "/tmp/Hiragino Sans GB.ttc", "blender": "", "node": "/usr/bin/node",
    "codex": "/usr/bin/codex", "codex_login": "yes",
    "mlx_whisper": "", "whisper_cli": "", "arch": "arm64", "whisper_model": "/tmp/whisper-model",
    "say": "/usr/bin/say", "acestep": "", "comfyui": "000",
}


def _rec(adapter: str, cap: str | None = None, date: str = "2026-12-18", model: str = "test-model") -> dict:
    r = {"date": date, "adapter": adapter, "provider": adapter.split(":")[0], "model": model,
         "host": "render-box", "machine": "test"}
    if cap is not None:
        r["cap"] = cap
    return r


def _write(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


class VerifiedCapsTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp = Path(self._tmp.name)

    # ------------------------------------------------------------------ helpers
    def _verified(self, rows: list[dict], name: str = "verified.jsonl") -> dict:
        p = self.tmp / name
        _write(p, rows)
        return common.read_verified(p)

    def _rows(self, verified: dict, env: dict | None = None) -> list[dict]:
        level, _manual = common.expand_film(CAT, ["promo"], ["img.ref"])
        with mock.patch.object(doctor, "missing_paths", lambda ad: []):
            return doctor.evaluate(CAT, {}, env or {}, level, DET, {}, {}, verified)

    @staticmethod
    def _codex(rows: list[dict], cap: str) -> dict:
        row = next(r for r in rows if r["cap"] == cap)
        return next(j for j in row["providers"] if j["id"] == "codex-cli" and j["host"] is None)

    @staticmethod
    def _judge(cap: str, verified: dict) -> dict:
        with mock.patch.object(doctor, "missing_paths", lambda ad: []):
            return doctor.judge(CAT, {}, {}, "codex-cli", None, DET, {}, {}, verified, cap=cap)

    def _report(self, rows: list[dict], verbose: bool = True) -> tuple[str, int]:
        sel = [r for r in rows if r["cap"] in ("img.gen", "img.ref")]
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = doctor.print_report(sel, CAT, "meta", [], verbose, det=DET)
        return buf.getvalue(), rc

    @staticmethod
    def _block(out: str, cap: str) -> tuple[str, str]:
        """返回 (能力行, 紧跟其后的 verbose 明细块)。"""
        lines = out.splitlines()
        i = next(i for i, line in enumerate(lines) if line.startswith(cap + " "))
        j = i + 1
        while j < len(lines) and lines[j].startswith(" ") and lines[j].strip():
            j += 1
        return lines[i], "\n".join(lines[i + 1:j])

    # ------------------------------------------------------------------ 1. 只测 img.gen
    def test_only_img_gen_does_not_make_img_ref_tested(self):
        verified = self._verified([_rec("codex-cli", "img.gen", "2026-12-18", "gpt-image-test")])
        rows = self._rows(verified)

        cg = self._codex(rows, "img.gen")
        self.assertEqual(cg["status"], "tested")
        self.assertIsNotNone(cg["verified"])
        self.assertEqual(cg["verified"]["cap"], "img.gen")
        self.assertEqual(doctor.short_status(cg, CAT), "tested 12-18")

        cr = self._codex(rows, "img.ref")
        self.assertIsNone(cr["verified"], "只测过 img.gen 时，img.ref 不能挂上一份实测记录")
        self.assertEqual(cr["status"], "implemented", "只测过 img.gen 时，img.ref 不能是 tested")
        self.assertEqual(doctor.short_status(cr, CAT), "implemented")
        self.assertFalse(doctor.short_status(cr, CAT).startswith("tested"))

        # judge 直接调用同口径（cap 必传，已过时的目录 tested 不能给 img.ref 背书）
        jg, jr = self._judge("img.gen", verified), self._judge("img.ref", verified)
        self.assertEqual(jg["status"], "tested")
        self.assertEqual(jg["verified"]["cap"], "img.gen")
        self.assertEqual(doctor.short_status(jg, CAT), "tested 12-18")
        self.assertEqual(jr["status"], "implemented")
        self.assertIsNone(jr["verified"])
        self.assertEqual(doctor.short_status(jr, CAT), "implemented")

    # ------------------------------------------------------------------ 2. 报告 / 明细
    def test_report_shows_img_ref_as_untested(self):
        verified = self._verified([_rec("codex-cli", "img.gen", "2026-12-18", "gpt-image-test")])
        rows = self._rows(verified)

        plain, rc = self._report(rows, verbose=False)
        self.assertEqual(rc, 0, plain)
        gl, _ = self._block(plain, "img.gen")
        rl, _ = self._block(plain, "img.ref")
        self.assertIn("codex-cli[tested 12-18]", gl)
        self.assertIn("codex-cli[implemented]", rl)
        self.assertNotIn("tested", rl)

        verbose, rc = self._report(rows, verbose=True)
        self.assertEqual(rc, 0, verbose)
        gl, gd = self._block(verbose, "img.gen")
        rl, rd = self._block(verbose, "img.ref")
        self.assertIn("tested 12-18", gl)
        self.assertIn("最近实测 2026-12-18", gd)
        self.assertNotIn("tested", rl)
        self.assertNotIn("最近实测", rd)
        self.assertIn("codex-cli", rd)

    # ------------------------------------------------------------------ 3. 两项都测过
    def test_both_caps_recorded_are_tested_with_their_own_records(self):
        verified = self._verified([
            _rec("codex-cli", "img.gen", "2026-12-18", "m-gen"),
            _rec("codex-cli", "img.ref", "2026-12-19", "m-ref"),
        ])
        rows = self._rows(verified)

        cg, cr = self._codex(rows, "img.gen"), self._codex(rows, "img.ref")
        self.assertEqual(cg["status"], "tested")
        self.assertEqual(cg["verified"]["cap"], "img.gen")
        self.assertEqual(cg["verified"]["model"], "m-gen")
        self.assertEqual(cg["verified"]["date"], "2026-12-18")
        self.assertEqual(doctor.short_status(cg, CAT), "tested 12-18")

        self.assertEqual(cr["status"], "tested")
        self.assertEqual(cr["verified"]["cap"], "img.ref")
        self.assertEqual(cr["verified"]["model"], "m-ref")
        self.assertEqual(cr["verified"]["date"], "2026-12-19")
        self.assertEqual(doctor.short_status(cr, CAT), "tested 12-19")

        jg, jr = self._judge("img.gen", verified), self._judge("img.ref", verified)
        self.assertEqual(jg["verified"]["model"], "m-gen")
        self.assertEqual(jr["verified"]["model"], "m-ref")
        self.assertEqual(doctor.short_status(jg, CAT), "tested 12-18")
        self.assertEqual(doctor.short_status(jr, CAT), "tested 12-19")

        verbose, rc = self._report(rows, verbose=True)
        self.assertEqual(rc, 0, verbose)
        gl, gd = self._block(verbose, "img.gen")
        rl, rd = self._block(verbose, "img.ref")
        self.assertIn("codex-cli[tested 12-18]", gl)
        self.assertIn("codex-cli[tested 12-19]", rl)
        self.assertIn("最近实测 2026-12-18", gd)
        self.assertIn("最近实测 2026-12-19", rd)

    # ------------------------------------------------------------------ --json 的 provider.verified 也按能力分开
    def test_doctor_json_verified_field_is_per_capability(self):
        d = Path(self._tmp.name)
        cfg = d / "config.json"
        cfg.write_text("{}", encoding="utf-8")
        _write(d / "verified.jsonl", [_rec("codex-cli", "img.gen", "2026-12-18", "m-gen")])
        out = d / "out.json"
        buf = io.StringIO()
        argv = ["doctor.py", "--config", str(cfg), "--film", "promo", "--need", "img.ref", "--json", str(out)]
        with mock.patch.object(doctor, "detect", lambda cfg_, host=None, timeout=40: dict(DET)), \
                mock.patch.object(doctor, "missing_paths", lambda ad: []), \
                mock.patch.object(sys, "argv", argv), \
                contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
            doctor.main()
        data = json.loads(out.read_text(encoding="utf-8"))
        caps = {r["cap"]: r for r in data["caps"]}

        def codex(cap):
            return next(p for p in caps[cap]["providers"] if p["id"] == "codex-cli" and p["host"] is None)

        self.assertEqual(codex("img.gen")["verified"]["cap"], "img.gen")
        self.assertEqual(codex("img.gen")["status"], "tested")
        self.assertIsNone(codex("img.ref")["verified"], "--json 里 img.ref 不能挂 img.gen 的实测记录")
        self.assertEqual(codex("img.ref")["status"], "implemented")

    # ------------------------------------------------------------------ 4. 旧格式：多能力不算
    def test_legacy_record_without_cap_does_not_count_for_multi_cap_adapter(self):
        for label, legacy in (("no-cap", _rec("codex-cli", None, "2026-12-10", "legacy-model")),
                              ("empty-cap", dict(_rec("codex-cli", None, "2026-12-10", "legacy-model"), cap=""))):
            with self.subTest(shape=label):
                verified = self._verified([legacy], name=f"legacy-{label}.jsonl")
                rows = self._rows(verified)
                for cap in ("img.gen", "img.ref"):
                    j = self._codex(rows, cap)
                    self.assertIsNone(j["verified"], f"旧记录（{label}）不能证明多能力适配器的 {cap}")
                    self.assertEqual(j["status"], "implemented")
                    self.assertEqual(doctor.short_status(j, CAT), "implemented")
                    self.assertFalse(doctor.short_status(j, CAT).startswith("tested"))
                for cap in ("img.gen", "img.ref"):
                    d = gen.describe(CAT, "codex-cli", verified, cap)
                    self.assertNotIn("tested", d)
                    self.assertNotIn("实测", d)
                    self.assertNotIn("真跑通过", d, "旧 tested_note 不能当成本项能力的实测证据")
                    self.assertEqual(d, "implemented")

    # ------------------------------------------------------------------ 5. 旧格式：单能力算
    def test_legacy_record_counts_for_single_cap_adapter_only(self):
        verified = self._verified([
            _rec("mopass:image", None, "2026-12-11", "legacy-image"),
            _rec("whisper", None, "2026-12-12", "legacy-whisper"),
        ], name="legacy-single.jsonl")
        env = {"MOPASS_IMAGE_AUTH": "test-key"}
        rows = self._rows(verified, env=env)

        mopass = next(j for j in next(r for r in rows if r["cap"] == "img.gen")["providers"]
                      if j["id"] == "mopass:image")
        self.assertIsNotNone(mopass["verified"])
        self.assertEqual(mopass["verified"]["date"], "2026-12-11")
        self.assertEqual(mopass["status"], "tested")
        self.assertEqual(doctor.short_status(mopass, CAT), "tested 12-11")

        whisper = next(j for j in next(r for r in rows if r["cap"] == "asr")["providers"]
                       if j["id"] == "whisper")
        self.assertIsNotNone(whisper["verified"])
        self.assertEqual(whisper["verified"]["date"], "2026-12-12")
        self.assertEqual(whisper["status"], "tested")
        self.assertEqual(doctor.short_status(whisper, CAT), "tested 12-12")

        self.assertEqual(common.effective_status(CAT["adapters"]["mopass:image"], verified, "img.gen"), "tested")
        self.assertEqual(common.effective_status(CAT["adapters"]["whisper"], verified, "asr"), "tested")
        # 旧记录只对单能力适配器的那一项算数：拿它去问别的能力不算
        self.assertIsNone(common.verified_record(CAT["adapters"]["mopass:image"], verified, "img.ref"))
        self.assertEqual(common.effective_status(CAT["adapters"]["mopass:image"], verified, "img.ref"), "implemented")

        dimg = gen.describe(CAT, "mopass:image", verified, "img.gen")
        self.assertIn("tested", dimg)
        self.assertIn("实测", dimg)
        self.assertIn("legacy-image", dimg)
        self.assertIn("2026-12-11", dimg)
        dw = gen.describe(CAT, "whisper", verified, "asr")
        self.assertIn("tested", dw)
        self.assertIn("实测", dw)

    # ------------------------------------------------------------------ 6. 目录静态 tested 只给单能力适配器
    def test_static_tested_only_counts_for_single_cap_adapter(self):
        empty = self._verified([], name="empty.jsonl")
        rows = self._rows(empty)
        for cap in ("img.gen", "img.ref"):
            j = self._codex(rows, cap)
            self.assertIsNone(j["verified"])
            self.assertEqual(j["status"], "implemented", f"没有实测记录时，多能力适配器的 {cap} 不能靠目录 static tested")
        self.assertEqual(common.effective_status(CAT["adapters"]["whisper"], empty, "asr"), "tested")
        self.assertEqual(common.effective_status(CAT["adapters"]["mopass:image"], empty, "img.gen"), "implemented")
        # cap=None 的旧口径保留（适配器级）：多能力适配器 static tested 仍是 tested
        self.assertEqual(common.effective_status(CAT["adapters"]["codex-cli"], empty), "tested")

    # ------------------------------------------------------------------ 7. cap 不在该适配器 caps / 未知适配器 / 新记录不串项
    def test_records_for_other_caps_or_unknown_adapters_are_ignored(self):
        verified = self._verified([
            _rec("codex-cli", "aud.tts", "2026-12-18", "wrong-cap"),
            _rec("ghost", "img.gen", "2026-12-18", "ghost-model"),
            _rec("mopass:image", "vid.i2v", "2026-12-18", "wrong-cap-image"),
        ], name="invalid-caps.jsonl")
        for cap in ("img.gen", "img.ref"):
            self.assertIsNone(common.verified_record(CAT["adapters"]["codex-cli"], verified, cap))
            self.assertEqual(common.effective_status(CAT["adapters"]["codex-cli"], verified, cap), "implemented")
        self.assertIsNone(common.verified_record(CAT["adapters"]["mopass:image"], verified, "img.gen"))
        self.assertIsNone(common.verified_record(CAT["adapters"]["mopass:image"], verified, "img.ref"))
        self.assertEqual(common.effective_status(CAT["adapters"]["mopass:image"], verified, "img.gen"), "implemented")
        # 另一项的实测记录不能串到这一项
        only_ref = self._verified([_rec("codex-cli", "img.ref", "2026-12-19", "m-ref")], name="only-ref.jsonl")
        rows = self._rows(only_ref)
        self.assertEqual(self._codex(rows, "img.ref")["status"], "tested")
        self.assertIsNone(self._codex(rows, "img.gen")["verified"])
        self.assertEqual(self._codex(rows, "img.gen")["status"], "implemented")

    # ------------------------------------------------------------------ 8. describe 同口径
    def test_describe_uses_per_cap_verdict(self):
        only_gen = self._verified([_rec("codex-cli", "img.gen", "2026-12-18", "m-gen")], name="g.jsonl")
        dg = gen.describe(CAT, "codex-cli", only_gen, "img.gen")
        dr = gen.describe(CAT, "codex-cli", only_gen, "img.ref")
        self.assertIn("tested", dg)
        self.assertIn("实测", dg)
        self.assertIn("2026-12-18", dg)
        self.assertIn("m-gen", dg)
        self.assertNotIn("tested", dr)
        self.assertNotIn("实测", dr)
        self.assertNotIn("真跑通过", dr)
        self.assertNotIn("m-gen", dr)
        self.assertEqual(dr, "implemented")

        both = self._verified([
            _rec("codex-cli", "img.gen", "2026-12-18", "m-gen"),
            _rec("codex-cli", "img.ref", "2026-12-19", "m-ref"),
        ], name="both.jsonl")
        dr2 = gen.describe(CAT, "codex-cli", both, "img.ref")
        self.assertIn("tested", dr2)
        self.assertIn("实测", dr2)
        self.assertIn("2026-12-19", dr2)
        self.assertIn("m-ref", dr2)
        self.assertNotIn("m-gen", dr2)

    # ------------------------------------------------------------------ 9. pick 两处 describe 也传 cap
    def test_pick_reason_uses_per_cap_verdict(self):
        only_gen = self._verified([_rec("codex-cli", "img.gen", "2026-12-18", "m-gen")], name="pick-g.jsonl")
        both = self._verified([
            _rec("codex-cli", "img.gen", "2026-12-18", "m-gen"),
            _rec("codex-cli", "img.ref", "2026-12-19", "m-ref"),
        ], name="pick-both.jsonl")
        cfg = {"routes": {"img.ref": ["codex-cli"], "img.gen": ["codex-cli"]}}
        with mock.patch.object(gen, "local_codex_ok", lambda: (True, "")), \
                mock.patch.object(gen, "missing_paths", lambda ad: []):
            # 路由分支
            aid, host, why = gen.pick(CAT, cfg, {}, "img.ref", None, only_gen)
            self.assertEqual(aid, "codex-cli")
            self.assertNotIn("tested", why)
            self.assertNotIn("实测", why)
            self.assertIn("implemented", why)
            aid, host, why = gen.pick(CAT, cfg, {}, "img.gen", None, only_gen)
            self.assertEqual(aid, "codex-cli")
            self.assertIn("tested", why)
            self.assertIn("12-18", why)
            self.assertIn("m-gen", why)
            self.assertIn("实测", why)
            # 指定 provider 分支
            aid, host, why = gen.pick(CAT, {}, {}, "img.ref", "codex-cli", only_gen)
            self.assertEqual(aid, "codex-cli")
            self.assertNotIn("tested", why)
            self.assertNotIn("实测", why)
            self.assertIn("implemented", why)
            aid, host, why = gen.pick(CAT, {}, {}, "img.ref", "codex-cli", both)
            self.assertEqual(aid, "codex-cli")
            self.assertIn("tested", why)
            self.assertIn("12-19", why)
            self.assertIn("实测", why)
            self.assertIn("m-ref", why)

    # ------------------------------------------------------------------ 10. round-trip / 最新一条
    def test_append_verified_roundtrip_legacy_line_and_latest_wins(self):
        p = self.tmp / "roundtrip.jsonl"
        common.append_verified(p, "codex-cli", "codex-cli", "model-first", "img.ref", "render-box")
        common.append_verified(p, "codex-cli", "codex-cli", "model-second", "img.ref", "render-box")
        raw = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines()]
        self.assertTrue(all(r.get("cap") == "img.ref" for r in raw), raw)

        v = common.read_verified(p)
        self.assertIn("img.ref", v["codex-cli"])
        r = common.verified_record(CAT["adapters"]["codex-cli"], v, "img.ref")
        self.assertIsNotNone(r)
        self.assertEqual(r["cap"], "img.ref")
        self.assertEqual(r["model"], "model-second", "同一 (adapter, cap) 多行取最后一条")
        self.assertIsNone(common.verified_record(CAT["adapters"]["codex-cli"], v, "img.gen"))

        # 手写旧格式（没有 cap）混在同一文件：多能力适配器不认；单能力适配器认
        with p.open("a", encoding="utf-8") as f:
            f.write(json.dumps(_rec("codex-cli", None, "2026-12-01", "legacy-codex"),
                               ensure_ascii=False) + "\n")
            f.write(json.dumps(_rec("mopass:image", None, "2026-12-01", "legacy-image"),
                               ensure_ascii=False) + "\n")
        v = common.read_verified(p)
        self.assertEqual(common.verified_record(CAT["adapters"]["codex-cli"], v, "img.ref")["model"], "model-second")
        self.assertIsNone(common.verified_record(CAT["adapters"]["codex-cli"], v, "img.gen"),
                          "旧格式行不能给多能力适配器的另一项背书")
        self.assertEqual(common.verified_record(CAT["adapters"]["mopass:image"], v, "img.gen")["model"], "legacy-image")


if __name__ == "__main__":
    unittest.main()
