# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""screen_fit.py — 量「贴进去的界面」和模型画的屏幕对不对得上。只读，不改素材。

检查以下偏差：
  漏底：源里是屏幕底色、贴完还是原样（界面没盖到）、而且周围界面颜色跟底色差 >20（米色界面上的白边也看得出来）的像素。
  越界：源里不是屏幕、也不是挡在屏上的手指，贴完却变了（界面盖到了边框/手/背景上）。
  屏幕外改动：贴上去的像素（和源不一样）落在模型画的屏幕（最大连通块凸包）之外的比例 > --max-outside（默认 1%）就 FAIL；
  逐帧报越界帧、比例、方向、最多越出几像素（和 paste_bounds.py 同一套判定）。
逐帧统计，按「最宽的那条缝有几像素」判：缝宽 ≥ --max-gap（默认 2px）且连续 ≥ 3 帧就 FAIL。
用法：
  screen_fit.py <take.mp4> --in A --frames N --paste <贴好的 png 目录> [--key auto|R,G,B] [--roi x0,y0,x1,y1]
                [--sheet study/fit_<名>.jpg]
退出码：0 PASS，1 FAIL。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import paste_bounds as pb  # noqa: E402


def frames_of(path, a, n):
    cap = cv.VideoCapture(str(path))
    cap.set(cv.CAP_PROP_POS_FRAMES, a)
    out = []
    for _ in range(n):
        ok, f = cap.read()
        if not ok:
            break
        out.append(f)
    return out


def auto_key(f, roi):
    hsv = cv.cvtColor(f, cv.COLOR_BGR2HSV)
    cand = (hsv[..., 2] > 200) & (hsv[..., 1] < 60)
    if roi:
        m = np.zeros_like(cand)
        x0, y0, x1, y1 = roi
        m[y0:y1, x0:x1] = True
        cand &= m
    return np.median(f[cand], 0) if cand.sum() > 500 else np.array([255, 255, 255], float)   # BGR


def screen_region(src, key, tol, roi):
    """模型画的屏幕：屏幕底色的最大块 + 同凸包里的其他底色块（手指挖的凹口不算）。返回 (底色掩膜, 凸包掩膜)。"""
    d = np.abs(src.astype(np.int16) - key[None, None].astype(np.int16)).max(2)
    m = (d < tol).astype(np.uint8)
    if roi:
        r = np.zeros_like(m)
        x0, y0, x1, y1 = roi
        r[y0:y1, x0:x1] = m[y0:y1, x0:x1]
        m = r
    n, lab, st, _ = cv.connectedComponentsWithStats(m, 8)
    if n < 2:
        return None, None, d
    big = 1 + int(np.argmax(st[1:, cv.CC_STAT_AREA]))
    if st[big, cv.CC_STAT_AREA] < 2000:
        return None, None, d
    pts = np.column_stack(np.nonzero(lab == big))[:, ::-1].astype(np.int32)
    hull = np.zeros_like(m)
    cv.fillConvexPoly(hull, cv.convexHull(pts), 1)
    hull = cv.dilate(hull, np.ones((5, 5), np.uint8))
    return (m > 0) & (hull > 0), hull > 0, d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("take")
    ap.add_argument("--in", dest="a", type=int, required=True)
    ap.add_argument("--frames", type=int, required=True)
    ap.add_argument("--paste", required=True)
    ap.add_argument("--key", default="auto")
    ap.add_argument("--tol", type=int, default=40)
    ap.add_argument("--roi", default=None)
    ap.add_argument("--max-gap", type=float, default=2.0)
    ap.add_argument("--max-outside", type=float, default=pb.MAX_OUTSIDE_FRAC,
                    help="屏幕外被改动的像素占贴上去像素的比例上限（默认 1%%；见 paste_bounds.py）")
    ap.add_argument("--sheet", default=None)
    a = ap.parse_args()
    roi = [int(v) for v in a.roi.split(",")] if a.roi else None
    src = frames_of(a.take, a.a, a.frames)
    outs = sorted(Path(a.paste).glob("f*.png"))[: a.frames]
    if len(src) < a.frames or len(outs) < a.frames:
        sys.exit(f"帧数不够：源 {len(src)}，贴片 {len(outs)}，要 {a.frames}")
    key = auto_key(src[len(src) // 2], roi) if a.key == "auto" else np.array([int(v) for v in a.key.split(",")][::-1], float)
    rows, worst, areas = [], (-1, None), []
    bound_rows = []
    name = Path(a.paste).name
    for i, (s, op) in enumerate(zip(src, outs)):
        o = cv.imread(str(op))
        scr, hull, d = screen_region(s, key, a.tol, roi)
        if scr is None:
            rows.append((i, 0.0, 0, 0, "-"))
            continue
        same = np.abs(o.astype(np.int16) - s.astype(np.int16)).max(2) < 3   # 没贴到的像素和源逐位相同；界面里恰好接近底色的浅色块（选中行）差 5–10，不算
        # 贴上去的像素（和源不一样）里落在模型画的屏幕（最大连通块凸包）之外的比例——files 那一镜的
        # 模型白纸会把贴片撑出屏幕，旧检查只看 25px 外圈里离底色远的像素，量不到。
        bound_rows.append(pb.evaluate_masks(~same, hull, offscreen=False, frame=a.a + i,
                                            max_outside=a.max_outside))
        left = (scr & same).astype(np.uint8)
        # 只算看得出来的：漏底块外面一圈的贴片颜色离底色远（浅色界面上的白边看不出来，不算）
        n, lab, st, _ = cv.connectedComponentsWithStats(left, 8)
        vis = np.zeros_like(left)
        # 缝一定贴着屏幕边；界面自己画的白字、白图标在屏幕中间，和底色一样是正常的，不算
        edge = (hull > 0) & ~(cv.erode(hull.astype(np.uint8), np.ones((13, 13), np.uint8)) > 0)
        for j in range(1, n):
            if st[j, cv.CC_STAT_AREA] < 6:
                continue
            blob = (lab == j).astype(np.uint8)
            if not (blob.astype(bool) & edge).any():
                continue
            ring = (cv.dilate(blob, np.ones((7, 7), np.uint8)) > 0) & (blob == 0) & hull & ~same
            if ring.sum() < 4:
                continue
            if np.abs(o[ring].astype(np.int16) - key[None].astype(np.int16)).max(1).mean() > 20:
                vis[lab == j] = 1
        gap = float(cv.distanceTransform(vis, cv.DIST_L2, 3).max() * 2) if vis.any() else 0.0
        # 越界：源里离底色很远（边框/手/背景）且在屏幕凸包外圈，贴完变了
        far = d >= 80
        ring_out = (cv.dilate(hull.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0) & ~hull
        over = (far & ring_out & ~same).sum()
        side = "-"
        if vis.any():
            ys, xs = np.nonzero(vis)
            hy, hx = np.nonzero(hull)
            cx = (xs.mean() - hx.min()) / max(1, hx.max() - hx.min())
            cy = (ys.mean() - hy.min()) / max(1, hy.max() - hy.min())
            side = ("上" if cy < 0.2 else "下" if cy > 0.8 else "") + ("左" if cx < 0.2 else "右" if cx > 0.8 else "")
            side = side or "中"
        pasted = (~same).astype(np.uint8)
        pasted = cv.morphologyEx(pasted, cv.MORPH_OPEN, np.ones((5, 5), np.uint8))
        areas.append(float(pasted.sum()))
        rows.append((i, gap, int(vis.sum()), int(over), side))
        score = gap * 1000 + vis.sum()
        if score > worst[0]:
            worst = (score, (i, o, vis, hull))
    bad = [r for r in rows if r[1] >= a.max_gap]
    run, best = 0, 0
    prev = None
    for r in rows:
        run = run + 1 if (r[1] >= a.max_gap and prev is not None and prev[1] >= a.max_gap) or (r[1] >= a.max_gap and run == 0) else (0 if r[1] < a.max_gap else 1)
        best = max(best, run)
        prev = r
    gaps = np.array([r[1] for r in rows])
    over_max = max(r[3] for r in rows)
    # 跳形：贴上去的那块（贴完和源不一样的像素）面积突然变了——屏幕四角找错了，界面被拉成斜飞的一片
    # 和前后 9 帧中位比，差 >25% 连续 ≥3 帧 FAIL。
    ar = np.array(areas)
    jump = np.zeros(len(ar), bool)
    for i in range(len(ar)):
        med = np.median(ar[max(0, i - 4): i + 5])
        jump[i] = med > 0 and abs(ar[i] - med) / med > 0.25
    jrun, jbest = 0, 0
    for j in jump:
        jrun = jrun + 1 if j else 0
        jbest = max(jbest, jrun)
    glob_med = np.median(ar) if len(ar) else 0
    far_off = [i for i, v in enumerate(ar) if glob_med > 0 and abs(v - glob_med) / glob_med > 0.35]
    out_bad = [r for r in bound_rows if not r.ok]
    out_max = max((r.outside_frac for r in bound_rows), default=0.0)
    out_dirs = sorted({r.direction for r in out_bad if r.direction != "-"}) or ["-"]
    print(f"跳形：贴片面积偏离前后中位 >25% 的最长连续 {jbest} 帧；偏离全段中位 >35% 的帧 {len(far_off)}/{len(ar)}"
          + (f"（{a.a + far_off[0]}–{a.a + far_off[-1]}）" if far_off else ""))
    print(f"越出屏幕：最大 屏幕外改动 {out_max * 100:.2f}%（上限 {a.max_outside * 100:.1f}%），"
          f"越界帧 {len(out_bad)}/{len(bound_rows)}"
          + (f"（源帧 {out_bad[0].frame}–{out_bad[-1].frame}，方向 {','.join(out_dirs)}，"
             f"最多越出 {max(r.max_out_px for r in out_bad):.0f}px）" if out_bad else ""))
    if out_bad:
        print(pb.format_report(bound_rows, start_frame=0, source_name=name, frame_label="源"))
    fail = best >= 3 or over_max > 400 or jbest >= 3 or len(far_off) >= 3 or bool(out_bad)
    print(f"{name}: 漏底缝最宽 {gaps.max():.1f}px（中位 {np.median(gaps):.1f}），超 {a.max_gap:g}px 的帧 {len(bad)}/{len(rows)}，最长连续 {best} 帧；"
          f"越界最多 {over_max}px；位置 {sorted({r[4] for r in bad}) or '-'}")
    if a.sheet and worst[1] is not None:
        i, o, vis, hull = worst[1]
        show = o.copy()
        show[vis > 0] = (0, 0, 255)
        ys, xs = np.nonzero(hull)
        y0, y1, x0, x1 = max(0, ys.min() - 30), min(o.shape[0], ys.max() + 30), max(0, xs.min() - 30), min(o.shape[1], xs.max() + 30)
        crop = np.hstack([o[y0:y1, x0:x1], show[y0:y1, x0:x1]])
        sc = 700 / crop.shape[0]
        cv.imwrite(a.sheet, cv.resize(crop, None, fx=sc, fy=sc), [cv.IMWRITE_JPEG_QUALITY, 85])
        print(f"最差一帧 {a.a + i}（左原样、右红色=漏底）→ {a.sheet}")
    print("结果：FAIL" if fail else "结果：PASS")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    main()
