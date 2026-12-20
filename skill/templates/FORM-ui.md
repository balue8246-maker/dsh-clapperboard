# 形式锁（界面产品片 · 无参考片范例）

> 复制成项目里的 `FORM.md`，把下面每个数换成你这条片先拍 1 镜小样量出来的基准值。范例假设：1920×1080、真实界面 + 代码字卡 + 少量模型镜、界面产品片（`kind=ui`）。

一句话：**每一镜都装在同一个台子画框里**——画面内缩 12px 的深色外框（圆角 16px），底部一条 4px 冰芯蓝进度线贯穿全片；大字幕固定在下方深色字带、不压界面控件；红 `#FF4F3A` 只属于人的圈指，黄 `#FFB71B` 只属于导演/灯。

| 量 | 目标 | 容差 | 怎么量 |
|---|---|---|---|
| 画幅 | 1920×1080、24fps | 0 | `probe`；成片实测 |
| 外框 | 四边 12px 台子边 `#0B0B0D`，圆角 16px | 每通道 ±10 / 角点 ±12 | `form_check.py` 抽帧查四边三处 + 四角**台子外**角点 `(6,6)` 等 + 圆角切点 `(13,13)`（复用 `uiframe.py` 的 `_check_frame`） |
| 底部进度线 | x∈[48,1872]，y=1060，高 4px，冰芯蓝 `#4176E6` | y ±2px；长度按全片进度 `(start+i+1)/total` ±3px；首帧 ≥5px、只增不减 | `form_check.py <媒体> --cut cuts/cut_v01.json`（复用 `uiframe._check_frame`） |
| 标题/字幕 | 主字幕 ≥56px、副字幕 ≥36px；每条 ≤16 字（含标点）；框 x∈[64,1240]、y∈[64,1038]；不压 `forbid` 矩形 | 0 | `form_check.py --spec cuts/cut_v01.json` 逐条核对 |
| 阅读时长 | 每句停留 ≥ 0.5 + 字数/5 秒 | — | 按 `frames / fps` 算；16 字 ≥3.7s |
| 内容区亮度 | 平均 18–190（不含字带），标准差 ≥12 | — | 防纯黑/纯白空镜 |
| 记号色 | 红 `#FF4F3A`（人）、黄 `#FFB71B`（导演）、蓝 `#4176E6`（进度线）只出现在该出现的地方 | 色相 ±10° | 与界面令牌一致 |

- 参考片：无（新功能 / 没有参考片）。形式从产品界面自己的令牌和「进度线就是片子进度」长出来；先拍 1 镜界面小样量出基准，再铺全片。
- 片子种类：界面产品片。`cut.json` 顶层写 `"kind": "ui"`，真实界面镜写 `"ui": true`，模型镜和字卡不写；`check.py` 按 `references/ui-film.md` 的预设量。
- 检查：`code/form_check.py <成片或单镜> [--step 12] [--cut cuts/cut_v01.json]`（画面四项，复用 `skill/scripts/uiframe.py` 的 `_check_frame`；带 `--cut` 才按全片进度核进度线长度）；`code/form_check.py --spec cuts/cut_v01.json`（字幕版式、阅读时长、界面遮挡）；字带/字幕逐帧版式另跑 `uv run --script skill/scripts/uiframe.py --check <成品帧目录>`（见 `references/ui-frame.md`）
- 剪辑表里的字：画面字幕写在每镜的 `title`（主字幕，配 `title_size`、`title_rect`）和 `sub`（副字幕，配 `sub_size`、`sub_rect`）；`caption` 是板子胶片格下面的镜头名（20 字以内，不画在画面上），两者不混用。程序画上去、要让人在板子上点着改的字登记进这一镜的 `texts`。
- 整段抄 `uiframe.json.cut`。`title_rect`、`sub_rect`、`forbid[].rect` 都是成品像素 **xyxy** `[左,上,右,下]`，不是 `[左,上,宽,高]`，也不是 `texts[].box`。只抄 `texts` 或缺字号、框会报「未验」。本范例按主副句核对 `texts`；另有可改字的项目须扩展规格再查。
- 各来源怎么满足：
  - 真实界面（程序实录）：无头浏览器按 24fps 逐帧录，按意义单元取景（操作区/卡片完整在框内）；合成时统一套外框、进度线、字带、底片；
  - 代码字卡：PIL 逐字画（主字 ≥56px、副字 ≥36px），位置由参数算出；字卡自带同一外框和进度线，一句在剪点换；
  - 模型镜：首帧按同一个框留构图，合成时统一套外框/进度线/字带/底片；字由程序叠，不让模型画字；动作由模型出。
- 节奏规则：中位镜长 ≤5s；界面操作镜 ≤9s 且单镜最长不动 <1.5s；整片最长不动 <4s、不动占比 <50%；剪点对起音 ≤42 ms；字卡/读字段停留按阅读公式；必须有连续操作或信息变化的镜写进 `cut.json` 的 `motion`（model/info/plate）。

## `code/form_check.py` 检查骨架

复制后按上面 `FORM.md` 的常量和 `forbid` 矩形改 `--spec` 部分。画面级四项（外框/圆角/进度线/内容区）不另抄规则：骨架直接调 `skill/scripts/uiframe.py` 的 `_check_frame`（和 `uiframe.py --check` 同一套语义）；字带/字幕逐帧版式由 `uiframe.py --check` 查。几何默认是 uiframe 的模板值；改了 FORM.md 的外框/进度线几何就写一份 uiframe 描述，跑时 `--desc uiframe/s04.json`（png 成品目录有 `uiframe.json` 时自动读它的 `style`）。跑之前先让它找到 `uiframe.py`：`--uiframe-dir <技能目录>/scripts`，或环境变量 `CTV_SKILL_SCRIPTS`，或当前目录/上级的 `skill/scripts/`。退出码 0 全过，1 有不过的项并打印第一处。

```python
#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""form_check.py 骨架（界面产品片 · 无参考片）。

用法：
  form_check.py <视频|png序列目录|单图> [--step 12] [--cut cuts/cut_v01.json] [--desc uiframe/s04.json] [--json out.json]
  form_check.py --spec cuts/cut_v01.json

画面级检查（外框 / 圆角 / 进度线 / 内容区）不另抄规则：直接调用 skill/scripts/uiframe.py 的
_check_frame，和 `uiframe.py --check` 同一套语义——圆角外点取台子外 (6,6) 等角点 + (13,13) 圆角切点；
进度线按全片进度 (start+i+1)/total 核长度 ±3px、首帧 ≥5px、只增不减。
字带 / 字幕的逐帧版式由 `uiframe.py --check` 查；本脚本的 --spec 查静态约束（字数 / 字号 / 阅读时长 / forbid / ui / motion）。
uiframe.py 在哪：--uiframe-dir <技能目录>/scripts，或环境变量 CTV_SKILL_SCRIPTS，或当前目录 / 上级的 skill/scripts/。
几何默认用 uiframe 模板值（1920×1080、border 12、圆角 16、进度线 y=1060 等）；改了 FORM.md 的几何就 --desc 给一份 uiframe 描述
（stage/band/progress 段，见 references/ui-frame.md），png 目录有 uiframe.json 时自动读它的 style。
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
import sys
from pathlib import Path

import cv2 as cv

W, H = 1920, 1080
FRAME_CHECKS = ("size", "border", "corner", "progress", "content")   # 字带 / 字幕归 uiframe.py --check


def _uiframe(explicit: str = ""):
    """加载技能的 uiframe.py，复用它的 _check_frame（规则只有一份，不在这里再抄）。"""
    cands: list[Path] = []
    if explicit:
        p = Path(explicit).expanduser()
        cands.append(p / "uiframe.py" if p.is_dir() else p)
    for item in (os.environ.get("CTV_SKILL_SCRIPTS") or "").split(os.pathsep):
        if item:
            p = Path(item).expanduser()
            cands.append(p / "uiframe.py" if p.is_dir() else p)
    here = Path(__file__).resolve()
    for root in [Path.cwd(), *Path.cwd().parents, here.parent, *here.parent.parents]:
        cands += [root / "skill" / "scripts" / "uiframe.py", root / "scripts" / "uiframe.py"]
    for c in cands:
        if c.is_file():
            spec = importlib.util.spec_from_file_location("ctv_uiframe", c)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod
    raise SystemExit("找不到 skill/scripts/uiframe.py：本骨架复用它的 _check_frame。"
                     "用 --uiframe-dir <技能目录>/scripts 指给它，或设环境变量 CTV_SKILL_SCRIPTS。")


def reading_min(chars: int) -> float:
    """字要留多久：0.5s 入场 + 中文默读 5 字/秒。"""
    return 0.5 + chars / 5.0


def _expected(uif, style: dict, shot: dict | None, i: int):
    """这一帧进度线的应有长度：全片进度 (start+i+1)/total（和 uiframe.check_dir 同一个公式）。"""
    if shot is None:
        return None
    p = style["progress"]
    frac = min(max((shot["start"] + i + 1) / shot["total"], 0.0), 1.0)
    return max(uif.MIN_BAR, int((p["x1"] - p["x0"]) * frac + 0.5))


def check_frame(img, i: int = 0, shot: dict | None = None, prev_len: int | None = None,
                state: dict | None = None, uif=None, style: dict | None = None) -> dict:
    """img: BGR uint8 1920x1080（cv.imread 读出来的）。返回 {pass, border, corner, progress, content, failures}。

    shot={"start","end","total"}：按全片进度核进度线长度（±3px）；不传 shot 只查 y / 左端 / 最短 / 实心 / 只增不减。
    state 是跨帧共用的进度状态（原样传给 uiframe._check_frame）；prev_len 是上一帧量到的长度（只增不减）。
    """
    uif = uif or _uiframe()
    style = style or uif.resolve_style({})
    state = state if state is not None else {}
    state["expected_len"] = _expected(uif, style, shot, i)
    rgb = img[:, :, ::-1].astype("float32") if img is not None and getattr(img, "ndim", 0) == 3 else img
    fails = [f for f in uif._check_frame(rgb, style, shot, i, prev_len, None, state) if f["check"] in FRAME_CHECKS]
    bad = {f["check"] for f in fails}
    if "size" in bad:
        res = {"border": False, "corner": False, "progress": False, "content": False}
    else:
        res = {k: k not in bad for k in ("border", "corner", "progress", "content")}
    res["pass"] = not fails
    res["failures"] = fails
    return res


def _load_cut(path: Path) -> tuple[list[dict], int]:
    """cut.json → (每镜 {start,end,total}, 全片总帧数)。镜内帧号 = 全片帧号 − start。"""
    cut = json.loads(path.read_text(encoding="utf-8"))
    spans, k = [], 0
    for s in cut.get("shots") or []:
        n = int(s.get("frames", 0) or 0)
        spans.append({"start": k, "end": k + n, "total": 0})
        k += n
    for sp in spans:
        sp["total"] = k
    return spans, k


def _shot_for(spans: list[dict], i: int) -> tuple[dict | None, int]:
    for sp in spans:
        if sp["start"] <= i < sp["end"]:
            return sp, i - sp["start"]
    return None, i


def check_media(media: Path, step: int = 12, cut_path: str = "", uif=None, style: dict | None = None) -> dict:
    """抽查媒体（视频 / png 序列目录 / 单图）。返回 {ok, frames, checked, step, failures, progress_first, progress_last}。

    --cut：把全片帧号映射到各镜 {start,total}，核进度线绝对长度；不给时只查 y / 左端 / 最短 / 实心 / 只增不减。
    png 序列目录没有 --cut 时，自动读目录里的 uiframe.json（shot / frames / 几何），跟 `uiframe.py --check` 一样。
    """
    step = max(1, int(step))
    uif = uif or _uiframe()
    spans, cut_total = _load_cut(Path(cut_path)) if cut_path else ([], 0)
    side = None
    if media.is_dir() and (media / "uiframe.json").is_file():
        side = json.loads((media / "uiframe.json").read_text(encoding="utf-8"))
    if style is None:
        style = uif.resolve_style(side["style"] if isinstance((side or {}).get("style"), dict) else {})
    state: dict = {"broken": False}
    failures: list[dict] = []
    prev_len = None
    checked = 0
    n = 0

    def shot_at(i: int):
        """→ (shot, 传给 _check_frame 的帧号, 失败里报告的帧号)。"""
        if cut_path:
            sp, local = _shot_for(spans, i)
            return sp, local, i
        sp = (side or {}).get("shot")
        if isinstance(sp, dict) and {"start", "end", "total"} <= set(sp):
            return sp, i, i
        return None, i, i

    def run_one(i: int, img):
        nonlocal prev_len, checked
        shot, local, shown = shot_at(i)
        r = check_frame(img, i=local, shot=shot, prev_len=prev_len, state=state, uif=uif, style=style)
        for f in r["failures"]:
            failures.append({**f, "frame": shown})
        checked += 1
        if "length" in state:
            prev_len = state["length"]

    if media.is_dir():
        files = sorted(p for p in media.iterdir() if p.suffix.lower() in (".png", ".jpg", ".jpeg") and not p.name.startswith("."))
        n = len(files)
        idxs = list(range(0, n, step))
        if idxs and idxs[-1] != n - 1:
            idxs.append(n - 1)
        for i in idxs:
            run_one(i, cv.imread(str(files[i])))
    elif media.suffix.lower() in (".png", ".jpg", ".jpeg"):
        n = 1
        run_one(0, cv.imread(str(media)))
    else:
        cap = cv.VideoCapture(str(media))
        i, last = 0, None
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            last = (i, fr)
            if i % step == 0:
                run_one(i, fr)
            i += 1
        cap.release()
        n = i
        if last is not None and (n - 1) % step != 0:
            run_one(*last)

    # 整段是不是同一版：媒体总帧数 vs 剪辑表合计（单图只是一帧，不比）
    if cut_total and not (media.is_file() and media.suffix.lower() in (".png", ".jpg", ".jpeg")) and n != cut_total:
        failures.append({"frame": -1, "check": "count",
                         "detail": f"媒体 {n} 帧，剪辑表合计 {cut_total} 帧（不是同一版？）"})
    if side is not None and not cut_path and isinstance(side.get("frames"), int) and n != side["frames"]:
        failures.append({"frame": -1, "check": "count",
                         "detail": f"成品帧 {n} 张，和 uiframe.json 记的 {side['frames']} 帧对不上"})

    # 只增不减之外，再查「随时间走」：首尾一样长要判不过（全片开头很短的镜头，期望长度都被托底时除外）。
    expect_growth = True
    if (spans or (side or {}).get("shot")) and n > 1:
        def exp_at(i: int):
            sp = _shot_for(spans, i)[0] if cut_path else (side or {}).get("shot")
            local = (i - sp["start"]) if (cut_path and sp) else i
            return _expected(uif, style, sp, local)
        e0, e1 = exp_at(0), exp_at(n - 1)
        expect_growth = bool(e0 is not None and e1 is not None and e1 > e0)
    if n > 1 and state.get("count", 0) >= 2 and expect_growth and state.get("last", 0) <= state.get("first", 0):
        failures.append({"frame": -1, "check": "progress",
                         "detail": f"进度线首尾一样长（{state.get('first')}→{state.get('last')}px），没有随全片进度走"})
    return {"ok": not failures and checked > 0, "frames": n, "checked": checked, "step": step,
            "failures": failures, "progress_first": state.get("first"), "progress_last": state.get("last")}


def check_spec(cut_path: Path) -> list[str]:
    """--spec：剪辑表静态约束（字幕 / 阅读时长 / 遮挡 / 形式字段）。返回错误列表。"""
    cut = json.loads(cut_path.read_text(encoding="utf-8"))
    fps = float(cut.get("fps", 24))
    errs: list[str] = []

    def overlap(a, b):
        return not (a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1])

    def number(v):
        return type(v) in (int, float) and math.isfinite(v)

    def valid_rect(name, rect):
        if not isinstance(rect, list) or len(rect) != 4 or not all(map(number, rect)):
            errs.append(f"{sid}: {name} 未验：请补齐像素矩形 xyxy [左,上,右,下]")
            return False
        if rect[2] <= rect[0] or rect[3] <= rect[1]:
            errs.append(f"{sid}: {name} 未验：{rect} 右/下须大于左/上，是否误写 xywh？请用 xyxy")
            return False
        return True

    for s in cut.get("shots", []):
        sid = s.get("id", "?")
        if s.get("motion") not in ("model", "info", "plate"):
            errs.append(f"{sid}: motion 要写 model/info/plate")
        if s.get("motion") == "plate" and s.get("frames", 0) > 24:
            errs.append(f"{sid}: plate 镜超过 24 帧")
        dur = s.get("frames", 0) / fps
        lines = [s.get(k) for k in ('title', 'sub') if s.get(k)]
        for t in s.get('texts') or []:
            if not isinstance(t, dict) or t.get('text') not in lines:
                errs.append(f"{sid}: texts 中有字幕未验：请补齐 title/sub、字号、矩形")
                break
            lines.remove(t['text'])
        forbidden = []
        for fb in s.get('forbid') or []:
            if valid_rect('forbid.rect', fb.get('rect') if isinstance(fb, dict) else None):
                forbidden.append(fb)
        for key, min_size in (("title", 56), ("sub", 36)):   # 画面字幕；caption 是板子上的镜头名，不在这里查
            text = s.get(key) or ""
            if not text:
                if s.get(f'{key}_rect') is not None:
                    errs.append(f"{sid}: {key} 未验：有矩形却缺文字")
                continue
            if "\n" in text or len(text) > 16:
                errs.append(f"{sid}: {key} 超过 16 字或换行：{text}")
            size = s.get(f"{key}_size")
            if not number(size):
                errs.append(f"{sid}: {key}_size 未验：请补齐字号")
            elif size < min_size:
                errs.append(f"{sid}: {key}_size {size} < {min_size}px")
            if dur < reading_min(len(text)):
                errs.append(f"{sid}: {key}「{text}」{len(text)} 字，停留 {dur:.2f}s < 下限 {reading_min(len(text)):.2f}s")
            rect = s.get(f"{key}_rect")
            if valid_rect(f'{key}_rect', rect):
                if not (64 <= rect[0] and rect[2] <= 1240 and 64 <= rect[1] and rect[3] <= 1038):
                    errs.append(f"{sid}: {key} {rect} 超出安全框 [64,64,1240,1038]（请确认是 xyxy 而非 xywh）")
                for fb in forbidden:
                    if overlap(rect, fb["rect"]):
                        errs.append(f"{sid}: {key} 压到界面「{fb.get('name', '?')}」{fb['rect']}")
    if cut.get("kind") == "ui" and not any(sh.get("ui") for sh in cut.get("shots", [])):
        errs.append("kind=ui 但没有任何一镜标 ui:true（界面镜要在剪辑表里标出来）")
    return errs


def main() -> int:
    ap = argparse.ArgumentParser(description="界面产品片形式锁检查（骨架；画面规则复用 uiframe._check_frame）。")
    ap.add_argument("media", nargs="?", default="", help="成片 / png 序列目录 / 单图")
    ap.add_argument("--step", type=int, default=12, help="抽帧间隔（1=逐帧；末帧总查）")
    ap.add_argument("--spec", default="", help="cut.json 做静态约束检查")
    ap.add_argument("--cut", default="", help="媒体检查用的剪辑表（按各镜 frames 算全片进度；不给时 png 目录可读 uiframe.json）")
    ap.add_argument("--desc", default="", help="uiframe 描述 JSON（stage/band/progress 几何；不给用模板默认值 / png 目录的 uiframe.json）")
    ap.add_argument("--uiframe-dir", default="", help="skill/scripts 目录（找不到 uiframe.py 时指给它）")
    ap.add_argument("--json", default="", help="结果另存 JSON")
    a = ap.parse_args()
    if not a.media and not a.spec:
        ap.error("要给媒体（成片 / png 序列目录 / 单图）或 --spec cuts/cut_vXX.json。")
    out, ok = {}, True
    if a.spec:
        errs = check_spec(Path(a.spec))
        ok = ok and not errs
        print("== 形式锁规格 ==")
        for e in errs:
            print("  FAIL", e)
        if not errs:
            print("  PASS")
        out["spec"] = {"ok": not errs, "errors": errs}
    if a.media:
        uif = _uiframe(a.uiframe_dir)
        desc = json.loads(Path(a.desc).read_text(encoding="utf-8")) if a.desc else None
        rep = check_media(Path(a.media), a.step, a.cut, uif=uif,
                          style=uif.resolve_style(desc) if desc is not None else None)
        ok = ok and rep["ok"]
        bad_frames = {f["frame"] for f in rep["failures"] if f["frame"] >= 0}
        print(f"== 形式锁画面 {a.media}：共 {rep['frames']} 帧，抽 {rep['checked']} 帧，过 {rep['checked'] - len(bad_frames)} ==")
        for f in rep["failures"][:10]:
            fr = "全局" if f["frame"] < 0 else f"第 {f['frame']} 帧"
            print(f"  FAIL [{f['check']}] {fr}：{f['detail']}")
        out["media"] = rep
    if a.json:
        Path(a.json).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("形式锁：", "PASS" if ok else "FAIL")
    if ok:
        print("结果：PASS")
    else:
        spec_n = len(out.get("spec", {}).get("errors", []))
        media = out.get("media", {})
        media_n = len(media.get("failures", [])) or int(media.get("ok") is False)
        print(f"结果：FAIL {spec_n + media_n} 项（规格 {spec_n}，画面 {media_n}）")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
```
