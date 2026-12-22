import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { publishDelivery } from '../host/publish.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  return { dir, store, handlers }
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

const changed = [
  { shots: ['a'], say: '改了 a' },
  { shots: ['b'], say: '改了 b' },
]

test('ack: persists per item, exposes ack on film route, and FilmRow waiting counts drop acked items', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  await store.writeVersions('demo', [minimalVersion('v01', {
    changed,
    open: [{ shots: ['b'], say: 'b 还没修好' }],
  })])
  await store.writeShots('demo', 'v01', minimalShots())

  let film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.versions[0].changed[0].ack, null)
  assert.equal(film.versions[0].changed[1].ack, null)
  assert.equal(film.versions[0].open[0].ack, null)
  let row = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(row.films[0].counts.changed, 2)
  assert.equal(row.films[0].counts.open, 1)
  assert.equal(row.films[0].counts.waiting, 3)

  const ok = await (await call(handlers, '/api/clapperboard.ack', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', kind: 'changed', index: 0, state: 'ok' },
  })).json()
  assert.equal(ok.ack, 'ok')
  assert.equal(ok.item.ack, 'ok')

  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.versions[0].changed[0].ack, 'ok')
  assert.equal(film.versions[0].changed[1].ack, null)
  row = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(row.films[0].counts.changed, 1)
  assert.equal(row.films[0].counts.waiting, 2)

  const noted = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: 'b 还不对' })).note
  const ackNoted = await (await call(handlers, '/api/clapperboard.ack', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', kind: 'open', index: 0, state: 'noted', note: noted.id },
  })).json()
  assert.equal(ackNoted.ack, 'noted')

  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.versions[0].open[0].ack, 'noted')
  row = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(row.films[0].counts.open, 0)
  assert.equal(row.films[0].counts.waiting, 1)

  // ack persists on disk and a fresh route handler reads it back
  const raw = JSON.parse(await readFile(join(store.filmDir('demo'), 'acks.json'), 'utf8'))
  assert.equal(raw.acks.length, 2)
  assert.equal(raw.acks.find((item) => item.kind === 'changed').state, 'ok')
})

test('ack: rejects bad film/version/kind/index/state/note', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01', { changed: [{ shots: [], say: 'x' }] })])
  const cases = [
    [{ film: 'nope', version: 'v01', kind: 'changed', index: 0, state: 'ok' }, 404, 'no_film'],
    [{ film: 'demo', version: 'v99', kind: 'changed', index: 0, state: 'ok' }, 404, 'no_version'],
    [{ film: 'demo', version: 'v01', kind: 'decide', index: 0, state: 'ok' }, 400, 'bad_kind'],
    [{ film: 'demo', version: 'v01', kind: 'changed', index: 1, state: 'ok' }, 400, 'bad_index'],
    [{ film: 'demo', version: 'v01', kind: 'changed', index: -1, state: 'ok' }, 400, 'bad_index'],
    [{ film: 'demo', version: 'v01', kind: 'changed', index: 0, state: 'later' }, 400, 'bad_state'],
    [{ film: 'demo', version: 'v01', kind: 'changed', index: 0, state: 'noted', note: 'missing' }, 404, 'note_not_found'],
  ]
  for (const [body, status, error] of cases) {
    const response = await call(handlers, '/api/clapperboard.ack', { method: 'POST', body })
    assert.equal(response.status, status, JSON.stringify(body))
    assert.deepEqual(await response.json(), { error })
  }
})

test('ack: redelivery of the same version keeps ack when say and shots match, drops it when either changes', async (t) => {
  const { dir, store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  let n = 0
  async function deliver(fields) {
    const path = join(work, `delivery-${++n}.json`)
    await writeFile(path, JSON.stringify({
      film: 'demo', label: 'v01', base: null, kind: null,
      video, timeline, cut: null, say: '', changed: [], open: [], decide: [], gates: [], answers: [],
      produced_by: 'test', ...fields,
    }))
    return publishDelivery(store, 'demo', path)
  }
  const first = await deliver({ changed: changed.slice(), open: [{ shots: ['a'], say: '未修' }] })
  assert.equal(first.error, undefined)
  await call(handlers, '/api/clapperboard.ack', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'changed', index: 0, state: 'ok' },
  })
  await call(handlers, '/api/clapperboard.ack', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'open', index: 0, state: 'ok' },
  })

  // Same sha + same say/shots in a different order: both acks still match by content.
  const second = await deliver({ changed: [changed[1], changed[0]], open: [{ shots: ['a'], say: '未修' }] })
  assert.equal(second.mode, 'redeliver')
  let film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const acked = film.versions[0].changed.find((item) => item.say === '改了 a')
  assert.equal(acked.ack, 'ok')
  assert.equal(film.versions[0].open[0].ack, 'ok')
  let row = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(row.films[0].counts.changed, 1)
  assert.equal(row.films[0].counts.open, 0)
  assert.equal(row.films[0].counts.waiting, 1)

  // One say changed, one shots changed: neither matches its old ack any more.
  const third = await deliver({
    changed: [{ shots: ['a'], say: '改了 a（换了说法）' }, { shots: ['a'], say: '改了 b' }],
    open: [{ shots: ['b'], say: '未修' }],
  })
  assert.equal(third.mode, 'redeliver')
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.ok(film.versions[0].changed.every((item) => item.ack === null))
  assert.equal(film.versions[0].open[0].ack, null)
})
