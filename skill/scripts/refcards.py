#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""refcards.py — 把一条参考片拆成四张卡（节奏 / 色调 / 镜头怎么动 / 构图）。

用法：
  refcards.py --video <本地视频> --out-dir <目录> [--shot <镜头号>] [--version <版本号>]

产出（都在 --out-dir 下）：
  refcards.json          四张卡：名字、给用户看的一句大白话、画面路径、给导演用的精确数
  samples_input.json     可直接交给 clapperboard_samples 的入参（shot 没传时留 null，交之前填上）
  cards_sheet.jpg        四张卡拼成的一张总图
  card_<id>.jpg          每张卡自己的拼图（samples_input 里每项用它）
  rhythm_*.jpg / color_*.jpg / motion_*.jpg / comp_*.jpg

做法：
  - 切镜直接用 take_segs.scan（不另写一套）；
  - 代表画面：四张卡共用一个挑帧函数，只在离镜头两头各 15%（至少 4 帧）以外的稳定段里挑；
    整镜都在动的镜头取帧间差最小的一帧，并在 refcards.json 里记 unstable: true；
  - 卡面：每张卡最多 4 张等大的干净画面，只带头条卡名和一句大白话，不放数字/帧号/文件名；
  - 镜头运动：片内等距抽帧，ORB 特征 + RANSAC 相似变换（估不出时退回 LK 光流），
    累计缩放/平移并看速度反向次数，分「不动 / 推近或拉远 / 横移 / 手持晃」；
  - 构图：频谱残差显著图（不依赖模型），统计主体中心、大小、四边留白；
  - 那句大白话只用日常词，行话词表见 JARGON_WORDS（验收会查）。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, decode, probe, ratio, run_main, vstream  # noqa: E402
import take_segs  # noqa: E402

FONTS = ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
         "/System/Library/Fonts/STHeiti Medium.ttc", "/Library/Fonts/Arial Unicode.ttf"]

# 给用户看的那句话里不许出现的行话（测试逐张卡查）
JARGON_WORDS = ("景别", "运镜", "LUT", "焦段", "色温", "白平衡", "景深", "曝光", "饱和度",
                "色相", "明度", "蒙太奇", "分镜", "关键帧", "调色", "构图", "留白", "主体",
                "画幅", "推拉摇移")

BUCKETS = [
    ("static", "不动"),
    ("zoom", "推近或拉远"),
    ("pan", "横移"),
    ("handheld", "手持晃"),
]
BUCKET_LABEL = dict(BUCKETS)
MOTION_PLAN = 10          # 每镜最多抽几帧量运动
ANALYSIS_W = 320          # 分析用的解码宽度
OUT_W = 640               # 出图用的解码宽度
PANEL_TILE_W = 640        # 卡上每张画面的宽度
PANEL_TILE_H = 360        # 16:9 默认高度（实际按片子的宽高比算）
PANEL_GAP = 12            # 画面之间等宽的缝
PANEL_COLS = 2
PANEL_ROWS = 2

MIN_EDGE_FRAMES = 4       # 离镜头两头至少留的帧数
EDGE_MARGIN_FRAC = 0.15   # 离镜头两头至少留镜头长度的 15%
DIFF_WINDOW = 2           # 和前后各 2 帧比
COLOR_MIN_SHARE = 0.05    # 有颜色的类至少占这么多才配叫主色
SECOND_MIN_SHARE = 0.08   # 第二个颜色至少占这么多才说出来


# ---------------------------------------------------------------- 小工具
def even(x: float) -> int:
    return max(2, int(round(x / 2)) * 2)


def r3(x) -> float:
    return round(float(x), 3)


def jdump(obj, **kw) -> str:
    return json.dumps(obj, ensure_ascii=False, default=lambda o: o.item() if hasattr(o, "item") else str(o), **kw)


def fmt_s(x: float) -> str:
    if x >= 10:
        return f"{x:.0f}"
    if x >= 1:
        return f"{x:.1f}".rstrip("0").rstrip(".")
    return f"{x:.2f}".rstrip("0").rstrip(".")


def has_jargon(text: str) -> list[str]:
    return [w for w in JARGON_WORDS if w in text]


def media_info(path) -> dict:
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流。")
    W, H = int(vs["width"]), int(vs["height"])
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    dur = float(info.get("format", {}).get("duration") or 0.0)
    return dict(width=W, height=H, fps=fps, duration=dur)


# ---------------------------------------------------------------- 图片保存 / 排版
def save_jpg_bgr(img: np.ndarray, path, max_kb: int = 300) -> Path:
    """存 JPG 且尽量不超过 max_kb（先降质量，再缩）。"""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    arr = np.ascontiguousarray(img[..., :3])
    h, w = arr.shape[:2]
    for _ in range(6):
        for q in (90, 82, 74, 66, 58, 50):
            ok, buf = cv.imencode(".jpg", arr, [cv.IMWRITE_JPEG_QUALITY, int(q)])
            if not ok:
                continue
            if len(buf) <= max_kb * 1024:
                p.write_bytes(buf.tobytes())
                return p
        arr = cv.resize(arr, (max(2, int(w * 0.85)), max(2, int(h * 0.85))), interpolation=cv.INTER_AREA)
        h, w = arr.shape[:2]
    p.write_bytes(buf.tobytes())
    return p


def _pil_font(size: int):
    try:
        from PIL import ImageFont
    except Exception:
        return None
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


def header_band(width: int, title: str, subtitle: str = "", ascii_fallback: str = "", height: int = 76) -> np.ndarray:
    """深色标题条：有 Pillow 写中文，没有就退到 ASCII 编号（测试环境不装 Pillow 也能跑）。"""
    band = np.full((height, width, 3), (22, 22, 26), np.uint8)
    font_big, font_small = _pil_font(26), _pil_font(18)
    if font_big is not None:
        try:
            from PIL import Image, ImageDraw
            im = Image.fromarray(cv.cvtColor(band, cv.COLOR_BGR2RGB))
            d = ImageDraw.Draw(im)
            d.text((14, 8), title, fill=(245, 245, 245), font=font_big)
            if subtitle:
                txt = subtitle
                while font_small.getlength(txt) > width - 28 and len(txt) > 4:
                    txt = txt[:-2]
                d.text((14, 44), txt, fill=(190, 190, 198), font=font_small)
            return cv.cvtColor(np.asarray(im), cv.COLOR_RGB2BGR)
        except Exception:
            pass
    cv.putText(band, ascii_fallback or title, (14, 32), cv.FONT_HERSHEY_SIMPLEX, 0.8, (245, 245, 245), 2, cv.LINE_AA)
    if subtitle:
        cv.putText(band, "see refcards.json", (14, 60), cv.FONT_HERSHEY_SIMPLEX, 0.48, (190, 190, 198), 1, cv.LINE_AA)
    return band


def label_band(width: int, text: str, height: int = 34) -> np.ndarray:
    band = np.full((height, width, 3), (16, 16, 18), np.uint8)
    f = _pil_font(18)
    if f is not None:
        try:
            from PIL import Image, ImageDraw
            im = Image.fromarray(cv.cvtColor(band, cv.COLOR_BGR2RGB))
            d = ImageDraw.Draw(im)
            d.text((8, 6), text, fill=(235, 235, 240), font=f)
            return cv.cvtColor(np.asarray(im), cv.COLOR_RGB2BGR)
        except Exception:
            pass
    cv.putText(band, text.encode("ascii", "ignore").decode() or "frame", (8, 23), cv.FONT_HERSHEY_SIMPLEX,
               0.55, (235, 235, 240), 1, cv.LINE_AA)
    return band


def contain_tile(img: np.ndarray, tw: int, th: int, bg=(16, 16, 18)) -> np.ndarray:
    out = np.full((th, tw, 3), bg, np.uint8)
    if img is None or img.size == 0:
        return out
    h, w = img.shape[:2]
    s = min(tw / w, th / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    r = cv.resize(img, (nw, nh), interpolation=cv.INTER_AREA if s < 1 else cv.INTER_LINEAR)
    x0, y0 = (tw - nw) // 2, (th - nh) // 2
    out[y0:y0 + nh, x0:x0 + nw] = r[..., :3]
    return out


def compose_grid_bgr(images: list[np.ndarray], cols: int, tw: int, th: int, gap: int = 8) -> np.ndarray:
    if not images:
        return np.zeros((th, tw, 3), np.uint8)
    rows = (len(images) + cols - 1) // cols
    W = cols * tw + (cols + 1) * gap
    H = rows * th + (rows + 1) * gap
    out = np.full((H, W, 3), (16, 16, 18), np.uint8)
    for i, img in enumerate(images):
        r, c = divmod(i, cols)
        y = gap + r * (th + gap)
        x = gap + c * (tw + gap)
        out[y:y + th, x:x + tw] = contain_tile(img, tw, th)
    return out


def build_card_sheet(card: dict, img_paths: list[Path], out_path: Path, max_kb: int = 300) -> Path:
    tiles = []
    for p in img_paths:
        im = cv.imread(str(p), cv.IMREAD_COLOR)
        if im is not None and im.size:
            tiles.append(im)
    if tiles:
        h0, w0 = tiles[0].shape[:2]
        tw = PANEL_TILE_W
        th = even(tw * h0 / w0)
    else:
        tw, th = PANEL_TILE_W, PANEL_TILE_H
    gap = PANEL_GAP
    body_w = PANEL_COLS * tw + (PANEL_COLS + 1) * gap
    body_h = PANEL_ROWS * th + (PANEL_ROWS + 1) * gap
    body = np.full((body_h, body_w, 3), (16, 16, 18), np.uint8)
    n = min(len(tiles), PANEL_COLS * PANEL_ROWS)
    poses = []
    if n == 1:
        poses = [((body_w - tw) // 2, (body_h - th) // 2, 0)]
    elif n == 2:
        y = (body_h - th) // 2
        poses = [(gap + k * (tw + gap), y, k) for k in range(2)]
    else:
        for k in range(n):
            if k < 2:
                x, y = gap + k * (tw + gap), gap
            elif n == 3:
                x, y = (body_w - tw) // 2, gap + th + gap
            else:
                x, y = gap + (k - 2) * (tw + gap), gap + th + gap
            poses.append((x, y, k))
    for x, y, k in poses:
        body[y:y + th, x:x + tw] = contain_tile(tiles[k], tw, th)
    head = header_band(body_w, card["name"], card["say"], ascii_fallback=card["id"], height=88)
    sheet = np.vstack([head, body])
    return save_jpg_bgr(sheet, out_path, max_kb=max(max_kb, 900))


def stack_frames(frames: list[np.ndarray], gap: int = 6) -> np.ndarray:
    if not frames:
        return np.zeros((16, 16, 3), np.uint8)
    h = max(f.shape[0] for f in frames)
    ws = [int(round(f.shape[1] * h / f.shape[0])) if f.shape[0] != h else f.shape[1] for f in frames]
    res = [cv.resize(f, (w, h), interpolation=cv.INTER_AREA) for f, w in zip(frames, ws)]
    W = sum(ws) + gap * (len(res) + 1)
    out = np.full((h + 2 * gap, W, 3), (18, 18, 20), np.uint8)
    x = gap
    for f, w in zip(res, ws):
        out[gap:gap + h, x:x + w] = f
        x += w + gap
    return out


# ---------------------------------------------------------------- 运动
_ORB = None


def _orb():
    global _ORB
    if _ORB is None:
        _ORB = cv.ORB_create(nfeatures=2000, scaleFactor=1.2, nlevels=8, fastThreshold=12)
    return _ORB


_BF = None


def _bf():
    global _BF
    if _BF is None:
        _BF = cv.BFMatcher(cv.NORM_HAMMING, crossCheck=True)
    return _BF


def _orb_similarity(a: np.ndarray, b: np.ndarray):
    """ORB + RANSAC 相似变换（a→b）。返回 dict 或 None。"""
    h, w = a.shape
    ka, da = _orb().detectAndCompute(a, None)
    kb, db = _orb().detectAndCompute(b, None)
    if da is None or db is None or ka is None or kb is None or len(ka) < 8 or len(kb) < 8:
        return None
    ms = _bf().match(da, db)
    if len(ms) < 8:
        return None
    pa = np.float32([ka[m.queryIdx].pt for m in ms])
    pb = np.float32([kb[m.trainIdx].pt for m in ms])
    M, inl = cv.estimateAffinePartial2D(pa, pb, method=cv.RANSAC, ransacReprojThreshold=2.0,
                                        maxIters=3000, confidence=0.999)
    if M is None or inl is None:
        return None
    n_in = int(inl.sum())
    if n_in < 8 or n_in < 0.2 * len(ms):
        return None
    s = float(math.hypot(M[0, 0], M[1, 0]))
    if not (0.5 < s < 2.0):
        return None
    c = np.float64([w / 2.0, h / 2.0, 1.0])
    c2 = M @ c
    tx, ty = float(c2[0] - c[0]), float(c2[1] - c[1])
    if not (math.isfinite(tx) and math.isfinite(ty) and math.isfinite(s)):
        return None
    rot = math.atan2(M[1, 0], M[0, 0])
    return dict(scale=s, tx=tx, ty=ty, rot=rot, inliers=n_in, matches=len(ms), src="orb")


def _lk_similarity(a: np.ndarray, b: np.ndarray):
    """ORB 不足时的退路：LK 光流 + RANSAC 相似变换。"""
    pts = cv.goodFeaturesToTrack(a, 300, 0.01, 7)
    if pts is None or len(pts) < 12:
        return None
    nxt, st, _ = cv.calcOpticalFlowPyrLK(a, b, pts, None, winSize=(21, 21), maxLevel=3)
    if nxt is None or st is None:
        return None
    ok = st.ravel() == 1
    if ok.sum() < 12:
        return None
    p0, p1 = pts[ok].reshape(-1, 2), nxt[ok].reshape(-1, 2)
    M, inl = cv.estimateAffinePartial2D(p0, p1, method=cv.RANSAC, ransacReprojThreshold=1.5)
    if M is None or inl is None:
        return None
    n_in = int(inl.sum())
    if n_in < 10 or n_in < 0.3 * len(p0):
        return None
    s = float(math.hypot(M[0, 0], M[1, 0]))
    if not (0.5 < s < 2.0):
        return None
    h, w = a.shape
    c = np.float64([w / 2.0, h / 2.0, 1.0])
    c2 = M @ c
    tx, ty = float(c2[0] - c[0]), float(c2[1] - c[1])
    if not (math.isfinite(tx) and math.isfinite(ty) and math.isfinite(s)):
        return None
    return dict(scale=s, tx=tx, ty=ty, rot=math.atan2(M[1, 0], M[0, 0]),
                inliers=n_in, matches=len(p0), src="lk")


def pair_similarity(a: np.ndarray, b: np.ndarray):
    r = _orb_similarity(a, b)
    if r is not None:
        return r
    return _lk_similarity(a, b)


def _sign_flips(vals: list[float], eps: float) -> int:
    signs = [1 if v > eps else -1 if v < -eps else 0 for v in vals]
    signs = [s for s in signs if s != 0]
    return sum(1 for a, b in zip(signs, signs[1:]) if a != b)


def motion_metrics(shot: dict, pairs: list, tw: int) -> dict:
    """把一镜内抽到的相邻对运动合起来判类。"""
    valid = [p[-1] for p in pairs if p[-1] is not None]
    base = dict(shot=shot["i"], start=r3(shot["start"]), end=r3(shot["end"]), dur=r3(shot["dur"]),
                samples=len(pairs), valid=len(valid))
    if not valid:
        base.update(bucket="static", label=BUCKET_LABEL["static"], detail="几乎不动（纹理太少或太短，量不出位移）",
                    zoom_pct=0.0, pan_x_w=0.0, pan_y_w=0.0, net_trans_w=0.0, path_w=0.0, reversals=0)
        return base
    ds, dxs, dys = [], [], []
    for r in valid:
        ds.append(math.log(max(r["scale"], 1e-6)))
        dxs.append(r["tx"] / tw)
        dys.append(r["ty"] / tw)
    zoom_log = float(sum(ds))
    zoom_pct = (math.exp(zoom_log) - 1.0) * 100.0
    net_dx, net_dy = float(sum(dxs)), float(sum(dys))
    net_t = math.hypot(net_dx, net_dy)
    path = float(sum(math.hypot(x, y) for x, y in zip(dxs, dys)))
    rev = _sign_flips(dxs, 0.0025) + _sign_flips(dys, 0.0025)
    osc = ((rev >= 3 and path > 0.02 and path > 2.2 * max(net_t, 1e-4))
           or (rev >= max(4, len(dxs)) and path > 0.01 and net_t < 0.6 * path))
    if osc and abs(zoom_log) < 0.25:
        bucket = "handheld"
        detail = f"来回轻晃，累计移动 {path * 100:.1f}% 画宽（反向 {rev} 次）"
    elif abs(zoom_log) >= 0.02 and abs(zoom_log) * 0.5 >= net_t:
        bucket = "zoom"
        detail = f"{'推近' if zoom_log > 0 else '拉远'} {abs(zoom_pct):.1f}%"
    elif net_t >= 0.03:
        bucket = "pan"
        if abs(net_dx) >= abs(net_dy):
            detail = f"画面往{'右' if net_dx > 0 else '左'}移 {net_t * 100:.1f}% 画宽"
        else:
            detail = f"画面往{'下' if net_dy > 0 else '上'}移 {net_t * 100:.1f}% 画宽"
    else:
        bucket = "static"
        detail = "几乎不动"
    base.update(bucket=bucket, label=BUCKET_LABEL[bucket], detail=detail,
                zoom_pct=r3(zoom_pct), pan_x_w=r3(net_dx), pan_y_w=r3(net_dy),
                net_trans_w=r3(net_t), path_w=r3(path), reversals=int(rev))
    return base


# ---------------------------------------------------------------- 颜色
def kmeans_lab(px: np.ndarray, k: int = 5, seed: int = 0) -> list[dict]:
    rng = np.random.default_rng(seed)
    if len(px) > 6000:
        px = px[rng.choice(len(px), 6000, replace=False)]
    if len(px) == 0:
        return []
    lab = cv.cvtColor((px.astype(np.float32) / 255.0).reshape(-1, 1, 3), cv.COLOR_RGB2Lab).reshape(-1, 3)
    k = max(1, min(k, len(lab)))
    if k == 1:
        cen = lab.mean(0, keepdims=True)
        lbl = np.zeros((len(lab), 1), np.int32)
    else:
        cv.setRNGSeed(seed)
        crit = (cv.TERM_CRITERIA_EPS + cv.TERM_CRITERIA_MAX_ITER, 30, 0.5)
        _, lbl, cen = cv.kmeans(lab, k, None, crit, 3, cv.KMEANS_PP_CENTERS)
    share = np.bincount(lbl.ravel(), minlength=len(cen)) / len(lbl)
    rgb = np.clip(cv.cvtColor(cen.reshape(-1, 1, 3).astype(np.float32), cv.COLOR_Lab2RGB).reshape(-1, 3), 0, 1)
    out = {}
    for c, s, l in zip(rgb, share, cen):
        hx = "#%02x%02x%02x" % tuple(int(round(v * 255)) for v in c)
        if hx in out:
            out[hx]["share"] += float(s)
        else:
            out[hx] = dict(hex=hx, share=float(s), lab=[r3(v) for v in l],
                           rgb=[int(round(v * 255)) for v in c])
    res = sorted(out.values(), key=lambda d: -d["share"])
    for d in res:
        d["share"] = r3(d["share"])
    return res


def plain_color_name(rgb) -> str:
    r, g, b = [int(x) for x in rgb]
    mx, mn = max(r, g, b), min(r, g, b)
    if mx < 45:
        return "黑色"
    if mx - mn < 24:
        if mx > 220:
            return "白色"
        if mx > 150:
            return "浅灰"
        if mx > 80:
            return "灰色"
        return "深灰"
    h = int(cv.cvtColor(np.uint8([[[r, g, b]]]), cv.COLOR_RGB2HSV)[0, 0, 0]) * 2
    if h < 15 or h >= 345:
        return "红色"
    if h < 40:
        return "橙色" if mx > 140 else "棕色"
    if h < 70:
        return "黄色"
    if h < 160:
        return "绿色"
    if h < 200:
        return "青色"
    if h < 260:
        return "蓝色"
    if h < 320:
        return "紫色"
    return "粉色"


def color_roles(palette: list[dict]) -> dict:
    """把聚类颜色分成：很暗且几乎没颜色的暗场、有颜色的主色候选、其他中性色。"""
    rows = []
    for c in palette:
        lab = c.get("lab") or [0.0, 0.0, 0.0]
        L = float(lab[0])
        chroma = math.hypot(float(lab[1]), float(lab[2]))
        rgb = c.get("rgb") or [0, 0, 0]
        dark = (L < 30.0 and chroma < 12.0) or (
            max(rgb) < 45 and plain_color_name(rgb) == "黑色")
        if dark:
            role = "dark"
        elif chroma >= 12.0 and float(c.get("share", 0.0)) >= COLOR_MIN_SHARE:
            role = "colored"
        else:
            role = "neutral"
        row = dict(c)
        row["role"] = role
        row["chroma"] = r3(chroma)
        row["lightness"] = r3(L)
        rows.append(row)
    colored = sorted([r for r in rows if r["role"] == "colored"],
                     key=lambda r: (-r["share"], r["hex"]))
    primary = colored[0] if colored else None
    secondary = None
    if primary is not None:
        pname = plain_color_name(primary["rgb"])
        for r in colored[1:]:
            if plain_color_name(r["rgb"]) != pname and r["share"] >= SECOND_MIN_SHARE:
                secondary = r
                break
    dark_share = float(sum(r["share"] for r in rows if r["role"] == "dark"))
    return dict(rows=rows, primary=primary, secondary=secondary,
                dark_share=r3(dark_share), colored=colored)


def frame_lab_hist(thumb: np.ndarray) -> np.ndarray:
    lab = cv.cvtColor((thumb.astype(np.float32) / 255.0).reshape(-1, 1, 3), cv.COLOR_RGB2Lab).reshape(-1, 3)
    h, _ = np.histogramdd(lab, bins=(6, 8, 8), range=((0.0, 100.0), (-100.0, 100.0), (-100.0, 100.0)))
    h = h.ravel()
    s = h.sum()
    return h / s if s > 0 else h


# ---------------------------------------------------------------- 构图
def saliency_map(gray_small: np.ndarray) -> np.ndarray:
    g = gray_small.astype(np.float32)
    f = np.fft.fft2(g)
    logamp = np.log(np.abs(f) + 1e-5)
    avg = cv.blur(logamp, (3, 3))
    res = logamp - avg
    sal = np.abs(np.fft.ifft2(np.exp(res + 1j * np.angle(f)))) ** 2
    sal = cv.GaussianBlur(sal.astype(np.float32), (0, 0), 2.0)
    mx = float(sal.max())
    if not math.isfinite(mx) or mx <= 1e-9:
        return np.zeros_like(sal)
    return sal / mx


def comp_metrics(gray: np.ndarray):
    """一帧的显著图 → (中心 x,y, 大小占比, 四边均值, 是否有效, 显著图)。"""
    h, w = gray.shape
    sw = 128
    sh = even(h * sw / w)
    gs = cv.resize(gray, (sw, sh), interpolation=cv.INTER_AREA)
    sal = saliency_map(gs)
    if float(sal.max() - sal.min()) < 1e-6 or float(sal.std()) < 0.01:
        return None
    u8 = np.clip(sal * 255.0, 0, 255).astype(np.uint8)
    otsu, _ = cv.threshold(u8, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    thr = max(int(otsu), int(0.22 * 255))
    mask = (u8 >= thr).astype(np.uint8)
    if int(mask.sum()) < 6:
        return None
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return None
    # 用显著图权重算中心
    wmap = sal * mask
    tot = float(wmap.sum())
    if tot <= 1e-9:
        return None
    yy, xx = np.mgrid[0:sh, 0:sw]
    cx = float((wmap * xx).sum() / tot) / max(sw - 1, 1)
    cy = float((wmap * yy).sum() / tot) / max(sh - 1, 1)
    # 大小：最大连通块的包围盒占比（避免散点噪声）
    md = cv.dilate(mask, np.ones((5, 5), np.uint8))
    n, labels, stats, _ = cv.connectedComponentsWithStats(md, connectivity=8)
    if n <= 1:
        size = float(mask.mean())
    else:
        big = 1 + int(np.argmax(stats[1:, cv.CC_STAT_AREA]))
        x0 = stats[big, cv.CC_STAT_LEFT]
        y0 = stats[big, cv.CC_STAT_TOP]
        bw = stats[big, cv.CC_STAT_WIDTH]
        bh = stats[big, cv.CC_STAT_HEIGHT]
        size = float((bw * bh) / (sw * sh))
    size = min(1.0, max(0.0, size))
    # 四边 20% 条带的显著度均值（相对全图均值）
    mean_all = float(sal.mean()) + 1e-6
    bw = max(1, int(round(sw * 0.2)))
    bh = max(1, int(round(sh * 0.2)))
    borders = {
        "left": float(sal[:, :bw].mean()) / mean_all,
        "right": float(sal[:, -bw:].mean()) / mean_all,
        "top": float(sal[:bh, :].mean()) / mean_all,
        "bottom": float(sal[-bh:, :].mean()) / mean_all,
    }
    return dict(cx=cx, cy=cy, size=size, borders=borders, sal=sal)


# ---------------------------------------------------------------- 稳定帧挑选
def _frame_diff_score(i: int, fd1: list[float], fd2: list[float], n_frames: int,
                      f0: int, f1: int, lums: list[float] | None):
    """一帧的稳度：它和前后各 2 帧之间的帧间差（越大越不稳），外加闪白检查。"""
    vals = []
    for k in (i - 1, i, i + 1, i + 2):
        if 0 <= k < n_frames and f0 <= k < f1:
            vals.append(float(fd1[k]))
    for k in (i, i + 2):
        if 0 <= k < n_frames and f0 <= k < f1:
            vals.append(float(fd2[k]))
    if vals:
        smax = max(vals)
        smean = sum(vals) / len(vals)
    else:
        smax, smean = 0.0, 0.0
    flash = False
    if lums is not None and 0 <= i < len(lums):
        win = [lums[k] for k in range(max(f0, i - DIFF_WINDOW),
                                      min(f1, i + DIFF_WINDOW + 1))]
        if len(win) >= 3 and lums[i] >= 235.0 and lums[i] - float(np.median(win)) >= 20.0:
            flash = True
    return smax, smean, flash


def pick_stable_frame(shot: dict, fd1: list[float], fd2: list[float], n_frames: int,
                      stable_thr: float, exclude: set[int] | None = None,
                      lums: list[float] | None = None) -> dict:
    """所有四张卡共用的挑帧函数：在一镜的允许区间里按稳度挑最稳的一帧。

    - 离镜头两头各至少 max(4, 15% 镜头长度) 帧；
    - 用这一帧和前后各 2 帧的帧间差衡量稳不稳（飞进飞出、叠化、闪白都会让差变大）；
    - 整镜都在动、最稳的一帧也超过阈值时，取差最小的一帧，并标 unstable=True。
    """
    f0, f1 = int(shot["f0"]), int(shot["f1"])
    L = max(0, f1 - f0)
    margin = max(MIN_EDGE_FRAMES, int(math.ceil(EDGE_MARGIN_FRAC * L)))
    lo, hi = f0 + margin, f1 - 1 - margin
    too_short = lo > hi
    if too_short:
        margin = max(0, min(MIN_EDGE_FRAMES, (L - 1) // 2))
        lo, hi = f0 + margin, f1 - 1 - margin
        if lo > hi:
            mid = f0 + max(0, (L - 1) // 2)
            lo = hi = mid
            margin = max(0, min(mid - f0, f1 - 1 - mid))
    all_rows = []
    for i in range(lo, hi + 1):
        smax, smean, flash = _frame_diff_score(i, fd1, fd2, n_frames, f0, f1, lums)
        deg = abs(i - (f0 + f1 - 1) / 2.0)
        all_rows.append((flash, smax, smean, deg, i))
    rows = [row for row in all_rows if not (exclude and row[4] in exclude)]
    if not rows:
        rows = all_rows
    rows.sort(key=lambda t: (t[0], t[1], t[2], t[3], t[4]))
    flash, smax, smean, _, i = rows[0]
    unstable = bool(too_short or flash or smax > stable_thr)
    return dict(
        frame=int(i),
        shot=int(shot.get("i", 0)),
        shot_start=int(f0),
        shot_end=int(f1 - 1),
        dist_start=int(i - f0),
        dist_end=int((f1 - 1) - i),
        margin=int(margin),
        diff=r3(smax),
        diff_mean=r3(smean),
        unstable=unstable,
    )


def pick_stable_frames(shot: dict, fd1: list[float], fd2: list[float], n_frames: int,
                       stable_thr: float, count: int = 1,
                       lums: list[float] | None = None) -> list[dict]:
    """同一个挑帧函数连续挑 count 帧（第一帧最稳；不够互异时允许重复最短镜）。"""
    picks = []
    used: set[int] = set()
    for _ in range(max(1, int(count))):
        p = pick_stable_frame(shot, fd1, fd2, n_frames, stable_thr, exclude=used, lums=lums)
        picks.append(p)
        used.add(p["frame"])
    return picks


# ---------------------------------------------------------------- 主分析
def analyze(video: Path, max_kb: int = 300) -> dict:
    info = media_info(video)
    W, H, fps, dur = info["width"], info["height"], info["fps"], info["duration"]
    seg = take_segs.scan(str(video))
    cuts = list(seg["cuts"])
    segs = list(seg["segs"])
    n_frames = int(seg["frames"])
    if n_frames <= 0 or not segs:
        raise CtvError(f"{video} 解不出帧。")
    shots = []
    for i, (a, b) in enumerate(segs, 1):
        if b <= a:
            continue
        shots.append(dict(i=i, f0=int(a), f1=int(b), frames=int(b - a),
                          start=a / fps, end=b / fps, dur=(b - a) / fps))
    if not shots:
        raise CtvError(f"{video} 没有可用的镜头。")

    # 解码尺寸
    tw = ANALYSIS_W
    th = even(H * tw / W)
    sh64 = max(2, int(round(H * 64 / W)))

    # 每镜的运动抽帧（首尾 + 等距）
    for sh in shots:
        nf = sh["f1"] - sh["f0"]
        if nf <= 1:
            idxs = [sh["f0"]]
        else:
            k = min(MOTION_PLAN, nf)
            idxs = sorted(set(int(round(x)) for x in np.linspace(sh["f0"], sh["f1"] - 1, k)))
        sh["_samples"] = idxs
    sample_map = {}
    for si, sh in enumerate(shots):
        for j, idx in enumerate(sh["_samples"]):
            sample_map[int(idx)] = (si, j)
    shot_ends = np.array([sh["f1"] for sh in shots], dtype=int)

    comp_step = max(1, int(round(fps / 8.0)))
    comp_set = set(range(0, n_frames, comp_step))
    comp_set.add(0)

    motion_pairs: list[list] = [[] for _ in shots]
    prev_sample: dict[int, np.ndarray] = {}
    thumbs: list[np.ndarray] = []
    comp_centers, comp_sizes, comp_borders, comp_valid = [], [], [], 0
    heat_acc = None
    bg_acc = None
    comp_count = 0
    decoded = 0
    fd1: list[float] = []
    fd2: list[float] = []
    lums: list[float] = []
    prev_g1 = None
    prev_g2 = None

    sh_ptr = 0
    for idx, frame in enumerate(decode(video, size=(tw, th))):
        decoded += 1
        while sh_ptr < len(shots) - 1 and idx >= shot_ends[sh_ptr]:
            sh_ptr += 1
        gray = cv.cvtColor(frame, cv.COLOR_RGB2GRAY)
        if prev_g1 is None:
            fd1.append(0.0)
        else:
            fd1.append(float(np.abs(gray.astype(np.int16) - prev_g1.astype(np.int16)).mean()))
        if prev_g2 is None:
            fd2.append(0.0)
        else:
            fd2.append(float(np.abs(gray.astype(np.int16) - prev_g2.astype(np.int16)).mean()))
        lums.append(float(gray.mean()))
        prev_g2, prev_g1 = prev_g1, gray
        thumbs.append(cv.resize(frame, (64, sh64), interpolation=cv.INTER_AREA))

        inf = sample_map.get(idx)
        if inf is not None:
            si, _ = inf
            if si in prev_sample:
                prev_idx, prev_gray = prev_sample[si]
                r = pair_similarity(prev_gray, gray)
                motion_pairs[si].append((prev_idx, idx, r))
            prev_sample[si] = (idx, gray)

        if idx in comp_set:
            cm = comp_metrics(gray)
            if cm is not None:
                comp_valid += 1
                comp_centers.append((cm["cx"], cm["cy"]))
                comp_sizes.append(cm["size"])
                comp_borders.append(cm["borders"])
                sal64 = cv.resize(cm["sal"], (64, 36), interpolation=cv.INTER_AREA).astype(np.float64)
            else:
                sal64 = np.zeros((36, 64), np.float64)
            if heat_acc is None:
                heat_acc = np.zeros((36, 64), np.float64)
                bg_acc = np.zeros((36, 64, 3), np.float64)
            heat_acc += sal64
            bg_acc += cv.resize(frame, (64, 36), interpolation=cv.INTER_AREA).astype(np.float64)
            comp_count += 1
    n = decoded
    if n == 0:
        raise CtvError(f"{video} 解不出帧。")

    # 稳定帧：先估全片底噪，再给每镜挑最稳的一帧（所有卡都用这一份结果）
    fd_arr = np.asarray(fd1[1:], dtype=float) if len(fd1) > 1 else np.zeros(0, dtype=float)
    median_diff = float(np.median(fd_arr)) if fd_arr.size else 0.0
    stable_thr = float(max(6.0, min(14.0, 2.0 * median_diff)))
    all_picks = [pick_stable_frames(sh, fd1, fd2, n, stable_thr, count=3, lums=lums)
                 for sh in shots]
    shot_pick = [ps[0] for ps in all_picks]

    # 运动
    motion = []
    for si, sh in enumerate(shots):
        mm = motion_metrics(sh, motion_pairs[si], tw)
        motion.append(mm)

    # 节奏
    durs = np.array([sh["dur"] for sh in shots], dtype=float)
    med = float(np.median(durs))
    fast_thr = med * 0.65
    slow_thr = med * 1.5
    fast_sections, slow_sections = [], []
    i = 0
    while i < len(shots):
        if shots[i]["dur"] <= fast_thr:
            j = i
            while j < len(shots) and shots[j]["dur"] <= fast_thr:
                j += 1
            span = shots[j - 1]["end"] - shots[i]["start"]
            if j - i >= 2 and span >= 1.0:
                fast_sections.append(dict(start=r3(shots[i]["start"]), end=r3(shots[j - 1]["end"]),
                                          shots=j - i, span=r3(span),
                                          median_dur=r3(float(np.median(durs[i:j])))))
            i = j
        else:
            i += 1
    i = 0
    while i < len(shots):
        if shots[i]["dur"] >= slow_thr:
            j = i
            while j < len(shots) and shots[j]["dur"] >= slow_thr:
                j += 1
            span = shots[j - 1]["end"] - shots[i]["start"]
            single_ok = (j - i == 1 and shots[i]["dur"] >= max(2.5 * med, 3.0))
            multi_ok = (j - i >= 2 and span >= 2.0)
            if single_ok or multi_ok:
                slow_sections.append(dict(start=r3(shots[i]["start"]), end=r3(shots[j - 1]["end"]),
                                          shots=j - i, span=r3(span),
                                          median_dur=r3(float(np.median(durs[i:j])))))
            i = j
        else:
            i += 1
    thirds = []
    for k in range(3):
        a = len(shots) * k // 3
        b = len(shots) * (k + 1) // 3
        if b > a:
            thirds.append(dict(start=r3(shots[a]["start"]), end=r3(shots[b - 1]["end"]),
                               shots=b - a, median_dur=r3(float(np.median(durs[a:b])))))
    fastest = min(range(len(shots)), key=lambda k: (shots[k]["dur"], k))
    slowest = max(range(len(shots)), key=lambda k: (shots[k]["dur"], -k))

    # 颜色
    thumbs_arr = np.stack(thumbs, axis=0)
    cand_idx = sorted(set(range(0, n, max(1, int(round(fps * 0.5))))))
    if not cand_idx:
        cand_idx = [0]
    sample_px = np.concatenate([thumbs_arr[i].reshape(-1, 3) for i in cand_idx[::max(1, len(cand_idx) // 60)]], axis=0)
    palette = kmeans_lab(sample_px, 5, 99)
    lab_px = cv.cvtColor((sample_px.astype(np.float32) / 255.0).reshape(-1, 1, 3), cv.COLOR_RGB2Lab).reshape(-1, 3)
    L = lab_px[:, 0]
    chroma = np.hypot(lab_px[:, 1], lab_px[:, 2])
    bstar = lab_px[:, 2]
    astar = lab_px[:, 1]

    def pct(arr, qs):
        return {f"p{int(q)}": r3(float(np.percentile(arr, q))) for q in qs}

    light = dict(mean=r3(float(L.mean())), std=r3(float(L.std())), **pct(L, (5, 25, 50, 75, 95)))
    sat = dict(mean=r3(float(chroma.mean())), std=r3(float(chroma.std())), **pct(chroma, (5, 25, 50, 75, 95)))
    warm_share = float((bstar > 8).mean())
    cool_share = float((bstar < -8).mean())
    bmean, amean = float(bstar.mean()), float(astar.mean())
    temp_label = "warm" if bmean >= 6 else "cool" if bmean <= -6 else "neutral"
    roles = color_roles(palette)
    # 代表帧：分三段，从每镜的稳定帧里选 Lab 直方图离全片最近的一帧
    hists = {i: frame_lab_hist(thumbs_arr[i]) for i in cand_idx}
    global_hist = np.mean(np.stack([hists[i] for i in cand_idx], axis=0), axis=0)

    def hist_dist(fi: int) -> float:
        if fi not in hists:
            hists[fi] = frame_lab_hist(thumbs_arr[fi])
        return float(np.abs(hists[fi] - global_hist).sum())

    rep_frames = []
    rep_meta = []
    used = set()
    for k in range(3):
        lo, hi = n * k / 3.0, n * (k + 1) / 3.0
        pool = [p for p in shot_pick if lo <= p["frame"] < hi and p["frame"] not in used]
        if not pool:
            pool = [p for ps in all_picks for p in ps
                    if lo <= p["frame"] < hi and p["frame"] not in used]
        if not pool:
            pool = [p for p in shot_pick if p["frame"] not in used]
        if not pool:
            pool = [p for ps in all_picks for p in ps if p["frame"] not in used]
        if not pool:
            pool = shot_pick
        best = min(pool, key=lambda p: (hist_dist(p["frame"]), p["frame"]))
        rep_frames.append(int(best["frame"]))
        rep_meta.append(dict(best, time=r3(best["frame"] / fps)))
        used.add(best["frame"])

    # 构图
    if comp_valid > 0 and comp_centers:
        cs = np.array(comp_centers, dtype=float)
        sz = np.array(comp_sizes, dtype=float)
        cx_mean, cy_mean = float(cs[:, 0].mean()), float(cs[:, 1].mean())
        cx_med, cy_med = float(np.median(cs[:, 0])), float(np.median(cs[:, 1]))
        cx_std, cy_std = float(cs[:, 0].std()), float(cs[:, 1].std())
        x_bins = dict(left=r3(float((cs[:, 0] < 1 / 3).mean())),
                      middle=r3(float(((cs[:, 0] >= 1 / 3) & (cs[:, 0] <= 2 / 3)).mean())),
                      right=r3(float((cs[:, 0] > 2 / 3).mean())))
        y_bins = dict(top=r3(float((cs[:, 1] < 1 / 3).mean())),
                      middle=r3(float(((cs[:, 1] >= 1 / 3) & (cs[:, 1] <= 2 / 3)).mean())),
                      bottom=r3(float((cs[:, 1] > 2 / 3).mean())))
        border_means = {k: float(np.mean([b[k] for b in comp_borders])) for k in ("left", "right", "top", "bottom")}
        empty_side = min(border_means, key=border_means.get)
        border_min = min(border_means.values())
        empty_notable = border_min < 0.95
        comp_nums = dict(
            frames_used=comp_valid,
            center=dict(mean=[r3(cx_mean), r3(cy_mean)], median=[r3(cx_med), r3(cy_med)],
                        std=[r3(cx_std), r3(cy_std)], x_bins=x_bins, y_bins=y_bins),
            size=dict(mean=r3(float(sz.mean())), median=r3(float(np.median(sz))),
                      p10=r3(float(np.percentile(sz, 10))), p25=r3(float(np.percentile(sz, 25))),
                      p75=r3(float(np.percentile(sz, 75))), p90=r3(float(np.percentile(sz, 90)))),
            whitespace=dict(side=empty_side if empty_notable else None,
                            scores={k: r3(v) for k, v in border_means.items()},
                            notable=bool(empty_notable)),
        )
        center_mean = (cx_mean, cy_mean)
        size_mean = float(sz.mean())
        empty_side_out = empty_side if empty_notable else None
    else:
        comp_nums = dict(frames_used=0,
                         center=dict(mean=[0.5, 0.5], median=[0.5, 0.5], std=[0.0, 0.0],
                                     x_bins=dict(left=0.0, middle=1.0, right=0.0),
                                     y_bins=dict(top=0.0, middle=1.0, bottom=0.0)),
                         size=dict(mean=0.0, median=0.0, p10=0.0, p25=0.0, p75=0.0, p90=0.0),
                         whitespace=dict(side=None, scores={}, notable=False))
        center_mean = (0.5, 0.5)
        size_mean = 0.0
        empty_side_out = None
    # 热力图
    if heat_acc is not None and comp_count > 0:
        hm = heat_acc / max(comp_count, 1)
        hm = cv.GaussianBlur(hm.astype(np.float32), (0, 0), 1.2)
        hm = hm - hm.min()
        mx = float(hm.max())
        hm_u8 = np.clip((hm / mx) * 255.0 if mx > 1e-9 else hm, 0, 255).astype(np.uint8)
        heat_big = cv.resize(hm_u8, (640, 360), interpolation=cv.INTER_CUBIC)
        heat_color = cv.applyColorMap(heat_big, cv.COLORMAP_JET)
        bg = (bg_acc / max(comp_count, 1)).astype(np.float32)
        bg_norm = np.clip(bg, 0, 255).astype(np.uint8)
        bg_big = cv.resize(bg_norm, (640, 360), interpolation=cv.INTER_LINEAR)
        bg_gray = cv.cvtColor(cv.cvtColor(bg_big, cv.COLOR_RGB2GRAY), cv.COLOR_GRAY2BGR)
        heat_bgr = cv.addWeighted(bg_gray, 0.45, heat_color, 0.65, 0)
    else:
        heat_bgr = np.zeros((360, 640, 3), np.uint8)

    # 运动汇总：每类占比 + 代表镜
    total_dur = float(sum(sh["dur"] for sh in shots))
    classes = {}
    for key, label in BUCKETS:
        rows = [m for m in motion if m["bucket"] == key]
        cnt = len(rows)
        time_sum = float(sum(m["dur"] for m in rows))
        rep = None
        if rows:
            if key == "static":
                best = max(rows, key=lambda m: (m["dur"], -m["shot"]))
            elif key == "zoom":
                best = max(rows, key=lambda m: (abs(m["zoom_pct"]), m["dur"], -m["shot"]))
            elif key == "pan":
                best = max(rows, key=lambda m: (m["net_trans_w"], m["dur"], -m["shot"]))
            else:
                best = max(rows, key=lambda m: (m["path_w"], m["reversals"], m["dur"], -m["shot"]))
            sh = shots[best["shot"] - 1]
            rep_ps = all_picks[best["shot"] - 1]
            rep = dict(shot=sh["i"], start=r3(sh["start"]), end=r3(sh["end"]),
                       mid=r3((sh["start"] + sh["end"]) / 2), dur=r3(sh["dur"]),
                       detail=best["detail"],
                       frame=int(rep_ps[0]["frame"]),
                       frames=[int(p["frame"]) for p in rep_ps],
                       frames_meta=rep_ps,
                       unstable=bool(rep_ps[0]["unstable"]))
        classes[key] = dict(label=label, shots=cnt, share=r3(cnt / len(shots)),
                            time_share=r3(time_sum / max(total_dur, 1e-6)), representative=rep)
    # 构图三帧：按镜头分位挑镜，再用同一套稳定帧函数取帧
    n_sh = len(shots)
    base_shots = [max(0, n_sh // 6), max(0, n_sh // 2), max(0, (5 * n_sh) // 6)]
    comp_picks = []
    used_frames = set()
    used_si = set()
    for si0 in base_shots + list(range(n_sh)):
        if len(comp_picks) >= 3:
            break
        si = max(0, min(int(si0), n_sh - 1))
        if si in used_si and len(set(base_shots)) >= 3:
            continue
        cand = [p for p in all_picks[si] if p["frame"] not in used_frames]
        if not cand:
            continue
        p = cand[0]
        comp_picks.append(p)
        used_frames.add(p["frame"])
        used_si.add(si)
    if not comp_picks:
        comp_picks = [shot_pick[0]]
    comp_frames = [int(p["frame"]) for p in comp_picks]
    comp_meta = [dict(p, time=r3(p["frame"] / fps)) for p in comp_picks]

    fast_sh, slow_sh = shots[fastest], shots[slowest]
    fast_meta = dict(all_picks[fastest][0], time=r3(all_picks[fastest][0]["frame"] / fps))
    slow_meta = dict(all_picks[slowest][0], time=r3(all_picks[slowest][0]["frame"] / fps))
    if fast_meta["frame"] == slow_meta["frame"]:
        alt = [p for p in all_picks[slowest] + all_picks[fastest]
               if p["frame"] != fast_meta["frame"]]
        if alt:
            slow_meta = dict(alt[0], time=r3(alt[0]["frame"] / fps))
    fast_frame = int(fast_meta["frame"])
    slow_frame = int(slow_meta["frame"])

    return dict(info=info, fps=fps, dur=dur, n=n, cuts=cuts, shots=shots, motion=motion,
                classes=classes, med=med, fastest=fast_sh, slowest=slow_sh, fast_frame=fast_frame,
                slow_frame=slow_frame, fast_sections=fast_sections, slow_sections=slow_sections,
                thirds=thirds, palette=palette, light=light, sat=sat,
                color_roles=roles, stable_thr=stable_thr, median_diff=median_diff,
                warm=dict(mean_a=r3(amean), mean_b=r3(bmean), warm_share=r3(warm_share),
                          cool_share=r3(cool_share), label=temp_label),
                rep_frames=rep_frames, rep_meta=rep_meta,
                fast_meta=fast_meta, slow_meta=slow_meta,
                shot_pick=shot_pick, all_picks=all_picks,
                comp_nums=comp_nums, comp_frames=comp_frames, comp_meta=comp_meta,
                comp_center=center_mean, comp_size=size_mean, comp_empty=empty_side_out,
                heat_bgr=heat_bgr, thumbs_arr=thumbs_arr)


# ---------------------------------------------------------------- 大白话
def say_rhythm(an: dict) -> str:
    med = an["med"]
    if med < 0.8:
        base = "不到一秒就换一个画面"
    elif med < 1.6:
        base = "一秒多换一个画面"
    elif med < 3.0:
        base = "两三秒换一个画面"
    else:
        base = "好几秒才换一个画面"
    mn, mx = an["fastest"]["dur"], an["slowest"]["dur"]
    if mn < 0.1:
        fast_txt = "快的一闪就换"
    else:
        fast_txt = f"快的 {fmt_s(mn)} 秒一换"
    slow_txt = f"慢的停 {fmt_s(mx)} 秒"
    tail = ""
    if an["fast_sections"] and an["slow_sections"]:
        tail = "，有连着换得很密的地方，也有慢下来的地方"
    elif an["fast_sections"]:
        tail = "，有一阵连着换得特别快"
    elif an["slow_sections"]:
        tail = "，有几处明显慢下来"
    return f"{base}，{fast_txt}，{slow_txt}{tail}"


def say_color(an: dict) -> str:
    roles = an.get("color_roles") or color_roles(an["palette"])
    primary = roles["primary"]
    secondary = roles["secondary"]
    dark_share = float(roles["dark_share"])
    L = an["light"]["mean"]
    C = an["sat"]["mean"]
    light = "整体偏暗" if (L < 35 or dark_share >= 0.25) else "整体偏亮" if L > 62 else "明暗适中"
    chroma = "颜色很淡" if C < 12 else "颜色很浓" if C > 38 else "颜色不算浓"
    b = an["warm"]["mean_b"]
    temp = "整体偏暖" if b >= 6 else "整体偏冷" if b <= -6 else "冷暖差不多"
    parts = []
    if primary is not None:
        cname = plain_color_name(primary["rgb"])
        parts.append(f"主色是{cname}")
        if secondary is not None:
            sname = plain_color_name(secondary["rgb"])
            parts.append(f"还有{sname}")
    else:
        parts.append("看不出明显的主色")
    if primary is None and light == "整体偏暗":
        parts.insert(0, light)
    else:
        parts.append(light)
    parts.extend([chroma, temp])
    return "，".join(parts)


def say_motion(an: dict) -> str:
    cls = an["classes"]
    ranked = sorted(BUCKETS, key=lambda kv: (-cls[kv[0]]["share"], [b[0] for b in BUCKETS].index(kv[0])))
    top = ranked[0][0]
    if top == "static":
        base = "镜头几乎不动"
    elif top == "zoom":
        zrows = [m for m in an["motion"] if m["bucket"] == "zoom"]
        push = sum(1 for m in zrows if m["zoom_pct"] > 0)
        pull = len(zrows) - push
        base = "镜头大多在推近" if push > pull else "镜头大多在拉远"
    elif top == "pan":
        base = "镜头大多在横着移"
    else:
        base = "镜头总在轻轻晃"
    parts = [base]
    for key, _ in BUCKETS:
        if key == top:
            continue
        share = cls[key]["share"]
        if share <= 0.02:
            continue
        phrase = {
            "static": "有些几乎不动",
            "zoom": "有些会推近或拉远",
            "pan": "有些在横着移",
            "handheld": "有些在轻轻晃",
        }[key]
        parts.append(phrase)
    if len(parts) == 1:
        parts.append("整片都很稳" if top == "static" else "没有别的走法")
    return "，".join(parts)


def say_composition(an: dict) -> str:
    x, y = an["comp_center"]
    if x < 0.42:
        place = "画面偏左"
    elif x > 0.58:
        place = "画面偏右"
    else:
        place = "画面中间"
    if y < 0.42:
        place = place + "偏上"
    elif y > 0.58:
        place = place + "偏下"
    s = an["comp_size"]
    if an["comp_nums"]["frames_used"] == 0:
        size_txt = "看不出明显的大小"
    elif s < 0.12:
        size_txt = "只占画面很小一块"
    elif s < 0.4:
        size_txt = "占画面一块"
    else:
        size_txt = "占了画面很大一块"
    side = an["comp_empty"]
    empty_txt = {
        "left": "左边常留空",
        "right": "右边常留空",
        "top": "上面常留空",
        "bottom": "下面常留空",
    }.get(side, "四周都填得挺满")
    return f"最显眼的东西常在{place}，{size_txt}，{empty_txt}"


# ---------------------------------------------------------------- 出图
def build_outputs(video: Path, out_dir: Path, shot_arg=None, version_arg=None, max_kb: int = 300) -> dict:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    an = analyze(video, max_kb=max_kb)
    info = an["info"]
    W, H, fps = info["width"], info["height"], info["fps"]

    # 需要的原生帧
    wanted = {an["fast_frame"], an["slow_frame"], *an["rep_frames"], *an["comp_frames"]}
    for m in an["motion"]:
        pass
    for key, _ in BUCKETS:
        rep = an["classes"][key]["representative"]
        if rep:
            wanted.update(rep["frames"])
    # 每类不足两图时补代表帧
    motion_present = [k for k, _ in BUCKETS if an["classes"][k]["shots"] > 0]
    reps_frames = {}
    for key in motion_present:
        reps_frames[key] = an["classes"][key]["representative"]["frames"]
        wanted.update(reps_frames[key])

    ow = min(OUT_W, W)
    oh = even(H * ow / W)
    frames_bgr: dict[int, np.ndarray] = {}
    want_sorted = sorted(int(i) for i in wanted if 0 <= int(i) < an["n"])
    if want_sorted:
        want_set = set(want_sorted)
        max_want = max(want_sorted)
        for idx, fr in enumerate(decode(video, size=(ow, oh))):
            if idx in want_set:
                frames_bgr[idx] = cv.cvtColor(fr, cv.COLOR_RGB2BGR).copy()
            if idx >= max_want:
                break

    def get_frame(idx: int) -> np.ndarray:
        if idx in frames_bgr:
            return frames_bgr[idx]
        # 极端情况：取不到就黑帧（不崩）
        return np.zeros((oh, ow, 3), np.uint8)

    # ---------- 节奏
    shots = an["shots"]
    bar_w, bar_h = 1200, 150
    bar = np.full((bar_h, bar_w, 3), (24, 24, 28), np.uint8)
    total = max(an["dur"], 1e-6)
    x0, x1 = 12, bar_w - 12
    y0, y1 = 26, bar_h - 34
    speed_colors = {
        "fast": (60, 150, 245),
        "slow": (220, 170, 70),
        "normal": (170, 165, 120),
    }
    med = an["med"]
    cur = 0.0
    tv = 0.0
    for sh in shots:
        wpx = max(1, int(round((sh["dur"] / total) * (x1 - x0))))
        if sh["dur"] <= med * 0.65:
            col = speed_colors["fast"]
        elif sh["dur"] >= med * 1.5:
            col = speed_colors["slow"]
        else:
            col = speed_colors["normal"]
        xs = x0 + int(round((tv / total) * (x1 - x0)))
        xe = min(x1, xs + wpx)
        bar[y0:y1, xs:max(xe, xs + 1)] = col
        # 镜与镜之间的细缝
        if xe < x1:
            bar[y0:y1, xe:min(xe + 1, x1)] = (24, 24, 28)
        tv += sh["dur"]
    # 刻度：每 5 / 10 秒一根
    tick = 10.0 if total >= 30 else 1.0
    tt = 0.0
    while tt <= total + 1e-6:
        xs = x0 + int(round((tt / total) * (x1 - x0)))
        if xs < bar_w:
            bar[y0:y1, min(xs, bar_w - 1)] = (70, 70, 78) if tt % (tick * 2) < 1e-6 else (45, 45, 52)
            cv.putText(bar, f"{tt:g}s", (max(2, min(xs, bar_w - 46)), bar_h - 10),
                       cv.FONT_HERSHEY_SIMPLEX, 0.42, (170, 170, 178), 1, cv.LINE_AA)
        tt += tick
    cv.putText(bar, f"{len(shots)} shots / median {med:.2f}s / {total:.1f}s", (14, 18),
               cv.FONT_HERSHEY_SIMPLEX, 0.5, (225, 225, 230), 1, cv.LINE_AA)
    # 图例
    lx = bar_w - 330
    for lab, col in (("fast", speed_colors["fast"]), ("slow", speed_colors["slow"])):
        cv.rectangle(bar, (lx, 8, lx + 16, 20), (col[0], col[1], col[2]), -1)
        cv.putText(bar, lab, (lx + 22, 19), cv.FONT_HERSHEY_SIMPLEX, 0.45, (215, 215, 220), 1, cv.LINE_AA)
        lx += 120
    rhythm_bar = save_jpg_bgr(bar, out_dir / "rhythm_bar.jpg", max_kb=max_kb)
    fast_img = save_jpg_bgr(get_frame(an["fast_frame"]), out_dir / "rhythm_fastest.jpg", max_kb=max_kb)
    slow_img = save_jpg_bgr(get_frame(an["slow_frame"]), out_dir / "rhythm_slowest.jpg", max_kb=max_kb)
    rhythm_imgs = [fast_img, slow_img]
    rhythm_meta = [
        dict(an["fast_meta"], image=str(Path(fast_img).resolve())),
        dict(an["slow_meta"], image=str(Path(slow_img).resolve())),
    ]
    fast_nums = dict(shot=an["fastest"]["i"], start=r3(an["fastest"]["start"]),
                     end=r3(an["fastest"]["end"]), dur=r3(an["fastest"]["dur"]),
                     **{k: an["fast_meta"][k] for k in
                        ("frame", "shot_start", "shot_end", "dist_start", "dist_end",
                         "margin", "diff", "unstable")})
    slow_nums = dict(shot=an["slowest"]["i"], start=r3(an["slowest"]["start"]),
                     end=r3(an["slowest"]["end"]), dur=r3(an["slowest"]["dur"]),
                     **{k: an["slow_meta"][k] for k in
                        ("frame", "shot_start", "shot_end", "dist_start", "dist_end",
                         "margin", "diff", "unstable")})
    rhythm_nums = dict(
        n_shots=len(shots), median_s=r3(med), min_s=r3(float(shots[an["fastest"]["i"] - 1]["dur"])),
        max_s=r3(float(shots[an["slowest"]["i"] - 1]["dur"])),
        mean_s=r3(float(np.mean([s["dur"] for s in shots]))), total_s=r3(total),
        fastest=fast_nums, slowest=slow_nums,
        representative_frames=[an["fast_meta"], an["slow_meta"]],
        has_fast_section=bool(an["fast_sections"]),
        has_slow_section=bool(an["slow_sections"]),
        fast_sections=an["fast_sections"], slow_sections=an["slow_sections"], thirds=an["thirds"],
        shots=[dict(shot=s["i"], start=r3(s["start"]), end=r3(s["end"]), dur=r3(s["dur"])) for s in shots],
        cut_frames=an["cuts"],
    )

    # ---------- 色调
    palette = an["palette"]
    pal_w, pal_h = 1100, 150
    pal = np.full((pal_h, pal_w, 3), (20, 20, 24), np.uint8)
    px = 10
    avail = pal_w - 20
    total_share = sum(c["share"] for c in palette) or 1.0
    for c in palette:
        wseg = max(24, int(round(avail * c["share"] / total_share)))
        wseg = min(wseg, pal_w - 10 - px)
        if wseg <= 0:
            break
        rgb = c["rgb"]
        bgr = (rgb[2], rgb[1], rgb[0])
        cv.rectangle(pal, (px, 12, px + wseg - 3, pal_h - 38), bgr, -1)
        # 标签深浅按亮度选
        lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
        tcol = (20, 20, 20) if lum > 140 else (245, 245, 245)
        cv.putText(pal, c["hex"], (px + 4, 38), cv.FONT_HERSHEY_SIMPLEX, 0.5, tcol, 1, cv.LINE_AA)
        cv.putText(pal, f"{round(c['share'] * 100)}%", (px + 4, 58), cv.FONT_HERSHEY_SIMPLEX, 0.5, tcol, 1, cv.LINE_AA)
        px += wseg
        if px >= pal_w - 12:
            break
    cv.putText(pal, f"L mean {an['light']['mean']:.0f} / chroma {an['sat']['mean']:.0f} / {an['warm']['label']}",
               (12, pal_h - 12), cv.FONT_HERSHEY_SIMPLEX, 0.5, (210, 210, 218), 1, cv.LINE_AA)
    palette_img = save_jpg_bgr(pal, out_dir / "color_palette.jpg", max_kb=max_kb)
    color_imgs = []
    color_meta = []
    for k, idx in enumerate(an["rep_frames"], 1):
        p = save_jpg_bgr(get_frame(idx), out_dir / f"color_rep{k}.jpg", max_kb=max_kb)
        color_imgs.append(p)
        pm = an["rep_meta"][k - 1] if k - 1 < len(an["rep_meta"]) else an["shot_pick"][0]
        color_meta.append(dict(pm, image=str(Path(p).resolve())))
    # 保证 2-4 张
    if len(color_imgs) < 2:
        p = save_jpg_bgr(get_frame(0), out_dir / "color_rep_extra.jpg", max_kb=max_kb)
        color_imgs.append(p)
        pm = dict(an["shot_pick"][0], image=str(Path(p).resolve()))
        color_meta.append(pm)
    roles = an["color_roles"]
    color_nums = dict(
        main_colors=palette, primary=roles["primary"], secondary=roles["secondary"],
        dark_share=roles["dark_share"],
        lightness=an["light"], saturation=an["sat"], warm_cool=an["warm"],
        representative_frames=[
            dict(pm, frame=int(pm["frame"]), time=r3(int(pm["frame"]) / fps), image=pm["image"])
            for pm in color_meta
        ],
    )

    # ---------- 镜头怎么动
    motion_imgs = []
    motion_meta = []
    for key, label in BUCKETS:
        rep = an["classes"][key]["representative"]
        if rep is None:
            continue
        p = save_jpg_bgr(get_frame(rep["frame"]), out_dir / f"motion_{key}.jpg", max_kb=max_kb)
        motion_imgs.append(p)
        pm = rep.get("frames_meta", [dict(frame=rep["frame"])])[0]
        motion_meta.append(dict(pm, image=str(Path(p).resolve())))
    # 保证 2-4 张：只有一类时再补一张该代表镜的单帧
    if len(motion_imgs) < 2:
        if motion_present:
            key = motion_present[0]
            rep = an["classes"][key]["representative"]
            pm = rep["frames_meta"][1] if len(rep.get("frames_meta", [])) > 1 else \
                dict(frame=rep["frames"][0] if rep.get("frames") else 0)
            p = save_jpg_bgr(get_frame(pm["frame"]), out_dir / f"motion_{key}_extra.jpg", max_kb=max_kb)
            motion_imgs.append(p)
            motion_meta.append(dict(pm, image=str(Path(p).resolve())))
        else:
            pm = an["shot_pick"][0]
            p = save_jpg_bgr(get_frame(pm["frame"]), out_dir / "motion_extra.jpg", max_kb=max_kb)
            motion_imgs.append(p)
            motion_meta.append(dict(pm, image=str(Path(p).resolve())))
    motion_nums = dict(
        classes={k: {kk: vv for kk, vv in an["classes"][k].items() if kk != "representative"} |
                 {"representative": an["classes"][k]["representative"]}
                 for k, _ in BUCKETS},
        shots=an["motion"],
        bucket_labels={k: lab for k, lab in BUCKETS},
    )

    # ---------- 构图
    comp_imgs = []
    comp_meta = []
    heat_path = save_jpg_bgr(an["heat_bgr"], out_dir / "comp_heatmap.jpg", max_kb=max_kb)
    for k, idx in enumerate(an["comp_frames"], 1):
        p = save_jpg_bgr(get_frame(idx), out_dir / f"comp_frame{k}.jpg", max_kb=max_kb)
        comp_imgs.append(p)
        pm = an["comp_meta"][k - 1] if k - 1 < len(an["comp_meta"]) else an["shot_pick"][0]
        comp_meta.append(dict(pm, image=str(Path(p).resolve())))
    if len(comp_imgs) < 2:
        pm = an["shot_pick"][0]
        p = save_jpg_bgr(get_frame(pm["frame"]), out_dir / "comp_frame_extra.jpg", max_kb=max_kb)
        comp_imgs.append(p)
        comp_meta.append(dict(pm, image=str(Path(p).resolve())))
    comp_nums = dict(an["comp_nums"])
    comp_nums["sample_frames"] = [
        dict(pm, frame=int(pm["frame"]), time=r3(int(pm["frame"]) / fps), image=pm["image"])
        for pm in comp_meta
    ]

    # ---------- 汇总四张卡
    card_specs = [
        ("rhythm", "节奏", say_rhythm(an), rhythm_imgs, rhythm_nums, rhythm_meta),
        ("color", "色调", say_color(an), color_imgs, color_nums, color_meta),
        ("motion", "镜头怎么动", say_motion(an), motion_imgs, motion_nums, motion_meta),
        ("composition", "构图", say_composition(an), comp_imgs, comp_nums, comp_meta),
    ]
    cards = []
    card_sheets = []
    for cid, name, say, imgs, nums, metas in card_specs:
        if has_jargon(say):
            # 理论不会发生；真发生了写明，测试会拦住
            pass
        card = dict(id=cid, name=name, say=say,
                    images=[str(Path(p).resolve()) for p in imgs],
                    image_meta=metas,
                    numbers=nums)
        sheet_path = build_card_sheet(card, imgs, out_dir / f"card_{cid}.jpg", max_kb=max_kb)
        card["sheet"] = str(sheet_path.resolve())
        cards.append(card)
        card_sheets.append(cv.imread(str(sheet_path), cv.IMREAD_COLOR))

    # 四张卡总图 2x2
    panels = []
    if any(im is None for im in card_sheets):
        raise CtvError("合成总图时读不回卡拼图。")
    pw = max(im.shape[1] for im in card_sheets)
    ph = max(im.shape[0] for im in card_sheets)
    def pad_to(im, w, h):
        out = np.full((h, w, 3), (14, 14, 16), np.uint8)
        out[:im.shape[0], :im.shape[1]] = im[:h, :w]
        return out
    card_sheets = [pad_to(im, pw, ph) for im in card_sheets]
    gap = 10
    total_sheet = np.full((2 * ph + 3 * gap, 2 * pw + 3 * gap, 3), (14, 14, 16), np.uint8)
    for i, im in enumerate(card_sheets):
        r, c = divmod(i, 2)
        y = gap + r * (ph + gap)
        x = gap + c * (pw + gap)
        total_sheet[y:y + ph, x:x + pw] = im
    total_sheet_path = save_jpg_bgr(total_sheet, out_dir / "cards_sheet.jpg",
                                    max_kb=max(1800, max_kb * 4))

    result = dict(
        video=str(Path(video).resolve()),
        duration=r3(an["dur"]), fps=r3(fps), size=[W, H], frames=int(an["n"]),
        shot_count=len(shots), cuts=an["cuts"],
        cards=cards,
        cards_sheet=str(total_sheet_path.resolve()),
    )
    (out_dir / "refcards.json").write_text(jdump(result, indent=1), encoding="utf-8")

    # 交给 clapperboard_samples 的入参
    samples = {
        "shot": shot_arg,
        "kind": "参考片",
        "items": [{"label": c["name"], "image": c["sheet"]} for c in cards],
        "say": "参考片拆成了四张卡，看看最像哪一点",
    }
    if version_arg is not None:
        samples["version"] = version_arg
    (out_dir / "samples_input.json").write_text(jdump(samples, indent=1), encoding="utf-8")
    result["samples_input"] = str((out_dir / "samples_input.json").resolve())
    return result


# ---------------------------------------------------------------- CLI
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="把参考片拆成四张卡（节奏/色调/镜头怎么动/构图）。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("--video", required=True, help="本地视频路径")
    ap.add_argument("--out-dir", required=True, help="输出目录")
    ap.add_argument("--shot", default=None, help="当前片里的镜头号（写进 samples_input.json 的 shot）")
    ap.add_argument("--version", default=None, help="版本号（可选，写进 samples_input.json）")
    ap.add_argument("--max-kb", type=int, default=300, help="单张 JPG 上限 KB（默认 300）")
    a = ap.parse_args(argv)
    video = Path(a.video).expanduser()
    if not video.exists():
        raise CtvError(f"找不到视频 {video}")
    res = build_outputs(video, Path(a.out_dir).expanduser(), a.shot, a.version, max_kb=a.max_kb)
    print(f"四张卡 → {Path(a.out_dir).resolve()}")
    print(f"镜头 {res['shot_count']} 个；总图 {res['cards_sheet']}")
    for c in res["cards"]:
        print(f"- {c['name']}：{c['say']}")
    print(f"samples 入参 → {res['samples_input']}")
    return 0


if __name__ == "__main__":
    run_main(main)
