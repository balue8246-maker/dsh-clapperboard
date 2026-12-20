# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""audience.py — 观众回放：人看片能不能读懂故事。片子的消费对象是人；导演自己知道剧本，看片会自动补上缺的信息，看不出漏洞。

三步（agent 看得见、听不见；盲看由不读剧本的子 agent 做，模板 templates/audience_workflow.js）：

  beats <beats.json> --timeline out/timeline.json
      检查「观众必须知道的事」信息表：每条有头（交代镜）有尾（收的镜），头在尾前，依赖的事先交代，
      头尾不隔太远（默认 25 秒），每个镜头至少服务一条（没服务任何一条的镜头 = 可能是流水账/凑卖点）。
  pack <film.mp4> --timeline out/timeline.json -o study/audience_vNN
      出盲看包：每镜按真实时长给帧（<0.6s 1 张、<1.5s 2 张、更长每 0.8s 一张，最多 4 张），
      按画面运动最集中处做「注视点」，四周虚化变暗（人一眼只盯一处）；每张标「第几镜 · 几秒」，不给镜头说明。
  score <beats.json> <对账.json …>
      汇总对账：每条信息多少观众读到、读歪、漏掉；多名观众同一镜「愣住」的位置；猜得太早的（可剪的流水账）。
      必须的信息 < 2/3 观众读到 = FAIL；≥2 名观众在同一镜愣住 = FAIL。

beats.json：
  {"beats": [{"id": "B1", "text": "深夜有人在 Mac 上用 DSH 干活", "head": "a1", "tail": "a1", "after": [], "must": true}, …]}
对账.json（对账 agent 按观众复述 + 逐镜笔记填）：
  {"viewer": "v1", "beats": {"B1": "got|wrong|miss", …}, "stuck": ["r1", …], "early": ["B3", …]}
退出码：0 PASS，1 FAIL，2 用法错。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"


def load_tl(p):
    t = json.loads(Path(p).read_text())
    shots = t["shots"] if isinstance(t, dict) else t
    fps = (t.get("fps") if isinstance(t, dict) else None) or 24
    return shots, fps


def cmd_beats(a):
    B = json.loads(Path(a.beats).read_text())["beats"]
    shots, fps = load_tl(a.timeline)
    idx = {s["id"]: k for k, s in enumerate(shots)}
    t0 = {s["id"]: s["start"] / fps for s in shots}
    bad, used = [], set()
    seen = {}
    for b in B:
        h, tl = b.get("head"), b.get("tail")
        if h not in idx or tl not in idx:
            bad.append(f"{b['id']}「{b['text']}」：头 {h} / 尾 {tl} 不在剪辑表里（没交代或没收）")
            continue
        if idx[h] > idx[tl]:
            bad.append(f"{b['id']}：尾 {tl} 在头 {h} 前面")
        if t0[tl] - t0[h] > a.max_span:
            bad.append(f"{b['id']}：头 {h}（{t0[h]:.1f}s）到尾 {tl}（{t0[tl]:.1f}s）隔 {t0[tl] - t0[h]:.0f}s，观众记不住")
        for dep in b.get("after", []):
            if dep in seen and idx[seen[dep]] > idx[h]:
                bad.append(f"{b['id']}「{b['text']}」在 {h} 交代，但它依赖的 {dep} 要到 {seen[dep]} 才交代 → 观众先看到果、后知道因")
        seen[b["id"]] = h
        for k in range(idx[h], idx[tl] + 1):
            used.add(shots[k]["id"])
        for s in b.get("shots", []):
            used.add(s)
    idle = [s["id"] for s in shots if s["id"] not in used]
    print(f"信息表 {len(B)} 条，剪辑表 {len(shots)} 镜")
    for x in bad:
        print("  ✗", x)
    if idle:
        print(f"  ? 没服务任何一条信息的镜头：{'、'.join(idle)}（要么补一条它交代的信息，要么剪掉）")
    print("结果：FAIL" if bad else "结果：PASS")
    return 1 if bad else 0


def fixation(frames):
    """注视点：镜头里运动能量的重心；几乎不动时用对比度最强处。返回 (x, y) 0–1。"""
    g = [cv.GaussianBlur(cv.cvtColor(cv.resize(f, (320, 180)), cv.COLOR_BGR2GRAY), (5, 5), 0).astype(np.float32) for f in frames]
    if len(g) > 1:
        m = sum(np.abs(g[i + 1] - g[i]) for i in range(len(g) - 1))
    else:
        m = np.zeros_like(g[0])
    if m.sum() < 1e3:
        m = np.abs(cv.Laplacian(g[len(g) // 2], cv.CV_32F))
    m = cv.GaussianBlur(m, (31, 31), 0)
    m = np.where(m > np.percentile(m, 90), m, 0)
    ys, xs = np.mgrid[0:180, 0:320]
    w = m.sum() + 1e-6
    return float((xs * m).sum() / w / 320), float((ys * m).sum() / w / 180)


def foveate(img, fx, fy, r=0.30):
    h, w = img.shape[:2]
    blur = cv.GaussianBlur(img, (0, 0), 9)
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.sqrt(((xx / w - fx) * 16 / 9) ** 2 + (yy / h - fy) ** 2)
    k = np.clip((d - r) / 0.18, 0, 1)[..., None]
    out = img * (1 - k) + (blur * 0.75) * k
    return out.astype(np.uint8)


def cmd_pack(a):
    shots, fps = load_tl(a.timeline)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for p in out.glob("*.jpg"):
        p.unlink()
    cap = cv.VideoCapture(a.film)
    font = ImageFont.truetype(FONT, 26, index=2)
    lines = ["# 盲看包", "", f"共 {len(shots)} 镜，按顺序看。每张图是那一镜里你来得及看清的样子（只有注视点清楚）。", ""]
    for k, s in enumerate(shots, 1):
        st, en = s["start"], s["end"]
        dur = (en - st) / fps
        n = 1 if dur < 0.6 else 2 if dur < 1.5 else min(4, math.ceil(dur / 0.8))
        pick = [st + int((en - st) * (j + 0.5) / n) for j in range(n)]
        allf = []
        for fi in range(st, en, max(1, (en - st) // 8)):
            cap.set(cv.CAP_PROP_POS_FRAMES, fi)
            ok, f = cap.read()
            if ok:
                allf.append(f)
        fx, fy = fixation(allf) if allf else (0.5, 0.5)
        tiles = []
        for fi in pick:
            cap.set(cv.CAP_PROP_POS_FRAMES, fi)
            ok, f = cap.read()
            if not ok:
                continue
            f = cv.resize(f, (800, 450))
            tiles.append(foveate(f, fx, fy))
        strip = np.hstack(tiles) if tiles else np.zeros((450, 800, 3), np.uint8)
        im = Image.fromarray(cv.cvtColor(strip, cv.COLOR_BGR2RGB))
        bar = Image.new("RGB", (im.width, 44), (20, 20, 20))
        ImageDraw.Draw(bar).text((12, 6), f"第 {k} 镜 · {dur:.1f} 秒" + ("（一闪而过）" if dur < 0.6 else ""), font=font, fill=(255, 230, 120))
        page = Image.new("RGB", (im.width, im.height + 44))
        page.paste(bar, (0, 0))
        page.paste(im, (0, 44))
        name = f"{k:03d}.jpg"
        page.save(out / name, quality=80)
        lines.append(f"- {name}  第 {k} 镜  {dur:.1f}s")
    (out / "index.md").write_text("\n".join(lines) + "\n")
    mp = out.parent / f"{out.name}.map.json"   # 镜号↔镜头 id 放包外：盲看的人只拿得到包里的东西
    mp.write_text(json.dumps({f"{k:03d}": s["id"] for k, s in enumerate(shots, 1)}, ensure_ascii=False))
    (out / "map.json").unlink(missing_ok=True)
    print(f"{len(shots)} 镜 → {out}（整个目录给观众）；镜号↔镜头 id → {mp}")
    return 0


def cmd_score(a):
    B = {b["id"]: b for b in json.loads(Path(a.beats).read_text())["beats"]}
    R = [json.loads(Path(p).read_text()) for p in a.reports]
    n = len(R)
    fail = []
    print(f"{n} 名观众")
    for bid, b in B.items():
        got = sum(1 for r in R if r["beats"].get(bid) == "got")
        wrong = sum(1 for r in R if r["beats"].get(bid) == "wrong")
        early = sum(1 for r in R if bid in r.get("early", []))
        mark = "✓" if got * 3 >= 2 * n else "✗"
        line = f"  {mark} {bid}「{b['text']}」读到 {got}/{n}，读歪 {wrong}，漏 {n - got - wrong}（交代在 {b.get('head')}）"
        if early >= 2:
            line += f"；{early} 人提前猜到 → 交代可以更省"
        print(line)
        if b.get("must", True) and got * 3 < 2 * n:
            fail.append(bid)
    stuck = {}
    for r in R:
        for s in set(r.get("stuck", [])):
            stuck[s] = stuck.get(s, 0) + 1
    hot = sorted([(c, s) for s, c in stuck.items() if c >= 2], reverse=True)
    for c, s in hot:
        print(f"  ✗ {c}/{n} 名观众在 {s} 愣住")
    print("结果：FAIL" if fail or hot else "结果：PASS")
    return 1 if fail or hot else 0


def main():
    ap = argparse.ArgumentParser()
    sp = ap.add_subparsers(dest="cmd", required=True)
    b = sp.add_parser("beats")
    b.add_argument("beats")
    b.add_argument("--timeline", required=True)
    b.add_argument("--max-span", type=float, default=25)
    p = sp.add_parser("pack")
    p.add_argument("film")
    p.add_argument("--timeline", required=True)
    p.add_argument("-o", "--out", required=True)
    s = sp.add_parser("score")
    s.add_argument("beats")
    s.add_argument("reports", nargs="+")
    a = ap.parse_args()
    sys.exit({"beats": cmd_beats, "pack": cmd_pack, "score": cmd_score}[a.cmd](a))


if __name__ == "__main__":
    main()
