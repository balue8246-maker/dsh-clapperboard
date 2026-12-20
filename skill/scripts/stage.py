#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""stage.py — 单镜合成：按记录的一次使用合成 len+hold 帧、16 位落盘、写 stage.json。

产物（EDIT-RECORD.md 第 4、5 节）：
  <项目>/edit/stage/<输入指纹>/
      frames.mkv    FFV1 (gbrp16le) 无损 16 位 RGB（每镜一个文件；见下「格式」）
      stage.json    {"fingerprint", "file", "format", "pix_fmt", "fps", "size", "frames",
                     "sha256"(合成哈希), "frame_hashes"(逐帧哈希)}

格式：采用 FFV1 gbrp16le，无损存储并支持按镜头并行读回。

指纹里放（第 4 节）：拍法的指纹（含 plate 的 media 名、区间、tone、screen、fit、push、layers、
motion 等原件身份与哈希），这一次使用的 in/out/len/hold，format（fps/size）。
不放全片起止帧、版本号、时间、工具版本，所以挪顺序/换版本号不会让没动的镜头重做。

输入指纹用 sha256(canonical JSON) 前 64 位十六进制作目录名；复用前两样都对得上才认：
输入指纹相同，且盘上 frames.mkv 重算的合成哈希等于 stage.json 里记的 sha256。
"""
from __future__ import annotations

import argparse
import collections
import copy
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from _media import (  # noqa: E402
    FFMPEG, CtvError, Source, StderrDrain, fit, push_about_center, run_main, to_float,
)
import record as record_mod  # noqa: E402

STAGE_SUBDIR = ("edit", "stage")
FFV1_FILE = "frames.mkv"
FFV1_PIX_FMT = "gbrp16le"
STAGE_FORMAT = "ffv1"


# ---------------------------------------------------------------- 记录/项目路径
def guess_project(record_path) -> Path:
    rp = Path(record_path).expanduser().resolve()
    for anc in (rp.parent, *rp.parents):
        edit = anc / "edit"
        if edit.is_dir():
            try:
                rp.relative_to(edit)
                return anc
            except ValueError:
                pass
    if rp.parent.name == "edit":
        return rp.parent.parent
    return rp.parent


def load_record_input(path):
    """接受项目目录 / edit/record.json / 快照 .json；返回 (project, record dict)。"""
    p = Path(path).expanduser()
    if p.is_dir():
        project = p
        rp = p / "edit" / "record.json"
    else:
        rp = p
        project = guess_project(p)
    try:
        rec = record_mod.load(rp)
        record_mod.validate(rec)
    except record_mod.RecordError as exc:
        raise CtvError(str(exc))
    return project, rec


def resolve_format(record) -> tuple[float, int, int]:
    fmt = record.get("format") or {}
    fps = fmt.get("fps") or 24
    try:
        fps = float(fps)
    except (TypeError, ValueError):
        raise CtvError(f"记录的 format.fps 不是数：{fps!r}")
    if fps <= 0:
        raise CtvError(f"记录的 format.fps 要 > 0，现在是 {fps!r}")
    size = fmt.get("size") or [1920, 1080]
    if not (isinstance(size, (list, tuple)) and len(size) == 2
            and all(isinstance(x, int) and not isinstance(x, bool) and x > 0 for x in size)):
        raise CtvError(f"记录的 format.size 要写成 [宽, 高] 两个正整数，现在是 {size!r}")
    return fps, int(size[0]), int(size[1])


def stage_root(project) -> Path:
    return Path(project) / STAGE_SUBDIR[0] / STAGE_SUBDIR[1]


def stage_dir(project, fp: str) -> Path:
    return stage_root(project) / fp


def _resolve_project_path(project, value) -> Path:
    p = Path(value).expanduser()
    if p.is_absolute():
        return p
    return Path(project) / p


# ---------------------------------------------------------------- 指纹
def _media_identity(record, name):
    media = record.get("media") or {}
    if not isinstance(name, str) or name not in media:
        raise CtvError(f"记录 media 里没有原件「{name}」；先 media add 登记。")
    m = media[name]
    if not isinstance(m, dict):
        raise CtvError(f"记录 media「{name}」不是对象。")
    return {
        "name": name,
        "file": m.get("file"),
        "sha256": m.get("sha256"),
        "frames": m.get("frames"),
    }


def _sha256_path(path) -> str:
    return record_mod._sha256_path(Path(path))


def stage_inputs(record, use, project) -> dict:
    """第 4 节：单镜合成指纹的输入（拍法指纹、一次使用的 in/out/len/hold、format）。"""
    sid = use.get("shot")
    tkey = use.get("take")
    shots = record.get("shots") or {}
    sdef = shots.get(sid) if isinstance(shots, dict) else None
    if not isinstance(sdef, dict):
        raise CtvError(f"镜头「{sid}」不在记录 shots 里。")
    takes = sdef.get("takes") or {}
    take = takes.get(tkey) if isinstance(takes, dict) else None
    if not isinstance(take, dict):
        raise CtvError(f"镜头「{sid}」没有拍法「{tkey}」。")
    plate = use.get("plate") or take.get("plate")
    if not isinstance(plate, dict):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」还是占位（plate 为 null），不能合成。")

    refs = {}

    def refer(name):
        if not isinstance(name, str) or not name:
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」缺原件名。")
        if name not in refs:
            refs[name] = _media_identity(record, name)

    refer(plate.get("media"))

    take_fp = copy.deepcopy(take)
    take_fp["plate"] = copy.deepcopy(plate)

    layers = take.get("layers") or []
    if layers:
        layer_fp = []
        for idx, l in enumerate(layers):
            if not isinstance(l, dict):
                raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 layers[{idx}] 不是对象。")
            item = copy.deepcopy(l)
            if l.get("media"):
                refer(l["media"])
                item["_media_sha256"] = refs[l["media"]]["sha256"]
            elif l.get("src"):
                lp = _resolve_project_path(project, l["src"])
                if not lp.exists():
                    raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] 原件不存在：{lp}")
                item["_src_sha256"] = _sha256_path(lp)
            else:
                raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] 缺 src 或 media。")
            if l.get("track"):
                tp = _resolve_project_path(project, l["track"])
                if not tp.exists():
                    raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] track 不存在：{tp}")
                item["_track_sha256"] = _sha256_path(tp)
            layer_fp.append(item)
        take_fp["layers"] = layer_fp

    screen = take.get("screen")
    if isinstance(screen, dict):
        if screen.get("media"):
            refer(screen["media"])
        for off in screen.get("offscreen") or []:
            if isinstance(off, dict) and off.get("media"):
                refer(off["media"])

    fps, W, H = resolve_format(record)
    fmt = record.get("format") or {}
    fmt_extra = {k: v for k, v in fmt.items() if k not in ("fps", "size")}
    return {
        "format": {"fps": fps, "size": [W, H], **fmt_extra},
        "take": take_fp,
        "media": {k: refs[k] for k in sorted(refs)},
        "use": {
            "in": use.get("in"),
            "out": use.get("out"),
            "len": use.get("len"),
            "hold": use.get("hold", 0) or 0,
        },
    }


def fingerprint_of(inputs: dict) -> str:
    blob = json.dumps(inputs, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- 帧哈希
class FrameHasher:
    """第 5 节：先一行「宽 高 帧数」+ 换行，再按帧序接上每帧原始字节，整个算一次 sha256。
    16 位帧按小端无符号 16 位、RGB 顺序；8 位帧（成片哈希）按 RGB 顺序。"""

    def __init__(self, width: int, height: int, nframes: int, dtype=np.uint16):
        if dtype not in (np.uint16, np.uint8):
            raise CtvError(f"内部错误：不支持的帧哈希 dtype {dtype!r}")
        self.width, self.height, self.nframes, self.dtype = int(width), int(height), int(nframes), dtype
        self.count = 0
        self.h = hashlib.sha256()
        self.h.update(f"{self.width} {self.height} {self.nframes}\n".encode("ascii"))

    def update(self, frame: np.ndarray):
        if self.count >= self.nframes:
            raise CtvError(
                f"帧哈希：多给了第 {self.count + 1} 帧（应 {self.nframes} 帧）。"
            )
        arr = np.ascontiguousarray(frame)
        if arr.shape != (self.height, self.width, 3):
            raise CtvError(
                f"帧哈希：帧尺寸 {arr.shape} 不是 {(self.height, self.width, 3)}。"
            )
        if self.dtype is np.uint16:
            if arr.dtype != np.uint16:
                raise CtvError(f"帧哈希：要 16 位帧，收到 {arr.dtype}。")
            data = arr.astype("<u2", copy=False).tobytes()
        else:
            if arr.dtype != np.uint8:
                raise CtvError(f"帧哈希：要 8 位帧，收到 {arr.dtype}。")
            data = arr.tobytes()
        self.h.update(data)
        self.count += 1

    def hexdigest(self) -> str:
        if self.count != self.nframes:
            raise CtvError(f"帧哈希：帧数不对，应 {self.nframes} 帧，实际 {self.count} 帧。")
        return self.h.hexdigest()


# ---------------------------------------------------------------- FFV1 读写
class FFV1Writer:
    """把 uint16 RGB 帧写进 FFV1(gbrp16le) 无损文件（每镜一个文件）。
    bits=8：uint8 RGB 帧写进 FFV1(gbrp)（assemble 的底片缓存用；切片多线程编码，读回逐值相同）。"""

    def __init__(self, path, width: int, height: int, fps: float, bits: int = 16):
        self.path = Path(path)
        self.width, self.height = int(width), int(height)
        self.bits = int(bits)
        if self.bits not in (8, 16):
            raise CtvError(f"内部错误：FFV1 只写 8 或 16 位，收到 {bits!r}")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.bits == 16:
            src_fmt, codec_opts = "rgb48le", ["-pix_fmt", FFV1_PIX_FMT]
        else:
            src_fmt, codec_opts = "rgb24", ["-slices", "16", "-threads", "8", "-pix_fmt", "gbrp"]
        cmd = [
            FFMPEG, "-v", "error", "-y", "-nostdin",
            "-f", "rawvideo", "-pix_fmt", src_fmt,
            "-s", f"{self.width}x{self.height}", "-framerate", f"{float(fps):g}",
            "-i", "pipe:0",
            "-c:v", "ffv1", "-level", "3", "-g", "1", *codec_opts,
            str(self.path),
        ]
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        self.errors = StderrDrain(self.p)

    def write(self, frame: np.ndarray):
        arr = np.ascontiguousarray(frame)
        want = np.uint16 if self.bits == 16 else np.uint8
        if arr.shape != (self.height, self.width, 3) or arr.dtype != want:
            raise CtvError(
                f"内部错误：FFV1 帧尺寸 {arr.shape}/{arr.dtype} 不是 "
                f"{(self.height, self.width, 3)} {np.dtype(want).name}"
            )
        try:
            if self.bits == 16:
                self.p.stdin.write(arr.astype("<u2", copy=False).tobytes())
            else:
                self.p.stdin.write(memoryview(arr).cast("B"))
        except (BrokenPipeError, OSError):
            err = self.errors.finish()
            raise CtvError(f"ffmpeg 写 FFV1 中断：{err.strip()[:400]}")

    def close(self):
        try:
            self.p.stdin.close()
        except Exception:
            pass
        err = self.errors.finish()
        rc = self.p.wait()
        self.p = None
        if rc:
            raise CtvError(f"ffmpeg 写 FFV1 失败：{err.strip()[:400]}")

    def abort(self):
        if self.p is None:
            return
        try:
            self.p.kill()
        except Exception:
            pass
        try:
            self.p.wait(timeout=5)
            self.errors.finish()
            self.p.stdin.close()
        except Exception:
            pass
        self.p = None


def iter_ffv1_frames(path, width: int, height: int, expected: int | None = None, label: str = "",
                     bits: int = 16):
    """从 FFV1(gbrp16le) 文件读回 uint16 RGB 帧（与写进去的整数逐值相同）；bits=8 读回 uint8 RGB。"""
    p = Path(path)
    if not p.is_file():
        raise CtvError(f"{label or p.name}: 找不到单镜产物文件 {p}")
    if bits == 16:
        out_fmt, dtype, bpc = "rgb48le", "<u2", 2
    elif bits == 8:
        out_fmt, dtype, bpc = "rgb24", np.uint8, 1
    else:
        raise CtvError(f"内部错误：FFV1 只读 8 或 16 位，收到 {bits!r}")
    frame_bytes = int(width) * int(height) * 3 * bpc
    cmd = [
        FFMPEG, "-v", "error", "-nostdin", "-i", str(p),
        "-f", "rawvideo", "-pix_fmt", out_fmt, "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    errors = StderrDrain(proc)
    count = 0
    try:
        while True:
            buf = proc.stdout.read(frame_bytes)
            if not buf:
                break
            if len(buf) < frame_bytes:
                raise CtvError(
                    f"{label or p.name}: 读回 FFV1 帧被截断（{len(buf)}/{frame_bytes} 字节）。"
                )
            count += 1
            if expected is not None and count > expected:
                raise CtvError(
                    f"{label or p.name}: 读回帧数超过记的 {expected} 帧。"
                )
            arr = np.frombuffer(buf, dtype=dtype).reshape(int(height), int(width), 3)
            yield arr
        try:
            proc.stdout.close()
        except Exception:
            pass
        rc = proc.wait()
        if rc:
            err = errors.finish()
            raise CtvError(f"{label or p.name}: ffmpeg 解码 FFV1 失败：{err.strip()[:400]}")
        if expected is not None and count != expected:
            raise CtvError(
                f"{label or p.name}: 读回 {count} 帧，stage.json 记的是 {expected} 帧。"
            )
    finally:
        if proc.poll() is None:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.wait(timeout=5)
            except Exception:
                pass
        errors.finish()
        proc.stdout.close()


def _hash_frame16(hasher: FrameHasher, frame_hashes: list, fr: np.ndarray):
    """合成哈希累加一帧 + 记这一帧的逐帧哈希（hash_stage_file 和拼接时顺手校验共用这一份）。"""
    hasher.update(fr)
    frame_hashes.append(
        hashlib.sha256(fr.astype("<u2", copy=False).tobytes()).hexdigest()
    )


def hash_stage_file(path, width: int, height: int, expected: int) -> tuple[str, list[str]]:
    hasher = FrameHasher(width, height, expected, np.uint16)
    frame_hashes = []
    for fr in iter_ffv1_frames(path, width, height, expected=expected):
        _hash_frame16(hasher, frame_hashes, fr)
    return hasher.hexdigest(), frame_hashes


class StageCheck:
    """拼接读回一镜复用的单镜产物时顺手校验（第 4 节「盘上产物重算哈希和记的相同」），
    不再为校验单独整段读一遍。算法与 hash_stage_file 同一份；哈希在一个后台线程里按帧序算
    （hashlib 大块更新时放开 GIL），主线程照常过底片。verdict() 返回 None 表示对得上。"""

    def __init__(self, meta: dict, width: int, height: int, frames: int):
        self.meta = meta
        self.hasher = FrameHasher(width, height, frames, np.uint16)
        self.frame_hashes: list = []
        self.error = None
        self._ex = ThreadPoolExecutor(max_workers=1)
        self._pending = collections.deque()

    def _one(self, fr):
        _hash_frame16(self.hasher, self.frame_hashes, fr)

    def _drain(self, keep: int):
        while len(self._pending) > keep:
            fut = self._pending.popleft()
            try:
                fut.result()
            except Exception as exc:   # 帧数/尺寸不对：记下，判为校验不过
                if self.error is None:
                    self.error = str(exc)

    def feed(self, fr: np.ndarray):
        self._drain(2)   # 最多压 3 帧，内存有界
        self._pending.append(self._ex.submit(self._one, fr))

    def close(self):
        try:
            self._drain(0)
        finally:
            self._ex.shutdown(wait=True)

    def digest(self) -> tuple[str, list]:
        """不比对，只要算出来的 (合成哈希, 逐帧哈希)；单镜合成写盘时边写边算用。"""
        self.close()
        if self.error:
            raise CtvError(self.error)
        return self.hasher.hexdigest(), self.frame_hashes

    def verdict(self):
        self.close()
        if self.error:
            return self.error
        try:
            sha = self.hasher.hexdigest()
        except CtvError as exc:
            return str(exc)
        if sha != self.meta.get("sha256"):
            return f"读回的合成哈希 {sha[:12]} 和 stage.json 记的 {str(self.meta.get('sha256'))[:12]} 不同"
        if "frame_hashes" in self.meta and self.meta["frame_hashes"] != self.frame_hashes:
            return "读回的逐帧哈希和 stage.json 记的不同"
        return None


# ---------------------------------------------------------------- 单镜画面合成
def load_track(path, sid: str) -> list:
    try:
        tr = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"{sid}: 读不了 layer track {path}：{e}。内容应是每帧 [dx,dy] 的数组。")
    if isinstance(tr, dict):
        tr = tr.get("track") or tr.get("offsets") or []
    if not (isinstance(tr, list) and tr and all(isinstance(p, (list, tuple)) and len(p) == 2 for p in tr)):
        raise CtvError(f"{sid}: track {path} 要是 [[dx,dy], ...] 数组（每帧一个，像素，成片尺寸下）。")
    return [(float(x), float(y)) for x, y in tr]


def shift(img: np.ndarray, dx: float, dy: float) -> np.ndarray:
    """整层平移（亚像素，出界部分透明）。"""
    if abs(dx) < 1e-3 and abs(dy) < 1e-3:
        return img
    import cv2 as cv
    H, W = img.shape[:2]
    return cv.warpAffine(img, np.float64([[1, 0, dx], [0, 1, dy]]), (W, H), flags=cv.INTER_LINEAR,
                         borderMode=cv.BORDER_CONSTANT, borderValue=0)


def composite(img: np.ndarray, lay: np.ndarray, blend: str, op: float) -> np.ndarray:
    """img: RGB float；lay: 预乘 RGBA 或 RGB float。"""
    if lay.shape[2] == 4:
        c, a = lay[..., :3], lay[..., 3:4]
    else:
        c, a = lay, np.ones_like(lay[..., :1])
    if blend == "over":
        return img * (1 - a * op) + c * op
    if blend == "screen":
        return img + c * op * (1 - img)
    if blend == "add":
        return np.minimum(img + c * op, 1.0)
    raise CtvError(f"layer blend={blend!r}，可选 over/screen/add")


def _flatten(img: np.ndarray) -> np.ndarray:
    """预乘 RGBA → RGB（压在黑底上）。"""
    if img.shape[2] == 4:
        return img[..., :3]
    return img


def apply_tone(img: np.ndarray, tone) -> np.ndarray:
    """套色调对齐算好的增益/偏移（tone 存算好的数）：{gain:[r,g,b], offset:[r,g,b]} 或 6 个数。"""
    if tone is None:
        return img
    if isinstance(tone, (list, tuple)) and len(tone) == 6:
        gain, offset = tone[:3], tone[3:]
    elif isinstance(tone, dict):
        gain = tone.get("gain", tone.get("gains"))
        offset = tone.get("offset", tone.get("offsets"))
    else:
        raise CtvError(f"tone 格式不认识：{tone!r}；要写成 {{gain, offset}} 或 6 个数。")
    if gain is not None:
        g = np.asarray(gain, dtype=np.float32)
        if g.shape == ():
            g = np.full(3, float(g), dtype=np.float32)
        if g.shape != (3,):
            raise CtvError(f"tone.gain 要是 3 个数或一个数，现在是 {gain!r}")
        img = img * g[None, None, :]
    if offset is not None:
        o = np.asarray(offset, dtype=np.float32)
        if o.shape == ():
            o = np.full(3, float(o), dtype=np.float32)
        if o.shape != (3,):
            raise CtvError(f"tone.offset 要是 3 个数或一个数，现在是 {offset!r}")
        img = img + o[None, None, :]
    return img


def quantize16(img: np.ndarray) -> np.ndarray:
    """第 5 节：0..1 浮点定成 16 位：rint(clip(x,0,1) × 65535)，RGB uint16。"""
    if img.shape[2] == 4:
        img = _flatten(img)
    q = np.rint(np.clip(img, 0, 1) * np.float32(65535.0))
    return q.astype(np.uint16)


def render_quantized(*, source_path, fps: float, width: int, height: int,
                     in_: int, out: int, length: int, hold: int = 0,
                     fit_mode: str = "cover", push=(1.0, 1.0), layers=None, tone=None,
                     seq_fps=None, label: str = ""):
    """按第 2 节公式取帧 → fit → push → 叠 layers → 套 tone → 定成 16 位，产出 length+hold 帧。
    hold 帧停在 len 的最后一帧合成结果（整帧重复）。
    记录路和旧剪辑表路都走这一个函数，取帧公式只有一份（_media.sample_indices）。"""
    if fit_mode not in ("cover", "contain"):
        raise CtvError(f"{label}: fit={fit_mode!r}，可选 cover/contain")
    try:
        pa, pb = push if push is not None else (1.0, 1.0)
        pa, pb = float(pa), float(pb)
    except Exception:
        raise CtvError(f"{label}: push 要写成 [起, 止] 两个 >=1 的倍数，现在是 {push!r}")
    if min(pa, pb) < 1.0:
        raise CtvError(f"{label}: push={push!r} 要 >=1（<1 会露边）")

    src = Source(source_path, fps, seq_fps=seq_fps, want_alpha=True)
    layer_states = []
    for idx, spec in enumerate(layers or []):
        ls = Source(spec["path"], fps, seq_fps=spec.get("seq_fps"), want_alpha=True)
        lf = spec.get("length", length)
        if lf < length:
            raise CtvError(
                f"{label}: layers[{idx}] 只有 {lf} 帧，比镜头的 {length} 帧短。"
            )
        gen = ls.frames_range(spec["in"], spec["out"], lf, 0,
                              label=f"{label} layer[{idx}]")
        blend = spec.get("blend", "over")
        if blend not in ("over", "screen", "add"):
            raise CtvError(f"{label}: layers[{idx}] blend={blend!r}，可选 over/screen/add")
        op = float(spec.get("opacity", 1.0))
        if not 0 <= op <= 1:
            raise CtvError(f"{label}: layers[{idx}] opacity 要在 0..1，现在是 {op}")
        layer_states.append({
            "gen": gen, "spec": spec, "track": spec.get("track"),
            "blend": blend, "opacity": op, "fit": spec.get("fit", fit_mode),
        })

    t_den = max(1, length - 1)
    last_q = None
    produced = 0
    for j, fr in enumerate(src.frames_range(in_, out, length, 0, label=label)):
        img = _flatten(fit(to_float(fr), width, height, fit_mode))
        t = j / t_den
        img = push_about_center(img, pa + (pb - pa) * t * t)
        for st in layer_states:
            try:
                lfr = next(st["gen"])
            except StopIteration:
                raise CtvError(f"{label}: 图层帧不够（第 {j} 帧就没了）。")
            lay = fit(to_float(lfr), width, height, st["fit"])
            tr = st["track"]
            if tr:
                lay = shift(lay, *tr[min(j, len(tr) - 1)])
            if st["spec"].get("push"):
                lay = push_about_center(lay, pa + (pb - pa) * t * t)
            img = composite(img, lay, st["blend"], st["opacity"])
        img = apply_tone(img, tone)
        last_q = quantize16(img)
        produced += 1
        yield last_q
    if produced != length:
        raise CtvError(f"{label}: 主画面只产出 {produced} 帧，要 {length} 帧。")
    for _ in range(int(hold or 0)):
        yield last_q


def build_legacy_layers(layers, base: Path, active_len: int, fit_mode: str, sid: str) -> list:
    """旧剪辑表 cut.json 的 layers（src/in/speed/...）换成 render_quantized 的层规格。"""
    specs = []
    for idx, l in enumerate(layers or []):
        if not isinstance(l, dict):
            raise CtvError(f"{sid}: layers[{idx}] 不是对象")
        src = l.get("src")
        if not src:
            raise CtvError(f"{sid}: layers[{idx}] 缺 src")
        path = Path(src).expanduser()
        if not path.is_absolute():
            path = base / path
        if l.get("out") is not None and l.get("len") is not None:
            lin = int(l.get("in", 0))
            lout = int(l["out"])
            llen = int(l["len"])
        else:
            lin = int(l.get("in", 0))
            speed = float(l.get("speed", 1.0))
            if speed <= 0:
                raise CtvError(f"{sid}: layers[{idx}] speed 要 > 0，现在是 {speed!r}")
            span = max(1, int(round(active_len * speed)))
            lout = lin + span
            llen = active_len
        track = None
        if l.get("track"):
            tp = Path(l["track"]).expanduser()
            if not tp.is_absolute():
                tp = base / tp
            track = load_track(tp, sid)
        specs.append({
            "path": path,
            "in": lin,
            "out": lout,
            "length": llen,
            "seq_fps": l.get("seq_fps"),
            "fit": l.get("fit", fit_mode),
            "push": bool(l.get("push")),
            "blend": l.get("blend", "over"),
            "opacity": float(l.get("opacity", 1.0)),
            "track": track,
        })
    return specs


def _record_layer_specs(record, take, project, active_len: int, fit_mode: str, sid: str, tkey: str) -> list:
    layers = take.get("layers") or []
    if not layers:
        return []
    media_map = record.get("media") or {}
    specs = []
    for idx, l in enumerate(layers):
        if not isinstance(l, dict):
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] 不是对象。")
        if l.get("media"):
            mname = l["media"]
            m = media_map.get(mname)
            if not isinstance(m, dict):
                raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] 的 media「{mname}」不在 media 里。")
            path = _resolve_project_path(project, m.get("file"))
        elif l.get("src"):
            path = _resolve_project_path(project, l["src"])
        else:
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」layers[{idx}] 缺 src 或 media。")
        if l.get("out") is not None and l.get("len") is not None:
            lin = int(l.get("in", 0))
            lout = int(l["out"])
            llen = int(l["len"])
        else:
            lin = int(l.get("in", 0))
            speed = float(l.get("speed", 1.0))
            if speed <= 0:
                raise CtvError(f"镜头「{sid}」layers[{idx}] speed 要 > 0，现在是 {speed!r}")
            span = max(1, int(round(active_len * speed)))
            lout = lin + span
            llen = active_len
        track = None
        if l.get("track"):
            track = load_track(_resolve_project_path(project, l["track"]), sid)
        specs.append({
            "path": path,
            "in": lin,
            "out": lout,
            "length": llen,
            "seq_fps": l.get("seq_fps"),
            "fit": l.get("fit", fit_mode),
            "push": bool(l.get("push")),
            "blend": l.get("blend", "over"),
            "opacity": float(l.get("opacity", 1.0)),
            "track": track,
        })
    return specs


# ---------------------------------------------------------------- 贴屏（phone_paste 现有主流程）
_SCREEN_FIND_FLAGS = {
    "key": "--key",
    "tol": "--tol",
    "occ_tol": "--occ-tol",
    "inset": "--inset",
    "grow": "--grow",
    "roi": "--roi",
    "notch": "--notch",
    "clean": "--clean",
    "quad": "--quad",
    "diff": "--diff",
    "bezel_px": "--bezel-px",
}


def _screen_media_path(record, project, name, what: str) -> Path:
    media_map = record.get("media") or {}
    m = media_map.get(name) if isinstance(name, str) else None
    if not isinstance(m, dict) or not m.get("file"):
        raise CtvError(f"{what}的原件「{name}」没有登记 file（先 media add）。")
    path = _resolve_project_path(project, m["file"])
    if not path.exists():
        raise CtvError(f"{what}的原件「{name}」不存在：{path}")
    return path


def _screen_args(record, take, project, sid: str, tkey: str, tmp: Path) -> tuple[Path, Path]:
    """按 take.screen 准备 phone_paste 的入参，返回 (源视频路径（已对齐到 platform 段）, 临时目录)。"""
    screen = take.get("screen")
    if not isinstance(screen, dict):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 screen 必须是对象（见方案第 8 节）。")
    plate = take.get("plate") or {}
    media_map = record.get("media") or {}
    pm = media_map.get(plate.get("media")) or {}
    if not pm.get("file"):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 plate 原件「{plate.get('media')}」没有 file。")
    src_path = _resolve_project_path(project, pm["file"])
    if not src_path.exists():
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的底片不存在：{src_path}")
    fps, W, H = resolve_format(record)
    plate_in, plate_out = int(plate["in"]), int(plate["out"])
    plen = plate_out - plate_in
    if src_path.is_dir() or src_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}:
        # phone_paste 的 read_frames 走 cv2.VideoCapture，只吃视频；序列先在临时目录无损合成一段视频（同段帧不重采样）
        tmp.mkdir(parents=True, exist_ok=True)
        vid = tmp / "plate.mkv"
        seq_fps = take.get("seq_fps")
        src = Source(src_path, fps, seq_fps=seq_fps, want_alpha=False)
        gen = src.frames_range(plate_in, plate_out, plen, 0, label=sid)
        try:
            first = next(gen)
        except StopIteration:
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」的底片区间 [{plate_in}, {plate_out}) 取不到帧。")
        ih, iw = first.shape[:2]
        cmd = [
            FFMPEG, "-v", "error", "-y", "-nostdin",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{iw}x{ih}", "-framerate", f"{fps:g}",
            "-i", "pipe:0",
            "-c:v", "libx264rgb", "-qp", "0", "-pix_fmt", "rgb24", str(vid),
        ]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            proc.stdin.write(np.ascontiguousarray(first).tobytes())
            for fr in gen:
                proc.stdin.write(np.ascontiguousarray(fr).tobytes())
            proc.stdin.close()
            err = proc.stderr.read().decode(errors="replace")
            rc = proc.wait()
        except BaseException:
            proc.kill()
            proc.wait(timeout=5)
            raise
        if rc:
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」的底片序列转视频失败：{err.strip()[:400]}")
        video_path, paste_in = vid, 0
    else:
        video_path, paste_in = src_path, plate_in

    ui_path = _screen_media_path(record, project, screen.get("media"), f"镜头「{sid}」拍法「{tkey}」贴屏界面")
    if not ui_path.is_dir():
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的贴屏界面要是一个 PNG 序列目录：{ui_path}")
    if not any(ui_path.glob("f*.png")):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的贴屏界面目录里没有 f*.png 帧：{ui_path}")

    out_dir = tmp / "pasted"
    cmd = [
        sys.executable, str(HERE / "phone_paste.py"), str(video_path),
        "--in", str(paste_in), "--frames", str(plen),
        "--ui", str(ui_path),
        "--ui-in", str(int(screen.get("ui_in", 0) or 0)),
        "--ui-speed", f"{float(screen.get('ui_speed', 1) or 0):g}",
        "-o", str(out_dir),
    ]
    find = screen.get("find") or {}
    if not isinstance(find, dict):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 screen.find 必须是对象。")
    for key, value in find.items():
        if key == "occ_any":
            if not isinstance(value, bool):
                raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 screen.find.occ_any 要是 true/false。")
            if value:
                cmd.append("--occ-any")
            continue
        flag = _SCREEN_FIND_FLAGS.get(key)
        if flag is None:
            raise CtvError(
                f"镜头「{sid}」拍法「{tkey}」的 screen.find 里参数「{key}」不认识；"
                f"可选 {', '.join(sorted([*_SCREEN_FIND_FLAGS, 'occ_any']))}。"
            )
        if isinstance(value, (list, tuple)):
            value = ",".join(str(v) for v in value)
        elif isinstance(value, bool):
            value = "true" if value else "false"
        cmd += [flag, str(value)]
    offscreen = screen.get("offscreen") or []
    if not isinstance(offscreen, list):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 screen.offscreen 必须是列表。")
    reasons = []
    for idx, item in enumerate(offscreen):
        if not isinstance(item, dict):
            raise CtvError(f"镜头「{sid}」拍法「{tkey}」的 screen.offscreen[{idx}] 必须是 {{media, reason}}。")
        p = _screen_media_path(record, project, item.get("media"),
                               f"镜头「{sid}」拍法「{tkey}」的屏幕外层")
        cmd += ["--offscreen-layer", str(p)]
        reason = str(item.get("reason") or "").strip()
        if reason and reason not in reasons:
            reasons.append(reason)
    if offscreen:
        cmd += ["--offscreen-reason", "；".join(reasons)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        msg = (r.stderr or r.stdout or "").strip()
        raise CtvError(
            f"镜头「{sid}」拍法「{tkey}」贴屏失败（phone_paste 退出 {r.returncode}）：{msg[-1200:]}"
        )
    expected = out_dir / f"f{plen - 1:04d}.png"
    if not expected.is_file():
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」贴屏产物不全：少 {expected.name}。")
    return out_dir, tmp


def render_record_shot(record, use, project):
    """记录的一次使用 → uint16 RGB 帧生成器。"""
    sid = use.get("shot")
    tkey = use.get("take")
    take = ((record.get("shots") or {}).get(sid) or {}).get("takes", {}).get(tkey)
    if not isinstance(take, dict):
        raise CtvError(f"镜头「{sid}」没有拍法「{tkey}」。")
    plate = take.get("plate")
    if not isinstance(plate, dict):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」是占位（plate 为 null），不能合成。")
    media = (record.get("media") or {}).get(plate.get("media"))
    if not isinstance(media, dict) or not media.get("file"):
        raise CtvError(f"镜头「{sid}」拍法「{tkey}」的原件「{plate.get('media')}」没有 file 登记。")
    src_path = _resolve_project_path(project, media["file"])
    fps, W, H = resolve_format(record)
    fit_mode = take.get("fit", "cover")
    push = take.get("push", [1.0, 1.0]) or [1.0, 1.0]
    length = int(use["len"])
    hold = int(use.get("hold", 0) or 0)
    plate_in = int(plate["in"])
    in_ = plate_in + int(use["in"])
    out = plate_in + int(use["out"])
    layers = _record_layer_specs(record, take, project, length, fit_mode, sid, tkey)
    if take.get("screen") is not None:
        base = Path(tempfile.mkdtemp(prefix="ctv-screen-"))
        try:
            pasted, _ = _screen_args(record, take, project, sid, tkey, base)
        except BaseException:
            shutil.rmtree(base, ignore_errors=True)
            raise

        def _gen():
            try:
                yield from render_quantized(
                    source_path=pasted, fps=fps, width=W, height=H,
                    in_=int(use["in"]), out=int(use["out"]), length=length, hold=hold,
                    fit_mode=fit_mode, push=push, layers=layers, tone=take.get("tone"),
                    seq_fps=None, label=sid,
                )
            finally:
                shutil.rmtree(base, ignore_errors=True)

        return _gen()
    return render_quantized(
        source_path=src_path, fps=fps, width=W, height=H,
        in_=in_, out=out, length=length, hold=hold,
        fit_mode=fit_mode, push=push, layers=layers, tone=take.get("tone"),
        seq_fps=take.get("seq_fps"), label=sid,
    )


# ---------------------------------------------------------------- 产物校验与落盘
def _write_json_atomic(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _check_existing(d: Path, fp: str, frames: int, W: int, H: int, fps: float, read: bool = True):
    """盘上已有产物能不能复用。read=False 只核 stage.json 和文件在不在，内容哈希留给拼接读回时
    顺手核（StageCheck）；核不过拼接会作废输出、重建这一镜再拼，所以校验没有取消，只是并进了那次读。"""
    meta_path = d / "stage.json"
    fpath = d / FFV1_FILE
    if not meta_path.is_file() or not fpath.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(meta, dict):
        return None
    try:
        same_fps = abs(float(meta.get("fps")) - float(fps)) < 1e-9
    except (TypeError, ValueError):
        same_fps = False
    if (meta.get("fingerprint") != fp or meta.get("frames") != frames
            or meta.get("size") != [W, H] or meta.get("file") != FFV1_FILE
            or meta.get("format") != STAGE_FORMAT or not same_fps):
        return None
    if not isinstance(meta.get("sha256"), str) or not meta["sha256"]:
        return None
    if not read:
        try:
            if fpath.stat().st_size <= 0:
                return None
        except OSError:
            return None
        return meta
    try:
        sha, frame_hashes = hash_stage_file(fpath, W, H, frames)
    except CtvError:
        return None
    if sha != meta["sha256"]:
        return None
    if "frame_hashes" in meta and meta["frame_hashes"] != frame_hashes:
        return None
    meta["frame_hashes"] = frame_hashes
    return meta


def _write_stage(d: Path, fp: str, render, W: int, H: int, fps: float, frames: int, clock=None,
                 inline_hash: bool = False) -> dict:
    """inline_hash=True（assemble 用）：合成哈希对写进去的同一批整数帧边写边算（后台线程），
    不再写完整段读回一遍；读回核对留给拼接那次读取（产物标 deferred，核不过作废输出、重合再拼）。
    FFV1 无损，读回的帧与写进去的逐值相同，所以两种算法记下的哈希相同。"""
    root = d.parent
    root.mkdir(parents=True, exist_ok=True)
    tmp = root / f".tmp-{fp}-{os.getpid()}-{time.time_ns()}"
    writer = None
    try:
        tmp.mkdir(parents=True)
        fpath = tmp / FFV1_FILE
        t0 = time.perf_counter()
        writer = FFV1Writer(fpath, W, H, fps)
        inline = StageCheck(None, W, H, frames) if inline_hash else None
        count = 0
        try:
            for frame in render:
                writer.write(frame)
                if inline is not None and count < frames:
                    inline.feed(frame)
                count += 1
        finally:
            if inline is not None:
                inline.close()
        writer.close()
        writer = None
        if count != frames:
            raise CtvError(f"单镜合成帧数不对：要 {frames} 帧，算出 {count} 帧。")
        t1 = time.perf_counter()
        if inline is not None:
            sha, frame_hashes = inline.digest()
        else:
            sha, frame_hashes = hash_stage_file(fpath, W, H, frames)
        if clock is not None:
            clock.add("stage.synth", t1 - t0)
            clock.add("stage.hash_wait" if inline is not None else "stage.readback", time.perf_counter() - t1)
        meta = {
            "fingerprint": fp,
            "format": STAGE_FORMAT,
            "codec": "ffv1",
            "pix_fmt": FFV1_PIX_FMT,
            "file": FFV1_FILE,
            "fps": float(fps),
            "size": [W, H],
            "frames": int(frames),
            "sha256": sha,
            "frame_hashes": frame_hashes,
        }
        _write_json_atomic(tmp / "stage.json", meta)
        if d.exists():
            shutil.rmtree(d)
        os.rename(tmp, d)
        return meta
    except BaseException:
        if writer is not None:
            writer.abort()
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def ensure_stage(record, use, project):
    """确保这一镜的产物存在且校验通过；返回 {shot,take,fingerprint,sha256,frames,dir,reused,synthesized,meta}。"""
    project = Path(project)
    inputs = stage_inputs(record, use, project)
    fp = fingerprint_of(inputs)
    fps, W, H = resolve_format(record)
    length = int(use.get("len"))
    hold = int(use.get("hold", 0) or 0)
    frames = length + hold
    if length < 1:
        raise CtvError(f"镜头「{use.get('shot')}」的 len 必须 >= 1。")
    d = stage_dir(project, fp)
    meta = _check_existing(d, fp, frames, W, H, fps)
    if meta is not None:
        return {
            "shot": use.get("shot"), "take": use.get("take"),
            "fingerprint": fp, "sha256": meta["sha256"], "frames": frames,
            "dir": str(d), "reused": True, "synthesized": False, "meta": meta,
        }
    render = render_record_shot(record, use, project)
    meta = _write_stage(d, fp, render, W, H, fps, frames)
    return {
        "shot": use.get("shot"), "take": use.get("take"),
        "fingerprint": fp, "sha256": meta["sha256"], "frames": frames,
        "dir": str(d), "reused": False, "synthesized": True, "meta": meta,
    }


def _synth_jobs(n: int) -> int:
    """单镜合成同时做几镜：默认 min(4, CPU/4)，环境变量 CTV_STAGE_JOBS 可改（1 = 串行）。"""
    if n <= 1:
        return 1
    env = os.environ.get("CTV_STAGE_JOBS")
    if env:
        try:
            return max(1, min(int(env), n))
        except ValueError:
            pass
    return max(1, min(4, (os.cpu_count() or 4) // 4, n))


def build_stages(record, project, log=None, clock=None, defer_verify: bool = False, rebuild=()):
    """把记录生效顺序里每一镜的单镜产物准备好；返回汇总和逐镜结果。
    defer_verify=True（assemble 用）：复用的产物先只核 stage.json，内容哈希在拼接读回时顺手核，
    逐镜结果带 deferred=True；rebuild 里的输入指纹不认盘上的产物，重新合成（拼接核出坏产物后用）。"""
    t_prep = time.perf_counter()
    eff = record_mod.effective(record)
    if eff["problems"]:
        raise CtvError("记录不能合成：\n  - " + "\n  - ".join(eff["problems"]))
    seq = eff["sequence"]
    if not seq:
        raise CtvError("记录里 sequence 是空的，没有镜头可合成。")
    project = Path(project)
    fps, W, H = resolve_format(record)

    prepared = []
    for use in seq:
        inputs = stage_inputs(record, use, project)
        fp = fingerprint_of(inputs)
        frames = int(use["len"]) + int(use.get("hold", 0) or 0)
        prepared.append((use, fp, frames))
    if clock is not None:
        clock.add("stage.prepare", time.perf_counter() - t_prep)

    # 先并行校验盘上已有产物（输入指纹对上且产物重算哈希对上才复用）
    t_verify = time.perf_counter()
    candidates = []
    for idx, (use, fp, frames) in enumerate(prepared):
        d = stage_dir(project, fp)
        if d.is_dir() and fp not in rebuild:
            candidates.append((idx, d, fp, frames))

    verified = {}
    if candidates and defer_verify:
        for idx, d, fp, frames in candidates:
            verified[idx] = _check_existing(d, fp, frames, W, H, fps, read=False)
    elif candidates:
        def check_one(item):
            idx, d, fp, frames = item
            return idx, _check_existing(d, fp, frames, W, H, fps)

        if len(candidates) > 1:
            workers = min(8, len(candidates))
            with ThreadPoolExecutor(max_workers=workers) as ex:
                for idx, meta in ex.map(check_one, candidates):
                    verified[idx] = meta
        else:
            idx, meta = check_one(candidates[0])
            verified[idx] = meta
    if clock is not None:
        clock.add("stage.verify", time.perf_counter() - t_verify, len(candidates))

    # 要新合的指纹（去重，按首次出现的顺序）并行合成：每镜只取决于记录里它自己的取值，互不影响，
    # 并行不改任何一帧；产物各写各的临时目录，写完才改名进位。
    ok_fps = {prepared[i][1] for i, m in verified.items() if m is not None}
    to_make = {}
    for use, fp, frames in prepared:
        if fp not in ok_fps and fp not in to_make:
            to_make[fp] = (use, frames)
    made = {}

    def make_one(fp):
        use, frames = to_make[fp]
        t_src = time.perf_counter()
        render = render_record_shot(record, use, project)
        if clock is not None:
            clock.add("stage.screen_prep", time.perf_counter() - t_src)
        return _write_stage(stage_dir(project, fp), fp, render, W, H, fps, frames, clock=clock,
                            inline_hash=defer_verify)

    jobs = _synth_jobs(len(to_make))
    if jobs > 1:
        t_par = time.perf_counter()
        with ThreadPoolExecutor(max_workers=jobs) as ex:
            futs = {fp: ex.submit(make_one, fp) for fp in to_make}
            first_err = None
            for fp, fut in futs.items():
                try:
                    made[fp] = fut.result()
                except BaseException as exc:   # 等别的做完再报第一个错（各自已清掉自己的临时目录）
                    if first_err is None:
                        first_err = exc
            if first_err is not None:
                raise first_err
        if clock is not None:
            clock.add("stage.parallel_wall", time.perf_counter() - t_par, len(to_make))

    shots_out = []
    synth_count = 0
    reuse_count = 0
    done = {}
    deferred = set()
    for idx, (use, fp, frames) in enumerate(prepared):
        d = stage_dir(project, fp)
        meta = done.get(fp)
        if meta is None and verified.get(idx) is not None and fp not in done:
            meta = verified[idx]
            if defer_verify:
                deferred.add(fp)
        if meta is not None:
            entry = {
                "shot": use.get("shot"), "take": use.get("take"),
                "fingerprint": fp, "sha256": meta["sha256"], "frames": frames,
                "dir": str(d), "reused": True, "synthesized": False, "meta": meta,
                "deferred": fp in deferred,
            }
            done[fp] = meta
            reuse_count += 1
        else:
            if fp in done:
                meta = done[fp]
                entry = {
                    "shot": use.get("shot"), "take": use.get("take"),
                    "fingerprint": fp, "sha256": meta["sha256"], "frames": frames,
                    "dir": str(d), "reused": True, "synthesized": False, "meta": meta,
                    "deferred": fp in deferred,
                }
                reuse_count += 1
            else:
                meta = made.get(fp)
                if meta is None:
                    meta = make_one(fp)
                if defer_verify:
                    deferred.add(fp)   # 合成哈希是边写边算的：拼接读回时核一遍
                entry = {
                    "shot": use.get("shot"), "take": use.get("take"),
                    "fingerprint": fp, "sha256": meta["sha256"], "frames": frames,
                    "dir": str(d), "reused": False, "synthesized": True, "meta": meta,
                    "deferred": fp in deferred,
                }
                done[fp] = meta
                synth_count += 1
        shots_out.append(entry)
        if log is not None:
            who = "复用" if entry["reused"] else "新合"
            log(f"  {entry['shot']:<8} {who} 指纹 {fp[:12]} 合成哈希 {entry['sha256'][:12]}（{frames} 帧）")
    return {
        "shots": shots_out,
        "synthesized": synth_count,
        "reused": reuse_count,
        "fps": fps,
        "size": [W, H],
        "frames": sum(e["frames"] for e in shots_out),
    }


# ---------------------------------------------------------------- CLI
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="单镜合成落盘：按记录的生效结果合成每一镜，16 位 FFV1 产物带指纹与哈希。",
        formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("record", help="项目目录 / edit/record.json")
    ap.add_argument("--hashes-out", default=None,
                    help="顺手写一份 {镜头: {sha256}} 的哈希文件（供 record.py check）")
    ap.add_argument("--json", action="store_true", help="只打印 JSON 汇总")
    a = ap.parse_args(argv)
    project, rec = load_record_input(a.record)
    lines = []
    res = build_stages(rec, project, log=None if a.json else lines.append)
    if a.hashes_out:
        out = {sh["shot"]: {"sha256": sh["sha256"]} for sh in res["shots"]}
        _write_json_atomic(Path(a.hashes_out).expanduser(), out)
    if a.json:
        print(json.dumps({
            "synthesized": res["synthesized"],
            "reused": res["reused"],
            "fps": res["fps"],
            "size": res["size"],
            "frames": res["frames"],
            "shots": [{
                "shot": sh["shot"], "take": sh["take"], "fingerprint": sh["fingerprint"],
                "sha256": sh["sha256"], "frames": sh["frames"],
                "dir": sh["dir"], "reused": sh["reused"], "synthesized": sh["synthesized"],
            } for sh in res["shots"]],
        }, ensure_ascii=False, indent=1))
    else:
        for line in lines:
            print(line)
        print(f"单镜合成：新合 {res['synthesized']} 镜，复用 {res['reused']} 镜；"
              f"产物根目录：{stage_root(project)}")
    return 0


if __name__ == "__main__":
    run_main(main)
