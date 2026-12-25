#!/usr/bin/env python3
"""cut.schema.md 回归：文档里写的字段、默认、限制必须和现在的代码对得上。

只断言会坏的事实（字段集合、谁读、阈值、timeline 键、分支行为），不断言整句文案。
本机可以没有 numpy/cv2/PIL：模块顶部只读源码文本，不 import assemble/stage；
需要真跑 validate/build_legacy_layers/render_quantized 的测试在 test 方法内部再 import（装齐依赖再跑）。
"""
from __future__ import annotations

import ast
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "skill"
SCRIPTS = SKILL / "scripts"
DOC = SCRIPTS / "cut.schema.md"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

ASSEMBLE = (SCRIPTS / "assemble.py").read_text(encoding="utf-8")
STAGE = (SCRIPTS / "stage.py").read_text(encoding="utf-8")
CHECK = (SCRIPTS / "check.py").read_text(encoding="utf-8")
PRINT = (SCRIPTS / "print.py").read_text(encoding="utf-8")
RECORD = (SCRIPTS / "record.py").read_text(encoding="utf-8")
DELIVER = (SCRIPTS / "deliver.py").read_text(encoding="utf-8")
CUT = (SCRIPTS / "_cut.py").read_text(encoding="utf-8")
PUBLISH = (ROOT / "host" / "publish.js").read_text(encoding="utf-8")
STORE = (ROOT / "host" / "store.js").read_text(encoding="utf-8")

TOP_FIELDS = {"fps", "size", "kind", "black", "print", "lens", "shots", "audio"}
SHOT_FIELDS = {
    "id", "src", "kind", "in", "frames", "motion", "ui", "caption", "texts",
    "speed", "push", "fit", "seq_fps", "layers", "form", "note", "picture",
}


def body() -> str:
    return DOC.read_text(encoding="utf-8")


def section(text: str, heading: str) -> str:
    """取 `## 顶层` / `## shot` / `### layer` / `## 输出` 的正文，到下一个 2/3 级标题为止。"""
    m = re.search(rf"^{re.escape(heading)}\s*$", text, re.M)
    if not m:
        raise AssertionError(f"cut.schema.md 没有小节 {heading!r}")
    rest = text[m.end():]
    nxt = re.search(r"^#{2,3} ", rest, re.M)
    return rest[:nxt.start()] if nxt else rest


def table_rows(sec: str) -> dict[str, str]:
    """解析小节里第一张表的首列字段名 → 该行其余单元格文本。跳过表头和「其他」行。"""
    rows: dict[str, str] = {}
    started = False
    for line in sec.splitlines():
        s = line.strip()
        if s.startswith("|"):
            started = True
            cells = [c.strip() for c in s.strip("|").split("|")]
            if all(set(c) <= set("-: ") for c in cells):
                continue
            if cells[0] == "字段" or "其他" in cells[0]:
                continue
            names = re.findall(r"`([^`]+)`", cells[0])
            if not names:
                raise AssertionError(f"表行首列没写字段名：{s[:80]}")
            for name in names:
                rows[name] = " | ".join(cells[1:])
        elif started:
            break
    return rows


def func_src(src: str, name: str) -> str:
    """顶层函数源码切片（看它到底读不读某个键）。"""
    tree = ast.parse(src)
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return ast.get_source_segment(src, node) or ""
    raise AssertionError(f"源码里没有函数 {name}")


def line_with(text: str, needle: str) -> str:
    for line in text.splitlines():
        if needle in line:
            return line
    raise AssertionError(f"文档里没有含 {needle!r} 的行")


class CutSchemaDocFields(unittest.TestCase):
    def test_top_level_fields_and_readers(self):
        text = body()
        rows = table_rows(section(text, "## 顶层"))
        self.assertEqual(set(rows), TOP_FIELDS, "顶层字段集合和代码对不上")
        for f in ("fps", "size", "print", "lens", "audio"):
            self.assertIn(f'cut.get("{f}"', ASSEMBLE, f"assemble.py 没读顶层 {f}")
        self.assertIn('cut["shots"]', ASSEMBLE)
        self.assertIn('cut.get("shots")', ASSEMBLE)
        # 顶层 kind 只由 check.py 读，assemble.py 不读
        self.assertRegex(CHECK, r'\(cut or \{\}\)\.get\("kind"\)')
        self.assertNotIn('cut.get("kind")', ASSEMBLE)
        self.assertIn("check.py", rows["kind"])
        self.assertRegex(rows["kind"], r"assemble\.py`? 不读")

    def test_shot_table_fields_and_readers(self):
        text = body()
        rows = table_rows(section(text, "## shot"))
        self.assertEqual(set(rows), SHOT_FIELDS, "shot 表字段集合和代码对不上")
        self.assertNotIn("out", rows)
        self.assertNotIn("reverse", rows)
        # assemble.py 真读的
        for f in ("id", "src", "kind", "frames", "motion", "caption", "speed", "push",
                  "fit", "seq_fps", "layers", "form"):
            # 不卡引号/函数位置：重构后 _cut_inputs 等新函数可能用单引号读同一个键
            self.assertRegex(ASSEMBLE, rf'["\']{re.escape(f)}["\']', f"assemble.py 没读 shot.{f}")
        self.assertRegex(ASSEMBLE, r'use\.get\(["\']form["\']\)|s\.get\(["\']form["\']\)')
        # in 走 _cut.shot_in；check.py / halfcut.py / voice.py 也读
        self.assertIn('shot.get("in"', CUT)
        self.assertIn('s.get("in", 0)', CHECK)
        # 这三样 assemble.py 完全不读，别写成它读
        for f in ("ui", "texts", "note"):
            self.assertNotRegex(ASSEMBLE, rf'["\']{re.escape(f)}["\']', f"assemble.py 不该读 shot.{f}")
        self.assertIn("check.py", rows["ui"])
        self.assertIn('cs.get("ui")', CHECK)
        self.assertIn("publish.js", rows["texts"])
        self.assertIn("texts", PUBLISH)
        self.assertIn("publish.js", rows["note"])
        self.assertIn("shot.note", PUBLISH)
        # id 不写：validate 报错叫 #序号，但 timeline 写的是 null
        self.assertIn("null", rows["id"])
        self.assertIn("#序号", rows["id"])

    def test_shot_out_and_reverse_are_ignored_and_documented(self):
        shot_body = section(body(), "## shot")
        self.assertNotIn("out", table_rows(shot_body))
        self.assertNotIn("reverse", table_rows(shot_body))
        ignored = [line for line in shot_body.splitlines()
                   if "`out`" in line and "`reverse`" in line]
        self.assertTrue(ignored, "shot 一节要写明 shot 级 out/reverse 被忽略")
        self.assertRegex(ignored[0], r"忽略|不参与渲染")
        # 新结构：validate / _cut_inputs / _run_cut_once 是碰 shot 字典的几处（run_cut 只是重试外壳）
        for name in ("validate", "_cut_inputs", "_run_cut_once"):
            fn = func_src(ASSEMBLE, name)
            self.assertNotRegex(fn, r'\bs(?:\.get\(|\[)["\'](?:out|reverse)["\']|shot\.get\(["\'](?:out|reverse)["\']',
                                f"{name} 不该读 shot 级 out/reverse")
        for name in ("build_legacy_layers", "render_quantized", "load_track"):
            self.assertNotIn("reverse", func_src(STAGE, name))
        # 整份文件里不许出现 reverse 这个字段（可有 reversed(...)，所以按词边界，不按子串）
        self.assertNotRegex(ASSEMBLE, r'\breverse\b')
        self.assertNotRegex(STAGE, r'\breverse\b')

    def test_caption_ui_and_top_kind_consumers(self):
        text = body()
        top = table_rows(section(text, "## 顶层"))
        shots = table_rows(section(text, "## shot"))
        self.assertIn("CAPTION_MAX = 20", ASSEMBLE)
        self.assertIn("MAX_CAPTION_CHARS = 20", DELIVER)
        self.assertRegex(shots["caption"], r"20\s*字")
        self.assertIn("shots.<id>.caption", shots["caption"])
        self.assertIn("record.py:timeline_data", shots["caption"])
        self.assertIn("len(cap.strip()) > CAPTION_MAX", func_src(ASSEMBLE, "validate"))
        self.assertRegex(func_src(ASSEMBLE, "_run_cut_once"),
                         r"row\[['\"]caption['\"]\]\s*=\s*s\[['\"]caption['\"]\]\.strip\(\)")
        self.assertIn("typeof shot.caption === 'string' ? shot.caption.trim() : ''", PUBLISH)
        # ui：只有 check.py 读；assemble.py 的顶层 kind 也不读
        self.assertRegex(shots["ui"], r"assemble\.py`? 不读")
        self.assertIn('cs.get("ui")', CHECK)
        self.assertIn("check.py", top["kind"])
        self.assertNotIn('cut.get("kind")', ASSEMBLE)


class CutSchemaDocDetails(unittest.TestCase):
    def test_layer_out_len_and_speed_rules_match_code(self):
        layer = section(body(), "### layer")
        for f in ("src", "blend", "opacity", "in", "speed", "seq_fps", "fit", "push", "track", "out", "len"):
            self.assertIn(f"`{f}`", layer, f"layer 一节没写 {f}")
        self.assertRegex(layer, r"`out` 和 `len`")
        self.assertIn("都写", layer)
        self.assertRegex(layer, r"`len`[^\n]*≥[^\n]*`frames`")
        self.assertIn("render_quantized", layer)
        self.assertIn("build_legacy_layers", layer)
        self.assertIn("CtvError", layer)
        self.assertRegex(layer, r"`speed`\s*≤\s*0|`speed`\s*<=\s*0")
        self.assertIn("只写 `out` 或只写 `len`", layer)
        self.assertIn("不认 `out`/`len`", layer)          # check.py 估算 caveat

        for pat in ('if l.get("out") is not None and l.get("len") is not None:',
                    "span = max(1, int(round(active_len * speed)))",
                    "if speed <= 0:", "speed 要 > 0",
                    "if lf < length:", "帧短",
                    'tr.get("track") or tr.get("offsets")'):
            self.assertIn(pat, STAGE, f"stage.py 不再有 {pat!r}，测试/文档要跟着改")
        fn = func_src(STAGE, "build_legacy_layers")
        self.assertIn('l.get("out")', fn)
        self.assertIn('l.get("len")', fn)
        self.assertIn("speed <= 0", fn)
        self.assertIn("if lf < length:", func_src(STAGE, "render_quantized"))
        # check.py 的源帧数核对不认 layer out/len
        cs = func_src(CHECK, "check_cut_sources")
        self.assertNotIn('l.get("out")', cs)
        self.assertNotIn('l.get("len")', cs)
        self.assertIn('l.get("speed", 1.0)', cs)

    def test_print_and_lens_descriptions_match_code(self):
        text = body()
        top_body = section(text, "## 顶层")
        lens_row = table_rows(top_body)["lens"]
        self.assertNotIn("整片共用", text, "grain_seed 不是整片共用同一份噪声；每镜种子由 seed+镜头 id 合出")
        self.assertIn("shot_seed", top_body)
        self.assertRegex(top_body, r"grain_seed[^\n]*镜头 id|镜头 id[^\n]*grain_seed")
        self.assertIn("grade → LUT → 颗粒", top_body)
        self.assertIn("Cm=86", top_body)
        self.assertIn("grade=false", top_body)
        for pat in ("Cm = 86", "if self.do_grade:", "apply_lut", "grain_for",
                    "def shot_seed", 'hashlib.sha256(f"{base}:{shot_id}"',
                    'grade=d.get("grade", True)', 'soften=d.get("soften", 0.4)',
                    'grain=d.get("grain", 0.035)', 'grain_seed=d.get("grain_seed", 7)'):
            self.assertIn(pat, PRINT, f"print.py 不再有 {pat!r}")
        # lens.ca 是绕中心的横向色差（R 外 / B 内），不只说「角落色差像素」
        self.assertIn("横向色差", lens_row)
        self.assertIn("R 向外", lens_row)
        self.assertIn("B 向内", lens_row)
        self.assertIn("过底片之前", lens_row)
        self.assertIn("for ch, sgn in ((0, 1), (2, -1)):", ASSEMBLE)
        self.assertIn("s = 1 + sgn * self.ca / hd", ASSEMBLE)
        # run_cut 现在只是重试外壳；真正过画面的是 _stitch_frames（单线程）和 _print_block（并行块）
        single = func_src(ASSEMBLE, "_stitch_frames")
        self.assertLess(single.index("img = lens(img)"), single.index("look.apply("),
                        "单线程拼接要先把 lens 加了再过 look.apply（底片）")
        block = func_src(ASSEMBLE, "_print_block")
        self.assertLess(block.index("img = lens(img)"), block.index("lk.apply("),
                        "并行底片块也要先 lens 再过 look.apply")

    def test_texts_rules_match_publish_js(self):
        row = table_rows(section(body(), "## shot"))["texts"]
        for pat in ("raw.length > 12", "text.length > 200",
                    "inFrame >= outFrame", "outFrame > shotFrames",
                    "item.in === undefined || item.in === null ? 0 : item.in",
                    "item.out === undefined || item.out === null ? shotFrames : item.out",
                    "item.text.trim()", "box.every", "value >= 0 && value <= 1",
                    "const shotFrames = Number(shot.end) - Number(shot.start)"):
            self.assertIn(pat, PUBLISH, f"publish.js 不再有 {pat!r}")
        for token in ("12", "200", "0..1", "镜内帧", "0 ≤ in < out ≤", "默认", "`out` 不含"):
            self.assertIn(token, row, f"texts 一行缺 {token}")
        self.assertRegex(row, r"assemble\.py[^\n]*不读")
        self.assertNotIn('"texts"', ASSEMBLE)
        self.assertIn("if (shot.texts !== undefined) cutTexts[shotId] = shot.texts", PUBLISH)
        self.assertIn("if (!shot || !shot.id) continue", PUBLISH)
        # out 不含：板子和后台都按 [start+in, start+out) 取帧
        self.assertIn("frame>=shot.start+x.in&&frame<shot.start+x.out",
                      (ROOT / "client" / "src" / "54-retext.js").read_text(encoding="utf-8"))
        self.assertIn("shotFrame < lineIn || shotFrame >= lineOut", STORE)


class CutSchemaTimelineAndCheck(unittest.TestCase):
    def test_timeline_keys_match_run_cut_and_record_timeline(self):
        out_sec = section(body(), "## 输出")
        # 新结构：run_cut 是重试外壳；timeline 在 _run_cut_once 组装，每镜行在 _stitch_all，caption 事后补
        once = func_src(ASSEMBLE, "_run_cut_once")
        for pat in ("fps=fps", "size=[W, H]", "frames=total", "duration=round(total / fps, 4)",
                    "output=str(out)", "cut=str(cut_path)", "shots=rows"):
            self.assertIn(pat, once, f"_run_cut_once 写 timeline 的代码变了：{pat!r}")
        self.assertRegex(once, r"print=cut\.get\(['\"]print['\"], \{\}\)")
        self.assertRegex(once, r"row\[['\"]caption['\"]\]\s*=\s*s\[['\"]caption['\"]\]\.strip\(\)")
        st = func_src(ASSEMBLE, "_stitch_all")
        for pat in ("id=sid", 'kind=use.get("kind")', 'form=use.get("form")', 'motion=use.get("motion")',
                    "frames=n", "start_s=round(start / fps, 4)"):
            self.assertIn(pat, st, f"_stitch_all 写每镜 timeline 行的代码变了：{pat!r}")
        tl = func_src(RECORD, "timeline_data")
        for k in ("fps", "size", "frames", "duration", "print", "shots"):
            self.assertIn(f'"{k}"', tl)
        for absent in ('"cut"', '"output"', "texts"):
            self.assertNotIn(absent, tl, f"record.timeline_data 不该有 {absent}")
        self.assertIn('sdef.get("caption", "")', tl)
        self.assertIn("record_mod.timeline_data(rec)", func_src(ASSEMBLE, "_render_record"))

        cut_line = line_with(out_sec, "旧 cut 路")
        rec_line = line_with(out_sec, "record 路（`assemble.py")
        for k in ("fps", "size", "frames", "duration", "output", "cut", "print", "shots",
                  "id", "kind", "form", "motion", "src", "start", "end", "start_s", "end_s", "caption"):
            self.assertIn(f"`{k}`", cut_line, f"timeline 说明缺 {k}")
        self.assertIn("没有 `output`", rec_line)
        self.assertIn("没有 `cut`", rec_line)
        self.assertIn("shots.<id>.caption", rec_line)
        # deliver/check 的找法：timeline 有 cut 就顺；record 路没有 cut → 显式 --cut
        self.assertIn('rec = timeline.get("cut")', DELIVER)
        self.assertIn("if not isinstance(rec, str) or not rec.strip():", DELIVER)
        self.assertIn('"cut": str(cut_path) if cut_path else None', DELIVER)
        self.assertRegex(out_sec, r"record 路 timeline 没有 `cut`[^\n]*显式 `--cut")
        self.assertRegex(out_sec, r"record 路 timeline 没有 `cut`[^\n]*`check\.py --cut`")

    def test_cache_and_source_recheck_match_code_and_doc(self):
        cache = section(body(), "## 底片缓存与发布前复核（旧 cut 路）")
        for token in ("edit/print/cuts/", "--no-print-cache", "间接源", "只缓存可确认自含的源",
                      "发布前复核", "reused", "最多 3 次", "edit/print/<键>/"):
            self.assertIn(token, cache, f"缓存/复核一节缺 {token}")
        self.assertIn("--no-print-cache", ASSEMBLE)
        self.assertIn("no_print_cache", ASSEMBLE)
        self.assertIn("'cuts'", func_src(ASSEMBLE, "_print_root"))
        self.assertIn("def _direct_media", ASSEMBLE)
        self.assertRegex(ASSEMBLE, r"eligible = decoder and all\(_direct_media\(p\) for p in paths\)")
        self.assertIn("sources.check()", func_src(ASSEMBLE, "_sheet_and_timing"))
        run = func_src(ASSEMBLE, "run_cut")
        self.assertIn("for attempt in range(3):", run)
        self.assertIn("except _SourceChanged", run)
        self.assertIn("_prune_print_cache(proot, used_print)", func_src(ASSEMBLE, "_encode"))

    def test_check_reads_kind_fps_ui_and_layer_sources_only(self):
        chk = CHECK
        self.assertIn('explicit or (tl.get("cut") if isinstance(tl, dict) else None)', chk)
        self.assertIn('(cut or {}).get("kind") or (tl or {}).get("kind") or "promo"', chk)
        self.assertIn('sh["ui"] = bool(cs.get("ui")) if cs else bool(tsh.get("ui"))', chk)
        self.assertIn('source_errors = check_cut_sources(cut, cut_path, tl, float((cut or {}).get("fps", a.fps)))', chk)
        cs = func_src(chk, "check_cut_sources")
        for pat in ('s.get("src")', 's.get("in", 0)', 's.get("speed", 1.0)',
                    's.get("seq_fps")', 's.get("layers")', 'l.get("seq_fps")'):
            self.assertIn(pat, cs, f"check_cut_sources 不再读 {pat}")
        check_line = line_with(section(body(), "## 输出"), "`check.py`：")
        for k in ("kind", "fps", "ui", "id", "in", "frames", "speed", "src", "seq_fps", "layers"):
            self.assertIn(f"`{k}`", check_line, f"check.py 说明缺 {k}")
        self.assertIn("按 `promo`", check_line)


class CutSchemaCodeBehavior(unittest.TestCase):
    """真跑代码（渲染机有 numpy/cv2/PIL）：在方法里 import，没装这些库时可只跑纯文档类。"""

    def test_tiny_cut_timeline_keys_caption_and_print_cache(self):
        """真跑一条 2 帧小剪辑表：timeline 键/ caption 去空白；默认落 edit/print/cuts/<键>/，--no-print-cache 不读不写。"""
        import contextlib
        import io
        import json
        import shutil
        from PIL import Image
        import assemble
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "proj"
            (p / "cuts").mkdir(parents=True)
            Image.new("RGB", (64, 36), (120, 40, 40)).save(p / "a.png")
            cut = {"fps": 24, "size": [64, 36],
                   "shots": [{"id": "s1", "src": "../a.png", "frames": 2, "motion": "info",
                              "kind": "code", "form": "pass", "caption": "  一句话  "}]}
            cp = p / "cuts" / "cut_v01.json"
            cp.write_text(json.dumps(cut, ensure_ascii=False), encoding="utf-8")
            out = p / "out" / "film.mp4"
            with contextlib.redirect_stdout(io.StringIO()):
                rc = assemble.main([str(cp), "-o", str(out)])
            self.assertEqual(rc, 0)
            cache_root = p / "edit" / "print" / "cuts"
            self.assertTrue(list(cache_root.glob("*/print.json")), "旧 cut 路默认应写 edit/print/cuts/<键>/")
            shutil.rmtree(p / "edit")
            with contextlib.redirect_stdout(io.StringIO()):
                rc = assemble.main([str(cp), "-o", str(out), "--no-print-cache"])
            self.assertEqual(rc, 0)
            self.assertFalse((p / "edit" / "print").exists(), "--no-print-cache 不该写底片缓存")
            tl = json.loads((out.parent / "timeline.json").read_text(encoding="utf-8"))
            self.assertEqual(set(tl), {"fps", "size", "frames", "duration", "output", "cut", "print", "shots"})
            self.assertEqual(tl["cut"], str(cp.resolve()))
            self.assertEqual(tl["frames"], 2)
            row = tl["shots"][0]
            self.assertEqual(set(row), {"id", "kind", "form", "motion", "src", "start", "end",
                                        "frames", "start_s", "end_s", "caption"})
            self.assertEqual((row["id"], row["kind"], row["form"], row["motion"], row["src"]),
                             ("s1", "code", "pass", "info", "../a.png"))
            self.assertEqual((row["start"], row["end"], row["frames"]), (0, 2, 2))
            self.assertEqual(row["caption"], "一句话", "cut 路的 caption 要 strip 后抄进 timeline")

    def test_validate_rejects_shot_speed_and_accepts_ignored_fields(self):
        import assemble
        base = SCRIPTS

        def cut(**shot):
            s = {"id": "s1", "src": "assemble.py", "frames": 4, "motion": "model"}
            s.update(shot)
            return {"shots": [s]}

        for bad in (0, -1, -0.5):
            errs = assemble.validate(cut(speed=bad), base)
            self.assertTrue(any("speed 要 > 0" in e for e in errs), f"speed={bad}: {errs}")
        errs = assemble.validate(cut(out=10, reverse=True), base)
        self.assertEqual(errs, [], f"shot 级 out/reverse 应被忽略，不该进 validate：{errs}")
        errs = assemble.validate(cut(layers=[{"src": "assemble.py", "speed": 0}]), base)
        self.assertEqual(errs, [], f"validate 不查 layer speed：{errs}")

    def test_validate_caption_limit_and_missing_id_label(self):
        import assemble
        base = SCRIPTS
        errs = assemble.validate({"shots": [{"src": "assemble.py", "frames": 0, "motion": "model"}]}, base)
        self.assertTrue(any(e.startswith("#1:") for e in errs), f"id 缺省时 validate 报错该叫 #1：{errs}")
        cap20 = "字" * 20
        for cap in (cap20, "  " + cap20 + "  "):
            errs = assemble.validate(
                {"shots": [{"id": "s1", "src": "assemble.py", "frames": 4, "motion": "model", "caption": cap}]}, base)
            self.assertEqual(errs, [], f"strip 后 20 字该过：{errs}")
        errs = assemble.validate(
            {"shots": [{"id": "s1", "src": "assemble.py", "frames": 4, "motion": "model", "caption": cap20 + "字"}]}, base)
        self.assertTrue(any("caption" in e and "20" in e for e in errs), errs)

    def test_build_legacy_layers_out_len_and_in_speed(self):
        import stage
        from _media import CtvError
        base = Path(".")
        # out+len 都写：直接给区间和铺成帧数，speed=-1 不参与也不报错
        specs = stage.build_legacy_layers(
            [{"src": "x.png", "in": 2, "out": 10, "len": 5, "speed": -1}], base, 5, "cover", "s1")
        self.assertEqual((specs[0]["in"], specs[0]["out"], specs[0]["length"]), (2, 10, 5))
        # 只写 out 或只写 len：都退回 in+speed（in=3，active_len=8，speed=.5 → span=4 → out=7）
        for only in ({"out": 99}, {"len": 99}):
            specs = stage.build_legacy_layers(
                [{"src": "x.png", "in": 3, "speed": 0.5, **only}], base, 8, "cover", "s1")
            self.assertEqual((specs[0]["in"], specs[0]["out"], specs[0]["length"]), (3, 7, 8), only)
        for bad in (0, -1, -0.25):
            with self.assertRaises(CtvError) as cm:
                stage.build_legacy_layers([{"src": "x.png", "speed": bad}], base, 8, "cover", "s1")
            self.assertIn("speed 要 > 0", str(cm.exception))
        # len 比镜头短：build_legacy_layers 先放行，render_quantized 才拒（下一个测试）
        specs = stage.build_legacy_layers([{"src": "x.png", "out": 10, "len": 5}], base, 8, "cover", "s1")
        self.assertEqual(specs[0]["length"], 5)

    def test_render_quantized_rejects_short_layer_and_ignores_speed_with_out_len(self):
        from PIL import Image
        import stage
        from _media import CtvError

        with tempfile.TemporaryDirectory() as d:
            main_seq = Path(d) / "main"
            layer_seq = Path(d) / "layer"
            main_seq.mkdir()
            layer_seq.mkdir()
            for i in range(8):
                Image.new("RGBA", (8, 8), (10 + i, 20, 30, 255)).save(main_seq / f"{i:03d}.png")
            for i in range(10):
                Image.new("RGBA", (8, 8), (200 - i, 40, 60, 255)).save(layer_seq / f"{i:03d}.png")

            def render(layers):
                return stage.render_quantized(
                    source_path=main_seq, fps=24, width=8, height=8,
                    in_=0, out=8, length=8, layers=layers)

            # len=5 < 镜头 8 帧：render_quantized 报「比镜头的 8 帧短」
            gen = render([{"path": layer_seq, "in": 0, "out": 10, "length": 5}])
            with self.assertRaises(CtvError) as cm:
                next(gen)
            self.assertIn("帧短", str(cm.exception))

            # out+len 同时写、speed=-1：照 out+len 渲染，speed 被忽略，正常出 8 帧
            specs = stage.build_legacy_layers(
                [{"src": str(layer_seq), "in": 0, "out": 10, "len": 8, "speed": -1}],
                Path(d), 8, "cover", "s1")
            frames = list(render(specs))
            self.assertEqual(len(frames), 8)


if __name__ == "__main__":
    unittest.main()
