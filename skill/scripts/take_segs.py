# /// script
# requires-python = ">=3.11"
# dependencies = ["opencv-python-headless", "numpy"]
# ///
"""take_segs.py：找一条生成视频里模型自己切的镜头（Seedance 一条 ≤10s 里常有 2–4 镜）。
用途：
  - 对剧本：这条 take 的镜头数和剧本写的对不对得上；
  - 剪辑：只在 take 之间、或这里报出的片内切点上切（不从一条连续镜头中间剪开）；
  - 贴片：phone_paste.py 用 cuts() 阻止跨切点贴片。
判切：相邻帧 64 级灰度直方图的卡方距离 > 0.25，且平均像素差 > max(18, 6 × 全条中位)；两刀至少隔 10 帧；
      前后两帧 ORB 单应内点多（continuous()）的算甩镜，不算切。
快速运动可能被误判为切点，因此结合前后多帧做筛选。
所以只当「贴片不许跨」的门用（误报的代价只是把贴片分两段），不当剪辑的门。
用法：
  take_segs.py <take.mp4…>            → stdout JSON {路径: {frames, cuts, segs}}，stderr 每条一行
  take_segs.py <take.mp4> --span A N  → 段 [A, A+N) 跨了片内切点就退出 1，并说跨的是哪一刀
"""
from __future__ import annotations

import json
import sys
from functools import lru_cache

import cv2 as cv
import numpy as np


_ORB = cv.ORB_create(1500)
_BF = cv.BFMatcher(cv.NORM_HAMMING, crossCheck=True)


def continuous(path: str, i: int) -> bool:
    """候选切点 i 前后两帧能用一个单应对上大量特征点 → 是快速甩镜，不是硬切。
    门槛：内点 ≥100 且占匹配 ≥25%。"""
    c = cv.VideoCapture(path)
    c.set(cv.CAP_PROP_POS_FRAMES, i - 1)
    fs = [c.read()[1] for _ in range(2)]
    if any(f is None for f in fs):
        return False
    ga, gb = [cv.cvtColor(cv.resize(f, (640, 360)), cv.COLOR_BGR2GRAY) for f in fs]
    ka, da = _ORB.detectAndCompute(ga, None)
    kb, db = _ORB.detectAndCompute(gb, None)
    if da is None or db is None or len(ka) < 10 or len(kb) < 10:
        return False
    m = _BF.match(da, db)
    if len(m) < 8:
        return False
    pa = np.float32([ka[x.queryIdx].pt for x in m])
    pb = np.float32([kb[x.trainIdx].pt for x in m])
    _, inl = cv.findHomography(pa, pb, cv.RANSAC, 4.0)
    n = int(inl.sum()) if inl is not None else 0
    return n >= 100 and n >= 0.25 * len(m)


@lru_cache(None)
def scan(path: str):
    cap = cv.VideoCapture(path)
    prev, ph, sc, n = None, None, [], 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        g = cv.cvtColor(cv.resize(f, (320, 180)), cv.COLOR_BGR2GRAY)
        h = cv.calcHist([g], [0], None, [64], [0, 256]).ravel()
        h /= h.sum()
        if prev is not None:
            chi = float(cv.compareHist(ph.astype(np.float32), h.astype(np.float32), cv.HISTCMP_CHISQR_ALT))
            md = float(np.abs(g.astype(np.int16) - prev).mean())
            sc.append((n, chi, md))
        prev, ph = g.astype(np.int16), h
        n += 1
    cuts = []
    base = (np.median([m for _, _, m in sc]) if sc else 0.0) + 1e-3
    md_by = {i: md for i, _, md in sc}

    def _in_motion_burst(i: int, md: float) -> bool:
        high = 0
        for j in range(max(1, i - 4), min(n, i + 5)):
            if j == i:
                continue
            if md_by.get(j, 0.0) >= 0.5 * md:
                high += 1
        return high >= 2

    for i, chi, md in sc:
        if not (md > max(18, 6 * base) and chi > 0.25):
            continue
        if cuts and i - cuts[-1] < 10:
            continue
        if _in_motion_burst(i, md):
            continue
        if continuous(path, i):
            continue
        cuts.append(i)
    segs, a = [], 0
    for c in cuts + [n]:
        segs.append([a, c])
        a = c
    return {"frames": n, "cuts": cuts, "segs": segs}


def cuts(path) -> list[int]:
    return scan(str(path))["cuts"]


def crossing(path, a: int, n: int) -> list[int]:
    """[a, a+n) 里面（不含起点）的片内切点。"""
    return [c for c in cuts(path) if a < c < a + n]


def main():
    args = sys.argv[1:]
    if "--span" in args:
        k = args.index("--span")
        a, n = int(args[k + 1]), int(args[k + 2])
        bad = crossing(args[0], a, n)
        if bad:
            print(f"{args[0]}：段 {a}–{a + n} 跨了片内切点 {bad}（切点后是另一个镜头）", file=sys.stderr)
            sys.exit(1)
        print("OK")
        return
    out = {}
    for p in args:
        r = scan(p)
        out[p] = r
        print(p.split("/")[-1], r["frames"], r["cuts"], file=sys.stderr)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
