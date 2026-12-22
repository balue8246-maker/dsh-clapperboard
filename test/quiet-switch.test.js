import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// One switch for walk-throughs and recordings (localStorage cb-quiet === '1'): the first screen never opens by itself and
// no 「第一次出现时说一句」 note ever shows, whatever is offered and whatever is on screen. 怎么用 pressed by hand still opens
// (that path does not go through guideAuto). Pure, read out of client/src/17-guide.js like first-run.test.js does.
async function pure(name, names) {
  const text = await readFile(new URL('../client/src/17-guide.js', import.meta.url), 'utf8')
  const a = text.indexOf('// <pure:' + name + '>'), b = text.indexOf('// </pure:' + name + '>')
  assert.ok(a >= 0 && b > a, `<pure:${name}> is in client/src/17-guide.js`)
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn {${names.join(',')}}`)()
}

test('quiet switch: no first-time note is ever picked, whatever is offered and on screen', async () => {
  const { tipIdle, tipStep, tipPick } = await pure('tips', ['tipIdle', 'tipStep', 'tipPick'])
  let s = tipIdle([], true)
  for (const a of [{ type: 'offer', key: 'first-cut', pri: 5 }, { type: 'offer', key: 'lamp-first', pri: 2 }, { type: 'present', keys: ['first-cut', 'lamp-first'] }]) {
    s = tipStep(s, a)
    assert.equal(s.cur, null, 'nothing shows after ' + a.type)
    assert.equal(tipPick(s), null)
  }
  s = tipStep(s, { type: 'reset' })
  assert.equal(s.cur, null, '把提示再出一遍 does not wake them either')
  // Nothing is marked read by being quiet: with the switch off the same offers show as usual.
  assert.deepEqual(s.seen, [])
  let loud = tipIdle([], false)
  loud = tipStep(tipStep(loud, { type: 'offer', key: 'first-cut', pri: 5 }), { type: 'present', keys: ['first-cut'] })
  assert.equal(loud.cur, 'first-cut')
  // Switched on while one is showing: it goes; switched off again: it is back.
  const hushed = tipStep(loud, { type: 'quiet', on: true })
  assert.equal(hushed.cur, null)
  assert.equal(tipStep(hushed, { type: 'quiet', on: false }).cur, 'first-cut')
})

test('quiet switch: the first screen never opens by itself', async () => {
  const { guideAuto } = await pure('guide', ['guideAuto'])
  const empty = [], some = [{ id: 'a', state: 'active' }]
  // Without the switch: a machine that never saw it gets it.
  assert.equal(guideAuto({ seen: false, films: some, lack: 0 }), true)
  assert.equal(guideAuto({ seen: true, films: empty, lack: 2 }), true)
  // With it: no, in every case, and decided at once (not null) even while films or models are still loading.
  for (const c of [{ seen: false, films: some, lack: 0 }, { seen: true, films: empty, lack: 2 }, { seen: false, films: null, lack: null }, { seen: true, films: empty, lack: null }])
    assert.equal(guideAuto({ ...c, quiet: true }), false)
})
