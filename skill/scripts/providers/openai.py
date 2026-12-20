"""openai:image —— OpenAI GPT Image（gpt-image-2）：img.gen 走 generations，img.ref 走 edits。状态 implemented（未真跑）。

文档（2026-12-09 核对）：
- 生成 POST https://api.openai.com/v1/images/generations
  https://developers.openai.com/api/reference/resources/images/methods/generate.md
  JSON：model、prompt、size、quality（low/medium/high/auto）、n、output_format；GPT Image 默认返回 data[].b64_json。
- 改图 POST https://api.openai.com/v1/images/edits
  https://developers.openai.com/api/reference/resources/images/methods/edit.md
  multipart：model、prompt、image[]（可多张）、size、quality；返回 data[].b64_json。
key：OPENAI_API_KEY（Authorization: Bearer）。
"""
from __future__ import annotations

import base64
import json
import uuid

from .common import GenError, format_failure, http, jloads, local_path

BASE = "https://api.openai.com/v1"


def _gen_body(job, ctx) -> dict:
    return {"model": ctx.model(job) or "gpt-image-2", "prompt": job["prompt"].strip(),
            "size": job.get("size", "1536x1024"), "quality": job.get("quality", "medium"), "n": 1,
            "output_format": "png"}


def _refs(job, ctx):
    return [local_path(ctx.proj, r) for r in (job.get("refs") or ([job["image"]] if job.get("image") else []))]


def multipart(fields: dict, files: list[tuple[str, str, bytes]]) -> tuple[bytes, str]:
    b = uuid.uuid4().hex
    out = bytearray()
    for k, v in fields.items():
        out += f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode()
    for k, fn, data in files:
        ct = "image/jpeg" if fn.lower().endswith((".jpg", ".jpeg")) else "image/webp" if fn.lower().endswith(".webp") else "image/png"
        out += f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"; filename=\"{fn}\"\r\nContent-Type: {ct}\r\n\r\n".encode()
        out += data + b"\r\n"
    out += f"--{b}--\r\n".encode()
    return bytes(out), f"multipart/form-data; boundary={b}"


def plan(job, ctx) -> list[str]:
    body = _gen_body(job, ctx)
    refs = _refs(job, ctx)
    if ctx.cap == "img.ref" or refs:
        body.pop("n"); body.pop("output_format")
        return [f"请求：POST {BASE}/images/edits（multipart）  Authorization: Bearer ***",
                "字段：" + json.dumps(body, ensure_ascii=False) + "  image[]=" + ", ".join(r.name for r in refs),
                f"→ data[0].b64_json 解码写到 {ctx.out}"]
    return [f"请求：POST {BASE}/images/generations  Authorization: Bearer ***",
            "body：" + json.dumps(body, ensure_ascii=False), f"→ data[0].b64_json 解码写到 {ctx.out}"]


def run(job, ctx) -> dict:
    body = _gen_body(job, ctx)
    refs = _refs(job, ctx)
    auth = {"Authorization": "Bearer " + ctx.key}
    if ctx.cap == "img.ref" or refs:
        body.pop("n"); body.pop("output_format")
        data, ct = multipart(body, [("image[]", r.name, r.read_bytes()) for r in refs])
        s, raw = http("POST", BASE + "/images/edits", {**auth, "Content-Type": ct}, data, ctx.timeout)
    else:
        s, raw = http("POST", BASE + "/images/generations", {**auth, "Content-Type": "application/json"},
                      json.dumps(body).encode(), ctx.timeout)
    r = jloads(raw)
    if s != 200 or not r.get("data"):
        raise GenError(format_failure("OpenAI 图片接口", s, raw), sent=True)
    d = r["data"][0]
    if d.get("b64_json"):
        ctx.out.write_bytes(base64.b64decode(d["b64_json"]))
    else:
        raise GenError("OpenAI 返回里没有 b64_json", sent=True)
    return {"model": r.get("model") or body["model"]}


ADAPTERS = {"openai:image": (plan, run)}
