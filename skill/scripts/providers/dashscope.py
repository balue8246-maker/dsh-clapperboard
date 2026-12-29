"""阿里云百炼 DashScope 协议的视频生成（HappyWan），通过可选的 Mopass 兼容网关。

协议照官方文档 https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference ：
- 创建：POST {BASE}/api/v1/services/aigc/video-generation/video-synthesis，头 X-DashScope-Async: enable。
  body = {model, input:{prompt, media:[{type,url}]}, parameters:{reference_task_type, resolution, ratio, duration, audio, watermark}}
- 查询：GET {BASE}/api/v1/tasks/{task_id}；task_status PENDING→RUNNING→SUCCEEDED/FAILED，成功后 output.video_url。
- media.type：first_frame / last_frame（和参考互斥）；reference_image（≤50）/ reference_video（≤10，总 ≤45s；文档写只收 URL，实测 data URL 也收）/ reference_audio。
  提示词里用「图1」「视频1」按各类各自的顺序指代。
- 时长 2–45 秒，24fps；分辨率 1080P/720P/480P；比例 adaptive/21:9/16:9/4:3/1:1/3:4/9:16。

job 字段（和 Seedance 那套对齐，gen.py 不用分支）：
  video（kind=vid.edit：要改的本地 mp4，直接装进请求里送，实测 14 MB 收）, prompt, refs[图片], ref_videos[URL 或本地 mp4], first_frame, last_frame, duration, ratio, resolution, generate_audio(→audio), model
  return_last_frame（默认 true）：成功后把无水印尾帧存成 <产物>.last.jpg，给下一镜当首帧接力。
超时了用 gen.py … <任务名> --resume <task_id> 接着等，别重发。
"""
from __future__ import annotations

import base64
import json
import time

from .common import (GenError, bearer_headers, data_url, display_body, download, format_failure, http, jloads, local_path,
                     mopass_base, next_step_hint, response_reason)

CREATE = "/api/v1/services/aigc/video-generation/video-synthesis"
PENDING_MAX = 4 * 3600


def _base(ctx):
    return (ctx.adapter.get('base_url') or ctx.catalog['providers'][ctx.adapter['provider']].get('base') or mopass_base()).rstrip('/')


def payload(job, proj, ctx=None) -> dict:
    media = []
    ff, lf = job.get("first_frame"), job.get("last_frame")
    refs, rvids = job.get("refs") or [], job.get("ref_videos") or []
    edit = job.get("kind") == "vid.edit"
    if edit:
        rvids = [job["video"]]
    if (ff or lf) and (refs or rvids):
        raise GenError("首帧/尾帧和参考图/参考视频互斥（HappyWan 素材组合规则），二选一。")
    for p, t in ((ff, "first_frame"), (lf, "last_frame")):
        if p:
            lp = local_path(proj, p)
            media.append({"type": t, "url": data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"})
    for p in refs:
        lp = local_path(proj, p)
        media.append({"type": "reference_image",
                      "url": data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"})
    for u in rvids:
        if not str(u).startswith(("http://", "https://", "oss://")):
            lp = local_path(proj, u)
            if not lp.is_file():
                raise GenError(f"找不到参考视频 {lp}。")
            u = "data:video/mp4;base64," + base64.b64encode(lp.read_bytes()).decode()
        media.append({"type": "reference_video", "url": u})
    inp = {"prompt": job["prompt"].strip()}
    if media:
        inp["media"] = media
    par = {"reference_task_type": job.get("reference_task_type", "auto"),
           "resolution": job.get("resolution", "1080P").upper(),
           "ratio": job.get("ratio", "adaptive" if ff or lf else "16:9"),
           "duration": int(job.get("duration", 5)),
           "audio": bool(job.get("generate_audio", True)),
           "watermark": False,
           "return_last_frame": bool(job.get("return_last_frame", True))}
    if edit:                                             # 文档：改视频时画幅和时长只能跟着原片；24 帧、帧数 4 的倍数加 1 的才一帧不少地回来
        par.update(reference_task_type="edit", ratio="adaptive", duration=-1, audio=False, return_last_frame=False)
    model = ctx.model(job) if ctx is not None else job.get('model', 'HappyWan')
    return {"model": model, "input": inp, "parameters": par}


def _req(method, path, ctx, body=None, timeout=120):
    from .mopass import check_auth
    h = bearer_headers(ctx)
    if body is not None:
        h.update({"Content-Type": "application/json", "X-DashScope-Async": "enable"})
    s, b = http(method, _base(ctx) + path, h, json.dumps(body).encode() if body is not None else None, timeout)
    if ctx.adapter.get('provider') == 'mopass':
        check_auth(s, b, 'vid.t2v')
    elif s != 200:
        raise GenError(format_failure('HappyWan 请求失败', s, b), sent=True)
    return s, jloads(b), b


def plan(job, ctx) -> list[str]:
    base = _base(ctx)
    return [f"请求：POST {base}{CREATE}  Authorization: Bearer ***  X-DashScope-Async: enable",
            "body：" + json.dumps(display_body(payload(job, ctx.proj, ctx)), ensure_ascii=False),
            f"轮询：GET {base}/api/v1/tasks/<task_id>（每 15s，最多 {ctx.timeout:.0f}s）→ 下载 output.video_url → {ctx.out}"]


def plan_resume(job, ctx) -> list[str]:
    base = _base(ctx)
    return [f"续等 HappyWan 任务 {ctx.resume}（只查询，不创建）：",
            f"  查询：GET {base}/api/v1/tasks/{ctx.resume}  Authorization: Bearer ***"
            f"（每 15s，最多 {ctx.timeout:.0f}s）→ 下载 output.video_url → {ctx.out}"]


def _wait(tid: str, ctx) -> dict:
    # --timeout 只从开跑（RUNNING）起算；排队最长等 PENDING_MAX 秒。
    t0 = time.time()
    t_run = None
    while (time.time() - (t_run or t0)) < (ctx.timeout if t_run else PENDING_MAX):
        time.sleep(15)
        s, r, raw = _req("GET", f"/api/v1/tasks/{tid}", ctx)
        if s != 200:
            continue
        o = r.get("output") or {}
        st = o.get("task_status")
        if st == "RUNNING" and t_run is None:
            t_run = time.time()
        if st == "SUCCEEDED":
            if not o.get("video_url"):
                raise GenError(f"HappyWan {tid} 成功但没有 video_url", sent=True)
            download(o["video_url"], ctx.out)
            if o.get("last_frame_url"):
                download(o["last_frame_url"], ctx.out.with_name(ctx.out.name + ".last.jpg"))
            return {"task_id": tid, "model": r.get("model")}
        if st == "UNKNOWN" and time.time() - t0 < 300:
            continue    # 允许新建任务的查询索引延迟更新。
        if st in ("FAILED", "CANCELED", "UNKNOWN"):
            reason = response_reason(raw)
            msg = f"HappyWan {tid} {st}：{reason or '（服务方没有返回内容）'}"
            hint = next_step_hint(reason)
            if hint:
                msg += f"\n  {hint}"
            raise GenError(msg, sent=True, final=st != "UNKNOWN")
    raise GenError(f"HappyWan {tid} 等了 {ctx.timeout:.0f}s 还没完成（排队可能超过半小时）；"
                   f"接着等：{ctx.resume_command(tid)}，别重发。",
                   sent=True)


def run(job, ctx) -> dict:
    s, r, raw = _req("POST", CREATE, ctx, payload(job, ctx.proj, ctx))
    tid = (r.get("output") or {}).get("task_id")
    if not tid:
        raise GenError(format_failure("HappyWan 创建失败", s, raw), sent=s == 200)
    ctx.task_created(tid)
    print(f"  HappyWan 任务 {tid} 已创建，轮询中…", flush=True)
    return _wait(tid, ctx)


def resume(job, ctx) -> dict:
    tid = ctx.resume
    print(f"  接着等 HappyWan 任务 {tid}（只查询，不创建）…", flush=True)
    return _wait(tid, ctx)


ADAPTERS = {"mopass:happywan": (plan, run), "dashscope:happywan": (plan, run)}
RESUME = {"mopass:happywan": (plan_resume, resume), "dashscope:happywan": (plan_resume, resume)}
