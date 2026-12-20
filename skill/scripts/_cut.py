"""剪辑表镜头字段的共用默认值（assemble.py / halfcut.py / voice.py 共用）。

剪辑表里镜头可以省略 ``in``，和 ``assemble.py`` 的既有规则一致：省略当 0。
"""
from __future__ import annotations

DEFAULT_IN = 0
DEFAULT_SPEED = 1.0


def shot_in(shot: dict) -> int:
    """镜头在源里的起始帧号；剪辑表省略 ``in`` 时按 0。"""
    return shot.get("in", DEFAULT_IN)


def shot_speed(shot: dict) -> float:
    """镜头倍率；省略按 1.0。"""
    return shot.get("speed", DEFAULT_SPEED)
