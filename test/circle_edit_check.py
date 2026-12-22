# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""circle_edit.py 的单测：合成画面，不调模型。由 test/circle-edit.test.js 带起来；单跑：uv run --script test/circle_edit_check.py"""
import contextlib
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cv2 as cv
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skill/scripts"))
import circle_edit as ce  # noqa: E402
from _media import FFMPEG, CtvError, decode, probe, ratio, vstream  # noqa: E402

W, H, N = 640, 360, 16
LAMP = (300, 170, 40)          # 圆灯：中心和半径（世界坐标）


def world(w=W + 200, h=H + 200):
    """有纹理的一大张底，上面一盏灰灯。镜头在它上面慢慢移。"""
    rng = np.random.default_rng(3)
    img = 120 + 40 * cv.resize(rng.normal(size=(h // 6, w // 6)).astype(np.float32), (w, h), interpolation=cv.INTER_CUBIC)
    img = np.dstack([img, img * .9, img * .8])
    x, y, r = LAMP
    cv.circle(img, (x, y), r, (120, 120, 130), -1)
    cv.circle(img, (x, y), r, (40, 40, 40), 3)
    return np.clip(img, 0, 255).astype(np.uint8)


def shot(n=N, own=0):
    """n 帧：每帧右移 2 下移 1；own 是灯自己每帧多动的像素。"""
    base, out = world(), []
    x, y, r = LAMP
    for t in range(n):
        img = base
        if own:
            img = cv.circle(base.copy(), (x, y), r + 3, (110, 100, 90), -1)
            c = x + own * t
            cv.circle(img, (c, y), r, (120, 120, 130), -1)
            cv.circle(img, (c, y), r, (40, 40, 40), 3)
            for k in range(-24, 25, 12):
                cv.line(img, (c + k, y - 18), (c + k + 6, y + 18), (200, 190, 60), 2)
        out.append(img[t:t + H, 2 * t:2 * t + W])
    return np.stack(out)


def save(path, frames, tone=False, pix="yuv420p"):
    h, w = frames.shape[1:3]
    cmd = [FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", "24", "-i", "-"]
    if tone:
        cmd += ["-f", "lavfi", "-i", "sine=440:r=48000", "-shortest", "-c:a", "aac"]
    subprocess.run([*cmd, "-c:v", "libx264", "-crf", "8", "-pix_fmt", pix, str(path)], input=np.ascontiguousarray(frames).tobytes(), check=True)
    return path


def ring(cx, cy, r, n=40):
    a = np.linspace(0, 2 * np.pi, n)
    return np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], 1)


def spec(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)


class Circle(unittest.TestCase):
    def setUp(self):
        opened = mock.patch.object(ce, "OPEN", True)  # 这一版默认关着；算法照样测，免得关着关着坏了
        opened.start()
        self.addCleanup(opened.stop)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def run_(self, *a):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = ce.main([str(x) for x in a])
        return code, out.getvalue() + err.getvalue()

    def plan(self, src, poly=None, *more, n=N, out="w"):
        return self.run_("plan", "--src", src, "--start", 0, "--end", n - 1, "--key", 0, "--polygon", spec(ring(*LAMP[:2], 62) if poly is None else poly),
                         "--say", "make the lamp warm", "-o", self.dir / out, *more)

    def edit(self, how="warm", out="w"):
        """假装是图片模型：按 crop.png 的坐标把灯改掉。"""
        plan = json.loads((self.dir / out / "plan.json").read_text())
        x, y, w, h = plan["crop"]
        img = ce.read_rgb(self.dir / out / "crop.png").astype(np.float32)
        k = img.shape[1] / w
        c = int((LAMP[0] - x) * k), int((LAMP[1] - y) * k)
        m = cv.circle(np.zeros(img.shape[:2], np.float32), c, int((LAMP[2] - 3) * k), 1, -1)[..., None]
        if how == "warm":
            img += m * np.float32([90, 50, -40])
        elif how == "wide":                                    # 改到圈外去了
            img += cv.circle(np.zeros(img.shape[:2], np.float32), c, int(80 * k), 1, -1)[..., None] * np.float32([70, 40, -30])
        elif how == "hue":                                     # 只换颜色，明暗一点没变
            img += m * np.float32([60, -20, -54.4])
        elif how == "redraw":
            img = np.random.default_rng(1).normal(128, 60, img.shape)
        path = self.dir / f"{how}.png"
        ce.write_rgb(path, img)
        return path

    def test_change_follows_the_shot_and_the_rest_is_untouched(self):
        src = save(self.dir / "src.mp4", shot())
        code, said = self.plan(src)
        self.assertEqual(code, 0, said)
        job = json.loads((self.dir / "w/job.json").read_text())["w"]
        self.assertEqual((job["kind"], Path(job["refs"][0]).name), ("img.ref", "crop.png"))
        out = self.dir / "new.mkv"
        code, said = self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", out)
        self.assertEqual(code, 0, said)
        old, new = ce.Clip(src, 0, N), ce.Clip(out, 0, N)       # 帧数不对这里就会报错
        self.assertEqual(len(list(decode(out))), N)
        for t in range(N):
            x, y = LAMP[0] - 2 * t, LAMP[1] - t
            gain = (new.rgb(t) - old.rgb(t))[y - 15:y + 15, x - 15:x + 15].mean((0, 1))
            self.assertGreater(gain[0], 60, f"第 {t} 帧没改到")
            self.assertLess(gain[2], -20, f"第 {t} 帧没改到")
            Y0, U0, V0 = old.planes(old.raw[t])
            Y1, U1, V1 = new.planes(new.raw[t])
            far = ce.fill(ring(x, y, 68), W, H) == 0            # 圈是 62，跟踪允许差几像素
            self.assertTrue((Y0[far] == Y1[far]).all(), f"第 {t} 帧圈外动了")
            self.assertTrue((U0[far[::2, ::2]] == U1[far[::2, ::2]]).all() and (V0[far[::2, ::2]] == V1[far[::2, ::2]]).all())

    def test_a_thing_moving_by_itself_is_turned_down(self):
        src = save(self.dir / "src.mp4", shot(own=5))
        code, said = self.plan(src, ring(LAMP[0], LAMP[1], 62))
        if code == 0:                                          # 圈里只有一部分在动时 plan 只提醒，apply 拦
            code, said = self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", self.dir / "new.mkv")
        self.assertEqual(code, 3, said)
        self.assertIn("整镜重拍", said)

    def test_small_circle_is_caught_and_grow_fixes_it(self):
        src = save(self.dir / "src.mp4", shot())
        self.assertEqual(self.plan(src, ring(*LAMP[:2], 62))[0], 0)
        edited = self.edit("wide")
        code, said = self.run_("apply", self.dir / "w", "--edited", edited, "-o", self.dir / "a.mkv")
        self.assertEqual(code, 3, said)
        grow = re.search(r"--grow ([\d.]+)", said)[1]           # 照它说的倍数再跑一次就该好
        code, said = self.run_("apply", self.dir / "w", "--edited", edited, "--grow", grow, "-o", self.dir / "b.mkv")
        self.assertEqual(code, 0, said)
        self.assertEqual(self.plan(src, ring(*LAMP[:2], 6))[0], 3)

    def test_a_taken_name_is_left_alone_and_a_refusal_leaves_no_file(self):
        """同一镜改第二次：名字撞上旧素材或原片就停，一个字节都不碰；没通过的不留文件，照提示重跑还能用原来的名字。"""
        src = save(self.dir / "src.mkv", shot())
        self.assertEqual(self.plan(src)[0], 0)
        good, wide = self.edit(), self.edit("wide")
        first, again = self.dir / "shots/s1_v2.mkv", self.dir / "shots/s1_v3.mkv"
        self.assertEqual(self.run_("apply", self.dir / "w", "--edited", good, "-o", first)[0], 0)
        for path in (first, src):
            for edited in (good, wide):                         # 能用的、会被拒的，都不许碰
                was = path.read_bytes()
                try:
                    code, said = self.run_("apply", self.dir / "w", "--edited", edited, "-o", path)
                except CtvError as e:
                    code, said = 1, str(e)
                self.assertTrue(path.read_bytes() == was, f"{path.name} 被换掉了")
                self.assertEqual(code, 1, said)
                self.assertIn("已经在了", said)
        code, said = self.run_("apply", self.dir / "w", "--edited", wide, "-o", again)
        self.assertEqual(code, 3, said)
        self.assertEqual([f.name for f in again.parent.iterdir()], [first.name])
        code, said = self.run_("apply", self.dir / "w", "--edited", wide, "--grow", re.search(r"--grow ([\d.]+)", said)[1], "-o", again)
        self.assertEqual(code, 0, said)
        self.assertTrue(again.exists())

    def test_check_says_when_nothing_in_the_circle_changed(self):
        """拿错剪辑表合成，圈里还是原来的样子：要说没改上。只换颜色、明暗没变的也得认得出是改了。"""
        src, new, tl = save(self.dir / "v1.mp4", shot()), self.dir / "new.mkv", self.dir / "timeline.json"
        self.assertEqual(self.plan(src)[0], 0)
        self.assertEqual(self.run_("apply", self.dir / "w", "--edited", self.edit("hue"), "-o", new)[0], 0)
        tl.write_text(json.dumps({"shots": [{"id": "a", "start": 0, "end": N}]}))
        film = np.stack([ce.Clip(new, 0, N).rgb(t).astype(np.uint8) for t in range(N)])
        for path, want in ((save(self.dir / "v2.mp4", film), 0), (src, 1), (save(self.dir / "same.mp4", shot(), pix="yuv444p"), 1)):
            with self.subTest(path.name):
                code, said = self.run_("check", self.dir / "w", "--old", src, "--new", path, "--timeline", tl, "--shots", "a")
                self.assertEqual(code, want, said)
                self.assertEqual("圈里没有变" in said, want == 1, said)

    def test_new_footage_keeps_the_rate_of_the_cut(self):
        """手机、录屏的素材：标称 60 帧，平均正好 24。新素材要按 24 写，不然合成时取不到帧。"""
        src = self.dir / "src.mp4"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(save(self.dir / "even.mp4", shot())), "-vf", "settb=1/60,setpts=floor(N*2.5)", "-fps_mode", "passthrough",
                        "-enc_time_base", "1:60", "-video_track_timescale", "60", "-c:v", "libx264", "-crf", "8", "-bf", "0", str(src)], check=True)
        vs = vstream(probe(src))
        self.assertEqual(vs["r_frame_rate"], "60/1")
        self.assertLess(abs(ratio(vs["avg_frame_rate"]) - 24), .5)
        cut = self.dir / "cut_v1.json"
        cut.write_text(json.dumps({"fps": ratio(vs["avg_frame_rate"]), "size": [W, H], "shots": [{"id": "a", "src": "src.mp4", "frames": N}]}))
        code, said = self.run_("plan", "--cut", cut, "--shot", "a", "--polygon", spec(ring(*LAMP[:2], 62)), "--say", "x", "-o", self.dir / "w")
        self.assertEqual(code, 0, said)
        code, said = self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", self.dir / "new.mkv")
        self.assertEqual(code, 0, said)
        self.assertLess(abs(ratio(vstream(probe(self.dir / "new.mkv"))["r_frame_rate"]) - ratio(vs["avg_frame_rate"])), .02)

    def test_only_a_new_colour_on_the_same_pattern_goes_through(self):
        """条纹灯整块换颜色能过；换花纹、加东西、擦掉都要拦，并给出能直接对他说的原因。"""
        base = world()
        x, y, r = LAMP
        X, Y = np.meshgrid(np.arange(base.shape[1]), np.arange(base.shape[0]))
        disc = ((X - x) ** 2 + (Y - y) ** 2 < (r - 3) ** 2)[..., None]
        stripes = lambda on, a, b: np.where(on[..., None], np.float32(a), np.float32(b))  # noqa: E731
        old = np.where(disc, stripes((X - x) // 10 % 2 == 0, [220, 180, 60], [235, 230, 215]), base).astype(np.uint8)
        src = save(self.dir / "src.mp4", np.stack([old[t:t + H, 2 * t:2 * t + W] for t in range(N)]))
        code, said = self.plan(src)
        self.assertEqual(code, 0, said)
        self.assertIn("下巴", said)
        px, py, w, h = json.loads((self.dir / "w/plan.json").read_text())["crop"]
        bare = cv.inpaint(old, (cv.circle(np.zeros(old.shape[:2], np.uint8), (x, y), r + 3, 1, -1)), 5, cv.INPAINT_TELEA)
        thing = cv.circle(old.copy(), (x + 4, y + 4), 13, (40, 120, 50), -1)
        for name, new, want in (("colour", np.where(disc, stripes((X - x) // 10 % 2 == 0, [200, 40, 40], [235, 230, 215]), old), 0),
                                ("pattern", np.where(disc, stripes((X + Y - x) // 14 % 2 == 0, [200, 40, 40], [235, 230, 215]), old), 3),
                                ("add", thing, 3), ("erase", bare, 3)):
            with self.subTest(name):
                ce.write_rgb(self.dir / f"{name}.png", cv.resize(new.astype(np.float32)[py:py + h, px:px + w], (1024, round(1024 * h / w)), interpolation=cv.INTER_CUBIC))
                code, said = self.run_("apply", self.dir / "w", "--edited", self.dir / f"{name}.png", "-o", self.dir / f"{name}.mkv")
                self.assertEqual(code, want, said)
                self.assertEqual((self.dir / f"{name}.mkv").exists(), want == 0)
                self.assertEqual("对他说：这处要整镜重拍，因为" in said, want == 3, said)

    def test_switched_off_it_says_reshoot_and_does_nothing(self):
        src = save(self.dir / "src.mp4", shot())
        self.assertEqual(self.plan(src)[0], 0)
        with mock.patch.object(ce, "OPEN", False):
            for code, said in (self.plan(src, out="off"), self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", self.dir / "new.mkv")):
                self.assertEqual(code, 3, said)
                self.assertIn("对他说：这处要整镜重拍，因为", said)
        self.assertFalse((self.dir / "off").exists() or (self.dir / "new.mkv").exists())

    def test_grain_is_not_a_change_but_a_small_real_one_is(self):
        """带颗粒的成片重新编码，颗粒每次都不同：不算别的镜头变了；别的镜头里真换了一小块要说。"""
        a, b, tl = shot(), 255 - shot(), self.dir / "timeline.json"
        self.assertEqual(self.plan(save(self.dir / "src.mp4", a))[0], 0)
        self.assertEqual(self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", self.dir / "new.mkv")[0], 0)
        c = np.stack([ce.Clip(self.dir / "new.mkv", 0, N).rgb(t).clip(0, 255).astype(np.uint8) for t in range(N)])
        tl.write_text(json.dumps({"shots": [{"id": "a", "start": 0, "end": N}, {"id": "b", "start": N, "end": 2 * N}]}))
        patch = b.copy()
        patch[:, 100:200, 100:200] = 255 - (255 - patch[:, 100:200, 100:200]) // 2
        grain = lambda f, seed: np.clip(f + np.random.default_rng(seed).normal(0, 2.4, f.shape[:3])[..., None], 0, 255).astype(np.uint8)  # noqa: E731
        for name, noisy in (("clean", False), ("grain", True)):
            put = lambda f, seed: save(self.dir / f"{name}{seed}.mp4", grain(f, seed) if noisy else f)  # noqa: E731
            old = put(np.concatenate([a, b]), 1)
            for new, want in ((put(np.concatenate([c, b]), 2), 0), (put(np.concatenate([c, patch]), 3), 1)):
                with self.subTest(new.name):
                    code, said = self.run_("check", self.dir / "w", "--old", old, "--new", new, "--timeline", tl, "--shots", "a")
                    self.assertEqual(code, want, said)
                    self.assertEqual("别的镜头也变了" in said, want == 1, said)

    def test_an_edit_that_changed_nothing_or_everything_is_turned_down(self):
        src = save(self.dir / "src.mp4", shot())
        self.plan(src)
        for how in ("none", "redraw"):
            code, said = self.run_("apply", self.dir / "w", "--edited", self.edit(how), "-o", self.dir / "a.mkv")
            self.assertEqual(code, 3, said)
            self.assertFalse((self.dir / "a.mkv").exists())

    def test_a_cut_written_two_frames_early_does_not_flash_back(self):
        """剪辑表说第 14 帧切，画面到第 16 帧才切：那两帧也要改，邻镜的长度和其余画面不动。"""
        other = 255 - shot()[:, ::-1]
        src = save(self.dir / "src.mp4", np.concatenate([other, shot(), other]))
        cut = self.dir / "cut_v1.json"
        cut.write_text(json.dumps({"version": "v1", "fps": 24, "size": [W, H], "shots": [
            {"id": "z", "src": "src.mp4", "frames": N + 1}, {"id": "a", "src": "src.mp4", "in": N + 1, "frames": N - 3},
            {"id": "b", "src": "src.mp4", "in": 2 * N - 2, "frames": N + 2, "texts": [{"text": "x", "in": 3}]}]}))
        spot = np.float32(ring(*LAMP[:2], 62)) - [2, 1]
        code, said = self.run_("plan", "--cut", cut, "--shot", "a", "--polygon", spec(spot), "--say", "x", "-o", self.dir / "w")
        self.assertEqual(code, 0, said)
        plan = json.loads((self.dir / "w/plan.json").read_text())
        self.assertEqual([plan[k] for k in ("head", "tail", "k", "start", "count")], [1, 2, 1, N, N])
        x, y, w, h = plan["crop"]
        img = ce.read_rgb(self.dir / "w/crop.png").astype(np.float32)
        k = img.shape[1] / w
        img += cv.circle(np.zeros(img.shape[:2], np.float32), (int((LAMP[0] - 2 - x) * k), int((LAMP[1] - 1 - y) * k)), int(37 * k), 1, -1)[..., None] * np.float32([90, 50, -40])
        ce.write_rgb(self.dir / "ed.png", img)
        code, said = self.run_("apply", self.dir / "w", "--edited", self.dir / "ed.png", "-o", self.dir / "new.mkv", "--cut-out", self.dir / "cut_v2.json")
        self.assertEqual(code, 0, said)
        before, after = (json.loads((self.dir / f"cut_{v}.json").read_text())["shots"] for v in ("v1", "v2"))
        self.assertEqual([(s["id"], s["frames"]) for s in before], [(s["id"], s["frames"]) for s in after])
        self.assertEqual([(s["src"], s["in"]) for s in after], [("new.mkv", 0), ("new.mkv", N + 1), ("new.mkv", 2 * N - 2)])
        self.assertEqual(after[2]["texts"], before[2]["texts"])

        def film(shots):
            return np.concatenate([ce.Clip(self.dir / s["src"], s.get("in", 0), s["frames"], 24).raw for s in shots])
        old, new = film(before), film(after)
        self.assertEqual(old.shape, new.shape)
        changed = [t for t in range(len(old)) if (old[t] != new[t]).any()]
        self.assertEqual(changed, list(range(N, 2 * N)))         # 真正的那一镜，一帧不多一帧不少
        self.assertEqual(len(list((self.dir / "w/frames").glob("*.jpg"))), 2)

        def rgb(frames):
            return np.stack([cv.cvtColor(f, cv.COLOR_YUV2RGB_I420) for f in frames])
        tl = self.dir / "timeline.json"
        tl.write_text(json.dumps({"shots": [{"id": "z", "start": 0, "end": N + 1}, {"id": "a", "start": N + 1, "end": 2 * N - 2}, {"id": "b", "start": 2 * N - 2, "end": 3 * N}]}))
        args = "check", self.dir / "w", "--old", save(self.dir / "v1.mp4", rgb(old)), "--timeline", tl
        code, said = self.run_(*args, "--new", save(self.dir / "v2.mp4", rgb(new)))
        self.assertEqual(code, 0, said)
        half = new.copy()
        half[2 * N - 2:2 * N] = old[2 * N - 2:2 * N]            # 邻镜开头那两帧还指着旧素材
        code, said = self.run_(*args, "--new", save(self.dir / "half.mp4", rgb(half)))
        self.assertEqual(code, 1, said)
        self.assertIn("闪一下", said)
        (self.dir / "w/plan.json").write_text(json.dumps({**plan, "head": 0, "tail": 0}))      # 当作没发现切点差了几帧
        code, said = self.run_(*args, "--new", self.dir / "v2.mp4")
        self.assertEqual(code, 1, said)
        self.assertIn("闪一下", said)

    def test_ends_of_the_shot_given_by_hand(self):
        src = save(self.dir / "src.mp4", np.concatenate([shot(), 255 - shot()[:, ::-1]]))
        with self.assertRaises(CtvError) as e:
            self.plan(src, n=N - 1)
        self.assertIn(f"--end 改成 {N - 1} ", str(e.exception))
        self.assertEqual(self.plan(src)[0], 0)

    def test_one_take_split_in_two_is_not_changed_by_half(self):
        save(self.dir / "src.mp4", shot(32))
        cut = self.dir / "cut_v1.json"
        cut.write_text(json.dumps({"fps": 24, "size": [W, H], "shots": [{"id": "a", "src": "src.mp4", "frames": 16}, {"id": "b", "src": "src.mp4", "in": 16, "frames": 16}]}))
        code, said = self.run_("plan", "--cut", cut, "--shot", "a", "--polygon", spec(ring(*LAMP[:2], 62)), "--say", "x", "-o", self.dir / "w")
        self.assertEqual(code, 3, said)
        self.assertIn("没切开", said)

    def test_a_coat_cut_by_the_picture_edge_is_changed_down_to_the_edge(self):
        """衣服伸到画面外，镜头往下移：新露出来的那几行也要改；露得多了就说做不到。"""
        base = world()
        base[260:, 200:400] = base[260:, 200:400] // 3 + 70
        spot = [(185, 245), (400, 245), (400, 359), (185, 359)]
        for n, want in ((7, 0), (N, 3)):
            film = np.stack([base[t:t + H, t:t + W] for t in range(n)])
            src = save(self.dir / f"{n}.mp4", film)
            code, said = self.plan(src, spot, n=n, out=f"w{n}")
            self.assertEqual(code, 0, said)
            x, y, w, h = json.loads((self.dir / f"w{n}/plan.json").read_text())["crop"]
            img = ce.read_rgb(self.dir / f"w{n}/crop.png").astype(np.float32)
            k = img.shape[1] / w
            img[int((262 - y) * k):, int((203 - x) * k):int((397 - x) * k)] += np.float32([70, 0, -30])
            ce.write_rgb(self.dir / f"{n}.png", img)
            code, said = self.run_("apply", self.dir / f"w{n}", "--edited", self.dir / f"{n}.png", "-o", self.dir / f"{n}.mkv")
            self.assertEqual(code, want, said)
            if want:
                self.assertIn("被画面边切掉", said)
                continue
            old, new = ce.Clip(src, 0, n), ce.Clip(self.dir / f"{n}.mkv", 0, n)
            for t in range(n):
                gain = (new.rgb(t) - old.rgb(t))[-2:, 230:360, 0].mean()
                self.assertGreater(gain, 45, f"第 {t} 帧最下面两行没改到")

    def test_what_was_drawn_in_keeps_its_shape(self):
        """改图整张挪了一点要对回来，但改上去的条纹、酥皮不能跟着原来的花纹被揉歪。"""
        K = world()[60:360, 100:500].astype(np.float32)
        Y, X = np.mgrid[:300, :400]
        old, new = ((X + Y // 2) // 14 % 2)[..., None], ((X - Y // 3) // 18 % 2)[..., None]
        spot = ((abs(X - 200) < 90) & (abs(Y - 150) < 60))[..., None]
        K = np.where(spot, np.where(old, np.float32([230, 190, 70]), np.float32([245, 240, 225])), K)
        want = np.where(spot, np.where(new, np.float32([200, 30, 30]), np.float32([245, 240, 235])), K).astype(np.float32)
        sent = ce.warp(want, X - 2 - 2 * np.sin(Y / 60), Y + 1.5, cv.INTER_CUBIC, cv.BORDER_REPLICATE)
        got, _ = ce.align_edit(sent, K, ce.Scale(1280, 720))
        inside = (abs(X - 200) < 80) & (abs(Y - 150) < 50)
        off = np.abs(ce.blur(got - want, 1.5)).max(2)
        self.assertLess((off[inside] > 60).mean(), .05)
        self.assertLess(np.abs(got - want)[~cv.dilate(spot.astype(np.uint8), np.ones((25, 25))).astype(bool)].mean(), 4)

    def test_neighbour_frames_at_the_end_of_the_shot_are_named(self):
        """剪辑表的切点晚了一帧、早了两帧：说清往哪挪几帧，不能说成「没切开、两镜一起改」。"""
        other = 255 - shot()[:, ::-1]
        save(self.dir / "src.mp4", np.concatenate([other, shot(), other]))
        for start, frames, words in ((N, N + 1, "往前挪 1 帧"), (N - 2, N + 2, "往后挪 2 帧")):
            shots = [{"id": "z", "frames": start}, {"id": "a", "in": start, "frames": frames}, {"id": "b", "in": start + frames, "frames": 3 * N - start - frames}]
            cut = self.dir / f"cut_{start}.json"
            cut.write_text(json.dumps({"fps": 24, "size": [W, H], "shots": [{**x, "src": "src.mp4"} for x in shots]}))
            with self.assertRaises(CtvError) as e:
                code, said = self.run_("plan", "--cut", cut, "--shot", "a", "--polygon", spec(ring(*LAMP[:2], 62)), "--say", "x", "-o", self.dir / "w")
                self.fail(f"{code} {said}")
            self.assertIn(words, str(e.exception))
        with self.assertRaises(CtvError) as e:
            self.run_("plan", "--src", self.dir / "src.mp4", "--start", N, "--end", 2 * N, "--polygon", spec(ring(*LAMP[:2], 62)), "--say", "x", "-o", self.dir / "w")
        self.assertIn(f"--end 改成 {2 * N - 1} ", str(e.exception))

    def test_a_change_with_holes_in_it_is_turned_down(self):
        """灯没动，但光暗下去了，或者有东西从前面经过：对不上的地方留了原片，改动就破了；只压着一道细线的不算破。"""
        def dim(frames):
            return np.stack([np.clip(f * (1 - .4 * t / (N - 1)), 0, 255).astype(np.uint8) for t, f in enumerate(frames)])
        def passing(frames, wide):
            out = frames.copy()
            for t, f in enumerate(out):
                x = LAMP[0] - 2 * t - 60 + 8 * t
                cv.line(f, (x, 90), (x + 6, 250), (30, 200, 230), wide)
            return out
        for name, frames, want in (("dim", dim(shot()), 3), ("person", passing(shot(), 24), 3), ("line", passing(shot(), 1), 0)):
            with self.subTest(name):
                src = save(self.dir / f"{name}.mp4", frames)
                code, said = self.plan(src, out=name)
                self.assertEqual(code, 0, said)
                code, said = self.run_("apply", self.dir / name, "--edited", self.edit(out=name), "-o", self.dir / f"{name}.mkv")
                self.assertEqual(code, want, said)
                self.assertEqual("破了洞" in said, want == 3, said)

    def test_png_sequence_and_ten_bit(self):
        frames = shot(8)
        seq = self.dir / "seq"
        seq.mkdir()
        for i, f in enumerate(frames):
            ce.write_rgb(seq / f"{i:03d}.png", f)
        for src in (seq, save(self.dir / "ten.mp4", frames, pix="yuv420p10le")):
            out = "w-" + src.stem
            self.assertEqual(self.plan(src, n=8, out=out)[0], 0)
            with self.assertRaises(CtvError):
                self.run_("apply", self.dir / out, "--edited", self.edit(out=out), "-o", self.dir / "x.mkv")
            code, said = self.run_("apply", self.dir / out, "--edited", self.edit(out=out), "-o", self.dir / f"{out}-new")
            self.assertEqual(code, 0, said)
            self.assertEqual(len(list((self.dir / f"{out}-new").glob("*.png"))), 8)

    def board(self, picture, strokes, frame, thread=False):
        notes = self.dir / "film/notes"
        notes.mkdir(parents=True, exist_ok=True)
        said = {"frame": frame, "strokes": [np.round(s).astype(int).tolist() for s in strokes]}
        note = {"id": "n1", "version": "v1", "comment": "灯暖一点", **said}
        name = "n1.jpg"
        if thread:
            note = {"id": "n1", "version": "v1", "comment": "先前的话", "frame": 0, "strokes": [], "thread": [{"by": "director", "text": "改了"}, {"by": "owner", "version": "v2", "text": "还是冷", **said}]}
            name = "n1.1.jpg"
        (notes.parent / "notes.jsonl").write_text(json.dumps(note, ensure_ascii=False) + "\n")
        img = picture.copy()
        for s in strokes:
            cv.polylines(img, [np.round(s).astype(np.int32)], True, (255, 79, 58), 6)
        ce.write_rgb(notes / name, img, cv.IMWRITE_JPEG_QUALITY, 86)
        return notes / name

    def test_circle_on_the_board_lands_on_the_source(self):
        """圈在成片上（横、竖、推近、裁切、黑边）→ 原片上同一个东西。"""
        src = save(self.dir / "src.mp4", shot())
        base = ce.Clip(src, 0, N)
        for size, fit, push in (([1280, 720], "cover", [1, 1]), ([360, 640], "cover", [1, 1]), ([1080, 1080], "contain", [1, 1]), ([1280, 720], "cover", [1.1, 1.3])):
            with self.subTest(size=size, fit=fit, push=push):
                cut = self.dir / "cut_v1.json"
                cut.write_text(json.dumps({"version": "v1", "fps": 24, "size": size, "shots": [
                    {"id": "a", "src": "src.mp4", "frames": 5}, {"id": "b", "src": "src.mp4", "in": 2, "frames": 12, "fit": fit, "push": push}]}))
                got = ce.shot_in_cut(cut, 5 + 6, None)
                self.assertEqual((got["shot"], got["start"], got["count"], got["key"]), ("b", 2, 12, 8))
                M = np.linalg.inv(ce.film_to_source(got, W, H))
                film = cv.warpPerspective(base.rgb(8), M, tuple(size), flags=cv.INTER_CUBIC).clip(0, 255).astype(np.uint8)
                lamp = np.float32([[LAMP[0] - 16, LAMP[1] - 8]])
                c, r = ce.move(M, lamp)[0], 60 * np.hypot(M[0, 0], M[1, 0])
                picture = self.board(film, [ring(*c, r)], 11)
                code, said = self.run_("plan", "--circle", picture, "--cut", cut, "--say", "x", "-o", self.dir / "w")
                self.assertEqual(code, 0, said)
                plan = json.loads((self.dir / "w/plan.json").read_text())
                p = np.float32(plan["polygon"])
                self.assertLess(np.abs((p.min(0) + p.max(0)) / 2 - lamp[0]).max(), 2)
                self.assertEqual((plan["shot"], plan["k"], plan["start"], plan["count"]), ("b", 6, 2, 12))

    def test_letterboxed_picture_without_a_cut(self):
        src = save(self.dir / "src.mp4", shot())
        key = ce.Clip(src, 0, N).rgb(3)
        film = np.zeros((640, 640, 3), np.uint8)
        film[140:500] = key
        picture = self.board(film, [ring(LAMP[0] - 6, LAMP[1] - 3 + 140, 60)], 3, thread=True)
        code, said = self.run_("plan", "--circle", picture, "--src", src, "--start", 0, "--end", N - 1, "--key", 3, "--say", "x", "-o", self.dir / "w")
        self.assertEqual(code, 0, said)
        plan = json.loads((self.dir / "w/plan.json").read_text())
        p = np.float32(plan["polygon"])
        self.assertLess(np.abs((p.min(0) + p.max(0)) / 2 - [LAMP[0] - 6, LAMP[1] - 3]).max(), 2)
        self.assertEqual((plan["circle"]["words"], plan["circle"]["version"]), ("还是冷", "v2"))
        other = save(self.dir / "other.mp4", 255 - shot()[:, ::-1])
        with self.assertRaises(CtvError) as e:
            self.run_("plan", "--circle", picture, "--src", other, "--start", 0, "--end", N - 1, "--key", 3, "--say", "x", "-o", self.dir / "w2")
        self.assertIn("对不上", str(e.exception))

    def test_lines_arrows_and_two_circles(self):
        size = 640, 360
        with self.assertRaises(CtvError):
            ce.ring_of([np.float32([[10, 10], [200, 14], [300, 16]])], size, None)
        two = [np.float32(ring(120, 120, 50)), np.float32(ring(450, 200, 50))]
        with self.assertRaises(CtvError) as e:
            ce.ring_of(two, size, None)
        self.assertIn("--stroke", str(e.exception))
        self.assertLess(np.abs(ce.ring_of(two, size, 2).mean(0) - [450, 200]).max(), 3)
        again = [two[0], np.float32(ring(130, 122, 52))]         # 描了两遍算一个
        self.assertLess(np.abs(ce.ring_of(again, size, None).mean(0) - [125, 121]).max(), 6)

    def test_new_cut_and_check(self):
        """只换这一镜；新旧两版比对时，圈外、别的镜头、声音、帧数变了要说。"""
        a, b = shot(), 255 - shot()
        src = save(self.dir / "src.mp4", a)
        old = save(self.dir / "v1.mp4", np.concatenate([b, a]), tone=True)
        cut = self.dir / "cut_v1.json"
        shots = [{"id": "s0", "src": "old.mp4", "frames": N}, {"id": "s1", "src": "src.mp4", "frames": N, "caption": "灯", "texts": [{"text": "字", "box": [0, 0, .1, .1]}], "push": [1, 1]}]
        cut.write_text(json.dumps({"version": "v1", "fps": 24, "size": [W, H], "shots": shots, "audio": {"src": "bed.wav"}}, ensure_ascii=False))
        code, said = self.run_("plan", "--polygon", spec(ring(*LAMP[:2], 62)), "--cut", cut, "--shot", "s1", "--say", "x", "-o", self.dir / "w")
        self.assertEqual(code, 0, said)
        code, said = self.run_("apply", self.dir / "w", "--edited", self.edit(), "-o", self.dir / "shots/new.mkv", "--cut-out", self.dir / "cut_v2.json")
        self.assertEqual(code, 0, said)
        doc = json.loads((self.dir / "cut_v2.json").read_text())
        self.assertEqual(doc, {"version": "v2", "fps": 24, "size": [W, H], "audio": {"src": "bed.wav"},
                               "shots": [shots[0], {**shots[1], "src": "shots/new.mkv", "in": 0}]})
        tl = self.dir / "timeline.json"
        tl.write_text(json.dumps({"shots": [{"id": "s0", "start": 0, "end": N}, {"id": "s1", "start": N, "end": 2 * N}]}))
        c = np.stack([np.clip(ce.Clip(self.dir / "shots/new.mkv", 0, N).rgb(t), 0, 255).astype(np.uint8) for t in range(N)])
        check = lambda path: self.run_("check", self.dir / "w", "--old", old, "--new", path, "--timeline", tl)  # noqa: E731
        code, said = check(save(self.dir / "v2.mp4", np.concatenate([b, c]), tone=True))
        self.assertEqual(code, 0, said)
        self.assertIn("结果：PASS", said)
        code, said = check(old)                                 # 合成时拿错了剪辑表
        self.assertEqual(code, 1, said)
        self.assertIn("圈里没有变", said)
        for name, frames, tone, why in (("quiet", np.concatenate([b, c]), False, "声音没了"), ("short", np.concatenate([b, c[:-2]]), True, "帧数变了"),
                                        ("other", np.concatenate([b // 2, c]), True, "别的镜头也变了"), ("around", np.concatenate([b, c // 2]), True, "这一镜圈外也变了")):
            code, said = check(save(self.dir / f"{name}.mp4", frames, tone=tone))
            self.assertEqual(code, 1, said)
            self.assertIn(why, said)


if __name__ == "__main__":
    unittest.main()
