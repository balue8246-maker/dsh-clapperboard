#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["onnxruntime", "numpy", "opencv-python-headless"]
# ///
"""给老片搭白模的第二步：把画面里的人认出来，照着摆进场景（references/clay.md「给一镜搭白模」）。
  clay_people.py shots/s2.mp4 --into s2.json [-o study/clay/people] [--start 0] [--most 4]
场景里要先有镜头（clay_cam.py 或 clay.mjs aim 写进去的）。每四分之一秒认一次头、肩、手，
再算出每个人站哪、坐还是站、朝哪、手在哪，写进 people。已经有人的场景不动，除非加 --again。
seen.jpg 是认出来的点画在画面上，先看它认得对不对。
第一次用要下载两个识别模型，一共约 71 兆，存在 ~/.cache/clapperboard/people/，那里写不了就存进 UV_CACHE_DIR，只下这一次。
模型：YOLOX-tiny HumanArt 和 RTMPose-m Halpe26，出自 OpenMMLab MMPose，Apache-2.0。
退出码 3：画面里没认出人。1：输入不对或模型没下成。
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, run_main

# A director may only write inside the workspace, so there the models go beside uv's own cache.
HOMES = [Path.home() / '.cache' / 'clapperboard' / 'people', Path(os.environ.get('UV_CACHE_DIR') or '.cache').resolve() / 'clapperboard-people']
SOURCE = 'https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/'
MODELS = {
    'find': ('yolox_tiny_8xb8-300e_humanart-6f3252f9', 18887737, '36e09ca555916253fa1b5d51bec01e48e98e1f0af966c51ce3e844d8c8fc4cfc', 20283006),
    'pose': ('rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605', 52089522, '55b81170e236040b59fc792ad0a8315301ac4c079a3bdb1095d838aad3088d18', 55685444),
}
BONES = ((17, 18), (18, 19), (5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (11, 12), (0, 3), (0, 4))


def model(kind):
    name, size, sha, big = MODELS[kind]
    for home in HOMES:
        path = home / f'{name}.onnx'
        if path.is_file() and path.stat().st_size == big:
            return path
    for home in HOMES:
        try:
            home.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryFile(dir=home):
                break
        except OSError:
            continue
    else:
        raise CtvError(f'认人的模型没地方存：{HOMES[0]} 和 {HOMES[1]} 都写不了。把 UV_CACHE_DIR 指到工作区里再跑。')
    path = home / f'{name}.onnx'
    print(f'第一次用，在下载认人的模型（{size / 1e6:.0f} 兆）', file=sys.stderr)
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        packed, h = Path(tmp) / 'model.zip', hashlib.sha256()
        try:
            ask = urllib.request.Request(f'{SOURCE}{name}.zip', headers={'User-Agent': 'clapperboard/1'})
            with urllib.request.urlopen(ask, timeout=60) as r, packed.open('wb') as f:
                while chunk := r.read(1 << 20):
                    h.update(chunk)
                    f.write(chunk)
        except OSError as e:
            raise CtvError(f'认人的模型没下成（{e}）。检查网络再跑一次；先不等它，就照 clay.mjs who 手工摆人。') from e
        if h.hexdigest() != sha:
            raise CtvError('认人的模型下载回来不对，没收。再跑一次；还不行就照 clay.mjs who 手工摆人。')
        with zipfile.ZipFile(packed) as z:
            inside = next(n for n in z.namelist() if n.endswith('.onnx'))
            with z.open(inside) as a, (Path(tmp) / 'model.onnx').open('wb') as b:
                shutil.copyfileobj(a, b)
        (Path(tmp) / 'model.onnx').replace(path)
    return path


def session(kind):
    import onnxruntime as ort
    o = ort.SessionOptions()
    o.log_severity_level = 3
    return ort.InferenceSession(str(model(kind)), o, providers=['CPUExecutionProvider'])


def batch(image):
    return np.ascontiguousarray(image.transpose(2, 0, 1)[None], dtype=np.float32)


# Boxes around people, largest first.
def find(net, image):
    side = 416
    r = min(side / image.shape[0], side / image.shape[1])
    small, field = cv.resize(image, (int(image.shape[1] * r), int(image.shape[0] * r))), np.full((side, side, 3), 114, np.uint8)
    field[:small.shape[0], :small.shape[1]] = small
    out = net.run(None, {net.get_inputs()[0].name: batch(field)})[0]
    boxes = out[0][out[0][:, 4] > 0.35][:, :4] / r
    return sorted(boxes.tolist(), key=lambda b: -(b[2] - b[0]) * (b[3] - b[1]))


# 26 points of one person, each with how sure it is.
def pose(net, image, box):
    w, h = 192, 256
    centre, span = np.array([box[0] + box[2], box[1] + box[3]]) / 2, np.array([box[2] - box[0], box[3] - box[1]]) * 1.25
    span = np.array([max(span[0], span[1] * w / h), max(span[1], span[0] * h / w)])
    k = w / span[0]
    m = np.array([[k, 0, w / 2 - centre[0] * k], [0, k, h / 2 - centre[1] * k]])
    crop = (cv.warpAffine(image, m, (w, h), flags=cv.INTER_LINEAR) - np.array([123.675, 116.28, 103.53])) / np.array([58.395, 57.12, 57.375])
    x, y = net.run(None, {net.get_inputs()[0].name: batch(crop)})
    at = np.stack([x[0].argmax(1), y[0].argmax(1)], 1) / 2
    return np.column_stack([(at - [w / 2, h / 2]) / k + centre, np.minimum(x[0].max(1), y[0].max(1))])


def apart(a, b):
    both = [i for i in (0, 5, 6, 17, 18, 19) if a[i, 2] > 0.3 and b[i, 2] > 0.3]
    if len(both) < 2:
        return 9.0
    tall = max(1.0, min(np.ptp(p[[17, 18, 5, 6, 11, 12], 1]) for p in (a, b)))
    return float(np.mean(np.linalg.norm(a[both, :2] - b[both, :2], axis=1)) / tall)


def follow(seen, size, most):
    tracks = []
    for f, people in seen:
        free = [t for t in tracks]
        for p in people:
            near = sorted((apart(t[-1][1], p), i) for i, t in enumerate(free))
            if near and near[0][0] < 0.5:
                free.pop(near[0][1]).append((f, p))
            else:
                tracks.append([(f, p)])
    def big(t):
        return float(np.median([np.linalg.norm(p[17, :2] - p[19, :2]) for _, p in t]))
    kept = [t for t in tracks if len(t) >= max(2, len(seen) * 0.25) and big(t) > size[1] * 0.12]
    return sorted(sorted(kept, key=lambda t: -big(t) * len(t))[:most], key=lambda t: np.median([p[18, 0] for _, p in t]))


def picture(path, images, tracks):
    fs, rows = sorted({t[i][0] for t in tracks for i in (0, len(t) // 2, -1)}), []
    for f in ([fs[0], fs[len(fs) // 2], fs[-1]] if len(fs) > 3 else fs):
        image = images[f].copy()
        thick = max(2, image.shape[1] // 480)
        for n, t in enumerate(tracks, 1):
            p = next((p for g, p in t if g == f), None)
            if p is None:
                continue
            for a, b in BONES:
                if min(p[a, 2], p[b, 2]) > 0.3:
                    cv.line(image, tuple(int(v) for v in p[a, :2]), tuple(int(v) for v in p[b, :2]), (80, 255, 80), thick, cv.LINE_AA)
            for i in (9, 10, 17, 18):
                if p[i, 2] > 0.3:
                    cv.circle(image, tuple(int(v) for v in p[i, :2]), thick * 2, (0, 255, 255), -1, cv.LINE_AA)
            cv.putText(image, str(n), tuple(int(v) for v in p[17, :2]), cv.FONT_HERSHEY_SIMPLEX, thick * 0.6, (0, 0, 0), thick * 3, cv.LINE_AA)
            cv.putText(image, str(n), tuple(int(v) for v in p[17, :2]), cv.FONT_HERSHEY_SIMPLEX, thick * 0.6, (0, 255, 255), thick, cv.LINE_AA)
        rows.append(cv.resize(image, (960, round(960 * image.shape[0] / image.shape[1])), interpolation=cv.INTER_AREA))
    cv.imwrite(str(path), np.vstack(rows), [cv.IMWRITE_JPEG_QUALITY, 88])


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source')
    p.add_argument('--into', required=True)
    p.add_argument('-o', '--out')
    p.add_argument('--start', type=int, default=0)
    p.add_argument('--most', type=int, default=4)
    p.add_argument('--again', action='store_true', help='场景里已经有人也重摆')
    args = p.parse_args()
    into = Path(args.into)
    if not into.is_file():
        raise CtvError(f'{into} 还没有。先跑 clay_cam.py，把镜头写进去。')
    scene = json.loads(into.read_text('utf-8'))
    if not (scene.get('camera') or {}).get('keys'):
        raise CtvError(f'{into} 里还没有镜头。先跑 clay_cam.py 或 clay.mjs aim。')
    if scene.get('people') and not args.again:
        raise CtvError(f'{into} 里已经有人了，没动。真要重摆就加 --again。')
    n, step = int(scene['frames']), max(1, round(float(scene.get('fps') or 24) / 4))
    want, images = sorted({*range(0, n, step), n - 1}), {}
    cap = cv.VideoCapture(args.source)
    for i in range(args.start + n):
        ok, image = cap.read()
        if not ok:
            raise CtvError(f'{args.source} 读不到第 {i} 帧，场景写的是 {n} 帧。')
        if i - args.start in want:
            images[i - args.start] = image
    size, finder, poser, seen = images[0].shape[1::-1], session('find'), session('pose'), []
    for f in want:
        people = []
        for box in find(finder, images[f]):
            q = pose(poser, images[f], box)
            if np.mean(q[[0, 5, 6, 17, 18], 2]) > 0.4 and all(apart(q, o) > 0.15 for o in people):
                people.append(q)
        seen.append((f, people))
    tracks = follow(seen, size, args.most)
    out = Path(args.out) if args.out else into.with_suffix('')
    if not tracks:
        print('画面里没认出人。真有人就照 clay.mjs who 手工摆。', file=sys.stderr)
        return 3
    out.mkdir(parents=True, exist_ok=True)
    picture(out / 'seen.jpg', images, tracks)
    said = out / 'seen.json'
    said.write_text(json.dumps([[{'f': f, 'p': [[round(x / size[0], 5), round(y / size[1], 5), round(float(s), 2)] for x, y, s in q.tolist()]} for f, q in t] for t in tracks]) + '\n', 'utf-8')
    node = shutil.which('node')
    if not node:
        raise CtvError('找不到 node，先跑 doctor.py。')
    done = subprocess.run([node, str(HERE / 'clay' / 'clay.mjs'), 'people', str(into), '--seen', str(said)], capture_output=True, text=True)
    if done.returncode:
        raise CtvError(done.stderr.strip() or '人没摆成。')
    print(done.stdout.strip())
    print(out / 'seen.jpg')
    return 0


if __name__ == '__main__':
    run_main(main)
