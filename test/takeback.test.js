import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 撤回 takes the chip out of the director's box first. When the take-back then fails,
// the chip has to be somewhere he can see: back in the box, or set aside over the director's column.
const view = readFileSync(new URL('../client/src/70-viewer.js', import.meta.url), 'utf8')
const from = view.indexOf('async function takeBack(o){')
const body = view.slice(from, view.indexOf('// 「撤销」刚加入的这件事', from))

async function takeBack(offer, over) {
  const seen = { aside: [], failed: [], back: [] }
  const env = {
    busy: false, id: 'film', sid: 'sid', frame: 0, setOffer() {}, setAim() {}, seek() {}, pen() {}, draw() {}, write() {},
    lock() {}, refreshList() {}, refresh: async () => {}, fail: e => { if (e) seen.failed.push(e.code) },
    request: async () => ({ notes: [{ id: 'n1', state: 'draft' }] }), chipIn: () => true, dropChip: () => true,
    post: async () => ({}),
    backChip: async (sid, c) => { seen.back.push(c.source); return true }, chipAside: (sid, c) => seen.aside.push(c), ...over(seen),
  }
  await Function(...Object.keys(env), body + ';return takeBack')(...Object.values(env))(offer)
  await new Promise(setImmediate)
  return seen
}
const note = { kind: 'note', note: 'n1', ref: { kind: 'note', id: 'n1', rev: 2 }, label: '这里再亮一点', frame: 0, lines: [], text: '' }
const refuse = () => { throw Object.assign(Error('busy'), { code: 'try_again' }) }
const full = seen => async (sid, c) => { seen.back.push(c.source); return false }

test('a note whose take-back fails goes back into the box, and he hears why', async () => {
  const seen = await takeBack(note, () => ({ post: refuse }))
  assert.deepEqual(seen.back, ['clapperboard-note:n1'])
  assert.deepEqual(seen.aside, [])
  assert.deepEqual(seen.failed, ['try_again'])
})

test('when the box does not take it, the note is set aside whole and the first reason still shows', async () => {
  const seen = await takeBack(note, s => ({ post: refuse, backChip: full(s) }))
  assert.deepEqual(seen.aside, [{ source: 'clapperboard-note:n1', r: note.ref, label: note.label }])
  assert.deepEqual(seen.failed, ['try_again'])
})

test('nothing is put back when the chip was not in the box, or the take-back worked', async () => {
  const absent = await takeBack(note, () => ({ post: refuse, chipIn: () => false }))
  const worked = await takeBack(note, () => ({}))
  assert.deepEqual([absent.back, absent.aside, worked.back, worked.aside], [[], [], [], []])
})
