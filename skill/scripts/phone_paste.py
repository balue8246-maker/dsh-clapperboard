# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""phone_paste.py — 把程序画的真界面贴进视频模型画面里留好的空屏（blend.md 第 2 节）。

模型出：手拿着手机、屏幕一整块纯色空白（提示词里要求），手指会点。
程序做：
  1. 逐帧找屏幕：按「屏幕底色」抠出最大连通块；边界里挨着深色边框的点才算屏幕边（挨着手指的不算），
     四条边各自用中段的点拟合直线、交出四角；某条边被挡得太多就沿用上一帧的那条边（跟着其他边平移）。
  2. 四角时间上平滑（中值 + 指数平滑），避免抖。
  3. UI 透视贴进四角；遮挡掩膜 = 原画里「还是屏幕底色」的像素，所以手指自动在 UI 上面。
  4. 补光：整块屏一个亮度（逐像素明暗会把拇指的影子乘进界面，像屏幕凹下去）。
  手机是刚体：四角只解平移+旋转+等比缩放（rigidify）。--probe 报拇指尖位置，按钮画到拇指按的地方。
用法：
  phone_paste.py <take.mp4> --in A --frames N --ui plates/screen/<名> [--ui-in K] [--ui-speed 1] -o plates/paste/<名>
  [--key auto|白|R,G,B] [--debug]   --debug 额外出 study/paste_<名>.jpg（每 12 帧画出找到的四角）
  大屏 / 屏上本来有图案 / 人走到屏前挡住大半条边：加 --clean <没人挡的源帧号> [--quad x,y×4] [--diff 30]
  （四角在干净帧量、整幅 ECC 单应跟踪；遮挡 = 和干净帧比差得多且碰到屏幕边，不再按「离屏幕底色多远」）
  越界检查：每帧量贴上去的像素落在屏幕（screen_fit 量法：最大连通块凸包）之外、以及落在手/手指遮挡区里的比例，
  超过线（屏幕外 1%、手/遮挡区 0.5%，依据见 paste_bounds.py）非 0 退出，报出帧号、比例、方向、最大越出像素。
  确实要让内容从屏幕外飞进来：调用方显式声明屏幕外的层（RGBA PNG 序列目录/单张图）并写理由：
    --offscreen-layer <dir> --offscreen-reason "为什么"
  这一层允许在屏幕外，但不许盖住手机边框/机身（屏幕外、机身内）和手，否则同样非 0 退出。
输出 RGB png 序列（1920x1080，和源同尺寸），剪辑表里当一镜用（motion: model，手是模型演的，屏上信息是程序给的）。
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import paste_bounds as pb  # noqa: E402


def read_frames(path, a, n):
    cap = cv.VideoCapture(str(path))
    cap.set(cv.CAP_PROP_POS_FRAMES, a)
    out = []
    for _ in range(n):
        ok, f = cap.read()
        if not ok:
            break
        out.append(f)
    return out


def key_mask(f, key, tol):
    d = np.abs(f.astype(np.int16) - np.array(key, np.int16)[None, None, ::-1]).max(2)   # BGR
    return d < tol, d


def screen_blob(m):
    n, lab, st, _ = cv.connectedComponentsWithStats(m.astype(np.uint8), 8)
    if n < 2:
        return None
    i = 1 + int(np.argmax(st[1:, cv.CC_STAT_AREA]))
    return lab == i


def fit_line(pts):
    """pts Nx2 → (点, 方向) 用 PCA；中段 70% 的点。"""
    if len(pts) < 12:
        return None
    c = pts.mean(0)
    u, s, vt = np.linalg.svd(pts - c, full_matrices=False)
    d = vt[0]
    t = (pts - c) @ d
    lo, hi = np.percentile(t, [15, 85])
    keep = pts[(t >= lo) & (t <= hi)]
    if len(keep) < 8:
        return None
    c = keep.mean(0)
    u, s, vt = np.linalg.svd(keep - c, full_matrices=False)
    # 再剔一次离线点
    dvec = vt[0]
    nrm = np.array([-dvec[1], dvec[0]])
    r = np.abs((keep - c) @ nrm)
    keep = keep[r < max(2.0, np.percentile(r, 80))]
    c = keep.mean(0)
    u, s, vt = np.linalg.svd(keep - c, full_matrices=False)
    return c, vt[0], len(keep)


def intersect(l1, l2):
    (p, d), (q, e) = l1[:2], l2[:2]
    A = np.array([d, -e]).T
    if abs(np.linalg.det(A)) < 1e-6:
        return None
    t = np.linalg.solve(A, q - p)
    return p + t[0] * d


def order_quad(q):
    q = np.asarray(q, np.float32).reshape(4, 2)
    s, d = q.sum(1), q[:, 1] - q[:, 0]
    return np.array([q[s.argmin()], q[d.argmin()], q[s.argmax()], q[d.argmax()]], np.float32)  # 左上 右上 右下 左下


ROI = {"box": None}


def find_quad(f, key, tol, prev):
    """屏幕 = 屏幕底色的大块合起来的凸包（手指只在屏幕里挖出凹口，凸包不受影响），再逼近成四边形。"""
    m, _ = key_mask(f, key, tol)
    if ROI["box"]:
        x0, y0, x1, y1 = ROI["box"]
        r = np.zeros_like(m)
        r[y0:y1, x0:x1] = m[y0:y1, x0:x1]
        m = r
    m = cv.morphologyEx(m.astype(np.uint8), cv.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv.connectedComponentsWithStats(m, 8)
    if n < 2:
        return None, prev
    areas = st[1:, cv.CC_STAT_AREA]
    big = areas.max()
    if big < 2000:
        return None, prev
    keep = [1 + i for i, ar in enumerate(areas) if ar >= 0.04 * big]
    pts = np.column_stack(np.nonzero(np.isin(lab, keep)))[:, ::-1].astype(np.float32)
    hull = cv.convexHull(pts)
    peri = cv.arcLength(hull, True)
    quad = None
    for eps in (0.01, 0.02, 0.03, 0.045, 0.06):
        ap = cv.approxPolyDP(hull, eps * peri, True)
        if len(ap) == 4:
            quad = ap
            break
    if quad is None:
        quad = cv.boxPoints(cv.minAreaRect(hull))
    q = order_quad(quad)
    # 跟上一帧比，某个角跳得离谱（被手挡住、凸包缺角）就用上一帧这个角 + 其余角的平均位移
    if prev is not None:
        dv = q - prev
        med = np.median(dv, 0)
        bad = np.linalg.norm(dv - med, axis=1) > 25
        if bad.any() and not bad.all():
            q[bad] = prev[bad] + med
    return q, q


def smooth(quads, k=5, alpha=0.55):
    Q = np.array(quads, np.float32)
    n = len(Q)
    med = np.empty_like(Q)
    for i in range(n):
        a, b = max(0, i - k // 2), min(n, i + k // 2 + 1)
        med[i] = np.median(Q[a:b], 0)
    out = med.copy()
    for i in range(1, n):
        out[i] = alpha * med[i] + (1 - alpha) * out[i - 1]
    # 反向再来一遍，消掉滞后
    back = out.copy()
    for i in range(n - 2, -1, -1):
        back[i] = alpha * out[i] + (1 - alpha) * back[i + 1]
    return back


def rigidify(quads, frames, key, tol):
    """单独追踪四角时，遮挡可能造成某个角的位置偏移，
    界面跟着变形。手机是刚体：取遮挡最少那一帧的四角当模板，每帧只解「平移+旋转+等比缩放」（RANSAC 剔掉被挡的角）。"""
    areas = [key_mask(f, key, tol)[0].sum() for f in frames]
    R = np.asarray(quads[int(np.argmax(areas))], np.float32)
    out = []
    for q in quads:
        M, inl = cv.estimateAffinePartial2D(R, np.asarray(q, np.float32), method=cv.RANSAC, ransacReprojThreshold=6)
        out.append(cv.transform(R[None], M)[0] if M is not None else q)
    return out


def grow(q, g):
    c = q.mean(0, keepdims=True)
    return (c + (q - c) * (1 + g)).astype(np.float32)


def screen_hull(f, key, tol):
    """模型画的整块屏幕（底色块的凸包，外扩 4px 吃进屏幕和边框之间的抗锯齿边）。界面盖满这块、只盖这块：
    四角拟合与实际屏幕轮廓可能不同，因此不能只靠圆角蒙版。"""
    m, _ = key_mask(f, key, tol)
    if ROI["box"]:
        x0, y0, x1, y1 = ROI["box"]
        r = np.zeros_like(m)
        r[y0:y1, x0:x1] = m[y0:y1, x0:x1]
        m = r
    m = cv.morphologyEx(m.astype(np.uint8), cv.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv.connectedComponentsWithStats(m, 8)
    out = np.zeros(m.shape, np.uint8)
    if n < 2:
        return out
    areas = st[1:, cv.CC_STAT_AREA]
    keep = [1 + i for i, ar in enumerate(areas) if ar >= 0.04 * areas.max()]
    pts = np.column_stack(np.nonzero(np.isin(lab, keep)))[:, ::-1].astype(np.int32)
    cv.fillConvexPoly(out, cv.convexHull(pts), 1)
    return cv.dilate(out, np.ones((9, 9), np.uint8))


def rounded_mask(w, h, r):
    m = np.zeros((h, w), np.uint8)
    cv.rectangle(m, (r, 0), (w - r - 1, h - 1), 255, -1)
    cv.rectangle(m, (0, r), (w - 1, h - r - 1), 255, -1)
    for cx, cy in ((r, r), (w - r - 1, r), (r, h - r - 1), (w - r - 1, h - r - 1)):
        cv.circle(m, (cx, cy), r, 255, -1)
    return m


def screen_check_mask(f, key, tol):
    """越界检查用的屏幕区域：screen_fit 的量法（最大连通块 + 凸包），不把别的白块当屏幕。"""
    return pb.screen_mask_from_base(f, np.asarray(key, float)[::-1], tol, ROI["box"])


def load_rgba_layer(path, n, start=0):
    """读「屏幕外的层」：RGBA PNG 序列目录，或单张 RGBA PNG。返回每帧 BGRA 图。"""
    p = Path(path)
    if not p.exists():
        sys.exit(f"屏幕外层不存在：{p}")
    if p.is_dir():
        files = [q for q in sorted(p.iterdir(), key=lambda x: x.name)
                 if q.suffix.lower() in {".png", ".jpg", ".jpeg", ".bmp"}]
        files = files[start:start + n]
        if len(files) < n:
            sys.exit(f"屏幕外层 {p} 只有 {len(files)} 帧，要 {n} 帧")
        sources = files
    else:
        sources = [p] * n
    out = []
    for q in sources:
        im = cv.imread(str(q), cv.IMREAD_UNCHANGED)
        if im is None:
            sys.exit(f"读不了屏幕外层图片：{q}")
        if im.ndim == 2:
            im = cv.cvtColor(im, cv.COLOR_GRAY2BGRA)
        elif im.shape[2] == 3:
            im = cv.cvtColor(im, cv.COLOR_BGR2BGRA)
        out.append(im)
    return out


def layer_alpha_mask(layer):
    return layer[..., 3] > 25


def apply_layer(comp, layer):
    if layer.shape[:2] != comp.shape[:2]:
        sys.exit(f"屏幕外层尺寸 {layer.shape[1]}×{layer.shape[0]} 和画面 {comp.shape[1]}×{comp.shape[0]} 不一致")
    a = layer[..., 3:4].astype(np.float32) / 255.0
    return np.clip(comp.astype(np.float32) * (1 - a) + layer[..., :3].astype(np.float32) * a, 0, 255).astype(np.uint8)


def check_declared_offscreen(layer, i, screen_mask, quad, hand_mask, reason):
    """屏幕外层规则：允许在屏幕外，但不许盖住手机边框/机身（屏幕外圈）和手。"""
    if not (reason or "").strip():
        sys.exit("声明屏幕外层必须写理由：加 --offscreen-reason \"...\"")
    bezel = pb.bezel_band_mask(layer.shape[:2], quad, BEZEL_PX[0])
    return pb.validate_declared_offscreen(layer_alpha_mask(layer), screen_mask, bezel, hand_mask,
                                          reason=reason, frame=i, quad=quad)


BEZEL_PX = [24]


def finish_bounds(tmp: Path, out: Path, rows, start_frame: int, source_name: str, counts: int):
    """校验通过才把临时目录的帧搬到输出；有越界帧就删临时产物并非 0 退出。"""
    bad = [r for r in rows if not r.ok]
    if bad:
        print(pb.format_report(rows, start_frame=start_frame, source_name=source_name, frame_label="源"), file=sys.stderr)
        shutil.rmtree(tmp, ignore_errors=True)
        sys.exit(1)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("f*.png"):
        old.unlink()
    for p in sorted(tmp.glob("f*.png")):
        shutil.move(str(p), str(out / p.name))
    shutil.rmtree(tmp, ignore_errors=True)
    mx_o = max((r.outside_frac for r in rows), default=0.0)
    mx_h = max((r.hand_frac for r in rows), default=0.0)
    print(f"贴屏越界检查 PASS：{counts} 帧，屏幕外最大 {mx_o * 100:.2f}%，手/遮挡区最大 {mx_h * 100:.2f}%")


def track_clean(frames, clean, q0, diff_thr=30.0, min_area=6000):
    """--clean 模式（大屏、屏上本来就有图案、人会走到屏前挡住大半条边）。
    底色法在这里两头错：脸/白衬衫和米白屏颜色接近 → 被当成屏幕盖上界面；
    人头挡住下沿 → 四边拟合到人头上。改成「和干净帧比」：
      四角：在干净帧（没人挡）上量一次；每帧用整幅灰度 ECC 估「干净帧 → 本帧」单应（人抠掉不参与，上一帧做初值），四角跟着走；
      遮挡：本帧和「单应搬过来的干净帧」LAB 差 > diff_thr 的大块，且碰到屏幕边（人从屏外进来）→ 保留原画；
      屏内孤立的差（模型在屏上改了图案）不算遮挡，被界面盖掉。
    返回 (每帧四角, 每帧遮挡 0..1, 每帧干净帧搬过来的样子)。"""
    sc = 0.5
    Sd = np.diag([sc, sc, 1.0])
    Si = np.linalg.inv(Sd)

    def prep(f):
        g = cv.resize(cv.cvtColor(f, cv.COLOR_BGR2GRAY), None, fx=sc, fy=sc, interpolation=cv.INTER_AREA)
        return cv.GaussianBlur(g, (0, 0), 1.5).astype(np.float32)

    def occ_of(f, Hc, q):
        bg = cv.warpPerspective(clean, Hc, (f.shape[1], f.shape[0]), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        la = cv.cvtColor(cv.GaussianBlur(f, (0, 0), 2), cv.COLOR_BGR2LAB).astype(np.float32)
        lb = cv.cvtColor(cv.GaussianBlur(bg, (0, 0), 2), cv.COLOR_BGR2LAB).astype(np.float32)
        m = (np.linalg.norm(la - lb, axis=2) > diff_thr).astype(np.uint8)
        m = cv.morphologyEx(m, cv.MORPH_OPEN, np.ones((5, 5), np.uint8))
        m = cv.morphologyEx(m, cv.MORPH_CLOSE, np.ones((21, 21), np.uint8))
        # 推镜后屏幕内框和干净帧对不齐会留细长差：人是粗的，细条断开
        m = cv.morphologyEx(m, cv.MORPH_OPEN, cv.getStructuringElement(cv.MORPH_ELLIPSE, (15, 15)))
        qi = q.astype(np.int32)
        inside = np.zeros_like(m)
        cv.fillConvexPoly(inside, qi, 1)
        ring = np.zeros_like(m)
        cv.polylines(ring, [qi], True, 1, max(9, int(0.02 * np.linalg.norm(qi[1] - qi[0]))))
        n, lab, st, _ = cv.connectedComponentsWithStats(m, 8)
        keep = np.zeros(n, bool)
        for j in range(1, n):
            if st[j, cv.CC_STAT_AREA] > min_area:
                keep[j] = True
        touch = np.zeros(n, bool)
        touch[np.unique(lab[(ring > 0) & (m > 0)])] = True
        keep &= touch
        occ = keep[lab].astype(np.uint8)
        # 头发和屏上米色框同色时，人轮廓上会缺一个口（不封闭，补洞补不到）：大核闭运算把缺口合上
        occ = cv.morphologyEx(occ, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_ELLIPSE, (45, 45)))
        # 人身上和屏幕同色的地方（脸、白衬衫）会留洞：只补小洞
        hn, hl, hs, _ = cv.connectedComponentsWithStats((occ == 0).astype(np.uint8), 4)
        small = np.zeros(hn, bool)
        small[1:] = hs[1:, cv.CC_STAT_AREA] < 0.02 * inside.sum()
        occ[small[hl] & (inside > 0)] = 1
        return cv.GaussianBlur(occ.astype(np.float32), (0, 0), 1.2), bg

    t0 = prep(clean)
    Hc = np.eye(3)
    Q, OCC, BG = [], [], []
    occ_prev = np.zeros(clean.shape[:2], np.float32)
    for f in frames:
        g = prep(f)
        keep = (cv.dilate((occ_prev > 0.1).astype(np.uint8), np.ones((41, 41), np.uint8)) == 0).astype(np.uint8)
        keep = cv.resize(keep, (g.shape[1], g.shape[0]), interpolation=cv.INTER_NEAREST)
        Wd = (Sd @ np.linalg.inv(Hc) @ Si).astype(np.float32)
        try:
            _, Wd = cv.findTransformECC(g, t0, Wd, cv.MOTION_HOMOGRAPHY,
                                        (cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 200, 1e-6), keep, 5)
            Hc = np.linalg.inv(Si @ Wd.astype(np.float64) @ Sd)
        except cv.error:
            pass                                                   # 对不上就沿用上一帧的单应
        q = cv.perspectiveTransform(q0[None].astype(np.float64), Hc)[0].astype(np.float32)
        occ, bg = occ_of(f, Hc, q)
        Q.append(q)
        OCC.append(occ)
        BG.append(bg)
        occ_prev = occ
    return Q, OCC, BG


def paste_clean(a, frames, clean, q0, layers=None):
    from PIL import Image

    Q, OCC, BG = track_clean(frames, clean, q0, a.diff)
    Q = smooth(Q)
    Q = np.array([grow(q, a.grow) for q in Q], np.float32)
    uis = sorted(Path(a.ui).glob("f*.png"))
    out = Path(a.out)
    tmp = out.parent / (out.name + ".partial")
    if tmp.exists():
        shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    inside0 = np.zeros(clean.shape[:2], np.uint8)
    cv.fillConvexPoly(inside0, q0.astype(np.int32), 1)
    ref_lum = float(np.median(cv.cvtColor(clean, cv.COLOR_BGR2GRAY)[inside0 > 0]))
    dbg, gains, occf, bounds_rows = [], [], [], []
    for i, f in enumerate(frames):
        k = min(len(uis) - 1, max(0, int(round(a.ui_in + i * a.ui_speed))))
        ui = cv.cvtColor(np.asarray(Image.open(uis[k]).convert("RGB")), cv.COLOR_RGB2BGR)
        h, w = ui.shape[:2]
        M = cv.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), Q[i])
        warped = cv.warpPerspective(ui, M, (f.shape[1], f.shape[0]), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        inside = np.zeros(f.shape[:2], np.uint8)
        cv.fillConvexPoly(inside, Q[i].astype(np.int32), 1)
        inside = cv.GaussianBlur(inside.astype(np.float32), (0, 0), 0.8)
        # 补光：本帧屏幕没挡住的部分 / 干净帧同一处，整块一个数（推镜、灯光变化跟着走）
        free = (inside > 0.5) & (OCC[i] < 0.1)
        if free.sum() > 500:
            gl = cv.cvtColor(f, cv.COLOR_BGR2GRAY)[free].astype(np.float32)
            gb = cv.cvtColor(BG[i], cv.COLOR_BGR2GRAY)[free].astype(np.float32)
            gains.append(float(np.clip(np.median(gl) / max(1.0, np.median(gb)), 0.85, 1.1)))
        g = float(np.mean(gains[-5:])) if gains else 1.0
        al = inside * (1 - OCC[i])
        occf.append(float((OCC[i] * (inside > 0.5)).sum() / max(1, (inside > 0.5).sum())))
        comp = f.astype(np.float32) * (1 - al[..., None]) + np.clip(warped.astype(np.float32) * g, 0, 255) * al[..., None]
        comp = np.clip(comp, 0, 255).astype(np.uint8)
        screen_mask = pb.quad_mask(f.shape[:2], Q[i])
        hand_mask = OCC[i] > 0.9
        bounds_rows.append(pb.evaluate_masks(al > 0.05, screen_mask, hand_mask=hand_mask,
                                             quad=Q[i], frame=i))
        for layer, _name in (layers or []):
            bounds_rows.append(check_declared_offscreen(layer[i], i, screen_mask, Q[i],
                                                        hand_mask, a.offscreen_reason))
            comp = apply_layer(comp, layer[i])
        cv.imwrite(str(tmp / f"f{i:04d}.png"), comp)
        if a.debug and i % 12 == 0:
            d = comp.copy()
            cv.polylines(d, [Q[i].astype(np.int32)], True, (0, 0, 255), 3)
            dbg.append(cv.resize(d, (480, 270)))
    finish_bounds(tmp, out, bounds_rows, a.a, out.name, len(frames))
    if dbg:
        rows = [np.hstack(dbg[j:j + 4] + [np.zeros_like(dbg[0])] * (4 - len(dbg[j:j + 4]))) for j in range(0, len(dbg), 4)]
        p = Path("study") / f"paste_{out.name}.jpg"
        p.parent.mkdir(exist_ok=True)
        cv.imwrite(str(p), np.vstack(rows), [cv.IMWRITE_JPEG_QUALITY, 80])
        print("debug →", p)
    print(f"--clean {a.clean}：屏幕亮度 {ref_lum:.0f}，遮挡占屏 最多 {max(occf) * 100:.0f}% / 中位 {np.median(occf) * 100:.0f}%")
    print(f"{len(frames)} 帧 → {out}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("take")
    ap.add_argument("--in", dest="a", type=int, required=True)
    ap.add_argument("--frames", type=int, required=True)
    ap.add_argument("--ui", required=True)
    ap.add_argument("--ui-in", type=int, default=0)
    ap.add_argument("--ui-speed", type=float, default=1.0)
    ap.add_argument("--key", default="auto")
    ap.add_argument("--tol", type=int, default=40)
    ap.add_argument("--inset", type=float, default=0.0, help="UI 往里缩的比例（屏幕边留一点空）")
    ap.add_argument("--occ-tol", type=int, default=80, help="离屏幕底色多远才算挡住屏幕的东西（手指）；比找屏幕的 --tol 宽，拇指投在屏上的浅灰阴影算屏幕，被界面盖掉")
    ap.add_argument("--grow", type=float, default=0.02, help="四角往外撑一点，盖住屏幕边上残留的白边（边框不是底色，不会被盖）")
    ap.add_argument("--roi", default=None, help="x0,y0,x1,y1：只在这块里找屏幕（画面里还有别的白东西，比如亮着的手机）")
    ap.add_argument("--notch", type=float, default=0.0, help="屏幕顶上这一截（占屏高比例）里的黑块当刘海，盖掉不当遮挡")
    ap.add_argument("--occ-any", action="store_true", help="屏内任何离底色远的东西都当遮挡保留（旧行为）；默认只保留碰到屏幕边的（手指），模型画在屏上的字被界面盖掉")
    ap.add_argument("--probe", action="store_true", help="只报每帧拇指尖在屏幕上的位置（界面坐标 0–1）和遮挡比例，用来把按钮放到拇指按的地方、对齐按下的帧")
    ap.add_argument("--clean", type=int, default=None,
                    help="干净帧（源帧号，屏幕没被挡）：大屏 / 屏上本来有图案 / 人会挡住大半条边时用。四角在这帧量，"
                         "逐帧整幅 ECC 单应跟踪；遮挡 = 和搬过来的干净帧差得多、且碰到屏幕边的大块（见 track_clean）")
    ap.add_argument("--quad", default=None, help="x,y×4（左上 右上 右下 左下）：--clean 帧上的屏幕四角；不给就在干净帧上按底色量")
    ap.add_argument("--diff", type=float, default=30.0, help="--clean 模式：LAB 差多少算挡住")
    ap.add_argument("-o", "--out", required=True)
    ap.add_argument("--debug", action="store_true")
    ap.add_argument("--offscreen-layer", action="append", default=[],
                    help="显式声明的「屏幕外的层」：RGBA PNG 序列目录或单张 PNG（允许在屏幕外，但不许盖住手机边框和手）；必须配 --offscreen-reason")
    ap.add_argument("--offscreen-reason", default="", help="为什么需要屏幕外的层（写清内容从哪飞进/飞出）")
    ap.add_argument("--bezel-px", type=int, default=24, help="屏幕外圈手机边框带宽（像素，默认 24）")
    a = ap.parse_args()

    if a.roi:
        ROI["box"] = [int(v) for v in a.roi.split(",")]
    frames = read_frames(a.take, a.a, a.frames)
    if len(frames) < a.frames:
        sys.exit(f"源只有 {len(frames)} 帧可读（要 {a.frames}）")
    if a.offscreen_layer and not a.offscreen_reason.strip():
        sys.exit("声明屏幕外的层必须写理由：加 --offscreen-reason \"...\"")
    BEZEL_PX[0] = max(1, int(a.bezel_px))
    layers = []
    for p in a.offscreen_layer:
        layers.append((load_rgba_layer(p, len(frames)), str(p)))
    if layers:
        print(f"声明屏幕外层：{a.offscreen_reason}（{len(layers)} 层）")
    # 一段贴片只能在模型的一个镜头里：跨了片内切点，后半段贴到的是另一个镜头的屏幕（或根本没有屏幕）
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from take_segs import crossing
    bad = crossing(a.take, a.a, a.frames)
    if bad and not a.probe:
        sys.exit(f"段 {a.a}–{a.a + a.frames} 跨了片内切点 {bad}（模型在这里换了镜头）：把段收在一个镜头里，"
                 f"或分成两段各贴一次（take_segs.py {a.take} 看所有切点）")
    if a.key == "auto":
        # 屏幕底色：取所有帧里最亮、饱和度最低那一大块的中位色
        f = frames[len(frames) // 2]
        hsv = cv.cvtColor(f, cv.COLOR_BGR2HSV)
        cand = (hsv[..., 2] > 200) & (hsv[..., 1] < 60)
        if ROI["box"]:
            x0, y0, x1, y1 = ROI["box"]
            rm_ = np.zeros_like(cand)
            rm_[y0:y1, x0:x1] = True
            cand &= rm_
        key = np.median(f[cand], 0)[::-1] if cand.sum() > 500 else np.array([255, 255, 255])
    else:
        key = np.array([int(x) for x in a.key.split(",")])
    print(f"屏幕底色 RGB={key.astype(int).tolist()}")

    if a.clean is not None:
        clean = read_frames(a.take, a.clean, 1)[0]
        if a.quad:
            q0 = np.float32([float(v) for v in a.quad.split(",")]).reshape(4, 2)
        else:
            q0, _ = find_quad(clean, key, a.tol, None)
            if q0 is None:
                sys.exit(f"干净帧 {a.clean} 上按底色找不到屏幕；给 --quad")
        paste_clean(a, frames, clean, order_quad(q0), layers=layers)
        return

    quads, prev, miss = [], None, 0
    for i, f in enumerate(frames):
        q, prev = find_quad(f, key, a.tol, prev)
        if q is None:
            if not quads:
                sys.exit(f"第 {a.a + i} 帧找不到屏幕（底色 {key}）；换 --key 或 --in")
            q = quads[-1]
            miss += 1
        quads.append(q)
    Q = smooth(rigidify(quads, frames, key, a.tol))
    Q = np.array([grow(q, a.grow) for q in Q], np.float32)
    print(f"找屏幕：{len(frames)} 帧，{miss} 帧沿用上一帧")

    # UI 按屏幕实际长宽比从顶部裁（界面重要的东西在上面），不拉伸
    qm = np.median(Q, 0)
    sw = (np.linalg.norm(qm[1] - qm[0]) + np.linalg.norm(qm[2] - qm[3])) / 2
    sh_ = (np.linalg.norm(qm[3] - qm[0]) + np.linalg.norm(qm[2] - qm[1])) / 2
    aspect = sh_ / sw
    if a.probe:
        rows = []
        print(f"屏幕长宽比 {aspect:.3f}")
        print("帧  遮挡%  拇指尖(u,v)")
        for i, f in enumerate(frames):
            H = cv.getPerspectiveTransform(Q[i], np.float32([[0, 0], [1, 0], [1, 1], [0, 1]]))
            inside = np.zeros(f.shape[:2], np.uint8)
            cv.fillConvexPoly(inside, Q[i].astype(np.int32), 1)
            _, dist = key_mask(f, key, a.tol)
            occ = (dist >= a.occ_tol) & (inside > 0)
            occ = cv.morphologyEx(occ.astype(np.uint8), cv.MORPH_OPEN, np.ones((7, 7), np.uint8)) > 0
            fr = occ.sum() / max(1, inside.sum())
            if fr < 0.005:
                print(f"{a.a + i:4d}  {fr * 100:5.1f}  -")
                continue
            ys, xs = np.nonzero(occ)
            uv = cv.perspectiveTransform(np.float32(np.column_stack([xs, ys]))[None], H)[0]
            ok = (uv[:, 0] > 0.05) & (uv[:, 0] < 0.95) & (uv[:, 1] > 0.06) & (uv[:, 1] < 0.97)   # 去掉边框、刘海
            sub = np.zeros_like(occ, np.uint8)
            sub[ys[ok], xs[ok]] = 1
            n, lab, st, _ = cv.connectedComponentsWithStats(sub, 8)
            if n < 2:
                print(f"{a.a + i:4d}  {fr * 100:5.1f}  -")
                continue
            big = 1 + int(np.argmax(st[1:, cv.CC_STAT_AREA]))
            fr = st[big, cv.CC_STAT_AREA] / max(1, inside.sum())
            sel = lab[ys, xs] == big
            uv = uv[sel]
            # 拇指从屏幕外伸进来，指尖 = 离进入边最远的点（进入边取遮挡块接触的那条屏幕边）
            ent = np.array([uv[:, 0].max() > 0.93, uv[:, 1].max() > 0.95, uv[:, 0].min() < 0.07])  # 右 下 左
            score = -uv[:, 0] * ent[0] - uv[:, 1] * ent[1] + uv[:, 0] * ent[2]
            j = int(np.argmax(score))
            print(f"{a.a + i:4d}  {fr * 100:5.1f}  ({uv[j, 0]:.2f},{uv[j, 1]:.2f})")
            rows.append((a.a + i, fr, uv[j, 0], uv[j, 1]))
        if rows:
            # 按下 = 遮挡比例的局部最大（拇指压得最深）；指腹接触点比指尖往里一点
            R = np.array(rows)
            pk = [int(R[k, 0]) for k in range(len(R)) if R[k, 1] >= R[max(0, k - 3):k + 4, 1].max() and R[k, 1] > 0.6 * R[:, 1].max()]
            presses = [p for k, p in enumerate(pk) if k == 0 or p - pk[k - 1] > 6]
            k = int(np.argmax(R[:, 1]))
            cu, cv_ = R[k, 2] + 0.05, R[k, 3] + 0.03
            w0, h0 = 537, 1028
            if h0 / w0 > aspect:
                tx, ty = cu * w0, cv_ * w0 * aspect
            else:
                cw = h0 / aspect
                tx, ty = (w0 - cw) / 2 + cu * cw, cv_ * h0
            print(f"按下（源帧）：{presses}")
            print(f"界面上的按点：TAP_XY={tx:.0f},{ty:.0f}（537×1028 界面坐标，指腹）")
        return
    uidir = Path(a.ui)
    uis = sorted(uidir.glob("f*.png"))
    out = Path(a.out)
    tmp = out.parent / (out.name + ".partial")
    if tmp.exists():
        shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    from PIL import Image
    dbg, gains, bounds_rows = [], [], []
    for i, f in enumerate(frames):
        k = min(len(uis) - 1, max(0, int(round(a.ui_in + i * a.ui_speed))))
        ui = cv.cvtColor(np.asarray(Image.open(uis[k]).convert("RGB")), cv.COLOR_RGB2BGR)
        h0, w0 = ui.shape[:2]
        if h0 / w0 > aspect:
            ui = ui[: int(round(w0 * aspect))]
        else:
            cw = int(round(h0 / aspect))
            ui = ui[:, (w0 - cw) // 2:(w0 - cw) // 2 + cw]
        h, w = ui.shape[:2]
        ins = a.inset
        src = np.float32([[w * ins, h * ins], [w * (1 - ins), h * ins], [w * (1 - ins), h * (1 - ins)], [w * ins, h * (1 - ins)]])
        M = cv.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), Q[i])
        # 界面边上的颜色往外延（BORDER_REPLICATE），盖的范围按模型画的屏幕走，四边形差几像素也不露白
        warped = cv.warpPerspective(ui, M, (f.shape[1], f.shape[0]), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        screen_mask = screen_check_mask(f, key, a.tol)
        if screen_mask is None:
            sys.exit(f"第 {a.a + i} 帧量不到屏幕，无法检查贴片越界（底色 {key}；换 --key/--roi）")
        # 只盖 screen_fit 量到的那块屏幕（最大连通块的凸包）；同画面里别的白块不能连进凸包一起盖住。
        rm = screen_mask.astype(np.uint8) * 255
        # 遮挡：原画里还是屏幕底色的像素才放 UI（软边）
        _, dist = key_mask(f, key, a.tol)
        # 遮挡：拇指本体（离底色远）保留原画；拇指墨线外那一圈灰色过渡像素按「墨线 × 白屏」反混合，
        # 白的那部分换成界面——不然拇指周围会留一圈白边。
        core = (dist >= a.occ_tol).astype(np.uint8)
        core = cv.morphologyEx(core, cv.MORPH_OPEN, np.ones((3, 3), np.uint8))
        if not a.occ_any:
            # 挡屏幕的只能是从屏幕外伸进来的东西（手指连着手）。整块落在屏内、不碰屏幕边的，是模型自己在屏上画的字和图标，
            # 留着就会和贴上去的界面叠成双影，一律盖掉。
            qi = Q[i].astype(np.int32)
            ring = np.zeros(core.shape, np.uint8)
            cv.polylines(ring, [qi], True, 1, max(9, int(0.02 * np.linalg.norm(qi[1] - qi[0]))))
            n_, lab_ = cv.connectedComponents(core, connectivity=8)
            if n_ > 1:
                keep = np.zeros(n_, bool)
                keep[np.unique(lab_[(ring > 0) & (core > 0)])] = True
                keep[0] = False
                core = keep[lab_].astype(np.uint8)
        band = (cv.dilate(core, np.ones((7, 7), np.uint8)) > 0) & (core == 0)
        occ_a = np.where(core > 0, 1.0, np.where(band, np.clip(dist / 230.0, 0, 1), 0.0)).astype(np.float32)
        hand_mask = core > 0
        if a.notch > 0:
            nm = np.zeros((h, w), np.uint8)
            nm[: int(h * a.notch) + 1] = 255
            nm = cv.warpPerspective(nm, M, (f.shape[1], f.shape[0])) > 0
            occ_a[nm] = 0
            band &= ~nm
            # 声明为刘海的顶条不是手/遮挡：越界检查的手掩膜也要排除它，否则贴进去的界面会被算成压在手上。
            hand_mask[nm] = False
        al = (1 - occ_a) * (rm.astype(np.float32) / 255)
        # 手/手指遮挡区沿用已有 core 掩膜：al 在 core 上应为 0，不为 0 就是贴片压到了手上
        bounds_rows.append(pb.evaluate_masks(al > 0.05, screen_mask, hand_mask=hand_mask,
                                             quad=None, frame=i))
        # 补光：整块屏一个亮度（没被挡的屏幕像素中位数 / 底色）。若用逐像素明暗图，
        # 拇指周围的暗影被乘进界面，看起来像屏幕被按得凹下去——不再逐像素。
        clean = (dist < a.tol)
        gain = float(np.clip(np.median(f[clean].astype(np.float32) / np.maximum(key[::-1].astype(np.float32), 1)), 0.85, 1.04)) if clean.sum() > 500 else 1.0
        gains.append(gain)
        g = float(np.mean(gains[-5:]))
        lit = np.clip(warped.astype(np.float32) * g, 0, 255)
        keyg = key[::-1].astype(np.float32) * g
        # 带里：原像素 = a·墨线 + (1-a)·白屏 → 换成 a·墨线 + (1-a)·界面 = 原像素 + (1-a)(界面 - 白屏)
        unmix = np.clip(f.astype(np.float32) + (lit - keyg) * (1 - occ_a[..., None]), 0, 255)
        flat = np.where(band[..., None], unmix, lit)
        comp = f.astype(np.float32) * (1 - al[..., None]) + flat * al[..., None]
        comp = np.clip(comp, 0, 255).astype(np.uint8)
        for layer, _name in layers:
            bounds_rows.append(check_declared_offscreen(layer[i], i, screen_mask, Q[i],
                                                        hand_mask, a.offscreen_reason))
            comp = apply_layer(comp, layer[i])
        cv.imwrite(str(tmp / f"f{i:04d}.png"), comp)
        if a.debug and i % 12 == 0:
            d = comp.copy()
            cv.polylines(d, [Q[i].astype(np.int32)], True, (0, 0, 255), 3)
            dbg.append(cv.resize(d, (480, 270)))
    finish_bounds(tmp, out, bounds_rows, a.a, out.name, len(frames))
    if dbg:
        rows = [np.hstack(dbg[j:j + 4] + [np.zeros_like(dbg[0])] * (4 - len(dbg[j:j + 4]))) for j in range(0, len(dbg), 4)]
        p = Path("study") / f"paste_{out.name}.jpg"
        cv.imwrite(str(p), np.vstack(rows), [cv.IMWRITE_JPEG_QUALITY, 80])
        print("debug →", p)
    print(f"{len(frames)} 帧 → {out}")


if __name__ == "__main__":
    main()
