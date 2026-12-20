#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = [
#   "mlx-whisper",
#   "silero-vad",
#   "numpy",
#   "torch>=2.0,<2.16",  # torch 2.16 删了 silero-vad 加载模型要用的 torch.jit.load；2.7.1 实测可用
# ]
# ///
"""asr.py — 带人声门的转写：先 VAD 找人声区间，只转有人声的部分，再按 whisper 自报的置信度和已知幻觉串过滤。
只在 Apple Silicon、本机有 mlx 格式 Whisper 权重的机器上跑（refscan 会把音频送过去再拉回 speech.json）。
权重 mlx-community/whisper-large-v3-turbo（1.6 GB，config.json + weights.safetensors）；国内从 ModelScope 拉
（https://www.modelscope.cn/models/mlx-community/whisper-large-v3-turbo/resolve/master/<文件名>），HF 直连常卡在 100 KB/s。
同音字会错（「形式锁」→「行事所」），按全文里的写法再找。

用法：
  asr.py <音频或视频> --model <mlx whisper 权重目录> -o speech.json [--language auto|zh|en|…] [--vad-thr 0.5]

纯音乐可能被误识别为台词，使用三道过滤：
  1. VAD（silero-vad）：人声合计 < --min-speech 秒 → speech=false，不调 Whisper。
  2. 只把 VAD 区间（前后各留 0.2s，间隔 < 0.8s 的合并）交给 Whisper；不带上文（condition_on_previous_text=False）。
  3. 每段过滤：no_speech_prob > 0.6、avg_logprob < -1.0、compression_ratio > 2.4、字平均置信度 < 0.35、
     一半以上的字时长塌成 0、和 VAD 人声重叠 < 30%、命中幻觉黑名单（作曲/作词/字幕由/谢谢观看/请不吝点赞…）、
     同一句全片重复 ≥ 3 次。过滤掉的段写进 dropped（带原因），不丢信息。
输出：speech（true/false）、reason、vad（区间、人声秒数）、words（逐字 {w,start,end,p}）、segments、dropped。
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

import numpy as np

SR = 16000
BLACKLIST = [r"作曲", r"作词", r"编曲", r"词曲", r"字幕[由:：]", r"字幕组", r"中文字幕", r"字幕志愿者",
             r"谢谢观看", r"感谢观看", r"谢谢收看", r"请不吝点赞", r"点赞订阅", r"订阅转发", r"打赏支持", r"明镜与点点",
             r"amara\.org", r"thanks? (you )?for watching", r"please subscribe", r"subtitles by"]
BL = re.compile("|".join(BLACKLIST), re.I)


def load_audio(src: Path) -> np.ndarray:
    """16 kHz 单声道 wav 直接读；别的格式用 ffmpeg 转。"""
    try:
        with wave.open(str(src)) as w:
            if w.getframerate() == SR and w.getnchannels() == 1 and w.getsampwidth() == 2:
                return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    except (wave.Error, EOFError):
        pass
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "a.wav"
        r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(src), "-map", "0:a:0", "-ac", "1",
                            "-ar", str(SR), "-c:a", "pcm_s16le", str(wav)], capture_output=True, text=True)
        if r.returncode:
            raise SystemExit(f"抽音轨失败：{r.stderr.strip()[:200]}")
        return load_audio(wav)


def vad(x: np.ndarray, thr: float) -> list[tuple[float, float]]:
    import warnings
    warnings.filterwarnings("ignore", category=FutureWarning)     # torch.jit.load 的弃用提示
    import torch
    from silero_vad import get_speech_timestamps, load_silero_vad
    m = load_silero_vad()
    ts = get_speech_timestamps(torch.from_numpy(x), m, threshold=thr, sampling_rate=SR, min_speech_duration_ms=250,
                               min_silence_duration_ms=300, speech_pad_ms=60)
    return [(t["start"] / SR, t["end"] / SR) for t in ts]


def chunks(regs: list[tuple[float, float]], dur: float, pad=0.2, gap=0.8) -> list[tuple[float, float]]:
    out = []
    for a, b in regs:
        a, b = max(0.0, a - pad), min(dur, b + pad)
        if out and a - out[-1][1] < gap:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out


def overlap(a: float, b: float, regs) -> float:
    return sum(max(0.0, min(b, e) - max(a, s)) for s, e in regs)


def norm(s: str) -> str:
    return re.sub(r"[\W_]+", "", s.lower())


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src")
    ap.add_argument("--model", required=True, help="mlx whisper 权重目录（含 config.json + weights.safetensors）")
    ap.add_argument("-o", "--out", required=True)
    ap.add_argument("--language", default="auto", help="auto=按第一段人声识别后全片固定")
    ap.add_argument("--vad-thr", type=float, default=0.5)
    ap.add_argument("--min-speech", type=float, default=0.4, help="VAD 人声合计少于这么多秒就判无台词")
    a = ap.parse_args()
    model = str(Path(a.model).expanduser())
    if not (Path(model) / "weights.safetensors").exists() and not (Path(model) / "weights.npz").exists():
        raise SystemExit(f"{model} 里没有 mlx whisper 权重（weights.safetensors / weights.npz）。")
    t0 = time.perf_counter()
    x = load_audio(Path(a.src))
    dur = len(x) / SR
    regs = vad(x, a.vad_thr)
    t_vad = time.perf_counter() - t0
    sp_s = sum(e - s for s, e in regs)
    res = dict(engine=f"silero-vad + mlx-whisper {Path(model).name}", model=model, duration=round(dur, 3),
               vad=dict(engine="silero-vad", threshold=a.vad_thr, speech_s=round(sp_s, 3),
                        regions=[[round(s, 3), round(e, 3)] for s, e in regs]),
               language=None, speech=False, reason="", text="", words=[], segments=[], dropped=[])
    if sp_s < a.min_speech:
        res["reason"] = f"VAD 判定无人声（人声合计 {sp_s:.2f}s / 全长 {dur:.1f}s，门 {a.min_speech}s），未调 Whisper"
        res["timing"] = dict(vad=round(t_vad, 2), whisper=0.0)
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n")
        print(res["reason"])
        return 0
    import mlx_whisper
    lang = None if a.language == "auto" else a.language
    segs = []
    t1 = time.perf_counter()
    for cs, ce in chunks(regs, dur):
        r = mlx_whisper.transcribe(x[int(cs * SR):int(ce * SR)], path_or_hf_repo=model, language=lang,
                                   word_timestamps=True, condition_on_previous_text=False, verbose=None,
                                   temperature=(0.0, 0.2, 0.4), compression_ratio_threshold=2.4,
                                   logprob_threshold=-1.0, no_speech_threshold=0.6)
        if lang is None:
            lang = r.get("language")
        for sg in r.get("segments", []):
            ws = [dict(w=w["word"].strip(), start=round(w["start"] + cs, 3), end=round(w["end"] + cs, 3),
                       p=round(float(w.get("probability", 0)), 3)) for w in sg.get("words", []) if w["word"].strip()]
            segs.append(dict(start=round(sg["start"] + cs, 3), end=round(sg["end"] + cs, 3), text=sg["text"].strip(),
                             avg_logprob=round(sg["avg_logprob"], 3), no_speech_prob=round(sg["no_speech_prob"], 4),
                             compression_ratio=round(sg["compression_ratio"], 3), words=ws))
    t_wh = time.perf_counter() - t1
    res["language"] = lang
    counts = {}
    for sg in segs:
        counts[norm(sg["text"])] = counts.get(norm(sg["text"]), 0) + 1
    keep = []
    for sg in segs:
        ws, why = sg["words"], []
        if not sg["text"] or not ws:
            why.append("空")
        if BL.search(sg["text"]):
            why.append("命中幻觉黑名单")
        if sg["no_speech_prob"] > 0.6:
            why.append(f"no_speech_prob {sg['no_speech_prob']}")
        if sg["avg_logprob"] < -1.0:
            why.append(f"avg_logprob {sg['avg_logprob']}")
        if sg["compression_ratio"] > 2.4:
            why.append(f"compression_ratio {sg['compression_ratio']}（重复）")
        if ws:
            mp = float(np.mean([w["p"] for w in ws]))
            if mp < 0.35:
                why.append(f"字平均置信度 {mp:.2f}")
            z = sum((w["end"] - w["start"]) < 0.02 for w in ws) / len(ws)
            if z >= 0.5:
                why.append(f"{z:.0%} 的字时长为 0（时间戳塌缩）")
            a0, b0 = ws[0]["start"], max(ws[-1]["end"], ws[0]["start"] + 0.05)
            ov = overlap(a0, b0, regs) / (b0 - a0)
            if ov < 0.3:
                why.append(f"和 VAD 人声只重叠 {ov:.0%}")
        if counts[norm(sg["text"])] >= 3 and len(norm(sg["text"])) > 0:
            why.append(f"同一句全片重复 {counts[norm(sg['text'])]} 次")
        if why:
            res["dropped"].append(dict(start=sg["start"], end=sg["end"], text=sg["text"], why="；".join(why)))
        else:
            keep.append(sg)
    words = [w for sg in keep for w in sg["words"]]
    cjk = any(re.search(r"[\u4e00-\u9fff]", w["w"]) for w in words)
    res.update(segments=[{k: v for k, v in sg.items() if k != "words"} for sg in keep], words=words,
               text=("" if cjk else " ").join(sg["text"] for sg in keep),
               timing=dict(vad=round(t_vad, 2), whisper=round(t_wh, 2)))
    if words:
        res["speech"] = True
        res["reason"] = (f"VAD 人声 {sp_s:.2f}s；Whisper {len(segs)} 段，留 {len(keep)} 段 {len(words)} 字"
                         + (f"，丢 {len(res['dropped'])} 段（见 dropped）" if res["dropped"] else ""))
    else:
        res["reason"] = (f"VAD 有 {sp_s:.2f}s 疑似人声，但 Whisper 的 {len(segs)} 段全被人声门过滤"
                         f"（{'；'.join(sorted(set(d['why'] for d in res['dropped'])))[:200] or '没有输出'}），按无台词处理")
    Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n")
    print(res["reason"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
