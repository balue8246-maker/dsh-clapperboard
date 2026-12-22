import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { awaitsReply as hostAwaits } from '../host/inbox.js'

// What one thing the director said is, in the owner's words (UX-PLAN-1220): which of the four kinds it is, whether it
// still waits on his answer (the lamp's number), which pile of the list it lies in, and what its status word says.
// All pure, read out of client/src/19-said.js the way lamp-mark.test.js reads 20-lamp.js.
async function said() {
  const text = await readFile(new URL('../client/src/19-said.js', import.meta.url), 'utf8')
  const start = text.indexOf('function saidKind(')
  const end = text.indexOf('\n    // ---- end of the pure rules', start)
  assert.ok(start > 0 && end > start, 'the pure rules are found in 19-said.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { saidKind, SAID_TAG, awaitsReply, saidPile, markWord, fixedIn, versionTitle }`)()
}
const it = (kind, state, extra = {}) => ({ id: 'x', key: 'v2:x', version: 'v2', kind, state, mustNod: false, seen: false, ...extra })

test('said: every item is one of four kinds (plus a plain telling), each with its own tag', async () => {
  const { saidKind, SAID_TAG } = await said()
  assert.equal(saidKind(it('reply', 'new')), 'done')
  assert.equal(saidKind(it('changed', 'new')), 'done')
  assert.equal(saidKind(it('idea', 'new')), 'plan')
  assert.equal(saidKind(it('ask', 'new')), 'ask')
  assert.equal(saidKind(it('ask', 'used')), 'ask')
  assert.equal(saidKind(it('ask', 'assumed')), 'chose')
  assert.equal(saidKind(it('open', 'new')), 'tell')
  assert.deepEqual(SAID_TAG, { done: '导演改好了', no: '导演没改成', plan: '导演想这样改', ask: '导演问你', chose: '导演先替你选了', tell: '导演说一声' })
})

test('said: a reply whose receipt says not_fixed is 导演没改成, never 导演改好了; any other receipt stays 导演改好了', async () => {
  const { saidKind, SAID_TAG, awaitsReply, markWord } = await said()
  const no = it('reply', 'new', { verdict: 'not_fixed', say: '改了一点，其实都好了' })
  assert.equal(saidKind(no), 'no')
  assert.equal(SAID_TAG[saidKind(no)], '导演没改成')
  // The words of the reply never decide: only the receipt.
  assert.equal(saidKind(it('reply', 'new', { verdict: 'fixed', say: '没改：做不了' })), 'done')
  assert.equal(saidKind(it('reply', 'new', { say: '没改：做不了' })), 'done')
  assert.equal(saidKind(it('reply', 'new', { verdict: 'partial' })), 'done')
  // 没改成 is the director's own change reported (changed) only through a note's receipt: a `changed` item has none.
  assert.equal(saidKind(it('changed', 'new', { verdict: 'not_fixed' })), 'done')
  // It still waits on him (知道了 / 再说一句), and 知道了 leaves it marked 知道了, not 过了.
  assert.equal(awaitsReply(no), true)
  assert.equal(markWord({ ...no, state: 'used' }, 'used', null), '知道了')
  assert.equal(markWord(it('reply', 'used', { verdict: 'fixed' }), 'used', null), '你说行')
})

test('said: the number counts only what still waits on his answer; seeing it never changes the number', async () => {
  const { awaitsReply } = await said()
  const waitingCount = (items) => items.filter(awaitsReply).length
  const list = [
    it('idea', 'new'), it('reply', 'new'), it('changed', 'new'), it('ask', 'new', { mustNod: true }),
    it('open', 'new'), it('ask', 'assumed'), it('idea', 'used'), it('idea', 'unused'), it('reply', 'used'), it('idea', 'withdrawn'),
  ]
  assert.deepEqual(list.map(awaitsReply), [true, true, true, true, false, false, false, false, false, false])
  assert.equal(waitingCount(list), 4)
  // looked at every one of them: the same number
  assert.equal(waitingCount(list.map((x) => ({ ...x, seen: true }))), 4)
  // he answered one: one less
  assert.equal(waitingCount(list.map((x, i) => (i === 0 ? { ...x, state: 'used' } : x))), 3)
})

test('said: the page and Host count with the same rule, item by item', async () => {
  const { awaitsReply } = await said()
  for (const kind of ['idea', 'ask', 'reply', 'changed', 'open']) {
    for (const state of ['new', 'used', 'unused', 'assumed', 'withdrawn']) {
      for (const seen of [true, false]) {
        const item = it(kind, state, { seen, mustNod: kind === 'ask' && state === 'new' })
        assert.equal(awaitsReply(item), hostAwaits(item), `${kind}/${state}/${seen}`)
      }
    }
  }
})

test('said: piles of the list — waiting first, not sent yet, told, then the past', async () => {
  const { saidPile } = await said()
  assert.equal(saidPile(it('idea', 'new'), '', true), 'wait')
  assert.equal(saidPile(it('reply', 'new', { seen: true }), '', false), 'wait')
  assert.equal(saidPile(it('idea', 'used'), 'pending', false), 'unsent')
  assert.equal(saidPile(it('ask', 'used'), 'pending', false), 'unsent')
  // told: not seen yet (or first seen on this visit); once seen it is the past
  assert.equal(saidPile(it('open', 'new'), '', true), 'tell')
  assert.equal(saidPile(it('ask', 'assumed'), 'assumed', true), 'tell')
  assert.equal(saidPile(it('open', 'new', { seen: true }), '', false), 'past')
  assert.equal(saidPile(it('ask', 'assumed', { seen: true }), 'assumed', false), 'past')
  assert.equal(saidPile(it('idea', 'used'), 'used', false), 'past')
  assert.equal(saidPile(it('idea', 'unused'), 'unused', false), 'past')
  assert.equal(saidPile(it('reply', 'used'), 'used', false), 'past')
})

test('said: status words follow the vocabulary', async () => {
  const { markWord } = await said()
  assert.equal(markWord(it('idea', 'used'), 'pending'), '还没发')
  assert.equal(markWord(it('ask', 'used'), 'pending'), '还没发')
  assert.equal(markWord(it('idea', 'used'), 'used'), '已发')
  assert.equal(markWord(it('ask', 'used'), 'used'), '已发')
  assert.equal(markWord(it('idea', 'used'), 'used', 'v3'), '改好了')
  assert.equal(markWord(it('idea', 'unused'), 'unused'), '没要')
  assert.equal(markWord(it('ask', 'assumed'), 'assumed'), '导演先替你选了')
  // 行 / 知道了 are recorded on the press; nothing is sent, so they never read 已发
  assert.equal(markWord(it('reply', 'used'), 'used'), '你说行')
  assert.equal(markWord(it('changed', 'used'), 'used'), '你说行')
  assert.equal(markWord(it('open', 'used'), 'used'), '知道了')
  assert.equal(markWord(it('reply', 'unused'), 'unused'), '你说不行')
  assert.equal(markWord(it('idea', 'new'), ''), '')
  // none of the retired words
  for (const s of ['pending', 'used', 'unused', 'assumed']) for (const k of ['idea', 'ask', 'reply', 'changed', 'open']) {
    assert.doesNotMatch(markWord(it(k, 'used'), s), /待发|用了|没采纳|先这样做了/)
  }
})

test('said: 改好了 — the cut the director answered his sent answer in, or null', async () => {
  const { fixedIn } = await said()
  const item = it('idea', 'used', { id: 'q1', version: 'v2' })
  const note = (extra) => ({ id: 'n1', kind: 'decision', state: 'review', decision: { version: 'v2', id: 'q1', answer: 1 }, ...extra })
  assert.equal(fixedIn(item, [note()]), null)
  assert.equal(fixedIn(item, [note({ answer: { text: '改了', version: 'v3' } })]), 'v3')
  // a later answer in the thread wins
  assert.equal(fixedIn(item, [note({ answer: { text: '改了', version: 'v3' }, thread: [{ by: 'director', answer: { text: '又改了', version: 'v4' } }] })]), 'v4')
  // another question's note is not his
  assert.equal(fixedIn(item, [note({ decision: { version: 'v2', id: 'q9', answer: 1 }, answer: { version: 'v3' } })]), null)
  assert.equal(fixedIn(it('reply', 'used'), [note({ answer: { version: 'v3' } })]), null)
  assert.equal(fixedIn(item, null), null)
})

test('said: a group of the list is titled by which cut it is and when', async () => {
  const { versionTitle } = await said()
  const versions = [{ label: 'v1', at: 'A' }, { label: 'v2', at: 'B' }, { label: 'v3', at: 'C' }]
  const stamp = (at) => '@' + at
  assert.equal(versionTitle('v3', versions, stamp, (s) => s), '最新这一版 · @C')
  assert.equal(versionTitle('v2', versions, stamp, (s) => s), '上一版 · @B')
  assert.equal(versionTitle('v1', versions, stamp, (s) => s), '更早 · @A')
  assert.equal(versionTitle('v3', [versions[2]], stamp, (s) => s), '最新这一版 · @C')
})

test('said: what he was only told about an older cut lies folded with the past; what waits on him never does', async () => {
  const { saidPile } = await said()
  assert.equal(saidPile(it('ask', 'assumed'), '', true, false), 'tell')
  assert.equal(saidPile(it('ask', 'assumed'), '', true, true), 'past')
  assert.equal(saidPile(it('open', 'new'), '', true, true), 'past')
  assert.equal(saidPile(it('idea', 'new'), '', true, true), 'wait')
  assert.equal(saidPile(it('idea', 'used'), 'pending', false, true), 'unsent')
})
