import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createStore } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { readStatus } from '../host/status.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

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
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  return { dir, store, controller, handlers, byName }
}

test('status: tool sets one-line status; film route and FilmRow expose it; done clears it', async (t) => {
  const { store, handlers, byName } = await fixture(t)
  const tool = byName.clapperboard_status
  const unbound = await tool.execute({ doing: '在排分镜' }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))

  const set = await tool.execute({ doing: '  在改第二镜  ', eta: 90 }, { agent: { id: 's1' } })
  assert.ok(set.text.includes('在改第二镜'))
  assert.ok(set.text.includes('90'))

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.ok(film.film.status)
  assert.equal(film.film.status.doing, '在改第二镜')
  assert.equal(film.film.status.eta, 90)
  assert.ok(Date.parse(film.film.status.since))
  assert.equal(Object.prototype.hasOwnProperty.call(film.film.status, 'doing'), true)

  const rows = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(rows.films[0].status.doing, '在改第二镜')

  const cleared = await tool.execute({ done: true }, { agent: { id: 's1' } })
  assert.ok(cleared.text.includes('已清掉'))
  const after = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(after.film.status, null)
})

test('status: rejects over 40 chars, newlines, bad eta, without changing stored status', async (t) => {
  const { store, handlers, byName } = await fixture(t)
  const tool = byName.clapperboard_status
  await tool.execute({ doing: '先占一个状态' }, { agent: { id: 's1' } })

  const tooLong = await tool.execute({ doing: '一'.repeat(41) }, { agent: { id: 's1' } })
  assert.ok(tooLong.text.includes('40 字'))
  const newline = await tool.execute({ doing: '第一行\n第二行' }, { agent: { id: 's1' } })
  assert.ok(newline.text.includes('不能换行'))
  const empty = await tool.execute({ doing: '   ' }, { agent: { id: 's1' } })
  assert.ok(empty.text.includes('doing'))
  const badEta = await tool.execute({ doing: '在改', eta: -1 }, { agent: { id: 's1' } })
  assert.ok(badEta.text.includes('eta'))

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.status.doing, '先占一个状态')
  // exactly 40 chars is accepted
  const forty = await tool.execute({ doing: '一'.repeat(40) }, { agent: { id: 's1' } })
  assert.ok(forty.text.includes('已记下'))
})

test('status: expires after since + max(eta*3, 600s); film route returns null once expired', async (t) => {
  const { store, handlers, byName } = await fixture(t)
  const tool = byName.clapperboard_status
  await tool.execute({ doing: '很快就好', eta: 30 }, { agent: { id: 's1' } })
  const saved = JSON.parse(await readFile(join(store.filmDir('demo'), 'status.json'), 'utf8'))
  const sinceMs = Date.parse(saved.since)
  assert.ok(await readStatus(store, 'demo', sinceMs + 599_000))
  assert.equal(await readStatus(store, 'demo', sinceMs + 601_000), null)

  // Larger eta stretches the ttl to eta * 3.
  await tool.execute({ doing: '大活', eta: 1000 }, { agent: { id: 's1' } })
  const saved2 = JSON.parse(await readFile(join(store.filmDir('demo'), 'status.json'), 'utf8'))
  const since2 = Date.parse(saved2.since)
  assert.ok(await readStatus(store, 'demo', since2 + 2_999_000))
  assert.equal(await readStatus(store, 'demo', since2 + 3_001_000), null)

  // Old status on disk is expired from the route's point of view.
  await writeFile(join(store.filmDir('demo'), 'status.json'), JSON.stringify({
    doing: '以前在做的事', since: new Date(Date.now() - 700_000).toISOString(), eta: 10,
  }))
  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.status, null)
})

test('status: successful publish clears status', async (t) => {
  const { store, byName } = await fixture(t)
  await byName.clapperboard_status.execute({ doing: '在出片', eta: 120 }, { agent: { id: 's1' } })
  const work = join(store.filmsRoot, '..', 'work-status')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = join(work, 'delivery.json')
  await writeFile(delivery, JSON.stringify({ label: 'v02', video, timeline, say: '好了', changed: [], open: [], decide: [], gates: [], answers: [] }))
  const result = await publishDelivery(store, 'demo', delivery)
  assert.equal(result.error, undefined)
  assert.equal(await readStatus(store, 'demo'), null)
  assert.equal(await readFile(join(store.filmDir('demo'), 'status.json'), 'utf8').then(() => true, () => false), false)
})
