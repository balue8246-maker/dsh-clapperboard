"""给板子写一行「现在在做什么」：<项目目录>/.cb-progress.json。

板子在用户等片的时候显示它（「导演在做 · 已经 6 分钟 · 刚才：在出一段视频」）。出图、出视频这种一等好几分钟、
导演自己插不上话的步骤，由脚本自己写；别的阶段由导演用 clapperboard_status 报。

规矩：
- 只写项目目录（片子自己的目录）里这一个文件，一次整份换掉；
- 写不成就算了：绝不抛错、绝不影响调用它的脚本；
- 话是给没做过视频的人看的白话：不带镜头号、任务名、模型名、供应商名。

用法（脚本里）：
    import progress
    progress.start(proj, cap, timeout)   # 开始等一个生成任务；timeout 是它最多等几秒
    progress.done(proj, cap, status)     # 回来了；status 是 "ok" 或别的
    progress.note(proj, "在把镜头接起来") # 别的脚本想说一句
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path

NAME = ".cb-progress.json"
MAX = 40

# 能力前缀 → （量词 + 东西）。新能力没登记时说「一样东西」，不猜。
THING = {"img": "一张画面", "vid": "一段视频", "aud.music": "一段配乐", "aud.sfx": "一段声音", "aud.tts": "一段配音", "aud": "一段声音"}


def thing(cap) -> str:
    cap = str(cap or "")
    return THING.get(cap) or THING.get(cap.split(".")[0]) or "一样东西"


def note(proj, say: str, wait: float | None = None) -> bool:
    """写一行。say 一句白话（超过 40 字截掉）；wait：接下来最多还会闷头等几秒（没有就不给）。"""
    try:
        text = " ".join(str(say or "").split())
        if not text:
            return False
        rec = {"say": text[:MAX], "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        if wait is not None and float(wait) > 0:
            rec["wait"] = round(float(wait))
        path = Path(proj) / NAME
        tmp = path.with_name(f"{NAME}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(rec, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
        return True
    except Exception:  # noqa: BLE001 - 进度只是给人看的，任何原因写不成都不能碍事
        return False


def start(proj, cap, timeout=None) -> bool:
    return note(proj, f"在出{thing(cap)}", wait=timeout)


def done(proj, cap, status) -> bool:
    return note(proj, f"{thing(cap)}出好了" if status == "ok" else f"有{thing(cap)}没出成")
