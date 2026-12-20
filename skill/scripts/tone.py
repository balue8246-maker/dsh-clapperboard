#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""tone.py — 色调对齐与共用的画面统计（EDIT-RECORD.md 第 4、5 节）。

两份用途只用这一份算法：
  1. `LabAligner` / Lab 统计：旧拼接单 `splice.py` 的跨版本色调对齐，以及接缝统计
     `seams.py` 共用的画面统计（`rgb_to_lab` / `immerkaer` / `frame_stats`）。
  2. 记录里拍法的 `tone`（`{gain:[r,g,b], offset:[r,g,b]}`）：按 RGB 三通道均值/标准差
     把新拍法对齐到同一镜正在用的那种拍法，产出线性增益和偏移，由 `stage.py` 套用。

坐标约定：所有统计都在 0..1 的 RGB 浮点上算（Lab 也是同一套归一化后的 cv 输入）。
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from _media import CtvError, Source, decode  # noqa: E402


# ---------------------------------------------------------------- 共用画面统计（seams.py 也用）
def rgb_to_lab(rgb8: np.ndarray) -> np.ndarray:
    """uint8 RGB → float32 Lab（0..100 / -127..127），和 seams.py 原来的量法一致。"""
    f = rgb8.astype(np.float32) / 255.0
    return cv.cvtColor(np.ascontiguousarray(f), cv.COLOR_RGB2Lab)


def immerkaer(gray: np.ndarray) -> float:
    """噪声标准差估计（0..255 尺度），只用梯度最低 40% 的平坦像素。"""
    M = np.float32([[1, -2, 1], [-2, 4, -2], [1, -2, 1]])
    r = np.abs(cv.filter2D(gray, cv.CV_32F, M))[1:-1, 1:-1]
    sm = cv.GaussianBlur(gray, (0, 0), 1.5)
    gm = np.hypot(cv.Sobel(sm, cv.CV_32F, 1, 0), cv.Sobel(sm, cv.CV_32F, 0, 1))[1:-1, 1:-1]
    flat = gm <= np.percentile(gm, 40)
    if flat.sum() < 100:
        flat = np.ones_like(flat)
    return float(np.sqrt(np.pi / 2) / 6 * r[flat].mean())


def frame_stats(rgb8: np.ndarray) -> dict:
    """一帧的亮度/对比/色度/锐度/颗粒统计（seams.py 逐剪点量接缝用的同一份）。"""
    lab = rgb_to_lab(rgb8)
    gray = cv.cvtColor(rgb8, cv.COLOR_RGB2GRAY).astype(np.float32)
    half = cv.resize(gray, (gray.shape[1] // 2, gray.shape[0] // 2), interpolation=cv.INTER_AREA)
    return dict(L=float(lab[..., 0].mean()), Lstd=float(lab[..., 0].std()),
                C=float(np.hypot(lab[..., 1], lab[..., 2]).mean()),
                sharp=float(cv.Laplacian(half, cv.CV_32F).var()), grain=immerkaer(gray))


# ---------------------------------------------------------------- Lab 统计与对齐（旧拼接单）
def lab_stats_accumulator():
    """逐帧累加 Lab 全像素一/二阶矩；返回 (add, result, moments)。"""
    s = np.zeros(3, dtype=np.float64)
    ss = np.zeros(3, dtype=np.float64)
    n = 0

    def add(lab: np.ndarray):
        nonlocal s, ss, n
        lf = lab.reshape(-1, 3).astype(np.float64)
        s += lf.sum(axis=0)
        ss += (lf * lf).sum(axis=0)
        n += lf.shape[0]

    def result() -> dict:
        return stats_of_moments(s, ss, n)

    def moments() -> tuple[np.ndarray, np.ndarray, int]:
        return s.copy(), ss.copy(), n

    return add, result, moments


def stats_of_moments(s: np.ndarray, ss: np.ndarray, n: int) -> dict:
    if n <= 0:
        return {"mean": [0.0, 0.0, 0.0], "std": [0.0, 0.0, 0.0]}
    mean = s / n
    var = np.maximum(ss / n - mean * mean, 0.0)
    std = np.sqrt(var)
    return {
        "mean": [round(float(x), 4) for x in mean],
        "std": [round(float(x), 4) for x in std],
    }


def merge_moments(parts) -> tuple[np.ndarray, np.ndarray, int]:
    s = np.zeros(3, dtype=np.float64)
    ss = np.zeros(3, dtype=np.float64)
    n = 0
    for ps, pss, pn in parts:
        s += ps
        ss += pss
        n += int(pn)
    return s, ss, n


def lab_scalar(lab: np.ndarray) -> tuple[float, float]:
    return float(lab[..., 0].mean()), float(np.hypot(lab[..., 1], lab[..., 2]).mean())


class LabAligner:
    """把一段片子的 Lab 全像素均值/标准差逐通道对到参考段上（同 cb-seamtest 办法四）。"""

    def __init__(self, before: dict, reference: dict):
        self.sd_src = np.array(before["std"], dtype=np.float32)
        self.mu_src = np.array(before["mean"], dtype=np.float32)
        self.sd_ref = np.array(reference["std"], dtype=np.float32)
        self.mu_ref = np.array(reference["mean"], dtype=np.float32)

    def apply(self, rgb8: np.ndarray) -> np.ndarray:
        lab = rgb_to_lab(rgb8)
        lab2 = (lab - self.mu_src) / np.maximum(self.sd_src, 1e-6) * self.sd_ref + self.mu_ref
        lab2[..., 0] = np.clip(lab2[..., 0], 0.0, 100.0)
        lab2[..., 1:] = np.clip(lab2[..., 1:], -127.0, 127.0)
        rgb = cv.cvtColor(np.ascontiguousarray(lab2, dtype=np.float32), cv.COLOR_Lab2RGB)
        return np.uint8(np.rint(np.clip(rgb, 0.0, 1.0) * 255.0))


def stats_from_video_range(path: Path, in_f: int, out_f: int, label: str) -> dict:
    """直接解码 [in_f, out_f) 视频帧，汇总 Lab 全像素均值/方差。"""
    s = np.zeros(3, dtype=np.float64)
    ss = np.zeros(3, dtype=np.float64)
    n = 0
    gen = decode(path, pix="rgb24", max_frames=out_f)
    try:
        for idx, frame in enumerate(gen):
            if idx < in_f:
                continue
            lab = rgb_to_lab(frame)
            lf = lab.reshape(-1, 3).astype(np.float64)
            s += lf.sum(axis=0)
            ss += (lf * lf).sum(axis=0)
            n += lf.shape[0]
            if idx == out_f - 1:
                break
    finally:
        gen.close()
    if n <= 0:
        raise CtvError(f"{label}参考取不到：解码不到 [{in_f}, {out_f}) 的帧")
    return stats_of_moments(s, ss, n)


# ---------------------------------------------------------------- RGB 统计与拍法 tone（记录路）
def rgb_stats_accumulator():
    """逐帧累加 0..1 RGB 三通道一/二阶矩；返回 (add, result, moments)。"""
    s = np.zeros(3, dtype=np.float64)
    ss = np.zeros(3, dtype=np.float64)
    n = 0

    def add(rgb) -> None:
        nonlocal s, ss, n
        arr = np.asarray(rgb)
        if arr.ndim == 3:
            if arr.shape[2] == 4:
                arr = arr[..., :3]
            f = arr.astype(np.float32).reshape(-1, 3).astype(np.float64)
            if arr.dtype == np.uint8:
                f /= 255.0
        else:
            f = arr.astype(np.float64).reshape(-1, 3)
        s += f.sum(axis=0)
        ss += (f * f).sum(axis=0)
        n += f.shape[0]

    def result() -> dict:
        return rgb_stats_of_moments(s, ss, n)

    def moments() -> tuple[np.ndarray, np.ndarray, int]:
        return s.copy(), ss.copy(), n

    return add, result, moments


def rgb_stats_of_moments(s: np.ndarray, ss: np.ndarray, n: int) -> dict:
    if n <= 0:
        return {"mean": [0.0, 0.0, 0.0], "std": [0.0, 0.0, 0.0]}
    mean = s / n
    var = np.maximum(ss / n - mean * mean, 0.0)
    std = np.sqrt(var)
    return {"mean": [float(x) for x in mean], "std": [float(x) for x in std]}


def rgb_stats_source(path, in_: int, out: int, fps: float, seq_fps=None, label: str = "") -> dict:
    """按项目取帧法读原件 [in_, out) 的 RGB 统计（0..1 尺度）。"""
    src = Source(path, fps, seq_fps=seq_fps, want_alpha=False)
    length = int(out) - int(in_)
    if length < 1:
        raise CtvError(f"{label or path}: 色调对齐区间为空 [{in_}, {out})。")
    add, result, _ = rgb_stats_accumulator()
    for fr in src.frames_range(int(in_), int(out), length, 0, label=label):
        add(fr)
    st = result()
    if not any(st["mean"]) and not any(st["std"]):
        # 全 0 可能是真的黑帧；只要读过帧就仍可用，Source 在空区间会报错，这里不额外判断
        pass
    return st


def _tone_pair(tone):
    """取 tone 的 (gain, offset)，没有（None）返回恒等。"""
    if tone is None:
        return np.ones(3, dtype=np.float64), np.zeros(3, dtype=np.float64)
    if isinstance(tone, (list, tuple)) and len(tone) == 6:
        return np.asarray(tone[:3], dtype=np.float64), np.asarray(tone[3:], dtype=np.float64)
    if isinstance(tone, dict):
        g = tone.get("gain", tone.get("gains", 1.0))
        o = tone.get("offset", tone.get("offsets", 0.0))
        g = np.asarray([g, g, g] if np.ndim(g) == 0 else g, dtype=np.float64)
        o = np.asarray([o, o, o] if np.ndim(o) == 0 else o, dtype=np.float64)
        if g.shape == (3,) and o.shape == (3,):
            return g, o
    raise CtvError(f"tone 格式不认识：{tone!r}；要写成 {{gain:[r,g,b], offset:[r,g,b]}} 或 6 个数。")


def apply_tone_to_stats(stats: dict, tone) -> dict:
    """把已经套在拍法上的 tone 算进它的统计：mean' = mean*g + o，std' = std*|g|。"""
    if tone is None:
        return {"mean": list(stats["mean"]), "std": list(stats["std"])}
    g, o = _tone_pair(tone)
    mean = np.asarray(stats["mean"], dtype=np.float64) * g + o
    std = np.asarray(stats["std"], dtype=np.float64) * np.abs(g)
    return {"mean": [float(x) for x in mean], "std": [float(x) for x in std]}


def _clean_num(x, ndigits=6) -> float:
    v = round(float(x), ndigits)
    return 0.0 if v == 0 else v


def fit_tone(src_stats: dict, ref_stats: dict, ndigits: int = 6) -> dict:
    """把源统计对成参考统计的线性增益/偏移：gain=std_ref/std_src，offset=mean_ref-gain*mean_src。"""
    mu_s = np.asarray(src_stats["mean"], dtype=np.float64)
    sd_s = np.asarray(src_stats["std"], dtype=np.float64)
    mu_r = np.asarray(ref_stats["mean"], dtype=np.float64)
    sd_r = np.asarray(ref_stats["std"], dtype=np.float64)
    gain = np.ones(3, dtype=np.float64)
    for i in range(3):
        if sd_s[i] <= 1e-9 and sd_r[i] <= 1e-9:
            gain[i] = 1.0
        elif sd_s[i] <= 1e-9:
            gain[i] = 1.0
        elif sd_r[i] <= 1e-9:
            gain[i] = 0.0
        else:
            gain[i] = float(np.clip(sd_r[i] / sd_s[i], 1e-4, 1e4))
    offset = mu_r - gain * mu_s
    return {
        "gain": [_clean_num(x, ndigits) for x in gain],
        "offset": [_clean_num(x, ndigits) for x in offset],
    }


def align_plate_tone(src_path, src_plate: dict, ref_path, ref_plate: dict, fps: float,
                     src_seq_fps=None, ref_seq_fps=None, ref_tone=None,
                     src_label: str = "", ref_label: str = "") -> dict:
    """登记新拍法时算一次：新拍法的原件区间对齐到同一镜正在用的拍法的原件区间。"""
    src_stats = rgb_stats_source(
        src_path, int(src_plate["in"]), int(src_plate["out"]), fps,
        seq_fps=src_seq_fps, label=src_label,
    )
    ref_stats = rgb_stats_source(
        ref_path, int(ref_plate["in"]), int(ref_plate["out"]), fps,
        seq_fps=ref_seq_fps, label=ref_label,
    )
    ref_stats = apply_tone_to_stats(ref_stats, ref_tone)
    return fit_tone(src_stats, ref_stats)
