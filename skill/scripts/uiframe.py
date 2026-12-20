#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""uiframe.py — 把录屏帧（或一条模型镜头的帧）套成界面片形式：台子+圆角外框+底色、
底部字幕带（主句大、副句小）、全片进度线、关键帧推近（缓入缓出），另带 --check 版式检查。

用法：
  uiframe.py <源帧目录> <描述.json> -o <成品帧目录> [--check] [--strict] [--jobs N]
  uiframe.py --check <成品帧目录> [--desc <描述.json>] [--step N] [--json report.json]

描述.json（只写要改的；都可用默认值，见下）：
  title / sub           主句 / 副句（各 ≤16 字含标点；默认字号 58 / 38，下限 56 / 36）
  shot                  {"start": 238, "end": 342, "total": 1005}  这一镜在全片的起止帧 + 全片总帧数
  zoom                  推近关键帧 [{at, box:[x0,y0,x1,y1]} 或 {at, center:[cx,cy], scale:1.22}, ...]
                        box / center+scale 都是源帧像素坐标；scale=1.0 是全幅，只能 ≥1；帧号 at 是本镜 0..n-1
  stage                 {"size":[1920,1080], "border":12, "radius":16, "bg":"#0B0B0D"}
  band                  {"top":958, "bg":"#0B0B0D", "rule":"#1E2025"}
  progress              {"x0":48, "x1":1872, "y":1060, "h":4, "color":"#4176E6", "track":"#282A30"}
  title_size / sub_size / title_color / sub_color / text_x / text_gap / text_max_right
  fps（默认 24）、ease（"smooth" 默认缓入缓出 | "linear" | "in" | "out"）、font（字体路径）
  可选 cut：{"id":"s04","motion":"info","ui":true,"caption":"..."}，抄进 uiframe.json 的剪辑表片段

输出：<成品帧目录>/000000.png…（1920×1080，可直接写进 cut.json 的 src）+ uiframe.json（帧数、文字框 texts、
      推近归一化状态、警告；--check 单独跑时自动读它取几何）。

版式默认值来自 references/form-lock.md 与 templates/FORM-ui.md：四边 12px 台子边 #0B0B0D、圆角 16px；
底部字带 y≥958（深色 #0B0B0D，上沿 1px #1E2025），主句 58px / 副句 38px 同基线左对齐 x=64（安全框 x≤1240）；
进度线 x∈[48,1872]、y=1060、高 4px、冰芯蓝 #4176E6，占全片进度 (start+i+1)/total（首帧也至少 6px 长）。

--check 逐帧查：圆角外点（取在台子外）+ 圆角切点、外框、字带位置、字幕带内文字、进度线长度随时间走且首帧成立、
内容区不是纯黑/纯白。不过则非 0 退出并打印第一处；--json 另存报告。
推近安全区：渲染时逐帧看字幕带上沿有没有把一行界面文字/胶片格拦腰切到（笔画行跨过上沿），有就 WARN，
并给出中心该放低/抬高多少源像素（或 scale 降到多少）；--strict 时 WARN 也非 0 退出。
"""
from __future__ import annotations

import argparse
import copy
import glob
import json
import math
import os
import re
import shutil
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from _media import CtvError, run_main  # noqa: E402

VERSION = 1
IMAGE_EXT = (".png", ".jpg", ".jpeg")
MIN_BAR = 6                     # 进度线最短可见长度 px（开头几帧也要成立）
MAX_CHARS = 16                  # 主/副句各 ≤16 字（含标点）
MIN_TITLE, MIN_SUB = 56, 36     # form-lock.md：主字幕 ≥56px、副字幕 ≥36px
TEXT_PAD = 4                    # 推近安全区：露出的字行离字幕带上沿至少留 4px
RESAMPLE = Image.Resampling.LANCZOS

# 中文字体：沿用技能里 refscan.py / refcards.py / doctor.py 的候选表查法（Pillow 自带 truetype，不引新依赖）。
FONT_CANDIDATES = [
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
]
_PINGFANG_ASSETS = "/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang*.ttc"

DEFAULTS = {
    "stage": {"size": [1920, 1080], "border": 12, "radius": 16, "bg": "#0B0B0D"},
    "band": {"top": 958, "bg": "#0B0B0D", "rule": "#1E2025"},
    "progress": {"x0": 48, "x1": 1872, "y": 1060, "h": 4, "color": "#4176E6", "track": "#282A30"},
    "title": "", "sub": "",
    "title_size": 58, "sub_size": 38,
    "title_color": "#F7F2E7", "sub_color": "#BEB6A8",
    "text_x": 64, "text_gap": 26, "text_max_right": 1240,
    "fps": 24,
}
STYLE_KEYS = ("stage", "band", "progress", "title", "sub", "title_size", "sub_size", "title_color",
              "sub_color", "text_x", "text_gap", "text_max_right", "fps")
EASES = ("smooth", "linear", "in", "out")


# ================================================================ 小工具：颜色 / 数字
def _hex_color(v, what: str) -> tuple[int, int, int]:
    if isinstance(v, (list, tuple)) and len(v) == 3:
        try:
            c = tuple(int(x) for x in v)
        except (TypeError, ValueError):
            raise CtvError(f"{what} 要写成 \"#RRGGBB\" 或 [r,g,b]，收到 {v!r}。")
        if all(0 <= x <= 255 for x in c):
            return c  # type: ignore[return-value]
        raise CtvError(f"{what} 的 RGB 每个通道要在 0–255，收到 {v!r}。")
    if isinstance(v, str):
        s = v.strip().lstrip("#")
        if re.fullmatch(r"[0-9a-fA-F]{3}", s):
            s = "".join(ch * 2 for ch in s)
        if re.fullmatch(r"[0-9a-fA-F]{6}", s):
            return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)
    raise CtvError(f"{what} 要写成 \"#RRGGBB\"（如 \"#0B0B0D\"）或 [r,g,b]，收到 {v!r}。")


def _int(v, what: str, lo: int | None = None, hi: int | None = None) -> int:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or int(v) != v:
        raise CtvError(f"{what} 要是整数，收到 {v!r}。")
    n = int(v)
    if (lo is not None and n < lo) or (hi is not None and n > hi):
        rng = f"{lo}–{hi}" if hi is not None else f"≥{lo}"
        raise CtvError(f"{what} 要在 {rng} 之间，收到 {n}。")
    return n


def _num(v, what: str) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)):
        raise CtvError(f"{what} 要是数字，收到 {v!r}。")
    return float(v)


def _dict(v, what: str) -> dict:
    if not isinstance(v, dict):
        raise CtvError(f"{what} 要是 JSON 对象，收到 {type(v).__name__}。")
    return v


def _hex(c) -> str:
    return "#%02X%02X%02X" % tuple(int(x) for x in c)


def _deep_merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k].update(v)
        else:
            out[k] = v
    return out


# ================================================================ 描述 → 形式参数
def resolve_style(raw: dict) -> dict:
    """把描述（或 uiframe.json 里的 style）解析成画/查用的全数字常量；硬错直接抛 CtvError。"""
    raw = _dict(raw, "描述")
    merged = _deep_merge(DEFAULTS, {k: raw[k] for k in STYLE_KEYS if k in raw})
    st, bd, pg = merged["stage"], merged["band"], merged["progress"]
    size = st.get("size")
    if not (isinstance(size, (list, tuple)) and len(size) == 2):
        raise CtvError(f"stage.size 要写成 [宽, 高]（默认 [1920,1080]），收到 {size!r}。")
    W = _int(size[0], "stage.size[0]", 320, 7680)
    H = _int(size[1], "stage.size[1]", 180, 4320)
    if W % 2 or H % 2:
        raise CtvError(f"stage.size 宽高要是偶数，收到 [{W},{H}]。")
    border = _int(st.get("border", 12), "stage.border", 0, min(W, H) // 4)
    radius = _int(st.get("radius", 16), "stage.radius", 0, min(W, H) // 2)
    bg = _hex_color(st.get("bg", "#0B0B0D"), "stage.bg")
    if border + radius > min(W, H) // 2:
        raise CtvError(f"stage.border({border}) + stage.radius({radius}) 超过了画面短边的一半，台子放不下。")

    top = _int(bd.get("top", 958), "band.top", H // 2, H - 48)
    band_bg = _hex_color(bd.get("bg", "#0B0B0D"), "band.bg")
    rule = _hex_color(bd.get("rule", "#1E2025"), "band.rule")

    x0 = _int(pg.get("x0", 48), "progress.x0", 0, W - 20)
    x1 = _int(pg.get("x1", 1872), "progress.x1", 20, W)
    py = _int(pg.get("y", 1060), "progress.y", 0, H)
    ph = _int(pg.get("h", 4), "progress.h", 1, 24)
    if not (x1 - x0 >= 100):
        raise CtvError(f"progress.x0..x1 太短（{x0}–{x1}），进度线至少要 100px 宽。")
    if x0 < border + 2 or x1 > W - border - 2:
        raise CtvError(f"progress.x0..x1（{x0}–{x1}）超出外框内沿（{border + 2}–{W - border - 2}）。")
    if py - ph // 2 < top + 24 or py + (ph - ph // 2) > H - border - 1:
        raise CtvError(f"progress.y={py}（高 {ph}）要么压到字带上，要么超出外框下沿（H-border={H - border}）。")
    pcolor = _hex_color(pg.get("color", "#4176E6"), "progress.color")
    track = _hex_color(pg.get("track", "#282A30"), "progress.track")

    title = merged.get("title") or ""
    sub = merged.get("sub") or ""
    if not isinstance(title, str) or not isinstance(sub, str):
        raise CtvError("title / sub 要是字符串（可省略或空串）。")
    for key, text in (("title", title), ("sub", sub)):
        if "\n" in text or "\r" in text:
            raise CtvError(f"{key} 只能一行（不能换行）；一句话放不下就拆到下一镜。")
        if len(text) > MAX_CHARS:
            raise CtvError(f"{key}「{text}」{len(text)} 字，超过 {MAX_CHARS} 字上限（含标点，form-lock.md / FORM-ui.md）。"
                           f"缩短到 {MAX_CHARS} 字以内，或把这句拆到下一镜。")
    ts = _int(merged.get("title_size", 58), "title_size", 8, 200)
    ss = _int(merged.get("sub_size", 38), "sub_size", 8, 200)
    if title and ts < MIN_TITLE:
        raise CtvError(f"title_size {ts} < {MIN_TITLE}px：主字幕下限 {MIN_TITLE}px（form-lock.md / FORM-ui.md），"
                       f"别为了塞进字带调小字号；改短文字或抬 band.top。")
    if sub and ss < MIN_SUB:
        raise CtvError(f"sub_size {ss} < {MIN_SUB}px：副字幕下限 {MIN_SUB}px（form-lock.md / FORM-ui.md）。")
    tcolor = _hex_color(merged.get("title_color", "#F7F2E7"), "title_color")
    scolor = _hex_color(merged.get("sub_color", "#BEB6A8"), "sub_color")
    text_x = _int(merged.get("text_x", 64), "text_x", border + 1, W - 100)
    gap = _int(merged.get("text_gap", 26), "text_gap", 0, 200)
    max_right = _int(merged.get("text_max_right", 1240), "text_max_right", text_x + 100, W - border - 4)
    fps = _num(merged.get("fps", 24), "fps")
    if fps <= 0:
        raise CtvError(f"fps 要 > 0，收到 {fps}。")
    if W != 1920 or H != 1080:
        # 允许别的台子尺寸，但提醒成品规格（form-lock 默认 1920×1080）。
        pass
    return {
        "size": [W, H], "border": border, "radius": radius, "bg": bg,
        "band_top": top, "band_bg": band_bg, "rule": rule,
        "progress": {"x0": x0, "x1": x1, "y": py, "h": ph, "color": pcolor, "track": track},
        "title": title, "sub": sub, "title_size": ts, "sub_size": ss,
        "title_color": tcolor, "sub_color": scolor,
        "text_x": text_x, "text_gap": gap, "text_max_right": max_right, "fps": fps,
    }


def style_to_raw(style: dict) -> dict:
    """把 resolve_style 的结果转回可原样再喂给 resolve_style 的 dict（写进 uiframe.json）。"""
    return {
        "stage": {"size": list(style["size"]), "border": style["border"], "radius": style["radius"],
                  "bg": _hex(style["bg"])},
        "band": {"top": style["band_top"], "bg": _hex(style["band_bg"]), "rule": _hex(style["rule"])},
        "progress": {**{k: style["progress"][k] for k in ("x0", "x1", "y", "h")},
                     "color": _hex(style["progress"]["color"]), "track": _hex(style["progress"]["track"])},
        "title": style["title"], "sub": style["sub"], "title_size": style["title_size"],
        "sub_size": style["sub_size"], "title_color": _hex(style["title_color"]),
        "sub_color": _hex(style["sub_color"]), "text_x": style["text_x"], "text_gap": style["text_gap"],
        "text_max_right": style["text_max_right"], "fps": style["fps"],
    }


def resolve_shot(raw: dict, nframes: int, style: dict) -> tuple[dict, list[str]]:
    """shot {start,end,total} → 校验并给出阅读时长警告。不给 = 整段就是全片。"""
    shot = raw.get("shot")
    if shot is None:
        out = {"start": 0, "end": nframes, "total": nframes}
    else:
        shot = _dict(shot, "shot")
        for k in ("start", "end", "total"):
            if k not in shot:
                raise CtvError(f"shot 缺 {k}：写成 {{\"start\": 这一镜在全片的起始帧, \"end\": 结束帧（不含）, \"total\": 全片总帧数}}。")
        out = {k: _int(shot[k], f"shot.{k}", 0) for k in ("start", "end", "total")}
        if out["start"] >= out["end"]:
            raise CtvError(f"shot.start({out['start']}) 要小于 shot.end({out['end']})。")
        if out["end"] > out["total"]:
            raise CtvError(f"shot.end({out['end']}) 不能大于全片总帧数 shot.total({out['total']})。")
        if out["end"] - out["start"] != nframes:
            raise CtvError(f"shot.end−shot.start = {out['end'] - out['start']}，但源帧目录有 {nframes} 帧（这一镜的帧数）。"
                           f"源帧目录要正好是这一镜的全部帧（多出来/缺少的帧先切掉），两边要相等。")
    return out, _reading_errors(nframes, style)


def _reading_errors(nframes: int, style: dict) -> list[str]:
    warnings = []
    dur = nframes / style["fps"]
    for key, label in (("title", "主句"), ("sub", "副句")):
        text = style[key]
        if not text:
            continue
        need = 0.5 + len(text) / 5.0
        if dur < need:
            warnings.append(f"阅读时长：{label}「{text}」{len(text)} 字要停留 ≥{need:.2f}s（0.5 + 字数÷5），"
                            f"这一镜只有 {dur:.2f}s（{nframes} 帧 ÷ {style['fps']:g}fps）；加长这一镜、改短文字或拆到下一镜。")
    return warnings


# ================================================================ 中文字体查找
def _font_candidates(font: str = "") -> list[str]:
    if font:
        p = Path(font).expanduser()
        if not p.is_file():
            raise CtvError(f"--font 指的文件不存在：{p}。")
        return [str(p)]
    cands = [c for c in FONT_CANDIDATES if Path(c).is_file()]
    cands += sorted(glob.glob(_PINGFANG_ASSETS))
    seen, out = set(), []
    for c in cands:
        if c not in seen:
            seen.add(c)
            out.append(c)
    return out


def _faces(path: str):
    """一个 .ttc 里能加载的 face：[(index, family, style)]；.ttf/.otf 也返回一条。"""
    out = []
    for idx in range(0, 16):
        try:
            f = ImageFont.truetype(path, 32, index=idx)
        except Exception:
            if idx == 0:
                return []
            break
        try:
            fam, sty = f.getname()
        except Exception:
            fam, sty = "", ""
        out.append((idx, fam or "", sty or ""))
    return out


def _pick_face(faces, bold: bool):
    def is_hidden(fam):
        return fam.startswith(".") or "interface" in fam.lower()

    def score(item):
        idx, fam, sty = item
        s = sty.lower()
        if bold:
            hit = any(t in s for t in ("w6", "w7", "w8", "bold", "semibold", "semi-bold", "heavy", "black"))
            mid = "medium" in s
        else:
            hit = any(t in s for t in ("w3", "w2", "regular", "normal", "light", "book"))
            mid = "medium" in s
        return (0 if hit else (1 if mid else 2), 1 if is_hidden(fam) else 0, idx)

    return sorted(faces, key=score)[0]


def find_fonts(font: str = "") -> dict:
    """找一套能写中文的字体：返回 {"path", "title_index", "sub_index", "title_name", "sub_name"}。
    候选表和查法跟技能里 refscan.py / refcards.py 一样（Pillow truetype + 候选路径）；找不到就报错告诉怎么装。"""
    tried = []
    for path in _font_candidates(font):
        faces = _faces(path)
        if not faces:
            tried.append(f"{path}（读不了）")
            continue
        try:
            probe_face = ImageFont.truetype(path, 32, index=faces[0][0])
            if probe_face.getbbox("中") is None:
                tried.append(f"{path}（没有中文字形）")
                continue
        except Exception as e:  # pragma: no cover - 依赖具体字体
            tried.append(f"{path}（{e}）")
            continue
        tf = _pick_face(faces, bold=True)
        sf = _pick_face(faces, bold=False)
        return {"path": path, "title_index": tf[0], "sub_index": sf[0],
                "title_name": f"{tf[1]} {tf[2]}".strip(), "sub_name": f"{sf[1]} {sf[2]}".strip()}
    raise CtvError("找不到能写中文的字体（试过：" + ("；".join(tried) if tried else "无候选") + "）。"
                   "macOS 自带 Hiragino Sans GB；Linux 装 fonts-noto-cjk；或用 --font 指定 .ttc/.ttf/.otf。")


_FONT_TLS = threading.local()


def _load_font(spec: dict, which: str, size: int):
    """线程内缓存字体（ThreadPool 里各自加载；Pillow FreeTypeFont 不跨线程共享）。"""
    key = (spec["path"], spec[f"{which}_index"], size)
    cache = getattr(_FONT_TLS, "cache", None)
    if cache is None:
        cache = _FONT_TLS.cache = {}
    if key not in cache:
        cache[key] = ImageFont.truetype(spec["path"], size, index=spec[f"{which}_index"])
    return cache[key]


# ================================================================ 字幕版式
def layout_text(style: dict, fonts: dict) -> dict:
    """主句大、副句小，同基线一行，左对齐 text_x；算 ink 框并校安全框/字带。"""
    title, sub = style["title"], style["sub"]
    W, H = style["size"]
    band_top, prog = style["band_top"], style["progress"]
    zone_top = band_top + 2
    zone_bot = prog["y"] - prog["h"] // 2 - 2
    out = {"title_rect": None, "sub_rect": None, "text_box": None, "texts": [], "draw": [],
           "baseline": None}
    if not title and not sub:
        return out
    tf = _load_font(fonts, "title", style["title_size"])
    sf = _load_font(fonts, "sub", style["sub_size"])
    tb = tf.getbbox(title, anchor="ls") if title else None
    sb = sf.getbbox(sub, anchor="ls") if sub else None
    boxes = [b for b in (tb, sb) if b is not None]
    union_t = min(b[1] for b in boxes)
    union_b = max(b[3] for b in boxes)
    baseline = int(round((zone_top + zone_bot) / 2 - (union_t + union_b) / 2))
    x = style["text_x"]
    rects = []
    if title and tb is not None:
        tr = [x, baseline + tb[1], x + (tb[2] - tb[0]), baseline + tb[3]]
        out["title_rect"] = tr
        out["draw"].append({"text": title, "x": x - tb[0], "y": baseline, "which": "title", "size": style["title_size"]})
        rects.append(tr)
        x += int(round(tf.getlength(title))) + style["text_gap"]
    if sub and sb is not None:
        sr = [x, baseline + sb[1], x + (sb[2] - sb[0]), baseline + sb[3]]
        out["sub_rect"] = sr
        out["draw"].append({"text": sub, "x": x - sb[0], "y": baseline, "which": "sub", "size": style["sub_size"]})
        rects.append(sr)
    box = [min(r[0] for r in rects), min(r[1] for r in rects), max(r[2] for r in rects), max(r[3] for r in rects)]
    out["text_box"] = box
    out["baseline"] = baseline
    if box[2] > style["text_max_right"]:
        over = box[2] - style["text_max_right"]
        raise CtvError(f"主句+副句同行放不下：文字右沿到 x={box[2]}，超安全框 x≤{style['text_max_right']} {over}px。"
                       f"改短（主/副句各 ≤{MAX_CHARS} 字）、拆到下一镜，或确认过形式锁后把 text_max_right 调大（并改 FORM.md）。")
    if box[1] < band_top + 1:
        raise CtvError(f"主/副句太高：文字上沿 y={box[1]} 越过字带上沿 {band_top}；调小字号（下限 {MIN_TITLE}/{MIN_SUB}）或把 band.top 上移。")
    if box[3] > prog["y"] - prog["h"] // 2 - 1:
        raise CtvError(f"主/副句太高：文字下沿 y={box[3]} 压到进度线（y={prog['y']}）；调小字号（下限 {MIN_TITLE}/{MIN_SUB}）或把 band.top 上移。")
    for r in rects:
        out["texts"].append({"text": title if r is out["title_rect"] else sub,
                             "box": [round(r[0] / W, 4), round(r[1] / H, 4),
                                     round((r[2] - r[0]) / W, 4), round((r[3] - r[1]) / H, 4)]})
    return out


# ================================================================ 推近关键帧
def _ease(t: float, mode: str) -> float:
    t = min(max(float(t), 0.0), 1.0)
    if mode == "linear":
        return t
    if mode == "in":
        return t * t
    if mode == "out":
        return 1.0 - (1.0 - t) * (1.0 - t)
    return t * t * (3.0 - 2.0 * t)          # smooth：缓入缓出


def resolve_zoom(raw: dict, nframes: int, sw: int, sh: int, style: dict) -> tuple[list[dict], list[str]]:
    """把 zoom 关键帧归一成 [{at, cx, cy, scale, ease}]（源帧像素坐标；scale=1 是全幅 cover 取景）。
    不给 zoom = 全幅不动。"""
    W, H = style["size"]
    cover = max(W / sw, H / sh)
    base_cw, base_ch = W / cover, H / cover
    warnings: list[str] = []
    ease0 = raw.get("ease", "smooth")
    if ease0 not in EASES:
        raise CtvError(f"ease 只能是 {'/'.join(EASES)}，收到 {ease0!r}。")
    zs = raw.get("zoom")
    full = {"at": 0, "cx": sw / 2.0, "cy": sh / 2.0, "scale": 1.0, "ease": ease0}
    if zs is None:
        return [full], warnings
    if not isinstance(zs, list):
        raise CtvError("zoom 要是关键帧列表：[{at, box} 或 {at, center:[cx,cy], scale}, ...]。")
    if len(zs) == 0:
        return [full], warnings
    keys, prev_at = [], None
    for j, k in enumerate(zs):
        where = f"zoom[{j}]"
        k = _dict(k, where)
        if "at" not in k:
            raise CtvError(f"{where} 缺 at（本镜第几帧，0..{nframes - 1}）。")
        at = _int(k["at"], f"{where}.at", 0, nframes - 1)
        if prev_at is not None and at <= prev_at:
            raise CtvError(f"{where}.at={at} 要大于前一关键帧 at={prev_at}（按时间从早到晚写，帧号是 0..{nframes - 1}）。")
        prev_at = at
        e = k.get("ease", ease0)
        if e not in EASES:
            raise CtvError(f"{where}.ease 只能是 {'/'.join(EASES)}，收到 {e!r}。")
        has_box, has_cs = "box" in k, ("center" in k or "scale" in k)
        if has_box and has_cs:
            raise CtvError(f"{where} 只能写 box 或 center+scale 其中一种，不能都写。")
        if has_box:
            box = k["box"]
            if not (isinstance(box, (list, tuple)) and len(box) == 4):
                raise CtvError(f"{where}.box 要写成 [x0,y0,x1,y1]（源帧像素坐标），收到 {box!r}。")
            bx = [_num(v, f"{where}.box[{n}]") for n, v in enumerate(box)]
            if bx[2] - bx[0] < 16 or bx[3] - bx[1] < 16:
                raise CtvError(f"{where}.box {bx} 太小（宽高都要 ≥16 源像素）。")
            if bx[0] < -0.5 or bx[1] < -0.5 or bx[2] > sw + 0.5 or bx[3] > sh + 0.5:
                raise CtvError(f"{where}.box {bx} 超出源帧 {sw}×{sh}；取景框要在源帧里面。")
            bw, bh = bx[2] - bx[0], bx[3] - bx[1]
            cx, cy = (bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2
            want_cw = max(bw, bh * W / H)          # 以 box 中心取能包住 box 的最小 stage 宽高比窗口
            scale = base_cw / want_cw
            if abs((bw / bh) - (W / H)) / (W / H) > 0.02:
                warnings.append(f"{where}.box 宽高比 {bw / bh:.3f} 不是台子比例 {W / H:.3f}；已按 box 中心取能包住它的最小同比例取景（实际裁 {want_cw:.0f}×{want_cw * H / W:.0f}）。")
            if scale < 1.0:
                warnings.append(f"{where}.box 比全幅还大；已按全幅 1.0 算（取景 {base_cw:.0f}×{base_ch:.0f}）。")
                scale = 1.0
        elif has_cs:
            if "center" not in k or "scale" not in k:
                raise CtvError(f"{where} 写 center+scale 要两个都有：{{\"at\": …, \"center\": [cx, cy], \"scale\": 1.22}}。")
            c = k["center"]
            if not (isinstance(c, (list, tuple)) and len(c) == 2):
                raise CtvError(f"{where}.center 要写成 [cx, cy]（源帧像素坐标），收到 {c!r}。")
            cx, cy = _num(c[0], f"{where}.center[0]"), _num(c[1], f"{where}.center[1]")
            scale = _num(k["scale"], f"{where}.scale")
            if scale < 1.0:
                raise CtvError(f"{where}.scale={scale:g} < 1：scale=1.0 已经是全幅，只能 ≥1（推近）；要推回全幅写 1.0。")
            if scale > 8.0:
                raise CtvError(f"{where}.scale={scale:g} 太大（>8 倍，源帧会糊成块）；取景请 ≤8。")
            cw, ch = base_cw / scale, base_ch / scale
            if cx < cw / 2 or cx > sw - cw / 2 or cy < ch / 2 or cy > sh - ch / 2:
                ncx = min(max(cx, cw / 2), sw - cw / 2)
                ncy = min(max(cy, ch / 2), sh - ch / 2)
                warnings.append(f"{where} 的 center=({cx:.0f},{cy:.0f}) scale={scale:g} 取景超出源帧 {sw}×{sh}；已贴边夹到 center=({ncx:.0f},{ncy:.0f})。")
                cx, cy = ncx, ncy
        else:
            raise CtvError(f"{where} 缺取景：写 box:[x0,y0,x1,y1] 或 center:[cx,cy]+scale。")
        keys.append({"at": at, "cx": float(cx), "cy": float(cy), "scale": float(scale), "ease": e})
    if keys[0]["at"] != 0:
        warnings.append(f"zoom 第一个关键帧在 at={keys[0]['at']}，前面 0..{keys[0]['at']} 帧沿用它的取景。")
    if len(keys) > 1 and keys[-1]["at"] != nframes - 1:
        warnings.append(f"zoom 最后关键帧在 at={keys[-1]['at']}，后面到第 {nframes - 1} 帧沿用它的取景（想让尾帧到位就把最后 at 写成 {nframes - 1}）。")
    return keys, warnings


def zoom_at(keys: list[dict], i: int) -> tuple[float, float, float]:
    """第 i 帧的 (cx, cy, scale)；相邻关键帧之间按后一个 key 的 ease 缓动（默认 smooth 缓入缓出）。"""
    if i <= keys[0]["at"]:
        k = keys[0]
        return k["cx"], k["cy"], k["scale"]
    for a, b in zip(keys, keys[1:]):
        if a["at"] <= i <= b["at"]:
            t = (i - a["at"]) / max(1, b["at"] - a["at"])
            e = _ease(t, b.get("ease", "smooth"))
            cx = a["cx"] + (b["cx"] - a["cx"]) * e
            cy = a["cy"] + (b["cy"] - a["cy"]) * e
            sc = math.exp(math.log(a["scale"]) * (1 - e) + math.log(b["scale"]) * e)
            return cx, cy, sc
    k = keys[-1]
    return k["cx"], k["cy"], k["scale"]


def crop_at(keys: list[dict], i: int, sw: int, sh: int, style: dict) -> tuple[float, float, float, float]:
    """第 i 帧在源帧上取的窗口 (x0,y0,x1,y1)（浮点；保证在源帧内）。"""
    W, H = style["size"]
    cover = max(W / sw, H / sh)
    base_cw, base_ch = W / cover, H / cover
    cx, cy, s = zoom_at(keys, i)
    cw, ch = base_cw / s, base_ch / s
    x0 = min(max(cx - cw / 2, 0.0), sw - cw)
    y0 = min(max(cy - ch / 2, 0.0), sh - ch)
    return x0, y0, x0 + cw, y0 + ch


# ================================================================ 渲染
def _progress_len(style: dict, shot: dict, i: int) -> int:
    p = style["progress"]
    width = p["x1"] - p["x0"]
    frac = (shot["start"] + i + 1) / shot["total"]
    frac = min(max(frac, 0.0), 1.0)
    return max(1, min(width, max(MIN_BAR, int(width * frac + 0.5))))


def _stage_mask(style: dict) -> Image.Image:
    W, H = style["size"]
    b, r = style["border"], style["radius"]
    mask = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(mask)
    if r > 0:
        d.rounded_rectangle([b, b, W - 1 - b, H - 1 - b], radius=r, fill=255)
    else:
        d.rectangle([b, b, W - 1 - b, H - 1 - b], fill=255)
    return mask


def _view(src_path: Path, crop: tuple[float, float, float, float], sw: int, sh: int, W: int, H: int) -> Image.Image:
    im = Image.open(src_path).convert("RGB")
    x0, y0, x1, y1 = crop
    if im.size != (W, H) or not (abs(x0) < 1e-6 and abs(y0) < 1e-6 and abs(x1 - sw) < 1e-6 and abs(y1 - sh) < 1e-6):
        return im.resize((W, H), RESAMPLE, box=(x0, y0, x1, y1))
    return im.copy()


def _stroke_rows(gray: np.ndarray, band_top: int, W: int, border: int) -> tuple[np.ndarray, int, int]:
    """字幕带上沿上下各 40 行的「像一行字」判定：局部对比强、每行 ≥5 段笔划、墨量 ≥12（按 1920 宽）。"""
    hp = np.abs(gray - cv.GaussianBlur(gray, (0, 0), 4.0))
    stroke = hp > 32
    win = max(20, int(round(40 * W / 1920)))
    y_lo = max(border, band_top - win)
    y_hi = min(gray.shape[0] - border, band_top + win + 1)
    x_lo, x_hi = border + 6, W - border - 6
    ink_min = max(6, int(round(12 * W / 1920)))
    flags = np.zeros(gray.shape[0], bool)
    for y in range(y_lo, y_hi):
        xs = np.flatnonzero(stroke[y, x_lo:x_hi])
        if len(xs) < ink_min:
            continue
        runs = int(np.count_nonzero(np.diff(xs) > 2)) + 1
        if runs >= 5:
            flags[y] = True
    return flags, y_lo, y_hi


def detect_cut(view: Image.Image, style: dict) -> dict | None:
    """字幕带上沿是不是把一行界面文字/胶片格拦腰切了：上沿上下几行都有成行的笔划就报。
    返回 {top, bottom, x0, x1}（都是成片 1920×1080 的像素坐标）或 None。不是 OCR，是版式安全区启发式。"""
    W, H = style["size"]
    bt = style["band_top"]
    b = style["border"]
    gray = np.asarray(view.convert("L"), dtype=np.float32)
    flags, y_lo, y_hi = _stroke_rows(gray, bt, W, b)
    up = [y for y in range(max(y_lo, bt - 5), bt) if flags[y]]
    dn = [y for y in range(bt, min(y_hi, bt + 6)) if flags[y]]
    if not up or len(dn) < 2:
        return None
    top = up[-1]
    while top - 1 >= y_lo and flags[top - 1]:
        top -= 1
    bottom = dn[-1]
    while bottom + 1 < y_hi and flags[bottom + 1]:
        bottom += 1
    # 横向上这条被切的「行」占多宽（给提示用）：在 top..bottom 里找有笔划的 x 范围
    hp = np.abs(gray - cv.GaussianBlur(gray, (0, 0), 4.0)) > 32
    sub = hp[top:bottom + 1, b + 4:W - b - 4]
    xs = np.flatnonzero(sub.any(axis=0))
    return {"top": int(top), "bottom": int(bottom),
            "x0": int(xs.min() + b + 4) if len(xs) else 0,
            "x1": int(xs.max() + b + 4) if len(xs) else 0}


def _safe_warning(cuts: list[tuple[int, dict]], style: dict, shot: dict, keys: list[dict],
                  sw: int, sh: int, zoomed: bool) -> list[str]:
    """把逐帧切字结果合并成连续段，给「中心放低/抬高多少源像素」和「scale 降多少」的建议。"""
    if not cuts:
        return []
    W, H = style["size"]
    bt = style["band_top"]
    cover = max(W / sw, H / sh)
    groups: list[list[tuple[int, dict]]] = []
    for i, c in cuts:
        if groups and i == groups[-1][-1][0] + 1:
            groups[-1].append((i, c))
        else:
            groups.append([(i, c)])
    out = []
    head = "字幕带上沿（y=%d）疑似把一行界面文字/胶片格拦腰切到" % bt
    for g in groups[:8]:
        i, c = max(g, key=lambda t: (t[1]["bottom"] - t[1]["top"], t[1]["bottom"]))
        _, _, s = zoom_at(keys, i)
        px_per_src = cover * s                    # 1 源像素 → 多少成片像素
        cy = zoom_at(keys, i)[1]
        down = int(math.ceil((c["bottom"] + TEXT_PAD - bt) / px_per_src - 1e-9))
        up = int(math.ceil((bt + TEXT_PAD - c["top"]) / px_per_src - 1e-9))
        rng = f"第 {g[0][0]} 帧" if len(g) == 1 else f"第 {g[0][0]}–{g[-1][0]} 帧"
        line = (f"{rng}：{head}（y≈{c['top']}–{c['bottom']}，x≈{c['x0']}–{c['x1']}）。"
                f"把取景中心放低 {down} 源像素（cy {cy:.0f} → {cy + down:.0f}；用 box 写就把 y0/y1 同加 {down}）可整行露出；"
                f"或抬高 {up} 源像素（cy {cy:.0f} → {max(0.0, cy - up):.0f}）让它整行藏到字幕带后")
        # 能不能靠把 scale 降下来解决（保持中心不动）：band 上沿在源帧上的 y 往后走 → 整行露出来
        sx = cy + ((c["bottom"] + TEXT_PAD) - H / 2) / px_per_src
        denom = (sx - cy) * cover
        if denom > 1e-6 and (bt - H / 2) > 0:
            smax = math.floor(((bt - H / 2) / denom) * 100) / 100
            if 1.0 <= smax < s - 0.005:
                line += f"；或把 scale 从 {s:.2f} 降到 ≤ {smax:.2f}"
        line += "。"
        out.append(line)
    if len(groups) > 8:
        out.append(f"……另有 {len(groups) - 8} 段被切（详见 --json / uiframe.json）。")
    if out and not zoomed:
        out.append("（没有写 zoom；这是全幅取景下字带自己切到的，可改 band.top 或换取景。）")
    return out


def _render_one(i: int, src_path: Path, style: dict, shot: dict, keys: list[dict], fonts: dict,
                layout: dict, mask: Image.Image, sw: int, sh: int, out_path: Path) -> dict | None:
    W, H = style["size"]
    crop = crop_at(keys, i, sw, sh, style)
    view = _view(src_path, crop, sw, sh, W, H)
    cut = detect_cut(view, style)
    im = view.copy()
    d = ImageDraw.Draw(im)
    bt, b = style["band_top"], style["border"]
    d.rectangle([0, bt, W - 1, H - 1], fill=style["band_bg"])
    d.rectangle([0, bt, W - 1, bt], fill=style["rule"])
    for item in layout["draw"]:
        if item["which"] == "title":
            f = _load_font(fonts, "title", style["title_size"])
            fill = style["title_color"]
        else:
            f = _load_font(fonts, "sub", style["sub_size"])
            fill = style["sub_color"]
        d.text((item["x"], item["y"]), item["text"], font=f, fill=fill, anchor="ls")
    p = style["progress"]
    y0 = p["y"] - p["h"] // 2
    length = _progress_len(style, shot, i)
    d.rectangle([p["x0"], y0, p["x1"] - 1, y0 + p["h"] - 1], fill=p["track"])
    d.rectangle([p["x0"], y0, p["x0"] + length - 1, y0 + p["h"] - 1], fill=p["color"])
    out = Image.new("RGB", (W, H), style["bg"])
    out.paste(im, (0, 0), mask)
    out.save(out_path, format="PNG", compress_level=1)
    if cut is not None:
        return {"i": i, **cut}
    return None


# ================================================================ --check 版式检查
def _fail(fails: list, frame: int, check: str, msg: str):
    fails.append({"frame": int(frame), "check": check, "detail": msg})


def _close(a, target, tol: float) -> bool:
    return bool(np.abs(np.asarray(a, np.float32) - np.asarray(target, np.float32)).max() <= tol)


def _check_frame(rgb: np.ndarray, style: dict, shot: dict | None, i: int,
                 prev_len: int | None, exp_text_box: list | None, progress_state: dict) -> list[dict]:
    """单帧检查（rgb float32 H×W×3）。返回 failures 列表（frame/check/detail）。"""
    fails: list[dict] = []
    W, H = style["size"]
    if rgb.shape[:2] != (H, W) or rgb.ndim != 3 or rgb.shape[2] < 3:
        _fail(fails, i, "size", f"尺寸 {rgb.shape[:2]} 不是 {W}×{H}")
        return fails
    b, r = style["border"], style["radius"]
    bg = np.asarray(style["bg"], np.float32)
    bt = style["band_top"]
    bbg = np.asarray(style["band_bg"], np.float32)
    rule = np.asarray(style["rule"], np.float32)
    p = style["progress"]
    pcol = np.asarray(p["color"], np.float32)
    track = np.asarray(p["track"], np.float32)

    # 1) 外框四边（外框色，容差 ±10）
    if b >= 4:
        o, e = max(0, b // 4), max(2, b - 2)
        zones = {
            "上边": rgb[o:e, r + 12:W - r - 12],
            "左边": rgb[r + 12:bt - 20, o:e],
            "右边": rgb[r + 12:bt - 20, W - e:W - o],
            "下边": rgb[H - e:H - o, r + 12:W - r - 12],
        }
        for name, zone in zones.items():
            if zone.size == 0:
                continue
            m = zone.reshape(-1, 3).mean(axis=0)
            if not _close(m, bg, 10.0):
                _fail(fails, i, "border", f"外框{name}不是台子底色 #%02X%02X%02X（均值 {tuple(int(x) for x in m)}，容差 ±10）" % tuple(int(x) for x in bg))

    # 2) 圆角：外点真取在台子外（不是 y=H−44 那种落在内容区的点）；另取靠里的切点验证圆角确实切掉
    if b >= 2:
        pts = [(b // 2, b // 2), (W - 1 - b // 2, b // 2), (b // 2, H - 1 - b // 2), (W - 1 - b // 2, H - 1 - b // 2)]
        bad = [(x, y) for x, y in pts if not _close(rgb[y, x], bg, 12.0)]
        if bad:
            _fail(fails, i, "corner", f"圆角外点（台子外）不是台子底色：{bad[:2]} 取到 {tuple(int(v) for v in rgb[bad[0][1], bad[0][0]])}")
    if r >= 4 and b >= 1:
        pts2 = [(b + 1, b + 1), (W - 1 - b - 1, b + 1), (b + 1, H - 1 - b - 1), (W - 1 - b - 1, H - 1 - b - 1)]
        bad = [(x, y) for x, y in pts2 if not _close(rgb[y, x], bg, 12.0)]
        if bad:
            _fail(fails, i, "corner", f"圆角内侧切点 {bad[:2]} 还是内容色（圆角没切掉/外点取到了内容区）："
                                       f"取到 {tuple(int(v) for v in rgb[bad[0][1], bad[0][0]])}")

    # 3) 字带位置：靠字带上沿那条 1px rule 定位（y=958），再查带内底色和底边
    xs_rule = slice(b + r + 2, W - b - r - 2)
    cand = []
    for y in range(max(0, bt - 2), min(H, bt + 3)):
        row = rgb[y, xs_rule]
        frac = float((np.abs(row - rule).max(axis=1) <= 14.0).mean()) if row.size else 0.0
        if frac >= 0.80:
            cand.append((y, frac))
    if not cand:
        _fail(fails, i, "band", f"找不到字带上沿线（y≈{bt}，颜色 #%02X%02X%02X）；字带位置不对或被内容盖住" % tuple(int(x) for x in rule))
    else:
        my = cand[0][0]
        if abs(my - bt) > 2:
            _fail(fails, i, "band", f"字带上沿量到 y={my}，应在 {bt}±2")
    zones = []
    if style["text_x"] - (b + 2) >= 8:
        zones.append(("字带左侧", rgb[bt + 2:p["y"] - p["h"] // 2 - 2, b + 2:style["text_x"] - 10]))
    if style["text_max_right"] + 10 < W - b - 8:
        zones.append(("字带右侧", rgb[bt + 2:p["y"] - p["h"] // 2 - 2, style["text_max_right"] + 10:W - b - 8]))
    zones.append(("字带底部", rgb[p["y"] + p["h"] // 2:H - b, b + 8:W - b - 8]))
    for name, zone in zones:
        if zone.size == 0:
            continue
        frac = float((np.abs(zone - bbg).max(axis=2) <= 10.0).mean())
        if frac < 0.97:
            _fail(fails, i, "band", f"{name}不是字带底色 #%02X%02X%02X（只有 {frac * 100:.1f}%% 像素对得上）" % tuple(int(x) for x in bbg))

    # 4) 字幕：字带里要有亮字、落在字带内、不压进度线；有排版框就核对位置
    tz = rgb[bt + 2:p["y"] - p["h"] // 2 - 2, b + 4:W - b - 4]
    if tz.size:
        ink = np.abs(tz - bbg).max(axis=2) > 55.0
        cnt = int(ink.sum())
        has_text = bool(style["title"] or style["sub"])
        if has_text and cnt < 30:
            _fail(fails, i, "text", f"字带里找不到字幕像素（描写了 title/sub，但画面上没有字）")
        elif not has_text and cnt > 40:
            _fail(fails, i, "text", f"没有写 title/sub，但字带里有 {cnt} 个亮像素（残留字/脏东西）")
        elif cnt >= 30:
            ys, xs = np.where(ink)
            bx0, by0 = int(xs.min()) + b + 4, int(ys.min()) + bt + 2
            bx1, by1 = int(xs.max()) + b + 4, int(ys.max()) + bt + 2
            if bx0 < style["text_x"] - 6 or bx1 > style["text_max_right"] + 6:
                _fail(fails, i, "text", f"字幕横向 x={bx0}–{bx1} 出了安全框（{style['text_x']}–{style['text_max_right']}）")
            if by0 < bt + 1 or by1 > p["y"] - p["h"] // 2 - 1:
                _fail(fails, i, "text", f"字幕纵向 y={by0}–{by1} 出了字带（{bt + 1}–{p['y'] - p['h'] // 2 - 1}）")
            if exp_text_box is not None:
                names = ("x0", "y0", "x1", "y1")
                got, exp = (bx0, by0, bx1, by1), exp_text_box
                d = [abs(g - e) for g, e in zip(got, exp)]
                if max(d) > 10:
                    _fail(fails, i, "text", f"字幕框 {list(got)} 和排版算出的 {list(exp)} 差 >10px（{dict(zip(names, d))}）")

    # 5) 进度线：长度随时间走、开头也成立、y 对、左端对、实心、后面有轨道
    py, ph = p["y"], p["h"]
    ylo, yhi = max(0, py - ph // 2 - 5), min(H, py - ph // 2 + ph + 5)
    xlo, xhi = max(0, p["x0"] - 6), min(W, p["x1"] + 6)
    crop = rgb[ylo:yhi, xlo:xhi]
    blue = np.abs(crop - pcol).max(axis=2) <= 45.0
    ys, xs = np.where(blue)
    if len(xs) == 0:
        _fail(fails, i, "progress", "看不到进度线（蓝色像素 0 个）")
        progress_state["broken"] = True
    else:
        med_y = ylo + float(np.median(ys))
        min_x, max_x = xlo + int(xs.min()), xlo + int(xs.max())
        length = max_x - p["x0"] + 1
        if abs(med_y - py) > 2.0:
            _fail(fails, i, "progress", f"进度线中位 y={med_y:.1f}，应在 {py}±2")
        if abs(min_x - p["x0"]) > 3:
            _fail(fails, i, "progress", f"进度线左端 x={min_x}，应在 {p['x0']}±3")
        if length < MIN_BAR - 1:
            _fail(fails, i, "progress", f"进度线只有 {length}px（<{MIN_BAR - 1}）：开头几帧也要看得见（至少 {MIN_BAR}px）")
        # 实心：x0..x0+length−1 × 行 py−h//2..+h−1 里 ≥90% 是蓝
        box = rgb[py - ph // 2:py - ph // 2 + ph, p["x0"]:p["x0"] + length]
        solid = float((np.abs(box - pcol).max(axis=2) <= 45.0).mean()) if box.size else 0.0
        if solid < 0.90:
            _fail(fails, i, "progress", f"进度线不实心（蓝块里只有 {solid * 100:.0f}% 是进度色）")
        exp = progress_state.get("expected_len")
        if exp is not None and abs(length - exp) > 3:
            _fail(fails, i, "progress", f"进度长 {length}px，按全片进度应为 {exp}px（±3）")
        if prev_len is not None and length < prev_len - 0:
            _fail(fails, i, "progress", f"进度长 {length}px < 上一帧 {prev_len}px（要只增不减）")
        progress_state["length"] = length
        progress_state["first"] = progress_state.get("first", length)
        progress_state["last"] = length
        progress_state["count"] = progress_state.get("count", 0) + 1
        # 轨道：预计还没走到的地方应是 track 色
        if exp is not None and exp < (p["x1"] - p["x0"]) - 20:
            tx0, tx1 = p["x0"] + exp + 8, p["x1"] - 2
            strip = rgb[py - ph // 2:py - ph // 2 + ph, tx0:tx1]
            if strip.size and not _close(strip.reshape(-1, 3).mean(axis=0), track, 26.0):
                _fail(fails, i, "progress", f"进度线后面没有轨道（x={tx0}–{tx1} 应为 #%02X%02X%02X）" % tuple(int(x) for x in track))

    # 6) 内容区（外框内、字带以上）不是纯黑/纯白：平均亮度 18–190、标准差 ≥12
    content = rgb[b:bt, b:W - b]
    if content.size:
        lum = content.mean(axis=2)
        m, sd = float(lum.mean()), float(lum.std())
        if not (18.0 <= m <= 190.0 and sd >= 12.0):
            hint = "纯黑/纯白空镜" if (m < 18 or m > 190 or sd < 12) else "内容太平"
            _fail(fails, i, "content", f"内容区亮度均值 {m:.1f}、标准差 {sd:.1f}，要 18–190 且 std≥12（{hint}）")
        else:
            progress_state.setdefault("content_mean", []).append(m)
    return fails


def check_dir(out_dir: Path, style: dict, shot: dict | None, *, expected_frames: int | None = None,
              exp_text_box: list | None = None, step: int = 1) -> dict:
    """对成品帧目录做版式检查；返回 {"ok", "frames", "failures", "checked", ...}。"""
    if not out_dir.is_dir():
        raise CtvError(f"--check 指的目录不存在：{out_dir}。")
    files = sorted(p for p in out_dir.iterdir() if p.suffix.lower() in IMAGE_EXT and not p.name.startswith("."))
    if not files:
        raise CtvError(f"--check：{out_dir} 里没有 PNG/JPG 成品帧。")
    n = len(files)
    fails: list[dict] = []
    for msg in _reading_errors(n, style):
        _fail(fails, -1, 'reading', msg)
    if expected_frames is not None and n != expected_frames:
        fails.append({"frame": -1, "check": "count", "detail": f"成品帧 {n} 张，和描述/记录里的 {expected_frames} 帧对不上"})
    want = [f"{i:06d}.png" for i in range(n)]
    got = [p.name for p in files]
    if got != want:
        gaps = [w for w in want if w not in set(got)][:3]
        fails.append({"frame": -1, "check": "names", "detail": f"帧名不是 000000.png…{n - 1:06d}.png 连续编号（不对的如 {gaps or got[:3]}）"})
    step = max(1, int(step))
    idxs = list(range(0, n, step))
    if idxs[-1] != n - 1:
        idxs.append(n - 1)
    progress_state: dict = {"broken": False}
    prev_len = None
    checked = 0
    for i in idxs:
        bgr = cv.imread(str(files[i]), cv.IMREAD_COLOR)
        if bgr is None:
            _fail(fails, i, "read", f"读不了 {files[i].name}")
            continue
        rgb = bgr[:, :, ::-1].astype(np.float32)
        exp = None
        if shot is not None:
            p = style["progress"]
            frac = min(max((shot["start"] + i + 1) / shot["total"], 0.0), 1.0)
            exp = max(MIN_BAR, int((p["x1"] - p["x0"]) * frac + 0.5))
        progress_state["expected_len"] = exp
        fs = _check_frame(rgb, style, shot, i, prev_len if step == 1 else None, exp_text_box, progress_state)
        fails.extend(fs)
        if "length" in progress_state:
            prev_len = progress_state["length"]
        checked += 1
    nlen = progress_state.get("count", 0)
    # 「随时间走」：首尾一样长要判不过；但全片开头很短的镜头（期望长度都被 MIN_BAR 托底）除外。
    expect_growth = True
    if shot is not None:
        p = style["progress"]
        def _expl(i: int) -> int:
            frac = min(max((shot["start"] + i + 1) / shot["total"], 0.0), 1.0)
            return max(MIN_BAR, int((p["x1"] - p["x0"]) * frac + 0.5))
        expect_growth = _expl(n - 1) > _expl(0)
    if n > 1 and nlen >= 2 and expect_growth and progress_state.get("last", 0) <= progress_state.get("first", 0):
        fails.append({"frame": -1, "check": "progress",
                      "detail": f"进度线首尾一样长（{progress_state.get('first')}→{progress_state.get('last')}px），没有随全片进度走"})
    ok = not fails
    return {"ok": ok, "frames": n, "checked": checked, "step": step, "failures": fails,
            "progress_first": progress_state.get("first"), "progress_last": progress_state.get("last")}


def _print_check(report: dict, target: Path):
    n, ck = report["frames"], report["checked"]
    if report["ok"]:
        print(f"--check：{target} 共 {n} 帧（查 {ck} 帧）版式全过（外框/圆角/字带/字幕/进度线/内容区）")
        return
    print(f"--check：{target} 共 {n} 帧（查 {ck} 帧）—— 不过：{len(report['failures'])} 处")
    for f in report["failures"][:30]:
        fr = "全局" if f["frame"] < 0 else f"第 {f['frame']} 帧"
        print(f"  FAIL [{f['check']}] {fr}：{f['detail']}")
    if len(report["failures"]) > 30:
        print(f"  ……另有 {len(report['failures']) - 30} 处（看 --json）")


# ================================================================ 入口
def _read_json(path: Path, what: str) -> dict:
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise CtvError(f"找不到{what}：{path}。")
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了{what} {path}：{e}")
    if not isinstance(d, dict):
        raise CtvError(f"{what} {path} 顶层要是 JSON 对象。")
    return d


def _src_files(src: Path) -> list[Path]:
    if not src.is_dir():
        raise CtvError(f"源帧目录不存在：{src}。给它一个放 PNG 帧的目录（000000.png…）。")
    files = sorted(p for p in src.iterdir() if p.suffix.lower() in IMAGE_EXT and not p.name.startswith("."))
    if not files:
        raise CtvError(f"源帧目录 {src} 里没有 PNG/JPG 帧。")
    return files


def _check_only(a) -> int:
    target = Path(a.src) if a.src else None
    if target is None:
        raise CtvError("--check 要跟一个成品帧目录：uiframe.py --check out/s04 [--desc 描述.json]")
    if not target.is_dir():
        raise CtvError(f"--check 指的成品帧目录不存在：{target}。")
    dpath = Path(a.desc) if a.desc else (Path(a.desc_opt) if a.desc_opt else None)
    side = target / "uiframe.json"
    style_raw, shot, exp_n, text_box = None, None, None, None
    src_desc = None
    if dpath is not None:
        src_desc = _read_json(dpath, "描述文件")
        style_raw = src_desc
    elif side.is_file():
        side_d = _read_json(side, "uiframe.json")
        if "style" in side_d:
            style_raw = side_d["style"]
        else:
            style_raw = side_d
        shot = side_d.get("shot")
        exp_n = side_d.get("frames")
        text_box = side_d.get("text_box")
    if style_raw is None:
        style_raw = {}
    style = resolve_style(style_raw)
    files = [p for p in target.iterdir() if p.suffix.lower() in IMAGE_EXT and not p.name.startswith(".")]
    n_files = len(files)
    if src_desc is not None:
        s2, _ = resolve_shot(src_desc, n_files, style)
        shot = s2
    elif shot is not None:
        shot = {k: int(shot[k]) for k in ("start", "end", "total") if k in shot}
        if "start" not in shot:
            shot = None
    report = check_dir(target, style, shot, expected_frames=exp_n, exp_text_box=text_box, step=max(1, a.step))
    _print_check(report, target)
    if a.json:
        Path(a.json).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return 0 if report["ok"] else 1


def _owned(out: Path, n: int, force: bool) -> list[Path]:
    """只认上一版侧车登记的编号范围；混放的文件不能顺手清掉。"""
    if not out.exists():
        return []
    side = out / 'uiframe.json'
    old_n = 0
    owned = []
    if side.exists() or side.is_symlink():
        old = _read_json(side, '旧侧车') if side.is_file() and not side.is_symlink() else {}
        old_n = old.get('frames')
        if old.get('tool') != 'uiframe' or type(old_n) is not int or old_n < 1:
            raise CtvError(f'无法确认 {side} 是 uiframe 的产物；请换输出目录。')
        owned.append(side)  # 先撤下旧检查结论，回滚时最后恢复
    images = [p for p in out.iterdir() if p.suffix.lower() in IMAGE_EXT]
    if images and not owned and not force:
        raise CtvError(f'输出目录 {out} 里已有 {len(images)} 张图且不是 uiframe 的产物；换目录，或确认要覆盖加 --force。')
    for p in images:
        if not re.fullmatch(r'\d{6,}\.png', p.name, re.I):
            continue
        i = int(p.stem)
        if p.name.lower() != f'{i:06d}.png' or i >= max(old_n, n):
            continue
        if (i >= old_n and not force) or p.is_symlink() or not p.is_file() or p.suffix != '.png':
            raise CtvError(f'不能覆盖未登记的文件或目录 {p}；请换输出目录。')
        owned.append(p)
    return owned


def _publish(stage: Path, out: Path, owned: list[Path]):
    if not out.exists():
        stage.rename(out)
        return
    backup = Path(tempfile.mkdtemp(prefix='.uiframe-old-', dir=out.parent))
    moves = []
    try:
        for p in owned:
            moves.append((p, p.replace(backup / p.name)))
        for p in [*stage.glob('*.png'), stage / 'uiframe.json']:
            moves.append((p, p.replace(out / p.name)))
    except BaseException:
        try:
            for src, dst in reversed(moves):
                dst.replace(src)
        except OSError as e:
            raise CtvError(f'换入失败且未能完整回滚，旧文件备份保留在 {backup}：{e}') from e
        backup.rmdir()
        raise
    shutil.rmtree(backup, ignore_errors=True)


def _run(a) -> int:
    out = Path(a.out).resolve()
    src = Path(a.src).resolve()
    if out == src or src in out.parents:
        raise CtvError(f"输出目录不能是源帧目录或在它里面（母版只读）：源 {src}，输出 {out}。换个目录。")
    rc = 1
    try:
        out.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.uiframe-new-', dir=out.parent) as tmp:
            rc = _render(a, out, Path(tmp))
        return rc
    except OSError as e:
        raise CtvError(f'套框读写失败：{e}') from e
    finally:
        if rc:
            print('uiframe：本次未发布，暂存帧已清理。', file=sys.stderr)


def _render(a, out: Path, stage: Path) -> int:
    src = Path(a.src)
    desc = _read_json(Path(a.desc), "描述文件")
    style = resolve_style(desc)
    files = _src_files(src)
    n = len(files)
    W, H = style["size"]

    # 逐帧预检尺寸；完整解码在暂存区渲染时做。
    with Image.open(files[0]) as im0:
        sw, sh = im0.size
    for p in files[1:]:
        with Image.open(p) as imx:
            if imx.size != (sw, sh):
                raise CtvError(f"源帧尺寸不一致：{p.name} 是 {imx.size}，第一张是 {(sw, sh)}；先规整成同一尺寸。")

    shot, warnings = resolve_shot(desc, n, style)
    keys, wz = resolve_zoom(desc, n, sw, sh, style)
    warnings = ([] if a.check else warnings) + wz
    fonts = find_fonts(str(desc.get("font") or a.font or ""))
    layout = layout_text(style, fonts)
    mask = _stage_mask(style)
    owned = _owned(out, n, a.force)

    jobs = max(1, int(a.jobs) if a.jobs else min(8, os.cpu_count() or 4))
    results: list[dict | None] = [None] * n

    def work(i: int):
        r = _render_one(i, files[i], style, shot, keys, fonts, layout, mask, sw, sh, stage / f"{i:06d}.png")
        results[i] = r

    if jobs == 1 or n == 1:
        for i in range(n):
            work(i)
    else:
        with ThreadPoolExecutor(max_workers=jobs) as ex:
            list(ex.map(work, range(n)))

    cuts = [(r["i"], {k: r[k] for k in ("top", "bottom", "x0", "x1")}) for r in results if r]
    zoomed = any(k["scale"] > 1.0 + 1e-6 or abs(k["cx"] - sw / 2) > 0.5 or abs(k["cy"] - sh / 2) > 0.5 for k in keys)
    safe_ws = _safe_warning(cuts, style, shot, keys, sw, sh, zoomed)
    all_warn = warnings + safe_ws

    # 侧车：给 --check / 剪辑表 / 板子 texts 用；不含时间戳/绝对路径 → 两次跑逐字节相同
    side = {
        "tool": "uiframe", "version": VERSION,
        "frames": n, "fps": style["fps"], "size": [W, H],
        "shot": shot,
        "style": style_to_raw(style),
        "title_rect": layout["title_rect"], "sub_rect": layout["sub_rect"], "text_box": layout["text_box"],
        "texts": layout["texts"],
        "zoom": [{"at": k["at"], "cx": round(k["cx"], 3), "cy": round(k["cy"], 3), "scale": round(k["scale"], 5)} for k in keys],
        "warnings": all_warn,
        "check": None,
    }
    cut = desc.get("cut")
    if isinstance(cut, dict):
        frag = dict(cut)
        frag["frames"] = n
        for key in ("title", "sub"):
            frag[key] = style[key]
            frag[key + "_size"] = style[key + "_size"]
            frag[key + "_rect"] = layout[key + "_rect"]
        if layout["texts"]:
            frag.setdefault("texts", layout["texts"])
        side["cut"] = frag

    for w in all_warn:
        print(f"WARN {w}")

    report = None
    if a.check:
        report = check_dir(stage, style, shot, expected_frames=n, exp_text_box=layout["text_box"], step=max(1, a.step))
        _print_check(report, out)
        side["check"] = {"ok": report["ok"], "failures": report["failures"]}
        if a.json:
            Path(a.json).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    if a.strict and all_warn:
        print(f"uiframe: 有 {len(all_warn)} 条 WARN，--strict → 失败")
        return 1
    if report is not None and not report['ok']:
        return 1
    (stage / "uiframe.json").write_text(json.dumps(side, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    _publish(stage, out, owned)

    sc = [round(k["scale"], 2) for k in keys]
    ztxt = "无推近（全幅）" if not zoomed else f"{len(keys)} 个关键帧，scale {sc[0]:g}→{max(sc):g}→{sc[-1]:g}（缓入缓出）"
    print(f"uiframe：{n} 帧 → {out}（{W}×{H} @ {style['fps']:g}fps；全片 {shot['total']} 帧里的 {shot['start']}–{shot['end'] - 1}）")
    print(f"  字幕：主句「{style['title']}」{style['title_size']}px" if style["title"] else "  字幕：主句（无）", end="")
    print(f" / 副句「{style['sub']}」{style['sub_size']}px" if style["sub"] else " / 副句（无）")
    print(f"  推近：{ztxt}")
    print(f"  侧车：{out / 'uiframe.json'}（frames={n}、texts {len(layout['texts'])} 条" + ("、cut 片段" if "cut" in side else "") + "）")

    print("uiframe: OK" + (f"（{len(all_warn)} 条 WARN）" if all_warn else ""))
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else list(argv)
    ap = argparse.ArgumentParser(
        prog="uiframe.py", description="界面片形式：套框 + 字幕带 + 进度线 + 关键帧推近 + 版式检查。",
        formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("src", nargs="?", help="源帧目录（--check 单独用时 = 成品帧目录）")
    ap.add_argument("desc", nargs="?", help="描述 JSON（小例子见 references/ui-frame.md）")
    ap.add_argument("-o", "--out", help="成品帧目录（PNG 序列 000000.png… + uiframe.json）")
    ap.add_argument("--check", action="store_true", help="出帧后做版式检查；不给 -o 时只检查 src 目录")
    ap.add_argument("--desc", dest="desc_opt", default="", help="--check 单独跑时，从这份描述取几何（不给则读目录里的 uiframe.json）")
    ap.add_argument("--strict", action="store_true", help="WARN 也算失败（退出码 1；不发布，保留上一版）")
    ap.add_argument("--font", default="", help="中文字体文件（.ttc/.ttf/.otf）；默认自动从技能候选表找")
    ap.add_argument("--jobs", type=int, default=0, help="渲染线程数（默认 min(8, CPU)）")
    ap.add_argument("--step", type=int, default=1, help="--check 抽帧间隔（默认 1 = 逐帧）")
    ap.add_argument("--json", default="", help="--check 结果另存 JSON")
    ap.add_argument("--force", action="store_true", help="允许覆盖不是 uiframe 产物的非空输出目录")
    a = ap.parse_args(argv)
    if a.check and a.json and (a.out or a.src) and Path(a.json).resolve().is_relative_to(Path(a.out or a.src).resolve()):
        raise CtvError('--json 报告要保存在成品目录以外，避免覆盖上一版。')
    if a.desc and a.desc_opt:
        raise CtvError("desc 位置参数和 --desc 只能给一个。")
    if a.check and not a.out:
        return _check_only(a)
    if not a.src or not a.desc or not a.out:
        ap.error("渲染要写：uiframe.py <源帧目录> <描述.json> -o <成品帧目录>；只检查写：uiframe.py --check <成品帧目录>。")
    return _run(a)


if __name__ == "__main__":
    run_main(main)
