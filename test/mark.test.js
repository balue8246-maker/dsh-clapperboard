import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { sendDrafts } from '../host/director.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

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

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    prompts: [],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async prompt(request) { this.prompts.push(request); return { accepted: true } },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  return { dir, store, controller, handlers, byName }
}

test('mark note: empty comment allowed, stores image with imagePath, can be sent and reconciled', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  const posted = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', kind: 'mark', frame: 14, comment: '', image: TINY_JPEG_B64 },
  })
  assert.equal(posted.status, 200)
  const { note } = await posted.json()
  assert.equal(note.kind, 'mark')
  assert.equal(note.state, 'draft')
  assert.equal(note.comment, '')
  assert.equal(note.shot.id, 'b')
  assert.equal(note.frame, 14)
  assert.equal(note.image, `notes/${note.id}.jpg`)
  assert.ok(existsSync(note.imagePath))
  assert.equal(note.imagePath, join(store.filmDir('demo'), note.image))

  // mark with no frame and no comment is also a valid bare mark
  const bare = await call(handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'mark' },
  })
  assert.equal(bare.status, 200)
  const bareBody = await bare.json()
  assert.equal(bareBody.note.kind, 'mark')
  assert.equal(bareBody.note.state, 'draft')

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.counts.draft, 2)

  const sent = await sendDrafts(store, controller, 'demo')
  assert.equal(sent.sent, 2)
  assert.ok(controller.prompts[0].content[0].text.includes('看的时候在这里点了一下，没说话'))
  assert.ok(controller.prompts[0].content[0].text.includes(note.imagePath))

  const list = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo', state: 'sent' })
  assert.ok(list.text.includes('看的时候在这里点了一下，没说话'))
  assert.ok(list.text.includes(note.imagePath))
  assert.ok(list.text.includes(note.id))
})

test('mark note: draft reconciles to sent via metadata marker like other notes', async (t) => {
  const { store, controller, handlers } = await fixture(t)
  const posted = await (await call(handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'mark', frame: 3, image: TINY_JPEG_B64 },
  })).json()
  controller.bySession = { s1: [{
    type: 'user/message', seq: 9, time: Date.UTC(2026, 0, 1) + 9000,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: `clapperboard-note:${posted.note.id}` }] },
  }] }
  controller.events = async (request) => {
    const sid = request.address.sessionId
    const all = controller.bySession[sid] || []
    return { records: all.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
  }
  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const read = film.notes.find((item) => item.id === posted.note.id)
  assert.equal(read.state, 'sent')
  assert.equal(read.sentSeq, 9)
})
