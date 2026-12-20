#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""sheet.py — 接触表：每格左上角写时间码和帧号。

用法：
  sheet.py <video> [--every 1.0] -o sheet.jpg            每隔 1 秒取一帧
  sheet.py <video> --per-shot timeline.json -o sheet.jpg  每镜一行：首帧 / 中间帧 / 尾帧
  可调：--tile 320（格宽）--cols 6

「不动」由 check.py 量（_media.still_diffs），「只有镜头在动」由 motion.py 量；这里只出图。
longest_run / save_grid 也给 assemble、refscan、seams 用。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _media import CtvError, decode, probe, ratio, run_main, vstream  # noqa: E402


def timecode(k: int, fps: float) -> str:
    t = k / fps
    return f"{int(t // 60):02d}:{t % 60:06.3f}"


def small(img8: np.ndarray, w: int) -> np.ndarray:
    h = max(2, int(round(img8.shape[0] * w / img8.shape[1])))
    return cv.resize(img8, (w, h), interpolation=cv.INTER_AREA)


def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def label_tile(img8: np.ndarray, text: str, color=(255, 230, 0)) -> np.ndarray:
    im = Image.fromarray(np.ascontiguousarray(img8[..., :3]))
    d = ImageDraw.Draw(im)
    f = _font(max(11, im.width // 22))
    x0, y0, x1, y1 = d.textbbox((6, 4), text, font=f)
    d.rectangle((x0 - 3, y0 - 2, x1 + 3, y1 + 2), fill=(0, 0, 0))
    d.text((6, 4), text, fill=color, font=f)
    return np.asarray(im)


def grid(tiles: list[np.ndarray], cols: int) -> np.ndarray:
    if not tiles:
        raise CtvError("没有可放进接触表的帧。")
    th, tw = tiles[0].shape[:2]
    rows = (len(tiles) + cols - 1) // cols
    g = np.zeros((rows * th, cols * tw, 3), np.uint8)
    for i, t in enumerate(tiles):
        t = t if t.shape[:2] == (th, tw) else cv.resize(t, (tw, th))
        r, c = divmod(i, cols)
        g[r * th:(r + 1) * th, c * tw:(c + 1) * tw] = t[..., :3]
    return g


def save_grid(tiles, path, cols=6, quality=88):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(grid(tiles, cols)).save(p, quality=quality)
    return p


def longest_run(mask: np.ndarray) -> tuple[int, int]:
    """最长连续 True 段 (长度, 起点)。"""
    best, start, cur, cs = 0, 0, 0, 0
    for i, m in enumerate(mask):
        if m:
            if cur == 0:
                cs = i
            cur += 1
            if cur > best:
                best, start = cur, cs
        else:
            cur = 0
    return best, start


def main() -> int:
    ap = argparse.ArgumentParser(description="接触表。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("video")
    ap.add_argument("-o", "--out", required=True, help="接触表 jpg")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--every", type=float, help="每隔几秒取一帧（默认 1.0）")
    g.add_argument("--per-shot", metavar="timeline.json", help="按 timeline 每镜取首/中/尾帧")
    ap.add_argument("--tile", type=int, default=320)
    ap.add_argument("--cols", type=int, default=6)
    a = ap.parse_args()

    info = probe(a.video)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{a.video} 没有视频流。")
    W, H = int(vs["width"]), int(vs["height"])
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    tw = a.tile
    th = max(2, int(round(H * tw / W / 2)) * 2)

    want: dict[int, str] = {}
    rows_of_shots = None
    if a.per_shot:
        try:
            tl = json.loads(Path(a.per_shot).read_text())
        except (OSError, json.JSONDecodeError) as e:
            raise CtvError(f"读不了 timeline {a.per_shot}：{e}（由 assemble.py 生成）")
        fps = float(tl.get("fps", fps))
        rows_of_shots = []
        for s in tl["shots"]:
            ks = [s["start"], (s["start"] + s["end"] - 1) // 2, s["end"] - 1]
            rows_of_shots.append((s["id"], ks))
            for k in ks:
                want[k] = f"{s['id']} #{k} {timecode(k, fps)}"
    else:
        every = a.every or 1.0
        nb = int(float(info.get("format", {}).get("duration", 0)) * fps) + 1
        for i in range(10 ** 6):
            k = int(round(i * every * fps))
            if k >= nb:
                break
            want[k] = f"#{k} {timecode(k, fps)}"

    tiles, n = {}, 0
    for k, fr in enumerate(decode(a.video, size=(tw, th))):
        if k in want:
            tiles[k] = label_tile(fr, want[k])
        n = k + 1
    if n == 0:
        raise CtvError(f"{a.video} 解不出帧。")

    if rows_of_shots:
        ordered = []
        for sid, ks in rows_of_shots:
            ordered += [tiles.get(k, np.zeros((th, tw, 3), np.uint8)) for k in ks]
        cols = 3
    else:
        ordered = [tiles[k] for k in sorted(tiles)]
        cols = a.cols
    save_grid(ordered, a.out, cols=cols)

    print(f"接触表：{a.out}（{len(ordered)} 格，{n} 帧 @ {fps:g}fps）")
    return 0


if __name__ == "__main__":
    run_main(main)
