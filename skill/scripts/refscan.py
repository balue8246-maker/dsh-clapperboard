#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow", "scipy", "librosa", "soundfile", "pyloudnorm"]
# ///
"""refscan.py — 参考片快扫：把一条参考视频变成「可测的数 + 带时间码的拼图 + 待填的分析模板」，
让导演模型先粗后细、又快又准地抓出值得复刻的点。见 references/reference-video.md。

用法：
  refscan.py <本地视频> -o <目录> [--no-asr] [--asr-lang auto|zh|en] [--asr-model <权重目录>] [--cut-thr 0.1]
      解码一次，产出到目录：
        probe.json    时长、帧率、分辨率、有无音轨
        cuts.json     刀点候选 [{at, frame, score, kind}] + 镜头表 [{i, start, end, dur}] + 刀长三项（同 check.py 口径）
        beats.json    有音轨时：score.py analyze 的 BPM/拍点/起音/段落/爆点 + 每刀离最近拍点/起音的毫秒差、落拍比例
        motion.json   每镜「不动」帧占比（同 _media.still_diffs 口径）+ 运镜粗判（推/拉/摇/移/静，光流+相似变换）
        palette.json  每镜主色 5 个（LAB k-means）+ 全片主色
        speech.json   asr.py 的结果：VAD 人声门 + mlx-whisper 逐字时间戳；没人声写 "speech": false 和理由
                      本机有权重（配置 paths.whisper_model，默认 ~/models/whisper-large-v3-turbo）就本机跑；
        sheet_shots.jpg       每镜一格（镜中帧），先看这张
        sheet_overview.jpg    全片每 1 秒一帧（多页时 _2、_3…），格下写时间码、帧号、镜号（有台词写当前词）
        shots/shot_NN.jpg     每镜按 clamp(round(秒数×1.5),4,9) 均匀取帧
        REF.md        自动填好的事实 + ANALYSIS / TIMELINE 两节模板（导演看图后填）
      仅分析本地文件，转写也在本机执行。

所有 JPG ≤ --max-kb（默认 300KB），格宽 480px、3 列；文字写在画面下方的条里，不遮原画。
"""
from __future__ import annotations

import argparse
import datetime as _dt
import functools
import importlib.util
import json
import math
import os
import re
import shutil
import tempfile
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import FFMPEG, CtvError, _blur, astream, decode, packet_times, probe, ratio, run_main, vstream  # noqa: E402


def _load(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ctv_sheet = _load("ctv_sheet", "sheet.py")      # grid / longest_run
ctv_common = _load("ctv_common", "providers/common.py")   # load_config / parse_route

TILE = 480
COLS = 3
MAX_KB = 300
CUT_THR = 0.10        # hypit：12fps、32×32 灰度，相邻帧平均差/255 ≥ 0.1 记候选
CUT_FPS = 12
ADAPT_MIN, ADAPT_RATIO = 0.012, 2.5  # 补漏低反差硬切（运动补偿帧差，0..1）
STILL_THR = 0.6       # 同 check.py
FONTS = ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
         "/System/Library/Fonts/STHeiti Medium.ttc", "/Library/Fonts/Arial Unicode.ttf"]
STRIPES = [(255, 190, 0), (0, 200, 255), (255, 90, 120), (120, 230, 120), (200, 140, 255), (240, 240, 240)]
SYSTEMS = ["字幕", "版式", "转场", "运镜", "特效", "配乐", "人物"]
FIELDS = ["内容", "位置", "入场", "动作", "持续", "退场", "对应词/拍点", "对观众的作用"]
WHISPER_MODEL = "~/models/whisper-large-v3-turbo"   # mlx 格式（config.json + weights.safetensors），配置 paths.whisper_model 可改


# ================================================================ 小工具
def jdump(obj, **kw) -> str:
    """json.dumps，numpy 标量/布尔转成 Python 原生类型。"""
    return json.dumps(obj, default=lambda o: o.item() if hasattr(o, "item") else str(o), **kw)


def r3(x) -> float:
    return round(float(x), 3)


def tc(t: float) -> str:
    return f"{int(t // 60):02d}:{t % 60:06.3f}"


def even(x: float) -> int:
    return max(2, int(round(x / 2)) * 2)


@functools.lru_cache(maxsize=16)
def font(size: int):
    for c in FONTS:
        if Path(c).exists():
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def fit_text(text: str, f, width: int) -> str:
    if f.getlength(text) <= width:
        return text
    while text and f.getlength(text + "…") > width:
        text = text[:-1]
    return text + "…"


def wrap(text: str, f, width: int, max_lines: int = 2) -> list[str]:
    out, cur = [], ""
    for ch in text:
        if f.getlength(cur + ch) > width:
            out.append(cur)
            cur = ch
            if len(out) == max_lines:
                out[-1] = fit_text(out[-1] + text[len("".join(out)):], f, width)
                return out
        else:
            cur += ch
    if cur:
        out.append(cur)
    return out[:max_lines]


def save_jpg(arr: np.ndarray, path, max_kb: int = MAX_KB) -> tuple[Path, int, int]:
    """存 JPG 且不超过 max_kb：先降质量（88→50），还超就整体缩 0.85 再试。返回 (路径, KB, 质量)。"""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(np.ascontiguousarray(arr[..., :3]))
    import io
    for _ in range(8):
        for q in (88, 80, 72, 64, 57, 50):
            b = io.BytesIO()
            im.save(b, "JPEG", quality=q, optimize=True)
            if b.tell() <= max_kb * 1024:
                p.write_bytes(b.getvalue())
                return p, b.tell() // 1024, q
        im = im.resize((max(2, int(im.width * 0.85)), max(2, int(im.height * 0.85))), Image.LANCZOS)
    p.write_bytes(b.getvalue())
    return p, b.tell() // 1024, 50


def caption_tile(img: np.ndarray, lines: list[tuple[str, tuple]], n_lines: int, stripe=None) -> np.ndarray:
    """画面下方加一条说明（不遮原画）。lines=[(文字, 颜色)]；n_lines 固定条高，整张拼图格子一样高。"""
    w = img.shape[1]
    fs = max(14, w // 22)
    f = font(fs)
    lh = fs + 7
    band = Image.new("RGB", (w, 9 + max(n_lines, len(lines)) * lh + 3), (16, 16, 16))
    d = ImageDraw.Draw(band)
    if stripe:
        d.rectangle((0, 0, w, 4), fill=stripe)
    y = 8
    for text, color in lines:
        d.text((8, y), fit_text(text, f, w - 16), fill=color, font=f)
        y += lh
    return np.vstack([np.ascontiguousarray(img[..., :3]), np.asarray(band)])


def header(width: int, lines: list[str]) -> np.ndarray:
    fs = 22
    f = font(fs)
    band = Image.new("RGB", (width, 12 + len(lines) * (fs + 9)), (0, 0, 0))
    d = ImageDraw.Draw(band)
    for i, s in enumerate(lines):
        d.text((10, 8 + i * (fs + 9)), fit_text(s, f, width - 20), fill=(255, 255, 255) if i == 0 else (190, 190, 190),
               font=f)
    return np.asarray(band)


def sheet(tiles: list[np.ndarray], cols: int, head: list[str]) -> np.ndarray:
    g = ctv_sheet.grid(tiles, min(cols, len(tiles)))
    return np.vstack([header(g.shape[1], head), g])


def fit_box(img: np.ndarray, W: int, H: int) -> np.ndarray:
    """等比缩进 W×H，居中加黑边。"""
    h, w = img.shape[:2]
    s = min(W / w, H / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    r = cv.resize(img, (nw, nh), interpolation=cv.INTER_AREA if s < 1 else cv.INTER_CUBIC)
    out = np.zeros((H, W, 3), np.uint8)
    out[(H - nh) // 2:(H - nh) // 2 + nh, (W - nw) // 2:(W - nw) // 2 + nw] = r[..., :3]
    return out


# ================================================================ 媒体信息
def media_info(path) -> dict:
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流。")
    W, H = int(vs["width"]), int(vs["height"])
    rot = 0
    for sd in vs.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(float(sd["rotation"]))
    if not rot:
        rot = int(float((vs.get("tags") or {}).get("rotate", 0) or 0))
    if abs(rot) % 180 == 90:      # ffmpeg 解码时自动转正，宽高按转正后的算
        W, H = H, W
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    ts = packet_times(path)
    ts = ts - ts[0]
    dt = np.diff(ts)
    dur = float(info.get("format", {}).get("duration") or 0) or len(ts) / fps
    au = astream(info)
    return dict(path=str(Path(path).resolve()), file=Path(path).name, duration=r3(dur), fps=round(fps, 3),
                width=W, height=H, rotation=rot, frames=int(len(ts)), vcodec=vs.get("codec_name"),
                vfr=bool(len(dt) and (dt.max() - dt.min()) * 1000 > 1.0),
                has_audio=au is not None,
                audio=(dict(codec=au.get("codec_name"), sample_rate=int(au.get("sample_rate") or 0),
                            channels=int(au.get("channels") or 0)) if au else None),
                size_mb=round(Path(path).stat().st_size / 1e6, 1), _ts=ts)


def pub(d: dict) -> dict:
    return {k: v for k, v in d.items() if not k.startswith("_")}


def frame_at(ts: np.ndarray, t: float) -> int:
    j = int(np.searchsorted(ts, t + 1e-9))
    if j <= 0:
        return 0
    if j >= len(ts):
        return len(ts) - 1
    return j - 1 if (t - ts[j - 1]) <= (ts[j] - t) + 1e-9 else j


def decode_some(path, want: set[int], tw: int, th: int) -> dict[int, np.ndarray]:
    out = {}
    if not want:
        return out
    for k, fr in enumerate(decode(path, size=(tw, th), max_frames=max(want) + 1)):
        if k in want:
            out[k] = fr.copy()
    return out


def _last(r, n=200) -> str:
    return ((r.stderr or r.stdout or "").strip().splitlines() or [f"退出码 {r.returncode}"])[-1][:n]


# ================================================================ 解码一次，逐帧量
def pair_motion(a: np.ndarray, b: np.ndarray):
    """相邻两帧的全局运动：特征点 LK 光流 → 以画面中心为原点的相似变换（缩放/旋转/平移）。
    返回 (log缩放, 旋转弧度, tx/宽, ty/宽, 残差/宽, 位移中位/宽)；纹理太少返回 None。"""
    h, w = a.shape
    pts = cv.goodFeaturesToTrack(a, 200, 0.01, 8)
    if pts is None or len(pts) < 12:
        return None, None
    nxt, st, _ = cv.calcOpticalFlowPyrLK(a, b, pts, None, winSize=(21, 21), maxLevel=3)
    ok = st.ravel() == 1
    p0, p1 = pts[ok].reshape(-1, 2), nxt[ok].reshape(-1, 2)
    if len(p0) < 12:
        return None, None
    c = np.float32([w / 2, h / 2])
    M, _ = cv.estimateAffinePartial2D(p0 - c, p1 - c, method=cv.RANSAC, ransacReprojThreshold=1.5)
    if M is None:
        return None, None
    s = math.hypot(M[0, 0], M[1, 0])
    pred = (p0 - c) @ M[:, :2].T + M[:, 2]
    res = float(np.median(np.linalg.norm((p1 - c) - pred, axis=1)))
    mag = float(np.median(np.linalg.norm(p1 - p0, axis=1)))
    return (math.log(max(s, 1e-6)), math.atan2(M[1, 0], M[0, 0]), M[0, 2] / w, M[1, 2] / w, res / w, mag / w), M


def comp_diff(a: np.ndarray, b: np.ndarray, M) -> tuple[float, float]:
    """运动补偿后的帧差（0..1）和它铺开的程度。把上一帧按估出的相似变换对齐到这一帧再比：
    推拉摇移再快、点按弹一下，对齐后差也小；切了镜头对不上，差仍大。量不出运动就退回原始帧差。
    spread = 8×8 格里差 ≥ 0.03 的格子占比（切镜头一般满屏都变；只有一块东西在大动时 spread 小）。"""
    h, w = a.shape
    ok = None
    if M is not None:
        c = np.float64([w / 2, h / 2])
        A = np.hstack([M[:, :2], (M[:, 2] + c - M[:, :2] @ c)[:, None]])
        wa = cv.warpAffine(a, A, (w, h), flags=cv.INTER_LINEAR, borderValue=0)
        ok = cv.warpAffine(np.full_like(a, 255), A, (w, h), flags=cv.INTER_NEAREST, borderValue=0) > 0
        if ok.mean() < 0.3:
            ok = None
    if ok is None:
        wa, ok = a, np.ones_like(a, bool)
    dm = cv.absdiff(cv.GaussianBlur(wa, (0, 0), 1.0), cv.GaussianBlur(b, (0, 0), 1.0)).astype(np.float32) / 255
    dm[~ok] = 0
    cells = cv.resize(dm, (8, 8), interpolation=cv.INTER_AREA) / np.maximum(
        cv.resize(ok.astype(np.float32), (8, 8), interpolation=cv.INTER_AREA), 1e-3)
    return float(dm[ok].mean()), float((cells >= 0.03).mean())


def scan_frames(path, P: dict, tw: int) -> dict:
    th = even(P["height"] * tw / P["width"])
    sh64 = max(2, int(round(th * 64 / tw)))
    fw = 320
    fh = even(th * fw / tw)
    g32, still, flow, tiny, jpgs, lum, comp = [], [], [], [], [], [], []
    prev64 = prevf = None
    for fr in decode(path, size=(tw, th)):
        gray = cv.cvtColor(fr, cv.COLOR_RGB2GRAY)
        g32.append(cv.resize(gray, (32, 32), interpolation=cv.INTER_AREA))
        g64 = _blur(cv.resize(gray, (64, sh64), interpolation=cv.INTER_AREA).astype(np.float32), 1.5)
        if prev64 is not None:
            still.append(float(np.mean(np.abs(g64 - prev64))))
        prev64 = g64
        gf = cv.resize(gray, (fw, fh), interpolation=cv.INTER_AREA)
        if prevf is not None:
            mo, M = pair_motion(prevf, gf)
            comp.append(comp_diff(prevf, gf, M))
        else:
            mo = None
            comp.append((0.0, 0.0))
        flow.append(mo)
        prevf = gf
        tiny.append(cv.resize(fr, (64, sh64), interpolation=cv.INTER_AREA))
        lum.append(float(gray.mean()))
        jpgs.append(cv.imencode(".jpg", cv.cvtColor(fr, cv.COLOR_RGB2BGR), [cv.IMWRITE_JPEG_QUALITY, 93])[1])
    if not jpgs:
        raise CtvError(f"{path} 解不出帧。")
    n = len(jpgs)
    ts = P["_ts"] if len(P["_ts"]) == n else np.arange(n) / P["fps"]
    return dict(n=n, tw=tw, th=th, ts=ts, g32=np.stack(g32), still=np.array(still), flow=flow, tiny=tiny,
                jpgs=jpgs, lum=np.array(lum), comp=np.array([c[0] for c in comp]),
                spread=np.array([c[1] for c in comp]))


def frame(S: dict, i: int) -> np.ndarray:
    return cv.cvtColor(cv.imdecode(S["jpgs"][i], cv.IMREAD_COLOR), cv.COLOR_BGR2RGB)


# ================================================================ 刀点 / 镜头
def detect_cuts(S: dict, fps: float, thr: float) -> tuple[list[dict], list[dict], dict]:
    G = S["g32"].astype(np.float32) / 255.0
    n = len(G)
    d1 = np.r_[0.0, np.abs(G[1:] - G[:-1]).mean((1, 2))]
    k = max(1, int(round(fps / CUT_FPS)))
    dk = np.r_[np.zeros(k), np.abs(G[k:] - G[:-k]).mean((1, 2))] if n > k else np.zeros(n)
    cuts = []
    # ① hypit 口径：隔 1/12 秒比，差 ≥ thr 的连续段算一处变化；刀落在段里相邻帧差最大的那一帧
    i = 1
    while i < n:
        if dk[i] >= thr:
            j = i
            while j + 1 < n and dk[j + 1] >= thr:
                j += 1
            lo = max(1, i - k + 1)
            c = lo + int(np.argmax(d1[lo:j + 1]))
            peak = float(dk[i:j + 1].max())
            kind = "硬切" if d1[c] >= 0.5 * peak else "渐变/快动"
            cuts.append(dict(frame=int(c), score=r3(peak), jump=r3(d1[c]), kind=kind, src="12fps"))
            i = j + 1
        else:
            i += 1
    # ② 补漏：低反差的硬切（两镜亮度接近，平均差不到 thr）。用运动补偿后的帧差（推拉摇移、点按弹一下都对齐得上，
    #    切了镜头对不上）：≥ ADAPT_MIN，且是前后各 2 帧均值的 ADAPT_RATIO 倍以上
    #    满屏都变（spread ≥ 0.5）且前后 ±3 帧没有同样大的跳（排除一拍二/一拍三的动画、生成片卡顿）才进镜头表；
    #    其余记「疑似」，单列，不切镜头（无缝接、局部大动作、周期性跳都会落在这里，抽那段逐帧看）
    cd = S["comp"]
    have = np.array([c["frame"] for c in cuts]) if cuts else np.zeros(0)
    suspects = []
    for i in range(2, n - 1):
        nb = np.r_[cd[max(2, i - 2):i], cd[i + 1:i + 3]]
        base = float(nb.mean()) if len(nb) else 0.0
        if cd[i] >= ADAPT_MIN and cd[i] >= ADAPT_RATIO * max(base, 1e-4) and cd[i] == cd[i - 1:i + 2].max():
            if not len(have) or np.abs(have - i).min() > k:
                sp = float(S["spread"][i])
                near = np.r_[cd[max(2, i - 3):i], cd[i + 1:i + 4]]
                periodic = bool(len(near) and near.max() >= 0.6 * cd[i])
                row = dict(frame=int(i), score=r3(dk[i]), jump=r3(d1[i]), comp=r3(cd[i]), spread=r3(sp),
                           src="motion-comp")
                if sp >= 0.5 and not periodic:
                    cuts.append(dict(row, kind="硬切(低反差)"))
                else:
                    why = "前后 3 帧内有同样大的跳（一拍二/三的动画或卡顿？）" if periodic else "只局部变（无缝接或局部大动作？）"
                    suspects.append(dict(row, kind="疑似", why=why))
    cuts.sort(key=lambda c: c["frame"])
    for c in cuts + suspects:
        c["at"] = r3(S["ts"][c["frame"]])
    return cuts, suspects, dict(k=k, d1=d1, dk=dk)


def shot_table(cuts: list[dict], S: dict) -> list[dict]:
    starts = [0] + [c["frame"] for c in cuts]
    ends = starts[1:] + [S["n"]]
    ts = S["ts"]
    step = float(np.median(np.diff(ts))) if len(ts) > 1 else 1 / 24
    out = []
    for i, (a, b) in enumerate(zip(starts, ends), 1):
        t0 = float(ts[a])
        t1 = float(ts[b]) if b < len(ts) else float(ts[-1] + step)
        out.append(dict(i=i, start=r3(t0), end=r3(t1), dur=r3(t1 - t0), f0=int(a), f1=int(b), frames=int(b - a)))
    return out


def len_stats(shots: list[dict], fps: float) -> dict:
    """刀长三项，和 check.py 同口径：中位数、变异系数（std/mean）、同一刀长（按帧数）占比。"""
    lens = np.array([s["frames"] / fps for s in shots])
    vals, cnts = np.unique(np.array([s["frames"] for s in shots]), return_counts=True)
    top = float(cnts.max() / len(lens))
    cvv = float(lens.std() / lens.mean()) if lens.mean() > 0 else 0.0
    med = float(np.median(lens))
    return dict(n_shots=len(shots), median=r3(med), mean=r3(lens.mean()), min=r3(lens.min()), max=r3(lens.max()),
                cv=r3(cvv), same_len_share=r3(top), same_len_value=r3(vals[cnts.argmax()] / fps),
                our_gate=dict(median_le_1_5=med <= 1.5, same_len_le_35pct=top <= 0.35, cv_ge_0_5=cvv >= 0.5))


# ================================================================ 运动 / 色
def classify_motion(S: dict, sh: dict, still_thr: float, fps: float) -> dict:
    a, b = sh["f0"], sh["f1"]
    st = S["still"][a:max(a, b - 1)]       # still[i] = 帧 i→i+1；不跨刀
    share = float((st < still_thr).mean()) if len(st) else 1.0
    run, _ = ctv_sheet.longest_run(st < still_thr)
    pairs = [S["flow"][i] for i in range(a + 1, b) if S["flow"][i] is not None]   # flow[i] = 帧 i-1→i
    npairs = max(0, b - a - 1)
    out = dict(i=sh["i"], start=sh["start"], end=sh["end"], still_share=r3(share),
               longest_still_s=r3((run + 1) / fps if run else 0.0))
    if npairs < 2 or len(pairs) < max(2, 0.3 * npairs):
        out.update(camera="不明", detail="镜头太短或画面纹理太少（纯色/大字卡），光流量不出")
        return out
    A = np.array(pairs)
    zoom = float(A[:, 0].sum())
    px, py = float(A[:, 2].sum()), float(A[:, 3].sum())
    rot = float(A[:, 1].sum())
    T = math.hypot(px, py)
    tmag = np.hypot(A[:, 2], A[:, 3])
    par = float(np.median(A[:, 4]) / max(float(np.median(tmag)), 1e-4))
    jit = float(np.std(A[:, 2]) / max(abs(float(np.mean(A[:, 2]))), 1e-4)) if len(A) > 3 else 0.0
    dur = max(sh["dur"], 1e-6)
    if abs(zoom) < 0.02 and T < 0.03 and abs(rot) < 0.02:
        cam = "静"
        det = "机位不动" + ("，画面里有东西在动" if share < 0.5 else "，画面基本不动")
    elif abs(zoom) * 0.5 >= T:
        cam = "推" if zoom > 0 else "拉"
        det = f"{'放大' if zoom > 0 else '缩小'} {abs(math.exp(zoom) - 1) * 100:.0f}%（每秒 {abs(math.exp(zoom / dur) - 1) * 100:.1f}%）"
    else:
        cam = "移" if par > 0.35 else "摇"
        if abs(px) >= abs(py):
            dirc = "向右" if px < 0 else "向左"      # 画面内容往左走 = 镜头往右
        else:
            dirc = "向下" if py < 0 else "向上"
        det = f"{dirc}，共 {T * 100:.0f}% 画宽（每秒 {T / dur * 100:.0f}%）" + ("，有视差" if cam == "移" else "")
    if jit > 2.5 and cam != "静":
        det += "，抖动大（手持感）"
    if abs(rot) >= 0.03:
        det += f"，转了 {math.degrees(rot):+.1f}°"
    out.update(camera=cam, detail=det, zoom_pct=r3((math.exp(zoom) - 1) * 100), pan_x_w=r3(-px), pan_y_w=r3(-py),
               rot_deg=r3(math.degrees(rot)), parallax=r3(par), flow_pairs=f"{len(pairs)}/{npairs}")
    return out


def kmeans_lab(px: np.ndarray, k: int = 5, seed: int = 0) -> list[dict]:
    rng = np.random.default_rng(seed)
    if len(px) > 6000:
        px = px[rng.choice(len(px), 6000, replace=False)]
    lab = cv.cvtColor((px.astype(np.float32) / 255).reshape(-1, 1, 3), cv.COLOR_RGB2Lab).reshape(-1, 3)
    k = max(1, min(k, len(lab)))
    cv.setRNGSeed(seed)
    crit = (cv.TERM_CRITERIA_EPS + cv.TERM_CRITERIA_MAX_ITER, 30, 0.5)
    _, lbl, cen = cv.kmeans(lab, k, None, crit, 3, cv.KMEANS_PP_CENTERS)
    share = np.bincount(lbl.ravel(), minlength=k) / len(lbl)
    rgb = np.clip(cv.cvtColor(cen.reshape(-1, 1, 3).astype(np.float32), cv.COLOR_Lab2RGB).reshape(-1, 3), 0, 1)
    out = {}
    for c, s, l in zip(rgb, share, cen):
        hx = "#%02x%02x%02x" % tuple(int(round(v * 255)) for v in c)
        if hx in out:
            out[hx]["share"] += float(s)
        else:
            out[hx] = dict(hex=hx, share=float(s), lab=[round(float(v), 1) for v in l])
    res = sorted(out.values(), key=lambda d: -d["share"])
    for d in res:
        d["share"] = r3(d["share"])
    return res


def palettes(S: dict, shots: list[dict]) -> dict:
    per = []
    for sh in shots:
        idx = np.unique(np.linspace(sh["f0"], sh["f1"] - 1, min(5, sh["frames"])).round().astype(int))
        px = np.concatenate([S["tiny"][i].reshape(-1, 3) for i in idx])
        lab = cv.cvtColor((px.astype(np.float32) / 255).reshape(-1, 1, 3), cv.COLOR_RGB2Lab).reshape(-1, 3)
        per.append(dict(i=sh["i"], colors=kmeans_lab(px, 5, sh["i"]), mean_L=round(float(lab[:, 0].mean()), 1),
                        mean_chroma=round(float(np.hypot(lab[:, 1], lab[:, 2]).mean()), 1)))
    step = max(1, S["n"] // 60)
    px = np.concatenate([S["tiny"][i].reshape(-1, 3) for i in range(0, S["n"], step)])
    return dict(film=kmeans_lab(px, 5, 99), shots=per)


# ================================================================ 配乐
def audio_job(path):
    sc = _load("ctv_score", "score.py")
    y = sc.load_audio(path)
    A = sc.analyze_audio(y.mean(0))
    try:
        lu = round(sc.lufs_of(y), 1)
    except Exception:
        lu = None
    return sc, A, lu


def beat_report(sc, A: dict, lu, cuts: list[dict], fps: float, dur: float) -> dict:
    fms = 1000 / fps
    beats = np.array(A["_beats"])
    on = np.array([o["t"] for o in A["onsets"] if o["strength"] >= 0.2])
    hits = [h["t"] for h in A["hits"]]
    rows = []
    for c in cuts:
        t = c["at"]
        bj = int(np.argmin(np.abs(beats - t)))
        db_ = (t - beats[bj]) * 1000
        do = None
        if len(on):
            oj = int(np.argmin(np.abs(on - t)))
            do = (t - on[oj]) * 1000
        rows.append(dict(at=c["at"], frame=c["frame"], beat=r3(beats[bj]), d_beat_ms=round(db_),
                         on_beat=abs(db_) <= fms, d_onset_ms=None if do is None else round(do),
                         on_onset=do is not None and abs(do) <= fms,
                         on_hit=any(abs(t - h) <= 2 / fps for h in hits), pos=sc.pos_str(A, t)))
    n = max(1, len(rows))
    grid = np.arange(0, dur, 0.005)
    chance_onset = float(np.mean(np.min(np.abs(grid[:, None] - on[None, :]), 1) <= fms / 1000)) if len(on) else 0.0
    J = sc.public(A)
    J.pop("curves", None)
    J["onsets"] = [o for o in J["onsets"] if o["strength"] >= 0.2]
    return dict(lufs=lu, **J, cut_alignment=dict(
        tol_ms=round(fms, 1), n_cuts=len(rows),
        on_beat=sum(r["on_beat"] for r in rows), on_beat_ratio=r3(sum(r["on_beat"] for r in rows) / n),
        on_beat_2f_ratio=r3(sum(abs(r["d_beat_ms"]) <= 2 * fms for r in rows) / n),
        chance_beat=r3(min(1.0, 2 * fms / 1000 / A["period"])),
        on_onset_ratio=r3(sum(r["on_onset"] for r in rows) / n), chance_onset=r3(chance_onset),
        median_abs_d_beat_ms=round(float(np.median([abs(r["d_beat_ms"]) for r in rows]))) if rows else None),
        cuts=rows)


# ================================================================ 转写（asr.py：VAD 人声门 + mlx-whisper）
def has_weights(d: Path) -> bool:
    return (d / "weights.safetensors").exists() or (d / "weights.npz").exists()


def asr_where(model: str | None) -> tuple[str, str | None, dict, str] | None:
    """只使用本机的模型权重。"""
    cfg = ctv_common.load_config(None, None)[0] or {}
    lm = Path(model or (cfg.get("paths") or {}).get("whisper_model") or WHISPER_MODEL).expanduser()
    if sys.platform == "darwin" and os.uname().machine == "arm64" and has_weights(lm):
        return "local", None, {}, str(lm)
    return None


def run_asr(video, out: Path, model: str | None, lang: str) -> tuple[dict | None, str]:
    where = asr_where(model)
    if where is None:
        return None, "本机没有可用的 mlx whisper 权重，未转写"
    kind, host, h, mdir = where
    tmp = Path(tempfile.mkdtemp(prefix='_asr-', dir=out))
    wav = tmp / "a16k.wav"
    try:
        r = subprocess.run([FFMPEG, "-v", "error", "-y", "-nostdin", "-i", str(video), "-map", "0:a:0", "-ac", "1", "-ar",
                            "16000", "-c:a", "pcm_s16le", str(wav)], capture_output=True, text=True)
        if r.returncode:
            return None, f"抽音轨失败，未转写：{r.stderr.strip()[:150]}"
        args = ["--model", mdir, "--language", lang, "-o"]
        r = subprocess.run(["uv", "run", "-q", "--script", str(HERE / "asr.py"), str(wav)] + args + [str(tmp / "speech.json")],
                           capture_output=True, text=True, timeout=3600)
        if r.returncode:
            return None, f"asr.py 失败，未转写：{_last(r, 300)}"
        sp = json.loads((tmp / "speech.json").read_text())
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    sp["host"] = "local"
    eng = f"{sp['engine']}（{sp['host']}）"
    if not sp.get("speech"):
        return sp, f"无台词（{'VAD 判定' if sp['reason'].startswith('VAD 判定') else '人声门判定'}）：{sp['reason']}；{eng}"
    txt = sp["text"]
    return sp, f"{eng}：{len(sp['words'])} 字，语言 {sp.get('language')}；「{txt[:60]}{'…' if len(txt) > 60 else ''}」"


def word_line(words: list[dict] | None, t: float) -> str | None:
    if not words:
        return None
    st = np.array([w["start"] for w in words])
    en = np.array([w["end"] for w in words])
    inside = np.nonzero((st <= t) & (t < en))[0]
    if len(inside):
        i = int(inside[0])
    else:
        dist = np.minimum(np.abs(st - t), np.abs(en - t))
        i = int(np.argmin(dist))
        if dist[i] > 0.6:
            return "（此刻无台词）"
    cjk = re.search(r"[\u4e00-\u9fff]", "".join(w["w"] for w in words))
    j = "" if cjk else " "
    pre = j.join(w["w"] for w in words[max(0, i - 3):i])
    nxt = j.join(w["w"] for w in words[i + 1:i + 4])
    w = words[i]
    mark = "" if len(inside) else "≈"
    return f"{pre} 「{mark}{w['w']} {w['start']:.2f}–{w['end']:.2f}」 {nxt}".strip()


# ================================================================ 拼图
def shot_of(shots: list[dict], f: int) -> dict:
    for s in shots:
        if s["f0"] <= f < s["f1"]:
            return s
    return shots[-1]


def tile_lines(t: float, f: int, extra: str, words) -> list[tuple[str, tuple]]:
    L = [(f"{tc(t)}  #{f}  {extra}".rstrip(), (255, 215, 0))]
    wl = word_line(words, t)
    if wl is not None:
        L.append((wl, (230, 230, 230)))
    return L


def paged(tiles: list[np.ndarray], tile_h: int, cols: int) -> list[list[np.ndarray]]:
    rows = max(2, 2000 // max(1, tile_h))
    per = rows * cols
    return [tiles[i:i + per] for i in range(0, len(tiles), per)]


def make_sheets(S: dict, P: dict, shots: list[dict], M: list[dict], out: Path, every: float, cols: int,
                words, max_kb: int) -> dict:
    nl = 2 if words else 1
    made = dict(overview=[], shots_index=[], shots=[])
    name = P["file"]
    # 镜头总表：每镜一格（镜中帧）
    tiles = []
    for sh, m in zip(shots, M):
        mid = (sh["f0"] + sh["f1"] - 1) // 2
        tiles.append(caption_tile(frame(S, mid), [(f"镜{sh['i']:02d}  {sh['start']:.2f}–{sh['end']:.2f}s  {sh['dur']:.2f}s  {m['camera']}",
                                                   (255, 215, 0))], 1, STRIPES[(sh["i"] - 1) % len(STRIPES)]))
    pages = paged(tiles, tiles[0].shape[0], cols)
    for pi, pg in enumerate(pages, 1):
        nm = "sheet_shots.jpg" if pi == 1 else f"sheet_shots_{pi}.jpg"
        img = sheet(pg, cols, [f"{name} · 镜头总表（每镜取中间一帧）· 第 {pi}/{len(pages)} 页",
                               f"{P['duration']:.2f}s  {P['width']}x{P['height']}  {P['fps']:g}fps  共 {len(shots)} 镜；条色每镜轮换"])
        made["shots_index"].append(save_jpg(img, out / nm, max_kb))
    # 全片每 every 秒一帧
    tiles, prev_shot = [], 0
    t = 0.0
    while t < P["duration"] - 1e-6:
        f = frame_at(S["ts"], t)
        sh = shot_of(shots, f)
        jumped = sh["i"] - prev_shot
        extra = f"镜{sh['i']:02d}" + (f"（这 {every:g}s 里切了 {jumped} 刀）" if jumped > 1 and prev_shot else "")
        prev_shot = sh["i"]
        tiles.append(caption_tile(frame(S, f), tile_lines(float(S["ts"][f]), f, extra, words), nl,
                                  STRIPES[(sh["i"] - 1) % len(STRIPES)]))
        t = round(t + every, 6)
    pages = paged(tiles, tiles[0].shape[0], cols)
    for pi, pg in enumerate(pages, 1):
        nm = "sheet_overview.jpg" if pi == 1 else f"sheet_overview_{pi}.jpg"
        img = sheet(pg, cols, [f"{name} · 全片每 {every:g}s 一帧 · 第 {pi}/{len(pages)} 页",
                               "格下：时间码  #帧号  镜号" + ("；台词：前3词「当前词 起–止秒」后3词" if words else "")])
        made["overview"].append(save_jpg(img, out / nm, max_kb))
    # 每镜一张
    (out / "shots").mkdir(exist_ok=True)
    for sh, m in zip(shots, M):
        N = int(np.clip(round(sh["dur"] * 1.5), 4, 9))
        idx = list(dict.fromkeys(np.linspace(sh["f0"], sh["f1"] - 1, min(N, sh["frames"])).round().astype(int)))
        tl = [caption_tile(frame(S, f), tile_lines(float(S["ts"][f]), f, f"{j + 1}/{len(idx)}", words), nl,
                           STRIPES[(sh["i"] - 1) % len(STRIPES)]) for j, f in enumerate(idx)]
        img = sheet(tl, cols, [f"{name} · 镜{sh['i']:02d}  {sh['start']:.3f}–{sh['end']:.3f}s（{sh['dur']:.2f}s，{sh['frames']} 帧）",
                               f"运镜 {m['camera']}：{m['detail']}；不动帧 {m['still_share']:.0%}"])
        made["shots"].append(save_jpg(img, out / "shots" / f"shot_{sh['i']:02d}.jpg", max_kb))
    return made


# ================================================================ REF.md
def phases(shots: list[dict], A: dict | None, dur: float) -> list[tuple[float, float, list[int], str]]:
    starts = np.array([s["start"] for s in shots])
    if A and len(A.get("sections", [])) >= 2:
        cand, why = [s["t"] for s in A["sections"][1:]], "按配乐段落预切"
    else:
        cand, why = [dur / 3, 2 * dur / 3], "没有配乐段落，按三等分预切"
    bounds = [0.0]
    for t in cand:
        b = float(starts[int(np.argmin(np.abs(starts - t)))]) if len(starts) > 1 else t
        if bounds[-1] + 0.3 < b < dur - 0.3 and b not in bounds:
            bounds.append(b)
    bounds.append(dur)
    out = []
    for a, b in zip(bounds, bounds[1:]):
        ids = [s["i"] for s in shots if a - 1e-6 <= s["start"] < b - 1e-6]
        out.append((a, b, ids, why))
    return out


def write_ref(out: Path, P: dict, src: str, cuts, suspects, shots, LS, B, Mo, Pal, speech_note, made, timing, A, every):
    def ok(x):
        return "✓" if x else "✗"
    film_cols = "  ".join(f"`{c['hex']}` {c['share']:.0%}" for c in Pal["film"])
    cams = {}
    for m in Mo["shots"]:
        cams[m["camera"]] = cams.get(m["camera"], 0) + 1
    hard = sum(c["kind"].startswith("硬切") for c in cuts)
    L = [f"# 参考片：{P['file']}", "",
         f"来源：{src}  ",
         f"扫描：{_dt.datetime.now():%Y-%m-%d %H:%M}，refscan 用时 {timing['scan']:.1f}s（不含转写 {timing['asr']:.1f}s）",
         "", "## 可测的事实（refscan 自动填；数字以 json 为准）", "",
         "| 项 | 值 |", "|---|---|",
         f"| 时长 | {P['duration']:.2f}s（{P['frames']} 帧 @ {P['fps']:g}fps{'，变帧率' if P['vfr'] else ''}，{P['width']}×{P['height']}，"
         + (f"音轨 {P['audio']['codec']} {P['audio']['sample_rate']}Hz {P['audio']['channels']}ch" if P["has_audio"] else "没有音轨") + "） |",
         f"| 镜头 | {LS['n_shots']} 个（刀点候选 {len(cuts)}：硬切 {hard}、渐变/快动 {len(cuts) - hard}；候选≠镜头，看 sheet_shots 核）；另有疑似刀点 {len(suspects)} 个没进镜头表"
         + (f"：{'、'.join('%.2fs' % x['at'] for x in suspects[:12])}{' …' if len(suspects) > 12 else ''}（cuts.json 的 suspects，抽那段逐帧看）" if suspects else "") + " |",
         f"| 刀长 | 中位 {LS['median']:.2f}s · 均值 {LS['mean']:.2f}s · 最短 {LS['min']:.2f}s · 最长 {LS['max']:.2f}s · "
         f"变异系数 {LS['cv']:.2f} · 最常见 {LS['same_len_value']:.2f}s 占 {LS['same_len_share']:.0%} |",
         f"| 对照我们的门（check.py） | 中位 ≤1.5s {ok(LS['our_gate']['median_le_1_5'])} · 同长占比 ≤35% "
         f"{ok(LS['our_gate']['same_len_le_35pct'])} · 变异系数 ≥0.5 {ok(LS['our_gate']['cv_ge_0_5'])} |"]
    if B and "error" not in B:
        ca = B["cut_alignment"]
        secs = "、".join("%.2fs" % s["t"] for s in B["sections"])
        hts = "、".join("%.2fs" % h["t"] for h in B["hits"]) or "无"
        L += [f"| 配乐 | BPM {B['bpm']:.1f}（{'稳速' if B['tempo_mode'] == 'steady' else '跟踪'}，拍长 {B['period']:.3f}s），"
              f"{B['meter']}/4，{B['n_bars']} 小节，响度 {B['lufs'] if B['lufs'] is not None else '?'} LUFS；"
              f"段落 {secs}；爆点 {hts} |",
              f"| 落拍 | {ca['n_cuts']} 刀里 {ca['on_beat']} 刀在拍点 ±1 帧（{ca['on_beat_ratio']:.0%}；随机切约 {ca['chance_beat']:.0%}）；"
              f"±2 帧 {ca['on_beat_2f_ratio']:.0%}；在起音 ±1 帧 {ca['on_onset_ratio']:.0%}（随机约 {ca['chance_onset']:.0%}）；"
              f"离拍中位 {ca['median_abs_d_beat_ms']}ms |"]
    elif B:
        L += [f"| 配乐 | 量不出：{B['error']} |"]
    else:
        L += ["| 配乐 | 没有音轨 |"]
    L += [f"| 不动 | 不动帧占比 {Mo['film']['still_share']:.0%}，最长不动 {Mo['film']['longest_still_s']:.2f}s"
          f"（{Mo['film']['longest_still_at']:.2f}s 起，镜{Mo['film']['longest_still_shot']:02d}；口径同 check.py） |",
          f"| 运镜（粗判） | {' · '.join(f'{k} {v}' for k, v in sorted(cams.items(), key=lambda x: -x[1]))} |",
          f"| 全片主色 | {film_cols} |",
          f"| 转写 | {speech_note} |", "",
          "### 每镜", "",
          "| 镜 | 起–止 s | 时长 | 入刀 | 离拍 ms | 运镜 | 不动 | 主色（前 3） | 拼图 |", "|---|---|---|---|---|---|---|---|---|"]
    brow = {r["frame"]: r for r in (B or {}).get("cuts", [])} if B and "error" not in B else {}
    cut_by_f = {c["frame"]: c for c in cuts}
    for sh, m, pl in zip(shots, Mo["shots"], Pal["shots"]):
        c = cut_by_f.get(sh["f0"])
        br = brow.get(sh["f0"])
        dbs = "—" if br is None else f"{br['d_beat_ms']:+d}" + (" 爆点" if br["on_hit"] else "")
        L.append(f"| {sh['i']:02d} | {sh['start']:.2f}–{sh['end']:.2f} | {sh['dur']:.2f} | {c['kind'] if c else '开头'} | {dbs} | "
                 f"{m['camera']}（{m['detail']}） | {m['still_share']:.0%} | "
                 f"{' '.join('`' + x['hex'] + '`' for x in pl['colors'][:3])} | [shot_{sh['i']:02d}](shots/shot_{sh['i']:02d}.jpg) |")
    v = P["path"]
    L += ["", "## 怎么看（先粗后细）", "",
          f"1. 先看 `sheet_shots*.jpg`（每镜一格）和 `sheet_overview*.jpg`（每 {every:g}s 一帧），填下面 ANALYSIS。",
          "2. 再按阶段看 `shots/shot_NN.jpg`，填 TIMELINE；镜头表是候选算出来的，看图发现切错了就在 TIMELINE 里写明。",
          "3. 拿不准的瞬间（字怎么进、转场怎么接、哪一帧爆）抽那一段逐帧拼一张看（ffmpeg select + tile）。",
          "", "## ANALYSIS（导演看拼图后填：全片理解）", "",
          "- 一句话：这片给谁看、卖什么、看完该有什么感受：",
          "- 结构（按阶段）：开场钩子（前 3 秒具体做了什么）→ … → 收尾（落版/logo 怎么出）：",
          "- 情绪/能量曲线（对照 beats.json 的段落、爆点、停顿）：",
          "- wow 点（时间码 + 靠什么：画面/剪辑/声音/字）：",
          "- 节奏手法（刀长分布、哪里连切、哪里停住、切在拍上还是起音上）：",
          "- 视觉系统（色、版式网格、字体气质、质感）：",
          "- **值得复刻的 3–5 点**（每点：时间码 · 是什么 · 为什么有效 · 落成什么参数 · 我们片里放哪）：",
          "  1. ", "- 不复刻的（和我们的形式锁/口味冲突的）：", "",
          "## TIMELINE（导演填：按「源时间段·阶段」分节）", "",
          "每个系统写：内容 / 位置 / 入场 / 动作 / 持续 / 退场 / 对应词或拍点 / 对观众的作用。没有这个系统的行写「无」。",
          "样式落成具体参数：位置比例（x,y 占画宽/画高）、字号（占画高 %）、字重、描边/阴影、入场帧数、缓动、起始缩放、退场方式。", ""]
    for k, (a, b, ids, why) in enumerate(phases(shots, A, P["duration"]), 1):
        rng = f"镜{ids[0]:02d}–{ids[-1]:02d}" if ids else "—"
        beat_note = ""
        if B and "error" not in B:
            hs = [f"{h['t']:.2f}s" for h in B["hits"] if a <= h["t"] < b]
            sp = [f"{s['t']:.2f}s" for s in B["stops"] if a <= s["t"] < b]
            beat_note = f"；配乐：{'爆点 ' + '、'.join(hs) if hs else '无爆点'}{'，停顿 ' + '、'.join(sp) if sp else ''}"
        L += [f"### {a:05.2f}–{b:05.2f}s · 阶段 {k}：（起名）  〔{rng}；{why}，可合并/改名{beat_note}〕", "",
              "| 系统 | " + " | ".join(FIELDS) + " |", "|---" * (len(FIELDS) + 1) + "|"]
        L += [f"| {s} |" + " |" * len(FIELDS) for s in SYSTEMS]
        L += ["", "样式参数：位置 x=…, y=… · 字号 …% 画高 · 字重 … · 描边/阴影 … · 入场 … 帧 · 缓动 … · 起始缩放 … · 退场 …", ""]
    L += ["## 文件", "",
          "- `probe.json` `cuts.json` `beats.json` `motion.json` `palette.json`" + (" `speech.json`" if (out / "speech.json").exists() else ""),
          "- 拼图：" + "、".join(f"`{p.name}`（{kb}KB）" for p, kb, _ in made["shots_index"] + made["overview"]) +
          f"；`shots/` {len(made['shots'])} 张（最大 {max(kb for _, kb, _ in made['shots'])}KB）", ""]
    (out / "REF.md").write_text("\n".join(L))


# ================================================================ 子命令：scan
def cmd_scan(argv) -> int:
    ap = argparse.ArgumentParser(prog="refscan.py", description="参考片快扫。", epilog=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src", help="本地视频文件")
    ap.add_argument("-o", "--out", required=True, help="输出目录")
    ap.add_argument("--every", type=float, default=1.0, help="全片总览每几秒一帧（默认 1）")
    ap.add_argument("--tile", type=int, default=TILE)
    ap.add_argument("--cols", type=int, default=COLS)
    ap.add_argument("--cut-thr", type=float, default=CUT_THR, help="刀点候选阈值（32×32 灰度平均差/255，默认 0.1）")
    ap.add_argument("--still-thr", type=float, default=STILL_THR)
    ap.add_argument("--asr", choices=["auto", "off"], default="auto")
    ap.add_argument("--no-asr", dest="asr", action="store_const", const="off", help="不转写（同 --asr off）")
    ap.add_argument("--asr-lang", default="auto", help="转写语言：auto（按第一段人声识别）/ zh / en …")
    ap.add_argument("--asr-model", help="本机 mlx whisper 权重目录")
    ap.add_argument("--max-kb", type=int, default=MAX_KB)
    a = ap.parse_args(argv)
    if '://' in a.src:
        raise CtvError('只支持本地视频文件，不接受链接。')
    path = Path(a.src).expanduser().resolve()
    if not path.is_file():
        raise CtvError('找不到本地视频文件。')
    src = path.name
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    timing = dict(asr=0.0)
    t_all = time.perf_counter()
    P = media_info(path)
    (out / "probe.json").write_text(jdump(dict(source=src, **pub(P)), ensure_ascii=False, indent=1) + "\n")
    with ThreadPoolExecutor(max_workers=1) as ex:
        fut = ex.submit(audio_job, path) if P["has_audio"] else None
        tt = time.perf_counter()
        S = scan_frames(path, P, a.tile)
        t_dec = time.perf_counter() - tt
        fps = P["fps"]
        cuts, suspects, _dbg = detect_cuts(S, fps, a.cut_thr)
        shots = shot_table(cuts, S)
        LS = len_stats(shots, fps)
        Mo_shots = [classify_motion(S, sh, a.still_thr, fps) for sh in shots]
        st = S["still"] < a.still_thr
        run, rs = ctv_sheet.longest_run(st)
        Mo = dict(still_thr=a.still_thr, film=dict(
            still_share=r3(st.mean()) if len(st) else 0.0, longest_still_s=r3((run + 1) / fps if run else 0.0),
            longest_still_at=r3(S["ts"][rs]) if run else 0.0, longest_still_shot=shot_of(shots, rs)["i"] if run else 0,
            note="still = 缩到 64 宽 + σ1.5 模糊后相邻帧平均灰度差 < 阈值（同 _media.still_diffs / check.py）；"
                 "camera 是粗判：光流+以画面中心为原点的相似变换；摇/移靠视差区分，只作提示"), shots=Mo_shots)
        Pal = palettes(S, shots)
        B, A = None, None
        if fut is not None:
            try:
                sc, A, lu = fut.result()
                B = beat_report(sc, A, lu, cuts, fps, P["duration"])
            except CtvError as e:
                B = dict(error=str(e))
            except Exception as e:  # 配乐量不出不该挡住画面分析
                B = dict(error=f"{type(e).__name__}: {e}")
    (out / "cuts.json").write_text(jdump(dict(
        params=dict(method=f"32x32 灰度，每 {_dbg['k']} 帧比一次（≈{CUT_FPS}fps）平均差/255 ≥ {a.cut_thr} 记候选，"
                           f"刀落在相邻帧差最大处；另补「运动补偿后帧差 ≥{ADAPT_MIN} 且 ≥ 前后各 2 帧均值 {ADAPT_RATIO:g} 倍」的低反差硬切。"
                           "叠化/淡入淡出这类渐变转场常漏，看 sheet_overview 核",
                    thr=a.cut_thr, stride_frames=_dbg["k"], fps=fps),
        stats=LS, cuts=cuts, suspects=suspects, shots=[{k: v for k, v in s.items()} for s in shots]), ensure_ascii=False, indent=1) + "\n")
    (out / "motion.json").write_text(jdump(Mo, ensure_ascii=False, indent=1) + "\n")
    (out / "palette.json").write_text(jdump(Pal, ensure_ascii=False, indent=1) + "\n")
    if B is not None:
        (out / "beats.json").write_text(jdump(B, ensure_ascii=False, indent=1) + "\n")
    words, speech_note = None, "跳过（--no-asr）"
    if a.asr == "auto":
        if P["has_audio"]:
            t = time.perf_counter()
            sp, speech_note = run_asr(path, out, a.asr_model, a.asr_lang)
            timing["asr"] = time.perf_counter() - t
            if sp is not None:
                (out / "speech.json").write_text(jdump(sp, ensure_ascii=False, indent=1) + "\n")
                words = (sp["words"] if sp.get("speech") else None) or None
        else:
            speech_note = "没有音轨，不转写"
    made = make_sheets(S, P, shots, Mo_shots, out, a.every, a.cols, words, a.max_kb)
    timing["scan"] = time.perf_counter() - t_all - timing["asr"]
    write_ref(out, P, src, cuts, suspects, shots, LS, B, Mo, Pal, speech_note, made, timing, A, a.every)
    # 终端摘要
    print(f"参考片 {P['file']}：{P['duration']:.2f}s {P['width']}x{P['height']} {fps:g}fps，音轨 {'有' if P['has_audio'] else '无'}")
    print(f"镜头 {LS['n_shots']}（候选 {len(cuts)}，另疑似 {len(suspects)}）；刀长中位 {LS['median']:.2f}s、变异系数 {LS['cv']:.2f}、"
          f"同长占比 {LS['same_len_share']:.0%}")
    if B and "error" not in B:
        ca = B["cut_alignment"]
        print(f"配乐 BPM {B['bpm']:.1f}；落拍 ±1 帧 {ca['on_beat_ratio']:.0%}（随机约 {ca['chance_beat']:.0%}），离拍中位 {ca['median_abs_d_beat_ms']}ms")
    elif B:
        print(f"配乐：{B['error']}")
    print(f"不动帧 {Mo['film']['still_share']:.0%}，最长不动 {Mo['film']['longest_still_s']:.2f}s；转写：{speech_note}")
    print(f"拼图：{len(made['overview'])} 页总览、{len(made['shots_index'])} 页镜头总表、{len(made['shots'])} 张单镜；"
          f"最大 {max(kb for _, kb, _ in made['overview'] + made['shots_index'] + made['shots'])}KB")
    print(f"用时 {timing['scan']:.1f}s（解码+逐帧量 {t_dec:.1f}s；不含转写 {timing['asr']:.1f}s）")
    print(f"报告：{out / 'REF.md'}")
    return 0


def main() -> int:
    argv = sys.argv[1:]
    if argv and argv[0] == "scan":
        argv = argv[1:]
    return cmd_scan(argv)


if __name__ == "__main__":
    run_main(main)
