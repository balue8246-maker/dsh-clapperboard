#!/usr/bin/env python3
"""剪辑记录的唯一读写程序（EDIT-RECORD.md 第 2、3 节）。

记录默认在 <项目>/edit/record.json，快照在 <项目>/edit/versions/<版本>.json。
可导入的函数：load、save、validate、effective、source_frame；其余命令走命令行。
effective(record) 返回 {"sequence", "look", "sound", "format", "problems"}，
其中 sequence 是生效后的使用列表，每项带 shot/take/in/out/len/hold 和
frames/start/end（全片起止帧，end 不含）以及解析好的 plate。
"""
from __future__ import annotations

import argparse
import copy
import fcntl
import hashlib
import json
import math
import os
import sys
import tempfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

RECORD_FORMAT = 1
LOCK_PROMPT = "这是他亲手定的；要改先拿两三种给他挑"
ALL_SHOTS_SCOPE = "*"
ALL_SHOTS_ALIASES = ("*", "all", "every", "each", "each_shot", "every_shot", "all_shots",
                     "allshots", "all-shots", "shots", "shots_all", "全片每一镜")
MADE_BY = ("model", "code", "import", "film")


class RecordError(ValueError):
    """给人看的记录错误（中文一句话，说清哪一镜、哪一项、该怎么办）。"""


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _project_root(project="."):
    return Path(project).expanduser()


def record_path(project="."):
    p = _project_root(project)
    if p.exists() and p.is_file():
        return p
    if p.suffix == ".json" and not p.is_dir():
        return p
    return p / "edit" / "record.json"


def version_path(project, label):
    return _project_root(project) / "edit" / "versions" / f"{label}.json"


def _resolve_read_path(path):
    p = Path(path).expanduser()
    if p.exists():
        if p.is_dir():
            return p / "edit" / "record.json"
        return p
    if p.suffix == ".json":
        return p
    return p / "edit" / "record.json"


def _save_targets(path):
    p = Path(path).expanduser()
    if p.exists() and p.is_dir():
        return p / "edit" / "record.json", p / "edit" / "record.lock"
    if p.suffix == ".json" and (not p.exists() or p.is_file()):
        return p, p.parent / (p.name + ".lock")
    return p / "edit" / "record.json", p / "edit" / "record.lock"


def _resolve_input(project, value):
    p = Path(value).expanduser()
    if p.is_absolute():
        return p
    if p.exists():
        return p
    return _project_root(project) / p


def _rel_to_project(path, project):
    try:
        return path.resolve().relative_to(_project_root(project).resolve()).as_posix()
    except ValueError:
        return str(path)


_HELD_LOCKS = {}


@contextmanager
def _file_lock(lock_path):
    """进程内可重入的排他文件锁（锁整个读改写，写时再进也安全）。"""
    key = os.path.abspath(str(lock_path))
    held = _HELD_LOCKS.get(key)
    if held is not None:
        held[1] += 1
        try:
            yield
        finally:
            held[1] -= 1
        return
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    f = open(lock_path, "a+", encoding="utf-8")
    try:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        _HELD_LOCKS[key] = [f, 1]
        yield
    finally:
        if _HELD_LOCKS.get(key, [None, None])[0] is f:
            del _HELD_LOCKS[key]
        try:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
        finally:
            f.close()


def _write_json_unlocked(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def load(path="."):
    """读记录或快照。path 可以是项目目录，也可以是某个 .json 文件。"""
    target = _resolve_read_path(path)
    try:
        text = target.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise RecordError(f"找不到记录文件：{target}；先跑 record.py new 建一份。")
    except OSError as exc:
        raise RecordError(f"读不了文件 {target}：{exc}")
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RecordError(f"文件不是合法 JSON：{target}（{exc}）")


def save(record, path="."):
    """校验后原子写记录（先写临时文件再改名，带锁文件）。path 可为项目目录或 .json 文件。"""
    if not isinstance(record, dict) and isinstance(path, dict):
        record, path = path, record
    validate(record)
    target, lock_path = _save_targets(path)
    with _file_lock(lock_path):
        _write_json_unlocked(target, record)
    return target


def validate(record):
    """按第 2 节数据形状校验；不合法时抛 RecordError，消息含镜头和字段。"""
    if not isinstance(record, dict):
        raise RecordError("记录必须是 JSON 对象。")
    fmt = record.get("record")
    if isinstance(fmt, bool) or fmt != RECORD_FORMAT:
        raise RecordError(
            f"不认识的记录格式号：{fmt!r}；这份程序只认 record = {RECORD_FORMAT}，"
            "请换对应版本的 record.py。"
        )
    for field in ("look", "sound", "format", "shots", "media"):
        if field in record and record[field] is not None and not isinstance(record[field], dict):
            raise RecordError(f"字段 {field} 必须是 JSON 对象。")
    if "version" in record and record["version"] is not None and not isinstance(record["version"], dict):
        raise RecordError("字段 version 必须是 JSON 对象。")
    if "owner" in record and record["owner"] is not None and not isinstance(record["owner"], list):
        raise RecordError("字段 owner 必须是列表。")

    media_map = record.get("media") or {}
    for name, m in media_map.items():
        if not isinstance(m, dict):
            raise RecordError(f"media「{name}」必须是 JSON 对象；请检查登记。")
        frames = m.get("frames")
        if not _is_int(frames) or frames < 0:
            raise RecordError(
                f"media「{name}」的字段 frames 必须是非负整数，现在是 {frames!r}；请修正登记。"
            )
        made = m.get("made")
        if isinstance(made, dict):
            by = made.get("by")
            if by is not None and by not in MADE_BY:
                raise RecordError(
                    f"media「{name}」的字段 made.by「{by}」不认识；可选 {', '.join(MADE_BY)}。"
                )
            if by == "film":
                ver = made.get("version")
                if not isinstance(ver, str) or not ver.strip():
                    raise RecordError(
                        f"media「{name}」的字段 made.by 是 film 时必须带 version（从哪一版成片截的）。"
                    )

    shots = record.get("shots") or {}
    for sid, sdef in shots.items():
        if not isinstance(sdef, dict):
            raise RecordError(f"镜头「{sid}」必须是 JSON 对象；请检查 shots。")
        takes = sdef.get("takes", {})
        if not isinstance(takes, dict):
            raise RecordError(f"镜头「{sid}」的字段 takes 必须是 JSON 对象。")
        for key, take in takes.items():
            if not isinstance(take, dict):
                raise RecordError(f"镜头「{sid}」的拍法「{key}」必须是 JSON 对象。")
            tone = take.get("tone")
            if tone is not None:
                if not isinstance(tone, dict):
                    raise RecordError(
                        f"镜头「{sid}」拍法「{key}」的字段 tone 必须是 "
                        "{gain:[r,g,b], offset:[r,g,b]} 对象。"
                    )
                for fld in ("gain", "offset"):
                    vals = tone.get(fld)
                    if (not isinstance(vals, list) or len(vals) != 3
                            or any(not isinstance(v, (int, float)) or isinstance(v, bool)
                                   or not math.isfinite(float(v)) for v in vals)):
                        raise RecordError(
                            f"镜头「{sid}」拍法「{key}」的字段 tone.{fld} 必须是三个有限数，"
                            f"现在是 {vals!r}。"
                        )
            screen = take.get("screen")
            if screen is not None:
                if not isinstance(screen, dict):
                    raise RecordError(f"镜头「{sid}」拍法「{key}」的字段 screen 必须是对象或 null。")
                sm = screen.get("media")
                if not isinstance(sm, str) or not sm:
                    raise RecordError(f"镜头「{sid}」拍法「{key}」的 screen.media 必须是原件名。")
                if sm not in media_map:
                    raise RecordError(
                        f"镜头「{sid}」拍法「{key}」的 screen.media「{sm}」不在 media 里；先 media add。"
                    )
                offs = screen.get("offscreen")
                if offs is not None:
                    if not isinstance(offs, list):
                        raise RecordError(
                            f"镜头「{sid}」拍法「{key}」的 screen.offscreen 必须是列表。"
                        )
                    for idx, off in enumerate(offs):
                        if not isinstance(off, dict):
                            raise RecordError(
                                f"镜头「{sid}」拍法「{key}」的 screen.offscreen[{idx}] 必须是对象。"
                            )
                        om = off.get("media")
                        if not isinstance(om, str) or not om or om not in media_map:
                            raise RecordError(
                                f"镜头「{sid}」拍法「{key}」的 screen.offscreen[{idx}].media"
                                f"「{om}」不在 media 里。"
                            )
            plate = take.get("plate")
            if plate is None:
                continue
            if not isinstance(plate, dict):
                raise RecordError(f"镜头「{sid}」拍法「{key}」的字段 plate 必须是对象或 null。")
            mname = plate.get("media")
            if mname not in media_map:
                raise RecordError(
                    f"镜头「{sid}」拍法「{key}」的字段 plate.media「{mname}」不在 media 里；"
                    "先 media add 登记原件。"
                )
            pin, pout = plate.get("in"), plate.get("out")
            for fld, val in (("in", pin), ("out", pout)):
                if not _is_int(val) or val < 0:
                    raise RecordError(
                        f"镜头「{sid}」拍法「{key}」的字段 plate.{fld} 必须是非负整数，现在是 {val!r}。"
                    )
            if not (0 <= pin < pout):
                raise RecordError(
                    f"镜头「{sid}」拍法「{key}」的字段 plate.in/plate.out 必须满足 0 <= in < out，"
                    f"现在是 in={pin}，out={pout}。"
                )
            mframes = media_map[mname]["frames"]
            if pout > mframes:
                raise RecordError(
                    f"镜头「{sid}」拍法「{key}」的字段 plate.out={pout} 超出原件「{mname}」的"
                    f" {mframes} 帧；把区间改在原件里。"
                )

    seq = record.get("sequence")
    if seq is None:
        seq = []
    if not isinstance(seq, list):
        raise RecordError("字段 sequence 必须是列表。")
    seen = set()
    seq_uses = {}
    for idx, use in enumerate(seq, 1):
        if not isinstance(use, dict):
            raise RecordError(f"sequence 第 {idx} 项必须是 JSON 对象。")
        sid = use.get("shot")
        if not isinstance(sid, str) or sid not in shots:
            raise RecordError(
                f"sequence 第 {idx} 项的镜头「{sid}」不存在于 shots；先 shot add 建镜头。"
            )
        if sid in seen:
            raise RecordError(
                f"sequence 里的镜头「{sid}」出现了不止一次；这一版每镜只能在片中一次，"
                "请 drop 掉多余的。"
            )
        seen.add(sid)
        seq_uses[sid] = use
        tkey = use.get("take")
        takes = shots[sid].get("takes", {})
        if tkey not in takes:
            raise RecordError(
                f"镜头「{sid}」的字段 take「{tkey}」不在它的 takes 里；先用 take add 加一种拍法。"
            )
        plate = takes[tkey].get("plate")
        if plate is None:
            raise RecordError(
                f"镜头「{sid}」选用的拍法「{tkey}」是占位（plate 为 null），不能进 sequence；"
                "等片子回来 take fill 填上再选用。"
            )
        for fld in ("in", "out"):
            val = use.get(fld)
            if not _is_int(val) or val < 0:
                raise RecordError(
                    f"镜头「{sid}」的字段 {fld} 必须是非负整数，现在是 {val!r}；请修正 sequence。"
                )
        length = use.get("len")
        if not _is_int(length) or length < 1:
            raise RecordError(
                f"镜头「{sid}」的字段 len 必须是 >= 1 的整数，现在是 {length!r}；请修正 sequence。"
            )
        hold = use.get("hold", 0)
        if not _is_int(hold) or hold < 0:
            raise RecordError(
                f"镜头「{sid}」的字段 hold 必须是非负整数，现在是 {hold!r}；请修正 sequence。"
            )
        pin, pout = use["in"], use["out"]
        plen = plate["out"] - plate["in"]
        if not (0 <= pin < pout <= plen):
            raise RecordError(
                f"镜头「{sid}」的字段 in/out 取帧越界：in={pin}，out={pout}；"
                f"拍法「{tkey}」可用的拍法内偏移是 0 <= in < out <= {plen}，请改 in/out。"
            )

    owner = record.get("owner")
    if owner is None:
        owner = []
    if not isinstance(owner, list):
        raise RecordError("字段 owner 必须是列表。")
    owner_take = {}
    for idx, op in enumerate(owner, 1):
        if not isinstance(op, dict):
            raise RecordError(f"owner 第 {idx} 条必须是 JSON 对象。")
        kind = op.get("op")
        if kind not in ("move", "take", "trim", "set"):
            raise RecordError(
                f"owner 第 {idx} 条的 op「{kind}」不认识；只支持 move、take、trim、set。"
            )
        sid = op.get("shot")
        if kind in ("move", "take", "trim") and not isinstance(sid, str):
            raise RecordError(f"owner 第 {idx} 条（{kind}）的字段 shot 必须是镜头 id。")
        if kind in ("take", "trim"):
            for fld in ("in", "out"):
                val = op.get(fld)
                if not _is_int(val) or val < 0:
                    raise RecordError(
                        f"镜头「{sid}」owner 第 {idx} 条（{kind}）的字段 {fld} 必须是非负整数，"
                        f"现在是 {val!r}。"
                    )
            length = op.get("len")
            if not _is_int(length) or length < 1:
                raise RecordError(
                    f"镜头「{sid}」owner 第 {idx} 条（{kind}）的字段 len 必须是 >= 1 的整数，"
                    f"现在是 {length!r}。"
                )
            hold = op.get("hold", 0)
            if not _is_int(hold) or hold < 0:
                raise RecordError(
                    f"镜头「{sid}」owner 第 {idx} 条（{kind}）的字段 hold 必须是非负整数，"
                    f"现在是 {hold!r}。"
                )
            if not (op["in"] < op["out"]):
                raise RecordError(
                    f"镜头「{sid}」owner 第 {idx} 条（{kind}）的字段 in/out 必须满足 in < out，"
                    f"现在是 in={op['in']}，out={op['out']}。"
                )
            if kind == "take":
                tkey = op.get("take")
                if sid in shots:
                    takes = shots[sid].get("takes", {})
                    if tkey not in takes:
                        raise RecordError(
                            f"镜头「{sid}」owner 第 {idx} 条（take）的拍法「{tkey}」不存在。"
                        )
                    if takes[tkey].get("plate") is None:
                        raise RecordError(
                            f"镜头「{sid}」owner 第 {idx} 条（take）选用了占位拍法「{tkey}」。"
                        )
                    owner_take[sid] = tkey
            if sid in shots and sid in seq_uses:
                tkey = owner_take.get(sid, seq_uses[sid].get("take"))
                takes = shots[sid].get("takes", {})
                if tkey in takes:
                    plate = takes[tkey].get("plate")
                    if plate is not None:
                        plen = plate["out"] - plate["in"]
                        if op["out"] > plen:
                            raise RecordError(
                                f"镜头「{sid}」owner 第 {idx} 条（{kind}）的字段 out={op['out']} "
                                f"超出拍法「{tkey}」的可用长度 {plen}。"
                            )
        elif kind == "move":
            after = op.get("after")
            if after is not None and not isinstance(after, str):
                raise RecordError(f"镜头「{sid}」owner 第 {idx} 条（move）的字段 after 必须是镜头 id 或 null。")
        elif kind == "set":
            key = op.get("key")
            if not isinstance(key, str) or not key:
                raise RecordError(f"owner 第 {idx} 条（set）的字段 key 必须是非空字符串。")


def _apply_set_path(look, sound, key, value, problems):
    if not isinstance(key, str) or not key:
        problems.append("owner 里的 set 缺少 key，这一条不生效")
        return
    parts = key.split(".")
    if parts[0] == "look":
        root = look
    elif parts[0] == "sound":
        root = sound
    else:
        problems.append(f"owner 里的 set 键「{key}」不在 look 或 sound 下，这一条不生效")
        return
    if any(not p for p in parts):
        problems.append(f"owner 里的 set 键「{key}」格式不对，这一条不生效")
        return
    if len(parts) == 1:
        if isinstance(value, dict):
            root.clear()
            root.update(copy.deepcopy(value))
        else:
            problems.append(f"owner 里的 set 键「{key}」的值必须是对象，这一条不生效")
        return
    cur = root
    for part in parts[1:-1]:
        nxt = cur.get(part)
        if not isinstance(nxt, dict):
            nxt = {}
            cur[part] = nxt
        cur = nxt
    cur[parts[-1]] = copy.deepcopy(value)


def effective(record):
    """第 2 节生效算法：sequence 依次重放 owner 的 move，owner 的 take/trim/set 覆盖。"""
    seq = record.get("sequence") or []
    seq_by_shot = {u.get("shot"): u for u in seq if isinstance(u, dict)}
    owner = record.get("owner") or []
    order = [u.get("shot") for u in seq if isinstance(u, dict)]
    problems = []

    for op in owner:
        if not isinstance(op, dict) or op.get("op") != "move":
            continue
        shot = op.get("shot")
        after = op.get("after")
        if shot not in order:
            problems.append(f"owner 里的 move 指向不存在的镜头「{shot}」，这一条不生效")
            continue
        if after is not None and after not in order:
            problems.append(
                f"owner 里的 move 把镜头「{shot}」放到不存在的镜头「{after}」后面，这一条不生效"
            )
            continue
        if after == shot:
            continue
        order.remove(shot)
        if after is None:
            order.insert(0, shot)
        else:
            order.insert(order.index(after) + 1, shot)

    take_overrides = {}
    timing_overrides = {}
    look = copy.deepcopy(record.get("look") or {})
    sound = copy.deepcopy(record.get("sound") or {})
    for op in owner:
        if not isinstance(op, dict):
            continue
        kind = op.get("op")
        if kind == "take":
            sid = op.get("shot")
            take_overrides[sid] = op.get("take")
            timing_overrides[sid] = {k: op.get(k, 0) for k in ("in", "out", "len", "hold")}
        elif kind == "trim":
            sid = op.get("shot")
            timing_overrides[sid] = {k: op.get(k, 0) for k in ("in", "out", "len", "hold")}
        elif kind == "set":
            _apply_set_path(look, sound, op.get("key"), op.get("value"), problems)

    shots = record.get("shots") or {}
    out_seq = []
    start = 0
    for sid in order:
        base = seq_by_shot.get(sid)
        if base is None:
            continue
        take_key = take_overrides.get(sid, base.get("take"))
        timing = timing_overrides.get(sid)
        if timing is None:
            timing = {
                "in": base.get("in"),
                "out": base.get("out"),
                "len": base.get("len"),
                "hold": base.get("hold", 0),
            }
        else:
            timing = dict(timing)
        tdef = (shots.get(sid) or {}).get("takes", {}).get(take_key)
        plate = None
        if isinstance(tdef, dict):
            raw_plate = tdef.get("plate")
            if isinstance(raw_plate, dict):
                plate = copy.deepcopy(raw_plate)
            else:
                problems.append(f"镜头「{sid}」生效的拍法「{take_key}」还是占位（plate 为 null），不能取帧")
        else:
            problems.append(f"镜头「{sid}」生效的拍法「{take_key}」不存在")
        length = timing.get("len", 1)
        hold = timing.get("hold", 0) or 0
        frames = length + hold
        item = {
            "shot": sid,
            "take": take_key,
            "in": timing.get("in"),
            "out": timing.get("out"),
            "len": length,
            "hold": hold,
            "frames": frames,
            "start": start,
            "end": start + frames,
        }
        if plate is not None:
            item["plate"] = plate
        start += frames
        out_seq.append(item)
    return {
        "sequence": out_seq,
        "look": look,
        "sound": sound,
        "format": copy.deepcopy(record.get("format")),
        "problems": problems,
    }


def source_frame(use, j):
    """第 2 节取帧公式：拍法内偏移按下取整，之后 hold 帧停在最后取到的帧。"""
    if not _is_int(j) or j < 0:
        raise RecordError(f"取帧序号 j 必须是非负整数，现在是 {j!r}。")
    pin = use.get("in")
    pout = use.get("out")
    length = use.get("len")
    hold = use.get("hold", 0) or 0
    if not _is_int(length) or length < 1:
        raise RecordError(f"取帧的长度 len 必须是 >= 1 的整数，现在是 {length!r}。")
    if not _is_int(pin) or not _is_int(pout) or not (0 <= pin < pout):
        raise RecordError(f"取帧的 in/out 必须是满足 0 <= in < out 的整数，现在是 in={pin!r}，out={pout!r}。")
    if not _is_int(hold) or hold < 0:
        raise RecordError(f"取帧的 hold 必须是非负整数，现在是 {hold!r}。")
    if j >= length + hold:
        raise RecordError(
            f"取帧序号 j={j} 越界：这一次使用只有 len+hold={length + hold} 帧（0..{length + hold - 1}）。"
        )
    plate = use.get("plate")
    if isinstance(plate, dict):
        base = plate.get("in", 0)
    elif "plate_in" in use:
        base = use["plate_in"]
    else:
        base = 0
    if j < length:
        offset = pin + (j * (pout - pin)) // length
    else:
        offset = pin + ((length - 1) * (pout - pin)) // length
    return base + offset


def _load_json_file(path, label):
    try:
        text = Path(path).read_text(encoding="utf-8")
    except FileNotFoundError:
        raise RecordError(f"找不到{label}：{path}")
    except OSError as exc:
        raise RecordError(f"读不了{label} {path}：{exc}")
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RecordError(f"{label}不是合法 JSON：{path}（{exc}）")


def _load_valid(path):
    rec = load(path)
    validate(rec)
    return rec


def _load_hashes(project, hashes_arg):
    path = _resolve_input(project, hashes_arg)
    data = _load_json_file(path, "哈希文件")
    if not isinstance(data, dict):
        raise RecordError(
            f"哈希文件必须是 JSON 对象（镜头 id → {{sha256, final}}）：{path}"
        )
    for sid, val in data.items():
        if not isinstance(val, dict):
            raise RecordError(
                f"哈希文件里镜头「{sid}」要写成 {{\"sha256\": …, \"final\": …}} 两个哈希，"
                f"现在是 {val!r}；请更新哈希文件格式。"
            )
        sha = val.get("sha256")
        if not isinstance(sha, str) or not sha:
            raise RecordError(f"哈希文件里镜头「{sid}」缺少 sha256（单镜合成哈希）。")
        fin = val.get("final")
        if "final" in val and fin is not None and (not isinstance(fin, str) or not fin):
            raise RecordError(f"哈希文件里镜头「{sid}」的 final 要写字符串或留空。")
    return data


def _hash_sha(hashes, sid):
    val = hashes.get(sid) if isinstance(hashes, dict) else None
    if isinstance(val, dict):
        sha = val.get("sha256")
        return sha if isinstance(sha, str) and sha else None
    if isinstance(val, str) and val:
        return val
    return None


def _hash_final(hashes, sid):
    val = hashes.get(sid) if isinstance(hashes, dict) else None
    if isinstance(val, dict):
        fin = val.get("final")
        return fin if isinstance(fin, str) and fin else None
    return None


def _all_shots_registered(because):
    if not isinstance(because, dict):
        return False
    return any(bool(because.get(k)) for k in ALL_SHOTS_ALIASES)


def _mark_because(rec, scope, token):
    if not isinstance(token, str) or not token.strip():
        raise RecordError("必须写 --because <id>：注明这一处改动是因为哪条意见或哪张改动单。")
    version = rec.setdefault("version", {})
    if not isinstance(version, dict):
        raise RecordError("记录里的 version 必须是 JSON 对象。")
    because = version.setdefault("because", {})
    if not isinstance(because, dict):
        raise RecordError("记录里的 version.because 必须是 JSON 对象。")
    items = because.setdefault(scope, [])
    if not isinstance(items, list):
        items = []
        because[scope] = items
    if token not in items:
        items.append(token)


def _need_because(args, command):
    val = getattr(args, "because", None)
    if not isinstance(val, str) or not val.strip():
        raise RecordError(f"命令 {command} 必须带 --because <id>：写清这一处改动是因为哪条意见。")
    return val


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _sha256_path(path):
    if path.is_dir():
        files = [p for p in path.rglob("*") if p.is_file()]
        files.sort(key=lambda p: p.relative_to(path).as_posix())
        outer = hashlib.sha256()
        for f in files:
            outer.update(_sha256_file(f).encode("ascii"))
        return outer.hexdigest()
    return _sha256_file(path)


def _keys_overlap(a, b):
    if a == b:
        return True
    return a.startswith(b + ".") or b.startswith(a + ".")


def _require_release(rec, args, shot=None, kinds=(), key=None, what=""):
    owner = rec.get("owner") or []
    blocks = []
    for op in owner:
        if not isinstance(op, dict):
            continue
        if shot is not None:
            if op.get("shot") == shot and op.get("op") in kinds:
                blocks.append(op)
        elif key is not None:
            if op.get("op") == "set" and _keys_overlap(str(op.get("key", "")), key):
                blocks.append(op)
    if not blocks:
        return
    release = getattr(args, "release", None)
    if not isinstance(release, str) or not release.strip():
        target = f"镜头「{shot}」的{what}" if shot is not None else f"全片设置「{key}」"
        raise RecordError(
            f"{target}：{LOCK_PROMPT}（owner 里有记录）。要改请另带 --release <意见 id>。"
        )
    block_ids = {id(op) for op in blocks}
    rec["owner"] = [op for op in owner if id(op) not in block_ids]


def _parse_keep(items):
    if items is None:
        return []
    if len(items) == 1 and items[0].strip().startswith("["):
        try:
            val = json.loads(items[0])
            if isinstance(val, list) and all(isinstance(x, str) for x in val):
                return val
        except json.JSONDecodeError:
            pass
    return list(items)


def _parse_size(text):
    if isinstance(text, str):
        s = text.strip()
        s = s.replace("×", "x").replace("X", "x").replace(",", " ")
        s = s.replace("[", "").replace("]", "")
        parts = s.replace("x", " ").split()
        if len(parts) == 2:
            try:
                w, h = int(parts[0]), int(parts[1])
                if w > 0 and h > 0:
                    return [w, h]
            except ValueError:
                pass
    raise RecordError(f"--size 要写成 1920x1080（宽x高），现在是 {text!r}。")


def _find_prev_usage(prev, shot, take_key):
    """上一次在片中用这种拍法的取法。prev 可以是一版快照，也可以是由近到远的一串快照。"""
    if prev is None:
        return None
    chain = prev if isinstance(prev, list) else [prev]
    for snap in chain:
        eff = effective(snap)
        for use in reversed(eff["sequence"]):
            if use.get("shot") == shot and use.get("take") == take_key:
                return {k: use[k] for k in ("in", "out", "len", "hold")}
    return None


def _snapshot_chain(project, prev):
    """从 prev 起沿 version.parent 往回读已封存的快照，由近到远。"""
    chain, seen = [], set()
    snap = prev
    while snap is not None:
        chain.append(snap)
        version = snap.get("version") or {}
        seen.add(version.get("label"))
        parent = version.get("parent")
        if not parent or parent in seen:
            break
        path = version_path(project, parent)
        if not path.is_file():
            break
        snap = _load_json_file(path, "更早的快照")
    return chain


def _moved_shots(prev_order, curr_order, common, prev_hashes, hashes, owner_moved):
    """上一版和这一版都有的镜头里，去掉前后顺序没变的最长子序列，剩下的是只挪了位置的。"""
    prev_common = [s for s in prev_order if s in common]
    curr_common = [s for s in curr_order if s in common]
    n, m = len(prev_common), len(curr_common)

    def bonus(sid):
        # 内容变了的优先留在子序列里（它记 content），其次优先留不是他亲手挪的（让 owner move 的记 moved）。
        b = 0
        if prev_hashes.get(sid) != hashes.get(sid):
            b += 2
        if sid not in owner_moved:
            b += 1
        return b

    dp = [[(0, 0)] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            best = max(dp[i + 1][j], dp[i][j + 1])
            if prev_common[i] == curr_common[j]:
                nxt = dp[i + 1][j + 1]
                cand = (nxt[0] + 1, nxt[1] + bonus(prev_common[i]))
                if cand > best:
                    best = cand
            dp[i][j] = best
    kept = set()
    i = j = 0
    while i < n and j < m:
        if prev_common[i] == curr_common[j]:
            nxt = dp[i + 1][j + 1]
            cand = (nxt[0] + 1, nxt[1] + bonus(prev_common[i]))
            if cand == dp[i][j]:
                kept.add(prev_common[i])
                i += 1
                j += 1
                continue
        if dp[i + 1][j] == dp[i][j]:
            i += 1
        else:
            j += 1
    return set(prev_common) - kept


def check(record, prev, hashes):
    """封存前的检查；返回违规句子列表（空 = 通过）。"""
    prev_result = prev.get("result") if isinstance(prev, dict) else None
    prev_cut = prev_result.get("cut") if isinstance(prev_result, dict) else None
    if not isinstance(prev_cut, list):
        raise RecordError("上一版快照没有 result.cut，不能核对哪一镜变了；请给封存后的快照。")
    prev_hashes = {}
    prev_order = []
    for item in prev_cut:
        if isinstance(item, dict):
            sid = item.get("shot")
            prev_order.append(sid)
            prev_hashes[sid] = item.get("sha256")
    curr_eff = effective(record)
    curr_order = [u["shot"] for u in curr_eff["sequence"]]
    curr_set = set(curr_order)
    prev_set = set(prev_order)
    because = (record.get("version") or {}).get("because") or {}
    if not isinstance(because, dict):
        because = {}

    all_shots = _all_shots_registered(because)

    def registered(scope):
        if scope == "film":
            return bool(because.get("film"))
        return all_shots or bool(because.get(scope))

    violations = []
    for sid in curr_order:
        h = _hash_sha(hashes, sid)
        if not isinstance(h, str) or not h:
            violations.append(
                f"镜头「{sid}」缺少这一版的单镜合成哈希；请检查 --hashes 文件里有没有这一镜。"
            )
            continue
        if sid not in prev_hashes:
            if not registered(sid):
                violations.append(
                    f"镜头「{sid}」是新增的，但 version.because 里没有登记它；"
                    "请写明是因为哪条意见或哪张改动单。"
                )
        elif prev_hashes[sid] != h:
            if not registered(sid):
                violations.append(
                    f"镜头「{sid}」的合成哈希变了（上一版 {prev_hashes[sid]}，这一版 {h}），"
                    "但 version.because 里没有登记它；请写明是因为哪条意见或哪张改动单。"
                )
    for sid in prev_order:
        if sid not in curr_set and not registered(sid):
            violations.append(
                f"镜头「{sid}」这一版删掉了，但 version.because 里没有登记它；"
                "请写明是因为哪条意见或哪张改动单。"
            )
    prev_remaining = [s for s in prev_order if not registered(s)]
    curr_remaining = [s for s in curr_order if not registered(s)]
    if prev_remaining != curr_remaining:
        diff_shot = None
        for a, b in zip(prev_remaining, curr_remaining):
            if a != b:
                diff_shot = b
                break
        if diff_shot is None:
            diff_shot = next(
                (s for s in curr_remaining if s not in prev_remaining),
                next((s for s in prev_remaining if s not in curr_remaining), "?"),
            )
        violations.append(
            f"没在 because 登记的镜头顺序变了（镜头「{diff_shot}」的位置不对）："
            f"上一版 {prev_remaining}，这一版 {curr_remaining}；请把动到的镜头登记进 version.because。"
        )
    for field in ("look", "sound", "format"):
        if prev.get(field) != record.get(field):
            if not registered("film"):
                violations.append(
                    f"全片设置 {field} 变了，但 version.because 里没有「film」这一项；"
                    "请在 because 的 film 下登记理由。"
                )
    return violations


def _apply_sheet(rec, sheet, prev):
    if not isinstance(sheet, dict):
        raise RecordError("改动单必须是 JSON 对象。")
    request = sheet.get("request")
    if not isinstance(request, str) or not request.strip():
        raise RecordError("改动单缺少 request id；Host 写的改动单要带 request。")
    base = sheet.get("base")
    parent = (rec.get("version") or {}).get("parent")
    if base != parent:
        raise RecordError(
            f"改动单的 base「{base}」不等于正本的 version.parent「{parent}」；"
            "他不是对着最新一版改的，整张退回。"
        )
    film = sheet.get("film")
    if film is not None and rec.get("film") is not None and film != rec.get("film"):
        raise RecordError(
            f"改动单的 film「{film}」不是这份记录的「{rec.get('film')}」；整张退回。"
        )
    ops = sheet.get("ops")
    if not isinstance(ops, list):
        raise RecordError("改动单的 ops 必须是列表；整张退回。")

    work = copy.deepcopy(rec)
    owner = work.setdefault("owner", [])
    seq = work.get("sequence") or []
    shots = work.get("shots") or {}
    affected = set()

    for num, op in enumerate(ops, 1):
        if not isinstance(op, dict):
            raise RecordError(f"改动单第 {num} 条不是 JSON 对象；整张退回。")
        kind = op.get("op")
        shot_ids = [u.get("shot") for u in seq if isinstance(u, dict)]
        if kind == "move":
            shot = op.get("shot")
            if not isinstance(shot, str) or shot not in shot_ids:
                raise RecordError(
                    f"改动单第 {num} 条（move）：镜头「{shot}」不在 sequence 里，落不了；整张退回。"
                )
            after = op.get("after")
            if after is not None:
                if after == shot:
                    raise RecordError(
                        f"改动单第 {num} 条（move）：after 不能是镜头自己「{shot}」；整张退回。"
                    )
                if after not in shot_ids:
                    raise RecordError(
                        f"改动单第 {num} 条（move）：要放到镜头「{after}」后面，"
                        f"但「{after}」不在 sequence 里，落不了；整张退回。"
                    )
            work["owner"] = [
                o for o in owner
                if not (isinstance(o, dict) and o.get("op") == "move" and o.get("shot") == shot)
            ]
            owner = work["owner"]
            owner.append({"op": "move", "shot": shot, "after": after, "req": request})
            affected.add(shot)
        elif kind == "take":
            shot = op.get("shot")
            take_key = op.get("take")
            if not isinstance(shot, str) or shot not in shots:
                raise RecordError(
                    f"改动单第 {num} 条（take）：镜头「{shot}」不存在；整张退回。"
                )
            if not isinstance(take_key, str) or take_key not in shots[shot].get("takes", {}):
                raise RecordError(
                    f"改动单第 {num} 条（take）：镜头「{shot}」没有拍法「{take_key}」；整张退回。"
                )
            take_def = shots[shot]["takes"][take_key]
            plate = take_def.get("plate")
            if plate is None:
                raise RecordError(
                    f"改动单第 {num} 条（take）：镜头「{shot}」的拍法「{take_key}」还是占位"
                    "（plate 为 null），不能选用；整张退回。"
                )
            if shot not in shot_ids:
                raise RecordError(
                    f"改动单第 {num} 条（take）：镜头「{shot}」不在 sequence 里，落不了；整张退回。"
                )
            timing = _find_prev_usage(prev, shot, take_key)
            if timing is None:
                plen = plate["out"] - plate["in"]
                timing = {"in": 0, "out": plen, "len": plen, "hold": 0}
            work["owner"] = [
                o for o in owner
                if not (
                    isinstance(o, dict)
                    and o.get("shot") == shot
                    and o.get("op") in ("take", "trim")
                )
            ]
            owner = work["owner"]
            owner.append({
                "op": "take",
                "shot": shot,
                "take": take_key,
                "in": timing["in"],
                "out": timing["out"],
                "len": timing["len"],
                "hold": timing["hold"],
                "req": request,
            })
            affected.add(shot)
        elif kind == "trim":
            shot = op.get("shot")
            if not isinstance(shot, str) or shot not in shot_ids:
                raise RecordError(
                    f"改动单第 {num} 条（trim）：镜头「{shot}」不在 sequence 里，落不了；整张退回。"
                )
            head = op.get("head", 0)
            tail = op.get("tail", 0)
            if not _is_int(head) or not _is_int(tail):
                raise RecordError(
                    f"改动单第 {num} 条（trim）：镜头「{shot}」的 head/tail 必须是整数；整张退回。"
                )
            if "hold" in op and op["hold"] is not None:
                new_hold = op["hold"]
                if not _is_int(new_hold) or new_hold < 0:
                    raise RecordError(
                        f"改动单第 {num} 条（trim）：镜头「{shot}」的 hold 必须是非负整数；整张退回。"
                    )
            else:
                new_hold = None
            eff = effective(work)
            cur = next((u for u in eff["sequence"] if u["shot"] == shot), None)
            if cur is None or "plate" not in cur:
                raise RecordError(
                    f"改动单第 {num} 条（trim）：镜头「{shot}」现在没有可用的拍法，落不了；整张退回。"
                )
            length = cur["len"]
            span = cur["out"] - cur["in"]
            new_len = length + head + tail
            if new_len < 1:
                raise RecordError(
                    f"改动单第 {num} 条（trim）：镜头「{shot}」头 {head}、尾 {tail} 帧改完只剩"
                    f" {new_len} 帧，至少要留 1 帧；整张退回。"
                )
            # 换算：把他在成片里看到的头尾帧数，按当前快慢 span/len 反推回拍法内偏移。
            # 头用公式 floor(t0 * span / len)（t0 = -head，加回时为负，即向上取整）；
            # 尾去掉向下取整、加回向上取整；与 room 的 floor(可用源帧 * len / span) 对齐。
            t0 = -head
            new_in = cur["in"] + (t0 * span) // length
            if tail >= 0:
                delta = (tail * span + length - 1) // length
            else:
                delta = -((-tail * span) // length)
            new_out = cur["out"] + delta
            if new_hold is None:
                new_hold = cur["hold"]
            plen = cur["plate"]["out"] - cur["plate"]["in"]
            if not (0 <= new_in < new_out <= plen):
                raise RecordError(
                    f"改动单第 {num} 条（trim）：镜头「{shot}」头 {head}、尾 {tail} 帧换算后"
                    f" in={new_in}，out={new_out}，超出拍法可用区间 0..{plen}；整张退回。"
                )
            work["owner"] = [
                o for o in owner
                if not (isinstance(o, dict) and o.get("shot") == shot and o.get("op") == "trim")
            ]
            owner = work["owner"]
            owner.append({
                "op": "trim",
                "shot": shot,
                "in": new_in,
                "out": new_out,
                "len": new_len,
                "hold": new_hold,
                "req": request,
            })
            affected.add(shot)
        elif kind == "set":
            key = op.get("key")
            if not isinstance(key, str) or not key:
                raise RecordError(
                    f"改动单第 {num} 条（set）：缺少 key；整张退回。"
                )
            parts = key.split(".")
            if not parts or parts[0] not in ("look", "sound") or any(not p for p in parts):
                raise RecordError(
                    f"改动单第 {num} 条（set）：key「{key}」只能改 look 或 sound 里的一项；整张退回。"
                )
            work["owner"] = [
                o for o in owner
                if not (
                    isinstance(o, dict)
                    and o.get("op") == "set"
                    and o.get("key") == key
                )
            ]
            owner = work["owner"]
            owner.append({
                "op": "set",
                "key": key,
                "value": copy.deepcopy(op.get("value")),
                "req": request,
            })
            affected.add("film")
        else:
            raise RecordError(
                f"改动单第 {num} 条：不认识的 op「{kind}」；只支持 move、take、trim、set，整张退回。"
            )

    validate(work)
    for scope in sorted(affected, key=lambda s: (s == "film", str(s))):
        _mark_because(work, scope, request)
    return work


def cmd_new(args):
    project = _project_root(args.project)
    fps = args.fps
    if fps is not None and (not _is_int(fps) or fps <= 0):
        raise RecordError(f"--fps 必须是正整数，现在是 {fps!r}。")
    size = _parse_size(args.size) if args.size not in (None, "") else None
    parent = args.parent if args.parent not in (None, "") else None
    film = args.film if args.film not in (None, "") else None
    rec = {
        "record": RECORD_FORMAT,
        "film": film,
        "version": {"label": None, "parent": parent, "sealed": None, "because": {}},
        "format": {"fps": fps, "size": size},
        "look": {},
        "sound": {},
        "media": {},
        "shots": {},
        "sequence": [],
        "owner": [],
    }
    validate(rec)
    target = project / "edit" / "record.json"
    lock_path = project / "edit" / "record.lock"
    with _file_lock(lock_path):
        if target.exists():
            raise RecordError(
                f"记录已存在：{target}；要改请用导演命令，要新开请换一个项目目录。"
            )
        _write_json_unlocked(target, rec)
    print(f"已新建记录：{target}")
    return 0


def cmd_media_add(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "media add")
    name = args.name
    if not isinstance(name, str) or not name:
        raise RecordError("media add 要带原件名。")
    if name in rec.setdefault("media", {}):
        raise RecordError(f"原件「{name}」已存在；media 只增不改，同名已存在就拒。")
    frames = args.frames
    if not _is_int(frames) or frames < 0:
        raise RecordError(f"原件「{name}」的 --frames 必须是非负整数，现在是 {frames!r}。")
    made = None
    if args.made is not None:
        try:
            made = json.loads(args.made)
        except json.JSONDecodeError as exc:
            raise RecordError(f"--made 不是合法 JSON：{exc}")
        if made is not None and not isinstance(made, dict):
            raise RecordError("--made 必须是 JSON 对象或 null。")
    src = _resolve_input(project, args.file)
    if not src.exists():
        raise RecordError(f"原件文件不存在：{src}；先把文件放进项目或检查路径。")
    sha = _sha256_path(src)
    rel = _rel_to_project(src, project)
    rec["media"][name] = {"file": rel, "sha256": sha, "frames": frames, "made": made}
    _mark_because(rec, "film", because)
    validate(rec)
    save(rec, project)
    print(f"已登记原件「{name}」：{sha}")
    return 0


def cmd_shot_add(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "shot add")
    sid = args.shot
    shots = rec.setdefault("shots", {})
    if not isinstance(sid, str) or not sid:
        raise RecordError("shot add 要带镜头 id。")
    if sid in shots:
        raise RecordError(f"镜头「{sid}」已存在；改它的意图用 shot set，不要重复 add。")
    shots[sid] = {
        "intent": args.intent if args.intent is not None else "",
        "keep": _parse_keep(args.keep),
        "caption": args.caption if args.caption is not None else "",
        "takes": {},
    }
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def cmd_shot_set(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "shot set")
    sid = args.shot
    shots = rec.setdefault("shots", {})
    if sid not in shots:
        raise RecordError(f"镜头「{sid}」不存在；先 shot add 建镜头。")
    if args.intent is None and args.keep is None and args.caption is None:
        raise RecordError("shot set 至少要改 intent、keep、caption 里的一项。")
    if args.intent is not None:
        shots[sid]["intent"] = args.intent
    if args.keep is not None:
        shots[sid]["keep"] = _parse_keep(args.keep)
    if args.caption is not None:
        shots[sid]["caption"] = args.caption
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def _plate_from_args(rec, args, shot, take):
    has_any = args.media is not None or args.in_ is not None or args.out is not None
    if not has_any:
        return None
    if args.media is None or args.in_ is None or args.out is None:
        raise RecordError(
            f"镜头「{shot}」拍法「{take}」要填 plate 就得同时给 --media、--in、--out；占位请三个都不给。"
        )
    media_map = rec.get("media") or {}
    if args.media not in media_map:
        raise RecordError(
            f"镜头「{shot}」拍法「{take}」的 --media「{args.media}」还没登记；先 media add。"
        )
    pin, pout = args.in_, args.out
    if not _is_int(pin) or not _is_int(pout) or pin < 0 or pout < 0:
        raise RecordError(
            f"镜头「{shot}」拍法「{take}」的 plate.in/out 必须是非负整数，现在是 in={pin!r}，out={pout!r}。"
        )
    if not (0 <= pin < pout):
        raise RecordError(
            f"镜头「{shot}」拍法「{take}」的 plate 必须满足 0 <= in < out，现在是 in={pin}，out={pout}。"
        )
    frames = media_map[args.media]["frames"]
    if pout > frames:
        raise RecordError(
            f"镜头「{shot}」拍法「{take}」的 plate.out={pout} 超出原件「{args.media}」的 {frames} 帧；改在原件里。"
        )
    return {"media": args.media, "in": pin, "out": pout}


def _parse_screen_arg(project, raw, shot, take):
    if raw is None:
        return None
    text = str(raw).strip()
    if text.startswith("{"):
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise RecordError(f"镜头「{shot}」拍法「{take}」的 --screen 不是合法 JSON：{exc}")
    else:
        path = _resolve_input(project, text)
        data = _load_json_file(path, "拍法 screen")
    if not isinstance(data, dict):
        raise RecordError(f"镜头「{shot}」拍法「{take}」的 --screen 必须是 JSON 对象。")
    return data


def _media_file_for(rec, project, media_name):
    m = (rec.get("media") or {}).get(media_name)
    if not isinstance(m, dict) or not m.get("file"):
        return None
    path = _resolve_input(project, m["file"])
    return path if path.exists() else None


def _compute_registration_tone(rec, sid, take_key, project):
    """登记拍法时算一次：只对同一镜正在用的那种拍法。算不了（还没人用/原件读不了/占位）返回 None。"""
    try:
        eff = effective(rec)
        used = next((u for u in eff["sequence"] if u.get("shot") == sid), None)
        if used is None or used.get("take") == take_key:
            return None
        takes = ((rec.get("shots") or {}).get(sid) or {}).get("takes") or {}
        new_take = takes.get(take_key)
        ref_key = used.get("take")
        ref_take = takes.get(ref_key)
        if not isinstance(new_take, dict) or not isinstance(ref_take, dict):
            return None
        new_plate, ref_plate = new_take.get("plate"), ref_take.get("plate")
        if not isinstance(new_plate, dict) or not isinstance(ref_plate, dict):
            return None
        new_path = _media_file_for(rec, project, new_plate.get("media"))
        ref_path = _media_file_for(rec, project, ref_plate.get("media"))
        if new_path is None or ref_path is None:
            return None
        fmt = rec.get("format") or {}
        fps = float(fmt.get("fps") or 24)
        import tone as ctv_tone
        return ctv_tone.align_plate_tone(
            new_path, new_plate, ref_path, ref_plate, fps,
            src_seq_fps=new_take.get("seq_fps"), ref_seq_fps=ref_take.get("seq_fps"),
            ref_tone=ref_take.get("tone"),
            src_label=f"镜头「{sid}」拍法「{take_key}」",
            ref_label=f"镜头「{sid}」拍法「{ref_key}」",
        )
    except Exception:
        return None


def cmd_take_add(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "take add")
    sid, take_key = args.shot, args.take
    shots = rec.setdefault("shots", {})
    if sid not in shots:
        raise RecordError(f"镜头「{sid}」不存在；先 shot add 建镜头。")
    if not isinstance(take_key, str) or not take_key:
        raise RecordError("take add 要带拍法键。")
    takes = shots[sid].setdefault("takes", {})
    if take_key in takes:
        raise RecordError(
            f"镜头「{sid}」的拍法「{take_key}」已存在；拍法只增不改，换新请用一个新的键。"
        )
    plate = _plate_from_args(rec, args, sid, take_key)
    screen = _parse_screen_arg(project, getattr(args, "screen", None), sid, take_key)
    take_def = {"plate": plate}
    if screen is not None:
        take_def["screen"] = screen
    takes[take_key] = take_def
    if not getattr(args, "no_tone", False):
        tone_val = _compute_registration_tone(rec, sid, take_key, project)
        if tone_val is not None:
            take_def["tone"] = tone_val
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def cmd_take_fill(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "take fill")
    sid, take_key = args.shot, args.take
    shots = rec.setdefault("shots", {})
    if sid not in shots:
        raise RecordError(f"镜头「{sid}」不存在；先 shot add 建镜头。")
    takes = shots[sid].get("takes", {})
    if take_key not in takes:
        raise RecordError(
            f"镜头「{sid}」没有拍法「{take_key}」；先用 take add 建占位拍法。"
        )
    if takes[take_key].get("plate") is not None:
        raise RecordError(
            f"镜头「{sid}」的拍法「{take_key}」已经填过（plate 不是 null）；"
            "已填的拍法不许改，请用 take add 加一个新键。"
        )
    if args.media is None or args.in_ is None or args.out is None:
        raise RecordError(
            f"take fill 要给镜头「{sid}」拍法「{take_key}」的 --media、--in、--out。"
        )
    plate = _plate_from_args(rec, args, sid, take_key)
    takes[take_key]["plate"] = plate
    screen = _parse_screen_arg(project, getattr(args, "screen", None), sid, take_key)
    if screen is not None:
        takes[take_key]["screen"] = screen
    if not getattr(args, "no_tone", False):
        tone_val = _compute_registration_tone(rec, sid, take_key, project)
        if tone_val is not None:
            takes[take_key]["tone"] = tone_val
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def _position_args(args, seq, shot):
    after = getattr(args, "after", None)
    first = bool(getattr(args, "first", False))
    if after is not None and first:
        raise RecordError("位置只能选一个：--after <镜头> 或 --first。")
    if after is not None and after == shot:
        raise RecordError(f"--after 不能是镜头自己「{shot}」。")
    if after is not None and after not in [u["shot"] for u in seq if u.get("shot") != shot]:
        raise RecordError(f"--after 的镜头「{after}」不在 sequence 里；先把它放进顺序。")
    return after, first


def _reorder_sequence(seq, shot, after, first):
    item = next(u for u in seq if u["shot"] == shot)
    seq.remove(item)
    if first:
        seq.insert(0, item)
    else:
        idx = next(i for i, u in enumerate(seq) if u["shot"] == after)
        seq.insert(idx + 1, item)


def cmd_use(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "use")
    sid = args.shot
    shots = rec.setdefault("shots", {})
    if sid not in shots:
        raise RecordError(f"镜头「{sid}」不存在；先 shot add 建镜头。")
    seq = rec.setdefault("sequence", [])
    existing = next((u for u in seq if u.get("shot") == sid), None)
    seq_ids = [u.get("shot") for u in seq]
    changing_usage = any(
        getattr(args, name) is not None
        for name in ("take", "in_", "out", "length", "hold")
    )
    repositioning = args.after is not None or bool(args.first)

    if existing is None:
        if args.take is None:
            raise RecordError(
                f"新镜头「{sid}」放进 sequence 要用 --take 指定拍法。"
            )
        if args.after is None and not args.first:
            raise RecordError(
                f"新镜头「{sid}」放进 sequence 要用 --after <镜头> 或 --first。"
            )
        after, first = _position_args(args, seq, sid)
        takes = shots[sid].get("takes", {})
        if args.take not in takes:
            raise RecordError(
                f"镜头「{sid}」没有拍法「{args.take}」；先用 take add 加一种拍法。"
            )
        plate = takes[args.take].get("plate")
        if plate is None:
            raise RecordError(
                f"镜头「{sid}」的拍法「{args.take}」是占位（plate 为 null），不能选用；先 take fill。"
            )
        plen = plate["out"] - plate["in"]
        pin = args.in_ if args.in_ is not None else 0
        pout = args.out if args.out is not None else plen
        length = args.length if args.length is not None else (pout - pin)
        hold = args.hold if args.hold is not None else 0
        entry = {
            "shot": sid,
            "take": args.take,
            "in": pin,
            "out": pout,
            "len": length,
            "hold": hold,
        }
        if first:
            seq.insert(0, entry)
        elif after is None:
            seq.insert(0, entry)
        else:
            idx = next(i for i, u in enumerate(seq) if u["shot"] == after)
            seq.insert(idx + 1, entry)
    else:
        kinds = set()
        if changing_usage:
            kinds.update(("take", "trim"))
        if repositioning:
            kinds.add("move")
        if kinds:
            _require_release(
                rec, args, shot=sid, kinds=kinds, what="取法/长短/位置"
            )
        if repositioning:
            after, first = _position_args(args, seq, sid)
        if args.take is not None:
            if args.take not in shots[sid].get("takes", {}):
                raise RecordError(
                    f"镜头「{sid}」没有拍法「{args.take}」；先用 take add 加一种拍法。"
                )
            existing["take"] = args.take
        if args.in_ is not None:
            existing["in"] = args.in_
        if args.out is not None:
            existing["out"] = args.out
        if args.length is not None:
            existing["len"] = args.length
        if args.hold is not None:
            existing["hold"] = args.hold
        if repositioning:
            after, first = _position_args(args, seq, sid)
            _reorder_sequence(seq, sid, after, first)
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def cmd_order(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "order")
    sid = args.shot
    seq = rec.setdefault("sequence", [])
    if sid not in [u.get("shot") for u in seq]:
        raise RecordError(f"镜头「{sid}」不在 sequence 里；先 use 把它放进顺序。")
    after, first = _position_args(args, seq, sid)
    if after is None and not first:
        raise RecordError(f"order 镜头「{sid}」要带 --after <镜头> 或 --first。")
    _require_release(rec, args, shot=sid, kinds=("move",), what="顺序")
    _reorder_sequence(seq, sid, after, first)
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def cmd_drop(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "drop")
    sid = args.shot
    seq = rec.setdefault("sequence", [])
    if sid not in [u.get("shot") for u in seq]:
        raise RecordError(f"镜头「{sid}」不在 sequence 里，不用 drop。")
    _require_release(
        rec, args, shot=sid, kinds=("move", "take", "trim"), what="使用/位置"
    )
    rec["sequence"] = [u for u in seq if u.get("shot") != sid]
    _mark_because(rec, sid, because)
    validate(rec)
    save(rec, project)
    return 0


def _set_record_setting(rec, key, value):
    parts = key.split(".")
    if not parts or parts[0] not in ("look", "sound") or any(not p for p in parts):
        raise RecordError(
            f"set 的 key「{key}」只能改 look 或 sound 里的一项（例如 look.print 或 sound.music）。"
        )
    root = rec.setdefault(parts[0], {})
    if not isinstance(root, dict):
        raise RecordError(f"记录里的 {parts[0]} 必须是 JSON 对象。")
    if len(parts) == 1:
        if not isinstance(value, dict):
            raise RecordError(f"set {parts[0]} 整块时值必须是 JSON 对象。")
        rec[parts[0]] = copy.deepcopy(value)
        return
    cur = root
    for part in parts[1:-1]:
        nxt = cur.get(part)
        if not isinstance(nxt, dict):
            nxt = {}
            cur[part] = nxt
        cur = nxt
    cur[parts[-1]] = value


def cmd_set(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    because = _need_because(args, "set")
    key = args.key
    parts = key.split(".")
    if not parts or parts[0] not in ("look", "sound") or any(not p for p in parts):
        raise RecordError(
            f"set 的 key「{key}」只能改 look 或 sound 里的一项（例如 look.print 或 sound.music）。"
        )
    try:
        value = json.loads(args.value)
    except json.JSONDecodeError:
        value = args.value
    _require_release(rec, args, key=key)
    _set_record_setting(rec, key, value)
    _mark_because(rec, "film", because)
    validate(rec)
    save(rec, project)
    return 0


def cmd_apply(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    sheet_path = _resolve_input(project, args.sheet)
    sheet = _load_json_file(sheet_path, "改动单")
    prev = None
    if args.prev:
        prev_path = _resolve_input(project, args.prev)
        prev = _load_json_file(prev_path, "上一版快照")
        validate(prev)
    else:
        parent = (rec.get("version") or {}).get("parent")
        if isinstance(parent, str) and parent:
            parent_path = version_path(project, parent)
            if parent_path.is_file():
                prev = _load_json_file(parent_path, "上一版快照")
                validate(prev)
    work = _apply_sheet(rec, sheet, _snapshot_chain(project, prev) if prev is not None else None)
    save(work, project)
    print(f"已落改动单「{sheet.get('request')}」")
    return 0


def cmd_check(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    if not args.prev:
        print("第一版没有上一版快照，不检查。")
        return 0
    if not args.hashes:
        raise RecordError("check 带 --prev 时必须给 --hashes <文件>。")
    prev = _load_json_file(_resolve_input(project, args.prev), "上一版快照")
    validate(prev)
    hashes = _load_hashes(project, args.hashes)
    violations = check(rec, prev, hashes)
    if violations:
        for line in violations:
            print(f"✗ {line}", file=sys.stderr)
        return 1
    print("检查通过。")
    return 0


def _seal_state(project, rec, snap_path, label):
    """判断 --label 这一版是没封、封到一半（快照写了正本没转）还是已经封完。"""
    if not snap_path.exists():
        return "new"
    version = rec.get("version") or {}
    if version.get("parent") == label and version.get("label") is None:
        return "done"
    try:
        old = _load_json_file(snap_path, "已存在的快照")
    except RecordError:
        return "done"
    old_version = old.get("version") if isinstance(old, dict) else None
    old_parent = old_version.get("parent") if isinstance(old_version, dict) else None
    if old_parent == version.get("parent") and version.get("label") is None:
        return "partial"
    return "done"


def cmd_seal(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    label = args.label
    if not isinstance(label, str) or not label or "/" in label or "\\" in label or label in (".", ".."):
        raise RecordError("seal 的 --label 必须是非空版本号，不能带路径分隔符。")
    snap_path = version_path(project, label)
    seal_state = _seal_state(project, rec, snap_path, label)
    if seal_state == "done":
        raise RecordError(f"快照「{label}」已存在，不可覆盖；请换一个新版本号。")
    hashes = _load_hashes(project, args.hashes)
    prev = None
    if args.prev:
        prev = _load_json_file(_resolve_input(project, args.prev), "上一版快照")
        validate(prev)
        violations = check(rec, prev, hashes)
        if violations:
            for line in violations:
                print(f"✗ {line}", file=sys.stderr)
            return 1
    film_path = _resolve_input(project, args.film_file)
    if not film_path.exists() or not film_path.is_file():
        raise RecordError(f"成片文件不存在：{film_path}")
    film_sha = _sha256_path(film_path)
    film_rel = _rel_to_project(film_path, project)

    eff = effective(rec)
    for problem in eff["problems"]:
        print(f"注意：{problem}", file=sys.stderr)
    curr_order = [u["shot"] for u in eff["sequence"]]
    curr_set = set(curr_order)
    prev_order = []
    prev_hashes = {}
    prev_finals = {}
    if prev is not None:
        prev_cut = (prev.get("result") or {}).get("cut") or []
        for item in prev_cut:
            if isinstance(item, dict):
                sid = item.get("shot")
                prev_order.append(sid)
                prev_hashes[sid] = item.get("sha256")
                prev_finals[sid] = item.get("final")
    prev_set = set(prev_order)
    owner_moved = {
        o.get("shot")
        for o in (rec.get("owner") or [])
        if isinstance(o, dict) and o.get("op") == "move"
    }
    sha_hashes = {sid: _hash_sha(hashes, sid) for sid in curr_order}
    moved_set = _moved_shots(
        prev_order, curr_order, prev_set & curr_set, prev_hashes, sha_hashes, owner_moved
    ) if prev is not None else set()
    cut = []
    for item in eff["sequence"]:
        sid = item["shot"]
        h = _hash_sha(hashes, sid)
        if not isinstance(h, str) or not h:
            raise RecordError(
                f"镜头「{sid}」缺少单镜合成哈希；--hashes 文件要给出这一版每一镜的哈希。"
            )
        fin = _hash_final(hashes, sid)
        if not isinstance(fin, str) or not fin:
            raise RecordError(
                f"镜头「{sid}」缺少成片哈希 final；--hashes 文件里每一镜要有 "
                "{\"sha256\": …, \"final\": …} 两个哈希。"
            )
        plate = item.get("plate")
        if not isinstance(plate, dict):
            raise RecordError(f"镜头「{sid}」没有可用的拍法，不能写进 result。")
        plen = plate["out"] - plate["in"]
        span = item["out"] - item["in"]
        length = item["len"]
        room = [
            (item["in"] * length) // span,
            ((plen - item["out"]) * length) // span,
        ]
        if prev is None or sid not in prev_hashes:
            change = "new"
        elif h != prev_hashes[sid]:
            change = "content"
        elif sid in moved_set:
            change = "moved"
        else:
            change = None
        cut.append({
            "shot": sid,
            "take": item["take"],
            "in": item["in"],
            "out": item["out"],
            "len": length,
            "hold": item["hold"],
            "sha256": h,
            "final": fin,
            "change": change,
            "room": room,
        })
    if prev is not None:
        because = (rec.get("version") or {}).get("because") or {}
        same_look = eff["look"] == effective(prev)["look"]
        same_format = eff["format"] == effective(prev)["format"]
        if same_look and same_format and not _all_shots_registered(because):
            final_violations = []
            checked = 0
            for c in cut:
                if c["change"] not in (None, "moved"):
                    continue
                checked += 1
                sid = c["shot"]
                pf = prev_finals.get(sid)
                if not isinstance(pf, str) or not pf or c["final"] != pf:
                    final_violations.append(
                        f"镜头「{sid}」没动（change={c['change']!r}），但成交给编码器前的成片哈希 "
                        f"final 变了（上一版 {pf}，这一版 {c['final']}）；"
                        "没动的镜头必须逐帧相同。"
                    )
            if final_violations:
                for line in final_violations:
                    print(f"✗ {line}", file=sys.stderr)
                return 1
            print(f"结果：PASS 没动的 {checked} 镜交给编码器前逐帧相同")
    gone = [s for s in prev_order if s not in curr_set] if prev is not None else []
    total_frames = sum(c["len"] + c["hold"] for c in cut)
    result = {
        "film": {"file": film_rel, "sha256": film_sha, "frames": total_frames},
        "cut": cut,
        "gone": gone,
    }
    sealed_at = datetime.now().astimezone().isoformat(timespec="seconds")
    snapshot = copy.deepcopy(rec)
    snapshot.setdefault("version", {})["label"] = label
    snapshot["version"]["sealed"] = sealed_at
    snapshot["result"] = result
    validate(snapshot)
    next_rec = copy.deepcopy(snapshot)
    next_rec.pop("result", None)
    next_rec["version"]["parent"] = label
    next_rec["version"]["label"] = None
    next_rec["version"]["sealed"] = None
    next_rec["version"]["because"] = {}
    validate(next_rec)
    lock_path = project / "edit" / "record.lock"
    with _file_lock(lock_path):
        if _seal_state(project, rec, snap_path, label) == "done":
            raise RecordError(f"快照「{label}」已存在，不可覆盖；请换一个新版本号。")
        _write_json_unlocked(snap_path, snapshot)
        _write_json_unlocked(project / "edit" / "record.json", next_rec)
    print(f"已封存「{label}」：{snap_path}")
    return 0


def cmd_show(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    eff = effective(rec)
    for problem in eff["problems"]:
        print(f"注意：{problem}", file=sys.stderr)
    if args.json:
        print(json.dumps(eff, ensure_ascii=False, indent=2))
        return 0
    for item in eff["sequence"]:
        print(
            f"镜头 {item['shot']} | 拍法 {item['take']} | 取法 in={item['in']} out={item['out']} "
            f"hold={item['hold']} | 长度 {item['len']} | 全片 {item['start']}..{item['end']}"
        )
    return 0


def timeline_data(record):
    """由正本生成门禁要读的 timeline.json 内容（第 7 节）。"""
    validate(record)
    eff = effective(record)
    fmt = eff.get("format") or {}
    fps = fmt.get("fps") or 24
    try:
        fps = float(fps)
    except (TypeError, ValueError):
        fps = 24.0
    size = fmt.get("size") or [1920, 1080]
    shots_def = record.get("shots") or {}
    media_map = record.get("media") or {}
    rows = []
    for item in eff["sequence"]:
        sid = item["shot"]
        sdef = shots_def.get(sid) or {}
        take = (sdef.get("takes") or {}).get(item.get("take")) or {}
        plate = item.get("plate") or {}
        mdef = media_map.get(plate.get("media")) or {}
        rows.append({
            "id": sid,
            "kind": take.get("kind") if take.get("kind") is not None else sdef.get("kind"),
            "form": take.get("form") if take.get("form") is not None else sdef.get("form"),
            "motion": take.get("motion") if take.get("motion") is not None else sdef.get("motion"),
            "src": mdef.get("file") or take.get("src"),
            "start": item["start"],
            "end": item["end"],
            "frames": item["frames"],
            "start_s": round(item["start"] / fps, 4),
            "end_s": round(item["end"] / fps, 4),
            "caption": sdef.get("caption", ""),
        })
    total = sum(r["frames"] for r in rows)
    look = eff.get("look") or {}
    return {
        "fps": fps,
        "size": list(size),
        "frames": total,
        "duration": round(total / fps, 4),
        "print": look.get("print", {}) if isinstance(look, dict) else {},
        "shots": rows,
    }


def cmd_timeline(args):
    project = _project_root(args.project)
    rec = _load_valid(project)
    eff = effective(rec)
    for problem in eff["problems"]:
        print(f"注意：{problem}", file=sys.stderr)
    data = timeline_data(rec)
    target = Path(args.out)
    if not target.is_absolute():
        target = Path.cwd() / target
    target.parent.mkdir(parents=True, exist_ok=True)
    _write_json_unlocked(target, data)
    print(f"已写 timeline：{target}")
    return 0


def build_parser():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--project", default=argparse.SUPPRESS, help="项目目录（默认当前目录）")
    parser = argparse.ArgumentParser(
        prog="record.py", description="剪辑记录的唯一读写程序"
    )
    parser.add_argument("--project", default=".", help="项目目录（默认当前目录）")
    sub = parser.add_subparsers(dest="command", required=True)

    def leaf(parent, name, **kwargs):
        p = parent.add_parser(name, parents=[common], **kwargs)
        return p

    def add_change_opts(p):
        p.add_argument("--because", default=None, help="因为哪条意见或哪张改动单（必填）")
        p.add_argument("--release", default=None, help="解除他亲手定过的那一条（意见 id）")

    def add_plate_opts(p):
        p.add_argument("--media", "--plate-media", dest="media", default=None)
        p.add_argument("--in", "--plate-in", dest="in_", type=int, default=None)
        p.add_argument("--out", "--plate-out", dest="out", type=int, default=None)

    p_new = leaf(sub, "new", help="新建空记录")
    p_new.add_argument("--film", default=None)
    p_new.add_argument("--fps", type=int, default=None)
    p_new.add_argument("--size", default=None)
    p_new.add_argument("--parent", default=None)
    p_new.set_defaults(func=cmd_new)

    p_media = leaf(sub, "media", help="原件")
    media_sub = p_media.add_subparsers(dest="media_command", required=True)
    p_media_add = leaf(media_sub, "add", help="登记原件")
    p_media_add.add_argument("name")
    p_media_add.add_argument("--file", required=True)
    p_media_add.add_argument("--frames", required=True, type=int)
    p_media_add.add_argument("--made", default=None)
    add_change_opts(p_media_add)
    p_media_add.set_defaults(func=cmd_media_add)

    p_shot = leaf(sub, "shot", help="镜头")
    shot_sub = p_shot.add_subparsers(dest="shot_command", required=True)
    p_shot_add = leaf(shot_sub, "add", help="加镜头")
    p_shot_add.add_argument("shot")
    p_shot_add.add_argument("--intent", default=None)
    p_shot_add.add_argument("--keep", action="append", default=None)
    p_shot_add.add_argument("--caption", default=None)
    add_change_opts(p_shot_add)
    p_shot_add.set_defaults(func=cmd_shot_add)
    p_shot_set = leaf(shot_sub, "set", help="改镜头意图")
    p_shot_set.add_argument("shot")
    p_shot_set.add_argument("--intent", default=None)
    p_shot_set.add_argument("--keep", action="append", default=None)
    p_shot_set.add_argument("--caption", default=None)
    add_change_opts(p_shot_set)
    p_shot_set.set_defaults(func=cmd_shot_set)

    p_take = leaf(sub, "take", help="拍法")
    take_sub = p_take.add_subparsers(dest="take_command", required=True)
    p_take_add = leaf(take_sub, "add", help="加一种拍法")
    p_take_add.add_argument("shot")
    p_take_add.add_argument("take")
    add_plate_opts(p_take_add)
    p_take_add.add_argument("--screen", default=None,
                            help="贴屏参数 JSON 或文件（方案第 8 节 screen）")
    p_take_add.add_argument("--no-tone", dest="no_tone", action="store_true",
                            help="登记时不自动做色调对齐（tone 留空）")
    add_change_opts(p_take_add)
    p_take_add.set_defaults(func=cmd_take_add)
    p_take_fill = leaf(take_sub, "fill", help="把占位拍法填上")
    p_take_fill.add_argument("shot")
    p_take_fill.add_argument("take")
    add_plate_opts(p_take_fill)
    p_take_fill.add_argument("--screen", default=None,
                             help="贴屏参数 JSON 或文件（方案第 8 节 screen）")
    p_take_fill.add_argument("--no-tone", dest="no_tone", action="store_true",
                             help="登记时不自动做色调对齐（tone 留空）")
    add_change_opts(p_take_fill)
    p_take_fill.set_defaults(func=cmd_take_fill)

    p_use = leaf(sub, "use", help="设镜头在 sequence 里的取值")
    p_use.add_argument("shot")
    p_use.add_argument("--take", default=None)
    p_use.add_argument("--in", dest="in_", type=int, default=None)
    p_use.add_argument("--out", dest="out", type=int, default=None)
    p_use.add_argument("--len", dest="length", type=int, default=None)
    p_use.add_argument("--hold", type=int, default=None)
    p_use.add_argument("--after", default=None)
    p_use.add_argument("--first", action="store_true")
    add_change_opts(p_use)
    p_use.set_defaults(func=cmd_use)

    p_order = leaf(sub, "order", help="调 sequence 顺序")
    p_order.add_argument("shot")
    p_order.add_argument("--after", default=None)
    p_order.add_argument("--first", action="store_true")
    add_change_opts(p_order)
    p_order.set_defaults(func=cmd_order)

    p_drop = leaf(sub, "drop", help="把一镜从 sequence 拿掉")
    p_drop.add_argument("shot")
    add_change_opts(p_drop)
    p_drop.set_defaults(func=cmd_drop)

    p_set = leaf(sub, "set", help="改 look、sound 里的一项")
    p_set.add_argument("key")
    p_set.add_argument("value")
    add_change_opts(p_set)
    p_set.set_defaults(func=cmd_set)

    p_apply = leaf(sub, "apply", help="照改动单落进 owner")
    p_apply.add_argument("sheet")
    p_apply.add_argument("--prev", default=None)
    p_apply.set_defaults(func=cmd_apply)

    p_check = leaf(sub, "check", help="封存前的检查")
    p_check.add_argument("--prev", default=None)
    p_check.add_argument("--hashes", default=None)
    p_check.set_defaults(func=cmd_check)

    p_seal = leaf(sub, "seal", help="封存一版并转下一版")
    p_seal.add_argument("--label", required=True)
    p_seal.add_argument("--hashes", required=True)
    p_seal.add_argument("--film-file", dest="film_file", required=True)
    p_seal.add_argument("--prev", default=None)
    p_seal.set_defaults(func=cmd_seal)

    p_show = leaf(sub, "show", help="打印生效的顺序")
    p_show.add_argument("--json", action="store_true")
    p_show.set_defaults(func=cmd_show)

    p_tl = leaf(sub, "timeline", help="由正本生成门禁要读的 timeline.json")
    p_tl.add_argument("-o", "--out", required=True, help="timeline.json 写到哪")
    p_tl.set_defaults(func=cmd_timeline)
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        mutating = (
            args.command in ("new", "apply", "seal", "use", "order", "drop", "set",
                             "media", "shot", "take")
        )
        if mutating:
            lock_path = _project_root(args.project) / "edit" / "record.lock"
            with _file_lock(lock_path):
                return args.func(args)
        return args.func(args)
    except RecordError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"错误：读写文件失败：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
