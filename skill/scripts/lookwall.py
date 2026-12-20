#!/usr/bin/env python3
"""lookwall.py — 出「同一个画面的几种样子」的生成任务文件（交给 gen.py，不发任何请求）。

用法：
  lookwall.py --scene "<一个具体画面，一句话>" --round far [--n 6] [--out-dir DIR]
  lookwall.py --scene "<画面>" --round near --pick <样子 id> [--n 4] [--out-dir DIR]
  lookwall.py --scene "<画面>" --between <id1> <id2> [--steps 3] [--out-dir DIR]

每一轮写两个文件到 --out-dir（默认 lookwall_out）：
  <round>_jobs.json      gen.py 能直接用的任务文件（键 = 任务名；提示词 = 画面那句逐字相同 + 样子那句）
  <round>_manifest.json  给人看的名字（2–4 字）、给导演的说明（变的是哪一样）、每条的 id/坐标/prompt

规矩：
  - far：从 skill/taste/looks.json 里选彼此最远的 n 种样子（最大化两两最小距离）；
  - near：围着选中的样子，每条只沿一个方向挪一步（线条/冷暖/平立/颗粒/细节/真实感），其余逐字相同；
  - between：在两种样子之间走 2–3 步，每一步的坐标和说明单调往目标靠。
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_LOOKS = HERE.parent / "taste" / "looks.json"

AXIS_ORDER = ("line", "warmth", "volume", "grain", "colorful", "detail", "realism")
NEAR_STEP = 0.25

# 近一步：轴 → 说明、两种方向的大白话名字（2–4 字）和提示词里加的那半句
NEAR_MODS = {
    "line": {
        "desc": "线条粗细",
        "+": ("线更粗", "线条更粗一些"),
        "-": ("线更细", "线条更细一些"),
    },
    "warmth": {
        "desc": "冷暖",
        "+": ("暖一点", "颜色更暖一些"),
        "-": ("冷一点", "颜色更冷一些"),
    },
    "volume": {
        "desc": "平还是立体",
        "+": ("更立体", "更有体积感一些"),
        "-": ("更平", "更平面一些"),
    },
    "grain": {
        "desc": "颗粒和手作纹理",
        "+": ("更粗粝", "颗粒和手作纹理更重一些"),
        "-": ("更干净", "画面更干净一些"),
    },
    "colorful": {
        "desc": "颜色鲜艳还是素淡",
        "+": ("更鲜艳", "颜色更鲜艳一些"),
        "-": ("更素淡", "颜色更素淡一些"),
    },
    "detail": {
        "desc": "细节多少",
        "+": ("更繁复", "细节更多一些"),
        "-": ("更简洁", "细节更少一些"),
    },
    "realism": {
        "desc": "真实感",
        "+": ("更真实", "更接近实拍一些"),
        "-": ("更抽象", "更像抽象图形一些"),
    },
}

AXIS_DESC = {
    "line": "线条粗细",
    "warmth": "冷暖",
    "volume": "平还是立体",
    "grain": "颗粒和手作纹理",
    "colorful": "颜色鲜艳还是素淡",
    "detail": "细节多少",
    "realism": "真实感",
}


def load_looks(path=None) -> list[dict]:
    p = Path(path) if path else DEFAULT_LOOKS
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
    except OSError as e:
        raise SystemExit(f"错误：读不了样子表 {p}：{e}")
    except json.JSONDecodeError as e:
        raise SystemExit(f"错误：样子表 {p} 不是合法 JSON：{e}")
    looks = raw.get("looks") if isinstance(raw, dict) else raw
    if not isinstance(looks, list) or not looks:
        raise SystemExit(f"错误：样子表 {p} 里没有 looks 数组")
    out = []
    for i, d in enumerate(looks):
        if not d.get("id") or not d.get("name") or not d.get("prompt") or not isinstance(d.get("axes"), dict):
            raise SystemExit(f"错误：样子表第 {i + 1} 项缺 id/name/prompt/axes")
        out.append(d)
    ids = [d["id"] for d in out]
    if len(set(ids)) != len(ids):
        raise SystemExit("错误：样子表里有重复的 id")
    return out


def by_id(looks: list[dict]) -> dict[str, dict]:
    return {d["id"]: d for d in looks}


def axes_vector(look: dict) -> tuple[float, ...]:
    return tuple(float(look["axes"].get(k, 0.0)) for k in AXIS_ORDER)


def distance(a: dict, b: dict) -> float:
    va, vb = axes_vector(a), axes_vector(b)
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(va, vb)))


def median_pair_distance(looks: list[dict]) -> float:
    ds = [distance(a, b) for a, b in itertools.combinations(looks, 2)]
    if not ds:
        return 0.0
    ds.sort()
    n = len(ds)
    return ds[n // 2] if n % 2 else 0.5 * (ds[n // 2 - 1] + ds[n // 2])


def pick_far(looks: list[dict], n: int) -> list[dict]:
    """挑 n 个两两离得最远的样子：先最大化两两最小距离，再最大化距离总和。"""
    if n < 2:
        raise ValueError("far 一轮至少 2 种样子（小样墙一次要 2–6 项）")
    if n > len(looks):
        raise ValueError(f"样子表只有 {len(looks)} 种，挑不出 {n} 种")
    best_combo, best_key = None, None
    for idx in itertools.combinations(range(len(looks)), n):
        combo = [looks[i] for i in idx]
        ds = [distance(a, b) for a, b in itertools.combinations(combo, 2)]
        mn = min(ds) if ds else 0.0
        key = (mn, sum(ds))
        if best_key is None or key > best_key:
            best_key, best_combo = key, idx
    return [looks[i] for i in best_combo]


def _join_scene(scene: str, style: str) -> str:
    """画面那句原样放最前面，再贴样子那句（不删改画面那句一个字）。"""
    if not scene:
        return style
    tail = scene[-1] if scene else ""
    sep = "" if tail in "。！？.!?，,；;" else "。"
    return f"{scene}{sep}{style}"


def make_far(scene: str, looks: list[dict], n: int = 6) -> list[dict]:
    chosen = pick_far(looks, n)
    tasks = []
    for i, look in enumerate(chosen, 1):
        prompt = _join_scene(scene, look["prompt"])
        note = f"样子是「{look['name']}」；它和其他几张离得最远"
        tasks.append(dict(
            task=f"far-{i:02d}-{look['id']}",
            name=look["name"],
            note=note,
            prompt=prompt,
            look_id=look["id"],
            axes=dict(look["axes"]),
        ))
    return tasks


def _choose_near_directions(base: dict, n: int):
    """每个方向 = 一条轴上一步；分配时先用没碰过的轴，保证每条只变一样。"""
    axes = base["axes"]
    dirs = []
    for ax in AXIS_ORDER:
        v = float(axes.get(ax, 0.0))
        plus_room = (1.0 - v) / NEAR_STEP
        minus_room = v / NEAR_STEP
        opts = []
        if plus_room >= 1.0 - 1e-9:
            opts.append((min(plus_room, 1.0), "+"))
        if minus_room >= 1.0 - 1e-9:
            opts.append((min(minus_room, 1.0), "-"))
        if not opts:
            # 极端值：总有一边能走（clamp 到 0..1）
            opts.append((0.0, "+" if v < 0.5 else "-"))
        # 优先往空间大的一边；打平固定选 +
        opts.sort(key=lambda t: (-t[0], 0 if t[1] == "+" else 1))
        sign = opts[0][1]
        dirs.append((ax, sign, v + (NEAR_STEP if sign == "+" else -NEAR_STEP)))
    # 若 n 超过轴数（不会，n<=6），再补相反方向
    if n > len(dirs):
        extra = []
        for ax in AXIS_ORDER:
            v = float(axes.get(ax, 0.0))
            for sign in ("+", "-"):
                target = v + (NEAR_STEP if sign == "+" else -NEAR_STEP)
                if 0.0 <= target <= 1.0 and not any(d[0] == ax and d[1] == sign for d in dirs):
                    extra.append((ax, sign, target))
        dirs.extend(extra)
    return dirs[:n]


def make_near(scene: str, looks: list[dict], pick: str, n: int = 4) -> list[dict]:
    lm = by_id(looks)
    if pick not in lm:
        raise ValueError(f"样子表里没有 {pick!r}；可选：{', '.join(lm)}")
    base = lm[pick]
    base_prompt = _join_scene(scene, base["prompt"])
    dirs = _choose_near_directions(base, n)
    if len(dirs) < n:
        raise ValueError(f"「{base['name']}」附近只凑得出 {len(dirs)} 个不同方向，要 {n} 个")
    tasks = []
    for i, (ax, sign, target) in enumerate(dirs, 1):
        name, phrase = NEAR_MODS[ax][sign]
        prompt = f"{base_prompt}，{phrase}"
        target_axes = dict(base["axes"])
        target_axes[ax] = round(max(0.0, min(1.0, target)), 4)
        note = f"只变一样：{NEAR_MODS[ax]['desc']}往「{name}」挪一步；其余和「{base['name']}」逐字相同"
        tasks.append(dict(
            task=f"near-{i:02d}-{base['id']}-{ax}-{'p' if sign == '+' else 'm'}",
            name=name,
            note=note,
            prompt=prompt,
            base_look_id=base["id"],
            axis=ax,
            delta=round(NEAR_STEP if sign == "+" else -NEAR_STEP, 4),
            modifier=phrase,
            base_prompt=base_prompt,
            axes=target_axes,
        ))
    return tasks


def describe_axes(axes: dict) -> str:
    """把一组坐标说成一句能直接进提示词的样子描述（between 用）。"""
    phrases = []
    r = float(axes.get("realism", 0.0))
    if r < 0.3:
        phrases.append("偏抽象图形，不像照片")
    elif r < 0.65:
        phrases.append("介于实拍和手绘之间")
    else:
        phrases.append("接近实拍的质感")
    v = float(axes.get("volume", 0.0))
    if v < 0.3:
        phrases.append("画面偏平面")
    elif v < 0.65:
        phrases.append("有一点体积感")
    else:
        phrases.append("体积感强，像立体的")
    ln = float(axes.get("line", 0.0))
    if ln < 0.3:
        phrases.append("线条很细或没有勾线")
    elif ln < 0.65:
        phrases.append("中等粗细的勾线")
    else:
        phrases.append("粗线条勾边")
    w = float(axes.get("warmth", 0.5))
    if w < 0.4:
        phrases.append("色调偏冷")
    elif w < 0.6:
        phrases.append("冷暖适中")
    else:
        phrases.append("色调偏暖")
    g = float(axes.get("grain", 0.0))
    if g < 0.3:
        phrases.append("画面干净")
    elif g < 0.65:
        phrases.append("带一点手作纹理")
    else:
        phrases.append("颗粒和手作纹理明显")
    c = float(axes.get("colorful", 0.0))
    if c < 0.3:
        phrases.append("颜色素淡或黑白")
    elif c < 0.65:
        phrases.append("颜色适中")
    else:
        phrases.append("颜色鲜艳饱满")
    d = float(axes.get("detail", 0.0))
    if d < 0.3:
        phrases.append("细节很少")
    elif d < 0.65:
        phrases.append("细节适中")
    else:
        phrases.append("细节丰富")
    return "，".join(phrases)


def make_between(scene: str, looks: list[dict], id1: str, id2: str, steps: int = 3) -> list[dict]:
    lm = by_id(looks)
    for x in (id1, id2):
        if x not in lm:
            raise ValueError(f"样子表里没有 {x!r}；可选：{', '.join(lm)}")
    if id1 == id2:
        raise ValueError("between 要两个不同的样子")
    if steps not in (2, 3):
        raise ValueError("between 的步子只做 2 或 3 步")
    a, b = lm[id1], lm[id2]
    va, vb = a["axes"], b["axes"]
    names = {2: ["偏左样", "偏右样"], 3: ["偏左样", "中间样", "偏右样"]}[steps]
    progress = {2: ["刚开始往后者靠，仍以前者为主", "已经靠近后者，只留一点前者"],
                3: ["刚开始往后者靠，仍以前者为主", "两者各占一半", "已经靠近后者，只留一点前者"]}[steps]
    # 主变化轴，给导演的说明用
    diffs = {k: abs(float(vb.get(k, 0.0)) - float(va.get(k, 0.0))) for k in AXIS_ORDER}
    main_axis = max(AXIS_ORDER, key=lambda k: (diffs[k], -AXIS_ORDER.index(k)))
    tasks = []
    for i in range(1, steps + 1):
        t = i / (steps + 1.0)
        axes = {k: round(float(va.get(k, 0.0)) + t * (float(vb.get(k, 0.0)) - float(va.get(k, 0.0))), 4)
                for k in AXIS_ORDER}
        style = describe_axes(axes)
        blend = f"介于「{a['prompt']}」和「{b['prompt']}」之间，{progress[i - 1]}：{style}"
        prompt = _join_scene(scene, blend)
        task_axes = {k: axes[k] for k in AXIS_ORDER}
        tasks.append(dict(
            task=f"between-{i:02d}",
            name=names[i - 1],
            note=f"从「{a['name']}」往「{b['name']}」走第 {i}/{steps} 步，主要变的是{AXIS_DESC[main_axis]}",
            prompt=prompt,
            **{"from": id1, "to": id2},
            t=round(t, 4),
            axes=task_axes,
            distance_from=round(distance(a, {"axes": task_axes}), 4),
            distance_to=round(distance(b, {"axes": task_axes}), 4),
        ))
    return tasks


def write_round(tasks: list[dict], round_name: str, scene: str, out_dir, extra: dict | None = None) -> dict:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    jobs = {
        "_about": f"lookwall {round_name}：由 skill/scripts/lookwall.py 生成；交给 gen.py 时一次点名一个任务",
    }
    for t in tasks:
        jobs[t["task"]] = {"kind": "img.gen", "prompt": t["prompt"],
                           "name": t["name"], "note": t["note"]}
    jobs_path = out_dir / f"{round_name}_jobs.json"
    jobs_path.write_text(json.dumps(jobs, ensure_ascii=False, indent=1), encoding="utf-8")
    manifest = {
        "round": round_name,
        "scene": scene,
        "count": len(tasks),
        "jobs_file": str(jobs_path.resolve()),
        "tasks": tasks,
    }
    if extra:
        manifest.update(extra)
    manifest_path = out_dir / f"{round_name}_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"jobs": str(jobs_path.resolve()), "manifest": str(manifest_path.resolve()), "tasks": tasks}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="出「同一个画面的几种样子」生成任务文件（不调用生成）。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("--scene", required=True, help="一个具体画面，一句话")
    ap.add_argument("--round", choices=["far", "near", "between"], default=None, help="far / near / between")
    ap.add_argument("--n", type=int, default=None, help="far 默认 6；near 默认 4（2–6）")
    ap.add_argument("--pick", default=None, help="near 选中的样子 id")
    ap.add_argument("--between", nargs=2, metavar=("ID1", "ID2"), default=None, help="between 的两个样子 id")
    ap.add_argument("--steps", type=int, default=3, help="between 走几步（2 或 3，默认 3）")
    ap.add_argument("--out-dir", default="lookwall_out", help="输出目录（默认 lookwall_out）")
    ap.add_argument("--looks", default=None, help="样子表路径（默认 skill/taste/looks.json）")
    a = ap.parse_args(argv)

    round_name = a.round
    if round_name is None:
        if a.between:
            round_name = "between"
        elif a.pick:
            round_name = "near"
        else:
            round_name = "far"
    if round_name == "far" and (a.pick or a.between):
        raise SystemExit("错误：--round far 不能同时给 --pick 或 --between")
    if round_name == "near" and (not a.pick or a.between):
        raise SystemExit("错误：--round near 要给 --pick <样子 id>，不能给 --between")
    if round_name == "between" and (not a.between or a.pick):
        raise SystemExit("错误：--round between 要给 --between <id1> <id2>，不能给 --pick")

    looks = load_looks(a.looks)
    try:
        if round_name == "far":
            n = a.n if a.n is not None else 6
            if not 2 <= n <= 6:
                raise ValueError("--n 要在 2–6 之间（小样墙一次最多 6 项）")
            tasks = make_far(a.scene, looks, n)
            extra = {"n": n, "look_ids": [t["look_id"] for t in tasks],
                     "pairwise_min_distance": round(min(distance(by_id(looks)[t1["look_id"]],
                                                                 by_id(looks)[t2["look_id"]])
                                                         for t1, t2 in itertools.combinations(tasks, 2)), 4)}
        elif round_name == "near":
            n = a.n if a.n is not None else 4
            if not 2 <= n <= 6:
                raise ValueError("--n 要在 2–6 之间（小样墙一次最多 6 项）")
            tasks = make_near(a.scene, looks, a.pick, n)
            extra = {"pick": a.pick, "n": n, "step": NEAR_STEP,
                     "base_look": by_id(looks)[a.pick]}
        else:
            tasks = make_between(a.scene, looks, a.between[0], a.between[1], a.steps)
            extra = {"from": a.between[0], "to": a.between[1], "steps": a.steps,
                     "from_look": by_id(looks)[a.between[0]], "to_look": by_id(looks)[a.between[1]]}
    except ValueError as e:
        raise SystemExit(f"错误：{e}")

    res = write_round(tasks, round_name, a.scene, a.out_dir, extra=extra)
    print(f"{round_name} 一轮 {len(tasks)} 个任务 → {res['jobs']}")
    print(f"说明 → {res['manifest']}")
    for t in tasks:
        print(f"- {t['task']}｜{t['name']}｜{t['note']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
