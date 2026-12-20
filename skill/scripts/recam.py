#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless"]
# ///
"""recam.py — 按机位变化把原画面重投影到新机位：出重投影图、破洞遮罩、灰白模和补全提示词。

用法：
  recam.py --image <图> --depth <16 位深度 PNG> --camera '<json>' --out-dir <目录>
           [--scene "<这一镜的内容，一句话>"] [--style "<画风句>"] [--hfov 55]

深度图来自 depth.py（16 位灰度 PNG，近处亮）：
  v = q / 65535；d = k * v / (1 - v)（k = 1.0，原始相对逆深度，越大越近）
  Z = Z0 * (median(d) + eps) / (d + eps)（Z0 = 10，eps = 0.05，任意场景单位）。

机位变化 camera（JSON，四个键都可省，默认原机位）：
  {"right": <度，正 = 机位绕主体向右，默认 0>,
   "up": <度，正 = 机位升高俯拍，负 = 降低仰拍，默认 0>,
   "back": <距离倍数，1 = 不变，>1 后退，<1 推近，默认 1>,
   "pivot": [u, v]}  # 绕着的点在画面里的位置，0..1，默认 [0.5, 0.5]
  边界：right ∈ [-90, 90]，up ∈ [-60, 60]，back ∈ [0.3, 3.0]，pivot 两项 ∈ [0, 1]；越界报错。
  视场角：水平 55°（HFOV_DEG 常量，--hfov 可改）；焦距 F = (W/2) / tan(HFOV/2)。
  pivot 深度：取该点周围 9x9 像素深度中位数，得到绕转的 3D 点。

机位公式（世界 = 原相机坐标：x 右、y 下、z 前；原相机 C0=0、R0=I）：
  以 pivot 的 3D 点为球心做球面轨道（同 three.js OrbitControls 的意思）：
    v0 = C0 - P；半径 r = |v0| * back
    仰角 elev = atan2(-v0.y, |v0.xz|) + up（up 正 = 机位升高、俯拍；负 = 降低、仰拍）
    方位：水平方向绕世界竖直轴（向上 = -y）转 right 度（right 正 = 机位向右绕）
    C = P + r * (cos(elev)*h + (-sin(elev))*ŷ)，h = 转后的水平单位方向
    R = look_at(C, P)（相机始终对准 pivot，pivot 落在新画面正中）
    三者都默认（right=0, up=0, back=1）时 C=0、R=I（原机位，重投影等于原图）。
  试验三个机位对应：右绕 25° / 降低仰拍 15°（up=-15）/ 后退 1.5×。

输出（<out-dir>）：
  reproj.png   重投影图（破洞留黑）
  mask.png     破洞遮罩（破洞白 255，非破洞黑 0）
  white.png    新机位下的灰白模（深度当浮雕，Lambert 明暗；没有几何处用浅灰底）
  prompt.txt   图像补全提示词（图1 = 重投影图，图2 = 原画面；机位用大白话写进去）
  report.json  破洞率、主体（pivot 周边采样方块）位置和大小的变化、用的参数

退出码：0 成功；1 参数/文件错误；130 被中断。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import cv2 as cv
import numpy as np

# ---------------------------------------------------------------- 常量（约定，写死在文档和 meta 里）
HFOV_DEG = 55.0
Z0 = 10.0
EPS_D = 0.05
DEPTH_K = 1.0
DEPTH_MAX = 65535
NEAR = 0.05
SPLAT = 2

RIGHT_LIMIT = 90.0
UP_LIMIT = 60.0
BACK_MIN = 0.3
BACK_MAX = 3.0
HFOV_MIN = 10.0
HFOV_MAX = 120.0

PIVOT_WINDOW = 9
PATCH_FRAC = 0.03

UP_WORLD = np.array([0.0, -1.0, 0.0], dtype=np.float64)  # 画面 y 向下，世界"上"是 -y

WHITE_BG = 0.94
WHITE_BASE = 0.80
WHITE_AMB = 0.30
WHITE_LIGHT = np.array([-0.35, -0.60, -0.72], dtype=np.float64)


class RecamError(Exception):
    """给人看的错误。"""


# ---------------------------------------------------------------- 机位参数
def _num(v, name: str) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise RecamError(f"camera.{name} 必须是数字，拿到 {v!r}")
    x = float(v)
    if not math.isfinite(x):
        raise RecamError(f"camera.{name} 必须是有限数字，拿到 {v!r}")
    return x


def parse_camera(obj, *, allow_json_str: bool = True) -> dict:
    """校验并补全机位变化；越界或类型不对报 RecamError。"""
    if allow_json_str and isinstance(obj, str):
        try:
            obj = json.loads(obj)
        except json.JSONDecodeError as e:
            raise RecamError(f"--camera 不是合法 JSON：{e}。示例：'{{\"right\":25,\"up\":0,\"back\":1}}'") from e
    if obj is None:
        obj = {}
    if not isinstance(obj, dict):
        raise RecamError(f"camera 必须是 JSON 对象（花括号），拿到 {type(obj).__name__}")
    allowed = {"right", "up", "back", "pivot"}
    unknown = sorted(set(obj) - allowed)
    if unknown:
        raise RecamError(f"camera 里有不认识的键：{', '.join(unknown)}；只认 {', '.join(sorted(allowed))}")
    right = _num(obj.get("right", 0.0), "right")
    up = _num(obj.get("up", 0.0), "up")
    back = _num(obj.get("back", 1.0), "back")
    if not (-RIGHT_LIMIT <= right <= RIGHT_LIMIT):
        raise RecamError(f"camera.right = {right:g} 越界：允许 {-RIGHT_LIMIT:g} 到 {RIGHT_LIMIT:g} 度")
    if not (-UP_LIMIT <= up <= UP_LIMIT):
        raise RecamError(f"camera.up = {up:g} 越界：允许 {-UP_LIMIT:g} 到 {UP_LIMIT:g} 度")
    if not (BACK_MIN <= back <= BACK_MAX):
        raise RecamError(f"camera.back = {back:g} 越界：允许 {BACK_MIN:g} 到 {BACK_MAX:g} 倍")
    pivot_in = obj.get("pivot", [0.5, 0.5])
    if not isinstance(pivot_in, (list, tuple)) or len(pivot_in) != 2:
        raise RecamError(f"camera.pivot 必须是 [u, v] 两个数（0 到 1），拿到 {pivot_in!r}")
    pu = _num(pivot_in[0], "pivot[0]")
    pv = _num(pivot_in[1], "pivot[1]")
    if not (0.0 <= pu <= 1.0 and 0.0 <= pv <= 1.0):
        raise RecamError(f"camera.pivot = [{pu:g}, {pv:g}] 越界：u、v 都要在 0 到 1 之间")
    return {"right": right, "up": up, "back": back, "pivot": [pu, pv]}


def is_identity(cam: dict) -> bool:
    return cam["right"] == 0.0 and cam["up"] == 0.0 and cam["back"] == 1.0


# ---------------------------------------------------------------- 深度与几何
def decode_depth(q: np.ndarray, k: float = DEPTH_K) -> np.ndarray:
    """16 位 PNG 值（depth.py 约定：近处亮）→ 相对逆深度 d（越大越近）。"""
    v = np.asarray(q, dtype=np.float32) / float(DEPTH_MAX)
    v = np.minimum(v, (DEPTH_MAX - 1) / DEPTH_MAX)
    return (float(k) * v / (1.0 - v)).astype(np.float32)


def encode_depth(d: np.ndarray, k: float = DEPTH_K) -> np.ndarray:
    """相对逆深度 → 16 位 PNG 值（近处亮），与 depth.py.encode_depth 同一约定（测试造合成深度用）。"""
    d = np.maximum(np.asarray(d, dtype=np.float32), 0.0)
    v = d / (d + float(k))
    return np.clip(np.rint(v * DEPTH_MAX), 0, DEPTH_MAX).astype(np.uint16)


def read_depth_png(path) -> np.ndarray:
    p = Path(path).expanduser()
    if not p.is_file():
        raise RecamError(f"找不到深度图：{p}")
    img = cv.imread(str(p), cv.IMREAD_UNCHANGED)
    if img is None:
        raise RecamError(f"读不了深度图：{p}")
    if img.ndim == 3:
        if img.shape[2] == 3 and np.array_equal(img[..., 0], img[..., 1]):
            img = img[..., 0]
        elif img.shape[2] == 4:
            img = img[..., 0]
        else:
            raise RecamError(f"深度图 {p} 是彩色图（{img.shape}），要 depth.py 输出的 16 位灰度 PNG")
    if img.dtype != np.uint16:
        raise RecamError(
            f"深度图 {p} 是 {img.dtype}，不是 16 位 PNG；先用 depth.py 生成 16 位深度图"
        )
    return img


def depth_to_z(d: np.ndarray, d_med: float) -> np.ndarray:
    """相对逆深度 d → 场景深度 Z（越大越远）；pivot 归一化到 Z0 附近。"""
    return (Z0 * (float(d_med) + EPS_D) / (np.asarray(d, dtype=np.float32) + EPS_D)).astype(np.float32)


def focal_px(w: int, hfov_deg: float = HFOV_DEG) -> float:
    return (w / 2.0) / math.tan(math.radians(hfov_deg / 2.0))


def pivot_pixel(cam: dict, w: int, h: int) -> tuple[int, int]:
    """pivot 归一化坐标 [u, v]（0..1）→ 像素中心坐标（与 pivot_point 里的 (px+0.5)/w 一致）。"""
    pu, pv = cam["pivot"]
    px = min(w - 1, max(0, int(round(pu * w - 0.5))))
    py = min(h - 1, max(0, int(round(pv * h - 0.5))))
    return px, py


def pivot_point(d: np.ndarray, cam: dict, w: int, h: int, f: float) -> tuple[np.ndarray, dict]:
    """pivot 附近 9x9 像素深度中位数 → 绕转的 3D 点 P。"""
    px, py = pivot_pixel(cam, w, h)
    r = PIVOT_WINDOW // 2
    x0, x1 = max(0, px - r), min(w, px + r + 1)
    y0, y1 = max(0, py - r), min(h, py + r + 1)
    win = d[y0:y1, x0:x1]
    d_med = float(np.median(d))
    d_loc = float(np.median(win))
    zloc = float(depth_to_z(np.float32(d_loc), d_med))
    cx, cy = w / 2.0, h / 2.0
    p = np.array([(px + 0.5 - cx) / f * zloc, (py + 0.5 - cy) / f * zloc, zloc], dtype=np.float64)
    info = {
        "pivot_pixel": [int(px), int(py)],
        "pivot_window_px": [int(x0), int(y0), int(x1), int(y1)],
        "pivot_depth_raw": round(d_loc, 6),
        "depth_median_raw": round(d_med, 6),
        "pivot_xyz": [round(float(v), 5) for v in p],
    }
    return p, info


def _rot_axis(axis, deg: float) -> np.ndarray:
    axis = np.asarray(axis, dtype=np.float64)
    axis = axis / np.linalg.norm(axis)
    th = math.radians(deg)
    K = np.array(
        [[0.0, -axis[2], axis[1]], [axis[2], 0.0, -axis[0]], [-axis[1], axis[0], 0.0]], dtype=np.float64
    )
    return np.eye(3) + math.sin(th) * K + (1.0 - math.cos(th)) * (K @ K)


def _rx(deg: float) -> np.ndarray:
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.array([[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]], dtype=np.float64)


def look_at(C, target, up_world=UP_WORLD) -> np.ndarray:
    """相机 R（行 = 相机轴：右、下、光轴），世界坐标与世界 y 向下。"""
    C = np.asarray(C, dtype=np.float64)
    target = np.asarray(target, dtype=np.float64)
    f = target - C
    f /= np.linalg.norm(f)
    up = np.asarray(up_world, dtype=np.float64)
    x = np.cross(f, up)
    n = np.linalg.norm(x)
    if n < 1e-9:
        raise RecamError("机位俯仰 ±90 度：look_at 失去参考方向，把 up 改小一点")
    x /= n
    y = np.cross(f, x)
    return np.stack([x, y, f], axis=0)


def camera_pose(pivot: np.ndarray, cam: dict) -> tuple[np.ndarray, np.ndarray]:
    """按机位变化算新机位 (C, R)：绕 pivot 的球面轨道（与 three.js OrbitControls 同义）。

    - back 改距离半径；right 绕竖直轴转方位角（正 = 机位向右）；up 改仰角（正 = 机位升高俯拍）。
    - 相机始终对准 pivot（pivot 落在新画面正中）；三者为默认时原样不动（C=0, R=I）。
    """
    P = np.asarray(pivot, dtype=np.float64)
    C0 = np.zeros(3)
    right, up, back = cam["right"], cam["up"], cam["back"]
    if is_identity(cam):
        return C0.copy(), np.eye(3)
    v = C0 - P
    r = float(np.linalg.norm(v))
    if r < 1e-9:
        raise RecamError("pivot 深度点落在原相机位置（Z 约 0）：换一个 pivot 像素")
    r *= back
    xz = np.array([v[0], 0.0, v[2]], dtype=np.float64)
    rh = float(np.linalg.norm(xz))
    if rh < 1e-9:
        # 正上方/正下方的极端情况：以原光轴在水平面的方向作水平参考
        xz = np.array([0.0, 0.0, 1.0], dtype=np.float64)
        rh = 1.0
    h = xz / rh
    elev = math.atan2(-v[1], rh)  # 机位在 pivot 水平面以上为正
    elev = max(-math.radians(89.0), min(math.radians(89.0), elev + math.radians(up)))
    h = _rot_axis(UP_WORLD, right) @ h
    v_new = r * (math.cos(elev) * h + (-math.sin(elev)) * np.array([0.0, 1.0, 0.0]))
    C = P + v_new
    R = look_at(C, P)
    return C, R


def pose_meta(C, R, pivot) -> dict:
    C = np.asarray(C, dtype=np.float64)
    R = np.asarray(R, dtype=np.float64)
    d = float(np.linalg.norm(C - pivot))
    pitch = math.degrees(math.asin(max(-1.0, min(1.0, -R[2, 1]))))
    yaw = math.degrees(math.atan2(R[2, 0], R[2, 2]))
    return {
        "C": [round(float(x), 6) for x in C],
        "R": [[round(float(x), 7) for x in row] for row in R],
        "pitch_deg": round(pitch, 3),
        "yaw_deg": round(yaw, 3),
        "dist_to_pivot": round(d, 5),
    }


# ---------------------------------------------------------------- 重投影与白模
def _splat_indices(us, vs, zs, ok, w, h, splat=SPLAT):
    """把所有源点的 splat×splat 落点压到目标像素（每像素取最近 z 的源点）。返回 src_idx (h*w,) int32，-1=破洞。"""
    n = us.size
    if n == 0:
        return np.full(h * w, -1, dtype=np.int32)
    n_ok = int(ok.sum())
    if n_ok == 0:
        return np.full(h * w, -1, dtype=np.int32)
    n_off = splat * splat
    idx_all = np.empty(n_ok * n_off, dtype=np.int32)
    z_all = np.empty(n_ok * n_off, dtype=np.float32)
    src_all = np.empty(n_ok * n_off, dtype=np.int32)
    m = int(0)
    for dy in range(splat):
        for dx in range(splat):
            ux = us + dx
            vy = vs + dy
            mm = ok & (ux >= 0) & (ux < w) & (vy >= 0) & (vy < h)
            cnt = int(mm.sum())
            if cnt == 0:
                continue
            sl = slice(m, m + cnt)
            idx_all[sl] = (vy[mm].astype(np.int32) * w + ux[mm].astype(np.int32))
            z_all[sl] = zs[mm]
            src_all[sl] = np.nonzero(mm)[0].astype(np.int32)
            m += cnt
    if m == 0:
        return np.full(h * w, -1, dtype=np.int32)
    idx_all = idx_all[:m]
    z_all = z_all[:m]
    src_all = src_all[:m]
    order = np.argsort(z_all, kind="stable")
    idx_s = idx_all[order]
    src_s = src_all[order]
    uniq, first = np.unique(idx_s, return_index=True)
    win = np.full(h * w, -1, dtype=np.int32)
    win[uniq] = src_s[first]
    return win


def _depth_normals(P, Z):
    """由点云网格算法线（世界/原相机坐标），朝向原相机。"""
    h, w = Z.shape
    du = np.zeros_like(P)
    dv = np.zeros_like(P)
    du[:, 1:-1] = P[:, 2:] - P[:, :-2]
    du[:, 0] = P[:, 1] - P[:, 0]
    du[:, -1] = P[:, -1] - P[:, -2]
    dv[1:-1, :] = P[2:, :] - P[:-2, :]
    dv[0, :] = P[1, :] - P[0, :]
    dv[-1, :] = P[-1, :] - P[-2, :]
    n = np.cross(du, dv)
    ln = np.linalg.norm(n, axis=-1, keepdims=True)
    bad = ln[..., 0] < 1e-12
    ln = np.maximum(ln, 1e-12)
    n = n / ln
    # 朝向原相机（-P 方向）
    facing = (n * (-P)).sum(axis=-1)
    flip = facing < 0
    n[flip] *= -1.0
    # 深度跳变处（剪影边缘）法线不可靠，改成正对相机
    jump = np.zeros((h, w), dtype=bool)
    zr = Z[:, 1:] / np.maximum(Z[:, :-1], 1e-6)
    jump[:, :-1] |= zr > 1.35
    jump[:, 1:] |= zr < (1.0 / 1.35)
    zc = Z[1:, :] / np.maximum(Z[:-1, :], 1e-6)
    jump[:-1, :] |= zc > 1.35
    jump[1:, :] |= zc < (1.0 / 1.35)
    if jump.any():
        camdir = -P[jump]
        ln2 = np.linalg.norm(camdir, axis=-1, keepdims=True)
        n[jump] = camdir / np.maximum(ln2, 1e-12)
    n[bad] = np.array([0.0, 0.0, -1.0])
    return n.astype(np.float32)


def render_white(P, R, C, win, w, h) -> np.ndarray:
    """新机位下的灰白模：Lambert 明暗 + z-buffer；没有几何处浅灰底。"""
    normals = _depth_normals(P, np.asarray(P[..., 2], dtype=np.float32))
    flat = normals.reshape(-1, 3).astype(np.float64)
    pflat = P.reshape(-1, 3).astype(np.float64)
    C = np.asarray(C, dtype=np.float64)
    # 新相机坐标下的法线（世界 → 新相机）
    n_new = flat @ R.T
    view = C[None, :] - pflat
    vl = np.linalg.norm(view, axis=1, keepdims=True)
    view = view / np.maximum(vl, 1e-9)
    # 法线翻转朝相机（在新相机坐标也等价于世界坐标朝 C）
    facing = (flat * view).sum(axis=1)
    flip = facing < 0
    if flip.any():
        flat[flip] *= -1.0
        n_new[flip] *= -1.0
    head = np.maximum((n_new * view).sum(axis=1), 0.0)
    light = WHITE_LIGHT / np.linalg.norm(WHITE_LIGHT)
    lam = np.maximum((flat * light[None, :]).sum(axis=1), 0.0)
    shade = WHITE_AMB + (1.0 - WHITE_AMB) * (0.55 * head + 0.45 * lam)
    colf = np.clip(WHITE_BASE * shade, 0.0, 1.0)
    gray = np.clip(np.rint(colf * 255.0), 0, 255).astype(np.uint8)
    bg = int(round(WHITE_BG * 255.0))
    out = np.full((h * w, 3), bg, dtype=np.uint8)
    hit = win >= 0
    out[hit] = gray[win[hit], None]
    return out.reshape(h, w, 3)


def project_points(P, R, C, w, h, f):
    """3D 点 (N,3) → 新机位像素 u, v, z（相机空间）。"""
    C = np.asarray(C, dtype=np.float64)
    R = np.asarray(R, dtype=np.float64)
    Pc = (P - C) @ R.T
    z = Pc[:, 2]
    cx, cy = w / 2.0, h / 2.0
    zs = np.maximum(z, 1e-6)
    u = f * Pc[:, 0] / zs + cx
    v = f * Pc[:, 1] / zs + cy
    return u, v, z


def reproject_all(rgb, P, R, C, w, h, f, cam=None):
    """返回 (reproj RGB, hole mask bool, white RGB, win src index)。"""
    flat_p = P.reshape(-1, 3).astype(np.float64)
    u, v, z = project_points(flat_p, R, C, w, h, f)
    ok = z > NEAR
    # 0.001 像素偏移防浮点误差把正好落在整数边界的点 floor 到前一格
    us = np.floor(u + 1e-3).astype(np.int64)
    vs = np.floor(v + 1e-3).astype(np.int64)
    win = _splat_indices(us, vs, z.astype(np.float32), ok, w, h, SPLAT)
    if cam is not None and is_identity(cam):
        # 原机位：逐像素原样返回（不因浮点误差丢像素）
        win = np.arange(h * w, dtype=np.int32)
        reproj = rgb.copy()
        hole = np.zeros((h, w), dtype=bool)
    else:
        flat_rgb = rgb.reshape(-1, 3)
        hit = win >= 0
        reproj_flat = np.zeros((h * w, 3), dtype=np.uint8)
        reproj_flat[hit] = flat_rgb[win[hit]]
        hole = (~hit).reshape(h, w)
        reproj = reproj_flat.reshape(h, w, 3)
    white = render_white(P, R, C, win, w, h)
    return reproj, hole, white, win


def measure_subject(P, R, C, w, h, f, cam, target_px) -> dict:
    """pivot 周边方块投影到新机位，量位置和大小变化（主体代理）。"""
    px, py = target_px
    r = max(8, int(round(PATCH_FRAC * min(w, h))))
    x0, x1 = max(0, px - r), min(w, px + r + 1)
    y0, y1 = max(0, py - r), min(h, py + r + 1)
    patch = P[y0:y1, x0:x1].reshape(-1, 3).astype(np.float64)
    orig = {
        "patch_px": [int(x0), int(y0), int(x1), int(y1)],
        "cx": round((x0 + x1) / 2.0, 2),
        "cy": round((y0 + y1) / 2.0, 2),
        "center_uv": [round((x0 + x1) / 2.0 / w, 5), round((y0 + y1) / 2.0 / h, 5)],
        "w": int(x1 - x0),
        "h": int(y1 - y0),
    }
    u, v, z = project_points(patch, R, C, w, h, f)
    ok = (z > NEAR) & (u >= 0) & (u < w) & (v >= 0) & (v < h)
    vis = float(ok.mean()) if ok.size else 0.0
    if int(ok.sum()) >= 4:
        uu, vv = u[ok], v[ok]
        bx0, bx1 = float(uu.min()), float(uu.max())
        by0, by1 = float(vv.min()), float(vv.max())
        nw, nh = bx1 - bx0 + 1.0, by1 - by0 + 1.0
        new = {
            "bbox": [round(bx0, 2), round(by0, 2), round(bx1, 2), round(by1, 2)],
            "cx": round((bx0 + bx1) / 2.0, 2),
            "cy": round((by0 + by1) / 2.0, 2),
            "center_uv": [round((bx0 + bx1) / 2.0 / w, 5), round((by0 + by1) / 2.0 / h, 5)],
            "w": round(nw, 2),
            "h": round(nh, 2),
            "visible_fraction": round(vis, 4),
        }
        delta = {
            "dx_px": round(new["cx"] - orig["cx"], 2),
            "dy_px": round(new["cy"] - orig["cy"], 2),
            "center_uv_shift": [
                round(new["center_uv"][0] - orig["center_uv"][0], 5),
                round(new["center_uv"][1] - orig["center_uv"][1], 5),
            ],
            "width_ratio": round(nw / orig["w"], 4),
            "height_ratio": round(nh / orig["h"], 4),
            "area_ratio": round((nw * nh) / (orig["w"] * orig["h"]), 4),
        }
    else:
        new = None
        delta = None
    return {
        "method": f"pivot 周围 {x1 - x0}x{y1 - y0} 像素方块作主体代理，深度点云投影到新机位量包围框",
        "patch_half_px": int(r),
        "orig": orig,
        "new": new,
        "delta": delta,
    }


# ---------------------------------------------------------------- 提示词
def _fmt_num(x: float) -> str:
    s = f"{round(float(x), 1):g}"
    return s


def camera_phrase(cam: dict) -> str:
    """把机位用大白话写出来（用于提示词）。"""
    parts = []
    right, up, back = cam["right"], cam["up"], cam["back"]
    if abs(right) >= 0.05:
        parts.append(f"{'向右' if right > 0 else '向左'}绕了约 {_fmt_num(abs(right))} 度")
    if abs(up) >= 0.05:
        if up > 0:
            parts.append(f"升高约 {_fmt_num(up)} 度俯拍")
        else:
            parts.append(f"降低、向上仰拍约 {_fmt_num(abs(up))} 度")
    if abs(back - 1.0) >= 0.005:
        if back > 1:
            parts.append(f"后退到 {_fmt_num(back)} 倍距离（景别变宽）")
        else:
            parts.append(f"推近到 {_fmt_num(back)} 倍距离（景别变窄）")
    if not parts:
        return "机位基本不变"
    return "机位" + "、".join(parts) + "的新机位"


def build_prompt(cam: dict, w: int, h: int, scene: str | None, style: str | None) -> str:
    """照试验附录的补全提示词；scene/style 没给就省掉那句。"""
    desc = camera_phrase(cam)
    if desc == "机位基本不变":
        cam_part = "构图、透视、人物和主体的大小与位置一律以图1 为准（机位基本不变）"
    else:
        cam_part = f"构图、透视、人物和主体的大小与位置一律以图1 为准（{desc}）"
    g = math.gcd(w, h)
    ratio = f"{w // g}:{h // g}"
    ratio_text = "16:9 宽屏" if ratio == "16:9" else f"{ratio} 宽屏"
    s = (
        "图1 是把原画面重投影到新机位后的图（有黑边、破洞、拉伸条纹和重影）；"
        "图2 是原机位的原画面。请把图1 补全成一张干净、完整、新机位下的关键帧："
        f"{cam_part}，用图2 里同一人物、同一道具、同一场景、同一画风和配色补全图1 的黑边、破洞和拉伸处，"
        "并把被拉伸的物体画成正常比例。"
    )
    if scene:
        s += f"场景内容：{scene.strip()}。"
    if style:
        s += f" 画风：{style.strip()}。"
    s += f"保持 {ratio_text}。画面里不出现任何文字、字幕、水印或品牌标志。"
    return s


# ---------------------------------------------------------------- 主流程
def run_recam(
    image_path: str | Path,
    depth_path: str | Path,
    camera,
    out_dir: str | Path,
    *,
    scene: str | None = None,
    style: str | None = None,
    hfov_deg: float = HFOV_DEG,
) -> dict:
    """跑一遍 recam；返回 report dict（也写到 out_dir/report.json）。"""
    t0 = time.time()
    cam = parse_camera(camera)
    if not (HFOV_MIN <= float(hfov_deg) <= HFOV_MAX):
        raise RecamError(f"--hfov = {hfov_deg:g} 越界：允许 {HFOV_MIN:g} 到 {HFOV_MAX:g} 度")
    img_path = Path(image_path).expanduser()
    if not img_path.is_file():
        raise RecamError(f"找不到图片：{img_path}")
    bgr = cv.imread(str(img_path), cv.IMREAD_COLOR)
    if bgr is None:
        raise RecamError(f"读不了图片：{img_path}")
    rgb = cv.cvtColor(bgr, cv.COLOR_BGR2RGB)
    rgb = np.ascontiguousarray(rgb)
    h, w = rgb.shape[:2]

    q = read_depth_png(depth_path)
    if q.shape != (h, w):
        raise RecamError(f"深度图尺寸 {q.shape[1]}x{q.shape[0]} 和图片 {w}x{h} 不一致：同一张图先用 depth.py 出深度")
    d = decode_depth(q)
    d_med = float(np.median(d))
    out = Path(out_dir).expanduser()
    if out.exists() and not out.is_dir():
        raise RecamError(f"--out-dir 指向文件：{out}")
    out.mkdir(parents=True, exist_ok=True)

    f = focal_px(w, hfov_deg)
    p, pinfo = pivot_point(d, cam, w, h, f)
    Z = depth_to_z(d, d_med)
    cx, cy = w / 2.0, h / 2.0
    vv, uu = np.mgrid[0:h, 0:w]
    P = np.stack(
        [
            (uu.astype(np.float32) + 0.5 - cx) / f * Z,
            (vv.astype(np.float32) + 0.5 - cy) / f * Z,
            Z,
        ],
        axis=-1,
    ).astype(np.float32)

    C, R = camera_pose(p, cam)
    reproj, hole, white, win = reproject_all(rgb, P, R, C, w, h, f, cam)
    mask = (hole.astype(np.uint8) * 255)
    hole_frac = float(hole.mean())

    # 写图
    cv.imwrite(str(out / "reproj.png"), cv.cvtColor(reproj, cv.COLOR_RGB2BGR))
    cv.imwrite(str(out / "mask.png"), mask)
    cv.imwrite(str(out / "white.png"), cv.cvtColor(white, cv.COLOR_RGB2BGR))

    prompt = build_prompt(cam, w, h, scene, style)
    (out / "prompt.txt").write_text(prompt + "\n", encoding="utf-8")

    subject = measure_subject(P, R, C, w, h, f, cam, pinfo["pivot_pixel"])
    report = {
        "version": 1,
        "image": str(img_path.resolve()),
        "depth": str(Path(depth_path).expanduser().resolve()),
        "out_dir": str(out.resolve()),
        "image_size": [int(w), int(h)],
        "camera": cam,
        "parameters": {
            "hfov_deg": float(hfov_deg),
            "focal_px": round(float(f), 4),
            "z0": Z0,
            "eps_d": EPS_D,
            "depth_k": DEPTH_K,
            "splat": SPLAT,
            "near": NEAR,
            **pinfo,
        },
        "camera_pose": pose_meta(C, R, p),
        "hole_fraction": round(hole_frac, 6),
        "hole_pixels": int(hole.sum()),
        "subject": subject,
        "prompt": prompt,
        "outputs": {
            "reproj": str((out / "reproj.png").resolve()),
            "mask": str((out / "mask.png").resolve()),
            "white": str((out / "white.png").resolve()),
            "prompt": str((out / "prompt.txt").resolve()),
            "report": str((out / "report.json").resolve()),
        },
        "elapsed_s": round(time.time() - t0, 4),
    }
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="按机位变化重投影画面：出重投影图、破洞遮罩、灰白模和补全提示词。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument("--image", required=True, help="原画面（关键帧）")
    ap.add_argument("--depth", required=True, help="16 位深度 PNG（depth.py 输出）")
    ap.add_argument("--camera", required=True, help='机位变化 JSON，如 \'{"right":25,"up":0,"back":1,"pivot":[0.5,0.5]}\'')
    ap.add_argument("--out-dir", required=True, help="输出目录")
    ap.add_argument("--scene", help="这一镜的内容，一句话（写进提示词）")
    ap.add_argument("--style", help="画风句（写进提示词）")
    ap.add_argument("--hfov", type=float, default=HFOV_DEG, help=f"水平视场角，度（默认 {HFOV_DEG:g}）")
    a = ap.parse_args(argv)
    try:
        rep = run_recam(
            a.image,
            a.depth,
            a.camera,
            a.out_dir,
            scene=a.scene,
            style=a.style,
            hfov_deg=a.hfov,
        )
        print(
            f"完成：{rep['out_dir']}（{rep['image_size'][0]}x{rep['image_size'][1]}；"
            f"破洞率 {rep['hole_fraction'] * 100:.2f}%；机位 {camera_phrase(rep['camera'])}；"
            f"用时 {rep['elapsed_s']:.2f}s）"
        )
        return 0
    except RecamError as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("错误：被中断", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
