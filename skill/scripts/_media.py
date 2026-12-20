"""CodeToVideo 公共工具（被同目录脚本 import，不单独运行）。

- probe / packet_times：ffprobe 读流信息和每帧时间戳
- decode：ffmpeg 子进程 + rawvideo 管道解码（rgb24 / rgba / gray）
- Encoder：rawvideo 管道编码（.mov = ProRes 422 HQ 中间件；.mp4 = libx264 crf 14 bt709）
- Source：把视频 / 图片 / png 序列统一成"按项目帧率的 CFR 帧序列"，取帧按下取整公式
  in + floor(j × (out − in) / len)（EDIT-RECORD.md 第 2 节），越界拒绝、不夹取
- fit / push_about_center：缩放裁切、围绕画面中心的缓推
- Clock：分段计时（只量时间，不碰帧数据），assemble --timing-out 用

依赖 numpy、opencv-python-headless、pillow（由调用脚本的 PEP 723 头声明）。
"""
from __future__ import annotations

import contextlib
import json
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}


class CtvError(Exception):
    """给人看的错误：消息里写清怎么做。"""


def die(msg: str, code: int = 1):
    print(f"错误：{msg}", file=sys.stderr)
    raise SystemExit(code)


class Clock:
    """分段计时：只量时间，不碰帧数据。add(名, 秒) 累加；span(名) 是上下文写法。
    名字用「阶段.步骤」（stage.verify、stitch.look 等），as_dict() 给 --timing-out 写 JSON。"""

    def __init__(self):
        import threading
        self.sec: dict[str, float] = {}
        self.cnt: dict[str, int] = {}
        self._lock = threading.Lock()   # 单镜合成并行时几个线程一起记

    def add(self, name: str, dt: float, n: int = 1):
        with self._lock:
            self.sec[name] = self.sec.get(name, 0.0) + float(dt)
            self.cnt[name] = self.cnt.get(name, 0) + int(n)

    @contextlib.contextmanager
    def span(self, name: str):
        t0 = time.perf_counter()
        try:
            yield
        finally:
            self.add(name, time.perf_counter() - t0)

    def as_dict(self) -> dict:
        return {k: {"s": round(v, 3), "n": self.cnt.get(k, 0)} for k, v in self.sec.items()}

    def lines(self) -> list[str]:
        return [f"  {k:<22} {v:9.2f}s  ×{self.cnt.get(k, 0)}" for k, v in self.sec.items()]


def run_main(fn):
    """包一层：CtvError 转成中文报错 + 非 0 退出码。"""
    try:
        rc = fn()
    except CtvError as e:
        die(str(e))
    except KeyboardInterrupt:
        die("被中断", 130)
    raise SystemExit(rc or 0)


# ---------------------------------------------------------------- ffprobe
def probe(path) -> dict:
    p = Path(path)
    if not p.exists():
        raise CtvError(f"找不到文件 {p}。检查路径（相对路径按当前目录或剪辑表所在目录解析）。")
    r = subprocess.run([FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(p)],
                       capture_output=True, text=True)
    if r.returncode:
        raise CtvError(f"ffprobe 读不了 {p}：{r.stderr.strip()[:200]}。确认它是完整的视频/图片文件。")
    return json.loads(r.stdout)


def vstream(info: dict) -> dict | None:
    for s in info.get("streams", []):
        if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic"):
            return s
    return None


def astream(info: dict) -> dict | None:
    for s in info.get("streams", []):
        if s.get("codec_type") == "audio":
            return s
    return None


def ratio(x: str | None) -> float:
    if not x or x in ("0/0", "N/A"):
        return 0.0
    if "/" in x:
        a, b = x.split("/")
        return float(a) / float(b) if float(b) else 0.0
    return float(x)


def packet_times(path) -> np.ndarray:
    """视频流每帧显示时间（秒，按显示顺序排好）。用 packet pts，不解码，快。"""
    r = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,dts_time",
                        "-of", "csv=p=0", str(path)], capture_output=True, text=True)
    if r.returncode:
        raise CtvError(f"ffprobe 读不了 {path} 的时间戳：{r.stderr.strip()[:200]}")
    ts = []
    for line in r.stdout.splitlines():
        parts = [x for x in line.strip().split(",") if x and x != "N/A"]
        if parts:
            ts.append(float(parts[0]))
    if not ts:
        raise CtvError(f"{path} 里没有视频帧。")
    return np.sort(np.array(ts, dtype=np.float64))


def has_alpha(vs: dict) -> bool:
    pf = vs.get("pix_fmt", "") or ""
    return pf.startswith(("yuva", "rgba", "bgra", "argb", "abgr", "gbrap", "ya")) or pf in ("pal8",)


# ---------------------------------------------------------------- decode
class StderrDrain:
    """帧流可能阻塞在 stdin 或 stdout；同时排空错误管道，只存开头。"""
    def __init__(self, proc):
        self.summary = bytearray()

        def drain():
            with proc.stderr as stream:
                while chunk := stream.read(16384):
                    self.summary.extend(chunk[:1024 - len(self.summary)])

        self.reader = threading.Thread(target=drain, daemon=True)
        self.reader.start()

    def finish(self):
        self.reader.join()
        return self.summary.decode(errors='replace')


def decode(path, size: tuple[int, int] | None = None, pix: str = "rgb24", max_frames: int | None = None,
           vf_extra: str | None = None):
    """逐帧产出 uint8 数组（按显示顺序，不丢不补帧）。size=(w,h) 时让 ffmpeg 先缩小（area）。"""
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流。")
    w, h = (int(vs["width"]), int(vs["height"])) if size is None else size
    ch = {"rgb24": 3, "rgba": 4, "gray": 1}[pix]
    vf = []
    if size is not None:
        vf.append(f"scale={w}:{h}:flags=area")
    if vf_extra:
        vf.append(vf_extra)
    cmd = [FFMPEG, "-v", "error", "-nostdin", "-i", str(path), "-map", "0:v:0", "-fps_mode", "passthrough"]
    if vf:
        cmd += ["-vf", ",".join(vf)]
    cmd += ["-f", "rawvideo", "-pix_fmt", pix, "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    errors = StderrDrain(p)
    n = w * h * ch
    k = 0
    try:
        while max_frames is None or k < max_frames:
            buf = p.stdout.read(n)
            if len(buf) < n:
                break
            a = np.frombuffer(buf, np.uint8).reshape(h, w, ch)
            yield a if ch > 1 else a[..., 0]
            k += 1
    finally:
        p.stdout.close()
        try:
            p.kill()
        except Exception:
            pass
        p.wait()
        err = errors.finish()
        if k == 0 and err.strip():
            raise CtvError(f"ffmpeg 解码 {path} 失败：{err.strip()[:300]}")


# ---------------------------------------------------------------- motion
def _gauss1d(sigma: float) -> np.ndarray:
    r = int(round(sigma * 4))
    x = np.arange(-r, r + 1, dtype=np.float32)
    k = np.exp(-x * x / (2 * sigma * sigma))
    return k / k.sum()


def _blur(img: np.ndarray, sigma: float) -> np.ndarray:
    k = _gauss1d(sigma)
    r = len(k) // 2
    p = np.pad(img, ((0, 0), (r, r)), mode="reflect")
    img = sum(k[i] * p[:, i:i + img.shape[1]] for i in range(len(k)))
    p = np.pad(img, ((r, r), (0, 0)), mode="reflect")
    return sum(k[i] * p[i:i + img.shape[0], :] for i in range(len(k)))


def still_diffs(path) -> tuple[np.ndarray, float]:
    """逐帧「动没动」：缩到 64 宽 + σ1.5 模糊（压掉底片颗粒）后的平均绝对灰度差，0..255。
    check.py 和 refscan.py 共用这一种量法。实测（640 宽带 0.035 颗粒）：静帧 ≈0.3、慢推 1.02 倍 ≈0.3、
    只有一根细线在动 ≈0.3、平移 3px/帧 ≈1.5。返回 (差值数组, fps)。"""
    info = probe(path)
    vs = vstream(info)
    if vs is None:
        raise CtvError(f"{path} 里没有视频流。")
    W, H = int(vs["width"]), int(vs["height"])
    sw, sh = 64, max(2, int(round(H * 64 / W)))
    fps = ratio(vs.get("avg_frame_rate")) or ratio(vs.get("r_frame_rate")) or 24.0
    out, prev = [], None
    for g in decode(path, size=(sw, sh), pix="gray"):
        gs = _blur(g.astype(np.float32), 1.5)
        if prev is not None:
            out.append(float(np.mean(np.abs(gs - prev))))
        prev = gs
    return np.array(out), fps


def still_mask(d, thr: float, hold: int = 3) -> np.ndarray:
    """逐帧「不动」判定：最近 hold 个帧差里有一个 ≥ thr 就算在动。
    手绘/赛璐珞动画常常一拍二、一拍三（同一张画连放 2–3 帧），逐帧差在保持帧上是 0，
    只看单帧差会把正在演的动画判成「不动」；hold=1 退回逐帧判定。真正的静帧、慢推所有帧差都低，照样判不动。"""
    d = np.asarray(d, dtype=float)
    if hold <= 1 or len(d) == 0:
        return d < thr
    pad = np.concatenate([np.zeros(hold - 1), d])
    win = np.lib.stride_tricks.sliding_window_view(pad, hold).max(axis=1)
    return win < thr


# ---------------------------------------------------------------- encode
class Encoder:
    """rawvideo 管道编码。.mov → ProRes 422 HQ（10bit 4:2:2，中间件）；.mp4 → libx264 crf 14 bt709 yuv420p。
    audio: 音频文件路径；offset 秒（正数=晚进，负数=从音频的这一秒开始取）；音轨补静音/截到和画面一样长。"""

    def __init__(self, out, w: int, h: int, fps: float, nframes: int, audio=None, audio_offset: float = 0.0,
                 crf: int = 14):
        out = Path(out)
        ext = out.suffix.lower()
        if ext not in (".mov", ".mp4", ".m4v"):
            raise CtvError(f"输出后缀 {ext} 不支持：用 .mov（ProRes 中间件）或 .mp4（交付）。")
        out.parent.mkdir(parents=True, exist_ok=True)
        self.out, self.w, self.h, self.n = out, w, h, 0
        dur = nframes / fps
        cmd = [FFMPEG, "-v", "error", "-y", "-nostdin", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
               "-framerate", f"{fps}", "-i", "pipe:0"]
        if audio:
            cmd += ["-i", str(audio)]
        cmd += ["-map", "0:v:0"]
        if audio:
            cmd += ["-map", "1:a:0"]
            af = []
            if audio_offset > 0:
                af.append(f"adelay={int(round(audio_offset * 1000))}:all=1")
            elif audio_offset < 0:
                af.append(f"atrim=start={-audio_offset},asetpts=PTS-STARTPTS")
            af.append("apad")
            cmd += ["-af", ",".join(af)]
        # ffmpeg 8：scale 之后的帧属性会盖掉 -color_trc 等输出参数，标签要在滤镜链末尾用 setparams 写进帧里（check.py 色彩标签门）
        cmd += ["-vf", "scale=out_color_matrix=bt709:out_range=tv,setsar=1,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv"]
        if ext == ".mov":
            cmd += ["-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"]
            if audio:
                cmd += ["-c:a", "pcm_s16le"]
        else:
            cmd += ["-c:v", "libx264", "-crf", str(crf), "-preset", "medium", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart"]
            if audio:
                cmd += ["-c:a", "aac", "-b:a", "256k"]
        cmd += ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                "-t", f"{dur:.6f}", str(out)]
        self.cmd = cmd
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        self.errors = StderrDrain(self.p)

    def write(self, rgb8: np.ndarray):
        if rgb8.shape != (self.h, self.w, 3) or rgb8.dtype != np.uint8:
            raise CtvError(f"内部错误：帧尺寸 {rgb8.shape}/{rgb8.dtype} 不是 {(self.h, self.w, 3)} uint8")
        try:
            self.p.stdin.write(np.ascontiguousarray(rgb8).tobytes())
        except BrokenPipeError:
            err = self.errors.finish()
            raise CtvError(f"ffmpeg 编码中断：{err.strip()[:400]}")
        self.n += 1

    def close(self):
        self.p.stdin.close()
        err = self.errors.finish()
        if self.p.wait():
            raise CtvError(f"ffmpeg 编码失败：{err.strip()[:400]}")

    def abort(self):
        """作废这次编码：直接结束 ffmpeg，不让它把半截的帧收尾成一条片（随后从头重拼会用 -y 覆盖同一路径）。
        拼接读回时核出复用产物坏了、要从头重拼之前用。"""
        try:
            self.p.kill()
        except Exception:
            pass
        with contextlib.suppress(Exception):
            self.p.stdin.close()
        try:
            self.p.wait(timeout=10)
            self.errors.finish()
        except Exception:
            pass


# ---------------------------------------------------------------- images / sequences
def load_image(path, keep_alpha: bool = True) -> np.ndarray:
    from PIL import Image, ImageOps
    try:
        im = ImageOps.exif_transpose(Image.open(path))
    except Exception as e:
        raise CtvError(f"读不了图片 {path}：{e}")
    if im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
        a = np.asarray(im)
        return a if keep_alpha else a[..., :3]
    return np.asarray(im.convert("RGB"))


def seq_files(d) -> list[Path]:
    fs = sorted(p for p in Path(d).iterdir() if p.suffix.lower() in IMAGE_EXT and not p.name.startswith("."))
    if not fs:
        raise CtvError(f"目录 {d} 里没有图片（png/jpg）。png 序列目录里放 000.png、001.png…")
    return fs


def src_kind(path) -> str:
    p = Path(path)
    if p.is_dir():
        return "seq"
    if p.suffix.lower() in IMAGE_EXT:
        return "image"
    return "video"


# ---------------------------------------------------------------- Source: 统一成 CFR 帧序列
def _int_arg(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, np.integer)):
        raise CtvError(f"取帧参数 {name} 必须是整数，现在是 {value!r}。")
    return int(value)


def sample_indices(in_, out, length, hold: int = 0) -> list[int]:
    """EDIT-RECORD.md 第 2 节取帧公式（返回原件帧序号列表）：
    第 j 帧（0 ≤ j < len）取 in + floor(j × (out − in) / len)；之后 hold 帧停在最后取到的那一帧。
    越界 // 参数不合法一律拒绝，不夹取、不补尾。"""
    in_ = _int_arg(in_, "in")
    out = _int_arg(out, "out")
    length = _int_arg(length, "len")
    hold = _int_arg(hold, "hold")
    if in_ < 0 or out <= in_:
        raise CtvError(f"取帧区间不合法：in={in_}，out={out}；必须 0 <= in < out。")
    if length < 1:
        raise CtvError(f"取帧长度 len 必须 >= 1，现在是 {length}。")
    if hold < 0:
        raise CtvError(f"停帧 hold 必须 >= 0，现在是 {hold}。")
    span = out - in_
    idx = [in_ + (j * span) // length for j in range(length)]
    idx.extend([idx[-1]] * hold)
    return idx


class Source:
    """任意来源 → 项目帧率 fps 下的恒定帧率序列。第 i 帧 = 时间 i/fps 处显示时间最近的源帧
    （源是变帧率也对：按真实时间戳取，不按帧序号）。帧是原尺寸 uint8，RGB 或 RGBA（alpha=True 且源带透明时）。
    seq_fps: png 序列自己的帧率（默认等于 fps）。
    取帧用第 2 节公式（in + floor(j × (out − in) / len)），越界拒绝、不夹取。"""

    def __init__(self, path, fps: float, seq_fps: float | None = None, want_alpha: bool = False):
        self.path = Path(path)
        self.fps = float(fps)
        self.kind = src_kind(self.path)
        self.want_alpha = want_alpha
        self.alpha = False
        self.warned = False
        if self.kind == "image":
            self.img = load_image(self.path, keep_alpha=want_alpha)
            self.alpha = self.img.shape[2] == 4
            self.n = None  # 无限长
        elif self.kind == "seq":
            self.files = seq_files(self.path)
            sf = float(seq_fps or fps)
            self.ts = np.arange(len(self.files)) / sf
            self.dur = len(self.files) / sf
            self.n = max(1, int(round(self.dur * self.fps)))
            first = load_image(self.files[0], keep_alpha=want_alpha)
            self.alpha = first.shape[2] == 4
        else:
            info = probe(self.path)
            vs = vstream(info)
            if vs is None:
                raise CtvError(f"{self.path} 里没有视频流。")
            self.alpha = want_alpha and has_alpha(vs)
            ts = packet_times(self.path)
            self.ts = ts - ts[0]
            # 最后一帧的显示时长按平均帧间隔算（变帧率时中位数会偏）
            step = float(self.ts[-1] / (len(ts) - 1)) if len(ts) > 1 else 1.0 / max(ratio(vs.get("avg_frame_rate")), 1)
            self.dur = self.ts[-1] + step
            self.n = max(1, int(round(self.dur * self.fps)))

    def src_index(self, t: float) -> int:
        """时间 t 处显示时间最近的源帧序号（并列取前一帧）。"""
        ts = self.ts
        j = int(np.searchsorted(ts, t + 1e-9))
        if j <= 0:
            return 0
        if j >= len(ts):
            return len(ts) - 1
        return j - 1 if (t - ts[j - 1]) <= (ts[j] - t) + 1e-9 else j

    def _source_frame_index(self, cfr_idx: int) -> int:
        """CFR 帧序号 → 源文件/解码帧序号（CFR 源就是同一个数；VFR / seq_fps 不同时按时间取最近帧）。"""
        if self.kind == "image":
            return 0
        if self.fps > 0 and self.kind == "seq":
            sf_fps = 1.0 / float(self.ts[1] - self.ts[0]) if len(self.ts) > 1 else self.fps
            if abs(sf_fps - self.fps) < 1e-9:
                return cfr_idx
        return self.src_index(cfr_idx / self.fps)

    def frames_range(self, in_: int, out: int, length: int, hold: int = 0, label: str = ""):
        """按第 2 节公式产出 length+hold 帧：第 j 帧取原件第 in_ + floor(j × (out − in_) / length) 帧，
    之后 hold 帧重复最后一帧。原件取帧范围必须完整落在素材里，越界直接报错（不夹取、不补尾）。
    参数/越界校验在调用时就做（返回迭代器前）。"""
        indices = sample_indices(in_, out, length, hold)
        if self.kind != "image":
            if self.n is None:
                raise CtvError(f"{self.path} 的帧数未知，不能取帧。")
            if out > self.n:
                raise CtvError(
                    f"{label or self.path.name}: 取帧越界：要取到第 {out - 1} 帧"
                    f"（区间 {in_}..{out}），素材只有 {self.n} 帧；不夹取、不补尾，请改 in/out。"
                )
        return self._iter_indices(indices, length, hold, label)

    def _iter_indices(self, indices: list[int], length: int, hold: int, label: str = ""):
        if self.kind == "image":
            for _ in range(length + hold):
                yield self.img
            return
        if self.kind == "seq":
            want = [self._source_frame_index(i) for i in indices]
            if max(want) >= len(self.files):
                raise CtvError(
                    f"{label or self.path.name}: 取帧越界：第 {max(want)} 帧超出序列的 {len(self.files)} 帧。"
                )
            cache = {}
            for i in want:
                if i < 0:
                    raise CtvError(f"{label or self.path.name}: 取帧越界：源帧序号 {i} < 0。")
                if i not in cache:
                    cache.clear()
                    cache[i] = load_image(self.files[i], keep_alpha=self.want_alpha)
                yield cache[i]
            return
        # 视频：CFR 帧号映射到实际解码帧，顺序解码按需取（公式保证非递减）
        want = [self._source_frame_index(i) for i in indices]
        pix = "rgba" if self.alpha else "rgb24"
        gen = decode(self.path, pix=pix, max_frames=max(want) + 1)
        cur_i, cur = -1, None
        try:
            for i in want:
                while cur_i < i:
                    try:
                        cur = next(gen)
                    except StopIteration:
                        raise CtvError(
                            f"{label or self.path.name}: 解码到第 {cur_i + 1} 帧就结束了，取不到第 {i} 帧；"
                            f"素材标称 {self.n} 帧，越界拒绝、不补尾。"
                        )
                    cur_i += 1
                if cur is None:
                    raise CtvError(f"{self.path} 解码不出帧。")
                yield cur
        finally:
            gen.close()

    def frames(self, start: int = 0, count: int | None = None, speed: float = 1.0, label: str = ""):
        """兼容旧调用：从 CFR 第 start 帧起 count 帧，speed>1 快放 / <1 慢放。
        内部按第 2 节公式取：[start, start + round(count × speed)) 这一段按 len=count 取帧，
        越界直接报错（旧版补最后一帧的行为已删除）。"""
        if isinstance(speed, bool) or not isinstance(speed, (int, float, np.integer, np.floating)) or speed <= 0:
            raise CtvError(f"speed 要 > 0，现在是 {speed!r}。")
        start = _int_arg(start, "in")
        if count is None:
            if self.n is None:
                raise CtvError(f"{self.path} 是静帧，要给帧数（--frames N / 剪辑表 frames）。")
            count = int((self.n - start) / max(speed, 1e-6))
        if isinstance(count, bool) or not isinstance(count, (int, np.integer)) or count < 1:
            raise CtvError(f"要取的帧数 count 必须是 >= 1 的整数，现在是 {count!r}。")
        span = max(1, int(round(int(count) * float(speed))))
        return self.frames_range(start, start + span, int(count), 0, label=label)


# ---------------------------------------------------------------- geometry
def to_float(img8: np.ndarray) -> np.ndarray:
    """uint8 → float32 0..1；RGBA 转成预乘 alpha（缩放时边缘不发黑/发白）。"""
    f = img8.astype(np.float32) / 255.0
    if f.ndim == 3 and f.shape[2] == 4:
        f[..., :3] *= f[..., 3:4]
    return f


def fit(img: np.ndarray, W: int, H: int, mode: str = "cover") -> np.ndarray:
    """float 图 → W×H。cover：等比放大铺满后居中裁切；contain：等比缩进后居中加黑边（透明）。"""
    import cv2 as cv
    h, w = img.shape[:2]
    if (w, h) == (W, H):
        return img
    s = max(W / w, H / h) if mode == "cover" else min(W / w, H / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    interp = cv.INTER_AREA if s < 1 else cv.INTER_CUBIC
    r = cv.resize(img, (nw, nh), interpolation=interp)
    if mode == "cover":
        x0, y0 = (nw - W) // 2, (nh - H) // 2
        return np.ascontiguousarray(r[y0:y0 + H, x0:x0 + W])
    out = np.zeros((H, W, img.shape[2]), np.float32)
    x0, y0 = (W - nw) // 2, (H - nh) // 2
    out[y0:y0 + nh, x0:x0 + nw] = r
    return out


def push_about_center(img: np.ndarray, s: float) -> np.ndarray:
    """围绕画面中心放大 s 倍（s≥1 不露边）。"""
    if abs(s - 1) < 1e-6:
        return img
    import cv2 as cv
    H, W = img.shape[:2]
    M = np.float64([[s, 0, (1 - s) * W / 2], [0, s, (1 - s) * H / 2]])
    return cv.warpAffine(img, M, (W, H), flags=cv.INTER_CUBIC, borderMode=cv.BORDER_REFLECT)


def parse_size(s: str) -> tuple[int, int]:
    try:
        w, h = s.lower().split("x")
        return int(w), int(h)
    except Exception:
        raise CtvError(f"--size 写成 1920x1080 这种格式（收到 {s!r}）。")
