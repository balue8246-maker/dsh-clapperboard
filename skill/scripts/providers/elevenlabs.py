"""elevenlabs:music / elevenlabs:sfx —— ElevenLabs。状态 implemented（未真跑）。

文档（2026-12-09 核对），header xi-api-key: $ELEVENLABS_API_KEY，返回音频字节：
- 配乐 POST https://api.elevenlabs.io/v1/music?output_format=…
  https://elevenlabs.io/docs/api-reference/music/compose.md
  body：prompt、music_length_ms（3000–600000）、model_id（music_v1/music_v2/music_v2_5）、force_instrumental、seed（不能和 prompt 同用）
- 音效 POST https://api.elevenlabs.io/v1/sound-generation?output_format=…
  https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert.md
  body：text、duration_seconds（0.5–30）、prompt_influence（0–1）、loop、model_id（eleven_text_to_sound_v2/v3）
任务字段：prompt、duration（秒）、model、instrumental（默认 true）、loop、prompt_influence、output_format（默认 mp3_44100_128）。
"""
from __future__ import annotations

import json
import urllib.parse

from .common import GenError, format_failure, http, jloads

BASE = "https://api.elevenlabs.io/v1"


def music_body(job, ctx):
    b = {"prompt": job["prompt"].strip(), "model_id": ctx.model(job) or "music_v1",
         "force_instrumental": bool(job.get("instrumental", True))}
    if job.get("duration") is not None:
        b["music_length_ms"] = int(float(job["duration"]) * 1000)
    return b


def sfx_body(job, ctx):
    b = {"text": job["prompt"].strip(), "model_id": ctx.model(job) or "eleven_text_to_sound_v2"}
    for k_job, k_api in (("duration", "duration_seconds"), ("prompt_influence", "prompt_influence"), ("loop", "loop")):
        if job.get(k_job) is not None:
            b[k_api] = job[k_job]
    return b


def _url(path, job):
    return f"{BASE}{path}?" + urllib.parse.urlencode({"output_format": job.get("output_format", "mp3_44100_128")})


def _run(path, body, job, ctx):
    s, raw = http("POST", _url(path, job), {"xi-api-key": ctx.key, "Content-Type": "application/json"},
                  json.dumps(body).encode(), ctx.timeout)
    if s != 200 or raw[:1] in (b"{", b"["):
        raise GenError(format_failure(f"ElevenLabs {path}", s, raw), sent=True)
    out = ctx.out.with_suffix(".wav" if job.get("output_format", "").startswith("wav") else
                              ".pcm" if job.get("output_format", "").startswith("pcm") else ".mp3")
    out.write_bytes(raw)
    return {"output": out, "model": body["model_id"]}


def plan_music(job, ctx):
    return [f"请求：POST {_url('/music', job)}  xi-api-key: ***", "body：" + json.dumps(music_body(job, ctx), ensure_ascii=False),
            f"→ 音频写到 {ctx.out}"]


def run_music(job, ctx):
    return _run("/music", music_body(job, ctx), job, ctx)


def plan_sfx(job, ctx):
    return [f"请求：POST {_url('/sound-generation', job)}  xi-api-key: ***", "body：" + json.dumps(sfx_body(job, ctx), ensure_ascii=False),
            f"→ 音频写到 {ctx.out}"]


def run_sfx(job, ctx):
    return _run("/sound-generation", sfx_body(job, ctx), job, ctx)


ADAPTERS = {"elevenlabs:music": (plan_music, run_music), "elevenlabs:sfx": (plan_sfx, run_sfx)}
