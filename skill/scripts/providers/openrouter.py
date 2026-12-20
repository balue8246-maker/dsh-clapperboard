"""openrouter:lyria —— Google Lyria 音乐，经 OpenRouter。状态 implemented（未真跑）。

改写自 zahT3/china 的 china-v5-claude/audio/v10/lyria_request.py（MIT License，https://github.com/zahT3/china）：
请求体（modalities=[audio,text]、stream=true）、SSE 拼音频块、按文件头判断 mp3/wav 照它的写法。

文档（2026-12-09 核对）：
- 模型页 https://openrouter.ai/models/google/lyria-3-pro-preview （输出 text+audio）
- POST https://openrouter.ai/api/v1/chat/completions ，Authorization: Bearer $OPENROUTER_API_KEY
任务字段：prompt、model（默认 google/lyria-3-pro-preview；clip=true 用 google/lyria-3-clip-preview，30 秒 wav）、seed。
"""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request
from http.client import HTTPException

from .common import GenError, UNKNOWN_RECEIPT, format_failure, open_provider, response_reason

URL = "https://openrouter.ai/api/v1/chat/completions"


def body_of(job, ctx) -> dict:
    clip = bool(job.get("clip"))
    model = job.get("model") or ("google/lyria-3-clip-preview" if clip else "google/lyria-3-pro-preview")
    body = dict(model=model, modalities=["audio", "text"], messages=[dict(role="user", content=job["prompt"].strip())], stream=True)
    if clip:
        body["audio"] = {"format": "wav"}
    if job.get("seed") is not None:
        body["seed"] = int(job["seed"])
    return body


def plan(job, ctx):
    return [f"请求：POST {URL}  Authorization: Bearer ***（SSE 流）",
            "body：" + json.dumps(body_of(job, ctx), ensure_ascii=False),
            f"→ 拼 delta.audio.data，按文件头存 mp3/wav：{ctx.out.with_suffix('')}.*"]


def run(job, ctx):
    body = body_of(job, ctx)
    req = urllib.request.Request(URL, json.dumps(body).encode(),
                                 {"Authorization": "Bearer " + ctx.key, "Content-Type": "application/json"})
    parts, text, gid = [], [], None
    try:
        with open_provider(req, timeout=ctx.timeout) as f:
            for line in f:
                if not line.startswith(b"data:"):
                    continue
                raw = line[5:].strip()
                if raw == b"[DONE]":
                    break
                r = json.loads(raw)
                gid = r.get("id", gid)
                if "error" in r:
                    raise GenError(f"Lyria 出错：{response_reason(r['error'])}", sent=True)
                for ch in r.get("choices", []):
                    d = ch.get("delta", {})
                    if (d.get("audio") or {}).get("data"):
                        parts.append(d["audio"]["data"])
                    if d.get("content"):
                        text.append(d["content"])
    except urllib.error.HTTPError as e:
        if e.code >= 500:
            raise GenError(f'HTTP {e.code}：{UNKNOWN_RECEIPT}', sent=True) from None
        with e:
            raise GenError(format_failure('OpenRouter', e.code, b''), sent=True) from None
    except (OSError, HTTPException, ValueError):
        raise GenError(UNKNOWN_RECEIPT, sent=True) from None
    if not parts:
        raise GenError("Lyria 没返回音频", sent=True)
    blob = (b"".join(base64.b64decode(p) for p in parts) if any("=" in p for p in parts[:-1])
            else base64.b64decode("".join(parts)))          # 有的供应商每个包都补齐 padding
    ext = "mp3" if blob[:3] == b"ID3" or blob[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2") else "wav" if blob[:4] == b"RIFF" else "bin"
    out = ctx.out.with_suffix("." + ext)
    out.write_bytes(blob)
    if text:
        out.with_suffix(".txt").write_text("".join(text))
    return {"output": out, "task_id": gid, "model": body["model"]}


ADAPTERS = {"openrouter:lyria": (plan, run)}
