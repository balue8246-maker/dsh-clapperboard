import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The page polls film / films / inbox / cards / story / cut. An answer that is field-for-field the same as the one on
// screen must not be set as state (no redraw); any field that changed must be. That one decision is pollSame(), read
// here out of client/src/10-library.js so this runs the same code the page is built from.
async function loadPollSame() {
  const text = await readFile(new URL('../client/src/10-library.js', import.meta.url), 'utf8')
  const start = text.indexOf('function pollSame(a,b)')
  assert.ok(start >= 0, 'pollSame() is in client/src/10-library.js')
  let i = text.indexOf('{', start), depth = 0
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) break
  }
  assert.ok(depth === 0, 'pollSame() closes')
  // eslint-disable-next-line no-new-func
  return new Function(text.slice(start, i + 1) + '\nreturn pollSame')()
}

const pollSame = await loadPollSame()
// What every caller does with the answer: same → keep the old state; anything else → set the new answer.
const updates = (prev, next) => !pollSame(prev, next)

// One poll answer as GET film gives it: nested rows, arrays, strings, numbers, booleans, nulls.
const answer = () => ({
  film: { id: 'fm1', title: '海边来信', seen: 'v03', state: 'active', latest: { label: 'v03', at: '2026-01-01T00:00:00.000Z' } },
  versions: [
    { label: 'v03', fps: 24, frames: 288, size: [1920, 1080], video: 'api/clapperboard.video?film=fm1&version=v03',
      decide: [{ id: 'd1', q: '怎么改', options: [{ label: 'A', shot: 's0' }, { label: 'B', shot: 's1' }] }], changed: [] },
    { label: 'v02', fps: 24, frames: 288, size: [1920, 1080], video: null, decide: [], changed: [] },
  ],
  notes: [
    { id: 'n1', kind: 'frame', version: 'v03', frame: 3, state: 'draft', comment: '这里再亮一点', strokes: [[1, 2], [3, 4]], shot: { id: 's0' } },
    { id: 'n2', kind: 'mark', version: 'v03', frame: 7, state: 'draft', shot: null, thread: [] },
  ],
})

function paths(value, at = []) {
  if (Array.isArray(value)) return value.length ? value.flatMap((v, i) => paths(v, [...at, i])) : [at]
  if (value && typeof value === 'object') return Object.keys(value).flatMap(k => paths(value[k], [...at, k]))
  return [at]
}
function clone(x) { return JSON.parse(JSON.stringify(x)) }
function setAt(obj, path, value) {
  let at = obj
  for (const k of path.slice(0, -1)) at = at[k]
  at[path.at(-1)] = value
}

test('pollSame: the same answer (same reference, an equal copy, keys in another order) is no update', () => {
  const a = answer()
  assert.equal(pollSame(a, a), true, 'same reference: no update')
  assert.equal(pollSame(a, answer()), true, 'a fresh but field-for-field equal answer: no update')
  assert.equal(pollSame(a, JSON.parse(JSON.stringify(a))), true, 'JSON round trip: no update')
  assert.equal(updates(a, answer()), false, 'updates() says keep the old state')
  // Rebuilding every object with its keys in the opposite order is the same fields, just another order.
  const rev = x => Array.isArray(x) ? x.map(rev) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).reverse().map(k => [k, rev(x[k])])) : x
  assert.equal(pollSame(a, rev(a)), true, 'same fields in another key order: no update')
  assert.equal(pollSame(null, null), true)
  assert.equal(pollSame(0, 0), true)
  assert.equal(pollSame(undefined, undefined), true)
})

test('pollSame: changing any one field (at any depth) is an update', () => {
  const a = answer()
  const leafPaths = paths(a)
  assert.ok(leafPaths.length > 30, 'the fixture has fields at several depths (' + leafPaths.length + ')')
  for (const path of leafPaths) {
    const b = clone(a)
    let at = b
    for (const k of path.slice(0, -1)) at = at[k]
    const was = at[path.at(-1)]
    at[path.at(-1)] = typeof was === 'number' ? was + 1
      : typeof was === 'string' ? (was.endsWith('x') ? was.slice(0, -1) : was + 'x')
      : typeof was === 'boolean' ? !was
      : 'now something else'
    assert.notEqual(JSON.stringify(b), JSON.stringify(a), 'mutation is real: ' + path.join('.'))
    assert.equal(pollSame(a, b), false, 'field changed → update: ' + path.join('.'))
    assert.equal(updates(a, b), true, 'updates() says set the new answer: ' + path.join('.'))
  }
})

test('pollSame: a field added, removed, a row added or moved, or a type changed is an update', () => {
  const a = answer()
  const add = clone(a); add.extra = 1
  assert.equal(pollSame(a, add), false, 'extra field')
  const del = clone(a); delete del.film.title
  assert.equal(pollSame(a, del), false, 'missing field')
  const row = clone(a); row.notes.push({ id: 'n3' })
  assert.equal(pollSame(a, row), false, 'one more row')
  const gone = clone(a); gone.notes.pop()
  assert.equal(pollSame(a, gone), false, 'one row fewer')
  const moved = clone(a); moved.versions.reverse()
  assert.equal(pollSame(a, moved), false, 'same rows in another order')
  const type = clone(a); type.film.seen = false
  assert.equal(pollSame(a, type), false, 'field type changed')
  const nul = clone(a); nul.versions[1].video = 'api/clapperboard.video?film=fm1&version=v02'
  assert.equal(pollSame(a, nul), false, 'null became a value')
  assert.equal(pollSame([1, 2], [1, 2, 3]), false)
  assert.equal(pollSame([1, 2], { 0: 1, 1: 2 }), false)
  assert.equal(pollSame(0, false), false)
  assert.equal(pollSame(null, []), false)
})

// ---- 定稿卡：回包逐字段相同也要做「本地猜测」的和解 ------------------------------------------------
// CastEntry keeps a local guess (`mine`) until Host's cards answer agrees with it. A quiet poll that brings the same list
// as before used to return before settling that guess, so a stale {locked:null} could keep covering another tab's pick.
// cardsAnswer()/cardMineSettled() are read out of client/src/25-cards.js and run here against pollSame().
async function loadCardHelpers() {
  const text = await readFile(new URL('../client/src/25-cards.js', import.meta.url), 'utf8')
  const start = text.indexOf('function cardMineSettled(')
  assert.ok(start >= 0, 'cardMineSettled() is in client/src/25-cards.js')
  const end = text.indexOf('// A pick on a card as its chip', start)
  assert.ok(end > start, 'the helpers sit before castKey')
  // eslint-disable-next-line no-new-func
  return new Function('pollSame', text.slice(start, end) + '\nreturn {cardMineSettled,cardsAnswer}')(pollSame)
}
const { cardMineSettled, cardsAnswer } = await loadCardHelpers()

const cardsList = () => [
  { id: 'c1', name: '阿禾', round: 1, locked: null },
  { id: 'c2', name: '窗边', round: 1, locked: { n: 1, round: 1, noteId: 'n2' } },
  { id: 'c3', name: '微光', round: 1, locked: null },
]

test('cardsAnswer: an unchanged list still settles the local guess (the slow-network withdraw case)', () => {
  const cards = cardsList()
  // The page picked c1, withdrew it locally ({locked:null}), then the first GET cards (already in flight) comes back
  // exactly as it was before: same list. The guess must still be settled — previously this answer returned early.
  const prev = { cards, mine: { c1: { locked: null } } }
  const next = cardsAnswer(prev, cardsList(), false)
  assert.deepEqual(next.mine, {}, 'the {locked:null} guess is settled by the same answer from Host')
  assert.notEqual(next.mine, prev.mine, 'mine changed → it must be set')
  assert.equal(next.cards, prev.cards, 'the cards list itself is unchanged (same reference kept)')
  assert.equal(next.changed, true, 'changed → setState (mine only)')
  // A second identical answer, now that mine is settled, changes nothing: no setState.
  const again = cardsAnswer({ cards: next.cards, mine: next.mine }, cardsList(), false)
  assert.equal(again.changed, false, 'same answer, guess already settled → no setState')
  assert.equal(again.cards, next.cards)
  assert.equal(again.mine, next.mine, 'same mine object when nothing was removed')
})

test('cardsAnswer: a forced load (after an action) takes the answer even when it is the same list', () => {
  const cards = cardsList()
  const prev = { cards, mine: {} }
  const forced = cardsAnswer(prev, cardsList(), true)
  assert.equal(forced.changed, true, 'after an action the answer is always taken')
  assert.notEqual(forced.cards, prev.cards, 'forced: new list object')
  assert.deepEqual(forced.mine, {}, 'mine still settled (nothing to remove)')
})

test('cardsAnswer: a real change from another tab shows once the guess is settled', () => {
  const c0 = cardsList()
  // A: chose c1 then withdrew; force load settles the guess against the unchanged list.
  const settled = cardsAnswer({ cards: c0, mine: { c1: { locked: null } } }, cardsList(), true)
  assert.deepEqual(settled.mine, {})
  // B: another tab picks c3 (a card this page never touched).
  const c1 = cardsList().map(c => c.id === 'c3' ? { ...c, locked: { n: 0, round: 1, noteId: 'n9' } } : c)
  const seen = cardsAnswer({ cards: settled.cards, mine: settled.mine }, c1, false)
  assert.equal(seen.changed, true)
  assert.equal(seen.cards, c1, 'the newly picked list is taken')
  assert.deepEqual(seen.mine, {}, 'no local guess left to cover it')
  // B picks another option on the same card c3: the settled page follows it too.
  const c2 = cardsList().map(c => c.id === 'c3' ? { ...c, locked: { n: 2, round: 1, noteId: 'n10' } } : c)
  const moved = cardsAnswer({ cards: seen.cards, mine: seen.mine }, c2, false)
  assert.equal(moved.changed, true)
  assert.equal(moved.cards, c2)
})

test('cardMineSettled: drops only guesses Host agrees with; same object when nothing changes', () => {
  const all = cardsList()
  const empty = {}
  assert.equal(cardMineSettled(empty, all), empty, 'empty stays the same object')
  const mine = { c1: { locked: { n: 0, round: 1 } }, c3: { locked: null } }
  const out = cardMineSettled(mine, all)
  assert.deepEqual(out, { c1: { locked: { n: 0, round: 1 } } }, 'c3 agrees (null === null) and is dropped; c1 still pending')
  assert.notEqual(out, mine)
  assert.deepEqual(mine, { c1: { locked: { n: 0, round: 1 } }, c3: { locked: null } }, 'the input is not mutated')
  // A guess for a card Host no longer lists is left alone.
  const stale = { gone: { locked: { n: 1, round: 1 } } }
  assert.equal(cardMineSettled(stale, all), stale)
})
