// 从画面上读出来的点，反算镜头在哪、朝哪、多长的焦距。
import { eye, personAt, project, rayAt, skeleton } from './core.mjs'
const D = Math.PI / 180, W = 1000 // everything is counted in thousandths of the picture's width
const cam = (p, lens) => ({ at: p.slice(0, 3), look: [p[0] + Math.cos(p[4]) * Math.sin(p[3]), p[1] + Math.cos(p[4]) * Math.cos(p[3]), p[2] + Math.sin(p[4])], lens, roll: p[5] / D })
const place = (at, sizes) => at.map((x) => (typeof x === 'string' ? (x[0] === '-' ? -sizes[x.slice(1)] : sizes[x]) : x))

function solve(A, b) {
  const n = b.length, m = A.map((r, i) => [...r, b[i]])
  for (let i = 0; i < n; i++) {
    let k = i
    for (let j = i + 1; j < n; j++) if (Math.abs(m[j][i]) > Math.abs(m[k][i])) k = j
    if (Math.abs(m[k][i]) < 1e-12) return null
    ;[m[i], m[k]] = [m[k], m[i]]
    for (let j = i + 1; j < n; j++) { const q = m[j][i] / m[i][i]; for (let c = i; c <= n; c++) m[j][c] -= q * m[i][c] }
  }
  const x = Array(n)
  for (let i = n - 1; i >= 0; i--) { x[i] = m[i][n]; for (let j = i + 1; j < n; j++) x[i] -= m[i][j] * x[j]; x[i] /= m[i][i] }
  return x
}
// Least squares; a point far off pulls less and less, so one misread corner does not bend the rest.
function descend(res, x, rounds) {
  const soft = (r, i, hard) => (i < hard ? Math.sign(r) * Math.sqrt(2 * 64 * (Math.sqrt(1 + r * r / 64) - 1)) : r)
  const at = (v) => { const [r, hard] = res(v); return r.map((e, i) => soft(e, i, hard)) }
  const sum = (r) => r.reduce((a, e) => a + e * e, 0)
  let r = at(x), cost = sum(r), damp = 1e-2
  for (let n = 0; n < rounds; n++) {
    const J = x.map((v, i) => { const h = 1e-5 * Math.max(1, Math.abs(v)), y = x.slice(); y[i] += h; return at(y).map((e, k) => (e - r[k]) / h) })
    const A = J.map((a) => J.map((b) => a.reduce((s, e, k) => s + e * b[k], 0))), g = J.map((a) => -a.reduce((s, e, k) => s + e * r[k], 0))
    let better = false
    for (let t = 0; t < 7 && !better; t++) {
      const step = solve(A.map((row, i) => row.map((e, j) => (i === j ? e * (1 + damp) + 1e-9 : e))), g)
      const y = step && x.map((v, i) => v + step[i]), q = y && at(y), c = q ? sum(q) : Infinity
      if (c < cost) { better = cost - c > 1e-7 * cost; x = y; r = q; cost = c; damp = Math.max(damp / 5, 1e-9); break }
      damp *= 6
    }
    if (!better) break
  }
  return { x, cost }
}

// marks: [{ name, f, at: [x, y, z], px: [across, down] }]. A size or a place one is not sure of is written as a word in `at`
// ("桌长", "-桌长", "窗框x") with a guess in `sizes`; it is worked out along with the camera. The same point read at the first and
// the last frame of a moving shot is what pins such a place down.
export function aim(ask) {
  const r = fit(ask), { size = [1920, 1080], marks = [] } = ask
  if (r.bad || r.mean < size[0] * 0.006) return r
  // Something does not fit. Leave out one point at a time: where all the others then agree, that one was misread.
  const less = marks.map((m, i) => ({ i, r: fit({ ...ask, marks: marks.filter((_, k) => k !== i) }) })).filter((x) => !x.r.bad && x.r.keys.length === r.keys.length).sort((a, b) => a.r.mean - b.r.mean)
  if (!less.length || less[0].r.mean > r.mean / 3 || (less[1] && less[1].r.mean < less[0].r.mean * 2)) return r
  const { i, r: good } = less[0], m = marks[i], k = good.keys.find((x) => x.f === (m.f || 0)), q = project(k, size[0] / size[1], place(m.at, { ...ask.sizes, ...good.sizes }))
  const one = { name: m.name || `第 ${i + 1} 个点`, f: m.f || 0, off: +Math.hypot(q.u * size[0] - m.px[0], q.v * size[1] - m.px[1]).toFixed(1), near: [Math.round(q.u * size[0]), Math.round(q.v * size[1])] }
  return { ...good, off: [...good.off.slice(0, i), one, ...good.off.slice(i)], odd: [one], left: true }
}
function fit({ size = [1920, 1080], marks = [], sizes = {}, lens }) {
  const aspect = size[0] / size[1], names = Object.keys(sizes), frames = [...new Set(marks.map((m) => m.f || 0))].sort((a, b) => a - b), bad = []
  if (!(size[0] > 0 && size[1] > 0)) bad.push('size 写画面的宽和高')
  marks.forEach((m, i) => {
    const who = `第 ${i + 1} 个点${m?.name ? `（${m.name}）` : ''}`
    if (!Array.isArray(m?.at) || m.at.length !== 3 || !m.at.every((x) => Number.isFinite(x) || (typeof x === 'string' && names.includes(x.replace(/^-/, ''))))) bad.push(`${who}的 at 写 [右, 里, 上]，用到的字要在 sizes 里给个估计`)
    if (!Array.isArray(m?.px) || m.px.length !== 2 || !m.px.every(Number.isFinite)) bad.push(`${who}的 px 写 [横, 竖] 像素`)
  })
  for (const n of names) if (!Number.isFinite(sizes[n])) bad.push(`sizes 里的 ${n} 写一个估计的数，单位米`)
  for (const f of frames) if (marks.filter((m) => (m.f || 0) === f).length < 4) bad.push(`第 ${f} 帧的点不够，至少 4 个，6 个以上才稳`)
  if (!frames.length) bad.push('marks 里没有点')
  else if (!bad.length && marks.length * 2 < frames.length * 5 + names.length + 1) bad.push('没定的尺寸太多，再加几个点')
  if (bad.length) return { bad }
  const loose = names.map((n) => 0.4 * Math.max(0.6, Math.abs(sizes[n]))), sizeOf = (v) => Object.fromEntries(names.map((n, i) => [n, sizes[n] + v[i] * loose[i]]))
  // v = [log lens, how far each guess is off, six numbers a frame]
  let nudge = null // set only while asking how far the camera would go if every point were read a little off
  const errors = (v, list, of) => {
    const L = 35 * Math.exp(v[0]), s = sizeOf(v.slice(1)), out = []
    for (const m of list) {
      const c = cam(v.slice(1 + names.length + of.indexOf(m.f || 0) * 6), L), q = project(c, aspect, place(m.at, s))
      if (q.z < 0.05) out.push(3000 - q.z * 100, 3000)
      else { const n = nudge?.get(m) || [0, 0]; out.push((q.u - (m.px[0] + n[0]) / size[0]) * W, (q.v - (m.px[1] + n[1]) / size[1]) * W / aspect) }
    }
    return out
  }
  // What is likely when the points leave it open: an everyday lens, a level camera above the floor, sizes near the guess.
  const likely = (v, of) => [
    lens ? (v[0] - Math.log(lens / 35)) * 1e4 : v[0] * 2, ...names.map((_, i) => v[1 + i] * 3),
    ...of.flatMap((_, i) => { const p = v.slice(1 + names.length + i * 6); return [p[5] / D * 1.2, Math.max(0, 0.1 - p[2]) * 400, Math.max(0, Math.abs(p[4]) / D - 80) * 20] })]
  const run = (v, list, of, rounds) => descend((x) => { const e = errors(x, list, of); return [[...e, ...likely(x, of)], e.length] }, v, rounds)
  const single = (f) => {
    const list = marks.filter((m) => (m.f || 0) === f), P = list.map((m) => place(m.at, sizes)), mid = [0, 1, 2].map((i) => P.reduce((a, p) => a + p[i], 0) / P.length)
    const wide = Math.sqrt(P.reduce((a, p) => a + p.reduce((b, x, i) => b + (x - mid[i]) ** 2, 0), 0) / P.length), mx = [0, 1].map((i) => list.reduce((a, m) => a + m.px[i] / size[0], 0) / list.length)
    const seen = Math.sqrt(list.reduce((a, m) => a + (m.px[0] / size[0] - mx[0]) ** 2 + (m.px[1] / size[0] - mx[1]) ** 2, 0) / list.length) || 0.1, starts = []
    for (const L of lens ? [lens] : [22, 35, 60]) for (const near of [0.6, 1]) for (let a = 0; a < 360; a += 24) for (const up of [4, 22, 50]) {
      const d = near * L / 18 * wide / 2 / seen, at = [mid[0] + d * Math.cos(up * D) * Math.sin(a * D), mid[1] - d * Math.cos(up * D) * Math.cos(a * D), Math.max(0.2, mid[2] + d * Math.sin(up * D))]
      const t = mid.map((x, i) => x - at[i]), v = [Math.log(L / 35), ...names.map(() => 0), ...at, Math.atan2(t[0], t[1]), Math.atan2(t[2], Math.hypot(t[0], t[1])), 0]
      starts.push(run(v, list, [f], 5))
    }
    const best = starts.sort((a, b) => a.cost - b.cost).slice(0, 14).map((s) => run(s.x, list, [f], 60)).sort((a, b) => a.cost - b.cost)
    const spot = (s) => s.x.slice(1 + names.length, 4 + names.length), far = (a, b) => Math.hypot(...spot(a).map((x, i) => x - spot(b)[i]))
    return { ...best[0], other: best.find((s) => far(s, best[0]) > 0.25 * Math.hypot(...spot(best[0]).map((x, i) => x - mid[i])) && s.cost < best[0].cost * 1.6 + 30) && true }
  }
  const alone = frames.map(single), g = 1 + names.length
  const first = alone.slice().sort((a, b) => a.cost - b.cost)[0]
  const all = frames.length === 1 ? alone[0] : [first, ...alone].map((s) => run([...s.x.slice(0, g), ...alone.flatMap((o) => o.x.slice(g))], marks, frames, 120)).sort((a, b) => a.cost - b.cost)[0]
  const L = 35 * Math.exp(all.x[0]), s = sizeOf(all.x.slice(1)), e = errors(all.x, marks, frames), round = (x, n = 3) => +x.toFixed(n)
  const off = marks.map((m, i) => ({ name: m.name || `第 ${i + 1} 个点`, f: m.f || 0, off: round(Math.hypot(e[i * 2], e[i * 2 + 1]) * size[0] / W, 1) }))
  const keys = frames.map((f, i) => {
    const c = cam(all.x.slice(g + i * 6), L), w = eye(c).w, list = marks.filter((m) => (m.f || 0) === f).map((m) => place(m.at, s))
    const d = Math.max(0.5, list.reduce((a, p) => a + p.reduce((b, x, k) => b + (x - c.at[k]) * w[k], 0), 0) / list.length), key = { f, at: c.at.map((x) => round(x)), look: c.at.map((x, k) => round(x + w[k] * d)), lens: round(L, 2) }
    if (Math.abs(c.roll) > 0.3) key.roll = round(c.roll, 2)
    return key
  })
  // A small average says little when the points sit along one line or on one plane. Read them all again
  // five pixels off, eight different ways: how far does the camera go, against how far away the things are?
  let shaky = 0
  for (let t = 0; t < 8; t++) {
    nudge = new Map(marks.map((m, i) => { const a = (i * 137.5 + t * 45 * (i % 3 + 1)) * D; return [m, [Math.cos(a) * size[0] * 0.0026, Math.sin(a) * size[0] * 0.0026]] }))
    const y = run(all.x, marks, frames, 40).x
    keys.forEach((k, i) => { shaky = Math.max(shaky, Math.hypot(...[0, 1, 2].map((j) => y[g + i * 6 + j] - all.x[g + i * 6 + j])) / Math.hypot(...[0, 1, 2].map((j) => k.look[j] - k.at[j]))) })
  }
  nudge = null
  const sorted = off.map((x) => x.off).sort((a, b) => a - b), usual = sorted[sorted.length >> 1]
  return { keys, sizes: Object.fromEntries(names.map((n) => [n, round(s[n])])), off, mean: round(off.reduce((a, x) => a + x.off, 0) / off.length, 1), odd: off.filter((x) => x.off > Math.max(size[0] * 0.012, usual * 3)), twoWays: alone.some((x) => x.other), shaky: round(shaky, 2) }
}

// Where in the room a point of the picture is, when one of its coordinates is known (on the floor, on the table top, on a wall).
export function where(camera, aspect, u, v, axis, value) {
  const r = rayAt(camera, aspect, u, v), t = (value - r.o[axis]) / r.d[axis]
  return t > 0.02 && t < 500 ? r.o.map((x, i) => (i === axis ? value : +(x + r.d[i] * t).toFixed(3))) : null
}

const sight = (camera, aspect) => (p) => { const r = rayAt(camera, aspect, p[0], p[1]), n = Math.hypot(...r.d); return { o: r.o, d: r.d.map((x) => x / n) } }
// Something whose length is known, seen from end to end: how big it looks says how far away it is.
export function between(camera, aspect, p, q, long) {
  const line = sight(camera, aspect), a = line(p), b = line(q), wide = Math.acos(Math.min(1, a.d.reduce((s, x, i) => s + x * b.d[i], 0))), mid = a.d.map((x, i) => x + b.d[i]), n = Math.hypot(...mid)
  const far = long / 2 / Math.tan(wide / 2)
  return { at: a.o.map((x, i) => x + mid[i] / n * far), far }
}

// A person from what can be read off the picture. The size of the head says how far away it is: its height above the floor
// says little when the camera is about as high as the head. A hand is put on its line of sight where the arm can reach it.
const HEAD = 0.074      // half of a head, crown to chin, against the whole height: the same as the one core.mjs draws
export function who(camera, aspect, { height: H = 1.68, top, chin, turn = 0, to, lean = 0, lh, rh }) {
  const line = sight(camera, aspect), { at: head, far } = between(camera, aspect, top, chin, 2 * HEAD * H)
  const stand = (key) => { const p = { height: H, keys: [{ f: 0, ...key }] }; return skeleton(p, personAt(p, 0)) }
  if (to) turn = Math.atan2(to[0] - head[0], head[1] - to[1]) * 180 / Math.PI
  const from = stand({ at: [0, 0], turn, lean, hip: 0 }).head, round = (x) => +x.toFixed(3)
  const at = [head[0] - from[0], head[1] - from[1]], up = head[2] - from[2], hip = Math.min(up, 0.53 * H), k = stand({ at, turn, lean, hip }), key = { at: at.map(round), turn: +turn.toFixed(1), lean, hip: round(hip) }, short = []
  for (const [name, p, sho] of [['lh', lh, k.sho.l], ['rh', rh, k.sho.r]]) {
    if (!p) continue
    const r = line(p), rest = sho.map((x, i) => x + k.fwd[i] * 0.2 * H - (i === 2 ? 0.1 * H : 0))
    const t = p.length > 2 ? (p[2] - r.o[2]) / r.d[2] : r.d.reduce((s, x, i) => s + x * (rest[i] - r.o[i]), 0)
    const q = r.o.map((x, i) => x + r.d[i] * t), d = [q[0] - at[0], q[1] - at[1], 0], gap = Math.hypot(...q.map((x, i) => x - sho[i])) - 0.336 * H
    key[name] = [d.reduce((s, x, i) => s + x * k.fwd[i], 0), d.reduce((s, x, i) => s + x * k.left[i], 0), q[2]].map(round)
    if (!(t > 0) || gap > 0.04) short.push({ name, gap: round(gap) })
  }
  if (hip < 0.45 * H) { key.lf = [0.3, 0.1, 0.04]; key.rf = [0.3, -0.1, 0.04] }
  return { key, far: round(far), head: head.map(round), over: round(up - 0.53 * H), short }
}
