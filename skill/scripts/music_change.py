# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "librosa", "matplotlib", "soundfile"]
# ///
"""music_change.py — 量配乐「有没有变化」：逐小节看配器/织体/和声/密度有没有换，找出太久没变化的段落。

和参考片用同一把尺子比较：
  每小节特征：音色（MFCC 均值+波动）、频段占用（12 个对数频段哪些在响 = 声部粗估）、和声（chroma）、起音密度、响度。
  变化事件：某一项跟前 4 小节比跳出全曲的常态（> 中位数 × k），或频段占用增减（某个频段进来/撤掉 ≥ 8dB）。
  「平」= 连续没有任何变化事件的小节数。报最长平段、每 30 秒变化次数、和参考片的比值。
用法：
  music_change.py <音频或视频> [--ref <参考片>] [--bpm 100] [--from S --to E] [--png study/music_change.png]
                  [--max-flat 6]（连续 6 小节没变化 = FAIL）
退出码：0 PASS，1 FAIL。
"""
from __future__ import annotations

import argparse
import warnings
warnings.filterwarnings("ignore")
import subprocess
import sys
import tempfile

import librosa
import numpy as np

SR = 22050
BANDS = np.geomspace(40, 11000, 13)


def load(path, a=None, b=None):
    with tempfile.NamedTemporaryFile(suffix=".wav") as t:
        cmd = ["ffmpeg", "-v", "error", "-y"]
        if a is not None:
            cmd += ["-ss", str(a)]
        if b is not None:
            cmd += ["-to", str(b)] if a is None else ["-t", str(b - a)]
        cmd += ["-i", path, "-vn", "-ac", "1", "-ar", str(SR), t.name]
        subprocess.run(cmd, check=True)
        y, _ = librosa.load(t.name, sr=SR, mono=True)
    return y


def bars_of(y, bpm):
    if bpm:
        period = 60 / bpm * 4
        tempo = bpm
    else:
        tempo, _ = librosa.beat.beat_track(y=y, sr=SR)
        tempo = float(np.atleast_1d(tempo)[0])
        period = 60 / tempo * 4
    n = int(len(y) / SR / period)
    return [(k * period, (k + 1) * period) for k in range(n)], tempo


def features(y, bars):
    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=512)) ** 2
    freqs = librosa.fft_frequencies(sr=SR, n_fft=2048)
    times = librosa.frames_to_time(np.arange(S.shape[1]), sr=SR, hop_length=512)
    mf = librosa.feature.mfcc(S=librosa.power_to_db(librosa.feature.melspectrogram(S=S, sr=SR)), n_mfcc=13)
    ch = librosa.feature.chroma_stft(S=S, sr=SR)
    on = librosa.onset.onset_strength(S=librosa.power_to_db(S), sr=SR)
    peaks = librosa.onset.onset_detect(onset_envelope=on, sr=SR, hop_length=512)
    rows = []
    for a, b in bars:
        sel = (times >= a) & (times < b)
        if sel.sum() < 4:
            continue
        band = np.array([S[(freqs >= lo) & (freqs < hi)][:, sel].mean() for lo, hi in zip(BANDS[:-1], BANDS[1:])])
        band_db = 10 * np.log10(band + 1e-12)
        rows.append(dict(
            t=a,
            timbre=np.concatenate([mf[1:, sel].mean(1), mf[1:, sel].std(1)]),
            band=band_db,
            chroma=ch[:, sel].mean(1),
            # 旋律/和声型：这一小节按 4 拍切开的 chroma（同一句旋律重复出现时几乎一样）
            pattern=np.concatenate([ch[:, sel][:, q * sel.sum() // 4:(q + 1) * sel.sum() // 4].mean(1) for q in range(4)]),
            dens=float(((peaks >= np.argmax(sel)) & (peaks < np.argmax(sel) + sel.sum())).sum() / (b - a)),
            loud=float(10 * np.log10(S[:, sel].sum(0).mean() + 1e-12)),
        ))
    return rows


def events(rows):
    """「新东西」= 这一小节跟之前听过的**所有**小节都不像（不是只跟上一小节比：循环里每小节都换和弦，但整段是重复的）。
    尺子用本曲所有小节两两距离的中位数，配器（音色）和旋律型（分拍 chroma）各量一次；另加频段进出（绝对 8dB）。"""
    def z(name):
        X = np.array([r[name] for r in rows], float)
        X = (X - X.mean(0)) / (X.std(0) + 1e-9)
        D = np.linalg.norm(X[:, None] - X[None], axis=2)
        return D / np.median(D[np.triu_indices(len(X), 1)])
    out = [[] for _ in rows]
    for name, label, thr in (("timbre", "新配器", 0.75), ("pattern", "新旋律/和声型", 0.75)):
        D = z(name)
        for i in range(1, len(rows)):
            if D[i, :i].min() > thr:
                out[i].append(label)
    for i in range(1, len(rows)):
        ref = np.mean([rows[j]["band"] for j in range(max(0, i - 4), i)], 0)
        diff = rows[i]["band"] - ref
        if (diff > 8).any():
            out[i].append(f"进声部({int(BANDS[int(np.argmax(diff))])}Hz)")
        if (diff < -8).any():
            out[i].append(f"撤声部({int(BANDS[int(np.argmin(diff))])}Hz)")
    return out


def repetition(rows):
    """重复率：有多少小节在前面已经出现过几乎一样的（配器和旋律型都 < 0.35 个中位距离）。"""
    def z(name):
        X = np.array([r[name] for r in rows], float)
        X = (X - X.mean(0)) / (X.std(0) + 1e-9)
        D = np.linalg.norm(X[:, None] - X[None], axis=2)
        return D / np.median(D[np.triu_indices(len(X), 1)])
    T, P = z("timbre"), z("pattern")
    rep = [i for i in range(1, len(rows)) if (np.maximum(T[i, :i], P[i, :i])).min() < 0.5]
    return len(rep) / max(1, len(rows) - 1)


def summarize(rows, ev, period):
    flat, runs, cur = 0, [], None
    for i, e in enumerate(ev):
        if e:
            if cur is not None and i - cur >= 1:
                runs.append((cur, i - 1))
            cur = None
        else:
            cur = i if cur is None else cur
    if cur is not None:
        runs.append((cur, len(ev) - 1))
    runs = sorted(runs, key=lambda r: r[0] - r[1])
    n_ev = sum(1 for e in ev if e)
    dur = len(rows) * period
    return dict(rep=repetition(rows), bars=len(rows), changes=n_ev, per30=n_ev / dur * 30 if dur else 0,
                longest=(runs[0][1] - runs[0][0] + 1) if runs else 0, runs=runs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--ref")
    ap.add_argument("--bpm", type=float, default=None)
    ap.add_argument("--from", dest="a", type=float, default=None)
    ap.add_argument("--to", dest="b", type=float, default=None)
    ap.add_argument("--max-flat", type=int, default=6)
    ap.add_argument("--png")
    a = ap.parse_args()
    y = load(a.audio, a.a, a.b)
    bars, tempo = bars_of(y, a.bpm)
    period = bars[0][1] - bars[0][0]
    rows = features(y, bars)
    ev = events(rows)
    s = summarize(rows, ev, period)
    off = a.a or 0
    print(f"{a.audio}：{tempo:.0f} BPM，{s['bars']} 小节（每小节 {period:.2f}s）；有变化的小节 {s['changes']}，每 30 秒 {s['per30']:.1f} 次；"
          f"最长平段 {s['longest']} 小节；重复率 {s['rep']:.0%}（前面出现过几乎一样的小节）")
    print("逐小节（· = 没变化）：")
    for i, (r, e) in enumerate(zip(rows, ev)):
        print(f"  {i:3d}  {off + r['t']:6.1f}s  {'、'.join(e) if e else '·'}")
    bad = [(off + rows[r0]['t'], off + rows[r1]['t'] + period, r1 - r0 + 1) for r0, r1 in s["runs"] if r1 - r0 + 1 >= a.max_flat]
    for t0, t1, n in sorted(bad):
        print(f"平段：{t0:.1f}–{t1:.1f}s 连续 {n} 小节没变化 → 在 {t0 + (t1 - t0) / 2:.1f}s 附近加一层或撤一层")
    if a.ref:
        yr = load(a.ref)
        br, tr = bars_of(yr, None)
        rr = features(yr, br)
        sr_ = summarize(rr, events(rr), br[0][1] - br[0][0])
        print(f"参考 {a.ref}：{tr:.0f} BPM，每 30 秒变化 {sr_['per30']:.1f} 次，最长平段 {sr_['longest']} 小节，重复率 {sr_['rep']:.0%}"
              f" → 本片是参考的 {s['per30'] / max(sr_['per30'], 1e-9):.0%}")
    if a.png:
        import os
        os.environ.setdefault('MPLCONFIGDIR', os.path.abspath('.cache/matplotlib'))
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(2, 1, figsize=(14, 5), sharex=True)
        t = np.array([off + r["t"] for r in rows])
        ax[0].imshow(np.array([r["band"] for r in rows]).T, aspect="auto", origin="lower", extent=[t[0], t[-1] + period, 0, 12], cmap="magma")
        ax[0].set_ylabel("频段 40Hz→11k")
        ax[1].bar(t, [len(e) for e in ev], width=period * 0.9, align="edge", color="tab:blue")
        for t0, t1, n in bad:
            ax[1].axvspan(t0, t1, color="red", alpha=0.2)
        ax[1].set_ylabel("变化数/小节")
        ax[1].set_xlabel("秒")
        fig.tight_layout()
        fig.savefig(a.png, dpi=90)
        print("图 →", a.png)
    print("结果：FAIL" if bad else "结果：PASS")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
