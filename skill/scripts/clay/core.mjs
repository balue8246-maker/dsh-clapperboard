// 白模 (clay): one shot as a small stage that can be moved by hand. This file is the only definition of it: the page draws
// and drags with it, Host checks with it, the director's scripts pose and render with it. No imports, no DOM, no fs.
// World: metres; x to the right, y away from the opening camera, z up. Angles in degrees. f counts frames from 0 in the shot.
// Person space for hands and feet: [forward, to her left, up] from the point on the floor under her hips. turn 0 faces -y
// (toward a camera standing at -y); a growing turn goes counter-clockwise seen from above.

export const CLAY_V = 1
const ID = /^[a-z][a-z0-9_-]{0,31}$/
const num = (x) => typeof x === 'number' && Number.isFinite(x)
const vec = (x, n) => Array.isArray(x) && x.length === n && x.every(num)
const rad = (d) => d * Math.PI / 180
const deg = (r) => r * 180 / Math.PI
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k)
const sub = (a, b) => a.map((x, i) => x - b[i])
const mul = (a, k) => a.map((x) => x * k)
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a) => Math.hypot(...a)
const unit = (a) => { const l = len(a) || 1; return mul(a, 1 / l) }
const lerp = (a, b, t) => (Array.isArray(a) ? a.map((x, i) => x + (b[i] - x) * t) : a + (b - a) * t)
const copy = (x) => JSON.parse(JSON.stringify(x))
const Z = [0, 0, 1]

// ---------------------------------------------------------------- tracks
// A key names only what changes: a field left out keeps the value of the key before it.
export function filled(keys, first = {}) {
  let was = { ...first }
  return [...keys].sort((a, b) => a.f - b.f).map((k) => (was = { ...was, ...k }))
}
// Smooth through every key, at rest on the first and the last, never past a key's own value. ease 'line' is constant speed.
function curve(xs, ys, x, line) {
  const n = xs.length
  if (n === 1 || x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let i = 0
  while (x > xs[i + 1]) i++
  const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, slope = (j) => (ys[j + 1] - ys[j]) / (xs[j + 1] - xs[j])
  if (line) return ys[i] + (ys[i + 1] - ys[i]) * t
  const at = (j) => {
    if (j === 0 || j === n - 1) return 0
    const a = slope(j - 1), b = slope(j)
    return a * b <= 0 ? 0 : 2 * a * b / (a + b)
  }
  const m0 = at(i) * h, m1 = at(i + 1) * h, t2 = t * t, t3 = t2 * t
  return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * m1
}
export function sample(keys, f, ease) {
  const xs = keys.map((k) => k.f), out = {}
  for (const name of Object.keys(keys[0])) {
    if (name === 'f') continue
    const v = keys.map((k) => k[name])
    if (num(v[0])) out[name] = curve(xs, v, f, ease === 'line')
    else if (Array.isArray(v[0]) && v.every((x) => Array.isArray(x))) out[name] = v[0].map((_, i) => curve(xs, v.map((x) => x[i]), f, ease === 'line'))
  }
  return out
}
// The two keys around f and how far between them (eased the same way).
function around(keys, f, ease) {
  let i = 0
  while (i < keys.length - 1 && f >= keys[i + 1].f) i++
  const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)]
  return { a, b, t: a === b ? 0 : curve([a.f, b.f], [0, 1], f, ease === 'line') }
}

// ---------------------------------------------------------------- people
const personFirst = (p) => {
  const H = p.height || 1.68
  return { at: [0, 0], turn: 0, lean: 0, side: 0, nod: 0, look: 0, hip: 0.53 * H,
    lh: [0.03, 0.15 * H, 0.52 * H], rh: [0.03, -0.15 * H, 0.52 * H], lf: [0.02, 0.055 * H, 0.03], rf: [0.02, -0.055 * H, 0.03] }
}
export const personKeys = (p) => filled(p.keys, personFirst(p))
export const facing = (turn) => { const t = rad(turn); return { fwd: [Math.sin(t), -Math.cos(t), 0], left: [Math.cos(t), Math.sin(t), 0] } }
const toWorld = (p, l) => { const { fwd, left } = facing(p.turn); return add(add([p.at[0], p.at[1], l[2]], fwd, l[0]), left, l[1]) }
const toLocal = (p, w) => { const { fwd, left } = facing(p.turn), d = [w[0] - p.at[0], w[1] - p.at[1], 0]; return [dot(d, fwd), dot(d, left), w[2]] }

export function personAt(p, f) {
  const keys = personKeys(p), s = sample(keys, f, p.ease), H = p.height || 1.68
  // Steps between two places are made here, from the distance covered: nobody has to pose a walk.
  const { a, b } = around(keys, f, p.ease), way = sub(b.at, a.at), far = len(way)
  if (p.walk !== false && far > 0.25) {
    const gone = len(sub(s.at, a.at)), w = clamp(Math.min(gone, far - gone) / 0.22, 0, 1), dir = mul(way, 1 / far)
    const { fwd, left } = facing(s.turn), d = [dot([...dir, 0], fwd), dot([...dir, 0], left)], ph = gone / (0.78 * H) * Math.PI * 2
    const step = (k, sign) => { const q = Math.sin(ph) * sign * 0.15 * H * w; s[k] = [s[k][0] + d[0] * q, s[k][1] + d[1] * q, s[k][2] + Math.max(0, Math.cos(ph) * sign) * 0.05 * H * w] }
    const swing = (k, sign) => { const q = Math.sin(ph) * sign * 0.07 * H * w; s[k] = [s[k][0] + d[0] * q, s[k][1], s[k][2]] }
    step('lf', 1); step('rf', -1); swing('lh', -1); swing('rh', 1)
  }
  return s
}
// Two bones from a toward b; the joint bends to the pole side. The end stops where the limb stops.
function bend(a, b, l1, l2, pole) {
  let v = sub(b, a), d = len(v)
  const n = d > 1e-6 ? mul(v, 1 / d) : [0, 0, -1]
  d = clamp(d, Math.abs(l1 - l2) + 0.004, l1 + l2 - 0.004)
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
  let s = sub(pole, mul(n, dot(pole, n)))
  s = len(s) > 1e-6 ? unit(s) : unit(cross(n, [0.3, 1, 0.2]))
  return { joint: add(add(a, n, x), s, h), end: add(a, n, d) }
}
export function skeleton(p, s) {
  const H = p.height || 1.68, { fwd, left } = facing(s.turn)
  const spine = unit(add(add(mul(Z, Math.cos(rad(s.lean)) * Math.cos(rad(s.side))), fwd, Math.sin(rad(s.lean))), left, Math.sin(rad(s.side))))
  const hip = [s.at[0], s.at[1], s.hip], neck = add(hip, spine, 0.295 * H), head = add(neck, unit(add(spine, Z, 0.6)), 0.105 * H)
  const chest = add(hip, spine, 0.265 * H), sho = { l: add(chest, left, 0.108 * H), r: add(chest, left, -0.108 * H) }
  const pit = rad(s.nod + s.lean * 0.6), yaw = rad(s.look), flat = add(mul(fwd, Math.cos(yaw)), left, Math.sin(yaw)), face = unit(add(mul(flat, Math.cos(pit)), Z, -Math.sin(pit)))
  const arm = (k, sign) => bend(sho[k], toWorld(s, s[k + 'h']), 0.168 * H, 0.168 * H, add(add(mul(Z, -1), fwd, -0.55), left, sign * 0.55))
  const leg = (k, sign) => { const from = add(hip, left, sign * 0.052 * H); return { from, ...bend(from, toWorld(s, s[k + 'f']), 0.255 * H, 0.25 * H, add(fwd, left, sign * 0.12)) } }
  return { H, fwd, left, spine, hip, chest, neck, head, face, sho, arm: { l: arm('l', 1), r: arm('r', -1) }, leg: { l: leg('l', 1), r: leg('r', -1) } }
}

// ---------------------------------------------------------------- matrices (column-major)
const frame = (x, y, z, o) => [...x, 0, ...y, 0, ...z, 0, ...o, 1]
export function times(a, b) {
  const o = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}
const point = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r])
const turned = (o, turn) => { const c = Math.cos(rad(turn)), s = Math.sin(rad(turn)); return frame([c, s, 0], [-s, c, 0], [0, 0, 1], o) }
const rolled = (rot) => {
  const [a, b, c] = rot.map(rad), X = frame([1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)], [0, 0, 0])
  const Y = frame([Math.cos(b), 0, -Math.sin(b)], [0, 1, 0], [Math.sin(b), 0, Math.cos(b)], [0, 0, 0])
  return times(turned([0, 0, 0], deg(c)), times(Y, X))
}
const scaled = (m, s) => m.map((x, i) => (i < 12 ? x * s[i >> 2] : x))
// A unit rod (radius 1, height 1, along z) laid from a to b.
function rod(a, b, r) {
  const d = sub(b, a), l = Math.max(len(d), 1e-4), z = mul(d, 1 / l), x = unit(cross(Math.abs(z[2]) > 0.9 ? [0, 1, 0] : Z, z)), y = cross(z, x)
  return frame(mul(x, r), mul(y, r), mul(z, l), lerp(a, b, 0.5))
}

// ---------------------------------------------------------------- the stage at one frame, as solids
// Solid: { of, part, mesh: 'box' | 'ball' | 'rod', taper, m, tone }. Unit box: side 1; ball: radius 1; rod: radius 1 below and
// taper above, height 1. Everything that draws or picks starts from this list.
function shapeOf(p, base) {
  const own = p.rot ? rolled(p.rot) : turned([0, 0, 0], p.turn || 0), at = p.at || [0, 0, 0], m = times(base, frame(own.slice(0, 3), own.slice(4, 7), own.slice(8, 11), at))
  if (p.shape === 'box') return { mesh: 'box', m: scaled(m, p.size) }
  if (p.shape === 'ball') return { mesh: 'ball', m: scaled(m, p.size ? mul(p.size, 0.5) : [p.r, p.r, p.r]) }
  return { mesh: 'rod', taper: (p.r2 ?? p.r) / (p.r || 1e-3), m: scaled(m, [p.r || 1e-3, p.r || 1e-3, p.h]) }
}
const SAME = turned([0, 0, 0], 0)
export function thingAt(scene, id, f, people = null) {
  const t = scene.things[id], keys = filled(t.keys, { at: [0, 0, 0], turn: 0 })
  // A key in a hand follows that hand exactly; between a hand and a place, or two hands, the thing travels.
  const where = (k) => {
    if (!k.in) return { at: k.at, turn: k.turn }
    const [who, hand] = k.in.split('.'), p = scene.people[who], s = people?.[who]?.s || personAt(p, f), sk = people?.[who]?.k || skeleton(p, s), { fwd, left } = facing(s.turn), o = k.off || [0.05, 0, 0]
    return { at: add(add(add(sk.arm[hand[0]].end, fwd, o[0]), left, o[1]), Z, o[2]), turn: k.turn + s.turn }
  }
  const raw = [...t.keys].sort((a, b) => a.f - b.f), named = keys.map((k, i) => ({ ...k, in: raw[i].in || (raw[i].at ? null : k.in) }))
  if (named.every((k) => !k.in)) return sample(keys.map(({ f: g, at, turn }) => ({ f: g, at, turn })), f, t.ease)
  const { a, b, t: u } = around(named, f, t.ease), p = where(a), q = where(b)
  return { at: lerp(p.at, q.at, u), turn: p.turn + (q.turn - p.turn) * u, held: u < 0.5 ? a.in : b.in }
}
export function solids(scene, f) {
  const out = [], people = {}
  for (const [i, p] of (scene.room || []).entries()) out.push({ of: null, part: i, tone: p.tone ?? 0.62, ...shapeOf(p, SAME) })
  for (const [id, p] of Object.entries(scene.people || {})) {
    const s = personAt(p, f), k = skeleton(p, s), H = k.H, tone = p.tone ?? 0.8, dark = tone * 0.62, put = (part, mesh, m, extra) => out.push({ of: id, part, mesh, m, tone, ...extra })
    people[id] = { s, k }
    const ball = (part, at, r, extra) => put(part, 'ball', frame([r, 0, 0], [0, r, 0], [0, 0, r], at), extra)
    const bone = (part, a, b, r, r2 = r, extra) => put(part, 'rod', rod(a, b, r), { taper: r2 / r, ...extra })
    // Wide across, thin front to back: from the side she must not look like a barrel.
    const across = k.left, front = unit(cross(across, k.spine)), oval = (part, at, a, b, c, extra) => put(part, 'ball', frame(mul(across, a * H), mul(front, b * H), mul(k.spine, c * H), at), extra)
    // Trunk and hips are each one piece, closed by a rounded end: from behind a pile of balls reads as a doll, not as clothes.
    const slab = (part, a, b, w, d, taper, extra) => { const up = sub(b, a); put(part, 'rod', frame(mul(across, w * H), mul(front, d * H), up, lerp(a, b, 0.5)), { taper, ...extra }) }
    const waist = add(k.hip, k.spine, 0.105 * H), yoke = add(k.hip, k.spine, 0.245 * H), seat = add(k.hip, k.spine, -0.015 * H)
    slab('body', waist, yoke, 0.081, 0.056, 1.34); oval('body', yoke, 0.1085, 0.075, 0.037)
    slab('body', seat, waist, 0.093, 0.064, 0.85); oval('body', seat, 0.093, 0.064, 0.05)
    bone('neck', add(k.neck, k.spine, -0.03 * H), k.head, 0.031 * H, 0.027 * H)
    // The head is longer than wide, a nose says where she looks, hair says which side is the back.
    const x = k.face, y = unit(cross(Z, x)), z = cross(x, y), r = 0.066 * H
    put('head', 'ball', frame(mul(x, r), mul(y, r * 0.88), mul(z, r * 1.12), k.head)); put('head', 'ball', frame(mul(x, r * 0.98), mul(y, r * 0.99), mul(z, r * 1.0), add(add(k.head, x, -0.012 * H), z, 0.016 * H)), { tone: dark })
    ball('head', add(k.head, x, r), 0.0105 * H)
    for (const c of ['l', 'r']) {
      const a = k.arm[c], g = k.leg[c], toe = add(add(g.end, k.fwd, 0.095 * H), Z, -0.012 * H)
      ball(c + 'h', k.sho[c], 0.034 * H); bone(c + 'h', k.sho[c], a.joint, 0.034 * H, 0.026 * H); ball(c + 'h', a.joint, 0.0265 * H); bone(c + 'h', a.joint, a.end, 0.026 * H, 0.017 * H)
      const w = unit(sub(a.end, a.joint)), hx = unit(cross(Math.abs(w[2]) > 0.95 ? k.fwd : Z, w)), hy = cross(w, hx)
      put(c + 'h', 'ball', frame(mul(hx, 0.022 * H), mul(hy, 0.017 * H), mul(w, 0.04 * H), add(a.end, w, 0.026 * H)))
      ball(c + 'f', g.from, 0.05 * H, { tone: dark }); bone(c + 'f', g.from, g.joint, 0.05 * H, 0.036 * H, { tone: dark }); ball(c + 'f', g.joint, 0.037 * H, { tone: dark }); bone(c + 'f', g.joint, g.end, 0.035 * H, 0.025 * H, { tone: dark }); bone(c + 'f', g.end, toe, 0.027 * H, 0.022 * H, { tone: dark }); ball(c + 'f', toe, 0.023 * H, { tone: dark })
    }
    if (p.wear === 'skirt' || p.wear === 'coat') {
      const low = [s.at[0], s.at[1], Math.max(0.12, s.hip - (p.wear === 'coat' ? 0.27 : 0.2) * H)]
      if (s.hip > 0.45 * H) slab('body', low, add(k.hip, k.spine, 0.125 * H), 0.134, 0.096, 0.575)
    }
  }
  for (const id of Object.keys(scene.things || {})) {
    const t = scene.things[id], w = thingAt(scene, id, f, people), base = turned(w.at, w.turn)
    for (const [i, p] of t.parts.entries()) out.push({ of: id, part: i, tone: p.tone ?? t.tone ?? 0.8, ...shapeOf(p, base) })
  }
  return out
}

// ---------------------------------------------------------------- camera
export const cameraKeys = (scene) => filled(scene.camera.keys, { at: [0, -4, 1.5], look: [0, 0, 1], lens: 35, roll: 0 })
export const cameraAt = (scene, f) => sample(cameraKeys(scene), f, scene.camera.ease)
export function eye(c) {
  const w = unit(sub(c.look, c.at)), r0 = unit(Math.abs(w[2]) > 0.999 ? [1, 0, 0] : cross(w, Z)), u0 = cross(r0, w), a = rad(c.roll || 0)
  return { o: c.at, w, r: add(mul(r0, Math.cos(a)), u0, Math.sin(a)), u: add(mul(r0, -Math.sin(a)), u0, Math.cos(a)), k: (c.lens || 35) / 18 }
}
// World -> picture: u, v in 0..1 from the top left corner, z metres in front of the camera.
export function project(c, aspect, p) {
  const e = eye(c), d = sub(p, e.o), z = dot(d, e.w)
  return { u: 0.5 + e.k * dot(d, e.r) / z / 2, v: 0.5 - e.k * aspect * dot(d, e.u) / z / 2, z }
}
export function rayAt(c, aspect, u, v) {
  const e = eye(c)
  return { o: e.o, d: unit(add(add(e.w, e.r, (u * 2 - 1) / e.k), e.u, (1 - v * 2) / e.k / aspect)) }
}
export function viewProj(c, aspect, near = 0.04, far = 120) {
  const e = eye(c), V = [e.r[0], e.u[0], -e.w[0], 0, e.r[1], e.u[1], -e.w[1], 0, e.r[2], e.u[2], -e.w[2], 0, -dot(e.r, e.o), -dot(e.u, e.o), dot(e.w, e.o), 1]
  return times([e.k, 0, 0, 0, 0, e.k * aspect, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0], V)
}

// ---------------------------------------------------------------- picking
function hit(s, ray) {
  const m = s.m, col = [0, 4, 8].map((i) => m.slice(i, i + 3)), L = col.map((x) => dot(x, x) || 1e-12), rel = sub(ray.o, m.slice(12, 15))
  const o = col.map((x, i) => dot(rel, x) / L[i]), d = col.map((x, i) => dot(ray.d, x) / L[i])
  if (s.mesh === 'ball') {
    const a = dot(d, d), b = dot(o, d), c = dot(o, o) - 1, q = b * b - a * c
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
// What can be taken hold of, with its place in the world: hands, feet, head and the turning point in front of the feet.
export function handles(scene, f) {
  const out = []
  for (const [id, p] of Object.entries(scene.people || {})) {
    const s = personAt(p, f), k = skeleton(p, s), H = k.H
    out.push({ path: id + '.head', at: k.head }, { path: id + '.lh', at: k.arm.l.end }, { path: id + '.rh', at: k.arm.r.end }, { path: id + '.lf', at: k.leg.l.end }, { path: id + '.rf', at: k.leg.r.end },
      { path: id + '.turn', at: add([s.at[0], s.at[1], 0.015], k.fwd, 0.34 * H) })
  }
  return out
}
// What the camera sees: a wall, ceiling or floor that stands between it and what it looks at is left out, so going round the
// stage never ends behind a wall. Nine rays decide; anything smaller than a wall always stays.
export function seen(scene, f, aspect = 16 / 9, all = solids(scene, f)) {
  const c = cameraAt(scene, f), far = len(sub(c.look, c.at)) * 0.8, rays = [0.2, 0.5, 0.8].flatMap((u) => [0.2, 0.5, 0.8].map((v) => rayAt(c, aspect, u, v)))
  return all.filter((s) => {
    if (s.of || s.mesh !== 'box') return true
    const side = [0, 4, 8].map((i) => len(s.m.slice(i, i + 3))).sort((a, b) => b - a)
    return side[1] < 1.2 || rays.filter((r) => hit(s, r) < far).length < 5
  })
}
// The handles he can see: one behind a table or a lamp is not offered, or he would pull her foot by the table top.
// `keep` is the one he moved last: the hand he has just put behind a bottle stays in reach, so he can correct it.
export function inSight(scene, f, aspect, keep = null) {
  const o = cameraAt(scene, f).at, all = seen(scene, f, aspect)
  return handles(scene, f).filter((h) => {
    if (h.path === keep) return true
    const d = sub(h.at, o), l = len(d), ray = { o, d: mul(d, 1 / l) }, who = h.path.split('.')[0]
    return !all.some((s) => s.of !== who && hit(s, ray) < l - 0.03)
  })
}
// The thing or person under a point of the picture; null is empty space (the camera).
export function pick(scene, f, aspect, u, v) {
  const ray = rayAt(cameraAt(scene, f), aspect, u, v)
  let best = null, t = Infinity
  for (const s of seen(scene, f, aspect)) { const d = hit(s, ray); if (d < t) { t = d; best = s } }
  return best && best.of ? { path: best.of, at: add(ray.o, ray.d, t) } : null
}
// Where the line between white model and film first stands: the middle, or the nearest place beside it where it stands on
// nobody. To the right first, so that the people are on the side he can take hold of.
export function clearOf(scene, f, aspect) {
  const on = (u) => { for (let v = 0.02; v < 1; v += 0.03) for (const d of [-0.022, 0, 0.022]) if (scene.people?.[pick(scene, f, aspect, u + d, v)?.path]) return true; return false }
  return [0.5, 0.56, 0.62, 0.68, 0.74, 0.8, 0.44, 0.38, 0.32, 0.26, 0.86].find((u) => !on(u)) ?? 0.5
}

// ---------------------------------------------------------------- editing: where he stops is what he changes
const track = (scene, name) => (name === 'camera' ? scene.camera : scene.people?.[name] || scene.things?.[name])
export const nearKey = (scene, f, keys) => { const span = Math.max(3, Math.round(scene.frames * 0.06)); return keys.reduce((b, k) => (Math.abs(k.f - f) <= span && (!b || Math.abs(k.f - f) < Math.abs(b.f - f)) ? k : b), null) }
// Every moment of the shot that has a pose, as the dots under the picture: the first, the last, and those between.
export function moments(scene) {
  const span = Math.max(3, Math.round(scene.frames * 0.06)), last = scene.frames - 1, all = new Set([0, last])
  for (const t of [scene.camera, ...Object.values(scene.people || {}), ...Object.values(scene.things || {})]) for (const k of t.keys) if (k.f > span && k.f < last - span) all.add(k.f)
  return [...all].sort((a, b) => a - b).reduce((o, f) => (o.length && f - o.at(-1) < span && f !== last ? o : [...o, f]), [])
}
// Change one track at f. Something posed once is changed for the whole shot; something that moves is changed at this moment:
// the key near f, or a new one there, which starts from the pose it already had. What it was doing around then comes along:
// where she stands is one place for as long as she stands there (moving only the last key would have her skid across the
// floor in its last frames), and a hand or a head gets the time a hand needs. What he set himself at another moment holds.
const REST = { at: 0.35, turn: 25 }, REACH = 0.7
function carry(scene, name, t, k, full, patch) {
  const i = t.keys.indexOf(k), span = Math.max(3, Math.round(scene.frames * 0.06)), person = !!scene.people?.[name]
  for (const n of Object.keys(patch)) {
    const from = full[i][n], to = patch[n], vec = Array.isArray(to)
    if (from === undefined || from === null || vec !== Array.isArray(from)) continue
    const path = name + (n === 'at' ? '' : n === 'look' || n === 'lean' ? '.head' : '.' + n), his = (scene.his || []).filter((x) => x.path === path).map((x) => x.f)
    const kept = (j) => his.some((f) => Math.abs(f - t.keys[j].f) <= span && Math.abs(f - k.f) > span), gap = (a, b) => (vec ? len(sub(a, b)) : Math.abs(a - b))
    for (const step of [-1, 1]) {
      const run = []
      let stop = null
      for (let j = i + step; j >= 0 && j < t.keys.length; j += step) {
        const near = full[j - step], secs = Math.abs(t.keys[j].f - t.keys[j - step].f) / scene.fps
        if (full[j][n] === undefined || t.keys[j].in) break
        if (kept(j)) { stop = t.keys[j].f; break }
        if (REST[n] ? gap(full[j][n], near[n]) / Math.max(secs, 1e-3) > REST[n] : !person || Math.abs(t.keys[j].f - k.f) >= REACH * scene.fps) break
        run.push(j)
      }
      for (const j of run) {
        const d = Math.abs(t.keys[j].f - k.f), w = stop !== null ? 1 - d / Math.abs(stop - k.f) : REST[n] ? 1 : 1 - d / (REACH * scene.fps)
        t.keys[j][n] = vec ? full[j][n].map((x, q) => x + (to[q] - from[q]) * w) : full[j][n] + (to - from) * w
      }
      // The first one past the run that leaned on a value keeps the value it had.
      const past = step > 0 && t.keys[i + run.length + 1]
      if (past && past[n] === undefined && full[i + run.length + 1][n] !== undefined && !(n === 'at' && past.in)) past[n] = full[i + run.length + 1][n]
    }
  }
}
export function change(scene, name, f, patch) {
  const next = copy(scene), t = track(next, name)
  t.keys.sort((a, b) => a.f - b.f)
  let k = t.keys.length === 1 ? t.keys[0] : nearKey(scene, f, t.keys)
  const edge = scene.frames - 1
  if (!k) {
    const now = name === 'camera' ? cameraAt(scene, f) : scene.people?.[name] ? sample(personKeys(t), f, t.ease) : (({ at, turn }) => ({ at, turn }))(thingAt(scene, name, f))
    k = { f: clamp(Math.round(f), 0, edge), ...now }
    t.keys.push(k); t.keys.sort((a, b) => a.f - b.f)
  }
  const full = filled(t.keys, name === 'camera' ? { at: [0, -4, 1.5], look: [0, 0, 1], lens: 35, roll: 0 } : scene.people?.[name] ? personFirst(t) : { at: [0, 0, 0], turn: 0 })
  // The camera is meant to travel: only the keys after this one that leaned on its values keep them.
  if (name === 'camera') { const i = t.keys.indexOf(k), after = t.keys[i + 1]; if (after) for (const n of Object.keys(patch)) if (after[n] === undefined && full[i + 1][n] !== undefined) after[n] = full[i + 1][n] }
  else if (!k.in) carry(scene, name, t, k, full, patch)
  if (patch.at && k.in) { delete k.in; delete k.off }
  Object.assign(k, patch)
  return { scene: next, f: k.f }
}
// A track posed once gets a second pose, so that it can move: the end stays as it is, the beginning is his to change.
export function split(scene, name, f) {
  const t = track(scene, name)
  if (t.keys.length > 1) return scene
  const next = copy(scene), n = track(next, name), other = f < scene.frames / 2 ? scene.frames - 1 : 0
  n.keys = [{ ...n.keys[0], f: 0 }, { ...n.keys[0], f: other || scene.frames - 1 }]
  return next
}
const plane = (ray, n, p) => { const k = dot(ray.d, n), t = Math.abs(k) < 1e-6 ? -1 : dot(sub(p, ray.o), n) / k; return t > 0 && t < 60 ? add(ray.o, ray.d, t) : null }
// The top of whatever stands under a point: a thing dragged off the table goes to the floor, onto a shelf it stays on it.
export function ground(scene, f, id, x, y, from, all = solids(scene, f)) {
  const ray = { o: [x, y, from], d: [0, 0, -1] }
  let z = 0
  for (const s of all) if (s.of !== id && !(s.of && scene.people?.[s.of])) { const t = hit(s, ray); if (t < Infinity) z = Math.max(z, from - t) }
  return z
}
// Where the foot of what he holds comes to stand. It is the foot that moves with his hand, over the floor or table it stands
// on: a point high up is level with the camera, where a hair's breadth on the screen would be metres into the distance.
function footing(h, u, v) {
  const { cam: c, aspect, base } = h, b = project(c, aspect, base), du = u - h.u, dv = v - h.v, far = len(sub(base, c.at))
  if (b.z < 0.1) { const g = plane(rayAt(c, aspect, u, v), Z, h.point); return g && add(g, h.off) }
  const to = { u: b.u + du, v: b.v + dv }, g = plane(rayAt(c, aspect, to.u, to.v), Z, base), d = g ? len(sub(g, c.at)) : Infinity
  // Towards the horizon it only goes sideways.
  return g && d < far * 2.5 && d > far * 0.3 ? g : add(base, unit([eye(c).r[0], eye(c).r[1], 0]), du * 2 * b.z / eye(c).k)
}
// The place nearest to `to` that is still all right, starting from one that is: along an edge it slides instead of sticking.
function nearest(from, to, ok) {
  let at = [from[0], from[1]], lo = 0, hi = 1
  const off = (p) => Math.hypot(p[0] - to[0], p[1] - to[1]), go = (m) => [from[0] + (to[0] - from[0]) * m, from[1] + (to[1] - from[1]) * m]
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (ok(go(m))) lo = m; else hi = m }
  at = go(lo)
  for (let step = 0.32, n = 0; step > 0.004 && n < 60; n++) {
    let best = null
    for (let a = 0; a < 16; a++) { const p = [at[0] + step * Math.cos(a * Math.PI / 8), at[1] + step * Math.sin(a * Math.PI / 8)]; if (off(p) < off(best || at) - 1e-4 && ok(p)) best = p }
    if (best) at = best; else step /= 2
  }
  return at
}
const around5 = (r) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]
// Something as big as a table, a wall or a tree where a person would stand.
const bulky = (scene, f) => solids(scene, f).filter((s) => !(s.of && scene.people?.[s.of]) && Math.max(len(s.m.slice(0, 3)), len(s.m.slice(4, 7))) * (s.mesh === 'box' ? 1 : 2) >= 0.35)
const inWay = (all, x, y) => all.some((s) => hit(s, { o: [x, y, 1.2], d: [0, 0, -1] }) <= 0.6)
// Nothing of it can be seen any more: behind something, or out of the picture.
function unseen(scene, f, aspect, id) {
  const c = cameraAt(scene, f), all = seen(scene, f, aspect), points = scene.people?.[id] ? handles(scene, f).filter((x) => x.path.startsWith(id + '.') && !x.path.endsWith('.turn')).map((x) => x.at) : all.filter((s) => s.of === id).map((s) => s.m.slice(12, 15))
  return points.length > 0 && points.every((p) => {
    const q = project(c, aspect, p), d = sub(p, c.at), l = len(d), ray = { o: c.at, d: mul(d, 1 / l) }
    return q.z < 0.05 || q.u < 0 || q.u > 1 || q.v < 0 || q.v > 1 || all.some((s) => s.of !== id && hit(s, ray) < l - 0.03)
  })
}
// He never loses what he holds: where it would vanish it stays at the last place he could see it.
const keep = (h, id, next) => { if (unseen(next.scene, h.f, h.aspect, id)) return h.last || null; h.last = next; return next }
export function grab(scene, f, aspect, path, u, v, at = null) {
  const c = cameraAt(scene, f), ray = rayAt(c, aspect, u, v), [who, part] = path.split('.'), h = { path, f, aspect, u, v, scene, cam: c }
  if (part && part !== 'turn') { const p = handles(scene, f).find((x) => x.path === path).at; h.point = p; h.normal = eye(c).w; h.off = sub(p, plane(ray, h.normal, p) || p) }
  else if (path !== 'camera') { const t = scene.people?.[who] ? [...personAt(scene.people[who], f).at, 0] : thingAt(scene, who, f).at, z = at ? at[2] : t[2], g = plane(ray, Z, [0, 0, z]); h.point = [0, 0, z]; h.base = t; h.off = g ? sub(t, g) : [0, 0, 0] }
  return h
}
// Moves what is held to where the hand is now. Always from the scene at the moment of taking hold, so nothing adds up.
export function pull(h, u, v) {
  const { scene, f, aspect, cam: c } = h, ray = rayAt(c, aspect, u, v), [who, part] = h.path.split('.'), dx = u - h.u, dy = v - h.v
  if (h.path === 'camera') return change(scene, 'camera', f, { at: orbit(c, -dx * 200, dy * 110) })
  const p = scene.people?.[who]
  if (p && !part) {
    let q = footing(h, u, v)
    if (!q) return null
    // She does not stand inside the table: she stops at its edge, and comes out on the other side when his hand does.
    // (With as much room as she had before he took her: she may be leaning on it already.)
    const big = bulky(scene, f), free = (r) => (x) => !around5(r).some(([a, b]) => inWay(big, x[0] + a, x[1] + b)), room = [0.16, 0.08, 0.01].find((r) => free(r)(h.base))
    if (room && !free(room)(q)) q = nearest(h.base, q, free(room))
    return keep(h, who, change(scene, who, f, { at: [q[0], q[1]] }))
  }
  if (part === 'turn') { const g = plane(ray, Z, [0, 0, 0]), s = personAt(p, f); if (!g) return null; let a = deg(Math.atan2(g[0] - s.at[0], -(g[1] - s.at[1]))); a += Math.round((s.turn - a) / 360) * 360; return change(scene, who, f, { turn: a }) }
  if (part === 'head') { const s = sample(personKeys(p), f, p.ease), side = Math.sign(dot(eye(c).r, facing(s.turn).left)) || 1; return change(scene, who, f, { look: clamp(s.look + dx * 260 * side, -85, 85), lean: clamp(s.lean + dy * 150, -20, 75) }) }
  if (part) {
    const g = plane(ray, h.normal, h.point)
    if (!g) return null
    const q = add(g, h.off), s = sample(personKeys(p), f, p.ease), patch = {}
    q[2] = Math.max(q[2], 0.03)
    // Out of reach: she leans in for it before the arm gives up.
    if (part[1] === 'h') { const reach = 0.33 * (p.height || 1.68), far = (lean) => len(sub(q, skeleton(p, { ...s, lean }).sho[part[0]])); let best = s.lean; if (far(best) > reach) for (let l = s.lean; l <= 60; l += 2) { if (far(l) < far(best) - 1e-3) best = l; if (far(best) <= reach) break } if (best !== s.lean) patch.lean = best }
    return change(scene, who, f, { ...patch, [part]: toLocal(s, q) })
  }
  let q = footing(h, u, v)
  if (!q) return null
  const all = solids(scene, f), top = (x) => ground(scene, f, who, x[0], x[1], h.base[2] + 0.45, all), put = (x, z) => keep(h, who, change(scene, who, f, { at: [x[0], x[1], z] }))
  if (scene.things[who].hang) return put(q, h.base[2])
  // On a table it slides as far as the edge and waits there. Pulled well past the edge it goes down to the floor he points at.
  const on = (x) => top(x) > h.base[2] - 0.02
  if (!on(q) && on(h.base)) {
    const edge = nearest(h.base, q, (x) => around5(0.07).every(([a, b]) => on([x[0] + a, x[1] + b])) || Math.hypot(x[0] - h.base[0], x[1] - h.base[1]) < 0.02)
    const b = project(c, aspect, h.base), e1 = project(c, aspect, [...edge, h.base[2]]), to = { u: b.u + dx, v: b.v + dy }
    if (Math.hypot(to.u - e1.u, (to.v - e1.v) / aspect) < 0.12) return put(edge, h.base[2])
    const down = rayAt(c, aspect, to.u, to.v), t = Math.min(...seen(scene, f, aspect).filter((s) => s.of !== who && !(s.of && scene.people?.[s.of])).map((s) => hit(s, down))), p1 = t < 60 ? add(down.o, down.d, t) : null
    if (!p1 || Math.abs(ground(scene, f, who, p1[0], p1[1], p1[2] + 0.05, all) - p1[2]) > 0.03) return put(edge, h.base[2])
    return put(p1, p1[2])
  }
  return put(q, top(q))
}
export function orbit(c, right, up) {
  const d = sub(c.at, c.look), r = len(d), th = Math.atan2(d[1], d[0]) + rad(right), ph = clamp(Math.asin(clamp(d[2] / r, -1, 1)) + rad(up), rad(-12), rad(86))
  return [c.look[0] + r * Math.cos(ph) * Math.cos(th), c.look[1] + r * Math.cos(ph) * Math.sin(th), Math.max(0.08, c.look[2] + r * Math.sin(ph))]
}
export const nearer = (scene, f, k) => { const c = cameraAt(scene, f), d = sub(c.at, c.look); return change(scene, 'camera', f, { at: add(c.look, unit(d), clamp(len(d) * k, 0.25, 40)) }) }
export function slide(scene, f, aspect, dx, dy) {
  const c = cameraAt(scene, f), e = eye(c), z = len(sub(c.at, c.look)), m = add(mul(e.r, -dx * 2 * z / e.k), e.u, dy * 2 * z / e.k / aspect)
  return change(scene, 'camera', f, { at: add(c.at, m), look: add(c.look, m) })
}

// ---------------------------------------------------------------- what he changed by hand
const FIELDS = { '': ['at'], turn: ['turn'], head: ['look', 'lean'], lh: ['lh'], rh: ['rh'], lf: ['lf'], rf: ['rf'], camera: ['at', 'look', 'lens'] }
const valueOf = (scene, path, f) => {
  const [who, part = ''] = path.split('.')
  if (who === 'camera') { const c = cameraAt(scene, f); return { at: c.at, look: c.look, lens: c.lens } }
  if (scene.people?.[who]) { const s = sample(personKeys(scene.people[who]), f, scene.people[who].ease); return Object.fromEntries(FIELDS[part].map((k) => [k, s[k]])) }
  if (scene.things?.[who]) return part === 'turn' ? { turn: thingAt(scene, who, f).turn } : { at: thingAt(scene, who, f).at }
  return null
}
// (+ 0: a hair under the floor rounds to minus zero, which is not the 0 that comes back from a file.)
const round = (x) => (Array.isArray(x) ? x.map(round) : +x.toFixed(4) + 0)
// Remember a finished drag in the scene itself: his. A later drag of the same thing at the same moment takes its place.
export function remember(scene, path, f) {
  const next = copy(scene), v = valueOf(next, path, f), span = Math.max(3, Math.round(scene.frames * 0.06)), once = track(scene, path.split('.')[0]).keys.length === 1
  next.his = [...(next.his || []).filter((x) => x.path !== path || !(once || Math.abs(x.f - f) <= span)), { path, f, v }]
  // An earlier one can be moved along by this drag (she leaned for her cup): what counts is how it stands now.
  next.his = next.his.map((x) => ({ ...x, v: Object.fromEntries(Object.entries(valueOf(next, x.path, x.f) || x.v).map(([k, y]) => [k, round(y)])) }))
  return next
}
// How wide the picture is, in metres, at a thing's distance: near a perfume bottle three centimetres is a long way.
const across = (scene, f, p) => { const e = eye(cameraAt(scene, f)); return 2 * Math.max(0.05, Math.abs(dot(sub(p, e.o), e.w))) / e.k }
// Everything he set by hand that a new version of the scene no longer has. Empty means all of it is still there.
export function lost(his, scene) {
  const near = (k, a, b, slack) => (k === 'turn' || k === 'look' && num(a) || k === 'lean' ? Math.abs(((a - b) % 360 + 540) % 360 - 180) <= 5 : k === 'lens' ? Math.abs(a - b) <= 2 : len(sub(a, b)) <= slack)
  return (his || []).filter((x) => {
    const f = Math.min(x.f, scene.frames - 1), v = valueOf(scene, x.path, f), who = x.path.split('.')[0]
    if (!v) return true
    const at = who === 'camera' ? v.look : scene.people?.[who] ? [...personAt(scene.people[who], f).at, 1] : thingAt(scene, who, f).at, slack = Math.min(0.06, 0.02 * across(scene, f, at))
    return Object.entries(x.v).some(([k, a]) => v[k] === undefined || !near(k, a, v[k], slack))
  })
}
const PART = { head: '头', turn: '身子', lh: '左手', rh: '右手', lf: '左脚', rf: '右脚' }
// What is under his hand, in his words: 她, 她的左手.
export const called = (scene, path) => { const [who, part] = path.split('.'); return nameOf(scene, who) + (part ? '的' + PART[part] : '') }
export const nameOf = (scene, who) => (who === 'camera' ? '镜头' : track(scene, who)?.name || who)
// Does a change made at f hold from the first frame to the last? Someone who stands still is moved for the whole shot, wherever
// the film stood when he dragged her, and the words have to say so.
const throughout = (was, now, path, f) => {
  const by = (g) => { const a = valueOf(was, path, g), b = valueOf(now, path, g); return Object.keys(b).flatMap((k) => sub([b[k]].flat(), [a[k]].flat())) }
  const d = by(f), size = dot(d, d)
  return size > 0 && [0, now.frames - 1].every((g) => dot(by(g), d) >= 0.6 * size)
}
// His changes in plain words, as seen in the picture: 「她」往左挪了一些；镜头往右绕、近了一点。
export function say(was, now) {
  const seen = new Map(), out = new Map()
  for (const x of now.his || []) if (!(was.his || []).some((y) => JSON.stringify(y) === JSON.stringify(x))) seen.set(x.path + '@' + x.f, x)
  for (const { path, f } of seen.values()) {
    const [who, part] = path.split('.'), a = valueOf(was, path, f), b = valueOf(now, path, f), name = nameOf(now, who), end = f === 0 ? '开头' : f >= now.frames - 1 ? '结尾' : '', only = [...seen.values()].filter((x) => x.path === path).length === 1, when = track(now, who).keys.length > 1 ? (only && a && b && throughout(was, now, path, f) ? '从头到尾' : end) || `第 ${(f / now.fps).toFixed(1)} 秒` : ''
    if (!a || !b) continue
    const c = cameraAt(was, f), e = eye(c), how = []
    const much = (x, small, big) => (x > big ? '很多' : x > small ? '一些' : '一点')
    if (who === 'camera') {
      const p = sub(a.at, a.look), q = sub(b.at, b.look), turn = ((deg(Math.atan2(q[1], q[0]) - Math.atan2(p[1], p[0])) % 360) + 540) % 360 - 180, rise = deg(Math.asin(q[2] / len(q)) - Math.asin(p[2] / len(p))), near = len(q) / len(p)
      if (Math.abs(turn) > 2) how.push((turn > 0 ? '往右绕' : '往左绕') + much(Math.abs(turn), 12, 45))
      if (Math.abs(rise) > 2) how.push((rise > 0 ? '抬高' : '放低') + much(Math.abs(rise), 8, 25))
      if (near < 0.97 || near > 1.03) how.push((near < 1 ? '推近' : '拉远') + much(Math.abs(near - 1), 0.12, 0.4))
      const s = len(sub(a.look, b.look)) / across(was, f, a.look)
      if (s > 0.02) how.push('平移了' + much(s, 0.08, 0.3))
    } else if (part === 'turn') { const t = ((b.turn - a.turn) % 360 + 540) % 360 - 180; if (Math.abs(t) > 2) how.push('转了' + much(Math.abs(t), 15, 60)) }
    else if (part === 'head') { if (Math.abs(b.look - a.look) > 2) how.push('转了' + much(Math.abs(b.look - a.look), 12, 40)); if (Math.abs(b.lean - a.lean) > 2) how.push(b.lean > a.lean ? '弯下去' + much(b.lean - a.lean, 10, 30) : '直起来' + much(a.lean - b.lean, 10, 30)) }
    else {
      const k = part || 'at', full = (v) => (v.length === 2 ? [...v, 0] : v), P = now.people?.[who], w = (scene, v) => (part ? toWorld(sample(personKeys(scene.people[who]), f, P.ease), v[k]) : full(v.at)), d = sub(w(was, a), w(now, b)).map((x) => -x), x = dot(d, e.r), depth = unit([e.w[0], e.w[1], 1e-6]), y = dot(d, depth), W = across(was, f, part ? toWorld(sample(personKeys(was.people[who]), f, P.ease), a[k]) : full(a.at)), least = Math.min(0.03, 0.012 * W)
      if (Math.abs(x) > least) how.push((x > 0 ? '往右' : '往左') + '挪了' + much(Math.abs(x) / W, 0.05, 0.2))
      if (Math.abs(y) > least * 1.6 && Math.abs(y) > Math.abs(x) * 0.4) how.push((y > 0 ? '往里' : '往外') + '挪了' + much(Math.abs(y) / W, 0.08, 0.3))
      if (Math.abs(d[2]) > least) how.push((d[2] > 0 ? '抬高' : '放低') + much(Math.abs(d[2]) / W, 0.05, 0.2))
    }
    // One sentence a moment: 结尾，她往左挪了一些，镜头往右绕一些.
    if (how.length) out.set(when, [...(out.get(when) || []), name + (part ? '的' + PART[part] : '') + how.join('、')])
  }
  return [...out].map(([when, all]) => (when ? when + '，' : '') + all.join('，'))
}

// How a hand, a foot or a head he set by hand stands, in words for a video model: it reads 「抬到脸那么高」 better than it reads a
// grey figure. Told as it stands, not as it was changed: the model never saw how it was. Empty when there is nothing worth a word.
export function stands(scene, path, f) {
  const [who, part] = path.split('.'), p = scene.people?.[who]
  if (!p || !part || part === 'turn') return ''
  const s = personAt(p, f), k = skeleton(p, s), H = k.H, name = nameOf(scene, who) + '的'
  if (part === 'head') {
    const how = [s.lean > 45 ? '上身深深弯下去' : s.lean > 18 ? '上身往前弯' : '', s.nod > 15 ? '低着头' : s.nod < -15 ? '仰着头' : '', Math.abs(s.look) > 15 ? `脸转向自己的${s.look > 0 ? '左' : '右'}边` : ''].filter(Boolean)
    return how.length ? nameOf(scene, who) + how.join('，') : ''
  }
  const limb = (part[1] === 'h' ? k.arm : k.leg)[part[0]].end, z = limb[2]
  if (part[1] === 'f') return z > 0.12 * H ? name + PART[part] + (z > 0.3 * H ? '高高抬起' : '抬离地面') : ''
  const l = toLocal(s, limb), side = part === 'lh' ? l[1] : -l[1], face = len(sub(limb, k.head)), chest = (k.chest[2] + k.hip[2]) / 2
  const high = z > k.head[2] + 0.1 * H ? '举过头顶' : z > k.head[2] - 0.07 * H ? '抬到脸那么高' : z > k.chest[2] - 0.05 * H ? '抬到肩膀那么高' : z > chest ? '在胸口那么高' : z > k.hip[2] - 0.05 * H ? '在腰那么高' : '垂在腰下面'
  const way = face < 0.17 * H ? '贴近脸' : l[0] < -0.08 * H ? '放在身后' : l[0] > 0.24 * H ? '往身前伸出去' : side > 0.26 * H ? `往自己的${part === 'lh' ? '左' : '右'}边伸开` : side < -0.04 * H ? '横过身前' : ''
  return name + PART[part] + high + (way && '，' + way)
}

// ---------------------------------------------------------------- checking a scene someone wrote
export function problems(scene) {
  const bad = [], say1 = (x) => { if (bad.length < 12) bad.push(x) }
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return ['白模要是一个 JSON 对象']
  if (scene.v !== CLAY_V) say1(`v 要写 ${CLAY_V}`)
  if (!Number.isInteger(scene.frames) || scene.frames < 1 || scene.frames > 1440) say1('frames 要是 1 到 1440 的整数')
  if (!num(scene.fps) || scene.fps < 1 || scene.fps > 120) say1('fps 要是 1 到 120 的数')
  if (scene.size !== undefined && !(vec(scene.size, 2) && scene.size.every((x) => x >= 16 && x <= 8192))) say1('size 要是 [宽, 高]')
  const keys = (at, t, fields, allow = () => false) => {
    if (!t || !Array.isArray(t.keys) || !t.keys.length || t.keys.length > 400) return say1(`${at} 要有 keys，1 到 400 个`)
    if (t.ease !== undefined && t.ease !== 'line' && t.ease !== 'smooth') say1(`${at} 的 ease 只认 smooth、line`)
    const used = new Set()
    for (const [i, k] of t.keys.entries()) {
      if (!k || !Number.isInteger(k.f) || k.f < 0 || k.f >= scene.frames) { say1(`${at} 第 ${i + 1} 个 key 的 f 要是 0 到 ${scene.frames - 1} 的整数`); continue }
      if (used.has(k.f)) say1(`${at} 在第 ${k.f} 帧有两个 key`)
      used.add(k.f)
      for (const [n, v] of Object.entries(k)) {
        if (n === 'f' || allow(n, v)) continue
        const want = fields[n]
        if (want === undefined) say1(`${at} 不认识 ${n}，只认 ${Object.keys(fields).join('、')}`)
        else if (want === 1 ? !num(v) : !vec(v, want)) say1(`${at} 第 ${k.f} 帧的 ${n} 要是${want === 1 ? '一个数' : ` ${want} 个数`}`)
        else if ((want === 1 ? [v] : v).some((x) => Math.abs(x) > 1000)) say1(`${at} 第 ${k.f} 帧的 ${n} 太大，单位是米和度`)
      }
    }
  }
  const parts = (at, list) => {
    if (!Array.isArray(list) || list.length > 600) return say1(`${at} 要是 600 个以内的列表`)
    for (const [i, p] of list.entries()) {
      const n = `${at} 第 ${i + 1} 件`
      if (!p || !['box', 'cyl', 'ball'].includes(p.shape)) { say1(`${n} 的 shape 只认 box、cyl、ball`); continue }
      if (p.at !== undefined && !vec(p.at, 3)) say1(`${n} 的 at 要是 3 个数`)
      if (p.rot !== undefined && !vec(p.rot, 3)) say1(`${n} 的 rot 要是 3 个数`)
      if (p.shape === 'box' && !(vec(p.size, 3) && p.size.every((x) => x > 0))) say1(`${n} 的 size 要是 3 个大于 0 的数`)
      if (p.shape === 'cyl' && !(num(p.r) && p.r >= 0 && num(p.h) && p.h > 0 && (p.r2 === undefined || num(p.r2) && p.r2 >= 0))) say1(`${n} 要有 r 和 h`)
      if (p.shape === 'ball' && !(num(p.r) && p.r > 0 || vec(p.size, 3))) say1(`${n} 要有 r`)
      if (p.tone !== undefined && !(num(p.tone) && p.tone >= 0 && p.tone <= 1)) say1(`${n} 的 tone 要在 0 到 1 之间`)
    }
  }
  keys('camera', scene.camera, { at: 3, look: 3, lens: 1, roll: 1 })
  for (const k of Array.isArray(scene.camera?.keys) ? scene.camera.keys : []) if (k?.lens !== undefined && !(k.lens >= 8 && k.lens <= 400)) say1('camera 的 lens 要在 8 到 400 之间')
  parts('room', scene.room || [])
  const names = new Set(['camera'])
  for (const kind of ['people', 'things']) {
    const all = scene[kind] || {}
    if (typeof all !== 'object' || Array.isArray(all) || Object.keys(all).length > (kind === 'people' ? 12 : 60)) { say1(`${kind} 要是一个对象，别太多`); continue }
    for (const [id, x] of Object.entries(all)) {
      if (!ID.test(id)) say1(`${id} 要用小写字母开头，只用字母、数字、-、_`)
      if (names.has(id)) say1(`${id} 重名了`)
      names.add(id)
      if (typeof x?.name !== 'string' || !x.name.trim() || x.name.length > 12) say1(`${id} 要有 name，12 个字以内，用他会说的叫法`)
      if (kind === 'people') { if (x?.height !== undefined && !(x.height >= 0.4 && x.height <= 3)) say1(`${id} 的 height 要在 0.4 到 3 米之间`); keys(id, x, { at: 2, turn: 1, lean: 1, side: 1, nod: 1, look: 1, hip: 1, lh: 3, rh: 3, lf: 3, rf: 3 }) }
      else { parts(id + '.parts', x?.parts); keys(id, x, { at: 3, turn: 1, off: 3 }, (n, v) => n === 'in' && typeof v === 'string' && /^[a-z][a-z0-9_-]*\.(lh|rh)$/.test(v) && !!scene.people?.[v.split('.')[0]]) }
    }
  }
  if (scene.his !== undefined && !(Array.isArray(scene.his) && scene.his.length <= 500 && scene.his.every((x) => x && typeof x.path === 'string' && Number.isInteger(x.f) && x.f >= 0 && x.v && typeof x.v === 'object'
    && Object.values(x.v).every((v) => num(v) || Array.isArray(v) && v.length <= 3 && v.every(num))))) say1('his 是他亲手摆过的记录，原样带着，不要改')
  if (!Object.keys(scene.people || {}).length && !Object.keys(scene.things || {}).length) say1('至少要有一个人或一样能拖的东西')
  return bad
}
