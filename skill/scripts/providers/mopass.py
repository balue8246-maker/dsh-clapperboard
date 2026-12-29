"""可选的 Mopass 兼容网关：出图、Seedance、H3。无默认地址。"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import time
from pathlib import Path
from types import SimpleNamespace

from .openai import multipart
from .common import (GenError, SEEDANCE_NEW_FIELDS, append_seedance_new_body_fields, bearer_headers, data_url, display_body,
                     download, format_failure, format_failure_detail, http, jloads,
                     load_catalog, load_config, local_path, mopass_base, next_step_hint, prepare_seedance,
                     response_reason, seedance_content, short, upload_plan_lines)

IMAGE_SERIAL_HINT = "mopass:image 一次只发一条（这条路由已串行化），别并发。"


IMAGE = '/v1/images/generations'
EDITS = '/v1/images/edits'
TASKS = '/api/v3/contents/generations/tasks'


class AccessError(GenError):
    def __init__(self, cap, denied, unknown=False):
        self.denied = denied
        action = {'img.gen': '出图', 'img.ref': '改图'}.get(cap, '出视频')
        kind = '出图' if action != '出视频' else '视频'
        why = (f'这把 Mopass 密钥有效，但没有开通{action}模型。请找给你密钥的人开通，或在板子左下角「模型」里另填一把{kind}专用密钥。'
               if denied else f'Mopass {action}密钥无效。请在板子左下角「模型」里检查或更换密钥。')
        if unknown:
            why = f'Mopass {action}请求被拒，请检查密钥和访问权限。'
        super().__init__(why + '先别重试。', sent=True)


def access_tag(adapter, key):
    # Private correlation only; never return this tag in the board API.
    return hashlib.sha256(f'cb-access-v1:{adapter}:{key}'.encode()).hexdigest()


def auth_result(status, raw):
    if status == 401:
        try:
            msg = json.loads(raw).get('message')
        except (ValueError, AttributeError):
            return None
        if msg == 'Unauthorized Model':
            return 'denied'
        if msg == 'Unauthorized API Key':
            return 'bad_key'


def check_auth(status, raw, cap):
    result = auth_result(status, raw)
    if status in (401, 403):
        raise AccessError(cap, result == 'denied', unknown=result is None)


def _request(ctx, path, body=None, timeout=30, refs=()):
    url = mopass_base() + path
    image = path in (IMAGE, EDITS)
    headers = {'Authorization': 'Bearer ' + ctx.key.strip()}
    if not image:
        headers['Accept'] = 'application/json'
    data = None
    if refs:
        data, headers['Content-Type'] = multipart(body, [('image[]', p.name, p.read_bytes()) for p in refs])
    elif body is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(body, ensure_ascii=False).encode()
    label = 'Mopass 出图' if image else 'Seedance ' + ('创建' if data else '查询')
    hint = IMAGE_SERIAL_HINT if image else ''
    try:
        status, raw = http('POST' if data else 'GET', url, headers, data, timeout)
    except (ValueError, OSError):
        raise GenError(label + '失败，请检查密钥和网络。', sent=True) from None
    if not 200 <= status < 300:
        check_auth(status, raw, getattr(ctx, 'cap', 'img.gen' if image else 'vid.t2v'))
        raise GenError(format_failure(label + '失败', status, raw, hint), sent=True)
    try:
        result = json.loads(raw)
    except ValueError:
        result = None
    if not isinstance(result, dict):
        raise GenError(label + '没有返回有效的 JSON 对象。', sent=True)
    return result


def video_content(job, proj: Path) -> list:
    """Ark 格式 content：文本 + 首帧（+ 尾帧）。只给首帧时不写 role（默认首帧）；首尾帧都给才标 role。"""
    content = [{"type": "text", "text": job["prompt"].strip()}]
    ff, lf = job.get("first_frame"), job.get("last_frame")
    for p, role in ((ff, "first_frame"), (lf, "last_frame")):
        if not p:
            continue
        lp = local_path(proj, p)
        url = data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"
        block = {"type": "image_url", "image_url": {"url": url}}
        if lf:
            block["role"] = role
        content.append(block)
    # 全模态参考（Seedance 2.0 reference_image，≤9 张）：不锁首帧构图，只锁画风/角色/场景。
    # 和首帧/尾帧互斥（Ark 三种输入模式互斥）。提示词里用「@图片N」按 refs 顺序指代。
    refs = job.get("refs") or []
    if refs and (ff or lf):
        raise GenError("refs（reference_image）和 first_frame/last_frame 互斥：二选一。")
    for p in refs:
        lp = local_path(proj, p)
        url = data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"
        content.append({"type": "image_url", "image_url": {"url": url}, "role": "reference_image"})
    return content


# ------------------------------------------------------------------ mopass:image
def _image_request(job, ctx):
    body = dict(model=ctx.model(job) or 'gpt-image-2', prompt=job['prompt'].strip(), n=1,
                size=str(job.get('size', '1536x1024')), quality=str(job.get('quality', 'medium')),
                output_format='png')
    if ctx.cap == 'img.ref':
        refs = job.get('refs') or ([job['image']] if job.get('image') else [])
        if not refs:
            raise GenError('改图需要提供参考图。')
        del body['n'], body['output_format']
        return EDITS, body, [local_path(ctx.proj, path) for path in refs]
    return IMAGE, body, []


def plan_image(job, ctx) -> list[str]:
    url, body, refs = _image_request(job, ctx)
    files = '  multipart image[]=' + ', '.join(p.name for p in refs) if refs else ''
    return [f'请求：POST {mopass_base()}{url} → {ctx.out}', '请求体：' + json.dumps(body, ensure_ascii=False) + files]


def run_image(job, ctx) -> dict:
    if ctx.out.exists():
        raise GenError(f'图片已存在，不覆盖：{ctx.out}')
    url, body, refs = _image_request(job, ctx)
    data = _request(ctx, url, body, min(ctx.timeout, 200), refs).get('data')
    try:
        png = base64.b64decode(data[0]['b64_json'], validate=True)
        if not png:
            raise ValueError
    except (KeyError, IndexError, TypeError, ValueError):
        raise GenError('出图失败：网关没有返回有效的图片数据。', sent=True) from None
    ctx.out.parent.mkdir(parents=True, exist_ok=True)
    with ctx.out.open('xb') as f:
        f.write(png)
    return {}


# ------------------------------------------------------------------ mopass:seedance
def _seedance_direct_ctx(job: dict, proj: Path):
    """直接调 seedance_payload(job, proj) 时的最小上下文（配置 / 目录仍从本机读）。"""
    cat = load_catalog()
    cfg, _, _ = load_config(None, proj)
    return SimpleNamespace(proj=proj, catalog=cat, config=cfg or {},
                           adapter=cat["adapters"]["mopass:seedance"], meta={},
                           name=job.get("name") or "?", dry=False)


def _seedance_payload_and_prep(job, proj: Path, ctx):
    prep = prepare_seedance(job, ctx, ctx.adapter.get('id') or 'mopass:seedance')
    body = {"model": prep["model"], "content": seedance_content(prep, job, proj),
            "ratio": prep["ratio"], "duration": prep["duration"],
            "generate_audio": prep["generate_audio"], "watermark": prep["watermark"]}
    if prep["resolution"]:
        body["resolution"] = prep["resolution"]
    append_seedance_new_body_fields(body, prep)
    return body, prep


def seedance_payload(job, proj: Path, ctx=None) -> dict:
    if ctx is None:
        ctx = _seedance_direct_ctx(job, proj)
    return _seedance_payload_and_prep(job, proj, ctx)[0]


def _seedance_request(job, ctx):
    body, prep = _seedance_payload_and_prep(job, ctx.proj, ctx)
    if not (prep['profile_name'] == 'custom' or job.get('first_frame') or job.get('last_frame') or job.get('refs') or job.get('resolution')
            or any(k in job for k in SEEDANCE_NEW_FIELDS)):
        # 旧纯文字命令的校验、字段顺序；原生 payload 分支允许 adaptive 和 -1。
        if not re.fullmatch(r'\d{1,2}:\d{1,2}', str(body['ratio'])) or not 1 <= body['duration'] <= 30:
            raise GenError('Seedance 纯文字任务请写明比例（如 16:9）和正整数秒数。')
        body = {k: body[k] for k in ('model', 'content', 'generate_audio', 'ratio', 'duration', 'watermark')}
    return body, prep


def _wait_plan(tid, ctx):
    return f'轮询：GET {mopass_base()}{TASKS}/{tid}（每 4s，最多 {ctx.timeout:.0f}s）→ 下载视频 → {ctx.out}'


def plan_seedance(job, ctx) -> list[str]:
    body, prep = _seedance_request(job, ctx)
    return [f'请求：POST {mopass_base()}{TASKS}', '请求体：' + json.dumps(display_body(body), ensure_ascii=False),
            _wait_plan('<task_id>', ctx)] + upload_plan_lines(prep)


def _task_id(value, ctx):
    if not re.fullmatch(r'[A-Za-z0-9._-]{1,160}', value) or (ctx.key and ctx.key.strip() in value):
        raise GenError('Seedance 没有有效的任务号。', sent=True)
    return value


def plan_resume_seedance(job, ctx) -> list[str]:
    return ['续等 Seedance 任务（只查询，不创建）：', _wait_plan(_task_id(ctx.resume, ctx), ctx)]


def _field(obj, *paths):
    for path in paths:
        value = obj
        for name in path.split('.'):
            value = value.get(name) if isinstance(value, dict) else None
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ''


def _used(obj):
    """这一条实际用了多少 token（各家包法不一样，往里找 usage）；没有就 None。"""
    if not isinstance(obj, dict):
        return None
    usage = obj.get('usage')
    if isinstance(usage, dict):
        n = usage.get('total_tokens') or usage.get('completion_tokens')
        if isinstance(n, int) and not isinstance(n, bool) and n > 0:
            return n
    return next((n for k in ('data', 'task', 'response') if (n := _used(obj.get(k)))), None)


def _seedance_wait(tid, ctx):
    deadline = time.monotonic() + round(ctx.timeout)
    while (remaining := deadline - time.monotonic()) > 0:
        try:
            result = _request(ctx, TASKS + '/' + tid, timeout=min(30, remaining))
        except AccessError:
            raise
        except GenError as exc:
            raise GenError(f'{exc}；接着等：{ctx.resume_command(tid)}，别重发。', sent=True) from None
        state = _field(result, 'status', 'state', 'data.status', 'data.state', 'task.status', 'response.status').lower()
        if state in ('failed', 'error', 'cancelled', 'canceled'):
            detail = json.dumps(result, ensure_ascii=False).replace(ctx.key.strip(), '***')
            raise GenError(format_failure_detail(f'Seedance 任务 {tid} 失败（{state}）', detail), sent=True, final=True)
        if state in ('succeeded', 'success', 'completed', 'done'):
            url = _field(result, 'response.content.video_url', 'content.video_url', 'data.response.content.video_url',
                         'task.response.content.video_url', 'data.content.video_url')
            if not url.startswith('https://') or ctx.out.suffix.lower() != '.mp4':
                raise GenError(f'Seedance {tid} 缺少 HTTPS 视频地址或输出不是 .mp4。', sent=True)
            try:
                download(url, ctx.out, 30, max_bytes=250 * 1024**2)
            except (OSError, ValueError, GenError) as exc:
                detail = str(exc) if isinstance(exc, GenError) else '请检查网络及磁盘空间'
                raise GenError(f'视频下载失败：{detail}；接着等：{ctx.resume_command(tid)}，别重发。', sent=True) from None
            return _used(result)
        time.sleep(max(0, min(4, deadline - time.monotonic())))
    raise GenError(f'Seedance 任务 {tid} 等了 {ctx.timeout:.0f}s 还没完成；'
                   f'接着等：{ctx.resume_command(tid)}，别重发。', sent=True)


def run_seedance(job, ctx) -> dict:
    body, _ = _seedance_request(job, ctx)
    result = _request(ctx, TASKS, body)
    tid = _task_id(_field(result, 'id', 'data.id', 'task.id', 'data.task.id', 'response.id'), ctx)
    ctx.task_created(tid)
    print(f'  Seedance 任务 {tid} 已创建，等待…', flush=True)
    tokens = _seedance_wait(tid, ctx)
    # 保持旧路径：成功后额外查一次 seed / duration；失败不影响已落盘视频。
    try:
        meta = _request(ctx, TASKS + '/' + tid)
        if isinstance(meta.get('data'), dict) and 'seed' not in meta:
            meta = meta['data']
    except GenError:
        meta = {}
    tokens = tokens or _used(meta)
    return {'task_id': tid, 'seed': meta.get('seed'), 'duration_returned': meta.get('duration'),
            **({'tokens': tokens} if tokens else {})}


def resume_seedance(job, ctx) -> dict:
    tid = _task_id(ctx.resume, ctx)
    print(f'  接着等 Seedance 任务 {tid}（只查询，不创建）…', flush=True)
    tokens = _seedance_wait(tid, ctx)
    return {'task_id': tid, 'seed': None, **({'tokens': tokens} if tokens else {})}


# ------------------------------------------------------------------ mopass:h3
def h3_payload(job, proj: Path, ctx=None) -> dict:
    bad = [k for k in SEEDANCE_NEW_FIELDS + ("upload_cmd",) if k in job]
    if bad:
        raise GenError(f"mopass:h3 不支持字段 {', '.join(bad)}（只有 Seedance 适配器支持这些字段；不支持的不悄悄丢掉）。")
    model = ctx.model(job) if ctx is not None else job.get('model')
    body = {"model": model or "MiniMax-H3", "content": video_content(job, proj)}
    for k in ("duration", "resolution", "ratio"):
        if job.get(k) is not None:
            body[k] = job[k]
    return body


def _h3_base(ctx):
    return (ctx.adapter.get('base_url') or mopass_base()).rstrip('/')


def h3_req(method, path, ctx, body=None, timeout=120):
    s, b = http(method, _h3_base(ctx) + path, {**bearer_headers(ctx), "Content-Type": "application/json"},
                json.dumps(body).encode() if body else None, timeout)
    if ctx.adapter.get('provider') == 'mopass':
        check_auth(s, b, 'vid.t2v')
    elif s != 200:
        raise GenError(format_failure('H3 请求失败', s, b), sent=True)
    return s, jloads(b), b


def plan_h3(job, ctx) -> list[str]:
    return [f"请求：POST {_h3_base(ctx)}/v2/video_generation  Authorization: Bearer ***",
            "body：" + json.dumps(short(h3_payload(job, ctx.proj, ctx)), ensure_ascii=False),
            f"轮询：GET {_h3_base(ctx)}/v2/query/video_generation/<task_id>（每 10s，最多 {ctx.timeout:.0f}s）→ 下载 task.content.url → {ctx.out}"]


def plan_resume_h3(job, ctx) -> list[str]:
    return [f"续等 H3 任务 {ctx.resume}（只查询，不创建）：",
            f"  查询：GET {_h3_base(ctx)}/v2/query/video_generation/{ctx.resume}  Authorization: Bearer ***"
            f"（每 10s，最多 {ctx.timeout:.0f}s）→ 下载 task.content.url → {ctx.out}"]


def _h3_wait(tid: str, ctx) -> dict:
    t0 = time.time()
    while time.time() - t0 < ctx.timeout:
        time.sleep(10)
        s, r, raw = h3_req("GET", f"/v2/query/video_generation/{tid}", ctx)
        if s != 200:
            continue
        t = r.get("task", r)
        st = t.get("status")
        if st == "succeeded":
            url = (t.get("content") or {}).get("url") or (t.get("content") or {}).get("video_url")
            if not url:
                raise GenError(f"H3 {tid} 成功但没有视频地址", sent=True)
            download(url, ctx.out)
            return {"task_id": tid}
        if st in ("failed", "cancelled", "canceled", "expired"):
            reason = response_reason(raw)
            msg = f"H3 {tid} {st}：{reason or '（服务方没有返回内容）'}"
            hint = next_step_hint(reason)
            if hint:
                msg += f"\n  {hint}"
            raise GenError(msg, sent=True, final=True)
    raise GenError(f"H3 {tid} 等了 {ctx.timeout:.0f}s 还没完成；"
                   f"接着等：{ctx.resume_command(tid)}，别重发。",
                   sent=True)


def run_h3(job, ctx) -> dict:
    s, r, raw = h3_req("POST", "/v2/video_generation", ctx, h3_payload(job, ctx.proj, ctx))
    tid = r.get("task_id") or (r.get("task") or {}).get("id") or r.get("id")
    if not tid:
        raise GenError(format_failure("H3 创建失败", s, raw), sent=True)
    ctx.task_created(tid)
    print(f"  H3 任务 {tid} 已创建，轮询中…", flush=True)
    return _h3_wait(tid, ctx)


def resume_h3(job, ctx) -> dict:
    tid = ctx.resume
    print(f"  接着等 H3 任务 {tid}（只查询，不创建）…", flush=True)
    return _h3_wait(tid, ctx)


ADAPTERS = {
    "mopass:image": (plan_image, run_image),
    "mopass:seedance": (plan_seedance, run_seedance),
    "mopass:h3": (plan_h3, run_h3),
}
RESUME = {
    "mopass:seedance": (plan_resume_seedance, resume_seedance),
    "mopass:h3": (plan_resume_h3, resume_h3),
}
