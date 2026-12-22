import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// 「同一时间只说一件事」: who keeps quiet for whom (client/src/21-say.js). One row of the table = one case here.
async function pure() {
  const text = await readFile(new URL('../client/src/21-say.js', import.meta.url), 'utf8')
  const a = text.indexOf('// <pure:say>'), b = text.indexOf('// </pure:say>')
  assert.ok(a >= 0 && b > a, '<pure:say> is in client/src/21-say.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn {sayNow,sayPanel,SAY_PANELS,SAY_TWICE}`)()
}

test('say: nothing up, everyone may speak', async () => {
  const { sayNow } = await pure()
  assert.deepEqual(sayNow({ turn: 'waiting', tip: 'first-cut' }), { pop: true, turn: 'waiting', acts: true, tip: true })
})

test('say 1: a sentence after a press: the bubble does not pop, no note; the 现在 line goes on', async () => {
  const { sayNow } = await pure()
  assert.deepEqual(sayNow({ told: true, turn: 'unsent', tip: 'cast-first' }), { pop: false, turn: 'unsent', acts: true, tip: false })
})

test('say 2: a thing he opened: the bubble does not pop and no note, whichever thing it is', async () => {
  const { sayNow, SAY_PANELS } = await pure()
  for (const panel of SAY_PANELS) {
    const r = sayNow({ panel, turn: 'newcut', tip: 'first-cut' })
    assert.equal(r.pop, false, panel + ': no bubble')
    assert.equal(r.tip, false, panel + ': no note')
    assert.equal(r.turn, 'newcut', panel + ': the 现在 line still says something else')
  }
})

test('say 2: the 现在 line does not repeat what the open thing says', async () => {
  const { sayNow } = await pure()
  assert.equal(sayNow({ panel: 'inbox', turn: 'waiting' }).turn, null, 'the list of what waits is open')
  assert.deepEqual(sayNow({ panel: 'unsent', turn: 'unsent' }), { pop: false, turn: 'unsent', acts: false, tip: false }, 'the 还没发 list has the buttons')
  assert.equal(sayNow({ panel: 'cards', turn: 'waiting' }).turn, 'waiting', '设定 does not say it')
  assert.equal(sayNow({ panel: 'inbox', turn: 'unsent' }).acts, true)
})

test('say 3: the bubble: the 现在 line does not say 等你回, no note; any other line stays', async () => {
  const { sayNow } = await pure()
  assert.deepEqual(sayNow({ bubble: true, turn: 'waiting', tip: 'first-cut' }), { pop: true, turn: null, acts: true, tip: false })
  for (const turn of ['failed', 'sent', 'doing', 'quiet', 'unsent', 'newcut', 'refused', 'start']) assert.equal(sayNow({ bubble: true, turn }).turn, turn)
})

test('say 4: a note that says what the 现在 line says is never shown', async () => {
  const { sayNow, SAY_TWICE } = await pure()
  assert.deepEqual(Object.keys(SAY_TWICE).sort(), ['first-pending', 'lamp-first'])
  for (const tip of Object.keys(SAY_TWICE)) assert.equal(sayNow({ tip }).tip, false, tip)
  assert.equal(sayNow({ tip: 'cast-first' }).tip, true)
  assert.equal(sayNow({}).tip, false, 'no note wants to show')
})

test('say: the bubble does not pop while the director is at work', async () => {
  const { sayNow } = await pure()
  assert.equal(sayNow({ working: true }).pop, false)
  assert.equal(sayNow({ working: false }).pop, true)
  assert.equal(sayNow({ working: true, turn: 'doing', tip: 'first-cut' }).tip, true, 'a note is not the bubble')
})

test('say: which thing is open, one name', async () => {
  const { sayPanel } = await pure()
  assert.equal(sayPanel({ bubble: true, told: true }), null, 'the bubble and a sentence are not things he opened')
  assert.equal(sayPanel({ cards: true, bubble: true }), 'cards')
  assert.equal(sayPanel({ inbox: true, story: true }), 'inbox')
  assert.equal(sayPanel(null), null)
})
