#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["numpy", "opencv-python-headless", "pillow", "onnxruntime"]
# ///
"""照白模只重拍这一镜（references/clay.md）。在片子目录里跑：
  clay_shot.py plan --cut cuts/cut_v2.json --shot s2 --clay scene.json --look '人、衣服、地方、光' -o study/clay/door [--resolution 720p] [--scene 门口]
  clay_shot.py apply study/clay/door --edited gen/door.mp4 -o shots/s2_v3.mp4 --cut-out cuts/cut_v3.json
  clay_shot.py check study/clay/door --old out/v2.mp4 --new out/v3.mp4 --timeline out/timeline_v3.json
退出码 3：不能用，不写新素材和剪辑表；1：输入、环境或成片核对出错。0 仍要看图。
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from itertools import zip_longest
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, Encoder, FFMPEG, Source, decode, probe, ratio, run_main, vstream
from circle_edit import (Unfit, blur, check_cut_out, gray8, load_json, not_taken, pcm, read_rgb,
                         shot_in_cut, write_rgb)

from clay_people import find, pose, session

CLAY = HERE / 'clay' / 'clay.mjs'
PROMPT = ('视频1是这一镜的白模，只管镜头运动、每个人和每样东西的位置、姿势和动作时间，不要保留灰模外观。'
          '人的长相、衣服、材质和灯光都照图1。{first}严格照视频1的构图和镜头运动，不照图1的站位和手势。'
          '{more}{look}。{his}画面铺满整个画幅，不要黑边。不要字幕和水印；除了上面写明的字，画面里没有别的字。')


def run(*command):
    r = subprocess.run(command, capture_output=True, text=True)
    if r.returncode:
        raise CtvError((r.stderr or r.stdout).strip()[:800] or f'{command[0]} 没跑完。')
    return r.stdout


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', 'utf-8')


def samples(source, n, start=0, span=None, extra=()):
    want = {round(i * (n - 1) / 4) for i in range(5)} | set(extra)
    frames = source.frames_range(start, start + (span or n), n)
    return {i: f for i, f in enumerate(frames) if i in want}


def sheet(path, size, *looks):
    w, h = size
    cell = (360, round(360 * h / w))
    times = [round(i * max(looks[0]) / 4) for i in range(5)]
    rows = [np.hstack([cv.resize(row[i], cell, interpolation=cv.INTER_AREA) for i in times]) for row in looks]
    write_rgb(path, np.vstack(rows))


def overlay(work, new, size):
    """白模的线压在新画面上，开头、中间、结尾各一张。暗处量不出轮廓时，看这张最准。"""
    times, rows = sorted(new), []
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        for t in (times[0], times[len(times) // 2], times[-1]):
            photo, out = Path(tmp) / f'{t}.png', Path(tmp) / f'{t}_over.png'
            write_rgb(photo, new[t])
            run('node', CLAY, 'over', work / 'scene.json', '-f', str(t), '--photo', photo, '-o', out, '--width', str(min(960, size[0] // 2 * 2)))
            rows.append(read_rgb(out))
    write_rgb(work / 'over.jpg', np.vstack(rows))


def when(m, fps, n):
    f = m['f']
    if m.get('all') or f == 0 or f >= n - 1:
        return '从头到尾' if m.get('all') else '结尾' if f else '开头'
    return f'第 {math.floor(f / fps * 10 + .5) / 10:.1f} 秒'   # 和板子上写给他的一样进位


def near(people, want, size):
    """新画面里几个人，哪个是他摆的那个：头、颈、肩离得最近的。"""
    core = [i for i in (5, 6, 17, 18) if str(i) in want]
    tall = np.ptp([want[str(i)][1] for i in (5, 6, 11, 12, 17, 18) if str(i) in want]) * size[1]
    best = min(((np.mean([np.hypot(*(q[i, :2] - np.array(want[str(i)]) * size)) for i in core]), k) for k, q in enumerate(people)), default=None)
    return people[best[1]] if best and best[0] < max(tall, .08 * size[1]) else None


def followed(work, scene, new, old):
    """他亲手摆过的头和手脚，新画面里到了没有。new、old：一帧一帧取画面。量的是从原镜走到他摆的位置，走了几成。
    胳膊腿比的是离自己肩膀多远：人整个偏一点，不算手没到。"""
    size, n = scene['size'], scene['frames']
    marks = [m for m in json.loads(run('node', CLAY, 'set', work / 'scene.json')) if m['at']]
    if not marks:
        return []
    try:
        nets = session('find'), session('pose')
    except (CtvError, ImportError, OSError) as e:
        print(f'认人的程序没跑起来（{e}）。他动过的头和手到没到，只能看图判断。')
        return []
    seen = {}

    def look(take, f, want):
        if (take, f) not in seen:
            image = cv.cvtColor(take(f), cv.COLOR_RGB2BGR)
            seen[take, f] = [pose(nets[1], image, box) for box in find(nets[0], image)[:6]]
        return near(seen[take, f], want, size)

    out = []
    for m in marks:
        part, want, f = (m['path'].split('.') + [''])[1], m['at'], m['f']
        i = {'head': 17, 'lh': 9, 'rh': 10}.get(part, 18)
        if part not in ('', 'head', 'lh', 'rh') or str(i) not in want:
            continue
        base = [j for j in (5, 6) if str(j) in want] if part in ('lh', 'rh') else []

        def spot(q):
            """点在哪（像素）。胳膊从两肩中间量起。"""
            if q is None or min(q[j, 2] for j in [i, *base]) < .35:
                return None
            return q[i, :2] - (np.mean(q[base, :2], axis=0) if base else 0)
        goal = np.array(want[str(i)]) * size - (np.mean([np.array(want[str(j)]) * size for j in base], axis=0) if base else 0)
        # 早到晚到两三帧不算没到。
        span = [g for g in range(f - 4, f + 5, 2) if 0 <= g < n]
        got = [p for g in span if (p := spot(look(new, g, want))) is not None]
        was = spot(look(old, f, want))
        row = dict(path=m['path'], f=f, name=m['name'], when=when(m, scene['fps'], n))
        if len(got) * 2 < len(span) or was is None:
            row['done'] = None
        elif (asked := float(np.hypot(*(goal - was)))) < .035 * size[1]:
            row['done'], row['small'] = None, True
        else:
            left = min(float(np.hypot(*(goal - p))) for p in got)
            row.update(done=round(1 - left / asked, 2), asked=round(asked), left=round(left))
        out.append(row)
    return out


def tell(rows):
    for r in rows:
        head = f'{r["when"]}，{r["name"]}：'
        if r['done'] is None:
            print(head + ('他只动了一点，量不出来，看图。' if r.get('small') else '画面里看不清，量不出来，看图。'))
        else:
            print(head + ('到了' if r['done'] >= .6 else '只到一半' if r['done'] >= .3 else '没到') + f'。要从原镜挪 {r["asked"]} 像素，还差 {r["left"]}。')
    return [r for r in rows if r['done'] is not None and r['done'] < .3]


def cost_hint(job, work):
    """这一镜的估价，含白模参考视频输入秒。算不出来就不说，不影响计划。"""
    try:
        import budget
        from providers.common import configured_model, load_catalog, load_config
        aid = job.get('provider') or 'mopass:happywan'
        cfg, _, _ = load_config(proj=Path.cwd())
        model = configured_model(cfg, aid, load_catalog()['adapters'].get(aid), job)
        cny = budget.estimate(job, aid, model, work).get('cny')
        if cny is None:
            return ''
        res = str(job.get('resolution') or '').lower()
        parts = [f"{job.get('resolution')}，含白模参考视频"]
        if res == '1080p':
            alt = budget.estimate({**job, 'resolution': '720p'}, aid, model, work).get('cny')
            if alt is not None:
                parts.append(f'要省一半可换 --resolution 720p，约 ¥{alt:.2f}')
        elif res == '720p':
            alt = budget.estimate({**job, 'resolution': '480p'}, aid, model, work).get('cny')
            if alt is not None:
                parts.append(f'要更省可换 --resolution 480p，约 ¥{alt:.2f}')
        return f'估价约 ¥{cny:.2f}（{"；".join(parts)}）。'
    except Exception:  # noqa: BLE001 - 估价只是提示，失败不挡 plan
        return ''


def plan(a):
    work, scene = Path(a.out).resolve(), Path(a.clay).resolve()
    run('node', CLAY, 'check', scene)
    clay = load_json(scene, '白模')
    cut = load_json(a.cut, '剪辑表')
    hits = [s for s in cut['shots'] if str(s.get('id')) == a.shot]
    if len(hits) != 1 or hits[0].get('ui'):
        raise CtvError('镜号应在剪辑表里出现一次，且不能拿界面录屏当参考。')
    hit = hits[0]
    scene_name = (a.scene or '').strip() or str(hit.get('scene') or '').strip()
    p = shot_in_cut(a.cut, None, a.shot)
    n, fps, (w, h) = p['n'], p['fps'], p['size']
    if n != clay['frames'] or fps != clay['fps']:
        raise CtvError('白模和这一镜的帧数或帧率不同。核对是不是他看的那一版。')
    cw, ch = clay.get('size', [w, h])
    if abs(cw / ch / (w / h) - 1) > .01:
        raise CtvError('白模和成片的宽高比不同，先对准画幅。')
    if not a.look.strip() or len(a.ref) > 49:
        raise CtvError('写清 --look；额外的 --ref 最多 49 张。')
    k = n // 2 if a.ref_frame is None else a.ref_frame
    if not 0 <= k < n:
        raise CtvError(f'--ref-frame 是镜内帧，写 0 到 {n - 1}。')
    duration = max(4, math.ceil(n / fps))
    if duration > 45:
        raise Unfit('这一镜超过 45 秒，不能一次送去重拍。', '这一镜太长了')
    refs = [str(Path(r).resolve()) for r in a.ref]
    for ref in refs:
        read_rgb(ref)
    work.mkdir(parents=True, exist_ok=True)
    if any((work / name).exists() for name in ('plan.json', 'scene.json', 'ref.jpg', 'look.jpg', 'clay.mp4', 'job.json', 'sheet.jpg', 'over.jpg', 'report.json')):
        raise CtvError('工作目录里已有文件，换个新目录，别盖掉上次的计划。')
    raw = samples(Source(p['src'], fps, p['seq_fps']), n, p['start'], p['count'], [k])
    image, video = work / 'ref.jpg', work / 'clay.mp4'
    write_rgb(image, raw[k], cv.IMWRITE_JPEG_QUALITY, 96)
    # 场景只读。无 size 的旧场景按本片画幅画。
    save(work / 'scene.json', {**clay, 'size': [cw, ch]})
    width = min(1280, max(160, round(min(w, 1280 * w / h) / 2) * 2))
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        base = Path(tmp) / 'base.mp4'
        run('node', CLAY, 'render', work / 'scene.json', '-o', base, '--width', str(width))
        pad = math.ceil(duration * fps) - n
        if pad:
            run(FFMPEG, '-v', 'error', '-nostdin', '-i', base, '-an', '-vf', f'tpad=stop_mode=clone:stop={pad}',
                '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', video)
        else:
            base.rename(video)
    model = samples(Source(video, fps), n)
    sheet(work / 'look.jpg', (w, h), model, raw)
    name = re.sub('[^a-zA-Z0-9_-]+', '-', work.name).strip('-') or 'clay'
    aspect = (w // math.gcd(w, h), h // math.gcd(w, h))
    canvas = f'{aspect[0]}:{aspect[1]}' if aspect in ((16, 9), (4, 3), (1, 1), (3, 4), (9, 16)) else 'adaptive'
    more = '' if not refs else f'{"图2" if len(refs) == 1 else f"图2到图{len(refs) + 1}"}只补长相和材质的细节，不照它的站位、大小和背景。'
    his = sorted((m for m in json.loads(run('node', CLAY, 'set', work / 'scene.json')) if m['says']), key=lambda m: m['f'])
    his = '；'.join(f'{when(m, fps, n)}，{m["says"]}' for m in his)
    job = dict(kind='vid.t2v', provider='mopass:happywan', reference_task_type='reference', resolution=a.resolution,
               ref_videos=[str(video)], refs=[str(image), *refs], duration=duration, ratio=canvas,
               return_last_frame=False, generate_audio=False, need=round(n / fps, 2), shot=a.shot,
               prompt=PROMPT.format(more=more, look=a.look.strip().rstrip('。'),
                                    # 放在最前面还要说重：同一镜试过，只写在末尾，前面一句「右手搭在门把上」就能把它盖过去。
                                    first=his and f'这一镜最要紧的动作：{his}，在那里停一下，看得清清楚楚；原来的姿势作废。',
                                    his=his and f'动作必须做到，和前面的话不一样时照这里：{his}。'))
    if scene_name:
        job['scene'] = scene_name
    save(work / 'plan.json', {**p, 'original': cut, 'ref_frame': k, 'clay': str(scene)})
    save(work / 'job.json', {name: job})
    hint = cost_hint(job, work)
    print(f'看 {work / "look.jpg"}（上白模、下原镜）。原镜里会变、白模里没画的（门从关到开、灯亮起来），写进 --look 再拍。先确认参考图里没有真实界面和客户内容。\n'
          + (f'他摆的动作已经写进提示词：{his}。--look 里别写和它相反的话（原来的手势、站姿），有就换个目录重写。\n' if his else '') +
          f'试跑：gen.py . {work / "job.json"} {name} --dry-run' + (f'\n{hint}' if hint else ''))


def borders(frames):
    """只认反复出现、整行/整列近黑、到画面处突然断开的边；整幅黑场不参与。"""
    measurements, lit = [], []
    for frame in frames.values():
        # 夜景的蓝墙转灰后跟黑边一样暗；三个通道都暗才当黑边。
        g = frame.max(axis=2)
        if g.max() < 24:
            continue
        x, y = [np.flatnonzero((g > 12).mean(axis=axis) > .01) for axis in (0, 1)]
        if x.size and y.size:
            measurements.append([x[0], y[0], g.shape[1] - 1 - x[-1], g.shape[0] - 1 - y[-1]])
            lit.append(g)
    if not measurements:
        raise Unfit('画面全黑或暗得看不清，没法量。', '画面太暗，看不清人和东西')
    bars = np.percentile(measurements, 20, axis=0).astype(int).tolist()
    # 夜里的墙是一路暗下去的，没有断口。实测真黑边的断口在 30 以上，暗墙只有 1 上下；裁了暗墙，人就偏了。
    for side, b in enumerate(bars):
        if not b:
            continue
        g = np.stack([np.rot90(x, side)[:, :b + 8] for x in lit]).astype(np.float32)
        step = g[:, :, b + min(2, b):b + 8].mean(axis=2) - g[:, :, max(0, b - 6):max(1, b - 1)].mean(axis=2)
        if np.percentile(np.median(step, axis=0), 98) < 8:
            bars[side] = 0
    return bars


def outlines(frame):
    g = cv.resize(gray8(frame), (160, 96), interpolation=cv.INTER_AREA)
    return blur(cv.Canny(blur(g, .9), 18, 40).astype(np.float32) / 255, 1.6)


def people(scene, t, size):
    points = json.loads(run('node', CLAY, 'points', scene, '-f', str(t)))
    boxes = {}
    for path, xy in points.items():
        if '.' in path:
            box = boxes.setdefault(path.split('.')[0], [])
            if xy:
                box.append(np.array(xy) / size)
    return boxes


def match(a, b, points=None):
    """用边线的位置而非颜色比。要有明显优势才报错，不把低相关或含糊的峰说成对齐。"""
    h, w = a.shape
    x, y = 0, 0
    if points is not None:
        if len(points) < 3:
            return '没法量'
        pts = np.array(points)
        lo, hi = pts.min(0), pts.max(0)
        if hi[1] - lo[1] < .12 or (lo < -.1).any() or (hi > 1.1).any():
            return '没法量'
        x, y = (np.maximum(0, lo - .055) * [w, h]).astype(int)
        r, d = (np.minimum(1, hi + .055) * [w, h]).astype(int)
        a = a[y:d, x:r]
    if min(a.shape) < 8 or min(a.std(), b.std()) < .008:
        return '没法量'
    pad = np.pad(b, ((h // 3, h // 3), (w // 3, w // 3)))
    scores = cv.matchTemplate(pad, a, cv.TM_CCOEFF_NORMED)
    ox, oy = x + w // 3, y + h // 3
    same = scores[oy, ox]
    _, peak, _, (px, py) = cv.minMaxLoc(scores)
    if points is None:
        flip = cv.matchTemplate(b, cv.flip(a, 1), cv.TM_CCOEFF_NORMED)[0, 0]
        if flip > .60 and flip > same + .20 and flip > peak - .04:
            return '左右反了'
    if peak < .55:
        return '没法量'
    scores[max(0, py - 6):py + 7, max(0, px - 9):px + 10] = -1
    if scores.max() > peak - .07:
        return '没法量'
    if max(abs(px - ox) / w, abs(py - oy) / h) > .08 and peak > same + .2:
        return '整体偏移' if points is None else '人附近的轮廓偏离了白模'
    return '轮廓接近' if same >= .50 else '没法量'


def consensus(pairs):
    """单帧太弱时，跨帧找同一个偏移。正反方向或不同位置接近时不猜。"""
    if len(pairs) < 4:
        return '没法量'
    h, w = pairs[0][0].shape
    ox, oy = w // 3, h // 3
    maps = np.array([[cv.matchTemplate(np.pad(q, ((oy, oy), (ox, ox))), a, cv.TM_CCOEFF_NORMED)
                      for q in (b, cv.flip(b, 1))] for a, b in pairs])
    scores = maps.mean(axis=0)
    flip, y, x = np.unravel_index(scores.argmax(), scores.shape)
    best = scores[flip, y, x]
    scores[flip, max(0, y - 6):y + 7, max(0, x - 9):x + 10] = -1
    if best < .26 or scores.max() > .90 * best or (maps[:, flip, y, x] > .20).sum() < 4:
        return '没法量'
    if flip:
        return '左右反了'
    if max(abs(x - ox) / w, abs(y - oy) / h) > .08:
        return '整体偏移'
    return '多帧合看，整体轮廓接近'


def compare(work, model, new):
    times = sorted(model)
    scene = work / 'scene.json'
    size = load_json(scene, '白模')['size']
    table, pairs = {}, []
    for t in times:
        boxes = people(scene, t, size)
        a, b = outlines(model[t]), outlines(new[t])
        pairs.append((a, b))
        for key, pts in [('全画面', None), *boxes.items()]:
            table.setdefault(key, []).append(match(a, b, pts))
    why = []
    for key, results in table.items():
        print(f'{key}（按时间顺序）：' + '、'.join(results))
        for bad in ('整体偏移', '左右反了', '人附近的轮廓偏离了白模'):
            if results.count(bad) > len(times) / 2:
                why.append(bad)
    if not why and table['全画面'].count('没法量') >= 3:
        combined = consensus(pairs)
        table['合看'] = [combined]
        print('合看：' + combined)
        if combined in ('左右反了', '整体偏移'):
            why.append(combined)
    return table, why


def apply(a):
    work, out, target = Path(a.work), Path(a.out), Path(a.cut_out)
    p = load_json(work / 'plan.json', '计划')
    not_taken(out)
    check_cut_out(p, target)
    if out.suffix.lower() != '.mp4' or out.resolve() == target.resolve():
        raise CtvError('-o 写新的 .mp4 文件名；--cut-out 另起名字。')
    cut = load_json(p['cut'], '原剪辑表')
    if cut != p['original']:
        raise CtvError('计划写好以后原剪辑表变了，先核对版本，再做 plan。')
    n, fps, (w, h) = p['n'], p['fps'], p['size']
    edited = Source(a.edited, fps)
    if edited.kind != 'video':
        raise CtvError('--edited 要用新出的视频。')
    if edited.n < n:
        raise Unfit(f'需要 {n} 帧，只回来 {edited.n} 帧。', '新拍的这一镜太短，动作没拍完')
    raw = samples(edited, n)
    H, W = raw[0].shape[:2]
    left, top, right, bottom = bars = borders(raw)
    iw, ih = W - left - right, H - top - bottom
    print(f'黑边（左上右下，像素）：{bars}')
    if min(iw / W, ih / H) < .60 or min(iw * h / (ih * w), ih * w / (iw * h)) < .75:
        raise Unfit('裁掉黑边后要放大太多或还要裁掉四分之一以上的内容。', '画面边上要裁掉太多')
    scale = max(w / iw, h / ih)
    dx, dy = round((iw * scale - w) / 2), round((ih * scale - h) / 2)

    def fit(f):
        r = cv.resize(f[top:H - bottom, left:W - right], (round(iw * scale), round(ih * scale)),
                      interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_CUBIC)
        return r[dy:dy + h, dx:dx + w]

    model = samples(Source(work / 'clay.mp4', fps), n)
    new = {i: fit(f) for i, f in raw.items()}
    before = samples(Source(p['src'], fps, p['seq_fps']), n, p['start'], p['count'])
    sheet(work / 'sheet.jpg', (w, h), model, before, new)
    overlay(work, new, (w, h))
    table, why = compare(work, model, new)
    source, first = Source(p['src'], fps, p['seq_fps']), lambda s, i, k: next(iter(s.frames_range(i, i + k, 1)))
    step = p['count'] / n
    rows = followed(work, load_json(work / 'scene.json', '白模'), lambda f: fit(first(edited, f, 1)),
                    lambda f: cv.resize(first(source, p['start'] + int(f * step), 1), (w, h)))
    missed = tell(rows)
    save(work / 'report.json', dict(borders=bars, contours=table, why=why, his=rows))
    if missed and not why:
        raise Unfit('他亲手摆的没拍出来：' + '，'.join(r['when'] + r['name'] for r in missed) + '。看 over.jpg 和 sheet.jpg 确认；'
                    '是没拍出来，就把这个动作写得更细（哪只手、到多高、停多久），删掉相反的话再拍',
                    '，'.join(f'{r["name"]}没到你摆的地方' for r in missed))
    if why:
        raise Unfit('看 sheet.jpg：' + '；'.join(why), '新拍的位置和白模对不上')
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        path = Path(tmp) / 'shot.mp4'
        # 保留原 speed，反算应写的源帧数；补给模型的停顿一帧也不取。
        span = p['count']
        encoder = Encoder(path, w, h, fps, span)
        try:
            for frame in edited.frames_range(0, n, span):
                encoder.write(fit(frame))
            encoder.close()
        except BaseException:
            encoder.abort()
            raise
        shot = next(s for s in cut['shots'] if str(s.get('id')) == p['shot'])
        shot['src'], shot['in'] = os.path.relpath(out.resolve(), target.resolve().parent), 0
        shot['picture'] = os.path.relpath((work / 'ref.jpg').resolve(), target.resolve().parent)
        not_taken(out)
        check_cut_out(p, target)
        path.rename(out)
        with target.open('x', encoding='utf-8') as f:
            json.dump(cut, f, ensure_ascii=False, indent=1)
            f.write('\n')
    print(f'新素材 {out}，新剪辑表 {target}。\n'
          f'看 {work / "over.jpg"}（白模的线压在新画面上，从上到下是开头、中间、结尾），人和东西要在线里；'
          f'再看 {work / "sheet.jpg"}（上白模、中原镜、下新画面），核对动作和长相。上面写「没法量」的，只能靠这两张图判断。\n'
          '白模里没画的也对着原镜看：门开没开、灯亮没亮、手里拿的是什么。他没说要改的变了，就得改描述再拍，或在 open 里说出来。')


def check(a):
    p = load_json(Path(a.work) / 'plan.json', '计划')
    tl = load_json(a.timeline, '镜头表')
    errors, start, end, total = [], None, None, 0
    shots = tl['shots']
    old = p['original']['shots']
    if len(shots) != len(old):
        errors.append('镜头数变了')
    for s, t in zip(old, shots):
        stop = total + s['frames']
        if (s['id'], total, stop) != (t['id'], t['start'], t['end']):
            errors.append('镜头顺序或切点变了')
            break
        if str(s['id']) == p['shot']:
            start, end = total, stop
        total = stop
    if errors or start is None:
        print('结果：FAIL（镜头表和原剪辑表对不上）')
        return 1
    for path in (a.old, a.new):
        vs = vstream(probe(path))
        if not vs or [vs['width'], vs['height']] != p['size'] or abs(ratio(vs['avg_frame_rate']) - p['fps']) > .001:
            print('结果：FAIL（成片画幅或帧率和原剪辑表对不上）')
            return 1
    worst, count = 0., 0
    # 同 circle_edit 的抹颗粒、逐帧差、声音容差。zip_longest 也查只差一帧的情形。
    for i, (x, y) in enumerate(zip_longest(decode(a.old), decode(a.new))):
        if x is None or y is None:
            errors.append('帧数变了')
            break
        count += 1
        if not start <= i < end:
            d = blur(x.astype(np.float32) - y, max(1., min(p['size']) / 480))
            worst = max(worst, float(np.abs(d).mean()))
    if count != total or tl.get('frames', total) != total:
        errors.append('帧数和剪辑表不符')
    print(f'共比了 {count} 帧，别的镜头平均差最大的一帧 {worst:.2f}（0–255）')
    if worst > 1.:
        errors.append('别的镜头也变了')
    x, y = pcm(a.old), pcm(a.new)
    if (x is None) != (y is None):
        errors.append('声音多了或少了')
    elif x is not None:
        m = min(len(x), len(y))
        if not m or abs(len(x) - len(y)) > 4800 or np.linalg.norm(x[:m] - y[:m]) > max(.03 * np.linalg.norm(x[:m]), 1e-4 * math.sqrt(m)):
            errors.append('声音变了')
    print('结果：' + ('FAIL（' + '；'.join(errors) + '）' if errors else 'PASS'))
    return int(bool(errors))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(required=True)
    p = sub.add_parser('plan', help='出白模和长相参考，写生成任务')
    for key in ('cut', 'shot', 'clay', 'look'):
        p.add_argument('--' + key, required=True)
    p.add_argument('--ref', action='extend', nargs='+', default=[], help='额外的干净参考图，可重复')
    p.add_argument('--ref-frame', type=int, help='镜内帧，从 0 开始，默认中间')
    p.add_argument('--resolution', choices=('480p', '720p', '1080p'), default='1080p', help='出片分辨率，默认 1080p')
    p.add_argument('--scene', help='同一处、同一批人的名字，用于同场合拍；不写就用剪辑表这一镜的 scene')
    p.add_argument('-o', '--out', required=True)
    p.set_defaults(fn=plan)
    p = sub.add_parser('apply', help='对照白模，只换这一镜')
    p.add_argument('work')
    p.add_argument('--edited', required=True)
    p.add_argument('-o', '--out', required=True)
    p.add_argument('--cut-out', required=True)
    p.set_defaults(fn=apply)
    p = sub.add_parser('check', help='核对帧数、声音和没改的镜头')
    p.add_argument('work')
    for key in ('old', 'new', 'timeline'):
        p.add_argument('--' + key, required=True)
    p.set_defaults(fn=check)
    a = ap.parse_args(argv)
    try:
        return a.fn(a) or 0
    except Unfit as e:
        print(f'不能用：{e}', file=sys.stderr)
        if e.because:
            print(f'对他说：{e.because}。', file=sys.stderr)
        return 3
    except (OSError, KeyError, ValueError, cv.error) as e:
        raise CtvError(f'检查输入文件和本机的 node、ffmpeg：{e}') from e


if __name__ == '__main__':
    run_main(main)
