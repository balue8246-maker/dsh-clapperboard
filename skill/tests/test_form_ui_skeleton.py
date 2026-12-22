"""FORM-ui.md 检查骨架回归：旧骨架两条规则会误判「没有字幕带的源帧」，新骨架复用 uiframe._check_frame 后同帧通过。

- 旧骨架把圆角外点取在 (13, H−44)（落在内容区）→ 浅色页面上误判 corner FAIL；
- 旧骨架要求进度线蓝像素 ≥100 个 → 全片开头几帧只有几像素，误判 progress FAIL；
- 新骨架直接调 `uiframe._check_frame`：外点取台子外 (6,6) 等角点 + (13,13) 圆角切点，进度线按
  全片进度 (start+i+1)/total 核长度（±3px）、首帧 ≥5px、只增不减；故意做坏的帧仍判不过。
- 复用 `_check_frame` 时踩到 uiframe.py:767 的 `%` 格式 bug：字带底色不符时抛 TypeError 而不是报 FAIL [band]；
  这一条先红后绿。
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "skill"
SCRIPTS = SKILL / "scripts"
TEMPLATE = SKILL / "templates" / "FORM-ui.md"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

W, H = 1920, 1080
BG = (11, 11, 13)
BLUE = (65, 118, 230)          # #4176E6
TRACK = (40, 42, 48)           # #282A30
LIGHT = (249, 250, 251)        # 没有字幕带的源帧：页面浅色一直到下沿


def template_code() -> str:
    text = TEMPLATE.read_text(encoding="utf-8")
    m = re.search(r"```python\n(.*?)\n```", text, re.S)
    if not m:
        raise AssertionError("FORM-ui.md 里找不到 python 检查骨架代码块")
    return m.group(1)


def load_skeleton(tmp: Path):
    """把模板里的骨架代码落成文件再按模块加载（测的就是导演照抄出去的那份）。"""
    path = tmp / "form_check.py"
    path.write_text(template_code(), encoding="utf-8")
    spec = importlib.util.spec_from_file_location("form_ui_skeleton_under_test", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, path


def make_frame(length: int = 6, y: int = 1060, x0: int = 48) -> np.ndarray:
    """程序生成的 1920×1080 小假帧（RGB uint8）：12px 台子边 + 圆角 16px + 页面内容 + 进度线（无字幕带）。"""
    content = np.empty((H, W, 3), np.uint8)
    content[:] = (128, 136, 144)
    content[12:90] = (28, 30, 36)
    content[90:1068, 12:236] = (36, 40, 46)
    content[150:900, 300:1750] = (176, 168, 150)
    cols = [(150, 95, 70), (70, 100, 125), (170, 150, 105), (80, 125, 95), (130, 90, 120), (160, 125, 85)]
    for k in range(6):
        xx = 330 + k * 235
        content[210:420, xx:xx + 195] = cols[k]
        content[470:680, xx:xx + 195] = (215, 208, 190)
        content[760:930, xx:xx + 195] = cols[(k + 2) % 6]
    content[950:1068] = LIGHT
    arr = np.empty((H, W, 3), np.uint8)
    arr[:] = BG
    m = Image.new("L", (W, H), 0)
    ImageDraw.Draw(m).rounded_rectangle([12, 12, W - 13, H - 13], radius=16, fill=255)
    mask = np.asarray(m) > 0
    arr[mask] = content[mask]
    arr[y - 2:y + 2, 48:1872] = TRACK
    if length:
        arr[y - 2:y + 2, x0:x0 + length] = BLUE
    return arr


def bgr(arr: np.ndarray) -> np.ndarray:
    """cv.imread / 旧骨架 check_frame 要的 BGR uint8。"""
    return arr[:, :, ::-1].copy()


def save_png(path: Path, arr: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr).save(path)


def old_skeleton_check_frame(img: np.ndarray) -> dict:
    """改前模板骨架的 check_frame（原样摘抄它的两条错规则：圆角外点含 (13, H−44)、进度线 len(xs)<100）。"""
    rgb = img[:, :, ::-1].astype(np.float32)
    res = {}
    edges = [rgb[0:10, 100:1820].mean(axis=(0, 1)), rgb[100:950, 0:10].mean(axis=(0, 1)),
             rgb[100:950, 1910:1920].mean(axis=(0, 1))]
    res["border"] = bool(max(float(np.abs(e - np.array(BG, np.float32)).max()) for e in edges) <= 10.0)
    corners = [(13, 13), (W - 14, 13), (13, H - 44), (W - 14, H - 44)]
    res["corner"] = bool(max(float(np.abs(rgb[y, x] - np.array(BG, np.float32)).max()) for x, y in corners) <= 12.0)
    band = rgb[1060 - 6:1060 + 6, 48:1872].astype(np.int16)
    blue = (np.abs(band - np.array(BLUE, np.int16)).max(axis=2) <= 40)
    ys, xs = np.where(blue)
    if len(xs) < 100:
        res["progress"] = False
    else:
        y = 1060 - 6 + float(np.median(ys))
        res["progress"] = bool(abs(y - 1060) <= 2.0 and int(xs.min()) + 48 <= 52)
    content = rgb[12:H - 12, 12:W - 12]
    lum = content.mean(axis=2)
    res["content"] = bool(18.0 <= float(lum.mean()) <= 150.0 and float(lum.std()) >= 12.0)
    res["blue_px"] = int(len(xs))
    res["pass"] = all(res[k] for k in ("border", "corner", "progress", "content"))
    return res


CUT_1000 = {"fps": 24, "shots": [{"id": "s01", "frames": 1000}]}


class OldSkeletonMisjudges(unittest.TestCase):
    def test_bandless_source_frame_false_fails_corner_and_progress(self):
        f = make_frame(length=6)                  # 全片第 0 帧：按全片 1000 帧的进度，应有 6px 蓝线
        rgb = f.astype(np.float32)
        corner_rgb = rgb[H - 44, 13]
        self.assertEqual(tuple(int(v) for v in corner_rgb), LIGHT)       # (13, H−44) 落在内容区里
        old = old_skeleton_check_frame(bgr(f))
        self.assertTrue(old["border"], old)
        self.assertTrue(old["content"], old)
        self.assertFalse(old["corner"], f"旧骨架应因 (13,H−44) 取到页面浅色而误判：{old}")
        self.assertEqual(old["blue_px"], 24, "6px×4 行 = 24 个蓝像素")
        self.assertFalse(old["progress"], f"旧骨架应因 24<100 个蓝像素而误判：{old}")
        self.assertFalse(old["pass"])


class NewSkeletonReusesUiframe(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self._old_env = os.environ.get("CTV_SKILL_SCRIPTS")
        os.environ["CTV_SKILL_SCRIPTS"] = str(SCRIPTS)     # 骨架按它找 uiframe.py
        self.addCleanup(self._restore_env)

    def _restore_env(self):
        if self._old_env is None:
            os.environ.pop("CTV_SKILL_SCRIPTS", None)
        else:
            os.environ["CTV_SKILL_SCRIPTS"] = self._old_env

    def cli(self, script: Path, *args: str) -> subprocess.CompletedProcess:
        env = dict(os.environ, CTV_SKILL_SCRIPTS=str(SCRIPTS))
        return subprocess.run([sys.executable, str(script), *map(str, args)], cwd=self.dir,
                              capture_output=True, text=True, env=env, timeout=180)

    def test_same_frame_passes_new_skeleton(self):
        mod, _ = load_skeleton(self.dir)
        f = make_frame(length=6)
        shot = {"start": 0, "end": 1000, "total": 1000}
        res = mod.check_frame(bgr(f), i=0, shot=shot)
        self.assertTrue(res["pass"], res)
        for k in ("border", "corner", "progress", "content"):
            self.assertTrue(res[k], (k, res))

    def test_template_reuses_check_frame_not_the_old_rules(self):
        code = template_code()
        self.assertIn("_check_frame", code, "骨架应直接复用 uiframe._check_frame")
        self.assertNotIn("H - 44", code)
        self.assertNotIn("H-44", code)
        self.assertNotIn("len(xs) < 100", code)

    def test_cli_good_single_frame_with_cut_and_good_sequence(self):
        mod, script = load_skeleton(self.dir)
        good = self.dir / "first.png"
        save_png(good, make_frame(length=6))
        cut = self.dir / "cut.json"
        cut.write_text(json.dumps(CUT_1000), encoding="utf-8")
        r = self.cli(script, good, "--cut", cut)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("形式锁： PASS", r.stdout)

        seq = self.dir / "seq"
        for i, n in enumerate([6, 6, 7, 7, 8, 9, 10, 12]):     # 开头几帧线很短、只增不减
            save_png(seq / f"{i:06d}.png", make_frame(length=n))
        r = self.cli(script, seq, "--step", "1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("过 8", r.stdout)

    def test_new_skeleton_still_rejects_broken_frames(self):
        mod, script = load_skeleton(self.dir)
        shot = {"start": 0, "end": 1000, "total": 1000}

        # 1) 台子外角点 (6,6) 被画白 → corner
        a = make_frame(length=6)
        a[6, 6] = (255, 255, 255)
        self.assertFalse(mod.check_frame(bgr(a), i=0, shot=shot)["corner"])

        # 2) 圆角切点 (13,13) 被画白 → corner（圆角没切掉）
        a = make_frame(length=6)
        a[13, 13] = (255, 255, 255)
        r = mod.check_frame(bgr(a), i=0, shot=shot)
        self.assertFalse(r["corner"])
        self.assertTrue(any("圆角内侧切点" in f["detail"] for f in r["failures"]), r["failures"])

        # 3) 蓝线没了 → progress
        a = make_frame(length=6)
        a[1058:1062, 48:1872] = TRACK
        self.assertFalse(mod.check_frame(bgr(a), i=0, shot=shot)["progress"])

        # 4) 全片进度不对：应为 6px，画了 20px（差 14 > ±3）
        a = make_frame(length=20)
        r = mod.check_frame(bgr(a), i=0, shot=shot)
        self.assertFalse(r["progress"])
        self.assertTrue(any("按全片进度应为 6px" in f["detail"] for f in r["failures"]), r["failures"])

        # 5) 首帧不足 5px
        a = make_frame(length=4)
        r = mod.check_frame(bgr(a), i=0, shot=shot)
        self.assertFalse(r["progress"])
        self.assertTrue(any("开头几帧也要看得见" in f["detail"] for f in r["failures"]), r["failures"])

        # 6) 内容区纯黑 → content
        a = make_frame(length=6)
        a[12:958, 12:W - 12] = 0
        self.assertFalse(mod.check_frame(bgr(a), i=0, shot=shot)["content"])

        # 7) 只增不减：4 帧长度 6,8,12,9 → 第 3 帧变短
        seq = self.dir / "shrink"
        for i, n in enumerate([6, 8, 12, 9]):
            save_png(seq / f"{i:06d}.png", make_frame(length=n))
        r = self.cli(script, seq, "--step", "1")
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("只增不减", r.stdout)

        # 8) CLI 报坏帧并给退出码 1（外点画白）
        bad = self.dir / "bad"
        for i in range(2):
            save_png(bad / f"{i:06d}.png", make_frame(length=6))
        a = np.asarray(Image.open(bad / "000001.png").convert("RGB")).copy()
        a[6, 6] = (255, 255, 255)
        save_png(bad / "000001.png", a)
        rep = self.dir / "rep.json"
        r = self.cli(script, bad, "--step", "1", "--json", rep)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("FAIL [corner] 第 1 帧", r.stdout)
        data = json.loads(rep.read_text(encoding="utf-8"))
        self.assertFalse(data["media"]["ok"])
        self.assertTrue(data["media"]["failures"])

    def test_desc_geometry_override_is_honored(self):
        """改了 FORM.md 的外框/进度线几何时，--desc 给的 uiframe 描述要真的被用上。"""
        mod, script = load_skeleton(self.dir)
        save_png(self.dir / "first.png", make_frame(length=6))
        cut = self.dir / "cut.json"
        cut.write_text(json.dumps(CUT_1000), encoding="utf-8")
        desc = self.dir / "desc.json"
        desc.write_text(json.dumps({"stage": {"size": [1280, 720]}, "band": {"top": 600},
                                    "progress": {"x0": 40, "x1": 1240, "y": 700, "h": 4}}), encoding="utf-8")
        r = self.cli(script, self.dir / "first.png", "--cut", cut, "--desc", desc)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("尺寸", r.stdout + r.stderr, "--desc 的 stage.size=1280x720 应被判成和 1920x1080 帧不符")

    def test_band_mismatch_reports_fail_instead_of_typeerror(self):
        """复用 uiframe._check_frame 的回归：字带区域不是带底色（无字幕带源帧）要报 FAIL [band]，不能抛 TypeError。"""
        import uiframe
        style = uiframe.resolve_style({})
        rgb = make_frame(length=6).astype(np.float32)
        fails = uiframe._check_frame(rgb, style, None, 0, None, None, {"broken": False})
        self.assertTrue(any(f["check"] == "band" for f in fails), fails)
        self.assertTrue(any("不是字带底色" in f["detail"] for f in fails), fails)

    def test_deliver_reads_form_spec_and_media_gates(self):
        from deliver import read_gates
        _, script = load_skeleton(self.dir)
        cut = self.dir / 'cut.json'
        frame = self.dir / 'frame.png'
        for n, expected in [(72, True), (3, False)]:
            shot = dict(frames=n, motion='info', title='主', title_size=58,
                        title_rect=[64, 979, 122, 1038])
            cut.write_text(json.dumps({'shots': [shot]}))
            r = self.cli(script, '--spec', cut)
            self.assertEqual(r.returncode, int(not expected), r.stderr)
            (self.dir / f'spec{n}.txt').write_text(r.stdout)
        for length in (0, 6):
            save_png(frame, make_frame(length=length))
            r = self.cli(script, frame)
            self.assertEqual(r.returncode, int(length == 0), r.stdout + r.stderr)
            (self.dir / f'media{length}.txt').write_text(r.stdout)
        gates = read_gates(self.dir)
        self.assertEqual({g['name']: g['ok'] for g in gates},
                         {'spec72': True, 'spec3': False, 'media0': False, 'media6': True})
        for g in gates:
            last = (self.dir / (g['name'] + '.txt')).read_text().splitlines()[-1]
            self.assertEqual(last, g['line'])
            if g['ok']:
                self.assertEqual(last, '结果：PASS')
            else:
                self.assertRegex(last, r'^结果：FAIL [1-9]\d* 项（.+）$')

    def test_generated_cut_checks_reading_and_actual_rects(self):
        mod, script = load_skeleton(self.dir)
        src, out, desc = self.dir / 'src', self.dir / 'out', self.dir / 'desc.json'
        for i in range(3):
            save_png(src / f'{i:06d}.png', make_frame())
        raw = {'title': '哪里不对，圈一下说一句', 'sub': '不用写提示词',
               'cut': {'motion': 'info', 'ui': True, 'id': 's04'}}
        desc.write_text(json.dumps(raw))
        tool = SCRIPTS / 'uiframe.py'
        result = self.cli(tool, src, desc, '-o', out)
        self.assertEqual(result.returncode, 0, result.stderr)
        side = json.loads((out / 'uiframe.json').read_text())
        shot = side['cut']
        path = self.dir / 'cut.json'
        def write_cut():
            path.write_text(json.dumps({'fps': 24, 'shots': [shot]}))
        write_cut()
        with self.subTest('照抄片段'):
            r = self.cli(script, '--spec', path)
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            self.assertIn('2.70s', r.stdout)
        for args in [(src, desc, '-o', self.dir / 'new'), (out,), (out, '--desc', desc)]:
            with self.subTest(args=args):
                r = self.cli(tool, '--check', *args)
                self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
                self.assertIn('FAIL [reading]', r.stdout)
                self.assertIn('2.70s', r.stdout)
        self.assertFalse((self.dir / 'new').exists())
        for key in ('title', 'sub'):
            self.assertEqual(shot[key], raw[key])
            self.assertEqual(shot[key + '_size'], side['style'][key + '_size'])
            self.assertEqual(shot[key + '_rect'], side[key + '_rect'])
        shot['frames'] = 65
        write_cut()
        self.assertEqual(mod.check_spec(path), [])
        shot['forbid'] = [{'name': '保存', 'rect': shot['sub_rect']}]
        write_cut()
        self.assertIn('sub 压到界面「保存」', str(mod.check_spec(path)))

    def test_missing_specs_and_bad_rectangles_never_pass(self):
        mod, _ = load_skeleton(self.dir)
        path = self.dir / 'cut.json'
        valid = dict(title='主', title_size=58, title_rect=[64, 979, 122, 1038])
        for fields, reason in [({'texts': [{'text': '主'}]}, '未验'),
                               ({**valid, 'texts': [{'text': '主'}, {'text': '副'}]}, '未验'),
                               ({**valid, 'title_size': None}, '未验'),
                               ({**valid, 'title_rect': None}, '未验'),
                               ({**valid, 'title_rect': [80, 936, 1300, 78]}, 'xywh'),
                               ({**valid, 'title_rect': [64, 979, 122, 1039]}, '安全框')]:
            with self.subTest(fields=fields):
                path.write_text(json.dumps({'shots': [dict(frames=72, motion='info', **fields)]}))
                self.assertIn(reason, str(mod.check_spec(path)))

    def test_spec_layer_still_works(self):
        mod, script = load_skeleton(self.dir)
        cut = {"fps": 24, "kind": "ui", "shots": [
            {"id": "s01", "frames": 120, "motion": "info", "ui": True,
             "title": "哪里不对，圈一下说一句", "title_size": 58, "title_rect": [64, 979, 702, 1038],
             "forbid": [{"name": "顶栏", "rect": [0, 0, 1920, 80]}]}]}
        p = self.dir / "cut_spec.json"
        p.write_text(json.dumps(cut, ensure_ascii=False), encoding="utf-8")
        r = self.cli(script, "--spec", p)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("PASS", r.stdout)
        cut["shots"][0]["title"] = "一" * 17
        p.write_text(json.dumps(cut, ensure_ascii=False), encoding="utf-8")
        r = self.cli(script, "--spec", p)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("FAIL", r.stdout)


class DocsPointAtTheNewSemantics(unittest.TestCase):
    def test_form_ui_and_pointers_describe_reused_check_and_full_film_progress(self):
        t = TEMPLATE.read_text(encoding="utf-8")
        self.assertIn("_check_frame", t)
        self.assertIn("18–190", t)
        self.assertIn("--cut", t)
        self.assertNotIn("(13, H−44)", t)
        self.assertNotIn("min x", t)
        fl = (SKILL / "references" / "form-lock.md").read_text(encoding="utf-8")
        self.assertIn("uiframe", fl)
        self.assertIn("18–190", fl)
        uf = (SKILL / "references" / "ui-film.md").read_text(encoding="utf-8")
        self.assertRegex(uf, r"form_check\.py out/intro\.mp4[^\n]*--cut")
        fr = (SKILL / "references" / "ui-frame.md").read_text(encoding="utf-8")
        self.assertIn("_check_frame", fr)


if __name__ == "__main__":
    unittest.main()
