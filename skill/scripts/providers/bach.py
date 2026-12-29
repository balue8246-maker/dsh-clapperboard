"""Video Rebirth BACH v2: https://www.bach.art/api/docs/create_task"""
from __future__ import annotations

import copy
import json
import math
import time
import uuid
from pathlib import Path

from . import common
from .common import GenError, bearer_headers, display_body, format_failure, local_path, response_reason

BASE = 'https://api-gen-na.bach.art/api/vdr'
DEFAULT_MODEL = 'Bach-1.0-Pro'
MIME = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
        '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'}


def _base(ctx):
    return (ctx.adapter.get('base_url') or (common.mopass_base() if ctx.adapter.get('provider') == 'mopass' else BASE)).rstrip('/')


def _request(ctx, method, path, label, body=None, content_type='application/json'):
    headers = {**bearer_headers(ctx), 'Content-Type': content_type}
    status, raw = common.http(method, _base(ctx) + path, headers, body, timeout=120)
    result = common.jloads(raw)
    if (status != 200 or not isinstance(result, dict) or result.get('code', 200) != 200
            or not isinstance(result.get('data'), dict)):
        raise GenError(format_failure(label, status, raw), sent=True)
    return result['data'], raw


def multipart(path: Path) -> tuple[bytes, str]:
    """One file per batch. Do not disclose local filenames in multipart headers."""
    suffix = path.suffix.lower()
    if suffix not in MIME:
        raise GenError('BACH 素材只支持 PNG、JPEG、WebP、MP4、MOV、MP3、WAV。')
    boundary = uuid.uuid4().hex
    header = (f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="reference{suffix}"\r\n'
              f'Content-Type: {MIME[suffix]}\r\n\r\n').encode()
    return header + path.read_bytes() + f'\r\n--{boundary}--\r\n'.encode(), f'multipart/form-data; boundary={boundary}'


def _upload_local(path: Path, ctx) -> str:
    key = str(path.resolve())
    if ctx.dry:
        rel = path.relative_to(ctx.proj) if path.is_relative_to(ctx.proj) else path
        return f'<上传后填：{rel}>'
    if key in ctx.uploads:
        return ctx.uploads[key]
    if not path.is_file():
        raise GenError(f'找不到 BACH 素材：{path}')
    data, _ = _request(ctx, 'POST', '/batch-upload/commit', 'BACH 上传失败', *multipart(path))
    batch = data.get('batch_id')
    if not common.valid_task_id(batch, ctx.key):
        raise GenError('BACH 上传没有返回有效的批次号。', sent=True)
    deadline = time.monotonic() + ctx.timeout
    while time.monotonic() < deadline:
        data, raw = _request(ctx, 'GET', f'/batch-upload/status/{batch}', 'BACH 查询上传失败')
        results = data.get('results') or []
        item = results[0] if isinstance(results, list) and results and isinstance(results[0], dict) else {}
        if item.get('status') == 'TASK_FAILED':
            raise GenError(f'BACH 素材上传失败：{response_reason(raw)}', sent=True)
        if data.get('status') == 'TASK_SUCCEEDED':
            url = item.get('image_url')  # BACH uses this key even for audio and video.
            if item.get('status') == 'TASK_SUCCEEDED' and isinstance(url, str) and common._is_http_url(url):
                ctx.uploads[key] = url
                return url
            raise GenError(f'BACH 素材上传失败：{response_reason(raw)}', sent=True)
        if data.get('status') not in ('TASK_PENDING', 'TASK_PROCESSING'):
            raise GenError(f'BACH 批量上传失败：{response_reason(raw)}', sent=True)
        time.sleep(2)
    raise GenError('BACH 素材上传超时，尚未创建视频任务。', sent=True)


def payload_and_prep(job, ctx):
    ff, lf = job.get('first_frame'), job.get('last_frame')
    refs = job.get('refs') or []
    videos = job.get('reference_videos') or job.get('ref_videos') or []
    audios = job.get('reference_audios') or []
    edit = job.get('kind') == 'vid.edit' or job.get('task_mode') == 'edit'
    if (ff or lf) and (refs or videos or audios or edit):
        raise GenError('首帧/尾帧和参考图/参考视频互斥（BACH 素材组合规则），二选一。')
    if not all(isinstance(group, list) for group in (refs, videos, audios)):
        raise GenError('BACH 参考图、参考视频、参考音频必须写成列表。')
    if edit:
        if job.get('video'):
            videos = [job['video']]
        if len(videos) != 1:
            raise GenError('BACH 编辑需要 video 或一段 reference_videos。')
    if audios and not (refs or videos):
        raise GenError('BACH 参考音频需要和参考图或参考视频一起使用。')
    task = 'r2v' if refs or videos else 'i2v' if ff or lf else 't2v'
    resolution = str(job.get('resolution', '1080p')).lower()
    if resolution not in ('480p', '1080p', '4k'):
        raise GenError('BACH resolution 只支持 480p、1080p 或 4k。')
    inp = dict(task=task, prompt=job['prompt'].strip(),
               resolution=resolution, generate_audio=bool(job.get('generate_audio', True)))
    if not edit:
        duration = job.get('duration', 5)
        lo, hi = (4, 30) if task == 'r2v' else (5, 16)
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or not lo <= duration <= hi:
            raise GenError(f'BACH {task} duration 必须是 {lo}–{hi} 之间的秒数。')
        ratio = job.get('ratio') or '16:9'
        inp.update(duration=duration, aspect_ratio='auto' if task == 'i2v' or ratio == 'adaptive' else ratio)
    if job.get('seed') is not None:
        if type(job['seed']) is not int or not 1 <= job['seed'] <= 100000:
            raise GenError('BACH seed 必须是 1–100000 之间的整数。')
        inp['seed'] = job['seed']

    pending = []

    def media(entry):
        if isinstance(entry, dict):
            if bool(entry.get('url')) == bool(entry.get('path')) or (entry.get('url') and not common._is_http_url(str(entry['url']))):
                raise GenError('BACH 素材只能写 path 或公网 url 其中之一。')
            entry = entry.get('url') or entry.get('path')
        if not isinstance(entry, str) or not entry.strip() or entry.startswith('data:'):
            raise GenError('BACH 素材需要本地路径或公网 URL。')
        if common._is_http_url(entry):
            return entry
        path = local_path(ctx.proj, entry)
        key = str(path.resolve())
        if ctx.dry and key not in pending:
            pending.append(key)
        return _upload_local(path, ctx)

    if task == 'r2v':
        groups = [('image', refs), ('video', videos), ('audio', audios)]
        inp['task_mode'] = 'edit' if edit else 'auto'
        ref_inputs = []
        for kind, group in groups:
            for item in group:
                row = {'type': kind, 'url': media(item)}
                if kind == 'audio' and isinstance(item, dict) and item.get('start_time') is not None:
                    st = item['start_time']
                    if isinstance(st, bool) or not isinstance(st, (int, float)) or not math.isfinite(st) or st < 0:
                        raise GenError('BACH reference_audios.start_time 必须是非负数。')
                    row['start_time'] = st
                ref_inputs.append(row)
        inp['reference_inputs'] = ref_inputs
    elif task == 'i2v':
        if ff:
            inp['image_url'] = media(ff)
        if lf:
            inp['end_image_url'] = media(lf)
    body = {'model_name': ctx.model(job) or DEFAULT_MODEL, 'input': inp}
    return body, {'pending_uploads': pending}


def plan(job, ctx):
    preview = copy.copy(ctx)
    preview.dry = True  # gen also plans before a real submission, before the final asset check.
    body, prep = payload_and_prep(job, preview)
    return common.upload_plan_lines(prep) + [f'请求：POST {_base(ctx)}/video/v2  Authorization: Bearer ***',
            'body：' + json.dumps(display_body(body), ensure_ascii=False),
            f'轮询：GET {_base(ctx)}/video/v2/<task_id>（每 10s）→ 下载 data.video_url → {ctx.out}']


def plan_resume(job, ctx):
    return [f'续等 BACH 任务（只查询，不创建）：GET {_base(ctx)}/video/v2/{ctx.resume} → {ctx.out}']


def _wait(tid, ctx, model_name):
    deadline = time.monotonic() + ctx.timeout
    while time.monotonic() < deadline:
        data, raw = _request(ctx, 'GET', f'/video/v2/{tid}', 'BACH 查询失败')
        status = data.get('status')
        if status == 'TASK_SUCCEEDED':
            if not data.get('video_url'):
                raise GenError(f'BACH {tid} 成功但没有 video_url。', sent=True)
            common.download(data['video_url'], ctx.out)
            return {'task_id': tid, 'model': model_name, 'duration_returned': (data.get('usage') or {}).get('video_output')}
        if status == 'TASK_FAILED':
            raise GenError(f'BACH {tid} 失败：{response_reason(raw)}', sent=True, final=True)
        if status not in ('TASK_PENDING', 'TASK_PROCESSING'):
            raise GenError(f'BACH {tid} 状态未知；接着等：{ctx.resume_command(tid)}，别重发。', sent=True)
        time.sleep(10)
    raise GenError(f'BACH {tid} 等了 {ctx.timeout:.0f}s 还没完成；接着等：{ctx.resume_command(tid)}，别重发。', sent=True)


def run(job, ctx):
    body, _ = payload_and_prep(job, ctx)
    data, raw = _request(ctx, 'POST', '/video/v2', 'BACH 创建失败', json.dumps(body).encode())
    tid = data.get('task_id')
    if not tid:
        raise GenError(format_failure('BACH 创建失败', 200, raw), sent=True)
    ctx.task_created(tid)
    return _wait(tid, ctx, body['model_name'])


def resume(job, ctx):
    return _wait(ctx.resume, ctx, ctx.model(job) or DEFAULT_MODEL)


ADAPTERS = {'bach:video': (plan, run)}
RESUME = {'bach:video': (plan_resume, resume)}
