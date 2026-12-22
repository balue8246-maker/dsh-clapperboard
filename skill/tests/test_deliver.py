import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import deliver  # noqa: E402

FIELDS = ["film", "label", "base", "kind", "video", "timeline", "cut", "cutId", "say", "changed", "open",
          "decide", "gates", "answers", "produced_by"]


class DeliverTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.video = self.dir / "v04_share.mp4"
        self.video.write_bytes(b"fake mp4 for tests")
        self.timeline = self.dir / "timeline.json"
        self.write_json(self.timeline, {
            "fps": 24,
            "frames": 3042,
            "size": [1920, 1080],
            "shots": [
                {"id": "k1", "start": 0, "end": 30, "kind": "code", "motion": "info"},
                {"id": "k2", "start": 30, "end": 60, "kind": "gen-video", "motion": "model"},
            ],
        })
        self.cut = self.dir / "cut.json"
        self.write_json(self.cut, {"version": "v04", "shots": [{"id": "k1", "note": "开场"}]})
        self.note = self.dir / "delivery_note.json"
        self.write_json(self.note, {
            "say": "缺角的字都修了，t1 出了两条",
            "changed": ["k2 重出"],
            "open": ["c11 还是临时镜头"],
            "decide": [],
            "answers": [],
        })
        self.gates = self.dir / "gates"
        self.gates.mkdir()
        self.out = self.dir / "out" / "delivery.json"
        self.args = [
            str(self.video), "--film", "demo", "--label", "v05",
            "--timeline", str(self.timeline), "--cut", str(self.cut),
            "--gates", str(self.gates), "--note", str(self.note),
            "-o", str(self.out),
        ]

    def write_json(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def write_gate(self, name, text):
        (self.gates / name).write_text(text, encoding="utf-8")

    def run_main(self, args=None, frames=3042, ffprobe_error=None):
        """跑 deliver.main；默认打桩 ffprobe，不调真 ffprobe。frames=None 时禁止调桩内实现。"""
        stdout, stderr = io.StringIO(), io.StringIO()
        if ffprobe_error is not None:
            patcher = mock.patch.object(deliver, "ffprobe_frame_count",
                                        side_effect=deliver.CtvError(ffprobe_error))
        elif frames is None:
            patcher = mock.patch.object(deliver, "ffprobe_frame_count",
                                        side_effect=AssertionError("这个用例不该调 ffprobe"))
        else:
            patcher = mock.patch.object(deliver, "ffprobe_frame_count", return_value=frames)
        with patcher:
            with redirect_stdout(stdout), redirect_stderr(stderr):
                try:
                    rc = deliver.main(self.args if args is None else args)
                except SystemExit as e:
                    rc = e.code if isinstance(e.code, int) else 1
        return rc, stdout.getvalue(), stderr.getvalue()

    def assert_failed(self, rc, err, *snippets):
        self.assertEqual(rc, 1, err)
        self.assertFalse(self.out.exists(), "自核没过就不该写输出文件")
        self.assertIn("错误：", err)
        for s in snippets:
            self.assertIn(s, err)

    # ------------------------------------------------------------ 读门禁

    def test_gate_fail(self):
        self.write_gate("check.txt", "PASS  刀长变化\n  结果：FAIL 1 项（刀长中位 1.88s > 1.5s）  \n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "check", "ok": False, "line": "结果：FAIL 1 项（刀长中位 1.88s > 1.5s）",
        }])

    def test_gate_pass(self):
        self.write_gate("motion.txt", "详情\n结果：PASS\n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "motion", "ok": True, "line": "结果：PASS",
        }])

    def test_gate_pass_chinese(self):
        self.write_gate("form.txt", "| f_end | 1573 | 5.1 |\n结果：全部通过\n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "form", "ok": True, "line": "结果：全部通过",
        }])

    def test_gate_no_result_line(self):
        self.write_gate("seams.txt", "接缝表：out/v04/seams.md\n可疑割裂：#1 x2a→x2b1\n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "seams", "ok": None, "line": "没读到结果",
        }])

    def test_gate_uses_last_result_line(self):
        self.write_gate("halfcut.txt", "结果：FAIL 跳切 1 处\n中间说明\n结果：PASS\n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "halfcut", "ok": True, "line": "结果：PASS",
        }])

    def test_gate_fail_wins_over_pass_in_same_line(self):
        self.write_gate("check.txt", "结果：1 项 FAIL，其余通过\n")
        self.assertEqual(deliver.read_gates(self.gates), [{
            "name": "check", "ok": False, "line": "结果：1 项 FAIL，其余通过",
        }])

    def test_gates_sorted_by_filename_and_only_txt(self):
        self.write_gate("b.txt", "结果：PASS\n")
        self.write_gate("a.txt", "结果：PASS\n")
        self.write_gate("c.txt", "没有结果行\n")
        self.write_gate("d.md", "结果：PASS\n")
        (self.gates / "sub.txt").mkdir()
        (self.gates / "sub.txt" / "e.txt").write_text("结果：PASS\n", encoding="utf-8")
        self.assertEqual([g["name"] for g in deliver.read_gates(self.gates)], ["a", "b", "c"])

    # ------------------------------------------------------------ 自核

    def test_missing_video_fails_without_writing(self):
        self.video.unlink()
        rc, _, err = self.run_main(frames=None)
        self.assert_failed(rc, err, "读不到成片", "检查成片路径")

    def test_unreadable_video_fails_without_writing(self):
        rc, _, err = self.run_main(frames=3042, ffprobe_error="ffprobe 读不了：坏文件")
        self.assert_failed(rc, err, "读不到成片", "坏文件")

    def test_missing_timeline_fails_without_writing(self):
        self.timeline.unlink()
        rc, _, err = self.run_main(frames=None)
        self.assert_failed(rc, err, "读不到镜头表")

    def test_invalid_timeline_json_fails_without_writing(self):
        self.timeline.write_text("{不是 json", encoding="utf-8")
        rc, _, err = self.run_main(frames=None)
        self.assert_failed(rc, err, "读不了镜头表", "不是合法的 JSON")

    def test_frame_count_diff_over_one_fails_without_writing(self):
        rc, _, err = self.run_main(frames=3040)
        self.assert_failed(rc, err, "成片 3040 帧，镜头表 3042 帧，差 2 帧：镜头表不是这条成片的")

    def test_decide_more_than_three_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [
            {"id": f"d{i}", "q": "选哪个", "options": ["A", "B"], "suggest": "A"} for i in range(1, 5)
        ]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "decide 有 4 个", "最多 3 个")

    def test_decide_options_more_than_four_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{"id": "d1", "q": "选哪个",
                           "options": ["A", "B", "C", "D", "E"], "assume": 0}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "5 个选项", "最多 4 个")

    def test_decide_missing_assume_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个",
            "options": [{"label": "A", "shot": "k1"}, {"label": "B", "shot": "k2"}],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "没写 assume", "0 到 1")

    def test_decide_assume_out_of_range_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 2,
            "options": [{"label": "A", "shot": "k1"}, {"label": "B", "shot": "k2"}],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "assume=2", "0 到 1")

    def test_decide_option_without_visual_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 0,
            "options": [{"label": "A", "shot": "k1"}, {"label": "B"}],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "B", "没有画面")

    def test_decide_video_option_kept_and_made_absolute(self):
        self.write_gate('check.txt', '结果：PASS')
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 1,
            "options": [
                {"label": "图", "image": str(self.dir / "preview.jpg")},
                {"label": "视频", "video": str(self.video)},
            ],
        }]
        preview = self.dir / "preview.jpg"
        preview.write_bytes(b"fake jpg")
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(data["decide"][0]["options"], [
            {"label": "图", "image": str(preview.resolve())},
            {"label": "视频", "video": str(self.video.resolve())},
        ])

    def test_bad_verdict_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["answers"] = [{"note": "n1", "verdict": "done", "text": "改好了"}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "verdict", "fixed", "not_fixed", "shot_removed")

    def test_fixed_missing_shots_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["answers"] = [{"note": "n1", "verdict": "fixed", "text": "改好了"}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "n1", "fixed", "没写 shots")

    def test_fixed_empty_shots_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["answers"] = [{"note": "n1", "verdict": "fixed", "text": "改好了", "shots": []}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "n1", "fixed", "没写 shots")

    def test_fixed_unknown_shot_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["answers"] = [{"note": "n1", "verdict": "fixed", "text": "改好了", "shots": ["k9"]}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "n1", "k9", "这一版镜头表里没有这个镜头号")

    # ------------------------------------------------------------ 成功

    def test_success_output_fields_and_absolute_paths(self):
        self.write_gate("check.txt", "结果：1 项 FAIL\n")
        self.write_gate("form.txt", "结果：全部通过\n")
        self.write_gate("seams.txt", "没有写结果的一行\n")
        note = {
            "say": "缺角的字都修了，t1 出了两条",
            "changed": ["x2a / x2b1 / x2b2 / x2b3：路牌上的字不再缺角"],
            "open": ["c11 还是临时镜头"],
            "decide": [{
                "id": "d1", "q": "t1 还是 t1-alt", "assume": 1,
                "options": [
                    {"label": "t1", "shot": "k1"},
                    {"label": "t1-alt", "shot": "k2"},
                ],
            }],
            "answers": [
                {"note": "nsample00001", "verdict": "fixed", "text": "改了：v05 的 k2", "shots": ["k2"]},
                {"note": "nsample00002", "verdict": "not_fixed", "text": "没改：等下一版"},
                {"note": "nsample00003", "verdict": "shot_removed", "text": "这一镜删了", "shots": ["k1"]},
            ],
        }
        self.write_json(self.note, note)
        args = self.args + ["--base", "v04", "--kind", "sample", "--gates-note", "本版刀长偏长"]
        rc, out, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        self.assertEqual(err, "")
        self.assertTrue(self.out.is_file())

        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(list(data.keys()), FIELDS)
        self.assertEqual(data["film"], "demo")
        self.assertEqual(data["label"], "v05")
        self.assertEqual(data["base"], "v04")
        self.assertEqual(data["kind"], "sample")
        for key, raw in (("video", self.video), ("timeline", self.timeline), ("cut", self.cut)):
            self.assertEqual(data[key], str(raw.resolve()))
            self.assertTrue(os.path.isabs(data[key]))
            self.assertEqual(data[key], os.path.abspath(data[key]))
        self.assertEqual(data["say"], note["say"])
        self.assertEqual(data["changed"], [
            {"shots": [], "say": "x2a / x2b1 / x2b2 / x2b3：路牌上的字不再缺角"},
        ])
        self.assertEqual(data["open"], [
            {"shots": [], "say": "c11 还是临时镜头"},
            {"shots": [], "say": "检查没过：本版刀长偏长"},
        ])
        self.assertEqual(data["decide"], [
            {
                "id": "d1", "q": "t1 还是 t1-alt", "assume": 1,
                "options": [
                    {"label": "t1", "shot": "k1", "version": "v05"},
                    {"label": "t1-alt", "shot": "k2", "version": "v05"},
                ],
            },
        ])
        self.assertEqual(data["answers"], note["answers"])
        self.assertEqual(data["gates"], [
            {"name": "check", "ok": False, "line": "结果：1 项 FAIL"},
            {"name": "form", "ok": True, "line": "结果：全部通过"},
            {"name": "seams", "ok": None, "line": "没读到结果"},
        ])
        self.assertEqual(data["produced_by"], "deliver.py " + deliver.package_version())
        self.assertEqual(out.strip().splitlines()[-1],
                         f"交片文件：{self.out.resolve()}；门禁 3 项：过 1，没过 1，未判定 1")

    def test_frame_diff_one_is_allowed(self):
        self.write_gate('check.txt', '结果：PASS')
        rc, out, err = self.run_main(frames=3043)
        self.assertEqual(rc, 0, err)
        self.assertTrue(self.out.is_file())
        self.assertEqual(out.strip().splitlines()[-1],
                         f"交片文件：{self.out.resolve()}；门禁 1 项：过 1，没过 0，未判定 0")

    def test_no_silent_skip(self):
        bare = [str(self.video), '--label', 'v05', '--timeline', str(self.timeline), '-o', str(self.out)]
        for extra in ([], ['--gates', str(self.gates)], ['--gates-skipped', ' '],
                      ['--gates', str(self.gates), '--gates-skipped', '两者不可同传']):
            with self.subTest(extra=extra):
                rc, _, err = self.run_main(bare + extra)
                self.assertNotEqual(rc, 0)
                self.assertIn('--gates', err)
                self.assertFalse(self.out.exists())

    def test_unreadable_gates_need_a_note_and_each_appears_in_open(self):
        self.write_gate('check.txt', 'check unavailable')
        self.write_gate('motion.txt', '结果：未知')
        self.write_gate('halfcut.txt', '结果：PASS')
        for extra in ([], ['--gates-note', ' ']):
            rc, _, err = self.run_main(self.args + extra)
            self.assert_failed(rc, err, '--gates-note', 'check', 'motion')
        self.write_gate('halfcut.txt', '结果：FAIL')
        rc, _, err = self.run_main(self.args + ['--gates-note', '检查未运行'])
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text())
        self.assertEqual([g['ok'] for g in data['gates']], [None, False, None])
        # 整份检查在灯里只占一句，不带门的名字（references/speak.md）。
        self.assertEqual(data['open'][-1], {'shots': [], 'say': '检查有没过的，另有 2 项没验成：检查未运行'})
        self.assertEqual(sum('检查未运行' in item['say'] for item in data['open']), 1)
        self.assertFalse(any(name in item['say'] for item in data['open'] for name in ('check', 'motion', 'halfcut')))
        self.write_gate('halfcut.txt', '结果：PASS')
        rc, _, err = self.run_main(self.args + ['--gates-note', '检查未运行'])
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text())
        self.assertEqual(data['open'][-1], {'shots': [], 'say': '有 2 项检查没验成：检查未运行'})

    def test_checking_marks_a_first_look_and_says_so_once(self):
        bare = [str(self.video), '--label', 'v05', '--timeline', str(self.timeline), '-o', str(self.out)]
        rc, out, err = self.run_main(bare + ['--checking'])
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text())
        self.assertIs(data['checking'], True)
        self.assertEqual(data['gates'], [{'name': '检查', 'ok': None, 'line': '还在检查'}])
        self.assertEqual(data['open'], [])  # 「我还在检查」那句由板子加、由板子拿掉
        self.assertIn('还在检查', out.strip().splitlines()[-1])
        for extra in (['--gates', str(self.gates)], ['--gates-skipped', '没跑'], ['--gates-note', '说明']):
            with self.subTest(extra=extra):
                rc, _, err = self.run_main(bare + ['--checking'] + extra)
                self.assertNotEqual(rc, 0)
        # 检查做完，同一版带 --gates 重出交片文件：标记和那句话都没有了。
        self.write_gate('check.txt', '结果：PASS')
        rc, _, err = self.run_main(bare + ['--gates', str(self.gates)])
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text())
        self.assertNotIn('checking', data)
        self.assertEqual(data['open'], [])

    def test_explicit_skip_and_seams_report_do_not_require_or_use_a_note(self):
        self.write_gate('seams.txt', '接缝报告')
        self.write_gate('check.txt', '结果：不适用')
        self.write_gate('motion.txt', '结果：跳过')
        self.write_gate('halfcut.txt', '结果：PASS')
        for extra in ([], ['--gates-note', '不用展示']):
            rc, _, err = self.run_main(self.args + extra)
            self.assertEqual(rc, 0, err)
            data = json.loads(self.out.read_text())
            self.assertEqual(len(data['open']), 1)
            self.assertEqual([g['ok'] for g in data['gates']], [None, True, None, None])

    def test_failed_gates_require_explanation_even_with_unrelated_open_issue(self):
        self.write_gate('check.txt', '结果：不通过')
        self.write_gate('seams.txt', '结果：不适用')
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, '--gates-note', 'check')
        rc, _, err = self.run_main(self.args + ['--gates-note', '保留原镜头的节奏'])
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text())
        self.assertEqual([g['ok'] for g in data['gates']], [False, None])
        self.assertIn('保留原镜头的节奏', data['open'][-1]['say'])

    def test_optional_args_defaults(self):
        args = [str(self.video), "--film", "demo", "--label", "v05",
                "--timeline", str(self.timeline), "--gates-skipped", "仅作示意", "-o", str(self.out)]
        rc, out, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(list(data.keys()), FIELDS)
        self.assertIsNone(data["base"])
        self.assertIsNone(data["kind"])
        self.assertIsNone(data["cut"])
        self.assertIsNone(data["cutId"])
        self.assertEqual(data["gates"], [{"name": "检查", "ok": None, "line": "未验：仅作示意"}])
        self.assertEqual(data["say"], "")
        self.assertEqual(data["changed"], [])
        self.assertEqual(data["open"], [{"shots": [], "say": "未验：仅作示意"}])
        self.assertEqual(data["decide"], [])
        self.assertEqual(data["answers"], [])
        self.assertIn('未验：仅作示意', out)

    def test_cut_id_option_is_written_to_delivery_file(self):
        self.write_gate('check.txt', '结果：PASS')
        args = self.args + ["--cut-id", "c123abc"]
        rc, out, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(list(data.keys()), FIELDS)
        self.assertEqual(data["cutId"], "c123abc")
        self.assertEqual(data["cut"], str(self.cut.resolve()))

    def test_cut_id_keeps_clapperboard_cut_prefix(self):
        self.write_gate('check.txt', '结果：PASS')
        args = self.args + ["--cut-id", "clapperboard-cut:c123abc"]
        rc, out, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(data["cutId"], "clapperboard-cut:c123abc")

    # ------------------------------------------------------------ 剪辑表（板子上可点的字从它的 texts 读）

    def test_cut_given_but_unreadable_is_rejected(self):
        """给了 --cut 就要读得出来：不存在 / 不是 JSON / 没有 shots / 镜头号全对不上，都报错不写交片文件。"""
        bad_json = self.dir / "broken.json"
        bad_json.write_text("{不是 json", encoding="utf-8")
        no_shots = self.dir / "noshots.json"
        self.write_json(no_shots, {"version": "v05"})
        other = self.dir / "other_cut.json"
        self.write_json(other, {"shots": [{"id": "z9", "texts": []}]})
        cases = ((self.dir / "missing_cut.json", "文件不存在"), (bad_json, "不是合法的 JSON"),
                 (no_shots, "没有 shots"), (other, "对不上"))
        for path, snippet in cases:
            with self.subTest(cut=path.name):
                args = [a if a != str(self.cut) else str(path) for a in self.args]
                rc, out, err = self.run_main(args=args, frames=3042)
                self.assert_failed(rc, err, str(path.resolve()), snippet)

    def test_burned_progress_marker(self):
        args = [str(self.video), '--film', 'demo', '--label', 'v01', '--timeline', str(self.timeline),
                '--cut', str(self.cut), '--gates-skipped', '示意', '-o', str(self.out)]
        self.write_json(self.dir / 'frames/uiframe.json', {'style': {'progress': {'y': 1060}}})
        for cut, marked in [({'shots': [{'id': 'k1', 'src': 'frames'}]}, True),
                            ({'kind': 'ui', 'shots': [{'id': 'k1'}]}, True),
                            ({'shots': [{'id': 'k1', 'src': 'raw', 'texts': []}]}, False)]:
            self.write_json(self.cut, cut)
            rc, _, err = self.run_main(args=args)
            self.assertEqual(rc, 0, err)
            self.assertEqual(json.loads(self.out.read_text()).get('burnedProgress'), True if marked else None)

    def test_cut_falls_back_to_timeline_cut_field(self):
        """没给 --cut：用镜头表里 assemble.py 记的 cut（相对路径按镜头表目录算），交片文件里写绝对路径。"""
        tl = json.loads(self.timeline.read_text(encoding="utf-8"))
        tl["cut"] = "cut.json"
        self.write_json(self.timeline, tl)
        args = [str(self.video), "--film", "demo", "--label", "v05",
                "--timeline", str(self.timeline), "--gates-skipped", "示意", "-o", str(self.out)]
        rc, out, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(data["cut"], str(self.cut.resolve()))
        # 镜头表记的剪辑表搬走了：照交，但提示用 --cut
        self.out.unlink()
        tl["cut"] = str(self.dir / "moved" / "cut.json")
        self.write_json(self.timeline, tl)
        rc2, out2, err2 = self.run_main(args=args, frames=3042)
        self.assertEqual(rc2, 0, err2)
        self.assertIsNone(json.loads(self.out.read_text(encoding="utf-8"))["cut"])
        self.assertIn("--cut", err2)

    def test_template_shape(self):
        tpl_path = Path(__file__).resolve().parents[1] / "templates" / "delivery_note.json"
        tpl = json.loads(tpl_path.read_text(encoding="utf-8"))
        self.assertEqual(list(tpl.keys()), ["say", "changed", "open", "decide", "answers"])
        self.assertLessEqual(len(tpl["decide"]), 3)
        for d in tpl["decide"]:
            self.assertIn("assume", d)
            self.assertIsInstance(d["assume"], int)
            self.assertNotIsInstance(d["assume"], bool)
            self.assertGreaterEqual(len(d["options"]), 2)
            self.assertLessEqual(len(d["options"]), 4)
            self.assertTrue(0 <= d["assume"] < len(d["options"]))
            for opt in d["options"]:
                self.assertIsInstance(opt, dict)
                self.assertTrue(opt.get("label"))
                visual = (bool(opt.get("image")) or bool(opt.get("video"))
                          or (bool(opt.get("shot")) and bool(opt.get("version"))))
                self.assertTrue(visual, f"模板选项 {opt.get('label')!r} 没有画面")
        for item in tpl["changed"] + tpl["open"]:
            self.assertIsInstance(item, dict)
            self.assertIsInstance(item.get("shots"), list)
            self.assertIsInstance(item.get("say"), str)
            self.assertTrue(item["say"])
        self.assertEqual({a["verdict"] for a in tpl["answers"]}, {"fixed", "not_fixed", "shot_removed"})
        fixed = [a for a in tpl["answers"] if a["verdict"] == "fixed"][0]
        self.assertTrue(fixed.get("shots"))
        removed = [a for a in tpl["answers"] if a["verdict"] == "shot_removed"][0]
        self.assertNotIn("shots", removed)

    def test_new_shapes_normalized_and_image_absolute(self):
        self.write_gate('check.txt', '结果：PASS')
        img = self.dir / "preview.jpg"
        img.write_bytes(b"fake preview")
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["changed"] = [{"shots": ["k2"], "say": "重出了 k2"}]
        note["open"] = [{"shots": ["k1"], "say": "k1 还在改"}]
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 0,
            "options": [
                {"label": "A", "shot": "k2", "version": "v04"},
                {"label": "B", "image": str(img)},
            ],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(data["changed"], [{"shots": ["k2"], "say": "重出了 k2"}])
        self.assertEqual(data["open"], [{"shots": ["k1"], "say": "k1 还在改"}])
        self.assertEqual(data["decide"][0]["options"], [
            {"label": "A", "shot": "k2", "version": "v04"},
            {"label": "B", "image": str(img.resolve())},
        ])
        self.assertEqual(data["decide"][0]["assume"], 0)

    def test_changed_unknown_shot_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["changed"] = [{"shots": ["k9"], "say": "不存在的镜头"}]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "changed", "k9", "这一版镜头表里没有这个镜头号")

    def test_decide_option_unknown_shot_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 0,
            "options": [
                {"label": "A", "shot": "k1", "version": "v05"},
                {"label": "B", "shot": "k9", "version": "v05"},
            ],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "k9", "镜头表里没有这个镜头号")

    def test_decide_option_missing_image_fails_without_writing(self):
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 0,
            "options": [
                {"label": "A", "shot": "k1"},
                {"label": "B", "image": str(self.dir / "missing.jpg")},
            ],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assert_failed(rc, err, "d1", "图读不到")

    def test_decide_option_shot_defaults_version_to_current_label(self):
        self.write_gate('check.txt', '结果：PASS')
        note = json.loads(self.note.read_text(encoding="utf-8"))
        note["decide"] = [{
            "id": "d1", "q": "选哪个", "assume": 0,
            "options": [{"label": "A", "shot": "k2"}, {"label": "B", "shot": "k1"}],
        }]
        self.write_json(self.note, note)
        rc, _, err = self.run_main()
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(data["decide"][0]["options"], [
            {"label": "A", "shot": "k2", "version": "v05"},
            {"label": "B", "shot": "k1", "version": "v05"},
        ])

    def test_caption_over_twenty_chars_fails_without_writing(self):
        timeline = json.loads(self.timeline.read_text(encoding="utf-8"))
        timeline["shots"][0]["caption"] = "这一句话实在是太长了已经远远超过二十个字的限制"
        self.write_json(self.timeline, timeline)
        rc, _, err = self.run_main(frames=None)
        self.assert_failed(rc, err, "caption", "20 字")

    def test_caption_within_twenty_chars_accepted(self):
        self.write_gate('check.txt', '结果：PASS')
        timeline = json.loads(self.timeline.read_text(encoding="utf-8"))
        timeline["shots"][0]["caption"] = "片名在这里出现"
        timeline["shots"][1]["caption"] = "夜班车驶过路口"
        self.write_json(self.timeline, timeline)
        rc, _, err = self.run_main()
        self.assertEqual(rc, 0, err)
        self.assertTrue(self.out.is_file())

    def test_omitting_film_writes_null(self):
        args = [str(self.video), "--label", "v05",
                "--timeline", str(self.timeline), "--gates-skipped", "示意", "-o", str(self.out)]
        rc, _, err = self.run_main(args=args, frames=3042)
        self.assertEqual(rc, 0, err)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertIsNone(data["film"])


if __name__ == "__main__":
    unittest.main()
