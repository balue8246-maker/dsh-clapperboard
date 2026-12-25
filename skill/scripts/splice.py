#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""splice.py — 按拼接单 edl.json 从现成镜头直接合成一条新版本，默认做跨版本色调对齐。

用法：
  splice.py --edl edl.json --out new.mp4 --timeline-out timeline.json [--report report.json] [--dry-run]

做什么：
  - 按 clips 顺序，从每个 src 里按帧精确取 [in, out)（含头不含尾），speed 做最近帧重采样，
    hold 在这一镜末尾重复最后一帧；接成一条 fps/size 统一的成片。
  - 帧率不一致按时间等比重采样到 fps；尺寸不一致默认等比缩放后居中加黑边（contain，不拉伸），
    片段写了 "fit":"cover" 时改为等比缩放铺满底版画幅后居中裁切（不拉伸）。
  - 色调对齐默认开：from 等于底版 version 的片段原样不动；换进来的片段（from 不等于底版）
    逐帧用 Lab 逐通道均值/方差对齐到参考的统计。参考按顺序找：
      1) 片段自己带 match {"src","in","out"} → 对到 match；
      2) 底版时间线里有同一个 id → 对到底版成片里那一镜（取与换进来镜头相同的帧数）；
      3) 前后相邻的底版片段（在新片里的紧邻片段，from 等于底版）的合并统计；
      4) 都没有 → 不对齐，报告写「没有参考」。
  - 音频：music 给了就铺满整条、按总长截断并在末尾 0.5s 淡出；没给就是静音轨。
    keep_clip_audio=true 时把各镜源音频（按镜裁切、随 speed 变速、hold 段静音）混在音乐下面。
    bed="base" 时整条沿用底版成片 base.video 的音轨、从第 0 帧起连续铺（配乐不随镜头重排）：
    新片比底版短就按总长截断并在末尾 0.5s 淡出，不短就原样走完、多出来的部分静音；底版没有音轨出静音轨。
    bed 和 music / keep_clip_audio=true 不能同时写。命令行 --score-continuous 等于这一次按 bed="base" 合成（单子不动）。
    配乐连续时，不是从底版成片来的镜头如果自己带声音，直接拒绝（它们的声音会被丢掉）：改用 keep_clip_audio=true。
  - 写新 timeline.json（id/start/end/from/caption 等，用 deliver.py 读得懂的结构）和可选 report.json
    （每镜是否被改帧率/尺寸、色调统计和参考来源、每个接点对齐前后的亮度/色度差，
    涉及换进来镜头的接点再写底版同位置原来的差）。
  - 任意一镜文件不在、没有视频流、帧越界或解码失败，整体失败、报出是哪一镜为什么，不写半成品。
  - --dry-run 只校验和打印计划，不写任何文件。

edl.json：
  {"fps":24, "size":[1920,1080],
   "audio":{"music":"<路径或 null>","keep_clip_audio":false,"bed":"base" 或 null（可省）},
   "base":{"version":"<底版版本号>","video":"<底版成片>","timeline":"<底版时间线>"},
   "color_match":{"on":true},
   "clips":[{"id":"<镜头号>","src":"<成片或素材路径>","in":<帧>,"out":<帧>,
             "from":"<版本号>","hold":<帧，可省>,"speed":<倍率，可省>,"caption":<可选>,
             "fit":"contain"|"cover"（可省，默认 contain）,
             "match":{"src":"<参考视频>","in":<帧>,"out":<帧>}（可省）}]}
  路径可写相对路径（相对 edl.json 所在目录）。可选顶层 "timelines":{"版本号":"timeline.json 路径"}，
  按 id 从源时间线里找 caption（clips[].caption 优先）。
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import time
import wave
from collections import deque
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import (  # noqa: E402
    CtvError,
    Encoder,
    FFMPEG,
    astream,
    decode,
    packet_times,
    probe,
    ratio,
    vstream,
)
import tone as ctv_tone  # noqa: E402  (色调对齐和统计只有 tone.py 一份)

SR = 48000
HEAD = 3  # 接点每侧取几帧算亮度/色度（和 seams.py 一致）
REF_LABELS = {
    "match": "片段自带的 match",
    "base_shot": "底版同号镜头",
    "neighbor_base": "相邻底版片段合并",
    "none": "没有参考",
}


def _is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _is_num(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(float(x))


def _resolve(base: Path, raw: str | Path) -> Path:
    p = Path(str(raw)).expanduser()
    if not p.is_absolute():
        p = base / p
    return p.resolve()


def _arg_path(raw: str) -> Path:
    p = Path(raw).expanduser()
    if not p.is_absolute():
        p = Path.cwd() / p
    return p.resolve()


def _load_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError as e:
        raise CtvError(f"读不了 {path}：{e}")
    except json.JSONDecodeError as e:
        raise CtvError(f"读不了 {path}：不是合法的 JSON（第 {e.lineno} 行：{e.msg}）")


def _stream_fps(vs: dict) -> float:
    for key in ("avg_frame_rate", "r_frame_rate"):
        v = ratio(vs.get(key))
        if v > 0:
            return v
    return 0.0


def _load_source(path: Path) -> dict:
    """probe 一个视频源并缓存尺寸/帧率/帧数/有没有音轨。失败抛 CtvError（调用方补镜号）。"""
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流")
    try:
        w, h = int(vs["width"]), int(vs["height"])
    except (KeyError, TypeError, ValueError):
        raise CtvError(f"{path} 的视频流没有有效尺寸")
    if w <= 0 or h <= 0:
        raise CtvError(f"{path} 的视频流尺寸无效（{w}x{h}）")
    fps = _stream_fps(vs)
    try:
        n_frames = len(packet_times(path))
    except CtvError as e:
        raise CtvError(str(e))
    if n_frames <= 0:
        raise CtvError(f"{path} 里没有视频帧")
    return {"size": [w, h], "fps": fps, "frames": n_frames, "has_audio": astream(info) is not None}


def load_plan(edl_arg: str, score_continuous: bool = False) -> dict:
    edl_path = _arg_path(edl_arg)
    if not edl_path.is_file():
        raise CtvError(f"读不到拼接单 {edl_path}：文件不存在。检查 --edl 路径")
    data = _load_json(edl_path)
    if not isinstance(data, dict):
        raise CtvError(f"拼接单 {edl_path} 顶层应该是一个 JSON 对象")
    base = edl_path.parent

    fps = data.get("fps", 24)
    if not _is_num(fps) or float(fps) <= 0:
        raise CtvError(f"拼接单的 fps 要写 > 0 的数（现在是 {fps!r}）")
    fps = float(fps)

    size = data.get("size", [1920, 1080])
    if not (isinstance(size, list) and len(size) == 2 and all(_is_int(x) for x in size) and min(size) > 0):
        raise CtvError(f"拼接单的 size 要写成 [宽, 高] 两个正整数（现在是 {size!r}）")
    if size[0] % 2 or size[1] % 2:
        raise CtvError(f"拼接单的 size 宽高要是偶数（编码要求），现在是 {size[0]}x{size[1]}")
    W, H = int(size[0]), int(size[1])

    audio = data.get("audio") or {}
    if not isinstance(audio, dict):
        raise CtvError("拼接单的 audio 要是一个对象 {\"music\": 路径或 null, \"keep_clip_audio\": false}")
    keep_clip_audio = audio.get("keep_clip_audio", False)
    if not isinstance(keep_clip_audio, bool):
        raise CtvError(f"audio.keep_clip_audio 要写 true 或 false（现在是 {keep_clip_audio!r}）")
    bed = audio.get("bed")
    if bed is not None and bed != "base":
        raise CtvError(f"audio.bed 只能写 \"base\"（整条沿用底版成片的音轨）或 null（现在是 {bed!r}）")
    if score_continuous and bed is None:
        # 命令行 --score-continuous：这一次合成把单子的声音铺法换成「配乐连续」，单子文件不动。
        # 只有导演判断过「这部片只有一条配乐、没有跟着镜头走的声音」才加（references/splice.md）；单子默认是随镜头走。
        if audio.get("music") is not None:
            raise CtvError(
                "--score-continuous 是整条沿用底版成片的音轨；这张单另铺了音乐文件（audio.music），两样不能同时用。"
                "去掉 --score-continuous 照单合成"
            )
        bed, keep_clip_audio = "base", False
    music = None
    music_raw = audio.get("music")
    if music_raw is not None:
        if not isinstance(music_raw, str) or not music_raw.strip():
            raise CtvError(f"audio.music 要写音频文件路径或 null（现在是 {music_raw!r}）")
        music = _resolve(base, music_raw)
        if not music.exists():
            raise CtvError(f"audio.music 不存在：{music}")
        if not music.is_file():
            raise CtvError(f"audio.music 不是文件：{music}")
        try:
            minfo = probe(music)
        except CtvError as e:
            raise CtvError(f"audio.music 读不了：{e}")
        if astream(minfo) is None:
            raise CtvError(f"audio.music 里没有音频流：{music}")
    if bed is not None and music is not None:
        raise CtvError(
            "audio.bed 和 audio.music 只能写一个：bed=\"base\" 是整条沿用底版成片的音轨，"
            "music 是另铺一条音乐文件"
        )
    if bed is not None and keep_clip_audio:
        raise CtvError(
            "audio.bed 和 keep_clip_audio=true 只能选一个：bed=\"base\" 是配乐整条连续、不随镜头重排，"
            "keep_clip_audio=true 是每一镜带自己的原声跟着镜头走"
        )

    cm = data.get("color_match") or {}
    if not isinstance(cm, dict):
        raise CtvError("拼接单的 color_match 要是一个对象 {\"on\": true}")
    if "ref" in cm:
        raise CtvError(
            "color_match.ref 已删掉，不再接受 \"first\" 或片段下标：现在色调对齐按顶层 base 找参考"
            "（换进来的镜头对到底版同号镜头 / 相邻底版片段），请删掉 color_match.ref，改用 base"
        )
    cm_on = cm.get("on", True)
    if not isinstance(cm_on, bool):
        raise CtvError(f"color_match.on 要写 true 或 false（现在是 {cm_on!r}）")

    # 底版：版本号 + 底版成片 + 底版时间线
    base_cfg = None
    base_raw = data.get("base")
    if base_raw is not None:
        if not isinstance(base_raw, dict):
            raise CtvError(
                "拼接单的 base 要是一个对象 "
                "{\"version\": 底版版本号, \"video\": 底版成片, \"timeline\": 底版时间线}"
            )
        b_ver = base_raw.get("version")
        if not isinstance(b_ver, str) or not b_ver.strip():
            raise CtvError(f"base.version 要写底版版本号字符串（现在是 {b_ver!r}）")
        b_ver = b_ver.strip()
        b_video_raw = base_raw.get("video")
        if not isinstance(b_video_raw, str) or not b_video_raw.strip():
            raise CtvError(f"base.video 要写底版成片路径（现在是 {b_video_raw!r}）")
        b_video = _resolve(base, b_video_raw)
        if not b_video.exists():
            raise CtvError(f"base.video 不存在：{b_video}")
        if b_video.is_dir():
            raise CtvError(f"base.video 是目录，要写成视频文件路径：{b_video}")
        if not b_video.is_file():
            raise CtvError(f"base.video 不是普通文件：{b_video}")
        try:
            b_vinfo = _load_source(b_video)
        except CtvError as e:
            raise CtvError(f"base.video 取不到：{e}")
        b_tl_raw = base_raw.get("timeline")
        if not isinstance(b_tl_raw, str) or not b_tl_raw.strip():
            raise CtvError(f"base.timeline 要写底版时间线路径（现在是 {b_tl_raw!r}）")
        b_tl = _resolve(base, b_tl_raw)
        if not b_tl.is_file():
            raise CtvError(f"base.timeline 指向的时间线不存在：{b_tl}")
        b_tdata = _load_json(b_tl)
        b_shots_raw = b_tdata.get("shots") if isinstance(b_tdata, dict) else None
        if not isinstance(b_shots_raw, list):
            raise CtvError(f"base.timeline 的 {b_tl} 里没有 shots 列表")
        b_shots, b_map, b_order, b_index = [], {}, [], {}
        for k, s in enumerate(b_shots_raw):
            if not isinstance(s, dict):
                raise CtvError(f"base.timeline 的第 {k + 1} 个镜头要是一个对象")
            sid = s.get("id")
            if not isinstance(sid, str) or not sid.strip():
                raise CtvError(f"base.timeline 第 {k + 1} 个镜头缺 id")
            sid = sid.strip()
            st, en = s.get("start"), s.get("end")
            if not _is_int(st) or not _is_int(en):
                raise CtvError(f"base.timeline 镜头 {sid} 的 start/end 要是整数帧号（现在是 {st!r}/{en!r}）")
            if st < 0 or en <= st:
                raise CtvError(f"base.timeline 镜头 {sid} 的帧范围不合法：[{st}, {en})")
            if en > b_vinfo["frames"]:
                raise CtvError(
                    f"base.timeline 镜头 {sid} 的帧范围 [{st}, {en}) 超出底版成片帧数"
                    f"（{b_video.name} 只有 {b_vinfo['frames']} 帧）"
                )
            shot = {"id": sid, "start": st, "end": en, "frames": en - st, "ui": s.get("ui") is True}
            b_shots.append(shot)
            # He split this shot in an earlier cut: both parts carry its number. The first one stands for its colour.
            if sid not in b_map:
                b_map[sid] = shot
                b_index[sid] = len(b_shots) - 1
            b_order.append(sid)
        base_cfg = {
            "version": b_ver,
            "video": b_video,
            "timeline": b_tl,
            "video_info": b_vinfo,
            "film": _film_of(b_tdata),
            "shots": b_shots,
            "shot_map": b_map,
            "order": b_order,
            "index": b_index,
        }
    if cm_on and base_cfg is None:
        raise CtvError(
            "拼接单缺 base：色调对齐要对到底版，请写顶层 base "
            "{\"version\": 底版版本号, \"video\": 底版成片, \"timeline\": 底版时间线}"
        )
    if bed is not None and base_cfg is None:
        raise CtvError(
            "audio.bed=\"base\" 要沿用底版成片的音轨，但拼接单缺 base："
            "请写顶层 base {\"version\": 底版版本号, \"video\": 底版成片, \"timeline\": 底版时间线}"
        )

    # 可选：从源时间线补 caption
    timeline_captions: dict[str, dict[str, str]] = {}
    timelines_raw = data.get("timelines")
    if timelines_raw is not None:
        if not isinstance(timelines_raw, dict):
            raise CtvError("timelines 可选字段要写成 {\"版本号\": \"timeline.json 路径\"}")
        for ver, tpath_raw in timelines_raw.items():
            if not isinstance(ver, str) or not isinstance(tpath_raw, str):
                raise CtvError("timelines 的键和值都要是字符串（版本号 -> timeline 路径）")
            tpath = _resolve(base, tpath_raw)
            if not tpath.is_file():
                raise CtvError(f"timelines[{ver!r}] 指向的时间线不存在：{tpath}")
            tdata = _load_json(tpath)
            shots = tdata.get("shots") if isinstance(tdata, dict) else None
            if not isinstance(shots, list):
                raise CtvError(f"timelines[{ver!r}] 的 {tpath} 里没有 shots 列表")
            caps = {}
            for s in shots:
                if isinstance(s, dict) and isinstance(s.get("id"), str) and isinstance(s.get("caption"), str):
                    caps[s["id"]] = s["caption"]
            timeline_captions[ver] = caps

    raw_clips = data.get("clips")
    if not isinstance(raw_clips, list) or not raw_clips:
        raise CtvError("拼接单的 clips 要是非空列表")

    src_cache: dict[str, dict] = {}
    clips = []
    for i, rc in enumerate(raw_clips):
        label = f"第 {i + 1} 镜"
        if not isinstance(rc, dict):
            raise CtvError(f"{label} 要是一个对象")
        cid = rc.get("id")
        if not isinstance(cid, str) or not cid.strip():
            raise CtvError(f"{label} 缺 id（镜头号）")
        cid = cid.strip()
        src_raw = rc.get("src")
        if not isinstance(src_raw, str) or not src_raw.strip():
            raise CtvError(f"{label}（{cid}）缺 src（成片或素材路径）")
        src = _resolve(base, src_raw)
        if not src.exists():
            raise CtvError(f"{label}（{cid}）取不到：文件不存在 {src}")
        if src.is_dir():
            raise CtvError(f"{label}（{cid}）取不到：{src} 是目录，src 要写成视频文件路径（图像序列请先合成为视频）")
        if not src.is_file():
            raise CtvError(f"{label}（{cid}）取不到：{src} 不是普通文件")
        key = str(src)
        if key not in src_cache:
            try:
                src_cache[key] = _load_source(src)
            except CtvError as e:
                raise CtvError(f"{label}（{cid}）取不到：{e}")
        sinfo = src_cache[key]

        in_f, out_f = rc.get("in"), rc.get("out")
        if not _is_int(in_f) or not _is_int(out_f):
            raise CtvError(f"{label}（{cid}）的 in/out 要是整数帧号（现在是 in={in_f!r}, out={out_f!r}）")
        if in_f < 0:
            raise CtvError(f"{label}（{cid}）取不到：帧越界，in={in_f} 不能小于 0")
        if out_f <= in_f:
            raise CtvError(f"{label}（{cid}）取不到：帧范围为空，out={out_f} 要大于 in={in_f}")
        if out_f > sinfo["frames"]:
            raise CtvError(
                f"{label}（{cid}）取不到：帧越界，要取 [{in_f}, {out_f})，"
                f"但 {src.name} 只有 {sinfo['frames']} 帧"
            )

        speed = rc.get("speed", 1.0)
        if not _is_num(speed) or float(speed) <= 0:
            raise CtvError(f"{label}（{cid}）的 speed 要写 > 0 的倍率（现在是 {speed!r}）")
        speed = float(speed)

        hold = rc.get("hold", 0)
        if not _is_int(hold) or hold < 0:
            raise CtvError(f"{label}（{cid}）的 hold 要写 >= 0 的整数帧数（现在是 {hold!r}）")

        frm = rc.get("from", "")
        if frm is None:
            frm = ""
        if not isinstance(frm, str):
            raise CtvError(f"{label}（{cid}）的 from 要写版本号字符串（现在是 {frm!r}）")

        caption = rc.get("caption")
        if caption is None and frm in timeline_captions:
            caption = timeline_captions[frm].get(cid)
        if caption is not None and not isinstance(caption, str):
            raise CtvError(f"{label}（{cid}）的 caption 要写字符串")

        # 界面镜的标记（check.py 靠它换量法）：拼接单写了就用，底版的镜没写就照底版的镜头表；
        # 底版没写片种的，标记本来就不起作用，不抄
        ui = rc.get("ui")
        if ui is None and base_cfg is not None and base_cfg["film"].get("kind") and frm == base_cfg["version"]:
            ui = base_cfg["shot_map"].get(cid, {}).get("ui")

        fit = rc.get("fit", "contain")
        if fit not in ("contain", "cover"):
            raise CtvError(f"{label}（{cid}）的 fit 只能是 \"contain\" 或 \"cover\"（现在是 {fit!r}）")

        match = None
        match_raw = rc.get("match")
        if match_raw is not None:
            if not isinstance(match_raw, dict):
                raise CtvError(f"{label}（{cid}）的 match 要写成 {{\"src\": 路径, \"in\": 帧, \"out\": 帧}}")
            m_src_raw = match_raw.get("src")
            if not isinstance(m_src_raw, str) or not m_src_raw.strip():
                raise CtvError(f"{label}（{cid}）的 match 缺 src（参考视频路径）")
            m_src = _resolve(base, m_src_raw)
            if not m_src.exists():
                raise CtvError(f"{label}（{cid}）的 match 取不到：文件不存在 {m_src}")
            if m_src.is_dir():
                raise CtvError(f"{label}（{cid}）的 match 取不到：{m_src} 是目录，match.src 要写成视频文件路径")
            if not m_src.is_file():
                raise CtvError(f"{label}（{cid}）的 match 取不到：{m_src} 不是普通文件")
            mkey = str(m_src)
            if mkey not in src_cache:
                try:
                    src_cache[mkey] = _load_source(m_src)
                except CtvError as e:
                    raise CtvError(f"{label}（{cid}）的 match 取不到：{e}")
            minfo = src_cache[mkey]
            m_in, m_out = match_raw.get("in"), match_raw.get("out")
            if not _is_int(m_in) or not _is_int(m_out):
                raise CtvError(
                    f"{label}（{cid}）的 match.in/out 要是整数帧号（现在是 in={m_in!r}, out={m_out!r}）"
                )
            if m_in < 0:
                raise CtvError(f"{label}（{cid}）的 match 取不到：帧越界，in={m_in} 不能小于 0")
            if m_out <= m_in:
                raise CtvError(f"{label}（{cid}）的 match 取不到：帧范围为空，out={m_out} 要大于 in={m_in}")
            if m_out > minfo["frames"]:
                raise CtvError(
                    f"{label}（{cid}）的 match 取不到：帧越界，要取 [{m_in}, {m_out})，"
                    f"但 {m_src.name} 只有 {minfo['frames']} 帧"
                )
            match = {"src": m_src, "in": m_in, "out": m_out}

        src_fps = sinfo["fps"] or fps
        span = out_f - in_f
        base_n = max(1, int(math.ceil(span / speed - 1e-9)))
        fps_changed = abs(src_fps - fps) > 1e-6
        if fps_changed:
            video_n = max(1, int(round(base_n * fps / src_fps)))
        else:
            video_n = base_n
        size_changed = tuple(sinfo["size"]) != (W, H)
        base_indices = [
            in_f + min(span - 1, int(math.floor(j * speed + 1e-9))) for j in range(base_n)
        ]
        if fps_changed:
            base_map = [
                base_indices[min(base_n - 1, int(math.floor(j * src_fps / fps + 1e-9)))]
                for j in range(video_n)
            ]
        else:
            base_map = list(base_indices)
        clip_frames = video_n + hold
        clips.append({
            "index": i,
            "id": cid,
            "src": src,
            "in": in_f,
            "out": out_f,
            "from": frm,
            "speed": speed,
            "hold": hold,
            "caption": caption,
            "ui": ui is True,
            "fit": fit,
            "src_fps": src_fps,
            "src_size": list(sinfo["size"]),
            "src_frames": sinfo["frames"],
            "has_audio": sinfo["has_audio"],
            "base_n": base_n,
            "video_n": video_n,
            "frames": clip_frames,
            "outmap": base_map,
            "fps_changed": fps_changed,
            "size_changed": size_changed,
            "match": match,
        })

    base_ver = base_cfg["version"] if base_cfg is not None else None
    for clip in clips:
        clip["cm_applied"] = False
        clip["cm_reason"] = "disabled"
        clip["cm_reference_kind"] = None
        clip["cm_reference_detail"] = None
        clip["cm_reference_stats"] = None
        clip["cm_neighbors"] = []
        clip["_base_ref"] = None
        if not cm_on:
            continue
        if clip["from"] == base_ver:
            clip["cm_reason"] = "base_version"
        elif clip["match"] is not None:
            clip["cm_applied"] = True
            clip["cm_reason"] = "match"
            clip["cm_reference_kind"] = "match"
            clip["cm_reference_detail"] = {
                "kind": "match",
                "label": REF_LABELS["match"],
                "src": str(clip["match"]["src"]),
                "in": clip["match"]["in"],
                "out": clip["match"]["out"],
            }
        elif clip["id"] in base_cfg["shot_map"]:
            shot = base_cfg["shot_map"][clip["id"]]
            count = max(1, min(shot["frames"], clip["video_n"]))
            clip["cm_applied"] = True
            clip["cm_reason"] = "base_shot"
            clip["cm_reference_kind"] = "base_shot"
            clip["cm_reference_detail"] = {
                "kind": "base_shot",
                "label": REF_LABELS["base_shot"],
                "id": clip["id"],
                "video": str(base_cfg["video"]),
                "start": shot["start"],
                "end": shot["start"] + count,
                "frames": count,
                "shot_start": shot["start"],
                "shot_end": shot["end"],
                "shot_frames": shot["frames"],
                "note": (
                    "底版该镜比换进来的镜头长，取底版该镜开头的同帧数片段"
                    if count < shot["frames"] else "取底版该镜全镜"
                ),
            }
            clip["_base_ref"] = {"shot_id": clip["id"], "count": count}
        else:
            idx = clip["index"]
            neighbors = []
            if idx > 0 and clips[idx - 1]["from"] == base_ver:
                neighbors.append(idx - 1)
            if idx + 1 < len(clips) and clips[idx + 1]["from"] == base_ver:
                neighbors.append(idx + 1)
            if neighbors:
                clip["cm_applied"] = True
                clip["cm_reason"] = "neighbor_base"
                clip["cm_reference_kind"] = "neighbor_base"
                clip["cm_neighbors"] = neighbors
                clip["cm_reference_detail"] = {
                    "kind": "neighbor_base",
                    "label": REF_LABELS["neighbor_base"],
                    "neighbors": [
                        {"index": j, "id": clips[j]["id"], "from": clips[j]["from"], "frames": clips[j]["frames"]}
                        for j in neighbors
                    ],
                    "side": "both" if len(neighbors) == 2 else ("prev" if neighbors[0] == idx - 1 else "next"),
                }
            else:
                clip["cm_applied"] = False
                clip["cm_reason"] = "no_reference"
                clip["cm_reference_kind"] = "none"
                clip["cm_reference_detail"] = {
                    "kind": "none",
                    "label": REF_LABELS["none"],
                    "note": "没有参考",
                    "neighbors": [],
                }
    if bed is not None and base_cfg is not None:
        # 配乐连续只铺底版那一条音轨。不是从底版成片来的镜头（别的版本、别的片、单独的素材）自己带着声音时，
        # 那些声音会被整段丢掉：这是量得准的事实（有没有音轨、是不是底版文件），所以在这里拦。
        # 底版混音里有没有人声量不准（voice.py：混好的成片上 VAD 两头都会错），这里不假装能量。
        base_video = Path(base_cfg["video"])

        def _is_base(src) -> bool:
            try:
                return Path(src).samefile(base_video)
            except OSError:
                return Path(src).resolve() == base_video.resolve()

        lost = [c for c in clips if c["has_audio"] and not _is_base(c["src"])]
        if lost:
            names = "、".join(dict.fromkeys(str(c["id"]) for c in lost))
            raise CtvError(
                f"配乐连续（audio.bed=\"base\" / --score-continuous）只铺底版成片那一条音轨，"
                f"但有 {len(lost)} 镜不是从底版来的、自己带着声音（{names}）：这样合成，它们的声音会被丢掉。"
                "改用声音随镜头走：命令里去掉 --score-continuous，单子的 audio 写 "
                "{\"music\": null, \"keep_clip_audio\": true}（板子来的单本来就是这样）"
            )
    total = sum(c["frames"] for c in clips)
    audio_plan = {
        "music": music,
        "keep_clip_audio": keep_clip_audio,
    }
    if bed is not None:
        audio_plan["bed"] = bed
    return {
        "edl_path": edl_path,
        "fps": fps,
        "size": [W, H],
        "audio": audio_plan,
        "color_match": {
            "on": cm_on,
            "base_version": base_ver,
        },
        "base": base_cfg,
        "clips": clips,
        "total_frames": total,
    }


# ---------------------------------------------------------------- frames

def _iter_raw_frames(clip: dict, indices: list[int]):
    """按源帧号顺序产出解码帧；同一帧号重复取时复用上一个数组。"""
    max_idx = max(indices)
    gen = decode(clip["src"], pix="rgb24", max_frames=max_idx + 1)
    cur_i, cur = -1, None
    try:
        for idx in indices:
            while cur_i < idx:
                try:
                    cur = next(gen)
                except StopIteration:
                    break
                cur_i += 1
            if cur is None or cur_i < idx:
                raise CtvError(
                    f"第 {clip['index'] + 1} 镜（{clip['id']}）取不到：解码到第 {max(cur_i, 0)} 帧就断了，"
                    f"要取第 {idx} 帧"
                )
            yield cur
    finally:
        gen.close()


_rgb_to_lab = ctv_tone.rgb_to_lab
_lab_stats_accumulator = ctv_tone.lab_stats_accumulator
_stats_of_moments = ctv_tone.stats_of_moments
_merge_moments = ctv_tone.merge_moments
_lab_scalar = ctv_tone.lab_scalar
LabAligner = ctv_tone.LabAligner


def _edge_sequences(first: list[tuple[float, float]], tail: list[tuple[float, float]], hold: int, video_n: int):
    """把最后一帧的定格 hold 帧补进尾部统计，返回 (first_edges, last_edges) 各最多 3 个。"""
    if not tail:
        return [], []
    last_scalar = tail[-1]
    tail_with_hold = list(tail) + [last_scalar] * hold
    return first[:HEAD], tail_with_hold[-HEAD:]


def _has_progress_bar(rgb: np.ndarray) -> bool:
    """Default uiframe rail on legacy/shelf footage; allow H.264 color bleed."""
    if rgb.shape[:2] != (1080, 1920):
        return False
    rail = rgb[1060, 48:1872].astype(np.int16)
    blue = np.max(np.abs(rail - [65, 118, 230]), axis=1) < 35
    if not blue[:5].all():
        return False
    width = int(blue.sum())
    track = np.max(np.abs(rail[width:] - [40, 42, 48]), axis=1) < 22
    # Require a contiguous blue prefix, a dark track and a thin line, not a blue screen.
    above = rgb[1054, 48:1872].astype(np.int16)
    return (blue[:width].all() and np.count_nonzero(~track) <= 4
            and np.max(np.abs(above - [65, 118, 230]), axis=1).min() > 35)


def analyse_frames(plan: dict) -> None:
    """一遍解码：给每镜算原始 Lab 统计和接点边界标量（未对齐状态）。"""
    for clip in plan["clips"]:
        add, result, moments = _lab_stats_accumulator()
        first: list[tuple[float, float]] = []
        tail: deque[tuple[float, float]] = deque(maxlen=HEAD)
        seen = 0
        for raw in _iter_raw_frames(clip, clip["outmap"]):
            if seen in (0, clip['video_n'] - 1) and _has_progress_bar(raw):
                raise CtvError(f"镜头 {clip['id']} 疑有全片进度线，不能直接切拼成片。回原素材按新顺序和时长"
                               "重新套框、重新合成并查形式锁（references/ui-frame.md §1–2）。")
            lab = _rgb_to_lab(raw)
            add(lab)
            sc = _lab_scalar(lab)
            if seen < HEAD:
                first.append(sc)
            tail.append(sc)
            seen += 1
        clip["stats_before"] = result()
        clip["_moments"] = moments()
        clip["raw_first"], clip["raw_last"] = _edge_sequences(first, list(tail), clip["hold"], clip["video_n"])


_stats_from_video_range = ctv_tone.stats_from_video_range


def _edge_mean(scalars) -> tuple[float, float]:
    if not scalars:
        return 0.0, 0.0
    return (
        float(sum(s[0] for s in scalars) / len(scalars)),
        float(sum(s[1] for s in scalars) / len(scalars)),
    )


def _new_acc() -> dict:
    return {"s": np.zeros(3, dtype=np.float64), "ss": np.zeros(3, dtype=np.float64), "n": 0}


def _acc_add(acc: dict, lf: np.ndarray) -> None:
    acc["s"] += lf.sum(axis=0)
    acc["ss"] += (lf * lf).sum(axis=0)
    acc["n"] += lf.shape[0]


def _acc_moments(acc: dict):
    return acc["s"], acc["ss"], acc["n"]


def _analyse_base(plan: dict) -> None:
    """解码底版成片里需要的镜头帧：底版同号参考的统计、接点边界标量、底版原来的接点差。"""
    base = plan["base"]
    clips = plan["clips"]
    plan["_base_junction_diffs"] = {}
    if base is None:
        return
    base_ver = base["version"]

    # 需要底版统计的镜头：(shot_id -> 需要的参考帧数集合)
    ref_counts: dict[str, set[int]] = {}
    for clip in clips:
        if clip.get("cm_applied") and clip.get("cm_reference_kind") == "base_shot":
            spec = clip.get("_base_ref")
            if spec is None:
                raise CtvError(f"内部错误：第 {clip['index'] + 1} 镜缺底版参考范围")
            ref_counts.setdefault(spec["shot_id"], set()).add(int(spec["count"]))

    # 涉及换进来镜头、且前后两镜在底版时间线里也相邻的接点
    junction_pairs: dict[int, tuple[str, str]] = {}
    for i in range(1, len(clips)):
        prev, cur = clips[i - 1], clips[i]
        if prev["from"] == base_ver and cur["from"] == base_ver:
            continue
        pi = base["index"].get(prev["id"])
        ci = base["index"].get(cur["id"])
        if pi is not None and ci is not None and ci == pi + 1 and prev["id"] != cur["id"]:
            junction_pairs[i] = (prev["id"], cur["id"])

    needed: set[str] = set(ref_counts.keys())
    for a, b in junction_pairs.values():
        needed.add(a)
        needed.add(b)
    if not needed:
        return

    work: dict[str, dict] = {}
    for sid in needed:
        shot = base["shot_map"][sid]
        counts = sorted(ref_counts.get(sid, set()))
        work[sid] = {
            "shot": shot,
            "counts": counts,
            "prefix": {c: _new_acc() for c in counts},
            "first": [],
            "last": deque(maxlen=HEAD),
        }
    intervals = sorted(work.values(), key=lambda w: w["shot"]["start"])
    max_end = max(w["shot"]["end"] for w in intervals)
    ptr = 0
    decoded = 0
    gen = decode(base["video"], pix="rgb24", max_frames=max_end)
    try:
        for f, raw in enumerate(gen):
            decoded += 1
            while ptr < len(intervals) and f >= intervals[ptr]["shot"]["end"]:
                ptr += 1
            if ptr >= len(intervals):
                break
            w = intervals[ptr]
            sh = w["shot"]
            if f < sh["start"]:
                continue
            lab = _rgb_to_lab(raw)
            lf = lab.reshape(-1, 3).astype(np.float64)
            rel = f - sh["start"]
            for count in w["counts"]:
                if rel < count:
                    _acc_add(w["prefix"][count], lf)
            sc = _lab_scalar(lab)
            if len(w["first"]) < HEAD:
                w["first"].append(sc)
            w["last"].append(sc)
    finally:
        gen.close()
    if decoded < max_end:
        raise CtvError(
            f"base.video 解码到第 {decoded} 帧就断了：底版时间线需要到第 {max_end} 帧"
            f"（{base['video']}），文件和 base.timeline 对不上"
        )

    analysis = {}
    for sid, w in work.items():
        prefix_stats = {}
        for count in w["counts"]:
            acc = w["prefix"][count]
            if acc["n"] <= 0:
                raise CtvError(f"base.video 取不到底版镜头 {sid} 的前 {count} 帧")
            prefix_stats[count] = _stats_of_moments(*_acc_moments(acc))
        if not w["first"] or not w["last"]:
            raise CtvError(f"base.video 取不到底版镜头 {sid} 的边界帧")
        analysis[sid] = {
            "shot": w["shot"],
            "prefix_stats": prefix_stats,
            "first": list(w["first"]),
            "last": list(w["last"]),
        }
    plan["_base_analysis"] = analysis

    for clip in clips:
        if clip.get("cm_applied") and clip.get("cm_reference_kind") == "base_shot":
            spec = clip["_base_ref"]
            clip["cm_reference_stats"] = analysis[spec["shot_id"]]["prefix_stats"][int(spec["count"])]

    for cut_index, (a, b) in junction_pairs.items():
        pb_L, pb_C = _edge_mean(analysis[a]["last"])
        nb_L, nb_C = _edge_mean(analysis[b]["first"])
        plan["_base_junction_diffs"][cut_index] = {
            "L_diff": round(abs(nb_L - pb_L), 4),
            "C_diff": round(abs(nb_C - pb_C), 4),
            "prev_L": round(pb_L, 4),
            "next_L": round(nb_L, 4),
            "prev_C": round(pb_C, 4),
            "next_C": round(nb_C, 4),
        }


def prepare_color_match(plan: dict) -> None:
    """解析每种参考的统计，给要换进来的片段建好 aligner。"""
    clips = plan["clips"]
    _analyse_base(plan)
    for clip in clips:
        kind = clip.get("cm_reference_kind")
        if not clip["cm_applied"]:
            clip["aligner"] = None
            clip["stats_after"] = clip["stats_before"]
            clip["after_first"] = list(clip["raw_first"])
            clip["after_last"] = list(clip["raw_last"])
            continue
        if kind == "match":
            m = clip["match"]
            label = f"第 {clip['index'] + 1} 镜（{clip['id']}）的 match "
            clip["cm_reference_stats"] = _stats_from_video_range(m["src"], m["in"], m["out"], label)
        elif kind == "base_shot":
            if clip.get("cm_reference_stats") is None:
                raise CtvError(f"内部错误：第 {clip['index'] + 1} 镜没算到底版参考统计")
        elif kind == "neighbor_base":
            parts = [clips[j]["_moments"] for j in clip["cm_neighbors"]]
            clip["cm_reference_stats"] = _stats_of_moments(*_merge_moments(parts))
        else:
            raise CtvError(f"内部错误：第 {clip['index'] + 1} 镜参考类型不明（{kind!r}）")
        clip["aligner"] = LabAligner(clip["stats_before"], clip["cm_reference_stats"])


def conform_size(frame: np.ndarray, W: int, H: int, fit: str = "contain") -> np.ndarray:
    """按 fit 铺成 W×H（不拉伸）；尺寸相同原样返回。contain 居中加黑边，cover 铺满后居中裁切。"""
    h, w = frame.shape[:2]
    if (w, h) == (W, H):
        return frame
    if fit == "cover":
        scale = max(W / w, H / h)
        nw = max(W, int(round(w * scale)))
        nh = max(H, int(round(h * scale)))
        interp = cv.INTER_AREA if scale < 1 else cv.INTER_CUBIC
        resized = cv.resize(frame, (nw, nh), interpolation=interp)
        x0 = (nw - W) // 2
        y0 = (nh - H) // 2
        return np.ascontiguousarray(resized[y0:y0 + H, x0:x0 + W])
    scale = min(W / w, H / h)
    nw = min(W, max(1, int(round(w * scale))))
    nh = min(H, max(1, int(round(h * scale))))
    interp = cv.INTER_AREA if scale < 1 else cv.INTER_CUBIC
    resized = cv.resize(frame, (nw, nh), interpolation=interp)
    if (nw, nh) == (W, H):
        return resized
    canvas = np.zeros((H, W, 3), dtype=np.uint8)
    x0 = (W - nw) // 2
    y0 = (H - nh) // 2
    canvas[y0:y0 + nh, x0:x0 + nw] = resized
    return canvas


def _ffmpeg(args: list[str], what: str) -> None:
    r = subprocess.run([FFMPEG, "-v", "error", *args], capture_output=True, text=True)
    if r.returncode:
        raise CtvError(f"{what}失败：{r.stderr.strip()[:400]}")


def _film_of(timeline: dict) -> dict:
    """底版写了的种类和留黑原样跟着走，不管是哪一种：重剪以后还是这类片子，检查要用同一套数。没写的什么都不加。"""
    return {k: timeline[k] for k in ("kind", "black") if timeline.get(k)}


def _timeline_of(plan: dict, out_path: Path) -> dict:
    fps = plan["fps"]
    W, H = plan["size"]
    shots = []
    k = 0
    for clip in plan["clips"]:
        row = {
            "id": clip["id"],
            "start": k,
            "end": k + clip["frames"],
            "frames": clip["frames"],
            "start_s": round(k / fps, 4),
            "end_s": round((k + clip["frames"]) / fps, 4),
            "from": clip["from"],
            "src": str(clip["src"]),
            "in": clip["in"],
            "out": clip["out"],
            "speed": clip["speed"],
            "hold": clip["hold"],
        }
        if clip.get("caption") is not None:
            row["caption"] = clip["caption"]
        if clip.get("ui"):
            row["ui"] = True
        shots.append(row)
        k += clip["frames"]
    return {
        "fps": fps,
        "size": [W, H],
        "frames": k,
        "duration": round(k / fps, 4),
        "output": str(out_path),
        "edl": str(plan["edl_path"]),
        **((plan.get("base") or {}).get("film") or {}),
        "shots": shots,
    }


def _shot_list(plan: dict) -> list[dict]:
    shots, k = [], 0
    for clip in plan["clips"]:
        shots.append({
            "index": clip["index"],
            "id": clip["id"],
            "from": clip["from"],
            "src": str(clip["src"]),
            "in": clip["in"],
            "out": clip["out"],
            "speed": clip["speed"],
            "hold": clip["hold"],
            "frames": clip["frames"],
            "start": k,
            "end": k + clip["frames"],
        })
        k += clip["frames"]
    return shots


def _report(plan: dict, out_path: Path, timeline_path: Path, elapsed: float) -> dict:
    closure = plan["color_match"]
    clips = plan["clips"]
    clip_rows = []
    for clip in clips:
        row = {
            "index": clip["index"],
            "id": clip["id"],
            "from": clip["from"],
            "src": str(clip["src"]),
            "in": clip["in"],
            "out": clip["out"],
            "speed": clip["speed"],
            "hold": clip["hold"],
            "frames": clip["frames"],
            "conform": {
                "changed": bool(clip["fps_changed"] or clip["size_changed"]),
                "src_fps": clip["src_fps"],
                "out_fps": plan["fps"],
                "fps_changed": bool(clip["fps_changed"]),
                "src_size": list(clip["src_size"]),
                "out_size": list(plan["size"]),
                "size_changed": bool(clip["size_changed"]),
                "fit": clip.get("fit", "contain"),
            },
            "color_match": {
                "applied": bool(clip["cm_applied"]),
                "reason": clip["cm_reason"],
                "reference_kind": clip.get("cm_reference_kind"),
                "reference": clip.get("cm_reference_detail"),
                "stats_before": clip["stats_before"],
                "stats_after": clip.get("stats_after", clip["stats_before"]),
                "reference_stats": clip.get("cm_reference_stats"),
            },
        }
        if clip.get("caption") is not None:
            row["caption"] = clip["caption"]
        clip_rows.append(row)

    junctions = []
    base_ver = closure.get("base_version")
    base_diffs = plan.get("_base_junction_diffs", {})
    for i in range(1, len(clips)):
        prev, cur = clips[i - 1], clips[i]
        pb_L, pb_C = _edge_mean(prev["raw_last"])
        nb_L, nb_C = _edge_mean(cur["raw_first"])
        pa_L, pa_C = _edge_mean(prev["after_last"])
        na_L, na_C = _edge_mean(cur["after_first"])
        involves_replaced = bool(
            base_ver is not None and (prev["from"] != base_ver or cur["from"] != base_ver)
        )
        junctions.append({
            "cut_index": i,
            "from_id": prev["id"],
            "to_id": cur["id"],
            "from_version": prev["from"],
            "to_version": cur["from"],
            "aligned": bool(prev["cm_applied"] or cur["cm_applied"]),
            "involves_replaced": involves_replaced,
            "before": {
                "L_diff": round(abs(nb_L - pb_L), 4),
                "C_diff": round(abs(nb_C - pb_C), 4),
                "prev_L": round(pb_L, 4),
                "next_L": round(nb_L, 4),
                "prev_C": round(pb_C, 4),
                "next_C": round(nb_C, 4),
            },
            "after": {
                "L_diff": round(abs(na_L - pa_L), 4),
                "C_diff": round(abs(na_C - pa_C), 4),
                "prev_L": round(pa_L, 4),
                "next_L": round(na_L, 4),
                "prev_C": round(pa_C, 4),
                "next_C": round(na_C, 4),
            },
            "base_original": base_diffs.get(i) if involves_replaced else None,
        })

    audio_mode = "silent"
    bed = plan["audio"].get("bed")
    if bed is not None:
        audio_mode = "base_bed"
    elif plan["audio"]["keep_clip_audio"] and plan["audio"]["music"] is not None:
        audio_mode = "music+clip_audio"
    elif plan["audio"]["keep_clip_audio"]:
        audio_mode = "clip_audio"
    elif plan["audio"]["music"] is not None:
        audio_mode = "music"

    base = plan.get("base")
    audio_row = {
        "music": str(plan["audio"]["music"]) if plan["audio"]["music"] else None,
        "keep_clip_audio": bool(plan["audio"]["keep_clip_audio"]),
        "mode": audio_mode,
    }
    if bed is not None:
        # 只在连续模式下多写这两项，老模式的报告一个字不变
        audio_row["bed"] = bed
        audio_row["bed_has_audio"] = bool(base["video_info"]["has_audio"])
    return {
        "ok": True,
        "edl": str(plan["edl_path"]),
        "out": str(out_path),
        "timeline": str(timeline_path),
        "fps": plan["fps"],
        "size": list(plan["size"]),
        "frames": plan["total_frames"],
        "duration": round(plan["total_frames"] / plan["fps"], 4),
        "elapsed_s": round(elapsed, 3),
        "audio": audio_row,
        "color_match": {
            "on": bool(closure["on"]),
            "base": (
                {
                    "version": base["version"],
                    "video": str(base["video"]),
                    "timeline": str(base["timeline"]),
                }
                if base is not None else None
            ),
        },
        "conformed_clips": [c["id"] for c in clips if c["fps_changed"] or c["size_changed"]],
        "clips": clip_rows,
        "junctions": junctions,
    }


# ---------------------------------------------------------------- audio

def _atempo_chain(speed: float) -> str:
    if abs(speed - 1.0) < 1e-9:
        return ""
    parts = []
    s = float(speed)
    while s > 2.0:
        parts.append("atempo=2.0")
        s /= 2.0
    while s < 0.5:
        parts.append("atempo=0.5")
        s /= 0.5
    parts.append(f"atempo={s:.6f}")
    return ",".join(parts) + ","


def _write_silence(path: Path, nframes: int, fps: float) -> None:
    nsamp = max(0, int(round(nframes / fps * SR)))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b"\x00" * (nsamp * 4))


def _music_only(music: Path, out_wav: Path, dur: float) -> None:
    fade = min(0.5, dur)
    st = max(0.0, dur - fade)
    fc = (
        f"[0:a]aresample={SR},apad=whole_dur={dur:.6f},atrim=0:{dur:.6f},"
        f"asetpts=PTS-STARTPTS,afade=t=out:st={st:.6f}:d={fade:.6f}[a]"
    )
    _ffmpeg([
        "-y", "-i", str(music), "-filter_complex", fc, "-map", "[a]",
        "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le", str(out_wav),
    ], "生成音乐音轨")


def _base_bed(plan: dict, out_wav: Path) -> None:
    """整条沿用底版成片的音轨，从第 0 帧起连续铺到新片总长（配乐不随镜头重排）。
    新片比底版短：截断并在末尾 0.5s 淡出（同 _music_only）；不短：原样走完，多出来的部分静音，不循环、不另加淡出。"""
    fps = plan["fps"]
    dur = plan["total_frames"] / fps
    base = plan["base"]
    info = base["video_info"]
    if not info["has_audio"]:
        _write_silence(out_wav, plan["total_frames"], fps)
        return
    base_dur = info["frames"] / (info["fps"] or fps)
    fc = f"[0:a:0]aresample={SR},apad=whole_dur={dur:.6f},atrim=0:{dur:.6f},asetpts=PTS-STARTPTS"
    if dur < base_dur - 0.5 / fps:
        fade = min(0.5, dur)
        st = max(0.0, dur - fade)
        fc += f",afade=t=out:st={st:.6f}:d={fade:.6f}"
    _ffmpeg([
        "-y", "-i", str(base["video"]), "-filter_complex", fc + "[a]", "-map", "[a]",
        "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le", str(out_wav),
    ], "沿用底版成片的音轨")


def _clip_audio_piece(clip: dict, fps: float, out_wav: Path) -> None:
    clip_dur = clip["frames"] / fps
    if not clip["has_audio"]:
        _write_silence(out_wav, clip["frames"], fps)
        return
    src_fps = clip["src_fps"]
    start_s = clip["in"] / src_fps
    src_dur = (clip["out"] - clip["in"]) / src_fps
    active_dur = clip["video_n"] / fps
    tempo = _atempo_chain(clip["speed"])
    fc = (
        f"[0:a:0]aresample={SR},{tempo}atrim=0:{active_dur:.6f},"
        f"apad=whole_dur={clip_dur:.6f},atrim=0:{clip_dur:.6f},asetpts=PTS-STARTPTS[a]"
    )
    _ffmpeg([
        "-y", "-ss", f"{start_s:.6f}", "-t", f"{src_dur:.6f}", "-i", str(clip["src"]),
        "-filter_complex", fc, "-map", "[a]",
        "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le", str(out_wav),
    ], f"第 {clip['index'] + 1} 镜（{clip['id']}）取源音频")


def _pad_or_trim_wav(path: Path, target_frames: int) -> bytes:
    with wave.open(str(path), "rb") as w:
        if w.getnchannels() != 2 or w.getsampwidth() != 2 or w.getframerate() != SR:
            raise CtvError(f"内部错误：音频片段 {path} 不是 48k 立体声 16bit")
        raw = w.readframes(w.getnframes())
    need = target_frames * 4
    if len(raw) < need:
        raw += b"\x00" * (need - len(raw))
    return raw[:need]


def _build_clip_audio(plan: dict, tmpdir: Path) -> Path:
    fps = plan["fps"]
    chunks = []
    for clip in plan["clips"]:
        piece = tmpdir / f"piece_{clip['index']:03d}.wav"
        _clip_audio_piece(clip, fps, piece)
        chunks.append(_pad_or_trim_wav(piece, int(round(clip["frames"] / fps * SR))))
    out = tmpdir / "clip_audio.wav"
    with wave.open(str(out), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b"".join(chunks))
    return out


def build_audio(plan: dict, tmpdir: Path) -> Path:
    fps = plan["fps"]
    dur = plan["total_frames"] / fps
    music = plan["audio"]["music"]
    keep = plan["audio"]["keep_clip_audio"]
    out = tmpdir / "audio.wav"
    if plan["audio"].get("bed") is not None:
        _base_bed(plan, out)
        return out
    if not keep:
        if music is None:
            _write_silence(out, plan["total_frames"], fps)
        else:
            _music_only(music, out, dur)
        return out
    clip_wav = _build_clip_audio(plan, tmpdir)
    if music is None:
        return clip_wav
    fade = min(0.5, dur)
    st = max(0.0, dur - fade)
    fc = (
        f"[1:a]aresample={SR},apad=whole_dur={dur:.6f},atrim=0:{dur:.6f},"
        f"asetpts=PTS-STARTPTS,afade=t=out:st={st:.6f}:d={fade:.6f}[m];"
        f"[0:a][m]amix=inputs=2:duration=first:normalize=0[a]"
    )
    _ffmpeg([
        "-y", "-i", str(clip_wav), "-i", str(music), "-filter_complex", fc, "-map", "[a]",
        "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le", str(out),
    ], "混合音乐和镜头原声")
    return out


# ---------------------------------------------------------------- render

def render(plan: dict, out_path: Path, timeline_path: Path, report_path: Path | None,
           started_at: float | None = None) -> dict:
    t0 = time.time()
    fps = plan["fps"]
    W, H = plan["size"]
    total = plan["total_frames"]
    clips = plan["clips"]

    out_path.parent.mkdir(parents=True, exist_ok=True)
    timeline_path.parent.mkdir(parents=True, exist_ok=True)
    if report_path is not None:
        report_path.parent.mkdir(parents=True, exist_ok=True)

    tag = f"{os.getpid()}-{int(t0 * 1000) % 100000}"
    tmp_video = out_path.with_name(f".{out_path.name}.tmp-{tag}{out_path.suffix}")
    tmp_tl = timeline_path.with_name(f".{timeline_path.name}.tmp-{tag}")
    tmp_report = report_path.with_name(f".{report_path.name}.tmp-{tag}") if report_path is not None else None
    written = 0
    enc = None
    try:
        with tempfile.TemporaryDirectory(prefix="cb-splice-") as td:
            audio_wav = build_audio(plan, Path(td))
            enc = Encoder(tmp_video, W, H, fps, total, audio=audio_wav)
            for clip in clips:
                aligner = clip["aligner"]
                last_final = None
                if aligner is not None:
                    add, result, _ = _lab_stats_accumulator()
                    first: list[tuple[float, float]] = []
                    tail: deque[tuple[float, float]] = deque(maxlen=HEAD)
                for j, raw in enumerate(_iter_raw_frames(clip, clip["outmap"])):
                    if aligner is not None:
                        rgb = aligner.apply(raw)
                        lab_after = _rgb_to_lab(rgb)
                        add(lab_after)
                        sc = _lab_scalar(lab_after)
                        if j < HEAD:
                            first.append(sc)
                        tail.append(sc)
                    else:
                        rgb = raw
                    final = conform_size(rgb, W, H, clip.get("fit", "contain"))
                    enc.write(final)
                    last_final = final
                    written += 1
                if last_final is None:
                    raise CtvError(f"第 {clip['index'] + 1} 镜（{clip['id']}）取不到：没有解出任何帧")
                for _ in range(clip["hold"]):
                    enc.write(last_final)
                    written += 1
                if aligner is not None:
                    clip["stats_after"] = result()
                    clip["after_first"], clip["after_last"] = _edge_sequences(
                        first, list(tail), clip["hold"], clip["video_n"]
                    )
            enc.close()
            enc = None
            if written != total:
                raise CtvError(f"内部错误：写了 {written} 帧，计划是 {total} 帧")

        elapsed = time.time() - (started_at if started_at is not None else t0)
        timeline = _timeline_of(plan, out_path)
        report = _report(plan, out_path, timeline_path, elapsed)

        tmp_tl.write_text(json.dumps(timeline, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        if report_path is not None and tmp_report is not None:
            tmp_report.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        os.replace(tmp_video, out_path)
        os.replace(tmp_tl, timeline_path)
        if report_path is not None and tmp_report is not None:
            os.replace(tmp_report, report_path)
        return report
    except Exception:
        if enc is not None:
            try:
                enc.p.kill()
            except Exception:
                pass
        for p in (tmp_video, tmp_tl, tmp_report):
            if p is not None:
                try:
                    p.unlink()
                except OSError:
                    pass
        raise


def _print_plan(plan: dict, out_path: Path, timeline_path: Path, report_path: Path | None, dry: bool) -> None:
    fps, (W, H) = plan["fps"], plan["size"]
    total = plan["total_frames"]
    prefix = "splice --dry-run" if dry else "splice"
    print(f"{prefix}：{len(plan['clips'])} 镜，共 {total} 帧（{total / fps:.3f}s），{W}x{H} @ {fps:g}fps")
    k = 0
    for clip in plan["clips"]:
        extras = []
        if clip["speed"] != 1.0:
            extras.append(f"speed={clip['speed']:g}")
        if clip["hold"]:
            extras.append(f"hold={clip['hold']}")
        if clip["fps_changed"]:
            extras.append(f"fps {clip['src_fps']:g}→{fps:g}")
        if clip["size_changed"]:
            extras.append(f"size {clip['src_size'][0]}x{clip['src_size'][1]}→{W}x{H}")
        if clip["cm_applied"]:
            extras.append(f"色调对齐（{REF_LABELS.get(clip['cm_reference_kind'], clip['cm_reference_kind'])}）")
        elif clip["cm_reason"] == "no_reference":
            extras.append("不对齐（没有参考）")
        extra_s = ("  " + "，".join(extras)) if extras else ""
        print(
            f"  #{clip['index'] + 1} {clip['id']} [{clip['from'] or '?'}] "
            f"{clip['src']} [{clip['in']}, {clip['out']}) → {clip['frames']} 帧"
            f"（成片帧 {k}–{k + clip['frames'] - 1}）{extra_s}"
        )
        k += clip["frames"]
    cm = plan["color_match"]
    base = plan.get("base")
    if cm["on"]:
        if base is not None:
            print(
                f"色调对齐：开，底版 {base['version']}（{base['video']}；时间线 {base['timeline']}）"
            )
        else:
            print("色调对齐：开")
    else:
        print("色调对齐：关")
    au = plan["audio"]
    if au.get("bed") is not None:
        if base is not None and base["video_info"]["has_audio"]:
            print(f"音频：整条沿用底版 {base['version']} 的音轨（配乐连续，不随镜头重排）")
        else:
            print("音频：整条沿用底版音轨，但底版没有音轨，出静音轨")
    elif au["music"] is not None:
        print(f"音乐：{au['music']}" + ("（保留镜头原声）" if au["keep_clip_audio"] else ""))
    elif au["keep_clip_audio"]:
        print("音频：保留镜头原声（无音乐）：每一镜的声音跟着镜头走。"
              "这部片只有一条配乐、没有任何人声时，加 --score-continuous 配乐才不会在剪点跳")
    else:
        print("音频：静音轨")
    if not dry:
        print(f"输出：{out_path}；时间线：{timeline_path}" + (f"；报告：{report_path}" if report_path else ""))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="按拼接单 edl.json 从现成镜头合成新版本（默认跨版本 Lab 色调对齐）。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument("--edl", required=True, help="拼接单 edl.json")
    ap.add_argument("--out", required=True, help="输出成片 mp4")
    ap.add_argument("--timeline-out", required=True, help="输出新时间线 timeline.json")
    ap.add_argument("--report", help="输出报告 report.json（可选）")
    ap.add_argument("--dry-run", action="store_true", help="只校验和打印计划，不写任何文件")
    ap.add_argument("--score-continuous", action="store_true",
                    help="配乐连续：这一次合成整条沿用底版成片的音轨（等于单子里写 audio.bed=\"base\"，单子文件不动）。"
                         "只在这部片只有一条配乐、没有跟着镜头走的声音（同期声、对白、旁白）时加；拿不准不加")
    a = ap.parse_args(argv)

    try:
        started_at = time.time()
        plan = load_plan(a.edl, score_continuous=a.score_continuous)
        out_path = _arg_path(a.out)
        timeline_path = _arg_path(a.timeline_out)
        report_path = _arg_path(a.report) if a.report else None
        if out_path.suffix.lower() not in (".mp4", ".mov", ".m4v"):
            raise CtvError(f"--out 后缀 {out_path.suffix!r} 不支持：用 .mp4")
        if out_path.is_dir():
            raise CtvError(f"--out 指向目录：{out_path}")
        if timeline_path.is_dir():
            raise CtvError(f"--timeline-out 指向目录：{timeline_path}")
        if report_path is not None and report_path.is_dir():
            raise CtvError(f"--report 指向目录：{report_path}")
        _print_plan(plan, out_path, timeline_path, report_path, a.dry_run)
        if a.dry_run:
            return 0
        analyse_frames(plan)
        prepare_color_match(plan)
        # 耗时从校验拼接单开始，到成片、时间线和报告写完为止
        report = render(plan, out_path, timeline_path, report_path, started_at)
        elapsed = time.time() - started_at
        print(f"完成：{out_path}（{len(plan['clips'])} 镜 {plan['total_frames']} 帧 "
              f"{plan['total_frames'] / plan['fps']:.3f}s，用时 {elapsed:.1f}s）；时间线：{timeline_path}"
              + (f"；报告：{report_path}" if report_path else ""))
        return 0
    except CtvError as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("错误：被中断", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
