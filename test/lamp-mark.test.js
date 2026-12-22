import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The lamp's mark for an item he has answered: 试试 on an idea and a pick on an ask both put their answer in the
// composer as a chip (a draft note on Host). Host already counts the question as answered, so the inbox item reads
// used and the row said 「✓ 用了」 while the director had received nothing. The one rule: until that note went out
// with his message (or Host says it did: stuck) the mark is 「待发」, exactly when 「撤回」 is offered; after it went
// out it is 「✓ 用了」. changed / open / reply are recorded by Host on the press itself (ack, pass) with no draft on
// the way, so their used / unused / assumed marks stay as they are.
async function lampMark() {
  const text = await readFile(new URL('../client/src/20-lamp.js', import.meta.url), 'utf8')
  const start = text.indexOf('function noteWentOut(')
  const end = text.indexOf('\n    function Lamp(', start)
  assert.ok(start > 0, 'noteWentOut found in 20-lamp.js')
  assert.ok(end > start, 'markState found before Lamp()')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { noteWentOut, answerNote, markState }`)()
}

const draft = (extra = {}) => ({ id: 'n1', kind: 'decision', state: 'draft', decision: { version: 'v3', id: 'q1', answer: '1' }, ...extra })
const item = (extra = {}) => ({ id: 'q1', kind: 'idea', version: 'v3', state: 'used', ...extra })

test('lamp mark: 试试 / a pick still only in the composer reads 待发, not 用了', async () => {
  const { markState } = await lampMark()
  // 试试: the draft decision note and its chip; nothing sent yet
  assert.equal(markState(item(), [draft()], false), 'pending')
  // a pick on an ask: the same draft decision note, same chip, same mark
  assert.equal(markState(item({ kind: 'ask', id: 'a1' }), [draft({ decision: { version: 'v3', id: 'a1', answer: '墨绘' } })], false), 'pending')
})

test('lamp mark: after it went out it is 用了; a follow-up draft does not take it back', async () => {
  const { markState } = await lampMark()
  assert.equal(markState(item(), [draft({ state: 'sent' })], false), 'used')
  assert.equal(markState(item(), [draft({ state: 'review' })], false), 'used')
  // the director answered it (note.answer) and he is writing a follow-up: the draft is only the follow-up
  assert.equal(markState(item(), [draft({ answer: { text: '好的' } })], false), 'used')
  assert.equal(markState(item(), [draft({ thread: [{ by: 'owner', text: '再看看' }, { by: 'director', answer: { text: '改了' } }] })], false), 'used')
  // an unsent owner follow-up after nothing was sent yet is still 待发
  assert.equal(markState(item(), [draft({ thread: [{ by: 'owner', text: '再看看' }] })], false), 'pending')
  // Host says it already went out (the 撤回 call came back sent): 用了, like the 撤回 button which is then gone
  assert.equal(markState(item(), [draft()], true), 'used')
})

test('lamp mark: the note is the one for this question and this version', async () => {
  const { markState, answerNote } = await lampMark()
  const notes = [draft({ id: 'old', state: 'sent', decision: { version: 'v2', id: 'q1', answer: '1' } }), draft()]
  assert.equal(answerNote(item(), notes).id, 'n1')
  assert.equal(markState(item(), notes, false), 'pending')
  // no note at all (a draft thrown away in 意见, Host still records the answer): not sent, and 撤回 is offered -> 待发
  assert.equal(markState(item(), [], false), 'pending')
})

test('lamp mark: changed / open / reply are done on the press itself and keep their marks', async () => {
  const { markState } = await lampMark()
  for (const kind of ['changed', 'open', 'reply']) {
    assert.equal(markState(item({ id: 'note:n1', kind }), [draft({ kind: 'reply' })], false), 'used', kind)
  }
})

test('lamp mark: 没采纳 / 先这样做了 / new as the inbox has them', async () => {
  const { markState } = await lampMark()
  assert.equal(markState(item({ state: 'unused' }), [], false), 'unused')
  assert.equal(markState(item({ kind: 'ask', state: 'assumed' }), [], false), 'assumed')
  assert.equal(markState(item({ state: 'new' }), [], false), '')
  assert.equal(markState(null, [], false), '')
})

test('lamp mark: the words are those of the vocabulary (还没发 / 已发), through one function, each with its English word', async () => {
  const lamp = await readFile(new URL('../client/src/20-lamp.js', import.meta.url), 'utf8')
  const head = await readFile(new URL('../client/src/00-head.js', import.meta.url), 'utf8')
  // the mark's word comes from 19-said.js markWord (test/said.test.js); the pending mark keeps its own colour
  assert.match(lamp, /const mark=item=>\{const s=markOf\(item\),w=markWord\(item,s,fixedOf\(item\)\)/)
  assert.match(lamp, /s==='pending'\?' cb-mark-wait'/)
  // the retired words are not drawn by the lamp any more
  for (const word of ['待发', '用了', '没采纳', '先这样做了', '试试', '再试', '还不对', '换一种']) {
    assert.doesNotMatch(lamp, new RegExp("t\\('" + word + "'\\)"), word)
  }
  for (const word of ['还没发', '已发', '改好了', '没要', '你说行']) assert.match(head, new RegExp("'" + word + "':'[^']+'"), word)
})

// The answer's chip is the draft note in the composer. Deleted there by hand (× / backspace), or not brought back by a
// reload, the answer is as if never given: the row no longer reads 待发 (the Lamp then shows the item as not answered,
// 30-chat.js thingState 'out'). A note that went out with a message, or that Host already reports as sent (stuck), is
// still 用了.
test('lamp mark: a draft answer with its chip gone is not 待发', async () => {
  const { markState } = await lampMark()
  // 试试: draft decision note, its chip no longer in the composer
  assert.equal(markState(item(), [draft()], false, false), '')
  // the same with the chip in the composer: still 待发, nothing to drop
  assert.equal(markState(item(), [draft()], false, true), 'pending')
  // a pick on an ask follows the same rule
  const ask = item({ kind: 'ask', id: 'a1' })
  const picked = [draft({ decision: { version: 'v3', id: 'a1', answer: '墨绘' } })]
  assert.equal(markState(ask, picked, false, false), '')
  assert.equal(markState(ask, picked, false, true), 'pending')
})

test('lamp mark: a chip that went out with a message (or Host says sent) is 用了', async () => {
  const { markState } = await lampMark()
  // the message went out and Host reconciled the note as sent; its chip left the composer with it
  assert.equal(markState(item(), [draft({ state: 'sent' })], false, false), 'used')
  // the director answered: his answer stays though the draft is being followed up
  assert.equal(markState(item(), [draft({ answer: { text: '好的' } })], false, false), 'used')
  // Host said it already went out (撤回 came back sent): stuck reads 用了 even before the note catches up
  assert.equal(markState(item(), [draft()], true, false), 'used')
  // changed / open / reply never carry a draft answer and are untouched
  for (const kind of ['changed', 'open', 'reply']) {
    assert.equal(markState(item({ id: 'note:n1', kind }), [draft({ kind: 'reply' })], false, false), 'used', kind)
  }
})

test('lamp mark: a gone note keeps its old rule', async () => {
  const { markState } = await lampMark()
  // no decision note at all (a draft thrown away in 意见): unchanged — 待发 with 撤回 offered, not auto-dropped
  assert.equal(markState(item(), [], false), 'pending')
  // another question's / version's draft is not this answer's note: nothing of its own to test a chip for
  const other = [draft({ id: 'n2', decision: { version: 'v3', id: 'q2', answer: '1' } })]
  assert.equal(markState(item(), other, false), 'pending')
  // unused / assumed / new never read 待发
  for (const state of ['unused', 'assumed', 'new']) {
    assert.notEqual(markState(item({ state }), [draft()], false, false), 'pending', state)
  }
})
