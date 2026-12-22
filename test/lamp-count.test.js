import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

// UX-PLAN-1220 A3 / A2. The lamp's number and the cover's number are one number: how many things still wait on his
// answer. Looking never changes it (it used to drop 12 → 11 → 9 while he only read); answering does. And 行 can be
// taken back: the change / the reply waits on him again.
function call(handlers, path, { method = 'GET', body, query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  await store.writeVersions('demo', [
    minimalVersion('v01', {
      at: '2026-01-01T00:00:00.000Z',
      // an ask left unanswered on an older cut: decided for him (assumed) — told, not waiting
      decide: [{ id: 'old', q: '先看到谁？', options: ['她', '街'], assume: 0, blocking: true }],
    }),
    minimalVersion('v02', {
      at: '2026-02-01T00:00:00.000Z',
      changed: [{ shots: ['a'], say: '推近人群。' }, { shots: ['b'], say: '书桌压暗。' }],
      open: [{ shots: ['b'], say: '片尾还没配乐。' }],
      decide: [
        { id: 'i1', kind: 'idea', q: '我想让光先进来。', at: { shot: 'a' }, options: [{ label: '现在这样', shot: 'a' }, { label: '按这个改', shot: 'a' }] },
        { id: 'q1', q: '结尾停在哪？', options: ['窗', '灯'], assume: 0, blocking: true },
      ],
    }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  await store.writeNotes('demo', [
    { id: 'nrev', version: 'v01', kind: 'film', comment: '太暗', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: { text: '提亮了', version: 'v02', shots: [], at: '2026-02-01T00:00:01.000Z' } },
  ])
  const row = async () => (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  const inbox = async () => (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  return { store, handlers, row, inbox }
}

test('lamp count: only what waits on his answer; the cover and the inbox say the same number', async (t) => {
  const { row, inbox } = await setup(t)
  const box = await inbox()
  // two changes + one reply (行 / 不行), one idea (要 / 不要), one question (pick) = 5; the telling and the old assumed ask do not count
  assert.equal(box.items.length, 7)
  assert.equal(box.waiting, 5)
  assert.equal((await row()).counts.lamp, 5)
  assert.equal((await row()).counts.mustNod, 1)
})

test('lamp count: looking at everything changes nothing; each answer takes one off, in both places at once', async (t) => {
  const { handlers, row, inbox } = await setup(t)
  let box = await inbox()
  const seen = await (await call(handlers, '/api/clapperboard.inbox.seen', { method: 'POST', body: { film: 'demo', keys: box.items.map((item) => item.key) } })).json()
  assert.equal(seen.seen, 7)
  assert.equal(seen.lamp, 5)
  box = await inbox()
  assert.ok(box.items.every((item) => item.seen))
  assert.equal(box.waiting, 5)
  assert.equal((await row()).counts.lamp, 5)

  // 行 on a change
  await call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v02', kind: 'changed', index: 0, state: 'ok' } })
  assert.equal((await inbox()).waiting, 4)
  assert.equal((await row()).counts.lamp, 4)
  // 知道了 on the telling: it never counted
  await call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v02', kind: 'open', index: 0, state: 'ok' } })
  assert.equal((await inbox()).waiting, 4)
  assert.equal((await row()).counts.lamp, 4)
  // 不要 on the idea
  await call(handlers, '/api/clapperboard.decide', { method: 'POST', body: { film: 'demo', version: 'v02', id: 'i1', answer: 0 } })
  assert.equal((await inbox()).waiting, 3)
  assert.equal((await row()).counts.lamp, 3)
  // a pick on the question: the answer is a draft whose chip the page puts in the composer (and saves with it)
  const picked = (await (await call(handlers, '/api/clapperboard.decide', { method: 'POST', body: { film: 'demo', version: 'v02', id: 'q1', answer: '窗' } })).json()).note
  await call(handlers, '/api/clapperboard.composer', { method: 'POST', body: { film: 'demo', tab: 't1', text: '@x', references: [{ source: 'clapperboard-note:' + picked.id, ref: '@x', offset: 0, length: 2 }] } })
  assert.equal((await inbox()).waiting, 2)
  assert.equal((await row()).counts.lamp, 2)
  assert.equal((await row()).counts.mustNod, 0)
  // 行 on the reply
  const displayed = (await inbox()).items.find(i=>i.noteId==='nrev')
  await call(handlers, '/api/clapperboard.note.update', { method: 'POST', body: { film: 'demo', note: 'nrev', pass: true,rev:displayed.rev,replyAt:displayed.replyAt } })
  assert.equal((await inbox()).waiting, 1)
  assert.equal((await row()).counts.lamp, 1)
})

test('行 can be taken back: a change (ack state null) and a reply (pass false) wait on him again', async (t) => {
  const { store, handlers, row, inbox } = await setup(t)
  const ack = (body) => call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v02', ...body } })
  await ack({ kind: 'changed', index: 0, state: 'ok' })
  assert.equal((await row()).counts.lamp, 4)
  const back = await ack({ kind: 'changed', index: 0, state: null })
  assert.equal(back.status, 200)
  assert.equal((await back.json()).ack, null)
  assert.equal((await row()).counts.lamp, 5)
  assert.equal((await inbox()).items.find((item) => item.id === 'changed:v02:0').state, 'new')
  // taking back what was never pressed is harmless
  assert.equal((await ack({ kind: 'changed', index: 1, state: null })).status, 200)
  assert.equal((await row()).counts.lamp, 5)
  // a missing state is still refused, and 不行 (noted, with its note) is not this route's to take off
  assert.equal((await ack({ kind: 'changed', index: 0 })).status, 400)
  const note = (await store.addNote('demo', { version: 'v02', kind: 'film', comment: '还不对' })).note
  await ack({ kind: 'changed', index: 1, state: 'noted', note: note.id })
  assert.equal((await ack({ kind: 'changed', index: 1, state: null })).status, 400)
  assert.equal((await inbox()).items.find((item) => item.id === 'changed:v02:1').state, 'unused')

  // the reply
  const displayed = (await inbox()).items.find(i=>i.noteId==='nrev')
  const update = (body) => call(handlers, '/api/clapperboard.note.update', { method: 'POST', body: { film: 'demo', note: 'nrev',rev:displayed.rev,replyAt:displayed.replyAt, ...body } })
  await update({ pass: true })
  let n = (await store.readNotes('demo')).find((x) => x.id === 'nrev')
  assert.equal(n.state, 'passed')
  assert.ok(n.passedAt)
  assert.equal((await update({ pass: false })).status, 200)
  n = (await store.readNotes('demo')).find((x) => x.id === 'nrev')
  assert.equal(n.state, 'review')
  assert.equal(n.passedAt, undefined)
  assert.equal((await inbox()).items.find((item) => item.id === 'note:nrev').state, 'new')
  // pass:false on a note that is not passed leaves it alone
  await store.addNote('demo', { version: 'v02', kind: 'film', comment: '草稿' })
  const draft = (await store.readNotes('demo')).find((x) => x.comment === '草稿')
  await call(handlers, '/api/clapperboard.note.update', { method: 'POST', body: { film: 'demo', note: draft.id, pass: false } })
  assert.equal((await store.readNotes('demo')).find((x) => x.id === draft.id).state, 'draft')
})

// An answer of his that is a draft and whose chip is in no composer (deleted by hand, or left behind) cannot go out and
// the page shows the item as not answered (20-lamp.js strandedAnswer). The count follows what he sees: such an answer
// waits on him again — on the cover and in the inbox alike. In the saved composer, or sent: it does not count.
test('lamp count: an answer whose chip is in no composer counts as waiting again; in the composer or sent it does not', async (t) => {
  const { store, handlers, row, inbox } = await setup(t)
  assert.equal((await row()).counts.lamp, 5)
  const answered = await call(handlers, '/api/clapperboard.decide', { method: 'POST', body: { film: 'demo', version: 'v02', id: 'q1', answer: '窗' } })
  assert.equal(answered.status, 200)
  const note = (await answered.json()).note
  assert.equal(note.state, 'draft')
  // answered, but the chip is in no composer (nothing saved for this film): the page shows the question open — so do the numbers
  assert.equal((await inbox()).waiting, 5)
  assert.equal((await row()).counts.lamp, 5)
  // the items themselves are not rewritten: the answer is still on record
  assert.equal((await inbox()).items.find((item) => item.id === 'q1' && item.version === 'v02').state, 'used')
  // the chip sits in the saved composer: answered, not sent yet — it no longer waits on him
  const saved = await call(handlers, '/api/clapperboard.composer', { method: 'POST', body: { film: 'demo', tab: 't1', text: '@x', references: [{ source: 'clapperboard-note:' + note.id, ref: '@x', offset: 0, length: 2, label: '结尾停在窗' }] } })
  assert.equal(saved.status, 200)
  assert.equal((await inbox()).waiting, 4)
  assert.equal((await row()).counts.lamp, 4)
  // he deletes the chip by hand (the composer is saved without it): both numbers go back up by one
  await call(handlers, '/api/clapperboard.composer', { method: 'POST', body: { film: 'demo', tab: 't1', text: '', references: [] } })
  assert.equal((await inbox()).waiting, 5)
  assert.equal((await row()).counts.lamp, 5)
  // sent: the chip left the composer with the message, the note is no longer a draft — it does not wait on him
  const notes = await store.readNotes('demo')
  await store.writeNotes('demo', notes.map((item) => item.id === note.id ? { ...item, state: 'sent' } : item))
  assert.equal((await inbox()).waiting, 4)
  assert.equal((await row()).counts.lamp, 4)
})
