"""C · warm paper, umber key lines and mint window lights. RGB in and out."""
from functools import lru_cache

import cv2
import numpy as np


def _ramp(x, lo, hi):
    u = np.clip((x - lo) / (hi - lo), 0, 1)
    return u * u * (3 - 2 * u)


def _mix(base, color, weight):
    return base + (np.asarray(color, np.float32) - base) * weight[..., None]


@lru_cache(maxsize=1)
def _paper(h, w):
    # One sheet for the entire take, including out-of-order renders.
    rng = np.random.default_rng(120)
    tooth = rng.standard_normal((h, w), dtype=np.float32)
    fibers = cv2.GaussianBlur(tooth, (7, 3), 1.6, sigmaY=.65)
    pulp = rng.standard_normal((h // 8 + 1, w // 8 + 1), dtype=np.float32)
    return 4.3 * tooth + 8 * fibers + 3.1 * cv2.resize(pulp, (w, h))


def paint(rgb: np.ndarray, t: float, strength: float = 1.0) -> np.ndarray:
    """Paint one uint8 RGB frame at normalized film time t. Strength 0 keeps the source."""
    strength = float(np.clip(strength, 0, 1))
    if not strength:
        return rgb.copy()
    h, w = rgb.shape[:2]
    scale = max(.6, h / 810)
    flat = cv2.bilateralFilter(rgb, 5, 27, 2)
    r, g, b = cv2.split(flat.astype(np.float32))
    value = cv2.transform(flat, np.array([[.25, .52, .23]], np.float32))
    y = value.astype(np.float32)

    # Fixed exposure across cuts. The middle wash drifts from #E0A675 to #D79E72.
    ground = np.array([224, 166, 117]) - float(np.clip(t, 0, 1)) * np.array([9, 8, 3])
    stops = [0, 25, 53, 79, 113, 147, 197, 255]
    colors = np.array([(47, 34, 34), (76, 62, 57), (144, 104, 84), ground - 11,
                       ground, ground + 14, (246, 211, 164), (255, 253, 241)])
    lut = np.array([np.interp(np.arange(256), stops, c) for c in colors.T], np.float32)
    violet = _ramp(b - g, 24, 56) * (1 - _ramp(g - r, 3, 24))
    tone = y + 37 * violet * (1 - _ramp(y, 61, 120))
    out = lut.T[tone.astype(np.uint8)]

    # Slate in the shaded roofs, sage foliage, vermilion postal mark and ivory folds.
    slate = _ramp(b - r, 16, 60) * (1 - _ramp(tone, 45, 80))
    out = _mix(out, tone[..., None] * 1.2 + np.array([39, 41, 45], np.float32), .8 * slate)
    leaf = _ramp(g - r, 6, 37) * _ramp(g - b, -18, 20)
    out = _mix(out, .6 * y[..., None] + np.array([55, 68, 48], np.float32), .85 * leaf)
    red = _ramp(r - g - .9 * (g - b), 38, 87) * _ramp(r - b, 30, 65)
    out = _mix(out, flat, np.maximum(red, _ramp(y, 163, 218)))
    ivory = _ramp(y, 83, 132) * (1 - _ramp(np.abs(r - b), 17, 65))
    folds = (y[..., None] - 132) * .47 + np.array([230, 218, 194], np.float32)
    out = _mix(out, folds, ivory * (1 - _ramp(y, 182, 245)))

    # Mint along the brass rim and in the sparks. Broad lamplight stays warm.
    size = 2 * round(31 * scale) + 1
    amber = _ramp(g - b, 14, 36) * _ramp(r - b, 46, 68)
    rim = amber * _ramp(g - .54 * r, 6, 20) * (1 - _ramp(r, 125, 164))
    spark = amber * _ramp(y - cv2.blur(y, (size, size)), 13, 49)
    spark = np.maximum(rim, spark * (1 - _ramp(cv2.blur(amber, (size, size)), .1, .48)))
    glow = cv2.blur(cv2.blur(spark, (size, size)), (size, size))
    out = _mix(out, (94, 217, 198), np.minimum(.4, 1.5 * glow))
    out = _mix(out, (195, 253, 231), spark)

    # Draw only the dark side of a contour so the wing edge and glints keep their width.
    fine = cv2.GaussianBlur(y, (0, 0), .52 * scale)
    ridge = cv2.GaussianBlur(fine, (0, 0), 1.45 * scale) - fine
    out = _mix(out, (63, 39, 31), .81 * _ramp(ridge, 1.5, 15))
    out += (_paper(h, w) * (1 - .72 * _ramp(y, 155, 240)))[..., None]
    return cv2.addWeighted(out, strength, rgb, 1 - strength, 0, dtype=cv2.CV_8U)
