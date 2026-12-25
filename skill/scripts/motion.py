#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""motion.py — 检查镜头运动与内容变化。

用法：motion.py <成片> --timeline timeline.json [--out study/motion.md]

做法：每相邻两帧（缩到 480 宽、灰度）用特征点估一个相似变换（= 镜头在推拉摇），
把前一帧按它对齐后再比：对齐后还在变的像素占比 = 「内容在动」，变换本身 = 「镜头在动」。
三项 FAIL：
  1. 动态 PPT，按剪辑表里每镜声明的 motion 查（timeline.json 里有；没写的 gen-video 镜按 model 算）：
     - model：每 0.5 秒对齐镜头运动后，非刚性变化面积须 ≥ --model-area（默认 0.3%）。
       连续 > --ppt-sec 秒（默认 1.5）达不到 = 名义上是视频，其实只有镜头在动（或人站着不动）。
     - info / 没声明：镜头在动、内容一个像素都没变的连续段 > --ppt-sec 秒。
     - plate（静图 + 运镜）：超过 1 秒就 FAIL。
     - product（product_shot.py 拍的产品镜头）：不查。立体的真东西，只有镜头在走也成立。
     check.py 的「最长不动」抓不住快推快摇，这一项专抓它。
  2. 空震：镜头来回抖（--shake-px 以上、几帧内速度反向 ≥2 次），而抖之前和抖完之后画面信息几乎没变。
     打击/震动只配新信息。
  3. 错位重剪：剪点前后其实是同一画面，只是挪了一点或缩放了一点（对齐后几乎全对得上）。
     同一信息换个位置连着切，是视觉噪音；要么合成一镜，要么换成新的信息。
阈值都在参数里，改阈值要在 LOG.md 写一行谁同意的。
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import deque
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, decode, probe, ratio, run_main, vstream  # noqa: E402

SW = 480


def _blur(g):
    return cv.GaussianBlur(g, (0, 0), 1.2)


def estimate(a, b):
    """a→b 的相似变换（2x3）；点太少或估不出来时返回 None。"""
    pts = cv.goodFeaturesToTrack(a, 400, 0.01, 7)
    if pts is None or len(pts) < 12:
        return None
    nxt, st, _ = cv.calcOpticalFlowPyrLK(a, b, pts, None, winSize=(21, 21), maxLevel=3)
    ok = st.ravel() == 1
    if ok.sum() < 12:
        return None
    M, inl = cv.estimateAffinePartial2D(pts[ok], nxt[ok], method=cv.RANSAC, ransacReprojThreshold=1.0)
    if M is None or inl is None or inl.sum() < 10:
        return None
    return M


def change_map(a, b, M, thr):
    """把 a 按 M 对齐到 b 之后，(哪些像素变了, 哪些像素两帧都有画面)；两帧重合不到三成时返回 None。"""
    h, w = a.shape
    if M is None:
        M = np.float32([[1, 0, 0], [0, 1, 0]])
    wa = cv.warpAffine(_blur(a), M, (w, h), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_CONSTANT, borderValue=0)
    valid = cv.warpAffine(np.full((h, w), 255, np.uint8), M, (w, h), flags=cv.INTER_NEAREST, borderValue=0)
    valid = cv.erode(valid, np.ones((9, 9), np.uint8)) > 0
    if valid.sum() < 0.3 * h * w:
        return None
    return np.abs(_blur(b).astype(np.int16) - wa.astype(np.int16)) > thr, valid


def changed(a, b, M, thr):
    """把 a 按 M 对齐到 b 之后，变化像素占比（只看两帧都有画面的区域）。"""
    got = change_map(a, b, M, thr)
    return 1.0 if got is None else float(got[0][got[1]].mean())


def new_info(a, b, thr):
    """a→b 之间「新出现的信息」占比：用稠密光流把 a 搬到 b 的位置，搬完还对不上的像素 = 新信息
    （新字、新卡片、数字变了、亮起来）。只是挪动、分层视差、推拉，光流都解释得了，不算新信息。"""
    A, B = _blur(a), _blur(b)
    f = cv.calcOpticalFlowFarneback(B, A, None, 0.5, 4, 21, 5, 7, 1.5, 0)   # B 上每点来自 A 的哪里
    g = cv.calcOpticalFlowFarneback(A, B, None, 0.5, 4, 21, 5, 7, 1.5, 0)
    h, w = a.shape
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    mx, my = gx + f[..., 0], gy + f[..., 1]
    wa = cv.remap(A, mx, my, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
    # 遮挡：前后两次光流对不上的点（被挪开的卡片底下露出来的那条边）不算新信息
    gb = cv.remap(g, mx, my, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
    occ = np.hypot(f[..., 0] + gb[..., 0], f[..., 1] + gb[..., 1]) > 1.0
    occ = cv.dilate(occ.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    d = (np.abs(B.astype(np.int16) - wa.astype(np.int16)) > thr) & ~occ
    d = cv.erode(d.astype(np.uint8), np.ones((3, 3), np.uint8))   # 去掉一像素宽的插值残差
    return float(d[8:-8, 8:-8].mean())


def cam_mag(M, w, h):
    """变换在画面上造成的平均位移（像素，按 480 宽）。"""
    if M is None:
        return 0.0
    c = np.float32([[0, 0], [w, 0], [0, h], [w, h], [w / 2, h / 2]])
    p = c @ M[:, :2].T + M[:, 2]
    return float(np.linalg.norm(p - c, axis=1).mean())


def recut(a, b, thr):
    """剪点：b 是不是 a 挪一点/缩一点。返回 (是否, 位移 px@1920, 缩放, 对齐后变化占比)。"""
    orb = cv.ORB_create(1500)
    ka, da = orb.detectAndCompute(a, None)
    kb, db = orb.detectAndCompute(b, None)
    if da is None or db is None or len(ka) < 30 or len(kb) < 30:
        return False, 0, 1, 1
    ms = cv.BFMatcher(cv.NORM_HAMMING, crossCheck=True).match(da, db)
    if len(ms) < 30:
        return False, 0, 1, 1
    pa = np.float32([ka[m.queryIdx].pt for m in ms])
    pb = np.float32([kb[m.trainIdx].pt for m in ms])
    M, inl = cv.estimateAffinePartial2D(pa, pb, method=cv.RANSAC, ransacReprojThreshold=2.0)
    if M is None or inl is None or inl.sum() < 40 or inl.mean() < 0.35:
        return False, 0, 1, 1
    s = float(np.hypot(M[0, 0], M[1, 0]))
    ch = changed(a, b, M, thr)
    shift = cam_mag(M, a.shape[1], a.shape[0]) * 1920 / SW
    visible = shift >= 24 or abs(s - 1) >= 0.04      # 小于这个，观众看到的是一镜连着走，不是跳
    return ch < 0.06 and 0.6 < s < 1.7 and visible, shift, s, ch


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--timeline", required=True)
    ap.add_argument("--out", default="study/motion.md")
    ap.add_argument("--diff", type=int, default=14, help="对齐后灰度差超过它算「变了」（0..255，先 σ1.2 模糊压颗粒）")
    ap.add_argument("--content", type=float, default=0.0008, help="变化像素占比低于它 = 内容没动")
    ap.add_argument("--cam", type=float, default=0.35, help="镜头位移（px@480/帧）高于它 = 镜头在动")
    ap.add_argument("--ppt-sec", type=float, default=1.5)
    ap.add_argument("--model-area", type=float, default=0.003, help="model 镜每 0.5 秒对齐后要有这么多面积在变（静图推 ≈0.01%%，真表演 ≈1%%）")
    ap.add_argument("--shake-px", type=float, default=0.8, help="抖动速度下限（px@480/帧）")
    ap.add_argument("--shake-info", type=float, default=0.004, help="抖前/抖后对齐后的变化占比低于它 = 没有新信息")
    a = ap.parse_args()

    tl = json.loads(Path(a.timeline).read_text())
    shots = tl["shots"]
    info = probe(a.video)
    vs = vstream(info)
    if vs is None:
        raise CtvError("没有视频流")
    W, H = int(vs["width"]), int(vs["height"])
    sh_ = int(round(H * SW / W))
    fps = ratio(vs.get("avg_frame_rate")) or 24.0
    starts = {s["start"]: s for s in shots}
    shot_of = np.zeros(tl.get("frames") or max(s["end"] for s in tl["shots"]), int)
    for i, s in enumerate(shots):
        shot_of[s["start"]:s["end"]] = i
        s.setdefault("start_s", s["start"] / fps)
        s.setdefault("end_s", s["end"] / fps)

    cams, conts, vel = [], [], []
    WIN = max(2, int(round(fps / 2)))
    ring = deque(maxlen=WIN + 1)
    win_ch = {}                                   # 帧 k → 和 k-WIN 帧对齐后的变化面积（同一镜内，每 2 帧算一次）
    cut_pairs = []
    prev = None
    for k, g in enumerate(decode(a.video, size=(SW, sh_), pix="gray")):
        g = np.ascontiguousarray(g)
        if prev is not None:
            if k in starts:
                cut_pairs.append((k, prev, g))
                cams.append(0.0); conts.append(1.0); vel.append((0.0, 0.0))
            else:
                M = estimate(prev, g)
                cams.append(cam_mag(M, SW, sh_))
                conts.append(changed(prev, g, M, a.diff))
                vel.append((0.0, 0.0) if M is None else (float(M[0, 2] + (M[0, 0] - 1) * SW / 2), float(M[1, 2] + (M[1, 1] - 1) * sh_ / 2)))
        ring.append(g)
        if len(ring) == WIN + 1 and k % 2 == 0 and shot_of[min(k, len(shot_of) - 1)] == shot_of[min(k - WIN, len(shot_of) - 1)]:
            win_ch[k] = changed(ring[0], g, estimate(ring[0], g), a.diff)
        prev = g
        if k % 240 == 0:
            print(f"  {k} 帧…", file=sys.stderr, flush=True)
    n = len(cams) + 1
    cams, conts, vel = np.array(cams), np.array(conts), np.array(vel)

    fails, lines = [], []
    # 1. 动态 PPT
    lines.append("## 1. 动态 PPT（镜头在动、内容不动）\n")
    pptmax = int(round(a.ppt_sec * fps))
    for i, s in enumerate(shots):
        mo = s.get("motion") or ("model" if s.get("kind") == "gen-video" else None)
        if mo == "plate":
            if s["end"] - s["start"] > fps:
                fails.append(f"动态 PPT：{s['id']}（{s['start_s']:.2f}s）声明是静图 + 运镜，长 {(s['end'] - s['start']) / fps:.2f}s > 1s")
                lines.append(f"- FAIL {s['id']}：plate 镜 {(s['end'] - s['start']) / fps:.2f}s，超过 1 秒")
            continue
        if mo == "product":
            lines.append(f"- ok {s['id']}：产品镜头，只有镜头在走也成立")
            continue
        if mo == "model":
            ks = [k for k in range(s["start"], s["end"]) if k in win_ch]
            low = [win_ch[k] < a.model_area for k in ks]
            run = best = 0
            for x in low:
                run = run + 1 if x else 0
                best = max(best, run)
            sec = best * 2 / fps + (WIN / fps if best else 0)
            vals = [win_ch[k] for k in ks]
            med = float(np.median(vals)) if vals else 0.0
            if sec > a.ppt_sec:
                fails.append(f"动态 PPT：{s['id']}（{s['start_s']:.2f}s）声明 model，但 {sec:.2f}s 里画面几乎没有真动作")
                lines.append(f"- FAIL {s['id']} {s['start_s']:.2f}–{s['end_s']:.2f}s：model 镜，真动作不足的最长段 {sec:.2f}s（变化面积中位 {med:.2%}）")
            else:
                lines.append(f"- ok {s['id']}：model 镜，变化面积中位 {med:.2%}")
            continue
        lo, hi = s["start"], s["end"] - 1          # 帧差下标：d[j] = 帧 j → j+1
        cm, ct = cams[lo:hi], conts[lo:hi]
        bad = (cm > a.cam) & (ct < a.content)
        # 一拍二/一拍三：最近 3 帧里内容动过就算在动
        moving = np.convolve((ct >= a.content).astype(int), np.ones(3, int), mode="full")[:len(ct)] > 0
        bad &= ~moving
        run = best = 0
        for x in bad:
            run = run + 1 if x else 0
            best = max(best, run)
        if best > pptmax:
            fails.append(f"动态 PPT：{s['id']}（{s['start_s']:.2f}s）只有镜头在动 {best / fps:.2f}s")
            lines.append(f"- FAIL {s['id']} {s['start_s']:.2f}–{s['end_s']:.2f}s：只有镜头在动的最长段 {best / fps:.2f}s")
    # 2. 空震（要用到原帧，第二遍按需解码）
    lines.append("\n## 2. 空震（震动前后信息没变）\n")
    events = []
    for i, s in enumerate(shots):
        lo, hi = s["start"], s["end"] - 1
        v = vel[lo:hi]
        for ax in (0, 1):
            x = v[:, ax]
            j = 0
            while j < len(x) - 6:
                w8 = x[j:j + 8]
                big = np.abs(w8) >= a.shake_px
                sg = np.sign(w8[big])
                if big.sum() >= 3 and (np.diff(sg) != 0).sum() >= 2:
                    events.append((i, lo + j, lo + j + 8))
                    j += 8
                else:
                    j += 1
    merged = []                                   # 一次弹簧余震会被窗口切成好几段：间隔 ≤6 帧的并成一次
    for e in sorted(set(events)):
        if merged and e[0] == merged[-1][0] and e[1] <= merged[-1][2] + 6:
            merged[-1] = (e[0], merged[-1][1], max(merged[-1][2], e[2]))
        else:
            merged.append(e)
    events = merged
    if events:
        want = {}
        for i, f0, f1 in events:
            s = shots[i]
            pa = max(s["start"], f0 - 2)
            pb = min(s["end"] - 1, f1 + 6)
            want[pa] = None
            want[pb] = None
        for k, g in enumerate(decode(a.video, size=(SW, sh_), pix="gray")):
            if k in want:
                want[k] = np.ascontiguousarray(g)
            if k > max(want):
                break
        for i, f0, f1 in events:
            s = shots[i]
            pa = max(s["start"], f0 - 2)
            pb = min(s["end"] - 1, f1 + 6)
            A, B = want[pa], want[pb]
            ch = new_info(A, B, a.diff)
            tag = "FAIL" if ch < a.shake_info else "ok"
            lines.append(f"- {tag} {s['id']} 帧 {f0}–{f1}（{f0 / fps:.2f}s）：抖前帧 {pa} → 抖后帧 {pb} 信息变化 {ch:.2%}")
            if tag == "FAIL":
                fails.append(f"空震：{s['id']} 帧 {f0}（{f0 / fps:.2f}s）震了但前后信息几乎没变（{ch:.2%}）")
    else:
        lines.append("- 没测到震动")
    # 3. 错位重剪
    lines.append("\n## 3. 错位重剪（剪点前后同一画面挪一点）\n")
    n3 = len(lines)
    for k, A, B in cut_pairs:
        same, shift, s, ch = recut(A, B, a.diff)
        sid_a, sid_b = shots[shot_of[k - 1]]["id"], shots[shot_of[k]]["id"]
        if same:
            fails.append(f"错位重剪：{sid_a}→{sid_b}（{k / fps:.2f}s）同一画面挪 {shift:.0f}px、缩放 {s:.2f}")
            lines.append(f"- FAIL {sid_a}→{sid_b} 帧 {k}（{k / fps:.2f}s）：对齐后只变 {ch:.1%}，挪 {shift:.0f}px，缩放 {s:.2f}")
    if len(lines) == n3:
        lines.append("- 无")

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    head = f"# motion：{Path(a.video).name}\n\n共 {n} 帧、{len(shots)} 镜。结果：{'FAIL' if fails else 'PASS'}\n\n"
    out.write_text(head + "\n".join(lines) + "\n")
    for f in fails:
        print("FAIL", f)
    print(f"结果：{'FAIL' if fails else 'PASS'}（{len(fails)} 项）→ {out}")
    return 1 if fails else 0


if __name__ == "__main__":
    run_main(main)
