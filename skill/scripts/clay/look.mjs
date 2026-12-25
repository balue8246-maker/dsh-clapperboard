// How the white model looks: unit shapes and one light, shared by the page (WebGL) and the renderer (render.mjs), so what
// he drags is what the clip shows. No imports, no DOM.

// Each: p positions, n normals, i triangles. A rod's upper end is narrowed by its taper where it is drawn (see core solids).
const ball = () => {
  const p = [], i = [], A = 24, B = 14
  for (let b = 0; b <= B; b++) for (let a = 0; a <= A; a++) { const t = b / B * Math.PI, q = a / A * Math.PI * 2; p.push(Math.sin(t) * Math.cos(q), Math.sin(t) * Math.sin(q), Math.cos(t)) }
  for (let b = 0; b < B; b++) for (let a = 0; a < A; a++) { const o = b * (A + 1) + a, u = o + A + 1; if (b) i.push(o, u, o + 1); if (b < B - 1) i.push(o + 1, u, u + 1) }
  return { p, n: p, i }
}
const rod = () => {
  const p = [], n = [], i = [], A = 24
  for (const z of [-0.5, 0.5]) for (let a = 0; a <= A; a++) { const q = a / A * Math.PI * 2; p.push(Math.cos(q), Math.sin(q), z); n.push(Math.cos(q), Math.sin(q), 0) }
  for (let a = 0; a < A; a++) i.push(a, a + 1, a + A + 1, a + 1, a + A + 2, a + A + 1)
  for (const z of [-0.5, 0.5]) {
    const o = p.length / 3
    p.push(0, 0, z); n.push(0, 0, Math.sign(z))
    for (let a = 0; a <= A; a++) { const q = a / A * Math.PI * 2; p.push(Math.cos(q), Math.sin(q), z); n.push(0, 0, Math.sign(z)) }
    for (let a = 1; a <= A; a++) i.push(o, ...(z > 0 ? [o + a, o + a + 1] : [o + a + 1, o + a]))
  }
  return { p, n, i }
}
const box = () => {
  const p = [], n = [], i = []
  for (const k of [0, 1, 2]) for (const s of [-1, 1]) {
    const o = p.length / 3, u = (k + 1) % 3, v = (k + 2) % 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = [0, 0, 0], m = [0, 0, 0]; q[k] = s / 2; q[u] = a / 2; q[v] = b / 2; m[k] = s; p.push(...q); n.push(...m) }
    i.push(...(s > 0 ? [o, o + 1, o + 2, o, o + 2, o + 3] : [o, o + 2, o + 1, o, o + 3, o + 2]))
  }
  return { p, n, i }
}
export const SHAPES = { ball: ball(), rod: rod(), box: box() }

// One light from the upper left, toward the opening camera; sky from above. Grey stays grey: the model that puts the skin
// on must not find a colour here.
const L = Math.hypot(-0.42, -0.62, 0.9)
export const LIGHT = { dir: [-0.42 / L, -0.62 / L, 0.9 / L], sky: 0.44, floor: 0.27, sun: 0.62, back: [0.9, 0.78], haze: 0.05, pale: 0.42 }
// White, whatever greys the scene was written in: they only tell one thing from the next.
export const paleOf = (tone) => LIGHT.pale + (0.97 - LIGHT.pale) * tone

// The light's own view over the whole shot, so shadows do not swim: up to where people, things and the camera's look go.
export function lightView(scene) {
  const at = []
  for (const x of [...Object.values(scene.people || {}), ...Object.values(scene.things || {})]) for (const k of x.keys) if (k.at) at.push([k.at[0], k.at[1], k.at[2] || 0.8])
  for (const k of scene.camera.keys) if (k.look) at.push(k.look)
  if (!at.length) at.push([0, 0, 1])
  const mid = [0, 1, 2].map((i) => (Math.min(...at.map((p) => p[i])) + Math.max(...at.map((p) => p[i]))) / 2)
  const r = Math.min(9, Math.max(2.6, 2 + Math.max(...at.map((p) => Math.hypot(...p.map((x, i) => x - mid[i]))))))
  const w = LIGHT.dir, x0 = [-w[1], w[0], 0], l = Math.hypot(...x0), x = x0.map((v) => v / l), y = [w[1] * x[2] - w[2] * x[1], w[2] * x[0] - w[0] * x[2], w[0] * x[1] - w[1] * x[0]]
  const d = (a) => a.reduce((s, v, i) => s + v * mid[i], 0), D = 20
  // x, y: -1..1 over r; z: -1 near the light, 1 far. Column-major.
  return [x[0] / r, y[0] / r, -w[0] / D, 0, x[1] / r, y[1] / r, -w[1] / D, 0, x[2] / r, y[2] / r, -w[2] / D, 0, -d(x) / r, -d(y) / r, d(w) / D, 1]
}
