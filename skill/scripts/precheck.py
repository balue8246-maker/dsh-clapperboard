#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""本地拍前检查，不调用模型。不改面板写的 .cb-locks.json。

  precheck.py inspect 图.png --subject-box .3,.2,.4,.6 --aspect 16:9 --out report.json
  precheck.py approve-still 片目录 图.png --shot s1 --note 第一眼看清金罐 --assets 女主 眼霜
  precheck.py check-assets 片目录 jobs.json [任务名 ...]
  precheck.py checkpoint 片目录 mode step
  precheck.py checkpoint 片目录 record keyframe --scope s1 --artifact 图.png
  precheck.py checkpoint 片目录 approve brief [--scope s1]
  precheck.py checkpoint 片目录 next
"""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import math
import os
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

LOCKS, LOCAL, CHECKPOINTS = '.cb-locks.json', '.cb-precheck.json', '.cb-checkpoints.json'
PLAN_FIELDS = ('assets', 'require_assets', 'hero', 'require_first_frame_ok', 'built_from_assets', 'subject_box')
QUESTIONS = {
    'brief': '这部片要讲的事和想让人记住的那一点，定了吗？',
    'assets': '人物、产品和场景，就用选好的这些吗？',
    'blocking': '人和东西的位置、镜头怎么摆，这样可以吗？',
    'keyframe': '开头这张图，第一眼能看清重点吗？',
    'motion': '就按这个动作和节奏开始拍视频吗？',
}
STAGES = tuple(QUESTIONS)


class Stop(Exception):
    pass


def root_of(proj, default=None):
    """即使没设预算，也不能从片目录的子目录绕开锁。"""
    dirs = (proj, *list(proj.parents)[:4])
    for name in (LOCKS, LOCAL, CHECKPOINTS):
        for folder in dirs:
            if (folder / name).exists():
                return folder
    return default or proj


def _path(root, value):
    return (Path(root) / Path(value).expanduser()).resolve()


def sha256(path):
    try:
        with Path(path).open('rb') as f:
            return hashlib.file_digest(f, 'sha256').hexdigest()
    except OSError as e:
        raise Stop(f'读不到文件：{path}。') from e


def _read(root, name):
    try:
        doc = json.loads((Path(root) / name).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        raise Stop(f'{name} 读不了，请先恢复片目录里的确认记录。') from e
    if not isinstance(doc, dict) or doc.get('v', 1) != 1:
        raise Stop(f'{name} 格式不对，请先恢复确认记录。')
    return doc


def _write(path, doc):
    with tempfile.NamedTemporaryFile('w', dir=path.parent, encoding='utf-8', delete=False) as f:
        try:
            json.dump(doc, f, ensure_ascii=False, indent=2)
            f.write('\n')
            f.close()
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


@contextmanager
def _edit(root, name):
    # --together 的并发出图各自登记，不能覆盖另一张。锁目录，不锁会被替换的旧文件。
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        doc = _read(root, name)
        doc['v'] = 1
        yield doc
        _write(Path(root) / name, doc)
    finally:
        os.close(fd)


# ------------------------------------------------------------------ 静图过目

def inspect_still(path, subject_box=None, aspect=None):
    try:
        from PIL import Image, ImageOps, ImageStat
    except ImportError as e:
        raise Stop('检查静图需要 Pillow，请用 uv run --script 运行。') from e
    errors, warnings = [], []
    result = dict(ok=False, errors=errors, warnings=warnings)
    try:
        with Image.open(path) as src:
            image = ImageOps.exif_transpose(src).convert('RGBA')
            # 透明区不是可见的图案。
            grey = Image.new('L', image.size)
            grey.paste(image.convert('L'), mask=image.getchannel('A'))
    except (OSError, ValueError, Image.DecompressionBombError):
        errors.append('静图读不了，请换一张完整的图片。')
        return result
    w, h = grey.size
    result.update(width=w, height=h)
    if min(w, h) < 64:
        errors.append('图片短边不到 64 像素，太小了。')
    if aspect:
        try:
            a, b = map(float, aspect.split(':'))
            if not (0 < a < math.inf and 0 < b < math.inf):
                raise ValueError
            if abs(w * b / (h * a) - 1) > .020000001:
                errors.append(f'画幅与 {aspect} 相差超过 2%。')
        except (ValueError, AttributeError, ZeroDivisionError):
            errors.append('画幅请写成 16:9 这样的正数比例。')
    stats = ImageStat.Stat(grey)
    lo, hi = grey.getextrema()
    result.update(luma_std=round(stats.stddev[0], 2), dynamic_range=hi-lo)
    if stats.stddev[0] < 3 or hi-lo < 12:
        errors.append('画面几乎全黑、全白或一片灰，看不清内容。')
    try:
        box = subject_box.split(',') if isinstance(subject_box, str) else subject_box
        x, y, bw, bh = map(float, box if box is not None else (.25, .25, .5, .5))
        if not (0 <= x < x+bw <= 1 and 0 <= y < y+bh <= 1):
            raise ValueError
    except (ValueError, TypeError):
        errors.append('主体框请写 x,y,宽,高，四项在 0 到 1 之间，不能超出画面。')
        return result
    crop = grey.crop((int(x*w), int(y*h), math.ceil((x+bw)*w), math.ceil((y+bh)*h)))
    fg = ImageStat.Stat(crop)
    n = w*h - fg.count[0]
    contrast = abs(fg.mean[0] - (stats.sum[0]-fg.sum[0])/n) if n else None
    result.update(subject_area=bw*bh, contrast=round(contrast, 2) if n else None)
    if bw*bh < .015:
        warnings.append('产品/主体太小，第一眼看不清')
    if contrast is not None and contrast < 20:
        warnings.append('主体和背景太接近，建议压暗背景或补亮边')
    result['ok'] = not errors
    return result


def load_locks(root):
    board, local = _read(root, LOCKS), _read(root, LOCAL)
    for doc in (board, local):
        for field in ('assets', 'pending_cards', 'confirmed_stills', 'private_files'):
            rows = doc.get(field, [])
            if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
                raise Stop('定稿记录损坏，请先在面板重新同步。')
            if field in ('assets', 'pending_cards') and any(not isinstance(row.get('name'), str) for row in rows):
                raise Stop('定稿记录缺少名字，请先在面板重新同步。')
    # 本地登记不能覆盖面板定稿，更不能把面板上的草稿变为批准。
    stills = local.get('stills', {})
    if not isinstance(stills, dict) or any(not isinstance(row, dict) for row in stills.values()):
        raise Stop('首帧登记损坏，请先恢复确认记录。')
    return {**board, 'assets': local.get('assets', []) + board.get('assets', []),
            'private_files': local.get('private_files', []) + board.get('private_files', []),
            'root': Path(root), 'stills': stills}


def _dependencies(locks, names):
    assets = {a['name']: a for a in locks.get('assets', [])}
    pending = {a['name'] for a in locks.get('pending_cards', [])}
    if not isinstance(names, list) or not all(isinstance(n, str) and n.strip() for n in names):
        raise Stop('assets 请写成定稿卡名字列表。')
    deps = {}
    for name in names:
        if name in pending or name not in assets:
            raise Stop(f'「{name}」还没点发送确认，不算定稿。')
        row = assets[name]
        digest = row.get('sha256')
        if not digest or not row.get('path') or sha256(_path(locks.get('root', '.'), row['path'])) != digest:
            raise Stop(f'「{name}」定稿图已变或读不到，请重新确认。')
        deps[name] = digest
    return deps


def record_still(root, path, built_from_assets):
    path = _path(root, path)
    digest = sha256(path)
    with _edit(root, LOCAL) as doc:
        rows = doc.setdefault('stills', {})
        row = rows.setdefault(digest, {})
        row.update(path=str(path), sha256=digest, built_from_assets=dict(built_from_assets))
    return row


def approve_still(root, path, shot=None, note='', assets=None, subject_box=None, aspect=None):
    path = _path(root, path)
    digest = sha256(path)
    report = inspect_still(path, subject_box, aspect)
    if not report['ok']:
        raise Stop('；'.join(report['errors']))
    locks = load_locks(root)
    # 有生成记录时沿用当时的依赖，不能靠再点一次确认把旧图洗成新图。
    old = locks['stills'].get(digest, {}).get('built_from_assets')
    if old is not None:
        _check_deps(locks, old)
    if assets is None:
        names = [a['name'] for a in locks['assets'] if a.get('sha256') == digest]
        assets = list(old) if old is not None else names or [a['name'] for a in locks['assets']]
    deps = {**(old or {}), **_dependencies(locks, assets)}
    if sha256(path) != digest:
        raise Stop('过目时图片变了，请重新看一遍。')
    with _edit(root, LOCAL) as doc:
        row = doc.setdefault('stills', {}).setdefault(digest, {})
        row.update(path=str(path), sha256=digest, approved=True, shot=shot, note=note, built_from_assets=deps)
    return {**row, 'warnings': report['warnings']}


# ------------------------------------------------------------------ 分路与隐私

def _check_deps(locks, recorded):
    if not isinstance(recorded, dict):
        raise Stop('首帧没有有效的定稿来源记录。')
    now = _dependencies(locks, list(recorded))
    for name, digest in recorded.items():
        if now[name] != digest:
            raise Stop(f'「{name}」换过定稿，这张首帧已经过期，请按新图重做。')


def _inputs(job):
    for key in ('first_frame', 'last_frame', 'image', 'video', 'target_video'):
        if job.get(key):
            yield job[key]
    for key in ('refs', 'reference_videos', 'ref_videos', 'reference_audios', 'ref_audios'):
        items = job.get(key) or []
        if not isinstance(items, list):
            raise Stop(f'{key} 请写成列表。')
        yield from items


def _privacy(job, locks, proj):
    root = locks.get('root', proj)
    private = [a for a in locks.get('assets', []) if a.get('private')] + locks.get('private_files', [])
    if not private:
        return
    paths = {_path(root, a[k]) for a in private for k in ('path', 'original') if a.get(k)}
    hashes = {a['sha256'] for a in private if a.get('sha256')}
    for row in private:
        if not row.get('sha256') and row.get('path'):
            path = _path(root, row['path'])
            if path.is_file():
                hashes.add(sha256(path))
    for item in _inputs(job):
        value = item.get('path') if isinstance(item, dict) else item
        if not value or str(value).startswith(('https://', 'http://')):
            continue
        path = _path(proj, value)
        if path in paths or (path.is_file() and sha256(path) in hashes):
            raise Stop('参考素材里有私密图，不可外发。请改用本地合成，或换成允许外发的图。')


def compile_job_assets(job, locks, *, proj=None):
    """返回新任务；built_from_assets 只在本地使用，绝不传给模型。"""
    proj = proj or locks.get('root', '.')
    job = dict(job)
    rows = locks.get('assets', [])
    assets = {a['name']: a for a in rows}
    names = job.get('assets', [])
    if job.get('require_assets') and not names:
        names = list(assets) + [a['name'] for a in locks.get('pending_cards', [])]
        if not names:
            raise Stop('资产还没点发送确认，不算定稿。')
    deps = _dependencies(locks, names)
    if job.get('built_from_assets') is not None:
        _check_deps(locks, job['built_from_assets'])
    first, last = job.get('first_frame'), job.get('last_frame')
    if first or last:
        if any(job.get(k) for k in ('refs', 'reference_videos', 'ref_videos', 'target_video', 'video')):
            raise Stop('首尾帧和多参考不能混用，请只选一种拍法。')
        for frame in (first, last):
            if frame and locks.get('stills'):
                row = locks['stills'].get(sha256(_path(proj, frame)))
                if row:
                    _check_deps(locks, row.get('built_from_assets', {}))
    elif deps:
        refs = list(job.get('refs') or ([job['image']] if job.get('image') else []))
        seen = {_path(proj, ref) for ref in refs}
        for name in deps:
            row = assets[name]
            path = _path(locks.get('root', proj), row['path'])
            if not row.get('private') and path not in seen:
                refs.append(str(path))
                seen.add(path)
        if refs:
            job['refs'] = refs
            if job.get('kind') in ('img.gen', 'image'):
                if job['kind'] == 'image':
                    job.setdefault('provider', 'mopass:image')
                job['kind'] = 'img.ref'
    _privacy(job, locks, proj)
    if deps:
        job['built_from_assets'] = deps
    return job


def check_assets(root, job):
    return compile_job_assets(job, load_locks(root), proj=root)


# ------------------------------------------------------------------ 逐项确认

def checkpoint_state(root):
    doc = _read(root, CHECKPOINTS)
    doc.setdefault('mode', 'auto')
    doc.setdefault('scopes', {})
    if doc['mode'] not in ('step', 'auto') or not isinstance(doc['scopes'], dict):
        raise Stop('确认方式不对，请选逐项确认或自动。')
    if any(not isinstance(rows, dict) or any(not isinstance(row, dict) for row in rows.values())
           for rows in doc['scopes'].values()):
        raise Stop('逐项确认记录损坏，请先恢复。')
    return doc


def checkpoint_mode(root, mode):
    if mode not in ('step', 'auto'):
        raise Stop('确认方式只能是 step 或 auto。')
    with _edit(root, CHECKPOINTS) as doc:
        doc['mode'] = mode
    return checkpoint_state(root)


def _checkpoint(root, stage, scope, digest=None, approve=False):
    if stage not in QUESTIONS or not scope:
        raise Stop('请指定要确认的步骤和镜头。')
    with _edit(root, CHECKPOINTS) as doc:
        stages = doc.setdefault('scopes', {}).setdefault(scope, {})
        row = stages.setdefault(stage, {'status': 'pending'})
        if digest is not None and digest != row.get('sha256'):
            row.update(sha256=digest, status='pending')
            for later in STAGES[STAGES.index(stage)+1:]:
                if stages.get(later, {}).get('status') == 'approved':
                    stages[later]['status'] = 'stale'
        if approve:
            row['status'] = 'approved'
    return row


def record_artifact(root, stage, scope, artifact_path_or_hash):
    value = str(artifact_path_or_hash)
    digest = value.lower() if len(value) == 64 and all(c in '0123456789abcdefABCDEF' for c in value) else sha256(_path(root, value))
    return _checkpoint(root, stage, scope, digest)


def checkpoint_approve(root, stage, scope='film'):
    return _checkpoint(root, stage, scope, approve=True)


def _question(doc, shots=None):
    if doc['mode'] != 'step':
        return None
    scopes = doc['scopes'] or {'film': {}}
    for stage, question in QUESTIONS.items():
        for scope, rows in scopes.items():
            if shots is not None and scope != 'film' and scope not in shots:
                continue
            if rows.get(stage, {}).get('status') != 'approved':
                return ('' if scope == 'film' else f'镜头 {scope}：') + question
    return None


def next_question(root):
    return _question(checkpoint_state(root))


# ------------------------------------------------------------------ 提交之前

def gate(root, batch, as_is=None):
    """先整批核对再回填。省钱建议可用 --as-is，隐私和确认不可绕过。"""
    if not any((Path(root) / f).exists() for f in (LOCAL, LOCKS, CHECKPOINTS)) and not any(
            any(b.get('job', b).get(k) for k in PLAN_FIELDS) for b in batch):
        return
    locks = load_locks(root)
    paid, compiled = set(), []
    for b in batch:
        job = b.get('job', b)
        cap = b.get('cap') or job.get('kind') or ''
        video = cap.startswith('vid.') or cap in ('seedance', 'h3')
        proj = b.get('proj', root)
        name = b.get('name', '')
        try:
            ready = compile_job_assets(job, locks, proj=proj)
            if video and (job.get('hero') or job.get('require_first_frame_ok')):
                if not job.get('first_frame'):
                    raise Stop('重点镜头要先给一张确认过的首帧。')
                path = _path(proj, job['first_frame'])
                digest = sha256(path)
                approved = locks['stills'].get(digest, {}).get('approved') or any(
                    a.get('sha256') == digest for a in locks.get('confirmed_stills', []))
                if not approved:
                    raise Stop('首帧还没确认，或确认后改过图。请先过目并发送确认。')
                report = inspect_still(path, job.get('subject_box'), job.get('ratio') if ':' in str(job.get('ratio')) else None)
                if not report['ok']:
                    raise Stop('；'.join(report['errors']))
            cost = b.get('cost') or {}
            if video and cost.get('basis') != 'plan' and cost.get('cny') != 0:
                paid.add(str(job.get('shot') or name))
            compiled.append(ready)
        except Stop as e:
            raise Stop(f'{name}：{e}' if name else str(e)) from e
    if paid:
        question = _question(checkpoint_state(root), paid)
        if question:
            raise Stop(question)
    for b, ready in zip(batch, compiled):
        if 'job' in b:
            b['job'] = ready


def summary(root, batch):
    try:
        gate(root, batch)
        if any(b.get('job', b).get(k) for b in batch for k in PLAN_FIELDS) or any(
                (Path(root) / f).exists() for f in (LOCAL, LOCKS, CHECKPOINTS)):
            return ['已核对本批定稿、外发限制和确认记录。']
        return []
    except Stop as e:
        return [f'真跑会停：{e}']


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = ap.add_subparsers(dest='cmd', required=True)
    for cmd in ('inspect', 'approve-still'):
        p = commands.add_parser(cmd)
        if cmd == 'approve-still':
            p.add_argument('root', type=Path)
            p.add_argument('--shot')
            p.add_argument('--note', default='')
            p.add_argument('--assets', nargs='+')
        else:
            p.add_argument('--out', type=Path)
        p.add_argument('image')
        p.add_argument('--subject-box')
        p.add_argument('--aspect')
    p = commands.add_parser('check-assets')
    p.add_argument('root', type=Path)
    p.add_argument('jobs', type=Path)
    p.add_argument('names', nargs='*')
    p = commands.add_parser('checkpoint')
    p.add_argument('root', type=Path)
    p.add_argument('action', choices=('mode', 'record', 'approve', 'next', 'show'))
    p.add_argument('value', nargs='?')
    p.add_argument('--scope', default='film')
    p.add_argument('--artifact')
    a = ap.parse_args(argv)
    try:
        if a.cmd == 'inspect':
            result = inspect_still(a.image, a.subject_box, a.aspect)
            if a.out:
                _write(a.out, result)
        elif a.cmd == 'approve-still':
            result = approve_still(a.root, a.image, a.shot, a.note, a.assets, a.subject_box, a.aspect)
        elif a.cmd == 'check-assets':
            jobs = json.loads(a.jobs.read_text(encoding='utf-8'))
            result = {n: check_assets(a.root, jobs[n]) for n in a.names or jobs if not n.startswith('_')}
        elif a.action == 'mode':
            result = checkpoint_mode(a.root, a.value)
        elif a.action == 'record':
            if not a.artifact:
                ap.error('record 要给 --artifact')
            result = record_artifact(a.root, a.value, a.scope, a.artifact)
        elif a.action == 'approve':
            result = checkpoint_approve(a.root, a.value, a.scope)
        elif a.action == 'next':
            print(next_question(a.root) or '没有待确认的事项。')
            return 0
        else:
            result = checkpoint_state(a.root)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return int(a.cmd == 'inspect' and not result['ok'])
    except (Stop, OSError, ValueError, KeyError) as e:
        print(f'检查没通过：{e}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
