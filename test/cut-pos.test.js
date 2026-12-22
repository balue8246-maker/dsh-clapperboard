import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// When his cut first comes up over the director's cut (a trim handle, the + beat, a take, a move, a shelf clip dropped
// in), where does its playhead start? Not from whatever position an earlier cut left behind: from the frame on screen
// in the director's cut, carried into the cut that is coming up. cbCutPos(frame, clips, shots, label) is that rule, a
// pure function at the top of client/src/42-cut.js; it is what useCut's edit()/trial path calls the moment there is no
// cut of his up yet. The numbers use a film of six 48-frame shots (s0 0..47, s1 48..95, ..., s5 240..287).
const cut = readFileSync(new URL('../client/src/42-cut.js', import.meta.url), 'utf8')
const drag = readFileSync(new URL('../client/src/43-drag.js', import.meta.url), 'utf8')
const takes = readFileSync(new URL('../client/src/48-takes.js', import.meta.url), 'utf8')

function load() {
  const start = cut.indexOf('function cbCutPos(')
  const end = cut.indexOf('\n    function useCut(', start)
  assert.ok(start >= 0 && end > start, 'cbCutPos and useCut found in 42-cut.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${cut.slice(start, end)}\nreturn {cbCutPos}`)()
}
const { cbCutPos } = load()

const LABEL = 'v3'
const SHOTS = Array.from({ length: 6 }, (_, i) => ({ id: 's' + i, start: i * 48, end: (i + 1) * 48 }))
const base = () => SHOTS.map((s) => ({ key: s.id, shot: s.id, version: LABEL, start: s.start, full: 48, in: 0, out: 48, hold: 0 }))
const total = (clips) => clips.reduce((a, c) => a + (c.out - c.in) + (c.hold || 0), 0)
const segAt = (clips, at) => {
  let x = 0
  for (const c of clips) {
    const end = x + (c.out - c.in) + (c.hold || 0)
    if (at >= x && at < end) return { c, at: x }
    x = end
  }
  return null
}

test('cut pos: a cut in the director order starts on the very frame that was on screen', () => {
  const clips = base()
  // Frame 23 (press in s0), frame 100 (s2), the last frame of s5: all stay themselves when the cut is the director's.
  for (const f of [0, 23, 47, 48, 100, 191, 240, 287]) assert.equal(cbCutPos(f, clips, SHOTS, LABEL), f, `frame ${f}`)
})

test('cut pos: in a trimmed clip the frame stays where it was; a frame trimmed off is clamped into that same clip', () => {
  // s0 trimmed to 0..35 (right handle pulled left 12 frames); the rest as the director has them.
  const right = base()
  right[0].out = 36
  assert.equal(cbCutPos(23, right, SHOTS, LABEL), 23, 'inside the trimmed clip')
  assert.equal(cbCutPos(0, right, SHOTS, LABEL), 0, 'frame 0 stays 0')
  assert.equal(cbCutPos(35, right, SHOTS, LABEL), 35, 'last kept frame')
  assert.equal(cbCutPos(40, right, SHOTS, LABEL), 35, 'trimmed off the end: the playhead stays on that cell, at its last frame')
  assert.equal(cbCutPos(47, right, SHOTS, LABEL), 35)
  assert.equal(cbCutPos(60, right, SHOTS, LABEL), 36 + 12, 's1 follows at 36')
  // s0 with its head trimmed 10 frames (in 10, out 48): local frame 23 is 13 in the cut.
  const left = base()
  left[0].in = 10
  assert.equal(cbCutPos(23, left, SHOTS, LABEL), 13)
  assert.equal(cbCutPos(0, left, SHOTS, LABEL), 0, 'trimmed off the head: first frame of the cell')
  assert.equal(cbCutPos(60, left, SHOTS, LABEL), 38 + 12)
})

test('cut pos: a move keeps the frame on the shot that was showing, wherever that shot landed', () => {
  // s0 dragged to the 4th place: [s1, s2, s3, s0, s4, s5]; the frame 23 he was on is now at 3*48+23.
  const moved = base()
  const [s0] = moved.splice(0, 1)
  moved.splice(3, 0, s0)
  assert.equal(cbCutPos(23, moved, SHOTS, LABEL), 3 * 48 + 23, 's0 at index 3')
  assert.equal(cbCutPos(190, moved, SHOTS, LABEL), 2 * 48 + (190 - 144), 's3 at index 2')
  assert.equal(cbCutPos(5, moved, SHOTS, LABEL), 144 + 5)
})

test('cut pos: a beat and a shelf clip shift the frames after them; what is on screen is still the same frame', () => {
  // Beat of 12 frames after s0.
  const beat = base()
  beat[0].hold = 12
  assert.equal(cbCutPos(23, beat, SHOTS, LABEL), 23)
  assert.equal(cbCutPos(60, beat, SHOTS, LABEL), 48 + 12 + 12, 's1 starts after the beat')
  // A shelf clip of 72 frames inserted after s0: s1..s5 move right by 72.
  const shelf = base()
  shelf.splice(1, 0, { key: 'shelf-sh1-1', shelf: 'sh1', src: 'shelf.media/sh1', start: 0, full: 72, in: 0, out: 72, hold: 0 })
  assert.equal(cbCutPos(23, shelf, SHOTS, LABEL), 23)
  assert.equal(cbCutPos(48, shelf, SHOTS, LABEL), 48 + 72, 's1 first frame, after the shelf clip')
  assert.equal(cbCutPos(100, shelf, SHOTS, LABEL), 48 + 72 + 48 + (100 - 96), 's2 frame 100, after the shelf clip')
  const at = cbCutPos(100, shelf, SHOTS, LABEL)
  const seg = segAt(shelf, at)
  assert.equal(seg.c.shot, 's2')
  assert.equal(at - seg.at, 4)
})

test('cut pos: a clip from another take keeps the same place in the shot, clamped to what that take has left', () => {
  // s2 replaced by a take that starts at frame 60 of the old version and is 30 frames long.
  const other = base()
  other[2] = { ...other[2], version: 'v2', start: 60, full: 30, in: 0, out: 30 }
  assert.equal(cbCutPos(100, other, SHOTS, LABEL), 2 * 48 + 4, '4 frames into s2')
  assert.equal(cbCutPos(140, other, SHOTS, LABEL), 2 * 48 + 29, 'past the end of the other take: its last frame')
  assert.equal(cbCutPos(50, other, SHOTS, LABEL), 50, 'other shots untouched')
})

test('cut pos: nothing to map falls back to the frame clamped into the cut, never to a stale position', () => {
  assert.equal(cbCutPos(0, [], SHOTS, LABEL), 0, 'no clips')
  // A frame on no shot (before the first shot of the film): its place in time, clamped.
  const clips = base()
  assert.equal(cbCutPos(3, clips, [{ id: 's0', start: 10, end: 58 }, ...SHOTS.slice(1)], LABEL), 3)
  assert.equal(cbCutPos(9999, clips, SHOTS, LABEL), total(clips) - 1)
  assert.equal(cbCutPos(10, clips, [], LABEL), Math.min(10, total(clips) - 1))
})

test('cut pos: every way into a cut goes through the one from-none branch, and undo back to none puts the frame back', () => {
  // useCut: starts() is the one place that sets the playhead for a cut coming up; edit() calls it when no cut is up
  // (with an explicit target for a landed cell / a chosen take), the trim trial calls it, and adoption from Host too.
  assert.match(cut, /function cbCutPos\(frame,clips,shots,label\)/)
  assert.match(cut, /function starts\(next,at\)\{[\s\S]*?origin\.current=frame[\s\S]*?cbCutPos\(frame,next,shots,label\)/)
  assert.match(cut, /function edit\(next,at\)\{[\s\S]*?if\(!clips\)starts\(next,at\)/)
  assert.match(cut, /function trialTo\(next\)\{\s*if\(next&&!clips\)\{starts\(next\);setMine\(true\)\}\s*setTrial\(next\)\s*\}/)
  assert.match(cut, /setTrial:trialTo/)
  // Undo leaving no cut: the position is cleared and the frame captured on the way in comes back.
  assert.match(cut, /if\(!next\)\{[\s\S]*?origin\.current[\s\S]*?setPos\(0\)[\s\S]*?seek\(back\)/)
  // The entries: trim (trial + edit), + beat (edit), move (edit + place), take (edit), shelf (edit).
  assert.match(drag, /cut\.setTrial\(next\)/)
  assert.match(drag, /cut\.edit\(changed\)/)
  assert.match(drag, /cut\.edit\(b\.map\(\(x,k\)=>k===i\?\{\.\.\.x,hold:n\}:x\)\)/)
  assert.match(drag, /cut\.edit\(next,cutStart\(next,to\)\)/)
  assert.match(takes, /cut\.edit\(next,cutStart\(next,i\)\)/)
  assert.match(cut, /ct\.edit\(next\)[\s\S]*?return true/)
})
