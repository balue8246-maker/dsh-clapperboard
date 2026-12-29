"""ark:seedream / ark:seedance —— 火山方舟。状态 implemented（未真跑）。

改写自 zahT3/china 的 china-v5-claude/gen/ark.py（MIT License，https://github.com/zahT3/china）：
请求格式、任务轮询和产物下载照它的写法；去掉了线程池和 sidecar，改成被 gen.py 一次调一条。

文档（2026-12-09 核对）：
- base https://ark.cn-beijing.volces.com/api/v3 ，Authorization: Bearer $ARK_API_KEY
- 图片 POST /images/generations：https://docs.volcengine.com/docs/ark/seedream-5-0-pro?lang=zh
  body：model、prompt、size、output_format、response_format=url、watermark、image（参考图，data URL）
- 视频 POST /contents/generations/tasks：https://ai.volcengine.com/docs/ark-aihub/2647417?lang=zh
  content=[text, image_url(+role first_frame/last_frame)]、resolution、ratio、duration、generate_audio、watermark；
  轮询 GET /contents/generations/tasks/{id}，status=succeeded 后下载 content.video_url。
模型 ID 会更新：任务里写 "model" 覆盖默认，开工前到控制台核对。草稿档：resolution=480p（或换 mini/lite 模型）。
"""
from __future__ import annotations

import json
import time

from .common import (GenError, append_seedance_new_body_fields, bearer_headers, data_url, display_body, download, mopass_base,
                     format_failure, http, jloads, local_path, next_step_hint, prepare_seedance,
                     response_reason, seedance_content, seedance_model_spec, short, upload_plan_lines)

BASE = "https://ark.cn-beijing.volces.com/api/v3"
IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"
VIDEO_MODEL = "doubao-seedance-2-5-260628"


def _base(ctx):
    if ctx.adapter.get('base_url'):
        return ctx.adapter['base_url'].rstrip('/')
    return mopass_base() + '/api/v3' if ctx.adapter.get('provider') == 'mopass' else BASE


def _call(method, path, ctx, body=None, timeout=300):
    s, raw = http(method, _base(ctx) + path, {**bearer_headers(ctx), "Content-Type": "application/json"},
                  None if body is None else json.dumps(body).encode(), timeout)
    if s in (401, 403):
        raise GenError(format_failure('方舟', s, raw), sent=True)
    return s, jloads(raw), raw


# ------------------------------------------------------------------ 图
def image_body(job, ctx) -> dict:
    body = dict(model=ctx.model(job) or IMAGE_MODEL, prompt=job["prompt"].strip(), size=job.get("size", "2560x1440"),
                output_format="png", response_format="url", watermark=False)
    refs = job.get("refs") or ([job["image"]] if job.get("image") else [])
    if len(refs) > 1:
        raise GenError(f"{ctx.name}: ark:seedream 适配器只接 1 张参考图（多图参考没核过文档）。")
    if refs:
        p = local_path(ctx.proj, refs[0])
        body["image"] = data_url(p) if p.exists() else f"data:image/png;base64,<{p.name} 不存在>"
    return body


def plan_image(job, ctx):
    return [f"请求：POST {_base(ctx)}/images/generations  Authorization: Bearer ***",
            "body：" + json.dumps(short(image_body(job, ctx)), ensure_ascii=False), f"→ 下载 data[0].url 到 {ctx.out}"]


def run_image(job, ctx):
    body = image_body(job, ctx)
    s, r, raw = _call("POST", "/images/generations", ctx, body, ctx.timeout)
    if s != 200 or not r.get("data"):
        raise GenError(format_failure("Seedream 创建失败", s, raw), sent=True)
    download(r["data"][0]["url"], ctx.out)
    return {"model": r.get("model") or body["model"]}


# ------------------------------------------------------------------ 视频
def default_resolution(model, catalog, config):
    _, profile = seedance_model_spec(model, catalog, config, configured=True)
    resolutions = profile.get('resolutions')
    return '720p' if resolutions and '1080p' not in resolutions else '1080p'


def _video_body_and_prep(job, ctx):
    if not ctx.model(job):
        ctx.adapter = {**ctx.adapter, "model": VIDEO_MODEL}
    prep = prepare_seedance(job, ctx, ctx.adapter.get('id') or 'ark:seedance')
    body = dict(model=prep["model"], content=seedance_content(prep, job, ctx.proj))
    body["resolution"] = prep["resolution"] or default_resolution(prep['model'], ctx.catalog, ctx.config)
    body["ratio"] = prep["ratio"]
    body["duration"] = prep["duration"]
    body["generate_audio"] = prep["generate_audio"]
    body["watermark"] = prep["watermark"]
    append_seedance_new_body_fields(body, prep)
    return body, prep


def video_body(job, ctx) -> dict:
    return _video_body_and_prep(job, ctx)[0]


def plan_video(job, ctx):
    body, prep = _video_body_and_prep(job, ctx)
    lines = [f"请求：POST {_base(ctx)}/contents/generations/tasks  Authorization: Bearer ***",
             "body：" + json.dumps(display_body(body), ensure_ascii=False),
             f"轮询：GET {_base(ctx)}/contents/generations/tasks/<id>（每 10s，最多 {ctx.timeout:.0f}s）→ 下载 content.video_url → {ctx.out}"]
    return lines + upload_plan_lines(prep)


def plan_resume_video(job, ctx):
    return [f"续等方舟任务 {ctx.resume}（只查询，不创建）：",
            f"  查询：GET {_base(ctx)}/contents/generations/tasks/{ctx.resume}  Authorization: Bearer ***"
            f"（每 10s，最多 {ctx.timeout:.0f}s）→ 下载 content.video_url → {ctx.out}"]


def _wait_video(tid: str, ctx, model: str | None = None, initial_seed=None) -> dict:
    t0 = time.time()
    while time.time() - t0 < ctx.timeout:
        time.sleep(10)
        s, r, raw = _call("GET", f"/contents/generations/tasks/{tid}", ctx, None, 60)
        if s != 200:
            continue
        st = r.get("status")
        if st == "succeeded":
            download((r.get("content") or {}).get("video_url", ""), ctx.out)
            seed_val = r.get("seed") if r.get("seed") is not None else initial_seed
            return {"task_id": tid, "model": r.get("model") or model,
                    "seed": seed_val,
                    "duration_returned": r.get("duration"),
                    "tokens": (r.get("usage") or {}).get("total_tokens")}
        if st in ("failed", "cancelled", "expired"):
            reason = response_reason(raw)
            msg = f"方舟任务 {tid} {st}：{reason or '（服务方没有返回内容）'}"
            hint = next_step_hint(reason)
            if hint:
                msg += f"\n  {hint}"
            raise GenError(msg, sent=True, final=True)
    raise GenError(f"方舟任务 {tid} 等了 {ctx.timeout:.0f}s 还没完成；"
                   f"接着等：{ctx.resume_command(tid)}，别重发。", sent=True)


def run_video(job, ctx):
    body = video_body(job, ctx)
    s, r, raw = _call("POST", "/contents/generations/tasks", ctx, body, 120)
    tid = r.get("id")
    if not tid:
        raise GenError(format_failure("Seedance(方舟) 创建失败", s, raw), sent=True)
    ctx.task_created(tid)
    print(f"  方舟任务 {tid} 已创建，轮询中…", flush=True)
    return _wait_video(tid, ctx, body["model"], r.get("seed"))


def resume_video(job, ctx):
    tid = ctx.resume
    print(f"  接着等方舟任务 {tid}（只查询，不创建）…", flush=True)
    return _wait_video(tid, ctx, ctx.model(job) or VIDEO_MODEL)


ADAPTERS = {"ark:seedream": (plan_image, run_image), "ark:seedance": (plan_video, run_video)}
RESUME = {"ark:seedance": (plan_resume_video, resume_video)}
