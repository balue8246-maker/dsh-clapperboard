import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A cell pressed on the filmstrip now has three ways out: a short press, a smooth pull (scrub the playhead) or a quick
// left-right shake (lift the cell). The shake rule is a pure function, cbShake(samples, cellW), at the top of
// client/src/43-drag.js; samples are {t,x} in ms and px from the press to now, cellW is the pressed cell's width in px.
// The numbers were picked after measuring real pointer traces in a 1440x884 window (see the task's handback): a six-shot film's
// cells are 121px wide; the measured standard shake swung 46-52px per swing and reversed 3 times in ~267ms.
const drag = readFileSync(new URL('../client/src/43-drag.js', import.meta.url), 'utf8')
const strip = readFileSync(new URL('../client/src/40-strip.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../client/src/80-css.js', import.meta.url), 'utf8')

function load() {
  const start = drag.indexOf('const holdMs=400')
  const end = drag.indexOf('\n    function useCutDrag(', start)
  assert.ok(start >= 0 && end > start, 'holdMs and useCutDrag found in 43-drag.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${drag.slice(start, end)}\nreturn {holdMs,cbShake}`)()
}
const { holdMs, cbShake } = load()

// A phone-screen's cell width: a six-shot film in the real window, 121px per cell.
const CELL = 121
// offsets -> samples every `step` ms, x relative to 600 (the detector only looks at differences).
const wave = (offsets, step = 16) => offsets.map((x, i) => ({ t: i * step, x: 600 + x }))

test('strip shake: a cell still under the hand lifts after 0.4s, and a held cell is never mistaken for a shake', () => {
  assert.equal(holdMs, 400)
  assert.equal(cbShake(wave([0, 1, -1, 1, -1, 0, 1, 0, -1, 0, 1, 0]), CELL), false)
  assert.equal(cbShake(wave([0, 2, -1, 2, -2, 1, -1, 2, -2, 1, -1, 2, -2, 1, -1, 2]), CELL), false)
})

test('strip shake: a standard quick shake of a cell is a shake', () => {
  // 60Hz-ish: 3 reversals in 192ms, swings 30/58/56/54px, the whole shake 58px wide.
  const s = [0, 8, 18, 26, 30, 24, 12, 0, -12, -22, -28, -22, -10, 2, 14, 24, 28, 22, 10, -2, -14, -24, -26, -18, -6]
  assert.equal(cbShake(wave(s), CELL), true)
})

test('strip shake: a slow back-and-forth looking for a frame (300ms a swing) is not a shake', () => {
  // ±20px, a sample every 30ms, 10 samples (300ms) per swing: five swings, all amplitudes legal; only time rules
  // it out (the three reversals span 600ms, past the 450ms window).
  const s = [0]
  const legs = [[0, 20], [20, -20], [-20, 20], [20, -20], [-20, 20]]
  for (const [from, to] of legs) for (let i = 1; i <= 10; i++) s.push(from + (to - from) * i / 10)
  const samples = s.map((x, i) => ({ t: i * 30, x: 600 + x }))
  assert.equal(cbShake(samples, CELL), false, 'slow ±20px, 300ms a swing')
  // The measured slow trace from the real window: ±60px, 66ms samples, ~400ms a half-swing.
  const slow = [0, 10, 20, 30, 40, 50, 60, 50, 40, 30, 20, 10, 0, -10, -20, -30, -40, -50, -60, -50, -40, -30, -20, -10, 0,
    10, 20, 30, 40, 50, 60, 50, 40, 30, 20, 10, 0, -10, -20, -30, -40, -50, -60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60]
  assert.equal(cbShake(slow.map((x, i) => ({ t: i * 66, x: 600 + x })), CELL), false, 'measured slow trace')
})

test('strip shake: large swings (more than a cell wide) are not a shake', () => {
  // Fast (16ms a sample, 3 reversals in 352ms), but each swing is 180px: past one 121px cell.
  const s = [0, 30, 60, 90, 60, 30, 0, -30, -60, -90, -60, -30, 0, 30, 60, 90, 60, 30, 0, -30, -60, -90, -60]
  assert.equal(cbShake(wave(s), CELL), false)
  // The measured large-fast trace: ±90px at ~33ms a sample.
  const big = [0, 30, 60, 90, 60, 30, 0, -30, -60, -90, -60, -30, 0, 30, 60, 90, 60, 30, 0, -30, -60, -90]
  assert.equal(cbShake(big.map((x, i) => ({ t: i * 33, x: 600 + x })), CELL), false, 'measured large-fast trace')
})

test('strip shake: a one-way pull across the strip is not a shake', () => {
  assert.equal(cbShake(wave(Array.from({ length: 30 }, (_, i) => i * 10), 40), CELL), false)
  // ... nor is a pull that pauses on a frame and sets off again in the same direction
  assert.equal(cbShake(wave([0, 6, 12, 18, 24, 30, 30, 30, 36, 42, 48, 54, 60, 66, 72, 78, 84], 40), CELL), false)
})

test('strip shake: a 1-2px hand tremor is not a shake', () => {
  const s = [0, 1, -1, 2, -1.5, 1.5, -2, 2, -1, 1.5, -2, 1.5, -1, 2, -1.5, 1, -1, 2, -1.5, 1, 2, -1.5, 1.5, -1, 2, -1.5, 1, -1]
  assert.equal(cbShake(wave(s), CELL), false)
  // The measured tremor trace: ±2px, ~32ms a sample, 850ms long.
  const tremor = [0, 1, -1, 1.5, -1, 2, -1.5, 1, -1, 2, -1, 1.5, -1, 2, -1.5, 1, -1, 2, -1, 1.5, -1, 2, -1.5, 1, -1, 2, -1.5]
  assert.equal(cbShake(tremor.map((x, i) => ({ t: i * 32, x: 600 + x })), CELL), false, 'measured tremor trace')
})

test('strip shake: a standard shake sampled every 30ms (touchpad / low rate) is still a shake', () => {
  const s = [0, 12, 24, 28, 18, 6, -8, -20, -26, -16, -2, 12, 24, 28, 18, 4, -10, -22, -26, -14, 0, 12]
  assert.equal(cbShake(wave(s, 30), CELL), true)
  // The measured low-rate trace: ~46ms between samples (asked for 30ms), swings 26/50/50px, 3 reversals in 365ms.
  const measured = [0, 10, 24, 26, 16, -2, -18, -24, -14, 4, 20, 26, 16, 0, -16, -24, -14, 2, 18]
  const times = [0, 11.8, 61.8, 111.9, 161.8, 211.9, 260.2, 311.9, 359.9, 393.3, 428.3, 476.6, 526.9, 576.9, 628.7, 678.9, 728.5, 778.6]
  assert.equal(cbShake(measured.map((x, i) => ({ t: times[i], x: 600 + x })), CELL), true, 'measured low-rate trace')
})

test('strip shake: the measured standard traces of a real 1440x884 window', () => {
  // Real pointer events from the window (CDP mouse moves, ~33ms between samples), cell width 121px.
  const t1 = [0, 11.3, 44.7, 76.5, 111.4, 144.7, 178, 211.3, 244.5, 278, 311.3, 344.7, 377.7, 411.1, 444.7, 478, 511.4, 544.7]
  const x1 = [0, 12, 24, 18, 6, -8, -22, -16, -2, 14, 28, 20, 4, -12, -24, -18, -4, 10]
  assert.equal(cbShake(x1.map((x, i) => ({ t: t1[i], x: 600 + x })), CELL), true, 'standard shake: 4 reversals, swings 24/46/50/52, span 52')
  const t2 = [0, 11.1, 43.9, 77.7, 111, 144.3, 177.6, 210.9, 243.5, 275.7, 310.7, 342.4, 377.6, 411, 443.4, 477.6, 509, 544.4]
  const x2 = [0, 8, 16, 12, 0, -10, -16, -12, 2, 14, 18, 14, 2, -10, -16, -12, 0, 10]
  assert.equal(cbShake(x2.map((x, i) => ({ t: t2[i], x: 600 + x })), CELL), true, 'smaller shake: swings 16/32/34/30, span 34')
  // With the films rail open (1440x884) the six cells are 80px wide; the same measured standard shake (max swing 52px)
  // is still a shake there: half a cell is 40px, and the 8px allowance + the 56px floor for small cells cover it.
  assert.equal(cbShake(x1.map((x, i) => ({ t: t1[i], x: 600 + x })), 80), true, 'rail open: 80px cells')
})

test('strip shake: the bounds are about half a cell a swing (capped at one cell) and one cell overall', () => {
  // ±45px around the press: 90px swings are under one 121px cell but over half a cell (60.5 + 8), and the whole
  // weave is 90px wide -> not a shake; a ±25px weave (50px swings, 50px wide) is.
  const wide = wave([0, 15, 30, 42, 45, 30, 15, 0, -15, -30, -42, -45, -30, -15, 0, 15, 30, 42, 45, 30, 15, 0, -15, -30, -42, -45, -30, -15, 0])
  assert.equal(cbShake(wide, CELL), false)
  const fit = wave([0, 8, 16, 22, 25, 16, 8, 0, -8, -16, -22, -25, -16, -8, 0, 8, 16, 22, 25, 16, 8, 0, -8, -16, -22, -25, -16, -8, 0])
  assert.equal(cbShake(fit, CELL), true)
  // Three reversals need three turns: a right-left-right that stops at the last peak is only two.
  assert.equal(cbShake(wave([0, 10, 20, 24, 10, -8, -20, -8, 8, 16, 18]), CELL), false)
  // The hand does not shrink with a small cell: 44px cells (口袋里的鲸's 24 shots, 40px a second under the 44px floor)
  // take a swing up to one cell (44px), not half of it — ±20px (40px swings) is a shake there, ±30px (60px) is not.
  // On a 121px cell the same ±30px is 60px a swing: under half + 8, so it still is one.
  const small = wave([0, 8, 12, 6, -6, -12, -6, 6, 12, 6, -6, -12, -6, 6, 12, 6, -6, -12, -6, 6])
  assert.equal(cbShake(small, 44), true)
  assert.equal(cbShake(small, 121), true)
  const wider = wave([0, 12, 20, 12, 0, -12, -20, -12, 0, 12, 20, 12, 0, -12, -20, -12, 0, 12, 20, 12, 0, -12, -20])
  assert.equal(cbShake(wider, 44), true, '40px swings on a 44px cell: under one cell')
  assert.equal(cbShake(wider, 121), true, 'the same 40px swings on a 121px cell')
  const tooWide = wave([0, 16, 30, 18, 0, -18, -30, -18, 0, 18, 30, 18, 0, -18, -30, -18, 0, 18, 30, 18, 0, -18, -30])
  assert.equal(cbShake(tooWide, 44), false, '60px swings on a 44px cell: past one cell')
  assert.equal(cbShake(tooWide, 121), true, '60px swings on a 121px cell: about half a cell')
})

test('strip shake: the drag hook and the strip are wired to the shake, the hold and the scrub path', () => {
  // A press starts the 0.4s hold timer and the sample trail; past 5px it becomes a scrub (no hold timer), and a shake
  // puts the playhead back where the press was before lifting with the pop.
  assert.match(drag, /samples:\[\{t:performance\.now\(\),x:e\.clientX\}\],moved:false/)
  assert.match(drag, /p\.timer=setTimeout\(\(\)=>lift\(p\),holdMs\)/)
  assert.match(drag, /Math\.hypot\(e\.clientX-p\.x0,e\.clientY-p\.y0\)>5\)\{p\.moved=true;clearTimeout\(p\.timer\);return 'scrub'\}/)
  assert.match(drag, /if\(cbShake\(p\.samples,p\.w\)\)\{seek\(p\.f0\);lift\(p,true\);return 'lift'\}/)
  assert.match(drag, /return p\.moved\?'scrub':'click'/)
  // The strip turns that scrub into the same seek its grip uses, drops out of scrub when the shake lifts the cell,
  // and shows the pop class on the lifted cell.
  assert.match(strip, /if\(how==='lift'\)\{held\.current=false;return\}/)
  assert.match(strip, /if\(how==='scrub'\)held\.current=true/)
  assert.match(strip, /if\(held\.current\)\{if\(f!==frame\)seek\(f\)\}/)
  assert.ok(strip.includes("dg.d.pop?' cb-cut-pop':''"), 'the lifted cell wears the pop class')
  assert.match(strip, /dg\.down\(e,f\)/)
  // The pop is a short animation and the page's reduced-motion rule turns animations off; the cell cursor says pull.
  assert.match(css, /@keyframes cb-cut-pop\{/)
  assert.match(css, /\.cb-cell\.cb-cut-lift\.cb-cut-pop\{animation:cb-cut-pop 200ms/)
  assert.match(css, /prefers-reduced-motion:reduce\)\{\*\{animation:none!important;transition:none!important\}\}/)
  assert.match(css, /\.cb-cell\{cursor:ew-resize\}/)
  assert.match(css, /\.cb-film:has\(\.cb-cut-lift\) \.cb-cell\{cursor:grabbing\}/)
})
