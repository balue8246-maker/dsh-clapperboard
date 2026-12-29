// Previs: does a shot read before anything is filmed? A dinner table, a model walking toward an eye cream, and a tall
// candle in front of her face. The white model is drawn for real, so what the analysis says is what the pixels show.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as C from '../skill/scripts/clay/core.mjs'
import { analyzeFrame, compareShifts, defaultFrames, defaultShifts, dualLayout, renderDualSheet, topCamera, DUAL_BG } from '../skill/scripts/clay/previs.mjs'

const CLAY = fileURLToPath(new URL('../skill/scripts/clay/clay.mjs', import.meta.url))
const A = 16 / 9, FOCUS = ['model', 'cream']

// 晚宴长桌：模特从远处走向桌上的眼霜，前景一支高烛台正好立在镜头和她的脸之间；眼霜很小。
const dinner = () => ({
  v: 1, fps: 24, frames: 25, size: [1920, 1080],
  room: [{ shape: 'box', at: [0, 1.5, -0.05], size: [8, 8, 0.1] }],
  people: { model: { name: '模特', height: 1.7, keys: [{ f: 0, at: [0.55, 2.5] }, { f: 24, at: [0.15, 1.5] }] } },
  things: {
    table: { name: '长桌', keys: [{ f: 0, at: [0, 0.7, 0] }], parts: [{ shape: 'box', at: [0, 0, 0.72], size: [2.4, 0.9, 0.08] }] },
    candle: { name: '烛台', keys: [{ f: 0, at: [0.32, 0.55, 0.76] }], parts: [{ shape: 'cyl', at: [0, 0, 0.36], r: 0.075, h: 0.72 }, { shape: 'ball', at: [0, 0, 0.76], r: 0.055 }] },
    cream: { name: '眼霜', keys: [{ f: 0, at: [-0.35, 0.9, 0.76] }], parts: [{ shape: 'cyl', at: [0, 0, 0.05], r: 0.055, h: 0.1 }] },
  },
  camera: { keys: [{ f: 0, at: [0, -2.3, 1.35], look: [0.1, 1.1, 1.15], lens: 32 }] },
})
// the same evening after the candle is carried off to the side, and with the camera moved 0.42 m right on the blocked frame
const moved = () => { const s = dinner(); s.things.candle.keys = [{ f: 0, at: [2.4, 1.6, 0.76] }]; return s }
const rightCam = () => { const s = dinner(); s.camera.keys = [{ f: 0, at: [0.42, -2.3, 1.35], look: [0.1, 1.1, 1.15], lens: 32 }]; return s }

// Conservative world-space corners of a solid (unit cube for a box, unit cube around the sphere, tapered rod in [-t,t]^2).
function corners(s) {
  const m = s.m, t = s.mesh === 'rod' ? Math.max(1, s.taper ?? 1) : 1
  const half = s.mesh === 'box' ? [0.5, 0.5, 0.5] : s.mesh === 'ball' ? [1, 1, 1] : [t, t, 0.5], out = []
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    const p = [x * half[0], y * half[1], z * half[2]]
    out.push([0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]))
  }
  return out
}
// PNGs here are RGB8, filter 0 on every row (render.png), so inflate and strip the row bytes.
function pngPixels(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature')
  let pos = 8, w = 0, h = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); assert.equal(data[8], 8); assert.equal(data[9], 2) }
    else if (type === 'IDAT') idat.push(data)
    pos += len + 12
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 3 + 1, rgb = new Uint8Array(w * h * 3)
  for (let y = 0; y < h; y++) { assert.equal(raw[y * stride], 0, 'row filter'); rgb.set(raw.subarray(y * stride + 1, y * stride + 1 + w * 3), y * w * 3) }
  return { w, h, rgb }
}
function panelStats(img, x0, y0, w, h) {
  let sum = 0, n = 0, min = 255, max = 0, orange = 0, sx = 0, sy = 0
  const lum = new Set()
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * img.w + x0 + x) * 3, r = img.rgb[i], g = img.rgb[i + 1], b = img.rgb[i + 2], l = Math.round((r + g + b) / 3)
    sum += l; n++; min = Math.min(min, l); max = Math.max(max, l); lum.add(l)
    if (r > 220 && g > 110 && g < 190 && b < 80) { orange++; sx += x; sy += y }
  }
  return { mean: sum / n, min, max, colors: lum.size, orange, ox: orange ? sx / orange : null, oy: orange ? sy / orange : null }
}

test('the top camera is straight down, frames every person, thing and the cinema camera, and stays right way up', () => {
  const s = dinner()
  assert.deepEqual(C.problems(s), [])
  for (const f of [0, 12, 24]) {
    const tc = topCamera(s, f), e = C.eye(tc)
    assert.equal(tc.lens, 35)
    assert.equal(tc.at[0], tc.look[0]); assert.equal(tc.at[1], tc.look[1]); assert.ok(tc.at[2] > tc.look[2] + 1, 'the bird is above the stage')
    assert.ok(Math.abs(e.w[2] + 1) < 1e-6, 'looking straight down: no tilt, no singularity')
    assert.ok(e.r[0] > 0.999 && Math.abs(e.r[1]) < 1e-6 && Math.abs(e.r[2]) < 1e-6, 'world +x is picture right')
    assert.ok(e.u[1] > 0.999, 'world +y is picture up')
    const pts = [C.cameraAt(s, f).at]
    for (const sol of C.solids(s, f)) if (sol.of) pts.push(...corners(sol))
    let min = 1, max = 0
    for (const p of pts) { const q = C.project(tc, A, p); assert.ok(q.z > 0.1, `in front of the top camera: ${p}`); min = Math.min(min, q.u, q.v); max = Math.max(max, q.u, q.v) }
    assert.ok(min > 0.005 && max < 0.995, `all people, things and the camera inside the top picture: ${min.toFixed(3)}..${max.toFixed(3)}`)
  }
  // +x right, +y up on the picture: cream is left of the candle, the model is above the camera
  const tc = topCamera(s, 0), at = (p) => C.project(tc, A, p)
  assert.ok(at([-0.35, 0.9, 0.8]).u < at([0.32, 0.55, 0.8]).u)
  assert.ok(at([0.5, 2.5, 0.8]).v < at([0, -2.3, 1.35]).v)
})

test('a foreground candle blocking the face is caught by the pixel mask and all five head points', () => {
  const s = dinner(), r = analyzeFrame(s, 0, { width: 320, focus: FOCUS })
  assert.equal(r.width, 320); assert.equal(r.height, 180)
  const m = r.objects.model, c = r.objects.cream
  assert.equal(m.kind, 'person'); assert.equal(m.name, '模特')
  // pixel-level: candle takes most of the model, and is named as the blocker
  assert.ok(m.headOccluded >= 0.4, `headOccluded=${m.headOccluded}`)
  assert.equal(m.headBlockedBy[0].id, 'candle'); assert.equal(m.headBlockedBy[0].name, '烛台'); assert.ok(m.headBlockedBy[0].points >= 2)
  assert.equal(m.headBlockedBy[0].share, m.headOccluded)
  assert.deepEqual([...new Set(m.headPoints.map((p) => p.key))], ['center', 'left', 'right', 'top', 'chin'])
  assert.equal(m.headPoints.find((p) => p.key === 'center').state, 'blocked')
  assert.equal(m.headPoints.find((p) => p.key === 'center').blocker, 'candle')
  assert.equal(m.blockedBy[0].id, 'candle'); assert.equal(m.blockedBy[0].name, '烛台'); assert.ok(m.blockedBy[0].share > 0.35, `share=${m.blockedBy[0].share}`)
  assert.ok(m.blockedBy.some((b) => b.id === 'table'))
  assert.ok(Math.abs(m.occluded - (1 - m.visPx / m.soloPx)) < 0.002, 'occluded = 1 - visPx/soloPx')
  assert.ok(Math.abs(m.frameShare - m.visPx / (r.width * r.height)) < 0.0001, 'frameShare = visPx/(w*h)')
  assert.ok(Math.abs(m.blockedBy.reduce((s, b) => s + b.share, 0) - m.occluded) < 1e-9, 'blocker shares add up to the occluded part')
  assert.ok(m.occluded > 0.5, `occluded=${m.occluded}`)
  // the eye cream is real pixels but under 1% of the picture, and unobstructed
  assert.ok(c.frameShare > 0 && c.frameShare < 0.01, `frameShare=${c.frameShare}`)
  assert.equal(c.occluded, 0); assert.deepEqual(c.blockedBy, [])
  // plain-language alarms, in a director's words
  assert.ok(r.warnings.includes(`第 0 帧：烛台挡住了模特的脸（约 ${Math.round(m.headOccluded * 100)}%），建议挪动机位或移开前景`), r.warnings.join('\n'))
  assert.ok(r.warnings.some((w) => /^第 0 帧：眼霜在画面里太小（不足 1%），第一眼可能看不清$/.test(w)), r.warnings.join('\n'))
  assert.equal(r.strict.fail, true)
  assert.ok(r.strict.issues.some((x) => x.id === 'model' && x.reason === 'headOccluded'))
  // every person × thing pair has a real 3D distance (metres), plus the nearest hand's reach
  assert.equal(r.pairs.length, 3)
  const pair = r.pairs.find((p) => p.person === 'model' && p.thing === 'cream')
  assert.ok(pair.distance > 1 && pair.distance < 2.5 && pair.reach > 0 && pair.reach < pair.distance, JSON.stringify(pair))
  assert.ok(r.topCamera && r.topCamera.lens === 35)
})

test('out-of-frame people and focus objects, fully or partly, are told apart and warned about', () => {
  const away = moved()
  const partial = structuredClone(away); partial.people.model.keys = [{ f: 0, at: [2.6, 2.3] }]
  let r = analyzeFrame(partial, 0, { width: 320, focus: ['cream'] })
  assert.equal(r.objects.model.outOfFrame, false); assert.equal(r.objects.model.partlyOut, true)
  assert.ok(r.objects.model.soloPx > 0)
  assert.ok(r.warnings.some((w) => /^第 0 帧：模特部分出了画面/.test(w)), r.warnings.join('\n'))
  assert.equal(r.strict.fail, false, 'a partly out model is a warning, not a --strict failure')
  const gone = structuredClone(away); gone.people.model.keys = [{ f: 0, at: [6, 2.5] }]
  r = analyzeFrame(gone, 0, { width: 320, focus: ['cream'] })
  assert.equal(r.objects.model.outOfFrame, true); assert.equal(r.objects.model.soloPx, 0)
  assert.ok(r.warnings.some((w) => /^第 0 帧：模特完全出了画面/.test(w)), r.warnings.join('\n'))
  assert.ok(!r.warnings.some((w) => /挡住了.*脸/.test(w)))
  assert.ok(r.strict.issues.some((x) => x.id === 'model' && x.reason === 'outOfFrame'))
  assert.equal(r.strict.fail, true)
  const missing = structuredClone(away); missing.things.cream.keys = [{ f: 0, at: [6, 0.9, 0.76] }]
  r = analyzeFrame(missing, 0, { width: 320, focus: ['cream'] })
  assert.equal(r.objects.cream.outOfFrame, true)
  assert.ok(r.warnings.some((w) => /^第 0 帧：眼霜完全出了画面，第一眼看不到$/.test(w)), r.warnings.join('\n'))
  assert.equal(r.strict.fail, true)
  assert.ok(r.strict.issues.some((x) => x.id === 'cream' && x.reason === 'outOfFrame'))
  assert.ok(!r.strict.issues.some((x) => x.id === 'cream' && x.reason === 'occluded'), 'gone is reported once, not also as hidden')
})

test('moving the camera right or carrying the candle away makes the face-blocking warning disappear', () => {
  assert.ok(analyzeFrame(dinner(), 0, { width: 320, focus: FOCUS }).warnings.some((w) => /烛台挡住了模特的脸/.test(w)))
  const right = analyzeFrame(rightCam(), 0, { width: 320, focus: FOCUS })
  assert.ok(right.objects.model.headOccluded < 0.4, `headOccluded=${right.objects.model.headOccluded}`)
  assert.ok(!right.objects.model.headBlockedBy.some((b) => b.id === 'candle'))
  assert.ok(!right.warnings.some((w) => /挡住了模特的脸/.test(w)), right.warnings.join('\n'))
  assert.equal(right.strict.fail, false)
  const clear = moved()
  for (const f of [0, 12, 24]) {
    const r = analyzeFrame(clear, f, { width: 320, focus: FOCUS })
    assert.ok(r.objects.model.headOccluded < 0.4, `f${f} headOccluded=${r.objects.model.headOccluded}`)
    assert.equal(r.objects.model.headBlockedBy.length, 0)
    assert.ok(!r.warnings.some((w) => /挡住了/.test(w)), `f${f}: ${r.warnings.join('\n')}`)
  }
})

test('compareShifts ranks a face-clearing camera first, and leaves an already clear shot where it is', () => {
  const s = dinner(), cs = compareShifts(s, 0, defaultShifts(), { focus: FOCUS })
  assert.equal(cs.ranked.length, 4)
  assert.equal(cs.best.id, 'right'); assert.equal(cs.best.rank, 1)
  assert.equal(cs.best.faceOccluded, 0)
  assert.ok(cs.original.faceOccluded >= 0.4, `original face=${cs.original.faceOccluded}`)
  assert.equal(cs.improved, true)
  assert.ok(cs.ranked.findIndex((x) => x.id === 'stay') > 0, 'the blocked original is not first')
  assert.ok(cs.ranked.every((x, i) => i === 0 || cs.ranked[i - 1].score <= x.score), 'ranked by ascending score')
  assert.ok(cs.ranked[0].objects.model.headOccluded === 0 || cs.ranked[0].objects.model.headOccluded < 0.4)
  // custom candidates: { at: [dx, dy, dz] } in camera terms (right, toward look, up), and bare triples
  const custom = compareShifts(s, 0, [{ label: '原机位', at: [0, 0, 0] }, { label: '右移 0.4 米', at: [0.4, 0, 0] }, { label: '抬高 0.3 米', at: [0, 0, 0.3] }], { focus: FOCUS })
  assert.equal(custom.best.label, '右移 0.4 米'); assert.equal(custom.improved, true)
  const arrays = compareShifts(s, 0, [[0, 0, 0], [0.4, 0, 0]], { focus: FOCUS })
  assert.equal(arrays.ranked[0].label, '右移 0.4 米'); assert.equal(arrays.ranked[0].offset[0], 0.4)
  // a wild move that clears the face by shrinking the subject to a speck is not a better camera
  const far = compareShifts(s, 0, [...defaultShifts(), { id: 'far', label: '右移 8 米', world: [8, 0, 0] }], { focus: FOCUS })
  assert.ok(far.ranked.findIndex((x) => x.id === 'stay') < far.ranked.findIndex((x) => x.id === 'far'), far.ranked.map((x) => `${x.id}:${x.score}`).join(' '))
  assert.ok(far.ranked.find((x) => x.id === 'far').shrink > 0.5)
  // once the candle is out of the way the original framing wins and no move is recommended
  const clear = compareShifts(moved(), 0, defaultShifts(), { focus: FOCUS })
  assert.equal(clear.original.faceOccluded, 0)
  assert.equal(clear.best.id, 'stay'); assert.equal(clear.improved, false)
  assert.ok(clear.ranked.every((x) => x.faceOccluded === 0))
})

test('a model walking toward the eye cream shortens the 3D distance on all three frames', () => {
  const s = dinner()
  assert.deepEqual(defaultFrames(s), [0, 12, 24])
  assert.deepEqual(defaultFrames({ frames: 1 }), [0])
  assert.deepEqual(defaultFrames({ frames: 2 }), [0, 1])
  assert.deepEqual(defaultFrames({ frames: 3 }), [0, 1, 2])
  assert.deepEqual(defaultFrames({ frames: 97 }), [0, 48, 96])
  const rs = [0, 12, 24].map((f) => analyzeFrame(s, f, { width: 320, focus: FOCUS }))
  const d = rs.map((r) => r.pairs.find((p) => p.person === 'model' && p.thing === 'cream').distance)
  assert.ok(d[0] > d[1] && d[1] > d[2], `distances ${d}`)
  assert.ok(d[0] - d[2] > 0.7, `distances ${d}`)
  assert.ok(rs.every((r) => r.pairs.length === 3 && r.pairs.every((p) => Number.isFinite(p.distance) && p.distance > 0)))
})

test('the dual sheet is a valid PNG: real camera on the left, top view with an arrow on the right, 4px gutters between', () => {
  const s = dinner(), frames = [0, 12, 24], W = 640, L = dualLayout(s, frames.length, W)
  assert.deepEqual({ w: L.width, h: L.height, panelW: L.panelW, panelH: L.panelH, gap: L.gap }, { w: 640, h: 542, panelW: 318, panelH: 178, gap: 4 })
  const buf = renderDualSheet(s, frames, { width: W })
  assert.ok(Buffer.isBuffer(buf)); assert.equal(buf.width, 640); assert.equal(buf.height, 542); assert.deepEqual(buf.frames, frames)
  const img = pngPixels(buf); assert.equal(img.w, 640); assert.equal(img.h, 542)
  // dark grey gutters: 4px between the two views, 4px between rows, untouched by either panel
  for (let y = 0; y < img.h; y++) for (let x = L.panelW; x < L.panelW + 4; x++) assert.deepEqual([...img.rgb.subarray((y * img.w + x) * 3, (y * img.w + x) * 3 + 3)], DUAL_BG)
  for (let r = 1; r < frames.length; r++) for (let y = r * (L.panelH + 4) - 4; y < r * (L.panelH + 4); y++) for (let x = 0; x < img.w; x++) assert.deepEqual([...img.rgb.subarray((y * img.w + x) * 3, (y * img.w + x) * 3 + 3)], DUAL_BG)
  // both halves are real pictures, neither black nor a single flat colour; only the top view carries the orange arrow
  const tc0 = topCamera(s, 0, L.panelW / L.panelH), cam0 = C.cameraAt(s, 0), q = C.project(tc0, L.panelW / L.panelH, cam0.at)
  for (let r = 0; r < frames.length; r++) {
    const y0 = r * (L.panelH + L.gap), left = panelStats(img, 0, y0, L.panelW, L.panelH), right = panelStats(img, L.panelW + L.gap, y0, L.panelW, L.panelH)
    for (const [name, st] of [['left', left], ['right', right]]) {
      assert.ok(st.max - st.min > 60, `${name} row ${r} is not flat: ${st.min}..${st.max}`)
      assert.ok(st.colors > 30, `${name} row ${r} has real detail: ${st.colors} greys`)
      assert.ok(st.max > 120 && st.min < 180, `${name} row ${r} is neither all black nor all white`)
    }
    assert.equal(left.orange, 0, 'the camera view itself has no orange marker')
    assert.ok(right.orange > 100, `top view row ${r} carries the orange arrow: ${right.orange}`)
    assert.ok(Math.abs(right.ox - q.u * L.panelW) < 16 && Math.abs(right.oy - q.v * L.panelH) < 16, `arrow at ${right.ox?.toFixed(1)},${right.oy?.toFixed(1)} near camera ${(q.u * L.panelW).toFixed(1)},${(q.v * L.panelH).toFixed(1)}`)
    assert.ok(right.oy < q.v * L.panelH, 'the arrow points up the top view, where the camera looks')
  }
  // no frames given: the default opening / middle / end sheet, same size
  const dflt = renderDualSheet(s, undefined, { width: 640 })
  assert.deepEqual(dflt.frames, [0, 12, 24]); assert.equal(dflt.width, 640); assert.equal(dflt.height, 542)
  // a narrower sheet scales both the PNG and the layout
  const small = dualLayout(s, 1, 320)
  assert.equal(small.width, 320); assert.equal(small.panelW, 158); assert.equal(small.height, small.panelH)
})

test('CLI previs writes the sheet and report, exits 3 under --strict for a blocked face, and 0 without --strict', () => {
  const dir = mkdtempSync(join(tmpdir(), 'previs-')), scene = join(dir, 'dinner.json'), run = (...a) => spawnSync(process.execPath, [CLAY, 'previs', ...a], { encoding: 'utf8' })
  writeFileSync(scene, JSON.stringify(dinner()))
  const out = join(dir, 'previs.png'), rep = join(dir, 'report.json')
  const r = run(scene, '-f', '0,12,24', '--focus', 'model,cream', '--suggest', '--strict', '-o', out, '--json', rep)
  assert.equal(r.status, 3, r.stderr || r.stdout)
  assert.ok(existsSync(out) && existsSync(rep))
  const img = pngPixels(readFileSync(out)); assert.equal(img.w, 640); assert.equal(img.h, 542)
  const report = JSON.parse(readFileSync(rep, 'utf8'))
  assert.equal(report.tool, 'clay-previs'); assert.deepEqual(report.frames.map((x) => x.f), [0, 12, 24]); assert.deepEqual(report.focus, ['model', 'cream'])
  assert.equal(report.sheet.width, 640); assert.equal(report.sheet.height, 542); assert.equal(report.sheet.gap, 4)
  assert.deepEqual(report.sheet.frames[0].right, { x: 322, y: 0, width: 318, height: 178 })
  const f0 = report.frames[0]
  assert.ok(f0.objects.model.headOccluded >= 0.4)
  assert.ok(f0.warnings.includes('第 0 帧：烛台挡住了模特的脸（约 60%），建议挪动机位或移开前景'), f0.warnings.join('\n'))
  assert.equal(f0.pairs.length, 3)
  assert.equal(f0.topCamera.lens, 35)
  assert.equal(report.strict.fail, true)
  assert.ok(report.strict.issues.some((x) => x.f === 0 && x.id === 'model' && x.reason === 'headOccluded'))
  // --suggest: candidates compared for every frame, the blocked opening has an unblocked winner
  assert.equal(report.suggest.length, 3); assert.equal(report.frames[0].suggest.best.id, 'right')
  assert.equal(report.frames[0].suggest.improved, true)
  assert.equal(report.frames[0].suggest.ranked[0].faceOccluded, 0)
  assert.ok(report.frames[0].suggest.original.faceOccluded >= 0.4)
  assert.match(r.stdout, /拍前复核/); assert.match(r.stdout, /烛台挡住了模特的脸/); assert.match(r.stdout, /推荐「右移 0\.4 米」/); assert.match(r.stdout, /严格检查没通过/)
  // no --strict: the same blocked scene exits 0, still writes both files, and defaults to opening / middle / end
  const rep2 = join(dir, 'report2.json'), r2 = run(scene, '--json', rep2, '-o', join(dir, 'default.png'))
  assert.equal(r2.status, 0, r2.stderr || r2.stdout)
  const report2 = JSON.parse(readFileSync(rep2, 'utf8'))
  assert.deepEqual(report2.frames.map((x) => x.f), [0, 12, 24])
  assert.equal(report2.suggest, undefined)
  assert.equal(report2.strict.fail, true)
  // --width resizes the whole sheet, not one view: 320 wide means two 158px views plus the 4px gutter
  const smallPng = join(dir, 'small.png'), rs = run(scene, '-f', '0', '--width', '320', '-o', smallPng)
  assert.equal(rs.status, 0, rs.stderr || rs.stdout)
  const small = pngPixels(readFileSync(smallPng))
  assert.equal(small.w, 320); assert.equal(small.h, 88)
  // bad frame numbers and unknown focus ids are refused before any render
  assert.equal(run(scene, '-f', '99').status, 2)
  assert.equal(run(scene, '--focus', 'nope').status, 2)
})

test('CLI previs returns 0 for the cleared shot: candle carried away, or camera moved right on the blocked frame', () => {
  const dir = mkdtempSync(join(tmpdir(), 'previs-')), run = (...a) => spawnSync(process.execPath, [CLAY, 'previs', ...a], { encoding: 'utf8' })
  const fixed = join(dir, 'fixed.json'), rep = join(dir, 'fixed.json.report'), out = join(dir, 'fixed.png')
  writeFileSync(fixed, JSON.stringify(moved()))
  const r = run(fixed, '--focus', 'model,cream', '--suggest', '--strict', '-o', out, '--json', rep)
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.ok(existsSync(out)); assert.equal(pngPixels(readFileSync(out)).h, 542)
  const report = JSON.parse(readFileSync(rep, 'utf8'))
  assert.equal(report.strict.fail, false); assert.deepEqual(report.warnings.filter((w) => /挡住了/.test(w)), [])
  assert.ok(report.frames.every((x) => x.objects.model.headOccluded < 0.4))
  assert.equal(report.frames[0].suggest.best.id, 'stay'); assert.equal(report.frames[0].suggest.improved, false)
  assert.match(r.stdout, /严格检查通过/); assert.match(r.stdout, /原机位已经够好/)
  // camera moved right: the same face is clear at the blocked frame, exit 0 with only that frame
  const right = join(dir, 'right.json'), rep2 = join(dir, 'right.json.report')
  writeFileSync(right, JSON.stringify(rightCam()))
  const r2 = run(right, '-f', '0', '--strict', '--focus', 'model,cream', '--json', rep2, '-o', join(dir, 'right.png'))
  assert.equal(r2.status, 0, r2.stderr || r2.stdout)
  const report2 = JSON.parse(readFileSync(rep2, 'utf8'))
  assert.equal(report2.frames.length, 1)
  assert.ok(report2.frames[0].objects.model.headOccluded < 0.4)
  assert.ok(report2.frames[0].warnings.every((w) => !/挡住了模特的脸/.test(w)))
  assert.equal(report2.strict.fail, false)
})
