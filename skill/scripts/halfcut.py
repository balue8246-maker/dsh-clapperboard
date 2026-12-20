# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy"]
# ///
"""halfcut.py：量「说半句就跳下一句」。剪完、交片前跑；参考片也能跑（只量跳切）。

检查两类问题：
  跳切   刀两边是同一个机位、同一个构图，时间却跳了：一条 take 切成几段、中间扔掉一截。
         观众看到的是画面「抖了一下」，不是换了个镜头。量法：刀前最后一帧和刀后第一帧低分辨率构图相关 > 0.85，
         而差异又明显大于镜头内相邻帧（> 2.5 倍）。
  说半句 出点卡在动作中间：源素材里这一镜最后几帧在动，出点之后源里还在动（动作没做完就被剪走了）。
         量法（要 --cut）：源 take 的运动能量（隔一帧差，模型画面是一拍二）在出点前 3 帧和出点后 12 帧
         都 > 这条 take 运动能量 80 分位的 0.6 倍。镜头又短于 1 秒的，算「没头没尾」，更重。
判 FAIL：有任何跳切；或「说半句」占刀数 > 20%；或没头没尾 ≥ 2 处。
每条都给修法：跳切 → 合成一镜（中间不扔）或换另一条 take 的不同机位；说半句 → 出点往后挪到动作停下的帧（给出帧号）。

用法：
  halfcut.py out/demo.mp4 --timeline out/timeline.json --cut cuts/cut_demo.json [--md study/halfcut_demo.md]
  halfcut.py ref/reference.mp4 --cuts ref/scan/cuts.json          # 参考片：只量跳切
退出码 0 PASS / 1 FAIL / 2 用法错。
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _cut import shot_in, shot_speed  # noqa: E402

W, H = 96, 54


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=r_frame_rate", "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.strip()
    a, b = out.split("/")
    return float(a) / float(b)


def frames_video(path, start=None, n=None):
    cmd = ["ffmpeg", "-v", "error"]
    if start:
        cmd += ["-ss", f"{start:.4f}"]
    cmd += ["-i", str(path), "-fps_mode", "passthrough", "-vf", f"scale={W}:{H}:flags=area"]
    if n:
        cmd += ["-frames:v", str(n)]
    cmd += ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = subprocess.run(cmd, capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(np.float32)


def frames_dir(path):
    pngs = sorted(Path(path).glob("*.png"))
    if not pngs:
        return np.zeros((0, H, W, 3), np.float32)
    # 用 ffmpeg 读图片序列，省得依赖 PIL
    raw = subprocess.run(["ffmpeg", "-v", "error", "-pattern_type", "glob", "-i", str(Path(path) / "*.png"),
                          "-vf", f"scale={W}:{H}:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(np.float32)


def layout(f):
    """构图指纹：16×9 每格颜色均值，去掉整体亮度。"""
    g = f.reshape(9, H // 9, 16, W // 16, 3).mean((1, 3)).ravel()
    return g - g.mean()


def corr(a, b):
    a, b = layout(a), layout(b)
    d = np.linalg.norm(a) * np.linalg.norm(b)
    return float(a @ b / d) if d > 1e-6 else 0.0


def mad(a, b):
    return float(np.abs(a - b).mean())


def energy(fr):
    """隔一帧差（模型画面一拍二，相邻帧一半是重复帧）。"""
    e = np.zeros(len(fr), np.float32)
    for t in range(2, len(fr)):
        e[t] = mad(fr[t], fr[t - 2])
    e[:2] = e[2] if len(fr) > 2 else 0
    return e


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("film")
    ap.add_argument("--timeline")
    ap.add_argument("--cuts", help="refscan 的 cuts.json（参考片）")
    ap.add_argument("--cut", help="cut.json：有它才量「说半句」")
    ap.add_argument("--md")
    ap.add_argument("--corr", type=float, default=0.85)
    a = ap.parse_args()
    if not (a.timeline or a.cuts):
        ap.error("要 --timeline 或 --cuts")
    film = Path(a.film)
    fps = probe(film)
    F = frames_video(film)
    if a.timeline:
        tl = json.loads(Path(a.timeline).read_text())
        shots = tl["shots"] if isinstance(tl, dict) else tl
        bounds = [(s["id"], s["start"], s["end"]) for s in shots]
        cuts = [(bounds[k][0], bounds[k + 1][0], bounds[k + 1][1]) for k in range(len(bounds) - 1)]
    else:
        cj = json.loads(Path(a.cuts).read_text())
        fs = [c["frame"] for c in cj["cuts"]]
        cuts = [(f"#{k}", f"#{k + 1}", f) for k, f in enumerate(fs)]
    rows, jumps = [], []
    for ida, idb, f in cuts:
        if f < 3 or f + 2 >= len(F):
            continue
        A, B = F[f - 1], F[f]
        c = corr(A, B)
        within = np.median([mad(F[f - 3], F[f - 1]), mad(F[f], F[f + 2])]) + 0.5
        d = mad(A, B)
        kind = ""
        if c > a.corr and d > 2.5 * within:
            kind = "跳切"
            jumps.append((ida, idb, f, c, d / within))
        elif c > a.corr:
            kind = "看不见的刀"
        rows.append((ida, idb, f, c, d / within, kind))

    halves, headless, repeats = [], [], []
    if a.cut:
        cut = json.loads(Path(a.cut).read_text())
        # 剪辑表能直接看出的跳切：前后两镜是同一条 take、中间扔了 ≥6 帧、构图又差不多（相关 > 0.7）。
        seen = {(x, y) for x, y, *_ in jumps}
        t = 0
        for s0, s1 in zip(cut["shots"], cut["shots"][1:]):
            t += s0["frames"]
            if s0["src"] != s1["src"] or (s0["id"], s1["id"]) in seen or t >= len(F):
                continue
            gap = shot_in(s1) - (shot_in(s0) + int(round(s0["frames"] * shot_speed(s0))))
            if gap <= -3:
                # 源帧重叠会重复播放同一动作。
                repeats.append((s0["id"], s1["id"], t, -gap))
            elif gap >= 6:
                c = corr(F[t - 1], F[t])
                if c > 0.7:
                    jumps.append((s0["id"], s1["id"], t, c, gap))
        base = Path(a.cut).parent
        cache = {}
        shots = cut["shots"]
        for k, s in enumerate(shots):
            src = (base / s["src"]).resolve()
            sp = shot_speed(s)
            if str(src) not in cache:
                if src.is_dir():
                    cache[str(src)] = energy(frames_dir(src))
                elif src.is_file():
                    cache[str(src)] = energy(frames_video(src))
                else:
                    cache[str(src)] = None
            e = cache[str(src)]
            if e is None or len(e) < 8:
                continue
            i0 = shot_in(s)
            i1 = min(len(e) - 1, i0 + int(round(s["frames"] * sp)) - 1)
            hi = float(np.percentile(e, 80)) + 1e-3
            out_e = float(e[max(i0, i1 - 2): i1 + 1].mean())
            after = e[i1 + 1: i1 + 13]
            if len(after) < 4:
                continue
            aft_e = float(after.mean())
            if out_e > 0.6 * hi and aft_e > 0.6 * hi:
                # 动作停下的帧：出点后第一个能量连续 3 帧低于 0.35×hi 的位置
                stop = None
                for t in range(i1 + 1, len(e) - 2):
                    if (e[t:t + 3] < 0.35 * hi).all():
                        stop = t
                        break
                nxt = shots[k + 1] if k + 1 < len(shots) else None
                cont = nxt is not None and nxt["src"] == s["src"] and abs(shot_in(nxt) - (i1 + 1)) <= 2
                if cont:
                    continue   # 下一镜就是同一条 take 紧接着演：动作没被剪走
                dur = s["frames"] / cut.get("fps", 24)
                item = (s["id"], i1, stop, dur, out_e / hi, aft_e / hi)
                (headless if dur < 1.0 else halves).append(item)

    n = max(1, len(rows))
    half_rate = (len(halves) + len(headless)) / n
    fail = []
    if jumps:
        fail.append(f"跳切 {len(jumps)} 处")
    if repeats:
        fail.append(f"重复帧 {len(repeats)} 处")
    if a.cut and half_rate > 0.20:
        fail.append(f"说半句 {len(halves) + len(headless)}/{n} 刀 = {half_rate:.0%}（上限 20%）")
    if len(headless) >= 2:
        fail.append(f"没头没尾（不到 1 秒还卡在动作中间）{len(headless)} 处")
    L = [f"# halfcut {film.name}", "",
         f"{n} 刀；跳切 {len(jumps)}；重复帧 {len(repeats)}；说半句 {len(halves)}；没头没尾 {len(headless)}" + ("" if a.cut else "（没给 --cut，只量跳切）"), ""]
    if jumps:
        L += ["## 跳切（同机位跳时间）", "| 刀 | 帧 | 构图相关 | 差异/镜内（或扔掉帧数） | 修法 |", "|---|---|---|---|---|"]
        L += [f"| {x}→{y} | {f} | {c:.2f} | {r:.1f}{'×' if isinstance(r, float) else ' 帧'} | 合成一镜（中间不扔），或换一条不同机位的 take |" for x, y, f, c, r in jumps]
        if not a.cut:
            L += ["", "注：自动检测可能把画面变化误判为跳切，请看图复核。"]
        L.append("")
    if repeats:
        L += ["## 重复帧（后一镜重播前一镜已播过的源帧）", "| 刀 | 帧 | 重播帧数 | 修法 |", "|---|---|---|---|"]
        L += [f"| {x}→{y} | {f} | {n} | 前一镜出点收回到后一镜入点（或后一镜入点后移 {n} 帧） |" for x, y, f, n in repeats]
        L.append("")
    if halves or headless:
        L += ["## 说半句（出点卡在动作中间）", "| 镜 | 时长 | 源出点 | 动作停在 | 修法 |", "|---|---|---|---|---|"]
        for sid, i1, stop, dur, oe, ae in headless + halves:
            fix = f"出点挪到源 {stop}（+{stop - i1} 帧）" if stop else "这条 take 到尾都没停：换 take 或接同一动作的下一镜"
            L.append(f"| {sid}{'（没头没尾）' if dur < 1.0 else ''} | {dur:.2f}s | {i1} | {stop if stop else '-'} | {fix} |")
        L.append("")
    L.append("结果：" + ("FAIL " + "；".join(fail) if fail else "PASS"))
    txt = "\n".join(L)
    if a.md:
        Path(a.md).write_text(txt + "\n")
    print(txt)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
