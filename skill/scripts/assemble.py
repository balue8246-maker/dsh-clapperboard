#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""assemble.py — 合成成片：有记录走「单镜合成落盘 → 拼接」，没有记录仍读旧剪辑表。

用法：
  assemble.py <record.json|项目目录|cut.json> -o out.mov [--sheet study/sheet.jpg]
              [--timeline path/timeline.json] [--hashes-out path/hashes.json]

有记录（项目目录 / edit/record.json，或 JSON 顶层有 record=1）时：
  1) 单镜合成（stage.py）：按记录生效的结果，用方案第 2 节取帧公式
     in + floor(j × (out − in) / len) 合成每镜 len+hold 帧，16 位 FFV1(gbrp16le) 落盘、
     写 stage.json（输入指纹 + 合成哈希 + 帧哈希）。输入指纹和盘上产物重算哈希都对得上的
     直接复用，同一份记录合第二遍单镜合成 0 次。
  2) 拼接：永远从盘上的 16 位整数读回（/65535）→ 全片 lens → 统一底片（grade/LUT/颗粒，
     颗粒按镜内偏移 j + 镜头 id 取种子）→ 8 位交给编码器；同时逐镜量成片哈希 final，
     写 final.json 与 --hashes-out（默认 out 同目录 hashes.json）。
     并写 timeline.json（内容同 record.py timeline）。
     复用的单镜产物不再先整段读一遍校验：拼接读回时顺手核合成哈希，核不过作废输出、重合那一镜、从头再拼。
     底片缓存 edit/print/<键>/：一镜过完底片交给编码器的 8 位帧（FFV1 无损）。键含合成哈希、look、lens、
     画幅、镜头 id、算法源码与数值库版本；命中就直接读回交给编码器、边读边核 final，没动的镜头不再重过底片，
     编码仍整片一次。--no-print-cache 关掉。每次合成后只留这次用到的缓存。
  --timing-out t.json：分段计时（读素材/校验/合成/底片/编码各几秒、峰值内存）。

没有记录时（旧 cut.json）：保留原来的读剪辑表的路，仍过同一套单镜取帧/合成函数
（render_quantized，取帧公式只有一份），越界直接拒绝、不再补最后一帧。
cut.json 结构见同目录 cut.schema.md，模板 ../templates/cut.json。相对路径按 cut.json 所在目录解析。

每镜：从 src 取帧（静帧重复；speed 快慢放）→ 按 fit 铺满 → push=[a,b] 镜头内缓推 →
叠 layers（RGBA 序列/带 alpha 的 mov/png，blend=over|screen|add，opacity；可选 track）→
统一底片（grade/soften/颗粒）→ 全片 lens（vignette/暗角、ca/色差）。
输出 .mov = ProRes 422 HQ（中间件，默认）；.mp4 = libx264 crf 14 bt709。
"""
from __future__ import annotations

import argparse
import collections
import contextlib
import errno
import fcntl
import hashlib
import importlib.util
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from _cut import shot_in  # noqa: E402
from _media import (  # noqa: E402
    Clock, CtvError, Encoder, Source, astream, fit, probe, push_about_center, ratio, run_main,
    sample_indices, seq_files, src_kind, to_float, vstream,
)
import record as record_mod  # noqa: E402
import stage as ctv_stage  # noqa: E402


def _load(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ctv_print = _load("ctv_print", "print.py")   # 不叫 print，免得盖掉内置 print
ctv_sheet = _load("ctv_sheet", "sheet.py")
ctv_splice = _load("ctv_splice", "splice.py")

KINDS = {"gen-video", "gen-still", "code", "blender", "live"}
MOTIONS = {
    "model": "视频模型演出来的：人、手、环境、有视差的运镜（底是生成视频，或叠了生成视频）",
    "info": "画面里的信息在变：字打出来、数字跳、卡片翻开、线连起来（真实界面 / 程序画）",
    "product": "product_shot.py 拍的产品镜头：立体的真东西，只有镜头在走或产品自己在转也行，长短不限（kind 写 blender，src 是视频）",
    "plate": "一张静图，只有镜头推拉摇——就是动态 PPT，最长 1 秒（只当过渡用）",
}
PLATE_MAX = 24
CAPTION_MAX = 20   # 板子上的镜头名（timeline 的 caption）上限，和 deliver.py 一致
STILL_EXT = {".png", ".jpg", ".jpeg", ".webp"}
BLENDS = {"over", "screen", "add"}


def validate(cut: dict, base: Path) -> list[str]:
    errs = []
    if not isinstance(cut.get("shots"), list) or not cut["shots"]:
        return ["shots 要是非空列表"]
    size = cut.get("size", [1920, 1080])
    if not (isinstance(size, list) and len(size) == 2 and all(isinstance(x, int) and x > 0 for x in size)):
        errs.append("size 要写成 [宽, 高] 两个正整数")
    elif size[0] % 2 or size[1] % 2:
        errs.append("size 宽高要是偶数（编码要求）")
    seen = set()
    for i, s in enumerate(cut["shots"]):
        sid = s.get("id") or f"#{i + 1}"
        if sid in seen:
            errs.append(f"{sid}: id 重复")
        seen.add(sid)
        if not s.get("src"):
            errs.append(f"{sid}: 缺 src")
        elif not (base / s["src"]).exists():
            hint = MISSING_HINT.get(s.get("kind"), "")
            errs.append(f"{sid}: src 不存在 {base / s['src']}" + (f"（{hint}）" if hint else ""))
        if s.get("kind") and s["kind"] not in KINDS:
            errs.append(f"{sid}: kind={s['kind']!r} 不认识，可选 {sorted(KINDS)}")
        if not isinstance(s.get("frames"), int) or s["frames"] < 1:
            errs.append(f"{sid}: frames 要是 ≥1 的整数（镜头长度，项目帧率下的帧数）")
        if s.get("speed", 1.0) <= 0:
            errs.append(f"{sid}: speed 要 > 0")
        cap = s.get("caption")
        if cap is not None and (not isinstance(cap, str) or len(cap.strip()) > CAPTION_MAX):
            errs.append(f"{sid}: caption 是板子上这一镜的名字，写成 {CAPTION_MAX} 字以内的一句人话"
                        "（观众看到或听到的那句话；画面上的字幕另写，不放这里）")
        mo = s.get("motion")
        if mo not in MOTIONS:
            errs.append(f"{sid}: motion 要写明这一镜的动作是谁给的：" + "；".join(f"{k} = {v}" for k, v in MOTIONS.items()))
        src = base / s["src"] if s.get("src") else None
        if mo == "product" and (s.get("kind") != "blender" or src is None or src.suffix.lower() in STILL_EXT):
            errs.append(f"{sid}: motion=product 只给 product_shot.py 拍出的视频用（kind 写 blender，src 是 mp4）；静图推拉写 plate")
        bare_still = src is not None and src.suffix.lower() in STILL_EXT and not s.get("layers")
        if (mo == "plate" or bare_still) and isinstance(s.get("frames"), int) and s["frames"] > PLATE_MAX:
            errs.append(f"{sid}: 静图只靠运镜撑了 {s['frames']} 帧（>{PLATE_MAX}）= 动态 PPT。"
                        "要动作就用这张图当首帧让视频模型演（vid.i2v），要信息就叠真实界面 / 程序层；"
                        "否则缩到 1 秒内当过渡")
        push = s.get("push", [1.0, 1.0])
        if not (isinstance(push, list) and len(push) == 2 and min(push) >= 1.0):
            errs.append(f"{sid}: push 写成 [起, 止] 两个 ≥1 的倍数（<1 会露边）")
        for j, l in enumerate(s.get("layers", []) or []):
            if not l.get("src"):
                errs.append(f"{sid}: layers[{j}] 缺 src")
            elif not (base / l["src"]).exists():
                errs.append(f"{sid}: layers[{j}] src 不存在 {base / l['src']}（代码层：先渲染出 RGBA png 序列 / 带 alpha 的 mov）")
            if l.get("blend", "over") not in BLENDS:
                errs.append(f"{sid}: layers[{j}] blend={l.get('blend')!r}，可选 over/screen/add")
            if not 0 <= float(l.get("opacity", 1.0)) <= 1:
                errs.append(f"{sid}: layers[{j}] opacity 要在 0..1")
            if l.get("track") and not (base / l["track"]).exists():
                errs.append(f"{sid}: layers[{j}] track 不存在 {base / l['track']}")
    lens = cut.get("lens") or {}
    if not isinstance(lens, dict) or not 0 <= float(lens.get("vignette", 0)) <= 1 or float(lens.get("ca", 0)) < 0:
        errs.append("lens 写成 {\"vignette\":0..1, \"ca\":色差像素≥0}")
    au = cut.get("audio")
    if au and au.get("src") and not (base / au["src"]).exists():
        errs.append(f"audio.src 不存在 {base / au['src']}")
    return errs


MISSING_HINT = {
    "gen-video": "生成视频还没出：gen.py 跑对应任务，或改成已有的 gen/<kind>/<任务名>-<n>.mp4",
    "gen-still": "底图还没出 / 没选：gen.py 出图后把选中的拷进 plates/",
    "code": "代码镜头还没渲染",
    "blender": "Blender 还没渲染（只用脚本建场景出序列）",
    "live": "实拍 / 录屏素材没放进来",
}

# 旧路与 stage 共用一套图层/合成辅助函数（取帧公式只有 _media.sample_indices 一份）。
load_track = ctv_stage.load_track
shift = ctv_stage.shift
composite = ctv_stage.composite


class Lens:
    """全片镜头效果（叠完 layer、过底片之前）：vignette=暗角强度（角落亮度乘 1-v），ca=角落处横向色差像素。"""

    def __init__(self, d: dict | None, W: int, H: int):
        d = d or {}
        self.v, self.ca, self.W, self.H = float(d.get("vignette", 0)), float(d.get("ca", 0)), W, H
        self.on = self.v > 0 or self.ca > 0
        if self.v > 0:
            y, x = np.mgrid[0:H, 0:W].astype(np.float32)
            r2 = ((x - W / 2) ** 2 + (y - H / 2) ** 2) / ((W / 2) ** 2 + (H / 2) ** 2)
            self.vmap = (1 - self.v * r2 ** 1.2)[..., None].astype(np.float32)

    def __call__(self, img: np.ndarray) -> np.ndarray:
        if not self.on:
            return img
        import cv2 as cv
        if self.ca > 0:
            hd = np.hypot(self.W / 2, self.H / 2)
            out = img.copy()
            for ch, sgn in ((0, 1), (2, -1)):
                s = 1 + sgn * self.ca / hd
                M = np.float64([[s, 0, (1 - s) * self.W / 2], [0, s, (1 - s) * self.H / 2]])
                out[..., ch] = cv.warpAffine(np.ascontiguousarray(img[..., ch]), M, (self.W, self.H),
                                             flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REFLECT)
            img = out
        if self.v > 0:
            img = img * self.vmap
        return img


class _Corrupt(Exception):
    """复用的盘上产物在拼接读回时校验不过（kind = "stage" 单镜产物 / "print" 过完底片的缓存）。
    run_record 收到后作废这次的输出、重建这一样，从头再拼：交出去的帧不会用到坏产物。"""

    def __init__(self, kind: str, key: str, shot, why: str):
        super().__init__(f"{kind} {key[:12]}（镜头 {shot}）：{why}")
        self.kind, self.key, self.shot, self.why = kind, key, shot, why


class _NoClock:
    def add(self, *args, **kwargs):
        pass


_NO_CLOCK = _NoClock()


PRINT_SUB = 4         # 并行过底片：每个工作块连着几帧（块内按顺序做，颗粒噪声场接着用）
PRINT_PAR_MIN = 720   # 这次要过底片的帧（底片缓存没命中的）到这么多才多线程过：整片/换底片时快，
                      # 改一两镜时单线程（多线程每个线程多占约 250 MB，几十帧省不了一秒）


def _print_jobs(need: int = PRINT_PAR_MIN) -> int:
    """拼接时几个线程一起过底片：要过的帧 ≥ PRINT_PAR_MIN 时 min(4, CPU/4)，否则 1；
    环境变量 CTV_PRINT_JOBS 可强制（1 = 原来的单线程）。线程数不影响任何一帧。"""
    env = os.environ.get("CTV_PRINT_JOBS")
    if env:
        try:
            return max(1, int(env))
        except ValueError:
            pass
    if need < PRINT_PAR_MIN:
        return 1
    return max(1, min(4, (os.cpu_count() or 4) // 4))


def _print_block(look, lens, sid, j0: int, frs: list) -> list:
    """一个工作块：和单线程拼接逐步相同的运算（/65535 → lens → clip → look(镜内偏移 j) → to8），
    用自己的一份颗粒缓存（look.fork()）；噪声场只由种子和 j 决定，所以和顺序做逐值相同。"""
    lk = look.fork()
    out = []
    for i, fr16 in enumerate(frs):
        img = fr16.astype(np.float32) / np.float32(65535.0)
        img = lens(img)
        out.append(ctv_print.to8(lk.apply(np.clip(img, 0, 1), j0 + i, sid)))
    return out


def _frames16(st, W, H, sid):
    # 剪辑表没有单镜中间文件：未命中才启动原来的取源、叠层和量化迭代器。
    if 'render' in st:
        return ctv_stage.render_quantized(**st['render'])
    return ctv_stage.iter_ffv1_frames(Path(st['dir']) / ctv_stage.FFV1_FILE, W, H,
                                      expected=st['frames'], label=sid)


def _stitch_frames_parallel(use, st, lens, look, enc, W, H, fps, k_start, sheet_mids, sheet_label,
                            clock, cache, jobs: int):
    """_stitch_frames 的多线程版：主线程按帧序读回、顺手校验，几帧一块交给线程池过底片，
    再按帧序交给编码器、量 final、写底片缓存。交给编码器的每一帧和单线程版逐值相同。"""
    clock = clock or _NO_CLOCK
    pc = time.perf_counter
    sid = use["shot"]
    frames = int(st["frames"])
    hasher = ctv_stage.FrameHasher(W, H, frames, np.uint8)
    check = ctv_stage.StageCheck(st["meta"], W, H, frames) if st.get("deferred") else None
    it = _frames16(st, W, H, sid)
    pending = collections.deque()
    state = {"k": k_start, "j": 0}

    def emit(block):
        for img8 in block:
            t0 = pc()
            enc.write(img8)
            t1 = pc()
            hasher.update(img8)
            t2 = pc()
            if cache is not None:
                cache.write(img8)
            t3 = pc()
            if sheet_mids is not None and state["j"] == frames // 2:
                sheet_mids.append((ctv_sheet.small(img8, 480),
                                   f"{sheet_label or sid} #{state['k']} {ctv_sheet.timecode(state['k'], fps)}"))
            clock.add("stitch.enc_write", t1 - t0)
            clock.add("stitch.hash_final", t2 - t1)
            clock.add("stitch.cache_write", t3 - t2)
            state["k"] += 1
            state["j"] += 1

    def drain(keep: int):
        while len(pending) > keep:
            fut = pending.popleft()
            t0 = pc()
            block = fut.result()
            clock.add("stitch.print_wait", pc() - t0)
            emit(block)

    ex = ThreadPoolExecutor(max_workers=jobs)
    try:
        buf, j_read = [], 0
        while True:
            t0 = pc()
            try:
                fr16 = next(it)
            except StopIteration:
                break
            except CtvError as exc:
                if check is not None:
                    raise _Corrupt("stage", st["fingerprint"], sid, str(exc))
                raise
            clock.add("stitch.read", pc() - t0)
            if check is not None:
                check.feed(fr16)
            buf.append(fr16)
            if len(buf) == PRINT_SUB:
                pending.append(ex.submit(_print_block, look, lens, sid, j_read, buf))
                j_read += len(buf)
                buf = []
                drain(jobs)
        if buf:
            pending.append(ex.submit(_print_block, look, lens, sid, j_read, buf))
            j_read += len(buf)
        drain(0)
    finally:
        for fut in pending:
            fut.cancel()
        ex.shutdown(wait=True)
        it.close()
        if check is not None:
            check.close()
    look.release()
    if state["j"] != frames:
        raise CtvError(f"镜头「{sid}」单镜产物只有 {state['j']} 帧，要 {frames} 帧。")
    if check is not None:
        t_v = pc()
        why = check.verdict()
        clock.add("stitch.stage_check_wait", pc() - t_v)
        if why:
            raise _Corrupt("stage", st["fingerprint"], sid, why)
    final = hasher.hexdigest()
    if cache is not None:
        t_c = pc()
        cache.commit(final)
        clock.add("stitch.cache_commit", pc() - t_c)
    return state["k"], final


def _stitch_frames(use, st, lens, look, enc, W, H, fps, k_start, sheet_mids=None, sheet_label="",
                   bypass_look=False, clock=None, cache=None, jobs: int = 1):
    """拼接阶段：从盘上 16 位 FFV1 逐帧读回 → /65535 → lens → look(镜内偏移 j) → 8 位交给编码器，
    同时量这一镜的成片哈希 final（第 5 节，对交给编码器的 8 位帧）。返回 (new_k, final_hash)。
    bypass_look=True 是 made.by = film 的原件：已经过底片和镜头效果，不再过两样。
    st["deferred"]：复用的单镜产物还没核内容哈希，这次读回时顺手核（StageCheck），核不过抛 _Corrupt。
    clock：分段计时（只量时间，不改运算）。cache：_PrintCacheWriter，交给编码器的帧另存一份，
    这一镜核对无误、成片哈希算出来之后才落成缓存。"""
    if not bypass_look and jobs > 1:
        return _stitch_frames_parallel(use, st, lens, look, enc, W, H, fps, k_start, sheet_mids, sheet_label,
                                       clock, cache, jobs)
    timed = clock is not None
    clock = clock or _NO_CLOCK
    pc = time.perf_counter
    sid = use["shot"]
    frames = int(st["frames"])
    hasher = ctv_stage.FrameHasher(W, H, frames, np.uint8)
    check = ctv_stage.StageCheck(st["meta"], W, H, frames) if st.get("deferred") else None
    k = k_start
    j = 0
    it = _frames16(st, W, H, sid)
    look.clock = clock if timed else None
    try:
        while True:
            t0 = pc()
            try:
                fr16 = next(it)
            except StopIteration:
                break
            except CtvError as exc:
                if check is not None:
                    raise _Corrupt("stage", st["fingerprint"], sid, str(exc))
                raise
            t1 = pc()
            if check is not None:
                check.feed(fr16)
            img = fr16.astype(np.float32) / np.float32(65535.0)
            t2 = pc()
            if bypass_look:
                img8 = ctv_print.to8(np.clip(img, 0, 1))
                t3 = t4 = t5 = pc()
            else:
                img = lens(img)
                t3 = pc()
                graded = look.apply(np.clip(img, 0, 1), j, sid)
                t4 = pc()
                img8 = ctv_print.to8(graded)
                t5 = pc()
            enc.write(img8)
            t6 = pc()
            hasher.update(img8)
            t7 = pc()
            if cache is not None:
                cache.write(img8)
                clock.add("stitch.cache_write", pc() - t7)
            if sheet_mids is not None and j == frames // 2:
                sheet_mids.append((ctv_sheet.small(img8, 480), f"{sheet_label or sid} #{k} {ctv_sheet.timecode(k, fps)}"))
            clock.add("stitch.read", t1 - t0)
            clock.add("stitch.to_float", t2 - t1)
            clock.add("stitch.lens", t3 - t2)
            clock.add("stitch.look", t4 - t3)
            clock.add("stitch.to8", t5 - t4)
            clock.add("stitch.enc_write", t6 - t5)
            clock.add("stitch.hash_final", t7 - t6)
            k += 1
            j += 1
    finally:
        look.clock = None
        it.close()
        if check is not None:
            check.close()
    look.release()   # 这一镜的颗粒噪声场用完就放（不影响任何一帧）
    if j != frames:
        raise CtvError(f"镜头「{sid}」单镜产物只有 {j} 帧，要 {frames} 帧。")
    if check is not None:
        t_v = pc()
        why = check.verdict()
        clock.add("stitch.stage_check_wait", pc() - t_v)
        if why:
            raise _Corrupt("stage", st["fingerprint"], sid, why)
    final = hasher.hexdigest()
    if cache is not None:
        t_c = pc()
        cache.commit(final)
        clock.add("stitch.cache_commit", pc() - t_c)
    return k, final


# ---------------------------------------------------------------- 底片缓存（过完底片、交给编码器的 8 位帧，按镜）
# 一镜过完底片的帧只取决于：它的合成帧（合成哈希）、look、lens、画幅、镜头 id（颗粒种子）、帧数、
# 是否跳过底片（film 原件），外加算法本身（print.py / assemble.py / stage.py 的源码）和数值库、机器。
# 这些全进缓存键；命中时读回的帧边交给编码器边重算成片哈希，和缓存记的 final 不同就作废这次输出、
# 重过这一镜、从头再拼。所以命中与否，交给编码器的帧逐值相同；编码照旧整片一次。
PRINT_SUBDIR = ("edit", "print")
PRINT_FILE = "frames.mkv"
PRINT_FORMAT = "ffv1-gbrp"
_PRINT_ENV = None


def _code_digest() -> str:
    h = hashlib.sha256()
    for name in ("print.py", "assemble.py", "stage.py", "_media.py"):
        h.update(name.encode("utf-8") + b"\0" + (HERE / name).read_bytes())
    return h.hexdigest()


_PRINT_CODE = _code_digest()   # 导入时就算：和这次跑的代码是同一份，跑的中途改了文件也不会记错


def _print_env() -> dict:
    global _PRINT_ENV
    if _PRINT_ENV is None:
        import platform
        import subprocess
        import cv2
        cpu = ""
        try:
            if sys.platform == "darwin":
                cpu = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"],
                                     capture_output=True, text=True, timeout=10).stdout.strip()
            else:
                with open("/proc/cpuinfo", encoding="utf-8", errors="replace") as f:
                    for line in f:
                        if line.startswith("model name"):
                            cpu = line.split(":", 1)[1].strip()
                            break
        except Exception:
            cpu = ""
        _PRINT_ENV = {
            "code": _PRINT_CODE, "numpy": np.__version__, "cv2": cv2.__version__,
            "python": platform.python_version(), "machine": platform.machine(),
            "cpu": cpu or platform.processor(),
        }
    return _PRINT_ENV


def _print_key(st, sid, bypass: bool, look, lens, W: int, H: int) -> tuple[str, dict]:
    lut = None
    if look.lut is not None:
        lh = hashlib.sha256()
        for part in look.lut:
            arr = np.ascontiguousarray(part)
            lh.update(f"{arr.dtype.str}{arr.shape}".encode("ascii") + arr.tobytes())
        lut = lh.hexdigest()
    inputs = {
        "v": 1,
        "stage": st["sha256"], "frames": int(st["frames"]), "size": [int(W), int(H)],
        "shot": str(sid), "bypass": bool(bypass),
        "look": {"grade": bool(look.do_grade), "soften": float(look.soften),
                 "grain": float(look.grain.amount), "seed": int(look.grain.seed),
                 "corr": float(look.grain.corr), "grain_size": float(look.grain.size), "lut": lut},
        "lens": {"vignette": float(lens.v), "ca": float(lens.ca)},
        "env": _print_env(),
    }
    blob = json.dumps(inputs, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest(), inputs


def _print_root(project, *, cut=False):
    try:
        base = Path(project).resolve()
        root = base.joinpath(*PRINT_SUBDIR)
        # 两路清理各自的上一版；记录不能顺手删剪辑表的缓存，反之亦然。
        if cut and not root.is_symlink():
            root = root / 'cuts'
        resolved = root.resolve()
        if not root.is_symlink() and base in resolved.parents:
            return resolved
        print(f"跳过底片缓存：{root} 是软链或不在项目目录内。")
    except (OSError, RuntimeError) as exc:
        print(f"跳过底片缓存：{exc}")
    return None


def _print_meta(d: Path):
    # 读取、覆盖和清理共用归属判断；目录名像哈希不代表是我们的产物。
    if not re.fullmatch(r'[0-9a-f]{64}', d.name) or d.is_symlink():
        return None
    path = d / 'print.json'
    if path.is_symlink() or not path.is_file():
        return None
    try:
        meta = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return None
    if not isinstance(meta, dict):
        return None
    final = meta.get("final")
    size = meta.get('size')
    if (meta.get("key") != d.name or not isinstance(size, list) or len(size) != 2
            or not all(type(x) is int and x > 0 for x in [*size, meta.get('frames')])
            or meta.get("file") != PRINT_FILE or meta.get("format") != PRINT_FORMAT
            or not (isinstance(final, str) and re.fullmatch(r'[0-9a-f]{64}', final))):
        return None
    return meta


def _print_lookup(root: Path, key: str, frames: int, W: int, H: int):
    d = root / key
    try:
        meta = _print_meta(d)
        if not meta or meta['frames'] != frames or meta['size'] != [W, H]:
            return None
        if (d / PRINT_FILE).is_symlink() or not (d / PRINT_FILE).is_file():
            return None
    except OSError:
        return None
    return d, meta


def _only_print_files(d):
    # 即使目录确属缓存，也不跟着删掉后来放进去的其他文件。
    return all(p.name in (PRINT_FILE, 'print.json') and not p.is_symlink() and p.is_file()
               for p in d.iterdir())


@contextlib.contextmanager
def _directory_lock(root):
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


class _PrintBudget:
    """编码优先。每镜检查一次，放不下整镜和正式输出就停止追加。"""
    def __init__(self, movie, W, H, total):
        self.owner = os.urandom(16).hex()
        self.published = []
        self.enabled = True
        self.frame = W * H
        # 留 64 MiB 余量，加整片估算（ProRes 按 RGB 原始大小，x264 按 4 bpp）。
        # 有意保守：10 分钟 1080p/24fps 仅整片就预留约 14 GiB（MP4）或 84 GiB（MOV），
        # 还要能放下本镜缓存；长片余量不够只是不再追加缓存，仍正常编码。
        self.reserve = (64 << 20) + self.frame * total * (3 if movie.suffix.lower() == '.mov' else 0.5)

    def allow(self, root, frames):
        if not self.enabled:
            return False
        try:
            root.mkdir(parents=True, exist_ok=True)
            if shutil.disk_usage(root).free >= self.reserve + 4 * self.frame * frames:
                return True
            print('空间有限，优先保留成片空间，本轮停止写底片缓存。')
        except OSError as exc:
            print(f'无法核实缓存空间，本轮停止写底片缓存：{exc}')
        self.enabled = False
        return False

    def release(self):
        for d in self.published:
            try:
                with _directory_lock(d.parent):
                    if (_print_meta(d) or {}).get('owner') == self.owner and _only_print_files(d):
                        shutil.rmtree(d)
            except OSError as exc:
                print(f'未能释放本轮缓存 {d}：{exc}')


class _PrintCacheWriter:
    """过底片的同时把交给编码器的 8 位帧另存一份（FFV1 无损）。写缓存出任何错只丢缓存、不影响成片。"""

    def __init__(self, root: Path, key: str, inputs: dict, W: int, H: int, fps: float, frames: int, sid,
                 budget, verify=None):
        self.budget = budget
        self.verify = verify
        self.root, self.key, self.inputs = root, key, inputs
        self.W, self.H, self.frames, self.sid = W, H, frames, sid
        self.d = root / key
        self.tmp = root / f".tmp-{key}-{os.getpid()}-{time.time_ns()}"
        self.w = None
        self.ok = True
        try:
            self.tmp.mkdir(parents=True)
            self.w = ctv_stage.FFV1Writer(self.tmp / PRINT_FILE, W, H, fps, bits=8)
        except Exception as exc:
            self._fail(exc)

    def _fail(self, exc):
        if self.ok:
            print(f"  （底片缓存没写成，继续尝试编码：镜头 {self.sid}：{exc}）")
        self.ok = False
        self.abort()

    def write(self, img8):
        if not self.ok:
            return
        try:
            self.w.write(img8)
        except Exception as exc:
            self._fail(exc)

    def commit(self, final: str):
        if not self.ok:
            return
        try:
            self.w.close()
            self.w = None
            if self.verify and not self.verify():
                raise CtvError('合成期间源文件已变化，不发布这条缓存')
            ctv_stage._write_json_atomic(self.tmp / "print.json", {
                "key": self.key, "format": PRINT_FORMAT, "file": PRINT_FILE, "pix_fmt": "gbrp",
                "size": [self.W, self.H], "frames": self.frames, "final": final,
                "shot": str(self.sid), "inputs": self.inputs, "owner": self.budget.owner,
            })
            with _directory_lock(self.root):
                if self.d.exists():
                    if _print_meta(self.d) is None or not _only_print_files(self.d):
                        raise CtvError(f"不覆盖无法确认归属的目录 {self.d}。"
                                       "若确认只是损坏的底片缓存，请停止合成后手动移走该目录，再合一次。")
                    shutil.rmtree(self.d)
                os.rename(self.tmp, self.d)
                self.budget.published.append(self.d)
        except Exception as exc:
            self._fail(exc)

    def abort(self):
        if self.w is not None:
            try:
                self.w.abort()
            except Exception:
                pass
            self.w = None
        shutil.rmtree(self.tmp, ignore_errors=True)


def _prune_print_cache(root: Path, keep: set):
    """底片缓存只留这次合成用到的（盘上最多一部片的量）；崩掉留下的临时目录过 6 小时再清。"""
    if root.is_symlink() or not root.is_dir():
        return
    now = time.time()
    for d in root.iterdir():
        name = d.name
        if d.is_symlink() or not d.is_dir():
            continue
        if re.fullmatch(r'\.tmp-[0-9a-f]{64}-[0-9]+-[0-9]+', name):
            if now - d.stat().st_mtime > 6 * 3600 and _only_print_files(d):
                shutil.rmtree(d)
        elif name not in keep and _print_meta(d) is not None and _only_print_files(d):
            shutil.rmtree(d)


class _CacheReadError(_Corrupt):
    """读盘或解码失败可能波及多镜；已送出的帧作废，重试不再读缓存。"""


def _stitch_cached(use, st, hit, enc, W, H, fps, k_start, sheet_mids=None, sheet_label="", clock=None):
    """命中底片缓存的镜头：读回 8 位帧直接交给编码器，同时重算成片哈希，和缓存记的不同抛 _Corrupt。"""
    clock = clock or _NO_CLOCK
    pc = time.perf_counter
    d, meta = hit
    sid = use["shot"]
    frames = int(st["frames"])
    hasher = ctv_stage.FrameHasher(W, H, frames, np.uint8)
    it = ctv_stage.iter_ffv1_frames(d / PRINT_FILE, W, H, expected=frames, label=sid, bits=8)
    k = k_start
    j = 0
    try:
        while True:
            t0 = pc()
            try:
                fr8 = next(it)
            except StopIteration:
                break
            except (CtvError, OSError, ValueError) as exc:
                raise _CacheReadError("print", meta["key"], sid, str(exc)) from exc
            t1 = pc()
            enc.write(fr8)
            t2 = pc()
            hasher.update(fr8)
            t3 = pc()
            if sheet_mids is not None and j == frames // 2:
                sheet_mids.append((ctv_sheet.small(fr8, 480), f"{sheet_label or sid} #{k} {ctv_sheet.timecode(k, fps)}"))
            clock.add("stitch.cache_read", t1 - t0)
            clock.add("stitch.enc_write", t2 - t1)
            clock.add("stitch.hash_final", t3 - t2)
            k += 1
            j += 1
    finally:
        it.close()
    if j != frames:
        raise _Corrupt("print", meta["key"], sid, f"只读回 {j} 帧，要 {frames} 帧")
    final = hasher.hexdigest()
    if final != meta["final"]:
        raise _Corrupt("print", meta["key"], sid, f"读回的成片哈希 {final[:12]} 和缓存记的 {meta['final'][:12]} 不同")
    return k, final


def _record_audio(sound, project: Path):
    """记录 sound → (音乐路径或 None, offset秒, 是否留同期声, 原始 sound 对象)。
    记录里相对路径按项目根目录解析；兼容 music/audio/src 几种写法。"""
    sound = sound or {}
    offset = float(sound.get("offset", 0) or 0)
    audio = None
    for key in ("music", "audio"):
        val = sound.get(key)
        if isinstance(val, dict):
            f = val.get("file") or val.get("src")
            if f:
                p = Path(f).expanduser()
                if not p.is_absolute():
                    p = project / p
                if not p.is_file():
                    raise CtvError(f"sound.{key}.file 不存在：{p}")
                audio = p
                break
        elif isinstance(val, str) and val.strip():
            p = Path(val).expanduser()
            if not p.is_absolute():
                p = project / p
            if not p.is_file():
                raise CtvError(f"sound.{key} 不存在：{p}")
            audio = p
            break
    if audio is None:
        f = sound.get("src")
        if f:
            p = Path(f).expanduser()
            if not p.is_absolute():
                p = project / p
            if not p.is_file():
                raise CtvError(f"sound.src 不存在：{p}")
            audio = p
    keep = sound.get("clip_audio", sound.get("keep_clip_audio", False))
    if not isinstance(keep, bool):
        raise CtvError(f"sound.clip_audio 要写 true/false，现在是 {keep!r}")
    return audio, offset, keep, sound


def _audio_source_info(path: Path, fps: float) -> tuple[float, bool]:
    if not path.is_file() or path.suffix.lower() in STILL_EXT:
        return float(fps), False
    try:
        info = probe(path)
    except CtvError:
        return float(fps), False
    vs = vstream(info)
    sf = ratio(vs.get("avg_frame_rate")) if vs else 0.0
    if not sf and vs:
        sf = ratio(vs.get("r_frame_rate"))
    return float(sf or fps), astream(info) is not None


def _record_audio_track(rec, eff, project: Path, seq, fps: float, total: int):
    """记录混音（接过 splice.py 的 build_audio）：音乐 + 留同期声；音乐/声音没变时复用缓存音轨。
    返回 (音频 wav 路径或 None, offset秒)。"""
    music, offset, keep, sound_raw = _record_audio(eff.get("sound"), project)
    if music is None and not keep:
        return None, offset
    media_map = rec.get("media") or {}
    audio_clips = []
    recipe_clips = []
    if keep:
        for i, use in enumerate(seq):
            sid = use.get("shot")
            plate = use.get("plate") or {}
            mname = plate.get("media")
            m = media_map.get(mname) or {}
            f = m.get("file")
            if not f:
                raise CtvError(f"镜头「{sid}」的原件「{mname}」没有 file，混不了同期声。")
            src_path = Path(f).expanduser()
            if not src_path.is_absolute():
                src_path = project / src_path
            pin = int(plate.get("in", 0))
            uin, uout = int(use["in"]), int(use["out"])
            length = int(use["len"])
            hold = int(use.get("hold", 0) or 0)
            src_in = pin + uin
            src_out = pin + uout
            span = src_out - src_in
            speed = span / length
            src_fps, has_audio = _audio_source_info(src_path, fps)
            clip = {
                "index": i, "id": sid, "src": src_path,
                "in": src_in, "out": src_out, "frames": length + hold,
                "video_n": length, "hold": hold, "speed": speed,
                "src_fps": src_fps, "has_audio": has_audio,
            }
            audio_clips.append(clip)
            recipe_clips.append({
                "id": sid, "src": str(src_path), "src_sha256": m.get("sha256"),
                "in": src_in, "out": src_out, "frames": length + hold,
                "video_n": length, "hold": hold, "speed": round(speed, 9),
                "src_fps": round(src_fps, 9), "has_audio": has_audio,
            })
    recipe = {
        "fps": fps, "total_frames": total, "keep_clip_audio": keep,
        "music": str(music) if music is not None else None,
        "music_sha256": record_mod._sha256_path(music) if music is not None else None,
        "sound": sound_raw, "clips": recipe_clips,
    }
    key = hashlib.sha256(
        json.dumps(recipe, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    cache = project / "edit" / "audio" / f"{key}.wav"
    if cache.is_file() and cache.stat().st_size > 0:
        return cache, offset
    cache.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ctv-audio-") as td:
        plan = {
            "fps": fps, "total_frames": total,
            "audio": {"music": music, "keep_clip_audio": keep},
            "clips": audio_clips,
        }
        wav = ctv_splice.build_audio(plan, Path(td))
        tmp = cache.with_name(f".tmp-{os.getpid()}-{time.time_ns()}-{cache.name}")
        try:
            shutil.copyfile(wav, tmp)
            os.replace(tmp, cache)
        except BaseException:
            try:
                tmp.unlink()
            except OSError:
                pass
            raise
    return cache, offset


class _SourceChanged(CtvError):
    pass


class _CutSources:
    """本轮用到的文件和序列顺序。热命中和禁用缓存也必须在发布前复核。"""
    def __init__(self):
        self.files = {}
        self.sequences = {}

    @staticmethod
    def _stamp(path):
        st = path.stat()
        return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns

    def digest(self, path):
        stamp = self._stamp(path)
        if path not in self.files:
            self.files[path] = stamp, record_mod._sha256_file(path)
        if self.files[path][0] != stamp:
            raise _SourceChanged(str(path))
        return self.files[path][1]

    def check(self):
        try:
            for path, files in self.sequences.items():
                if seq_files(path) != files:
                    raise _SourceChanged(str(path))
            for path, (stamp, digest) in self.files.items():
                if record_mod._sha256_file(path) != digest or self._stamp(path) != stamp:
                    raise _SourceChanged(str(path))
        except (OSError, CtvError) as exc:
            raise _SourceChanged(str(path)) from exc


def _cut_fingerprint(render, decoder, sources):
    """没有 16 位中间文件，用实际合成参数及源字节的指纹替代合成哈希。
    共享图片序列只计本镜所取的帧，避免改一张字幕就作废全片。"""
    fps = render['fps']

    def media(path, start, end, length, seq_fps):
        kind = src_kind(path)
        if kind != 'seq':
            return [kind, path.suffix, sources.digest(path)]
        src = Source(path, fps, seq_fps=seq_fps, want_alpha=True)
        sources.sequences.setdefault(path, src.files)
        # 与渲染共用越界检查和时间映射（包括非项目帧率、变速）。
        src.frames_range(start, end, length)
        indices = [src._source_frame_index(i) for i in sample_indices(start, end, length)]
        return [kind, indices, [sources.digest(src.files[i]) for i in dict.fromkeys(indices)]]

    data = render.copy()
    data['source_path'] = media(render['source_path'], render['in_'], render['out'],
                                render['length'], render['seq_fps'])
    data['layers'] = [dict(l, path=media(l['path'], l['in'], l['out'], l['length'], l['seq_fps']))
                      for l in render['layers']]
    return ctv_stage.fingerprint_of({'cut': data, 'decoder': decoder})


def _direct_media(path):
    """仅缓存可确认自含的媒体。不能只看扩展名：清单也可以叫 .mp4。"""
    if src_kind(path) != 'video':
        return True  # PIL 图片，或由 seq_files 明确枚举的图片序列
    if path.suffix.lower() not in {'.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.ts'}:
        return False
    try:
        fmt = probe(path).get('format', {}).get('format_name')
    except (OSError, ValueError, CtvError):
        return False
    return fmt in {'mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi', 'mpegts'}


def _cut_inputs(shots, base, fps, W, H, proot, sources):
    import subprocess
    import PIL
    decoder = None
    if proot is not None:
        try:
            ffmpeg = subprocess.check_output([ctv_stage.FFMPEG, '-version'], timeout=10)
            decoder = [PIL.__version__, hashlib.sha256(ffmpeg).hexdigest()]
        except (OSError, subprocess.SubprocessError) as exc:
            print(f'跳过底片缓存：{exc}')
    stages = []
    for s in shots:
        sid, n = s.get('id'), s['frames']
        fit_mode = s.get('fit', 'cover')
        for layer in s.get('layers') or []:
            if layer.get('track'):
                sources.digest(base / Path(layer['track']).expanduser())
        layers = ctv_stage.build_legacy_layers(s.get('layers') or [], base, n, fit_mode, sid)
        pin = int(shot_in(s))
        span = max(1, int(round(n * float(s.get('speed', 1.0)))))
        render = dict(source_path=base / s['src'], fps=fps, width=W, height=H,
                      in_=pin, out=pin + span, length=n, hold=0, fit_mode=fit_mode,
                      push=s.get('push', [1.0, 1.0]), layers=layers, seq_fps=s.get('seq_fps'), label=str(sid))
        digest = _cut_fingerprint(render, decoder, sources)
        paths = [render['source_path'], *(layer['path'] for layer in layers)]
        eligible = decoder and all(_direct_media(p) for p in paths)
        stages.append(dict(frames=n, sha256=digest if eligible else None, render=render,
                           verify=lambda r=render, d=digest: _cut_fingerprint(r, decoder, sources) == d))
    return stages


def run_cut(a) -> int:
    t_wall = time.perf_counter()
    clock = Clock() if a.timing_out else None
    for attempt in range(3):
        try:
            return _run_cut_once(a, t_wall, clock)
        except _SourceChanged as exc:
            if attempt == 2:
                raise CtvError(f'源文件持续变化：{exc}。未发布，请等素材写完后再合成。') from exc
            print(f'合成期间源文件变化：{exc}。作废临时输出，重新取源合成。')


def _run_cut_once(a, t_wall, clock):
    started = time.perf_counter()
    sources = _CutSources()
    cut_path = Path(a.cut).resolve()
    try:
        sources.digest(cut_path)
        cut = json.loads(cut_path.read_text())
    except (OSError, json.JSONDecodeError) as e:
        raise CtvError(f"读不了剪辑表 {a.cut}：{e}。格式见 {HERE / 'cut.schema.md'}")
    base = cut_path.parent
    errs = validate(cut, base)
    if errs:
        raise CtvError("剪辑表有问题，改完再跑：\n  - " + "\n  - ".join(errs))

    fps = float(cut.get("fps", 24))
    W, H = cut.get("size", [1920, 1080])
    if (cut.get('print') or {}).get('lut'):
        sources.digest(base / cut['print']['lut'])
    look = ctv_print.Look.from_dict(cut.get("print", {}), base)
    lens = Lens(cut.get("lens"), W, H)
    shots = cut["shots"]
    total = sum(s["frames"] for s in shots)
    au = cut.get("audio") or {}
    audio = (base / au["src"]) if au.get("src") else None
    if audio:
        sources.digest(audio)
    out = Path(a.out)
    project = base.parent if base.name == 'cuts' else base
    proot = None if a.no_print_cache else _print_root(project, cut=True)
    seq = [dict(s, shot=s.get('id')) for s in shots]
    stages = _cut_inputs(shots, base, fps, W, H, proot, sources)
    if clock is not None:
        clock.add('cut.prepare', time.perf_counter() - started)
    print(f"合成 {len(shots)} 镜 {total} 帧（{total / fps:.2f}s）{W}x{H} {fps:g}fps → {out}；底片：{look.describe()}"
          + (f"；lens vignette={lens.v} ca={lens.ca}" if lens.on else ""))

    tl = Path(a.timeline) if a.timeline else out.parent / "timeline.json"
    with _outputs(out) as (movie, stage_output):
        # 坏缓存可能已送出一部分帧，作废临时片；重试一次完全不读缓存。
        for skip in (set(), {'*'}):
            try:
                _, mids, _, _, rows = _encode(a, {}, seq, {'shots': stages}, lens, look, movie,
                                             W, H, fps, total, audio, float(au.get('offset', 0)), clock, proot, skip)
                break
            except _Corrupt as exc:
                if skip:
                    raise
                print(f'底片缓存读回校验不过：{exc}，作废输出，从头重拼。')
        for row, s in zip(rows, shots):
            row['caption'] = s['caption'].strip() if isinstance(s.get('caption'), str) else ''
        data = dict(fps=fps, size=[W, H], frames=total, duration=round(total / fps, 4),
                    output=str(out), cut=str(cut_path), print=cut.get('print', {}), shots=rows)
        stage_output(tl).write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n')
        reused = sum(st['hit'] for st in stages)
        _sheet_and_timing(a, stage_output, mids, clock, t_wall, total, len(seq), len(seq) - reused, reused, sources)
    print(f"完成：{out}（{total} 帧，用时 {time.perf_counter() - t_wall:.1f}s）；timeline：{tl}")
    return 0


def _stitch_all(a, rec, seq, stage_res, lens, look, enc, W, H, fps, clock, proot, skip_print, used_print, budget):
    """按生效顺序逐镜拼接；返回 (总帧数, 接触表中间帧, final 行, 哈希, timeline 行)。
    底片缓存命中的镜头直接读回过完底片的帧（边读边核 final），没命中的照常过底片并另存一份。"""
    k, mids = 0, []
    final_rows, hashes_out, rows = [], {}, []
    use_cache = proot is not None
    read_cache = use_cache and '*' not in skip_print

    def bypass_of(use):
        plate = use.get("plate") or {}
        mdef = (rec.get("media") or {}).get(plate.get("media")) or {}
        made = mdef.get("made") if isinstance(mdef.get("made"), dict) else {}
        return made.get("by") == "film"

    need = 0   # 这次真要过底片的帧数（缓存命中的、film 原件不算），决定几个线程一起过
    for use, st in zip(seq, stage_res["shots"]):
        if bypass_of(use):
            continue
        n = int(st["frames"])
        if read_cache and st['sha256']:
            pkey, _ = _print_key(st, use["shot"], False, look, lens, W, H)
            if pkey not in skip_print and _print_lookup(proot, pkey, n, W, H) is not None:
                continue
        need += n
    jobs = _print_jobs(need)
    if clock is not None:
        clock.add("stitch.print_frames_needed", 0.0, need)
        clock.add(f"stitch.print_jobs_{jobs}", 0.0)
    for use, st in zip(seq, stage_res["shots"]):
        sid = use["shot"]
        n = int(st["frames"])
        start = k
        plate = use.get("plate") or {}
        mdef = (rec.get("media") or {}).get(plate.get("media")) or {}
        made = mdef.get("made") if isinstance(mdef.get("made"), dict) else {}
        bypass = made.get("by") == "film"
        hit = writer = None
        if use_cache and st['sha256']:
            pkey, pinputs = _print_key(st, sid, bypass, look, lens, W, H)
            used_print.add(pkey)
            if read_cache and pkey not in skip_print:
                hit = _print_lookup(proot, pkey, n, W, H)
            if hit is None and budget.allow(proot, n):
                writer = _PrintCacheWriter(proot, pkey, pinputs, W, H, fps, n, sid, budget, verify=st.get('verify'))
        st['hit'] = hit is not None
        if hit is not None:
            k, final_hash = _stitch_cached(
                use, st, hit, enc, W, H, fps, k,
                sheet_mids=mids if a.sheet else None, sheet_label=sid, clock=clock,
            )
        else:
            try:
                k, final_hash = _stitch_frames(
                    use, st, lens, look, enc, W, H, fps, k,
                    sheet_mids=mids if a.sheet else None, sheet_label=sid,
                    bypass_look=bypass, clock=clock, cache=writer, jobs=jobs,
                )
            except BaseException:
                if writer is not None:
                    writer.abort()
                raise
        final_rows.append({"shot": sid, "final": final_hash, "frames": n})
        hashes_out[sid] = {"sha256": st["sha256"], "final": final_hash}
        rows.append(dict(id=sid, kind=use.get("kind"), form=use.get("form"),
                         motion=use.get("motion"), src=mdef.get("file") or use.get("src"),
                         start=start, end=k, frames=n,
                         start_s=round(start / fps, 4), end_s=round(k / fps, 4)))
        print(f"  {sid:<8} 帧 {start:>5}–{k - 1:<5} {start / fps:7.3f}s–{k / fps:7.3f}s  "
              f"final {final_hash[:12]}" + ("  底片缓存" if hit is not None else ""))
    return k, mids, final_rows, hashes_out, rows


def run_record(a, input_path) -> int:
    """新路：读记录的生效结果，单镜合成落盘 → 拼接。
    复用的产物在拼接读回时顺手校验；核出坏的，作废这次输出、重建那一样、从头再拼（最多 3 回）。"""
    t_wall = time.perf_counter()
    clock = Clock() if getattr(a, "timing_out", None) else None
    rebuild: set = set()
    skip_print: set = set()
    for attempt in range(1, 4):
        try:
            return _run_record_once(a, input_path, clock, t_wall, rebuild, skip_print)
        except _Corrupt as exc:
            what = "单镜产物" if exc.kind == "stage" else "底片缓存"
            print(f"复用的{what}读回校验不过：{exc}。这次的输出作废，重建这一镜后从头再拼（第 {attempt} 回）。")
            (rebuild if exc.kind == "stage" else skip_print).add(exc.key)
            if isinstance(exc, _CacheReadError):
                skip_print.add('*')
    bad = sorted(k[:12] for k in rebuild | skip_print if k != '*')
    raise CtvError("复用的产物反复校验不过（重建后仍不对），停下，不拼接、不出片：" + "、".join(bad))


def _run_record_once(a, input_path, clock, t_wall, rebuild, skip_print) -> int:
    with _outputs(a.out) as (movie, stage_output):
        message = _render_record(a, input_path, clock, t_wall, rebuild, skip_print, movie, stage_output)
    print(message)
    return 0


def _backup_sidecar(path, backup):
    try:
        original = path.lstat()
    except FileNotFoundError:
        return None
    try:
        os.link(path, backup, follow_symlinks=False)
        return backup
    except OSError as exc:
        if exc.errno not in (errno.EOPNOTSUPP, errno.ENOTSUP, errno.EPERM, errno.EXDEV, errno.ENOSYS):
            raise
        if not stat.S_ISREG(original.st_mode):
            raise  # 不跟随软链，也不打开设备或管道

    # ExFAT 等不支持硬链接的卷：独占创建同目录副本，权限不宽于原件及 umask。
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as src:
        if not os.path.samestat(original, os.fstat(fd)):
            raise CtvError(f'备份期间旁路文件被替换：{path}')
        dest = os.open(backup, os.O_RDWR | os.O_CREAT | os.O_EXCL, original.st_mode & 0o666)
        try:
            with os.fdopen(dest, 'w+b') as dst:
                shutil.copyfileobj(src, dst)
                # 副本可能成为回滚时唯一的旧版。发布前按块核对，不重开路径。
                dst.seek(0)
                src.seek(0)
                while chunk := src.read(256 * 1024):
                    if dst.read(len(chunk)) != chunk:
                        raise CtvError(f'旁路备份内容不一致：{path}')
                if dst.read(1) or src.tell() != original.st_size or not os.path.samestat(original, path.lstat()):
                    raise CtvError(f'备份期间旁路文件已变化：{path}')
        except BaseException:
            backup.unlink(missing_ok=True)
            raise
    return backup


@contextlib.contextmanager
def _outputs(out):
    # 每回各写自己的临时文件。旁路也全部准备好后逐个原子发布，正式片最后换。
    with contextlib.ExitStack() as cleanup:
        pending = []

        def stage_output(path):
            path = Path(path)
            path.parent.mkdir(parents=True, exist_ok=True)
            fd, name = tempfile.mkstemp(dir=path.parent, prefix='.assemble-', suffix=path.suffix)
            tmp = Path(name)
            cleanup.callback(tmp.unlink, missing_ok=True)
            # mkstemp 建的是 0600；发布出去的片和旁路文件照原来直接写的权限（跟 umask 走）。
            umask = os.umask(0)
            os.umask(umask)
            os.fchmod(fd, 0o666 & ~umask)
            os.close(fd)
            pending.append((tmp, path))
            return tmp

        movie = stage_output(out)
        yield movie, stage_output
        # 仅串行化最后的发布。旧旁路先在同目录留备份，成片或任一旁路
        # 替换失败时逆序恢复；从未存在的旁路则撤回。恢复失败也不能删掉备份。
        with _directory_lock(movie.parent.resolve()):
            previous = []
            replaced = 0
            try:
                # 先备齐，慢盘上复制接触表时被终止也不会留下新时间线配旧片。
                for tmp, path in pending[1:]:
                    backup = _backup_sidecar(path, tmp.with_name(tmp.name + '.previous'))
                    previous.append((path, backup))
                for tmp, path in pending[1:]:
                    os.replace(tmp, path)
                    replaced += 1
                os.replace(movie, out)
            except BaseException:
                for path, backup in reversed(previous[:replaced]):
                    try:
                        if backup is None:
                            path.unlink(missing_ok=True)
                        else:
                            os.replace(backup, path)
                    except OSError as exc:
                        print(f'旁路恢复失败：{path}，旧版备份：{backup}：{exc}')
                raise
            else:
                replaced = 0  # 发布成功，所有备份都可以清理。
            finally:
                # 失败时只清未发布的；已发布的由回滚消耗或保留给用户恢复。
                for _, backup in previous[replaced:]:
                    if backup is not None:
                        with contextlib.suppress(OSError):
                            backup.unlink()


def _render_record(a, input_path, clock, t_wall, rebuild, skip_print, movie, stage_output):
    project, rec = ctv_stage.load_record_input(input_path)
    eff = record_mod.effective(rec)
    if eff["problems"]:
        raise CtvError("记录不能合成：\n  - " + "\n  - ".join(eff["problems"]))
    seq = eff["sequence"]
    if not seq:
        raise CtvError("记录里 sequence 是空的，没有镜头可合成。")
    fps, W, H = ctv_stage.resolve_format(rec)
    if W % 2 or H % 2:
        raise CtvError(f"画幅 {W}x{H} 宽高要是偶数（编码要求）")
    look_cfg = eff.get("look") or {}
    print_cfg = look_cfg.get("print") or {}
    lens_cfg = look_cfg.get("lens")
    look = ctv_print.Look.from_dict(print_cfg, project)
    lens = Lens(lens_cfg, W, H)
    total = sum(int(u["len"]) + int(u.get("hold", 0) or 0) for u in seq)
    out = Path(a.out)
    t_audio = time.perf_counter()
    audio, audio_offset = _record_audio_track(rec, eff, project, seq, fps, total)
    if clock is not None:
        clock.add("audio", time.perf_counter() - t_audio)
    label = rec.get("version", {}).get("label") if isinstance(rec.get("version"), dict) else None
    print(f"合成 {len(seq)} 镜 {total} 帧（{total / fps:.2f}s）{W}x{H} {fps:g}fps → {out}；底片：{look.describe()}"
          + (f"；lens vignette={lens.v} ca={lens.ca}" if lens.on else "")
          + (f"；记录版本：{label}" if label else ""))

    t0 = time.time()
    stage_res = ctv_stage.build_stages(rec, project, clock=clock, defer_verify=True, rebuild=rebuild)
    print(f"单镜合成：新合 {stage_res['synthesized']} 镜，复用 {stage_res['reused']} 镜")
    for st in stage_res["shots"]:
        who = "复用" if st["reused"] else "新合"
        print(f"  {st['shot']:<8} {who} 指纹 {st['fingerprint'][:12]} 合成哈希 {st['sha256'][:12]}（{st['frames']} 帧）")

    proot = None if getattr(a, 'no_print_cache', False) else _print_root(project)
    _, mids, final_rows, hashes_out, _ = _encode(a, rec, seq, stage_res, lens, look, movie, W, H, fps,
                                                total, audio, audio_offset, clock, proot, skip_print)

    # timeline.json 由记录生成（与 record.py timeline 同一份数据）
    tl = Path(a.timeline) if a.timeline else out.parent / "timeline.json"
    tl_data = record_mod.timeline_data(rec)
    stage_output(tl).write_text(json.dumps(tl_data, ensure_ascii=False, indent=1) + "\n")
    # 拼接产物旁的 final.json（每镜过完底片、交给编码器的帧哈希）
    final_path = out.parent / "final.json"
    stage_output(final_path).write_text(json.dumps({
        "fps": fps, "size": [W, H], "frames": total, "cut": final_rows,
    }, ensure_ascii=False, indent=1) + "\n")
    # 给 record.py check/seal 的 --hashes 文件：每镜 {sha256, final}
    hp = Path(a.hashes_out) if a.hashes_out else out.parent / "hashes.json"
    stage_output(hp).write_text(json.dumps(hashes_out, ensure_ascii=False, indent=2) + "\n")
    _sheet_and_timing(a, stage_output, mids, clock, t_wall, total, len(seq),
                      stage_res['synthesized'], stage_res['reused'])
    return (f"完成：{out}（{total} 帧，用时 {time.time() - t0:.1f}s）；timeline：{tl}；"
            f"hashes：{hp}；final：{final_path}")


def _encode(a, rec, seq, stage_res, lens, look, movie, W, H, fps, total, audio, audio_offset, clock, proot, skip_print):
    budget = _PrintBudget(movie, W, H, total)
    used_print: set = set()
    enc = Encoder(movie, W, H, fps, total, audio=audio, audio_offset=audio_offset)
    try:
        result = _stitch_all(a, rec, seq, stage_res, lens, look, enc, W, H, fps,
                             clock, proot, skip_print, used_print, budget)
        t_close = time.perf_counter()
        enc.close()
    except BaseException as exc:
        enc.abort()
        # 编码器可能直接报 errno，也可能由 ffmpeg 在 stderr 返回 ENOSPC。
        if proot is not None and (getattr(exc, 'errno', None) == errno.ENOSPC or
                                  (isinstance(exc, CtvError) and 'no space left on device' in str(exc).lower())):
            print('编码空间不足，尝试释放本轮写入的底片缓存，禁用缓存重试一次。')
            budget.release()
            return _encode(a, rec, seq, stage_res, lens, look, movie, W, H, fps, total, audio,
                           audio_offset, clock, None, skip_print)
        raise
    if clock is not None:
        clock.add("encode.close_wait", time.perf_counter() - t_close)
    if proot is not None and proot.exists():
        try:
            with _directory_lock(proot):
                _prune_print_cache(proot, used_print)
        except Exception as exc:
            print(f"警告：底片缓存清理未完成，不影响成片：{exc}")
    return result


def _sheet_and_timing(a, stage_output, mids, clock, t_wall, total, shots, synthesized, reused, sources=None):
    if a.sheet:
        ctv_sheet.save_grid([ctv_sheet.label_tile(t, lab) for t, lab in mids], stage_output(a.sheet), cols=4)
        print(f"接触表：{a.sheet}")
    if sources is not None:
        start = time.perf_counter()
        sources.check()
        if clock is not None:
            clock.add('cut.verify', time.perf_counter() - start)
    if clock is not None:
        wall = time.perf_counter() - t_wall
        print(f"计时（墙钟 {wall:.1f}s）：")
        for line in clock.lines():
            print(line)
        tp = Path(a.timing_out)
        import resource
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        rss_mb = rss / 1048576 if sys.platform == "darwin" else rss / 1024   # macOS 字节，Linux KiB
        print(f"  峰值内存（本进程）{rss_mb:.0f} MB")
        stage_output(tp).write_text(json.dumps({
            "wall": round(wall, 3), "peak_rss_mb": round(rss_mb, 1), "frames": total, "shots": shots,
            "synthesized": synthesized, "reused": reused,
            "steps": clock.as_dict(),
        }, ensure_ascii=False, indent=1) + "\n")


def _is_record_input(path) -> bool:
    p = Path(path).expanduser()
    if p.is_dir():
        return True
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return isinstance(data, dict) and "record" in data and isinstance(data.get("shots"), dict)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="按记录（或旧剪辑表）合成 + 统一底片 + 接音轨。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("cut", nargs="?", help="记录 record.json / 项目目录 / 旧剪辑表 cut.json")
    ap.add_argument("--record", default=None, help="显式指定记录 / 项目目录（与位置参数二选一）")
    ap.add_argument("-o", "--out", required=True, help="成片 .mov / .mp4")
    ap.add_argument("--sheet", help="顺手出一张每镜中间帧的接触表 jpg")
    ap.add_argument("--timeline", help="timeline.json 写到哪（默认与成片同目录）")
    ap.add_argument("--hashes-out", dest="hashes_out", default=None,
                    help="记录路：写 {镜头: {sha256, final}} 哈希文件（默认成片同目录 hashes.json）")
    ap.add_argument("--no-print-cache", dest="no_print_cache", action="store_true",
                    help="不读不写底片缓存（记录 edit/print/，剪辑表 edit/print/cuts/），每镜都重过底片")
    ap.add_argument("--timing-out", dest="timing_out", default=None,
                    help="分段计时写成 JSON（读素材/校验/拼接/底片/编码各几秒），同时打印")
    a = ap.parse_args(argv)
    if a.record and a.cut:
        ap.error("位置参数和 --record 只给一个")
    inp = a.record or a.cut
    if not inp:
        ap.error("要给记录/项目目录或 cut.json")
    if a.record or _is_record_input(inp):
        return run_record(a, inp)
    return run_cut(a)


if __name__ == "__main__":
    run_main(main)
