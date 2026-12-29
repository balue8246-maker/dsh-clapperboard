// 拍前白模预演复核 (previs): what a still would actually show before a video costs anything. Pure functions on the white
// model in core.mjs and the software renderer in render.mjs: no browser, no Blender, no network, no ffmpeg.
// A candidate camera shift is scored on a copy of the scene; nothing here writes back to the model.
import { cameraAt, eye, project, solids, seen, personAt, skeleton, thingAt } from './core.mjs'
import { drawFrame, png, sizeOf } from './render.mjs'

const Z = [0, 0, 1]
const sub = (a, b) => a.map((x, i) => x - b[i])
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k)
const len = (a) => Math.hypot(...a)
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const round = (x, n = 3) => +x.toFixed(n) + 0
const r3 = (a) => a.map((x) => round(x, 3))
const pctText = (x) => Math.round(clamp(x, 0, 1) * 100)

// A solid's world-space bounding box, conservative for every mesh: a ball's support along an axis is the length of that
// row of its matrix; a box's is half the sum of its three axes; a rod may be wide at its narrow end, so take the wider.
function solidBox(s) {
  const m = s.m, c = [m[12], m[13], m[14]]
  if (s.mesh === 'ball') return { c, h: [0, 1, 2].map((i) => Math.hypot(m[i], m[4 + i], m[8 + i])) }
  if (s.mesh === 'box') return { c, h: [0, 1, 2].map((i) => 0.5 * (Math.abs(m[i]) + Math.abs(m[4 + i]) + Math.abs(m[8 + i]))) }
  const t = Math.max(1, s.taper ?? 1)
  return { c, h: [0, 1, 2].map((i) => t * (Math.abs(m[i]) + Math.abs(m[4 + i])) + 0.5 * Math.abs(m[8 + i])) }
}

// Same ray/solid intersection as core's picker (hit is private there): distance along the ray, Infinity on a miss.
function hitDistance(s, ray) {
  const m = s.m, col = [0, 4, 8].map((i) => m.slice(i, i + 3)), L = col.map((x) => x[0] * x[0] + x[1] * x[1] + x[2] * x[2] || 1e-12), rel = sub(ray.o, m.slice(12, 15))
  const o = col.map((x, i) => (rel[0] * x[0] + rel[1] * x[1] + rel[2] * x[2]) / L[i]), d = col.map((x, i) => (ray.d[0] * x[0] + ray.d[1] * x[1] + ray.d[2] * x[2]) / L[i])
  if (s.mesh === 'ball') {
    const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1, q = b * b - a * c
    if (q < 0) return Infinity
    const t = (-b - Math.sqrt(q)) / a
    return t > 0 ? t : Infinity
  }
  const wide = s.mesh === 'box' ? [0.5, 0.5, 0.5] : [1, 1, 0.5].map((x, i) => (i < 2 ? Math.max(1, s.taper || 1) : x))
  let a = 0, b = Infinity
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (Math.abs(o[i]) > wide[i]) return Infinity; continue }
    const p = (-wide[i] - o[i]) / d[i], q = (wide[i] - o[i]) / d[i]
    a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q))
  }
  return a <= b && b > 0 ? a : Infinity
}

export const sceneAspect = (scene) => { const [a, b] = scene.size || [1920, 1080]; return a / b }

// ---------------------------------------------------------------- top camera
// A straight-down 35mm bird's-eye camera that frames every person, every thing and the cinema camera's position, with a
// little air around them. eye() already handles a dead-vertical look: when |w.z| > .999 it takes r0 = [1, 0, 0] and then
// u0 = cross(r0, w) = [0, 1, 0], so world +x is right, +y is up and nothing turns black or flips. A tiny y tilt is not
// needed; the exact vertical keeps the picture square to the floor.
export function topCamera(scene, f, aspect = sceneAspect(scene)) {
  const all = solids(scene, f), cam = cameraAt(scene, f)
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  const put = (p, r = 0) => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i] - r); hi[i] = Math.max(hi[i], p[i] + r) } }
  for (const s of all) if (s.of) { const b = solidBox(s); put(b.c.map((x, i) => x - b.h[i])); put(b.c.map((x, i) => x + b.h[i])) }
  put(cam.at, 0.06)
  if (!Number.isFinite(lo[0])) { lo = [-1, -1, 0]; hi = [1, 1, 1] }
  const spanX = hi[0] - lo[0], spanY = hi[1] - lo[1], pad = Math.max(0.28, 0.1 * Math.max(spanX, spanY))
  const x0 = lo[0] - pad, x1 = hi[0] + pad, y0 = lo[1] - pad, y1 = hi[1] + pad
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, halfX = (x1 - x0) / 2, halfY = (y1 - y0) / 2
  const k = 35 / 18
  // project(): |dx| <= z/k across, |dy| <= z/(k*aspect) up the picture. Frame the tightest axis with 3% spare.
  const dist = Math.max(k * halfX, k * aspect * halfY) * 1.03
  const zMid = clamp((lo[2] + hi[2]) / 2, 0, Math.max(0, hi[2]))
  const cz = hi[2] + dist + 0.12
  return { at: [round(cx, 4), round(cy, 4), round(cz, 4)], look: [round(cx, 4), round(cy, 4), round(zMid, 4)], lens: 35 }
}

// The frames a quick review looks at: opening, middle, end, without repeats.
export function defaultFrames(scene) {
  const n = scene.frames
  if (n <= 1) return [0]
  return [...new Set([0, Math.floor((n - 1) / 2), n - 1])].sort((a, b) => a - b)
}

// ---------------------------------------------------------------- object analysis
const inPicture = (q) => q.z > 0.05 && q.u >= 0 && q.u <= 1 && q.v >= 0 && q.v <= 1

export function resolveFocus(scene, focus) {
  const known = new Set([...Object.keys(scene.people || {}), ...Object.keys(scene.things || {})])
  const asked = (Array.isArray(focus) ? focus : typeof focus === 'string' ? focus.split(',') : []).map((x) => String(x).trim()).filter(Boolean)
  const valid = [...new Set(asked.filter((x) => known.has(x)))]
  return { ids: asked.length ? valid : Object.keys(scene.things || {}), explicit: asked.length > 0 }
}

// The five points on a head: middle, both sides, top and chin. A ray from the lens to each point is tested against every
// other object and the room (never against the person themselves), then the rendered object-id pixel is checked at the
// same spot — so a thin candle between camera and face counts even when a head point slips between pixels.
function checkHead(id, k, cam, aspect, w, h, ids, names, shown, labelOf) {
  const r = 0.066 * k.H
  const raw = [
    ['center', k.head],
    ['left', add(k.head, k.left, r)],
    ['right', add(k.head, k.left, -r)],
    ['top', add(k.head, Z, r * 0.95)],
    ['chin', add(add(k.head, Z, -r * 0.9), k.face, r * 0.4)],
  ]
  const others = shown.filter((s) => s.of !== id)
  const points = raw.map(([key, at]) => {
    const q = project(cam, aspect, at)
    if (!inPicture(q)) return { key, state: 'out', u: round(q.u, 3), v: round(q.v, 3) }
    const d = sub(at, cam.at), tPoint = len(d), ray = { o: cam.at, d: d.map((x) => x / (tPoint || 1)) }
    let best = Infinity, solid = null
    for (const s of others) { const t = hitDistance(s, ray); if (t < best) { best = t; solid = s } }
    let blocker = null
    if (solid && best < tPoint - 0.015) { const bid = solid.of || 'room'; blocker = { id: bid, name: labelOf(bid) } }
    if (!blocker) {
      const col = clamp(Math.floor(q.u * w), 0, w - 1), row = clamp(Math.floor(q.v * h), 0, h - 1), pid = ids[row * w + col]
      if (pid && names[pid - 1] !== id) { const bid = names[pid - 1]; blocker = { id: bid, name: labelOf(bid) } }
    }
    return blocker ? { key, state: 'blocked', u: round(q.u, 3), v: round(q.v, 3), blocker } : { key, state: 'visible', u: round(q.u, 3), v: round(q.v, 3) }
  })
  const by = new Map()
  let blocked = 0, out = 0
  for (const p of points) {
    if (p.state === 'blocked') { blocked++; const cur = by.get(p.blocker.id) || { id: p.blocker.id, name: p.blocker.name, points: 0 }; cur.points++; by.set(p.blocker.id, cur) }
    if (p.state === 'out') out++
  }
  return {
    headOccluded: blocked / points.length, headVisible: (points.length - blocked - out) / points.length, headOut: out / points.length,
    headBlockedBy: [...by.values()].sort((a, b) => b.points - a.points).map((x) => ({ ...x, share: x.points / points.length })),
    headPoints: points.map((p) => ({ key: p.key, state: p.state, u: p.u, v: p.v, ...(p.blocker ? { blocker: p.blocker.id, blockerName: p.blocker.name } : {}) })),
  }
}

// One frame, reviewed at `width` pixels wide:
//  - every person and thing is rendered alone (soloPx: how many pixels it would cover without anything in front) and in the
//    full scene (visPx: what actually shows), giving frameShare = visPx/(w*h) and occluded = 1 - visPx/soloPx, plus the
//    foreground objects that take the rest (blockedBy, shares of the object's own unoccluded pixels);
//  - every head gets the five-point ray + id-mask check (headOccluded, headBlockedBy);
//  - every person-thing pair gets a 3D distance (chest to the thing's bounding-box centre, metres) and nearest-hand reach;
//  - warnings say, in plain Chinese, what a viewer would miss; strict lists what --strict treats as a blocking defect.
export function analyzeFrame(scene, f, { width = 320, focus = null } = {}) {
  const [w, h] = sizeOf(scene, width), aspect = w / h, px = w * h
  const cam = cameraAt(scene, f), all = solids(scene, f), shown = seen(scene, f, aspect, all)
  const people = scene.people || {}, things = scene.things || {}
  const ids = new Uint8Array(px), names = []
  drawFrame(scene, f, w, h, { ids, names })
  const indexOf = new Map(names.map((n, i) => [n, i + 1]))
  const visCount = new Map()
  for (let k = 0; k < px; k++) if (ids[k]) visCount.set(ids[k], (visCount.get(ids[k]) || 0) + 1)
  const labelOf = (id) => (id === 'room' ? '房间布景' : people[id]?.name || things[id]?.name || id)
  const { ids: focusIds, explicit: focusExplicit } = resolveFocus(scene, focus)

  // Solo masks: one object alone, same camera, same pixels. A thing held in a hand is frozen where it hangs at f so it can
  // be rendered without the person it follows. Room walls and floor never count as part of an object.
  const solo = new Map()
  for (const id of Object.keys(people)) {
    const mask = new Uint8Array(px)
    drawFrame({ ...scene, room: [], people: { [id]: people[id] }, things: {} }, f, w, h, { ids: mask })
    solo.set(id, mask)
  }
  for (const id of Object.keys(things)) {
    const at = thingAt(scene, id, f), one = { ...things[id], keys: [{ f: 0, at: at.at.slice(), turn: at.turn }] }
    const mask = new Uint8Array(px)
    drawFrame({ ...scene, room: [], people: {}, things: { [id]: one } }, f, w, h, { ids: mask })
    solo.set(id, mask)
  }

  const pixelStats = (id) => {
    const mask = solo.get(id), own = indexOf.get(id), visPx = own ? visCount.get(own) || 0 : 0
    let soloPx = 0
    for (let k = 0; k < px; k++) if (mask[k]) soloPx++
    const by = new Map()
    for (let k = 0; k < px; k++) {
      if (!mask[k]) continue
      const bid = ids[k]
      if (bid === own) continue
      const key = bid ? names[bid - 1] : 'room', cur = by.get(key) || { id: key, name: labelOf(key), px: 0 }
      cur.px++; by.set(key, cur)
    }
    const blockedBy = [...by.values()].sort((a, b) => b.px - a.px).slice(0, 6).map((x) => ({ id: x.id, name: x.name, px: x.px, share: x.px / Math.max(1, soloPx) }))
    // frameShare = visPx/(w*h); occluded = 1 - visPx/soloPx (1 when nothing of it would be drawn even alone).
    return { soloPx, visPx, soloShare: soloPx / px, frameShare: visPx / px, occluded: soloPx > 0 ? 1 - visPx / soloPx : 1, blockedBy }
  }

  const objects = {}, personInfo = new Map(), thingCenter = new Map()
  for (const id of Object.keys(things)) {
    const list = all.filter((s) => s.of === id)
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const s of list) { const b = solidBox(s); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], b.c[i] - b.h[i]); hi[i] = Math.max(hi[i], b.c[i] + b.h[i]) } }
    thingCenter.set(id, Number.isFinite(lo[0]) ? [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] : thingAt(scene, id, f).at.slice())
  }

  for (const [id, p] of Object.entries(people)) {
    const s = personAt(p, f), k = skeleton(p, s)
    personInfo.set(id, k)
    const body = pixelStats(id)
    const pts = [{ key: 'head', at: k.head }, { key: 'chest', at: k.chest }, { key: 'hip', at: k.hip }, { key: 'lh', at: k.arm.l.end }, { key: 'rh', at: k.arm.r.end }, { key: 'lf', at: k.leg.l.end }, { key: 'rf', at: k.leg.r.end }]
    const inN = pts.filter((pt) => inPicture(project(cam, aspect, pt.at))).length
    const outOfFrame = body.soloPx === 0 && inN === 0
    objects[id] = {
      id, kind: 'person', name: p.name || id, ...body,
      inFrameShare: inN / pts.length, outOfFrame, partlyOut: !outOfFrame && inN < pts.length,
      ...checkHead(id, k, cam, aspect, w, h, ids, names, shown, labelOf),
    }
  }
  for (const [id, t] of Object.entries(things)) {
    const body = pixelStats(id)
    const pts = []
    for (const s of all) if (s.of === id) {
      const b = solidBox(s)
      pts.push({ at: b.c })
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pts.push({ at: [b.c[0] + sx * b.h[0], b.c[1] + sy * b.h[1], b.c[2] + sz * b.h[2]] })
    }
    if (!pts.length) pts.push({ at: thingAt(scene, id, f).at })
    const inN = pts.filter((pt) => inPicture(project(cam, aspect, pt.at))).length
    const outOfFrame = body.soloPx === 0 && inN === 0
    objects[id] = { id, kind: 'thing', name: t.name || id, ...body, inFrameShare: inN / pts.length, outOfFrame, partlyOut: !outOfFrame && inN < pts.length }
  }

  const pairs = []
  for (const [pid, k] of personInfo) for (const [tid] of Object.entries(things)) {
    const tc = thingCenter.get(tid)
    pairs.push({
      person: pid, personName: people[pid].name || pid, thing: tid, thingName: things[tid].name || tid,
      distance: round(len(sub(k.chest, tc)), 3), reach: round(Math.min(len(sub(k.arm.l.end, tc)), len(sub(k.arm.r.end, tc))), 3),
    })
  }

  const warnings = [], issues = [], issueKeys = new Set()
  const addIssue = (id, reason, value) => {
    const key = id + '|' + reason
    if (issueKeys.has(key)) return
    issueKeys.add(key); issues.push({ id, name: labelOf(id), reason, ...(value === undefined ? {} : { value: round(value, 3) }) })
  }
  const focusSet = new Set(focusIds)
  for (const id of Object.keys(people)) {
    const o = objects[id]
    const centerBlocked = o.headPoints.some((x) => x.key === 'center' && x.state === 'blocked')
    if (o.headOccluded >= 0.4 || centerBlocked) {
      const names = o.headBlockedBy.slice(0, 2).map((b) => b.name)
      warnings.push(`第 ${f} 帧：${names.join('、')}挡住了${o.name}的脸（约 ${pctText(o.headOccluded)}%），建议挪动机位或移开前景`)
    }
    if (o.outOfFrame) warnings.push(`第 ${f} 帧：${o.name}完全出了画面，建议把机位或站位调回来`)
    else if (o.partlyOut) warnings.push(`第 ${f} 帧：${o.name}部分出了画面，建议调整机位或站位`)
    if (focusExplicit && focusSet.has(id) && o.occluded >= 0.35 && !o.outOfFrame) {
      const top = o.blockedBy[0]
      warnings.push(`第 ${f} 帧：${o.name}被${top?.name || '前景物体'}挡住了约 ${pctText(top?.share ?? o.occluded)}%，建议挪动机位或移开遮挡`)
    }
    if (o.headOccluded >= 0.4) addIssue(id, 'headOccluded', o.headOccluded)
    if (o.outOfFrame) addIssue(id, 'outOfFrame')
  }
  for (const id of focusIds) {
    const o = objects[id]
    if (!o) continue
    if (o.kind === 'thing') {
      if (o.outOfFrame) {
        warnings.push(`第 ${f} 帧：${o.name}完全出了画面，第一眼看不到`)
      } else {
        if (o.partlyOut && focusExplicit) warnings.push(`第 ${f} 帧：${o.name}部分出了画面，建议调整机位或把它挪进来`)
        if (o.frameShare < 0.01) warnings.push(`第 ${f} 帧：${o.name}在画面里太小（不足 1%），第一眼可能看不清`)
        if (o.occluded >= 0.35) {
          const top = o.blockedBy[0]
          warnings.push(`第 ${f} 帧：${o.name}被${top?.name || '前景物体'}挡住了约 ${pctText(top?.share ?? o.occluded)}%，建议挪动机位或移开遮挡`)
        }
      }
    }
    // --strict: a focus object is badly hidden (occluded >= .5) or gone; any person's face is badly hidden or gone.
    if (o.outOfFrame) addIssue(id, 'outOfFrame')
    else if (o.occluded >= 0.5) addIssue(id, 'occluded', o.occluded)
  }

  return {
    f, width: w, height: h, camera: { at: r3(cam.at), look: r3(cam.look), lens: cam.lens, roll: cam.roll ?? 0 },
    topCamera: topCamera(scene, f, aspect), focus: focusIds, focusExplicit, objects, pairs, warnings,
    strict: { fail: issues.length > 0, issues },
  }
}

// ---------------------------------------------------------------- camera shift suggestions
export const SHIFT_WEIGHTS = { faceOcclusion: 1200, faceOut: 600, focusOcclusion: 250, fullyOut: 1500, partlyOut: 40, smallFocus: 400, shrink: 600, move: 30 }

export function defaultShifts() {
  return [
    { id: 'stay', label: '原机位', at: [0, 0, 0] },
    { id: 'right', label: '右移 0.4 米', at: [0.4, 0, 0] },
    { id: 'left', label: '左移 0.4 米', at: [-0.4, 0, 0] },
    { id: 'up', label: '抬高 0.3 米', at: [0, 0, 0.3] },
  ]
}

function describeShift(dx, dy, dz) {
  const parts = []
  if (Math.abs(dx) > 1e-9) parts.push(`${dx > 0 ? '右移' : '左移'} ${round(Math.abs(dx), 2)} 米`)
  if (Math.abs(dy) > 1e-9) parts.push(`${dy > 0 ? '前推' : '后退'} ${round(Math.abs(dy), 2)} 米`)
  if (Math.abs(dz) > 1e-9) parts.push(`${dz > 0 ? '抬高' : '放低'} ${round(Math.abs(dz), 2)} 米`)
  return parts.join('、') || '原机位'
}

function normalizeShift(s, i) {
  let dx = 0, dy = 0, dz = 0, world = null, label = null, id = null
  if (Array.isArray(s)) [dx = 0, dy = 0, dz = 0] = s.map((x) => +x || 0)
  else if (s && typeof s === 'object') {
    if (Array.isArray(s.world)) world = s.world.slice(0, 3).map((x) => +x || 0)
    else { const a = Array.isArray(s.at) ? s.at : [s.dx, s.dy, s.dz]; dx = +a[0] || 0; dy = +a[1] || 0; dz = +a[2] || 0 }
    label = s.label || null; id = s.id || null
  }
  return { id: id || (dx === 0 && dy === 0 && dz === 0 && !world ? 'stay' : `shift-${i + 1}`), label: label || (world ? `机位挪 ${world.map((x) => round(x, 2)).join(', ')} 米` : describeShift(dx, dy, dz)), dx, dy, dz, world }
}

// Score candidate camera positions at frame f and return them sorted, best first. An offset [dx, dy, dz] (or { at: [...] })
// is in the camera's own terms: dx to the camera's right, dy toward what it looks at on the floor, dz world up; { world: [...] }
// is a plain x/y/z offset. Only the eye moves; look, lens and roll stay, so the subject stays framed while the foreground
// slides off the face. Lower score is better:
//   face hidden 1200 * worst (headOccluded + headOut), face out of frame 600 more, focus occlusion 250 * worst occluded
//   among focus objects, fully out 1500 each, partly out 40 each, too small 400 per "missing fraction of 1%" of a person or
//   focus object, shrinking a person or focus object 600 per "fraction lost relative to the original framing", moving 30
//   per metre — so a clear face always beats a slightly better prop, losing anyone or a focus object is never "better",
//   then staying in frame, then a sensible size, and a move has to be worth it: at least 5 points better.
export function compareShifts(scene, f, shifts, { focus = null, width = 240 } = {}) {
  const list = (Array.isArray(shifts) && shifts.length ? shifts : defaultShifts()).map(normalizeShift)
  const { ids: focusIds, explicit: focusExplicit } = resolveFocus(scene, focus)
  const keyIds = [...new Set([...Object.keys(scene.people || {}), ...focusIds])]
  const [aw, ah] = sizeOf(scene, width)
  const cam = cameraAt(scene, f), e = eye(cam)
  const flat = (v, fallback) => { const l = Math.hypot(v[0], v[1]); return l > 1e-6 ? [v[0] / l, v[1] / l, 0] : fallback }
  const right = flat(e.r, [1, 0, 0]), fwd = flat(sub(cam.look, cam.at), [0, 1, 0])
  const candidates = list.map((sh, index) => {
    const world = sh.world ? sh.world.slice() : [right[0] * sh.dx + fwd[0] * sh.dy, right[1] * sh.dx + fwd[1] * sh.dy, sh.dz]
    const at = add(cam.at, world)
    const moved = len(world)
    const movedScene = { ...scene, camera: { ...scene.camera, keys: [{ f: 0, at, look: cam.look, lens: cam.lens, roll: cam.roll ?? 0 }] } }
    const a = analyzeFrame(movedScene, f, { width, focus })
    const objs = Object.values(a.objects), persons = objs.filter((o) => o.kind === 'person'), focusObjs = a.focus.map((id) => a.objects[id]).filter(Boolean)
    const face = Math.max(0, ...persons.map((o) => o.headOccluded)), faceOut = Math.max(0, ...persons.map((o) => o.headOut))
    const faceHidden = Math.min(1, face + faceOut), focusOccl = Math.max(0, ...focusObjs.map((o) => o.occluded))
    const uniq = new Map([...persons, ...focusObjs].map((o) => [o.id, o]))
    const fullyOut = [...uniq.values()].filter((o) => o.outOfFrame).length, partlyOut = [...uniq.values()].filter((o) => o.partlyOut).length
    const small = [...uniq.values()].reduce((s, o) => s + Math.max(0, 1 - o.frameShare / 0.01), 0)
    const minFocusShare = focusObjs.length ? Math.min(...focusObjs.map((o) => o.frameShare)) : null
    const move = SHIFT_WEIGHTS.move * moved
    const score = SHIFT_WEIGHTS.faceOcclusion * faceHidden + SHIFT_WEIGHTS.faceOut * faceOut + SHIFT_WEIGHTS.focusOcclusion * focusOccl + SHIFT_WEIGHTS.fullyOut * fullyOut + SHIFT_WEIGHTS.partlyOut * partlyOut + SHIFT_WEIGHTS.smallFocus * small + move
    const objects = {}
    for (const o of objs) objects[o.id] = { occluded: o.occluded, frameShare: o.frameShare, outOfFrame: o.outOfFrame, partlyOut: o.partlyOut, ...(o.kind === 'person' ? { headOccluded: o.headOccluded } : {}) }
    return {
      id: sh.id, label: sh.label, index, moved: round(moved, 3), offset: r3(world), at: r3(at), score: round(score, 2),
      breakdown: { faceOcclusion: round(face, 3), faceOut: round(faceOut, 3), focusOcclusion: round(focusOccl, 3), fullyOut, partlyOut, smallFocus: round(small, 3), shrink: 0, moved: round(moved, 3) },
      faceOccluded: round(face, 3), faceOut: round(faceOut, 3), focusOccluded: round(focusOccl, 3), minFocusShare: minFocusShare === null ? null : round(minFocusShare, 4), fullyOut, partlyOut, shrink: 0,
      warnings: a.warnings, objects,
    }
  })
  // A move must not earn its face clearance by shrinking the people or the focus props out of the picture: compare each
  // candidate's frame share with the original framing (when the caller gave one) and charge for what it loses.
  const base = candidates.find((x) => x.moved < 1e-9) || null
  if (base) for (const c of candidates) {
    let shrink = 0
    for (const id of keyIds) { const was = base.objects[id]?.frameShare || 0, now = c.objects[id]?.frameShare || 0; if (was > 1e-9 && now < was) shrink += 1 - now / was }
    c.shrink = round(shrink, 3); c.breakdown.shrink = round(shrink, 3); c.score = round(c.score + SHIFT_WEIGHTS.shrink * shrink, 2)
  }
  candidates.sort((a, b) => a.score - b.score || a.moved - b.moved || a.index - b.index)
  candidates.forEach((x, i) => { x.rank = i + 1 })
  const original = candidates.find((x) => x.moved < 1e-9) || null
  const best = candidates[0] || null
  return {
    frame: f, width: aw, height: ah, focus: focusIds, focusExplicit, weights: SHIFT_WEIGHTS,
    ranked: candidates, best, original, improved: !!(original && best && original.score - best.score >= 5),
  }
}

// ---------------------------------------------------------------- the two-view contact sheet
export const DUAL_GAP = 4
export const DUAL_BG = [42, 42, 46]
const MARK = [255, 150, 30], INK = [24, 24, 24]

export function dualLayout(scene, count, width = 640) {
  const want = Math.max(DUAL_GAP + 2 * 16, Math.round(width)), panelW = Math.floor((want - DUAL_GAP) / 2)
  const panelH = Math.max(2, Math.round(panelW / sceneAspect(scene) / 2) * 2)
  return { width: panelW * 2 + DUAL_GAP, height: count * panelH + Math.max(0, count - 1) * DUAL_GAP, panelW, panelH, gap: DUAL_GAP }
}

function blit(dst, W, src, x0, y0, w, h) {
  for (let y = 0; y < h; y++) dst.set(src.subarray(y * w * 3, (y + 1) * w * 3), ((y0 + y) * W + x0) * 3)
}

function fillTri(rgb, W, H, a, b, c, color) {
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), maxX = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), maxY = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
  if (Math.abs(area) < 1e-6) return
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const px = x + 0.5, py = y + 0.5
    const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w2 = 1 - w0 - w1
    if (w0 >= 0 && w1 >= 0 && w2 >= 0) { const k = (y * W + x) * 3; rgb[k] = color[0]; rgb[k + 1] = color[1]; rgb[k + 2] = color[2] }
  }
}

// On the top view: the cinema camera as an orange arrowhead aimed where it looks, with a white dot at the lens.
function markCamera(rgb, w, h, tc, aspect, cam) {
  const q = project(tc, aspect, cam.at)
  if (!Number.isFinite(q.u) || !Number.isFinite(q.v)) return
  const size = clamp(Math.min(w, h) * 0.085, 7, 20), pad = size * 2
  const x = clamp(q.u * w, pad, w - pad), y = clamp(q.v * h, pad, h - pad), e = eye(cam)
  let fx = e.w[0], fy = e.w[1], fl = Math.hypot(fx, fy)
  if (fl < 0.1) { fx = e.u[0]; fy = e.u[1]; fl = Math.hypot(fx, fy) || 1 }  // looking straight down: point along the top of its picture
  const ahead = project(tc, aspect, [cam.at[0] + fx / fl * 0.3, cam.at[1] + fy / fl * 0.3, cam.at[2]])
  let dx = (ahead.u - q.u) * w, dy = (ahead.v - q.v) * h, dl = Math.hypot(dx, dy)
  if (dl < 1e-3) { dx = 0; dy = -1; dl = 1 }
  dx /= dl; dy /= dl
  const tip = [x + dx * size * 1.7, y + dy * size * 1.7], base = [x - dx * size * 0.55, y - dy * size * 0.55], px = -dy, py = dx
  const c1 = [base[0] + px * size * 0.8, base[1] + py * size * 0.8], c2 = [base[0] - px * size * 0.8, base[1] - py * size * 0.8]
  const ct = [(tip[0] + c1[0] + c2[0]) / 3, (tip[1] + c1[1] + c2[1]) / 3], grow = (p, k) => [ct[0] + (p[0] - ct[0]) * k, ct[1] + (p[1] - ct[1]) * k]
  fillTri(rgb, w, h, grow(tip, 1.35), grow(c1, 1.35), grow(c2, 1.35), INK)
  fillTri(rgb, w, h, tip, c1, c2, MARK)
  const rr = Math.max(2, size * 0.22)
  for (let yy = Math.max(0, Math.floor(y - rr - 1)); yy <= Math.min(h - 1, Math.ceil(y + rr + 1)); yy++) for (let xx = Math.max(0, Math.floor(x - rr - 1)); xx <= Math.min(w - 1, Math.ceil(x + rr + 1)); xx++) {
    if ((xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2 <= rr * rr) { const k = (yy * w + xx) * 3; rgb[k] = 255; rgb[k + 1] = 255; rgb[k + 2] = 255 }
  }
}

// One row per frame: left the real camera's view, right the bird's-eye topCamera with the camera arrow on it. Four-pixel
// dark grey gutters separate the two views and the rows. Returns the PNG bytes (Buffer), with .width/.height/.frames set.
export function renderDualSheet(scene, frames, { width = 640 } = {}) {
  let fs = Array.isArray(frames) ? [...new Set(frames)].filter((f) => Number.isInteger(f) && f >= 0 && f < scene.frames) : []
  if (!fs.length) fs = defaultFrames(scene)
  const L = dualLayout(scene, fs.length, width), W = L.width, H = L.height, { panelW, panelH, gap } = L
  const aspect = panelW / panelH, rgb = new Uint8Array(W * H * 3)
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = DUAL_BG[0]; rgb[i * 3 + 1] = DUAL_BG[1]; rgb[i * 3 + 2] = DUAL_BG[2] }
  fs.forEach((f, row) => {
    const y = row * (panelH + gap), cam = cameraAt(scene, f), tc = topCamera(scene, f, aspect)
    const left = drawFrame(scene, f, panelW, panelH)
    // The top view is the same model seen through a camera placed at topCamera: swap the keys, keep everything else.
    const right = drawFrame({ ...scene, camera: { ...scene.camera, keys: [{ f: 0, at: tc.at, look: tc.look, lens: tc.lens, roll: 0 }] } }, f, panelW, panelH)
    markCamera(right, panelW, panelH, tc, aspect, cam)
    blit(rgb, W, left, 0, y, panelW, panelH)
    blit(rgb, W, right, panelW + gap, y, panelW, panelH)
  })
  const buf = png(rgb, W, H)
  buf.width = W; buf.height = H; buf.frames = fs
  return buf
}
