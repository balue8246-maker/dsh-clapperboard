#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""circle_edit.py — 他圈了一处、说了一句：只改圈里，把一张改好的关键帧传到整镜（references/circle.md）。

三步：
  circle_edit.py plan  --circle <带圈图.jpg> --cut cuts/cut_v2.json --say "<改什么>" -o study/circle/<名>
  （出图：gen.py . study/circle/<名>/job.json <名>，走本机配好的路由；只是调亮、换色也可以自己用程序改 crop.png）
  circle_edit.py apply study/circle/<名> --edited <改好的图> -o shots/<镜>_<名>_v3.mkv [--cut-out cuts/cut_v3.json]
  （合成新一版）
  circle_edit.py check study/circle/<名> --old out/v2.mp4 --new out/v3.mp4 --timeline out/timeline.json

plan   从带圈图旁边的意见账里取他画的那一圈（不用抄坐标），对着这一镜的原片核对画面、换算成原片像素，
       再看圈里的东西自己动不动、跟不跟得住。写出 crop.png（给图片模型的裁块）、prompt.txt、job.json、look.jpg、plan.json。
       没有剪辑表：--src F --start A --end B（起止帧，含）[--key K]，K 是圈画在原片的哪一帧。
       没有带圈图：--polygon "x,y x,y x,y"（原片像素）。画了几个圈：--stroke N 挑一个。圈小了：--grow 1.2。
apply  把改好的裁块对齐回关键帧，算出真的变了哪里，按光流传到整镜。圈外的像素不参与计算。
       只收「整块换颜色、花纹不变」的改图；花纹、形状变了，加了或擦了东西，都会拦下。
       切镜的地方和剪辑表差几帧时，邻镜里那几帧也一起改。改过的每一帧在 frames/，交片前逐帧看。
       yuv420p 的视频出无损 .mkv（或 .mp4）；图片序列、别的格式、帧率和剪辑表不同的，出 PNG 序列目录。
       没通过就不写新素材；-o 的名字已经在了会停下，不替换。
       --cut-out 另存一份剪辑表，换成新素材，每一镜的长度、推拉、叠层、字幕、声音都不动。
check  新旧两版逐帧比：圈里改上了没有，帧数、声音、别的镜头、圈外有没有被带着变，切镜前后有没有漏改的帧。最后一行「结果：PASS / FAIL」。

退出码：0 可以用；3 这条路走不通（圈里自己在动、跟丢、改动破了洞、圈画小了、改过头），打印原因和下一步；
        1 参数、文件或环境错误；check 没过也是 1。
依赖 ffmpeg；圈外「不参与计算」说的是这一步的输出，整片重新编码成 mp4 后不会逐像素相同，别对人这么说。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import cv2 as cv
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _media import (FFMPEG, CtvError, Source, astream, decode, fit, probe, push_about_center, ratio,  # noqa: E402
                    run_main, src_kind, vstream)

OPEN = False           # 只改圈里这条路的总开关，0.5 关着：新片实测仍有一处改糊了却放行。关着时 plan 和 apply 一律答「整镜重拍」，不出图、不花钱
ALGO = "circle-2"      # 换算法就改它，旧的跟踪缓存自动作废
INK_W = 6              # 板子上圈的笔宽（client/src/00-head.js）
MOVE_MAX = 3.0         # 圈里自己动了多少像素（按短边 720 算）以上，一张关键帧传不准；实测 3.4 的领口、4.3 的袖口都漏改了
CUT_MAX = 0.003        # 改动伸到圈外被切断的比例；0.4% 就看得见（衣角没换色），加 --grow 不用重新出图，所以收紧
HOLE_MAX = 20          # 该贴却没贴上的一块有多大（按短边 720 算的像素）；实测好片全是 0，坏片 40 起
REPAINT_MAX = 0.05     # 新颜色不能只由旧颜色算出来的占多少，算换了花纹、形状；实测只换颜色的 4% 以下，换条纹、加东西 15% 起
EDGES_MAX = 0.08       # 凭空多出来、或者不见了的边线占多少；实测只换颜色的 1% 上下，换尾巴尖、加眼镜、擦挂画 12% 起
HOLE_SHARE = 0.02      # 没贴上的加起来占改动的多少
RIM_MAX = 16           # 圈碰到画面边、镜头又移开：新露出来的那一条最多照着边上接多宽（按短边 720 算），再宽就是关键帧里没有的东西。定的数，没有样本卡在附近
LANDED_MIN = 0.3       # 圈里该有的改动，成片里看得到多少才算改上了；改上了接近 1，拿错剪辑表是 0
REDRAWN_MAX = 0.5      # 圈外也变了这么大一片：模型把整张重画了
EDGE = 12              # 剪辑表的切点和画面真正切镜的地方差多少帧以内，算切点没对准；再多就是没切开的同一个镜头
SAME = 0.65            # 相邻两帧缩小后的相关度：同一镜里实测 0.65 以上，真切镜 0.56 以下
T0 = time.time()


class Unfit(CtvError):
    """这条路走不通（退出码 3）。because：要整镜重拍时，能直接对他说的原因。"""
    def __init__(self, text, because=""):
        super().__init__(text)
        self.because = because


def log(*a):
    print(f"[{time.time() - T0:6.1f}s]", *a, flush=True)


# ---------------------------------------------------------------- 尺度：所有像素常数都按短边 720 写
class Scale:
    def __init__(self, w: int, h: int):
        self.u = min(w, h) / 720

    def odd(self, n: float) -> int:
        return max(3, 2 * int(round((n * self.u - 1) / 2)) + 1)

    def box(self, n):
        return np.ones((self.odd(n),) * 2, np.uint8)

    def disc(self, n):
        return cv.getStructuringElement(cv.MORPH_ELLIPSE, (self.odd(n),) * 2)


def blur(x, s):
    return cv.GaussianBlur(x, (0, 0), s)


def smooth(x, a, b):
    x = np.clip((x - a) / (b - a), 0, 1)
    return x * x * (3 - 2 * x)


def warp(img, mx, my, interp=cv.INTER_LINEAR, border=cv.BORDER_CONSTANT):
    return cv.remap(img, mx.astype(np.float32), my.astype(np.float32), interp, borderMode=border)


def move(M, pts):
    return cv.perspectiveTransform(np.float32(pts)[None], np.float64(M))[0]


def shift(x, y):
    return np.float64([[1, 0, x], [0, 1, y], [0, 0, 1]])


def fill(poly, w, h, x=0, y=0):
    m = np.zeros((h, w), np.uint8)
    cv.fillPoly(m, [np.round(np.float64(poly) - [x, y]).astype(np.int32)], 1)
    return m


def gray8(rgb):
    return cv.cvtColor(np.clip(rgb, 0, 255).astype(np.uint8), cv.COLOR_RGB2GRAY)


def read_rgb(path) -> np.ndarray:
    data = np.fromfile(str(path), np.uint8) if Path(path).is_file() else None
    img = cv.imdecode(data, cv.IMREAD_COLOR) if data is not None and data.size else None
    if img is None:
        raise CtvError(f"读不了图片 {path}。")
    return img[..., ::-1]


def write_rgb(path, rgb, *opt):
    ok, data = cv.imencode(Path(path).suffix, np.clip(np.rint(rgb), 0, 255).astype(np.uint8)[..., ::-1], list(opt))
    if not ok:
        raise CtvError(f"写不了图片 {path}。")
    data.tofile(str(path))


# ---------------------------------------------------------------- 这一镜的原片帧
MATRIX = {"bt709": (.2126, .0722), None: (.299, .114), "unknown": (.299, .114),   # 没标的按 ffmpeg 的默认解
          "smpte170m": (.299, .114), "bt470bg": (.299, .114)}


def not_taken(out: Path):
    """旧素材、原片都可能叫这个名字：在了就停，绝不替换。"""
    if out.exists():
        raise CtvError(f"{out} 已经在了，没有动它。换个名字，带上这一版的版本号，比如 {out.stem}_v3{out.suffix}。")


class Clip:
    """一镜的原片帧。yuv420p 视频留着三个平面不来回转；其他来源按剪辑表的帧率取 RGB。"""

    def __init__(self, src, start: int, count: int, fps: float | None = None, seq_fps: float | None = None):
        self.src, self.start, self.n = Path(src).resolve(), start, count
        kind = src_kind(self.src)
        if not self.src.exists():
            raise CtvError(f"找不到这一镜的原片 {self.src}。")
        if kind == "image":
            raise CtvError("这一镜是一张静图，直接改那张图就行，不用传到整镜。")
        vs = {}
        if kind == "video":
            vs = vstream(probe(self.src))
            if vs is None:
                raise CtvError(f"{self.src} 里没有视频流。")
        own = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate"))
        self.fps = float(fps or seq_fps or own or 24)
        source = Source(self.src, self.fps, seq_fps)
        if start < 0 or count < 2 or start + count > source.n:
            raise CtvError(f"要取第 {start}–{start + count - 1} 帧，原片只有 {source.n} 帧（至少要两帧）。检查起止帧。")
        self.vs = vs
        size = int(vs.get("width", 0)), int(vs.get("height", 0))
        turned = any(d.get("rotation") for d in vs.get("side_data_list", []))
        self.yuv = (kind == "video" and vs.get("pix_fmt") == "yuv420p" and vs.get("color_range") in (None, "tv", "unknown")
                    and vs.get("color_space") in MATRIX and not turned and not size[0] % 2 and not size[1] % 2
                    and abs(own - self.fps) < .01
                    and [source._source_frame_index(i) for i in (start, start + count - 1)] == [start, start + count - 1])
        if self.yuv:
            self.w, self.h = size
            kr, kb = MATRIX[vs.get("color_space")]
            self.k = kr, 1 - kr - kb, kb
            r = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-i", str(self.src), "-map", "0:v:0", "-an",
                                "-vf", f"trim=start_frame={start}:end_frame={start + count},setpts=PTS-STARTPTS",
                                "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"], capture_output=True)
            if r.returncode:
                raise CtvError(f"解不开 {self.src}：{r.stderr.decode(errors='replace').strip()[:300]}")
            self.raw = np.frombuffer(r.stdout, np.uint8).reshape(-1, self.h * 3 // 2, self.w)
        else:
            self.raw = np.stack([np.asarray(f) for f in source.frames_range(start, start + count, count)])
            self.h, self.w = self.raw.shape[1:3]
        if len(self.raw) != count:
            raise CtvError(f"要 {count} 帧，只解出 {len(self.raw)} 帧。检查起止帧。")

    def planes(self, f):
        c = f[self.h:].reshape(2, self.h // 2, self.w // 2)
        return f[:self.h], c[0], c[1]

    def gray(self, t):
        return self.raw[t][:self.h] if self.yuv else cv.cvtColor(self.raw[t], cv.COLOR_RGB2GRAY)

    def rgb(self, t):
        if not self.yuv:
            return self.raw[t].astype(np.float32)
        Y, U, V = self.planes(self.raw[t])
        y = (Y.astype(np.float32) - 16) / 219
        u, v = ((cv.resize(c.astype(np.float32), (self.w, self.h), interpolation=cv.INTER_LINEAR) - 128) / 224 for c in (U, V))
        kr, kg, kb = self.k
        return np.clip(np.dstack([y + 2 * (1 - kr) * v, y - 2 * kb * (1 - kb) / kg * u - 2 * kr * (1 - kr) / kg * v,
                                  y + 2 * (1 - kb) * u]), 0, 1) * 255

    def paint(self, frame, box, d, inside):
        """把 RGB 改动量 d（已乘透明度）加进 frame 的 box 窗口；box 的坐标都是偶数。inside 之外一个数都不动。"""
        x, y, w, h = box
        if not self.yuv:
            spot, on = frame[y:y + h, x:x + w], (inside > 0) & (np.abs(d).max(2) > 0)
            spot[on] = np.clip(np.rint(spot[on] + d[on]), 0, 255).astype(np.uint8)
            return
        kr, kg, kb = self.k
        d = d / 255
        dy = d @ np.float32(self.k)
        du, dv = (d[..., 2] - dy) / (2 * (1 - kb)) * 224, (d[..., 0] - dy) / (2 * (1 - kr)) * 224
        Y, U, V = self.planes(frame)
        spot, on = Y[y:y + h, x:x + w], (inside > 0) & (np.abs(d).max(2) > 0)
        spot[on] = np.clip(np.rint(spot[on] + dy[on] * 219), 16, 235).astype(np.uint8)
        full = inside[::2, ::2] & inside[1::2, ::2] & inside[::2, 1::2] & inside[1::2, 1::2]   # 四个点都在圈里，色度才动
        for plane, x2 in ((U, du), (V, dv)):
            add, spot = cv.resize(x2, (w // 2, h // 2), interpolation=cv.INTER_AREA), plane[y // 2:(y + h) // 2, x // 2:(x + w) // 2]
            on = (full > 0) & (np.abs(add) > 0)
            spot[on] = np.clip(np.rint(spot[on] + add[on]), 16, 240).astype(np.uint8)

    def write(self, frames, out: Path):
        out.parent.mkdir(parents=True, exist_ok=True)
        if not self.yuv:
            if out.suffix:
                raise CtvError(f"这一镜的原片不是普通的 yuv420p 视频（或者帧率和剪辑表不同），要出图片序列：-o 写一个目录名，不带后缀（现在是 {out.name}）。")
            tmp = out.with_name(f".{out.name}.{os.getpid()}")
            tmp.mkdir()
            for t, f in enumerate(frames):
                write_rgb(tmp / f"{t:04d}.png", f)
            not_taken(out)
            tmp.rename(out)
            return
        code = {".mkv": ["-c:v", "ffv1", "-level", "3", "-g", "1"],
                ".mp4": ["-c:v", "libx264", "-crf", "14", "-preset", "medium", "-movflags", "+faststart"]}.get(out.suffix.lower())
        if code is None:
            raise CtvError(f"-o 写 .mkv（无损，建议）或 .mp4，现在是 {out.name!r}。")
        tags = [(a, b, self.vs.get(c)) for a, b, c in (("colorspace", "-colorspace", "color_space"), ("color_primaries", "-color_primaries", "color_primaries"),
                                                       ("color_trc", "-color_trc", "color_transfer"), ("range", "-color_range", "color_range"))]
        tags = [t for t in tags if t[2] and t[2] != "unknown"]      # 原片没标的不替它标，不然合成时整镜的颜色会变
        sar = str(self.vs.get("sample_aspect_ratio") or "1:1").replace(":", "/")
        vf = "setsar=" + (sar if ratio(sar) else "1") + (",setparams=" + ":".join(f"{a}={v}" for a, _, v in tags) if tags else "")
        tmp = out.with_name(f".{out.stem}.{os.getpid()}{out.suffix}")
        cmd = [FFMPEG, "-v", "error", "-y", "-nostdin", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", f"{self.w}x{self.h}",
               "-framerate", next((r for r in (self.vs.get("avg_frame_rate"), self.vs.get("r_frame_rate")) if ratio(r)), f"{self.fps:g}"), "-i", "pipe:0", "-vf", vf, *code, "-pix_fmt", "yuv420p"]
        for _, flag, v in tags:
            cmd += [flag, v]
        r = subprocess.run([*cmd, str(tmp)], input=frames.tobytes(), capture_output=True)
        if r.returncode:
            tmp.unlink(missing_ok=True)
            raise CtvError(f"写不出 {out}：{r.stderr.decode(errors='replace').strip()[:300]}")
        try:
            not_taken(out)
        except CtvError:
            tmp.unlink()
            raise
        tmp.rename(out)


# ---------------------------------------------------------------- 他画的圈
def read_circle(picture) -> dict:
    """带圈图 <片>/notes/<意见>.jpg（接着说的是 <意见>.<第几句>.jpg）→ 同一片 notes.jsonl 里那条意见的笔迹和帧。
    笔迹的单位就是带圈图的像素：板子存图和存笔迹用的是同一张画布。"""
    p = Path(picture).expanduser().resolve()
    book = p.parent.parent / "notes.jsonl"
    m = re.fullmatch(r"([a-z0-9][a-z0-9_-]*)(?:\.(\d+))?", p.stem)
    if not m or not p.is_file() or not book.is_file():
        raise CtvError(f"{p} 不是板子存的带圈图（要在它旁边找得到意见账）。照抄 clapperboard_notes 给的带圈图路径，或者改用 --polygon。")
    note = None
    for line in book.read_text("utf-8").splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict) and row.get("id") == m[1]:
            note = row
    if note is None:
        raise CtvError(f"意见账里没有 {m[1]} 这条意见。用 clapperboard_notes（action=list）重新取一次。")
    said = note
    if m[2] is not None:
        thread = note.get("thread") or []
        said = thread[int(m[2])] if int(m[2]) < len(thread) else {}
    strokes = [np.float32(s) for s in said.get("strokes") or [] if len(s) > 2]
    if not strokes or not isinstance(said.get("frame"), int):
        raise CtvError("这条意见没有画圈（或者没记下是哪一帧）。看图和原话判断他指哪里，用 --polygon 给范围。")
    return {"id": p.stem, "picture": str(p), "frame": said["frame"], "version": said.get("version") or note.get("version"),
            "words": said.get("text") if said is not note else note.get("comment"), "strokes": strokes}


def ring_of(strokes, size, pick: int | None) -> np.ndarray:
    """几笔 → 一个圈（凸包）。直线、箭头、点不算圈；两个分开的圈要点名挑一个。"""
    hulls = []
    for s in strokes:
        (_, (a, b), _) = cv.minAreaRect(s)
        if min(a, b) >= max(12, .15 * max(a, b)):
            hulls.append(cv.convexHull(s)[:, 0])
    if not hulls:
        raise CtvError("他画的是一道线、箭头或一个点，不是圈。看带圈图判断他指哪一块，用 --polygon 给范围。")
    w, h = size
    _, lab = cv.connectedComponents(np.max([fill(x, w, h) for x in hulls], 0))
    groups = {}
    for x in hulls:
        cx, cy = np.clip(np.round(x.mean(0)), 0, [w - 1, h - 1]).astype(int)
        groups.setdefault(int(lab[cy, cx]), []).append(x)
    rings = [cv.convexHull(np.vstack(g))[:, 0] for g in groups.values()]
    if pick is None and len(rings) > 1:
        spots = "；".join(f"{i + 1}：中心在 ({r[:, 0].mean():.0f}, {r[:, 1].mean():.0f})" for i, r in enumerate(rings))
        raise CtvError(f"他画了 {len(rings)} 个分开的圈（{spots}）。一次改一个：加 --stroke 1，改完拿新素材再做下一个。")
    if pick is not None and not 1 <= pick <= len(rings):
        raise CtvError(f"--stroke 只能写 1–{len(rings)}。")
    return rings[(pick or 1) - 1]


def sift(g, mask=None, n=4000):
    k, d = cv.SIFT_create(n, contrastThreshold=.01).detectAndCompute(g, mask)
    return np.float32([x.pt for x in k]).reshape(-1, 2), d


def pairs(da, db, r=.8):
    if da is None or db is None or len(da) < 2 or len(db) < 2:
        return np.zeros((0, 2), int)
    q = cv.BFMatcher().knnMatch(da, db, k=2)
    return np.int64([(m[0].queryIdx, m[0].trainIdx) for m in q if len(m) == 2 and m[0].distance < r * m[1].distance]).reshape(-1, 2)


def alike(a, b, ok) -> float:
    """两张灰度图在 ok 范围里像不像（去均值的相关系数）。"""
    a, b = (blur(x.astype(np.float32), 2)[ok > 0] for x in (a, b))
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / max(math.sqrt(float((a * a).sum() * (b * b).sum())), 1e-6))


def place(picture, key, strokes, guess):
    """带圈图（成片画面，可能缩放、推近、加过黑边、压过底片）→ 原片关键帧的坐标变换。返回 (3x3, 像不像)。
    先信剪辑表算出来的 guess，再用画面自己的特征核一遍；两边都对不上就是拿错了帧或原片。"""
    ph, pw = picture.shape[:2]
    h, w = key.shape[:2]
    gp, gk = gray8(picture), gray8(key)
    clean = np.full((ph, pw), 255, np.uint8)
    for s in strokes:
        cv.polylines(clean, [np.round(s).astype(np.int32)], False, 0, 3 * INK_W)
    found = [guess]
    a, da = sift(gp, clean)
    b, db = sift(gk)
    q = pairs(da, db)
    if len(q) >= 15:
        M, ok = cv.estimateAffinePartial2D(a[q[:, 0]], b[q[:, 1]], method=cv.RANSAC, maxIters=5000, confidence=.999,
                                           ransacReprojThreshold=2 * max(w / pw, h / ph, 1))
        if M is not None and ok.sum() >= 15:
            found.append(np.vstack([M, [0, 0, 1]]))
    def score(M):
        back = cv.WARP_INVERSE_MAP | cv.INTER_LINEAR
        seen = cv.warpPerspective(np.full((h, w), 255, np.uint8), M, (pw, ph), flags=back)
        return alike(gp, cv.warpPerspective(gk, M, (pw, ph), flags=back), cv.erode(cv.min(seen, clean), np.ones((9, 9))))
    rank = [(score(M), -i) for i, M in enumerate(found)]
    best, i = max(rank)
    if i and best - rank[0][0] < .002:                   # 一样好就用算出来的，不带估计的零点几像素误差
        best, i = rank[0]
    return found[-i], best


# ---------------------------------------------------------------- 剪辑表
def load_json(path, what):
    try:
        return json.loads(Path(path).read_text("utf-8"))
    except FileNotFoundError:
        raise CtvError(f"找不到{what} {path}。")
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了{what} {path}：{e}")


def shot_in_cut(path, frame: int | None, shot_id: str | None) -> dict:
    """剪辑表 + 成片帧号 → 这一镜用的原片、帧范围，圈画在原片的哪一帧，和成片画面到原片画面的变换。"""
    path = Path(path).resolve()
    cut = load_json(path, "剪辑表")
    at, hit, shots = 0, None, cut.get("shots") or []
    for s in shots:
        n = int(s.get("frames") or 0)
        if (str(s.get("id")) == shot_id if shot_id is not None else frame is not None and at <= frame < at + n):
            hit = s, at, n
            break
        at += n
    if hit is None:
        raise CtvError(f"剪辑表里找不到{'镜头 ' + shot_id if shot_id is not None else f'第 {frame} 帧'}。")
    s, at, n = hit
    if frame is not None and not at <= frame < at + n:
        raise CtvError(f"圈画在成片第 {frame} 帧，镜头 {shot_id} 是第 {at}–{at + n - 1} 帧。核对镜头号，或者剪辑表是不是他圈的那一版。")
    j, start, span = 0 if frame is None else frame - at, int(s.get("in", 0)), max(1, round(n * float(s.get("speed", 1))))
    return {"cut": str(path), "shot": str(s.get("id")), "src": str((path.parent / s["src"]).resolve()), "fps": float(cut.get("fps", 24)),
            "seq_fps": s.get("seq_fps"), "start": start, "count": span, "key": start + j * span // n, "j": j, "n": n,
            "size": cut.get("size", [1920, 1080]), "fit": s.get("fit", "cover"), "push": s.get("push") or [1, 1],
            "speed": float(s.get("speed", 1)), "beside": (shots[i - 1] if (i := shots.index(s)) else None, shots[i + 1] if i + 1 < len(shots) else None)}


def small(gray):
    return blur(cv.resize(gray, (320, 180), interpolation=cv.INTER_AREA).astype(np.float32), 2)


def leak(last, frames) -> int:
    """从切点往外数，还有几帧是同一个画面。"""
    n = 0
    for f in frames:
        a, b = last - last.mean(), f - f.mean()
        if float((a * b).sum()) <= SAME * math.sqrt(float((a * a).sum() * (b * b).sum())) or not a.any():
            break
        n, last = n + 1, f
    return n


def true_ends(spec, clip) -> dict:
    """剪辑表写的切点常和画面真正切镜的地方差一两帧：只改表里那几帧，切镜前后会闪回原样。
    返回要多改的帧数 head / tail，和漏进了这一镜画面的邻镜。"""
    ends = {"head": 0, "tail": 0, "beside": {}}
    for side, edge in (("head", 0), ("tail", clip.n - 1)):
        after, stop = side == "tail", spec["start"] + spec["count"]
        inward = [small(clip.gray(t)) for t in (range(edge - 1, -1, -1) if after else range(1, clip.n))[:EDGE]]
        over = leak(small(clip.gray(edge)), inward) + 1  # 反过来：这一镜的头尾混进了几帧邻镜的画面
        over = over if over <= len(inward) else 0
        if "beside" not in spec:                         # 只给了原片和起止帧
            src = Source(clip.src, clip.fps, spec["seq_fps"])
            a, b = (stop, min(stop + EDGE, src.n)) if after else (max(0, spec["start"] - EDGE), spec["start"])
            near = list(src.frames_range(a, b, b - a)) if b > a else []
            n = leak(small(clip.gray(edge)), [small(cv.cvtColor(np.asarray(f), cv.COLOR_RGB2GRAY)) for f in (near if after else near[::-1])])
            if n and over:
                raise CtvError(f"{'最后' if after else '开头'} {over} 帧已经是别的镜头。{'--end' if after else '--start'} 改成 {stop - 1 - over if after else spec['start'] + over} 重跑。")
            if n >= EDGE:
                print(f"注意：第 {stop if after else spec['start'] - 1} 帧{'往后' if after else '往前'}还是同一个画面，没有切镜。只改这一段的话，接缝处会变回去。")
            elif n:
                raise CtvError(f"这一镜其实{'到第 ' + str(stop + n - 1) + ' 帧才切走' if after else '从第 ' + str(spec['start'] - n) + ' 帧就开始了'}，"
                               f"少改 {n} 帧会闪一下。{'--end' if after else '--start'} 改成 {stop + n - 1 if after else spec['start'] - n} 重跑。")
            continue
        nb = spec["beside"][after]
        if nb is None or float(nb.get("speed", 1)) != 1:
            continue
        path, m, a = (Path(spec["cut"]).parent / nb["src"]).resolve(), int(nb["frames"]), int(nb.get("in", 0))
        if src_kind(path) == "image" or not path.exists():
            continue
        take = min(EDGE, m)
        at = a if after else a + m - take
        near = [small(cv.cvtColor(np.asarray(f), cv.COLOR_RGB2GRAY)) for f in Source(path, spec["fps"], nb.get("seq_fps")).frames_range(at, at + take, take)]
        n, name = leak(small(clip.gray(edge)), near if after else near[::-1]), nb.get("id")
        if not n:
            continue
        if over:
            raise CtvError(f"{spec['shot']} {'最后' if after else '开头'} {over} 帧已经是 {name} 的画面，这样改会跟丢。先在剪辑表里把这两镜的切点往{'前' if after else '后'}挪 {over} 帧，对准真正切镜的地方，再从 plan 做起。")
        joined = path == clip.src and spec["speed"] == 1 and (a == stop if after else a + m == spec["start"])
        if n == take:
            if joined:
                raise Unfit(f"{name} 和这一镜是同一个没切开的镜头，只改这一镜，到 {name} 会变回去。两镜一起改：换成 --src 的写法，起止帧写成两镜合起来的。")
            print(f"注意：{name} 的画面和这一镜几乎一样，那里不会跟着变，要不要一起改你来定。")
            continue
        if not joined or m - n < 2:
            raise CtvError(f"{name} {'开头' if after else '结尾'}有 {n} 帧还是这一镜的画面，和这一镜的素材又接不上，改了会闪一下。先在剪辑表里把这两镜的切点挪 {n} 帧，对准真正切镜的地方。")
        ends[side], ends["beside"][side] = n, {"id": str(name), "in": a, "frames": m, "seq_fps": nb.get("seq_fps")}
    return ends


def film_to_source(spec, w, h) -> np.ndarray:
    """assemble.py 的铺法（fit + 围绕中心的 push）反过来：成片像素 → 原片像素。"""
    W, H = spec["size"]
    s = (max if spec["fit"] == "cover" else min)(W / w, H / h)
    nw, nh = max(1, round(w * s)), max(1, round(h * s))
    a, b = spec["push"]
    z = a + (b - a) * (spec["j"] / max(spec["n"] - 1, 1)) ** 2
    lay = shift((W - nw) / 2 if nw < W else -((nw - W) // 2), (H - nh) / 2 if nh < H else -((nh - H) // 2)) @ np.diag([nw / w, nh / h, 1.])
    return np.linalg.inv(shift(W / 2, H / 2) @ np.diag([z, z, 1.]) @ shift(-W / 2, -H / 2) @ lay)


# ---------------------------------------------------------------- 跟踪和光流
def track(clip: Clip, k: int, poly, sc: Scale):
    """圈附近的特征求每帧相对关键帧的平移、旋转、缩放。跟丢了抛 Unfit。"""
    c = poly.mean(0)
    roi = ((poly - c) * 1.35 + c).astype(np.float32)

    def feats(t, area):
        x, y = np.maximum(np.floor(area.min(0)) - 24 * sc.u, 0).astype(int)
        x2, y2 = np.minimum(np.ceil(area.max(0)) + 24 * sc.u, [clip.w, clip.h]).astype(int)
        if x2 - x < 24 or y2 - y < 24:
            return np.zeros((0, 2), np.float32), None
        p, d = sift(clip.gray(t)[y:y2, x:x2])
        if not len(p):
            return p, None
        p = p + np.float32([x, y])
        ok = np.array([cv.pointPolygonTest(area, (float(a), float(b)), False) > 0 for a, b in p], bool)
        return p[ok], d[ok]

    A, D = feats(k, roi)
    if len(A) < 20:
        raise Unfit("圈附近太干净，没有能跟住的纹理。退回整镜重拍。", "那一块太干净，镜头一动就对不准位置")
    S, info = [np.eye(3) for _ in range(clip.n)], [(len(A), 0.)] * clip.n
    for order in (range(k + 1, clip.n), range(k - 1, -1, -1)):
        prev, vel = np.eye(3), np.eye(3)
        for t in order:
            g = vel @ prev
            r = move(g, roi)
            p, d = feats(t, ((r - r.mean(0)) * 1.15 + r.mean(0)).astype(np.float32))
            q = pairs(D, d)
            a, b = A[q[:, 0]], p[q[:, 1]]
            if len(q):
                ok = np.linalg.norm(move(g, a) - b, axis=1) < 14 * sc.u
                a, b = a[ok], b[ok]
            M = ok = None
            if len(a) >= 12:
                M, ok = cv.estimateAffinePartial2D(a, b, method=cv.RANSAC, ransacReprojThreshold=1.5 * sc.u, maxIters=5000, confidence=.999)
            if M is None or ok.sum() < 8:
                raise Unfit(f"从圈的那一帧往{'后' if t > k else '前'}跟到第 {abs(t - k)} 帧就跟丢了（出画、被挡住，或者动得太快）。退回整镜重拍。", "圈的地方中途被挡住、出了画面，或者动得太快")
            ok = ok.ravel() > 0
            S[t] = np.vstack([M, [0, 0, 1]])
            info[t] = int(ok.sum()), float(np.median(np.linalg.norm(move(S[t], a) - b, axis=1)[ok]))
            vel, prev = S[t] @ np.linalg.inv(prev), S[t]
    return np.stack(S), info


def flow(clip: Clip, k: int, S, roi, sc: Scale):
    """去掉镜头运动后圈附近剩下的小位移，存在关键帧坐标里（roi 窗口），按时间磨平。"""
    x, y, w, h = roi
    dis = cv.DISOpticalFlow_create(cv.DISOPTICAL_FLOW_PRESET_MEDIUM)
    K = clip.rgb(k)[y:y + h, x:x + w]
    gK, bK = blur(gray8(K), sc.u), blur(K, 1.5 * sc.u)
    F = np.zeros((clip.n, h, w, 2), np.float16)
    for t in range(clip.n):
        if t == k:
            continue
        I = cv.warpPerspective(clip.rgb(t), S[t] @ shift(x, y), (w, h), flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, borderMode=cv.BORDER_REPLICATE)
        f = dis.calc(gK, blur(gray8(I), sc.u), None)                 # 关键帧 p ↔ 稳定后的 t 帧 p+f
        bad = (np.abs(blur(I, 1.5 * sc.u) - bK).max(2) > 28) | (np.linalg.norm(f, axis=2) > 6 * sc.u)
        wt = np.clip(1 - blur(bad.astype(np.float32), 2 * sc.u), 1e-3, 1)
        F[t] = blur(f * wt[..., None], 7 * sc.u) / blur(wt, 7 * sc.u)[..., None]
    ker, G = np.exp(-.5 * (np.arange(-3, 4) / 1.3) ** 2), np.zeros_like(F)
    for t in range(clip.n):
        if t != k:
            j = np.array([i for i in range(max(0, t - 3), min(clip.n, t + 4)) if i != k])
            c = ker[j - t + 3]
            G[t] = np.tensordot((c / c.sum()).astype(np.float32), F[j].astype(np.float32), 1)
    return G


def followed(clip, plan, poly, work: Path, sc):
    """跟踪 + 光流，按原片指纹和圈缓存在工作目录里：同一个圈换一张改图不用重算。"""
    st = clip.src.stat()
    stamp = [st.st_size, st.st_mtime_ns] if clip.src.is_file() else [[p.name, p.stat().st_size, p.stat().st_mtime_ns] for p in sorted(clip.src.iterdir())]
    roi = plan["roi"]
    key = hashlib.sha256(json.dumps([ALGO, cv.__version__, str(clip.src), stamp, clip.start, clip.n, clip.fps, plan["k"], roi,
                                     np.round(poly, 2).tolist()]).encode()).hexdigest()
    path = work / "track.npz"
    try:
        z = np.load(path)
        if str(z["key"]) == key:
            log("这个圈跟过了，沿用")
            return z["S"], z["info"].tolist(), z["F"]
    except (OSError, ValueError, KeyError):
        pass
    S, info = track(clip, plan["k"], poly, sc)
    F = flow(clip, plan["k"], S, roi, sc)
    tmp = path.with_name(f".track.{os.getpid()}.npz")
    np.savez(tmp, key=key, S=S, info=np.float64(info), F=F)
    tmp.replace(path)
    return S, info, F


# ---------------------------------------------------------------- plan
SHAPES = ((1, 1, "1024x1024"), (3, 2, "1536x1024"), (2, 3, "1024x1536"), (16, 9, "1920x1080"), (9, 16, "1080x1920"))


def crop_for(poly, w, h, sc):
    """给图片模型看的裁块：圈外留一圈余量，比例挑出图常用的几种，尽量小。返回 (x, y, w, h, 出图尺寸)。"""
    lo, hi = poly.min(0), poly.max(0)
    bw, bh = hi - lo
    best = None
    for rw, rh, size in SHAPES:
        top = min(w / rw, h / rh)
        s = min(max(bw * 1.25 / rw, bh * 1.25 / rh, 384 * sc.u / min(rw, rh)), top)
        if s * rw >= min(bw * 1.04, w) and s * rh >= min(bh * 1.04, h) and (best is None or s * s * rw * rh < best[0] * .9):
            best = s * s * rw * rh, s * rw, s * rh, size
    if best is None or cv.contourArea(np.float32(poly)) > .6 * w * h:
        raise Unfit("圈住了大半个画面，不算局部改。退回整镜重拍。", "要改的地方占了大半个画面")
    cw, ch = int(best[1]), int(best[2])
    x, y = (int(np.clip(round(c - n / 2), 0, m - n)) for c, n, m in zip((lo + hi) / 2, (cw, ch), (w, h)))
    return x, y, cw, ch, best[3]


PROMPT = ("Edit this picture. Change ONLY this: {say}\n"
          "Everything else must stay exactly the same, pixel for pixel: same people, faces, poses, clothes and colors, same objects, "
          "same background and texture, same lines, same shadows, same drawing or photo style, same framing and scale. "
          "Do not move, crop, zoom or redraw anything else.")


def cmd_plan(a):
    work = Path(a.out)
    circle = read_circle(a.circle) if a.circle else None
    if bool(a.cut) == bool(a.src) or (a.src and (a.start is None or a.end is None)):
        raise CtvError("原片二选一：--cut <他圈的那一版的剪辑表>，或者 --src --start --end。")
    if bool(circle) == bool(a.polygon):
        raise CtvError("圈二选一：--circle <带圈图>，或者 --polygon。")
    spec = shot_in_cut(a.cut, circle["frame"] if circle else None, a.shot) if a.cut else \
        {"src": a.src, "start": a.start, "count": a.end - a.start + 1, "key": a.start if a.key is None else a.key, "fps": None, "seq_fps": None}
    if a.src and circle and a.key is None:
        raise CtvError("用 --src 时要写 --key：圈画在原片的第几帧（成片帧号减去这一镜的开头，再加原片起始帧）。")
    if a.key is not None:
        spec["key"] = a.key
    k = spec["key"] - spec["start"]
    if not 0 <= k < spec["count"]:
        raise CtvError(f"圈的那一帧（{spec['key']}）不在这一镜的 {spec['start']}–{spec['start'] + spec['count'] - 1} 帧里。")
    clip = Clip(spec["src"], spec["start"], spec["count"], spec["fps"], spec["seq_fps"])
    log(f"原片 {clip.w}x{clip.h}，{clip.n} 帧，圈在镜内第 {k} 帧")
    ends = true_ends(spec, clip)
    if ends["head"] or ends["tail"]:
        k += ends["head"]
        clip = Clip(spec["src"], spec["start"] - ends["head"], spec["count"] + ends["head"] + ends["tail"], spec["fps"], spec["seq_fps"])
        log("画面真正切镜的地方和剪辑表差几帧：" + "，".join(f"{b['id']} {'结尾' if e == 'head' else '开头'}的 {ends[e]} 帧还是这一镜，一起改" for e, b in ends["beside"].items()))
    sc, key = Scale(clip.w, clip.h), clip.rgb(k)

    back = np.eye(3)
    if circle:
        pic = read_rgb(circle["picture"])
        ph, pw = pic.shape[:2]
        circle["size"] = [pw, ph]
        if a.cut and [pw, ph] == list(spec["size"]):
            guess = film_to_source(spec, clip.w, clip.h)
        else:                                            # 不知道怎么铺的：先按等比、居中
            s = min(pw / clip.w, ph / clip.h)
            guess = np.linalg.inv(shift((pw - clip.w * s) / 2, (ph - clip.h * s) / 2) @ np.diag([s, s, 1.]))
        back, same = place(pic, key, circle["strokes"], guess)
        if same < .7:
            raise CtvError(f"带圈图和原片的这一帧对不上（相似度 {same:.2f}）。剪辑表要用他圈的那一版（{circle['version']}）；这一镜后来换过素材的，从那一版的剪辑表取。")
        poly = move(back, ring_of(circle["strokes"], (pw, ph), a.stroke))
        log(f"带圈图对上了原片（相似度 {same:.3f}）")
    else:
        try:
            poly = np.float32([[float(v) for v in p.split(",")] for p in a.polygon.split()]).reshape(-1, 2)
        except ValueError:
            raise CtvError('--polygon 写成 "x,y x,y x,y"，原片像素。')
        if len(poly) < 3:
            raise CtvError("--polygon 至少三个点。")
    raw = np.clip(poly, 0, [clip.w - 1, clip.h - 1]).astype(np.float32)
    poly = grown(raw, a.grow, clip)
    if cv.contourArea(poly) < (24 * sc.u) ** 2:
        raise Unfit("圈太小了，里面看不出要改什么。用 --polygon 把整个要改的东西包进来，或者整镜重拍。")

    x, y, cw, ch, size = crop_for(poly, clip.w, clip.h, sc)
    m = int(64 * sc.u)
    rx, ry = max(0, x - m), max(0, y - m)
    roi = [rx, ry, min(clip.w, x + cw + m) - rx, min(clip.h, y + ch + m) - ry]
    work.mkdir(parents=True, exist_ok=True)
    name = a.name or re.sub(r"[^A-Za-z0-9_-]+", "-", work.name).strip("-") or "circle"
    plan = {"algo": ALGO, "name": name, "say": a.say, "circle": {**circle, "strokes": len(circle["strokes"])} if circle else None,
            **{n: spec[n] for n in ("cut", "shot", "seq_fps") if n in spec}, "src": str(clip.src), "fps": clip.fps, "start": clip.start, "count": clip.n,
            "k": k, **ends, "size": [clip.w, clip.h], "crop": [x, y, cw, ch], "roi": roi, "polygon": raw.tolist(), "grow": a.grow,
            "film_to_source": back.tolist()}
    W, H = map(int, size.split("x"))
    write_rgb(work / "crop.png", cv.resize(key[y:y + ch, x:x + cw], (W, H), interpolation=cv.INTER_CUBIC if W > cw else cv.INTER_AREA))
    look = np.clip(key, 0, 255).astype(np.uint8).copy()
    cv.polylines(look, [np.round(poly).astype(np.int32)], True, (255, 79, 58), max(2, round(3 * sc.u)), cv.LINE_AA)
    cv.rectangle(look, (x, y), (x + cw - 1, y + ch - 1), (255, 255, 255), max(1, round(sc.u)))
    write_rgb(work / "look.jpg", look, cv.IMWRITE_JPEG_QUALITY, 90)
    prompt = PROMPT.format(say=a.say.strip())
    (work / "prompt.txt").write_text(prompt + "\n", "utf-8")
    job = {name: {"kind": "img.ref", "refs": [str((work / "crop.png").resolve())], "prompt": prompt, "size": size, "quality": "high"}}
    (work / "job.json").write_text(json.dumps(job, ensure_ascii=False, indent=1) + "\n", "utf-8")
    (work / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1) + "\n", "utf-8")

    S, info, F = followed(clip, plan, poly, work, sc)
    inside = fill(poly, roi[2], roi[3], rx, ry) > 0
    far = np.linalg.norm(F.astype(np.float32), axis=3)[:, inside] / sc.u
    half, most = float(np.percentile(far, 50, axis=1).max()), float(np.percentile(far, 95, axis=1).max())
    log(f"跟住了：最少 {min(i[0] for i in info)} 个对应点；圈里自己动了 中位 {half:.1f} / 最多 {most:.1f} 像素")
    if half > MOVE_MAX:
        raise Unfit(f"圈里的东西自己在动（{half:.0f} 像素），一张关键帧传不准。退回整镜重拍。", "圈里的东西自己在动")
    if most > MOVE_MAX:
        print(f"注意：圈里有一部分在动（{most:.0f} 像素）。要改的是不动的那部分就继续；要改的正是在动的那部分，直接整镜重拍。")
    print("先自己看一遍这一镜，下面有一样就停下，整镜重拍：圈里或圈边有脸（只露出下巴也算）；要改的穿在人身上；有人、有手经过；光在变；"
          "要的不是整块换颜色，而是换花纹、改形状、加东西、擦东西。脚本认不出脸。")
    print(f"都没有才往下做。看 {work / 'look.jpg'}：红线要把要改的东西整个包住（没包住就加 --grow 1.2 重跑），白框是发给图片模型的那一块。\n"
          f"出图：gen.py <项目目录> {work / 'job.json'} {name}   改好后：circle_edit.py apply {work} --edited <图> -o …")
    return 0


def grown(poly, g, clip):
    c = (poly.min(0) + poly.max(0)) / 2
    return np.clip((poly - c) * g + c, 0, [clip.w - 1, clip.h - 1]).astype(np.float32)


def past_edge(poly, clip, sc):
    """圈碰到画面边的那几点往画外推。画面外还是同一件东西（衣服被画面切掉），镜头一移就露出来，也得改。"""
    out, far = poly.copy(), max(clip.w, clip.h) / 2
    for i, end in enumerate((clip.w - 1, clip.h - 1)):
        out[:, i] = np.where(poly[:, i] <= 3 * sc.u, -far, np.where(poly[:, i] >= end - 3 * sc.u, end + far, poly[:, i]))
    return out


# ---------------------------------------------------------------- apply
def guided(I, p, r, eps):
    """彩色导向滤波：把改动量 p 里的颗粒磨掉，但颜色换了的地方（手和袖子之间）不串色。I 为 RGB 0..1。"""
    k = (2 * r + 1, 2 * r + 1)
    b = lambda x: cv.blur(x, k)  # noqa: E731
    I, p = I.astype(np.float64), p.astype(np.float64)
    mI = b(I)
    C = np.stack([np.stack([b(I[..., i] * I[..., j]) - mI[..., i] * mI[..., j] for j in range(3)], -1) for i in range(3)], -2)
    C, out = np.linalg.inv(C + eps * np.eye(3)), np.empty_like(p)
    for c in range(3):
        mp = b(p[..., c])
        cov = np.stack([b(I[..., i] * p[..., c]) - mI[..., i] * mp for i in range(3)], -1)
        a = np.einsum("...ij,...j->...i", C, cov)
        out[..., c] = (b(a) * I).sum(-1) + b(mp - (a * mI).sum(-1))
    return out.astype(np.float32)


def align_edit(E, K, sc):
    """改好的裁块 E 对齐到原关键帧裁块 K：仿射 → 平滑的小位移 → 去整体色偏。返回 (E, 说明)。"""
    g = lambda x: blur(gray8(x), 1.2 * sc.u)  # noqa: E731
    h, w = K.shape[:2]
    M = np.eye(2, 3, dtype=np.float32)
    try:
        _, M = cv.findTransformECC(g(K), g(E), M, cv.MOTION_AFFINE, (3, 200, 1e-6), None, 5)
    except cv.error:
        log("改图和原图没法自动对齐，按没有位移处理")
    E = cv.warpAffine(E, M, (w, h), flags=cv.INTER_CUBIC | cv.WARP_INVERSE_MAP, borderMode=cv.BORDER_REPLICATE)
    f = cv.DISOpticalFlow_create(cv.DISOPTICAL_FLOW_PRESET_MEDIUM).calc(g(K), g(E), None)
    d = np.abs(blur(E - K, 2 * sc.u)).max(2)
    # 变了的地方一点都不信：新画的条纹、酥皮会被硬拽到原来的花纹上。只用没变的地方，由近到远往里推
    ok, s = cv.erode((d < 14).astype(np.uint8), sc.box(9)).astype(np.float32), w / 384 * 9
    got, full = np.zeros_like(f), np.zeros((h, w), np.float32)
    for i in range(6):
        q = blur(ok, s * 2 ** i)
        take = np.clip(q / .1, 0, 1) * (1 - full)
        got += blur(f * ok[..., None], s * 2 ** i) * (take / np.maximum(q, 1e-6))[..., None]
        full += take
    f = got / np.maximum(full, 1e-3)[..., None]
    X, Y = np.meshgrid(np.arange(w), np.arange(h))
    E = warp(E, X + f[..., 0], Y + f[..., 1], cv.INTER_CUBIC, cv.BORDER_REPLICATE)
    ok = np.abs(blur(E - K, 2 * sc.u)).max(2) < 25
    for _ in range(4):
        if ok.mean() < .2:
            raise Unfit("改回来的图和原图几乎处处不同（模型把整张重画了，或者拿错了图）。重新出一张；再不行就整镜重拍。")
        F = np.dstack([np.polyval(np.polyfit(E[..., c][ok].astype(np.float64), K[..., c][ok].astype(np.float64), 1), E[..., c]) for c in range(3)])
        ok = np.abs(blur(F - K, 2 * sc.u)).max(2) < 10
    return F.astype(np.float32), {"affine": M.tolist(), "shift": float(np.abs(f).max()), "same": float(ok.mean())}


def recolour(a, b, on):
    """b 能不能只由 a 的颜色算出来：整块一条颜色换算（二次，抗离群），返回每个像素差多少。"""
    x = a.reshape(-1, 3).astype(np.float64) / 255
    x = np.column_stack([np.ones(len(x)), x, x * x, x[:, 0] * x[:, 1], x[:, 1] * x[:, 2], x[:, 0] * x[:, 2]])
    y, on = b.reshape(-1, 3).astype(np.float64), on.reshape(-1)
    use = on
    for _ in range(6):
        c = np.linalg.solve(x[use].T @ x[use] + 1e-3 * np.eye(10), x[use].T @ y[use])
        r = np.abs(x @ c - y).max(1)
        use = on & (r < max(12, np.percentile(r[on], 70)))
    return r.reshape(a.shape[:2])


def repainted(K, E, keep, pc, sc):
    """整块换颜色时，同一种旧颜色到处都变成同一种新颜色，边线也还在原处。返回四个占比：
    新颜色对不上旧的、旧颜色对不上新的（擦掉花纹时只有这个大）、多出来的边线、不见了的边线。"""
    a, b = blur(K, 1.2 * sc.u), blur(E, 1.2 * sc.u)
    solid = cv.morphologyEx(keep, cv.MORPH_CLOSE, sc.disc(13))
    cv.drawContours(solid, cv.findContours(solid, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE)[0], -1, 1, -1)
    on = cv.erode(solid & pc, sc.disc(5)) > 0
    if on.sum() < 50:
        on = (solid & pc) > 0
    odd = [float((cv.morphologyEx(((r > 25) & on).astype(np.uint8), cv.MORPH_OPEN, sc.disc(5)) > 0).sum() / on.sum()) for r in (recolour(a, b, on), recolour(b, a, on))]
    ea, eb = (np.sqrt(sum(cv.Sobel(z, cv.CV_32F, *o, ksize=3, scale=.125) ** 2 for o in ((1, 0), (0, 1)))).max(2) for z in (a, b))
    for had, has in ((ea, eb), (eb, ea)):
        line = (has > 4) & on
        odd.append(float((line & (cv.dilate(had, sc.box(9)) < .35 * has)).sum() / max(line.sum(), 1)))
    return odd


def cut_share(changed, core, inside):
    """真正的改动（和圈里那块连着的）有多少落在 inside 外面。"""
    _, lab = cv.connectedComponents(changed)
    ids = np.unique(lab[core > 0])
    hit = np.isin(lab, ids[ids > 0])
    return float((hit & (inside == 0)).sum() / max(hit.sum(), 1))


def cmd_apply(a):
    work, out = Path(a.work), Path(a.out)
    plan = load_json(work / "plan.json", "plan 写的计划（先跑 plan）")
    if plan.get("algo") != ALGO:
        raise CtvError("这份计划是别的版本写的，重跑一次 plan。")
    not_taken(out)
    if a.cut_out:
        check_cut_out(plan, Path(a.cut_out))
    clip = Clip(plan["src"], plan["start"], plan["count"], plan["fps"], plan["seq_fps"] if "seq_fps" in plan else None)
    n, w, h, k = clip.n, clip.w, clip.h, plan["k"]
    sc, grow = Scale(w, h), a.grow or plan["grow"]
    if clip.yuv == (out.suffix == ""):
        raise CtvError("-o 写 .mkv（无损，建议）或 .mp4。" if clip.yuv else "这一镜要出图片序列：-o 写一个目录名，不带后缀。")
    poly = grown(np.float32(plan["polygon"]), grow, clip)
    S, info, F = followed(clip, plan, poly, work, sc)

    cx, cy, cw, ch = plan["crop"]
    rx, ry, rw, rh = plan["roi"]
    E = read_rgb(a.edited)
    if abs(E.shape[1] / E.shape[0] / (cw / ch) - 1) > .03:
        raise CtvError(f"改好的图是 {E.shape[1]}x{E.shape[0]}，和发出去的 crop.png 比例不同，对不回去。按 job.json 里的尺寸重新出。")
    key = clip.rgb(k)
    K = key[cy:cy + ch, cx:cx + cw]
    E = cv.resize(E, (cw, ch), interpolation=cv.INTER_AREA if E.shape[1] > cw else cv.INTER_CUBIC).astype(np.float32)
    E, rep = align_edit(E, K, sc)
    pc = fill(poly, cw, ch, cx, cy)

    # 关键帧上真的变了哪里
    lo, hi = 5, 13                                       # 改动量低于前者当没变，高于后者当变了
    D = guided(blur(K, .6 * sc.u) / 255, E - K, max(1, round(2 * sc.u)), 3e-4)
    m = np.abs(blur(D, 1.6 * sc.u)).max(2)
    changed = cv.morphologyEx((m > hi).astype(np.uint8), cv.MORPH_OPEN, sc.box(3))
    core = cv.morphologyEx(((m > hi) & (pc > 0)).astype(np.uint8), cv.MORPH_OPEN, sc.box(3))
    cnt, lab, st, _ = cv.connectedComponentsWithStats(core)
    keep = np.isin(lab, [i for i in range(1, cnt) if st[i, 4] >= 60 * sc.u ** 2]).astype(np.uint8)   # 小碎块是模型重画的杂点，不要
    area = float(keep.sum() / max(pc.sum(), 1))
    if area < .001:
        raise Unfit("圈里几乎没变：图片模型没照做，或者拿错了图。看一眼改好的图，重新出一张。")
    odd = repainted(K, E, keep, pc, sc)
    log("新颜色对不上旧颜色 {:.1f}%，反过来 {:.1f}%；多出来的边线 {:.1f}%，不见了的 {:.1f}%".format(*(100 * v for v in odd)))
    if max(odd[:2]) > REPAINT_MAX or max(odd[2:]) > EDGES_MAX:
        raise Unfit("改好的图里，花纹或形状和原来不一样了，不只是换颜色。退回整镜重拍。", "这次要改的不只是颜色，花纹或形状也变了")
    A = smooth(m, lo, hi) * blur(cv.dilate(keep, sc.disc(15)).astype(np.float32), 2 * sc.u)
    cut = cut_share(changed, keep, pc)
    stray = float(((changed > 0) & (pc == 0)).sum() / max((pc == 0).sum(), 1))

    big = cv.copyMakeBorder(A, cy - ry, rh - (cy - ry) - ch, cx - rx, rw - (cx - rx) - cw, cv.BORDER_CONSTANT)
    spot = big > .5
    mv = [float(np.percentile(np.linalg.norm(f[spot].astype(np.float32), axis=1), 95)) / sc.u for f in F] if spot.any() else [0.]
    log(f"真正变了的占圈内 {area * 100:.0f}%；伸到圈外 {cut * 100:.0f}%；改动处自己动了最多 {max(mv):.1f} 像素")

    # 逐帧传播：只在圈的窗口里算
    frames, holes, rim, pad = clip.raw.copy(), [(0., 0.)] * n, [0.] * n, 12 * sc.u + 4
    wide = past_edge(poly, clip, sc)
    for t in range(n):
        ring = move(S[t], wide)
        x0, y0 = (np.maximum(np.floor(ring.min(0) - pad), 0) // 2 * 2).astype(int)
        x1, y1 = (np.minimum(np.ceil((ring.max(0) + pad) / 2) * 2, [w // 2 * 2, h // 2 * 2])).astype(int)
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue                                     # 圈整个出画了
        bw, bh = x1 - x0, y1 - y0
        X, Y = np.meshgrid(np.arange(x0, x1, dtype=np.float32), np.arange(y0, y1, dtype=np.float32))
        Q = np.linalg.inv(S[t])
        zx, zy = Q[0, 0] * X + Q[0, 1] * Y + Q[0, 2], Q[1, 0] * X + Q[1, 1] * Y + Q[1, 2]
        f = F[t].astype(np.float32)
        mx, my = (z - warp(f[..., i], zx - rx, zy - ry) for i, z in enumerate((zx, zy)))    # t 帧像素 → 关键帧位置
        qx, qy = np.clip(mx, cx, cx + cw - 1) - cx, np.clip(my, cy, cy + ch - 1) - cy              # 裁块外面照着最边上那一行接
        past = np.maximum(np.abs(mx - np.clip(mx, 0, w - 1)), np.abs(my - np.clip(my, 0, h - 1)))  # 关键帧里没有的：离画面边多远
        pt = fill(ring, bw, bh, x0, y0)
        edge = np.zeros((bh + 2, bw + 2), np.uint8)
        edge[1:-1, 1:-1] = pt
        for side, at_edge in (((0, slice(None)), y0 == 0), ((-1, slice(None)), y1 >= h - 1), ((slice(None), 0), x0 == 0), ((slice(None), -1), x1 >= w - 1)):
            if at_edge:                                  # 圈贴着画面边：那一边不羽化
                edge[side] = cv.copyMakeBorder(pt, 1, 1, 1, 1, cv.BORDER_REPLICATE)[side]
        soft = np.clip(cv.distanceTransform(edge, cv.DIST_L2, 5)[1:-1, 1:-1] / (10 * sc.u), 0, 1)
        al = np.clip(warp(A, qx, qy, cv.INTER_LINEAR, cv.BORDER_REPLICATE), 0, 1) * smooth(soft, 0, 1)
        rim[t] = float(past[al > .5].max(initial=0)) / sc.u
        I = clip.rgb(t)[y0:y1, x0:x1]
        if t != k:                                       # 挡在前面的东西（走过的人、后加的线）留原片
            Kt = warp(key, mx, my, cv.INTER_LINEAR, cv.BORDER_REPLICATE)
            It = blur(I, .5 * sc.u)
            e = np.maximum(It - cv.dilate(Kt, sc.box(3)), cv.erode(Kt, sc.box(3)) - It).max(2)   # 允许错开 1 像素
            occ = smooth(e, 22, 48) * (past < 1)                  # 关键帧里没有的那一条没法比，当没挡
            seed = cv.morphologyEx((occ > .5).astype(np.uint8), cv.MORPH_OPEN, np.ones((max(2, round(2 * sc.u)),) * 2, np.uint8))
            on, al = al > .5, al * (1 - occ * (cv.dilate(seed, sc.box(5)) > 0))
            holes[t] = hole(on, al, sc)
        d = warp(D, qx, qy, cv.INTER_CUBIC, cv.BORDER_REPLICATE)
        clip.paint(frames[t], (x0, y0, bw, bh), d * al[..., None], pt)
        untouched(clip, frames[t], t, (x0, y0, bw, bh), pt)

    torn = max(range(n), key=lambda t: holes[t][1])
    looks = every_frame(clip, frames, S, poly, work / "frames")
    sheet(clip, frames, S, (0, k, n // 2, torn, n - 1), plan, work / "sheet.jpg")
    full = clip.raw[k].copy()                            # 整镜重拍时可以当首帧或参考的那一张
    frames_key = frames[k]
    clip.raw = np.stack([frames_key])
    write_rgb(work / "key_edited.png", clip.rgb(0))
    clip.raw = np.stack([full])

    why, tip, because = [], "", ""
    if max(mv) > MOVE_MAX:
        why.append(f"改动的地方自己在动（{max(mv):.0f} 像素），一张关键帧传不准，会漏改")
        tip, because = "退回整镜重拍", "圈里的东西自己在动"
    if holes[torn][1] > HOLE_MAX or max(h[0] for h in holes) > HOLE_SHARE:
        why.append(f"改动上破了洞：最差是第 {torn} 帧，有 {holes[torn][0] * 100:.1f}% 没贴上，露出原来的样子（光变了、被挡住，或者那里自己变了形）")
        tip, because = "退回整镜重拍", because or "有东西从前面经过，或者光在变"
    if max(rim) > RIM_MAX:
        why.append(f"要改的东西被画面边切掉了一截，镜头移开后又露出 {max(rim):.0f} 像素，那一截在圈的那一帧里没有")
        tip, because = "退回整镜重拍", because or "要改的东西有一截在画面外，镜头一移才露出来"
    if cut > CUT_MAX:
        more = next((g for g in (1.1, 1.2, 1.3, 1.4, 1.5, 1.6) if g > grow and cut_share(changed, keep, fill(grown(np.float32(plan["polygon"]), g, clip), cw, ch, cx, cy)) <= CUT_MAX), None)
        why.append(f"圈画小了：改动有 {cut * 100:.1f}% 伸到圈外被切断")
        tip = tip or (f"加 --grow {more} 再跑一次 apply，不用重新出图" if more else "重跑 plan，用 --polygon 把要改的东西整个包进来")
    if stray > REDRAWN_MAX:
        why.append("改好的图连圈外也变了一大片，模型可能重画了整张")
        tip = tip or "重新出一张"
    if not why:                                          # 全部通过才落成素材
        clip.write(np.concatenate([*beside_raw(plan, clip, "head"), frames, *beside_raw(plan, clip, "tail")]), out)
    report = {"usable": not why, "why": why, "next": tip, "out": None if why else str(out.resolve()), "edited": str(Path(a.edited).resolve()), "repainted": [round(v, 4) for v in odd], "grow": grow,
              "changed_in_circle": round(area, 4), "cut_off": round(cut, 4), "own_motion_px": round(max(mv), 2), "holes": holes, "rim_px": round(max(rim), 1),
              "least_matches": int(min(i[0] for i in info)), "align": rep, "polygon": poly.tolist(), "track": S.tolist()}
    (work / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", "utf-8")
    if why:
        print(f"没有写新素材。坏在哪看 {work / 'sheet.jpg'} 和 {work / 'frames'}（{looks} 张，每格左上角是帧号）。", flush=True)
        raise Unfit("不该直接用：" + "；".join(why) + f"。{tip}。", because)
    print(f"新素材 {out}（改了 {n} 帧）；改前改后对照 {work / 'sheet.jpg'}。\n"
          f"交片前逐帧看一遍 {work / 'frames'}（{looks} 张，每格左上角是帧号）：有一帧破洞、错位、露出原来的样子，就当它没过。", flush=True)
    if a.cut_out:
        write_cut(plan, clip, out, Path(a.cut_out))
    return 0


def beside_raw(plan, clip, side):
    """邻镜漏进了这一镜的画面：把邻镜剩下的帧原样接在新素材的头或尾，剪辑表里每一镜的长度就都不用动。"""
    nb = plan["beside"].get(side)
    if not nb:
        return []
    n = plan[side]
    rest = Clip(clip.src, nb["in"] if side == "head" else nb["in"] + n, nb["frames"] - n, plan["fps"], plan.get("seq_fps"))
    return [rest.raw]


def every_frame(clip, frames, S, poly, out: Path) -> int:
    """改过的每一帧，圈附近的裁块，十二帧拼一张。抽几帧看会漏掉只坏一帧的。"""
    out.mkdir(exist_ok=True)
    for old in out.glob("*.jpg"):
        old.unlink()
    lo, hi = poly.min(0), poly.max(0)
    w, h = np.minimum((hi - lo) * 1.2, [clip.w, clip.h]).astype(int)
    k = min(300 / w, 300 / h)
    size, raw, cells = (max(1, round(w * k)), max(1, round(h * k))), clip.raw, []
    clip.raw = frames
    for t in range(clip.n):
        c = move(S[t], [(lo + hi) / 2])[0]
        x, y = int(np.clip(c[0] - w / 2, 0, clip.w - w)), int(np.clip(c[1] - h / 2, 0, clip.h - h))
        im = cv.resize(clip.rgb(t)[y:y + h, x:x + w], size, interpolation=cv.INTER_AREA if k < 1 else cv.INTER_CUBIC)
        im = np.ascontiguousarray(np.clip(im, 0, 255).astype(np.uint8))
        for color, wide in (((0, 0, 0), 4), ((255, 255, 255), 1)):
            cv.putText(im, str(t), (6, 20), cv.FONT_HERSHEY_SIMPLEX, .6, color, wide, cv.LINE_AA)
        cells.append(cv.copyMakeBorder(im, 0, 4, 0, 4, cv.BORDER_CONSTANT, value=(255, 255, 255)))
    clip.raw = raw
    pages = range(0, len(cells), 12)
    for i, a in enumerate(pages):
        page = cells[a:a + 12] + [np.full_like(cells[0], 255)] * (a + 12 - len(cells))
        write_rgb(out / f"{i + 1:02d}.jpg", np.vstack([np.hstack(page[r:r + 4]) for r in (0, 4, 8)]), cv.IMWRITE_JPEG_QUALITY, 88)
    return len(pages)


def hole(on, al, sc):
    """该贴改动的地方 on 里没贴上的：占多少，最大一块多大（按短边 720 算的像素）。压在上面的细线不算。"""
    miss = cv.morphologyEx((on & (al < .5)).astype(np.uint8), cv.MORPH_OPEN, sc.disc(7))
    if not miss.any():
        return 0., 0.
    st = cv.connectedComponentsWithStats(miss)[2]
    return round(float(miss.sum() / on.sum()), 4), round(float(st[1:, 4].max()) / sc.u ** 2, 1)


def untouched(clip, new, t, box, pt):
    """圈外一个数都没动；动了是程序写错了，不输出。"""
    x, y, w, h = box
    diff = new != clip.raw[t]
    inside = np.zeros((clip.h, clip.w), np.uint8)
    inside[y:y + h, x:x + w] = pt
    if clip.yuv:
        # ponytail: 色度只在 2x2 全在圈里时才改，所以拿缩小后的圈去查就够
        small = inside[::2, ::2]
        bad = (diff[:clip.h] & (inside == 0)).any() or (diff[clip.h:].reshape(2, clip.h // 2, clip.w // 2) & (small == 0)).any()
    else:
        bad = (diff.any(2) & (inside == 0)).any()
    if bad:
        raise CtvError(f"内部错误：镜内第 {t} 帧圈外被动到了，不输出。")


def sheet(clip, frames, S, when, plan, path):
    """上排改前、下排改后：开头、圈的那一帧、中间、贴得最差的一帧、结尾，跟着圈走的裁块。"""
    x, y, w, h = plan["crop"]
    H = 420
    rows, raw = [], clip.raw
    for which in (raw, frames):
        clip.raw, row = which, []
        for t in sorted(set(when)):
            c = move(S[t], [[x + w / 2, y + h / 2]])[0]
            x0, y0 = int(np.clip(c[0] - w / 2, 0, clip.w - w)), int(np.clip(c[1] - h / 2, 0, clip.h - h))
            row.append(cv.resize(clip.rgb(t)[y0:y0 + h, x0:x0 + w], (round(w * H / h), H), interpolation=cv.INTER_AREA))
        rows.append(np.hstack(row))
    clip.raw = raw
    write_rgb(path, np.vstack([rows[0], np.full((8, rows[0].shape[1], 3), 255, np.float32), rows[1]]), cv.IMWRITE_JPEG_QUALITY, 90)


def check_cut_out(plan, out: Path):
    if not plan.get("cut"):
        raise CtvError("plan 时没给剪辑表，不能写 --cut-out：自己在剪辑表里把这一镜的素材换掉。")
    if out.exists():
        raise CtvError(f"{out} 已经在了；剪辑表每一版另存，换个名字。")
    if out.resolve().parent != Path(plan["cut"]).parent:
        raise CtvError("--cut-out 要和原来的剪辑表放在同一个目录（里面的相对路径按它算）。")


def write_cut(plan, clip, src: Path, out: Path):
    cut = load_json(plan["cut"], "剪辑表")
    head, tail = plan["beside"].get("head"), plan["beside"].get("tail")
    at = {plan["shot"]: head["frames"] if head else 0}
    if head:
        at[head["id"]] = 0
    if tail:
        at[tail["id"]] = at[plan["shot"]] + plan["count"] - plan["head"] - plan["tail"]
    for s in cut["shots"]:
        if str(s.get("id")) in at:
            s["src"], s["in"] = os.path.relpath(src.resolve(), out.resolve().parent), at[str(s["id"])]
            s.pop("seq_fps", None)
    m = re.fullmatch(r"cut_(.+)", out.stem)
    if m and "version" in cut:
        cut["version"] = m[1]
    out.write_text(json.dumps(cut, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(f"新剪辑表 {out}：换了 {plan['shot']} 的素材" + "".join(f"，{b['id']} 有几帧是同一个画面，也指到这份素材" for b in (head, tail) if b) + "；每一镜的长度没动。")


# ---------------------------------------------------------------- check
def pcm(path):
    if astream(probe(path)) is None:
        return None
    r = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-i", str(path), "-map", "0:a:0", "-ac", "2", "-ar", "48000", "-f", "s16le", "-"], capture_output=True)
    if r.returncode:
        raise CtvError(f"读不出 {path} 的声音：{r.stderr.decode(errors='replace').strip()[:200]}")
    return np.frombuffer(r.stdout, np.int16).astype(np.float32) / 32768


def on_film(plan, shots, ids, size):
    """圈的那一帧：在成片里可能是第几帧，和成片像素 → 原片像素的变换。"""
    if plan.get("circle"):                               # 圈就画在成片上
        at, M, (w, h) = [plan["circle"]["frame"]], np.float64(plan["film_to_source"]), plan["circle"].get("size") or size
    else:
        k, spec = plan["k"] - plan["head"], {"size": size, "fit": "cover", "push": [1, 1], "j": 0, "n": 1}     # 没有剪辑表：当它铺满画面
        if plan.get("cut"):
            spec, ids = shot_in_cut(plan["cut"], None, plan["shot"]), [plan["shot"]] if plan["shot"] in shots else ids
            k = spec["j"] = min(range(spec["n"]), key=lambda j: abs(j * spec["count"] // spec["n"] - k))
        at, M, (w, h) = [shots[i][0] + k for i in ids], film_to_source(spec, *plan["size"]), spec["size"]
    return at, M @ np.diag([w / size[0], h / size[1], 1.])


def landed(plan, work: Path, old, new, at, back, size, n) -> float:
    """圈的那一帧上，该有的改动（key_edited.png 减原片）在新旧两版的差里占多少：1 是全改上了，0 是没改。"""
    i, best = min(plan["k"], plan["count"] - 2), 0.
    want = read_rgb(work / "key_edited.png").astype(np.float32) - Clip(plan["src"], plan["start"] + i, 2, plan["fps"], plan.get("seq_fps")).rgb(plan["k"] - i)
    want = cv.warpPerspective(want, np.linalg.inv(back), tuple(size))
    want[np.abs(want).max(2) <= 8] = 0
    for f in at:
        if 0 <= f < n:
            j = min(f, n - 2)
            got = Clip(new, j, 2).rgb(f - j) - Clip(old, j, 2).rgb(f - j)
            best = max(best, float((got * want).sum() / max((want ** 2).sum(), 1e-6)))
    return best


def cmd_check(a):
    plan, report = load_json(Path(a.work) / "plan.json", "计划"), load_json(Path(a.work) / "report.json", "apply 的结果")
    tl = load_json(a.timeline, "镜头表")
    ids = set(a.shots.split(",")) if a.shots else {str(plan.get("shot"))}
    shots = {str(s.get("id")): (int(s["start"]), int(s["end"])) for s in tl.get("shots") or []}
    if not ids <= set(shots):
        raise CtvError(f"镜头表里没有 {'、'.join(sorted(ids - set(shots)))}。没有剪辑表时用 --shots 写这一版改了哪几镜。")
    old, new = (vstream(probe(p)) for p in (a.old, a.new))
    if old is None or new is None:
        raise CtvError("--old / --new 要是两版成片。")
    bad = []
    size = [int(old["width"]), int(old["height"])]
    if [int(new["width"]), int(new["height"])] != size or abs(ratio(old["avg_frame_rate"]) - ratio(new["avg_frame_rate"])) > 1e-3:
        raise CtvError("两版的画幅或帧率不一样，不是只换了一镜。")
    # 圈在成片画面里走过的地方，整个留出来不比
    at, back = on_film(plan, shots, ids, size)
    lay, ring = np.linalg.inv(back), np.float32(report["polygon"])
    own = str(plan.get("shot"))
    mask = np.ones((size[1], size[0]), np.uint8)
    for M in report["track"]:
        cv.fillConvexPoly(mask, cv.convexHull(np.round(move(lay @ np.float64(M), ring)).astype(np.int32)), 0)
    mask = cv.erode(mask, np.ones((max(3, round(min(size) / 30)),) * 2, np.uint8))     # 推近、编码块的余量
    n, rest, around, seen = 0, [], [], {}
    edges = {own: (shots[own][0], shots[own][1])} if own in shots else {i: shots[i] for i in ids}
    wide = {i: (a - plan["head"], b + plan["tail"]) for i, (a, b) in edges.items()}       # 真正改到的范围
    A, B = decode(a.old, pix="gray"), decode(a.new, pix="gray")
    for x, y in zip(A, B):
        hit = next((i for i in ids if shots[i][0] <= n < shots[i][1]), None)
        d = np.abs(blur(x.astype(np.float32) - y, max(1., min(size) / 480)))      # 颗粒每次压缩都不一样，抹掉再比
        if any(a - EDGE - 1 <= n <= b + EDGE for a, b in wide.values()):
            seen[n] = small(x)
        if hit is None and any(a <= n < b for a, b in wide.values()):
            hit = own
        if hit is None:
            rest.append(float(d.mean()))
        elif hit == own:
            around.append(float(d[mask > 0].mean()))
        n += 1
    left = next(A, None) is not None or next(B, None) is not None
    print(f"帧数：{n} 帧" + ("，两版不一样长" if left else "，两版一样"))
    if left:
        bad.append("帧数变了")
    got = landed(plan, Path(a.work), a.old, a.new, at, back, size, n) if n > 1 else 0.
    print(f"圈里：该有的改动看得到 {got * 100:.0f}%")
    if got < LANDED_MIN:
        bad.append("圈里没有变，可能合成时用了旧剪辑表，或者 --new 指到了旧成片")
    for what, v in (("别的镜头", rest), ("这一镜圈外", around)):
        if v:
            print(f"{what}：和上一版平均差 {np.mean(v):.2f}，最多的一帧 {max(v):.2f}（0–255，抹掉颗粒后比；重新编码自己就有零点几）")
            if max(v) > a.limit:
                bad.append(f"{what}也变了")
    for i, (s, e) in wide.items():
        for word, last, path in (("前", s, range(s - 1, s - 1 - EDGE, -1)), ("后", e - 1, range(e, e + EDGE))):
            near = [seen[t] for t in path if t in seen]
            m = leak(seen[last], near) if last in seen else 0
            if m and m < EDGE:
                print(f"{i} {word}面还有 {m} 帧是同一个画面，没改到")
                bad.append(f"{i} {word}面切镜的地方会闪一下")
            elif m:
                print(f"注意：{i} {word}面一直是同一个画面，那里没有跟着变")
    if own in edges:                                     # 漏进邻镜的那几帧：邻镜还指着旧素材就没改到
        s, e = edges[own]

        def inside(t, i):                                # 成片第 t 帧 = 镜内第 i 帧：圈里新旧差多少
            j, on = min(t, n - 2), fill(move(lay @ np.float64(report["track"][i]), ring), *size) > 0
            return float(np.abs(Clip(a.new, j, 2).rgb(t - j) - Clip(a.old, j, 2).rgb(t - j))[on].mean()) if on.any() else 0.
        still = []
        for t0, i0, more in ((s, plan["head"], range(-plan["head"], 0)), (e - 1, plan["count"] - plan["tail"] - 1, range(1, plan["tail"] + 1))):
            usual = inside(t0, i0) if more else 0        # 和切点这边挨着的那一帧比
            still += [t0 + m for m in more if usual > 1 and 0 <= t0 + m < n and inside(t0 + m, i0 + m) < usual * LANDED_MIN]
        if still:
            print(f"第 {'、'.join(map(str, still))} 帧还是这一镜的画面，圈里却没有变")
            bad.append(f"{own} 切镜的地方会闪一下")
    p, q = pcm(a.old), pcm(a.new)
    if (p is None) != (q is None):
        bad.append("声音没了" if q is None else "多出了声音")
    elif p is not None:
        m = min(len(p), len(q))
        e, s = float(np.sqrt(np.mean((p[:m] - q[:m]) ** 2))), float(np.sqrt(np.mean(p[:m] ** 2)))
        print(f"声音：差值 {20 * math.log10(max(e, 1e-6)):.0f} dB（原声 {20 * math.log10(max(s, 1e-6)):.0f} dB），长度差 {abs(len(p) - len(q)) / 96000 * 1000:.0f} 毫秒")
        if e > max(s * .03, 1e-4) or abs(len(p) - len(q)) > 96000 * .05:
            bad.append("声音变了")
    print("结果：" + (f"{len(bad)} 项 FAIL（{'；'.join(bad)}）" if bad else "PASS"))
    return 1 if bad else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan", help="取圈、核对画面、看能不能改，写出给图片模型的裁块")
    p.add_argument("--circle", help="板子给的带圈图路径，照抄")
    p.add_argument("--polygon", help='没有带圈图时："x,y x,y x,y"，原片像素')
    p.add_argument("--stroke", type=int, help="他画了几个圈时，这次改第几个（从 1 数）")
    p.add_argument("--cut", help="他圈的那一版的剪辑表")
    p.add_argument("--shot", help="镜头号（默认按圈在哪一帧自己找）")
    p.add_argument("--src")
    p.add_argument("--start", type=int, help="这一镜在原片的第一帧")
    p.add_argument("--end", type=int, help="最后一帧（含）")
    p.add_argument("--key", type=int, help="圈画在原片的第几帧")
    p.add_argument("--say", required=True, help="只改什么，写具体（谁的什么、改成什么样）")
    p.add_argument("--grow", type=float, default=1.0, help="把圈放大几倍（1–1.6）")
    p.add_argument("--name", help="出图任务名（默认取目录名）")
    p.add_argument("-o", "--out", required=True, help="工作目录，如 study/circle/lamp")
    p.set_defaults(fn=cmd_plan)
    p = sub.add_parser("apply", help="把改好的图传到整镜")
    p.add_argument("work", help="plan 的工作目录")
    p.add_argument("--edited", required=True, help="改好的裁块（和 crop.png 同比例）")
    p.add_argument("--grow", type=float)
    p.add_argument("--cut-out", help="另存的新剪辑表")
    p.add_argument("-o", "--out", required=True, help="新素材：.mkv / .mp4，或图片序列目录")
    p.set_defaults(fn=cmd_apply)
    p = sub.add_parser("check", help="新旧两版比一遍")
    p.add_argument("work")
    p.add_argument("--old", required=True)
    p.add_argument("--new", required=True)
    p.add_argument("--timeline", required=True, help="新一版的镜头表")
    p.add_argument("--shots", help="这一版改了哪几镜，逗号隔开（默认只有圈的那一镜）")
    p.add_argument("--limit", type=float, default=1.0, help="没改的地方每帧平均差超过多少算变了")
    p.set_defaults(fn=cmd_check)
    a = ap.parse_args(argv)
    if getattr(a, "grow", None) is not None and not 1 <= a.grow <= 1.6:
        raise CtvError("--grow 写 1 到 1.6 之间的数。")
    try:
        if not OPEN and a.fn is not cmd_check:
            raise Unfit("只改圈里这条路没有打开。退回整镜重拍。", "现在还不能保证只改这一处、别处不走样")
        return a.fn(a)
    except Unfit as e:
        print(f"这条路走不通：{e}", file=sys.stderr)
        if e.because:
            print(f"对他说：这处要整镜重拍，因为{e.because}。", file=sys.stderr)
        return 3


if __name__ == "__main__":
    run_main(main)
