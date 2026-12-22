import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { readSessionEvents } from '../host/thread.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

function makeEvents() {
  return {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    bySession: {},
    errors: new Set(),
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events(request) {
      const sid = request.address.sessionId
      if (this.errors.has(sid)) throw new Error('session unreadable')
      const all = this.bySession[sid] || []
      let list = all
      if (request.throughSeq !== undefined) list = list.filter((event) => event.seq <= request.throughSeq)
      if (request.beforeSeq !== undefined) list = list.filter((event) => event.seq < request.beforeSeq)
      return {
        records: list.map((event) => ({ type: 'event', event })),
        hasMore: false,
        cursor: all.length ? all[all.length - 1].seq : 0,
      }
    },
  }
}

function userEvent(seq, content, source = { kind: 'user' }) {
  return {
    type: 'user/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: {
      role: 'user',
      source,
      content: typeof content === 'string' ? [{ type: 'text', text: content }] : content,
    },
  }
}

function assistantEvent(seq, text) {
  return {
    type: 'assistant/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  }
}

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

async function setup(t, controller = makeEvents()) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  return { dir, store, handlers, controller, byName }
}

const draftNote = (id, comment = '原话') => ({
  id, film: 'demo', version: 'v01', kind: 'film', state: 'draft', comment, by: 'owner', created: '2026-01-01T00:00:00.000Z',
})

test('reconcile: unrelated send leaves a wall, card, camera and text draft without chips unsent', async t => {
  const {store, controller, handlers} = await setup(t)
  const drafts = ['frame','film','camera','text'].map(kind => ({...draftNote('n'+kind),kind}))
  await store.writeNotes('demo', [...drafts, draftNote('nother')])
  controller.bySession.s1 = [userEvent(1, '换一句话 clapperboard-note:nother')]
  await call(handlers, '/api/clapperboard.film', {query:{id:'demo'}})
  const notes = await store.readNotes('demo')
  assert.equal(notes.at(-1).state,'sent')
  assert.deepEqual(notes.slice(0,4), drafts)
})

test('reconcile: film route scans user messages for exact markers, marks only draft notes sent, persists cursor', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  await store.writeNotes('demo', [
    draftNote('nmarker', '要发的'),
    draftNote('nplain', '只被提到'),
    draftNote('nsynthetic', '系统说明里出现'),
    { ...draftNote('nreview', '已经在看了'), state: 'review' },
  ])
  controller.bySession.s1 = [
    userEvent(10, '这里圈了一下 [Clapperboard 意见 nmarker] 你看下'),
    userEvent(11, 'nplain 只是随口说了一句'),
    assistantEvent(12, '[Clapperboard 意见 nplain]'),
    userEvent(13, '[Clapperboard 意见 nsynthetic]', { kind: 'agent-instructions' }),
    userEvent(14, '[Clapperboard 意见 nreview]'),
    userEvent(15, '[Clapperboard 意见 nplain'),
    userEvent(16, 'Clapperboard 意见 nplain'),
  ]

  const response = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  const byId = Object.fromEntries(body.notes.map((note) => [note.id, note]))
  assert.equal(byId.nmarker.state, 'sent')
  assert.equal(byId.nmarker.sentSeq, 10)
  assert.equal(byId.nmarker.sentAt, new Date(Date.UTC(2026, 0, 1) + 10000).toISOString())
  assert.equal(byId.nplain.state, 'draft')
  assert.equal(byId.nplain.sentSeq, undefined)
  assert.equal(byId.nsynthetic.state, 'draft')
  assert.equal(byId.nreview.state, 'review')
  assert.equal(byId.nreview.sentSeq, undefined)

  const scan = JSON.parse(await readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'))
  assert.deepEqual(scan, { sessionId: 's1', lastSeq: 16, delivered: [] })

  // New message after the saved cursor is picked up; unchanged old marker is not rewritten.
  controller.bySession.s1.push(userEvent(20, '[Clapperboard 意见 nplain]'))
  const second = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const byId2 = Object.fromEntries(second.notes.map((note) => [note.id, note]))
  assert.equal(byId2.nplain.state, 'sent')
  assert.equal(byId2.nplain.sentSeq, 20)
  const scan2 = JSON.parse(await readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'))
  assert.equal(scan2.lastSeq, 20)
})

test('reconcile: unreadable session changes nothing (notes and scan cursor); later readable works', async (t) => {
  const controller = makeEvents()
  const { store, handlers, byName } = await setup(t, controller)
  await store.writeNotes('demo', [draftNote('n1', '还没发')])
  controller.bySession.s1 = [userEvent(5, '[Clapperboard 意见 n1]')]
  controller.errors.add('s1')

  const filmResp = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(filmResp.status, 200)
  const body = await filmResp.json()
  assert.equal(body.notes[0].state, 'draft')
  await assert.rejects(readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'), { code: 'ENOENT' })

  const listed = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo', state: 'draft' })
  assert.match(listed.text, /尚未发送/)
  assert.ok(!listed.text.includes('还没发'))
  assert.equal((await store.readNotes('demo'))[0].state, 'draft')
  await assert.rejects(readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'), { code: 'ENOENT' })

  controller.errors.delete('s1')
  const ok = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  const okBody = await ok.json()
  assert.equal(okBody.notes[0].state, 'sent')
  assert.equal(okBody.notes[0].sentSeq, 5)
})

test('reconcile: clapperboard_notes list reconciles before listing; caller-session film lookup works', async (t) => {
  const controller = makeEvents()
  const { store, byName } = await setup(t, controller)
  await store.writeNotes('demo', [draftNote('n1', '已经发了')])
  controller.bySession.s1 = [userEvent(7, '文字\n[Clapperboard 意见 n1]\n接着写')]
  const listed = await byName.clapperboard_notes.execute({ action: 'list', state: 'sent' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes('n1'))
  assert.ok(listed.text.includes('已经发了'))
  const note = (await store.readNotes('demo'))[0]
  assert.equal(note.state, 'sent')
  assert.equal(note.sentSeq, 7)
})

test('session events: paginates backwards until the saved cursor and merges pages in order', async (t) => {
  const calls = []
  const controller = {
    async events(request) {
      calls.push({ ...request })
      if (request.beforeSeq === undefined) {
        return {
          records: [{ type: 'event', event: userEvent(10, 'newest') }, { type: 'event', event: userEvent(9, 'newer') }],
          hasMore: true,
          cursor: 10,
        }
      }
      if (request.beforeSeq === 9) {
        return {
          records: [{ type: 'event', event: userEvent(4, 'older') }, { type: 'event', event: userEvent(3, 'oldest') }],
          hasMore: true,
          cursor: 10,
        }
      }
      throw new Error('unexpected request')
    },
  }
  const read = await readSessionEvents(controller, 's1', { afterSeq: 3 })
  assert.equal(read.ok, true)
  assert.deepEqual(read.events.map((event) => event.seq), [4, 9, 10])
  assert.equal(read.cursor, 10)
  assert.equal(calls[0].throughSeq, undefined)
  assert.equal(calls[1].beforeSeq, 9)
  assert.equal(calls[1].throughSeq, 10)
})

test('attachments: scans user file blocks and links in text, ignores synthetic/assistant messages', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  const at5 = new Date(Date.UTC(2026, 0, 1) + 5000).toISOString()
  const at6 = new Date(Date.UTC(2026, 0, 1) + 6000).toISOString()
  controller.bySession.s1 = [
    userEvent(5, [
      { type: 'file', attachment: { attachmentId: 'aa', name: 'brief.pptx', bytes: 12345 } },
      { type: 'text', text: '看 https://example.com/a?b=1，还有 https://example.org/x）。' },
    ]),
    userEvent(6, '再贴一个 http://foo.test/path. 和 https://example.net/ok'),
    userEvent(7, [
      { type: 'file', attachment: { attachmentId: 'bb', name: 'ignored.txt', bytes: 1 } },
      { type: 'text', text: 'https://ignored.test/x' },
    ], { kind: 'agent-instructions' }),
    assistantEvent(8, 'https://assistant.test/y'),
    userEvent(9, [{ type: 'text', text: '没有链接' }]),
  ]
  const response = await call(handlers, '/api/clapperboard.attachments', { query: { film: 'demo' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body, [
    { kind: 'file', name: 'brief.pptx', bytes: 12345, seq: 5, at: at5 },
    { kind: 'link', name: 'https://example.com/a?b=1', url: 'https://example.com/a?b=1', seq: 5, at: at5 },
    { kind: 'link', name: 'https://example.org/x', url: 'https://example.org/x', seq: 5, at: at5 },
    { kind: 'link', name: 'http://foo.test/path', url: 'http://foo.test/path', seq: 6, at: at6 },
    { kind: 'link', name: 'https://example.net/ok', url: 'https://example.net/ok', seq: 6, at: at6 },
  ])
})

test('attachments: no session -> []; missing film 404; no controller 503; unreadable session 502', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('quiet', { title: 'Quiet' }))
  const quiet = await call(handlers, '/api/clapperboard.attachments', { query: { film: 'quiet' } })
  assert.equal(quiet.status, 200)
  assert.deepEqual(await quiet.json(), [])

  const missing = await call(handlers, '/api/clapperboard.attachments', { query: { film: 'nope' } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_film' })

  const noController = createRouteHandlers({ store, getController: () => null })
  const degraded = await call(noController, '/api/clapperboard.attachments', { query: { film: 'demo' } })
  assert.equal(degraded.status, 503)
  assert.deepEqual(await degraded.json(), { error: 'no_session_api' })

  controller.errors.add('s1')
  const unreadable = await call(handlers, '/api/clapperboard.attachments', { query: { film: 'demo' } })
  assert.equal(unreadable.status, 502)
  assert.deepEqual(await unreadable.json(), { error: 'session_unreadable' })
})

test('reconcile: scans serialized whole content of user messages for old and metadata markers', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  await store.writeNotes('demo', [
    draftNote('nold', '旧记号'),
    draftNote('nmeta', '新记号'),
    draftNote('nplain', '只提到'),
  ])
  // Put a cut draft in place to verify clapperboard-cut metadata too.
  const storeCut = await import('../host/cut.js')
  await storeCut.createCut(store, 'demo', {
    base: 'v01', clips: [{ shot: 'a', version: 'v01' }],
  })
  const cutId = (await storeCut.readCut(store, 'demo')).id

  controller.bySession.s1 = [
    // bare text mention and partial markers do not count
    userEvent(10, 'nplain 只是提到，clapperboard-note: 不是完整记号，[Clapperboard 意见 nplain 以及 clapperboard-cut:'),
    // marker lives in a non-text content block's metadata, not in text
    userEvent(11, [
      { type: 'text', text: '只发一句话' },
      { type: 'reference', metadata: 'clapperboard-note:nmeta' },
      { type: 'attachment', name: `clapperboard-cut:${cutId}` },
    ]),
    // old text marker still recognized inside serialized content
    userEvent(12, '文字里有 [Clapperboard 意见 nold] 结束'),
    // synthetic and assistant messages ignored
    userEvent(13, 'clapperboard-note:nplain', { kind: 'agent-instructions' }),
    assistantEvent(14, 'clapperboard-note:nplain'),
  ]

  const response = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  const byId = Object.fromEntries(body.notes.map((note) => [note.id, note]))
  assert.equal(byId.nold.state, 'sent')
  assert.equal(byId.nold.sentSeq, 12)
  assert.equal(byId.nmeta.state, 'sent')
  assert.equal(byId.nmeta.sentSeq, 11)
  assert.equal(byId.nplain.state, 'draft')
  assert.equal(byId.nplain.sentSeq, undefined)
  const cut = await storeCut.readCut(store, 'demo')
  assert.equal(cut.state, 'sent')
  assert.equal(cut.sentSeq, 11)
  assert.equal(cut.sentAt, new Date(Date.UTC(2026, 0, 1) + 11000).toISOString())
})

test('reconcile: unreadable session leaves a draft cut and scan cursor untouched too', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  const storeCut = await import('../host/cut.js')
  await storeCut.createCut(store, 'demo', { base: 'v01', clips: [{ shot: 'a', version: 'v01' }] })
  const cutId = (await storeCut.readCut(store, 'demo')).id
  controller.bySession.s1 = [userEvent(3, `clapperboard-cut:${cutId}`)]
  controller.errors.add('s1')
  const response = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(response.status, 200)
  const cut = await storeCut.readCut(store, 'demo')
  assert.equal(cut.state, 'draft')
  assert.equal(cut.sentSeq, undefined)
  await assert.rejects(readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'), { code: 'ENOENT' })
  controller.errors.delete('s1')
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  const sent = await storeCut.readCut(store, 'demo')
  assert.equal(sent.state, 'sent')
  assert.equal(sent.sentSeq, 3)
})

test('Z01: note delete and decide.clear reconcile first and refuse sent opinions; draft can still be deleted', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  await store.writeNotes('demo', [
    draftNote('ndraft', '还没发的草稿'),
    draftNote('nsent', '其实已经随消息发出去了'),
  ])

  // A real draft can still be deleted.
  const draftDelete = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: 'ndraft', delete: true },
  })
  assert.equal(draftDelete.status, 200)
  assert.deepEqual(await draftDelete.json(), { deleted: 'ndraft' })

  // nsent is still stored as draft, but the bound session already carries its marker:
  // reconcile first -> it is sent -> refuse delete with 409 {code:'already_sent'} and keep storage.
  controller.bySession.s1 = [userEvent(10, '[Clapperboard 意见 nsent]')]
  const refused = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: 'nsent', delete: true },
  })
  assert.equal(refused.status, 409)
  assert.deepEqual(await refused.json(), { code: 'already_sent' })
  let notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, 'nsent')
  assert.equal(notes[0].state, 'sent')
  assert.equal(notes[0].sentSeq, 10)
  const scan = JSON.parse(await readFile(join(store.filmDir('demo'), 'scan.json'), 'utf8'))
  assert.equal(scan.lastSeq, 10)
  const snapshot = JSON.stringify(notes)
  const refusedAgain = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: 'nsent', delete: true },
  })
  assert.equal(refusedAgain.status, 409)
  assert.deepEqual(await refusedAgain.json(), { code: 'already_sent' })
  assert.equal(JSON.stringify(await store.readNotes('demo')), snapshot)

  // decide.clear reconciles first too: a decision opinion already in the session is not cleared.
  const versions = await store.readVersions('demo')
  versions[0].decide = [{ id: 'q1', q: '选哪个', options: ['A', 'B'], assume: 0, blocking: true }]
  await store.writeVersions('demo', versions)
  const decision = (await store.decide('demo', { version: 'v01', id: 'q1', answer: 'A' })).note
  assert.equal(decision.state, 'draft')
  controller.bySession.s1.push(userEvent(20, `[Clapperboard 意见 ${decision.id}]`))
  const clear = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q1' },
  })
  assert.equal(clear.status, 200)
  const clearBody = await clear.json()
  assert.equal(clearBody.sent, true)
  assert.equal(clearBody.cleared, 0)
  notes = await store.readNotes('demo')
  const kept = notes.find((note) => note.id === decision.id)
  assert.ok(kept, 'sent decision opinion must remain')
  assert.equal(kept.state, 'sent')
  assert.equal(kept.decision.id, 'q1')
})

test('R01: unreadable bound session makes note delete and decide.clear return 503 try_again; unbound films still clear', async (t) => {
  const controller = makeEvents()
  const { store, handlers } = await setup(t, controller)
  await store.writeNotes('demo', [draftNote('ndraft', '还没发的草稿')])
  controller.errors.add('s1')

  const refusedDelete = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: 'ndraft', delete: true },
  })
  assert.equal(refusedDelete.status, 503)
  assert.deepEqual(await refusedDelete.json(), { code: 'try_again' })
  let notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, 'ndraft')

  const versions = await store.readVersions('demo')
  versions[0].decide = [{ id: 'q1', q: '选哪个', options: ['A', 'B'], assume: 0, blocking: true }]
  await store.writeVersions('demo', versions)
  const decision = (await store.decide('demo', { version: 'v01', id: 'q1', answer: 'A' })).note
  const refusedClear = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q1' },
  })
  assert.equal(refusedClear.status, 503)
  assert.deepEqual(await refusedClear.json(), { code: 'try_again' })
  notes = await store.readNotes('demo')
  assert.ok(notes.find((note) => note.id === decision.id))
  assert.equal(notes.find((note) => note.id === decision.id).state, 'draft')
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, undefined)

  // A film with no bound session cannot have sent anything: drafts still delete/clear.
  await store.createFilm(minimalFilm('unbound'))
  await store.writeVersions('unbound', [minimalVersion('v01', {
    decide: [{ id: 'q1', q: '选哪个', options: ['A', 'B'], assume: 0, blocking: true }],
  })])
  await store.writeNotes('unbound', [draftNote('nu', '没绑会话的草稿')])
  const deleted = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'unbound', note: 'nu', delete: true },
  })
  assert.equal(deleted.status, 200)
  assert.deepEqual(await deleted.json(), { deleted: 'nu' })
  const unboundDecision = (await store.decide('unbound', { version: 'v01', id: 'q1', answer: 'A' })).note
  const cleared = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'unbound', version: 'v01', id: 'q1' },
  })
  assert.equal(cleared.status, 200)
  assert.deepEqual(await cleared.json(), { sent: false, cleared: 1 })
  assert.equal((await store.readNotes('unbound')).some((note) => note.id === unboundDecision.id), false)
})
