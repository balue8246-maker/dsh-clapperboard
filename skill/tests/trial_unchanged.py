#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""trial_unchanged.py — 试验 1：没动的镜头逐帧不变（EDIT-RECORD.md 第 5 节）。

用法：
  trial_unchanged.py --fixture            用测试自己生成的小夹具（六镜夹具加：一镜两种拍法、一镜带界面贴屏）
  真实迁移项目（第四轮）：等迁移做完再接项目目录参数；这一轮只做 --fixture。

在版本甲上做三件事：一镜换回另一种拍法（长短变了）、一镜改字（贴屏换界面）、两镜互换；
走一遍合成、封存成版本乙，下面五条全满足才退出 0：
  1. ffprobe 数出的成片帧数 = 各镜 len+hold 之和 = result.film.frames
  2. 乙比甲多出来的 media 里没有 made.by 是 model 的
  3. 没动的镜头（除换拍法和改字的两镜）每镜 sha256 和 final 两版相同，互换的两镜也在内
  4. change：换拍法和改字的两镜 content；互换时被拖的那一镜 moved；其余 null
  5. 清掉全部阶段产物，从原件重建一遍，每一镜两个哈希和乙相同
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import record  # noqa: E402
from _media import FFMPEG, FFPROBE  # noqa: E402

W, H = 160, 90
FPS = 24
N_BASE = 12


def _draw_base(idx: int, j: int) -> np.ndarray:
    a = np.zeros((H, W, 3), dtype=np.uint8)
    br, bg, bb = (25 + idx * 23) % 256, (35 + j * 11) % 256, (45 + idx * 17) % 256
    a[...] = (br, bg, bb)
    a[: H // 2, : W // 2] = (255 - br, bg, 200)
    a[H // 2:, W // 2:] = (br, 255 - bg, bb)
    x = (j * 7 + idx * 5) % W
    a[:, x:x + 4] = (250, 5, 245)
    return a


def _write_seq(directory: Path, frames: list[np.ndarray]) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for i, fr in enumerate(frames):
        Image.fromarray(fr, "RGB").save(directory / f"f{i:04d}.png", format="PNG")


def _write_video(path: Path, frames: list[np.ndarray]) -> None:
    h, w = frames[0].shape[:2]
    raw = b"".join(np.ascontiguousarray(f, dtype=np.uint8).tobytes() for f in frames)
    r = subprocess.run(
        [FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
         "-s", f"{w}x{h}", "-framerate", f"{FPS}", "-i", "pipe:0",
         "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv444p", str(path)],
        input=raw, capture_output=True,
    )
    if r.returncode:
        raise RuntimeError(f"造夹具视频失败：{r.stderr.decode(errors='replace')[:400]}")


def _screen_plate_frames(n: int) -> list[np.ndarray]:
    frames = []
    for j in range(n):
        a = np.full((H, W, 3), (38, 42, 48), dtype=np.uint8)
        # 手机机身 + 白屏（屏区域要 >2000 px 供 phone_paste 找到）
        a[3:87, 13:147] = (10, 10, 10)
        a[10:80, 20:140] = (240, 240, 240)
        a[0:2, (j * 5) % W:(j * 5) % W + 4] = (90, 90, 90)  # 小动一下，不造成切点
        frames.append(a)
    return frames


def _ui_frames(which: str, n: int) -> list[np.ndarray]:
    frames = []
    for j in range(n):
        im = np.full((70, 120, 3), (35, 105, 220) if which == "a" else (35, 160, 110), dtype=np.uint8)
        im[8:18, 10:110] = (245, 245, 245)
        if which == "a":
            im[30:40, 10:56] = (245, 245, 245)
            im[48:58, 10:90] = (220, 220, 30)
        else:
            im[30:40, 10:100] = (245, 245, 245)
            im[48:58, 10:44] = (30, 220, 220)
        if j % 2:
            im[18:22, 10:110] = (200, 200, 200)
        frames.append(im)
    return frames


def build_fixture(project: Path) -> dict:
    """八镜小夹具：s4 有两种拍法（b 更短），s5 带界面贴屏（a/b 两种界面=改字），s1/s2 互换。"""
    project.mkdir(parents=True, exist_ok=True)
    media = {}
    shots = {}
    seq = []

    def add_media(name, rel, frames, made=None):
        media[name] = {
            "file": rel, "sha256": record._sha256_path(project / rel),
            "frames": frames, "made": made or {"by": "code"},
        }

    for idx, sid in enumerate(["s1", "s2", "s3", "s6", "s7", "s8"], 1):
        mdir = project / "media" / f"m_{sid}"
        _write_seq(mdir, [_draw_base(idx, j) for j in range(N_BASE)])
        add_media(f"m_{sid}", f"media/m_{sid}", N_BASE)

    # s4：两种拍法，a 12 帧，b 8 帧（换拍法后长短变了）
    _write_seq(project / "media" / "m_s4a", [_draw_base(7, j) for j in range(12)])
    _write_seq(project / "media" / "m_s4b", [_draw_base(8, j) for j in range(8)])
    add_media("m_s4a", "media/m_s4a", 12)
    add_media("m_s4b", "media/m_s4b", 8)

    # s5：带界面贴屏，底片是视频（phone_paste 的主流程读视频）
    (project / "media").mkdir(parents=True, exist_ok=True)
    _write_video(project / "media" / "m_s5.mp4", _screen_plate_frames(N_BASE))
    add_media("m_s5", "media/m_s5.mp4", N_BASE)
    _write_seq(project / "media" / "ui_a", _ui_frames("a", N_BASE))
    add_media("ui_a", "media/ui_a", N_BASE, {"by": "code"})
    _write_seq(project / "media" / "ui_b", _ui_frames("b", N_BASE))
    # ui_b 先生成在盘上，等版本乙登记（改字 = 新界面原件 + 新拍法）

    for sid in ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"]:
        shots[sid] = {"intent": f"夹具 {sid}", "keep": [], "caption": "", "takes": {}}
    for sid in ["s1", "s2", "s3", "s6", "s8"]:
        shots[sid]["takes"]["a"] = {"plate": {"media": f"m_{sid}", "in": 0, "out": 12}}
    shots["s7"]["takes"]["a"] = {"plate": {"media": "m_s7", "in": 0, "out": 12}}
    shots["s4"]["takes"]["a"] = {"plate": {"media": "m_s4a", "in": 0, "out": 12}}
    shots["s4"]["takes"]["b"] = {"plate": {"media": "m_s4b", "in": 0, "out": 8}}
    shots["s5"]["takes"]["a"] = {
        "plate": {"media": "m_s5", "in": 0, "out": 12},
        "screen": {"media": "ui_a", "ui_in": 0, "ui_speed": 1, "find": {"tol": 40}},
    }
    for sid in ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"]:
        if sid == "s7":
            seq.append({"shot": sid, "take": "a", "in": 0, "out": 12, "len": 10, "hold": 2})
        else:
            seq.append({"shot": sid, "take": "a", "in": 0, "out": 12, "len": 12, "hold": 0})

    rec = {
        "record": 1,
        "film": "trial-fixture",
        "version": {"label": None, "parent": None, "sealed": None, "because": {}},
        "format": {"fps": FPS, "size": [W, H]},
        "look": {"print": {"grade": False, "soften": 0.0, "grain": 0.035, "grain_seed": 7},
                 "lens": {"vignette": 0, "ca": 0}},
        "sound": {},
        "media": media,
        "shots": shots,
        "sequence": seq,
        "owner": [],
    }
    record.validate(rec)
    record.save(rec, project)
    return rec


def _run(args: list[str], cwd: Path | None = None) -> str:
    r = subprocess.run([sys.executable, *args], capture_output=True, text=True, cwd=str(cwd or SCRIPTS))
    if r.returncode:
        raise RuntimeError(
            f"命令失败（rc={r.returncode}）：{' '.join(str(a) for a in args)}\n"
            f"stdout: {r.stdout[-2000:]}\nstderr: {r.stderr[-2000:]}"
        )
    return r.stdout


def _ffprobe_frames(path: Path) -> int:
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-select_streams", "v:0", "-count_frames",
         "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    )
    if r.returncode:
        raise RuntimeError(f"ffprobe 数帧失败：{r.stderr.strip()[:300]}")
    txt = r.stdout.strip().splitlines()[0].strip().rstrip(",")
    return int(txt)


def _change_items(snap: dict) -> dict:
    return {c["shot"]: c for c in (snap.get("result") or {}).get("cut") or []}


def _unsealed_v2(project: Path, hashes_v2: dict) -> dict:
    """封存被拦下时，仍按这次合成出来的哈希把五条检查跑完。"""
    rec_cur = record.load(project)
    eff = record.effective(rec_cur)
    cut2 = []
    for u in eff["sequence"]:
        h = hashes_v2.get(u["shot"]) or {}
        cut2.append({"shot": u["shot"], "take": u["take"], "in": u["in"], "out": u["out"],
                     "len": u["len"], "hold": u.get("hold", 0),
                     "sha256": h.get("sha256"), "final": h.get("final"), "change": None})
    return {
        "media": rec_cur.get("media") or {},
        "result": {"film": {"frames": sum(c["len"] + c["hold"] for c in cut2)},
                   "cut": cut2},
    }


def _evaluate(project: Path, v1: dict, v2: dict, sealed_v2: bool, film_v2: Path,
              hashes_v2: dict, hashes_v2_path: Path, content_shots: set[str] | None,
              expected_changes: dict, seal_error: str | None):
    """五条检查（第 5 节试验 1）；fixture 和真片迁移目录共用。"""
    c1, c2 = _change_items(v1), _change_items(v2)
    out = film_v2.parent
    assemble_py = str(SCRIPTS / "assemble.py")

    lines = []
    ok = True

    # 1. 帧数
    try:
        counted = _ffprobe_frames(film_v2)
        sum_cut = sum(int(c["len"]) + int(c.get("hold", 0) or 0) for c in (v2["result"]["cut"]))
        film_frames = int(v2["result"]["film"]["frames"])
        passed = counted == sum_cut == film_frames
        msg = f"ffprobe={counted}，各镜 len+hold 之和={sum_cut}，result.film.frames={film_frames}"
        if not sealed_v2:
            msg = f"ffprobe={counted}，各镜 len+hold 之和={sum_cut}（版本乙未封存，按生效序列合计）"
    except Exception as exc:  # noqa: BLE001
        passed, msg = False, str(exc)
    lines.append(f"1. 帧数：{'PASS' if passed else 'FAIL'}（{msg}）")
    ok = ok and passed

    # 2. 生成 0 次
    new_media = sorted(set((v2.get("media") or {})) - set((v1.get("media") or {})))
    modeled = [n for n in new_media
               if ((v2["media"][n].get("made") or {}).get("by") == "model")]
    passed = not modeled
    msg = f"乙新增 media {new_media or '无'}，其中 model 生成 {modeled or '无'}"
    lines.append(f"2. 生成 0 次：{'PASS' if passed else 'FAIL'}（{msg}）")
    ok = ok and passed

    # 3. 没动的镜头：sha256 和 final 两版相同（互换的两镜也在内）
    if content_shots is None:
        content_shots = {sid for sid, c in c2.items() if c.get("change") == "content"}
    bad = []
    checked = []
    for sid, c1i in c1.items():
        if sid in content_shots:
            continue
        c2i = c2.get(sid)
        if c2i is None:
            bad.append(f"{sid} 乙里不见了")
            continue
        checked.append(sid)
        if c1i.get("sha256") != c2i.get("sha256"):
            bad.append(f"{sid} sha256 变了")
        if c1i.get("final") != c2i.get("final"):
            bad.append(f"{sid} final 变了")
    passed = not bad
    msg = (f"没动的 {len(checked)} 镜（{', '.join(checked)}）两版 sha256 和 final 全同"
           if passed else "；".join(bad))
    lines.append(f"3. 没动的镜头：{'PASS' if passed else 'FAIL'}（{msg}）")
    ok = ok and passed

    # 4. change
    if not sealed_v2:
        passed = False
        tail = (seal_error or "").splitlines()[-1] if seal_error else "版本乙没封成"
        msg = f"版本乙没封成（{tail[:240]}）"
    else:
        got = {sid: c.get("change") for sid, c in c2.items()}
        passed = got == expected_changes
        msg = ":".join(f"{k}={got.get(k)!r}" for k in sorted(expected_changes))
        if not passed:
            msg += f"；要的是 {expected_changes}"
    lines.append(f"4. change：{'PASS' if passed else 'FAIL'}（{msg}）")
    ok = ok and passed

    # 5. 清掉全部阶段产物，从原件重建一遍，每镜两个哈希和乙相同
    edit = project / "edit"
    for name in ("stage", "audio", "paste"):
        d = edit / name
        if d.exists():
            shutil.rmtree(d)
    rebuild_hashes_path = out / "hashes_rebuild.json"
    rebuild_film = out / f"{film_v2.stem}_rebuild{film_v2.suffix}"
    rebuild_out = _run([assemble_py, str(project), "-o", str(rebuild_film),
                        "--hashes-out", str(rebuild_hashes_path)])
    rebuild_hashes = json.loads(rebuild_hashes_path.read_text(encoding="utf-8"))
    bad = []
    for sid in sorted(set(hashes_v2) | set(rebuild_hashes)):
        a, b = hashes_v2.get(sid) or {}, rebuild_hashes.get(sid) or {}
        if a.get("sha256") != b.get("sha256"):
            bad.append(f"{sid} sha256")
        if a.get("final") != b.get("final"):
            bad.append(f"{sid} final")
    passed = not bad
    if passed:
        synth_line = next((ln.strip() for ln in rebuild_out.splitlines() if "单镜合成" in ln), "")
        msg = f"重建 {len(rebuild_hashes)} 镜，两个哈希全同（{synth_line}）"
    else:
        msg = "不同的：" + "、".join(bad)
    lines.append(f"5. 清阶段产物重建：{'PASS' if passed else 'FAIL'}（{msg}）")
    ok = ok and passed
    return ok, lines


def run_project(project: Path, content_shots: set[str] | None = None) -> tuple[bool, list[str]]:
    project = project.resolve()
    record_py = str(SCRIPTS / "record.py")
    assemble_py = str(SCRIPTS / "assemble.py")
    out = project / "out"
    out.mkdir(parents=True, exist_ok=True)

    # 版本甲：合成、封存 v1
    hashes_v1 = out / "hashes_v1.json"
    _run([assemble_py, str(project), "-o", str(out / "v1.mov"), "--hashes-out", str(hashes_v1)])
    _run([record_py, "--project", str(project), "seal", "--label", "v1",
          "--hashes", str(hashes_v1), "--film-file", str(out / "v1.mov")])

    # 在版本甲上做三件事：一镜换回另一种拍法、一镜改字（新界面原件+新拍法）、两镜互换
    _run([record_py, "--project", str(project), "media", "add", "ui_b",
          "--file", "media/ui_b", "--frames", str(N_BASE),
          "--made", '{"by": "code"}', "--because", "trial-r1"])
    _run([record_py, "--project", str(project), "take", "add", "s5", "b",
          "--media", "m_s5", "--in", "0", "--out", str(N_BASE),
          "--screen", json.dumps({"media": "ui_b", "ui_in": 0, "ui_speed": 1, "find": {"tol": 40}}),
          "--because", "trial-r1"])
    sheet = project / "sheet_trial.json"
    sheet.write_text(json.dumps({
        "request": "trial-r1", "film": "trial-fixture", "base": "v1",
        "ops": [
            {"op": "move", "shot": "s1", "after": "s2"},
            {"op": "take", "shot": "s4", "take": "b"},
            {"op": "take", "shot": "s5", "take": "b"},
        ],
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    _run([record_py, "--project", str(project), "apply", str(sheet)])

    # 版本乙：合成、封存 v2
    hashes_v2_path = out / "hashes_v2.json"
    _run([assemble_py, str(project), "-o", str(out / "v2.mov"), "--hashes-out", str(hashes_v2_path)])
    seal_error = None
    seal_out = ""
    try:
        seal_out = _run([record_py, "--project", str(project), "seal", "--label", "v2",
                         "--hashes", str(hashes_v2_path), "--film-file", str(out / "v2.mov"),
                         "--prev", str(project / "edit" / "versions" / "v1.json")])
        if "结果：PASS" not in seal_out:
            raise RuntimeError(f"seal 没有报 PASS：\n{seal_out}")
    except RuntimeError as exc:
        seal_error = str(exc)
    v1 = json.loads((project / "edit" / "versions" / "v1.json").read_text(encoding="utf-8"))
    hashes_v2 = json.loads(hashes_v2_path.read_text(encoding="utf-8"))
    v2_path = project / "edit" / "versions" / "v2.json"
    sealed_v2 = v2_path.is_file()
    v2 = (json.loads(v2_path.read_text(encoding="utf-8")) if sealed_v2
          else _unsealed_v2(project, hashes_v2))
    want = {"s1": "moved", "s2": None, "s3": None, "s4": "content", "s5": "content",
            "s6": None, "s7": None, "s8": None}
    return _evaluate(project, v1, v2, sealed_v2, out / "v2.mov", hashes_v2,
                     hashes_v2_path, content_shots, want, seal_error)


def _clone_project(project: Path):
    """在项目目录的副本上跑（APFS 克隆，改的只有副本；原项目不动）。返回 (TemporaryDirectory, copy)。"""
    project = project.resolve()
    try:
        td = tempfile.TemporaryDirectory(prefix="trial-copy-", dir=str(project.parent))
    except OSError:
        td = tempfile.TemporaryDirectory(prefix="trial-copy-")
    dest = Path(td.name) / project.name
    ok = False
    try:
        try:
            r = subprocess.run(["cp", "-cR", str(project), str(dest)],
                               capture_output=True, text=True)
            ok = r.returncode == 0 and dest.is_dir()
        except OSError:
            ok = False
        if not ok:
            shutil.rmtree(dest, ignore_errors=True)
            shutil.copytree(project, dest, symlinks=True)
    except BaseException:
        td.cleanup()
        raise
    return td, dest


def run_migrated_project(original: Path) -> tuple[bool, list[str]]:
    original = original.resolve()
    rec_path = original / "edit" / "record.json"
    if not rec_path.is_file():
        raise RuntimeError(
            f"项目目录模式没接：{original} 里没有 edit/record.json；"
            "先跑 dev/migrate_record.py 迁移并封存一版（如 v28r）。"
        )
    rec0 = json.loads(rec_path.read_text(encoding="utf-8"))
    ver0 = rec0.get("version") or {}
    base_label = ver0.get("parent")
    base_snap = original / "edit" / "versions" / f"{base_label}.json"
    if not isinstance(base_label, str) or not base_label or not base_snap.is_file():
        raise RuntimeError(
            f"项目目录模式没接：{original} 还没有封存好的基准版本；"
            "先跑 assemble.py、record.py seal 封成第一版（如 v28r）。"
        )
    record_py = str(SCRIPTS / "record.py")
    assemble_py = str(SCRIPTS / "assemble.py")
    td, project = _clone_project(original)
    try:
        extra_lines = ["工作方式：在项目目录的副本上跑（跑完删），原项目不动"]
        base_snapshot = json.loads((project / "edit" / "versions" / f"{base_label}.json").read_text(encoding="utf-8"))
        rec = json.loads((project / "edit" / "record.json").read_text(encoding="utf-8"))
        eff = record.effective(rec)
        seq = eff["sequence"]
        shots_def = rec.get("shots") or {}

        def take_of(use):
            return (shots_def.get(use["shot"]) or {}).get("takes", {}).get(use.get("take")) or {}

        # 一镜换回另一种拍法（迁移来的记录每镜通常只有一种拍法，没有就跳过并写明）
        take_shot = take_key = None
        for use in seq:
            takes = (shots_def.get(use["shot"]) or {}).get("takes") or {}
            others = sorted(
                k for k, v in takes.items()
                if k != use.get("take") and isinstance(v, dict) and isinstance(v.get("plate"), dict)
            )
            if others:
                take_shot, take_key = use["shot"], others[0]
                break
        excluded = {take_shot} if take_shot else set()

        # 一镜改长短（优先挑不是贴屏、够长的镜头；不动前两镜，留给互换）
        trim_shot = trim_tail = None
        candidates = [
            (idx, u) for idx, u in enumerate(seq)
            if u["shot"] not in excluded and int(u["len"]) >= 2
        ]
        preferred = [(i, u) for i, u in candidates
                     if i >= 2 and int(u["len"]) >= 16 and take_of(u).get("screen") is None]
        if not preferred:
            preferred = [(i, u) for i, u in candidates if i >= 2]
        if not preferred:
            preferred = candidates
        if preferred:
            _, chosen = preferred[0]
            trim_shot = chosen["shot"]
            trim_tail = max(1, min(8, max(1, int(chosen["len"]) // 4)))
            excluded.add(trim_shot)

        # 两镜互换：相邻两镜，把前者挪到后者后面（前者是被拖的那一镜）
        swap_pair = None
        for idx in range(len(seq) - 1):
            a, b = seq[idx]["shot"], seq[idx + 1]["shot"]
            if a not in excluded and b not in excluded:
                swap_pair = (a, b)
                break

        ops = []
        if take_shot:
            ops.append({"op": "take", "shot": take_shot, "take": take_key})
        if trim_shot:
            ops.append({"op": "trim", "shot": trim_shot, "head": 0,
                        "tail": -int(trim_tail), "hold": 0})
        if swap_pair:
            ops.append({"op": "move", "shot": swap_pair[0], "after": swap_pair[1]})

        if take_shot:
            extra_lines.append(f"改动 1（换回另一种拍法）：{take_shot} 换成拍法「{take_key}」")
        else:
            extra_lines.append("改动 1（换回另一种拍法）：跳过（迁移来的记录每镜只有一种拍法）")
        if trim_shot:
            extra_lines.append(f"改动 2（改长短）：{trim_shot} 尾巴 -{trim_tail} 帧")
        else:
            extra_lines.append("改动 2（改长短）：跳过（没有长度 >= 2 的可改镜头）")
        if swap_pair:
            extra_lines.append(f"改动 3（两镜互换）：{swap_pair[0]} 挪到 {swap_pair[1]} 后面")
        else:
            extra_lines.append("改动 3（两镜互换）：跳过（不够两镜可换）")

        sheet = project / "edit" / "trial_sheet.json"
        sheet.write_text(json.dumps({
            "request": "trial-unchanged", "film": rec.get("film"), "base": base_label,
            "ops": ops,
        }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        _run([record_py, "--project", str(project), "apply", str(sheet)])

        used_labels = {p.stem for p in (project / "edit" / "versions").glob("*.json")}
        label_b = f"{base_label}-trial"
        n = 2
        while label_b in used_labels:
            label_b = f"{base_label}-trial{n}"
            n += 1
        out = project / "out"
        out.mkdir(parents=True, exist_ok=True)
        hashes_v2_path = out / "hashes_trial.json"
        film_b = out / "trial_b.mov"
        t_asm = time.time()
        asm_out = _run([assemble_py, str(project), "-o", str(film_b),
                        "--hashes-out", str(hashes_v2_path)])
        asm_seconds = time.time() - t_asm
        synth = re.search(r"单镜合成：新合 (\d+) 镜，复用 (\d+) 镜", asm_out)
        synth_msg = (f"新合 {synth.group(1)} 镜、复用 {synth.group(2)} 镜" if synth else
                     next((ln.strip() for ln in asm_out.splitlines() if "单镜合成" in ln), ""))
        extra_lines.append(f"测量：版本乙整片合成 {asm_seconds:.1f} 秒（{synth_msg}）")

        seal_error = None
        seal_out = ""
        try:
            seal_out = _run([
                record_py, "--project", str(project), "seal", "--label", label_b,
                "--hashes", str(hashes_v2_path), "--film-file", str(film_b),
                "--prev", str(project / "edit" / "versions" / f"{base_label}.json"),
            ])
            if "结果：PASS" not in seal_out:
                raise RuntimeError(f"seal 没有报 PASS：\n{seal_out}")
        except RuntimeError as exc:
            seal_error = str(exc)

        v1 = base_snapshot
        hashes_v2 = json.loads(hashes_v2_path.read_text(encoding="utf-8"))
        v2_path = project / "edit" / "versions" / f"{label_b}.json"
        sealed_v2 = v2_path.is_file()
        v2 = (json.loads(v2_path.read_text(encoding="utf-8")) if sealed_v2
              else _unsealed_v2(project, hashes_v2))
        content_shots = set()
        if take_shot:
            content_shots.add(take_shot)
        if trim_shot:
            content_shots.add(trim_shot)
        moved_shots = {swap_pair[0]} if swap_pair else set()
        rec_after = record.load(project)
        all_sids = [u["shot"] for u in record.effective(rec_after)["sequence"]]
        expected_changes = {
            sid: ("content" if sid in content_shots else ("moved" if sid in moved_shots else None))
            for sid in all_sids
        }
        ok, lines = _evaluate(project, v1, v2, sealed_v2, film_b, hashes_v2,
                              hashes_v2_path, content_shots, expected_changes, seal_error)
        return ok, extra_lines + lines
    finally:
        td.cleanup()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="试验 1：没动的镜头逐帧不变。")
    ap.add_argument("project", nargs="?", help="迁移好（已封存一版）的项目目录（不给就配 --fixture）")
    ap.add_argument("--fixture", action="store_true", help="用测试自己生成的小夹具")
    a = ap.parse_args(argv)
    if not a.fixture and not a.project:
        ap.error("给项目目录，或用 --fixture 跑小夹具")
    try:
        if a.fixture:
            with tempfile.TemporaryDirectory(prefix="trial-unchanged-") as td:
                project = Path(td)
                build_fixture(project)
                ok, lines = run_project(project, content_shots={"s4", "s5"})
        else:
            project = Path(a.project).expanduser()
            if not project.is_dir():
                raise RuntimeError(f"项目目录模式没接：项目目录不存在：{project}")
            ok, lines = run_migrated_project(project)
    except Exception as exc:  # noqa: BLE001
        print(f"结果：试验 1 不通过：{exc}", flush=True)
        return 1
    for ln in lines:
        print(ln, flush=True)
    if ok:
        print("结果：试验 1 通过（5/5）", flush=True)
        return 0
    failed = [ln.split("：", 1)[0] for ln in lines if "：FAIL" in ln]
    print(f"结果：试验 1 不通过（{'、'.join(failed) or '有检查没过'}）", flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
