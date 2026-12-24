#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""circle_edit.py — 他圈了一处、说了一句：改视频的模型改这一镜，只把圈里变了的那块贴回原片（references/circle.md）。

三步：
  circle_edit.py plan  --circle <带圈图.jpg> --cut cuts/cut_v2.json --say "<改什么>" -o study/circle/<名>
  （改视频：gen.py . study/circle/<名>/job.json <名>，走 vid.edit 的路由）
  circle_edit.py apply study/circle/<名> --edited gen/<供应商>/<名>-1.mp4 -o shots/<镜>_<名>_v3.mkv [--cut-out cuts/cut_v3.json]
  （合成新一版）
  circle_edit.py check study/circle/<名> --old out/v2.mp4 --new out/v3.mp4 --timeline out/timeline.json

plan   从带圈图旁边的意见账里取他画的那一圈（不用抄坐标），对着这一镜的原片核对画面、换算成原片像素。
       写出 clip.mp4（送去改的这一镜）、job.json、look.jpg、plan.json。
       没有剪辑表：--src F --start A --end B（起止帧，含）[--key K]，K 是圈画在原片的哪一帧。
       没有带圈图：--polygon "x,y x,y x,y"（原片像素）。画了几个圈：--stroke N 挑一个。圈小了：--grow 1.2。
apply  模型会把整个画面带得偏一点色、抹掉颗粒，所以不整镜换：逐帧对好颜色，从圈里那块改动出发前后跟着走，
       只贴这一块，补上原片的颗粒。别处的像素不参与计算。改过的每一帧在 frames/，交片前逐帧看。
       切镜的地方和剪辑表差几帧时，邻镜里那几帧也一起改。
       yuv420p 的视频出无损 .mkv（或 .mp4）；图片序列、别的格式、帧率和剪辑表不同的，出 PNG 序列目录。
       没通过就不写新素材；-o 的名字已经在了会停下，不替换。
       --cut-out 另存一份剪辑表，换成新素材，每一镜的长度、推拉、叠层、字幕、声音都不动。
check  新旧两版逐帧比：圈里改上了没有，帧数、声音、别的镜头、圈外有没有被带着变，切镜前后有没有漏改的帧。最后一行「结果：PASS / FAIL」。

退出码：0 可以用；3 这条路走不通（模型没照做、把别处也改了、有几帧没改到、圈住大半个画面），打印原因和下一步；
        1 参数、文件或环境错误；check 没过也是 1。
依赖 ffmpeg；圈外「不参与计算」说的是这一步的输出，整片重新编码成 mp4 后不会逐像素相同，别对人这么说。
"""
from __future__ import annotations

import argparse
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
from _media import (FFMPEG, CtvError, Source, astream, decode, probe, ratio,  # noqa: E402
                    run_main, src_kind, vstream)

ALGO = "circle-3"      # 换算法就改它，旧计划作废
INK_W = 6              # 板子上圈的笔宽（client/src/00-head.js）
EDIT_MIN, EDIT_MAX = 49, 1081                            # 送去改的帧数：2–45 秒，按 24 帧算；个数要是 4 的倍数加 1，不然少回来几帧（实测 100 帧回来 97 帧）
EDIT_MB = 15           # clip.mp4 最大多少 MB；直接装进请求里送，实测 14 MB 收
EDIT_RATIOS = (21 / 9, 16 / 9, 4 / 3, 1, 3 / 4, 9 / 16)  # 模型只出这几种画幅，别的先补黑边再裁回来
CHANGED = 16           # 对好颜色以后，差多少算变了（0–255）
STRONG = .4            # 一块改动至少要有圈里那块的几成强，才算同一处；小走样都在它以下
DRIFT = 12             # 模型重画时线条会挪开几个像素（眼神、发梢、影子边）；挪这么远以内就对得上的不算改动（按短边 720 算的像素）
STEP = 20              # 要改的东西两帧之间最多挪多远（按短边 720 算的像素）
MISSED_MAX = 120       # 挨着的、一样强的改动没贴上的有多大（按短边 720 算的像素），就会看到原来的样子闪出来
REDRAWN_MAX = .25      # 圈外也变了这么大一片：模型把整镜重画了，对不上原片
LANDED_MIN = 0.3       # 圈里该有的改动，成片里看得到多少才算改上了；改上了接近 1，拿错剪辑表是 0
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


# ---------------------------------------------------------------- 送去改的那一段
PROMPT = "严格编辑视频1：只改这一处：{say}。改好的样子从第一帧到最后一帧都一样。人物、脸、衣服、其他东西、背景、光、镜头和所有动作都保持原样。"


def canvas_for(w, h):
    """模型只出几种画幅：差得多的补黑边凑到最近的一种。返回画布宽高和画面在里面的位置。"""
    r = w / h
    near = min(EDIT_RATIOS, key=lambda x: abs(math.log(x / r)))
    if abs(near / r - 1) < .015:
        return w, h, 0, 0
    W, H = (w, round(w / near)) if near < r else (round(h * near), h)
    W, H = W + W % 2, H + H % 2
    return W, H, (W - w) // 2, (H - h) // 2


def write_clip(clip, out: Path) -> dict:
    """这一镜一帧不差地写成 24 帧的 mp4；不够 2 秒、个数不对的，尾巴停在最后一帧补齐。"""
    if clip.n > EDIT_MAX:
        raise Unfit("这一镜超过 45 秒，送不进去。先在剪辑表里把它切成两镜，各改各的；或者整镜重拍。", "这一镜太长")
    W, H, x, y = canvas_for(clip.w, clip.h)
    n = max(EDIT_MIN, clip.n + (1 - clip.n) % 4)
    small = min(1., 1080 / min(W, H))
    vf = f"scale={round(W * small / 2) * 2}:{round(H * small / 2) * 2}:flags=lanczos:out_color_matrix=bt709,setsar=1"
    for crf in ("14", "18", "22", "26"):
        p = subprocess.Popen([FFMPEG, "-v", "error", "-y", "-nostdin", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-framerate", "24", "-i", "pipe:0",
                              "-vf", vf, "-c:v", "libx264", "-crf", crf, "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                              "-movflags", "+faststart", str(out)], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            for t in range(n):
                if t < clip.n:
                    f = np.zeros((H, W, 3), np.uint8)
                    f[y:y + clip.h, x:x + clip.w] = np.rint(clip.rgb(t))
                p.stdin.write(f.tobytes())
        except BrokenPipeError:
            pass
        err = p.communicate()[1]
        if p.returncode:
            raise CtvError(f"写不出 {out}：{err.decode(errors='replace').strip()[:300]}")
        if out.stat().st_size <= EDIT_MB * 1e6:
            return {"canvas": [W, H, x, y], "sent": n}
    raise Unfit(f"这一镜压到最小还有 {out.stat().st_size / 1e6:.0f} MB，送不进去。切成两镜各改各的，或者整镜重拍。", "这一镜太长")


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
    if cv.contourArea(poly) < (12 * sc.u) ** 2:
        raise Unfit("圈太小了，里面看不出要改什么。用 --polygon 把整个要改的东西包进来，或者整镜重拍。")
    if cv.contourArea(poly) > .6 * clip.w * clip.h:
        raise Unfit("圈住了大半个画面，不算局部改。退回整镜重拍。", "要改的地方占了大半个画面")
    work.mkdir(parents=True, exist_ok=True)
    name = a.name or re.sub(r"[^A-Za-z0-9_-]+", "-", work.name).strip("-") or "circle"
    sent = write_clip(clip, work / "clip.mp4")
    plan = {"algo": ALGO, "name": name, "say": a.say, "circle": {**circle, "strokes": len(circle["strokes"])} if circle else None,
            **{n: spec[n] for n in ("cut", "shot", "seq_fps") if n in spec}, "src": str(clip.src), "fps": clip.fps, "start": clip.start, "count": clip.n,
            "k": k, **ends, **sent, "size": [clip.w, clip.h], "polygon": raw.tolist(), "grow": a.grow, "film_to_source": back.tolist()}
    look = np.clip(key, 0, 255).astype(np.uint8).copy()
    cv.polylines(look, [np.round(poly).astype(np.int32)], True, (255, 79, 58), max(2, round(3 * sc.u)), cv.LINE_AA)
    write_rgb(work / "look.jpg", look, cv.IMWRITE_JPEG_QUALITY, 90)
    short = min(sent["canvas"][:2])
    job = {name: {"kind": "vid.edit", "video": str((work / "clip.mp4").resolve()), "prompt": PROMPT.format(say=a.say.strip().rstrip("。.")),
                  "resolution": "1080p" if short > 800 else "720p" if short > 560 else "480p"}}
    (work / "job.json").write_text(json.dumps(job, ensure_ascii=False, indent=1) + "\n", "utf-8")
    (work / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(f"看 {work / 'look.jpg'}：红线要把要改的东西整个包住（没包住就加 --grow 1.2 重跑）。包进来一点别的没关系，没变的不会贴。\n"
          f"改视频：gen.py <项目目录> {work / 'job.json'} {name}   改好后：circle_edit.py apply {work} --edited <视频> -o …")
    return 0


def grown(poly, g, clip):
    c = (poly.min(0) + poly.max(0)) / 2
    return np.clip((poly - c) * g + c, 0, [clip.w - 1, clip.h - 1]).astype(np.float32)


# ---------------------------------------------------------------- apply
def disc(r):
    return cv.getStructuringElement(cv.MORPH_ELLIPSE, (2 * max(1, round(r)) + 1,) * 2)


def edited_frames(path, plan):
    """改好的视频 → 和原片同样大小的 RGB 帧，补上去的尾巴和黑边都裁掉。"""
    W, H, x, y = plan["canvas"]
    w, h = plan["size"]
    vs = vstream(probe(path)) if Path(path).is_file() else None
    if vs is None:
        raise CtvError(f"{path} 不是视频。--edited 写 gen.py 出的那个 mp4。")
    if abs(int(vs["width"]) / int(vs["height"]) / (W / H) - 1) > .03:
        raise CtvError(f"改好的视频是 {vs['width']}x{vs['height']}，和送去的 {W}x{H} 画幅不同，对不回去。是不是拿错了文件。")
    n = 0
    for f in decode(path, pix="rgb24"):
        if n < plan["count"]:
            yield cv.resize(f, (W, H), interpolation=cv.INTER_AREA if f.shape[1] > W else cv.INTER_CUBIC)[y:y + h, x:x + w].astype(np.float32)
        n += 1
    if n != plan["sent"]:
        raise CtvError(f"送去 {plan['sent']} 帧，回来 {n} 帧，对不上原片的动作。重新跑一次 gen.py；还这样就整镜重拍。")


def tone(o, e, u):
    """模型会把整个画面带偏一点。照没改的地方把 e 的颜色拉回 o：先一个整体的颜色变换，再一层慢慢变的底。"""
    f = max(1, round(4 * u / 1.5))
    so, se = (cv.resize(x, None, fx=1 / f, fy=1 / f, interpolation=cv.INTER_AREA) for x in (o, e))
    X = np.concatenate([se.reshape(-1, 3), np.full((se.shape[0] * se.shape[1], 1), 255.)], 1)
    Y, keep, one = so.reshape(-1, 3).astype(float), np.ones(len(X), bool), np.eye(4, 3)
    for _ in range(6):
        R = np.diag([30. * keep.sum()] * 3 + [1e-3])     # 往「不变」拉一点：画面里没有的颜色不乱猜
        A = np.linalg.solve(X[keep].T @ X[keep] + R, X[keep].T @ Y[keep] + R @ one)
        r = np.abs(X @ A - Y).max(1)
        keep = r < max(6, 2.5 * np.median(r))
    w, d = keep.reshape(so.shape[:2]).astype(np.float32), (Y - X @ A).reshape(so.shape).astype(np.float32)
    base = blur(d * w[..., None], 40 * u / f) / (blur(w, 40 * u / f)[..., None] + .05)
    return e @ A[:3].astype(np.float32) + (A[3] * 255).astype(np.float32) + cv.resize(base, (o.shape[1], o.shape[0]), interpolation=cv.INTER_LINEAR)


def grain(y, flat):
    """平的地方颗粒有多重、有多粗。"""
    hp = y - blur(y, 2.)
    v = hp[flat]
    if v.size < 500:
        return 0., .5
    a, b = hp[:, :-1][flat[:, :-1]], hp[:, 1:][flat[:, :-1]]
    rho = float(np.clip((a * b).mean() / max(float((a * a).mean()), 1e-6), .02, .9))
    return 1.4826 * float(np.median(np.abs(v - np.median(v)))), math.sqrt(-1 / (4 * math.log(rho)))


def really(O, E, t, u, size):
    """第 t 帧哪里是真改了：原来的颜色在新的附近找不到，或者新的颜色在原来的附近找不到，差多少（0–255）。
    O、E 是缩小了的原片和改好的画面。前后一帧也算「附近」：模型会把动作早走或晚走一帧。"""
    h, w = O[t].shape[:2]
    R = max(1, round(DRIFT * u * h / size[1]))
    near = [i for i in (t - 1, t, t + 1) if 0 <= i < len(O)]

    def apart(x, others):
        best = np.full((h, w), 255, np.float32)
        for y in others:
            y = cv.copyMakeBorder(y, R, R, R, R, cv.BORDER_REPLICATE)
            for dy in range(-R, R + 1):
                for dx in range(-R, R + 1):
                    if dx * dx + dy * dy <= R * R:
                        best = np.minimum(best, np.abs(x - y[R + dy:R + dy + h, R + dx:R + dx + w]).max(2))
        return best
    d = np.maximum(apart(O[t], [E[i] for i in near]), apart(E[t], [O[i] for i in near]))
    return np.clip(cv.resize(d, size, interpolation=cv.INTER_LINEAR), 0, 255).astype(np.uint8)


def blobs(m, d, near, strong, sc):
    """m 里一块一块地认：够强、过半挨着 near 的整块要；一大半在外面的只要挨着的那部分。返回 (要的, 挨着又够强却没要的)。"""
    n, lab, st, _ = cv.connectedComponentsWithStats(m)
    take, left = np.zeros_like(m), np.zeros_like(m)
    hit = np.bincount(lab[near > 0], minlength=n)
    for i in range(1, n):
        x, y, w, h, area = st[i]
        if not hit[i] or area < 30 * sc.u ** 2:
            continue
        box = np.s_[y:y + h, x:x + w]
        one = lab[box] == i
        if np.percentile(d[box][one], 80) < strong:
            continue
        if hit[i] >= .5 * area:
            take[box][one] = 1
        else:
            take[box][one & (near[box] > 0)] = 1
            left[box][one & (near[box] == 0)] = 1
    return take, left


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
    u = sc.u
    if clip.yuv == (out.suffix == ""):
        raise CtvError("-o 写 .mkv（无损，建议）或 .mp4。" if clip.yuv else "这一镜要出图片序列：-o 写一个目录名，不带后缀。")
    ring = fill(grown(np.float32(plan["polygon"]), grow, clip), w, h)

    # 每一帧：对好颜色，再看哪里变了
    E, M, so, se, f = [], [], [], [], max(1, round(4 * u))
    for t, e in enumerate(edited_frames(a.edited, plan)):
        o = clip.rgb(t)
        e = tone(o, e, u)
        d = np.abs(blur(o, 2 * u) - blur(e, 2 * u)).max(2)
        E.append(np.clip(np.rint(e), 0, 255).astype(np.uint8))
        for to, x in ((so, o), (se, e)):
            to.append(cv.resize(x, None, fx=1 / f, fy=1 / f, interpolation=cv.INTER_AREA))
        M.append(cv.morphologyEx((d > CHANGED).astype(np.uint8), cv.MORPH_OPEN, disc(2 * u)))
    D = [really(so, se, t, u, (w, h)) for t in range(n)]
    log(f"{n} 帧都对过颜色")

    # 从圈的那一帧起，前后一帧一帧跟着改动走
    inside = D[k][(ring > 0) & (M[k] > 0)]
    if inside.size < 60 * u * u:
        raise Unfit("圈里几乎没变：模型没照做，或者拿错了视频。看一眼改好的视频，把话写得更具体，重新出一条。")
    strong = STRONG * float(np.percentile(inside, 80))
    K, missed = [None] * n, [0.] * n

    def loss(left):
        return float(cv.morphologyEx(left, cv.MORPH_OPEN, disc(3 * u)).sum()) / u ** 2
    K[k], left = blobs(M[k], D[k], ring, strong, sc)
    missed[k] = loss(left)
    if not K[k].any():
        raise Unfit("圈里变的和圈外连成一大片，分不出要改的是哪一块。把圈画准一点，或者整镜重拍。", "改的时候连别处也一起变了")
    for step in (1, -1):
        was, t = [K[k]], k + step                        # 最近半秒它到过的地方：被人挡成两半，后露出来的那半也接得上
        while 0 <= t < n:
            K[t], left = blobs(M[t], D[t], cv.dilate(np.max(was, 0), disc(STEP * u)), strong, sc)
            missed[t] = loss(left)
            if K[t].any():                               # 整个被挡住、出画的那几帧，记着它最后在哪
                was = [*was[-11:], K[t]]
            t += step
    loose = float(np.mean([((m > 0) & (cv.dilate(p, disc(6 * u)) == 0)).mean() for m, p in zip(M, K)]))

    # 只贴这一块
    rng, frames, boxes = np.random.default_rng(1), clip.raw.copy(), []
    for t in range(n):
        m = cv.morphologyEx(K[t], cv.MORPH_CLOSE, disc(5 * u))
        al = blur(cv.dilate(m, disc(3 * u)).astype(np.float32), 1.5 * u)
        on = (al > .004).astype(np.uint8)
        if not on.any():
            boxes.append(None)
            continue
        x0, y0, bw, bh = cv.boundingRect(on)
        x1, y1 = min(w // 2 * 2, (x0 + bw + 1) // 2 * 2), min(h // 2 * 2, (y0 + bh + 1) // 2 * 2)
        x0, y0 = x0 // 2 * 2, y0 // 2 * 2
        box = np.s_[y0:y1, x0:x1]
        o, e = clip.rgb(t), E[t].astype(np.float32)
        yo, ye = o.mean(2), e.mean(2)
        flat = (blur(np.abs(cv.Laplacian(blur(yo, 2), cv.CV_32F)), 3) < 1.2) & (cv.dilate(M[t], disc(6 * u)) == 0)
        (so, size), (se, _) = grain(yo, flat), grain(ye, flat)
        z = blur(rng.standard_normal((y1 - y0, x1 - x0)).astype(np.float32), max(size, .3))
        z *= math.sqrt(max(so * so - se * se, 0)) / max(float((z - blur(z, 2.)).std()), 1e-6)
        clip.paint(frames[t], (x0, y0, x1 - x0, y1 - y0), (e[box] + z[..., None] - o[box]) * al[box][..., None], on[box])
        untouched(clip, frames[t], t, (x0, y0, x1 - x0, y1 - y0), on[box])
        boxes.append([x0, y0, x1, y1])
    size_of = [int(m.sum()) for m in K]
    worst = max(range(n), key=lambda t: missed[t])
    log(f"贴了 {sum(b is not None for b in boxes)} 帧，圈的那一帧变了 {size_of[k]} 像素，最少 {min(size_of)}，最多 {max(size_of)}；别处零碎走样 {loose * 100:.1f}%（没贴）")

    looks = every_frame(clip, frames, boxes, work / "frames")
    sheet(clip, frames, boxes, (0, k, n // 2, worst, n - 1), work / "sheet.jpg")
    raw, clip.raw = clip.raw, frames[k:k + 1]
    write_rgb(work / "key_edited.png", clip.rgb(0))
    clip.raw = raw

    why, tip, because = [], "", ""
    if missed[k] > MISSED_MAX:
        why.append("圈没有包住要改的东西，圈外还露着一截没换")
        tip = "圈大一点（--grow 1.3）再跑一次 apply，不用重新出视频；还不够就重跑 plan，用 --polygon 把它整个包进来"
    elif missed[worst] > MISSED_MAX:
        why.append(f"第 {worst} 帧有一块改动没贴上，会闪出原来的样子")
        tip, because = "圈大一点（--grow 1.3）再跑一次 apply，不用重新出视频；还这样就整镜重拍", "要改的东西动得太快，有几帧跟不住"
    if loose > REDRAWN_MAX:
        why.append(f"圈外也变了 {loose * 100:.0f}%，模型把整镜重画了")
        tip, because = "重新出一条；还这样就整镜重拍", "改的时候连别处也一起变了"
    if not why:                                          # 全部通过才落成素材
        clip.write(np.concatenate([*beside_raw(plan, clip, "head"), frames, *beside_raw(plan, clip, "tail")]), out)
    report = {"usable": not why, "why": why, "next": tip, "out": None if why else str(out.resolve()), "edited": str(Path(a.edited).resolve()), "grow": grow,
              "changed_px": size_of, "missed_px": [round(v, 1) for v in missed], "loose": round(loose, 4), "boxes": boxes}
    (work / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", "utf-8")
    if why:
        print(f"没有写新素材。坏在哪看 {work / 'sheet.jpg'} 和 {work / 'frames'}（{looks} 张，每格左上角是帧号）。", flush=True)
        raise Unfit("不该直接用：" + "；".join(why) + f"。{tip}。", because)
    gone = [t for t in range(n) if size_of[t] < .1 * size_of[k]]
    if gone:
        print(f"注意：第 {gone[0]}–{gone[-1]} 帧之间有 {len(gone)} 帧几乎没贴东西。它真的被挡住或出画了才对。")
    print(f"新素材 {out}（{n} 帧）；改前改后对照 {work / 'sheet.jpg'}。\n"
          f"交片前逐帧看一遍 {work / 'frames'}（{looks} 张，每格左上角是帧号）：有一帧露出原来的样子、错位、边上发虚，就当它没过。", flush=True)
    if a.cut_out:
        write_cut(plan, clip, out, Path(a.cut_out))
    return 0


def view(boxes, clip, room=1.2):
    """看图用的窗口：大小按最大的那一块，跟着它走；没贴的帧停在上一处。返回每帧的 (x, y) 和窗口宽高。"""
    had = [b for b in boxes if b]
    w, h = (int(min(top, max(b[i + 2] - b[i] for b in had) * room + 40)) for i, top in ((0, clip.w), (1, clip.h)))
    at, last = [], next(b for b in boxes if b)
    for b in boxes:
        last = b or last
        at.append(tuple(int(np.clip((last[i] + last[i + 2]) / 2 - n / 2, 0, top - n)) for i, n, top in ((0, w, clip.w), (1, h, clip.h))))
    return at, w, h


def beside_raw(plan, clip, side):
    """邻镜漏进了这一镜的画面：把邻镜剩下的帧原样接在新素材的头或尾，剪辑表里每一镜的长度就都不用动。"""
    nb = plan["beside"].get(side)
    if not nb:
        return []
    n = plan[side]
    rest = Clip(clip.src, nb["in"] if side == "head" else nb["in"] + n, nb["frames"] - n, plan["fps"], plan.get("seq_fps"))
    return [rest.raw]


def every_frame(clip, frames, boxes, out: Path) -> int:
    """改过的每一帧，圈附近的裁块，十二帧拼一张。抽几帧看会漏掉只坏一帧的。"""
    out.mkdir(exist_ok=True)
    for old in out.glob("*.jpg"):
        old.unlink()
    at, w, h = view(boxes, clip)
    k = min(400 / w, 400 / h)
    size, raw, cells = (max(1, round(w * k)), max(1, round(h * k))), clip.raw, []
    clip.raw = frames
    for t, (x, y) in enumerate(at):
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


def sheet(clip, frames, boxes, when, path):
    """上排改前、下排改后：开头、圈的那一帧、中间、贴得最差的一帧、结尾，跟着改动走的裁块。"""
    at, w, h = view(boxes, clip, 1.6)
    H = 420
    rows, raw = [], clip.raw
    for which in (raw, frames):
        clip.raw, row = which, []
        for t in sorted(set(when)):
            x0, y0 = at[t]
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
    lay = np.linalg.inv(back)

    def spot(b):                                         # 原片里的一个框 → 成片画面里的四个角
        return move(lay, [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]])
    own = str(plan.get("shot"))
    mask = np.ones((size[1], size[0]), np.uint8)
    for b in filter(None, report["boxes"]):
        cv.fillConvexPoly(mask, np.round(spot(b)).astype(np.int32), 0)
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
            j, on = min(t, n - 2), fill(spot(report["boxes"][i] or [0, 0, 0, 0]), *size) > 0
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
    p = sub.add_parser("plan", help="取圈、核对画面，写出送去改的那一镜")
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
    p.add_argument("--name", help="任务名（默认取目录名）")
    p.add_argument("-o", "--out", required=True, help="工作目录，如 study/circle/lamp")
    p.set_defaults(fn=cmd_plan)
    p = sub.add_parser("apply", help="只把圈里变了的贴回原片")
    p.add_argument("work", help="plan 的工作目录")
    p.add_argument("--edited", required=True, help="改好的视频（gen.py 出的 mp4）")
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
        return a.fn(a)
    except Unfit as e:
        print(f"这条路走不通：{e}", file=sys.stderr)
        if e.because:
            print(f"对他说：这处要整镜重拍，因为{e.because}。", file=sys.stderr)
        return 3


if __name__ == "__main__":
    run_main(main)
