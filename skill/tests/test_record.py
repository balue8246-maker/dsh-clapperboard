"""record.py 单测：记录读写、生效算法、取帧、导演命令、apply、check、seal。"""
from __future__ import annotations

import hashlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import record  # noqa: E402


FIXTURE = {
    "record": 1,
    "film": "demo-film",
    "version": {"label": "v29", "parent": "v28", "sealed": "2026-12-19T01:40:00+08:00",
                "because": {"k1": ["n8c2f1"], "q1": ["c1mz4k"]}},
    "format": {"fps": 24, "size": [1920, 1080]},
    "look": {"print": {"seed": 7}, "lens": {"vignette": 0.2, "ca": 0}},
    "sound": {"music": {"file": "music/demo_v28.wav", "sha256": "9f2c…"}, "offset": 0, "clip_audio": False},
    "media": {
        "P01a": {"file": "gen/vid/P01a-1.mp4", "sha256": "d1c7…", "frames": 120,
                 "made": {"by": "model", "model": "seedance-2.0", "via": "mopass", "quality": "final",
                          "task": None, "seed": None, "params": None, "prompt": None, "inputs": []}},
        "P02b": {"file": "gen/vid/P02b-2.mp4", "sha256": "41ab…", "frames": 120,
                 "made": {"by": "model", "model": "seedance-2.0", "via": "mopass", "quality": "final",
                          "task": "task-0001", "seed": 52011, "params": {"seconds": 5, "ratio": "16:9"},
                          "prompt": "水粉。她把车票举到窗边，票面朝向自己，镜头不动。",
                          "inputs": [{"role": "first_frame", "file": "plates/P02b_first.png", "sha256": "77d0…"},
                                     {"role": "card", "card": "hero", "sha256": "1be4…"}]}},
        "P03c": {"file": "gen/vid/P03c-1.mp4", "sha256": "e3b0…", "frames": 121,
                 "made": {"by": "model", "model": "seedance-2.0", "via": "mopass", "quality": "final",
                          "task": "task-0002", "seed": 8841, "params": {"seconds": 5, "ratio": "16:9"},
                          "prompt": "水粉。左手食指按下售票机的按钮，屏幕是空的。",
                          "inputs": [{"role": "card", "card": "machine", "sha256": "a9f1…"}]}},
        "ui-ticket": {"file": "layers/ui_ticket", "sha256": "0c55…", "frames": 62,
                       "made": {"by": "code", "script": {"file": "code/ui_ticket.py", "sha256": "b812…"},
                                "args": {"text": "请取车票", "press_at": 31},
                                "inputs": [{"role": "font", "file": "fonts/Inter-SemiBold.ttf", "sha256": "66aa…"}]}},
        "trk-P03c": {"file": "tracks/P03c_screen.json", "sha256": "f00d…", "frames": 121,
                     "made": {"by": "code", "script": {"file": "skill/scripts/phone_paste.py", "sha256": "3c9e…"},
                              "args": {}, "inputs": [{"role": "plate", "media": "P03c"}]}},
    },
    "shots": {
        "k1": {"intent": "她把车票举到窗边，看清票上的字", "keep": ["车票在左手"], "caption": "",
               "takes": {"a": {"plate": {"media": "P01a", "in": 40, "out": 72}},
                         "b": {"plate": {"media": "P02b", "in": 12, "out": 101}}}},
        "q1": {"intent": "手指按下取票", "keep": ["按钮真的被按到", "字读得清"], "caption": "请取车票",
               "takes": {"a": {"plate": {"media": "P03c", "in": 2, "out": 64},
                               "screen": {"media": "ui-ticket", "track": "trk-P03c"}},
                         "b": {"plate": None}}},
    },
    "sequence": [
        {"shot": "q1", "take": "a", "in": 0, "out": 62, "len": 62, "hold": 0},
        {"shot": "k1", "take": "b", "in": 0, "out": 77, "len": 92, "hold": 0},
    ],
    "owner": [
        {"op": "move", "shot": "q1", "after": "k1", "req": "c1mz4k"},
    ],
}


def media(frames=100):
    return {"file": "media.bin", "sha256": "0" * 64, "frames": frames, "made": {"by": "code"}}


def shot_def(plates):
    takes = {}
    for key, val in plates.items():
        if val is None:
            takes[key] = {"plate": None}
        else:
            m, pin, pout = val
            takes[key] = {"plate": {"media": m, "in": pin, "out": pout}}
    return {"intent": "", "keep": [], "caption": "", "takes": takes}


def make_record(*, parent="v1", shots=None, sequence=None, owner=None, look=None,
                sound=None, media_map=None, film="test"):
    return {
        "record": 1,
        "film": film,
        "version": {"label": None, "parent": parent, "sealed": None, "because": {}},
        "format": {"fps": 24, "size": [1920, 1080]},
        "look": {} if look is None else look,
        "sound": {} if sound is None else sound,
        "media": {"m": media(200)} if media_map is None else media_map,
        "shots": {} if shots is None else shots,
        "sequence": [] if sequence is None else sequence,
        "owner": [] if owner is None else owner,
    }


def write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_record(project: Path, rec):
    write_json(project / "edit" / "record.json", rec)


def read_record(project: Path):
    return json.loads((project / "edit" / "record.json").read_text(encoding="utf-8"))


def run_cli(project, *args):
    argv = ["--project", str(project), *[str(a) for a in args]]
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            rc = record.main(argv)
        except SystemExit as exc:
            rc = exc.code if isinstance(exc.code, int) else 1
    return rc, out.getvalue(), err.getvalue()


def use_entry(shot, take="t", pin=0, pout=10, length=10, hold=0):
    return {"shot": shot, "take": take, "in": pin, "out": pout, "len": length, "hold": hold}


def hash_entry(sha, final=None):
    d = {"sha256": sha}
    if final is not None:
        d["final"] = final
    return d


class SourceFrameTest(unittest.TestCase):
    def test_original_speed_and_hold(self):
        use = {"in": 3, "out": 13, "len": 10, "hold": 0,
               "plate": {"media": "m", "in": 2, "out": 20}}
        got = [record.source_frame(use, j) for j in range(10)]
        self.assertEqual(got, [5 + j for j in range(10)])

        hold_use = dict(use, hold=3)
        self.assertEqual([record.source_frame(hold_use, j) for j in range(10, 13)], [14, 14, 14])
        with self.assertRaises(ValueError):
            record.source_frame(hold_use, 13)

    def test_slow_075_and_hold(self):
        # 4 个成片帧放 3 个原件帧：0.75 倍慢放，逐帧按下取整。
        use = {"in": 0, "out": 3, "len": 4, "hold": 2,
               "plate": {"media": "m", "in": 10, "out": 20}}
        got = [record.source_frame(use, j) for j in range(6)]
        self.assertEqual(got, [10, 10, 11, 12, 12, 12])

    def test_fixture_slow_take(self):
        k1 = effective_k1()
        self.assertEqual(record.source_frame(k1, 0), 12)
        self.assertEqual(record.source_frame(k1, 45), 49)
        self.assertEqual(record.source_frame(k1, 91), 88)


def effective_k1():
    rec = json.loads(json.dumps(FIXTURE))
    eff = record.effective(rec)
    return next(u for u in eff["sequence"] if u["shot"] == "k1")


class EffectiveTest(unittest.TestCase):
    def test_fixture_valid_and_effective_order(self):
        rec = json.loads(json.dumps(FIXTURE))
        record.validate(rec)
        eff = record.effective(rec)
        self.assertEqual([u["shot"] for u in eff["sequence"]], ["k1", "q1"])
        self.assertEqual(eff["problems"], [])
        k1 = eff["sequence"][0]
        q1 = eff["sequence"][1]
        self.assertEqual((k1["take"], k1["in"], k1["out"], k1["len"], k1["hold"]),
                         ("b", 0, 77, 92, 0))
        self.assertEqual((k1["start"], k1["end"]), (0, 92))
        self.assertEqual((q1["start"], q1["end"]), (92, 154))
        self.assertEqual((q1["take"], q1["len"]), ("a", 62))

    def test_owner_take_trim_override_keeps_sequence(self):
        rec = make_record(
            shots={"s": shot_def({"a": ("m", 0, 50), "b": ("m", 10, 60)})},
            sequence=[use_entry("s", "a", 0, 20, 20, 0)],
            owner=[{"op": "trim", "shot": "s", "in": 2, "out": 10, "len": 8, "hold": 1, "req": "h1"}],
        )
        eff = record.effective(rec)
        got = eff["sequence"][0]
        self.assertEqual((got["take"], got["in"], got["out"], got["len"], got["hold"]),
                         ("a", 2, 10, 8, 1))
        self.assertEqual(rec["sequence"][0],
                         {"shot": "s", "take": "a", "in": 0, "out": 20, "len": 20, "hold": 0})

        rec["owner"] = [{"op": "take", "shot": "s", "take": "b", "in": 1, "out": 21,
                         "len": 25, "hold": 2, "req": "h2"}]
        eff = record.effective(rec)
        got = eff["sequence"][0]
        self.assertEqual((got["take"], got["in"], got["out"], got["len"], got["hold"]),
                         ("b", 1, 21, 25, 2))
        # 导演写在 sequence 里的原样还在，没被盖掉。
        self.assertEqual(rec["sequence"][0]["take"], "a")
        self.assertEqual(rec["sequence"][0]["len"], 20)

    def test_moves_replay_and_missing_shot_reported(self):
        shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "abcd"}
        rec = make_record(
            shots=shots,
            sequence=[use_entry(s) for s in "abcd"],
            owner=[
                {"op": "move", "shot": "b", "after": "d", "req": "1"},
                {"op": "move", "shot": "d", "after": "a", "req": "2"},
                {"op": "move", "shot": "x", "after": "c", "req": "3"},
            ],
        )
        eff = record.effective(rec)
        self.assertEqual([u["shot"] for u in eff["sequence"]], ["a", "d", "c", "b"])
        self.assertEqual(len(eff["problems"]), 1)
        self.assertIn("x", eff["problems"][0])
        self.assertIn("不生效", eff["problems"][0])


class ValidationTest(unittest.TestCase):
    def test_fixture_passes(self):
        record.validate(json.loads(json.dumps(FIXTURE)))

    def test_duplicate_shot(self):
        rec = make_record(
            shots={"s": shot_def({"t": ("m", 0, 50)})},
            sequence=[use_entry("s"), use_entry("s")],
        )
        with self.assertRaises(record.RecordError) as cm:
            record.validate(rec)
        msg = str(cm.exception)
        self.assertIn("s", msg)
        self.assertIn("不止一次", msg)

    def test_placeholder_take_selected(self):
        rec = make_record(
            shots={"s": shot_def({"a": ("m", 0, 50), "b": None})},
            sequence=[use_entry("s", "b", 0, 10, 10, 0)],
        )
        with self.assertRaises(record.RecordError) as cm:
            record.validate(rec)
        msg = str(cm.exception)
        self.assertIn("s", msg)
        self.assertIn("占位", msg)
        self.assertIn("b", msg)

    def test_frame_out_of_range(self):
        rec = make_record(
            shots={"s": shot_def({"a": ("m", 0, 10)})},
            sequence=[use_entry("s", "a", 0, 11, 11, 0)],
        )
        with self.assertRaises(record.RecordError) as cm:
            record.validate(rec)
        msg = str(cm.exception)
        self.assertIn("s", msg)
        self.assertIn("out", msg)
        self.assertIn("越界", msg)

    def test_unknown_format(self):
        rec = make_record(shots={}, sequence=[])
        rec["record"] = 2
        with self.assertRaises(record.RecordError) as cm:
            record.validate(rec)
        msg = str(cm.exception)
        self.assertIn("格式号", msg)
        self.assertIn("2", msg)

    def test_negative_frame(self):
        rec = make_record(
            shots={"s": shot_def({"a": ("m", 0, 50)})},
            sequence=[use_entry("s", "a", 0, 10, 10, -1)],
        )
        with self.assertRaises(record.RecordError) as cm:
            record.validate(rec)
        self.assertIn("s", str(cm.exception))
        self.assertIn("hold", str(cm.exception))


class CommandsTest(unittest.TestCase):
    def test_new_refuses_existing(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            rc, out, err = run_cli(project, "new", "--film", "demo-film", "--fps", "24",
                                   "--size", "1920x1080", "--parent", "v1")
            self.assertEqual(rc, 0, err)
            rec = read_record(project)
            record.validate(rec)
            self.assertEqual(rec["film"], "demo-film")
            self.assertEqual(rec["version"]["parent"], "v1")
            self.assertIsNone(rec["version"]["label"])
            self.assertIsNone(rec["version"]["sealed"])
            self.assertEqual(rec["version"]["because"], {})
            self.assertEqual(rec["format"], {"fps": 24, "size": [1920, 1080]})
            self.assertEqual(rec["sequence"], [])
            before = (project / "edit" / "record.json").read_bytes()
            rc2, _, err2 = run_cli(project, "new")
            self.assertNotEqual(rc2, 0)
            self.assertIn("已存在", err2)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

    def test_media_add_and_directory_hash(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            run_cli(project, "new", "--film", "t")
            clip = project / "media.bin"
            clip.write_bytes(b"hello record")
            rc, _, err = run_cli(project, "media", "add", "m1", "--file", "media.bin",
                                 "--frames", "10", "--made", '{"by": "import"}',
                                 "--because", "b1")
            self.assertEqual(rc, 0, err)
            rec = read_record(project)
            self.assertEqual(rec["media"]["m1"]["file"], "media.bin")
            self.assertEqual(rec["media"]["m1"]["frames"], 10)
            self.assertEqual(rec["media"]["m1"]["sha256"], hashlib.sha256(b"hello record").hexdigest())
            self.assertEqual(rec["media"]["m1"]["made"], {"by": "import"})
            self.assertIn("b1", rec["version"]["because"]["film"])
            before = (project / "edit" / "record.json").read_bytes()
            rc_dup, _, err_dup = run_cli(project, "media", "add", "m1", "--file", "media.bin",
                                         "--frames", "10", "--made", "null", "--because", "b2")
            self.assertNotEqual(rc_dup, 0)
            self.assertIn("m1", err_dup)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

            layers = project / "layers"
            layers.mkdir()
            (layers / "001.png").write_bytes(b"one")
            (layers / "002.png").write_bytes(b"two")
            rc2, _, err2 = run_cli(project, "media", "add", "seq", "--file", "layers",
                                   "--frames", "2", "--made", "null", "--because", "b3")
            self.assertEqual(rc2, 0, err2)
            h1 = hashlib.sha256(b"one").hexdigest()
            h2 = hashlib.sha256(b"two").hexdigest()
            expected = hashlib.sha256((h1 + h2).encode("ascii")).hexdigest()
            self.assertEqual(read_record(project)["media"]["seq"]["sha256"], expected)

    def test_shot_take_use_show_flow(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            self.assertEqual(run_cli(project, "new", "--film", "t", "--fps", "24",
                                     "--size", "1920x1080")[0], 0)
            (project / "m1.bin").write_bytes(b"m1")
            (project / "m2.bin").write_bytes(b"m2")
            self.assertEqual(run_cli(project, "media", "add", "m1", "--file", "m1.bin",
                                     "--frames", "50", "--made", "null", "--because", "c1")[0], 0)
            self.assertEqual(run_cli(project, "media", "add", "m2", "--file", "m2.bin",
                                     "--frames", "50", "--made", "null", "--because", "c1")[0], 0)
            rc, _, err = run_cli(project, "shot", "add", "s1", "--intent", "意图",
                                 "--keep", "保留1", "--keep", "保留2", "--caption", "字幕",
                                 "--because", "c1")
            self.assertEqual(rc, 0, err)
            self.assertEqual(run_cli(project, "take", "add", "s1", "a", "--media", "m1",
                                     "--in", "0", "--out", "20", "--because", "c1")[0], 0)
            self.assertEqual(run_cli(project, "take", "add", "s1", "b", "--because", "c1")[0], 0)
            rc, _, err = run_cli(project, "use", "s1", "--take", "a", "--in", "2", "--out", "12",
                                 "--len", "15", "--hold", "2", "--first", "--because", "c1")
            self.assertEqual(rc, 0, err)
            rec = read_record(project)
            record.validate(rec)
            self.assertEqual(rec["shots"]["s1"]["keep"], ["保留1", "保留2"])
            self.assertIsNone(rec["shots"]["s1"]["takes"]["b"]["plate"])
            rc, out, err = run_cli(project, "show", "--json")
            self.assertEqual(rc, 0, err)
            shown = json.loads(out)
            self.assertEqual([u["shot"] for u in shown["sequence"]], ["s1"])
            item = shown["sequence"][0]
            self.assertEqual((item["take"], item["in"], item["out"], item["len"], item["hold"]),
                             ("a", 2, 12, 15, 2))
            self.assertEqual((item["start"], item["end"]), (0, 17))
            rc, out, err = run_cli(project, "show")
            self.assertEqual(rc, 0, err)
            self.assertIn("s1", out)
            self.assertIn("a", out)
            self.assertIn("0", out)
            self.assertIn("17", out)
            rc, _, err = run_cli(project, "take", "fill", "s1", "b", "--media", "m2",
                                 "--in", "5", "--out", "25", "--because", "c1")
            self.assertEqual(rc, 0, err)
            self.assertEqual(read_record(project)["shots"]["s1"]["takes"]["b"]["plate"],
                             {"media": "m2", "in": 5, "out": 25})
            rc2, _, err2 = run_cli(project, "take", "fill", "s1", "b", "--media", "m2",
                                   "--in", "5", "--out", "25", "--because", "c1")
            self.assertNotEqual(rc2, 0)
            self.assertIn("已填", err2)


class ApplyTest(unittest.TestCase):
    def _two_shot_project(self, td):
        project = Path(td)
        rec = make_record(
            shots={"s1": shot_def({"a": ("m", 0, 20), "b": ("m", 10, 40)}),
                   "s2": shot_def({"a": ("m", 0, 20)})},
            sequence=[use_entry("s1", "a", 0, 20, 20, 0), use_entry("s2", "a", 0, 20, 20, 0)],
        )
        write_record(project, rec)
        return project

    def test_base_mismatch_rejects_whole_sheet(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._two_shot_project(td)
            before = (project / "edit" / "record.json").read_bytes()
            sheet = project / "sheet.json"
            write_json(sheet, {"request": "r1", "film": "test", "base": "v0",
                               "ops": [{"op": "move", "shot": "s2", "after": "s1"},
                                       {"op": "set", "key": "look.x", "value": 1}]})
            rc, _, err = run_cli(project, "apply", str(sheet))
            self.assertNotEqual(rc, 0)
            self.assertIn("base", err)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

    def test_one_bad_op_writes_nothing(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._two_shot_project(td)
            before = (project / "edit" / "record.json").read_bytes()
            sheet = project / "sheet.json"
            write_json(sheet, {"request": "r1", "film": "test", "base": "v1",
                               "ops": [{"op": "move", "shot": "s2", "after": "s1"},
                                       {"op": "take", "shot": "s1", "take": "missing"}]})
            rc, _, err = run_cli(project, "apply", str(sheet))
            self.assertNotEqual(rc, 0)
            self.assertIn("第 2 条", err)
            self.assertIn("missing", err)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

    def test_trim_conversion_on_slow_shot(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            rec = make_record(
                shots={"s1": shot_def({"a": ("m", 12, 101)})},
                sequence=[use_entry("s1", "a", 0, 77, 92, 0)],
            )
            write_record(project, rec)
            sheet = project / "sheet.json"
            write_json(sheet, {"request": "r1", "film": "test", "base": "v1",
                               "ops": [{"op": "trim", "shot": "s1", "head": 0,
                                        "tail": -12, "hold": 0}]})
            rc, _, err = run_cli(project, "apply", str(sheet))
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            trim = got["owner"][0]
            self.assertEqual(trim["op"], "trim")
            self.assertEqual((trim["in"], trim["out"], trim["len"], trim["hold"]), (0, 67, 80, 0))
            self.assertEqual(trim["req"], "r1")
            self.assertEqual(got["sequence"][0]["len"], 92)
            self.assertEqual(got["version"]["because"]["s1"], ["r1"])
            eff = record.effective(got)["sequence"][0]
            self.assertEqual((eff["in"], eff["out"], eff["len"], eff["hold"]), (0, 67, 80, 0))

            # 再来一条 trim（头去 4 帧、尾巴停 2 帧）：同一镜只留最新一条，按当前生效值换算。
            write_json(sheet, {"request": "r2", "film": "test", "base": "v1",
                               "ops": [{"op": "trim", "shot": "s1", "head": -4,
                                        "tail": 0, "hold": 2}]})
            rc, _, err = run_cli(project, "apply", str(sheet))
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            trims = [o for o in got["owner"] if o["op"] == "trim"]
            self.assertEqual(len(trims), 1)
            self.assertEqual((trims[0]["in"], trims[0]["out"], trims[0]["len"], trims[0]["hold"]),
                             (3, 67, 76, 2))
            self.assertEqual(got["version"]["because"]["s1"], ["r1", "r2"])
            eff = record.effective(got)["sequence"][0]
            self.assertEqual(eff["end"] - eff["start"], 78)

    def test_take_restores_prev_usage_or_full_range(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            shots = {"s1": shot_def({"a": ("m", 0, 40), "b": ("m", 10, 60)})}
            rec = make_record(shots=shots,
                              sequence=[use_entry("s1", "b", 0, 50, 50, 0)])
            write_record(project, rec)
            prev = make_record(
                parent=None, shots=json.loads(json.dumps(shots)),
                sequence=[use_entry("s1", "a", 3, 17, 18, 2)],
            )
            prev["version"]["label"] = "v1"
            prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
            prev_path = project / "edit" / "versions" / "v1.json"
            write_json(prev_path, prev)
            sheet = project / "sheet.json"

            write_json(sheet, {"request": "t1", "film": "test", "base": "v1",
                               "ops": [{"op": "take", "shot": "s1", "take": "a"}]})
            rc, _, err = run_cli(project, "apply", str(sheet), "--prev", str(prev_path))
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            take = [o for o in got["owner"] if o["op"] == "take"][0]
            self.assertEqual((take["take"], take["in"], take["out"], take["len"], take["hold"]),
                             ("a", 3, 17, 18, 2))
            eff = record.effective(got)["sequence"][0]
            self.assertEqual((eff["take"], eff["in"], eff["out"], eff["len"], eff["hold"]),
                             ("a", 3, 17, 18, 2))

            # 上一版没用过 b：取整段原速。
            write_json(sheet, {"request": "t2", "film": "test", "base": "v1",
                               "ops": [{"op": "take", "shot": "s1", "take": "b"}]})
            rc, _, err = run_cli(project, "apply", str(sheet), "--prev", str(prev_path))
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            takes = [o for o in got["owner"] if o["op"] == "take"]
            self.assertEqual(len(takes), 1)
            self.assertEqual((takes[0]["take"], takes[0]["in"], takes[0]["out"],
                              takes[0]["len"], takes[0]["hold"]), ("b", 0, 50, 50, 0))

    def test_new_take_withdraws_trim_and_latest_only(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._two_shot_project(td)
            sheet = project / "sheet.json"
            write_json(sheet, {"request": "r1", "film": "test", "base": "v1",
                               "ops": [{"op": "trim", "shot": "s1", "head": 0,
                                        "tail": -5, "hold": 0}]})
            self.assertEqual(run_cli(project, "apply", str(sheet))[0], 0)
            self.assertIn("trim", [o["op"] for o in read_record(project)["owner"]])

            write_json(sheet, {"request": "r2", "film": "test", "base": "v1",
                               "ops": [{"op": "take", "shot": "s1", "take": "b"},
                                       {"op": "move", "shot": "s1", "after": "s2"},
                                       {"op": "move", "shot": "s1", "after": None},
                                       {"op": "set", "key": "look.print", "value": {"seed": 7}},
                                       {"op": "set", "key": "look.print", "value": {"seed": 9}}]})
            rc, _, err = run_cli(project, "apply", str(sheet))
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            self.assertNotIn("trim", [o["op"] for o in got["owner"] if o.get("shot") == "s1"])
            self.assertEqual(len([o for o in got["owner"]
                                  if o["op"] == "move" and o["shot"] == "s1"]), 1)
            sets = [o for o in got["owner"] if o["op"] == "set"]
            self.assertEqual(len(sets), 1)
            self.assertEqual(sets[0]["value"], {"seed": 9})
            eff = record.effective(got)
            self.assertEqual([u["shot"] for u in eff["sequence"]], ["s1", "s2"])
            self.assertEqual(eff["look"], {"print": {"seed": 9}})
            self.assertEqual(got["look"], {})
            self.assertIn("r2", got["version"]["because"]["s1"])
            self.assertIn("r2", got["version"]["because"]["film"])


class DirectorReleaseTest(unittest.TestCase):
    def test_owner_locked_requires_release(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            rec = make_record(
                shots={"s1": shot_def({"a": ("m", 0, 20), "b": ("m", 0, 20)}),
                       "s2": shot_def({"a": ("m", 0, 20)})},
                sequence=[use_entry("s1", "a", 0, 20, 20, 0), use_entry("s2", "a", 0, 20, 20, 0)],
                owner=[
                    {"op": "trim", "shot": "s1", "in": 0, "out": 20, "len": 18, "hold": 0, "req": "h1"},
                    {"op": "set", "key": "look.x", "value": 99, "req": "h2"},
                    {"op": "move", "shot": "s2", "after": "s1", "req": "h3"},
                ],
                look={"x": 1},
            )
            write_record(project, rec)
            before = (project / "edit" / "record.json").read_bytes()
            lock_msg = "这是他亲手定的；要改先拿两三种给他挑"

            rc, _, err = run_cli(project, "use", "s1", "--take", "b", "--in", "0",
                                 "--out", "10", "--len", "10", "--because", "n1")
            self.assertNotEqual(rc, 0)
            self.assertIn(lock_msg, err)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

            rc, _, err = run_cli(project, "use", "s1", "--take", "b", "--in", "0",
                                 "--out", "10", "--len", "10", "--because", "n1",
                                 "--release", "h1")
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            self.assertFalse([o for o in got["owner"] if o["op"] == "trim"])
            self.assertEqual(got["sequence"][0]["take"], "b")
            self.assertEqual(got["sequence"][0]["len"], 10)
            self.assertIn("n1", got["version"]["because"]["s1"])

            before = (project / "edit" / "record.json").read_bytes()
            rc, _, err = run_cli(project, "set", "look.x", "5", "--because", "n2")
            self.assertNotEqual(rc, 0)
            self.assertIn(lock_msg, err)
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)
            rc, _, err = run_cli(project, "set", "look.x", "5", "--because", "n2",
                                 "--release", "h2")
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            self.assertEqual(got["look"]["x"], 5)
            self.assertFalse([o for o in got["owner"] if o["op"] == "set"])
            self.assertIn("n2", got["version"]["because"]["film"])

            rc, _, err = run_cli(project, "order", "s2", "--first", "--because", "n3")
            self.assertNotEqual(rc, 0)
            self.assertIn(lock_msg, err)
            rc, _, err = run_cli(project, "order", "s2", "--first", "--because", "n3",
                                 "--release", "h3")
            self.assertEqual(rc, 0, err)
            got = read_record(project)
            self.assertFalse([o for o in got["owner"] if o["op"] == "move"])
            eff = record.effective(got)
            self.assertEqual([u["shot"] for u in eff["sequence"]], ["s2", "s1"])
            self.assertIn("n3", got["version"]["because"]["s2"])


class CheckTest(unittest.TestCase):
    def _prev(self, project, order, hashes, look=None, shots=None):
        shots = shots or {s: shot_def({"t": ("m", 0, 50)}) for s in set(order) | {"a", "b", "c"}}
        rec = make_record(
            parent=None, shots=shots,
            sequence=[use_entry(s) for s in order],
            look={} if look is None else look,
        )
        rec["version"]["label"] = "v1"
        rec["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
        rec["result"] = {
            "film": {"file": "out/v1.mov", "sha256": "f", "frames": 10 * len(order)},
            "cut": [{"shot": s, "take": "t", "in": 0, "out": 10, "len": 10, "hold": 0,
                     "sha256": hashes[s], "final": "F" + hashes[s], "change": "new",
                     "room": [0, 0]} for s in order],
            "gone": [],
        }
        path = project / "edit" / "versions" / "v1.json"
        write_json(path, rec)
        return path

    def _current(self, project, order, because=None, look=None):
        shots = {s: shot_def({"t": ("m", 0, 50)}) for s in set(order) | {"a", "b", "c"}}
        rec = make_record(parent="v1", shots=shots, sequence=[use_entry(s) for s in order],
                          look={} if look is None else look)
        rec["version"]["because"] = {} if because is None else because
        write_record(project, rec)
        return rec

    def test_changed_unregistered_blocked(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev = self._prev(project, ["a", "b"], {"a": "A", "b": "B"})
            self._current(project, ["a", "b"])
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A2", "FA2"), "b": hash_entry("B", "FB")})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertNotEqual(rc, 0)
            msg = out + err
            self.assertIn("a", msg)
            self.assertIn("变了", msg)
            self._current(project, ["a", "b"], because={"a": ["n1"]})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertEqual(rc, 0, out + err)

    def test_reorder_unregistered_blocked(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev = self._prev(project, ["a", "b"], {"a": "A", "b": "B"})
            self._current(project, ["b", "a"])
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A", "FA"), "b": hash_entry("B", "FB")})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertNotEqual(rc, 0)
            self.assertIn("顺序", out + err)

    def test_look_changed_requires_film(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev = self._prev(project, ["a", "b"], {"a": "A", "b": "B"}, look={"x": 1})
            self._current(project, ["a", "b"], look={"x": 2})
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A", "FA"), "b": hash_entry("B", "FB")})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertNotEqual(rc, 0)
            msg = out + err
            self.assertIn("look", msg)
            self.assertIn("film", msg)
            self._current(project, ["a", "b"], look={"x": 2}, because={"film": ["f1"]})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertEqual(rc, 0, out + err)

    def test_all_registered_passes_and_first_version_skips(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev = self._prev(project, ["a", "b"], {"a": "A", "b": "B"}, look={"x": 1})
            self._current(project, ["b", "a", "c"], look={"x": 2},
                          because={"a": ["r"], "b": ["r"], "c": ["r"], "film": ["f"]})
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A2", "FA2"), "b": hash_entry("B", "FB"),
                                 "c": hash_entry("C", "FC")})
            rc, out, err = run_cli(project, "check", "--prev", str(prev), "--hashes", str(hashes))
            self.assertEqual(rc, 0, out + err)

            self._current(project, ["a"], because={})
            rc, out, err = run_cli(project, "check", "--hashes", str(hashes))
            self.assertEqual(rc, 0, out + err)
            self.assertIn("第一版", out + err)


class SealTest(unittest.TestCase):
    def _prev_v1(self, project):
        shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "abde"}
        rec = make_record(parent=None, shots=shots, sequence=[use_entry(s) for s in ["a", "b", "e", "d"]],
                          look={"x": 1})
        rec["version"]["label"] = "v1"
        rec["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
        rec["result"] = {
            "film": {"file": "out/v1.mov", "sha256": "f", "frames": 40},
            "cut": [{"shot": s, "take": "t", "in": 0, "out": 10, "len": 10, "hold": 0,
                     "sha256": h, "final": "F" + h, "change": "new", "room": [0, 40]}
                    for s, h in [("a", "A"), ("b", "B"), ("e", "E"), ("d", "D")]],
            "gone": [],
        }
        path = project / "edit" / "versions" / "v1.json"
        write_json(path, rec)
        return path

    def test_seal_change_values_rollover_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev = self._prev_v1(project)
            shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "abce"}
            rec = make_record(parent="v1", shots=shots,
                              sequence=[use_entry(s) for s in ["a", "e", "b", "c"]],
                              look={"x": 1})
            rec["version"]["because"] = {"b": ["r"], "e": ["r"], "c": ["r"], "d": ["r"]}
            write_record(project, rec)
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A", "FA"), "b": hash_entry("B2", "FB2"),
                                 "e": hash_entry("E", "FE"), "c": hash_entry("C", "FC")})
            film = project / "out" / "v2.mov"
            film.parent.mkdir()
            film.write_bytes(b"film bytes")

            rc, out, err = run_cli(project, "seal", "--label", "v2", "--hashes", str(hashes),
                                   "--film-file", str(film), "--prev", str(prev))
            self.assertEqual(rc, 0, out + err)
            snap_path = project / "edit" / "versions" / "v2.json"
            snap = json.loads(snap_path.read_text(encoding="utf-8"))
            record.validate(snap)
            self.assertEqual(snap["version"]["label"], "v2")
            self.assertTrue(snap["version"]["sealed"])
            result = snap["result"]
            self.assertEqual(result["film"]["file"], "out/v2.mov")
            self.assertEqual(result["film"]["sha256"], hashlib.sha256(b"film bytes").hexdigest())
            self.assertEqual(result["film"]["frames"], 40)
            changes = {c["shot"]: c["change"] for c in result["cut"]}
            self.assertEqual(changes, {"a": None, "e": "moved", "b": "content", "c": "new"})
            self.assertEqual(result["gone"], ["d"])
            self.assertEqual([c["shot"] for c in result["cut"]], ["a", "e", "b", "c"])
            for c in result["cut"]:
                self.assertEqual(c["room"], [0, 40])
            finals = {c["shot"]: c["final"] for c in result["cut"]}
            self.assertEqual(finals, {"a": "FA", "e": "FE", "b": "FB2", "c": "FC"})
            self.assertIn("结果：PASS 没动的 2 镜交给编码器前逐帧相同", out)

            got = read_record(project)
            self.assertEqual(got["version"]["parent"], "v2")
            self.assertIsNone(got["version"]["label"])
            self.assertIsNone(got["version"]["sealed"])
            self.assertEqual(got["version"]["because"], {})
            self.assertNotIn("result", got)

            before = snap_path.read_bytes()
            rc2, out2, err2 = run_cli(project, "seal", "--label", "v2", "--hashes", str(hashes),
                                      "--film-file", str(film), "--prev", str(prev))
            self.assertNotEqual(rc2, 0)
            self.assertIn("已存在", out2 + err2)
            self.assertEqual(snap_path.read_bytes(), before)

    def test_room_original_and_slow_first_version(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            rec = make_record(
                parent=None,
                shots={"orig": shot_def({"t": ("m", 0, 50)}),
                       "slow": shot_def({"t": ("m", 10, 60)})},
                sequence=[use_entry("orig", "t", 0, 10, 10, 0),
                          use_entry("slow", "t", 5, 20, 30, 0)],
            )
            write_record(project, rec)
            hashes = project / "hashes.json"
            write_json(hashes, {"orig": hash_entry("O", "FO"), "slow": hash_entry("S", "FS")})
            film = project / "out" / "v1.mov"
            film.parent.mkdir()
            film.write_bytes(b"v1")
            rc, out, err = run_cli(project, "seal", "--label", "v1", "--hashes", str(hashes),
                                   "--film-file", str(film))
            self.assertEqual(rc, 0, out + err)
            snap = json.loads((project / "edit" / "versions" / "v1.json").read_text(encoding="utf-8"))
            cuts = {c["shot"]: c for c in snap["result"]["cut"]}
            self.assertEqual(cuts["orig"]["room"], [0, 40])
            self.assertEqual(cuts["slow"]["room"], [10, 60])
            self.assertEqual(cuts["orig"]["change"], "new")
            self.assertEqual(cuts["slow"]["change"], "new")
            self.assertEqual(cuts["orig"]["final"], "FO")
            self.assertEqual(cuts["slow"]["final"], "FS")
            self.assertEqual(snap["result"]["gone"], [])
            self.assertEqual(read_record(project)["version"]["parent"], "v1")


class FixtureFileTest(unittest.TestCase):
    def test_fixture_roundtrip_and_rules(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            write_record(project, json.loads(json.dumps(FIXTURE)))
            rec = record.load(project)
            record.validate(rec)
            eff = record.effective(rec)
            self.assertEqual([u["shot"] for u in eff["sequence"]], ["k1", "q1"])
            self.assertEqual(record.source_frame(eff["sequence"][0], 91), 88)
            self.assertEqual(record.source_frame(eff["sequence"][1], 0), 2)



class TakeRevertAcrossVersionsTest(unittest.TestCase):
    """换回一种拍法：上一版用的是别的拍法，取法要沿 parent 往更早的版本找。"""

    def test_revert_finds_usage_two_versions_back(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            (project / "src").mkdir()
            (project / "src" / "a.mp4").write_bytes(b"x" * 64)
            (project / "f.mp4").write_bytes(b"y" * 16)

            def run(*argv):
                return subprocess.run(
                    [sys.executable, str(Path(record.__file__)), "--project", str(project), *argv],
                    capture_output=True, text=True)

            steps = [
                ("new", "--film", "demo", "--fps", "24", "--size", "1920x1080"),
                ("media", "add", "m", "--file", "src/a.mp4", "--frames", "200", "--because", "n0"),
                ("shot", "add", "s1", "--because", "n0"),
                ("take", "add", "s1", "a", "--media", "m", "--in", "0", "--out", "100", "--because", "n0"),
                ("take", "add", "s1", "b", "--media", "m", "--in", "100", "--out", "200", "--because", "n0"),
                ("use", "s1", "--take", "a", "--in", "10", "--out", "46", "--len", "48", "--hold", "2",
                 "--first", "--because", "n0"),
            ]
            for step in steps:
                r = run(*step)
                self.assertEqual(r.returncode, 0, r.stderr)
            (project / "h1.json").write_text('{"s1": {"sha256": "h1", "final": "f1"}}')
            self.assertEqual(run("seal", "--label", "v1", "--hashes", "h1.json", "--film-file", "f.mp4").returncode, 0)
            self.assertEqual(run("use", "s1", "--take", "b", "--in", "0", "--out", "100", "--len", "100",
                                 "--hold", "0", "--because", "n1").returncode, 0)
            (project / "h2.json").write_text('{"s1": {"sha256": "h2", "final": "f2"}}')
            r = run("seal", "--label", "v2", "--hashes", "h2.json", "--film-file", "f.mp4",
                    "--prev", "edit/versions/v1.json")
            self.assertEqual(r.returncode, 0, r.stderr)
            (project / "c.json").write_text(json.dumps({
                "request": "c9", "film": "demo", "base": "v2",
                "ops": [{"op": "take", "shot": "s1", "take": "a"}]}))
            r = run("apply", "c.json", "--prev", "edit/versions/v2.json")
            self.assertEqual(r.returncode, 0, r.stderr)
            shown = json.loads(run("show", "--json").stdout)
            use = shown["sequence"][0]
            self.assertEqual((use["take"], use["in"], use["out"], use["len"], use["hold"]), ("a", 10, 46, 48, 2))

class RoundTwoRecordTest(unittest.TestCase):
    def test_media_add_accepts_film_by_with_version(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            self.assertEqual(run_cli(project, "new", "--film", "t")[0], 0)
            (project / "clip.mp4").write_bytes(b"clip")
            rc, _, err = run_cli(project, "media", "add", "old", "--file", "clip.mp4",
                                 "--frames", "10", "--made",
                                 '{"by": "film", "version": "v27b"}', "--because", "b1")
            self.assertEqual(rc, 0, err)
            made = read_record(project)["media"]["old"]["made"]
            self.assertEqual(made, {"by": "film", "version": "v27b"})
            before = (project / "edit" / "record.json").read_bytes()
            for bad in ('{"by": "film"}', '{"by": "film", "version": ""}',
                        '{"by": "film", "version": null}'):
                rc, _, err = run_cli(project, "media", "add", "bad", "--file", "clip.mp4",
                                     "--frames", "10", "--made", bad, "--because", "b1")
                self.assertNotEqual(rc, 0, bad)
                self.assertIn("version", err)
                self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

    def test_check_uses_sha256_only_and_ignores_final(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "ab"}
            prev = make_record(parent=None, shots=shots,
                               sequence=[use_entry("a"), use_entry("b")])
            prev["version"]["label"] = "v1"
            prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
            prev["result"] = {"film": {"file": "out/v1.mov", "sha256": "f", "frames": 20},
                              "cut": [{"shot": s, "take": "t", "in": 0, "out": 10,
                                       "len": 10, "hold": 0, "sha256": s.upper(),
                                       "final": "F" + s.upper(), "change": "new",
                                       "room": [0, 0]} for s in "ab"], "gone": []}
            prev_path = project / "edit" / "versions" / "v1.json"
            write_json(prev_path, prev)
            cur = make_record(parent="v1", shots=shots,
                              sequence=[use_entry("a"), use_entry("b")])
            write_record(project, cur)
            hashes = project / "hashes.json"
            # final 变了/缺了都不影响 check：check 只看 sha256。
            write_json(hashes, {"a": {"sha256": "A", "final": "DIFFERENT"},
                                "b": {"sha256": "B"}})
            rc, out, err = run_cli(project, "check", "--prev", str(prev_path),
                                   "--hashes", str(hashes))
            self.assertEqual(rc, 0, out + err)

    def test_because_all_shots_spelling_covers_every_shot_not_film(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "ab"}
            prev = make_record(parent=None, shots=shots,
                               sequence=[use_entry("a"), use_entry("b")])
            prev["version"]["label"] = "v1"
            prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
            prev["result"] = {"film": {"file": "out/v1.mov", "sha256": "f", "frames": 20},
                              "cut": [{"shot": s, "take": "t", "in": 0, "out": 10,
                                       "len": 10, "hold": 0, "sha256": s.upper(),
                                       "final": "F" + s.upper(), "change": "new",
                                       "room": [0, 0]} for s in "ab"], "gone": []}
            prev_path = project / "edit" / "versions" / "v1.json"
            write_json(prev_path, prev)
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A2", "FA2"),
                                "b": hash_entry("B2", "FB2")})
            for key in ("*", "全片每一镜"):
                cur = make_record(parent="v1", shots=shots,
                                  sequence=[use_entry("a"), use_entry("b")])
                cur["version"]["because"] = {key: ["tool-1"]}
                write_record(project, cur)
                rc, out, err = run_cli(project, "check", "--prev", str(prev_path),
                                       "--hashes", str(hashes))
                self.assertEqual(rc, 0, f"{key}: {out + err}")
            # 全片每一镜只管镜头画面，cover 不了 look 的 film 登记。
            cur = make_record(parent="v1", shots=shots,
                              sequence=[use_entry("a"), use_entry("b")],
                              look={"x": 2})
            cur["version"]["because"] = {"*": ["tool-1"]}
            write_record(project, cur)
            rc, out, err = run_cli(project, "check", "--prev", str(prev_path),
                                   "--hashes", str(hashes))
            self.assertNotEqual(rc, 0)
            self.assertIn("film", out + err)

    def _seal_setup(self, project, look=None):
        shots = {s: shot_def({"t": ("m", 0, 50)}) for s in "ab"}
        prev = make_record(parent=None, shots=shots,
                           sequence=[use_entry("a"), use_entry("b")],
                           look={} if look is None else look)
        prev["version"]["label"] = "v1"
        prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
        prev["result"] = {"film": {"file": "out/v1.mov", "sha256": "f", "frames": 20},
                          "cut": [{"shot": s, "take": "t", "in": 0, "out": 10,
                                   "len": 10, "hold": 0, "sha256": s.upper(),
                                   "final": "F" + s.upper(), "change": "new",
                                   "room": [0, 40]} for s in "ab"], "gone": []}
        prev_path = project / "edit" / "versions" / "v1.json"
        write_json(prev_path, prev)
        film = project / "out" / "v2.mov"
        film.parent.mkdir(parents=True, exist_ok=True)
        film.write_bytes(b"film v2")
        return prev_path, film

    def test_seal_checks_unchanged_final_and_prints_pass(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev_path, film = self._seal_setup(project, look={"x": 1})
            cur = make_record(parent="v1", look={"x": 1},
                              shots={"a": shot_def({"t": ("m", 0, 50)}),
                                     "b": shot_def({"t": ("m", 0, 50)})},
                              sequence=[use_entry("a"), use_entry("b")])
            write_record(project, cur)
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A", "FA"),
                                "b": hash_entry("B", "FB")})
            rc, out, err = run_cli(project, "seal", "--label", "v2",
                                   "--hashes", str(hashes), "--film-file", str(film),
                                   "--prev", str(prev_path))
            self.assertEqual(rc, 0, out + err)
            self.assertIn("结果：PASS 没动的 2 镜交给编码器前逐帧相同", out)
            snap = json.loads((project / "edit" / "versions" / "v2.json").read_text())
            self.assertEqual({c["shot"]: c["final"] for c in snap["result"]["cut"]},
                             {"a": "FA", "b": "FB"})

    def test_seal_rejects_unchanged_final_different(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            prev_path, film = self._seal_setup(project, look={"x": 1})
            cur = make_record(parent="v1", look={"x": 1},
                              shots={"a": shot_def({"t": ("m", 0, 50)}),
                                     "b": shot_def({"t": ("m", 0, 50)})},
                              sequence=[use_entry("a"), use_entry("b")])
            write_record(project, cur)
            before = (project / "edit" / "record.json").read_bytes()
            hashes = project / "hashes.json"
            write_json(hashes, {"a": hash_entry("A", "FA-CHANGED"),
                                "b": hash_entry("B", "FB")})
            rc, out, err = run_cli(project, "seal", "--label", "v2",
                                   "--hashes", str(hashes), "--film-file", str(film),
                                   "--prev", str(prev_path))
            self.assertNotEqual(rc, 0)
            self.assertIn("final", err)
            self.assertIn("逐帧", err)
            self.assertFalse((project / "edit" / "versions" / "v2.json").exists())
            self.assertEqual((project / "edit" / "record.json").read_bytes(), before)

    def test_seal_skips_final_check_on_look_or_all_shots_because(self):
        for mode in ("look", "*", "全片每一镜"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as td:
                project = Path(td)
                prev_path, film = self._seal_setup(project, look={"x": 1})
                cur = make_record(parent="v1",
                                  look={"x": 2} if mode == "look" else {"x": 1},
                                  shots={"a": shot_def({"t": ("m", 0, 50)}),
                                         "b": shot_def({"t": ("m", 0, 50)})},
                                  sequence=[use_entry("a"), use_entry("b")])
                if mode == "look":
                    cur["version"]["because"] = {"film": ["f1"]}
                else:
                    cur["version"]["because"] = {mode: ["tool-1"]}
                write_record(project, cur)
                hashes = project / "hashes.json"
                write_json(hashes, {"a": hash_entry("A", "FA-NEW"),
                                    "b": hash_entry("B", "FB-NEW")})
                rc, out, err = run_cli(project, "seal", "--label", "v2",
                                       "--hashes", str(hashes), "--film-file", str(film),
                                       "--prev", str(prev_path))
                self.assertEqual(rc, 0, out + err)
                self.assertTrue((project / "edit" / "versions" / "v2.json").exists())

    def test_timeline_from_record(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            write_record(project, json.loads(json.dumps(FIXTURE)))
            tl_path = project / "out" / "timeline.json"
            rc, out, err = run_cli(project, "timeline", "-o", str(tl_path))
            self.assertEqual(rc, 0, out + err)
            data = json.loads(tl_path.read_text(encoding="utf-8"))
            self.assertEqual(data["fps"], 24.0)
            self.assertEqual(data["size"], [1920, 1080])
            self.assertEqual(data["frames"], 154)
            self.assertEqual(data["duration"], round(154 / 24.0, 4))
            self.assertEqual(data["print"], {"seed": 7})
            self.assertEqual([s["id"] for s in data["shots"]], ["k1", "q1"])
            k1, q1 = data["shots"]
            self.assertEqual((k1["start"], k1["end"], k1["frames"]), (0, 92, 92))
            self.assertEqual((q1["start"], q1["end"], q1["frames"]), (92, 154, 62))
            self.assertEqual(k1["start_s"], 0.0)
            self.assertEqual(q1["start_s"], round(92 / 24.0, 4))
            self.assertEqual(q1["caption"], "请取车票")
            self.assertEqual(q1["src"], "gen/vid/P03c-1.mp4")


class RoundThreeRecordTest(unittest.TestCase):
    def test_apply_without_prev_finds_previous_usage_along_parent(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            shots = {"s1": shot_def({"a": ("m", 0, 40), "b": ("m", 10, 60)})}
            prev = make_record(parent=None, shots=json.loads(json.dumps(shots)),
                               sequence=[use_entry("s1", "a", 3, 17, 18, 2)])
            prev["version"]["label"] = "v1"
            prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
            write_json(project / "edit" / "versions" / "v1.json", prev)
            cur = make_record(parent="v1", shots=json.loads(json.dumps(shots)),
                              sequence=[use_entry("s1", "b", 0, 50, 50, 0)])
            write_record(project, cur)
            sheet = project / "sheet.json"
            write_json(sheet, {"request": "t1", "film": "test", "base": "v1",
                               "ops": [{"op": "take", "shot": "s1", "take": "a"}]})
            # 不带 --prev：自动沿 version.parent 的水平找上一版快照
            rc, out, err = run_cli(project, "apply", str(sheet))
            self.assertEqual(rc, 0, out + err)
            got = read_record(project)
            take = [o for o in got["owner"] if o["op"] == "take"][0]
            self.assertEqual((take["take"], take["in"], take["out"], take["len"], take["hold"]),
                             ("a", 3, 17, 18, 2))
            eff = record.effective(got)["sequence"][0]
            self.assertEqual((eff["take"], eff["in"], eff["out"], eff["len"], eff["hold"]),
                             ("a", 3, 17, 18, 2))

    def test_seal_resumes_after_interrupted_write(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            shots = {"s1": shot_def({"t": ("m", 0, 50)})}
            prev = make_record(parent=None, shots=shots,
                               sequence=[use_entry("s1")])
            prev["version"]["label"] = "v1"
            prev["version"]["sealed"] = "2026-12-19T01:00:00+08:00"
            prev["result"] = {"film": {"file": "out/v1.mov", "sha256": "f", "frames": 10},
                              "cut": [{"shot": "s1", "take": "t", "in": 0, "out": 10,
                                       "len": 10, "hold": 0, "sha256": "A", "final": "FA",
                                       "change": "new", "room": [0, 40]}], "gone": []}
            write_json(project / "edit" / "versions" / "v1.json", prev)
            cur = make_record(parent="v1", shots=shots,
                              sequence=[use_entry("s1", "t", 0, 8, 8, 0)])
            cur["version"]["because"] = {"s1": ["r1"]}
            write_record(project, cur)
            hashes = project / "hashes.json"
            write_json(hashes, {"s1": hash_entry("A2", "FA2")})
            film = project / "out" / "v2.mov"
            film.parent.mkdir(parents=True, exist_ok=True)
            film.write_bytes(b"v2")
            orig = record._write_json_unlocked

            def fake_write(path, data):
                if Path(path).name == "record.json":
                    raise RuntimeError("killed before record rollover")
                return orig(path, data)

            with mock.patch.object(record, "_write_json_unlocked", side_effect=fake_write):
                with self.assertRaises(RuntimeError):
                    record.main(["--project", str(project), "seal", "--label", "v2",
                                 "--hashes", str(hashes), "--film-file", str(film),
                                 "--prev", str(project / "edit" / "versions" / "v1.json")])
            self.assertTrue((project / "edit" / "versions" / "v2.json").is_file())
            self.assertEqual(read_record(project)["version"]["parent"], "v1")
            # 重来一次：能接着把正本转过去，不报「已存在」
            rc, out, err = run_cli(project, "seal", "--label", "v2", "--hashes", str(hashes),
                                   "--film-file", str(film),
                                   "--prev", str(project / "edit" / "versions" / "v1.json"))
            self.assertEqual(rc, 0, out + err)
            self.assertEqual(read_record(project)["version"]["parent"], "v2")
            # 已经封完以后再封同一个版本号仍然拒绝
            rc2, _, err2 = run_cli(project, "seal", "--label", "v2", "--hashes", str(hashes),
                                   "--film-file", str(film),
                                   "--prev", str(project / "edit" / "versions" / "v1.json"))
            self.assertNotEqual(rc2, 0)
            self.assertIn("已存在", err2)

    def test_take_add_computes_tone_against_currently_used_take(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            ys, xs = np.mgrid[0:36, 0:64]

            def make_seq(name, base):
                d = project / "media" / name
                d.mkdir(parents=True)
                for j in range(4):
                    arr = np.zeros((36, 64, 3), np.uint8)
                    arr[..., 0] = np.clip(base + (xs % 7) * 4 + j, 0, 255)
                    arr[..., 1] = np.clip(base // 2 + (ys % 5) * 3, 0, 255)
                    arr[..., 2] = np.clip(base // 3 + ((xs + ys) % 6) * 2, 0, 255)
                    Image.fromarray(arr, "RGB").save(d / f"f{j:04d}.png")

            make_seq("ma", 120)
            make_seq("mb", 60)
            self.assertEqual(run_cli(project, "new", "--film", "t", "--fps", "24",
                                     "--size", "64x36")[0], 0)
            for name in ("ma", "mb"):
                self.assertEqual(run_cli(project, "media", "add", name, "--file", f"media/{name}",
                                         "--frames", "4", "--made", '{"by": "code"}',
                                         "--because", "c1")[0], 0)
            self.assertEqual(run_cli(project, "shot", "add", "s1", "--because", "c1")[0], 0)
            self.assertEqual(run_cli(project, "take", "add", "s1", "a", "--media", "ma",
                                     "--in", "0", "--out", "4", "--because", "c1")[0], 0)
            self.assertEqual(run_cli(project, "use", "s1", "--take", "a", "--in", "0", "--out", "4",
                                     "--len", "4", "--first", "--because", "c1")[0], 0)
            rc, _, err = run_cli(project, "take", "add", "s1", "b", "--media", "mb",
                                 "--in", "0", "--out", "4", "--because", "c1")
            self.assertEqual(rc, 0, err)
            tone = read_record(project)["shots"]["s1"]["takes"]["b"]["tone"]
            self.assertEqual(set(tone), {"gain", "offset"})
            self.assertEqual(len(tone["gain"]), 3)
            self.assertEqual(len(tone["offset"]), 3)
            self.assertTrue(all(abs(g - 1.0) < 1e-3 for g in tone["gain"]), tone)
            for got, want in zip(tone["offset"], [60 / 255, 30 / 255, 20 / 255]):
                self.assertAlmostEqual(got, want, places=4)

            # --no-tone 留空
            self.assertEqual(run_cli(project, "take", "add", "s1", "c", "--media", "mb",
                                     "--in", "0", "--out", "4", "--no-tone",
                                     "--because", "c1")[0], 0)
            self.assertNotIn("tone", read_record(project)["shots"]["s1"]["takes"]["c"])


if __name__ == "__main__":
    unittest.main()
