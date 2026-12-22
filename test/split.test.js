import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The three columns' widths and the shell's class, as shipped (client/src/32-split.js).
const src = await readFile(new URL('../client/src/32-split.js', import.meta.url), 'utf8')
function columns(saved = {}) {
  const part = src.slice(src.indexOf('const SPLIT_KEY='), src.indexOf('const splitVars='))
  const store = new Map([['cb-split-layout', JSON.stringify({ slim: 1, ...saved })]])
  const localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  const limit = (x, a, b) => Math.min(b, Math.max(a, x))
  return new Function('localStorage', 'limit', 'store', part + '\nreturn {arrange,splitClass,lay,RAIL_SLIM,flipRail,pullRail,pullChat,saveLay,store}')(localStorage, limit, store)
}
const film = { id: 'f', latest: 'v2', director: { id: 's' } }

test('split: between slim and a list the shell class differs, so a drag repaints before he lets go', () => {
  const c = columns()
  const slim = c.splitClass(c.arrange(1160, film, true), film)
  c.lay.railW = 240
  const list = c.splitClass(c.arrange(1160, film, true), film)
  assert.match(slim, /cb-split-slim/)
  assert.doesNotMatch(list, /cb-split-slim/)
  assert.notEqual(slim, list)
  // two list widths are the same picture: only the CSS variables move, nothing is redrawn
  c.lay.railW = 260
  assert.equal(c.splitClass(c.arrange(1160, film, true), film), list)
})

test('split: 放大 folds both columns and the same switch brings them back', () => {
  const c = columns()
  const before = c.arrange(1160, film, true)
  c.lay.focus = true
  const big = c.arrange(1160, film, true)
  assert.equal(big.focus, true)
  assert.equal(big.rail, 0)
  assert.equal(big.chat, 0)
  c.lay.focus = false
  assert.deepEqual(c.arrange(1160, film, true), before)
  assert.match(src, /big:\{on:!!E\.focus,toggle:toggleFocus\}/)
})

test('split: a film nobody directs gives the whole width to the picture; choosing a director brings the column', () => {
  const c = columns(), none = { id: 'g', latest: 'v1' }
  const alone = c.arrange(1160, none, false), led = c.arrange(1160, film, true)
  assert.equal(alone.chat, 0)
  assert.equal(alone.drawer, false)
  assert.equal(led.chat >= 320, true)
  assert.match(c.splitClass(alone, none), /cb-split-alone/)
  assert.doesNotMatch(c.splitClass(led, film), /cb-split-alone/)
})

// The shell's own width at a window of 1000 (DSH's sidebar folded), 1100, 1200 and 1440 (sidebar 280).
const at = { 1000: 944, 1100: 820, 1200: 920, 1440: 1160 }
// The picture is the board without its padding.
const picture = E => E.avail - 8 - (E.chatOn && !E.drawer ? 8 + E.chat : 8) - E.rail - 12

test('split: a tight window with the director open puts the slim films column away; either one changing brings it back', () => {
  const c = columns()
  const open = c.arrange(at[1000], film, true)
  assert.equal(open.rail, 0)
  assert.equal(open.drawer, false)
  assert.equal(picture(open), 596)
  c.lay.chatOpen = false
  assert.equal(c.arrange(at[1000], film, true).rail, 100, 'the director closed')
  c.lay.chatOpen = true
  assert.equal(c.arrange(at[1000], film, true).rail, 0, 'and opened again')
  assert.equal(c.arrange(1044, film, true).rail, 100, 'wide enough for both')
  assert.equal(picture(c.arrange(1044, film, true)), 596)
  const wide = c.arrange(at[1440], film, true)
  assert.deepEqual([wide.rail, wide.chat, wide.drawer, !!wide.tight], [100, 325, false, false], '1440 as before')
  assert.equal(c.lay.railOpen, true, 'nothing of this is taken for his own choice')
  // a film nobody directs has no such column to make room for
  assert.equal(c.arrange(at[1000], { id: 'g' }, false).rail, 100)
})

test('split: between tight and 1440 the picture never falls under 596 unless the director is at his least already', () => {
  const c = columns()
  for (let w = 768; w <= 1400; w++) {
    const E = c.arrange(w, film, true)
    if (picture(E) < 596) assert.deepEqual([E.rail, E.chat], [0, 320], 'at ' + w)
  }
})

test('split: where the director is a drawer the films are away, open or closed, and the picture does not move', () => {
  const c = columns()
  for (const w of [768, at[1100], 831]) {
    c.lay.chatOpen = true; c.lay.drawer = false
    const shut = c.arrange(w, film, true)
    assert.deepEqual([shut.drawer, shut.rail], [true, 0], 'closed at ' + w)
    c.lay.drawer = true
    assert.deepEqual(c.arrange(w, film, true), shut, 'open at ' + w)
    // folded in a wider window before: here it is a closed drawer all the same
    c.lay.chatOpen = false; c.lay.drawer = false
    assert.equal(c.arrange(w, film, true).rail, 0, 'folded at ' + w)
  }
  assert.equal(c.lay.railOpen, true)
  // his own choice stands, open and closed, and the same button takes it back
  c.lay.chatOpen = true
  c.flipRail(c.arrange(at[1100], film, true))
  c.lay.pin = false
  for (const open of [false, true]) { c.lay.drawer = open; assert.equal(c.arrange(at[1100], film, true).rail, 100) }
  c.flipRail(c.arrange(at[1100], film, true))
  assert.equal(c.arrange(at[1100], film, true).rail, 0)
  assert.equal(c.arrange(at[1440], film, true).rail, 100)
  // a film nobody directs keeps its films column
  assert.equal(c.arrange(at[1100], { id: 'g' }, false).rail, 100)
})

test('split: 我的片子 in a tight window brings the slim column out beside the director, and it stays by his choice', () => {
  const c = columns({ railW: 248 })
  c.flipRail(c.arrange(at[1000], film, true))
  let E = c.arrange(at[1000], film, true)
  assert.deepEqual([E.rail, E.drawer], [100, true], 'the director steps aside as a drawer, not the picture')
  c.lay.pin = false // the window changed size
  assert.equal(c.arrange(at[1000], film, true).rail, 100, 'still out')
  c.lay.chatOpen = false; c.lay.chatOpen = true
  assert.equal(c.arrange(at[1000], film, true).rail, 100, 'the director closed and opened: still out')
  c.saveLay()
  assert.equal(columns(JSON.parse(c.store.get('cb-split-layout'))).arrange(at[1000], film, true).rail, 100, 'and after a reload')
  c.flipRail(c.arrange(at[1000], film, true))
  assert.equal(c.arrange(at[1000], film, true).rail, 0, 'the same button puts it away')
  assert.equal(c.lay.railW, 248, 'the list he had in a wide window is untouched')
  assert.equal(c.arrange(1400, film, true).rail, 248)
})

test('split: with his films out in a tight window the director stays a drawer at every width, until he presses again', () => {
  const c = columns()
  c.flipRail(c.arrange(at[1200], film, true))
  assert.deepEqual([c.lay.keep, c.lay.chatOpen], [true, true])
  c.lay.pin = false // the window changes size
  for (let w = 768; w < 1044; w++) {
    const E = c.arrange(w, film, true)
    assert.deepEqual([E.rail, E.drawer], [100, true], 'at ' + w)
    c.lay.drawer = true
    assert.deepEqual(c.arrange(w, film, true), E, 'opening it moves nothing at ' + w)
    c.lay.drawer = false
    if (w >= at[1100]) assert.ok(picture(E) >= 596, 'at ' + w)
  }
  assert.equal(c.arrange(1044, film, true).drawer, false, 'wide enough for both: a column again')
  // folded by hand he is not brought back, and there is nothing to make a drawer of
  c.lay.chatOpen = false
  assert.deepEqual([c.arrange(at[1200], film, true).rail, c.arrange(at[1200], film, true).drawer], [100, false])
  c.lay.chatOpen = true
  c.flipRail(c.arrange(at[1200], film, true))
  const back = c.arrange(at[1200], film, true)
  assert.deepEqual([back.rail, back.drawer, back.chat], [0, false, 320])
})

test('split: touching the edge of a column that gave way by itself puts nothing away for good', () => {
  const c = columns(), E0 = c.arrange(at[1000], film, true)
  const was = { railOpen: c.lay.railOpen, pin: c.lay.pin, keep: c.lay.keep, railW: c.lay.railW }
  const pull = raw => c.pullRail(raw, E0, 112, was, film)
  pull(1)
  assert.equal(c.arrange(at[1440], film, true).rail, 100)
  pull(90)
  assert.equal(c.arrange(at[1000], film, true).rail, 100, 'pulled out: there')
  pull(10)
  assert.equal(c.arrange(at[1000], film, true).rail, 0, 'and let go back: as it was')
  assert.equal(c.arrange(at[1440], film, true).rail, 100)
  // one that is there and is pushed away is his choice, in any window
  const wide = c.arrange(at[1440], film, true)
  c.pullRail(10, wide, 400, was, film)
  assert.equal(c.arrange(at[1440], film, true).rail, 0)
})

test('split: folding the director in a wide window chooses no width for him; a width he pulled to stays', () => {
  const c = columns(), was = { chatW: c.lay.chatW }
  for (const raw of [330, 300, 200]) c.pullChat(raw, 552, was)
  assert.deepEqual([c.lay.chatOpen, c.lay.chatW], [false, 0])
  c.lay.chatOpen = true
  assert.equal(picture(c.arrange(at[1000], film, true)), 596)
  assert.equal(c.arrange(at[1440], film, true).chat, 325)
  c.pullChat(400, 552, was)
  assert.equal(c.arrange(at[1440], film, true).chat, 400)
  c.pullChat(100, 552, { chatW: 400 })
  c.lay.chatOpen = true
  assert.equal(c.arrange(at[1440], film, true).chat, 400)
})
