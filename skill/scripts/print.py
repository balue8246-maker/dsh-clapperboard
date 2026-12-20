#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""print.py — 统一"底片"：让生成视频、静帧、代码渲染、Blender 看起来出自同一台机器。

用法：
  print.py <in> <out> --fps 24 --size 1920x1080 [--fit cover|contain] [--grade on|off] [--soften 0.4]
           [--grain 0.035 --grain-seed 7] [--lut file.cube] [--frames N] [--seq-fps F] [--no-audio]
           [--shot <镜头 id>]
  in  ：视频（变帧率也可）、图片（要 --frames N）、或 png/jpg 序列目录（支持 RGBA，压在黑底上）。
  out ：.mov = ProRes 422 HQ 中间件（默认用这个）；.mp4 = libx264 crf 14 bt709。

流程：解码 → 按时间取最近帧规整成 CFR → 按 fit 缩放裁切 → grade → (LUT) → 颗粒 → 编码。
  grade：照搬 zahT3/china（MIT）china-v5-claude_gen_v5b_grade.py 的 grade()：Lab L 高光肩（0.8 以上 tanh 压）、
         色度 tanh 软截断（Cm=86）、(1-soften)/soften 轻柔化去 AI 微对比（soften=0.4 即原版 0.6/0.4，σ=0.85）。
  颗粒：时间相关单色噪声（镜内第 j 帧 = 噪声(j) 与 噪声(j-1) 的 MA(1) 混合），按亮度中间调加权。
        全片给一个 seed，每一镜的种子由全片 seed 和镜头 id 合出来（`shot_seed`，不存字段），
        帧号是镜内偏移 j：一镜过完底片的帧只取决于它的合成帧、look 和镜头 id。
assemble.py 直接 import 本文件的 Look / grade / add_grain，不再走一遍文件。
"""
from __future__ import annotations

import argparse
import hashlib
import sys
import time
from pathlib import Path

import cv2 as cv
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _media import CtvError, Encoder, Source, astream, fit, parse_size, probe, run_main, to_float  # noqa: E402


# ------------------------------------------------------------------ grade（照搬 china，出处见 docstring）
def grade(img: np.ndarray, soften: float = 0.4) -> np.ndarray:
    """Common print: soft highlight shoulder, chroma soft-clip, a little less AI micro-contrast.
    Algorithm copied from zahT3/china (MIT), china-v5-claude_gen_v5b_grade.py; only the soften amount is a parameter
    (china: soften=True means .6*out+.4*blur, i.e. soften=0.4 here)."""
    lab = cv.cvtColor(np.ascontiguousarray(img, np.float32), cv.COLOR_RGB2Lab)
    L = lab[..., 0] / 100
    L = np.where(L > .80, .80 + .20 * np.tanh((L - .80) / .20), L)
    lab[..., 0] = L * 100
    C = np.hypot(lab[..., 1], lab[..., 2])
    Cm = 86.
    f = np.where(C > 1e-3, Cm * np.tanh(C * .97 / Cm) / np.maximum(C, 1e-3), 1.).astype(np.float32)
    lab[..., 1] *= f
    lab[..., 2] *= f
    out = cv.cvtColor(lab, cv.COLOR_Lab2RGB)
    if soften > 0:
        out = (1 - soften) * out + soften * cv.GaussianBlur(out, (0, 0), .85)
    return np.clip(out, 0, 1)


# ------------------------------------------------------------------ 颗粒
class Grain:
    """时间相关单色颗粒。噪声场只由 (seed, 镜内帧偏移 j) 决定，任何镜头、任何次渲染都一样。
    第 k 帧 = (n_k + corr*n_{k-1}) / sqrt(1+corr²)，n 是轻微模糊过的单位高斯场（颗粒约 1.5px）。
    加权 w(L) = 0.15 + 0.85·4L(1-L)：中间调最重，暗部/高光轻。amount 是中间调处的标准差（0..1 尺度）。"""

    def __init__(self, amount: float = 0.035, seed: int = 7, corr: float = 0.5, size: float = 0.6):
        self.amount, self.seed, self.corr, self.size = float(amount), int(seed), float(corr), float(size)
        self._cache: dict = {}

    def field(self, k: int, h: int, w: int) -> np.ndarray:
        key = (k, h, w)
        if key not in self._cache:
            if len(self._cache) > 3:
                self._cache.pop(next(iter(self._cache)))
            n = np.random.default_rng([self.seed, k & 0x7FFFFFFF]).standard_normal((h, w), dtype=np.float32)
            if self.size > 0:
                n = cv.GaussianBlur(n, (0, 0), self.size)
                n /= max(float(n.std()), 1e-6)
            self._cache[key] = n
        return self._cache[key]

    def __call__(self, img: np.ndarray, k: int) -> np.ndarray:
        if self.amount <= 0:
            return img
        h, w = img.shape[:2]
        g = (self.field(k, h, w) + self.corr * self.field(k - 1, h, w)) / np.sqrt(1 + self.corr ** 2)
        L = img[..., 0] * .2126 + img[..., 1] * .7152 + img[..., 2] * .0722
        wgt = .15 + .85 * np.clip(4 * L * (1 - L), 0, 1)
        return np.clip(img + (self.amount * wgt * g)[..., None], 0, 1)


def shot_seed(seed: int, shot_id=None) -> int:
    """全片种子 + 镜头 id → 这一镜实际用的噪声种子（不存字段）。
    没有镜头 id（例如 standalone 整片 print.py 没给 --shot）时沿用全片种子本身。"""
    base = int(seed)
    if shot_id is None or str(shot_id) == "":
        return base
    digest = hashlib.sha256(f"{base}:{shot_id}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "little") & 0x7FFFFFFF


def add_grain(img, j, amount=0.035, seed=7, shot_id=None):
    """j 是镜内帧偏移（0 起）；种子由 seed 和 shot_id 合出来。"""
    return Grain(amount, shot_seed(seed, shot_id))(img, j)


# ------------------------------------------------------------------ LUT
def load_cube(path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    size, dmin, dmax, rows = None, np.zeros(3, np.float32), np.ones(3, np.float32), []
    try:
        text = Path(path).read_text(errors="replace")
    except OSError as e:
        raise CtvError(f"读不了 LUT {path}：{e}")
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        u = s.upper()
        if u.startswith("LUT_3D_SIZE"):
            size = int(s.split()[1])
        elif u.startswith("DOMAIN_MIN"):
            dmin = np.float32(s.split()[1:4])
        elif u.startswith("DOMAIN_MAX"):
            dmax = np.float32(s.split()[1:4])
        elif u.startswith(("TITLE", "LUT_1D", "LUT_3D_INPUT")):
            if u.startswith("LUT_1D"):
                raise CtvError("只支持 3D .cube LUT（LUT_3D_SIZE）。")
        else:
            try:
                rows.append([float(x) for x in s.split()[:3]])
            except ValueError:
                pass
    if not size or len(rows) != size ** 3:
        raise CtvError(f"LUT {path} 格式不对：LUT_3D_SIZE={size}，数据 {len(rows)} 行（应为 size³）。")
    table = np.float32(rows).reshape(size, size, size, 3)  # [b][g][r]，r 变化最快
    return table, dmin, dmax


def apply_lut(img: np.ndarray, lut) -> np.ndarray:
    table, dmin, dmax = lut
    n = table.shape[0]
    x = np.clip((img - dmin) / (dmax - dmin), 0, 1) * (n - 1)
    i0 = np.floor(x).astype(np.int32)
    i0 = np.minimum(i0, n - 2)
    f = x - i0
    r0, g0, b0 = i0[..., 0], i0[..., 1], i0[..., 2]
    fr, fg, fb = f[..., 0:1], f[..., 1:2], f[..., 2:3]
    out = 0
    for db in (0, 1):
        wb = fb if db else 1 - fb
        for dg in (0, 1):
            wg = fg if dg else 1 - fg
            for dr in (0, 1):
                wr = fr if dr else 1 - fr
                out = out + wb * wg * wr * table[b0 + db, g0 + dg, r0 + dr]
    return np.clip(out, 0, 1).astype(np.float32)


# ------------------------------------------------------------------ 一套底片
class Look:
    """整片同一套底片：grade → LUT → 颗粒。apply(img, j, shot_id=None) 里 j 是这一镜内的帧偏移；
    颗粒种子按 shot_seed(全片 seed, shot_id) 合出来，所以挪镜头位置不改变这一镜的帧。"""

    def __init__(self, grade: bool = True, soften: float = 0.4, grain: float = 0.035, grain_seed: int = 7,
                 lut: str | None = None):
        self.do_grade, self.soften = bool(grade), float(soften)
        self.grain = Grain(grain, grain_seed)
        self.lut = load_cube(lut) if lut else None
        self._shot_grains: dict = {}
        self.clock = None   # 设成 _media.Clock 时分段计时（只量时间，不改算法）

    @classmethod
    def from_dict(cls, d: dict, base: Path | None = None):
        lut = d.get("lut")
        if lut and base is not None and not Path(lut).is_absolute():
            lut = str(base / lut)
        return cls(grade=d.get("grade", True), soften=d.get("soften", 0.4), grain=d.get("grain", 0.035),
                   grain_seed=d.get("grain_seed", 7), lut=lut)

    def grain_for(self, shot_id=None) -> Grain:
        """这一镜的颗粒。只留正在过的这一镜：换到别的镜头时丢掉上一镜的噪声场缓存
        （每镜最多 4 张 H×W 浮点场，1080p 约 33 MB；原来留到 64 镜，48 镜整片约 1.6 GB）。
        噪声场只由 (种子, 镜内偏移, 尺寸) 决定，丢掉之后再要，重算出来逐值相同。"""
        if shot_id is None or str(shot_id) == "":
            return self.grain
        key = str(shot_id)
        g = self._shot_grains.get(key)
        if g is None:
            self._shot_grains.clear()
            g = self._shot_grains[key] = Grain(
                self.grain.amount, shot_seed(self.grain.seed, key),
                self.grain.corr, self.grain.size,
            )
        return g

    def release(self):
        """一镜过完：放掉颗粒噪声场缓存（下一镜用自己的种子重算，不影响任何一帧）。"""
        self._shot_grains.clear()
        self.grain._cache.clear()

    def fork(self) -> "Look":
        """同一套底片设置、各自一份颗粒噪声场缓存（并行过底片时每个工作块一份；LUT 表只读共用）。
        噪声场只由 (种子, 镜内偏移, 尺寸) 决定，所以哪一份缓存算出来都逐值相同。"""
        new = object.__new__(Look)
        new.do_grade, new.soften = self.do_grade, self.soften
        new.grain = Grain(self.grain.amount, self.grain.seed, self.grain.corr, self.grain.size)
        new.lut = self.lut
        new._shot_grains = {}
        new.clock = None
        return new

    def apply(self, img: np.ndarray, j: int, shot_id=None) -> np.ndarray:
        c = self.clock
        if c is not None:
            t0 = time.perf_counter()
            if self.do_grade:
                img = grade(img, self.soften)
            t1 = time.perf_counter()
            if self.lut is not None:
                img = apply_lut(img, self.lut)
            t2 = time.perf_counter()
            out = self.grain_for(shot_id)(img, j)
            t3 = time.perf_counter()
            c.add("look.grade", t1 - t0)
            c.add("look.lut", t2 - t1)
            c.add("look.grain", t3 - t2)
            return out
        if self.do_grade:
            img = grade(img, self.soften)
        if self.lut is not None:
            img = apply_lut(img, self.lut)
        return self.grain_for(shot_id)(img, j)

    def describe(self) -> str:
        return (f"grade={'开' if self.do_grade else '关'} soften={self.soften} grain={self.grain.amount} "
                f"seed={self.grain.seed} lut={'有' if self.lut is not None else '无'}")


def to8(img: np.ndarray) -> np.ndarray:
    return np.uint8(np.rint(np.clip(img, 0, 1) * 255))


def flatten(img: np.ndarray, bg=(0., 0., 0.)) -> np.ndarray:
    """预乘 RGBA → RGB（压在 bg 上）。"""
    if img.shape[2] == 4:
        return img[..., :3] + (1 - img[..., 3:4]) * np.float32(bg)
    return img


def main() -> int:
    ap = argparse.ArgumentParser(description="统一底片：解码→CFR→缩放裁切→grade→颗粒→编码。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("inp", help="视频 / 图片 / png 序列目录")
    ap.add_argument("out", help=".mov（ProRes 422 HQ）或 .mp4（x264 crf14）")
    ap.add_argument("--fps", type=float, default=24)
    ap.add_argument("--size", default="1920x1080")
    ap.add_argument("--fit", choices=["cover", "contain"], default="cover")
    ap.add_argument("--grade", choices=["on", "off"], default="on")
    ap.add_argument("--soften", type=float, default=0.4)
    ap.add_argument("--grain", type=float, default=0.035)
    ap.add_argument("--grain-seed", type=int, default=7)
    ap.add_argument("--lut")
    ap.add_argument("--frames", type=int, help="图片要几帧；视频/序列可用来截短")
    ap.add_argument("--seq-fps", type=float, help="png 序列自身帧率（默认 = --fps）")
    ap.add_argument("--shot", default=None, help="镜头 id：颗粒种子由 --grain-seed 和它合出来")
    ap.add_argument("--no-audio", action="store_true", help="不带原视频的声音")
    a = ap.parse_args()

    W, H = parse_size(a.size)
    src = Source(a.inp, a.fps, seq_fps=a.seq_fps, want_alpha=True)
    if src.n is None and not a.frames:
        raise CtvError("输入是图片，要给 --frames N（例如 --frames 48 = 2 秒）。")
    n = a.frames or src.n
    look = Look(grade=a.grade == "on", soften=a.soften, grain=a.grain, grain_seed=a.grain_seed, lut=a.lut)
    audio = None
    if src.kind == "video" and not a.no_audio and astream(probe(a.inp)):
        audio = a.inp
    enc = Encoder(a.out, W, H, a.fps, n, audio=audio)
    for j, fr in enumerate(src.frames(0, n, label=Path(a.inp).name)):
        img = flatten(fit(to_float(fr), W, H, a.fit))
        enc.write(to8(look.apply(img, j, a.shot)))
    enc.close()
    print(f"完成：{a.out}  {W}x{H} {a.fps:g}fps CFR {n} 帧（{n / a.fps:.2f}s）  来源={src.kind}  {look.describe()}"
          f"{'  带原声' if audio else ''}")
    return 0


if __name__ == "__main__":
    run_main(main)
