// Draws the white model without a browser, a graphics card or anything to install. Same shapes and light as the page.
import { deflateSync, crc32 } from 'node:zlib'
import { cameraAt, eye, viewProj, solids, seen } from './core.mjs'
import { SHAPES, LIGHT, lightView, paleOf } from './look.mjs'

const NEAR = 0.04
// Triangles of one solid through matrix M (column-major), cut at the near plane, handed to put(a, b, c) as [x, y, w, z, nx, ny, nz].
function each(s, M, put) {
  const { p, n, i } = SHAPES[s.mesh], m = s.m, count = p.length / 3, V = new Array(count), taper = s.taper ?? 1
  const inv = [0, 4, 8].map((c) => 1 / ((m[c] ** 2 + m[c + 1] ** 2 + m[c + 2] ** 2) || 1e-12))
  for (let k = 0; k < count; k++) {
    let x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2], a = n[k * 3], b = n[k * 3 + 1], c = n[k * 3 + 2]
    if (s.mesh === 'rod') { if (z > 0) { x *= taper; y *= taper } if (!c) c = 1 - taper }
    const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14]
    a *= inv[0]; b *= inv[1]; c *= inv[2]
    const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c, l = Math.hypot(nx, ny, nz) || 1
    V[k] = [M[0] * X + M[4] * Y + M[8] * Z + M[12], M[1] * X + M[5] * Y + M[9] * Z + M[13], M[3] * X + M[7] * Y + M[11] * Z + M[15], M[2] * X + M[6] * Y + M[10] * Z + M[14], nx / l, ny / l, nz / l]
  }
  for (let k = 0; k < i.length; k += 3) {
    const t = [V[i[k]], V[i[k + 1]], V[i[k + 2]]], inside = t.map((v) => v[2] > NEAR)
    if (inside.every(Boolean)) { put(t[0], t[1], t[2]); continue }
    if (!inside.some(Boolean)) continue
    const cut = []
    for (let j = 0; j < 3; j++) {
      const a = t[j], b = t[(j + 1) % 3]
      if (inside[j]) cut.push(a)
      if (inside[j] !== inside[(j + 1) % 3]) { const u = (NEAR - a[2]) / (b[2] - a[2]); cut.push(a.map((v, q) => v + (b[q] - v) * u)) }
    }
    for (let j = 2; j < cut.length; j++) put(cut[0], cut[j - 1], cut[j])
  }
}
const SHADE = 1024
function shadowMap(list, M) {
  const D = new Float32Array(SHADE * SHADE).fill(9), S = SHADE / 2
  for (const s of list) each(s, M, (a, b, c) => {
    const x0 = (a[0] + 1) * S, y0 = (a[1] + 1) * S, x1 = (b[0] + 1) * S, y1 = (b[1] + 1) * S, x2 = (c[0] + 1) * S, y2 = (c[1] + 1) * S, area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if (!area) return
    const lo = Math.max(0, Math.floor(Math.min(y0, y1, y2))), hi = Math.min(SHADE - 1, Math.ceil(Math.max(y0, y1, y2))), le = Math.max(0, Math.floor(Math.min(x0, x1, x2))), ri = Math.min(SHADE - 1, Math.ceil(Math.max(x0, x1, x2)))
    for (let y = lo; y <= hi; y++) for (let x = le; x <= ri; x++) {
      const px = x + 0.5, py = y + 0.5, u = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area, v = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area, w = 1 - u - v
      if (u < 0 || v < 0 || w < 0) continue
      const z = u * a[3] + v * b[3] + w * c[3], k = y * SHADE + x
      if (z < D[k]) D[k] = z
    }
  })
  return D
}
// One frame as RGB bytes. ids, when given, is filled with 1 + the index in names of what each pixel shows (0: the room).
export function drawFrame(scene, f, w, h, { ids = null, names = [] } = {}) {
  const W = w * 2, H = h * 2, c = cameraAt(scene, f), e = eye(c), aspect = w / h, M = viewProj(c, aspect, NEAR), all = solids(scene, f), list = seen(scene, f, aspect, all), LV = lightView(scene)
  const D = new Float32Array(W * H), N = new Float32Array(W * H * 3), T = new Float32Array(W * H), I = ids && new Uint8Array(W * H)
  for (const s of list) {
    const tone = paleOf(s.tone), id = s.of ? 1 + (names.includes(s.of) ? names.indexOf(s.of) : names.push(s.of) - 1) : 0
    each(s, M, (a, b, d) => {
      const wa = 1 / a[2], wb = 1 / b[2], wd = 1 / d[2]
      const x0 = (a[0] * wa + 1) * W / 2, y0 = (1 - a[1] * wa) * H / 2, x1 = (b[0] * wb + 1) * W / 2, y1 = (1 - b[1] * wb) * H / 2, x2 = (d[0] * wd + 1) * W / 2, y2 = (1 - d[1] * wd) * H / 2
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
      if (!area) return
      const lo = Math.max(0, Math.floor(Math.min(y0, y1, y2))), hi = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2))), le = Math.max(0, Math.floor(Math.min(x0, x1, x2))), ri = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)))
      const du = (y1 - y2) / area, dv = (y2 - y0) / area
      for (let y = lo; y <= hi; y++) {
        const py = y + 0.5
        let u = ((x1 - le - 0.5) * (y2 - py) - (x2 - le - 0.5) * (y1 - py)) / area, v = ((x2 - le - 0.5) * (y0 - py) - (x0 - le - 0.5) * (y2 - py)) / area
        for (let x = le; x <= ri; x++, u += du, v += dv) {
          const t = 1 - u - v
          if (u < 0 || v < 0 || t < 0) continue
          // 1/w is linear on the picture; the larger is the nearer, and 0 is empty.
          const q = u * wa + v * wb + t * wd, k = y * W + x
          if (q <= D[k]) continue
          D[k] = q; T[k] = tone; if (I) I[k] = id
          const A = u * wa / q, B = v * wb / q, C = t * wd / q
          N[k * 3] = A * a[4] + B * b[4] + C * d[4]; N[k * 3 + 1] = A * a[5] + B * b[5] + C * d[5]; N[k * 3 + 2] = A * a[6] + B * b[6] + C * d[6]
        }
      }
    })
  }
  const S = shadowMap(all.filter((s) => list.includes(s)), LV), out = new Uint8Array(w * h * 3), { dir, sky, floor, sun, back, haze } = LIGHT
  const light = (k, x, y) => {
    const t = (y + 0.5) / H, empty = back[0] + (back[1] - back[0]) * t
    if (!D[k]) return empty
    const z = 1 / D[k], sx = ((x + 0.5) / W * 2 - 1) / e.k * z, sy = (1 - (y + 0.5) / H * 2) / e.k / aspect * z
    let nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2]
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    const X = e.o[0] + e.w[0] * z + e.r[0] * sx + e.u[0] * sy, Y = e.o[1] + e.w[1] * z + e.r[1] * sx + e.u[1] * sy, Z = e.o[2] + e.w[2] * z + e.r[2] * sx + e.u[2] * sy
    const nl = nx * dir[0] + ny * dir[1] + nz * dir[2]
    let lit = 0
    if (nl > 0) {
      const o = 0.018, a = ((LV[0] * (X + nx * o) + LV[4] * (Y + ny * o) + LV[8] * (Z + nz * o) + LV[12]) + 1) * SHADE / 2 - 0.5, b = ((LV[1] * (X + nx * o) + LV[5] * (Y + ny * o) + LV[9] * (Z + nz * o) + LV[13]) + 1) * SHADE / 2 - 0.5
      const d = LV[2] * X + LV[6] * Y + LV[10] * Z + LV[14] - 0.0012, ix = Math.floor(a), iy = Math.floor(b), fx = a - ix, fy = b - iy
      // Outside the light's view nothing casts a shadow.
      if (ix < 1 || iy < 1 || ix > SHADE - 3 || iy > SHADE - 3) lit = 1
      else for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) lit += (S[(iy + j) * SHADE + ix + i] > d ? 1 : 0) * (i === -1 ? 1 - fx : i === 2 ? fx : 1) * (j === -1 ? 1 - fy : j === 2 ? fy : 1) / 9
    }
    const v = T[k] * (floor + sky * (nz * 0.5 + 0.5) + sun * Math.max(0, nl) * lit), far = 1 - Math.exp(-haze * Math.max(0, z - 5))
    return v + (empty - v) * far
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const X = x * 2 + i, Y = y * 2 + j; v += light(Y * W + X, X, Y) }
    const g = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, v / 4), 1 / 1.12) * 255))), k = (y * w + x) * 3
    out[k] = out[k + 1] = out[k + 2] = g
    if (ids) ids[y * w + x] = I[(y * 2) * W + x * 2]
  }
  return out
}
export function png(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1)
  const part = (type, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, data.length + 8)), data.length + 8); return b }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(raw, { level: 6 })), part('IEND', Buffer.alloc(0))])
}
// The picture's own shape at a given width, both even (video needs that).
export function sizeOf(scene, width = 1280) {
  const [a, b] = scene.size || [1920, 1080], w = Math.round(Math.min(width, 3840) / 2) * 2
  return [w, Math.max(2, Math.round(w * b / a / 2) * 2)]
}
