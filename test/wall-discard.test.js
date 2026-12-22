import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { addSampleWall } from '../host/samples.js'
import { addCards, readCards } from '../host/cards.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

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

function userEvent(seq, text) {
  return {
    type: 'user/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    bySession: {},
    errors: new Set(),
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events(request) {
      const sid = request.address.sessionId
      if (this.errors.has(sid)) throw new Error('unreadable')
      const all = this.bySession[sid] || []
      return { records: all.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
    },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const srcDir = join(dir, 'src')
  await mkdir(srcDir, { recursive: true })
  const images = []
  for (let i = 0; i < 4; i++) {
    const path = join(srcDir, `wall-${i}.png`)
    await writeFile(path, Buffer.from(`wall-image-${i}`))
    images.push(path)
  }
  return { store, controller, handlers, images }
}

const deleteNote = (handlers, noteId) => call(handlers, '/api/clapperboard.note.update', {
  method: 'POST', body: { film: 'demo', note: noteId, delete: true },
})

async function walls(handlers) {
  return (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
}

async function cards(handlers) {
  return (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
}

test('wall discard: deleting the pick draft note clears the wall picked, noteId and the note', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const { wall } = await addSampleWall(store, 'demo', {
    shot: 'b', kind: '画风',
    items: [{ label: '冷一点', image: images[0] }, { label: '暖一点', image: images[1] }],
  })
  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: wall.id, picks: [1] },
  })).json()
  assert.deepEqual(picked.picked, [1])
  assert.equal(picked.note.comment, '照这个来：暖一点')
  let list = await walls(handlers)
  assert.deepEqual(list[0].picked, [1])
  assert.equal(list[0].noteId, picked.noteId)

  const res = await deleteNote(handlers, picked.noteId)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { deleted: picked.noteId })

  list = await walls(handlers)
  assert.equal(list[0].picked, null)
  assert.equal(list[0].noteId, null)
  assert.deepEqual(await store.readNotes('demo'), [])
  // Same stored shape as sample.pick {picks: []}: picked is null and noteId is gone (not null).
  const raw = JSON.parse(await readFile(join(store.filmDir('demo'), 'samples.json'), 'utf8'))
  assert.equal(raw.samples[0].picked, null)
  assert.equal(Object.prototype.hasOwnProperty.call(raw.samples[0], 'noteId'), false)
})

test('wall discard: a sent pick note cannot be deleted whole and its wall stays picked', async (t) => {
  const { store, controller, handlers, images } = await fixture(t)
  const { wall } = await addSampleWall(store, 'demo', {
    shot: 'b', kind: '画风',
    items: [{ label: '冷一点', image: images[0] }, { label: '暖一点', image: images[1] }],
  })
  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: wall.id, picks: [0] },
  })).json()
  controller.bySession.s1 = [userEvent(4, `[Clapperboard 意见 ${picked.noteId}]`)]

  const res = await deleteNote(handlers, picked.noteId)
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { code: 'already_sent' })
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, picked.noteId)
  assert.equal(notes[0].state, 'sent')
  const list = await walls(handlers)
  assert.deepEqual(list[0].picked, [0])
  assert.equal(list[0].noteId, picked.noteId)
})

test('wall discard: a legacy wall without a stored noteId is also cleared when its pick draft is deleted', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const { wall } = await addSampleWall(store, 'demo', {
    shot: 'b', kind: '画风',
    items: [{ label: '冷一点', image: images[0] }, { label: '暖一点', image: images[1] }],
  })
  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: wall.id, picks: [0] },
  })).json()
  const path = join(store.filmDir('demo'), 'samples.json')
  const raw = JSON.parse(await readFile(path, 'utf8'))
  delete raw.samples[0].noteId
  await writeFile(path, JSON.stringify(raw, null, 2) + '\n')

  const res = await deleteNote(handlers, picked.noteId)
  assert.equal(res.status, 200)
  const list = await walls(handlers)
  assert.equal(list[0].picked, null)
  assert.equal(list[0].noteId, null)
  assert.deepEqual(await store.readNotes('demo'), [])
})

test('card discard: deleting the pick draft note unlocks the card like withdrawing the pick', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const added = await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = added.card.id
  const picked = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  let list = await cards(handlers)
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 0)
  assert.equal(list[0].locked.noteId, picked.noteId)

  const res = await deleteNote(handlers, picked.noteId)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { deleted: picked.noteId })

  list = await cards(handlers)
  assert.equal(list[0].state, 'open')
  assert.equal(list[0].picked, null)
  assert.equal(list[0].locked, null)
  assert.deepEqual(await store.readNotes('demo'), [])
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked, null)
  assert.equal(stored.picked, null)
})

test('card discard: deleting the current pick note falls back to the previous lock that still has its note', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const added = await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = added.card.id
  const first = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  const second = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()
  assert.notEqual(second.noteId, first.noteId)

  const res = await deleteNote(handlers, second.noteId)
  assert.equal(res.status, 200)
  const list = await cards(handlers)
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 0)
  assert.deepEqual(list[0].locked, { n: 0, round: 1, noteId: first.noteId })
  assert.deepEqual((await store.readNotes('demo')).map((note) => note.id), [first.noteId])
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked.noteId, first.noteId)
  assert.deepEqual(stored.lockHistory, [])
})

test('card discard: deleting an older pick note drops it from lockHistory so withdrawing cannot restore it', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const added = await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = added.card.id
  const first = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  const second = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()

  const res = await deleteNote(handlers, first.noteId)
  assert.equal(res.status, 200)
  let list = await cards(handlers)
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 1)
  assert.equal(list[0].locked.noteId, second.noteId)
  const stored = (await readCards(store, 'demo'))[0]
  assert.deepEqual(stored.lockHistory, [])

  // Withdrawing the live pick now leaves the card open: the deleted old lock is not brought back.
  const withdrawn = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })).json()
  assert.equal(withdrawn.card.state, 'open')
  assert.equal(withdrawn.card.picked, null)
  assert.equal(withdrawn.card.locked, null)
  assert.deepEqual(await store.readNotes('demo'), [])
})

test('wall discard: a wall or card file that cannot be read does not leave the deletion half done', async (t) => {
  const { store, handlers } = await fixture(t)
  const noteId = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '这里慢一点' })).note.id
  assert.ok(noteId)
  await writeFile(join(store.filmDir('demo'), 'cards.json'), '{not json')
  await writeFile(join(store.filmDir('demo'), 'samples.json'), '{not json')
  const res = await deleteNote(handlers, noteId)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { deleted: noteId })
  assert.deepEqual(await store.readNotes('demo'), [])
})
