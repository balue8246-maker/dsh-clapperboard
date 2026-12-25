#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["onnxruntime", "numpy", "pillow"]
# ///
"""depth.py — 从一张画面估深度，输出 16 位深度 PNG（白模/重投影用）。

用法：
  depth.py --image <图> --out <16 位深度 PNG> [--meta <json>] [--progress-dir <片子的项目目录>]

--progress-dir：给了，就在「真的要下载模型」的前后往 <目录>/.cb-progress.json 各写一句白话给板子看
  （progress.py；下载前、下好、没下成各一句）。模型已经在缓存里就一句不写；不给这个参数就不写。

模型：Depth Anything V2 Small（Apache-2.0，允许商用）。
  运行时：onnxruntime CPU，权重用社区官方 ONNX 转换
  onnx-community/depth-anything-v2-small-ONNX（由 depth-anything/Depth-Anything-V2-Small 转换，
  同为 Apache-2.0，固定到 commit c3b67641fd837b2368757101311e5d21e511441e）。
  第一次用自动下载到 ~/.cache/clapperboard/depth-anything-v2-small-onnx/，打印下载了什么、多大。
  下载源：先试 huggingface.co，连不上自动换 hf-mirror.com 镜像；环境变量 HF_ENDPOINT 可手动指定，
  指定后排在最前。每个文件都按固定大小和 sha256 校验，校验不过不会被收下。

深度图约定（固定，不随图变；recam.py 和页面按同一约定解）：
  - 近处亮、远处暗：65535 = 最近，0 = 最远。
  - 模型原始输出 d 是相对逆深度（越大越近）。先截掉负值：d = max(d, 0)。
  - 归一化到 0..1：v = d / (d + 1.0)（单调、有界，不会因近处深度大而截顶）。
  - 16 位值：q = round(v * 65535)，用 uint16 灰度 PNG 存。
  - 反解：v = q / 65535；d = v / (1 - v)（v 取到 65534/65535 封顶）。

meta 里有：图片宽高、模型输入尺寸、模型名/版本/许可证/权重哈希、运行时版本、各阶段耗时、
缩放方式、pixel 统计和上面的深度约定。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import progress  # noqa: E402

MODEL_REPO = "onnx-community/depth-anything-v2-small-ONNX"
MODEL_REVISION = "c3b67641fd837b2368757101311e5d21e511441e"
MODEL_BASE_REPO = "depth-anything/Depth-Anything-V2-Small"
MODEL_NAME = "Depth Anything V2 Small"
MODEL_LICENSE = "apache-2.0"
DEFAULT_HF_ENDPOINT = "https://huggingface.co"
# 国内可用的 Hugging Face 镜像：官方连不上时自动换它再试。
MIRROR_ENDPOINTS = ("https://hf-mirror.com",)
HF_ENDPOINT_ENV = "HF_ENDPOINT"
CACHE_DIR = Path.home() / ".cache" / "clapperboard" / "depth-anything-v2-small-onnx"

# 固定文件清单（大小 + sha256，下载后校验完整性）
MODEL_FILES = [
    {
        "name": "model.onnx",
        "remote": "onnx/model.onnx",
        "size": 127382,
        "sha256": "345f249eda90f33e0548890f2fe1e89662c1dbb5a8b7c10a50492558f65e85a3",
    },
    {
        "name": "model.onnx_data",
        "remote": "onnx/model.onnx_data",
        "size": 98798080,
        "sha256": "c4fba31e921953367d8c5348b92296b2bf41f9cef9745ffaca01e2b1653e6d08",
    },
]

# 与 transformers DPTImageProcessor（模型仓库 preprocessor_config.json）对齐
RESIZE_SHORT = 518
SIZE_MULTIPLE = 14
IMAGE_MEAN = (0.485, 0.456, 0.406)
IMAGE_STD = (0.229, 0.224, 0.225)

# 深度图约定
DEPTH_K = 1.0
DEPTH_BIT = 16
DEPTH_MAX = 65535
NEAR_BRIGHT = True

# 第一次用要下载模型时写给板子的白话（progress.py → <片子目录>/.cb-progress.json）。
# 给没做过视频的人看：不带模型名、文件名、网址、英文缩写；每句不超过 40 字。
SAY_DOWNLOADED = "工具下载好了，在算这一镜的远近"
SAY_DOWNLOAD_FAILED = "工具没下载成，检查网络后再点一次"
# 下载这一步最多还会不出声地等多少秒：和后台给 depth.py 的时限（host/python.js，600 秒）一致。
DOWNLOAD_WAIT_S = 600


class DepthError(Exception):
    """给人看的错误。"""


def say_downloading() -> str:
    """下载前那一句。大小按文件清单算，往上凑到整十兆（94.3 MB → 约 100 兆）。"""
    total = sum(item["size"] for item in MODEL_FILES)
    tens = max(1, math.ceil(total / 1024 / 1024 / 10)) * 10
    return f"第一次换角度，要先下载一个工具（约 {tens} 兆），只下这一次"


def _human_bytes(n: int) -> str:
    if n >= 1024 * 1024:
        return f"{n / 1024 / 1024:.1f} MB"
    if n >= 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n} B"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download_endpoints() -> list[str]:
    """按顺序给出下载源：手动 HF_ENDPOINT 最优先，其次官方 huggingface.co，再是镜像。

    没设 HF_ENDPOINT 时是 [https://huggingface.co, https://hf-mirror.com]；
    设了就把手动指定的地址排在最前（其余仍作后备，去重）。
    """
    manual = (os.environ.get(HF_ENDPOINT_ENV) or "").strip().rstrip("/")
    out: list[str] = []
    for endpoint in ([manual] if manual else []) + [DEFAULT_HF_ENDPOINT, *MIRROR_ENDPOINTS]:
        endpoint = endpoint.strip().rstrip("/")
        if endpoint and endpoint not in out:
            out.append(endpoint)
    return out


def _weight_url(endpoint: str, spec: dict) -> str:
    return f"{endpoint}/{MODEL_REPO}/resolve/{MODEL_REVISION}/{spec['remote']}"


def _short_error(error: BaseException) -> str:
    text = " ".join(str(error).split())
    return text[:200] if text else type(error).__name__


def _download_to(url: str, tmp: Path, timeout: float = 60.0) -> tuple[int, str]:
    """把 url 流式写到 tmp，返回 (字节数, sha256)。网络错误照常抛出，由调用方换下一个源。"""
    req = urllib.request.Request(url, headers={"User-Agent": "clapperboard-depth/1"})
    got = 0
    h = hashlib.sha256()
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as f:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            f.write(chunk)
            h.update(chunk)
            got += len(chunk)
    return got, h.hexdigest()


def _download_failed_message(spec: dict, failures: list[tuple[str, str]], cache_dir: Path) -> str:
    """所有下载源都没成时给外行看的一段话：哪一步、下什么、多大、能怎么办。"""
    total = sum(item["size"] for item in MODEL_FILES)
    lines = [
        f"“换个角度”第一次用要联网下载深度模型 {MODEL_NAME}（{len(MODEL_FILES)} 个文件，共约 {_human_bytes(total)}），这次没下成功。",
        f"卡在下载 {spec['name']}（{_human_bytes(spec['size'])}）这一步；模型只下这一次，会存在 {cache_dir}"
        "（默认 ~/.cache/clapperboard/depth-anything-v2-small-onnx/）。",
        "试过的下载地址：",
    ]
    for endpoint, reason in failures:
        lines.append(f"  - {endpoint}：{reason}")
    lines.append(
        "可以这样办：检查网络（或代理）后重试；"
        f"如果这些地址都访问不了，设环境变量 {HF_ENDPOINT_ENV} 指向你能用的 Hugging Face 镜像"
        f"（例如 {MIRROR_ENDPOINTS[0]}）再试。"
    )
    return "\n".join(lines)


def ensure_weights(cache_dir: Path = CACHE_DIR, quiet: bool = False, *,
                   endpoints: list[str] | None = None, download=None,
                   progress_dir: str | Path | None = None) -> list[dict]:
    """确保模型文件在 cache_dir；缺的下载，校验大小和 sha256。返回文件清单。

    按 download_endpoints() 的顺序逐个源试：官方连不上就自动换 hf-mirror.com 镜像，
    HF_ENDPOINT 手动指定的地址排在最前。每个源下载后都校验大小和 sha256，不对就不收、换下一个源。
    `endpoints` / `download` 只给测试注入用。

    `progress_dir`：片子的项目目录。给了，真要下载时在前后各写一句白话给板子（下载前一句、全部下好一句、
    没下成一句）；文件都在缓存里就不写。不给就不写。写不成不影响下载（progress.note 不抛错）。
    """
    def tell(say: str, wait: float | None = None) -> None:
        if progress_dir:
            progress.note(progress_dir, say, wait=wait)

    cache_dir.mkdir(parents=True, exist_ok=True)
    if endpoints is None:
        endpoints = download_endpoints()
    endpoints = [str(e).rstrip("/") for e in endpoints if str(e).strip()]
    if not endpoints:
        endpoints = [DEFAULT_HF_ENDPOINT]
    download = download or _download_to
    out = []
    downloading = False
    for spec in MODEL_FILES:
        dst = cache_dir / spec["name"]
        ok = dst.exists() and dst.stat().st_size == spec["size"] and _sha256(dst) == spec["sha256"]
        if ok:
            if not quiet:
                print(f"权重已缓存：{dst}（{_human_bytes(spec['size'])}）")
            source = _weight_url(endpoints[0], spec)
        else:
            if dst.exists():
                dst.unlink()
            if not downloading:
                downloading = True
                tell(say_downloading(), wait=DOWNLOAD_WAIT_S)
            tmp = dst.with_name(dst.name + ".part")
            failures: list[tuple[str, str]] = []
            source = ""
            for endpoint in endpoints:
                url = _weight_url(endpoint, spec)
                if not quiet:
                    print(f"下载权重：{url}")
                try:
                    got, digest = download(url, tmp)
                except Exception as e:  # noqa: BLE001
                    tmp.unlink(missing_ok=True)
                    reason = f"连不上或下载中断（{_short_error(e)}）"
                    failures.append((endpoint, reason))
                    if not quiet:
                        print(f"  {endpoint} {reason}，换下一个地址再试…")
                    continue
                if got == spec["size"] and digest == spec["sha256"]:
                    tmp.replace(dst)
                    source = url
                    if not quiet:
                        print(f"下载完成：{dst}（{_human_bytes(got)}，sha256 {spec['sha256'][:12]}…）")
                    break
                tmp.unlink(missing_ok=True)
                if got != spec["size"]:
                    reason = (f"下载到的文件大小不对：{got} 字节（应为 {spec['size']}）；"
                              f"sha256 {digest[:16]}…（应为 {spec['sha256'][:16]}…）")
                else:
                    reason = (f"下载到的文件校验不通过：sha256 {digest[:16]}…"
                              f"（应为 {spec['sha256'][:16]}…）")
                failures.append((endpoint, reason))
                if not quiet:
                    print(f"  {endpoint} {reason}，换下一个地址再试…")
            if not source:
                tell(SAY_DOWNLOAD_FAILED)
                raise DepthError(_download_failed_message(spec, failures, cache_dir))
        out.append(
            {
                "name": spec["name"],
                "path": str(dst),
                "bytes": spec["size"],
                "sha256": spec["sha256"],
                "source": source,
            }
        )
    if downloading:
        tell(SAY_DOWNLOADED)
    if not quiet:
        total = sum(x["bytes"] for x in out)
        print(f"权重共 {_human_bytes(total)}，目录：{cache_dir}")
    return out


def model_input_size(w: int, h: int, short: int = RESIZE_SHORT, multiple: int = SIZE_MULTIPLE) -> tuple[int, int]:
    """对齐 transformers DPTImageProcessor：按短边缩到 short，长边按比例取整到 multiple。返回 (宽, 高)。"""
    scale_h = short / h
    scale_w = short / w
    if abs(1 - scale_w) < abs(1 - scale_h):
        scale_h = scale_w
    else:
        scale_w = scale_h
    nh = max(multiple, int(round(h * scale_h / multiple)) * multiple)
    nw = max(multiple, int(round(w * scale_w / multiple)) * multiple)
    return nw, nh


def encode_depth(raw: np.ndarray, k: float = DEPTH_K) -> np.ndarray:
    """原始相对逆深度（越大越近）→ 16 位 PNG 值（近处亮）。"""
    d = np.maximum(np.asarray(raw, dtype=np.float32), 0.0)
    v = d / (d + float(k))
    q = np.clip(np.rint(v * DEPTH_MAX), 0, DEPTH_MAX).astype(np.uint16)
    return q


def decode_depth(q: np.ndarray, k: float = DEPTH_K) -> np.ndarray:
    """16 位 PNG 值 → 原始相对逆深度（越大越近）。"""
    qf = np.asarray(q, dtype=np.float32)
    v = qf / float(DEPTH_MAX)
    v = np.minimum(v, (DEPTH_MAX - 1) / DEPTH_MAX)
    return (float(k) * v / (1.0 - v)).astype(np.float32)


def infer_depth(image_path: str | Path, cache_dir: Path = CACHE_DIR, quiet: bool = False,
                progress_dir: str | Path | None = None) -> tuple[np.ndarray, dict]:
    """跑 Depth Anything V2 Small ONNX，返回 (float32 原始相对逆深度 HxW, meta 片段)。"""
    import onnxruntime as ort
    from PIL import Image

    p = Path(image_path)
    if not p.is_file():
        raise DepthError(f"找不到图片：{p}")
    try:
        img = Image.open(p).convert("RGB")
    except Exception as e:  # noqa: BLE001
        raise DepthError(f"读不了图片 {p}：{e}") from e
    w, h = img.size

    t_start = time.time()
    files = ensure_weights(cache_dir, quiet=quiet, progress_dir=progress_dir)
    model_path = cache_dir / "model.onnx"
    t_load0 = time.time()
    try:
        so = ort.SessionOptions()
        so.log_severity_level = 3
        sess = ort.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])
    except Exception as e:  # noqa: BLE001
        raise DepthError(f"加载 ONNX 模型失败（{model_path}）：{e}") from e
    t_load = time.time() - t_load0

    t_pre0 = time.time()
    nw, nh = model_input_size(w, h)
    resized = img.resize((nw, nh), Image.Resampling.BICUBIC)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    mean = np.asarray(IMAGE_MEAN, dtype=np.float32)
    std = np.asarray(IMAGE_STD, dtype=np.float32)
    x = ((arr - mean) / std).transpose(2, 0, 1)[None].astype(np.float32)
    t_pre = time.time() - t_pre0

    t_infer0 = time.time()
    in_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name
    try:
        out = sess.run([out_name], {in_name: x})[0]
    except Exception as e:  # noqa: BLE001
        raise DepthError(f"ONNX 推理失败：{e}") from e
    t_infer = time.time() - t_infer0

    t_post0 = time.time()
    pred = np.asarray(out, dtype=np.float32)
    if pred.ndim == 4:
        pred = pred[0, 0]
    elif pred.ndim == 3:
        pred = pred[0]
    if pred.shape != (nh, nw):
        pred = np.asarray(
            Image.fromarray(pred, mode="F").resize((nw, nh), Image.Resampling.BICUBIC), dtype=np.float32
        )
    raw = np.asarray(
        Image.fromarray(pred.astype(np.float32), mode="F").resize((w, h), Image.Resampling.BICUBIC),
        dtype=np.float32,
    )
    t_post = time.time() - t_post0

    meta = {
        "model": MODEL_NAME,
        "model_repo": MODEL_REPO,
        "model_revision": MODEL_REVISION,
        "model_base_repo": MODEL_BASE_REPO,
        "license": MODEL_LICENSE,
        "runtime": "onnxruntime",
        "onnxruntime_version": ort.__version__,
        "provider": "CPUExecutionProvider",
        "weight_files": files,
        "weight_bytes": sum(f["bytes"] for f in files),
        "width": int(w),
        "height": int(h),
        "input_size": [int(nw), int(nh)],
        "resize": "PIL bicubic; short side 518, multiple of 14, keep aspect ratio",
        "normalize": {"mean": list(IMAGE_MEAN), "std": list(IMAGE_STD), "rescale": 1 / 255.0},
        "seconds": {
            "load": round(t_load, 4),
            "preprocess": round(t_pre, 4),
            "infer": round(t_infer, 4),
            "postprocess": round(t_post, 4),
            "total": round(time.time() - t_start, 4),
        },
        "raw_stats": {
            "min": round(float(raw.min()), 6),
            "max": round(float(raw.max()), 6),
            "median": round(float(np.median(raw)), 6),
        },
    }
    return raw, meta


def depth_convention(k: float = DEPTH_K) -> dict:
    return {
        "near_bright": NEAR_BRIGHT,
        "bit_depth": DEPTH_BIT,
        "type": "relative_inverse_depth",
        "k": float(k),
        "normalization": "v = d / (d + k); q = round(v * 65535), d = max(raw, 0)",
        "decode": "v = q / 65535; d = k * v / (1 - v)",
        "value_range": "0 = farthest/darkest, 65535 = nearest/brightest",
        "note": "固定每张图不变的单调归一化；不是每图 min-max 拉伸。",
    }


def _arg_path(s: str) -> Path:
    return Path(s).expanduser().resolve()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Depth Anything V2 Small（ONNX，CPU）单帧深度 → 16 位 PNG（近处亮）。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument("--image", required=True, help="输入图片路径")
    ap.add_argument("--out", required=True, help="输出 16 位灰度 PNG")
    ap.add_argument("--meta", help="可选：写一份 meta JSON（尺寸、耗时、模型名/版本、深度约定）")
    ap.add_argument("--cache-dir", default=str(CACHE_DIR), help=f"权重缓存目录（默认 {CACHE_DIR}）")
    ap.add_argument("--progress-dir", help="可选：片子的项目目录。给了，第一次要下载模型时在下载前后各写一句白话"
                                           "到 <目录>/.cb-progress.json 给板子看；不给不写")
    a = ap.parse_args(argv)
    try:
        t0 = time.time()
        image_path = _arg_path(a.image)
        out_path = _arg_path(a.out)
        if out_path.suffix.lower() != ".png":
            raise DepthError(f"--out 需要 .png（16 位灰度 PNG），拿到 {out_path.suffix!r}")
        if out_path.is_dir():
            raise DepthError(f"--out 指向目录：{out_path}")
        meta_path = _arg_path(a.meta) if a.meta else None
        if meta_path is not None and meta_path.is_dir():
            raise DepthError(f"--meta 指向目录：{meta_path}")
        progress_dir = _arg_path(a.progress_dir) if a.progress_dir else None

        raw, meta = infer_depth(image_path, cache_dir=Path(a.cache_dir).expanduser(), progress_dir=progress_dir)
        q = encode_depth(raw)
        from PIL import Image

        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = out_path.with_name(out_path.name + ".tmp")
        Image.fromarray(q).save(tmp, format="PNG")
        tmp.replace(out_path)
        elapsed = time.time() - t0
        full_meta = {
            "version": 1,
            "image": str(image_path),
            "out": str(out_path),
            "depth_convention": depth_convention(),
            "quantized_stats": {
                "min": int(q.min()),
                "max": int(q.max()),
                "median": int(np.median(q)),
                "mean": round(float(q.mean()), 2),
            },
            "elapsed_s": round(elapsed, 4),
            **meta,
        }
        if meta_path is not None:
            meta_path.parent.mkdir(parents=True, exist_ok=True)
            meta_path.write_text(json.dumps(full_meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"完成：{out_path}（{meta['width']}x{meta['height']} 16 位；"
            f"推理 {meta['seconds']['infer']:.3f}s，总 {elapsed:.2f}s；"
            f"模型 {MODEL_NAME} @ {MODEL_REVISION[:12]}，onnxruntime {meta['onnxruntime_version']} CPU）"
        )
        if meta_path is not None:
            print(f"meta：{meta_path}")
        return 0
    except DepthError as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("错误：被中断", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
