"""uiframe.py 离线验收：程序生成的小假帧（不放大文件进仓库）。

覆盖：尺寸和帧数、两次逐字节相同、推近首尾取景对（+缓入缓出）、字幕超字数/字号报错、
推近切字警告（+中心放低/抬高建议）、--check 在故意做坏的帧上判不过、版式默认值。
"""
from __future__ import annotations

import hashlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import uiframe  # noqa: E402
from _media import CtvError  # noqa: E402

W, H = 1920, 1080
BORDER, BT, PY = 12, 958, 1060
BG, BAND_BG = (11, 11, 13), (11, 11, 13)
TRACK, BLUE = (40, 42, 48), (65, 118, 230)


def run_cli(args):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            rc = uiframe.main([str(a) for a in args])
        except CtvError as e:
            print(f"错误：{e}", file=sys.stderr)
            rc = 1
    return rc, out.getvalue(), err.getvalue()


def save_seq(folder: Path, frames) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for i, f in enumerate(frames):
        f.save(folder / f"{i:06d}.png")


def make_ui(i: int = 0) -> Image.Image:
    """假界面：中等亮度、有暗栏有亮卡有彩块，内容区均值/标准差能过 --check。"""
    im = Image.new("RGB", (W, H), (128, 136, 144))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W - 1, 88], fill=(28, 30, 36))
    d.rectangle([0, 88, 236, H - 1], fill=(36, 40, 46))
    d.rectangle([300, 150, 1750, 900], fill=(176, 168, 150))
    cols = [(150, 95, 70), (70, 100, 125), (170, 150, 105), (80, 125, 95), (130, 90, 120), (160, 125, 85)]
    for k in range(6):
        x0 = 330 + k * 235
        d.rectangle([x0, 210, x0 + 195, 420], fill=cols[k])
        d.rectangle([x0, 470, x0 + 195, 680], fill=(215, 208, 190))
        for j in range(4):
            d.rectangle([x0 + 14, 505 + j * 38, x0 + 150, 516 + j * 38], fill=(66, 66, 74))
    d.rectangle([300, 760, 1750, 930], fill=(46, 48, 54))
    for k in range(6):
        d.rectangle([320 + k * 238, 785, 320 + k * 238 + 200, 905], fill=cols[(k + 2) % 6])
    d.ellipse([880 + i * 22, 720, 924 + i * 22, 764], fill=(220, 86, 58))   # 每帧不一样
    return im


def make_blocks() -> Image.Image:
    """8×6 平涂色块（240×180）：用来按像素核对首尾帧取景落点。"""
    im = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(im)
    pal = [(196, 70, 64), (60, 140, 80), (56, 96, 180), (200, 160, 50), (140, 70, 160), (60, 160, 170),
           (210, 120, 70), (110, 110, 110), (180, 90, 130), (100, 150, 70), (70, 110, 150), (160, 130, 80),
           (120, 80, 170), (70, 150, 130), (190, 110, 100), (90, 120, 60), (60, 80, 120), (170, 150, 60),
           (150, 70, 100), (80, 130, 150), (190, 170, 120), (100, 90, 70), (120, 150, 180), (160, 100, 60)]
    for r in range(6):
        for c in range(8):
            col = pal[(r * 8 + c) % len(pal)]
            d.rectangle([c * 240, r * 180, c * 240 + 239, r * 180 + 179], fill=col)
    return im


def make_plain_ui() -> Image.Image:
    """切字测试用的干净假界面：只有大色块（没有成行细笔划），字行由测试自己画。"""
    im = Image.new("RGB", (W, H), (128, 132, 138))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, 300, H - 1], fill=(48, 52, 60))
    d.rectangle([320, 120, 1100, 500], fill=(190, 170, 130))
    d.rectangle([1120, 120, 1800, 500], fill=(80, 110, 140))
    d.rectangle([320, 520, 1100, 840], fill=(150, 160, 120))
    d.rectangle([1120, 520, 1800, 840], fill=(60, 65, 75))
    d.rectangle([320, 860, 1800, 1070], fill=(170, 175, 185))
    return im


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def mutate_frame(folder: Path, i: int, fn) -> None:
    p = folder / f"{i:06d}.png"
    arr = np.asarray(Image.open(p).convert("RGB")).copy()
    fn(arr)
    Image.fromarray(arr).save(p)


GOOD_DESC = {
    "fps": 2,  # 5–6 张假帧也给两句字幕留足阅读时间
    "title": "圈一下，说一句",
    "sub": "不用写提示词",
    "shot": {"start": 60, "end": 65, "total": 240},
    "zoom": [
        {"at": 0, "center": [960, 540], "scale": 1.0},
        {"at": 2, "center": [960, 540], "scale": 1.0},
        {"at": 4, "center": [760, 600], "scale": 1.4},
    ],
    "cut": {"id": "t01", "motion": "info", "ui": True, "caption": "测试镜"},
}


class UiframeRepublishTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.src, self.out = self.root / 'src', self.root / 'out'
        save_seq(self.src, [make_ui(i) for i in range(3)])
        self.assertEqual(self.render(3)[0], 0)
        self.before = self.snapshot()

    def render(self, n):
        desc = self.root / 'desc.json'
        desc.write_text(json.dumps({'shot': {'start': 0, 'end': n, 'total': n}}))
        return run_cli([self.src, desc, '-o', self.out, '--jobs', 1, '--check'])

    def snapshot(self):
        return {p.name: sha256(p) for p in self.out.iterdir()}

    def test_wrong_count_keeps_previous_set(self):
        self.assertEqual(self.render(4)[0], 1)
        self.assertEqual(self.snapshot(), self.before)

    def test_bad_middle_keeps_previous_set(self):
        (self.src / '000001.png').write_bytes(b'broken')
        self.assertEqual(self.render(3)[0], 1)
        self.assertEqual(self.snapshot(), self.before)

    def test_middle_size_and_check_failure_keep_previous_set(self):
        for size in [(2000, 1100), (W, H)]:
            with self.subTest(size=size):
                Image.new('RGB', size).save(self.src / '000001.png')
                rc, stdout, stderr = self.render(3)
                self.assertEqual(rc, 1)
                self.assertIn('尺寸' if size != (W, H) else '[content]', stdout + stderr)
                self.assertEqual(self.snapshot(), self.before)

    def test_success_replaces_only_owned_frames(self):
        (self.src / '000002.png').unlink()
        for name in ('notes.txt', 'cover.png', '000009.png'):
            (self.out / name).write_bytes(b'mine')
        rc, stdout, stderr = self.render(2)
        self.assertEqual(rc, 0, stdout + stderr)
        self.assertFalse((self.out / '000002.png').exists())
        for name in ('notes.txt', 'cover.png', '000009.png'):
            self.assertEqual((self.out / name).read_bytes(), b'mine')
        side = json.loads((self.out / 'uiframe.json').read_text())
        self.assertEqual(side['frames'], 2)
        self.assertTrue(side['check']['ok'])
        self.assertNotEqual(self.before['000000.png'], self.snapshot()['000000.png'])

    def test_publish_io_error_rolls_back(self):
        save_seq(self.src, [make_ui(10)])
        replace = Path.replace
        def fail_once(p, dest):
            if dest == self.out / '000001.png' and not failed:
                failed.append(True)
                raise OSError('injected')
            return replace(p, dest)
        failed = []
        with patch.object(Path, 'replace', fail_once):
            self.assertEqual(self.render(3)[0], 1)
        self.assertTrue(failed)
        self.assertEqual(self.snapshot(), self.before)


class UiframeRenderTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.src = self.dir / "src"
        save_seq(self.src, [make_ui(i) for i in range(6)])

    def write_desc(self, d, name="desc.json") -> Path:
        p = self.dir / name
        p.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        return p

    # ---------------------------------------------------------------- 1
    def test_render_size_frame_count_and_check(self):
        out = self.dir / "out"
        desc = self.write_desc({**GOOD_DESC, "shot": {"start": 60, "end": 66, "total": 240}})
        rc, so, se = run_cli([self.src, desc, "-o", out, "--check"])
        self.assertEqual(rc, 0, so + se)
        self.assertIn("版式全过", so)
        self.assertIn("uiframe: OK", so)
        names = sorted(p.name for p in out.glob("*.png"))
        self.assertEqual(names, [f"{i:06d}.png" for i in range(6)])
        for n in names:
            with Image.open(out / n) as im:
                self.assertEqual(im.size, (1920, 1080), n)
        side = json.loads((out / "uiframe.json").read_text(encoding="utf-8"))
        self.assertEqual(side["frames"], 6)
        self.assertEqual(side["size"], [1920, 1080])
        self.assertEqual(len(side["texts"]), 2)
        self.assertEqual(side["cut"]["frames"], 6)
        self.assertEqual(side["cut"]["id"], "t01")
        self.assertEqual([t["text"] for t in side["texts"]], ["圈一下，说一句", "不用写提示词"])
        self.assertTrue(side["check"]["ok"])
        # 只读检查（自动读 uiframe.json 里的几何）
        rc2, so2, se2 = run_cli(["--check", out])
        self.assertEqual(rc2, 0, so2 + se2)
        self.assertIn("版式全过", so2)

    # ---------------------------------------------------------------- 2
    def test_two_runs_are_byte_identical(self):
        desc = self.write_desc({**GOOD_DESC, "shot": {"start": 60, "end": 66, "total": 240}})
        a, b = self.dir / "a", self.dir / "b"
        self.assertEqual(run_cli([self.src, desc, "-o", a])[0], 0)
        self.assertEqual(run_cli([self.src, desc, "-o", b])[0], 0)
        na = sorted(p.name for p in a.iterdir())
        nb = sorted(p.name for p in b.iterdir())
        self.assertEqual(na, nb)
        self.assertEqual(len([n for n in na if n.endswith(".png")]), 6)
        for n in na:
            self.assertEqual(sha256(a / n), sha256(b / n), f"{n} 两次跑出来不一样")

    def test_check_accepts_short_shot_at_film_start(self):
        # 全片第 0 帧开始的短镜：开头几帧进度都被 MIN_BAR=6px 托底，首尾一样长不算「没随时间走」
        src = self.dir / "first_src"
        save_seq(src, [make_ui(i) for i in range(3)])
        desc = self.write_desc({"shot": {"start": 0, "end": 3, "total": 1005},
                                "zoom": [{"at": 0, "center": [960, 540], "scale": 1.0}]}, "first.json")
        out = self.dir / "first_out"
        rc, so, se = run_cli([src, desc, "-o", out, "--check"])
        self.assertEqual(rc, 0, so + se)
        self.assertIn("版式全过", so)
        side = json.loads((out / "uiframe.json").read_text(encoding="utf-8"))
        self.assertTrue(side["check"]["ok"])

    # ---------------------------------------------------------------- 3
    def test_zoom_first_last_framing_and_easing(self):
        src = self.dir / "blocks"
        save_seq(src, [make_blocks()] * 4)
        desc = self.write_desc({
            "zoom": [
                {"at": 0, "center": [960, 540], "scale": 1.0},
                {"at": 3, "box": [480, 240, 1440, 780]},     # 960×540 → 2 倍，中心 (960,510)
            ],
        }, "zoom.json")
        out = self.dir / "zoomout"
        rc, so, se = run_cli([src, desc, "-o", out])
        self.assertEqual(rc, 0, so + se)
        s = np.asarray(Image.open(src / "000000.png").convert("RGB"))
        f0 = np.asarray(Image.open(out / "000000.png").convert("RGB"))
        f3 = np.asarray(Image.open(out / "000003.png").convert("RGB"))
        # 首帧全幅：外框内、字带以上的像素和源帧逐像素相同（没被缩放/挪动）
        self.assertTrue(np.array_equal(f0[36:930, 36:1884], s[36:930, 36:1884]))
        # 尾帧 = box [480,240,1440,780]：out(x,y) ← src(480+x/2, 240+y/2)
        pairs = [((240, 360), (600, 420)), ((720, 120), (840, 300)),
                 ((1200, 360), (1080, 420)), ((1680, 840), (1320, 660))]
        for (ox, oy), (sx, sy) in pairs:
            self.assertTrue(np.allclose(f3[oy, ox].astype(int), s[sy, sx].astype(int), atol=2),
                            f"尾帧取景不对：out({ox},{oy})={f3[oy, ox]} 应≈源({sx},{sy})={s[sy, sx]}")
        # 尾帧的取景确实和首帧不同（同一输出点取到别的色块）
        self.assertFalse(np.allclose(f0[360, 300].astype(int), f3[360, 300].astype(int), atol=8))
        # 缓入缓出：0→8 帧 scale 1→2，t=.25 的 smoothstep=0.15625，scale=2^.15625≈1.114（不是线性 1.25）
        keys = [{"at": 0, "cx": 960.0, "cy": 540.0, "scale": 1.0, "ease": "smooth"},
                {"at": 8, "cx": 960.0, "cy": 540.0, "scale": 2.0, "ease": "smooth"}]
        self.assertAlmostEqual(uiframe.zoom_at(keys, 0)[2], 1.0)
        self.assertAlmostEqual(uiframe.zoom_at(keys, 8)[2], 2.0)
        s2 = uiframe.zoom_at(keys, 2)[2]
        self.assertAlmostEqual(s2, 2 ** 0.15625, places=9)
        self.assertLess(s2, 1.25)
        keys_lin = [dict(k, ease="linear") for k in keys]
        self.assertAlmostEqual(uiframe.zoom_at(keys_lin, 2)[2], 2 ** 0.25, places=9)   # 时间线性，scale 按对数插值

    # ---------------------------------------------------------------- 4
    def test_text_over_limit_and_font_size_error(self):
        with self.assertRaises(CtvError) as cm:
            uiframe.resolve_style({"title": "一二三四五六七八九十一二三四五六七"})   # 17 字
        self.assertIn("16", str(cm.exception))
        with self.assertRaises(CtvError):
            uiframe.resolve_style({"sub": "一二三四五六七八九十一二三四五六七"})
        with self.assertRaises(CtvError) as cm:
            uiframe.resolve_style({"title": "圈一下", "title_size": 50})
        self.assertIn("56", str(cm.exception))
        with self.assertRaises(CtvError) as cm:
            uiframe.resolve_style({"sub": "不用写", "sub_size": 30})
        self.assertIn("36", str(cm.exception))
        with self.assertRaises(CtvError):
            uiframe.resolve_style({"title": "第一行\n第二行"})
        # 走 CLI：超字数要直接报错、非 0 退出，而且不留半截成品
        out = self.dir / "bad"
        desc = self.write_desc({"title": "一二三四五六七八九十一二三四五六七"})
        rc, so, se = run_cli([self.src, desc, "-o", out])
        self.assertEqual(rc, 1)
        self.assertIn("16", se)
        self.assertFalse(out.exists())
        # 16 字整（含标点）可以过
        ok = uiframe.resolve_style({"title": "一二三四五六七八九十一二三四五六"})["title"]
        self.assertEqual(len(ok), 16)

    # ---------------------------------------------------------------- 5
    def test_zoom_validation_errors(self):
        st = uiframe.resolve_style({})
        for z, needle in [
            ([{"at": 0, "center": [960, 540], "scale": 0.8}], "scale"),
            ([{"at": 0, "box": [-10, 0, 960, 540]}], "超出源帧"),
            ([{"at": 3, "center": [960, 540], "scale": 1.1}, {"at": 2, "center": [960, 540], "scale": 1.2}], "大于前一关键帧"),
            ([{"at": 9, "center": [960, 540], "scale": 1.1}], "at"),
            ([{"at": 0}], "缺取景"),
        ]:
            with self.assertRaises(CtvError, msg=str(z)) as cm:
                uiframe.resolve_zoom({"zoom": z}, 5, 1920, 1080, st)
            self.assertIn(needle, str(cm.exception))

    # ---------------------------------------------------------------- 6
    def test_cut_warning_and_center_suggestions(self):
        src = self.dir / "cuttxt"
        base = make_plain_ui()
        d = ImageDraw.Draw(base)
        # 假「一行文字」：36 根 8px 宽竖笔（x 200–920），源帧 y 878–906。
        # zoom=1.2、cy=540：view y = (src_y−90)*1.2 → 946–979，正好被 y=958 的字带上沿拦腰切到。
        for k in range(36):
            d.rectangle([200 + k * 20, 878, 207 + k * 20, 906], fill=(24, 24, 28))
        save_seq(src, [base] * 4)
        desc = self.write_desc({"zoom": [{"at": 0, "center": [960, 540], "scale": 1.2}]}, "cut.json")
        out = self.dir / "cutout"
        rc, so, se = run_cli([src, desc, "-o", out, "--check"])
        self.assertEqual(rc, 0, so + se)                        # 警告不拦出帧
        self.assertIn("WARN", so)
        self.assertIn("字幕带上沿", so)
        self.assertIn("拦腰切到", so)
        # 检测到 y≈944–981（高斯模糊把上下沿各晕开 ~2px）；放低 ceil((981+4−958)/1.2)=23 源像素
        self.assertIn("放低 23 源像素", so)
        self.assertIn("cy 540 → 563", so)
        self.assertIn("抬高 15 源像素", so)                      # ceil((958+4−944)/1.2)=15
        self.assertIn("cy 540 → 525", so)
        self.assertIn("scale 从 1.20 降到 ≤ 1.12", so)
        side = json.loads((out / "uiframe.json").read_text(encoding="utf-8"))
        self.assertTrue(any("字幕带上沿" in w for w in side["warnings"]))
        # --strict：WARN 也算失败
        rc2, so2, _ = run_cli([src, desc, "-o", self.dir / "cutout2", "--strict"])
        self.assertEqual(rc2, 1)
        self.assertIn("--strict", so2)
        self.assertFalse((self.dir / "cutout2").exists())
        # 把这一行往上挪到字带之上（源 y 800–834 → view 852–893），就不该再报
        clean = make_plain_ui()
        dc = ImageDraw.Draw(clean)
        for k in range(36):
            dc.rectangle([200 + k * 20, 800, 207 + k * 20, 834], fill=(24, 24, 28))
        src2 = self.dir / "cleantxt"
        save_seq(src2, [clean] * 4)
        rc3, so3, se3 = run_cli([src2, desc, "-o", self.dir / "cleanout", "--strict"])
        self.assertEqual(rc3, 0, so3 + se3)
        self.assertNotIn("字幕带上沿", so3)

    def test_cut_warning_on_real_chinese_glyphs(self):
        try:
            fonts = uiframe.find_fonts()
        except CtvError:
            self.skipTest("本机没有中文字体")
        from PIL import ImageFont
        f = ImageFont.truetype(fonts["path"], 36, index=fonts["sub_index"])
        base = make_plain_ui()
        d = ImageDraw.Draw(base)
        d.text((160, 862), "把这一行界面文字拦腰切在字幕带上沿", font=f, fill=(22, 22, 26))
        src = self.dir / "cjk"
        save_seq(src, [base] * 4)
        desc = self.write_desc({"zoom": [{"at": 0, "center": [960, 540], "scale": 1.2}]}, "cjk.json")
        rc, so, se = run_cli([src, desc, "-o", self.dir / "cjkout"])
        self.assertEqual(rc, 0, so + se)
        self.assertIn("字幕带上沿", so)
        self.assertIn("放低", so)

    # ---------------------------------------------------------------- 7
    def test_default_text_layout_follows_form_lock(self):
        st = uiframe.resolve_style({"title": "哪里不对，圈一下说一句"})
        self.assertEqual(st["title_size"], 58)
        self.assertEqual(st["sub_size"], 38)
        fonts = uiframe.find_fonts()
        lay = uiframe.layout_text(st, fonts)
        tr = lay["title_rect"]
        self.assertEqual(tr[0], 64)                       # 左轨 x=64
        self.assertGreaterEqual(tr[1], st["band_top"] + 1)
        self.assertLessEqual(tr[2], 1240)                 # 安全框 x≤1240
        self.assertLessEqual(tr[3], st["progress"]["y"] - st["progress"]["h"] // 2 - 1)
        st2 = uiframe.resolve_style({"title": "圈一下，说一句", "sub": "不用写提示词"})
        lay2 = uiframe.layout_text(st2, fonts)
        ys = {item["y"] for item in lay2["draw"]}
        self.assertEqual(len(ys), 1)                                       # 同基线
        self.assertLess(lay2["title_rect"][2], lay2["sub_rect"][0])        # 主句在左、副句在右
        self.assertGreater(lay2["title_rect"][0], 0)
        # 主副句同行超安全框要报错
        with self.assertRaises(CtvError) as cm:
            uiframe.layout_text(uiframe.resolve_style({
                "title": "一二三四五六七八九十一二三四五六",
                "sub": "一二三四五六七八九十一二三四五六"}), fonts)
        self.assertIn("放不下", str(cm.exception))


class UiframeCheckTest(unittest.TestCase):
    """先渲染一套好帧，再逐项故意做坏，--check 必须判不过并说出第一处。"""

    @classmethod
    def setUpClass(cls):
        cls._ctmp = tempfile.TemporaryDirectory()
        cls.cdir = Path(cls._ctmp.name)
        src = cls.cdir / "src"
        save_seq(src, [make_ui(i) for i in range(5)])
        cls.desc = cls.cdir / "desc.json"
        cls.desc.write_text(json.dumps({**GOOD_DESC, "shot": {"start": 60, "end": 65, "total": 240}},
                                       ensure_ascii=False), encoding="utf-8")
        cls.good = cls.cdir / "good"
        rc, so, se = run_cli([src, cls.desc, "-o", cls.good, "--check"])
        if rc != 0:
            raise AssertionError(f"好帧都没过检查：{so}\n{se}")

    @classmethod
    def tearDownClass(cls):
        cls._ctmp.cleanup()

    def broken_copy(self, name: str) -> Path:
        d = Path(tempfile.mkdtemp(dir=self._ctmp.name)) / name
        shutil.copytree(self.good, d)
        return d

    def check(self, d: Path, *extra):
        return run_cli(["--check", d, *extra])

    def test_good_passes_and_json_report(self):
        rep = Path(self._ctmp.name) / "report.json"
        rc, so, se = self.check(self.good, "--json", rep)
        self.assertEqual(rc, 0, so + se)
        self.assertIn("版式全过", so)
        r = json.loads(rep.read_text(encoding="utf-8"))
        self.assertTrue(r["ok"])
        self.assertEqual(r["frames"], 5)
        self.assertEqual(r["failures"], [])

    def test_fails_on_outer_corner_points(self):
        d = self.broken_copy("corner")
        mutate_frame(d, 0, lambda a: a.__setitem__((BORDER // 2, BORDER // 2), (255, 255, 255)))  # 台子外角点
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("圆角外点", so)
        self.assertIn("第 0 帧", so)
        d2 = self.broken_copy("corner2")
        mutate_frame(d2, 1, lambda a: a.__setitem__((BORDER + 1, BORDER + 1), (255, 255, 255)))    # 圆角切点
        rc2, so2, _ = self.check(d2)
        self.assertEqual(rc2, 1)
        self.assertIn("圆角内侧切点", so2)
        self.assertIn("第 1 帧", so2)

    def test_fails_on_short_or_missing_early_progress(self):
        d = self.broken_copy("prog0")
        mutate_frame(d, 0, lambda a: a.__setitem__((slice(PY - 8, PY + 8), slice(40, 600)), BG))   # 抹掉第 0 帧的蓝线
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("进度线", so)
        self.assertIn("第 0 帧", so)

    def test_fails_on_non_monotonic_progress(self):
        d = self.broken_copy("progmono")
        # 第 2 帧预计长 479px；把 x0+200 之后涂回轨道色 → 只剩 200px，比上一帧 471px 还短
        mutate_frame(d, 2, lambda a: a.__setitem__((slice(PY - 2, PY + 2), slice(48 + 200, 1872)), TRACK))
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("进度", so)
        self.assertIn("第 2 帧", so)
        self.assertTrue("只增不减" in so or "应为" in so)

    def test_fails_on_wrong_progress_geometry(self):
        d = self.broken_copy("progy")
        mutate_frame(d, 1, lambda a: a.__setitem__((slice(PY - 2, PY + 2), slice(48, 1872)), TRACK))  # 整条蓝线没了
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("进度线", so)

    def test_fails_on_moved_band(self):
        d = self.broken_copy("band")
        mutate_frame(d, 1, lambda a: a.__setitem__((slice(900, BT + 1), slice(0, W)), BG))   # 字带上沿被挪到 900
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("字带", so)
        self.assertIn("第 1 帧", so)

    def test_fails_on_missing_subtitle(self):
        d = self.broken_copy("notxt")
        mutate_frame(d, 0, lambda a: a.__setitem__((slice(BT + 2, PY - 4), slice(0, W)), BG))
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("字幕", so)

    def test_fails_on_pure_black_and_pure_white_content(self):
        d = self.broken_copy("black")
        mutate_frame(d, 0, lambda a: a.__setitem__((slice(BORDER, BT), slice(BORDER, W - BORDER)), (0, 0, 0)))
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("内容区", so)
        self.assertIn("第 0 帧", so)
        d2 = self.broken_copy("white")
        mutate_frame(d2, 1, lambda a: a.__setitem__((slice(BORDER, BT), slice(BORDER, W - BORDER)), (255, 255, 255)))
        rc2, so2, _ = self.check(d2)
        self.assertEqual(rc2, 1)
        self.assertIn("内容区", so2)

    def test_fails_on_wrong_size(self):
        d = self.broken_copy("size")
        p = d / "000003.png"
        Image.open(p).convert("RGB").resize((1280, 720)).save(p)
        rc, so, _ = self.check(d)
        self.assertEqual(rc, 1)
        self.assertIn("尺寸", so)


if __name__ == "__main__":
    unittest.main()
