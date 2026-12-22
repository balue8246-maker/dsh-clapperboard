// 一条离开输入口：为什么（chipsLeft）、存着的草稿里哪些还作数（draftWithout）、一条是什么事（thingOf）。
// 都是 client/src/30-chat.js 里原样的纯函数。
import test from 'node:test'
import { sendWorld } from './send-world.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function pure() {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const start = text.indexOf('function chipsLeft(')
  const end = text.indexOf('\n    const chipExpected=', start)
  assert.ok(start > 0 && end > start, 'the pure block is in 30-chat.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { chipsLeft, draftWithout, thingOf }`)()
}
const N1 = 'clapperboard-note:n1', N2 = 'clapperboard-note:n2', C1 = 'clapperboard-cut:c1'
const none = new Map()

test('chip left: deleted by hand (backspace, ×, select-all) — one event however many chips', async () => {
  const { chipsLeft } = await pure()
  const prev = { phase: 'plain', sources: [N1, N2, C1] }
  assert.deepEqual(chipsLeft(prev, { phase: 'plain', sources: [N2, C1], live: true }, none),
    { left: [{ source: N1, why: 'hand' }], carry: [] })
  assert.deepEqual(chipsLeft(prev, { phase: 'plain', sources: [], live: true }, none).left.map((x) => x.why), ['hand', 'hand', 'hand'])
  // nothing gone (typing, a chip added, the first of two backspaces only selecting the chip) is no event
  assert.deepEqual(chipsLeft(prev, { phase: 'plain', sources: [N1, N2, C1, 'clapperboard-ask:a1'], live: true }, none), { left: [], carry: [] })
  assert.deepEqual(chipsLeft(null, { phase: 'plain', sources: [], live: true }, none), { left: [], carry: [] })
})

test('chip left: taken out by the program (a board undo, a replacement) is not his delete', async () => {
  const { chipsLeft } = await pure()
  const prev = { phase: 'plain', sources: [N1, N2] }
  assert.deepEqual(chipsLeft(prev, { phase: 'plain', sources: [], live: true }, new Map([[N1, 1]])).left,
    [{ source: N1, why: 'program' }, { source: N2, why: 'hand' }])
})

test('chip left: sent with his message; while the send is in flight nothing is judged', async () => {
  const { chipsLeft } = await pure()
  const sending = { phase: 'sending', sources: [N1, C1] }
  assert.deepEqual(chipsLeft(sending, { phase: 'sending', sources: [], live: true }, none), { left: [], carry: [N1, C1] })
  assert.deepEqual(chipsLeft(sending, { phase: 'plain', sources: [], live: true }, none).left,
    [{ source: N1, why: 'sent' }, { source: C1, why: 'sent' }])
  // a failed send comes back to plain with its chips: nothing left
  assert.deepEqual(chipsLeft(sending, { phase: 'plain', sources: [N1, C1], live: true }, none), { left: [], carry: [] })
  // a draft going from plain straight into sending with a chip already gone waits too
  assert.deepEqual(chipsLeft({ phase: 'plain', sources: [N1] }, { phase: 'sending', sources: [], live: true }, none), { left: [], carry: [N1] })
})

test('chip left: a slash command that takes the draft away (submitting) is not his delete and not a send; nothing is judged before the composer has settled', async () => {
  const { chipsLeft } = await pure()
  assert.deepEqual(chipsLeft({ phase: 'plain', sources: [N1] }, { phase: 'submitting', sources: [], live: true }, none), { left: [], carry: [N1] })
  assert.deepEqual(chipsLeft({ phase: 'submitting', sources: [N1] }, { phase: 'plain', sources: [], live: true }, none).left, [{ source: N1, why: 'command' }])
  // a send that passed through another phase on its way back to plain is still a send
  assert.deepEqual(chipsLeft({ phase: 'sending', sources: [N1] }, { phase: 'submitting', sources: [], live: true }, none), { left: [], carry: [N1] })
  assert.deepEqual(chipsLeft({ phase: 'submitting', sources: [N1], sent: true }, { phase: 'plain', sources: [], live: true }, none).left, [{ source: N1, why: 'sent' }])
})

test('chip left: an empty composer seen while the film, the binding or the page is going is never a delete', async () => {
  const { chipsLeft } = await pure()
  const prev = { phase: 'plain', sources: [N1, C1] }
  assert.deepEqual(chipsLeft(prev, { phase: 'plain', sources: [], live: false }, none).left.map((x) => x.why), ['unload', 'unload'])
  assert.deepEqual(chipsLeft({ phase: 'sending', sources: [N1] }, { phase: 'plain', sources: [], live: false }, none).left, [{ source: N1, why: 'unload' }])
})

test('saved draft: chips whose thing was sent or deleted do not come back; the words and the other chips keep their place', async () => {
  const { draftWithout } = await pure()
  const a = '\n\n意见：太暗\nclapperboard-note:n1\n\n', b = '\n\n意见：慢一点\nclapperboard-note:n2\n\n'
  const text = '先说两句 ' + a + ' ' + b + ' 最后一句'
  const saved = { text, references: [
    { source: N1, ref: '{}', offset: 5, length: a.length },
    { source: N2, ref: '{}', offset: 5 + a.length + 1, length: b.length }] }
  assert.deepEqual(draftWithout(saved, new Set()), saved)
  const live = draftWithout(saved, new Set([N1]))
  assert.equal(live.text, '先说两句 ' + b + ' 最后一句')
  assert.deepEqual(live.references, [{ source: N2, ref: '{}', offset: 5, length: b.length }])
  assert.equal(live.text.slice(5, 5 + b.length), b)
  assert.deepEqual(draftWithout(saved, new Set([N1, N2])), { text: '先说两句 最后一句', references: [] })
  assert.deepEqual(draftWithout(null, new Set()), { text: '', references: [] })
})

test('thing of a chip: what it stands for, from its own ref', async () => {
  const { thingOf } = await pure()
  const kind = (source, r) => thingOf({ source, r }).kind
  assert.equal(kind(N1, { kind: 'note', id: 'n1', words: '太暗' }), 'note')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', words: '看的时候在这里点了一下' }), 'mark')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', retext: { line: 1 }, key: 'retext:f:v1:s1:t1' }), 'retext')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', key: 'recam:f:v1:s1' }), 'recam')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', key: 'wall:f:w1' }), 'sample')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', key: 'cast:f:c1' }), 'card')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', decisionAt: 'x' }), 'answer')
  assert.equal(kind(N1, { kind: 'note', id: 'n1', final: '今天' }), 'final')
  assert.equal(kind(C1, { kind: 'cut', id: 'c1' }), 'cut')
  assert.equal(kind('clapperboard-story:s1', { kind: 'story', id: 's1' }), 'story')
  assert.deepEqual({ ...thingOf({ source: N1, r: { film: 'f', id: 'n1' } }), chip: 0 }, { source: N1, type: 'note', id: 'n1', kind: 'note', film: 'f', chip: 0 })
})

// ---- forgetThings / restoreThings as they are in 30-chat.js, with the host and the composer stubbed.
async function things(postImpl) {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const p0 = text.indexOf('function thingOf('), p1 = text.indexOf('\n    const chipExpected=', p0)
  const s0 = text.indexOf('const hiddenNotes=new Set()'), s1 = text.indexOf('    // 恢复过期：', s0)
  assert.ok(p0 > 0 && p1 > p0 && s0 > 0 && s1 > s0, 'forgetThings is in 30-chat.js')
  const calls = [], composer = new Set(), events = [], flags = { free: true, lands: true, held: [] }
  const env = {
    roomsLive: new Map([['sid', 'film']]), chipSentOut: new Map(),
    chipFree: () => flags.free, chipStuck: () => Object.assign(Error('composer'), { code: 'composer' }),
    noteWentOut: (n) => !!n.sentBefore,
    post: async (path, body) => { calls.push([path, body.note || body.trash]); return postImpl(path, body) },
    dropChip: (sid, source) => { calls.push(['drop', source]); composer.delete(source); return true },
    backChip: async (sid, c) => { calls.push(['back', c.source]); if (!flags.lands) return false; composer.add(c.source); return true },
    chipKey: (r) => r?.key || '',
    chipAt: (sid, key) => flags.held?.find((c) => c.source === key || c.r?.key === key) || null,
    React: {}, useRef: null, useEffect: null,
  }
  // eslint-disable-next-line no-new-func
  const api = new Function(...Object.keys(env), `${text.slice(p0, p1)}\n${text.slice(s0, s1)}\nreturn { forgetThings, restoreThings, noteHidden, onThings, trashNow, knownNotes }`)(...Object.values(env))
  api.onThings((e) => events.push(e.type + (e.failed ? '!' : '')))
  const chip = (id) => ({ source: 'clapperboard-note:' + id, r: { kind: 'note', film: 'film', id }, label: id })
  return { ...api, calls, composer, events, chip, env, flags }
}
const fail = (code) => { throw Object.assign(Error(code), { code }) }

test('hand delete: every copy is hidden at once, the host drops it in one go, 恢复 brings the whole thing back', async () => {
  const x = await things(async (path, body) => path === 'note.trash' ? { deleted: body.note, trash: 't-' + body.note } : { note: {} })
  const work = x.forgetThings('sid', [x.chip('n1')])
  assert.equal(x.noteHidden('n1'), true) // before the host has answered
  assert.deepEqual(x.events, ['gone'])
  await work
  assert.deepEqual(x.calls, [['note.trash', 'n1']])
  assert.deepEqual(x.events, ['gone', 'settled'])
  assert.equal(x.trashNow.get('sid').items.length, 1)
  await x.restoreThings('sid')
  assert.deepEqual(x.calls.slice(1), [['note.restore', 't-n1'], ['back', 'clapperboard-note:n1']])
  assert.equal(x.noteHidden('n1'), false)
  assert.equal(x.trashNow.has('sid'), false)
  assert.equal(x.events.at(-1), 'back')
})

test('hand delete of several at once is one group; the host failing on one puts the whole group back and says so', async () => {
  const x = await things(async (path, body) => path === 'note.trash' ? (body.note === 'n2' ? fail('try_again') : { deleted: body.note, trash: 't-' + body.note }) : { note: {} })
  await x.forgetThings('sid', [x.chip('n1'), x.chip('n2')])
  assert.deepEqual(x.calls, [['note.trash', 'n1'], ['note.trash', 'n2'], ['note.restore', 't-n1'], ['back', 'clapperboard-note:n1'], ['back', 'clapperboard-note:n2']])
  assert.equal(x.noteHidden('n1') || x.noteHidden('n2'), false)
  assert.deepEqual(x.events, ['gone', 'back!'])
  const batch = x.trashNow.get('sid')
  assert.equal(batch.items.length, 0)
  assert.equal(batch.error.code, 'try_again') // the bar says 没删成，已放回输入口
})

test('delete from the board (意见): the chip leaves only after the host has accepted; refused, nothing moved', async () => {
  const ok = await things(async (path, body) => ({ deleted: body.note, trash: 't1' }))
  ok.composer.add('clapperboard-note:n1')
  await ok.forgetThings('sid', [ok.chip('n1')], { inComposer: true })
  assert.deepEqual(ok.calls, [['note.trash', 'n1'], ['drop', 'clapperboard-note:n1']])
  const no = await things(async () => fail('try_again'))
  no.composer.add('clapperboard-note:n1')
  await assert.rejects(no.forgetThings('sid', [no.chip('n1')], { inComposer: true }), { code: 'try_again' })
  assert.deepEqual(no.calls, [['note.trash', 'n1']]) // never dropped, never needs putting back
  assert.equal(no.composer.has('clapperboard-note:n1'), true)
  assert.equal(no.noteHidden('n1'), false)
  assert.equal(no.trashNow.has('sid'), false) // the board says its own 没成功; no second sentence over the composer
  // a chip that cannot come out now stops it before anything has moved
  const stuck = await things(async () => ({}))
  stuck.flags.free = false
  await assert.rejects(stuck.forgetThings('sid', [stuck.chip('n1')], { inComposer: true }), { code: 'composer' })
  assert.equal(stuck.calls.length, 0)
  assert.equal(stuck.noteHidden('n1'), false)
})

test('what already went out is not deleted: it counts as sent, nothing is hidden, no 恢复 for it', async () => {
  const x = await things(async () => fail('already_sent'))
  await x.forgetThings('sid', [x.chip('n1')])
  assert.equal(x.noteHidden('n1'), false)
  assert.equal(x.env.chipSentOut.has('clapperboard-note:n1'), true)
  assert.equal(x.trashNow.has('sid'), false)
})

test('my cut and the story are only taken off the message: no host call, the edit stays; a sent-before note is not hidden', async () => {
  const x = await things(async (path, body) => ({ note: {}, trimmed: 1, trash: 't1' }))
  await x.forgetThings('sid', [{ source: 'clapperboard-cut:c1', r: { kind: 'cut', film: 'film', id: 'c1' }, label: '我的拼法' }, { source: 'clapperboard-story:s1', r: { kind: 'story', film: 'film', id: 's1' }, label: '故事' }])
  assert.deepEqual(x.calls, [])
  assert.equal(x.trashNow.get('sid').items.length, 2)
  x.knownNotes.set('film', [{ id: 'n9', sentBefore: true }])
  await x.forgetThings('sid', [x.chip('n9')])
  assert.equal(x.noteHidden('n9'), false) // only its unsent follow-up goes; the note stays on the board
})

// ---- fx-restore 1 / 2：恢复逐项给结果，照实说
const trashed = (id) => async (path, body) => path === 'note.trash' ? { deleted: body.note, trash: 't-' + body.note } : path === 'note.restore' && body.trash === 't-' + id ? fail('trash_changed') : { note: {} }

test('restore after he chose again: the host refuses (trash_changed) — no chip comes back, the bar says so, the others in the group still do', async () => {
  const x = await things(trashed('n1'))
  await x.forgetThings('sid', [x.chip('n1'), x.chip('n2')])
  const results = await x.restoreThings('sid')
  assert.deepEqual(results, [{ source: 'clapperboard-note:n1', result: 'changed' }, { source: 'clapperboard-note:n2', result: 'ok' }])
  assert.deepEqual([...x.composer], ['clapperboard-note:n2'], 'A is not put back beside B')
  assert.equal(x.noteHidden('n1'), false)
  const batch = x.trashNow.get('sid')
  assert.equal(batch.error.code, 'changed')
  assert.equal(batch.items.length, 0, 'nothing left to retry: the bar goes by itself')
})

test('restore when the same wall / setting already has another chip in the composer: refused before the host is asked', async () => {
  const x = await things(trashed('none'))
  const a = { source: 'clapperboard-note:a', r: { kind: 'note', film: 'film', id: 'a', key: 'wall:film:w1' }, label: 'A' }
  await x.forgetThings('sid', [a])
  x.flags.held = [{ source: 'clapperboard-note:b', r: { kind: 'note', film: 'film', id: 'b', key: 'wall:film:w1' } }]
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:a', result: 'changed' }])
  assert.deepEqual(x.calls.filter((c) => c[0] === 'note.restore' || c[0] === 'back'), [], 'nothing restored, nothing inserted')
})

test('restore of a thing another page already deleted (no trash record): no ownerless chip', async () => {
  const x = await things(async (path) => path === 'note.trash' ? fail('note_not_found') : { note: {} })
  await x.forgetThings('sid', [x.chip('n1')])
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:n1', result: 'gone' }])
  assert.deepEqual([...x.composer], [])
  assert.equal(x.trashNow.get('sid').error.code, 'restore')
})

test('restore that could not put the chip in (mid-send, another film): says so and can be tried again; the host is not asked twice', async () => {
  const x = await things(trashed('none'))
  await x.forgetThings('sid', [x.chip('n1')])
  x.flags.lands = false
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:n1', result: 'unplaced' }])
  let batch = x.trashNow.get('sid')
  assert.equal(batch.error.code, 'unplaced')
  assert.equal(batch.items.length, 1, 'kept in the bar')
  assert.equal(x.noteHidden('n1'), false, 'the draft is back on the board')
  x.flags.lands = true
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:n1', result: 'ok' }])
  assert.equal(x.calls.filter((c) => c[0] === 'note.restore').length, 1)
  assert.equal(x.trashNow.has('sid'), false)
})

test('restore the host did not answer (offline): kept for another try, still hidden, nothing inserted', async () => {
  let down = true
  const x = await things(async (path, body) => path === 'note.trash' ? { deleted: body.note, trash: 't1' } : down ? fail('try_again') : { note: {} })
  await x.forgetThings('sid', [x.chip('n1')])
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:n1', result: 'retry' }])
  assert.equal(x.noteHidden('n1'), true)
  assert.deepEqual([...x.composer], [])
  assert.equal(x.trashNow.get('sid').items.length, 1)
  down = false
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-note:n1', result: 'ok' }])
})

test('my cut / the story deleted, edited, then restored: the old chip is checked the way a send checks it and does not come back', async () => {
  const x = await things(async (path) => path === 'composer.check' ? fail('stale') : { note: {} })
  const cut = { source: 'clapperboard-cut:c1', r: { kind: 'cut', film: 'film', id: 'c1', sig: 'A', key: 'cut:film' }, label: '我的拼法' }
  await x.forgetThings('sid', [cut])
  assert.deepEqual(await x.restoreThings('sid'), [{ source: 'clapperboard-cut:c1', result: 'changed' }])
  assert.deepEqual([...x.composer], [])
})

test('a group delete that failed half way: what could not be put back is said and kept, not swallowed', async () => {
  // n1 trashed, n2 refused; putting n1 back fails too
  const x = await things(async (path, body) => path === 'note.trash' ? (body.note === 'n2' ? fail('try_again') : { deleted: body.note, trash: 't-' + body.note }) : fail('try_again'))
  await x.forgetThings('sid', [x.chip('n1'), x.chip('n2')])
  const batch = x.trashNow.get('sid')
  assert.equal(batch.error.code, 'half')
  assert.deepEqual(batch.items.map((it) => it.id), ['n1'])
  assert.equal(x.noteHidden('n1'), true, 'still gone on the board: it really is not back')
  assert.equal(x.noteHidden('n2'), false)
})

test('the words on the bar', async () => {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = text.indexOf('function trashWords('), b = text.indexOf('\n    // 「已删掉 · 恢复」：', a)
  assert.ok(a > 0 && b > a)
  // eslint-disable-next-line no-new-func
  const trashWords = new Function(`${text.slice(a, b)}\nreturn trashWords`)()
  const t = (x) => x
  assert.equal(trashWords('', 1, null, t), '已删掉')
  assert.equal(trashWords('', 3, null, t), '已删掉 3 条')
  assert.equal(trashWords('changed', 0, { changed: 1, back: 0 }, t), '这里已经改选了，没恢复')
  assert.equal(trashWords('changed', 0, { changed: 1, back: 2 }, t), '恢复了 2 条；另有 1 条这里已经改选了，没恢复')
  assert.equal(trashWords('unplaced', 1, {}, t), '已恢复，但没放进输入口')
  assert.equal(trashWords('half', 1, {}, t), '没删成，也没能放回去')
  assert.equal(trashWords('try_again', 0, {}, t), '没删成，已放回输入口')
})

// ---- fx-restore 3：存着的稿哪些能回输入口
async function drafts() {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = text.indexOf('function draftWithout('), a1 = text.indexOf('\n    // 一条是什么事', a)
  const b = text.indexOf('function chipsDoc('), b1 = text.indexOf('\n    let draftSeq=0', b)
  assert.ok(a > 0 && a1 > a && b > 0 && b1 > b)
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, a1)}\n${text.slice(b, b1)}\nreturn { chipsDoc, draftToRestore }`)()
}

test('a draft that was being sent when the page left is not put back unless a note in it proves it did not go out', async () => {
  const { draftToRestore } = await drafts()
  const ask = { source: 'clapperboard-ask:a1', ref: '{}', offset: 4, length: 2 }, note = { source: N1, ref: '{}', offset: 7, length: 2 }
  const none = new Set(), draft = () => true, sent = () => false
  // not mid-send: comes back as written
  assert.deepEqual(draftToRestore({ text: '原话 @a', references: [ask] }, none, draft).text, '原话 @a')
  // mid-send, words only / words and a 让导演出小样 chip: nothing can prove it failed — not put back, so it cannot go out twice
  assert.equal(draftToRestore({ text: '原话', references: [], sending: 1 }, none, draft), null)
  assert.equal(draftToRestore({ text: '原话 @a', references: [ask], sending: 1 }, none, draft), null)
  // mid-send with a note that the host now has as sent: it went out
  assert.equal(draftToRestore({ text: '原话 @a @n', references: [ask, note], sending: 1 }, none, sent), null)
  // mid-send with a note that is still a draft after reconciling: the send failed — the whole draft is his again
  assert.deepEqual(draftToRestore({ text: '原话 @a @n', references: [ask, note], sending: 1 }, none, draft).references.map((r) => r.source), ['clapperboard-ask:a1', N1])
  // a 让导演出小样 chip remembered as sent never comes back, whatever copy still lists it
  assert.deepEqual(draftToRestore({ text: '原话 @a @n', references: [ask, note] }, new Set(['clapperboard-ask:a1']), draft).references.map((r) => r.source), [N1])
  assert.equal(draftToRestore({ text: '@a', references: [{ ...ask, offset: 0 }] }, new Set(['clapperboard-ask:a1']), draft), null)
})

test('the host only knows which chips: they come back as chips, with no words of his', async () => {
  const { chipsDoc } = await drafts()
  const doc = chipsDoc([{ source: N1, ref: 'r1', label: '太暗' }, { source: C1, ref: 'r2' }], (ref) => '<' + ref + '>')
  assert.equal(doc.text, '<r1> <r2> ')
  assert.deepEqual(doc.references.map((r) => [r.source, r.offset, r.length]), [[N1, 0, 4], [C1, 5, 4]])
})

// ---- fx-restore 4：宿主收下了 ≠ 导演收到了
test('where a chip that left with his message really is: queued behind the director, delivered, or taken back out of the queue', async () => {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = text.indexOf('function queueText('), b = text.indexOf('\n    function chipsLeft(', a)
  assert.ok(a > 0 && b > a)
  // eslint-disable-next-line no-new-func
  const { queueText, queueHolds, sentUnproven } = new Function(`${text.slice(a, b)}\nreturn { queueText, queueHolds, sentUnproven }`)()
  // the host's queue row draws the queued words with our own text rule: seeing the block drawn is no proof while it waits there
  // (measured in the real window: taken out of the queue, the board called it 已发)
  assert.equal(sentUnproven({ at: 1 }), true)
  assert.equal(sentUnproven({ at: 1, queuedAt: 2 }), true)
  assert.equal(sentUnproven({ at: 1, queuedAt: 2, leftAt: 3 }), false)
  assert.equal(sentUnproven(undefined), false, 'a block in the conversation that this page did not just send')
  assert.match(text, /!chipsSent\.has\(source\)&&!sentUnproven\(chipAccepted\.get\(source\)\)/)
  assert.match(text, /e\.leftAt=now;changed=true;chipsSent\.delete\(source\);blockMemo\.text=null/)
  const q = queueText({ queue: [{ content: [{ type: 'text', text: '意见：太暗\nclapperboard-note:n12@3' }] }] })
  assert.equal(queueHolds(q, 'clapperboard-note:n12'), true)
  assert.equal(queueHolds(q, 'clapperboard-note:n1'), false, 'another note whose id is a prefix')
  assert.equal(queueHolds(queueText({ queue: [] }), 'clapperboard-note:n12'), false)
  // the judgement itself is one table: the tests below (sendFate / settleSends) walk every cell and the reviewed paths
})

// ---- fx-restore 5：原位那句话从这件事现在真到哪了现算
test('the line where he pressed follows the thing itself: in the composer, queued, sent, or gone — and it comes back with a restore', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const said = await readFile(new URL('../client/src/19-said.js', import.meta.url), 'utf8')
  const a = chat.indexOf('function thingLive('), b = chat.indexOf('\n    // thingState(sid,note,composing)', a)
  const c = said.indexOf('function saidLive('), d = said.indexOf('\n', c)
  assert.ok(a > 0 && b > a && c > 0)
  const world = { chips: [{ source: N1, key: 'wall:f:w1' }], went: {} }
  // eslint-disable-next-line no-new-func
  const { thingLive, saidLive } = new Function('chipAt', 'chipIn', 'chipWent', 'SAY_QUEUED', `${chat.slice(a, b)}\n${said.slice(c, d)}\nreturn { thingLive, saidLive }`)(
    (sid, key) => world.chips.find((x) => x.key === key || x.source === key) || null, (sid, source) => world.chips.some((x) => x.source === source),
    (source) => world.went[source] || '', '记下了，还没发给导演')
  const say = (what) => saidLive(thingLive('sid', what))
  assert.equal(say({ key: 'wall:f:w1' }), '记下了，还没发给导演')
  assert.equal(say({ source: N1 }), '记下了，还没发给导演')
  // deleted by hand: nothing is claimed any more — the place shows its question and button again
  world.chips = []
  assert.equal(say({ key: 'wall:f:w1', source: N1 }), '')
  // 恢复: the chip is back, so is the line
  world.chips = [{ source: N1, key: 'wall:f:w1' }]
  assert.equal(say({ key: 'wall:f:w1', source: N1 }), '记下了，还没发给导演')
  // sent while the director works: queued, never 还没发 and never 已发
  world.chips = []; world.went[N1] = 'queued'
  assert.equal(say({ key: 'wall:f:w1', source: N1 }), '排在导演手头这件事后面')
  world.went[N1] = 'sent'
  assert.equal(say({ source: N1 }), '已发给导演')
  assert.equal(thingLive(null, { source: N1 }), 'sent')
  assert.equal(thingLive('sid', {}), '')
  // the three places draw from it, not from a flag of their own
  for (const [file, re] of [['45-wall.js', /fresh&&\(wallAt==='unsent'\|\|wallAt==='queued'\)\?h\(SaidLive/], ['25-cards.js', /\(cardAt==='unsent'\|\|cardAt==='queued'\)\?h\(SaidLive/], ['70-viewer.js', /finalAt==='unsent'\|\|finalAt==='queued'\?saidLive\(finalAt\):film\.final===label/]]) {
    assert.match(await readFile(new URL('../client/src/' + file, import.meta.url), 'utf8'), re, file)
  }
})

// ---- KNOWN 9 / 10：板上原位的「撤销」
test('the board\'s 撤销 is the same removal as the bin and a hand delete, and it comes back with a restore', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = chat.indexOf('function offerSource('), b = chat.indexOf('\n    function useOfferKept(', a)
  assert.ok(a > 0 && b > a)
  const calls = []
  const world = { chips: [{ source: N1, r: { kind: 'note', id: 'n1' } }] }
  // eslint-disable-next-line no-new-func
  const { offerSource, undoThing, offerKept } = new Function('chipList', 'forgetThings', `${chat.slice(a, b)}\nreturn { offerSource, undoThing, offerKept }`)(
    () => world.chips, (sid, chips, opts) => { calls.push({ sid, chips, opts }); return Promise.resolve() })
  // which chip an offer stands for
  assert.equal(offerSource({ kind: 'note', note: 'n1' }), N1)
  assert.equal(offerSource({ kind: 'wall', source: N1 }), N1)
  assert.equal(offerSource({ kind: 'wall', source: '' }), '', 'a change back to the pick before is a step, not a removal')
  assert.equal(offerSource({ kind: 'drop', lines: [] }), '')
  assert.equal(offerSource({ kind: 'cut', act() {} }), '')
  // pressed: one road
  assert.ok(undoThing('sid', 'f', { kind: 'note', note: 'n1' }))
  assert.deepEqual(calls.pop(), { sid: 'sid', chips: [world.chips[0]], opts: { inComposer: true } })
  assert.equal(undoThing('sid', 'f', { kind: 'cut', act() {} }), null)
  assert.equal(undoThing(null, 'f', { kind: 'note', note: 'n1' }), null)
  assert.equal(undoThing('sid', 'f', { kind: 'note', note: 'zz' }), null, 'its chip is not in this composer: the feature\'s own way')
  // a thing without a chip (回看点) still goes to the bin
  assert.ok(undoThing('sid', 'f', { kind: 'mark', source: 'clapperboard-note:m1', rev: 2, absent: true }))
  assert.deepEqual(calls.pop(), { sid: 'sid', chips: [{ source: 'clapperboard-note:m1', r: { kind: 'note', film: 'f', id: 'm1', rev: 2 }, absent: true }], opts: undefined })
  // kept while it is in the bin, given again when it is back
  const offer = { id: 'note-n1', kind: 'note', note: 'n1' }, items = [{ source: N1 }], there = () => true
  let s = offerKept(null, offer, { type: 'gone', items }, there, 1)
  assert.deepEqual(s, { kept: { offer, source: N1 }, drop: true, give: null })
  assert.deepEqual(offerKept(null, offer, { type: 'gone', items: [{ source: 'clapperboard-note:other' }] }, there, 1), { kept: null, drop: false, give: null }, 'another thing went: this 撤销 stays')
  let back = offerKept(s.kept, null, { type: 'back', items, results: [{ source: N1, result: 'ok' }] }, there, 7)
  assert.deepEqual(back, { kept: null, drop: false, give: { ...offer, id: 'note-n1~7' } })
  // a second round keeps one suffix
  assert.equal(offerKept({ offer: back.give, source: N1 }, null, { type: 'back', items, results: [{ source: N1, result: 'ok' }] }, there, 9).give.id, 'note-n1~9')
  // chosen again / gone meanwhile: no 撤销 for something that did not come back
  for (const result of ['changed', 'gone']) assert.deepEqual(offerKept(s.kept, null, { type: 'back', items, results: [{ source: N1, result }] }, there, 7), { kept: null, drop: false, give: null })
  // not restored yet (可再试): still kept
  for (const result of ['retry', 'unplaced']) assert.equal(offerKept(s.kept, null, { type: 'back', items, results: [{ source: N1, result }] }, there, 7).kept, s.kept)
  // the delete failed and was put back: the chip is there again
  assert.ok(offerKept(s.kept, null, { type: 'back', items, failed: true }, there, 7).give)
  assert.equal(offerKept(s.kept, null, { type: 'back', items, failed: true }, () => false, 7).give, null)
  // expired
  assert.deepEqual(offerKept(s.kept, null, { type: 'purged', items }, there, 7), { kept: null, drop: false, give: null })
  assert.equal(offerKept(s.kept, null, { type: 'settled', items }, there, 7).kept, s.kept)
  // every board hands its chip to the one road
  // the hook reads `offer`: it has to stand after its declaration (put before it, the whole board failed to mount — seen in the real window)
  const viewer = await readFile(new URL('../client/src/70-viewer.js', import.meta.url), 'utf8')
  assert.ok(viewer.indexOf('const [offer,setOffer]=useState(null)') > 0 && viewer.indexOf('const [offer,setOffer]=useState(null)') < viewer.indexOf('useOfferKept(sid,all.film.id,offer,setOffer)'))
  for (const [file, re] of [['45-wall.js', /kind:'ask',source:'clapperboard-ask:'\+r\.id/], ['45-wall.js', /kind:'wall',source:receipt&&!before\.length\?/], ['54-retext.js', /kind:'retext',source:note\.id!==draft\?\.id\?/],
    ['52-recam.js', /id:'recam'\+n\.id,source:'clapperboard-note:'\+n\.id/], ['47-mark.js', /kind:'mark',source:'clapperboard-note:'\+note\.id,rev:note\.rev\|\|0,absent:true/],
    ['70-viewer.js', /undoThing\(sid,id,offer\)/], ['70-viewer.js', /useOfferKept\(sid,all\.film\.id,offer,setOffer\)/], ['25-cards.js', /undoThing\(sid,id,\{source:'clapperboard-note:'\+o\.note\}\)/], ['20-lamp.js', /undoThing\(sid,id,\{source\}\)/]]) {
    assert.match(await readFile(new URL('../client/src/' + file, import.meta.url), 'utf8'), re, file)
  }
})

// ---- r12 复核：同一部片开两页，一页清空不许丢另一页的字
test('local draft: a page that clears does not erase the other page\'s words; the answer to a list write is told apart', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = chat.indexOf("    const draftKey=(film,sid)=>'cb-draft:'"), b = chat.indexOf('\n    // 发出去了的、没有意见可对账的条', a)
  assert.ok(a > 0 && b > a)
  const store = new Map()
  const page = (tabId, words) => {
    const keepers = new Map([['s', { ready: true, film: 'f', input: { state: { getSnapshot: () => ({ draft: words.now, occurrences: [] }) } } }]])
    const localStorage = { getItem: (k) => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, v); words.others.forEach((o) => o.draftCleared({ key: k, newValue: v })) },
      removeItem: (k) => { store.delete(k); words.others.forEach((o) => o.draftCleared({ key: k, newValue: null })) } }
    // eslint-disable-next-line no-new-func
    return new Function('localStorage', 'tabId', 'keepers', 'draftBody', `${chat.slice(a, b)}\nreturn { localDraft, localNext, keepLocal, adoptLocal, draftCleared, composerAnswer }`)(
      localStorage, tabId, keepers, (snap) => ({ text: snap.draft, references: [] }))
  }
  const wa = { now: '', others: [] }, wb = { now: '', others: [] }
  const A = page('tab-a', wa), B = page('tab-b', wb)
  wa.others = [B]; wb.others = [A]
  const body = (text) => ({ text, references: [] })
  // the reviewer's order: A types and stops; B writes its own, then clears; A never types again and is reopened
  wa.now = '甲还没发的字'; A.keepLocal('f', 's', body(wa.now))
  wb.now = '乙另写的'; B.keepLocal('f', 's', body(wb.now))
  wb.now = ''; B.keepLocal('f', 's', body(''))
  assert.equal(A.localDraft('f', 's')?.text, '甲还没发的字', 'A writes its own back when the shared copy is cleared under it')
  assert.equal(A.localDraft('f', 's').tab, 'tab-a')
  // B never wrote; its empty composer is flushed (leaving the page): A's copy is not B's to clear
  store.clear(); wa.now = '甲的'; A.keepLocal('f', 's', body('甲的'))
  B.keepLocal('f', 's', body(''))
  assert.equal(B.localDraft('f', 's')?.text, '甲的')
  // a page clears its own (sent, or emptied by him)
  wa.now = ''; A.keepLocal('f', 's', body(''))
  assert.equal(A.localDraft('f', 's'), null)
  // reopened: the page has a new mark, the copy still carries the old one. Nobody else holds it → it is this page's now,
  // and sending / emptying clears it (left unadopted, what he sent stayed stored and came back at the next reopen)
  store.clear(); wa.now = '甲的'; A.keepLocal('f', 's', body('甲的'))
  const wc = { now: '', others: [] }, C = page('tab-c', wc)
  C.keepLocal('f', 's', body(''))
  assert.equal(C.localDraft('f', 's')?.text, '甲的', 'not adopted: not its to clear')
  store.set('cb-draft:f:s', JSON.stringify({ ...body('发到一半'), tab: 'tab-a', sending: 5 }))
  C.adoptLocal('f', 's')
  assert.deepEqual(C.localDraft('f', 's'), { text: '发到一半', references: [], tab: 'tab-c', sending: 5 }, 'the sending mark is kept')
  C.keepLocal('f', 's', body(''))
  assert.equal(C.localDraft('f', 's'), null)
  assert.match(chat, /if\(free&&local\)adoptLocal\(film,sid\)/)
  wa.now = ''
  // a copy from before this change has no owner: whoever clears, clears it
  store.set('cb-draft:f:s', JSON.stringify(body('旧的')))
  B.keepLocal('f', 's', body(''))
  assert.equal(B.localDraft('f', 's'), null)
  // the rule itself
  assert.deepEqual(A.localNext(null, body('x'), 'tab-a', false, 9), { text: 'x', references: [], tab: 'tab-a' })
  assert.deepEqual(A.localNext(null, body('x'), 'tab-a', true, 9), { text: 'x', references: [], tab: 'tab-a', sending: 9 })
  const others = { text: 'y', references: [], tab: 'tab-b' }
  assert.equal(A.localNext(others, body(''), 'tab-a', false, 9), others)
  assert.equal(A.localNext({ ...others, tab: 'tab-a' }, body(''), 'tab-a', false, 9), null)
  // another film's key, or a write (not a clear): nothing is re-asserted
  store.clear(); wa.now = '甲的'
  A.draftCleared({ key: 'cb-draft:other:s', newValue: null }); A.draftCleared({ key: 'cb-draft:f:s', newValue: '{}' }); A.draftCleared({ key: 'cb-sent:f', newValue: null })
  assert.equal(store.size, 0)
  // what the host said to a list write
  assert.equal(A.composerAnswer(true, 200, { chips: [] }), 'written')
  assert.equal(A.composerAnswer(true, 200, { stale: true }), 'stale')
  assert.equal(A.composerAnswer(false, 409, null), 'foreign')
  assert.equal(A.composerAnswer(false, 503, null), 'retry')
  assert.equal(A.composerAnswer(true, 200, null), 'written')
  // 已发 tombstones are dropped only when the host wrote them; the old file's words are erased only once read back here
  assert.match(chat, /if\(answer==='written'\)k\.tomb=/)
  assert.match(chat, /k\.moved=localDraft\(film,sid\)\?\.text===local\.text/)
  assert.match(chat, /saved\.legacy&&k\.moved\|\|/)
})

// ---- R7：另一页已经发掉的「要小样」条，不许在这一页再发一遍
test('a chip the director already got leaves this page\'s composer (asks, cuts, stories: proof is the host\'s delivered list)', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const a = chat.indexOf('    function deliveredHere('), b = chat.indexOf('\n    function syncChips(', a)
  assert.ok(a > 0 && b > a)
  // eslint-disable-next-line no-new-func
  const deliveredHere = new Function(`${chat.slice(a, b)}\nreturn deliveredHere`)()
  const born = (x) => ({ 'clapperboard-ask:a1': 10, 'clapperboard-ask:a2': 10, 'clapperboard-cut:c1': 10, 'clapperboard-story:s1': 10, 'clapperboard-ask:late': 99, [N1]: 10 })[x]
  const here = ['clapperboard-ask:a1', 'clapperboard-ask:a2', 'clapperboard-cut:c1', 'clapperboard-story:s1', 'clapperboard-ask:late', N1, 'file:readme']
  const all = { ok: true, sources: ['clapperboard-ask:a1', 'clapperboard-cut:c1', 'clapperboard-story:s1', 'clapperboard-ask:late', N1, 'file:readme'] }
  // only what the host read in the director's session; a2 was never delivered; a chip added after this request was sent is not judged by it;
  // notes are settled by their own state (not here); a host reference is never ours to take
  assert.deepEqual(deliveredHere(here, all, born, 50), ['clapperboard-ask:a1', 'clapperboard-cut:c1', 'clapperboard-story:s1'])
  assert.deepEqual(deliveredHere(here, { ok: true, sources: [] }, born, 50), [])
  assert.deepEqual(deliveredHere(here, undefined, born, 50), [], 'an older host without the list: nothing is taken')
  // the session could not be read this time, but what it read before still stands (it is proof, not a guess)
  assert.deepEqual(deliveredHere(['clapperboard-ask:a1'], { ok: false, sources: ['clapperboard-ask:a1'] }, born, 50), ['clapperboard-ask:a1'])
  assert.deepEqual(deliveredHere(['clapperboard-ask:unknown'], { ok: true, sources: ['clapperboard-ask:unknown'] }, born, 50), [], 'never seen in this composer before the request: not judged')
  // taken by the program (not a hand delete: no bin), shown as sent, remembered so no old draft brings it back
  const sync = chat.slice(b, chat.indexOf('\n    // ---- 公共口子', b))
  assert.match(sync, /deliveredHere\(chipList\(sid\)\.map\(c=>c\.source\),data\.delivered,x=>chipBorn\.get\(x\),asked\)\.filter\(x=>\{try\{return dropChip\(sid,x\)\}catch\{return false\}\}\)/)
  assert.match(sync, /for\(const x of went\)chipSentOut\.set\(x,Date\.now\(\)\)\n\s+draftSent\(sid,went\);emitThings\(\{type:'sent',sid,film,sources:went\}\)/)
})

// ---- r12 复核 R8 / R9：「排队三态」写成一张表（30-chat.js sendFate），这里穷举每一格
const sendSource = async () => readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
function sendTable(text) {
  const a = text.indexOf('function queueText('), b = text.indexOf('\n    function chipsLeft(', a)
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn { queueText, queueHolds, sendFate, roundAccount }`)()
}
test('sendFate: every cell of the table — 已发 only on the host\'s account of this round, 撤下 only after the turn ended and a later good read still says draft', async () => {
  const { sendFate, roundAccount } = sendTable(await sendSource())
  const T = 1000000
  // the table, written out a second time the long way
  const spec = (e, o) => {
    if (o.held) return 'queued'                                                   // row 1
    if (o.heard && o.heard.account === 'sent') return 'sent'                      // row 2
    if (o.here) return 'unsent'                                                   // row 3
    const h = o.heard
    const quietNow = !!h && h.read && !h.working && h.asked >= (e.leftAt || e.at) + 2000 && (h.account === 'draft' || h.account === 'none')
    if (quietNow && e.quietAt && h.asked - e.quietAt >= 8000) return 'unsent'     // row 4
    return !e.queuedAt && o.now - e.at < 1500 ? 'wait' : 'queued'                 // row 5 ('wait' is 排着 without an event yet)
  }
  let cells = 0
  const entries = [{ at: T }, { at: T, queuedAt: T + 50 }, { at: T, queuedAt: T + 50, leftAt: T + 9000 }]
  for (const base of entries) for (const quietAt of [0, T + 12000, T + 30000]) for (const held of [true, false]) for (const here of [true, false]) {
    for (const now of [T + 200, T + 40000]) {
      const e = { ...base, quietAt }
      assert.equal(sendFate(e, { held, here, now, heard: null }).fate, spec(e, { held, here, now, heard: null })); cells++
      for (const read of [true, false]) for (const working of [true, false]) for (const account of ['sent', 'draft', 'none', '']) for (const asked of [T + 9500, T + 21000, T + 39000]) {
        const o = { held, here, now, heard: { asked, read, working, account } }
        assert.equal(sendFate(e, o).fate, spec(e, o), JSON.stringify({ e, o })); cells++
      }
    }
  }
  assert.ok(cells > 3000)
  const gone = { at: T, queuedAt: T + 50, leftAt: T + 9000 }
  const heard = (x) => ({ asked: T + 12000, read: true, working: false, account: 'draft', ...x })
  // 已发: nothing the page saw itself is an input at all — only the host's account
  assert.deepEqual(Object.keys(sendFate.length === 2 ? { e: 1, o: 1 } : {}), ['e', 'o'])
  assert.equal(sendFate(gone, { held: false, here: false, now: T + 600000, heard: null }).fate, 'queued', 'no word from the host, however long: never 已发 by waiting')
  assert.equal(sendFate({ at: T }, { held: false, here: false, now: T + 600000, heard: heard({ read: false }) }).fate, 'queued', 'sent straight (never queued) is not 已发 by waiting either')
  assert.equal(sendFate(gone, { held: true, here: false, now: T + 20000, heard: heard({ account: 'sent' }) }).fate, 'queued', 'still in the queue: 排着, whatever else')
  // 撤下: each missing condition keeps it 排着
  assert.deepEqual(sendFate(gone, { held: false, here: false, now: T + 12100, heard: heard() }), { fate: 'queued', quietAt: T + 12000 }, 'the first quiet read only starts the count')
  const quiet = { ...gone, quietAt: T + 12000 }
  assert.equal(sendFate(quiet, { held: false, here: false, now: T + 20100, heard: heard({ asked: T + 20000 }) }).fate, 'unsent')
  assert.equal(sendFate(quiet, { held: false, here: false, now: T + 19000, heard: heard({ asked: T + 19000 }) }).fate, 'queued', 'not yet 8 s apart')
  for (const miss of [{ working: true }, { read: false }, { account: '' }]) {
    assert.deepEqual(sendFate(quiet, { held: false, here: false, now: T + 20100, heard: heard({ asked: T + 20000, ...miss }) }), { fate: 'queued', quietAt: 0 }, JSON.stringify(miss) + ' breaks the quiet stretch: it starts over')
  }
  assert.equal(sendFate(gone, { held: false, here: false, now: T + 10000, heard: heard({ asked: T + 10500 }) }).quietAt, 0, 'asked less than 2 s after it left the queue: not counted')
  // which round the host's account is about: a follow-up has the note's id and its own revision
  const notes = [{ id: 'n1', rev: 2, state: 'draft' }, { id: 'n2', rev: 0, state: 'sent' }, { id: 'n3', rev: 4, state: 'sent' }]
  assert.equal(roundAccount('clapperboard-note:n1', 2, notes), 'draft')
  assert.equal(roundAccount('clapperboard-note:n2', 0, notes), 'sent')
  assert.equal(roundAccount('clapperboard-note:n3', 3, notes), '', 'another round than the one that was sent: not known')
  assert.equal(roundAccount('clapperboard-note:zz', 0, notes), 'none')
  assert.equal(roundAccount('clapperboard-ask:a1', 0, notes, { ok: true, sources: ['clapperboard-ask:a1'] }), 'sent')
  assert.equal(roundAccount('clapperboard-ask:a1', 0, notes, { ok: true, sources: [] }), 'draft')
  assert.equal(roundAccount('clapperboard-ask:a1', 0, notes, undefined), 'draft')
})

const N = 'clapperboard-note:n1'
test('R8: a follow-up sent while the director works is 排着 — one event, no loop — and 已发 is said once, when the host has it', async () => {
  const text = await sendSource()
  // the round before went out and was drawn in the conversation; this is round 2 of the same note, still a draft at the host
  const w = sendWorld(text, { drawn: [N] })
  w.notes = [{ id: 'n1', rev: 2, state: 'draft' }]
  w.queue = ['意见：再慢一点\n' + N + '@2']
  w.accept(N, 2)
  for (let i = 0; i < 5; i++) { w.pass(300); w.answer() }
  assert.equal(w.said('sent'), 0, 'in the queue: never 已发 (the old code said it five times and each one made the board ask again)')
  assert.equal(w.said('queued'), 1)
  assert.equal(w.api.chipWent(N), 'queued')
  assert.deepEqual(w.api.sendsOpen('s'), { open: 1, queued: 1 })
  // he deletes it from the queue while the director is still at work: 排着 until the turn is over
  w.queue = []; w.look()
  for (let i = 0; i < 6; i++) { w.pass(5000); w.answer(100) }
  assert.equal(w.api.chipWent(N), 'queued'); assert.deepEqual(w.back, [])
  // the turn ends; the next good read still says draft, and so does one more than 8 s later → taken back, the chip returns
  w.working = false
  w.pass(3000); w.answer(100); assert.equal(w.api.chipWent(N), 'queued')
  w.pass(5000); w.answer(100); assert.equal(w.api.chipWent(N), 'queued')
  w.pass(5000); w.answer(100)
  assert.equal(w.api.chipWent(N), ''); assert.deepEqual(w.back, [N]); assert.equal(w.said('unsent'), 1); assert.equal(w.said('sent'), 0)
  // same root, the other way in: the page is reloaded while it waits — the queue row is drawn before anything is judged
  const r = sendWorld(text, { drawn: [N] })
  r.notes = [{ id: 'n1', rev: 2, state: 'draft' }]; r.queue = ['意见：再慢一点\n' + N + '@2']
  r.answer(); r.pass(300); r.answer()
  assert.equal(r.api.chipWent(N), 'queued'); assert.equal(r.said('sent'), 0); assert.equal(r.api.chipAccepted.get(N).rev, 2)
  // delivered at last: 已发 once, however many times the host is heard after
  r.queue = []; r.look(); r.notes = [{ id: 'n1', rev: 2, state: 'sent' }]
  for (let i = 0; i < 4; i++) { r.pass(3000); r.answer(100) }
  assert.equal(r.said('sent'), 1); assert.equal(r.api.chipWent(N), 'sent'); assert.equal(r.api.chipAccepted.size, 0)
})

test('R9: out of the queue is not taken back — 插话发送 / a slow pick-up stays 排着 and nothing returns to the composer', async () => {
  const text = await sendSource()
  const w = sendWorld(text)
  w.notes = [{ id: 'n1', rev: 0, state: 'draft' }]
  w.queue = ['意见：太暗\n' + N]; w.accept(N, 0); w.pass(400); w.answer()
  // 插话发送: gone from the queue, the director still at this step for a minute; the host keeps answering "draft"
  w.queue = []; w.look()
  for (let i = 0; i < 12; i++) { w.pass(5000); w.answer(100) }
  assert.equal(w.api.chipWent(N), 'queued'); assert.deepEqual(w.back, [], 'the old code put it back after about 6 s: sent twice if he follows the board')
  assert.equal(w.said('unsent'), 0)
  // the step ends, the host writes it into the session
  w.notes = [{ id: 'n1', rev: 0, state: 'sent' }]; w.pass(2000); w.answer(100); w.pass(2000); w.answer(100)
  assert.equal(w.said('sent'), 1); assert.deepEqual(w.back, [])
  // a slow pick-up: the turn ended, the queue let it go, the session has it only after a while — one quiet read, then work again
  const s = sendWorld(text)
  s.notes = [{ id: 'n1', rev: 0, state: 'draft' }]; s.queue = ['意见：太暗\n' + N]; s.accept(N, 0)
  s.queue = []; s.working = false; s.look(); s.pass(2500); s.answer(100)
  s.working = true; s.pass(6000); s.answer(100); s.pass(6000); s.answer(100)
  assert.equal(s.api.chipWent(N), 'queued'); assert.deepEqual(s.back, [])
  // the session could not be read: "draft" is no evidence, however quiet and however long
  const u = sendWorld(text)
  u.notes = [{ id: 'n1', rev: 0, state: 'draft' }]; u.queue = ['意见：太暗\n' + N]; u.accept(N, 0)
  u.queue = []; u.working = false; u.delivered = { ok: false, sources: [] }; u.look()
  for (let i = 0; i < 8; i++) { u.pass(10000); u.answer(100) }
  assert.equal(u.api.chipWent(N), 'queued'); assert.deepEqual(u.back, [])
  // 编辑 on the queue row: the words are back in the composer with the chip — 还没发 at once, nothing is put in a second time
  const e = sendWorld(text)
  e.notes = [{ id: 'n1', rev: 0, state: 'draft' }]; e.queue = ['意见：太暗\n' + N]; e.accept(N, 0)
  e.queue = []; e.here.add(N); e.look()
  assert.equal(e.said('unsent'), 1); assert.deepEqual(e.back, []); assert.equal(e.api.chipAccepted.size, 0)
  // reloaded after 插话发送 (not in the queue, not in the composer, a draft at the host): the page still knows it is on its way
  const kept = new Map(), before = sendWorld(text, { storage: kept })
  before.notes = [{ id: 'n1', rev: 0, state: 'draft' }]; before.queue = ['意见：太暗\n' + N]; before.accept(N, 0); before.queue = []; before.look()
  assert.ok(kept.get('cb-held:f').includes(N))
  const after = sendWorld(text, { storage: kept })
  after.notes = before.notes; after.pass(4000); after.answer()
  assert.equal(after.api.chipWent(N), 'queued', 'not 没加入: it cannot be added and sent a second time')
  after.notes = [{ id: 'n1', rev: 0, state: 'sent' }]; after.pass(3000); after.answer()
  assert.equal(after.said('sent'), 1); assert.equal(kept.has('cb-held:f'), false)
  // 让导演出小样: the same table, the proof is the host's delivered list
  const k = sendWorld(text), A = 'clapperboard-ask:a1'
  k.queue = ['让导演出小样\n' + A]; k.accept(A, 0); k.queue = []; k.look()
  for (let i = 0; i < 4; i++) { k.pass(5000); k.answer(100) }
  assert.equal(k.api.chipWent(A), 'queued')
  k.delivered = { ok: true, sources: [A] }; k.pass(5000); k.answer(100)
  assert.equal(k.said('sent'), 1)
})
