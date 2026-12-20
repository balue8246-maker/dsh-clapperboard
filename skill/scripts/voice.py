#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = [
#   "silero-vad",
#   "numpy",
#   "torch>=2.0,<2.16",  # torch 2.16 删了 silero-vad 加载模型要用的 torch.jit.load；2.7.1 实测可用
# ]
# ///
"""voice.py — 为需要无人声的作品检查同期声。
视频模型自带的同期声（Seedance generate_audio）会自己加台词、喊叫、哼唱，提示词写了「无人声」也拦不住；
混音时把每个模型镜头那一段同期声铺进去，人声就跟着进了成片。

两种用法：
  voice.py scan <cut.json> -o voice.json [--thr 0.5] [--min 0.25]
      逐镜量「这一镜要用的那段同期声」里的人声区间（silero-vad），写 voice.json：
      {"shots": {id: {"speech_s": 秒, "spans": [[镜内起, 镜内止], …]}}, "fail": [id…]}
      有镜头人声合计 ≥ --min 秒 → 退出码 1。混音脚本读 spans 把这些区间静音（前后 40ms 淡），就不用整镜丢同期声。
  voice.py check <音频或视频> [--thr 0.5] [--min 0.25]
      整条量一遍，打出时间点。只用来量「单独一条同期声 / 单独一条配乐」。
      混音可能掩盖人声或引起误判，建议混音前先 scan。

注意：VAD 会把尖叫、哨子、动物叫偶尔当人声。scan 的输出逐条列时间点，交人前对照画面看一眼；误报不要放宽阈值，
在 voice.json 里给那一镜加 "ok": "<谁看过、为什么>" 再跑 check。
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

SR = 16000


def ensure_sound_source(path: Path, sid: str | None = None):
    """确认输入是能读的视频/音频；目录、图片、不认识的文件要报错，不能静默假 PASS。"""
    who = f"镜头 {sid} 的 src" if sid else "输入"
    def fail(msg: str):
        print(f"错误：{msg}", file=sys.stderr)
        raise SystemExit(1)
    if path.is_dir():
        fail(f"{who} 是目录（{path}）。这不是一条带声音的片："
             "帧图目录没有音轨，voice.py 量不了人声；请让 src 指向带声音的原始视频。")
    if not path.exists():
        fail(f"{who} 不存在（{path}）。这不是一条带声音的片，voice.py 量不了人声。")
    if not path.is_file():
        fail(f"{who} 不是视频/音频文件（{path}）。这不是一条带声音的片。")
    r = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
                       capture_output=True, text=True)
    try:
        info = json.loads(r.stdout or "{}") if r.returncode == 0 else None
    except json.JSONDecodeError:
        info = None
    if not info:
        fail(f"{who} 读不出媒体流（{path}）。这不是一条带声音的片。")
    streams = info.get("streams") or []
    fmt_name = str((info.get("format") or {}).get("format_name") or "")
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    has_video = any(s.get("codec_type") == "video" for s in streams)
    image_codecs = {"png", "mjpeg", "bmp", "webp", "tiff", "gif"}
    video_codecs = {s.get("codec_name") for s in streams if s.get("codec_type") == "video"}
    if not (has_audio or has_video) or (not has_audio and video_codecs and video_codecs <= image_codecs) \
            or (not has_audio and "image2" in fmt_name):
        fail(f"{who} 不是带音轨的视频/音频（{path}）。这不是一条带声音的片。")


def load(path, start=0.0, dur=None):
    cmd = ["ffmpeg", "-v", "error", "-ss", f"{start:.4f}", "-i", str(path)]
    if dur:
        cmd += ["-t", f"{dur:.4f}"]
    cmd += ["-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    r = subprocess.run(cmd, capture_output=True)
    return np.frombuffer(r.stdout, np.float32).copy()


_model = None


def spans(x, thr):
    global _model
    import torch
    from silero_vad import get_speech_timestamps, load_silero_vad
    if _model is None:
        _model = load_silero_vad()
    if len(x) < SR // 4:
        return []
    ts = get_speech_timestamps(torch.from_numpy(x), _model, sampling_rate=SR, threshold=thr,
                               min_speech_duration_ms=150, min_silence_duration_ms=200)
    return [[t["start"] / SR, t["end"] / SR] for t in ts]


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    a1 = sub.add_parser("scan")
    a1.add_argument("cut")
    a1.add_argument("-o", "--out", required=True)
    a2 = sub.add_parser("check")
    a2.add_argument("src")
    for x in (a1, a2):
        x.add_argument("--thr", type=float, default=0.5)
        x.add_argument("--min", type=float, default=0.25)
    a = ap.parse_args()

    if a.cmd == "check":
        ensure_sound_source(Path(a.src))
        sp = spans(load(a.src), a.thr)
        tot = sum(e - s for s, e in sp)
        for s, e in sp:
            print(f"  人声 {s:7.2f}–{e:7.2f}s（{e - s:.2f}s）")
        print(f"人声合计 {tot:.2f}s；结果：{'FAIL' if tot >= a.min else 'PASS'}")
        sys.exit(1 if tot >= a.min else 0)

    cut = json.loads(Path(a.cut).read_text())
    base = Path(a.cut).resolve().parent
    fps = cut["fps"]
    old = json.loads(Path(a.out).read_text()) if Path(a.out).exists() else {"shots": {}}
    res, fail, t = {}, [], 0
    for s in cut["shots"]:
        src = (base / s["src"]).resolve()
        if s.get("kind") == "gen-video":
            ensure_sound_source(src, s.get("id"))
            sp = spans(load(src, shot_in(s) / fps * shot_speed(s),
                            s["frames"] / fps * shot_speed(s)), a.thr)
            tot = sum(e - b for b, e in sp)
            r = {"speech_s": round(tot, 2), "spans": [[round(b, 2), round(e, 2)] for b, e in sp], "at": round(t / fps, 2)}
            ok = old.get("shots", {}).get(s["id"], {}).get("ok")
            if ok:
                r["ok"] = ok
            res[s["id"]] = r
            if tot >= a.min and not ok:
                fail.append(s["id"])
                print(f"  {s['id']:10s} 片中 {t / fps:6.2f}s  人声 {tot:.2f}s  " + " ".join(f"{b:.1f}–{e:.1f}" for b, e in sp))
        t += s["frames"]
    Path(a.out).write_text(json.dumps({"shots": res, "fail": fail}, ensure_ascii=False, indent=1))
    print(f"{len(res)} 个模型镜头，{len(fail)} 镜有人声 → {a.out}；结果：{'FAIL' if fail else 'PASS'}")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    main()
