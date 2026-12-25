#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["numpy", "pillow"]
# ///
"""产品镜头不走样。product_shot.py 产品.json [--still 0.5] [--mask] -o 输出路径"""

import argparse
import fcntl
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from collections import deque
from contextlib import contextmanager
from pathlib import Path
from time import monotonic

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import itertools

from _media import FFMPEG, CtvError, die, run_main

SCENE = HERE.parent / "templates/product/scene.py"
APP = Path("/Applications/Blender.app/Contents/MacOS/Blender")
MATERIALS = "glass gloss matte metal paper"


def blender():
    home = Path.home()
    config = home / ".config/codetovideo/extras.json"
    if config.exists():
        try:
            if json.loads(config.read_text()).get("blender") is False:
                return None
        except (ValueError, AttributeError, OSError):
            return None
    override = os.getenv("CLAPPERBOARD_BLENDER")
    if override:
        return shutil.which(override)
    cached = (
        home / ".cache/clapperboard/blender/5.3.1/Blender.app/Contents/MacOS/Blender"
    )
    return (
        shutil.which(str(cached)) or shutil.which(str(APP)) or shutil.which("blender")
    )


def check(ok, field, help_text):
    if not ok:
        raise CtvError(f"「{field}」请{help_text}。")


def keys(obj, field, allowed):
    check(isinstance(obj, dict), field, "用 { } 包住这一组设置")
    for k in obj:
        check(k in allowed.split(), f"{field}.{k}", "删掉或改用：" + allowed)


def number(value, field, low=0.01, high=500, integer=False):
    valid = type(value) is int or (not integer and type(value) is float)
    check(
        valid and low <= value <= high,
        field,
        f"填 {low:g} 到 {high:g} 之间的" + ("整数" if integer else "数"),
    )
    return value


def choice(value, field, choices):
    check(value in choices.split(), field, "从这些里选一个：" + choices)
    return value


def color(value, field):
    check(
        isinstance(value, str) and re.fullmatch("#[a-fA-F0-9]{6}", value),
        field,
        '照 "#efdbca" 这样写颜色',
    )


def array(value, field, length, example):
    check(
        isinstance(value, list) and len(value) == length, field, "照这样填：" + example
    )


def load_job(path, root):
    try:
        j = json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as e:
        raise CtvError(
            f"产品文件第 {e.lineno} 行第 {e.colno} 列读不懂，请检查引号、括号和逗号。"
        ) from e
    except (ValueError, OSError, RecursionError) as e:
        raise CtvError(f"读不了 {path}，请确认是能打开的 UTF-8 JSON 文件。") from e
    keys(
        j,
        "产品",
        "body cap label stage background light start end spin size fps frames",
    )
    b = j.get("body")
    check(
        isinstance(b, dict),
        "body",
        '写产品形状和尺寸，如 {"shape":"can","radius":3,"height":12}',
    )
    shape = choice(b.get("shape"), "body.shape", "square round can box")
    fields = {
        "square": "width depth height bevel liquid",
        "box": "width depth height",
        "can": "radius height",
        "round": "profile liquid",
    }
    keys(b, "body", "shape material color " + fields[shape])
    kind = choice(
        b.setdefault("material", {"can": "metal", "box": "paper"}.get(shape, "gloss")),
        "body.material",
        MATERIALS,
    )
    color(b.setdefault("color", "#92b7bd"), "body.color")
    if kind == "glass":
        check(shape in ("round", "square"), "body.material", "仅给圆瓶或方瓶用 glass")
        color(b.setdefault("liquid", "#dc985d"), "body.liquid")
    else:
        check("liquid" not in b, "body.liquid", "删掉它，只有玻璃瓶能看见液体")
    if shape == "round":
        p = b.get("profile")
        check(
            isinstance(p, list) and 2 <= len(p) <= 512,
            "body.profile",
            "从下往上填 [半径,高度]，如 [[3,0],[3,8],[1,10]]",
        )
        last = -1
        for i, row in enumerate(p):
            name = f"body.profile[{i}]"
            array(row, name, 2, "[半径, 高度]")
            number(row[0], name + " 半径")
            z = number(row[1], name + " 高度", 0)
            check(z > last and (i or z == 0), name, "从高度 0 开始，逐层增加高度")
            last = z
        b["height"] = last
    h = number(b.get("height"), "body.height", 0.1)
    if shape == "can":
        r = number(b.get("radius"), "body.radius")
        b["profile"] = [
            [r * x, h * y]
            for x, y in [
                (0.85, 0),
                (0.86, 0.03),
                (0.97, 0.065),
                (1, 0.09),
                (1, 0.90),
                (0.98, 0.92),
                (0.86, 0.97),
                (0.85, 0.98),
            ]
        ]
    if shape in ("square", "box"):
        w, d = [number(b.get(k), "body." + k) for k in ("width", "depth")]
        edge = min(w, d, h)
        number(
            b.setdefault("bevel", edge * (0.006 if shape == "box" else 0.09)),
            "body.bevel",
            0,
            edge * 0.45,
        )
    if "cap" in j:
        c = j["cap"]
        check(shape in ("round", "square"), "cap", "只给方瓶和圆瓶加盖子")
        keys(c, "cap", "radius height material color")
        number(c.get("height"), "cap.height")
        number(c.get("radius"), "cap.radius")
        choice(
            c.setdefault("material", "metal"), "cap.material", "metal paper gloss matte"
        )
        color(c.setdefault("color", "#373536"), "cap.color")
    if "label" in j:
        tag = j["label"]
        keys(tag, "label", "image face width bottom")
        face = choice(
            tag.setdefault("face", "front"), "label.face", "front right back left"
        )
        width = number(tag.get("width"), "label.width", 0.01, 3200)
        z = number(tag.get("bottom"), "label.bottom", 0, h)
        image = tag.get("image")
        check(
            isinstance(image, str) and image and "\0" not in image,
            "label.image",
            "填写 PNG 文件名",
        )
        try:
            with Image.open(path.parent / image, formats=["PNG"]) as pic:
                check(not pic.is_animated, "label.image", "用单张 PNG，不要动图")
                tag["height"] = width * pic.height / pic.width
                pic.convert("RGBA").save(root / "label.png")
        except (Image.DecompressionBombError, OSError, ValueError, SyntaxError) as e:
            raise CtvError(
                f"「label.image」读不了 {image}，请给一张正常大小的 PNG，路径从产品文件所在目录算。"
            ) from e
        top = z + tag["height"]
        if "profile" in b:
            p = b["profile"]
            radii = {r for r, y in p if z < y < top}
            for (r, y), (rr, yy) in itertools.pairwise(p):
                if yy > z and y < top:
                    radii.update((r, rr))
            check(
                top <= p[-1][1] and len(radii) == 1,
                "label.bottom / width",
                "把整张标签放在半径不变的直筒段，别跨过瓶肩或罐口",
            )
            tag["distance"] = radii.pop()
            limit = math.tau * tag["distance"]
        else:
            margin = b["bevel"]
            check(
                margin <= z and top <= h - margin,
                "label.bottom / width",
                "把标签上下边留在平面内，避开圆角",
            )
            if face in ("left", "right"):
                w, d = d, w
            tag["distance"], limit = d / 2, w - 2 * margin
        check(
            width <= limit,
            "label.width",
            f"缩到 {limit:.3f} 厘米以内，避免越过边缘或重叠",
        )
    choice(j.setdefault("stage", "plain"), "stage", "plain stone wood clear")
    choice(j.setdefault("light", "clean"), "light", "clean side warm")
    color(
        j.setdefault(
            "background",
            {"wood": "#b4805b", "stone": "#aaa69b"}.get(j["stage"], "#dedad6"),
        ),
        "background",
    )
    H = h + j.get("cap", {}).get("height", 0)
    for name, default in [("start", [-12, 6, 4.65 * H]), ("end", [10, 4, 4.25 * H])]:
        pose = j.setdefault(name, default)
        array(pose, name, 3, "[左右度数, 高低度数, 距离厘米]")
        number(pose[0], name + " 左右", -3600, 3600)
        number(pose[1], name + " 高低", -85 if j["stage"] == "clear" else -5, 85)
        number(pose[2], name + " 距离", H, 40 * H)
        check(
            j["stage"] == "clear"
            or H / 2 + pose[2] * math.sin(math.radians(pose[1])) > 0,
            name,
            "抬高机位，别低于桌面",
        )
    number(j.setdefault("spin", 0), "spin", -3600, 3600)
    number(j.setdefault("fps", 24), "fps", 1, 120, True)
    number(j.setdefault("frames", 96), "frames", 1, 1200, True)
    array(j.setdefault("size", [1280, 720]), "size", 2, "[1280,720]")
    for n in j["size"]:
        check(number(n, "size", 32, 4096, True) % 2 == 0, "size", "把宽高都填成偶数")
    return j


@contextmanager
def exclusive(name):
    path = Path(tempfile.gettempdir()) / f"clapperboard-product-{os.getuid()}.lock"
    with path.open("a+") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            f.seek(0)
            print("正在等上一镜拍完：" + f.read(), flush=True)
            fcntl.flock(f, fcntl.LOCK_EX)
        f.seek(0)
        f.truncate()
        f.write(f"{name}（进程 {os.getpid()}）")
        f.flush()
        yield


def plain_home():
    """Blender 的主目录。路径里有中文它一启动就崩，而片子的文件夹多半是中文名，所以另开一个纯英文的临时目录。"""
    for base in (tempfile.gettempdir(), "/tmp"):
        if base.isascii() and os.access(base, os.W_OK):
            return tempfile.TemporaryDirectory(prefix="clapperboard-", dir=base)
    raise CtvError("临时目录写不进去，请检查剩余空间和程序权限。")


def run(cmd, env, total=0, cwd=None):
    tail = deque(maxlen=15)
    count = 0
    elapsed = 0
    proc = subprocess.Popen(
        cmd,
        env=env,
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
        start_new_session=True,
    )
    try:
        with proc.stdout:
            for line in proc.stdout:
                tail.append(line)
                if line.startswith("PRODUCT_FRAME "):
                    dt = float(line.split()[1])
                    count += 1
                    elapsed += dt
                    eta = (total - count) * elapsed / count
                    print(
                        f"第 {count}/{total} 张用时 {dt:.2f} 秒，画面预计还需 {eta:.1f} 秒",
                        flush=True,
                    )
        if proc.wait():
            raise CtvError(
                f"{Path(cmd[0]).name} 没做完，请检查可用空间和软件版本。最后的提示：\n"
                + "".join(tail)
            )
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()


def produce(args, root):
    first = monotonic()
    out = args.output.absolute()
    still = args.still is not None
    choice(out.suffix.lower(), "输出后缀", ".png .jpg .jpeg" if still else ".mp4")
    j = load_job(args.product, root)
    if "label" in j:
        image = args.product.parent / j["label"]["image"]
        outputs = [out, out.with_name(out.stem + "_sheet.jpg")]
        if args.mask:
            outputs.append(
                out.with_name(out.stem + ("_mask.png" if still else "_mask.mkv"))
            )
        check(
            not any(p.exists() and image.samefile(p) for p in outputs),
            "-o",
            "另取文件名，避免覆盖原标签",
        )
    binary = blender()
    if not binary:
        die(
            "「产品镜头不走样」没打开，请负责人在板子的「模型」→「高阶功能」里打开。", 4
        )
    n = j["frames"]
    times = (
        [number(args.still, "--still", 0, 1)]
        if still
        else [i / max(1, n - 1) for i in range(n)]
    )
    j.update(times=times, mask=args.mask)
    (root / "job.json").write_text(json.dumps(j))
    env = os.environ.copy()
    for k in (
        "BLENDER_USER_RESOURCES",
        "BLENDER_USER_CONFIG",
        "BLENDER_USER_SCRIPTS",
        "BLENDER_USER_DATAFILES",
        "XDG_CACHE_HOME",
        "TMPDIR",
        "TEMP",
        "TMP",
        "PYTHONPYCACHEPREFIX",
    ):
        env[k] = str(root)
    cmd = [
        binary,
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python",
        str(SCENE),
        "--",
        str(root),
    ]
    start = monotonic()
    print(
        f"检查用了 {start - first:.2f} 秒。正在拍第一张，首次准备可能稍久。", flush=True
    )
    with plain_home() as home:
        # 它崩了会往当前目录丢一份记录，也留在这里，不掉进片子的文件夹
        run(cmd, dict(env, HOME=home, CFFIXED_USER_HOME=home), len(times) * (1 + args.mask), home)
    bake = monotonic()
    print(f"画面用了 {bake - start:.2f} 秒，正在保存。", flush=True)
    targets = []
    if not still:
        sheet = Image.new("RGB", (j["size"][0] * 3, j["size"][1]))
        for col, i in enumerate((0, n // 2, n - 1)):
            with Image.open(root / f"0-{i:05}.png") as im:
                sheet.paste(im, (col * im.width, 0))
        sheet.save(root / "sheet.jpg", quality=95, subsampling=0)
        targets.append((root / "sheet.jpg", out.with_name(out.stem + "_sheet.jpg")))
    for mask in reversed(range(1 + args.mask)):
        dest = (
            out
            if not mask
            else out.with_name(out.stem + ("_mask.png" if still else "_mask.mkv"))
        )
        temp = root / ("out" + dest.suffix)
        if mask:
            temp = root / ("mask" + dest.suffix)
        if still:
            with Image.open(root / f"{mask}-00000.png") as im:
                if mask:
                    im.getchannel("A").save(temp)
                elif out.suffix.lower() == ".png":
                    im.save(temp)
                else:
                    im.convert("RGB").save(temp, quality=96, subsampling=0)
        else:
            codec = (
                ["-vf", "alphaextract", "-c:v", "ffv1", "-pix_fmt", "gray"]
                if mask
                else [
                    "-vf",
                    "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
                    "-c:v",
                    "libx264",
                    "-crf",
                    "14",
                    "-colorspace",
                    "bt709",
                    "-color_primaries",
                    "bt709",
                    "-color_trc",
                    "bt709",
                    "-movflags",
                    "+faststart",
                ]
            )
            for i in range(n):
                check(
                    (root / f"{mask}-{i:05}.png").is_file(),
                    "画面",
                    "重新拍摄，有一张没有保存成功",
                )
            run(
                [
                    FFMPEG,
                    "-nostdin",
                    "-v",
                    "error",
                    "-xerror",
                    "-framerate",
                    str(j["fps"]),
                    "-i",
                    str(root / f"{mask}-%05d.png"),
                    *codec,
                    str(temp),
                ],
                env,
            )
        targets.append((temp, dest))
    for temp, dest in targets:
        temp.replace(dest)
    print(
        f"保存用了 {monotonic() - bake:.2f} 秒，共 {monotonic() - first:.2f} 秒：{out}"
    )


def interrupt(*_):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", type=Path)
    parser.add_argument("-o", dest="output", type=Path, required=True)
    parser.add_argument("--still", type=float)
    parser.add_argument("--mask", action="store_true")
    args = parser.parse_args()
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupt)
    try:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with (
            exclusive(args.product.name),
            tempfile.TemporaryDirectory(dir=args.output.absolute().parent) as folder,
        ):
            produce(args, Path(folder))
    except OSError as e:
        raise CtvError(f"读写失败，请检查输出目录、剩余空间和程序权限：{e}") from e


if __name__ == "__main__":
    run_main(main)
