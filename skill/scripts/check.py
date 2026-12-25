#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""check.py — 交付前总检，每项 PASS / FAIL，任一 FAIL 退出码 1。

用法：
  check.py <成片> [--fps 24 --size 1920x1080 --dur 24 --lufs -14] [--tp -1] [--max-black 12]
           [--max-mb 200] [--timeline timeline.json] [--cut cut.json] [--report report.json]

检查：时长（±1 帧）、帧数（= dur×fps）、帧率、是否恒定帧率（逐帧时间差）、分辨率、有无音轨、
  整合响度（ffmpeg ebur128，目标 ±1 LU）、真峰值 ≤ --tp dBTP（默认 -1）、开头/结尾黑帧数（≤ --max-black）、文件大小。
不给 --dur / --lufs 的项只报数不判。
文件大小：--max-mb 默认 200 MB；超了给一句压到多少码率能过的建议。

片子种类是剪辑表（cut.json）顶层字段 `kind`，不写就是 promo（快剪宣传片，行为和以前一样）：
  - promo：最长不动 <1.5s、不动占比 <40%、刀长中位 ≤1.5s、同一刀长 ≤35%、刀长变异系数 ≥0.5。
  - ui（界面产品片）：界面镜在剪辑表这一镜写 `"ui": true`，模型镜和实拍镜不写。
    「不动」对界面镜换量法：576 宽灰度逐帧差 >16 的像素占比 ≥0.01% 就算在动（文字逐字出现、
    光标动、线条/卡片变化都不再算静帧）；模型镜和实拍镜仍按原来的 64 宽模糊灰度差 <0.6 量。
    整套门的数在下面的 PRESETS 表里，每个数旁边注明了从哪条成片量到多少。
  - story（讲故事的片子：信、故事、访谈、音乐片、长镜头）：不判刀长、刀长变化和单镜上限，输出写「不适用」，不算没过；
    其余照判。「不动」换一种量法（story_motion_scan）：先扣掉镜头运动，再看半秒里画面有没有 0.3% 变了。
    人坐着说话、一镜走到底都算在动；静图不管推拉、平移、加颗粒、飘小点还是逐字出字幕，都算没动。
    镜头表也必须是这条成片的。`ui:true` 在这里不起作用：主要演界面的片子用 ui。
  - 开头结尾有意留黑（哪种片子都认）：剪辑表顶层写
    "black": {"head": {"frames": 48, "sound": true}, "tail": {"frames": 36, "sound": false}}。
    黑帧超过写明的才 FAIL（没写的那头照旧按 --max-black）；sound 写黑场里有没有声音，量到的和写的不一样也 FAIL：
    写了有声却一直没声，像坏掉的黑屏；写了无声却有声，像画面没出来。写明的黑不算「最长不动」，仍算进不动占比。
  - 剪辑表位置：--cut 指定；不指定就读 timeline.json 里的 `cut` 字段（assemble.py 会写）。
    读剪辑表时核每一镜的源在不在、帧数够不够这一镜要的（in / frames / speed），不够就列出来并退出 1。
  - 镜头表（timeline.json）要是这条成片的：表尾和成片帧数差 ≤2 帧照用（压片常差一帧），差得更多算别的版本。
    界面产品片的不动要按镜头表逐镜量，找不到、对不上、或有 >2 帧不在任何一镜里 → FAIL「镜头表」，写清差在哪；
    promo 照旧只是不判刀长。
  - 逐镜报告：check.py 不过时逐镜列出种类、时长、不动占比、最长不动的起止时间、判定和原因；
    --report <文件.json> 另存一份机器能读的。

动态 PPT 和刀长（默认就判，不用加参数）：
  - 最长「几乎不动」段 ≥ --max-still 秒 → FAIL。promo 默认 1.5s，量法见 _media.still_diffs：
    慢推、只有一根线在动、只有字在淡入，都算「不动」。要动的是画面里的东西和镜头。
  - 不动帧占比 ≥ --max-still-share → FAIL。promo 默认 0.4。
  - 剪辑表（timeline.json，默认找成片同目录的；--timeline 指定）里刀长中位数 > --max-median-shot 秒 → FAIL。
    promo 默认 1.5s；界面产品片默认 5.0s（仍要求每镜有连续操作、界面操作镜 ≤9s）。
  - 刀长变化：同一刀长占比 > --max-same-len 或变异系数 < --min-len-cv → FAIL。
    promo 默认 35% / 0.5；界面产品片默认 60% / 0.30（单片只有 1 刀时不判）。

闪切、孤立帧、色彩标签（默认就判；FAIL 时下面一行写修法）：
  帧缩到 192x108 灰度（竖片 108x192）逐帧比，差值按灰阶 0..255。
  - 闪切：先找硬切（这帧比上一帧变了 > --diff-step 灰阶的像素超过 --cut-share，平均差 > --cut-mean，
    且平均差 > 前后各 5 帧平均差中位数的 3 倍）；切后 3 帧里最亮那帧的平均亮度比切前 3 帧均值高 > --flash-rise
    且 ≥ --flash-bright → 暗切亮，看着就是一闪 → FAIL。设计好的闪用 --allow 秒数放行（±1 帧）。
  - 孤立帧：这帧和前一帧、后一帧各有 > --iso-changed 的像素差 > --diff-step 灰阶，前后两帧之间（差 > 6 灰阶）
    的变化占比却不到两者较小者的 --iso-agree 倍：一帧闪进来 → FAIL。等间隔 ≥4 次、每次 ≤25% 画面、大小相近的
    是周期运动落在静止点上，不算（只在命中 ≤50 处时找）。--allow 同样放行。
  - 色彩标签：color_space（矩阵）、color_transfer、color_primaries 都要标成 --color（默认 bt709）；
    没标或标错，浏览器、手机按别的矩阵解码，饱和色会偏 → FAIL。--color any 只要求三项都标了。
  闪切/孤立帧/色彩标签：移植自 OpenVideoHarness（MIT）bin/vh check
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _media import (FFMPEG, IMAGE_EXT, CtvError, astream, decode, packet_times, parse_size, probe, ratio,  # noqa: E402
                    run_main, still_diffs, still_mask, vstream)


# 片子种类 → 一套门的数（剪辑表顶层 "kind": "promo"|"ui"|"story"，不写 = promo）。None = 这类片子不判这一项。
PRESETS = {
    "promo": {
        # 快剪宣传片：全部沿用改前的原值，行为和输出判定不变。
        "max_still": 1.5,        # 原值：最长「几乎不动」段 <1.5s
        "max_still_share": 0.4,  # 原值：不动帧占比 <40%
        "max_median_shot": 1.5,  # 原值：刀长中位 ≤1.5s
        "max_same_len": 0.35,    # 原值：同一刀长占比 ≤35%
        "min_len_cv": 0.5,       # 原值：刀长变异系数 ≥0.5
    },
    "ui": {
        # 界面产品片：界面镜的「不动」按局部变化面积量；模型/实拍镜仍按原 64px 模糊灰度差量。
        "max_still": 4.0,        # 整片最长不动 <4.0s
        "max_still_share": 0.50, # 整片不动占比 <50%
        "max_median_shot": 5.0,  # 刀长中位 ≤5.0s
        "max_same_len": 0.60,    # 同一刀长占比 ≤60%
        "min_len_cv": 0.30,      # 刀长变异系数 ≥0.30
        "max_ui_shot": 9.0,      # 界面操作镜上限 ≤9.0s
        "ui_max_still": 1.5,     # 界面镜连续操作
        "ui_min_moving": 0.50,   # 界面镜在动帧占比 ≥50%
        "ui_hold": 6,            # 界面镜 hold=6 帧（24fps 0.25s）：逐字出现约 4–5 帧一个字，hold=3 会把字间 2 帧算静；静止 6s 仍抓得住
        "ui_diff": 16,           # 界面镜局部变化：576 宽灰度逐帧差 >16 灰阶算「变了的像素」
        "ui_area": 0.0001,       # 变化面积占比 ≥0.01%（1080p 约 207 像素 / 576 宽约 23 像素）算在动
    },
    "story": {
        # 讲故事的片子。没有新定的数：4.0s 取自 ui，40% 取自 promo，半秒和 0.3% 取自 motion.py 的 --model-area。
        # 实测（扣掉镜头运动后）：三段访谈、两段一镜到底、一部动画短片不动 0%–20%、最长 3.83s；静图片子 98%，叠化占六成的也有 47%。
        "max_still": 4.0,
        "max_still_share": 0.40,
        "max_median_shot": None,
        "max_same_len": None,
        "min_len_cv": None,
        "area": 0.003,           # 半秒里变了的画面占比，低于它算没动
        "diff": 14,              # 对齐后灰度差超过它算变了（同 motion.py --diff）
        "speck": 5,              # 算不动占比前先去掉比 5x5（480 宽）小的零星小点：静图上飘灰、飘雪不算在动
    },
}
KIND_NAMES = "promo=快剪宣传片，ui=界面产品片，story=讲故事的片子：信、故事、访谈、音乐片、长镜头"
SOUND_DB = -60.0                # 黑场里每 0.1 秒的响度高于它算有声（底噪和编码残留都在它下面）
PRESET_KEYS = ("max_still", "max_still_share", "max_median_shot", "max_same_len", "min_len_cv")
UI_SCAN_W = 576                 # 界面片一次解码的宽：16:9 → 576x324，÷3 得 192 宽闪切口径；模型/实拍旧口径另走 _media.still_diffs
TL_TOLERANCE = 2                # 镜头表尾和成片帧数差几帧以内照用：压片后常差一帧（交片 deliver.py / 板子收片允许差 1 帧）


def loudness(path) -> tuple[float | None, float | None]:
    r = subprocess.run([FFMPEG, "-nostats", "-hide_banner", "-nostdin", "-i", str(path), "-map", "0:a:0",
                        "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True)
    txt = r.stderr
    summ = txt[txt.rfind("Summary:"):] if "Summary:" in txt else ""
    i = re.search(r"I:\s+(-?[\d.]+|-inf)\s+LUFS", summ)
    tp = re.search(r"True peak:\s+Peak:\s+(-?[\d.]+|-inf)\s+dBFS", summ)
    f = lambda m: (float("-inf") if m.group(1) == "-inf" else float(m.group(1))) if m else None
    return f(i), f(tp)


ISO_PN_STEP = 6           # 孤立帧：前后两帧「像不像」按差 > 6 灰阶的像素占比算（OVH STEP_PN）
PERIODIC_MAX, PERIODIC_SIZE = 50, 0.25   # 周期运动：只在 ≤50 处命中里找，每处 ≤25% 画面（OVH）


def _flash_finalize(luma, area, energy, hits, a) -> tuple[list, list, list]:
    """flash_scan 和界面片合并扫描共用：从逐帧 luma/变化面积/平均差里找硬切、闪切、孤立帧。"""
    n = len(luma)
    cuts = []
    for i in range(1, n):
        if area[i] > a.cut_share and energy[i] > a.cut_mean:
            around = [energy[j] for j in range(max(1, i - 5), min(n, i + 6)) if j != i]
            if not around or energy[i] > 3 * float(np.median(around)):
                cuts.append(i)
    flashes = []
    for i in cuts:   # 切后 3 帧里最亮的：两段暗镜头中间夹一帧白也算
        before, after = float(np.mean(luma[max(0, i - 3):i])), max(luma[i:i + 3])
        if after - before > a.flash_rise and after >= a.flash_bright:
            flashes.append((i, before, after))
    return flashes, hits, cuts


def flash_scan(path, a) -> tuple[list, list, list]:
    """一次解码量闪切和孤立帧（移植自 OpenVideoHarness tools/isoframes.py）。
    返回 (闪切 [(帧, 切前均亮, 切后最亮)], 孤立帧 [(帧, 比前, 比后, 前比后)], 硬切在哪几帧)。"""
    vs = vstream(probe(path))
    w, h = (108, 192) if int(vs["height"]) > int(vs["width"]) else (192, 108)
    luma, area, energy, hits = [], [0.0], [0.0], []
    prev = cur = None
    d_prev = 0.0
    for k, g in enumerate(decode(path, size=(w, h), pix="gray")):
        nxt = g.astype(np.int16)
        luma.append(float(nxt.mean()))
        if cur is not None:
            diff = np.abs(nxt - cur)
            d_next = float((diff > a.diff_step).mean())
            area.append(d_next)
            energy.append(float(diff.mean()))
            if prev is not None:
                d_pn = float((np.abs(nxt - prev) > ISO_PN_STEP).mean())
                if d_prev > a.iso_changed and d_next > a.iso_changed and d_pn < a.iso_agree * min(d_prev, d_next):
                    hits.append((k - 1, d_prev, d_next, d_pn))
            d_prev = d_next
        prev, cur = cur, nxt
    return _flash_finalize(luma, area, energy, hits, a)


# ---------------------------------------------------------------- UI film scan
def _box_down(g: np.ndarray, tw: int, th: int) -> np.ndarray:
    """面积平均缩到 (th, tw)；整除时走 reshape 快路（16:9 的 576x324 → 64x36 / 192x108 都是整数倍）。"""
    h, w = g.shape
    if (w, h) == (tw, th):
        return g.astype(np.float32)
    if w % tw == 0 and h % th == 0:
        fw, fh = w // tw, h // th
        return g.reshape(th, fh, tw, fw).mean(axis=(1, 3), dtype=np.float32)
    if th <= h:
        br = np.arange(th + 1) * h // th
        a = np.add.reduceat(g.astype(np.float32), br[:-1], axis=0) / np.diff(br)[:, None]
    else:
        a = g.astype(np.float32)[np.minimum(np.arange(th) * h // th, h - 1)]
    if tw <= w:
        bc = np.arange(tw + 1) * w // tw
        return np.add.reduceat(a, bc[:-1], axis=1) / np.diff(bc)[None, :]
    return a[:, np.minimum(np.arange(tw) * w // tw, w - 1)]


def ui_motion_scan(path, a, ui_diff: float = 16.0) -> dict:
    """界面产品片一次解码拿三样：界面局部变化面积、192 宽闪切/孤立帧、逐帧亮度。
    解码宽度 UI_SCAN_W（16:9 为 576x324），局部变化按 576 宽灰度差 >ui_diff 的像素占比算；
    实测 576 宽上静态段噪声 <0.01%，文字/光标/线/卡片变化 0.01%–50%，见 references/ui-film.md。
    模型/实拍镜的旧口径仍由 _media.still_diffs 单独算，保持逐字节不变。"""
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流。")
    W, H = int(vs["width"]), int(vs["height"])
    if W >= H:
        dw, dh = UI_SCAN_W, max(2, int(round(H * UI_SCAN_W / W)))
    else:
        dh, dw = UI_SCAN_W, max(2, int(round(W * UI_SCAN_W / H)))
    fw, fh = (108, 192) if H > W else (192, 108)
    luma, area, energy, hits = [], [0.0], [0.0], []
    ui_areas = []
    prev_int = prev192 = prev_scan = None
    d_prev = 0.0
    for frame in decode(path, size=(dw, dh), pix="gray"):
        g = frame.astype(np.int16)
        g192 = np.rint(_box_down(g, fw, fh)).astype(np.uint8).astype(np.int16)
        luma.append(float(g192.mean()))
        if prev_int is not None:
            diff = np.abs(g192 - prev_int)
            d_next = float((diff > a.diff_step).mean())
            area.append(d_next)
            energy.append(float(diff.mean()))
            if prev192 is not None:
                d_pn = float((np.abs(g192 - prev192) > ISO_PN_STEP).mean())
                if d_prev > a.iso_changed and d_next > a.iso_changed and d_pn < a.iso_agree * min(d_prev, d_next):
                    hits.append((len(luma) - 2, d_prev, d_next, d_pn))
            d_prev = d_next
        prev_int, prev192 = g192, prev_int
        if prev_scan is not None:
            ui_areas.append(float(np.count_nonzero(np.abs(g - prev_scan) > ui_diff)) / g.size)
        prev_scan = g
    flashes, hits, cuts = _flash_finalize(luma, area, energy, hits, a)
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    return {"luma": luma, "flashes": flashes, "hits": hits, "ncut": len(cuts),
            "ui": np.array(ui_areas), "fps": fps}


def story_motion_scan(path, cuts: list[int], preset: dict) -> tuple[np.ndarray, np.ndarray, float]:
    """讲故事的片子怎么算「不动」：同一段画面里隔半秒的两帧，先对齐镜头运动（motion.py），再看还有多少变了。
    返回 (不动 mask, 去掉零星小点后的不动 mask, fps)，下标 j = 帧 j → j+1。窗口不跨硬切，切那一下算在动。"""
    from collections import deque

    import cv2 as cv
    from motion import SW, change_map, estimate
    vs = vstream(probe(path))
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    h = max(2, int(round(int(vs["height"]) * SW / int(vs["width"]))))
    win, speck = max(2, int(round(fps / 2))), np.ones((preset["speck"],) * 2, np.uint8)
    starts, ring, spans, n = set(cuts), deque(maxlen=win + 1), [], 0

    def compare():
        got = change_map(ring[0], ring[-1], estimate(ring[0], ring[-1]), preset["diff"])
        if got is None:
            return 1.0, 1.0
        d, valid = got
        clean = cv.morphologyEx((d & valid).astype(np.uint8), cv.MORPH_OPEN, speck)
        return float(d[valid].mean()), float(clean.sum() / valid.sum())

    for k, g in enumerate(decode(path, size=(SW, h), pix="gray")):
        if k in starts:
            if 1 < len(ring) <= win:          # 比半秒还短的镜：头尾两帧比
                spans.append((k - len(ring), k - 1, *compare()))
            ring.clear()
        ring.append(np.ascontiguousarray(g))
        if len(ring) == win + 1 and k % 2 == 0:
            spans.append((k - win, k, *compare()))
        n = k + 1
    if 1 < len(ring) <= win:
        spans.append((n - len(ring), n - 1, *compare()))
    still, bare = np.zeros(max(0, n - 1), bool), np.zeros(max(0, n - 1), bool)
    for lo, hi, raw, clean in spans:
        if raw < preset["area"]:
            still[lo:hi] = True
        if clean < preset["area"]:
            bare[lo:hi] = True
    return still, bare, fps


# ---------------------------------------------------------------- black at the ends
BLACK_HOW = '"black": {"head": {"frames": 48, "sound": true}, "tail": {"frames": 36, "sound": false}}'


def parse_black(raw) -> dict:
    """剪辑表写明的开头 / 结尾留黑。写得不对就报错，不当没写。"""
    if raw is None:
        return {}
    ok = isinstance(raw, dict) and raw and set(raw) <= {"head", "tail"} and all(
        isinstance(v, dict) and isinstance(v.get("frames"), int) and not isinstance(v["frames"], bool) and v["frames"] >= 0
        and isinstance(v.get("sound"), bool) for v in raw.values())
    if not ok:
        raise CtvError(f"剪辑表的 black 写得不对。照这样写，只写需要的那一头：{BLACK_HOW}"
                       f"（frames 是黑几帧，sound 是黑场里有没有声音）。")
    return raw


def heard_seconds(path, start: float, dur: float) -> float:
    """这一段里有声的秒数：每 0.1 秒量一次。"""
    r = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-ss", f"{max(0.0, start):.4f}", "-t", f"{dur:.4f}", "-i", str(path),
                        "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True)
    if r.returncode:
        raise CtvError(f"量不了黑场里的声音：{r.stderr.decode(errors='replace').strip()[:300]}")
    x = np.frombuffer(r.stdout, np.float32)
    parts = [x[i:i + 1600] for i in range(0, len(x), 1600)]
    return 0.1 * sum(float(np.sqrt(np.mean(q * q))) > 10 ** (SOUND_DB / 20) for q in parts if len(q) >= 400)


def periodic(hits, fps) -> set[int]:
    """孤立帧里的周期运动（振荡每个周期落一次静止点，那帧看着孤立）：≥4 处等间隔（间隔 4 帧到 2 秒，≥8 帧的允许 ±1 帧），
    每处 ≤ PERIODIC_SIZE 画面、最大不超过最小的 3 倍。命中 > PERIODIC_MAX 处是片子坏了，不找。返回这些帧号。"""
    if not fps or len(hits) > PERIODIC_MAX:
        return set()
    size = {i: max(d1, d2) for i, d1, d2, _ in hits}
    left = sorted(i for i in size if size[i] <= PERIODIC_SIZE)
    out: set[int] = set()
    while len(left) >= 4:
        have, best = set(left), []
        for s0 in left:
            for g in range(4, int(round(2 * fps)) + 1):
                chain, last = [s0], s0
                slack = (0, -1, 1) if g >= 8 else (0,)
                while True:
                    nx = next((last + g + d for d in slack if last + g + d in have), None)
                    if nx is None:
                        break
                    chain.append(nx)
                    last = nx
                step = (chain[-1] - chain[0]) / max(1, len(chain) - 1)
                steady = all(abs(c - (chain[0] + k * step)) <= 1 for k, c in enumerate(chain))
                if steady and len(chain) > len(best) and max(size[c] for c in chain) <= 3 * min(size[c] for c in chain):
                    best = chain
        if len(best) < 4:
            break
        out.update(best)
        left = [x for x in left if x not in best]
    return out


def parse_allow(s: str | None) -> list[tuple[float, float]]:
    out = []
    for x in (x.strip() for x in (s or "").split(",") if x.strip()):
        m = re.fullmatch(r"(\d+(?:\.\d*)?|\.\d+)(?:\s*-\s*(\d+(?:\.\d*)?|\.\d+))?", x)
        if not m or (m.group(2) is not None and float(m.group(2)) < float(m.group(1))):
            raise CtvError(f"--allow 写秒数或区间 a-b（b ≥ a），逗号隔开，例如 49.67,60-61；收到 {x!r}。")
        out.append((float(m.group(1)), float(m.group(2) or m.group(1))))
    return out


# ---------------------------------------------------------------- cut sheet + sources
def _read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return None


def _tl_end(tl) -> int | None:
    """镜头表最后一镜的 end（这条成片应有的帧数）；没有镜头或写得不对返回 None。"""
    try:
        return int(tl["shots"][-1]["end"])
    except (TypeError, KeyError, IndexError, ValueError):
        return None


def _resolve_cut(explicit: str | None, tl, tlp: Path | None) -> tuple[dict | None, Path | None]:
    cand = explicit or (tl.get("cut") if isinstance(tl, dict) else None)
    if not cand:
        return None, None
    cp = Path(cand)
    if not cp.is_absolute():
        cp = (tlp.parent / cp) if (explicit is None and tlp is not None) else cp.resolve()
    if not cp.exists():
        if explicit:
            raise CtvError(f"找不到剪辑表 {cp}。--cut 写 cut.json 路径；格式见 scripts/cut.schema.md。")
        return None, None
    cut = _read_json(cp)
    if not isinstance(cut, dict):
        if explicit:
            raise CtvError(f"读不了剪辑表 {cp}：不是合法 JSON 对象。")
        return None, None
    return cut, cp


def _source_frames(p: Path, fps: float, seq_fps: float | None, cache: dict):
    """按 assemble.py 的 Source 规则算一个源在项目 fps 下有多少帧；静图无限返回 None。"""
    key = (str(p.resolve()), float(fps), seq_fps)
    if key in cache:
        return cache[key]
    try:
        if not p.exists():
            res = ("missing", None)
        elif p.is_dir():
            files = sorted(x for x in p.iterdir() if x.suffix.lower() in IMAGE_EXT and not x.name.startswith("."))
            if not files:
                res = ("empty", 0)
            else:
                sf = float(seq_fps or fps)
                res = ("frames", max(1, int(round((len(files) / sf) * fps))))
        elif p.is_file() and p.suffix.lower() in IMAGE_EXT:
            res = ("image", None)
        else:
            info = probe(p)
            vs = vstream(info)
            if vs is None:
                res = ("invalid", "没有视频流")
            else:
                ts = packet_times(p)
                ts = ts - ts[0]
                step = float(ts[-1] / (len(ts) - 1)) if len(ts) > 1 else 1.0 / max(ratio(vs.get("avg_frame_rate")), 1)
                dur = float(ts[-1] + step)
                res = ("frames", max(1, int(round(dur * fps))))
    except (CtvError, OSError, ValueError) as e:
        res = ("invalid", str(e))
    cache[key] = res
    return res


def check_cut_sources(cut: dict | None, cut_path: Path | None, tl, fps: float) -> list[dict]:
    """核对剪辑表每一镜的源在不在、帧数够不够这一镜要的（in / frames / speed），以及和 timeline 是否同一版。"""
    if not cut or cut_path is None:
        return []
    errs: list[dict] = []
    base = cut_path.parent

    def add(sid: str, reason: str):
        errs.append({"shot": sid, "reason": reason})

    if tl and tl.get("shots"):
        cshots, tshots = cut.get("shots", []), tl["shots"]
        cids = [s.get("id") or f"#{i + 1}" for i, s in enumerate(cshots)]
        tids = [s.get("id") or f"#{i + 1}" for i, s in enumerate(tshots)]
        if len(cids) != len(tids):
            add("*", f"剪辑表是 {len(cids)} 镜，timeline 是 {len(tids)} 镜（剪辑表可能还是旧的）")
        elif cids != tids:
            add("*", f"剪辑表镜号 {cids} 和 timeline {tids} 对不上")
        else:
            for s, t in zip(cshots, tshots):
                if s.get("frames") is not None and t.get("frames") is not None and int(s["frames"]) != int(t["frames"]):
                    add(s.get("id") or "?", f"剪辑表这一镜 {s['frames']} 帧，timeline 里是 {t['frames']} 帧（不是同一版）")
    cache: dict = {}
    for i, s in enumerate(cut.get("shots", []) or []):
        sid = s.get("id") or f"#{i + 1}"
        frames = int(s.get("frames", 1) or 1)
        speed = float(s.get("speed", 1.0) or 1.0)
        sources = [("", s.get("src"), float(s.get("in", 0) or 0), speed, s.get("seq_fps"))]
        for j, l in enumerate(s.get("layers") or []):
            sources.append((f"layer[{j}] ", l.get("src"), float(l.get("in", 0) or 0),
                            float(l.get("speed", 1.0) or 1.0), l.get("seq_fps")))
        for tag, src, in_, sp, seq_fps in sources:
            if not src:
                add(sid, f"{tag}缺 src")
                continue
            p = Path(src)
            if not p.is_absolute():
                p = base / p
            kind, n = _source_frames(p, fps, seq_fps, cache)
            if kind == "missing":
                add(sid, f"{tag}源不存在 {p}")
            elif kind == "invalid":
                add(sid, f"{tag}源读不了 {p}：{n}")
            elif kind == "empty":
                add(sid, f"{tag}源目录里没有图 {p}")
            elif kind == "frames":
                need_last = in_ + (frames - 1) * sp
                if need_last >= n - 1e-9:
                    add(sid, f"{tag}源帧数不够：{p} 只有 {n} 帧，这一镜要第 {int(np.floor(need_last + 1e-9)) + 1} 帧"
                             f"（in={in_:g}, frames={frames}, speed={sp:g}）")
    return errs


def _mask_ui_still(d: np.ndarray, area: float, hold: int = 3) -> np.ndarray:
    """界面镜逐帧差（变化面积占比）→ 不动 mask；最近 hold 帧里有一帧面积 ≥area 就算在动。"""
    d = np.asarray(d, float)
    if len(d) == 0:
        return np.zeros(0, bool)
    moving = d >= area
    if hold <= 1:
        return ~moving
    pad = np.concatenate([np.zeros(hold - 1, bool), moving])
    win = np.lib.stride_tricks.sliding_window_view(pad, hold).max(axis=1)
    return ~win


def _runs(mask: np.ndarray) -> tuple[int, int]:
    best = bs = cur = cs = 0
    for i, m in enumerate(mask):
        cur = cur + 1 if m else 0
        if cur == 1:
            cs = i
        if cur > best:
            best, bs = cur, cs
    return best, bs


def _shot_stats(start: int, end: int, mask: np.ndarray, fps: float) -> dict:
    n = max(0, end - start)
    share = float(mask.mean()) if len(mask) else 0.0
    best, bs = _runs(mask)
    longest = (best + 1) / fps if best else 0.0
    return {"duration_s": n / fps, "still_share": share, "moving_share": 1.0 - share,
            "longest_still_s": longest,
            "longest_still_start_s": ((start + bs) / fps) if best else None,
            "longest_still_end_s": (((start + bs) / fps) + longest) if best else None}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="交付前总检。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("video")
    ap.add_argument("--fps", type=float, default=24)
    ap.add_argument("--size", default="1920x1080")
    ap.add_argument("--dur", type=float, help="目标时长（秒）")
    ap.add_argument("--lufs", type=float, help="目标整合响度（如 -14）")
    ap.add_argument("--tp", type=float, default=-1.0, help="真峰值上限 dBTP")
    ap.add_argument("--max-black", type=int, default=12, help="开头/结尾各允许几帧黑帧")
    ap.add_argument("--max-mb", type=float, default=200.0, help="默认 200 MB；超了给压到多少码率的建议")
    ap.add_argument("--max-still", type=float, default=None, help="最长「几乎不动」段上限（秒）；默认按剪辑表 kind 取")
    ap.add_argument("--max-still-share", type=float, default=None, help="不动帧占比上限；默认按剪辑表 kind 取")
    ap.add_argument("--hold", type=int, default=None, help="动画一拍几：最近几帧里有变化就算在动（默认 promo 3 / 界面镜 6；1=逐帧判定）")
    ap.add_argument("--still-thr", type=float, default=0.6, help="逐帧差低于它算「不动」（_media.still_diffs）")
    ap.add_argument("--timeline", help="timeline.json（默认找成片同目录的 timeline.json）")
    ap.add_argument("--cut", help="剪辑表 cut.json（默认读 timeline.json 里的 cut 字段；kind 和 ui 标记在这里）")
    ap.add_argument("--report", help="把逐镜报告和各项结果另存成机器可读的 JSON")
    ap.add_argument("--max-median-shot", type=float, default=None, help="刀长中位数上限（秒）；默认按剪辑表 kind 取")
    ap.add_argument("--max-same-len", type=float, default=None, help="同一刀长（帧数相同）的占比上限；默认按剪辑表 kind 取")
    ap.add_argument("--min-len-cv", type=float, default=None, help="刀长变异系数（标准差/均值）下限；默认按剪辑表 kind 取")
    ap.add_argument("--diff-step", type=float, default=12, help="闪切/孤立帧：像素差超过几灰阶算「变了」（192x108 灰度）")
    ap.add_argument("--cut-share", type=float, default=0.30, help="闪切：变了的像素占比超过它（且平均差够大）才算硬切")
    ap.add_argument("--cut-mean", type=float, default=18.0, help="闪切：硬切的平均灰阶差下限")
    ap.add_argument("--flash-rise", type=float, default=90.0, help="闪切：切后最亮帧比切前 3 帧均亮高出多少灰阶算闪")
    ap.add_argument("--flash-bright", type=float, default=170.0, help="闪切：切后最亮帧的平均亮度下限（0..255）")
    ap.add_argument("--iso-changed", type=float, default=0.01, help="孤立帧：和前、后帧各要变了多大画面占比")
    ap.add_argument("--iso-agree", type=float, default=0.25, help="孤立帧：前后两帧的差占比 < 它 × 较小那个差，才算前后很像")
    ap.add_argument("--allow", help="设计好的闪（闪切/孤立帧）秒数或区间，逗号隔开，±1 帧内放行，如 12.5,30-31")
    ap.add_argument("--color", default="bt709", help="矩阵/transfer/primaries 三个色彩标签应标的值；any=只要求都标了")
    a = ap.parse_args(argv)
    allow = parse_allow(a.allow)

    p = Path(a.video)
    info = probe(p)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{p} 没有视频流。")
    res, items_data, fails = [], [], 0

    def item(ok: bool | None, name: str, msg: str, fix: str | None = None):
        nonlocal fails
        tag = "INFO" if ok is None else ("PASS" if ok else "FAIL")
        fails += ok is False
        res.append(f"{tag:<4}  {name:<8} {msg}")
        items_data.append({"status": tag, "name": name, "message": msg, "fix": fix})
        if ok is False and fix:
            res.append(f"      修法：{fix}")

    def not_applicable(name: str, msg: str):
        res.append(f"不适用  {name:<8} {msg}")
        items_data.append({"status": "N/A", "name": name, "message": msg, "fix": None})

    tlp = Path(a.timeline) if a.timeline else p.parent / "timeline.json"
    tl = _read_json(tlp) if tlp.exists() else None
    if not isinstance(tl, dict):
        tl = None
    cut, cut_path = _resolve_cut(a.cut, tl, tlp if tlp.exists() else None)
    film_kind = (cut or {}).get("kind") or (tl or {}).get("kind") or "promo"
    if film_kind not in PRESETS:
        raise CtvError(f"剪辑表里的 kind={film_kind!r} 不认识，可选：{', '.join(PRESETS)}（{KIND_NAMES}）。")
    preset = PRESETS[film_kind]
    cfg = {k: (getattr(a, k) if getattr(a, k) is not None else preset[k]) for k in PRESET_KEYS}
    is_ui_film, is_story = film_kind == "ui", film_kind == "story"
    declared = parse_black((cut or {}).get("black", (tl or {}).get("black")))
    hold_old = a.hold if a.hold is not None else 3
    hold_ui = a.hold if a.hold is not None else preset.get("ui_hold", hold_old)

    ts = packet_times(p)
    n = len(ts)
    dt = np.diff(ts)
    fr = 1 / float(np.median(dt)) if len(dt) else ratio(vs.get("avg_frame_rate"))
    dur = n / fr if fr else float(info["format"].get("duration", 0))
    if a.dur is not None:
        item(abs(dur - a.dur) <= 1 / a.fps + 1e-6, "时长", f"{dur:.3f}s（目标 {a.dur:g}s ±1 帧）")
        want_n = int(round(a.dur * a.fps))
        item(n == want_n, "帧数", f"{n}（目标 {want_n}）")
    else:
        item(None, "时长", f"{dur:.3f}s（没给 --dur，不判）")
        item(None, "帧数", f"{n}")
    item(abs(fr - a.fps) < 0.01, "帧率", f"{fr:.3f}（目标 {a.fps:g}）")
    spread = (dt.max() - dt.min()) * 1000 if len(dt) else 0
    item(spread <= 1.0, "CFR", f"帧间隔波动 {spread:.2f}ms（≤1ms 算恒定）")
    W, H = parse_size(a.size)
    item((int(vs["width"]), int(vs["height"])) == (W, H), "分辨率", f"{vs['width']}x{vs['height']}（目标 {W}x{H}）")
    tags = {k: vs.get(f"color_{k}") or "未标" for k in ("space", "transfer", "primaries")}
    bad = [k for k, v in tags.items() if v in ("未标", "unknown", "unspecified", "reserved")
           or (a.color != "any" and v != a.color)]
    item(not bad, "色彩标签",
         f"矩阵 {tags['space']}、transfer {tags['transfer']}、primaries {tags['primaries']}"
         f"（{vs.get('pix_fmt', '?')}，range {vs.get('color_range') or '未标'}；三项都要 {a.color}）",
         "像素确是按 BT.709 矩阵转的（如 _media.Encoder 的 scale=out_color_matrix=bt709）就只补标签、不重编（H.264）：ffmpeg -i in.mp4 -map 0 -c copy "
         "-bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1 out.mp4；"
         "不确定是哪个矩阵编的就重编，-vf 加 scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
         "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv")
    au = astream(info)
    item(au is not None, "音轨", f"{au['codec_name']} {au.get('sample_rate', '?')}Hz {au.get('channels', '?')}ch" if au else "没有音轨")
    if au is not None:
        I, TP = loudness(p)
        if I is None:
            item(False, "响度", "ebur128 没读出整合响度")
        elif a.lufs is not None:
            item(abs(I - a.lufs) <= 1.0, "响度", f"{I:.1f} LUFS（目标 {a.lufs:g} ±1 LU）")
        else:
            item(None, "响度", f"{I:.1f} LUFS（没给 --lufs，不判）")
        if TP is None:
            item(False, "真峰值", "ebur128 没读出真峰值")
        else:
            item(TP <= a.tp, "真峰值", f"{TP:.1f} dBTP（≤ {a.tp:g}）")
    else:
        item(False, "响度", "没有音轨，量不了")

    scan = None
    if is_ui_film:
        scan = ui_motion_scan(p, a, preset["ui_diff"])
        lum = np.array(scan["luma"])
    else:
        lum = np.array([float(g.mean()) for g in decode(p, size=(64, 36), pix="gray")])
    p99 = None
    black = lum < 10
    lead = int(np.argmax(~black)) if (~black).any() else len(black)
    tail = int(np.argmax(~black[::-1])) if (~black).any() else len(black)
    known_black = np.zeros(max(0, n - 1), bool)        # 写明了、也对得上的黑：不算「最长不动」
    if not declared:
        item(lead <= a.max_black and tail <= a.max_black, "黑帧", f"开头 {lead} 帧、结尾 {tail} 帧（各 ≤ {a.max_black}）")
    else:
        said, wrong, bfps = [], [], fr or a.fps
        for key, label, got in (("head", "开头", lead), ("tail", "结尾", tail)):
            want = declared.get(key)
            limit = want["frames"] if want else a.max_black
            line = f"{label} {got} 帧（{'写明' if want else '没写明，上限'} {limit}"
            if got > limit:
                wrong.append(f"{label}多黑了 {got - limit} 帧")
            elif want and got > a.max_black:
                heard = heard_seconds(p, 0 if key == "head" else (n - got) / bfps, got / bfps) if au is not None else 0.0
                line += f"，有声 {heard:.1f}s / {got / bfps:.1f}s"
                if want["sound"] and not heard:
                    wrong.append(f"{label}写明有声，黑场里却一直没声音，像坏掉的黑屏")
                elif heard and not want["sound"]:
                    wrong.append(f"{label}写明无声，黑场里却有 {heard:.1f}s 声音，像画面没出来")
                else:
                    known_black[slice(0, got) if key == "head" else slice(max(0, n - got - 1), None)] = True
            said.append(line + "）")
        if lead >= len(black):
            wrong.append("整条都是黑的")
        item(not wrong, "黑帧", "、".join(said) + ("；" + "；".join(wrong) if wrong else ""),
             "先放一遍开头结尾：画面坏了就修片；确实是有意的，把剪辑表 black 里的 frames 和 sound 改成片子实际的样子")
    if is_ui_film:
        flashes, hits, ncut = scan["flashes"], scan["hits"], scan["ncut"]
    else:
        flashes, hits, hard_cuts = flash_scan(p, a)
        ncut = len(hard_cuts)
    ffps = fr or a.fps
    allowed = lambda i: any(lo - 1 / ffps - 1e-3 <= i / ffps <= hi + 1 / ffps + 1e-3 for lo, hi in allow)  # noqa: E731
    fl_open = [x for x in flashes if not allowed(x[0])]
    fl_ok = len(flashes) - len(fl_open)
    item(not fl_open, "闪切",
         (f"{len(fl_open)} 处暗切亮：" + "、".join(f"{i / ffps:.2f}s（帧 {i}，均亮 {b:.0f}→{f_:.0f}）" for i, b, f_ in fl_open[:8])
          + (" …" if len(fl_open) > 8 else "") if fl_open else f"{ncut} 刀硬切里没有暗切亮")
         + (f"；--allow 放行 {fl_ok} 处" if fl_ok else "")
         + f"（切后最亮比切前高 >{a.flash_rise:g} 且 ≥{a.flash_bright:g} 算闪）",
         "暗镜头直切亮镜头读成一闪：亮的一侧压暗一档，或从暗处用几帧淡上去，或换一个能把光带上来的接缝（剪点用 seams.py 再量）；"
         "确是设计的闪，用 --allow <秒> 放行并在 LOG.md 写明谁同意的")
    regular = periodic([x for x in hits if not allowed(x[0])], ffps)
    iso_open = [x for x in hits if not allowed(x[0]) and x[0] not in regular]
    iso_note = "".join([f"；--allow 放行 {sum(allowed(x[0]) for x in hits)} 帧" if any(allowed(x[0]) for x in hits) else "",
                        f"；周期运动 {len(regular)} 帧不算" if regular else ""])
    item(not iso_open, "孤立帧",
         (f"{len(iso_open)} 帧和前后都差很多、前后却很像：" + "、".join(
             f"{i / ffps:.2f}s（帧 {i}，比前 {d1:.0%}、比后 {d2:.0%}，前比后 {d3:.0%}）" for i, d1, d2, d3 in iso_open[:8])
          + (" …" if len(iso_open) > 8 else "") if iso_open else "没有一帧闪")
         + iso_note,
         "检查同 take 重复帧或剪错一帧（剪辑表里这一帧前后的 in/frames 对一下，或回源素材看这帧是不是坏的）；"
         "确是设计的单帧闪，用 --allow <秒> 放行并在 LOG.md 写明")

    # 镜头表要是这条成片的：表尾和成片帧数差 ≤TL_TOLERANCE 帧照用（压片常差一帧），差得更多是别的版本，不用。
    # 界面片的不动靠镜头表逐镜量，没有能用的表就在下面报 FAIL「镜头表」；promo 照旧只是不判刀长。
    tl_problem = None
    tl_end = _tl_end(tl)
    if tl is None:
        tl_problem = f"没找到镜头表 {tlp}" if not tlp.exists() else f"镜头表 {tlp} 读不了（不是 JSON 对象）"
    elif tl_end is None:
        tl_problem = f"镜头表 {tlp} 里没有带 start/end 的镜头"
        if is_ui_film or is_story:
            tl = None
    elif abs(tl_end - n) > TL_TOLERANCE:
        tl_problem = (f"镜头表 {tlp} 到第 {tl_end} 帧，成片 {n} 帧，差 {abs(tl_end - n)} 帧"
                      f"（容差 {TL_TOLERANCE} 帧），是别的版本的")
        if not is_ui_film and not is_story:
            item(None, "刀长", f"{tlp} 是另一版的（{tl_end} 帧，成片 {n} 帧），不用；用 --timeline 指定")
        tl = None

    # 合并 timeline 镜和 cut 镜（ui 标记、源校验在 cut 里）
    shots: list[dict] = []
    if tl and tl.get("shots"):
        cut_shots = (cut or {}).get("shots") or []
        cut_by_id = {(cs.get("id") or f"#{i + 1}"): cs for i, cs in enumerate(cut_shots)}
        for i, tsh in enumerate(tl["shots"]):
            sid = tsh.get("id") or f"#{i + 1}"
            sh = dict(tsh)
            cs = cut_by_id.get(sid)
            if cs is None and i < len(cut_shots):
                cs = cut_shots[i]
            sh["ui"] = bool(cs.get("ui")) if cs else bool(tsh.get("ui"))
            sh["_cut"] = cs
            shots.append(sh)
    source_errors = check_cut_sources(cut, cut_path, tl, float((cut or {}).get("fps", a.fps)))
    if is_ui_film:
        if tl_problem is None:
            covered = np.zeros(n, bool)
            for sh in shots:
                covered[max(0, int(sh["start"])):max(0, min(n, int(sh["end"])))] = True
            gaps = np.flatnonzero(~covered)
            if len(gaps) > TL_TOLERANCE:
                tl_problem = (f"镜头表 {tlp} 只盖住成片 {n - len(gaps)}/{n} 帧，"
                              f"{len(gaps)} 帧不在任何一镜里（第一处在第 {int(gaps[0])} 帧）")
        if tl_problem:
            item(False, "镜头表", f"界面片要按镜头表逐镜量不动，{tl_problem}",
                 "用和这条成片同一次 assemble.py 写的 timeline.json（--timeline 指定；它的 cut 字段指向剪辑表，"
                 f"或用 --cut 指定）。压过的成片照样用这一份，差 {TL_TOLERANCE} 帧以内照用；差得更多就重新合成、压片再检查")

    elif is_story and tl_problem:
        item(False, "镜头表", f"片子种类和留黑是跟着镜头表走的，{tl_problem}",
             f"用和这条成片同一次合成写的镜头表（--timeline 指定），差 {TL_TOLERANCE} 帧以内照用")

    # ---- 不动 / 刀长
    shot_local: list[dict] = []
    d_promo = None
    # 产品镜头（product_shot.py 拍的真立体）慢推、慢转都成立：它那几段不按「不动」算，别的镜照旧。
    product = np.zeros(max(0, n - 1), bool)
    for sh in shots:
        if sh.get("motion") == "product":
            product[max(0, int(sh["start"])):max(0, min(n, int(sh["end"])) - 1)] = True

    if is_ui_film and not shots:
        for name in ("最长不动", "不动占比", "界面镜"):
            item(None, name, "没量：没有能用的镜头表，分不出镜头（见「镜头表」一项）")
    elif is_ui_film:
        d_old, vfps = still_diffs(p)
        d_ui = scan["ui"]
        global_still = np.zeros(len(d_old), bool)
        for sh in shots:
            st, en = max(0, int(sh["start"])), min(n, int(sh["end"]))
            use_ui = bool(sh.get("ui"))
            d_slice = d_ui[st:en - 1] if use_ui else d_old[st:en - 1]
            if use_ui:
                m = _mask_ui_still(d_slice, preset["ui_area"], hold_ui)
            else:
                m = still_mask(d_slice, a.still_thr, hold_old)
            m = m & ~product[st:en - 1]
            global_still[st:en - 1] = m
            stats = _shot_stats(st, en, m, vfps)
            stats.update({"shot": sh, "use_ui": use_ui})
            shot_local.append(stats)
        # 没被 shot 覆盖的帧差按在动（剪点/留白），不影响任何一镜的判定
        still = global_still
        best, bs, cur, cs = 0, 0, 0, 0
        for i, m in enumerate(still & ~known_black[:len(still)] if known_black.any() else still):
            cur = cur + 1 if m else 0
            if cur == 1:
                cs = i
            if cur > best:
                best, bs = cur, cs
        run_s = (best + 1) / vfps if best else 0.0
        where = f"{bs / vfps:.2f}s 起"
        if shots:
            for sh in shots:
                if sh["start"] <= bs < sh["end"]:
                    where += f"，在镜头 {sh['id']}"
                    break
        item(run_s < cfg["max_still"], "最长不动",
             f"{run_s:.3f}s（{where}；上限 {cfg['max_still']:g}s；界面镜按局部变化面积，模型/实拍按原口径）")
        share = float(still.mean()) if len(still) else 0.0
        item(share < cfg["max_still_share"], "不动占比",
             f"{share:.0%}（上限 {cfg['max_still_share']:.0%}；界面镜按局部变化面积，模型/实拍按原口径）")
        # 界面镜连续操作 / 单镜上限
        ui_local = [x for x in shot_local if x["use_ui"]]
        if ui_local:
            bad_ui, msgs = [], []
            for x in ui_local:
                sid = x["shot"].get("id") or "?"
                why = []
                if x["duration_s"] > preset["max_ui_shot"]:
                    why.append(f"{x['duration_s']:.2f}s > 上限 {preset['max_ui_shot']:g}s")
                if x["longest_still_s"] >= preset["ui_max_still"]:
                    why.append(f"最长不动 {x['longest_still_s']:.2f}s ≥ {preset['ui_max_still']:g}s")
                if x["moving_share"] < preset["ui_min_moving"]:
                    why.append(f"在动帧 {x['moving_share']:.0%} < {preset['ui_min_moving']:.0%}")
                if why:
                    bad_ui.append(sid)
                    msgs.append(f"{sid}（{'；'.join(why)}）")
            worst_d = max(x["duration_s"] for x in ui_local)
            worst_l = max(x["longest_still_s"] for x in ui_local)
            min_m = min(x["moving_share"] for x in ui_local)
            item(not bad_ui, "界面镜",
                 (("不过：" + "、".join(msgs)) if bad_ui else
                  f"{len(ui_local)} 个界面镜：最长 {worst_d:.2f}s（≤ {preset['max_ui_shot']:g}s）、"
                  f"单镜最长不动 {worst_l:.2f}s（< {preset['ui_max_still']:g}s）、在动帧最低 {min_m:.0%}（≥ {preset['ui_min_moving']:.0%}）"),
                 "界面操作镜最多 9s 且这一镜里要有连续操作：把静止的读字/展示拆出去或缩掉；"
                 "一张不动界面图放不了 6 秒（最长不动 <1.5s、在动帧 ≥50%）；单镜太长就拆成两镜。见 references/ui-film.md")
        else:
            item(None, "界面镜", "剪辑表里没有标 ui:true 的界面镜头，界面口径没生效；界面镜在 cut.json 写 \"ui\": true")
    else:
        if is_story:
            still, bare, vfps = story_motion_scan(p, hard_cuts, preset)
        else:
            d_promo, vfps = still_diffs(p)
            still = still_mask(d_promo, a.still_thr, hold_old)
        still = still & ~product[:len(still)]
        if is_story:
            bare = bare & ~product[:len(bare)]
        best, bs, cur, cs = 0, 0, 0, 0
        for i, m in enumerate(still & ~known_black[:len(still)] if known_black.any() else still):
            cur = cur + 1 if m else 0
            if cur == 1:
                cs = i
            if cur > best:
                best, bs = cur, cs
        run_s = (best + 1) / vfps if best else 0.0
        where = f"{bs / vfps:.2f}s 起"
        if shots:
            for sh in shots:
                if sh["start"] <= bs < sh["end"]:
                    where += f"，在镜头 {sh['id']}"
                    break
        item(run_s < cfg["max_still"], "最长不动", f"{run_s:.2f}s（{where}；上限 {cfg['max_still']:g}s"
             + ("；先扣掉镜头运动，再看画面里有没有东西在动）" if is_story else "）"))
        if is_story:
            share = float(bare.mean()) if len(bare) else 1.0
            item(share < cfg["max_still_share"], "不动占比",
                 f"{share:.0%}（上限 {cfg['max_still_share']:.0%}；静图推拉、平移、加颗粒、飘小点、只出字幕都算不动，黑场也算）")
        else:
            share = float(still.mean()) if len(still) else 0.0
            item(share < cfg["max_still_share"], "不动占比",
                 f"{share:.0%}（上限 {cfg['max_still_share']:.0%}；慢推、只有线或字在动都算不动）")
        for sh in shots:
            st, en = max(0, int(sh["start"])), min(n, int(sh["end"]))
            m = (still[st:en - 1] & ~known_black[st:en - 1] if is_story
                 else still_mask(d_promo[st:en - 1], a.still_thr, hold_old)) & ~product[st:en - 1]
            stats = _shot_stats(st, en, m, vfps)
            stats.update({"shot": sh, "use_ui": False})
            shot_local.append(stats)

    if tl and tl.get("shots"):
        tf = float(tl.get("fps", a.fps))
        lens = np.array([(s["end"] - s["start"]) / tf for s in tl["shots"] if s.get("motion") != "product"])
        med = float(np.median(lens)) if len(lens) else 0.0
        if not len(lens):
            item(None, "刀长", "整片都是产品镜头，长短不限，不判")
        elif cfg["max_median_shot"] is None:
            not_applicable("刀长", f"中位 {med:.2f}s、最长 {lens.max():.2f}s、共 {len(lens)} 刀（讲故事的片子不看刀长，也没有单镜上限）")
        else:
            item(med <= cfg["max_median_shot"], "刀长",
                 f"中位 {med:.2f}s、最长 {lens.max():.2f}s、共 {len(lens)} 刀（中位上限 {cfg['max_median_shot']:g}s）")
        if cfg["max_same_len"] is None and cfg["min_len_cv"] is None:
            not_applicable("刀长变化", "讲故事的片子不看镜头长短错没错开")
            if any(sh["ui"] for sh in shots):
                not_applicable("界面镜", "标了 ui:true 的镜在这类片子里和别的镜一样量；主要演界面的片子，剪辑表写 \"kind\": \"ui\"")
        elif not len(lens) or is_ui_film and len(lens) < 2:
            item(None, "刀长变化", f"只有 {len(lens)} 刀，不定刀长变化（界面片单片不判）" if len(lens) else "整片都是产品镜头，不判")
        else:
            vals, cnts = np.unique(np.round(lens * tf).astype(int), return_counts=True)
            top = float(cnts.max() / len(lens))
            cv_ = float(lens.std() / lens.mean()) if lens.mean() > 0 else 0.0
            for key, free in (("max_same_len", 1.0), ("min_len_cv", 0.0)):     # 只单独给了一个数时，另一个不限
                cfg[key] = free if cfg[key] is None else cfg[key]
            item(top <= cfg["max_same_len"] and cv_ >= cfg["min_len_cv"], "刀长变化",
                 f"最常见时长 {vals[cnts.argmax()] / tf:.2f}s 占 {top:.0%}（上限 {cfg['max_same_len']:.0%}）；"
                 f"变异系数 {cv_:.2f}（下限 {cfg['min_len_cv']:g}）")
    elif not tlp.exists():
        item(None, "刀长", f"没找到 timeline（{tlp}），不判")

    if source_errors:
        def _fmt(e):
            return f"{e['shot']}：{e['reason']}"
        shown = "；".join(_fmt(e) for e in source_errors[:8]) + (" …" if len(source_errors) > 8 else "")
        item(False, "源文件", f"{len(source_errors)} 处对不上：{shown}",
             "按新素材改 cut.json 的 src / in / frames / speed（帧数不够就重出或缩 frames），再 assemble 重生 timeline；"
             "剪辑表和 timeline 不是同一版时重出成片再检查")

    mb = p.stat().st_size / 1e6
    size_fix = None
    if a.max_mb is not None and mb > a.max_mb and dur > 0:
        total_kbps = a.max_mb * 8000.0 / dur
        au_kbps = 0.0
        if au is not None:
            try:
                au_kbps = float(au.get("bit_rate") or 0) / 1000.0
            except (TypeError, ValueError):
                au_kbps = 0.0
        vid_kbps = total_kbps - au_kbps
        if vid_kbps > 0:
            size_fix = (f"压到视频约 {vid_kbps:.0f} kbps（总码率 ≤ {total_kbps:.0f} kbps：{a.max_mb:g} MB × 8000 ÷ {dur:.1f}s，"
                        f"已扣音频 {au_kbps:.0f} kbps）重编就能过；或缩短时长/降分辨率")
        else:
            size_fix = (f"总码率压到 ≤ {total_kbps:.0f} kbps 才能过（{a.max_mb:g} MB × 8000 ÷ {dur:.1f}s；"
                        f"连音频 {au_kbps:.0f} kbps 都放不下，先缩短时长或放宽 --max-mb）")
    item(None if a.max_mb is None else mb <= a.max_mb, "大小",
         f"{mb:.1f} MB" + (f"（≤ {a.max_mb:g}）" if a.max_mb is not None else ""), size_fix)

    # ---- 逐镜报告（不过时打印；--report 总是写）
    shot_rows = []
    for x in shot_local:
        sh = x["shot"]
        sid = sh.get("id") or "?"
        use_ui = x["use_ui"] and is_ui_film
        reasons, pass_reason = [], ""
        if use_ui:
            if x["duration_s"] > preset["max_ui_shot"]:
                reasons.append(f"界面操作镜 {x['duration_s']:.2f}s 超过上限 {preset['max_ui_shot']:g}s")
            if x["longest_still_s"] >= preset["ui_max_still"]:
                reasons.append(f"界面镜最长不动 {x['longest_still_s']:.2f}s ≥ 上限 {preset['ui_max_still']:g}s（连续操作不够）")
            if x["moving_share"] < preset["ui_min_moving"]:
                reasons.append(f"界面镜在动帧 {x['moving_share']:.0%} < 下限 {preset['ui_min_moving']:.0%}（像静止界面图）")
            pass_reason = (f"在阈值内（界面口径：最长不动 {x['longest_still_s']:.2f}s < {preset['ui_max_still']:g}s，"
                           f"在动帧 {x['moving_share']:.0%} ≥ {preset['ui_min_moving']:.0%}）")
        else:
            if x["longest_still_s"] >= cfg["max_still"]:
                reasons.append(f"最长不动 {x['longest_still_s']:.2f}s ≥ 上限 {cfg['max_still']:g}s")
            pass_reason = f"在阈值内（{'扣掉镜头运动' if is_story else '原口径'}：最长不动 {x['longest_still_s']:.2f}s < {cfg['max_still']:g}s）"
        for e in source_errors:
            if e["shot"] == sid:
                reasons.append(f"源：{e['reason']}")
        verdict = "FAIL" if reasons else "PASS"
        shot_rows.append({
            "id": sid, "kind": sh.get("kind"), "motion": sh.get("motion"), "ui": use_ui,
            "metric": "ui" if use_ui else "old",
            "start": int(sh["start"]), "end": int(sh["end"]),
            "start_s": round(sh["start"] / vfps, 3), "end_s": round(sh["end"] / vfps, 3),
            "frames": int(sh["end"] - sh["start"]), "duration_s": round(x["duration_s"], 3),
            "still_share": round(x["still_share"], 4), "moving_share": round(x["moving_share"], 4),
            "longest_still_s": round(x["longest_still_s"], 3),
            "longest_still_start_s": (round(x["longest_still_start_s"], 3) if x["longest_still_start_s"] is not None else None),
            "longest_still_end_s": (round(x["longest_still_end_s"], 3) if x["longest_still_end_s"] is not None else None),
            "verdict": verdict, "reasons": reasons, "reason": ("；".join(reasons) if reasons else pass_reason),
        })

    print(f"总检：{p.name}")
    print("\n".join(res))
    if fails and shot_rows:
        print("逐镜：")
        for r in shot_rows:
            medium = "界面" if r["ui"] else ("模型" if r["kind"] == "gen-video" or r["motion"] == "model" else "原")
            span = (f"{r['longest_still_start_s']:.2f}s–{r['longest_still_end_s']:.2f}s"
                    if r["longest_still_start_s"] is not None else "—")
            print(f"  {r['id']:<4} {str(r['kind'] or '?'):<9} {medium:<2} {r['duration_s']:5.2f}s  "
                  f"不动 {r['still_share']:4.0%}  最长不动 {r['longest_still_s']:.2f}s（{span}）  "
                  f"{'过' if r['verdict'] == 'PASS' else '不过'}：{r['reason']}")
    skipped = [i["name"] for i in items_data if i["status"] == "N/A"]
    if skipped:
        print(f"不适用：{'、'.join(skipped)}。这类片子不看这几项，不算没过")
    print(f"结果：{'全部通过' if not fails else f'{fails} 项 FAIL'}")
    if a.report:
        report_path = Path(a.report)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report = {
            "video": str(p), "film_kind": film_kind, "timeline": str(tlp) if tlp.exists() else None,
            "cut": str(cut_path) if cut_path else None,
            "preset": {k: cfg[k] for k in PRESET_KEYS} if not is_ui_film else {
                **{k: cfg[k] for k in PRESET_KEYS},
                "max_ui_shot": preset["max_ui_shot"], "ui_max_still": preset["ui_max_still"],
                "ui_min_moving": preset["ui_min_moving"], "ui_hold": preset["ui_hold"],
                "ui_diff": preset["ui_diff"], "ui_area": preset["ui_area"],
            },
            "result": "PASS" if not fails else "FAIL", "fails": fails,
            "items": items_data, "source_errors": source_errors, "shots": shot_rows,
        }
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return 1 if fails else 0


if __name__ == "__main__":
    run_main(main)
