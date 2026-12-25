// People from what was recognised in the picture (clay_people.py): where each one stands or sits, which way they face and
// where the hands are, so that the figure core.mjs draws covers the person in the film.
// Points are Halpe26: 0 nose, 3/4 ears, 5/6 shoulders, 7/8 elbows, 9/10 wrists, 11/12 hips, 15/16 ankles, 17 crown, 18 neck. Odd is left.
import { cameraAt, facing, personAt, project, rayAt, skeleton } from './core.mjs'
import { between } from './aim.mjs'

const NAMES = ['x', 'y', 'turn', 'lean', 'side', 'hip', 'nod', 'look', 'l0', 'l1', 'l2', 'r0', 'r1', 'r2'], N = NAMES.length
const STEP = [0.004, 0.004, 0.5, 0.5, 0.5, 0.004, 0.5, 0.5, 0.004, 0.004, 0.004, 0.004, 0.004, 0.004]
// How much each may change in a quarter of a second before it counts against the fit.
const CALM = [0.05, 0.05, 9, 6, 4, 0.03, 12, 14, 0.13, 0.13, 0.13, 0.13, 0.13, 0.13]
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k), sub = (a, b) => a.map((x, i) => x - b[i]), len = (a) => Math.hypot(...a)
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const sure = (q) => Math.max(0, Math.min(1, ((q?.[2] ?? 0) - 0.25) / 0.45)) * (q && q[0] > -0.02 && q[0] < 1.02 && q[1] > -0.02 && q[1] < 1.02 ? 1 : 0.15)

const poseOf = (v, H) => ({ at: [v[0], v[1]], turn: v[2], lean: v[3], side: v[4], hip: v[5], nod: v[6], look: v[7], lh: v.slice(8, 11), rh: v.slice(11, 14) })
const figure = (v, H) => { const p = { height: H, keys: [{ f: 0, ...poseOf(v, H) }] }; return skeleton(p, personAt(p, 0)) }
// The recognised points, as places on the figure.
export function marks(k) {
  const H = k.H, x = k.face, y0 = cross([0, 0, 1], x), n = len(y0) || 1, y = y0.map((q) => q / n), z = cross(x, y)
  return { 0: add(add(k.head, x, 0.066 * H), z, -0.008 * H), 3: add(k.head, y, 0.055 * H), 4: add(k.head, y, -0.055 * H), 17: add(k.head, z, 0.074 * H), 18: add(k.head, k.spine, -0.085 * H),
    5: k.sho.l, 6: k.sho.r, 7: k.arm.l.joint, 8: k.arm.r.joint, 9: k.arm.l.end, 10: k.arm.r.end, 11: add(k.hip, k.left, 0.06 * H), 12: add(k.hip, k.left, -0.06 * H) }
}
const WEIGHT = { 0: 1, 3: 0.5, 4: 0.5, 5: 0.8, 6: 0.8, 7: 0.6, 8: 0.6, 9: 1.2, 10: 1.2, 11: 0.5, 12: 0.5, 17: 1, 18: 0.5 }

// Tables and counters: nobody stands inside one and no hand goes through its top.
const tablesOf = (scene) => (scene.room || []).filter((b) => b.shape === 'box' && b.size && Math.min(b.size[0], b.size[1]) > 0.25 && b.at[2] + b.size[2] / 2 > 0.35 && b.at[2] + b.size[2] / 2 < 1.35)
  .map((b) => { const t = (b.turn || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return { top: b.at[2] + b.size[2] / 2, half: [b.size[0] / 2, b.size[1] / 2], to: (p) => { const d = [p[0] - b.at[0], p[1] - b.at[1]]; return [d[0] * c + d[1] * s, d[1] * c - d[0] * s] } } })
const inside = (t, p, room) => { const q = t.to(p); return Math.min(t.half[0] + room - Math.abs(q[0]), t.half[1] + room - Math.abs(q[1])) }

// What does not agree, for one moment. Robust: a point read wrong pulls no harder than one a little off.
function wrongs(v, H, seen, cam, aspect, tables) {
  const k = figure(v, H), out = []
  if (seen) {
    const m = marks(k), tall = Math.max(0.03, Math.hypot(seen.p[17][0] - seen.p[18][0], (seen.p[17][1] - seen.p[18][1]) / aspect)), unit = Math.max(0.004, tall * 0.09)
    for (const i in m) {
      // Below a third they are guesses about what is hidden: an elbow behind a back, a hand behind a counter.
      const s = sure(seen.p[i]), w = (s > 0.3 ? s : i > 6 ? 0 : s * 0.5) * WEIGHT[i]
      if (!w) { out.push(0, 0); continue }
      const q = project(cam, aspect, m[i])
      if (q.z < 0.1) { out.push(9, 9); continue }
      const a = (q.u - seen.p[i][0]) / unit, b = (q.v - seen.p[i][1]) / aspect / unit, r = Math.hypot(a, b), soft = Math.sqrt(w) * (r > 2 ? Math.sqrt(4 * r - 4) / r : 1)
      out.push(a * soft, b * soft)
    }
    const feet = [15, 16].map((i) => (sure(seen.p[i]) > 0.75 ? seen.p[i] : null))
    if (feet[0] && feet[1]) {
      const q = project(cam, aspect, [v[0], v[1], 0.07]), a = (q.u - (feet[0][0] + feet[1][0]) / 2) / unit / 2, b = (q.v - (feet[0][1] + feet[1][1]) / 2) / aspect / unit / 2, r = Math.hypot(a, b), soft = r > 2 ? Math.sqrt(4 * r - 4) / r : 1
      out.push(a * soft, b * soft)
    }
  }
  const more = (x) => Math.max(0, x), stand = 0.53 * H
  out.push(v[3] / 16, v[4] / 7, (v[6] - 5) / 16, v[7] / 22, more(v[5] - stand) / 0.01, more(0.2 * H - v[5]) / 0.03)
  // Upright or seated; knees half bent is neither, and mostly a head read a little low.
  const low = (stand - v[5]) / 0.04
  out.push(low > 1 ? Math.sqrt(Math.min(2 * low - 1, 7 + low * 0.1)) : low)
  for (const [n, sho, end] of [[8, k.sho.l, k.arm.l.end], [11, k.sho.r, k.arm.r.end]]) {
    // A hand that is seen may be anywhere in front of them; one that is not hangs at their side.
    const side = n === 8 ? 1 : -1, w = seen ? sure(seen.p[n === 8 ? 9 : 10]) : 0, free = w > 0.3
    out.push((v[n] - (free ? 0.14 : 0.04) * H) / (free ? 0.3 : 0.07), (v[n + 1] - side * (free ? 0.1 : 0.16) * H) / (free ? 0.3 : 0.05), (v[n + 2] - (v[5] + (free ? 0.12 : 0) * H)) / (free ? 0.4 : 0.08))
    const { fwd, left } = facing(v[2]), hand = add(add([v[0], v[1], v[n + 2]], fwd, v[n]), left, v[n + 1])
    out.push(more(len(sub(hand, sho)) - 0.33 * H) / 0.02, more(0.05 - v[n]) / 0.1)
    for (const t of tables) out.push(end[2] < t.top + 0.03 && inside(t, end, 0) > 0 ? Math.min(t.top + 0.03 - end[2], inside(t, end, 0) + 0.03) / 0.02 : 0)
  }
  for (const t of tables) out.push(v[5] - 0.05 < t.top + 0.35 ? more(inside(t, v, 0.09 * H)) / 0.03 : 0)
  return out
}

const cost = (r) => r.reduce((s, x) => s + x * x, 0)
function solve(A, b) {
  // Cholesky; the matrix is a band, so nothing outside it is touched.
  const n = b.length, W = N * 2, L = A.map((row) => Float64Array.from(row)), x = Float64Array.from(b)
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - W); j <= i; j++) {
      let s = L[i][j]
      for (let k = Math.max(0, i - W, j - W); k < j; k++) s -= L[i][k] * L[j][k]
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j]
    }
  }
  for (let i = 0; i < n; i++) { for (let k = Math.max(0, i - W); k < i; k++) x[i] -= L[i][k] * x[k]; x[i] /= L[i][i] }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < Math.min(n, i + W + 1); k++) x[i] -= L[k][i] * x[k]; x[i] /= L[i][i] }
  return x
}
// All moments together: each close to what was seen then, and none far from its neighbours. A small unrest is smoothed out;
// a real step costs by its length only, so someone who walks is not held back.
function settle(V, ask, calm, turns) {
  const M = V.length, off = (a, b, c) => { const d = a.map((x, i) => Math.abs(x - b[i]) / c[i]); d[0] = d[1] = Math.hypot(d[0], d[1]); return d }
  const tie = (X) => { let s = 0; for (let m = 1; m < M; m++) off(X[m], X[m - 1], calm(m)).forEach((d, i) => { s += (d < 1 ? d * d : 2 * d - 1) * (i < 2 ? 0.5 : 1) }); return s }
  let now = V.map((v) => [...v]), R = now.map(ask), best = R.reduce((s, r) => s + cost(r), 0) + tie(now), damp = 1e-2
  for (let t = 0; t < turns; t++) {
    const A = Array.from({ length: M * N }, () => new Float64Array(M * N)), g = new Float64Array(M * N)
    for (let m = 0; m < M; m++) {
      const J = STEP.map((d, i) => { const v = [...now[m]]; v[i] += d; const r = ask(v, m); return r.map((x, j) => (x - R[m][j]) / d) })
      for (let i = 0; i < N; i++) {
        g[m * N + i] -= J[i].reduce((s, x, j) => s + x * R[m][j], 0)
        for (let j = 0; j <= i; j++) { const s = J[i].reduce((q, x, k) => q + x * J[j][k], 0); A[m * N + i][m * N + j] += s; if (i !== j) A[m * N + j][m * N + i] += s }
      }
      const far = m ? off(now[m], now[m - 1], calm(m)) : null
      if (m) for (let i = 0; i < N; i++) {
        const w = 1 / calm(m)[i] ** 2 / Math.max(1, far[i]), a = m * N + i, b = a - N, d = (now[m][i] - now[m - 1][i]) * w
        A[a][a] += w; A[b][b] += w; A[a][b] -= w; A[b][a] -= w; g[a] -= d; g[b] += d
      }
    }
    let moved = false
    for (let tries = 0; tries < 7; tries++) {
      const B = A.map((row, i) => { const q = Float64Array.from(row); q[i] = q[i] * (1 + damp) + 1e-9; return q }), d = solve(B, g)
      const next = now.map((v, m) => v.map((x, i) => x + d[m * N + i])), r = next.map(ask), c = r.reduce((s, x) => s + cost(x), 0) + tie(next)
      if (c < best) { moved = best - c > best * 1e-4; now = next; R = r; best = c; damp = Math.max(damp / 4, 1e-6); break }
      damp *= 5
    }
    if (!moved) break
  }
  return { V: now, cost: best }
}

function onePerson(scene, track, tables, heights = [1.56, 1.62, 1.68, 1.75, 1.82], quick = false) {
  const aspect = (scene.size?.[0] || 1920) / (scene.size?.[1] || 1080), fs = track.map((x) => x.f), cams = fs.map((f) => cameraAt(scene, f)), quarter = (scene.fps || 24) / 4
  const calm = (m) => { const k = Math.max(0.5, (fs[m] - fs[m - 1]) / quarter); return CALM.map((x) => x * k) }
  let best = null
  for (const H of heights) {
    const ask = (v, m) => wrongs(v, H, track[m], cams[m], aspect, tables)
    // Which way they face has several answers that look alike from one moment: try all round, then take the calmest way through.
    const ways = track.map((s, m) => {
      const { at: head } = between(cams[m], aspect, s.p[17], s.p[18], 0.16 * H), all = []
      for (let turn = 0; turn < 360; turn += 45) {
        const hip = Math.max(0.24 * H, Math.min(0.53 * H, head[2] - 0.4 * H)), v = [head[0], head[1], turn, 3, 0, hip, 5, 0, 0.14 * H, 0.1 * H, hip + 0.12 * H, 0.14 * H, -0.1 * H, hip + 0.12 * H]
        all.push(settle([v], (x) => ask(x, m), () => CALM, 14))
      }
      return all.sort((a, b) => a.cost - b.cost).slice(0, 4).map((x) => ({ v: x.V[0], cost: x.cost }))
    })
    const near = (a, b) => ((b - a + 540) % 360 + 360) % 360 - 180
    let paths = ways[0].map((w) => ({ vs: [w.v], cost: w.cost }))
    for (let m = 1; m < ways.length; m++) {
      paths = ways[m].map((w) => {
        const from = paths.map((p) => { const last = p.vs[m - 1], v = [...w.v]; v[2] = last[2] + near(last[2], v[2]); return { vs: [...p.vs, v], cost: p.cost + w.cost + Math.min(30, ((v[2] - last[2]) / calm(m)[2]) ** 2) + Math.min(30, (Math.hypot(v[0] - last[0], v[1] - last[1]) / calm(m)[0]) ** 2) } })
        return from.reduce((a, b) => (b.cost < a.cost ? b : a))
      })
    }
    const start = paths.reduce((a, b) => (b.cost < a.cost ? b : a)), r = settle(start.vs, ask, calm, 40), total = r.cost + ((H - 1.68) / 0.09) ** 2
    if (!best || total < best.total) best = { H, V: r.V, total, ask }
  }
  if (quick) return best
  // Someone who hardly moves stands still: a foot that slides a hand's breadth looks like skating.
  const span = (i) => Math.max(...best.V.map((v) => v[i])) - Math.min(...best.V.map((v) => v[i])), still = Math.hypot(span(0), span(1)) < 0.22, faced = span(2) < 14
  if (best.V.length > 1 && (still || faced)) {
    const firm = (m) => calm(m).map((x, i) => (still && i < 2 ? 0.0005 : faced && i === 2 ? 0.1 : x))
    best.V = settle(best.V, best.ask, firm, 30).V
  }
  steady(best, cams)
  return { ...best, fs, cams, aspect, still }
}

// How far away a hand is shows least in the picture, so it jumps there and back between moments. It stays on its line of sight,
// where it was seen, and only its distance, against the head's, is evened out.
function steady({ V, H }, cams) {
  if (V.length < 4) return
  const ks = V.map((v) => figure(v, H)), mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1]
  for (const [n, c] of [[8, 'l'], [11, 'r']]) {
    const gap = ks.map((k, m) => len(sub(k.arm[c].end, cams[m].at)) - len(sub(k.head, cams[m].at))), near = (a, m, r) => a.slice(Math.max(0, m - r), m + r + 1)
    const firm = gap.map((_, m) => mid(near(gap, m, 2))), even = firm.map((_, m) => { const q = near(firm, m, 1); return q.reduce((s, x) => s + x, 0) / q.length })
    V.forEach((v, m) => {
      const k = ks[m], o = cams[m].at, way = sub(k.arm[c].end, o), l = len(way), q = add(o, way, (even[m] + len(sub(k.head, o))) / l), d = sub(q, [v[0], v[1], 0])
      if (len(sub(q, k.sho[c])) > 0.335 * H) return
      v[n] = d[0] * k.fwd[0] + d[1] * k.fwd[1]; v[n + 1] = d[0] * k.left[0] + d[1] * k.left[1]; v[n + 2] = q[2]
    })
  }
}

// As few moments as will do: he drags the figure at one of them.
// Hands swing while someone walks, whatever was recognised, so there they count for less.
function fewer(one, scene) {
  const { V, H, fs, cams, aspect, still } = one, W = scene.size?.[0] || 1920, joints = (k) => [k.head, k.arm.l.end, k.arm.r.end, k.hip, k.sho.l, k.sho.r], true_ = V.map((v) => joints(figure(v, H)))
  const round = (x, n = 3) => +x.toFixed(n), key = (m) => { const p = poseOf(V[m], H), o = { f: fs[m] }; for (const n in p) o[n] = Array.isArray(p[n]) ? p[n].map((x) => round(x)) : round(p[n], n === 'hip' ? 3 : 1); return o }
  const off = (pick, m) => { const p = { height: H, keys: pick.map(key) }, k = joints(skeleton(p, personAt(p, fs[m]))); return Math.max(...k.map((q, i) => { const a = project(cams[m], aspect, q), b = project(cams[m], aspect, true_[m][i]); return Math.hypot(a.u - b.u, (a.v - b.v) / aspect) * W * (still || (i !== 1 && i !== 2) ? 1 : 0.35) })) }
  let pick = V.length > 1 ? [0, V.length - 1] : [0]
  while (pick.length < V.length) {
    let worst = -1, far = W * 0.016
    for (let m = 0; m < V.length; m++) if (!pick.includes(m)) { const d = off(pick, m); if (d > far) { far = d; worst = m } }
    if (worst < 0) break
    pick = [...pick, worst].sort((a, b) => a - b)
  }
  return pick.map(key)
}

// clay_cam.py takes the lens to be 1.5 m up when nothing tells it otherwise. People do: everybody is about as tall as everybody.
// The table keeps the height it was given, the rest grows or shrinks around it. `guess` in the scene is that height.
export function resize(scene, k) {
  const keep = scene.guess, at = (p) => [p[0] * k, p[1] * k, keep + (p[2] - keep) * k].map((x) => +x.toFixed(3)), next = { ...scene, camera: { ...scene.camera, keys: scene.camera.keys.map((q) => ({ ...q, ...(q.at && { at: at(q.at) }), ...(q.look && { look: at(q.look) }) })) } }
  next.room = (scene.room || []).map((b) => {
    if (b.at[2] - b.size[2] / 2 < 0.05 && b.at[2] + b.size[2] / 2 < 0.05) return { ...b, at: [+(b.at[0] * k).toFixed(2), +(b.at[1] * k).toFixed(2), b.at[2]] }
    const low = b.at[2] - b.size[2] / 2, high = b.at[2] + b.size[2] / 2, a = low < 0.05 ? low : keep + (low - keep) * k, c = keep + (high - keep) * k, flat = Math.abs(high - keep) < 0.02, two = (x) => +x.toFixed(2)
    // A wall goes up out of the picture whatever the size of the room.
    if (low < 0.05 && b.size[0] > 0.5 && b.size[1] < 0.1 && b.size[2] > 2) return { ...b, at: [two(b.at[0] * k), two(b.at[1] * k), b.at[2]], size: [two(b.size[0] * k), b.size[1], b.size[2]] }
    return { ...b, at: [two(b.at[0] * k), two(b.at[1] * k), flat ? b.at[2] : two((a + c) / 2)], size: [Math.max(0.02, two(b.size[0] * k)), Math.max(0.02, two(b.size[1] * k)), flat ? b.size[2] : Math.max(0.02, two(c - a))] }
  })
  return next
}
export function rightSize(scene, tracks) {
  if (!(scene.guess >= 0)) return { scene, k: 1 }
  const seen = tracks.map((t) => t.filter((_, i) => i % Math.max(1, Math.round(t.length / 5)) === 0)), tried = new Map()
  const cost_ = (k) => { if (!tried.has(k)) { const s = resize(scene, k), t = tablesOf(s); tried.set(k, seen.reduce((sum, x) => sum + onePerson(s, x, t, [1.68], true).total, 0)) } return tried.get(k) }
  let k = [0.42, 0.5, 0.6, 0.72, 0.85, 1, 1.18, 1.4, 1.65].reduce((a, b) => (cost_(b) < cost_(a) ? b : a))
  for (const step of [1.08, 1.04]) k = [k / step, k, k * step].reduce((a, b) => (cost_(b) < cost_(a) ? b : a))
  const next = k > 0.96 && k < 1.04 ? { ...scene } : resize(scene, k)
  delete next.guess
  return { scene: next, k }
}

// From a camera that stands still nobody can tell how far off the wall is, so clay_cam.py put it somewhere and wrote `wall` in the
// scene. Whoever walks through a door ends up behind it. Moved away along the lines of sight it covers the same part of the picture,
// and everybody stands in front of it.
export function standBack(scene) {
  if (!scene.wall) return scene
  const next = { ...scene }, eye = scene.camera.keys[0].at, upright = (b) => b.shape === 'box' && (b.tone === 0.6 || b.tone === 0.28)
  delete next.wall
  const near = Math.min(...(scene.room || []).filter(upright).map((b) => b.at[1])), far = Math.max(...Object.values(scene.people || {}).flatMap((p) => p.keys.map((k) => k.at?.[1] ?? -Infinity))) + 0.4
  if (!(far > near && near > eye[1])) return next
  const k = (far - eye[1]) / (near - eye[1]), two = (x) => +x.toFixed(2), away = (x, i) => eye[i] + (x - eye[i]) * k
  next.room = scene.room.map((b) => {
    if (!upright(b)) return b
    const low = b.at[2] - b.size[2] / 2, a = low < 0.05 ? low : away(low, 2), c = away(b.at[2] + b.size[2] / 2, 2)
    return { ...b, at: [two(away(b.at[0], 0)), two(away(b.at[1], 1)), two((a + c) / 2)], size: [two(b.size[0] * k), b.size[1], two(c - a)] }
  })
  return next
}

export function fitPeople(scene, tracks) {
  const tables = tablesOf(scene), W = scene.size?.[0] || 1920, called = tracks.length === 1 ? ['人'] : tracks.length === 2 ? ['左边的人', '右边的人'] : tracks.length === 3 ? ['左边的人', '中间的人', '右边的人'] : tracks.map((_, i) => `左起第 ${i + 1} 个人`)
  return tracks.map((track, n) => {
    const one = onePerson(scene, track, tables), keys = fewer(one, scene), H = one.H, sits = keys.some((k) => k.hip < 0.43 * H)
    if (sits) { keys[0].lf = [0.3, 0.1, 0.04]; keys[0].rf = [0.3, -0.1, 0.04] }
    const gaps = { head: [], lh: [], rh: [] }
    one.V.forEach((v, m) => {
      const q = marks(figure(v, H))
      for (const [name, i] of [['head', 17], ['lh', 9], ['rh', 10]]) if (sure(track[m].p[i]) > 0.3) { const a = project(one.cams[m], one.aspect, q[i]); gaps[name].push(Math.hypot(a.u - track[m].p[i][0], (a.v - track[m].p[i][1]) / one.aspect) * W) }
    })
    const mid = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null), hand = (a) => (a.length < track.length * 0.4 ? null : mid(a))
    const legs = track.filter((s) => [13, 14, 15, 16].filter((i) => sure(s.p[i]) > 0.75).length > 1).length > track.length * 0.4
    return { legs, id: `p${n + 1}`, person: { name: called[n], height: H, keys }, sits, moves: !one.still, seen: [track[0].f, track[track.length - 1].f], off: { head: mid(gaps.head), lh: hand(gaps.lh), rh: hand(gaps.rh) } }
  })
}
