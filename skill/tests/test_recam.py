"""recam.py / depth.py 单测：不下载模型，用合成深度（近处方块 + 远平面）。"""
import contextlib
import io
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

import cv2 as cv
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import depth as depthmod  # noqa: E402
import recam  # noqa: E402

W, H = 320, 180
BLOCK = (105, 55, 145, 95)  # 近处方块 (x0, y0, x1, y1)，在画面中间偏左
BG_D = 1.0  # 远平面相对逆深度（小 = 远）
BLOCK_D = 4.0  # 近处方块相对逆深度（大 = 近）


def make_case():
    """远平面 + 近处方块：彩色原图（便于看位移）和 16 位深度 PNG（depth.py 约定）。"""
    img = np.zeros((H, W, 3), dtype=np.uint8)
    img[:, :] = (200, 200, 200)
    # 背景加竖条纹，方块加横条纹
    for x in range(0, W, 20):
        img[:, x : x + 4] = (120, 150, 200)
    x0, y0, x1, y1 = BLOCK
    img[y0:y1, x0:x1] = (230, 60, 50)
    for y in range(y0, y1, 8):
        img[y : y + 2, x0:x1] = (250, 200, 60)
    d = np.full((H, W), BG_D, dtype=np.float32)
    d[y0:y1, x0:x1] = BLOCK_D
    q = recam.encode_depth(d)
    return img, q, d


def block_mask(shape=(H, W)):
    m = np.zeros(shape, dtype=bool)
    x0, y0, x1, y1 = BLOCK
    m[y0:y1, x0:x1] = True
    return m


def red_mask(rgb):
    a = rgb.astype(np.int16)
    return (a[..., 0] > 190) & (a[..., 1] < 110) & (a[..., 2] < 100)


class RecamSyntheticTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        cls.rgb, cls.q, cls.d = make_case()
        cls.img_path = cls.dir / "src.png"
        cls.depth_path = cls.dir / "depth16.png"
        cv.imwrite(str(cls.img_path), cv.cvtColor(cls.rgb, cv.COLOR_RGB2BGR))
        cv.imwrite(str(cls.depth_path), cls.q)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_case(self, name, camera, **kw):
        out = self.dir / name
        rep = recam.run_recam(self.img_path, self.depth_path, camera, out, **kw)
        return out, rep

    def test_identity_matches_original(self):
        out, rep = self.run_case("id", {"right": 0, "up": 0, "back": 1})
        self.assertEqual(rep["hole_fraction"], 0.0)
        reproj = cv.cvtColor(cv.imread(str(out / "reproj.png")), cv.COLOR_BGR2RGB)
        self.assertEqual(reproj.shape, self.rgb.shape)
        diff = np.abs(reproj.astype(np.int16) - self.rgb.astype(np.int16))
        self.assertLessEqual(float(diff.mean()), 0.5)
        self.assertEqual(int(diff.max()), 0)
        mask = cv.imread(str(out / "mask.png"), cv.IMREAD_GRAYSCALE)
        self.assertEqual(int(mask.max()), 0)
        self.assertTrue((out / "white.png").is_file())
        self.assertTrue((out / "prompt.txt").is_file())
        # report 里的主体代理在原机位不动
        self.assertEqual(rep["subject"]["delta"]["dx_px"], 0.0)
        self.assertEqual(rep["subject"]["delta"]["width_ratio"], 1.0)

    def test_right_positive_moves_foreground_left_against_background(self):
        # pivot 放在方块中心，机位绕它向右：方块留在画面中间，背景整体向右移 → 方块相对背景向左
        x0, y0, x1, y1 = BLOCK
        pu = (x0 + x1) / 2 / W
        pv = (y0 + y1) / 2 / H
        base_out, base_rep = self.run_case("bg_base", {"right": 0, "up": 0, "back": 1, "pivot": [0.2, 0.5]})
        base_rgb = cv.cvtColor(cv.imread(str(base_out / "reproj.png")), cv.COLOR_BGR2RGB)
        base_bg_x = float(np.nonzero(base_rgb[100, :, 0] == 120)[0].mean())  # 背景竖条纹位置（避开方块行）
        # 用 pivot=方块中心，比较方块与背景条纹的相对位移
        out, rep = self.run_case(
            "right25", {"right": 25, "up": 0, "back": 1, "pivot": [pu, pv]}
        )
        rgb = cv.cvtColor(cv.imread(str(out / "reproj.png")), cv.COLOR_BGR2RGB)
        # 方块中心（红块）和背景条纹中心（第 170 行以下，方块之外）
        bm = red_mask(rgb)
        self.assertGreater(int(bm.sum()), 200)
        ys, xs = np.nonzero(bm)
        fg_cx = float(xs.mean())
        bg_row = rgb[H // 2 + 5, :, :]
        bg_cols = np.nonzero((bg_row[:, 0] == 120) & (bg_row[:, 1] == 150))[0]
        self.assertGreater(bg_cols.size, 0, "背景条纹重投影后应可见")
        bg_cx = float(bg_cols.mean())
        # 原图里方块中心在 165，背景条纹中心在 160 附近；右绕后背景应相对方块向右移（方块 x 更小）
        orig_fg_cx = (x0 + x1) / 2
        # 方块相对于背景向左：fg_cx - bg_cx 比原来小
        orig_bg_cols = np.nonzero((self.rgb[H // 2 + 5, :, 0] == 120) & (self.rgb[H // 2 + 5, :, 1] == 150))[0]
        orig_delta = orig_fg_cx - float(orig_bg_cols.mean())
        new_delta = fg_cx - bg_cx
        self.assertLess(new_delta, orig_delta - 5.0, f"方块相对背景应向左移：原 {orig_delta:.1f} → 新 {new_delta:.1f}")
        self.assertGreater(rep["hole_fraction"], 0.0)

    def test_back_bigger_shrinks_block(self):
        x0, y0, x1, y1 = BLOCK
        pu = (x0 + x1) / 2 / W
        pv = (y0 + y1) / 2 / H
        out1, rep1 = self.run_case("b1", {"right": 0, "up": 0, "back": 1.0, "pivot": [pu, pv]})
        out2, rep2 = self.run_case("b15", {"right": 0, "up": 0, "back": 1.5, "pivot": [pu, pv]})
        rgb1 = cv.cvtColor(cv.imread(str(out1 / "reproj.png")), cv.COLOR_BGR2RGB)
        rgb2 = cv.cvtColor(cv.imread(str(out2 / "reproj.png")), cv.COLOR_BGR2RGB)
        area1 = int(red_mask(rgb1).sum())
        area2 = int(red_mask(rgb2).sum())
        self.assertGreater(area1, 0)
        self.assertGreater(area2, 0)
        self.assertLess(area2, area1 * 0.7, f"back=1.5 方块应变小：area {area1} → {area2}")
        self.assertLess(rep2["subject"]["delta"]["width_ratio"], rep1["subject"]["delta"]["width_ratio"] - 0.1)
        self.assertLess(rep2["subject"]["delta"]["area_ratio"], 0.6)

    def test_mask_white_only_on_holes_and_reproj_black_there(self):
        out, rep = self.run_case("maskcheck", {"right": 28, "up": 0, "back": 1.3})
        rgb = cv.cvtColor(cv.imread(str(out / "reproj.png")), cv.COLOR_BGR2RGB)
        mask = cv.imread(str(out / "mask.png"), cv.IMREAD_GRAYSCALE)
        hole = mask > 0
        self.assertEqual(set(np.unique(mask).tolist()), {0, 255})
        self.assertGreater(int(hole.sum()), 0)
        # 白处重投影全黑
        self.assertTrue((rgb[hole] == 0).all())
        # 黑处重投影不要求全非黑（源画面中心可能是黑的），但至少不能是整图全白
        self.assertLess(float(hole.mean()), 0.95)
        self.assertAlmostEqual(rep["hole_fraction"], float(hole.mean()), places=5)
        # white.png 在破洞处是背景浅灰（239）
        white = cv.imread(str(out / "white.png"), cv.IMREAD_GRAYSCALE)
        self.assertGreater(int(white[hole].min()), 230)

    def test_pivot_changes_rotation_center(self):
        # 同一个 right=20，pivot 放方块（左）和放背景（右），结果不同；pivot 那点的深度参与转轴
        x0, y0, x1, y1 = BLOCK
        out_a, rep_a = self.run_case(
            "pv_a", {"right": 20, "up": 0, "back": 1, "pivot": [(x0 + x1) / 2 / W, (y0 + y1) / 2 / H]}
        )
        out_b, rep_b = self.run_case("pv_b", {"right": 20, "up": 0, "back": 1, "pivot": [0.85, 0.70]})
        ra = cv.cvtColor(cv.imread(str(out_a / "reproj.png")), cv.COLOR_BGR2RGB)
        rb = cv.cvtColor(cv.imread(str(out_b / "reproj.png")), cv.COLOR_BGR2RGB)
        self.assertNotEqual(rep_a["parameters"]["pivot_pixel"], rep_b["parameters"]["pivot_pixel"])
        self.assertNotEqual(rep_a["camera_pose"]["C"], rep_b["camera_pose"]["C"])
        self.assertGreater(float(np.abs(ra.astype(np.int16) - rb.astype(np.int16)).mean()), 2.0)
        # pivot 点的 3D 在深度不同的两点上：方块上的 pivot 比背景上的 pivot 近
        self.assertLess(
            rep_a["parameters"]["pivot_xyz"][2], rep_b["parameters"]["pivot_xyz"][2]
        )
        # pivot 投影到新画面中心（绕点转）
        self.assertAlmostEqual(
            rep_a["subject"]["new"]["center_uv"][0], rep_a["subject"]["new"]["cx"] / W, places=3
        )
        self.assertAlmostEqual(rep_a["subject"]["new"]["center_uv"][0], 0.5, delta=0.03)
        self.assertAlmostEqual(rep_a["subject"]["new"]["center_uv"][1], 0.5, delta=0.03)

    def test_out_of_range_and_bad_params_raise(self):
        bad = [
            {"right": 91, "up": 0, "back": 1},
            {"right": -91, "up": 0, "back": 1},
            {"right": 0, "up": 61, "back": 1},
            {"right": 0, "up": -61, "back": 1},
            {"right": 0, "up": 0, "back": 0.2},
            {"right": 0, "up": 0, "back": 3.1},
            {"right": 0, "up": 0, "back": 1, "pivot": [1.2, 0.5]},
            {"right": 0, "up": 0, "back": 1, "pivot": [0.5, -0.1]},
            {"right": 0, "up": 0, "back": 1, "pivot": [0.5]},
            {"right": "25", "up": 0, "back": 1},
            {"right": 0, "up": 0, "back": 1, "zoom": 2},
            "not json",
        ]
        for cam in bad:
            with self.subTest(cam=cam):
                with self.assertRaises(recam.RecamError):
                    recam.parse_camera(cam)
                with self.assertRaises(recam.RecamError):
                    recam.run_recam(self.img_path, self.depth_path, cam, self.dir / "bad")
        # 边界值本身合法
        ok = recam.parse_camera({"right": 90, "up": -60, "back": 0.3, "pivot": [0, 1]})
        self.assertEqual(ok["right"], 90.0)
        self.assertEqual(ok["back"], 0.3)
        # 深度图尺寸不匹配报错
        small = self.dir / "small_depth.png"
        cv.imwrite(str(small), self.q[:10, :10])
        with self.assertRaises(recam.RecamError):
            recam.run_recam(self.img_path, small, {"right": 0, "up": 0, "back": 1}, self.dir / "bad")
        # 8 位深度图（不是 depth.py 的 16 位）报错
        d8 = self.dir / "depth8.png"
        cv.imwrite(str(d8), (self.q >> 8).astype(np.uint8))
        with self.assertRaises(recam.RecamError):
            recam.run_recam(self.img_path, d8, {"right": 0, "up": 0, "back": 1}, self.dir / "bad")

    def test_prompt_clauses(self):
        out, rep = self.run_case(
            "pt",
            {"right": 25, "up": 0, "back": 1},
            scene="一个女孩坐在沙地上",
            style="粗黑墨线平涂",
        )
        p = (out / "prompt.txt").read_text(encoding="utf-8")
        self.assertIn("机位向右绕了约 25 度", p)
        self.assertIn("场景内容：一个女孩坐在沙地上", p)
        self.assertIn("画风：粗黑墨线平涂", p)
        self.assertIn("图1", p)
        self.assertIn("图2", p)
        self.assertIn("16:9", p)
        # 没给 scene/style 就省掉那两句
        out2, _ = self.run_case("pt2", {"right": 0, "up": -15, "back": 1})
        p2 = (out2 / "prompt.txt").read_text(encoding="utf-8")
        self.assertNotIn("场景内容：", p2)
        self.assertNotIn("画风：", p2)
        self.assertIn("降低、向上仰拍约 15 度", p2)
        out3, _ = self.run_case("pt3", {"right": 0, "up": 0, "back": 1.5})
        p3 = (out3 / "prompt.txt").read_text(encoding="utf-8")
        self.assertIn("后退到 1.5 倍距离", p3)
        out4, _ = self.run_case("pt4", {"right": 0, "up": 0, "back": 0.7})
        p4 = (out4 / "prompt.txt").read_text(encoding="utf-8")
        self.assertIn("推近到 0.7 倍距离", p4)

    def test_cli_exit_codes(self):
        out = self.dir / "cli"
        with contextlib.redirect_stdout(io.StringIO()):
            rc = recam.main(
                [
                    "--image", str(self.img_path),
                    "--depth", str(self.depth_path),
                    "--camera", '{"right":10,"up":0,"back":1}',
                    "--out-dir", str(out),
                ]
            )
        self.assertEqual(rc, 0)
        self.assertTrue((out / "reproj.png").is_file())
        rep = json.loads((out / "report.json").read_text(encoding="utf-8"))
        self.assertAlmostEqual(rep["hole_fraction"], rep["hole_fraction"], places=6)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rc_bad = recam.main(
                [
                    "--image", str(self.img_path),
                    "--depth", str(self.depth_path),
                    "--camera", '{"right":999}',
                    "--out-dir", str(self.dir / "cli_bad"),
                ]
            )
        self.assertEqual(rc_bad, 1)
        self.assertFalse((self.dir / "cli_bad").exists())


class DepthConventionTest(unittest.TestCase):
    def test_encode_decode_roundtrip_and_near_bright(self):
        raw = np.array([0.0, 0.5, 1.0, 4.0, 8.0], dtype=np.float32)
        q = depthmod.encode_depth(raw)
        self.assertEqual(q.dtype, np.uint16)
        # 近处（原始值大）亮：单调增
        self.assertTrue(np.all(np.diff(q.astype(np.int64)) > 0))
        self.assertEqual(int(q[0]), 0)
        # 符合文档公式：v = d/(d+k)
        expect = np.clip(np.rint((raw / (raw + 1.0)) * 65535), 0, 65535).astype(np.uint16)
        self.assertTrue(np.array_equal(q, expect))
        back = depthmod.decode_depth(q)
        self.assertTrue(np.allclose(back, raw, atol=0.01))
        # negative raw clipped to 0
        qn = depthmod.encode_depth(np.array([-1.0, -0.01], dtype=np.float32))
        self.assertTrue(np.all(qn == 0))

    def test_model_input_size_matches_processor(self):
        # 1920x1080 → 短边 518，长边 924（见试验 meta）
        self.assertEqual(depthmod.model_input_size(1920, 1080), (924, 518))
        self.assertEqual(depthmod.model_input_size(1080, 1920), (518, 924))
        nw, nh = depthmod.model_input_size(1280, 720)
        self.assertEqual(nh, 518)
        self.assertEqual(nw % 14, 0)


if __name__ == "__main__":
    unittest.main()
