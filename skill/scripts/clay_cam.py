#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "opencv-python-headless"]
# ///
"""给老片搭白模的第一步：从片子自己的动里算出镜头怎么走（references/clay.md「给一镜搭白模」）。
  clay_cam.py shots/s2.mp4 --height 0.94 -o study/clay/cam [--edge 2] [--into s2.json]
      什么都不用先量。它自己找平着的边，猜哪条是桌沿，编上号画在 edges.jpg。猜错了才加 --edge 号。height 是桌子离地多高。
  clay_cam.py shots/s2.mp4 --flat "700,700 1250,800 1700,1020" --edge "600,690 1075,1075" --height 0.94 -o study/clay/cam
      自己找不到时才这样指。[--size "820,1010 980,1015 0.15"] [-f 0] [--start 0 --frames 97] [--lens 35]
  clay_cam.py study/clay/cam --ask "910,60 1290,300" -f 0
flat 圈住画面上的一块桌面（没有桌子就圈地面，height 写 0），edge 是一条桌沿的两头，height 是它离地多高（米）。
up 是画面上两根以上竖直的线（窗框、门框、墙角），每根写两头。平时不用写，它自己找；它说没找到再写。
size 是平放在这块面上、知道多长的一样东西（两头和米数）。没有就当镜头离地 1.5 米。
算出来：桌沿往右是横轴，edge 的第一个点是原点。grid.jpg 把桌面格子（每格 20 厘米）画回原片。
镜头不动、只在原地转、或只推近一点点的，同一条命令，它自己换个算法：照画面里的竖线定镜头朝哪，焦距当 35，墙放在哪是猜的，
从这个镜头看过去都压得住原画面。没有竖线时当平视算，格子不贴就加 --down 度数（镜头往下看多少度，往上看写负数）。这时 --edge 可以单独写两头。
ask：画面上这些点在房间里的位置，用来放墙、窗和柜子。
退出码 1：输入不对。
"""
import argparse
import json
import math
import sys
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.optimize import least_squares
from scipy.sparse import lil_matrix

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, run_main

MOST = 700      # tracked points kept for the solve, spread over the picture
WIDE = 1280     # points are followed at this width


def spots(text, n, what):
    try:
        p = [tuple(float(v) for v in s.split(',')) for s in text.split()]
    except ValueError:
        p = []
    if len(p) < n or any(len(q) != 2 for q in p):
        raise CtvError(f'{what} 写成 "横,竖 横,竖"，至少 {n} 个点。')
    return np.array(p)


def frames_of(path, start, count):
    cap = cv.VideoCapture(str(path))
    total = int(cap.get(cv.CAP_PROP_FRAME_COUNT))
    if not cap.isOpened() or total < 1:
        raise CtvError(f'{path} 读不成片子。')
    count = count or total - start
    if start < 0 or count < 8 or start + count > total:
        raise CtvError(f'{path} 一共 {total} 帧，从 {start} 起取不到 {count} 帧（至少 8 帧）。')
    out = []
    for i in range(start + count):
        ok, image = cap.read()
        if not ok:
            raise CtvError(f'{path} 第 {i} 帧读不出来。')
        if i >= start:
            out.append(image)
    return out


# ---- following points from frame to frame: neighbours differ little, so even a dark, soft picture holds.
def follow(images, keys):
    h, w = images[0].shape[:2]
    size = (WIDE, round(h * WIDE / w))
    even = cv.createCLAHE(4, (12, 8))
    gray = [even.apply(cv.resize(cv.cvtColor(i, cv.COLOR_BGR2GRAY), size, interpolation=cv.INTER_AREA)) for i in images]
    how = dict(winSize=(21, 21), maxLevel=4, criteria=(3, 30, 0.01))
    live, ids, tracks = np.zeros((0, 1, 2), np.float32), [], []
    for f, now in enumerate(gray):
        if f and len(live):
            there, a, _ = cv.calcOpticalFlowPyrLK(gray[f - 1], now, live, None, **how)
            back, b, _ = cv.calcOpticalFlowPyrLK(now, gray[f - 1], there, None, **how)
            x, y = there[:, 0, 0], there[:, 0, 1]
            good = (a[:, 0] == 1) & (b[:, 0] == 1) & (np.abs(back - live).max((1, 2)) < 0.5)
            good &= (x > 3) & (y > 3) & (x < size[0] - 4) & (y < size[1] - 4)
            live, ids = there[good], [i for i, g in zip(ids, good) if g]
        if f in keys:
            for p, i in zip(live[:, 0], ids):
                tracks[i][f] = p / WIDE * w
            mask = np.full(size[::-1], 255, np.uint8)
            for p in live[:, 0]:
                cv.circle(mask, (int(p[0]), int(p[1])), 10, 0, -1)
            new = cv.goodFeaturesToTrack(now, 700, 0.004, 10, mask=mask)
            if new is not None:
                for p in new[:, 0]:
                    ids.append(len(tracks))
                    tracks.append({f: p / WIDE * w})
                live = np.concatenate([live, new]).astype(np.float32)
    # The longest ones, but not all from one bright corner.
    cells, kept = {}, []
    for t in sorted((t for t in tracks if len(t) >= 4), key=len, reverse=True):
        f = min(t)
        cell = (f, int(t[f][0] / w * 16), int(t[f][1] / h * 9))
        cells[cell] = cells.get(cell, 0) + 1
        if cells[cell] <= 6:
            kept.append(t)
    return kept[:MOST], [t for t in tracks if len(t) >= 3]


def turn(r):
    return cv.Rodrigues(np.asarray(r, float))[0]


def place(t, pose, K, off=5):
    fs = [k for k in t if k in pose]
    if len(fs) < 2:
        return None
    rows = []
    for k in fs:
        m, (x, y) = K @ np.column_stack(pose[k]), t[k]
        rows += [x * m[2] - m[0], y * m[2] - m[1]]
    v = np.linalg.svd(np.array(rows))[2][-1]
    if abs(v[3]) < 1e-9:
        return None
    v = v[:3] / v[3]
    for k in fs:
        c = pose[k][0] @ v + pose[k][1]
        if c[2] <= 0 or np.hypot(*((K @ c / c[2])[:2] - t[k])) > off:
            return None
    return v


def bundle(tracks, pose, where, f, size, soft, lens):
    ks, ids = sorted(pose), list(where)
    seen = np.array([(ks.index(k), j, *tracks[i][k]) for j, i in enumerate(ids) for k in tracks[i] if k in pose])
    ci, pi, xy, m = seen[:, 0].astype(int), seen[:, 1].astype(int), seen[:, 2:], len(ks)
    x0 = np.concatenate([[math.log(f)], *[np.r_[cv.Rodrigues(pose[k][0])[0].ravel(), pose[k][1]] for k in ks], *[where[i] for i in ids]])
    usual = math.log((lens or 35) / 36 * size[0])
    far = lambda x: math.exp(usual if lens else x[0])

    def off(x):
        c, y = x[1:1 + 6 * m].reshape(m, 6), x[1 + 6 * m:].reshape(-1, 3)[pi]
        r = c[ci, :3]
        a = np.linalg.norm(r, axis=1, keepdims=True) + 1e-12
        u = r / a
        z = y * np.cos(a) + np.cross(u, y) * np.sin(a) + u * (u * y).sum(1, keepdims=True) * (1 - np.cos(a)) + c[ci, 3:]
        e = z[:, :2] / np.maximum(z[:, 2:], 1e-3) * far(x) + [size[0] / 2, size[1] / 2] - xy
        return np.r_[e.ravel(), (x[0] - usual) * 12]

    shape, rows = lil_matrix((len(seen) * 2 + 1, len(x0)), dtype=int), np.arange(len(seen))
    for d in (0, 1):
        shape[rows * 2 + d, 0] = 1
        for c in range(6):
            shape[rows * 2 + d, 1 + ci * 6 + c] = 1
        for c in range(3):
            shape[rows * 2 + d, 1 + 6 * m + pi * 3 + c] = 1
    shape[-1, 0] = 1
    s = least_squares(off, x0, jac_sparsity=shape, loss='soft_l1', f_scale=soft, x_scale='jac', max_nfev=40)
    c, y, e = s.x[1:1 + 6 * m].reshape(m, 6), s.x[1 + 6 * m:].reshape(-1, 3), np.hypot(*off(s.x)[:-1].reshape(-1, 2).T)
    worst = np.array([np.median(e[pi == j]) for j in range(len(ids))])
    return {k: (turn(c[j, :3]), c[j, 3:]) for j, k in enumerate(ks)}, {i: y[j] for j, i in enumerate(ids)}, far(s.x), worst, float(np.median(e))


def solve(tracks, keys, size, lens):
    f = (lens or 35) / 36 * size[0]
    K = np.array([[f, 0, size[0] / 2], [0, f, size[1] / 2], [0, 0, 1]])
    best = None
    for i, a in enumerate(keys):
        for b in keys[i + 2:]:
            both = [t for t in tracks if a in t and b in t]
            if len(both) < 40:
                continue
            p, q = (np.array([t[k] for t in both], float) for k in (a, b))
            try:
                E, ok = cv.findEssentialMat(p, q, K, cv.RANSAC, 0.999, 2.0 * size[0] / 1920)
            except cv.error:      # nothing moved at all: there is no equation to solve
                continue
            if E is None or E.shape != (3, 3):
                continue
            flat = cv.findHomography(p, q, cv.RANSAC, 3.0 * size[0] / 1920)[1]
            _, r, t, front = cv.recoverPose(E, p, q, K, mask=ok.copy())
            score = int((front > 0).sum()) - 0.7 * int(flat.sum() if flat is not None else 0)
            if best is None or score > best[0]:
                best = score, a, b, r, t.ravel()
    if not best:
        raise Still
    _, a, b, r, t = best
    pose = {a: (np.eye(3), np.zeros(3)), b: (r, t)}
    where = {}

    def more():
        for i, tr in enumerate(tracks):
            if i not in where:
                v = place(tr, pose, K)
                if v is not None:
                    where[i] = v
    more()
    while todo := [k for k in keys if k not in pose]:
        k = max(todo, key=lambda k: sum(k in tracks[i] for i in where))
        ids = [i for i in where if k in tracks[i]]
        ok = len(ids) >= 12 and cv.solvePnPRansac(np.array([where[i] for i in ids]), np.array([tracks[i][k] for i in ids], float), K, None, reprojectionError=6, iterationsCount=400)
        if not ok or not ok[0]:
            break
        pose[k] = turn(ok[1]), ok[2].ravel()
        more()
    if len(pose) < min(4, len(keys)) or len(where) < 25:
        raise Still
    pose, where, f, far, _ = bundle(tracks, pose, where, f, size, 2.0, lens)
    where = {i: v for (i, v), e in zip(where.items(), far) if e < 3}
    if len(where) < 20:
        raise Still
    pose, where, f, far, mean = bundle(tracks, pose, where, f, size, 1.0, lens)
    eyes = {k: -r.T @ t for k, (r, t) in pose.items()}
    # How much nearer and further things slide against each other: without that, distance is a guess.
    ends, deep = list(eyes.values()), np.median([np.linalg.norm(v - eyes[a]) for v in where.values()])
    apart = max(np.linalg.norm(p - q) for p in ends for q in ends)
    if apart / deep < 0.03:
        raise Still
    return pose, where, f, mean


class Still(Exception):
    pass


# ---- the camera stands still, or turns on its spot, or creeps closer: nothing slides against anything else, so no distance can be
# measured. One picture still tells which way the camera looks, and so where everything on the floor and on a table of known height is.
# What stands behind is put on a wall at a guessed distance: from this camera it covers itself all the same.
def turned(tracks, keys, f, size):
    """How the camera had turned at each moment since the first, and how much larger things had grown; which tracks agree."""
    middle, done, held = np.array(size) / 2, {keys[0]: (np.eye(3), 1.0)}, set()
    seen = {k: {i for i, t in enumerate(tracks) if k in t} for k in keys}
    while todo := [k for k in keys if k not in done]:
        k, j = max(((k, j) for k in todo for j in done), key=lambda q: (len(seen[q[0]] & seen[q[1]]), -abs(q[0] - q[1])))
        ids = sorted(seen[k] & seen[j])
        if len(ids) < 8:      # too little to go by: taken to have stayed as it was
            done[k] = done[min(done, key=lambda x: abs(x - k))]
            continue
        r0, g0 = done[j]
        p, q = (np.array([tracks[i][x] for i in ids], float) for x in (j, k))
        p = np.column_stack([(p - middle) / (f * g0), np.ones(len(p))])

        def off(x):
            v = p @ turn(x[:3]).T
            return (v[:, :2] / v[:, 2:] * f * g0 * math.exp(x[3]) + middle - q).ravel()
        x = least_squares(off, np.zeros(4), loss='soft_l1', f_scale=1.5 * size[0] / 1920).x
        held |= {i for i, e in zip(ids, np.hypot(*off(x).reshape(-1, 2).T)) if e < 4 * size[0] / 1920}
        done[k] = turn(x[:3]) @ r0, g0 * math.exp(x[3])
    if all(abs(g - 1) < 0.008 and np.linalg.norm(cv.Rodrigues(r)[0]) < 0.004 for r, g in done.values()):
        done = {k: (np.eye(3), 1.0) for k in keys}
    return done, held


# Level edges below the horizon, laid on a plane one metre under the lens. An edge comes in pieces, broken by what stands in front of
# it, and a short piece says little about its direction: pieces that lie on one line of the picture are put together first.
def laid(S, pose, f, size, up, right):
    at = lambda s: np.array(s[1], float).reshape(2, 2)
    found = []
    for s in sorted(S, key=lambda s: -s[2]):
        r = pose[s[0]][0]
        ends = [ray(pose[s[0]], f, size, p)[1] for p in at(s)]
        if max(e @ up / np.linalg.norm(e) for e in ends) > -0.04:
            continue
        # As the first moment would have seen it, so a camera that turns does not pull one edge apart.
        px = np.array([(lambda c: c[:2] / c[2] * f)(pose[min(pose)][0] @ e) for e in ends])
        for e in found:
            q = np.vstack([e['px'], px])
            if np.abs((q - q.mean(0)) @ np.linalg.svd(q - q.mean(0), full_matrices=False)[2][1]).max() < 0.0028 * size[0]:
                break
        else:
            found.append(e := {'px': np.zeros((0, 2)), 'seen': [], 'ends': []})
        e['px'] = np.vstack([e['px'], px])
        e['seen'].append(s)
        e['ends'] += ends
    # What walks through the picture leaves edges too, but not in the same place all the while.
    found = [e for e in found if len({s[0] for s in e['seen']}) >= max(1, len(pose) * 0.5)]
    for e in found:
        mid, turn_ = e['px'].mean(0), np.linalg.svd(e['px'] - e['px'].mean(0), full_matrices=False)[2][0]
        a, b = (pose[min(pose)][0].T @ np.r_[(mid + turn_ * x) / f, 1] for x in (-100, 100))
        way = np.cross(np.cross(a, b), up)
        way /= np.linalg.norm(way)
        e['way'] = way if way @ right > 0 else -way
        e['side'], e['ends'] = np.cross(up, e['way']), np.array([d / -(d @ up) for d in e['ends']])
        e['on'], e['long'] = e['ends'].mean(0), sum(s[2] for s in e['seen']) / len(pose)
    # Boards, joints and side edges run up to the edge of a table, square to it.
    for e in found:
        far, (lo, hi) = np.linalg.norm(e['on']), np.percentile(e['ends'] @ e['way'], [2, 98])
        e['square'] = [o for o in found if abs(o['way'] @ e['way']) < 0.12 and np.abs((o['ends'] - e['on']) @ e['side']).min() < 0.08 * far
                       and lo - 0.1 * far < np.median(o['ends'] @ e['way']) < hi + 0.1 * far]
        e['worth'] = e['long'] + sum(o['long'] for o in e['square'])
    return sorted([e for e in found if abs(e['way'] @ right) > 0.6], key=lambda e: -e['worth'])[:8]


def stay(args, source, out, images, keys, tracks, size, number, ring, edge):
    w, h = size
    f = (args.lens or 35) / 36 * w
    moves, held = turned(tracks, keys, f, size)
    pose = {k: (r, np.zeros(3)) for k, (r, g) in moves.items() if k == args.frame or abs(g - 1) < 0.04}
    here = pose[args.frame]
    posts, lines, level = 0, [], None
    if args.down is None:
        level, posts, lines = upright(images, pose, f, size, spots(args.up, 4, '--up') if args.up else None, args.frame)
    a = math.radians(args.down or 0)
    up = level if level is not None else here[0].T @ [0, -math.cos(a), -math.sin(a)]
    right = here[0][0] - up * (here[0][0] @ up)
    right /= np.linalg.norm(right)
    under = lambda p, k=args.frame: (lambda d: d / -(d @ up) if d @ up < -0.02 * np.linalg.norm(d) else None)(ray(pose[k], f, size, p)[1])
    edges, one, height = [] if edge is not None else laid(level_lines(images, pose, f, size, up), pose, f, size, up, right), None, args.height
    if number and number > len(edges):
        raise CtvError(f'平着的边只找到 {len(edges)} 条。--edge 写它们的号，或者写这条边的两头 "横,竖 横,竖"。')
    if edge is not None:
        ends = [under(p) for p in edge]
        if any(p is None for p in ends):
            raise CtvError('--edge 的点在地平线上面，不会是桌沿或地上的边。看 grid.jpg，朝向不对就加 --up 或 --down。')
        a, b = ends if edge[0][0] < edge[1][0] else ends[::-1]
        right = (b - a) / np.linalg.norm(b - a)
        reach_ = np.array(ends)
    elif edges:
        one = edges[(number or 1) - 1]
        right, reach_ = one['way'], one['ends']
        a = one['on'] + right * (np.percentile(reach_ @ right, 3) - one['on'] @ right)
    else:      # no edge to go by: only the floor, squared to the camera
        height = 0
        a = next((q for q in (under((w / 2, h * y)) for y in (0.75, 0.9, 1)) if q is not None), here[0][2] - up * (here[0][2] @ up) - up)
    away = np.cross(up, right)
    to = np.stack([right, away, up])
    if args.size:
        parts = args.size.split()
        try:
            two, metres = [under(p) for p in spots(' '.join(parts[:2]), 2, '--size')], float(parts[2])
            scale = metres / np.linalg.norm(two[0] - two[1])
        except (IndexError, ValueError, TypeError):
            raise CtvError('--size 写成 "横,竖 横,竖 米数"，两头都要在这块面上。') from None
    elif height > 1.3:
        raise CtvError('这块面比 1.3 米还高，请用 --size 给一样东西的真实长度。')
    else:
        scale = 1.5 - height
    room = lambda p: to @ (np.asarray(p) - a) * scale + [0, 0, height]
    eye = room(np.zeros(3))
    table, unsure = None, False
    if ring is not None or one or edge is not None:
        if ring is not None:
            X = np.array([room(q) for q in (under(p) for p in ring) if q is not None])
        else:
            X = np.array([room(q) for q in reach_])
            square = np.array([room(q) for o in (one['square'] if one else []) for q in o['ends']]).reshape(-1, 3)
            deep = np.percentile(square[:, 1], [4, 96]) if len(square) else [0, 0]
            if unsure := bool(deep[1] - deep[0] < 0.25):      # nothing says how deep it is
                deep = [0, 0.7] if np.mean([s[1][1] + s[1][3] for s in one['seen']] if one else edge[:, 1] * 2) / 2 > h * 0.85 else [-0.7, 0]
            elif abs(deep[0]) > deep[1] and one and max(max(s[1][1], s[1][3]) for o in one['square'] for s in o['seen']) > h * 0.95:
                deep = [deep[0] - 0.3, deep[1]]      # it runs on below the picture
            X = np.vstack([X, square, [[X[0][0], y, height] for y in deep]])
            X[:, 1] = np.clip(X[:, 1], *deep)
        table = np.percentile(X, 2, axis=0)[:2], np.percentile(X, 98, axis=0)[:2]
    wall = (table[1][1] + 1.2 if height > 0.2 else 0.05) if table else max(1.5, 3 + eye[1])
    all_keys = {}
    for k, (r, g) in sorted(moves.items()):
        look = to @ r[2]
        flat_right = np.cross(look, [0, 0, 1])
        flat_right /= np.linalg.norm(flat_right)
        roll = math.degrees(math.atan2((to @ r[0]) @ np.cross(flat_right, look), (to @ r[0]) @ flat_right))
        all_keys[k] = np.r_[eye, eye + look, roll]

    def put(k, p):
        """Where a point of the picture stands: on the table, on the floor in front of the wall, or on the wall."""
        d = sight(all_keys[k], f, size, p)
        for z in (height, 0) if table else (0,):
            q = eye + d * ((z - eye[2]) / d[2]) if d[2] < -0.02 else None
            if q is not None and q[1] < wall and (z == 0 or (table[0] - 0.05 < q[:2]).all() and (q[:2] < table[1] + 0.05).all()):
                return q
        return eye + d * (min((wall - eye[1]) / d[1], 12) if d[1] > 0.1 else 4)
    cloud = np.array([put(k, tracks[i][k]) for i in sorted(held) for k in [min(x for x in tracks[i] if x in moves)] if abs(moves[k][1] - 1) < 0.04] or [put(args.frame, (w / 2, h / 2))])
    deep = float(np.median(np.linalg.norm(cloud - eye, axis=1)))
    for k, (r, g) in moves.items():
        look = all_keys[k][3:6] - eye
        all_keys[k] = np.r_[eye + look * deep * (1 - 1 / g), eye + look * deep, all_keys[k][6]]
    poles, seen = [], []
    for k, x1, y1, x2, y2 in lines:
        d = [sight(all_keys[k], f, size, p) for p in ((x1, y1), (x2, y2))]
        if min(q[1] for q in d) > 0.15:
            ends = [eye + q * ((wall - eye[1]) / q[1]) for q in d]
            seen.append(((ends[0][0] + ends[1][0]) / 2, min(e[2] for e in ends), max(e[2] for e in ends), k, (x1 + x2) / 2))
    seen.sort(key=lambda x: x[1] - x[2])
    while seen and len(poles) < 10:
        near = [x for x in seen if abs(x[0] - seen[0][0]) < 0.05]
        moments = len({x[3] for x in near})
        if moments >= len(pose) * 0.6:
            poles.append((np.array([np.median([x[0] for x in near]), wall]), min(x[1] for x in near), max(x[2] for x in near), len(moves), near[0][3], near[0][4]))
        seen = [x for x in seen if abs(x[0] - seen[0][0]) >= 0.05]
    out.mkdir(parents=True, exist_ok=True)
    pick, camera = keep(out, source, args, size, f, all_keys, cloud)
    lo, hi = table if table else (np.array([-1.0, -0.6]), np.array([1.0, 1.0]))
    picture(out / 'grid.jpg', images, all_keys, f, size, height, np.r_[lo, height], np.r_[hi, height], cloud)
    still = len(pick) == 1
    print(('镜头没动' if still else '镜头只在原地转或推近了一点') + f'，远近量不出来：当它离地 {eye[2]:.2f} 米、焦距 {args.lens or 35:.0f}，墙放在 {np.linalg.norm([wall - eye[1]]):.1f} 米外是猜的。接着跑 clay_people.py，它照人的身高把大小校准')
    if edges:
        numbered(out / 'edges.jpg', images, edges, number or 1)
        print(f'{"桌沿" if height > 0.2 else "地上的边"}用的是 {number or 1} 号' + ('' if number else '（程序猜的）') + f'。平着的边都编了号，画在 {out / "edges.jpg"}。不对就换个号，加 --edge 号 再跑，或写这条边的两头')
    elif edge is None:
        print('没认出平着的边，只搭了地面。有桌子就用 --edge "横,竖 横,竖" 写桌沿的两头再跑')
    if unsure and height > 0.2:
        print('只认出一条沿，桌子往里还是往外、多深是猜的。看 grid.jpg，不对就加 --flat 圈住桌面（桌沿照旧写）')
    print(f'朝上的方向照画面里 {posts} 段竖线定' if posts else f'镜头当成往下看 {args.down:.0f} 度' if args.down is not None else '画面里没找到够用的竖线，当镜头平视。看 grid.jpg，格子没贴着地面或桌面，就用 --up 指两根竖线，或加 --down 度数')
    print(json.dumps({'camera': camera}, ensure_ascii=False))
    print(out / 'grid.jpg')
    if args.into:
        into(args, size, len(images), camera, height, lambda: rough((lo, hi), height, poles, all_keys, len(all_keys)), True)


# ---- from the solver's own space to the room: the table (or floor) says what is up, its edge says what is right.
def ray(pose, f, size, p):
    r, t = pose
    d = r.T @ np.array([(p[0] - size[0] / 2) / f, (p[1] - size[1] / 2) / f, 1.0])
    return -r.T @ t, d


def on(pose, f, size, p, n, d0):
    o, d = ray(pose, f, size, p)
    return o + d * ((d0 - n @ o) / (n @ d))


def seen_at(where, pose, f, size):
    ids = list(where)
    c = np.array([where[i] for i in ids]) @ pose[0].T + pose[1]
    return ids, np.column_stack([c[:, 0] / c[:, 2] * f + size[0] / 2, c[:, 1] / c[:, 2] * f + size[1] / 2]), c[:, 2]


# Posts, door frames and wall corners stand upright. Over all moments they say which way is up far better than a small patch of table does.
def upright(images, pose, f, size, given=None, at=0):
    w, h = size
    find, normals, long, kept = cv.createLineSegmentDetector(), [], [], []
    even = cv.createCLAHE(4, (12, 8))
    for k in ([at] if given is not None else sorted(pose)):
        if given is not None:
            lines = given.reshape(-1, 4)
        else:
            lines = find.detect(even.apply(cv.resize(cv.cvtColor(images[k], cv.COLOR_BGR2GRAY), (WIDE, round(h * WIDE / w)), interpolation=cv.INTER_AREA)))[0]
            lines = np.zeros((0, 4)) if lines is None else lines.reshape(-1, 4) * w / WIDE
        for x1, y1, x2, y2 in lines:
            size_ = math.hypot(x2 - x1, y2 - y1)
            if given is None and (size_ < h * 0.07 or abs(x2 - x1) > abs(y2 - y1) * 0.45):
                continue
            m = np.cross([(x1 - w / 2) / f, (y1 - h / 2) / f, 1], [(x2 - w / 2) / f, (y2 - h / 2) / f, 1])
            normals.append(pose[k][0].T @ m / np.linalg.norm(m))
            long.append(size_)
            kept.append((k, x1, y1, x2, y2))
    if len(normals) < 2:
        return None, 0, []
    N, L = np.array(normals), np.array(long)
    top = -np.sum([r[1] for r, _ in pose.values()], 0)
    top /= np.linalg.norm(top)
    rng, best = np.random.default_rng(1), (0, None)
    for _ in range(1 if len(N) == 2 else 1500):
        a, b = (0, 1) if len(N) == 2 else rng.choice(len(N), 2, replace=False, p=L / L.sum())
        u = np.cross(N[a], N[b])
        if np.linalg.norm(u) < 0.02:      # two lines on top of each other say nothing
            continue
        u /= np.linalg.norm(u)
        u = u if u @ top > 0 else -u
        if u @ top < 0.7:
            continue
        good = np.abs(N @ u) < 0.008
        if L[good].sum() > best[0]:
            best = L[good].sum(), good
    if best[1] is None:
        return None, 0, []
    good = best[1]
    for _ in range(4):
        u = np.linalg.svd(N[good] * np.sqrt(L[good])[:, None])[2][-1]
        good = np.abs(N @ u) < 0.008
    u = u if u @ top > 0 else -u
    # Lines side by side in one narrow strip leave the nod open.
    wide = np.linalg.svd(N[good] * np.sqrt(L[good] / L[good].sum())[:, None])[1]
    sure = given is not None or (good.sum() >= 12 and L[good].sum() > 0.25 * L.sum() and wide[1] > 0.06)
    return (u, int(good.sum()), [s for s, g in zip(kept, good) if g and given is None]) if sure else (None, 0, [])


# Points followed on a window are mostly reflections. The posts themselves are plain edges: seen upright from several places,
# their directions cross where they stand.
def standing(lines, keys, f, size):
    seen = []
    for k, x1, y1, x2, y2 in lines:
        v = keys[k]
        ends = [sight(v, f, size, p) for p in ((x1, y1), (x2, y2))]
        d = ends[0][:2] / np.linalg.norm(ends[0][:2]) + ends[1][:2] / np.linalg.norm(ends[1][:2])
        seen.append((k, v[:2], d / np.linalg.norm(d), ends, (x1 + x2) / 2))
    found, open_ = [], list(range(len(seen)))
    first, last = min(keys), max(keys)
    if not seen:
        return []
    F, O, D = np.array([s[0] for s in seen]), np.array([s[1] for s in seen]), np.array([s[2] for s in seen])
    tried = [(i, j) for i in open_ for j in open_ if F[j] - F[i] >= (last - first) * 0.3 and abs(D[i][0] * D[j][1] - D[i][1] * D[j][0]) > 0.012]
    spots_ = []
    for i, j in tried:
        cross = D[i][0] * D[j][1] - D[i][1] * D[j][0]
        t = ((O[j] - O[i])[0] * D[j][1] - (O[j] - O[i])[1] * D[j][0]) / cross
        p = O[i] + D[i] * t
        if 0.3 < t < 30 and (p - O[j]) @ D[j] > 0.3:
            spots_.append(p)
    if not spots_:
        return []
    S, used = np.array(spots_), np.zeros(len(seen), bool)
    away = np.abs((S[:, None, 0] - O[None, :, 0]) * D[None, :, 1] - (S[:, None, 1] - O[None, :, 1]) * D[None, :, 0]) / np.maximum(np.linalg.norm(S[:, None] - O[None], axis=2), 1e-6)
    fits = away < 0.0022      # about four pixels of a 1920 picture
    while len(found) < 12:
        now = fits & ~used
        votes = np.array([len(set(F[n])) for n in now])
        tie = votes * 100 + now.sum(1)
        s = int(np.argmax(tie))
        if votes[s] < 4:
            break
        g = now[s]
        A = np.stack([D[g][:, 1], -D[g][:, 0]], 1)
        p = np.linalg.lstsq(A, (A * O[g]).sum(1), rcond=None)[0]
        high = []
        for i in np.flatnonzero(g):
            for e in seen[i][3]:
                high.append(keys[F[i]][2] + e[2] / np.linalg.norm(e[:2]) * np.linalg.norm(p - O[i]))
        turned = np.ptp(np.unwrap(np.arctan2(D[g][:, 1], D[g][:, 0])))
        used |= g | fits[s]
        # An edge of somebody walking or of a sleeve crosses by chance: a post is there nearly every time it is in the picture.
        there = 0
        for v in keys.values():
            px, z = shown(v[:3], v[3:6], v[6], f, size, np.array([[*p, (min(high) + max(high)) / 2]]))
            there += bool(z[0] > 0 and 0 < px[0][0] < size[0] and -size[1] * 0.2 < px[0][1] < size[1] * 1.2)
        if turned > 0.02 and votes[s] >= max(5, there * 0.6) and not any(np.linalg.norm(p - q[0]) < 0.06 * np.linalg.norm(p - keys[first][:2]) for q in found):
            one = min(np.flatnonzero(g), key=lambda i: F[i])
            found.append((p, min(high), max(high), int(votes[s]), int(F[one]), seen[one][4]))
    return sorted(found, key=lambda x: (x[4], x[5]))


# Level edges: once it is known which way is up, the direction of any level edge follows from its picture alone, near or far.
# All edges of one table share theirs. Seen end on along that direction an edge is a point, and the sights to it from
# several moments cross where it is, and how high.
def level_lines(images, pose, f, size, up):
    w, h = size
    find, even, S = cv.createLineSegmentDetector(), cv.createCLAHE(4, (12, 8)), []
    for k in sorted(pose):
        r, t = pose[k]
        o = -r.T @ t
        lines = find.detect(even.apply(cv.resize(cv.cvtColor(images[k], cv.COLOR_BGR2GRAY), (WIDE, round(h * WIDE / w)), interpolation=cv.INTER_AREA)))[0]
        for x1, y1, x2, y2 in (np.zeros((0, 4)) if lines is None else lines.reshape(-1, 4) * w / WIDE):
            long = math.hypot(x2 - x1, y2 - y1)
            if long < h * 0.06:
                continue
            m = r.T @ np.cross([(x1 - w / 2) / f, (y1 - h / 2) / f, 1], [(x2 - w / 2) / f, (y2 - h / 2) / f, 1])
            m /= np.linalg.norm(m)
            d = np.cross(m, up)
            if abs(m @ up) < 0.02 or np.linalg.norm(d) < 0.05:      # upright, or lying on the horizon
                continue
            S.append((k, (x1, y1, x2, y2), long, d / np.linalg.norm(d), o, r.T @ [((x1 + x2) / 2 - w / 2) / f, ((y1 + y2) / 2 - h / 2) / f, 1]))
    return S


def level_edges(S, pose, where, up, f, size):
    if len(S) < 6:
        return []
    e1 = np.cross(up, [1, 0, 0] if abs(up[0]) < 0.9 else [0, 1, 0])
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(up, e1)
    turned = np.array([math.degrees(math.atan2(s[3] @ e2, s[3] @ e1)) % 180 for s in S])
    long, P = np.array([s[2] for s in S]), np.array(list(where.values()))
    apart = lambda a, b: np.minimum(np.abs(a - b), 180 - np.abs(a - b))
    ways = np.arange(0, 180, 0.5)
    total, first, last, found = np.array([long[apart(turned, a) < 1.5].sum() for a in ways]), min(pose), max(pose), []
    for _ in range(4):
        a = float(ways[int(np.argmax(total))])
        g = np.flatnonzero(apart(turned, a) < 2.5)
        total[apart(ways, a) < 6] = 0
        along = e1 * math.cos(math.radians(a)) + e2 * math.sin(math.radians(a))
        side = np.cross(up, along)
        F = np.array([S[i][0] for i in g])
        O, V = (np.array([[S[i][n] @ side, S[i][n] @ up] for i in g]).reshape(-1, 2) for n in (4, 5))
        V /= np.linalg.norm(V, axis=1)[:, None]
        spot = []
        for i in range(len(g)):
            for j in range(len(g)):
                x = V[i][0] * V[j][1] - V[i][1] * V[j][0]
                if F[j] - F[i] < (last - first) * 0.3 or abs(x) < 0.008:
                    continue
                far = ((O[j] - O[i])[0] * V[j][1] - (O[j] - O[i])[1] * V[j][0]) / x
                q = O[i] + V[i] * far
                if far > 0 and (q - O[j]) @ V[j] > 0 and q[1] < O[i][1]:      # a table is below the lens
                    spot.append(q)
        if not spot:
            continue
        Q, used = np.array(spot), np.zeros(len(g), bool)
        away = np.abs((Q[:, None, 0] - O[None, :, 0]) * V[None, :, 1] - (Q[:, None, 1] - O[None, :, 1]) * V[None, :, 0]) / np.linalg.norm(Q[:, None] - O[None], axis=2)
        fits = away < 0.003
        for _ in range(5):
            now = fits & ~used
            seen = np.array([len(set(F[z])) for z in now])
            s = int(np.argmax(seen * 1000 + now @ long[g] / 100))
            if seen[s] < 6:
                break
            z = now[s]
            M = np.stack([V[z][:, 1], -V[z][:, 0]], 1)
            q = np.linalg.lstsq(M, (M * O[z]).sum(1), rcond=None)[0]
            used |= fits[s]
            of = [S[g[i]] for i in np.flatnonzero(z)]
            # A camera that slides along the table sees the edge from one side only, and lines alone cannot say how far it is.
            # The points followed on it can. On a board leaning on the wall they climb, so they agree on no one height.
            along_it = []
            for k, (x1, y1, x2, y2), length, *_ in sorted(of, key=lambda x: -x[2])[:6]:
                _, px, far = seen_at(where, pose[k], f, size)
                run = np.array([x2 - x1, y2 - y1]) / length
                s_, off = (px - [x1, y1]) @ run, np.abs((px - [x1, y1]) @ [-run[1], run[0]])
                along_it += np.flatnonzero((far > 0) & (s_ > 0) & (s_ < length) & (off < size[0] * 0.004)).tolist()
            on_it, honest = np.array([[P[i] @ side, P[i] @ up] for i in sorted(set(along_it))]).reshape(-1, 2), 1.0
            if len(on_it) >= 6:
                deep = np.linalg.norm(on_it - O[z].mean(0), axis=1)
                near = np.linalg.norm(on_it[:, None] - on_it[None], axis=2) < 0.025 * deep[:, None]
                best = near[int(np.argmax(near.sum(1)))]
                honest = float(best.mean())
                if honest > 0.4:
                    q = np.median(on_it[best], axis=0)
                else:
                    honest *= 0.1
            # A table has things on it and grain in it: points at its height, near this edge.
            deep = np.linalg.norm(q - O[z].mean(0))
            level = int(((np.abs(P @ up - q[1]) < 0.012 * deep) & (np.abs(P @ side - q[0]) < deep * 0.6)).sum())
            found.append({'way': along, 'at': q, 'side': side, 'seen': of, 'worth': sum(x[2] for x in of) * (level + 5) * honest})
    found.sort(key=lambda x: -x['worth'])
    return found[:8]


# How far the table reaches. Its height and direction are known, so every level edge can be laid on it as if it were part of it:
# one that is lies in the same place at every moment, one higher, lower or behind it wanders as the camera moves.
# `lo` and `hi` are how far the points followed at that height lie: the foot of a wall is beyond them.
def reach(S, pose, f, size, up, level, room, lo, hi):
    rows = []
    for k, (x1, y1, x2, y2), *_ in S:
        o, a = ray(pose[k], f, size, (x1, y1))
        _, b = ray(pose[k], f, size, (x2, y2))
        if a @ up > -0.02 or b @ up > -0.02:      # up at the wall or the ceiling: never on a table below the lens
            continue
        a, b = (room(o + d * ((level - up @ o) / (up @ d))) for d in (a, b))
        d = np.abs(b - a)
        if d[0] > 0.04 and d[1] < d[0] * 0.12 and lo[1] - 0.12 < (a[1] + b[1]) / 2 < hi[1] + 0.12:
            rows.append((k, (a[1] + b[1]) / 2, d[0], min(a[0], b[0]), max(a[0], b[0])))
    if not rows:
        return None
    R, found = np.array(rows), []
    left = np.ones(len(R), bool)
    while left.any():
        near = np.abs(R[:, None, 1] - R[None, :, 1]) < 0.025
        seen = np.array([len(set(R[n & left, 0])) if left[i] else 0 for i, n in enumerate(near)])
        i = int(np.argmax(seen * 100 + (near & left) @ R[:, 2]))
        if seen[i] < max(5, len(pose) * 0.45):
            break
        found.append(R[near[i] & left])
        left &= np.abs(R[:, 1] - R[i, 1]) > 0.05
    found = sorted(found, key=lambda r: np.median(r[:, 1]))
    if len(found) < 2:
        return None
    ys = [float(np.median(r[:, 1])) for r in found]
    every = np.vstack(found)
    return (max(float(np.percentile(every[:, 3], 2)), lo[0] - 0.12), ys[0]), (min(float(np.percentile(every[:, 4], 98)), hi[0] + 0.12), ys[-1]), ys


def flat_of(where, pose, f, size, ring, level=None, up=None):
    ids, px, z = seen_at(where, pose, f, size)
    hull = cv.convexHull(ring.astype(np.float32))
    inside = [i for i, p, d in zip(ids, px, z) if d > 0 and cv.pointPolygonTest(hull, (float(p[0]), float(p[1])), False) >= 0]
    P = np.array([where[i] for i in inside])
    if len(P) < 8:
        raise CtvError(f'圈住的这块面里只跟住了 {len(P)} 个点，不够定一个面。圈大一点，或换一块有纹路的（木纹、地砖）。')
    o, rng, best = -pose[0].T @ pose[1], np.random.default_rng(1), None
    if up is not None:
        # The plane is level, so only its height is asked for: the one most points agree on.
        high, near = P @ up, np.linalg.norm(P - o, axis=1) * 0.01
        votes = [int((np.abs(high - x) < near).sum()) for x in high]
        best = np.abs(high - high[int(np.argmax(votes))]) < near
        return up, float(np.median(high[best])), int(best.sum()), len(P)
    for _ in range(600):
        a, b, c = P[rng.choice(len(P), 3, replace=False)]
        n = np.cross(b - a, c - a)
        if np.linalg.norm(n) < 1e-9:
            continue
        n /= np.linalg.norm(n)
        e = np.abs((P - a) @ n) / np.linalg.norm(P - o, axis=1)
        good = e < 0.006
        if best is None or good.sum() > best.sum():
            best = good
    Q = P[best]
    mid = Q.mean(0)
    n = np.linalg.svd(Q - mid)[2][-1]
    # A small patch of table fixes its own tilt poorly, but cameras are nearly always held level: take that when the patch agrees.
    if level is not None:
        side = level / np.linalg.norm(level)
        flat = (Q - mid) - np.outer((Q - mid) @ side, side)
        m = np.linalg.svd(flat)[2][1]
        if np.sqrt(np.mean(((P - mid) @ m)[best] ** 2)) < 0.02 * np.linalg.norm(mid - o):
            n = m
    n = n if n @ (o - mid) > 0 else -n
    return n, float(n @ mid), int(best.sum()), len(P)


def curve(xs, ys, x):
    n = len(xs)
    i = min(max(int(np.searchsorted(xs, x, 'right')) - 1, 0), n - 2)
    h, t = xs[i + 1] - xs[i], (x - xs[i]) / (xs[i + 1] - xs[i])
    slope = lambda j: (ys[j + 1] - ys[j]) / (xs[j + 1] - xs[j])

    def at(j):
        if j in (0, n - 1):
            return np.zeros_like(ys[0])
        a, b = slope(j - 1), slope(j)
        with np.errstate(divide='ignore', invalid='ignore'):
            return np.where(a * b <= 0, 0, 2 * a * b / (a + b))
    a, b = at(i) * h, at(i + 1) * h
    return (2 * t**3 - 3 * t**2 + 1) * ys[i] + (t**3 - 2 * t**2 + t) * a + (3 * t**2 - 2 * t**3) * ys[i + 1] + (t**3 - t**2) * b


def sight(v, f, size, p):
    w = (v[3:6] - v[:3]) / np.linalg.norm(v[3:6] - v[:3])
    r = np.cross(w, [0, 0, 1])
    r /= np.linalg.norm(r)
    u = np.cross(r, w)
    a = math.radians(v[6])
    r, u = r * math.cos(a) + u * math.sin(a), u * math.cos(a) - r * math.sin(a)
    return w + r * (p[0] - size[0] / 2) / f - u * (p[1] - size[1] / 2) / f


def shown(at, look, roll, f, size, P):
    w = (look - at) / np.linalg.norm(look - at)
    r = np.cross(w, [0, 0, 1])
    r /= np.linalg.norm(r)
    u = np.cross(r, w)
    a = math.radians(roll)
    r, u = r * math.cos(a) + u * math.sin(a), u * math.cos(a) - r * math.sin(a)
    d = P - at
    z = d @ w
    return np.column_stack([size[0] / 2 + d @ r / z * f, size[1] / 2 - d @ u / z * f]), z


def work(args):
    source, out = Path(args.source), Path(args.out)
    images = frames_of(source, args.start, args.frames)
    n, (h, w) = len(images), images[0].shape[:2]
    size = (w, h)
    if not 0 <= args.frame < n:
        raise CtvError(f'-f 要在 0 到 {n - 1} 之间。')
    number = int(args.edge) if args.edge and args.edge.strip().isdigit() else None
    alone = not args.flat      # nothing pointed out by hand: the table edge is found here
    ring = None if alone else spots(args.flat, 3, '--flat')
    edge = spots(args.edge, 2, '--edge')[:2] if args.edge and number is None else None
    step = max(2, round((n - 1) / 12))
    keys = sorted({*range(0, n, step), n - 1, args.frame})
    tracks, rest = follow(images, keys)
    try:
        pose, where, f, mean = solve(tracks, keys, size, args.lens)
    except Still:
        return stay(args, source, out, images, keys, tracks + rest, size, number, ring, edge)
    if alone and edge is not None or not alone and edge is None:
        raise CtvError('这一镜镜头在走，--flat 和 --edge 的两头要一起写；桌沿也可以让它自己找，再用 --edge 写号。')
    # The camera is known now: everything else that was followed and stood still gets its place too.
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]])
    where = {i: v for i, v in enumerate(place(t, pose, K, 3 * w / 1920) for t in rest) if v is not None}
    if args.frame not in pose:
        raise CtvError(f'第 {args.frame} 帧没解出来。-f 换成 {", ".join(map(str, sorted(pose)))} 里的一帧再读桌面。')
    here = pose[args.frame]
    given = spots(args.up, 4, '--up') if args.up else None
    if given is not None and len(given) % 2:
        raise CtvError('--up 每根竖线写两头，点数要是双数。')
    post, posts, lines = upright(images, pose, f, size, given, args.frame)
    others = []
    if alone:
        if post is None:
            raise CtvError('画面里没有够用的竖线，桌沿认不出来。用 --up 指两根窗框或门框再跑；实在没有就写 --flat 和 --edge。')
        up, flats = post, level_lines(images, pose, f, size, post)
        others = level_edges(flats, pose, where, post, f, size)
        if not others or not 1 <= (number or 1) <= len(others):
            raise CtvError(f'平着的边只找到 {len(others)} 条。' + ('--edge 写它们的号。' if others else '用 --flat 圈一块桌面，--edge 写桌沿两头。'))
        one = others[(number or 1) - 1]
        P = np.array(list(where.values()))
        eye = -here[0].T @ here[1]
        deep = eye @ up - one['at'][1]
        near = P[(np.abs(P @ up - one['at'][1]) < 0.08 * deep) & (np.abs(P @ one['side'] - one['at'][0]) < 2 * deep)] @ up
        votes = [int((np.abs(near - x) < 0.02 * deep).sum()) for x in near]
        level, fits, inside = float(one['at'][1]), max(votes, default=0), len(near)
        if fits >= 25:      # enough of the top itself was followed: it says its height better than its edge does
            level = float(np.median(near[np.abs(near - near[int(np.argmax(votes))]) < 0.02 * deep]))
        # Seen in many moments; the longest sight of it nearest the moment asked for says where 0 is.
        k, ends, *_ = min(one['seen'], key=lambda x: (abs(x[0] - args.frame), -x[2]))
        a, b = (on(pose[k], f, size, p, up, level) for p in (ends[:2], ends[2:]))
        if ends[0] > ends[2]:
            a, b = b, a
        b = a + one['way'] * (1 if (b - a) @ one['way'] > 0 else -1) * np.linalg.norm(b - a)
    else:
        up, level, fits, inside = flat_of(where, here, f, size, ring, None if args.tilted else np.sum([r[0] for r, _ in pose.values()], 0), post)
        a, b = (on(here, f, size, p, up, level) for p in edge)
        if edge[0][0] > edge[1][0]:
            a, b = b, a
    right = (b - a) / np.linalg.norm(b - a)
    away = np.cross(up, right)
    eye = -here[0].T @ here[1]
    if args.size:
        parts = args.size.split()
        try:
            two, metres = spots(' '.join(parts[:2]), 2, '--size'), float(parts[2])
        except (IndexError, ValueError):
            raise CtvError('--size 写成 "横,竖 横,竖 米数"。') from None
        scale = metres / np.linalg.norm(np.subtract(*(on(here, f, size, p, up, level) for p in two)))
    else:
        if args.height > 1.3:
            raise CtvError('这块面比 1.3 米还高，请用 --size 给一样东西的真实长度。')
        scale = (1.5 - args.height) / (up @ eye - level)
    to = np.stack([right, away, up])
    room = lambda p: to @ (np.asarray(p) - a) * scale + [0, 0, args.height]
    P = {i: room(v) for i, v in where.items()}
    deep = float(np.median([np.linalg.norm(p - room(eye)) for p in P.values()]))
    all_keys = {}
    for k, (r, t) in sorted(pose.items()):
        at, look = room(-r.T @ t), to @ r[2]
        flat_right = np.cross(look, [0, 0, 1])
        flat_right /= np.linalg.norm(flat_right)
        roll = math.degrees(math.atan2((to @ r[0]) @ np.cross(flat_right, look), (to @ r[0]) @ flat_right))
        all_keys[k] = np.r_[at, at + look * deep, roll]
    cloud, ks = np.array(list(P.values())), sorted(all_keys)
    out.mkdir(parents=True, exist_ok=True)
    pick, camera = keep(out, source, args, size, f, all_keys, cloud)
    lens = f / w * 36
    if alone:
        flat = np.array([p for p in P.values() if abs(p[2] - args.height) < 0.04 and abs(p[1]) < 1.5 and abs(p[0]) < 2.5] + [room(a), room(b)])
        lo, hi = np.percentile(flat, 4, axis=0), np.percentile(flat, 96, axis=0)
    else:
        v = all_keys[args.frame]
        flat = np.array([v[:3] + d * (args.height - v[2]) / d[2] for d in (sight(v, f, size, p) for p in ring)])
        lo, hi = flat.min(0), flat.max(0)
    picture(out / 'grid.jpg', images, all_keys, f, size, args.height, lo, hi, cloud)
    print(f'跟住 {len(P)} 个不动的点，平均差 {mean:.1f} 像素；桌面高度照其中 {fits} 个定')
    if alone:
        numbered(out / 'edges.jpg', images, others, number or 1)
        print(f'桌沿用的是 {number or 1} 号' + ('' if number else '（程序猜的）') + f'。平着的边都编了号，画在 {out / "edges.jpg"}。不是桌沿就换个号，加 --edge 号 再跑')
        for i, x in enumerate(others, 1):
            q = room(x['side'] * x['at'][0] + up * x['at'][1] + x['way'] * (a @ x['way']))
            if i != (number or 1) and abs(x['way'] @ right) > 0.9962 and abs(q[2] - args.height) < 0.2:
                print(f'  {i} 号和它平行，在 y = {q[1]:.2f}，离地 {q[2]:.2f} 米' + ('：一样高，是桌子的另一边或桌面上的板缝' if abs(q[2] - args.height) < 0.08 else ''))
    print(f'朝上的方向照画面里 {posts} 段竖线定' if posts else '画面里没找到够用的竖线，朝上的方向只照桌面估，俯仰可能差几度。有窗框、门框、墙角就用 --up 指两根，离得越开越好')
    first, last = all_keys[ks[0]], all_keys[ks[-1]]
    print(f'镜头离地 {first[2]:.2f} 米，走了 {np.linalg.norm(last[:3] - first[:3]):.2f} 米，焦距 {lens:.0f}，用 {len(pick)} 个时刻就够')
    if not 0.2 < first[2] < 6 or (not alone and fits < inside * (0.15 if posts else 0.35)):
        print('桌面多半没圈准（圈里有手、有碗，或者跨到了别的面上）。看 grid.jpg，格子没贴着桌面就换一圈再来')
    print(json.dumps({'camera': camera}, ensure_ascii=False))
    print(out / 'grid.jpg')
    poles = standing(lines, all_keys, f, size)
    if poles:
        print('竖着的边（窗框、门框、墙角、柱子）站在哪，几根连成一条直线的就是一面墙或一排窗：')
        for p, foot, top, n_, k, x in poles:
            print(f'  第 {k} 帧横 {x:.0f} 处 → [{p[0]:.2f}, {p[1]:.2f}]，看得见的一段离地 {max(0, foot):.1f} 到 {top:.1f} 米（{n_} 个时刻都对上）')
    if args.into:
        def build():
            table = reach(flats, pose, f, size, up, level, room, lo, hi) if alone else None
            if table:
                print(f'桌面上顺着桌沿的边在 y = {"、".join(f"{y:.2f}" for y in table[2])}：头尾两条当成桌子的前后沿。左右多长是估的，伸出画面的就加长')
            return rough(table[:2] if table else (lo[:2], hi[:2]), args.height, poles, all_keys, len(all_keys))
        into(args, size, n, camera, args.height, build)


def keep(out, source, args, size, f, all_keys, cloud):
    # As few moments as will do: he drags the camera at one of them, and the fewer there are the smoother that stays.
    (w, h), ks = size, sorted(all_keys)
    true = {k: shown(v[:3], v[3:6], v[6], f, size, cloud) for k, v in all_keys.items()}

    def miss(pick, k):
        v = curve(np.array(pick), np.array([all_keys[p] for p in pick]), k)
        px, z = shown(v[:3], v[3:6], v[6], f, size, cloud)
        ok = (z > 0) & (true[k][1] > 0) & (np.abs(true[k][0] - [w / 2, h / 2]) < [w / 2, h / 2]).all(1)
        return float(np.mean(np.linalg.norm(px[ok] - true[k][0][ok], axis=1))) if ok.any() else 0.0
    pick = [ks[0], ks[-1]] if any(np.abs(all_keys[k] - all_keys[ks[0]]).max() > 1e-6 for k in ks) else ks[:1]
    while 1 < len(pick) < len(ks):
        worst = max((k for k in ks if k not in pick), key=lambda k: miss(pick, k))
        if miss(pick, worst) < 8 * w / 1920:
            break
        pick = sorted([*pick, worst])
    lens = f / w * 36
    camera = {'keys': [{'f': k, 'at': [round(x, 3) for x in v[:3].tolist()], 'look': [round(x, 3) for x in v[3:6].tolist()], 'lens': round(lens, 1), **({'roll': round(float(v[6]), 2)} if abs(v[6]) > 0.3 else {})} for k, v in ((k, all_keys[k]) for k in pick)]}
    save = {'source': str(source.resolve()), 'start': args.start, 'size': size, 'f': f, 'camera': camera, 'every': {k: v.tolist() for k, v in all_keys.items()}, 'points': [[round(x, 3) for x in p.tolist()] for p in cloud]}
    (out / 'cam.json').write_text(json.dumps(save, ensure_ascii=False) + '\n', 'utf-8')
    return pick, camera


def into(args, size, frames, camera, height, build, guessed=False):
    path = Path(args.into)
    scene = json.loads(path.read_text('utf-8')) if path.is_file() else {'v': 1, 'fps': args.fps or 24, 'frames': frames, 'size': size}
    scene['camera'] = camera
    if not scene.get('room') and not scene.get('people') and not args.size:
        scene['guess'] = height      # clay_people.py may resize the room by how tall people are
    if not scene.get('room'):
        scene['room'] = build()
        if guessed:
            scene['wall'] = 'guess'      # clay_people.py puts it behind everybody
        print(f'房间也搭了个底：地面、桌面、{sum(1 for x in scene["room"] if x["tone"] == 0.28)} 根竖边、{sum(1 for x in scene["room"] if x["tone"] == 0.6)} 面墙。先叠图看，缺的墙补一块，多的删掉，然后去摆人')
    path.write_text(json.dumps(scene, ensure_ascii=False, indent=1) + '\n', 'utf-8')
    print(path)


# The level edges with their numbers, where each is seen longest at the start and at the end.
def numbered(path, images, edges, chosen):
    frames, rows = [min(x[0] for e in edges for x in e['seen']), max(x[0] for e in edges for x in e['seen'])], []
    for k in frames:
        image = cv.convertScaleAbs(images[k], alpha=1.5, beta=12)
        for i, e in enumerate(edges, 1):
            now = [x for x in e['seen'] if x[0] == k]
            colour = (60, 60, 255) if i == chosen else (80, 220, 255)
            for x in now:
                p, q = (tuple(int(v) for v in x[1][n:n + 2]) for n in (0, 2))
                cv.line(image, p, q, colour, 7 if i == chosen else 4, cv.LINE_AA)
            if now:
                x1, y1, x2, y2 = max(now, key=lambda x: x[2])[1]
                at = (int((x1 + x2) / 2) + 8, int((y1 + y2) / 2) - 12)
                cv.putText(image, str(i), at, cv.FONT_HERSHEY_SIMPLEX, 2.2, (0, 0, 0), 14, cv.LINE_AA)
                cv.putText(image, str(i), at, cv.FONT_HERSHEY_SIMPLEX, 2.2, colour, 5, cv.LINE_AA)
        rows.append(cv.resize(image, (1200, round(1200 * image.shape[0] / image.shape[1])), interpolation=cv.INTER_AREA))
    cv.imwrite(str(path), np.vstack(rows), [cv.IMWRITE_JPEG_QUALITY, 88])


def picture(path, images, keys, f, size, height, lo, hi, cloud):
    ks = sorted(keys)
    rows = []
    lo, hi = np.floor(lo / 0.2) * 0.2 - 0.2, np.ceil(hi / 0.2) * 0.2 + 0.2
    lo, hi = np.maximum(lo, -6), np.minimum(hi, 6)
    for k in (ks[0], ks[len(ks) // 2], ks[-1]):
        image = images[k].copy()
        v = keys[k]

        def line(p, q, colour, thick):
            pts = np.linspace(p, q, 24)
            px, z = shown(v[:3], v[3:6], v[6], f, size, pts)
            for i in range(len(pts) - 1):
                if z[i] > 0.05 and z[i + 1] > 0.05 and np.abs(px[i:i + 2]).max() < 20000:
                    cv.line(image, tuple(int(x) for x in px[i]), tuple(int(x) for x in px[i + 1]), colour, thick, cv.LINE_AA)
        for x in np.arange(lo[0], hi[0] + 0.01, 0.2):
            line([x, lo[1], height], [x, hi[1], height], (80, 220, 255), 2)
        for y in np.arange(lo[1], hi[1] + 0.01, 0.2):
            line([lo[0], y, height], [hi[0], y, height], (80, 220, 255), 2)
        line([0, 0, height], [0.5, 0, height], (60, 60, 255), 6)
        line([0, 0, height], [0, 0.5, height], (80, 230, 80), 6)
        line([0, 0, height], [0, 0, height + 0.5], (255, 140, 40), 6)
        px, z = shown(v[:3], v[3:6], v[6], f, size, cloud)
        for p, d in zip(px, z):
            if d > 0 and 0 <= p[0] < size[0] and 0 <= p[1] < size[1]:
                cv.circle(image, (int(p[0]), int(p[1])), 4, (255, 255, 255), -1, cv.LINE_AA)
        rows.append(cv.resize(image, (1200, round(1200 * size[1] / size[0])), interpolation=cv.INTER_AREA))
    cv.imwrite(str(path), np.vstack(rows), [cv.IMWRITE_JPEG_QUALITY, 88])


# What was measured, as pieces of a scene: the floor, the table, the uprights, and a wall where most of them stand in one line
# (three of many line up by chance).
# An upright may stand half a metre off in depth, but it was fitted to this shot, so drawn back it covers the one in the picture.
def rough(table, height, poles, keys, moments):
    box = lambda at, size, tone, **more: {'shape': 'box', 'at': [round(float(x), 2) for x in at], 'size': [round(float(max(x, 0.02)), 2) for x in size], **more, 'tone': tone}
    (x0, y0), (x1, y1) = table
    room = [box([(x0 + x1) / 2, (y0 + y1) / 2 + 1, -0.05], [12, 12, 0.1], 0.43)]
    if height > 0.2:
        room.append(box([(x0 + x1) / 2, (y0 + y1) / 2, height - 0.03], [x1 - x0, y1 - y0, 0.06], 0.57))
    eye = np.mean([v[:2] for v in keys.values()], axis=0)
    sure = [p for p in poles if p[3] >= moments * 0.65 and p[2] - p[1] > 0.6 and not (height > 0.2 and x0 - 0.1 < p[0][0] < x1 + 0.1 and y0 - 0.1 < p[0][1] < y1 + 0.1)]
    left, high, put = list(range(len(sure))), float(np.mean([v[2] for v in keys.values()])), {}
    while len(left) >= 3:
        best = []
        for i in left:
            for j in left:
                d = sure[j][0] - sure[i][0]
                long = np.linalg.norm(d)
                if j <= i or long < 0.8:
                    continue
                n = np.array([-d[1], d[0]]) / long
                # A wall seen edge on is no wall: the uprights only happen to stand behind one another.
                if abs(n @ (sure[i][0] - eye)) < 0.35 * np.linalg.norm(sure[i][0] - eye):
                    continue
                on_it = [q for q in left if abs((sure[q][0] - sure[i][0]) @ n) < 0.04 * np.linalg.norm(sure[q][0] - eye)]
                if len(on_it) > len(best):
                    best = on_it
        if len(best) < max(3, len(sure) * 0.6):
            break
        X = np.array([sure[q][0] for q in best])
        mid = X.mean(0)
        d = np.linalg.svd(X - mid)[2][0]
        s = (X - mid) @ d
        out = np.array([-d[1], d[0]]) * (1 if np.array([-d[1], d[0]]) @ (mid - eye) > 0 else -1)
        at = mid + d * (s.min() + s.max()) / 2 + out * 0.12
        room.append(box([*at, 1.4], [np.ptp(s) + 0.4, 0.06, 2.8], 0.6, turn=round(math.degrees(math.atan2(d[1], d[0])), 1)))
        # Frames belong on their wall: each slides along the line of sight until it stands against it, so it still covers itself.
        for q in left:
            to = sure[q][0] - eye
            far = (mid + out * 0.07 - eye) @ out / max(1e-6, to @ out)
            if q in best or (0.8 < far < 1.25 and abs((eye + to * far - mid) @ d) < np.ptp(s) / 2 + 0.3):
                put[q] = eye + to * far, high + (sure[q][1] - high) * far, high + (sure[q][2] - high) * far
        left = [q for q in left if q not in best and q not in put]
    stood = []
    for q in sorted(range(len(sure)), key=lambda q: sure[q][1] - sure[q][2]):
        p, lo, hi = put.get(q) or sure[q][:3]
        if any(np.linalg.norm(p - o) < 0.14 for o in stood):      # both edges of one frame
            continue
        stood.append(p)
        lo = 0 if lo < 0.5 else lo
        room.append(box([*p, (lo + hi) / 2], [0.06, 0.06, hi - lo], 0.28))
    return room


def ask(folder, args):
    if not (folder / 'cam.json').is_file():
        raise CtvError(f'{folder} 里没有 cam.json。--ask 前面写上次 -o 的那个目录。')
    save = json.loads((folder / 'cam.json').read_text('utf-8'))
    keys = {int(k): np.array(v) for k, v in save['every'].items()}
    if args.frame not in keys:
        raise CtvError(f'-f 只能用这几帧：{", ".join(map(str, sorted(keys)))}')
    v, size, cloud = keys[args.frame], save['size'], np.array(save['points'])
    px, z = shown(v[:3], v[3:6], v[6], save['f'], size, cloud)
    for p in spots(args.ask, 1, '--ask'):
        far = np.where(z > 0, np.linalg.norm(px - p, axis=1), np.inf)
        near = np.argsort(far)[:5]
        near = near[far[near] < size[0] * 0.05]
        if not len(near):
            print(f'{p[0]:.0f},{p[1]:.0f} → 附近没有跟住的点，换个有纹路、有棱角的地方')
            continue
        # Same direction as the point asked for, as far away as the ones followed next to it.
        d = sight(v, save['f'], size, p)
        q = v[:3] + d * float(np.median(z[near]))
        spread = float(np.ptp(z[near]))
        print(f'{p[0]:.0f},{p[1]:.0f} → [{q[0]:.2f}, {q[1]:.2f}, {q[2]:.2f}]' + (f'（旁边的点远近差 {spread:.1f} 米，不太准）' if spread > 0.6 else ''))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', help='这一镜的片子；带 --ask 时写上次的 -o 目录')
    p.add_argument('--flat')
    p.add_argument('--edge')
    p.add_argument('--height', type=float, default=0.75)
    p.add_argument('--size')
    p.add_argument('--up')
    p.add_argument('--lens', type=float)
    p.add_argument('--down', type=float, help='镜头不动又没有竖线时：往下看多少度')
    p.add_argument('--tilted', action='store_true', help='镜头本来就是歪着拍的')
    p.add_argument('--start', type=int, default=0)
    p.add_argument('--frames', type=int)
    p.add_argument('-f', '--frame', type=int, default=0)
    p.add_argument('--ask')
    p.add_argument('--into', help='写进这份场景。文件没有就新建；里面还没搭房间，就把量到的地面、桌面、竖边也搭进去')
    p.add_argument('--fps', type=float)
    p.add_argument('-o', '--out')
    args = p.parse_args()
    if args.ask:
        return ask(Path(args.source), args)
    if not args.out or args.flat and not args.edge:
        raise CtvError('先只写片子和 -o 跑一遍，桌沿它自己找。要自己指，--flat 和 --edge 的两头一起写。')
    return work(args)


if __name__ == '__main__':
    run_main(main)
