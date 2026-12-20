#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""seams.py — 在每个剪点上量接缝，找"中等跳变"（最像割裂的那种）。

用法：
  seams.py <成片> --timeline timeline.json [--out study/seams.md]
  阈值（下限,上限）：--l 6,25  --sharp 1.6,4  --grain 1.5,3  --motion 2,5  --chroma 5,20

每个剪点取前一镜最后 3 帧、后一镜前 3 帧，各算平均：
  L 均值 / L 标准差（对比）/ 色度均值（Lab √(a²+b²)）/ 拉普拉斯方差（锐度，半尺寸灰度上算，减少颗粒干扰）/
  高频噪声估计（颗粒，Immerkær 法，只在平坦像素上）/ 全局运动（Farneback 光流幅度中位数，换算成原尺寸 像素/帧）。
差异：L 均值、色度看绝对差；锐度、颗粒、运动看大/小之比（运动低于 0.25px 按 0.25 算）。
  < 下限 = 延续；下限..上限 = 可疑（中等跳变，最像割裂）；> 上限 = 节拍（有意翻转）。
  任一项可疑 → 该剪点标"可疑割裂"。
另出剪点前后各 6 帧的小图条 <out 目录>/seams-<n>.jpg（红条 = 剪点后第一帧）。
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, decode, run_main  # noqa: E402
from tone import frame_stats, immerkaer  # noqa: E402  (画面统计只有 tone.py 一份)

_spec = importlib.util.spec_from_file_location("ctv_sheet", HERE / "sheet.py")
ctv_sheet = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ctv_sheet)

FLOW_W = 480
MOTION_FLOOR = 0.25


def pair(s: str) -> tuple[float, float]:
    try:
        a, b = (float(x) for x in s.split(","))
        assert a < b
        return a, b
    except Exception:
        raise argparse.ArgumentTypeError("写成 下限,上限，例如 6,25")


def flow_mag(a8: np.ndarray, b8: np.ndarray) -> float:
    W = a8.shape[1]
    h = max(2, int(round(a8.shape[0] * FLOW_W / W)))
    ga = cv.cvtColor(cv.resize(a8, (FLOW_W, h), interpolation=cv.INTER_AREA), cv.COLOR_RGB2GRAY)
    gb = cv.cvtColor(cv.resize(b8, (FLOW_W, h), interpolation=cv.INTER_AREA), cv.COLOR_RGB2GRAY)
    fl = cv.calcOpticalFlowFarneback(ga, gb, None, 0.5, 3, 15, 3, 5, 1.2, 0)
    return float(np.median(np.hypot(fl[..., 0], fl[..., 1]))) * W / FLOW_W


def side(frames: list[np.ndarray]) -> dict:
    st = [frame_stats(f) for f in frames]
    out = {k: float(np.mean([s[k] for s in st])) for k in st[0]}
    mv = [flow_mag(a, b) for a, b in zip(frames, frames[1:])]
    out["motion"] = float(np.mean(mv)) if mv else 0.0
    return out


def classify(x: float, lo: float, hi: float) -> str:
    return "延续" if x < lo else ("可疑" if x <= hi else "节拍")


def ratio(a: float, b: float, floor: float = 1e-6) -> float:
    a, b = max(a, floor), max(b, floor)
    return max(a, b) / min(a, b)


def main() -> int:
    ap = argparse.ArgumentParser(description="剪点接缝测量，标可疑割裂。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("video")
    ap.add_argument("--timeline", required=True, help="assemble.py 写的 timeline.json")
    ap.add_argument("--out", default="study/seams.md")
    ap.add_argument("--l", type=pair, default=(6, 25))
    ap.add_argument("--sharp", type=pair, default=(1.6, 4))
    ap.add_argument("--grain", type=pair, default=(1.5, 3))
    ap.add_argument("--motion", type=pair, default=(2, 5))
    ap.add_argument("--chroma", type=pair, default=(5, 20))
    ap.add_argument("--n", type=int, default=3, help="每侧取几帧量（默认 3）")
    a = ap.parse_args()

    try:
        tl = json.loads(Path(a.timeline).read_text())
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了 timeline {a.timeline}：{e}。它由 assemble.py 和成片一起写出。")
    fps = float(tl.get("fps", 24))
    shots = tl["shots"]
    if len(shots) < 2:
        print("只有一镜，没有剪点。")
        return 0
    cuts = [(shots[i - 1]["id"], shots[i]["id"], shots[i]["start"]) for i in range(1, len(shots))]
    need = set()
    for _, _, c in cuts:
        need.update(range(max(0, c - 6), c + 6))
    frames, total = {}, 0
    for k, fr in enumerate(decode(a.video, max_frames=max(need) + 1)):
        if k in need:
            frames[k] = fr.copy()
        total = k + 1
    if tl.get("frames") and total < min(tl["frames"], max(need) + 1):
        raise CtvError(f"成片只解出 {total} 帧，timeline 说有 {tl['frames']} 帧：确认成片和 timeline 是同一版。")

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    th = dict(L=a.l, C=a.chroma, sharp=a.sharp, grain=a.grain, motion=a.motion)
    lines = [f"# 接缝表：{Path(a.video).name}", "",
             f"每侧 {a.n} 帧；阈值（延续<下限≤可疑≤上限<节拍）：L均值差 {a.l}，色度差 {a.chroma}，锐度比 {a.sharp}，"
             f"颗粒比 {a.grain}，运动比 {a.motion}", "",
             "| # | 剪点 | 帧/秒 | L均值 前→后 (差) | 对比 前→后 | 色度 前→后 (差) | 锐度 前→后 (比) | 颗粒 前→后 (比) | 运动px/帧 前→后 (比) | 判定 |",
             "|---|---|---|---|---|---|---|---|---|---|"]
    flagged = []
    for n, (ia, ib, c) in enumerate(cuts, 1):
        pre = [frames[k] for k in range(c - a.n, c) if k in frames]
        post = [frames[k] for k in range(c, c + a.n) if k in frames]
        if not pre or not post:
            lines.append(f"| {n} | {ia}→{ib} | {c} | 帧不够，跳过 | | | | | | |")
            continue
        A, B = side(pre), side(post)
        d = dict(L=abs(B["L"] - A["L"]), C=abs(B["C"] - A["C"]), sharp=ratio(A["sharp"], B["sharp"]),
                 grain=ratio(A["grain"], B["grain"]), motion=ratio(A["motion"], B["motion"], MOTION_FLOOR))
        cls = {k: classify(d[k], *th[k]) for k in d}
        names = dict(L="亮度", C="色度", sharp="锐度", grain="颗粒", motion="运动")
        sus = [names[k] for k in cls if cls[k] == "可疑"]
        beat = [names[k] for k in cls if cls[k] == "节拍"]
        verdict = ("**可疑割裂**（" + "、".join(sus) + "）") if sus else ("有意节拍（" + "、".join(beat) + "）" if beat else "延续")
        if sus:
            flagged.append((n, ia, ib, sus))
        mark = lambda k: "⚠" if cls[k] == "可疑" else ""
        lines.append(
            f"| {n} | {ia}→{ib} | {c} / {c / fps:.3f}s | {A['L']:.1f}→{B['L']:.1f} ({d['L']:.1f}){mark('L')} | "
            f"{A['Lstd']:.1f}→{B['Lstd']:.1f} | {A['C']:.1f}→{B['C']:.1f} ({d['C']:.1f}){mark('C')} | "
            f"{A['sharp']:.0f}→{B['sharp']:.0f} ({d['sharp']:.2f}){mark('sharp')} | "
            f"{A['grain']:.2f}→{B['grain']:.2f} ({d['grain']:.2f}){mark('grain')} | "
            f"{A['motion']:.2f}→{B['motion']:.2f} ({d['motion']:.2f}){mark('motion')} | {verdict} |")
        tiles = []
        for k in range(c - 6, c + 6):
            if k in frames:
                t = ctv_sheet.small(frames[k], 240)
                t = ctv_sheet.label_tile(t, f"#{k}", color=(255, 80, 80) if k == c else (255, 230, 0))
                if k == c:
                    t = t.copy()
                    t[:, :4] = (255, 0, 0)
                tiles.append(t)
        ctv_sheet.save_grid(tiles, out.parent / f"seams-{n}.jpg", cols=len(tiles))
    lines += ["", f"图条：{out.parent}/seams-<n>.jpg（剪点前后各 6 帧，红条 = 剪点后第一帧）"]
    out.write_text("\n".join(lines) + "\n")
    print("\n".join(lines[4:-2]))
    print(f"\n接缝表：{out}")
    if flagged:
        print("可疑割裂：" + "；".join(f"#{n} {ia}→{ib}（{'、'.join(s)}）" for n, ia, ib, s in flagged))
    else:
        print("可疑割裂：无")
    return 0


if __name__ == "__main__":
    run_main(main)
