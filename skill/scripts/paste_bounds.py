#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""paste_bounds.py — 贴屏内容有没有画到屏幕外面。

在贴的那一步（phone_paste.py / screen_fit.py）复用这里的判定和过线值；成片（或已贴好的序列）单独查：
  paste_bounds.py --plate <贴好的画面或目录> --base <没贴之前的画面> [--quad <屏幕四角轨迹>]
                  [--base-in A] [--plate-in A] [--frames N] [--start-frame F]
                  [--roi x0,y0,x1,y1] [--key auto|R,G,B] [--tol 40]
                  [--sheet 最严重一帧的标注图]

没有 --quad 时自己从没贴之前的画面量屏幕：用 screen_fit.py 已有的量法（按屏幕底色取最大连通块 + 凸包）。
--quad 支持 JSON（每帧 4 个 [x,y] 或 8 个数）、.npy/.npz（N×4×2 或 N×8）、或每行 8 个数的文本。
逐帧输出屏幕外被改动的面积占比 / 总改动像素 / 占屏幕面积比例 / 方向；整段输出最大连续越界帧数；
把最严重那一帧的标注图存到 --sheet（默认 ./paste_bounds_<名字>.jpg）。退出码：0 通过，1 越界。

过线值：屏幕外改动占贴片像素的比例 > 1%。
  手/手指遮挡区 > 0.5%：现有遮挡掩膜下正常应为 0（贴片会被手挡住），有可见贴片压在手身上就超线。
  声明过的屏幕外层 > 0.2% 落在手机边框/机身：屏幕外允许，但不许盖住边框和手。

为什么不是看 phone_paste 的近似四角 Q：Q 是透视变换用的四点拟合，比模型画的圆角屏幕略小；
正常镜头界面贴满模型屏幕（screen_hull）时，面板本身会超出 Q 约几个百分点。这里量的是「模型画的屏幕区域」
（screen_fit 的量法：最大连通块凸包）。
"""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, asdict
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

# 过线值（依据见模块 docstring）
MAX_OUTSIDE_FRAC = 0.01      # 贴上去的像素里落在屏幕外的比例上限
MAX_HAND_FRAC = 0.005        # 落在手/手指遮挡区里的比例上限
MAX_BEZEL_FRAC = 0.002       # 声明过的屏幕外层落在边框/机身（屏幕外）的比例上限
CHANGE_DIFF = 3              # 和 base 差 >= 这个值算「被改动」（和 screen_fit 的 same<3 对齐）


@dataclass
class FrameBounds:
    frame: int
    pasted_px: int
    outside_px: int
    outside_frac: float
    outside_area_frac: float
    hand_px: int = 0
    hand_frac: float = 0.0
    bezel_px: int = 0
    bezel_frac: float = 0.0
    direction: str = "-"
    max_out_px: float = 0.0
    ok: bool = True
    reason: str = ""

    def as_dict(self) -> dict:
        return asdict(self)


def quad_mask(shape: tuple[int, int], quad) -> np.ndarray:
    """屏幕四边形 → bool 掩膜。shape=(h,w)。"""
    m = np.zeros(shape[:2], np.uint8)
    q = np.asarray(quad, np.float32).reshape(-1, 2)
    cv.fillConvexPoly(m, np.round(q).astype(np.int32), 1)
    return m > 0


def bezel_band_mask(shape: tuple[int, int], quad, bezel_px: int = 24) -> np.ndarray:
    """屏幕四边形外一圈 bezel_px 像素的环，用来判「屏幕外但落在手机机身上」的部分。"""
    screen = quad_mask(shape, quad)
    k = max(1, int(bezel_px)) * 2 + 1
    grown = cv.dilate(screen.astype(np.uint8), cv.getStructuringElement(cv.MORPH_ELLIPSE, (k, k))) > 0
    return grown & ~screen


def _quad_edges_outside(quad, mask: np.ndarray):
    """四边形外的像素按 上/右/下/左 归类，返回 (方向串, 最大越出像素数)。"""
    if not mask.any():
        return "-", 0.0
    q = np.asarray(quad, np.float64).reshape(4, 2)
    ys, xs = np.nonzero(mask)
    pts = np.column_stack([xs, ys]).astype(np.float64)
    names = ["上", "右", "下", "左"]
    dists = []
    for k in range(4):
        p0, p1 = q[k], q[(k + 1) % 4]
        e = p1 - p0
        L = float(np.linalg.norm(e))
        if L < 1e-6:
            dists.append(np.full(len(pts), -1e9))
            continue
        n = np.array([e[1], -e[0]]) / L      # 顺时针四角（左上→右上→右下→左下）的外法线
        dists.append((pts - p0) @ n)
    D = np.stack(dists, axis=1)
    idx = D.argmax(1)
    mx = D[np.arange(len(D)), idx]
    pos = mx > 0
    if not pos.any():
        # 像素在多边形内但被标成 out（掩膜边缘误差）：退回到离哪条边最近
        idx2 = D.argmin(1)
        counts = [int((idx2 == k).sum()) for k in range(4)]
        mxv = float(np.max(-D[np.arange(len(D)), idx2]))
    else:
        counts = [int(((idx == k) & pos).sum()) for k in range(4)]
        mxv = float(mx.max())
    total = max(1, sum(counts))
    label = "".join(names[k] for k in range(4) if counts[k] / total >= 0.25)
    return label or "-", mxv


def _bbox_side_outside(screen_mask: np.ndarray, out_mask: np.ndarray):
    """没有四角轨迹时用屏幕掩膜的外接框判方向：返回 (方向串, 最大越出像素数)。"""
    if not out_mask.any():
        return "-", 0.0
    ys, xs = np.nonzero(screen_mask)
    if len(xs) == 0:
        return "-", 0.0
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())
    oy, ox = np.nonzero(out_mask)
    names = ["上", "右", "下", "左"]
    # 每个越界点对四条边的出界距离（正数才算出界）
    D = np.stack([
        (y0 - oy).astype(np.float64),
        (ox - x1).astype(np.float64),
        (oy - y1).astype(np.float64),
        (x0 - ox).astype(np.float64),
    ], axis=1)
    idx = D.argmax(1)
    mx = D[np.arange(len(D)), idx]
    pos = mx > 0
    if pos.any():
        counts = [int(((idx == k) & pos).sum()) for k in range(4)]
        mxv = float(mx.max())
    else:
        # 在外接框内但落在屏幕掩膜外（圆角/手指凹口）：按离屏幕最近的方向
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        dx, dy = ox - cx, oy - cy
        counts = [int((dy < 0).sum()), int((dx > 0).sum()), int((dy > 0).sum()), int((dx < 0).sum())]
        mxv = float(np.minimum.reduce([np.abs(dy), np.abs(dx)]).max())
    total = max(1, sum(counts))
    label = "".join(names[k] for k in range(4) if counts[k] / total >= 0.25)
    return label or "-", mxv


def evaluate_masks(pasted_mask, screen_mask, *, hand_mask=None, bezel_mask=None,
                   offscreen: bool = False, quad=None, frame: int = 0,
                   max_outside: float = MAX_OUTSIDE_FRAC,
                   max_hand: float = MAX_HAND_FRAC,
                   max_bezel: float = MAX_BEZEL_FRAC) -> FrameBounds:
    """核心判定：贴上去的像素（pasted_mask）和屏幕/手/边框掩膜比。

    普通层：pasted 落在 screen 外的比例 > max_outside，或落在 hand 里的比例 > max_hand → 不通过。
    声明过的屏幕外层（offscreen=True）：允许落在 screen 外，但 pasted 落在 hand 或 bezel（屏幕外、手机机身内）/
    边框区里的比例 > 线 → 不通过。
    """
    pasted = np.asarray(pasted_mask, bool)
    screen = np.asarray(screen_mask, bool)
    if pasted.shape != screen.shape:
        raise ValueError(f"pasted_mask {pasted.shape} 和 screen_mask {screen.shape} 尺寸不一致")
    n_p = int(pasted.sum())
    if n_p == 0:
        return FrameBounds(frame=frame, pasted_px=0, outside_px=0, outside_frac=0.0, outside_area_frac=0.0)
    screen_px = max(1, int(screen.sum()))
    outside = pasted & ~screen
    outside_px = int(outside.sum())
    hand = np.zeros_like(pasted) if hand_mask is None else np.asarray(hand_mask, bool)
    bezel = np.zeros_like(pasted) if bezel_mask is None else np.asarray(bezel_mask, bool)
    hand_px = int((pasted & hand).sum())
    bezel_px = int((pasted & bezel & ~screen).sum())
    outside_frac = outside_px / n_p
    hand_frac = hand_px / n_p
    bezel_frac = bezel_px / n_p
    if offscreen:
        direction, max_px = (_quad_edges_outside(quad, pasted & bezel & ~screen) if quad is not None
                             else _bbox_side_outside(screen, pasted & bezel & ~screen))
        bad_b = bezel_frac > max_bezel + 1e-12
        bad_h = hand_frac > max_hand + 1e-12
        ok = not (bad_b or bad_h)
        reasons = []
        if bad_b:
            reasons.append(f"屏幕外层盖住手机边框/机身 {bezel_frac * 100:.2f}%（{bezel_px}px，{direction}）")
        if bad_h:
            reasons.append(f"屏幕外层落在手/手指遮挡区 {hand_frac * 100:.2f}%（{hand_px}px）")
        reason = "；".join(reasons)
    else:
        direction, max_px = (_quad_edges_outside(quad, outside) if quad is not None
                             else _bbox_side_outside(screen, outside))
        bad_o = outside_frac > max_outside + 1e-12
        bad_h = hand_frac > max_hand + 1e-12
        ok = not (bad_o or bad_h)
        reasons = []
        if bad_o:
            reasons.append(f"贴上去的像素越出屏幕 {outside_frac * 100:.2f}%（{outside_px}px，{direction}，最多越出 {max_px:.0f}px）")
        if bad_h:
            reasons.append(f"贴上去的像素落在手/手指遮挡区 {hand_frac * 100:.2f}%（{hand_px}px）")
        reason = "；".join(reasons)
    return FrameBounds(frame=frame, pasted_px=n_p, outside_px=outside_px, outside_frac=outside_frac,
                       outside_area_frac=outside_px / screen_px, hand_px=hand_px, hand_frac=hand_frac,
                       bezel_px=bezel_px, bezel_frac=bezel_frac, direction=direction,
                       max_out_px=max_px, ok=ok, reason=reason)


def validate_declared_offscreen(layer_alpha_mask, screen_mask, bezel_mask, hand_mask=None,
                                reason: str = "", frame: int = 0, quad=None,
                                max_bezel: float = MAX_BEZEL_FRAC,
                                max_hand: float = MAX_HAND_FRAC) -> FrameBounds:
    """声明过的「屏幕外的层」走另一条规则：允许在屏幕外，但不许盖住手机边框/机身和手。"""
    if not (reason or "").strip():
        return FrameBounds(frame=frame, pasted_px=int(np.asarray(layer_alpha_mask, bool).sum()),
                           outside_px=0, outside_frac=0.0, outside_area_frac=0.0,
                           ok=False, reason="声明屏幕外层必须写理由（--offscreen-reason）")
    return evaluate_masks(layer_alpha_mask, screen_mask, hand_mask=hand_mask, bezel_mask=bezel_mask,
                          offscreen=True, quad=quad, frame=frame, max_bezel=max_bezel, max_hand=max_hand)


def _ranges(frames: list[int]) -> list[str]:
    if not frames:
        return []
    out, a, p = [], frames[0], frames[0]
    for f in frames[1:]:
        if f == p + 1:
            p = f
            continue
        out.append(f"{a}" if a == p else f"{a}–{p}")
        a = p = f
    out.append(f"{a}" if a == p else f"{a}–{p}")
    return out


def format_report(rows: list[FrameBounds], *, start_frame: int = 0, source_name: str = "",
                  frame_label: str = "成片") -> str:
    """把逐帧结果整理成一段报告（越界帧、越出多少、往哪边、最长连续）。"""
    bad = [r for r in rows if not r.ok]
    if not bad:
        mx = max((r.outside_frac for r in rows), default=0.0)
        mh = max((r.hand_frac for r in rows), default=0.0)
        return f"{source_name + '：' if source_name else ''}贴屏越界检查 PASS（{len(rows)} 帧，屏幕外最大 {mx * 100:.2f}%，手/遮挡区最大 {mh * 100:.2f}%）"
    # 最长连续越界
    best, cur, cur_start, best_range = 0, 0, 0, (0, 0)
    for r in rows:
        if not r.ok:
            if cur == 0:
                cur_start = r.frame
            cur += 1
            if cur > best:
                best, best_range = cur, (cur_start, r.frame)
        else:
            cur = 0
    lines = [f"{source_name + '：' if source_name else ''}贴屏越界检查 FAIL：{len(bad)}/{len(rows)} 帧越界，"
             f"最长连续 {best} 帧（{best_range[0]}–{best_range[1]}，{frame_label}帧号 {start_frame + best_range[0]}–"
             f"{start_frame + best_range[1]}）"]
    # 按连续段列出：每段给起止、方向、最高比例、最多越出像素
    groups, curg = [], []
    for r in rows:
        if not r.ok:
            curg.append(r)
        else:
            if curg:
                groups.append(curg)
                curg = []
    if curg:
        groups.append(curg)
    for g in groups:
        f0, f1 = g[0].frame, g[-1].frame
        worst = max(g, key=lambda r: r.outside_frac + r.bezel_frac + r.hand_frac)
        dirs = sorted({r.direction for r in g if r.direction != "-"}) or ["-"]
        fracs = [r.outside_frac for r in g]
        extra = ""
        if any(r.bezel_px for r in g):
            extra += f"，屏幕外层盖边框最高 {max(r.bezel_frac for r in g) * 100:.2f}%"
        if any(r.hand_px for r in g):
            extra += f"，手/遮挡区最高 {max(r.hand_frac for r in g) * 100:.2f}%"
        lines.append(
            f"  帧 {f0}–{f1}（{frame_label} {start_frame + f0}–{start_frame + f1}）共 {len(g)} 帧："
             f"屏幕外 {min(fracs) * 100:.2f}%–{max(fracs) * 100:.2f}%（最重 帧 {worst.frame}，{worst.outside_frac * 100:.2f}%，"
             f"{worst.outside_px}px，方向 {','.join(dirs)}，最多越出 {worst.max_out_px:.0f}px）{extra}")
    # 逐帧清单（越界帧）
    for r in bad:
        lines.append(f"    帧 {r.frame}（{frame_label} {start_frame + r.frame}）：屏幕外 {r.outside_frac * 100:.2f}% "
                     f"({r.outside_px}/{r.pasted_px}px) 方向 {r.direction} 最多 {r.max_out_px:.0f}px"
                     + (f" 边框 {r.bezel_frac * 100:.2f}% ({r.bezel_px}px)" if r.bezel_px else "")
                     + (f" 手/遮挡 {r.hand_frac * 100:.2f}% ({r.hand_px}px)" if r.hand_px else ""))
    return "\n".join(lines)


def _natural_key(path: Path):
    import re
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", path.name)]


def _is_video(path: Path) -> bool:
    return path.suffix.lower() in {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".mpg", ".mpeg"}


def _read_video_frames(path: Path, start: int = 0, count: int | None = None) -> list[np.ndarray]:
    cap = cv.VideoCapture(str(path))
    if not cap.isOpened():
        raise ValueError(f"打不开视频：{path}")
    if start:
        cap.set(cv.CAP_PROP_POS_FRAMES, start)
    frames = []
    limit = count if count is not None else 10 ** 9
    for _ in range(limit):
        ok, f = cap.read()
        if not ok:
            break
        frames.append(f)
    cap.release()
    return frames


def load_sequence(path: str | Path, *, start: int = 0, count: int | None = None,
                  name: str = "") -> list[np.ndarray]:
    """读「贴好的画面或没贴之前的画面」：目录（f*.png/jpg 排序）、视频、或单张图。"""
    p = Path(path)
    if not p.exists():
        raise ValueError(f"{name or '输入'}不存在：{p}")
    if p.is_dir():
        imgs = [f for f in sorted(p.iterdir(), key=_natural_key)
                if f.suffix.lower() in {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}]
        if not imgs:
            raise ValueError(f"{name or '目录'}里没有图片：{p}")
        imgs = imgs[start:]
        if count is not None:
            imgs = imgs[:count]
        frames = []
        for f in imgs:
            im = cv.imread(str(f), cv.IMREAD_COLOR)
            if im is None:
                raise ValueError(f"读不了图片：{f}")
            frames.append(im)
        return frames
    if _is_video(p):
        return _read_video_frames(p, start, count)
    im = cv.imread(str(p), cv.IMREAD_COLOR)
    if im is None:
        raise ValueError(f"读不了图片：{p}")
    return [im] * (count if count is not None else 1) if start == 0 else [im]


def load_quads(path: str | Path, n: int | None = None) -> np.ndarray:
    """读四角轨迹：JSON / npy / npz / 文本（每帧 8 个数或 4 个 x,y）。返回 (N,4,2)。"""
    p = Path(path)
    if not p.exists():
        raise ValueError(f"四角轨迹不存在：{p}")
    ext = p.suffix.lower()
    if ext == ".npy":
        arr = np.load(p)
    elif ext == ".npz":
        z = np.load(p)
        keys = list(z.keys())
        if not keys:
            raise ValueError(f"npz 里没有数组：{p}")
        arr = z["quads"] if "quads" in z else z[keys[0]]
    else:
        txt = p.read_text()
        try:
            obj = json.loads(txt)
            if isinstance(obj, dict):
                for k in ("quads", "quad", "trace", "frames"):
                    if k in obj:
                        obj = obj[k]
                        break
                else:
                    # 允许 {帧号: quad} 的数字键映射
                    if all(str(k).lstrip("-").isdigit() for k in obj.keys()):
                        obj = [obj[k] for k in sorted(obj.keys(), key=lambda x: int(x))]
            if isinstance(obj, list) and obj and isinstance(obj[0], dict) and "quad" in obj[0]:
                obj = [x["quad"] for x in obj]
            arr = np.asarray(obj)
        except json.JSONDecodeError:
            rows = []
            for line in txt.splitlines():
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                nums = [float(x) for x in line.replace(",", " ").replace(";", " ").split()]
                if len(nums) == 8:
                    rows.append(nums)
                elif len(nums) == 4:
                    rows.append(nums)
                else:
                    raise ValueError(f"四角轨迹第 {len(rows) + 1} 行数字个数不对（要 8 个）：{line}")
            arr = np.asarray(rows)
    arr = np.asarray(arr, np.float32)
    if arr.ndim == 1 and arr.size == 8:
        arr = arr.reshape(1, 4, 2)
    elif arr.ndim == 2 and arr.shape == (4, 2):
        arr = arr.reshape(1, 4, 2)
    elif arr.ndim == 2 and arr.shape[1] == 8:
        arr = arr.reshape(-1, 4, 2)
    elif arr.ndim == 2 and arr.shape[1] == 4 and arr.shape[0] % 4 == 0:
        arr = arr.reshape(-1, 4, 2)
    if arr.ndim != 3 or arr.shape[1:] != (4, 2):
        raise ValueError(f"四角轨迹形状不对（要 N×4×2）：{p} → {arr.shape}")
    if n is not None and len(arr) < n:
        raise ValueError(f"四角轨迹只有 {len(arr)} 帧，要 {n} 帧：{p}")
    return arr


def _screen_from_base(frame: np.ndarray, key_bgr: np.ndarray | None, tol: int = 40, roi=None):
    """用 screen_fit 已有的量法从没贴之前的画面量屏幕（最大连通块 + 凸包，5×5 外扩）。"""
    import screen_fit as sf
    if key_bgr is None:
        key_bgr = sf.auto_key(frame, roi)
    scr, hull, d = sf.screen_region(frame, key_bgr, tol, roi)
    if hull is not None:
        return hull
    # 兜底：screen_region 的最低面积门槛是 2000，小测试图可能过不了；同法（最大连通块凸包）不设门槛
    dd = np.abs(frame.astype(np.int16) - np.asarray(key_bgr, np.int16)[None, None]).max(2)
    m = (dd < tol).astype(np.uint8)
    if roi:
        x0, y0, x1, y1 = [int(v) for v in roi]
        r = np.zeros_like(m)
        r[y0:y1, x0:x1] = m[y0:y1, x0:x1]
        m = r
    n, lab, st, _ = cv.connectedComponentsWithStats(m, 8)
    if n < 2:
        return None
    big = 1 + int(np.argmax(st[1:, cv.CC_STAT_AREA]))
    if st[big, cv.CC_STAT_AREA] < 2000:
        return None
    pts = np.column_stack(np.nonzero(lab == big))[:, ::-1].astype(np.int32)
    hull = np.zeros(m.shape, np.uint8)
    cv.fillConvexPoly(hull, cv.convexHull(pts), 1)
    hull = cv.dilate(hull, np.ones((5, 5), np.uint8))
    return hull > 0


def screen_mask_from_base(frame: np.ndarray, key_bgr: np.ndarray | None = None,
                          tol: int = 40, roi=None) -> np.ndarray | None:
    """公开给 phone_paste：用 screen_fit 的量法从没贴之前的帧量出屏幕区域（bool 掩膜）。"""
    return _screen_from_base(frame, key_bgr, tol, roi)


def _format_direction_mask(mask: np.ndarray) -> str:
    # 仅用于没有四角轨迹；调用方会传 screen mask
    return "-"


def _annotated_worst(plate: np.ndarray, base: np.ndarray, screen: np.ndarray, changed: np.ndarray,
                     row: FrameBounds, start_frame: int) -> np.ndarray:
    """画最严重那一帧：绿色=屏幕区，红色=屏幕外被改动的像素。"""
    img = plate.copy()
    # 屏幕轮廓
    cnts, _ = cv.findContours(screen.astype(np.uint8), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    cv.drawContours(img, cnts, -1, (0, 200, 0), 2)
    out = changed & ~screen
    if out.any():
        layer = np.zeros_like(img)
        layer[out] = (0, 0, 255)      # BGR red
        img = cv.addWeighted(img, 0.55, layer, 0.45, 0)
        cnts, _ = cv.findContours(out.astype(np.uint8), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
        cv.drawContours(img, cnts, -1, (0, 0, 255), 2)
    label = (f"frame {row.frame} (film {start_frame + row.frame})  "
             f"outside {row.outside_frac * 100:.2f}%  "
             f"px {row.outside_px}  dir {row.direction}  max {row.max_out_px:.0f}px")
    cv.rectangle(img, (0, 0), (img.shape[1], 34), (0, 0, 0), -1)
    cv.putText(img, label, (10, 24), cv.FONT_HERSHEY_SIMPLEX, 0.72, (255, 255, 255), 2, cv.LINE_AA)
    return img


def run_check(plate_path, base_path, *, quad_path=None, base_in: int = 0, plate_in: int = 0,
              frames: int | None = None, start_frame: int = 0, roi=None, key="auto",
              tol: int = 40, max_outside: float = MAX_OUTSIDE_FRAC, diff_thr: int = CHANGE_DIFF,
              sheet: str | None = None, quiet: bool = False) -> tuple[int, list[FrameBounds], str]:
    """贴完之后的独立检查（paste_bounds.py 的主逻辑）。返回 (退出码, 逐帧结果, 报告文本)。"""
    plate_frames = load_sequence(plate_path, start=plate_in, count=frames, name="--plate")
    n = frames if frames is not None else len(plate_frames)
    base_frames = load_sequence(base_path, start=base_in, count=n, name="--base")
    if len(base_frames) < len(plate_frames):
        raise ValueError(f"没贴之前的画面帧数不够：base {len(base_frames)}，plate {len(plate_frames)}")
    base_frames = base_frames[:len(plate_frames)]
    n = len(plate_frames)
    quads = load_quads(quad_path, n) if quad_path else None

    if key == "auto":
        # 和 screen_fit 一样：拿中间那帧量底色（BGR）
        import screen_fit as sf
        key_bgr = sf.auto_key(base_frames[n // 2], roi)
    else:
        vals = [int(v) for v in str(key).split(",")]
        if len(vals) != 3:
            raise ValueError(f"--key 要 auto 或 R,G,B：{key}")
        key_bgr = np.array(vals[::-1], float)   # CLI 给 RGB，screen_fit 用 BGR

    rows: list[FrameBounds] = []
    worst_i, worst_score = 0, -1.0
    for i in range(n):
        b = base_frames[i]
        p = plate_frames[i]
        if p.shape != b.shape:
            raise ValueError(f"第 {i} 帧尺寸不一致：plate {p.shape} vs base {b.shape}")
        if quads is not None:
            q = quads[i]
            screen = quad_mask(b.shape[:2], q)
        else:
            screen = _screen_from_base(b, key_bgr, tol, roi)
            q = None
            if screen is None:
                raise ValueError(f"第 {i} 帧在没贴之前的画面上找不到屏幕（底色 {key_bgr[::-1].astype(int).tolist()}）；给 --key/--roi 或 --quad")
        changed = np.abs(p.astype(np.int16) - b.astype(np.int16)).max(2) >= int(diff_thr)
        row = evaluate_masks(changed, screen, offscreen=False, quad=q, frame=i, max_outside=max_outside)
        # 额外记下占屏幕面积比例（已经在 evaluate_masks 里算好）
        rows.append(row)
        score = row.outside_frac
        if score > worst_score:
            worst_i, worst_score = i, score

    # 整段 / 最长连续越界
    best, cur, cur_start, best_range = 0, 0, 0, (0, 0)
    for r in rows:
        if not r.ok:
            if cur == 0:
                cur_start = r.frame
            cur += 1
            if cur > best:
                best, best_range = cur, (cur_start, r.frame)
        else:
            cur = 0

    # 逐帧输出
    lines = []
    for r in rows:
        tag = "越界" if not r.ok else "OK"
        lines.append(f"帧 {r.frame:4d}（成片 {start_frame + r.frame:5d}）：屏幕外改动 {r.outside_frac * 100:6.2f}% "
                     f"({r.outside_px:6d}/{r.pasted_px:6d}px，占屏面积 {r.outside_area_frac * 100:5.2f}%) "
                     f"方向 {r.direction:<2s} 最多越出 {r.max_out_px:5.1f}px  {tag}")
    bad = [r for r in rows if not r.ok]
    summary_lines = [
        f"检查：{Path(str(plate_path)).name} 对比 base {Path(str(base_path)).name}，{n} 帧"
        + (f"，quad={Path(str(quad_path)).name}" if quad_path else "（无四角轨迹，用 screen_fit.py 的量法从 base 量屏幕）"),
        f"最长连续越界：{best} 帧" + (f"（帧 {best_range[0]}–{best_range[1]}，成片 {start_frame + best_range[0]}–{start_frame + best_range[1]}）" if best else ""),
    ]
    if bad:
        summary_lines.append(format_report(rows, start_frame=start_frame, source_name=Path(str(plate_path)).name))
    else:
        mx = max((r.outside_frac for r in rows), default=0.0)
        summary_lines.append(f"结论：PASS（屏幕外改动最大 {mx * 100:.2f}%，上限 {max_outside * 100:.1f}%；越界帧 0/{n}）")

    # 保存最严重一帧标注图
    if sheet is None:
        nm = Path(str(plate_path)).stem if Path(str(plate_path)).is_file() else Path(str(plate_path)).name
        sheet = str(Path.cwd() / f"paste_bounds_{nm}.jpg")
    sheet_p = Path(sheet)
    if sheet_p.parent and not sheet_p.parent.exists():
        sheet_p.parent.mkdir(parents=True, exist_ok=True)
    # 重新量一次最重帧的屏幕掩膜用于画图
    b = base_frames[worst_i]
    p = plate_frames[worst_i]
    if quads is not None:
        screen = quad_mask(b.shape[:2], quads[worst_i])
    else:
        screen = _screen_from_base(b, key_bgr, tol, roi)
    changed = np.abs(p.astype(np.int16) - b.astype(np.int16)).max(2) >= int(diff_thr)
    annotated = _annotated_worst(p, b, screen, changed, rows[worst_i], start_frame)
    cv.imwrite(str(sheet_p), annotated, [cv.IMWRITE_JPEG_QUALITY, 88])
    summary_lines.append(f"最严重一帧：帧 {rows[worst_i].frame}（成片 {start_frame + rows[worst_i].frame}），"
                         f"屏幕外 {rows[worst_i].outside_frac * 100:.2f}%，方向 {rows[worst_i].direction}，"
                         f"标注图 → {sheet_p}")
    summary_lines.append("结果：FAIL" if bad else "结果：PASS")
    text = "\n".join(lines + ["", *summary_lines])
    if not quiet:
        print(text)
    return (1 if bad else 0), rows, text


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="检查贴屏内容有没有画到屏幕外面（逐帧）。")
    ap.add_argument("--plate", required=True, help="贴好的画面：png 目录 / 视频 / 单张图")
    ap.add_argument("--base", required=True, help="没贴之前的画面：png 目录 / 视频 / 单张图")
    ap.add_argument("--quad", default=None, help="屏幕四角轨迹（JSON / npy / npz / 文本，每帧 4 角）")
    ap.add_argument("--base-in", type=int, default=0, help="--base 是视频/目录时从第几帧起")
    ap.add_argument("--plate-in", type=int, default=0, help="--plate 是视频/目录时从第几帧起")
    ap.add_argument("--frames", type=int, default=None, help="只查几帧（默认取 plate 全部）")
    ap.add_argument("--start-frame", type=int, default=0, help="这一段第一帧在成片里的帧号（写进报告）")
    ap.add_argument("--roi", default=None, help="x0,y0,x1,y1：只在框内量屏幕（和 screen_fit 一样）")
    ap.add_argument("--key", default="auto", help="屏幕底色 auto 或 R,G,B")
    ap.add_argument("--tol", type=int, default=40, help="底色容差（screen_fit 默认 40）")
    ap.add_argument("--diff-thr", type=int, default=CHANGE_DIFF, help="和 base 差多少算被改动（默认 3）")
    ap.add_argument("--max-outside", type=float, default=MAX_OUTSIDE_FRAC, help="屏幕外改动比例上限（默认 0.01）")
    ap.add_argument("--sheet", default=None, help="最严重一帧标注图保存路径")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)
    roi = [int(v) for v in a.roi.split(",")] if a.roi else None
    try:
        rc, _, _ = run_check(a.plate, a.base, quad_path=a.quad, base_in=a.base_in, plate_in=a.plate_in,
                             frames=a.frames, start_frame=a.start_frame, roi=roi, key=a.key, tol=a.tol,
                             max_outside=a.max_outside, diff_thr=a.diff_thr, sheet=a.sheet, quiet=a.quiet)
        return rc
    except Exception as e:  # noqa: BLE001
        print(f"paste_bounds：{e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
