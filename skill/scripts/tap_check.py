# /// script
# requires-python = ">=3.11"
# ///
"""tap_check.py — 程序画的「点击」有没有落在模型画的手指上（时间和位置都量）。

界面（按钮、点击圈、指针点下）是代码画的，手指是模型画的；两边各自定时间和位置，就会对不上。
这道门在贴片前量：模型画面里拇指什么时候按下、按在屏幕哪里（phone_paste.py --probe 的逐帧指尖），
和你打算让界面在哪一帧、哪个点被按下比。

  tap_check.py <take.mp4> --in A --frames N --tap U,V --press K [--tol 0.08] [--late 3] [phone_paste 的 --roi/--key/--tol 等]

  U,V = 界面上按点（0–1，屏幕左上为 0）；K = 源里按下的帧号（和 make_paste 里写的同一个数）。
  指尖逐帧有跳动（拇指以外的遮挡会被当成指尖），所以取按下前后各 2 帧的中位数；按下帧取 probe 报的
  「遮挡最深」那几帧里离 K 最近的一个。指腹 = 指尖往里 (0.05, 0.03)，和 phone_paste 一致。

判 FAIL（退出 1）：
  - 探到的按下帧离 K 超过 --late 帧（默认 3 帧 = 1/8 秒）：界面先变 / 后变，看着像没按就点了；
  - 指腹离按点超过 --tol（屏幕宽度的比例，默认 0.08 ≈ 一个按钮高）：点击圈 / 按钮不在拇指下；
  - K 前后 12 帧内根本没探到按下。
报告里给出探到的按下帧和指腹 (u,v)，改 make_paste 里那一行就行。
退出码：0 PASS，1 FAIL，2 用法错 / 读不了源。
"""
from __future__ import annotations

import argparse
import re
import statistics as st
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def probe(take, a, n, extra):
    r = subprocess.run(["uv", "run", "-q", "--script", str(HERE / "phone_paste.py"), take, "--in", str(a),
                        "--frames", str(n), "--ui", "/tmp/none", "-o", "/tmp/none", "--probe", *extra],
                       capture_output=True, text=True)
    out = r.stdout + r.stderr
    if r.returncode or "屏幕长宽比" not in out:
        sys.exit(f"tap_check：probe 失败（{take}）\n" + "\n".join(out.strip().splitlines()[-6:]))
    tips = {int(m.group(1)): (float(m.group(2)), float(m.group(3)), float(m.group(4)))
            for m in re.finditer(r"^\s*(\d+)\s+([\d.]+)\s+\(([\d.]+),([\d.]+)\)", out, re.M)}
    m = re.search(r"按下（源帧）：\[(.*?)\]", out)
    presses = [int(x) for x in m.group(1).split(",") if x.strip()] if m else []
    return tips, presses


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("take")
    ap.add_argument("--in", dest="a", type=int, required=True)
    ap.add_argument("--frames", type=int, required=True)
    ap.add_argument("--tap", required=True)
    ap.add_argument("--press", type=int, required=True)
    ap.add_argument("--tol", type=float, default=0.08)
    ap.add_argument("--late", type=int, default=3)
    a, extra = ap.parse_known_args()
    if not Path(a.take).exists():
        print(f"tap_check：读不到 {a.take}", file=sys.stderr)
        sys.exit(2)
    tu, tv = (float(x) for x in a.tap.split(","))
    tips, presses = probe(a.take, a.a, a.frames, extra)
    name = Path(a.take).name
    near = [p for p in presses if abs(p - a.press) <= 12]
    if not near:
        print(f"FAIL {name}：K={a.press} 前后 12 帧没探到按下（探到的按下 {presses or '无'}）")
        sys.exit(1)
    p = min(near, key=lambda x: abs(x - a.press))
    win = [tips[f] for f in range(p - 2, p + 3) if f in tips]
    if len(win) < 3:
        print(f"FAIL {name}：按下帧 {p} 前后只探到 {len(win)} 帧指尖，量不准")
        sys.exit(1)
    cu = st.median(w[1] for w in win) + 0.05
    cv = st.median(w[2] for w in win) + 0.03
    d = ((cu - tu) ** 2 + (cv - tv) ** 2) ** 0.5
    bad = []
    if abs(p - a.press) > a.late:
        bad.append(f"按下帧差 {p - a.press:+d}（设 {a.press}，模型里拇指在 {p} 按下）")
    if d > a.tol:
        bad.append(f"按点偏 {d:.2f} 屏宽（设 ({tu:.2f},{tv:.2f})，指腹在 ({cu:.2f},{cv:.2f})）")
    if bad:
        print(f"FAIL {name}：" + "；".join(bad) + f" → 改成 --tap {cu:.2f},{cv:.2f} --press {p}")
        sys.exit(1)
    print(f"PASS {name}：按下 {p}（设 {a.press}），指腹 ({cu:.2f},{cv:.2f}) 离按点 {d:.2f}")


if __name__ == "__main__":
    main()
