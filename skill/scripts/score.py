#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "librosa", "soundfile", "matplotlib", "pyloudnorm"]
# ///
"""score.py — 配乐法式：生成模型只出音乐素材，代码量结构、对时、编排；所有剪辑只落在小节（退化到拍）边界。
agent 听不见：每个子命令都把「听」变成数字表和图。采样率统一 48k；视频里的音轨用 ffmpeg 解出来。

子命令
  analyze <音频/视频> [-o music.json] [--png music.png] [--bpm 96] [--meter 4] [--first-bar 0.5] [--hits 5]
      量 BPM、拍点、小节线（低频重音 + 和声变化估下拍）、起音、RMS、亮度、段落边界（自相似 novelty）、
      候选爆点 hit/hit2…（能量+亮度突增）、候选停顿 stop/stop2…（突然变静又回来）、
      end（最后一个强拍）、tail（尾音落到 −40dB 的点）。不给 -o 就写到 <输入>.music.json。

  conform <音频/视频> --to <片长秒> [--anchor <片子秒>=<音乐事件>]... [--timeline timeline.json]
          -o out.wav [--report conform.md] [--png conform.png] [--tail 0] [--tau 0.45]
      A 法式（整轨素材）：把音乐对到片子上。
      片子一侧：秒数、cut:<镜头id>（timeline.json 里该镜起点）、end（片长）。
      音乐一侧：hit hit2 …、stop stop2 …、section:N（第 N 段的起点，section:1 = 开头）、
                bar:N 或 bar:N:B（第 N 小节第 B 拍，可带小数）、t:12.34（音乐里的秒）、
                end（最后一个强拍）、tail（−40dB 点）、start（第一个声音）。
      做法：锚点之间只删整段/循环整段（优先整小节，其次半小节，最后单拍；挑段落内部、前后最像的位置，
      避开锚点、爆点、停顿所在小节），剩下不到一拍的差用 ≤3% 保音高伸缩补；拼接点放在下拍前 3ms，
      25ms 交叉淡化（两边相关就等增益，否则等功率），淡化起点挪到过零点附近。
      开头：音乐够长就从中间进并淡入一拍（--head fade|bar|cut）；不够就循环前奏整小节，再补不到一小节的静音。
      结尾：最后一个锚点之后保留自然衰减；尾巴放不下（或素材硬断）就在最后一个强拍后做指数衰减 τ=--tau，
      时间不够时自动缩短 τ 并提示加 --tail。输出长度 = 片长 + --tail。
      报告：每个锚点计划/实测误差（实测 = 输出和原曲在锚点附近的包络互相关）、删/循环了哪几小节、
      伸缩比例、前后 BPM。

  snap --timeline timeline.json --music music.json [--tol 0.12] [--offset 0] [-o snap.md]
      反方向：每个剪点离最近起音/拍点多少 ms（正 = 剪点晚了），超过一帧（24fps 时 41.7ms）标出，
      建议挪几帧；附近没有起音的剪点单独列出。只出建议，不改文件。
      music.json 要量的是片子里实际用的那条配乐（conform 的输出）；--offset = 配乐在片子里的起点秒数。

  splice plan.json -o out.wav [--report splice.md] [--png splice.png]
      B 法式（几条同速 take）：从各 take 按小节线取整小节，在小节线上接起来；或往已有配乐（base）的某条
      小节线插整小节，后面顺延。每条 take 用 analyze 的拍点拟合等距网格：速度和 plan 差超过 max_stretch、
      或拍点不在等距网格上（速度在漂）的 take 拒收，用到它就报错不出文件；差在范围内的段保音高伸缩到正好
      整小节长。plan.json 格式见 score.py splice --help。报告列每段 take 内起止、伸缩、片中起点和小节号、
      接缝相关系数和淡化法、拒收的 take 和原因。

例子
  score.py analyze gen/seedance/promo-1.mp4 -o audio/music.json --png study/music.png
  score.py conform audio/bgm.wav --to 24 --anchor 9.5=hit --anchor 23=end -o audio/bgm_24.wav --report study/conform.md
  score.py conform audio/bgm.wav --to 30 --timeline out/timeline.json --anchor cut:s4=hit --anchor cut:logo=bar:15 -o a.wav
  score.py snap --timeline out/timeline.json --music audio/bgm_24.music.json -o study/snap.md
  score.py splice audio/splice.json -o audio/score_demo.wav --report study/splice.md --png study/splice.png

不会打开声音；验证靠数字和图，最后交人听。
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import warnings
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import FFMPEG, CtvError, astream, probe, run_main  # noqa: E402

warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=FutureWarning)

SR = 48000
HOP = 512
NFFT = 2048
SLACK = 0.010   # 锚点间距差这么多以内不伸缩
FONTS = ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
         "/System/Library/Fonts/STHeiti Medium.ttc", "/Library/Fonts/Arial Unicode.ttf"]


# ================================================================ 基础
def load_audio(path, sr: int = SR, mono: bool = False) -> np.ndarray:
    """任意音频/视频 → float32 (声道, 样本)，48k，最多 2 声道。"""
    p = Path(path)
    info = probe(p)
    au = astream(info)
    if au is None:
        raise CtvError(f"{p} 里没有音轨。视频先确认带声音（ffprobe 看有没有 audio 流），或直接给 wav/mp3。")
    ch = 1 if mono else min(int(au.get("channels") or 2), 2)
    r = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-i", str(p), "-map", "0:a:0", "-ac", str(ch),
                        "-ar", str(sr), "-f", "f32le", "-"], capture_output=True)
    if r.returncode:
        raise CtvError(f"ffmpeg 解不出 {p} 的音轨：{r.stderr.decode(errors='replace').strip()[:300]}")
    y = np.frombuffer(r.stdout, np.float32).reshape(-1, ch).T.copy()
    if y.shape[1] < int(0.5 * sr):
        raise CtvError(f"{p} 的音轨不到 0.5 秒，太短，量不了。")
    return y


def write_wav(path, y: np.ndarray):
    import soundfile as sf
    p = Path(path)
    if p.suffix.lower() not in (".wav", ".flac"):
        raise CtvError(f"输出写成 .wav 或 .flac（收到 {p.suffix}）。要 m4a/mp3 自己再用 ffmpeg 转。")
    p.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(p), np.ascontiguousarray(y.T), SR, subtype="PCM_24")


def take(y: np.ndarray, s0: int, s1: int) -> np.ndarray:
    """y[..., s0:s1]，越界部分补 0。"""
    n = y.shape[-1]
    out = np.zeros(y.shape[:-1] + (max(0, s1 - s0),), np.float32)
    a, b = max(s0, 0), min(s1, n)
    if b > a:
        out[..., a - s0:b - s0] = y[..., a:b]
    return out


def smooth(x, n: int):
    from scipy.ndimage import uniform_filter1d
    return x if n <= 1 else uniform_filter1d(np.asarray(x, np.float64), n, mode="nearest")


def env_fine(x: np.ndarray) -> np.ndarray:
    """2ms 包络（找起音、互相关用）。"""
    return np.sqrt(np.maximum(smooth(np.asarray(x, np.float64) ** 2, int(0.002 * SR)), 0))


def refine_onset(y: np.ndarray, t: float, back: float = 0.03, fwd: float = 0.03) -> float:
    """在帧级起音附近细化到样本：5ms 包络从谷底升到「谷底 + 25%×(峰 − 谷底)」的第一个点（约 1ms 精度）。"""
    a, b = int(max(0, (t - back) * SR)), int(min(len(y), (t + fwd) * SR))
    if b - a < int(0.01 * SR):
        return t
    x = np.asarray(y[a:b], np.float64)
    e = np.sqrt(np.maximum(smooth(x * x, int(0.005 * SR)), 0))
    ip = int(np.argmax(e))
    if ip == 0:
        return a / SR
    iv = int(np.argmin(e[:ip + 1]))
    thr = e[iv] + 0.25 * (e[ip] - e[iv])
    k = iv + int(np.argmax(e[iv:ip + 1] >= thr))
    return (a + k) / SR


def lufs_of(y: np.ndarray) -> float:
    import pyloudnorm as pyln
    m = pyln.Meter(SR)
    return float(m.integrated_loudness(y.T if y.ndim == 2 else y))


def true_peak_env(x: np.ndarray) -> np.ndarray:
    """每个样本处的 4 倍过采样峰值（各声道取大）。"""
    from scipy.signal import resample_poly
    x2 = x if x.ndim == 2 else x[None]
    up = np.abs(resample_poly(x2, 4, 1, axis=1)).max(0)
    n = x2.shape[1]
    return up[:n * 4].reshape(n, 4).max(1)


def db(v: float) -> float:
    return 20 * math.log10(max(float(v), 1e-6))   # 下限 −120dB


def r4(x) -> float:
    return round(float(x), 4)


# ================================================================ 拍子网格
def beat_index(beats: np.ndarray, P: float, t):
    """时间 → 小数拍序号（两头按拍长外推）。"""
    t = np.asarray(t, np.float64)
    i = np.interp(t, beats, np.arange(len(beats)))
    i = np.where(t < beats[0], (t - beats[0]) / P, i)
    return np.where(t > beats[-1], len(beats) - 1 + (t - beats[-1]) / P, i)


def beat_time(beats: np.ndarray, P: float, i):
    i = np.asarray(i, np.float64)
    t = np.interp(i, np.arange(len(beats)), beats)
    t = np.where(i < 0, beats[0] + i * P, t)
    return np.where(i > len(beats) - 1, beats[-1] + (i - len(beats) + 1) * P, t)


def pos_of(A: dict, t: float) -> tuple[int, float]:
    """时间 → (第几小节, 第几拍)，1 起。"""
    b = float(beat_index(A["_beats"], A["P"], t)) - A["k0"]
    if abs(b - round(b)) < 0.02:   # 差几毫秒就算在拍上，免得 8:5.00 这种
        b = float(round(b))
    bar = int(math.floor(b / A["meter"])) + 1
    return bar, b - (bar - 1) * A["meter"] + 1


def pos_str(A: dict, t: float) -> str:
    bar, beat = pos_of(A, t)
    return f"{bar}:{beat:.2f}"


def bar_span(A: dict, t: float) -> tuple[float, float]:
    """t 所在小节的 [起, 止) 秒。"""
    m, k0 = A["meter"], A["k0"]
    b = float(beat_index(A["_beats"], A["P"], t)) - k0
    if abs(b - round(b)) < 0.02:
        b = float(round(b))
    s = k0 + math.floor(b / m) * m
    return float(beat_time(A["_beats"], A["P"], s)), float(beat_time(A["_beats"], A["P"], s + m))


def bar_time(A: dict, n: float, beat: float = 1.0) -> float:
    return float(beat_time(A["_beats"], A["P"], A["k0"] + (n - 1) * A["meter"] + (beat - 1)))


def _fit_grid(tb: np.ndarray, P0: float, local: bool = False):
    # local=True：拍序号按相邻间隔累加（拍长和 P0 差几个百分点时，长素材后段也不会数错拍）
    idx = np.r_[0.0, np.cumsum(np.maximum(1.0, np.round(np.diff(tb) / P0)))] if local else np.round((tb - tb[0]) / P0)
    keep = np.ones(len(tb), bool)
    c = np.polyfit(idx, tb, 1)
    for _ in range(3):
        res = tb - np.polyval(c, idx)
        keep = np.abs(res) < 0.04
        if keep.sum() < 3:
            keep[:] = True
            break
        c = np.polyfit(idx[keep], tb[keep], 1)
    res = tb - np.polyval(c, idx)
    mad = float(np.median(np.abs(res[keep])))
    h = len(tb) // 2
    drift = 0.0
    if h >= 4:
        c1, c2 = np.polyfit(idx[:h], tb[:h], 1), np.polyfit(idx[h:], tb[h:], 1)
        drift = abs(c1[0] - c2[0]) / c[0]
    return float(c[0]), float(c[1]), mad, float(drift), float(keep.mean())


def _fill_beats(tb: np.ndarray, P: float, lo: float, hi: float) -> np.ndarray:
    b = [float(tb[0])]
    for x in tb[1:]:
        n = int(round((x - b[-1]) / P))
        if n >= 2:
            s = b[-1]
            b += [s + (x - s) * j / n for j in range(1, n)]
        b.append(float(x))
    while b[0] - P >= lo:
        b.insert(0, b[0] - P)
    while b[-1] + P <= hi:
        b.append(b[-1] + P)
    a = np.array(b)
    return a[(a >= lo - 1e-6) & (a <= hi + 1e-6)]


def _beat_sync(X: np.ndarray, bfr: np.ndarray, nf: int) -> np.ndarray:
    edges = list(bfr) + [nf]
    out = np.zeros((X.shape[0], len(bfr)))
    for i in range(len(bfr)):
        a = min(edges[i], X.shape[1] - 1)
        b = min(max(edges[i + 1], a + 1), X.shape[1])
        out[:, i] = X[:, a:b].mean(1)
    return out


def _pick(score: np.ndarray, t: np.ndarray, gap: float, thr: float, n: int) -> list[int]:
    out = []
    for i in np.argsort(-score):
        if not np.isfinite(score[i]) or score[i] < thr or len(out) >= n:
            break
        if all(abs(t[i] - t[j]) >= gap for j in out):
            out.append(int(i))
    return out


# ================================================================ analyze
def analyze_audio(y: np.ndarray, bpm: float | None = None, meter: int = 4, first_bar: float | None = None,
                  n_hits: int = 5, n_stops: int = 3, steady_grid: bool = False) -> dict:
    """单声道 48k → 结构字典。以 _ 开头的键是内部数组（不写 json）。
    steady_grid=True：素材本来就是恒速（生成模型按锁定 BPM 出的 take）——不退到 PLP 跟踪，始终用拍点直线拟合的
    等距网格；网格贴不贴音乐看 A["_fit"]（mad/drift/kept/offgrid），由调用方决定收不收。"""
    import librosa
    if meter < 2:
        raise CtvError("--meter 至少 2（4/4 写 4，3/4 写 3）。")
    y = np.ascontiguousarray(y, np.float32)
    fr = SR / HOP
    S = np.abs(librosa.stft(y, n_fft=NFFT, hop_length=HOP))
    nf = S.shape[1]
    t = np.arange(nf) / fr
    rms = librosa.feature.rms(y=y, frame_length=NFFT, hop_length=HOP)[0][:nf]
    rs = smooth(20 * np.log10(np.maximum(rms, 1e-6)), 5)
    ref = float(np.percentile(rs, 95))
    if ref < -80:
        raise CtvError("整段几乎是静音（95% 分位 RMS < −80 dBFS），量不出东西。")
    active = rs > ref - 50
    first_sound = float(t[np.argmax(active)])
    tail_end = float(t[np.nonzero(rs >= ref - 40)[0][-1]])
    cent = librosa.feature.spectral_centroid(S=S, sr=SR)[0][:nf]
    P2 = S ** 2
    fmax = min(12000.0, SR / 2)
    mel = librosa.feature.melspectrogram(S=P2, sr=SR, n_mels=64, fmax=fmax)
    mel_db = librosa.power_to_db(mel, ref=np.max)
    oenv = librosa.onset.onset_strength(S=mel_db, sr=SR)[:nf]
    mf = librosa.mel_frequencies(n_mels=66, fmax=fmax)[1:-1]
    low = mf < 200
    if low.sum() < 2:
        low[:2] = True
    oenv_low = librosa.onset.onset_strength(S=mel_db[low], sr=SR)[:nf]
    low_e = mel_db[low].mean(0)

    # 起音（帧级检出 → 样本级细化）
    of = librosa.onset.onset_detect(onset_envelope=oenv, sr=SR, hop_length=HOP, units="frames")
    omax = float(oenv.max()) or 1.0
    onsets = [(refine_onset(y, f / fr), float(oenv[f] / omax)) for f in of]
    ot = np.array([o[0] for o in onsets]) if onsets else np.zeros(0)
    ostr = np.array([o[1] for o in onsets]) if onsets else np.zeros(0)

    # 拍子
    def track(tight):
        kw = dict(onset_envelope=oenv, sr=SR, hop_length=HOP, units="time", tightness=tight)
        if bpm:
            kw["bpm"] = float(bpm)
        _, tb = librosa.beat.beat_track(**kw)
        tb = np.asarray(tb, np.float64)
        if len(ot) and len(tb):   # 拍点吸到 70ms 内最近的起音上
            so = ot[ostr >= 0.1]
            if len(so):
                cand = so[np.abs(so[None, :] - tb[:, None]).argmin(1)]
                tb = np.where(np.abs(cand - tb) < 0.07, cand, tb)
                tb = np.unique(np.round(tb, 4))
        return tb

    def offgrid(a0, P):
        """强起音里离半拍网格 >35ms 的比例（网格对不上音乐 = 变速/估错）。"""
        if len(ot) < 8:
            return 0.0
        s = ot[ostr >= np.percentile(ostr, 50)]
        dev = s - (a0 + P / 2 * np.round((s - a0) / (P / 2)))
        return float(np.mean(np.abs(dev) > 0.035))

    tb = track(100)
    if len(tb) < 4:
        raise CtvError("只找到不到 4 个拍点：这段可能没有稳定节拍（纯铺底/自由节奏）。用 --bpm 指定，"
                       "或改用 t:秒 做锚点。")
    P0 = 60.0 / bpm if bpm else float(np.median(np.diff(tb)))
    P, a0, mad, drift, kept = _fit_grid(tb, P0, local=steady_grid)
    og = offgrid(a0, P)
    steady = mad < 0.012 and drift < 0.006 and kept >= 0.85 and og < 0.2
    fit = dict(mad=mad, drift=drift, kept=kept, offgrid=og, steady=steady)
    if not steady and not steady_grid:   # 变速（或局部伸缩过）：不套等距网格，改用 PLP 局部脉冲（速度限在全局 ±15%），再吸到起音上
        bpm0 = 60.0 / P
        pl = librosa.beat.plp(onset_envelope=oenv, sr=SR, hop_length=HOP, tempo_min=bpm0 / 1.15,
                              tempo_max=bpm0 * 1.15)
        lm = librosa.util.localmax(pl) & (pl > 0.1 * pl.max())
        pk = np.nonzero(lm)[0] / fr
        if len(ot) and len(pk):
            so = ot[ostr >= 0.1]
            if len(so):
                cand = so[np.abs(so[None, :] - pk[:, None]).argmin(1)]
                pk = np.where(np.abs(cand - pk) < 0.07, cand, pk)
        keep = [pk[0]] if len(pk) else []
        for x in pk[1:]:
            if x - keep[-1] >= 0.6 * P:
                keep.append(x)
        if len(keep) >= 4:
            tb = np.array(keep)
        P = float(np.median(np.diff(tb)))
    lo_t, hi_t = max(0.0, first_sound - 0.5 * P), tail_end + 0.5 * P
    if steady or steady_grid:
        k = np.arange(math.ceil((lo_t - a0) / P), math.floor((hi_t - a0) / P) + 1)
        g = a0 + P * k
        if len(ot):
            j = np.round((ot - a0) / P)
            dev = ot - (a0 + P * j)
            sel = (np.abs(dev) < 0.04) & (ostr >= 0.15)
            if sel.sum() >= 4:
                g = g + float(np.median(dev[sel]))
        beats = g[(g >= -1e-6) & (g >= lo_t - 0.03)]
    else:
        beats = _fill_beats(tb, P, lo_t, hi_t)
    if len(beats) < 2:
        raise CtvError("拍点网格建不起来（有效声音太短）。用 --bpm 指定，或改用 t:秒 做锚点。")

    # 下拍相位：低频起音 + 总起音 + 和声变化 + 低频能量
    bfr = np.clip(np.round(beats * fr).astype(int), 0, nf - 1)

    def peak_at(env):
        return np.array([env[max(0, f - 2):min(nf, f + 5)].max() for f in bfr])

    chroma = librosa.feature.chroma_stft(S=P2, sr=SR)[:, :nf]
    chs = _beat_sync(chroma, bfr, nf)
    chs = chs / (np.linalg.norm(chs, axis=0, keepdims=True) + 1e-9)
    cchg = np.r_[0.0, 1 - (chs[:, 1:] * chs[:, :-1]).sum(0)]
    lowE = _beat_sync(low_e[None], bfr, nf)[0]

    def nz(v):
        v = np.asarray(v, np.float64) - np.min(v)
        p = np.percentile(v, 95)
        return v / p if p > 0 else v

    sc = nz(peak_at(oenv_low)) + 0.5 * nz(peak_at(oenv)) + 0.5 * nz(cchg) + 0.3 * nz(lowE)
    act_b = rs[bfr] > ref - 30
    phase = []
    for k in range(meter):
        m = act_b[k::meter]
        phase.append(float(sc[k::meter][m].mean()) if m.any() else 0.0)
    if first_bar is not None:
        k0 = int(np.argmin(np.abs(beats - first_bar))) % meter
        db_conf = None
    else:
        k0 = int(np.argmax(phase))
        srt = sorted(phase)
        db_conf = round((srt[-1] - srt[-2]) / srt[-1], 3) if srt[-1] > 0 else 0.0
    bars = beats[k0::meter]

    # 拍同步特征（段落 / conform 选小节）
    mfcc = librosa.feature.mfcc(S=mel_db, n_mfcc=13)[:, :nf]
    lc = np.log2(np.maximum(cent, 50.0))
    Xb = np.vstack([_beat_sync(mfcc, bfr, nf), chs, _beat_sync(rs[None], bfr, nf), _beat_sync(lc[None], bfr, nf)])
    Z = (Xb - Xb.mean(1, keepdims=True)) / (Xb.std(1, keepdims=True) + 1e-6)
    nb = Z.shape[1]

    # 段落：Foote 棋盘核 novelty（拍同步自相似）
    secs = []
    if nb >= 4 * meter:
        Zn = Z / (np.linalg.norm(Z, axis=0, keepdims=True) + 1e-9)
        SSM = Zn.T @ Zn
        R = 2 * meter if nb >= 8 * meter else meter
        s = np.r_[-np.ones(R), np.ones(R)]
        gg = np.exp(-0.5 * (np.linspace(-1, 1, 2 * R) / 0.5) ** 2)
        K = np.outer(s, s) * np.outer(gg, gg)
        Pd = np.pad(SSM, R, mode="edge")
        nov = np.array([(K * Pd[i:i + 2 * R, i:i + 2 * R]).sum() for i in range(nb)])
        # 段落只落在小节线上：在下拍处取 novelty（±1 拍取大），再在下拍之间挑峰
        bidx = list(range(k0, nb, meter))
        nb_ = np.array([nov[max(0, j - 1):j + 2].max() for j in bidx])
        med = np.median(nb_)
        thr = med + 0.35 * (nb_.max() - med)
        cand = []
        for q, j in enumerate(bidx):
            w = nb_[max(0, q - 1):q + 2]
            if nb_[q] >= w.max() and nb_[q] > thr and beats[j] > bars[0] + meter * P * 0.99 \
                    and beats[j] < tail_end - P:
                cand.append((float(nb_[q]), j))
        cand.sort(reverse=True)
        for v, j in cand:
            if all(abs(j - jj) >= 2 * meter for _, jj in secs):
                secs.append((v, j))
        secs.sort(key=lambda x: x[1])
    nmax = max([v for v, _ in secs], default=1.0)
    sections = [dict(n=1, t=r4(max(first_sound, min(bars[0], first_sound + P)) if bars[0] > first_sound + P
                                 else bars[0]), novelty=None)]
    for v, j in secs:
        sections.append(dict(n=len(sections) + 1, t=r4(beats[j]), novelty=round(v / nmax, 3)))

    # 候选爆点：能量 + 亮度突增
    Wa, Wb = max(2, int(round(P * fr))), max(2, int(round(2 * P * fr)))
    f = np.arange(nf)

    def wmean(x, a, b):
        cs = np.r_[0.0, np.cumsum(x)]
        a, b = np.clip(a, 0, nf), np.clip(b, 0, nf)
        return (cs[b] - cs[a]) / np.maximum(b - a, 1)

    lcz = np.where(active, lc, np.min(lc[active]))
    rsc = np.maximum(rs, ref - 60)   # 静音按 −60dB 算，免得「+95dB」这种没意义的数
    after, before = wmean(rsc, f, f + Wa), wmean(rsc, f - Wb, f)
    dc = np.clip(wmean(lcz, f, f + Wa) - wmean(lcz, f - Wb, f), -3, 3)   # 从静音进来时亮度差没意义，封顶 3 个倍频程
    hs = (after - before) + 6 * dc + 0.5 * (after - ref)
    hs[(t < first_sound + 2 * P) | (t > tail_end - 0.5 * P)] = -np.inf
    hits = []
    for i in _pick(hs, t, meter * P * 0.99, 3.0, n_hits):
        th = t[i]
        if len(ot):
            near = np.nonzero((ot >= th - 0.5 * P) & (ot <= th + 0.6 * P))[0]
            if len(near):
                th = float(ot[near[np.argmax(ostr[near])]])
        hits.append(dict(rank=len(hits) + 1, t=r4(th), score=round(float(hs[i]), 1), pos=None,
                         d_rms_db=round(float(after[i] - before[i]), 1), d_bright_oct=round(float(dc[i]), 2)))

    # 候选停顿：突然变静，后面又回来
    Wb2, Wa2 = Wa, max(2, int(round(0.5 * P * fr)))
    b2, a2 = wmean(rsc, f - Wb2, f), wmean(rsc, f, f + Wa2)
    drop = b2 - a2
    drop[(t < first_sound + P) | (b2 < ref - 25) | (t > tail_end - 0.5 * P)] = -np.inf
    from scipy.ndimage import maximum_filter1d
    fwdmax = maximum_filter1d(rs, Wa2, origin=-(Wa2 // 2), mode="nearest")   # 往后半拍里的最大值
    stops = []
    for i in _pick(drop, t, meter * P * 0.99, 12.0, n_stops * 3):
        lvl = b2[i]
        seg = np.nonzero(fwdmax[max(0, i - Wb2):] < lvl - 10)[0]   # 持续半拍都静才算停
        if not len(seg):
            continue
        gi = max(0, i - Wb2) + int(seg[0])
        rec = np.nonzero(rs[gi:] >= lvl - 6)[0]
        if not len(rec) or t[gi + rec[0]] > tail_end - 0.1:
            continue   # 没回来 = 结尾，不算停顿
        ri = gi + int(rec[0])
        ts = float(t[gi])
        bi = float(beat_index(beats, P, ts))
        if abs(round(bi) - bi) * P < 0.15:   # 离拍 150ms 内：算停在那一拍
            ts = float(beat_time(beats, P, round(bi)))
        stops.append(dict(rank=len(stops) + 1, t=r4(ts), depth_db=round(float(lvl - rs[gi:ri + 1].min()), 1),
                          dur=r4(t[ri] - ts), pos=None))
        if len(stops) >= n_stops:
            break

    # 结尾：最后一个强起音（落在拍上优先）
    end_t = float(beats[-1])
    if len(ot):
        thr_s = 0.3 * float(np.percentile(ostr, 90))
        strong = np.nonzero((ostr >= thr_s) & (ot <= tail_end))[0]
        if len(strong):
            on_beat = [i for i in strong if np.min(np.abs(beats - ot[i])) < 0.08]
            end_t = float(ot[(on_beat or list(strong))[-1]])

    A = dict(sr=SR, duration=r4(len(y) / SR), bpm=round(60 / P, 2), bpm_alt=[round(30 / P, 2), round(120 / P, 2)],
             period=r4(P), tempo_mode="steady" if steady else ("grid" if steady_grid else "tracked"),
             tempo_resid_ms=round(mad * 1000, 1),
             meter=meter, first_bar=r4(bars[0]), downbeat_conf=db_conf, n_bars=int(len(bars)),
             first_sound=r4(first_sound), tail_end=r4(tail_end),
             beats=[r4(b) for b in beats], bars=[r4(b) for b in bars],
             onsets=[dict(t=r4(a), strength=round(s, 3)) for a, s in onsets],
             sections=sections, hits=hits, stops=stops, end=dict(t=r4(end_t)),
             curves=dict(hop_s=r4(HOP / SR), rms_db=[round(float(v), 1) for v in rs],
                         bright_hz=[round(float(v)) for v in smooth(cent, 9)]),
             P=P, k0=k0, _fit=fit, _beats=beats, _Z=Z, _t=t, _rs=rs, _cent=cent, _ref=ref,
             _secs=[beats[j] for _, j in secs])
    for d in sections + hits + stops + [A["end"]]:
        d["pos"] = pos_str(A, d["t"])
    A["tail_pos"] = pos_str(A, tail_end)
    return A


def public(A: dict) -> dict:
    return {k: v for k, v in A.items() if not k.startswith("_") and k not in ("P", "k0")}


def summary_lines(A: dict) -> list[str]:
    L = []
    L.append(f"BPM   {A['bpm']:.2f}（拍长 {A['period']:.3f}s；{'稳速网格' if A['tempo_mode'] == 'steady' else '跟踪拍点'}，"
             f"残差 {A['tempo_resid_ms']}ms）  听着是一半/两倍就用 --bpm {A['bpm_alt'][0]:g} / {A['bpm_alt'][1]:g}")
    conf = "人工指定" if A["downbeat_conf"] is None else f"下拍置信 {A['downbeat_conf']:.2f}" + \
        ("（偏低，听感不对就用 --first-bar 秒）" if A["downbeat_conf"] < 0.1 else "")
    L.append(f"拍号  {A['meter']}/4  第1小节起于 {A['first_bar']:.3f}s  共 {A['n_bars']} 小节  {conf}")
    L.append("段落  " + "  ".join(f"section:{s['n']} {s['t']:.2f}s({s['pos']})" for s in A["sections"]))
    if A["hits"]:
        for h in A["hits"]:
            nm = "hit" if h["rank"] == 1 else f"hit{h['rank']}"
            L.append(f"爆点  {nm:<5} {h['t']:8.3f}s  {h['pos']:>8}  分 {h['score']:5.1f}"
                     f"（能量 {h['d_rms_db']:+.1f}dB，亮度 {h['d_bright_oct']:+.2f} 倍频程）")
    else:
        L.append("爆点  没有明显的能量/亮度突增（全曲平稳）")
    if A["stops"]:
        for s in A["stops"]:
            nm = "stop" if s["rank"] == 1 else f"stop{s['rank']}"
            L.append(f"停顿  {nm:<5} {s['t']:8.3f}s  {s['pos']:>8}  深 {s['depth_db']:.0f}dB  持续 {s['dur']:.2f}s")
    else:
        L.append("停顿  没检出（没有「突然变静又回来」的地方）")
    L.append(f"结尾  end（最后强拍）{A['end']['t']:.3f}s {A['end']['pos']}   tail（−40dB）{A['tail_end']:.2f}s"
             f"   时长 {A['duration']:.2f}s")
    return L


# ================================================================ 画图
def _plt():
    import os
    os.environ.setdefault('MPLCONFIGDIR', str(Path.cwd() / '.cache' / 'matplotlib'))
    import matplotlib
    matplotlib.use("Agg")
    import logging
    logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)   # 字体回退的 findfont 提示不刷屏
    import matplotlib.pyplot as plt
    from matplotlib import font_manager, rcParams
    import glob
    zh = False
    cands = FONTS[:1] + sorted(glob.glob("/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang*.ttc")) + FONTS[1:]
    for c in cands:
        if Path(c).exists():
            try:
                font_manager.fontManager.addfont(c)
                rcParams["font.family"] = [font_manager.FontProperties(fname=c).get_name(), "DejaVu Sans"]
                zh = True
                break
            except Exception:
                continue
    rcParams["axes.unicode_minus"] = False
    return plt, zh


def plot_music(A: dict, mono: np.ndarray, png, title: str, marks=()):
    """波形 + RMS + 亮度；竖线标拍/小节/段落/爆点/停顿/结尾。marks: [(t, 标签, 颜色, 线型)] 额外标记。"""
    plt, zh = _plt()
    T = (lambda z, e: z) if zh else (lambda z, e: e)
    from matplotlib.lines import Line2D
    from matplotlib.ticker import MultipleLocator
    t, rs, cent, ref = A["_t"], A["_rs"], A["_cent"], A["_ref"]
    dur = len(mono) / SR
    fig, ax = plt.subplots(3, 1, figsize=(16, 8.6), sharex=True, gridspec_kw=dict(height_ratios=[1.25, 1, 0.75]))
    k = max(1, len(mono) // 4000)
    m = mono[:len(mono) // k * k].reshape(-1, k)
    tt = (np.arange(m.shape[0]) + 0.5) * k / SR
    ax[0].fill_between(tt, m.min(1), m.max(1), color="#3a3f4b", lw=0)
    pk = max(float(np.abs(mono).max()), 1e-3)
    ax[0].set_ylim(-pk * 1.08, pk * 1.08)
    ax[0].set_ylabel(T("波形", "waveform"))
    ax[1].plot(t, rs, color="#d2691e", lw=1.1)
    ax[1].axhline(ref - 40, color="#888", ls=":", lw=1)
    ax[1].text(0.002, ref - 40, "−40dB", transform=ax[1].get_yaxis_transform(), fontsize=8, color="#666", va="bottom")
    ax[1].set_ylim(max(ref - 62, float(rs.min()) - 2), ref + 8)
    ax[1].set_ylabel(T("响度 RMS dBFS", "RMS dBFS"))
    ax[2].plot(t, smooth(cent, 9) / 1000, color="#1f6fd1", lw=1.1)
    ax[2].set_ylabel(T("亮度 kHz\n（频谱质心）", "brightness kHz\n(centroid)"))
    ax[2].set_xlabel(T("秒", "seconds"))
    for a_ in ax:
        for b in A["_beats"]:
            a_.axvline(b, color="#000", alpha=0.07, lw=0.6)
        for b in A["bars"]:
            a_.axvline(b, color="#000", alpha=0.28, lw=0.9)
    step = max(1, math.ceil(len(A["bars"]) / 40))
    for i, b in enumerate(A["bars"]):
        if i % step == 0 and b <= dur:
            ax[0].text(b, 1.01, str(i + 1), transform=ax[0].get_xaxis_transform(), fontsize=7.5, ha="center",
                       va="bottom", color="#555")
    ev = []
    for s in A["sections"][1:]:
        ev.append((s["t"], T(f"段{s['n']}", f"sec{s['n']}"), "#2b8a3e", "--"))
    for h in A["hits"]:
        ev.append((h["t"], T(f"爆点{h['rank']}", f"hit{h['rank']}"), "#e03131", "-"))
    for s in A["stops"]:
        ev.append((s["t"], T(f"停顿{s['rank']}", f"stop{s['rank']}"), "#9c36b5", "-"))
    ev.append((A["end"]["t"], "end", "#0b7285", "-"))
    ev.append((A["tail_end"], "−40dB", "#868e96", "--"))
    ev += list(marks)
    ys = [0.93, 0.80, 0.67, 0.54]
    for j, (x, lab, col, ls) in enumerate(sorted(ev, key=lambda e: e[0])):
        for a_ in ax:
            a_.axvline(x, color=col, ls=ls, lw=1.6, alpha=0.9)
        ax[0].text(x, ys[j % len(ys)], " " + lab, transform=ax[0].get_xaxis_transform(), fontsize=9, color=col,
                   ha="left", va="center", bbox=dict(fc="white", ec="none", alpha=0.75, pad=0.5))
    leg = [Line2D([], [], color="#000", alpha=0.28, lw=0.9, label=T("小节线（上方数字=小节号）", "bar lines (numbers on top)")),
           Line2D([], [], color="#000", alpha=0.1, lw=0.6, label=T("拍", "beats")),
           Line2D([], [], color="#2b8a3e", ls="--", label=T("段落边界", "section")),
           Line2D([], [], color="#e03131", label=T("候选爆点", "hit")),
           Line2D([], [], color="#9c36b5", label=T("候选停顿", "stop")),
           Line2D([], [], color="#0b7285", label=T("最后强拍 end", "end (last strong beat)"))]
    if marks:
        cols = {}
        for _, lab, col, ls in marks:
            cols.setdefault((col, ls), lab.split(" ")[0])
        for (col, ls), lab in cols.items():
            leg.append(Line2D([], [], color=col, ls=ls, label=lab))
    ax[1].legend(handles=leg, loc="lower left", fontsize=8, ncol=4, framealpha=0.85)
    ax[2].set_xlim(0, dur)
    ax[2].xaxis.set_major_locator(MultipleLocator(1 if dur <= 45 else (5 if dur <= 240 else 15)))
    ax[0].set_title(title, loc="left", pad=18, fontsize=12)
    fig.tight_layout()
    Path(png).parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(str(png), dpi=100)
    plt.close(fig)


def cmd_analyze(a) -> int:
    y = load_audio(a.src)
    mono = y.mean(0)
    A = analyze_audio(mono, bpm=a.bpm, meter=a.meter, first_bar=a.first_bar, n_hits=a.hits)
    lu = lufs_of(y)
    pk = db(np.abs(y).max())
    out = Path(a.out) if a.out else Path(a.src).with_suffix(".music.json")
    J = public(A)
    J = dict(source=str(Path(a.src).resolve()), channels=int(y.shape[0]), loudness=dict(lufs=round(lu, 1),
             peak_dbfs=round(pk, 1)), **J)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(J, ensure_ascii=False, indent=1) + "\n")
    print(f"文件  {Path(a.src).name}  {A['duration']:.2f}s  {SR}Hz {y.shape[0]}ch  响度 {lu:.1f} LUFS  峰值 {pk:.1f} dBFS")
    print("\n".join(summary_lines(A)))
    if a.png:
        plot_music(A, mono, a.png, f"{Path(a.src).name}   BPM {A['bpm']:.1f}   {A['meter']}/4   "
                   f"{A['n_bars']} bars   {A['duration']:.2f}s   {lu:.1f} LUFS")
        print(f"图    {a.png}")
    print(f"数据  {out}")
    return 0


# ================================================================ conform
def load_timeline(path) -> dict:
    try:
        tl = json.loads(Path(path).read_text())
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了 timeline {path}：{e}。timeline.json 由 assemble.py 写出（shots 里每镜有 id、start_s）。")
    if not isinstance(tl.get("shots"), list) or not tl["shots"]:
        raise CtvError(f"{path} 里没有 shots 列表。用 assemble.py 写出的 timeline.json。")
    return tl


def film_time(s: str, tl: dict | None, film: float) -> float:
    if s == "end":
        return film
    if s.startswith("cut:"):
        sid = s[4:]
        if tl is None:
            raise CtvError(f"锚点用了 {s}，要同时给 --timeline timeline.json。")
        for sh in tl["shots"]:
            if str(sh.get("id")) == sid:
                return float(sh["start_s"])
        raise CtvError(f"timeline 里没有镜头 {sid!r}。有：{', '.join(str(x.get('id')) for x in tl['shots'])}")
    try:
        return float(s)
    except ValueError:
        raise CtvError(f"片子一侧写秒数、cut:<镜头id> 或 end（收到 {s!r}）。")


MUSIC_EVENTS = "hit / hit2… / stop / stop2… / section:N / bar:N[:拍] / t:秒 / end / tail / start"


def music_time(s: str, A: dict) -> float:
    def nth(prefix, lst, what):
        n = int(s[len(prefix):] or 1)
        if not 1 <= n <= len(lst):
            raise CtvError(f"{s}：这段音乐只量出 {len(lst)} 个{what}。看 analyze 的表和 PNG 挑，或改用 t:秒 / bar:N。")
        return float(lst[n - 1]["t"])
    try:
        if s in ("end",):
            return float(A["end"]["t"])
        if s == "tail":
            return float(A["tail_end"])
        if s == "start":
            return float(A["first_sound"])
        if s.startswith("hit") and (s == "hit" or s[3:].isdigit()):
            return nth("hit", A["hits"], "候选爆点")
        if s.startswith("stop") and (s == "stop" or s[4:].isdigit()):
            return nth("stop", A["stops"], "候选停顿")
        if s.startswith("section:"):
            n = int(s[8:])
            if not 1 <= n <= len(A["sections"]):
                raise CtvError(f"{s}：只量出 {len(A['sections'])} 段（section:1 = 开头）。")
            return float(A["sections"][n - 1]["t"])
        if s.startswith("bar:"):
            parts = s[4:].split(":")
            n, b = float(parts[0]), float(parts[1]) if len(parts) > 1 else 1.0
            if not (1 <= b < A["meter"] + 1):
                raise CtvError(f"{s}：拍要在 1..{A['meter']}（可带小数）。")
            return bar_time(A, n, b)
        if s.startswith("t:"):
            return float(s[2:])
    except ValueError:
        pass
    raise CtvError(f"音乐事件 {s!r} 不认识。可写：{MUSIC_EVENTS}")


def avoid_intervals(A: dict, anchors: list[dict]) -> list[tuple[float, float, str]]:
    """不能删/循环的地方：锚点、前 3 个爆点所在小节（连同它前面一拍的引子）、停顿所在小节。"""
    out = []
    P = A["P"]
    for an in anchors:
        a0, b0 = bar_span(A, an["M"])
        out.append((min(a0, an["M"] - P), b0, f"锚点 {an['label']}"))
    for h in A["hits"][:3]:
        a0, b0 = bar_span(A, h["t"])
        out.append((min(a0, h["t"] - P), b0, f"爆点{h['rank']}"))
    for s in A["stops"]:
        a0, _ = bar_span(A, s["t"])
        _, b1 = bar_span(A, s["t"] + s["dur"])
        out.append((a0, b1, f"停顿{s['rank']}"))
    return out


def _ctx_dist(Z: np.ndarray, a: int, b: int, meter: int) -> float:
    nb = Z.shape[1]
    ds = [np.linalg.norm(Z[:, a + j] - Z[:, b + j]) for j in range(meter) if a + j < nb and b + j < nb]
    ds += [np.linalg.norm(Z[:, a - j] - Z[:, b - j]) for j in range(1, meter + 1) if a - j >= 0 and b - j >= 0]
    return float(np.mean(ds)) / math.sqrt(Z.shape[0]) if ds else 1.0


def _best_block(A: dict, m0: float, m1: float, e: int, typ: int, avoid) -> dict | None:
    beats, meter, k0, Z = A["_beats"], A["meter"], A["k0"], A["_Z"]
    nb = len(beats)
    al = (meter, max(1, meter // 2), 1)[typ]
    # 删：一整块 |e| 拍。循环：一块 L 拍放 n 遍，余下 r 拍在块尾再往回跳 r 拍（r 也按 al 对齐），块越长越不单调
    Ls = [abs(e)] if e < 0 else [L for L in range(al, e + 1, al)]
    mid, span = (m0 + m1) / 2, max(m1 - m0, 1e-6)
    best = None
    for L in Ls:
        n, r = (1, 0) if e < 0 else divmod(e, L)
        for s in range(0, nb - L):
            if (s - k0) % al:
                continue
            bs, be = float(beats[s]), float(beats[s + L])
            if bs < m0 - 1e-3 or be > m1 + 1e-3:
                continue
            if any(bs < x1 - 1e-4 and be > x0 + 1e-4 for x0, x1, _ in avoid):
                continue
            c = _ctx_dist(Z, s, s + L, meter) + 0.3 * (n - 1) + 0.05 * abs((bs + be) / 2 - mid) / span
            if r:
                c += 0.2 + _ctx_dist(Z, s + L - r, s + L, meter)
            c += 0.5 * sum(bs + 1e-3 < sb < be - 1e-3 for sb in A["_secs"])
            if best is None or c < best[0]:
                best = (c, s, L, n, r, bs, be)
    if best is None:
        return None
    c, s, L, n, r, bs, be = best
    unit = (lambda L: f"{L // meter} 小节") if L % meter == 0 else (lambda L: f"{L} 拍")
    where = f"{pos_str(A, bs)}–{pos_str(A, be)}（{bs:.2f}–{be:.2f}s）"
    if e < 0:
        pieces = [(m0, bs), (be, m1)]
        edit = f"删 {unit(L)}：{where}"
        delta = -(be - bs)
    else:
        rs_ = float(beats[s + L - r]) if r else be
        pieces = [(m0, be)] + [(bs, be)] * (n - 1) + ([(rs_, be)] if r else []) + [(bs, m1)]
        edit = f"循环 {unit(L)}：{where} 多放 {n} 遍" + (f"，再补块尾 {unit(r)}（{rs_:.2f}–{be:.2f}s）" if r else "")
        delta = n * (be - bs) + (be - rs_)
    pieces = [p for p in pieces if p[1] - p[0] > 1e-4]
    return dict(cost=c, pieces=pieces, edits=[edit], delta=delta, sim=round(c, 3))


def plan_region(A, m0, m1, target, avoid, max_stretch, allow, forced_e=None) -> dict | None:
    P, meter = A["P"], A["meter"]
    Lm = m1 - m0
    es = [forced_e] if forced_e is not None else range(math.floor((target - Lm) / P) - meter,
                                                        math.ceil((target - Lm) / P) + meter + 1)
    best = fallback = None
    for e in es:
        typ = 0 if e % meter == 0 else (1 if meter % 2 == 0 and e % (meter // 2) == 0 else 2)
        if typ > allow:
            continue
        opt = dict(cost=0.0, pieces=[(m0, m1)], edits=[], delta=0.0) if e == 0 else _best_block(A, m0, m1, e, typ, avoid)
        if opt is None:
            continue
        new = Lm + opt["delta"]
        if new <= 0:
            continue
        rate = 1.0 if forced_e is not None else new / target
        if abs(new - target) <= SLACK:   # 差 ≤10ms 不值得过相位声码器（会抹起音），直接认这点误差
            rate = 1.0
        st = abs(rate - 1)
        c = dict(opt, e=e, typ=typ, rate=rate, new=new, resid=0.0,
                 cost_total=(0, 2, 4)[typ] + 0.25 * abs(e) / meter + 100 * st + 0.5 * opt["cost"])
        if forced_e is not None or st <= max_stretch + 1e-9:
            if best is None or c["cost_total"] < best["cost_total"]:
                best = c
        else:
            rc = 1 + math.copysign(max_stretch, rate - 1)
            c.update(rate=rc, resid=target - new / rc)
            if fallback is None or abs(c["resid"]) < abs(fallback["resid"]):
                fallback = c
    return best or fallback


def _fades(n: int, law: str):
    x = (np.arange(n) + 0.5) / n
    if law == "power":
        return np.sin(np.pi / 2 * x).astype(np.float32), np.cos(np.pi / 2 * x).astype(np.float32)
    return x.astype(np.float32), (1 - x).astype(np.float32)


def _law(o: np.ndarray, i: np.ndarray) -> tuple[str, float]:
    den = math.sqrt(float((o * o).sum()) * float((i * i).sum()))
    c = float((o * i).sum()) / den if den > 1e-12 else 0.0
    return ("gain" if c > 0.6 else "power"), c


def render_region(y, mono, pieces, rate, xf, g, zc):
    """pieces: [(a,b)] 源样本 或 (None, L) 静音。返回 (seg, T, 拼接信息)，seg 覆盖输出 [-(g+xf), T)。
    拼接点放在下拍前 g 个样本：淡化区 [p-g-xf, p-g]，下拍本身全音量。"""
    import librosa
    pcs = [list(p) for p in pieces]
    n = len(pcs)
    info = []
    for i in range(n - 1):   # 淡化起点挪到两边都靠近过零的位置（两边同挪，不改时值）
        if pcs[i][0] is None or pcs[i + 1][0] is None:
            continue
        o0, i0 = pcs[i][1] - g - xf, pcs[i + 1][0] - g - xf
        ds = np.arange(-zc, zc + 1)
        cost = np.abs(take(mono, o0 - zc, o0 + zc + 1)) + np.abs(take(mono, i0 - zc, i0 + zc + 1))
        d = int(ds[np.argmin(cost)])
        pcs[i][1] += d
        pcs[i + 1][0] += d
    lens = [(p[1] if p[0] is None else p[1] - p[0]) for p in pcs]
    total = int(sum(lens))
    pre = g + xf
    margin = int(0.1 * SR)
    cpre = int(math.ceil(pre * rate)) + margin
    cpost = margin
    ch = y.shape[0]
    arr = np.zeros((ch, cpre + total + cpost), np.float32)
    laws = []
    for i in range(n - 1):
        if pcs[i][0] is None or pcs[i + 1][0] is None:
            laws.append(("power", 0.0))
            continue
        b, a2 = pcs[i][1], pcs[i + 1][0]
        laws.append(_law(take(mono, b - g - xf, b - g), take(mono, a2 - g - xf, a2 - g)))
    pos = 0
    for i, p in enumerate(pcs):
        L = lens[i]
        lead = cpre if i == 0 else pre
        post = cpost if i == n - 1 else -g
        if p[0] is None:
            seg = np.zeros((ch, lead + L + post), np.float32)
        else:
            seg = take(y, p[0] - lead, p[1] + post)
        w = np.ones(seg.shape[1], np.float32)
        if i > 0:
            w[:xf] = _fades(xf, laws[i - 1][0])[0]
        if i < n - 1:
            w[-xf:] = _fades(xf, laws[i][0])[1]
            info.append(dict(at_src=(pos + L) / SR, out_s=None if p[0] is None else pcs[i][1] / SR,
                             in_s=None if pcs[i + 1][0] is None else pcs[i + 1][0] / SR,
                             law=laws[i][0], corr=round(laws[i][1], 2)))
        st = cpre + pos - lead
        arr[:, st:st + seg.shape[1]] += seg * w
        pos += L
    if abs(rate - 1) > 1e-6:
        sx = librosa.effects.time_stretch(arr, rate=rate)
        T = int(round(total / rate))
        c0 = int(round(cpre / rate))
        out = take(sx, c0 - pre, c0 + T)
        # 相位声码器会抹平起音：区段开头（就是锚点，常是爆点）前 80ms 用原声，再 20ms 交叉淡入伸缩版
        # （80ms 处两边时间差 = 80ms × |1−1/rate| ≤ 2.4ms，听不出）
        K, X = int(0.08 * SR), int(0.02 * SR)
        if T > K + X:
            orig = arr[:, cpre - pre:cpre + K + X]
            w = np.ones(pre + K + X, np.float32)
            w[pre + K:] = np.linspace(1, 0, X, dtype=np.float32)
            out[:, :pre + K + X] = orig * w + out[:, :pre + K + X] * (1 - w)
    else:
        T = total
        out = arr[:, cpre - pre:cpre + T]
    for j in info:
        j["at_out"] = j["at_src"] / rate
    return out, T, info


def measure_offset(src: np.ndarray, M: float, out: np.ndarray, F: float, win=0.25, search=0.1):
    """事件在输出里相对 F 的偏移（秒）：两边各自把起音细化到样本再相减；没有清楚起音时退回 2ms 包络互相关；静音 None。"""
    from scipy.signal import correlate
    ws = take(src, int((M - 0.06) * SR), int((M + 0.06) * SR))
    wo = take(out, int((F - 0.06) * SR), int((F + 0.06) * SR))
    es, eo = env_fine(ws), env_fine(wo)
    if es.max() > 1e-4 and eo.max() > 1e-4 and es.max() > 3 * max(es[:int(0.03 * SR)].max(), 1e-9):
        return (refine_onset(out, F, 0.06, 0.06) - F) - (refine_onset(src, M, 0.06, 0.06) - M)
    w, s = int(win * SR), int(search * SR)
    a = take(src, int(M * SR) - w, int(M * SR) + w)
    b = take(out, int(F * SR) - w - s, int(F * SR) + w + s)
    ea, eb = env_fine(a), env_fine(b)
    if ea.max() < 1e-4 or eb.max() < 1e-4:
        return None
    ea -= ea.mean()
    eb -= eb.mean()
    c = correlate(eb, ea, mode="valid")
    return (int(np.argmax(c)) - s) / SR


def classify_tail(A: dict, m_last: float, out_avail: float, src_avail: float) -> tuple[str, str]:
    """结尾判据。返回 (kind, note)：kind = natural_at_anchor / hard_end / natural / decay。

    最后一个锚点已经对在素材的 −40dB 点（music_time 的 tail）或之后时，输出结尾就是
    自然衰减收住的；不能因为锚点贴着片尾就误报「会硬断」（那时再加 --tail 只会被成片时长截掉）。
    """
    if A["tail_end"] - m_last <= 0.05:
        return ("natural_at_anchor",
                f"结尾：最后一个锚点在素材 −40dB 点（{A['tail_end']:.2f}s）或之后，保留自然衰减")
    hard_src = float(np.mean(A["_rs"][-3:])) > A["_ref"] - 40
    avail = min(out_avail, src_avail) if hard_src else out_avail
    if out_avail < 0.05:
        return ("hard_end", "⚠ 最后一个锚点就在片尾，结尾没有衰减空间，会硬断：加 --tail 1.5 或把锚点前移")
    if (A["tail_end"] - m_last) <= avail - 0.05:
        return ("natural", f"结尾：保留自然衰减（素材 −40dB 点在锚点后 {A['tail_end'] - m_last:.2f}s，片尾前放得下）")
    return ("decay", "")


def cmd_conform(a) -> int:
    y = load_audio(a.audio)
    ch, n = y.shape
    mono = y.mean(0)
    dur = n / SR
    # 同一首曲子 analyze 过就沿用那份的 BPM / 第 1 小节，conform 不另起一套拍点网格。
    # 起因：一条 96 BPM 的曲子 analyze 量出 96，conform 自己重估成 128，按错的网格删/循环小节，
    # 拼接点落在小节中间，片子听着「没节奏」。
    mj = Path(a.audio).with_suffix(".music.json")
    if mj.exists() and (a.bpm is None or a.first_bar is None):
        try:
            prev = json.loads(mj.read_text())
            if a.bpm is None and prev.get("bpm"):
                a.bpm = float(prev["bpm"])
            if a.first_bar is None and prev.get("first_bar") is not None:
                a.first_bar = float(prev["first_bar"])
            print(f"沿用 {mj.name}：BPM {a.bpm:g}，第 1 小节 {a.first_bar:g}s（要改就显式给 --bpm / --first-bar）")
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            pass
    A = analyze_audio(mono, bpm=a.bpm, meter=a.meter, first_bar=a.first_bar)
    if a.bpm and abs(A.get("bpm", a.bpm) - a.bpm) / a.bpm > 0.03:
        raise CtvError(f"拍点网格量出 {A.get('bpm'):.2f} BPM，和给定的 {a.bpm:g} 差太多；先 analyze 确认速度再 conform。")
    P, meter = A["P"], A["meter"]
    film = float(a.to)
    if film <= 0:
        raise CtvError("--to 是片长秒数，要 > 0。")
    N = int(round((film + max(0.0, a.tail)) * SR))
    tl = load_timeline(a.timeline) if a.timeline else None
    anchors = []
    for s in a.anchor or []:
        if "=" not in s:
            raise CtvError(f"--anchor 写成 片子秒=音乐事件，如 9.5=hit、cut:s3=bar:9、end=end（收到 {s!r}）。")
        fl, ml = (x.strip() for x in s.split("=", 1))
        F, M = film_time(fl, tl, film), music_time(ml, A)
        if not 0 <= F <= N / SR + 1e-6:
            raise CtvError(f"锚点 {s}：片子时间 {F:.3f}s 不在 0..{N / SR:.2f}s 里。")
        if not 0 <= M <= dur:
            raise CtvError(f"锚点 {s}：音乐时间 {M:.3f}s 不在 0..{dur:.2f}s 里。")
        anchors.append(dict(F=F, M=M, label=s, film=fl, music=ml))
    anchors.sort(key=lambda x: x["F"])
    for x, z in zip(anchors, anchors[1:]):
        if z["F"] - x["F"] < 1e-3:
            raise CtvError(f"锚点 {x['label']} 和 {z['label']} 落在片子同一时刻，留一个。")
        if z["M"] <= x["M"]:
            raise CtvError(f"锚点 {x['label']} 在 {z['label']} 前面，但音乐里 {x['music']}（{x['M']:.2f}s）不早于 "
                           f"{z['music']}（{z['M']:.2f}s）。conform 只删/循环，不倒序：换音乐事件或调整锚点顺序。")
    xf = int(round(a.xfade_ms / 1000 * SR))
    g = int(round(0.003 * SR))
    zc = int(0.002 * SR)
    allow = 0 if a.bars_only else 2
    avoid = avoid_intervals(A, anchors)
    notes, regions = [], []

    # 开头
    head_fade = 0.0
    if anchors and anchors[0]["F"] > 1e-6:
        F1, M1 = anchors[0]["F"], anchors[0]["M"]
        if M1 >= F1:
            st = M1 - F1
            pieces = [(st, M1)]
            bl = [b for b in A["bars"] if abs(b - st) <= 0.03]
            if st <= A["first_sound"] + 0.02:
                notes.append(f"开头：音乐从 {st:.3f}s 进（素材自己的开头，没裁到声音）")
            elif bl:
                head_fade = 0.01
                notes.append(f"开头：从小节线 {st:.3f}s（第 {pos_of(A, st)[0]} 小节）进，10ms 防爆音")
            elif a.head == "bar":
                nxt = [b for b in A["bars"] if st < b < M1]
                if nxt:
                    pieces = [(None, nxt[0] - st), (nxt[0], M1)]
                    notes.append(f"开头：先静音 {nxt[0] - st:.2f}s，从下一小节线 {nxt[0]:.3f}s（第 {pos_of(A, nxt[0])[0]} 小节）进")
                else:
                    head_fade = P
                    notes.append(f"开头：锚点前没有完整小节，从 {st:.3f}s（{pos_str(A, st)}）淡入 {P:.2f}s")
            elif a.head == "cut":
                head_fade = 0.01
                notes.append(f"开头：从 {st:.3f}s（{pos_str(A, st)}）直接进（10ms 防爆音）")
            else:
                head_fade = a.fade_in if a.fade_in is not None else P
                notes.append(f"开头：从音乐 {st:.3f}s（{pos_str(A, st)}）进，淡入 {head_fade:.2f}s")
            regions.append(dict(kind="head", pieces=pieces, rate=1.0, edits=[], to=F1))
        else:
            deficit = F1 - M1
            k = int(deficit // (meter * P))
            pieces, edits, delta = [(0.0, M1)], [], 0.0
            for kk in range(k, 0, -1):
                opt = plan_region(A, 0.0, M1, 0.0, avoid, 0, 0, forced_e=kk * meter)
                if opt:
                    pieces, edits, delta = opt["pieces"], opt["edits"], opt["delta"]
                    break
            pad = F1 - (M1 + delta)
            if pad > 1e-4:
                pieces = [(None, pad)] + pieces
            notes.append(f"开头：音乐在锚点前只有 {M1:.2f}s，片子要 {F1:.2f}s" +
                         (f"；{edits[0]}" if edits else ("；差不到一小节，不循环" if k == 0 else
                                                          "；前奏里没有能循环的整小节")) +
                         (f"；开头补静音 {pad:.2f}s" if pad > 1e-4 else ""))
            regions.append(dict(kind="head", pieces=pieces, rate=1.0, edits=edits, to=F1))

    # 锚点之间
    for x, z in zip(anchors, anchors[1:]):
        target = z["F"] - x["F"]
        opt = plan_region(A, x["M"], z["M"], target, avoid, a.max_stretch, allow)
        R = dict(kind="mid", pieces=opt["pieces"], rate=opt["rate"], edits=list(opt["edits"]), resid=opt["resid"],
                 frm=x["label"], to_label=z["label"], music_len=z["M"] - x["M"], target=target, typ=opt["typ"],
                 zF=z["F"])
        if opt["rate"] == 1.0 and not opt["resid"] and abs(opt["new"] - target) > 1e-4:
            R["edits"].append(f"差 {(target - opt['new']) * 1000:+.1f}ms（≤{SLACK * 1000:.0f}ms 不伸缩，直接认）")
        if abs(opt["rate"] - 1) > 1e-6:
            R["edits"].append(f"伸缩 ×{1 / opt['rate']:.4f}（{(1 / opt['rate'] - 1) * 100:+.2f}%，保音高；"
                              f"这一段本地 BPM {A['bpm'] * opt['rate']:.2f}）")
        if opt["typ"] == 2:
            R["edits"].append("⚠ 删/加的是单拍，拍号会乱一下：一定要听")
        elif opt["typ"] == 1:
            R["edits"].append("注：半小节编辑（插了一个 2/4 小节），听一下衔接")
        if opt["resid"]:
            R["edits"].append(f"⚠ 伸缩已到上限 {a.max_stretch * 100:.0f}%，{z['label']} 会{'早' if opt['resid'] > 0 else '晚'}到 "
                              f"{abs(opt['resid']) * 1000:.0f}ms（--allow-miss 照出）")
        if not R["edits"]:
            R["edits"].append("原样（音乐间距正好等于片子间距）")
        if opt["resid"] and not a.allow_miss:
            need = abs(opt["new"] / target - 1)
            raise CtvError(
                f"{x['label']} → {z['label']} 对不上：音乐 {z['M'] - x['M']:.3f}s 要变成片子 {target:.3f}s，"
                f"按{'整小节' if allow == 0 else '小节/半小节/拍'}删或循环后最接近的是 {opt['new']:.3f}s，"
                f"要伸缩 {need * 100:.1f}%，超过上限 {a.max_stretch * 100:.0f}%。可以：①把片子锚点 {z['film']} 挪 "
                f"{(opt['new'] - target) * 1000:+.0f}ms（就不用伸缩）；"
                f"②放宽 --max-stretch {math.ceil(need * 100 + 0.5) / 100:g}（超过 3% 可能听得出）；"
                + ("③去掉 --bars-only 允许半小节/单拍编辑；" if allow == 0 else "")
                + "④加 --allow-miss 照样出（报告会写差多少 ms）。")
        regions.append(R)

    # 结尾段
    m_last = anchors[-1]["M"] if anchors else 0.0
    regions.append(dict(kind="tail", m0=m_last, rate=1.0, edits=[]))

    # 渲染
    segs, pos, junctions = [], 0, []
    for R in regions:
        if R["kind"] == "tail":
            T_fill = N - pos
            if T_fill <= 0:
                R["T"] = 0
                R["out0"] = pos
                continue
            R["pieces"] = [(R["m0"], R["m0"] + T_fill / SR)]
        pcs = [(None, int(round(p[1] * SR))) if p[0] is None else (int(round(p[0] * SR)), int(round(p[1] * SR)))
               for p in R["pieces"]]
        if R["kind"] == "mid" and not R["resid"] and abs(R["rate"] - 1) > 1e-9:
            # 量化后让伸缩比例正好落到下一个锚点的样本上（顺带吃掉前面区段 ≤10ms 的余差）
            tgt = int(round(R["zF"] * SR)) - pos
            tot = sum((p[1] if p[0] is None else p[1] - p[0]) for p in pcs)
            if tgt > 0:
                R["rate"] = tot / tgt
        seg, T, info = render_region(y, mono, pcs, R["rate"], xf, g, zc)
        R["out0"], R["T"] = pos, T
        for j in info:
            j["t_out"] = pos / SR + j["at_out"]
            junctions.append(j)
        segs.append((R, seg))
        pos += T
    out = np.zeros((ch, N), np.float32)
    pre = g + xf
    for idx, (R, seg) in enumerate(segs):
        w = np.ones(seg.shape[1], np.float32)
        T = R["T"]
        if idx > 0:
            prevR, pseg = segs[idx - 1]
            law, _ = _law(pseg.mean(0)[pre + prevR["T"] - g - xf:pre + prevR["T"] - g], seg.mean(0)[:xf])
            w[:xf] = _fades(xf, law)[0]
        else:
            w[:pre] = 0
        if idx < len(segs) - 1:
            law, _ = _law(seg.mean(0)[pre + T - g - xf:pre + T - g], segs[idx + 1][1].mean(0)[:xf])
            w[pre + T - g - xf:pre + T - g] = _fades(xf, law)[1]
            w[pre + T - g:] = 0
        s0 = R["out0"] - pre
        a0, b0 = max(0, s0), min(N, s0 + seg.shape[1])
        if b0 > a0:
            out[:, a0:b0] += (seg * w)[:, a0 - s0:b0 - s0]
    if head_fade > 0:
        k = min(N, int(head_fade * SR))
        out[:, :k] *= (np.sin(np.pi / 2 * (np.arange(k) + 0.5) / k) ** 2).astype(np.float32)

    # 结尾
    tailR = regions[-1]
    t_end = N / SR
    end_info = {}
    out0_t = tailR["out0"] / SR
    out_avail = t_end - out0_t
    src_avail = dur - m_last
    tail_kind, tail_note = classify_tail(A, m_last, out_avail, src_avail)
    hard_src = float(np.mean(A["_rs"][-3:])) > A["_ref"] - 40
    avail = min(out_avail, src_avail) if hard_src else out_avail
    if tail_kind == "natural_at_anchor":
        notes.append(tail_note)
        end_info = dict(kind="natural_at_anchor")
    elif tail_kind == "hard_end":
        notes.append(tail_note)
        end_info = dict(kind="none")
    elif tail_kind == "natural":
        notes.append(tail_note)
        end_info = dict(kind="natural", t0=out0_t)
    else:
        tau = a.tau
        if tau <= 0:
            raise CtvError("--tau 要 > 0（秒，默认 0.45）。")

        def tau_for(b):
            return min(tau, (avail - (b - m_last) - 0.02) / 4.6)
        # 衰减从一个强拍后开始：越晚越好（多留音乐），但 τ 不能被压到 0.6τ 以下；同等情况下优先小节线
        ok = [b for b in A["_beats"] if m_last - 1e-6 <= b and tau_for(b) >= 0.6 * tau]
        downs = [b for b in ok if np.min(np.abs(np.asarray(A["bars"]) - b)) < 1e-3]
        if downs and ok[-1] - downs[-1] <= 2 * P + 1e-6:
            m_dec = downs[-1]
        else:
            m_dec = ok[-1] if ok else m_last
        t0 = out0_t + (m_dec - m_last) + 0.02
        rem = out0_t + avail - t0
        tau_eff = tau if rem >= 4.6 * tau else max(rem / 4.6, 0.08)
        tt = np.arange(N) / SR
        envd = np.where(tt > t0, np.exp(-np.maximum(tt - t0, 0) / tau_eff), 1.0).astype(np.float32)
        out *= envd
        why = "素材在这里硬断" if hard_src and src_avail <= out_avail else "素材尾巴比片尾留的时间长"
        notes.append(f"结尾：{why}，从 {t0:.3f}s（音乐 {pos_str(A, m_dec)} 后 20ms）做指数衰减 τ={tau_eff:.2f}s"
                     + (f"（要 τ={tau:.2f}s 得留 {4.6 * tau + 0.02:.2f}s，现在只有 {rem + 0.02:.2f}s；想更自然就加 --tail "
                        f"{max(0.5, 4.6 * tau - rem):.1f}）" if tau_eff < tau else ""))
        end_info = dict(kind="decay", t0=t0, tau=tau_eff)
    k5 = int(0.005 * SR)
    out[:, -k5:] *= np.linspace(1, 0, k5, dtype=np.float32)
    pk = float(np.abs(out).max())
    if pk > 0.999:
        out *= 0.999 / pk
        notes.append(f"峰值 {db(pk):+.1f} dBFS 超了，整体压到 −0.01 dBFS")
    write_wav(a.out, out)

    # 量
    mono_out = out.mean(0)
    rows = []
    anchor_out = []
    for i, an in enumerate(anchors):
        Rs = [R for R in regions if R["kind"] != "head"]
        F_real = Rs[i]["out0"] / SR if i < len(Rs) else an["F"]
        meas = measure_offset(mono, an["M"], mono_out, F_real) if an["F"] < t_end - 0.01 else None
        if meas is not None:
            meas += F_real - an["F"]
        rows.append(dict(label=an["label"], F=an["F"], M=an["M"], pos=pos_str(A, an["M"]),
                         plan_ms=(F_real - an["F"]) * 1000, meas_ms=None if meas is None else meas * 1000))
        anchor_out.append(F_real)
    seg_tail = mono_out[-int(0.05 * SR):]
    last_db = db(np.sqrt(np.mean(seg_tail ** 2)) + 1e-12)
    if end_info.get("kind") in ("decay", "natural"):
        t0 = end_info["t0"]
        ref_seg = take(mono_out, int(t0 * SR), int((t0 + 0.05) * SR))
        start_db = db(np.sqrt(np.mean(ref_seg ** 2)) + 1e-12)
        end_info["drop_db"] = start_db - last_db
    try:
        A2 = analyze_audio(mono_out, bpm=None, meter=meter)
        bpm_out = A2["bpm"]
    except CtvError:
        A2, bpm_out = None, None
    stretched = [f"输出 {R['out0'] / SR:.2f}–{(R['out0'] + R['T']) / SR:.2f}s 本地 {A['bpm'] * R['rate']:.2f}"
                 f"（{(R['rate'] - 1) * 100:+.2f}%）" for R in regions
                 if R["kind"] == "mid" and abs(R["rate"] - 1) > 1e-4]

    L = [f"# conform：{Path(a.audio).name} → {Path(a.out).name}", "",
         f"- 片长 {film:g}s" + (f" + 尾巴 {a.tail:g}s" if a.tail else "") + f"，输出 {N / SR:.3f}s（{N} 样本 @ {SR}）",
         f"- 原曲 {dur:.2f}s，BPM {A['bpm']:.2f}（{A['tempo_mode']}），{meter}/4，第1小节 {A['first_bar']:.3f}s，"
         "爆点 " + (", ".join(f"{h['t']:.2f}s" for h in A["hits"][:3]) or "无"),
         "- BPM：" + ("全程没伸缩，保持原曲 " + f"{A['bpm']:.2f}" if not stretched else
                     f"没伸缩的部分保持 {A['bpm']:.2f}；伸缩段 " + "，".join(stretched))
         + f"；输出整轨重测 {bpm_out if bpm_out is not None else '量不出'}"
         + ("（≈原曲）" if bpm_out and abs(bpm_out - A["bpm"]) / A["bpm"] < 0.005 else
            ("（重测只给一个整体速度，被伸缩段带偏）" if bpm_out and stretched else "")),
         "", "## 锚点", "", "| 锚点 | 片子目标 s | 音乐事件 s（小节:拍） | 计划误差 ms | 实测误差 ms |", "|---|---|---|---|---|"]
    for r in rows:
        L.append(f"| `{r['label']}` | {r['F']:.3f} | {r['M']:.3f}（{r['pos']}） | {r['plan_ms']:+.1f} | "
                 + ("静音/片尾，量不了" if r["meas_ms"] is None else f"{r['meas_ms']:+.1f}") + " |")
    L += ["", "## 编辑", ""]
    for R in regions:
        if R["kind"] == "mid":
            L.append(f"- {R['frm']} → {R['to_label']}：音乐 {R['music_len']:.3f}s → 片子 {R['target']:.3f}s；"
                     + "；".join(R["edits"]))
        elif R["kind"] == "head" and R["edits"]:
            L.append("- 开头：" + "；".join(R["edits"]))
    for j in junctions:
        L.append(f"- 拼接 @输出 {j['t_out']:.3f}s：" + ("静音" if j["out_s"] is None else f"音乐 {j['out_s']:.3f}s")
                 + " → " + (f"音乐 {j['in_s']:.3f}s" if j["in_s"] is not None else "静音") +
                 f"，{a.xfade_ms:g}ms {'等功率' if j['law'] == 'power' else '等增益'}（相关 {j['corr']:+.2f}），下拍前 3ms 完成")
    L += [f"- {x}" for x in notes]
    if end_info.get("drop_db") is not None:
        L.append(f"- 最后 50ms RMS {last_db:.1f} dBFS，比衰减起点低 {end_info['drop_db']:.1f} dB")
    if not anchors:
        L.append("- 没给锚点：音乐从头放，只处理了结尾")
    rep = "\n".join(L) + "\n"
    if a.report:
        Path(a.report).parent.mkdir(parents=True, exist_ok=True)
        Path(a.report).write_text(rep)
    print(rep.rstrip())
    if a.png and A2 is not None:
        zh = _plt()[1]
        marks = [(F, f"{'锚点' if zh else 'anchor'} {r['label']}", "#000000", ":") for F, r in zip(anchor_out, rows)]
        marks += [(j["t_out"], "拼接" if zh else "splice", "#f08c00", "-.") for j in junctions]
        if end_info.get("kind") == "decay":
            marks.append((end_info["t0"], "衰减起点" if zh else "decay", "#495057", "-."))
        plot_music(A2, mono_out, a.png, f"conform  {Path(a.out).name}   {N / SR:.2f}s   原曲 BPM {A['bpm']:.2f}", marks=marks)
        print(f"图：{a.png}")
    print(f"输出：{a.out}" + (f"；报告：{a.report}" if a.report else ""))
    return 0


# ================================================================ snap
def cmd_snap(a) -> int:
    tl = load_timeline(a.timeline)
    try:
        mu = json.loads(Path(a.music).read_text())
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了 {a.music}：{e}。先跑 score.py analyze <配乐> -o music.json。")
    if "onsets" not in mu or "beats" not in mu:
        raise CtvError(f"{a.music} 不是 analyze 写出的 music.json（缺 onsets/beats）。")
    fps = float(a.fps or tl.get("fps") or 24)
    fms = 1000 / fps
    on = np.array([[o["t"], o["strength"]] for o in mu["onsets"]]) if mu["onsets"] else np.zeros((0, 2))
    beats = np.array(mu["beats"])
    hl = mu.get("hits", [])
    hits = [h["t"] for h in hl if h["score"] >= 0.3 * hl[0]["score"]]   # 只把明显的爆点标出来
    cuts = [(str(s.get("id")), float(s["start_s"])) for s in tl["shots"] if float(s.get("start_s", 0)) > 1e-6]
    if not cuts:
        raise CtvError("timeline 里除了第一镜没有别的剪点。")
    rows, flagged, none = [], 0, 0
    for sid, c in cuts:
        m = c - a.offset
        cand = on[(on[:, 1] >= a.min_strength) & (np.abs(on[:, 0] - m) <= a.tol)] if len(on) else on
        bj = int(np.argmin(np.abs(beats - m))) if len(beats) else None
        dbeat = (m - beats[bj]) * 1000 if bj is not None else None
        hit = any(abs(h - m) <= a.tol for h in hits)
        if len(cand):
            o = cand[np.lexsort((-cand[:, 1], np.abs(cand[:, 0] - m)))][0]
            d = (m - o[0]) * 1000
            mv = -int(round(d / fms))
            if abs(d) <= fms:
                verdict, adv = "OK", "不用动"
            else:
                flagged += 1
                verdict = "⚠ 偏"
                adv = f"{'前' if mv < 0 else '后'}挪 {abs(mv)} 帧 → {c + mv / fps:.3f}s（剩 {d + mv * fms:+.0f}ms）"
            rows.append((sid, c, f"{o[0] + a.offset:.3f}（{o[1]:.2f}）", f"{d:+.0f}", dbeat, verdict + (" 爆点" if hit else ""), adv))
        else:
            none += 1
            if dbeat is not None and abs(dbeat) / 1000 <= a.tol and abs(dbeat) > fms:
                mv = -int(round(dbeat / fms))
                adv = f"附近没有起音；要对拍就{'前' if mv < 0 else '后'}挪 {abs(mv)} 帧 → {c + mv / fps:.3f}s"
            else:
                adv = "附近没有起音（音乐这里是静的/铺底），剪点不受音乐约束"
            rows.append((sid, c, "—", "—", dbeat, "无起音", adv))
    L = [f"# snap：剪点 vs 配乐起音（{Path(a.timeline).name} × {Path(a.music).name}）", "",
         f"- {fps:g}fps，一帧 {fms:.1f}ms；配乐在片子里起点 {a.offset:g}s；找起音范围 ±{a.tol * 1000:.0f}ms，"
         f"起音强度 ≥ {a.min_strength:g}", "- Δ = 剪点 − 起音（正 = 剪点晚了，往前挪）", "",
         "| 剪点（镜头） | 片子 s | 最近起音 s（强度） | Δ起音 ms | Δ最近拍 ms | 判定 | 建议 |", "|---|---|---|---|---|---|---|"]
    for sid, c, o, d, dbt, v, adv in rows:
        L.append(f"| {sid} | {c:.3f} | {o} | {d} | {'—' if dbt is None else f'{dbt:+.0f}'} | {v} | {adv} |")
    L += ["", f"共 {len(rows)} 个剪点：{len(rows) - flagged - none} 个在起音一帧内，{flagged} 个偏超过一帧，{none} 个附近没有起音。"
          "只是建议，没有改任何文件。"]
    rep = "\n".join(L) + "\n"
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(rep)
    print(rep.rstrip())
    return 0


# ================================================================ splice
def limit_tp(x: np.ndarray, tp_db: float, look: float = 0.005, rel: float = 0.08):
    """真峰值限幅：前瞻最小值滤波 + 平均（保证不超过所需增益）+ 慢释放。返回 (y, 最大压缩 dB)。"""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    c = 10 ** (tp_db / 20) * 0.97
    req = np.minimum(1.0, c / np.maximum(true_peak_env(x), 1e-9))
    if req.min() >= 1:
        return x, 0.0
    W = int(look * SR)
    gm = uniform_filter1d(minimum_filter1d(req, 2 * W + 1, mode="nearest"), 2 * W + 1, mode="nearest")
    gm = np.minimum(gm, req)
    k = 1 - math.exp(-1 / (rel * SR))
    g2 = np.empty_like(gm)
    prev = 1.0
    for i, v in enumerate(gm):
        prev = min(v, prev + (1 - prev) * k)
        g2[i] = prev
    return (x * g2.astype(np.float32)), db(g2.min())


SPLICE_HELP = """plan.json（相对路径都相对 plan.json 所在目录）：
  {"bpm": 100, "meter": 4,
   "takes": {"desk-1": "audio/ace28/desk-1.wav", "jam-1": "audio/ace28/jam-1.wav"},
   "base": "audio/score_v04.wav",          可选：有它 = 往已有配乐里插整小节；没有 = 从空白按顺序接
   "base_first_bar": 0.25,                 有 base 时必填：base 第 0 条小节线在第几秒
   "skip": {"jam-1": 2},                   可选：某条 take 第一次用时跳过开头几小节（默认 0）
   "segments": [
     {"take": "desk-1", "bars": 4, "from_bar": 2, "first_bar": 0.62},     from_bar = take 里第几个下拍起（0 起）；不写就接着这条
                                                       take 上次取到的位置，第一次用 skip；插段模式可写 "auto"
                                                       （按色度挑和插入点前后最像的一段）
     {"take": "jam-1", "bars": 3, "first_bar": 1.23, "mute_last_beats": 1},   段尾最后几拍静音（落地前的停顿）
     {"take": "jam-1", "bars": 4, "at_bar": 42, "first_bar": 1.23, "gain_db": -2}
         at_bar 只在有 base 时：插在 base 第 42 条小节线（0 起），后面整体顺延；同一处连插几段，后面几段不写 at_bar。
         first_bar 每段必填：这条 take 第 0 小节下拍（秒）。自动估的下拍不可靠，没写就拒，报错里给出自动估的位置供核对。gain_db 不写：插段模式按插入点前后
         RMS 自动配（最多 +3.5dB），从空白接时 0dB。
   ],
   "xfade_beats": 0.125, "tail_fade_s": 1.2, "max_stretch": 0.03,
   "master": {"lufs": -14, "tp": -1.5}}
每条 take 用 analyze 的拍点（带 bpm 提示）直线拟合出等距网格：拍长和 bpm 差超过 max_stretch，或拍点不在等距网格上
（速度在漂），这条 take 拒收；用到它的段报错，不出文件。差在范围内的段按比例保音高伸缩到正好整小节长。
接缝只在小节线上：交叉淡化在下拍前 3ms 完成（两边相关就等增益，否则等功率）。输出长 = 段的小节数之和 × 小节长
（插段模式 = base 长 + 插入的小节长）；从空白接时最后 tail_fade_s 秒淡出（插段模式默认 0）；最后响度归一到
master.lufs，真峰值限到 master.tp。"""
SPLICE_PLAN_KEYS = {"bpm", "meter", "takes", "base", "base_first_bar", "skip", "segments", "xfade_beats",
                    "tail_fade_s", "max_stretch", "master"}
SPLICE_SEG_KEYS = {"take", "bars", "from_bar", "at_bar", "mute_last_beats", "first_bar", "gain_db"}
GRID_MAD = 0.015    # 拍点离等距网格的中位偏差上限（秒）
GRID_KEPT = 0.60    # 至少这么多拍点落在网格 40ms 内
GRID_DRIFT = 0.015  # 前后半段拍长差上限
WARN_KEPT, WARN_DRIFT = 0.85, 0.005   # 过了拒收线但不到这个：报告里提醒听一下
TAKE_END_PAD = 0.5  # 段尾离素材文件尾至少留这么多秒


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _int_ok(v, lo: int = 0) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= lo


def _rel(root: Path, p: str) -> Path:
    q = Path(p).expanduser()
    return q if q.is_absolute() else root / q


def grid_of(A: dict, fb: float | None = None) -> dict:
    """analyze_audio(steady_grid=True) 的等距网格 → 拍长、第 0 小节下拍秒、小节长、拟合质量。
    fb（手给的下拍秒）：第 0 小节就从 fb 起（照用，不吸到网格；拍长仍用拟合的）；不给 = 网格里第一条小节线。"""
    P, bar = A["P"], A["P"] * A["meter"]
    bar0 = A["first_bar"] if fb is None else float(fb)
    F = A["_fit"]
    return dict(P=P, bar0=bar0, bar=bar, mad=F["mad"], drift=F["drift"], kept=F["kept"])


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.asarray(x, np.float64) ** 2))) if x.size else 0.0


def plot_splice(blocks, seams, mono, png, title, bar_s, meter, N):
    plt, zh = _plt()
    T = (lambda z, e: z) if zh else (lambda z, e: e)
    from matplotlib.patches import Rectangle
    dur = N / SR
    names = []
    for b in blocks:
        if b["label"] not in names:
            names.append(b["label"])
    nt = len(names)
    fig, (ax, aw) = plt.subplots(2, 1, figsize=(16, 1.4 + 0.42 * nt + 2.2), sharex=True,
                                 gridspec_kw=dict(height_ratios=[0.42 * nt + 0.7, 2.0]))
    cols = plt.get_cmap("tab10")
    for b in blocks:
        r = names.index(b["label"])
        t0, w = b["out0"] / SR, b["T"] / SR
        base = b["kind"] == "base"
        ax.add_patch(Rectangle((t0, r - 0.38), w, 0.76, color="#adb5bd" if base else cols(r % 10),
                               alpha=0.55 if base else 0.8, lw=0))
        txt = (f"{b['s0'] / SR:.1f}s" if base else f"#{b['k']} {b['s0'] / SR:.2f}s") + \
            ("" if abs(b["rate"] - 1) < 1e-6 else f" ×{1 / b['rate']:.3f}")
        if b.get("mute"):
            txt += T(f" 尾{b['mute']}拍静", f" mute{b['mute']}")
        ax.text(t0 + 0.05 * bar_s, r, txt, fontsize=7.5, va="center", clip_on=True)
    ax.set_yticks(range(nt), names)
    ax.set_ylim(nt - 0.5, -0.5)
    if not any(b["kind"] == "base" for b in blocks):
        nbar = int(round(dur / bar_s))
        step = max(1, math.ceil(nbar / 40))
        for k in range(nbar + 1):
            for a_ in (ax, aw):
                a_.axvline(k * bar_s, color="#000", alpha=0.25, lw=0.7)
            if k < nbar and k % step == 0:
                ax.text(k * bar_s, -0.5, str(k), ha="left", va="bottom", fontsize=7.5, color="#555")
    for s in seams:
        for a_ in (ax, aw):
            a_.axvline(s["t"], color="#f08c00" if s["law"] == "power" else "#2b8a3e", lw=1.4, ls="-.")
    k = max(1, len(mono) // 4000)
    m = mono[:len(mono) // k * k].reshape(-1, k)
    tt = (np.arange(m.shape[0]) + 0.5) * k / SR
    aw.fill_between(tt, m.min(1), m.max(1), color="#3a3f4b", lw=0)
    aw.set_ylabel(T("输出", "output"))
    aw.set_xlabel(T("秒（细竖线=小节线，上方数字=片中小节线号，0 起；点划线=接缝：橙=等功率，绿=等增益）",
                    "seconds (thin = bar lines; dash-dot = seams: orange power, green gain)"))
    aw.set_xlim(0, dur)
    ax.set_title(title, loc="left", pad=16, fontsize=11)
    fig.tight_layout()
    Path(png).parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(str(png), dpi=100)
    plt.close(fig)


def cmd_splice(a) -> int:
    import librosa
    cp = Path(a.plan).expanduser().resolve()
    try:
        plan = json.loads(cp.read_text())
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了 {a.plan}：{e}。格式见 score.py splice --help。")
    if not isinstance(plan, dict):
        raise CtvError(f"{a.plan} 顶层要是对象 {{\"bpm\":…, \"takes\":…, \"segments\":[…]}}。格式见 score.py splice --help。")
    root = cp.parent
    errs = []
    unk = sorted(set(plan) - SPLICE_PLAN_KEYS)
    if unk:
        errs.append(f"不认识的键 {unk}（可用：{', '.join(sorted(SPLICE_PLAN_KEYS))}）")
    bpm, meter = plan.get("bpm"), plan.get("meter", 4)
    if not _num(bpm) or bpm <= 0:
        errs.append("bpm 要是正数（目标速度，如 100）")
    if not _int_ok(meter, 2):
        errs.append("meter 要是 ≥2 的整数（4/4 写 4）")
    takes, paths = plan.get("takes"), {}
    if not isinstance(takes, dict) or not takes:
        errs.append('takes 要是非空对象：{"名字": "相对 plan.json 的路径", …}')
        takes = {}
    for nm, p in takes.items():
        if not isinstance(p, str) or not p:
            errs.append(f"takes.{nm}: 写成路径字符串")
            continue
        q = _rel(root, p)
        if not q.is_file():
            errs.append(f"takes.{nm}: 文件不存在 {q}（相对 plan.json 所在目录 {root}）")
        paths[nm] = q
    base_p = None
    if plan.get("base") is not None:
        if not isinstance(plan["base"], str):
            errs.append("base 写成路径字符串（或不写 = 从空白接）")
        else:
            base_p = _rel(root, plan["base"])
            if not base_p.is_file():
                errs.append(f"base 文件不存在 {base_p}（相对 plan.json 所在目录 {root}）")
    bfb = plan.get("base_first_bar")
    if bfb is not None and (plan.get("base") is None or not _num(bfb) or bfb < 0):
        errs.append("base_first_bar 只在有 base 时用，写秒数（≥0）")
    skip = plan.get("skip") or {}
    if not isinstance(skip, dict) or any(not _int_ok(v) for v in skip.values()):
        errs.append('skip 写成 {"take 名": 跳过的小节数}（整数 ≥0）')
        skip = {}
    for nm in skip:
        if nm not in takes:
            errs.append(f"skip.{nm}: 不在 takes 里")
    xb = plan.get("xfade_beats", 0.125)
    if not _num(xb) or not 0 < xb <= 1:
        errs.append("xfade_beats 在 (0, 1]（交叉淡化占几拍，默认 0.125 = 1/8 拍）")
    tail_fade = plan.get("tail_fade_s", 0.0 if base_p is not None else 1.2)
    if not _num(tail_fade) or tail_fade < 0:
        errs.append("tail_fade_s 要 ≥0（秒）")
    max_st = plan.get("max_stretch", 0.03)
    if not _num(max_st) or not 0 < max_st <= 0.1:
        errs.append("max_stretch 在 (0, 0.1]（默认 0.03；超过 3% 可能听得出）")
    master = plan.get("master") or {}
    if not isinstance(master, dict) or any(k not in ("lufs", "tp") or not _num(v) for k, v in master.items()):
        errs.append('master 写成 {"lufs": -14, "tp": -1.5}')
        master = {}
    segs = plan.get("segments")
    if not isinstance(segs, list) or not segs:
        errs.append('segments 要是非空列表，如 [{"take": "desk-1", "bars": 4}]')
        segs = []
    prev_at = None
    for i, s in enumerate(segs):
        nm = f"segments[{i}]"
        if not isinstance(s, dict):
            errs.append(f"{nm}: 写成对象 {{\"take\":…, \"bars\":…}}")
            continue
        u = sorted(set(s) - SPLICE_SEG_KEYS)
        if u:
            errs.append(f"{nm}: 不认识的键 {u}（可用：{', '.join(sorted(SPLICE_SEG_KEYS))}）")
        if s.get("take") not in takes:
            errs.append(f"{nm}: take {s.get('take')!r} 不在 takes 里（有：{', '.join(takes) or '无'}）")
        nb = s.get("bars")
        if not _int_ok(nb, 1):
            errs.append(f"{nm}: bars 要是 ≥1 的整数（只收整小节，接缝只落在小节线上）")
        fr = s.get("from_bar")
        if fr is not None and not _int_ok(fr) and not (fr == "auto" and base_p is not None):
            errs.append(f"{nm}: from_bar 要是 ≥0 的整数（take 里第几个下拍，0 起；不收小数——不在小节线上）"
                        + ("" if base_p is not None else "；\"auto\" 只在有 base 的插段模式能用"))
        ml = s.get("mute_last_beats", 0)
        if not _int_ok(ml) or (_int_ok(nb, 1) and _int_ok(meter, 2) and ml >= nb * meter):
            errs.append(f"{nm}: mute_last_beats 要是 0..bars×meter−1 的整数拍数")
        at = s.get("at_bar")
        if base_p is None and at is not None:
            errs.append(f"{nm}: at_bar 只在有 base 时用（从空白接时各段按顺序首尾相接）")
        if base_p is not None:
            if i == 0 and at is None:
                errs.append(f"{nm}: 插段模式第一段要写 at_bar（插在 base 第几条小节线，0 起）")
            if at is not None:
                if not _int_ok(at):
                    errs.append(f"{nm}: at_bar 要是 ≥0 的整数（base 的第几条小节线，不收小数）")
                elif prev_at is not None and at <= prev_at:
                    errs.append(f"{nm}: at_bar {at} 要大于前面的 {prev_at}（同一处连插几段：后面几段不写 at_bar，自动接在前一段后面）")
                else:
                    prev_at = at
        f1 = s.get("first_bar")
        if f1 is not None and (not _num(f1) or f1 < 0):
            errs.append(f"{nm}: first_bar 写这条 take 第 0 小节下拍的秒数（≥0）")
        if s.get("gain_db") is not None and not _num(s["gain_db"]):
            errs.append(f"{nm}: gain_db 写分贝数")
    if errs:
        raise CtvError("plan.json 有问题，改完再跑：\n  - " + "\n  - ".join(errs))

    beat = 60.0 / bpm
    bar_s = beat * meter
    xf = int(round(xb * beat * SR))
    g = int(round(0.003 * SR))
    zc = int(0.002 * SR)
    pre = g + xf
    audio, ana = {}, {}

    def get_audio(key, p):
        if key not in audio:
            y = load_audio(p)
            if y.shape[0] == 1:
                y = np.vstack([y, y])
            audio[key] = (y, y.mean(0))
        return audio[key]

    def measure(nm, fb):
        if (nm, fb) in ana:
            return ana[(nm, fb)]
        y, mono = get_audio(nm, paths[nm])
        try:
            A = analyze_audio(mono, bpm=bpm, meter=meter, first_bar=fb, n_hits=0, n_stops=0, steady_grid=True)
        except CtvError as e:
            A = None
            probs, warns, G, n_av = [f"analyze 量不了：{e}"], [], None, 0
        if A is not None:
            G = grid_of(A, fb)
            probs, warns = [], []
            dev = G["P"] / beat - 1
            if abs(dev) > max_st:
                probs.append(f"测出 {60 / G['P']:.2f} BPM（拍长 {G['P']:.4f}s），和 plan 的 {bpm:g} 差 {dev * 100:+.1f}%，"
                             f"超过 max_stretch {max_st * 100:g}%")
            if G["mad"] > GRID_MAD or G["kept"] < GRID_KEPT or G["drift"] > GRID_DRIFT:
                probs.append(f"拍点不在等距网格上（速度在漂，按小节切会切到小节中间）：离网格中位 {G['mad'] * 1000:.1f}ms"
                             f"（上限 {GRID_MAD * 1000:.0f}），40ms 内的拍 {G['kept'] * 100:.0f}%（要 ≥{GRID_KEPT * 100:.0f}%），"
                             f"前后半段拍长差 {G['drift'] * 100:.2f}%（上限 {GRID_DRIFT * 100:g}%）")
            elif G["kept"] < WARN_KEPT or G["drift"] > WARN_DRIFT:
                warns.append(f"网格贴合一般（40ms 内的拍 {G['kept'] * 100:.0f}%，前后半段拍长差 {G['drift'] * 100:.2f}%），接缝处听一下")
            if fb is None and A["downbeat_conf"] is not None and A["downbeat_conf"] < 0.1:
                warns.append(f"下拍置信 {A['downbeat_conf']:.2f} 偏低：听 {G['bar0']:.3f}s 是不是一拍；不是就在 segment 写 "
                             "\"first_bar\": 秒")
            n_av = int(math.floor((len(mono) / SR - TAKE_END_PAD - G["bar0"]) / G["bar"] + 1e-9))
        ana[(nm, fb)] = dict(name=nm, fb=fb, A=A, G=G, probs=probs, warns=warns, n_av=max(0, n_av), y=y, mono=mono)
        return ana[(nm, fb)]

    for nm in takes:                       # 每条都量（报告里列出拒收的）；用到的 first_bar 变体另量
        measure(nm, None)
    for s in segs:
        measure(s["take"], s.get("first_bar"))

    # base
    Bm = None
    if base_p is not None:
        yb, monob = get_audio("\0base", base_p)
        Ab = analyze_audio(monob, bpm=bpm, meter=meter, first_bar=bfb, n_hits=0, n_stops=0, steady_grid=True)
        Gb = grid_of(Ab, bfb)
        dev = Gb["P"] / beat - 1
        if abs(dev) > max_st:
            raise CtvError(f"base {base_p.name} 测出 {60 / Gb['P']:.2f} BPM，和 plan 的 {bpm:g} 差 {dev * 100:+.1f}%：插进去的整小节"
                           "会和 base 对不上拍。先 analyze base 确认速度，把 plan 的 bpm 改成 base 的速度。")
        Bm = dict(y=yb, mono=monob, A=Ab, G=Gb, warns=[])
        if abs(dev) > 0.005:
            Bm["warns"].append(f"base 测出 {60 / Gb['P']:.2f} BPM，和 plan 的 {bpm:g} 差 {dev * 100:+.2f}%：base 小节线按实测网格算，"
                               "插入段按 plan 的小节长做")
        else:   # 0.5% 以内当测量误差：base 多半就是按 plan 速度做出来的，小节线用 plan 的小节长（免得几十小节后累积几十 ms）
            Gb["bar_meas"], Gb["bar"] = Gb["bar"], bar_s
        if bfb is None and Ab["downbeat_conf"] is not None and Ab["downbeat_conf"] < 0.1:
            Bm["warns"].append(f"base 下拍置信 {Ab['downbeat_conf']:.2f} 偏低：第 0 条小节线估在 {Gb['bar0']:.3f}s，不对就写 base_first_bar")
        if Gb["mad"] > GRID_MAD:
            Bm["warns"].append(f"base 拍点离等距网格中位 {Gb['mad'] * 1000:.0f}ms（素材可能被伸缩过）：小节线按直线网格算，插入点听一下")
        n_base = yb.shape[1]
        n_bar_b = int(math.floor((n_base / SR - Gb["bar0"]) / Gb["bar"]))

    # 自动估出的下拍可能差半小节，须人工确认。
    miss = []
    for s in segs:
        if s.get("first_bar") is None:
            m = ana[(s["take"], None)]
            est = f"{m['G']['bar0']:.3f}s" if m["G"] else "量不出"
            miss.append(f"segment「{s['take']}」没写 first_bar（自动估在 {est}；听一下那里是不是一小节的第一拍，是就写 \"first_bar\": 秒）")
    if Bm is not None and bfb is None:
        miss.append(f"插段模式没写 base_first_bar（自动估在 {Bm['G']['bar0']:.3f}s；配乐若是按 conform/splice 出的，就是片子里第 1 条小节线的秒数）")
    if miss:
        raise CtvError("下拍要手写，自动估的不可靠：\n  - " + "\n  - ".join(dict.fromkeys(miss)))

    chroma_cache = {}

    def chroma_of(key, mono):
        if key not in chroma_cache:
            chroma_cache[key] = librosa.feature.chroma_cqt(y=np.ascontiguousarray(mono, np.float32), sr=SR, hop_length=HOP)
        return chroma_cache[key]

    def chroma_mean(C, t0, t1):
        fr = SR / HOP
        a0, b0 = max(0, int(t0 * fr)), min(C.shape[1], int(t1 * fr))
        return C[:, a0:max(b0, a0 + 1)].mean(1)

    # 解析每段：take 内起点小节、起止秒
    cursor, rows, errs = {}, [], []
    p_cur = None
    for i, s in enumerate(segs):
        tk, nb, fb = s["take"], s["bars"], s.get("first_bar")
        M = measure(tk, fb)
        if M["probs"]:
            errs.append(f"segments[{i}] 用了拒收的 take {tk}：" + "；".join(M["probs"])
                        + "。换一条 take 或重新生成；确实就是这个速度就改 plan 的 bpm。")
            continue
        G, A = M["G"], M["A"]
        notes, cands = [], []
        if Bm is not None and s.get("at_bar") is not None:
            at = s["at_bar"]
            if not 1 <= at <= n_bar_b - 1:
                errs.append(f"segments[{i}]: at_bar {at} 不在 base 的小节线 1..{n_bar_b - 1} 里（base 第 0 条小节线 "
                            f"{Gb['bar0']:.3f}s，每小节 {Gb['bar']:.3f}s，共 {n_base / SR:.2f}s）")
                continue
            p_cur = (at, Gb["bar0"] + at * Gb["bar"])
        fr = s.get("from_bar")
        implicit = fr is None
        last_ok = M["n_av"] - nb
        if fr == "auto":
            at, pt = p_cur
            Cb = chroma_of("\0base", Bm["mono"])
            span = nb * Gb["bar"]
            ref_pre, ref_post = chroma_mean(Cb, pt - span, pt), chroma_mean(Cb, pt, pt + span)
            Ct = chroma_of(tk, M["mono"])
            for k in range(0, last_ok + 1):
                t0 = G["bar0"] + k * G["bar"]
                if t0 < 0 or t0 + nb * G["bar"] > A["tail_end"]:
                    continue
                c = chroma_mean(Ct, t0, t0 + nb * G["bar"])
                sc = 0.5 * float(np.corrcoef(c, ref_pre)[0, 1]) + 0.5 * float(np.corrcoef(c, ref_post)[0, 1])
                cands.append((sc, k, t0))
            if not cands:
                errs.append(f"segments[{i}] {tk}：from_bar auto 找不到放得下 {nb} 小节的位置（这条 take 只有 {M['n_av']} 个完整小节）")
                continue
            cands.sort(reverse=True)
            k = cands[0][1]
            notes.append(f"from_bar auto：色度最像的是第 {k} 小节（相关 {cands[0][0]:.3f}）")
        else:
            k = cursor.get(tk, skip.get(tk, 0)) if implicit else fr
        if k > last_ok:
            if implicit and last_ok >= 0:
                notes.append(f"接着取会越过 take 尾（可用 0..{M['n_av'] - 1} 共 {M['n_av']} 小节），改从第 {last_ok} 小节取"
                             "（和这条 take 前面用过的部分重叠）")
                k = last_ok
            else:
                errs.append(f"segments[{i}] {tk}：从第 {k} 小节取 {nb} 小节，但这条 take 只有 0..{M['n_av'] - 1} 共 "
                            f"{M['n_av']} 个完整小节（第 0 小节 {G['bar0']:.3f}s，每小节 {G['bar']:.3f}s，段尾离文件尾留 "
                            f"{TAKE_END_PAD:g}s）。改 from_bar ≤ {max(0, last_ok)} 或减 bars。")
                continue
        cursor[tk] = k + nb
        s0t = G["bar0"] + k * G["bar"]
        s1t = s0t + nb * G["bar"]
        if s1t > A["tail_end"] + 1e-3:
            notes.append(f"⚠ 段尾 {s1t:.2f}s 已过这条 take 的 −40dB 点 {A['tail_end']:.2f}s（取进了收尾/空白）")
        rows.append(dict(i=i, kind="seg", label=tk, take=tk, nb=nb, k=k, s0t=s0t, s1t=s1t, M=M,
                         mute=s.get("mute_last_beats", 0), gain_db=s.get("gain_db"), at=s.get("at_bar"),
                         p=p_cur, notes=notes, cands=cands[:5]))
    if errs:
        raise CtvError("splice 拒收，改完再跑：\n  - " + "\n  - ".join(errs))

    # 片中位置
    blocks = []
    if Bm is None:
        cum = 0
        for r in rows:
            r["out0"] = int(round(cum * bar_s * SR))
            r["T"] = int(round((cum + r["nb"]) * bar_s * SR)) - r["out0"]
            r["bar_out"] = cum
            cum += r["nb"]
            blocks.append(r)
        N = int(round(cum * bar_s * SR))
    else:
        groups = []
        for r in rows:
            if r["at"] is not None:
                groups.append([r["p"], []])
            groups[-1][1].append(r)
        prev, shift, ins_bars = 0, 0, 0
        for (at, pt), grp in groups:
            p = int(round(pt * SR))
            blocks.append(dict(kind="base", label="base", s0=prev, s1=p, out0=prev + shift, T=p - prev, rate=1.0, k=None,
                               mute=0, bar_out=None))
            off = 0
            for r in grp:
                o0, o1 = int(round(off * bar_s * SR)), int(round((off + r["nb"]) * bar_s * SR))
                r["out0"], r["T"] = p + shift + o0, o1 - o0
                r["bar_out"] = at + ins_bars + off
                off += r["nb"]
                blocks.append(r)
            shift += int(round(off * bar_s * SR))
            ins_bars += off
            prev = p
        blocks.append(dict(kind="base", label="base", s0=prev, s1=n_base, out0=prev + shift, T=n_base - prev, rate=1.0,
                           k=None, mute=0, bar_out=None))
        N = n_base + shift

    # 渲染每块：从小节线起取，伸缩到正好 T 个样本；差 ≤10ms 不伸缩（相位声码器会抹起音），直接取 T 个样本
    for b in blocks:
        if b["kind"] == "base":
            y, mono = Bm["y"], Bm["mono"]
            pcs, rate = [(b["s0"], b["s1"])], 1.0
        else:
            y, mono = b["M"]["y"], b["M"]["mono"]
            s0 = int(round(b["s0t"] * SR))
            tot = int(round(b["s1t"] * SR)) - s0
            if abs(tot - b["T"]) <= SLACK * SR:
                pcs, rate = [(s0, s0 + b["T"])], 1.0
            else:
                pcs, rate = [(s0, s0 + tot)], tot / b["T"]
            b["s0"] = s0
        seg, _, _ = render_region(y, mono, pcs, rate, xf, g, zc)
        b["seg"] = take(seg, 0, pre + b["T"])
        b["rate"] = rate
        if b["kind"] == "seg":
            if b["gain_db"] is not None:
                b["gain"], b["gain_why"] = 10 ** (b["gain_db"] / 20), "手给"
            elif Bm is not None:
                pt = b["p"][1]
                span = b["nb"] * Gb["bar"]
                ref = _rms(take(Bm["mono"], int((pt - span) * SR), int((pt + span) * SR)))
                cur = _rms(b["seg"].mean(0)[pre:])
                b["gain"] = min(ref / cur, 1.5) if cur > 1e-9 else 1.0
                b["gain_why"] = "配 base 插入点前后 RMS"
            else:
                b["gain"], b["gain_why"] = 1.0, ""
            b["seg"] = b["seg"] * np.float32(b["gain"])

    # 接缝：淡化在小节线前 3ms 完成，下拍本身全音量
    seams = []
    for idx in range(1, len(blocks)):
        pb, cb = blocks[idx - 1], blocks[idx]
        law, c = _law(pb["seg"].mean(0)[pre + pb["T"] - g - xf:pre + pb["T"] - g], cb["seg"].mean(0)[:xf])
        bar_no = cb["bar_out"] if cb["bar_out"] is not None else \
            pb["bar_out"] + pb["nb"] if pb.get("bar_out") is not None else None
        seams.append(dict(t=cb["out0"] / SR, bar=bar_no, frm=pb, to=cb, law=law, corr=c))
    out = np.zeros((2, N), np.float32)
    rb = int(0.03 * SR)
    for idx, b in enumerate(blocks):
        seg, T = b["seg"], b["T"]
        w = np.ones(seg.shape[1], np.float32)
        if idx > 0:
            w[:xf] = _fades(xf, seams[idx - 1]["law"])[0]
        else:
            w[:pre] = 0
        if idx < len(blocks) - 1:
            w[pre + T - g - xf:pre + T - g] *= _fades(xf, seams[idx]["law"])[1]
            w[pre + T - g:] = 0
        if b.get("mute"):
            z = pre + T - int(round(b["mute"] * beat * SR))
            w[z:z + rb] *= np.linspace(1, 0, rb, dtype=np.float32)
            w[z + rb:] = 0
        s0 = b["out0"] - pre
        a0, b0 = max(0, s0), min(N, s0 + seg.shape[1])
        out[:, a0:b0] += (seg * w)[:, a0 - s0:b0 - s0]
    if Bm is None:
        k5 = int(0.005 * SR)
        out[:, :k5] *= np.linspace(0, 1, k5, dtype=np.float32)
    if tail_fade > 0:
        n = min(N, int(round(tail_fade * SR)))
        out[:, N - n:] *= (np.linspace(1, 0, n, dtype=np.float32) ** 2)

    # 响度归一 + 真峰值
    target, tp = float(master.get("lufs", -14)), float(master.get("tp", -1.5))
    gr, L1 = 0.0, float("nan")
    for _ in range(4):
        L0 = lufs_of(out)
        if not math.isfinite(L0):
            raise CtvError("输出太短或太静，量不出整合响度（BS.1770 至少要 0.4s 有声）：检查 take 是不是切到了空白。")
        out = out * np.float32(10 ** ((target - L0) / 20))
        out, g_ = limit_tp(out, tp)
        gr = min(gr, g_)
        L1 = lufs_of(out)
        if abs(L1 - target) <= 0.2:
            break
    k5 = int(0.005 * SR)
    out[:, -k5:] *= np.linspace(1, 0, k5, dtype=np.float32)
    TP = db(true_peak_env(out).max())
    write_wav(a.out, out)

    # 报告
    mode = f"插段：base {base_p.name}（{n_base / SR:.3f}s）" if Bm is not None else "从空白接"
    nseg = sum(r["nb"] for r in rows)
    L = [f"# splice：{cp.name} → {Path(a.out).name}", "",
         f"- {mode}；{bpm:g} BPM {meter}/4，小节 {bar_s:.4f}s；{len(rows)} 段共 {nseg} 小节（{nseg * bar_s:.3f}s）",
         f"- 输出 {N / SR:.4f}s（{N} 样本 @ {SR}）" + ("" if Bm is None else f" = base {n_base / SR:.4f}s + 插入 {(N - n_base) / SR:.4f}s"),
         f"- 交叉淡化 {xb:g} 拍 = {xf / SR * 1000:.0f}ms，在小节线前 3ms 完成；尾部淡出 {tail_fade:g}s；"
         f"响度 {L1:.2f} LUFS（目标 {target:g}），真峰值 {TP:.2f} dBTP（上限 {tp:g}）"
         + (f"，限幅最多压了 {-gr:.1f}dB" if gr < -0.05 else "，没用限幅")]
    if Bm is not None:
        L.append(f"- base 网格：实测 {60 / Gb['P']:.2f} BPM，第 0 条小节线 {Gb['bar0']:.3f}s" +
                 (f"（base_first_bar）" if bfb is not None else "") + f"，小节线按每小节 {Gb['bar']:.4f}s 算" +
                 (f"（实测 {Gb['bar_meas']:.4f}s，差在 0.5% 内按 plan）" if "bar_meas" in Gb else "") +
                 f"，离网格中位 {Gb['mad'] * 1000:.1f}ms")
        L += [f"- ⚠ {w}" for w in Bm["warns"]]
    L += ["", "## 段（小节号都从 0 起：take 内第几个下拍、片中第几条小节线）", "",
          "| # | take | take 内小节 | take 内起止 s | 伸缩 | 增益 | 片中起点 s | 片中小节线 | 说明 |",
          "|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        st = "原速" if abs(r["rate"] - 1) < 1e-9 else f"时长 ×{1 / r['rate']:.4f}（{(1 / r['rate'] - 1) * 100:+.2f}%，保音高）"
        gn = f"{db(r['gain']):+.1f}dB" + (f"（{r['gain_why']}）" if r["gain_why"] else "")
        nt = list(r["notes"])
        if r["mute"]:
            nt.append(f"最后 {r['mute']} 拍静音")
        nt += r["M"]["warns"]
        if r["M"]["fb"] is not None:
            nt.append(f"下拍人工指定 {r['M']['fb']:g}s")
        L.append(f"| {r['i']} | {r['take']} | {r['k']}–{r['k'] + r['nb']}（{r['nb']} 小节） | {r['s0t']:.3f}–{r['s1t']:.3f} | {st} | "
                 f"{gn} | {r['out0'] / SR:.3f} | {r['bar_out']} | {'；'.join(nt) or '—'} |")
    L += ["", "## 接缝", "", "| 片中 s | 片中小节线 | 前 → 后 | 相关 | 淡化 |", "|---|---|---|---|---|"]

    def nm_(b):
        return f"base {b['s0'] / SR:.2f}s 起" if b["kind"] == "base" else f"#{b['i']} {b['take']}"
    for s in seams:
        L.append(f"| {s['t']:.3f} | {s['bar'] if s['bar'] is not None else '—'} | {nm_(s['frm'])} → {nm_(s['to'])} | "
                 f"{s['corr']:+.2f} | {'等增益' if s['law'] == 'gain' else '等功率'} |")
    for r in rows:
        if r["cands"]:
            L += ["", f"### #{r['i']} {r['take']} from_bar auto 候选（色度相关，插入点前后各 {r['nb']} 小节平均）", ""]
            L += [f"- 第 {k} 小节（{t0:.2f}s）{sc:.3f}" for sc, k, t0 in r["cands"]]
    L += ["", "## take 测量（analyze 拍点 + 直线网格）", "",
          "| take | BPM | 拍长 s | 离网格中位 ms | 网格内拍 | 第 0 小节 s | 下拍置信 | 可用小节 | 结论 |", "|---|---|---|---|---|---|---|---|---|"]
    for (nm, fb), M in ana.items():
        if fb is not None:
            continue
        G, A = M["G"], M["A"]
        if G is None:
            L.append(f"| {nm} | — | — | — | — | — | — | — | **拒收**：{'；'.join(M['probs'])} |")
            continue
        verdict = ("**拒收**：" + "；".join(M["probs"])) if M["probs"] else ("用" if any(r["take"] == nm for r in rows)
                                                                           else "可用（本次没用）")
        if M["warns"] and not M["probs"]:
            verdict += "；⚠ " + "；".join(M["warns"])
        dc = "—" if A["downbeat_conf"] is None else f"{A['downbeat_conf']:.2f}"
        L.append(f"| {nm} | {60 / G['P']:.2f} | {G['P']:.4f} | {G['mad'] * 1000:.1f} | {G['kept'] * 100:.0f}% | {G['bar0']:.3f} | "
                 f"{dc} | {M['n_av']} | {verdict} |")
    rej = [nm for (nm, fb), M in ana.items() if fb is None and M["probs"]]
    L += ["", f"拒收 {len(rej)} 条：{', '.join(rej)}" if rej else "没有拒收的 take。"]
    rep = "\n".join(L) + "\n"
    if a.report:
        Path(a.report).parent.mkdir(parents=True, exist_ok=True)
        Path(a.report).write_text(rep)
    print(rep.rstrip())
    if a.png:
        plot_splice(blocks, seams, out.mean(0), a.png,
                    f"splice  {Path(a.out).name}   {bpm:g} BPM {meter}/4   {N / SR:.2f}s   {L1:.1f} LUFS", bar_s, meter, N)
        print(f"图：{a.png}")
    print(f"输出：{a.out}" + (f"；报告：{a.report}" if a.report else ""))
    return 0


# ================================================================ CLI
def main() -> int:
    RF = argparse.RawDescriptionHelpFormatter
    ap = argparse.ArgumentParser(prog="score.py", description="配乐法式：analyze 量结构 / conform 对时 / snap 剪点建议 / splice 按小节线接 take。",
                                 formatter_class=RF, epilog=__doc__)
    sub = ap.add_subparsers(dest="cmd", metavar="{analyze,conform,snap,splice}")

    def common(p):
        p.add_argument("--bpm", type=float, help="BPM 提示（自动估成一半/两倍时用）")
        p.add_argument("--meter", type=int, default=4, help="每小节几拍（默认 4）")
        p.add_argument("--first-bar", type=float, dest="first_bar", help="第 1 小节下拍在第几秒（自动估错时用）")

    p = sub.add_parser("analyze", help="量结构 → music.json + PNG + 简表", formatter_class=RF,
                       description="量 BPM/拍/小节/起音/RMS/亮度/段落/候选爆点/候选停顿/结尾。")
    p.add_argument("src", help="音频或视频（取第一条音轨）")
    p.add_argument("-o", "--out", help="music.json（默认 <输入>.music.json）")
    p.add_argument("--png", help="画波形+能量+亮度+标记")
    p.add_argument("--hits", type=int, default=5, help="最多列几个候选爆点（默认 5）")
    common(p)

    p = sub.add_parser("conform", help="把整轨音乐对到片子上（锚点 + 删/循环整小节 + ≤3%% 伸缩 + 自然结尾）",
                       formatter_class=RF, description="片子秒=音乐事件。音乐事件：" + MUSIC_EVENTS.replace("%", "%%"))
    p.add_argument("audio", help="整轨音乐（音频或视频）")
    p.add_argument("--to", type=float, required=True, help="片长（秒）")
    p.add_argument("--anchor", action="append", help="片子秒=音乐事件，可多个，如 9.5=hit、cut:s3=bar:9、23=end")
    p.add_argument("--timeline", help="assemble.py 写的 timeline.json（cut:<id> 用）")
    p.add_argument("-o", "--out", required=True, help="输出 .wav/.flac（48k 24bit）")
    p.add_argument("--report", help="写 conform.md")
    p.add_argument("--png", help="画输出的波形/能量/亮度 + 锚点 + 拼接点")
    p.add_argument("--tail", type=float, default=0.0, help="片尾后多留几秒（默认 0）")
    p.add_argument("--tau", type=float, default=0.45, help="结尾指数衰减时间常数（秒，默认 0.45）")
    p.add_argument("--xfade-ms", type=float, default=25.0, dest="xfade_ms", help="拼接交叉淡化毫秒（默认 25）")
    p.add_argument("--max-stretch", type=float, default=0.03, dest="max_stretch", help="最大伸缩比例（默认 0.03）")
    p.add_argument("--head", choices=["fade", "bar", "cut"], default="fade",
                   help="音乐从中间进时：fade 淡入一拍（默认）/ bar 静音到下一小节线再进 / cut 直接进")
    p.add_argument("--fade-in", type=float, dest="fade_in", help="head=fade 时淡入秒数（默认一拍）")
    p.add_argument("--bars-only", action="store_true", dest="bars_only", help="只许整小节编辑（不许半小节/单拍）")
    p.add_argument("--allow-miss", action="store_true", dest="allow_miss", help="锚点间伸缩到上限还对不上时照样出（默认报错）")
    common(p)

    p = sub.add_parser("snap", help="剪点离最近起音/拍点多少 ms，建议挪几帧（不改文件）", formatter_class=RF)
    p.add_argument("--timeline", required=True, help="timeline.json")
    p.add_argument("--music", required=True, help="analyze 写的 music.json（量片子实际用的那条配乐）")
    p.add_argument("--tol", type=float, default=0.12, help="找起音的范围 ±秒（默认 0.12）")
    p.add_argument("--offset", type=float, default=0.0, help="配乐在片子里从第几秒开始（默认 0）")
    p.add_argument("--min-strength", type=float, default=0.1, dest="min_strength", help="只认强度 ≥ 这个的起音（0..1，相对全曲最强起音，默认 0.1）")
    p.add_argument("--fps", type=float, help="默认读 timeline 的 fps")
    p.add_argument("-o", "--out", help="写 snap.md")

    p = sub.add_parser("splice", help="从几条 take 按小节线取整小节接起来 / 往已有配乐插整小节（拒收速度不对、不在小节线上的 take）",
                       formatter_class=RF, description=SPLICE_HELP.replace("%", "%%"))
    p.add_argument("plan", help="plan.json（相对路径都相对它所在目录）")
    p.add_argument("-o", "--out", required=True, help="输出 .wav/.flac（48k 24bit）")
    p.add_argument("--report", help="写 splice.md")
    p.add_argument("--png", help="画时间轴（每段来自哪条 take、接缝、输出波形）")

    a = ap.parse_args()
    if not a.cmd:
        ap.print_help()
        return 2
    return {"analyze": cmd_analyze, "conform": cmd_conform, "snap": cmd_snap, "splice": cmd_splice}[a.cmd](a)


if __name__ == "__main__":
    run_main(main)
