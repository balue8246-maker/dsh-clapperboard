# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""qc_clip.py <视频>... [--every 2] [--out study/qc]
生成视频逐子镜质检：低帧率预览可能漏掉短暂的异常，
所以这里：
1. 按模型自己切的镜头把一条生成视频切成子镜（take_segs.cuts，选片单位是子镜，不是整条）。
2. 每个子镜出一张密条：每 --every 帧一格（默认 2 = 12fps），格上印源帧号，可疑帧描红框。
3. 可疑帧 = 光流补偿后的残差突增：上一帧按光流搬过去后还对不上的面积突然变大，
   常见原因是东西凭空出现/消失、瞬移、变形、穿模。数字只是把眼睛引过去，结论要人看密条下。
输出 <out>/<视频名>/seg_NN.jpg 和 report.md（每个子镜：帧范围、时长、运动量、可疑帧）。"""
import argparse
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import take_segs  # noqa: E402

FONT = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 20)


def frames(path, w=480):
    p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                        "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True).stdout.strip().split(",")
    W, H = int(p[0]), int(p[1])
    h = int(round(H * w / W / 2) * 2)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"scale={w}:{h}", "-f", "rawvideo",
                          "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)


def warp_residual(g0, g1):
    """g0 按光流搬到 g1 后，差值 >25 的像素占比（0..1）。"""
    flow = cv2.calcOpticalFlowFarneback(g0, g1, None, 0.5, 3, 21, 3, 5, 1.1, 0)
    h, w = g0.shape
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    # 反向取样：g1(x) ≈ g0(x - flow)
    warped = cv2.remap(g0, gx - flow[..., 0], gy - flow[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return float((cv2.absdiff(warped, g1) > 25).mean()), float(np.linalg.norm(flow, axis=2).mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("videos", nargs="+")
    ap.add_argument("--every", type=int, default=2)
    ap.add_argument("--out", default="study/qc")
    a = ap.parse_args()
    for v in a.videos:
        v = Path(v)
        F = frames(v)
        G = np.stack([cv2.cvtColor(f, cv2.COLOR_RGB2GRAY) for f in F])
        Gs = np.stack([cv2.resize(g, (240, g.shape[0] * 240 // g.shape[1])) for g in G])
        cuts = take_segs.cuts(v)
        edges = [0] + cuts + [len(F)]
        od = Path(a.out) / v.stem
        od.mkdir(parents=True, exist_ok=True)
        rep = [f"# QC {v.name}（{len(F)} 帧，{len(edges) - 1} 个子镜）", "",
               "| 子镜 | 源帧 | 秒 | 运动 | 可疑帧（残差突增） | 密条 |", "|---|---|---|---|---|---|"]
        for k, (s, e) in enumerate(zip(edges, edges[1:])):
            res, mot = [0.0], [0.0]
            for i in range(s + 1, e):
                r, m = warp_residual(Gs[i - 1], Gs[i])
                res.append(r)
                mot.append(m)
            res = np.array(res)
            base = np.median(res[1:]) if e - s > 2 else 0
            sus = [s + j for j in range(1, len(res)) if res[j] > max(0.04, 3 * base + 0.015)]
            # 连着的只报第一帧
            sus = [x for n, x in enumerate(sus) if n == 0 or x - sus[n - 1] > 2]
            idx = list(range(s, e, a.every))
            tiles = []
            for i in idx:
                im = Image.fromarray(F[i])
                d = ImageDraw.Draw(im)
                hit = any(abs(i - x) <= a.every // 2 for x in sus)
                if hit:
                    d.rectangle((0, 0, im.width - 1, im.height - 1), outline=(255, 40, 40), width=6)
                d.rectangle((0, 0, 70, 26), fill=(0, 0, 0))
                d.text((4, 2), f"{i}", font=FONT, fill=(255, 80, 80) if hit else (255, 255, 255))
                tiles.append(im)
            cols = 8
            tw, th = tiles[0].size
            rows = (len(tiles) + cols - 1) // cols
            sheet = Image.new("RGB", (cols * tw, rows * th), (20, 20, 20))
            for n, t in enumerate(tiles):
                sheet.paste(t, ((n % cols) * tw, (n // cols) * th))
            if sheet.width > 2400:
                sheet = sheet.resize((2400, sheet.height * 2400 // sheet.width))
            sp = od / f"seg_{k:02d}.jpg"
            sheet.save(sp, quality=78)
            rep.append(f"| {k:02d} | {s}–{e - 1} | {(e - s) / 24:.1f} | {np.mean(mot):.1f} | "
                       f"{', '.join(map(str, sus)) or '—'} | {sp.name} |")
        (od / "report.md").write_text("\n".join(rep) + "\n")
        print("\n".join(rep))


if __name__ == "__main__":
    main()
