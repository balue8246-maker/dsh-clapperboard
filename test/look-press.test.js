import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 「看看」 in the 现在 row did nothing with a shot picked: the press put the shot's own row away, the 现在 row moved up under
// the finger, and the press was let go beside the button. What a press puts away waits there for the click.
const viewer = readFileSync(new URL('../client/src/70-viewer.js', import.meta.url), 'utf8')
const cut = (from, to) => { const a = viewer.indexOf(from), b = viewer.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return viewer.slice(a, b) }

function board(state) {
  const calls = []
  const env = { menu: false, history: false, drawing: false, lines: [], text: '', root: { current: { focus() {} } }, ...state,
    setMenu: (v) => calls.push('versions ' + v), showNotes: (v) => calls.push('notes ' + v), quit: () => calls.push('circle'), pk: { away: () => calls.push('shot') } }
  const code = cut('const putAway=e=>{', "return h('section',{ref:root") + ';return ({' + cut("onPointerDown:e=>{\n        if(!e.target.closest('input,textarea,button,a'))", '}},head') + '}})'
  return { calls, ...Function(...Object.keys(env), code)(...Object.values(env)) }
}
const at = (...inside) => ({ target: { closest: (s) => s.split(',').some((x) => inside.includes(x)) } })
const OPEN = { menu: true, history: true, drawing: true }, ALL = ['versions false', 'notes false', 'circle', 'shot']

test('a press in the 现在 row moves nothing until it is a click, and then puts the same things away', () => {
  const b = board(OPEN), look = at('.cb-turn-row', 'button')
  b.onPointerDown(look)
  assert.deepEqual(b.calls, [], 'the row stays under the finger')
  b.onClickCapture(look)
  assert.deepEqual(b.calls, ALL)
})

test('they go on the way down to the button: 看看 opens the notes after they were put away, not before', () => {
  const b = board(OPEN)
  assert.equal(b.onClick, undefined)
  assert.equal(typeof b.onClickCapture, 'function')
})

test('everywhere else a press still puts them away at once, and only once', () => {
  const b = board(OPEN), picture = at()
  b.onPointerDown(picture); b.onClickCapture(picture)
  assert.deepEqual(b.calls, ALL)
})
