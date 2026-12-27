import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { budgetLine, carryCap, readBudget } from '../host/budget.js'
import { tempDir, minimalFilm } from './helpers.js'

async function board(t, { refuse = false } = {}) {
  const dir = await tempDir(t), folder = join(dir, 'films', 'demo'), said = []
  await mkdir(folder, { recursive: true })
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', { title: 'Demo', dir: folder, session: { id: 's1', title: '导演' } }))
  const controller = {
    async list() { return { items: [{ sessionId: 's1', running: false, cwd: folder, updatedAt: 1, projections: { values: {} } }] } },
    async state() { return { running: false, pendingInput: [] } },
    async prompt(ask) { if (refuse) return { accepted: false }; said.push(ask.content[0].text); return { accepted: true } },
  }
  const runner = { run: async ({ script, args }) => script === 'budget.py' && args[0] === 'show'
    ? { ok: true, stdout: JSON.stringify({ spent: 46.4, takes: 11, unknown: 1, shot_seconds: 46, used_seconds: 24.3, cap: 100 }) } : { ok: false } }
  const handlers = createRouteHandlers({ store, getController: () => controller, runner })
  const call = async (path, { body, query } = {}) => {
    const handler = handlers.find((x) => x.path === '/api/clapperboard.' + path && x.methods.includes(body ? 'POST' : 'GET'))
    const r = await handler.fetch(new Request('http://local/api/clapperboard.' + path + (query ? '?' + new URLSearchParams(query) : ''),
      body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}))
    return { status: r.status, body: await r.json() }
  }
  const row = async () => (await call('film', { query: { id: 'demo' } })).body.film.budget
  const wait = () => writeFile(join(folder, '.cb-budget-ask.json'), JSON.stringify({ need: 40, left: 12, cap: 100, spent: 88, count: 3, names: ['gate', 'sip', 'end'] }))
  return { folder, said, call, row, wait }
}

test('the limit is set, shown on the row, changed and taken away', async (t) => {
  const { folder, call, row, said } = await board(t)
  assert.deepEqual(await row(), { cap: null, spent: null, takes: 0, unknown: 0, ask: null })
  assert.equal((await call('budget.set', { body: { film: 'demo', cap: 100 } })).status, 200)
  assert.equal(JSON.parse(await readFile(join(folder, '.cb-budget.json'), 'utf8')).cap, 100)
  assert.equal((await row()).cap, 100)
  await call('budget.set', { body: { film: 'demo', cap: null } })
  assert.equal((await row()).cap, null)
  assert.deepEqual(said, [])
  for (const cap of [0, -5, '100', 2e6, undefined]) assert.equal((await call('budget.set', { body: { film: 'demo', cap } })).status, 400, String(cap))
  assert.equal((await call('budget.set', { body: { film: 'nope', cap: 10 } })).status, 404)
})

test('counted again: what was shot and how much of it the cut uses', async (t) => {
  const { call } = await board(t)
  const { budget } = (await call('budget', { query: { film: 'demo' } })).body
  assert.equal(budget.spent, 46.4)
  assert.equal(budget.shot, 46)
  assert.equal(budget.used, 24.3)
  assert.equal(budget.unknown, 1)
})

test('one press on a batch that waited raises the limit and the director goes on', async (t) => {
  const { folder, call, row, said, wait } = await board(t)
  await call('budget.set', { body: { film: 'demo', cap: 100 } })
  await wait()
  assert.deepEqual((await row()).ask, { need: 40, spent: 88, left: 12, count: 3 })
  // Not enough yet: kept, nobody told, still asking.
  assert.equal((await call('budget.set', { body: { film: 'demo', cap: 110 } })).body.told, null)
  assert.equal((await row()).ask.left, 22)
  assert.deepEqual(said, [])
  const done = await call('budget.set', { body: { film: 'demo', cap: 150 } })
  assert.equal(done.body.told, true)
  assert.match(said[0], /¥150.*接着拍：gate、sip、end/)
  assert.equal((await row()).ask, null)
  await assert.rejects(stat(join(folder, '.cb-budget-ask.json')))
})

test('or it is finished with what there is, the limit untouched', async (t) => {
  const { call, row, said, wait } = await board(t)
  await call('budget.set', { body: { film: 'demo', cap: 100 } })
  await wait()
  assert.equal((await call('budget.set', { body: { film: 'demo', go: 'less' } })).body.told, true)
  assert.match(said[0], /别再提交新的/)
  assert.deepEqual([(await row()).cap, (await row()).ask], [100, null])
})

test('the director cannot be reached: the limit is saved and the answer says so', async (t) => {
  const { call, row, wait } = await board(t, { refuse: true })
  await call('budget.set', { body: { film: 'demo', cap: 100 } })
  await wait()
  assert.deepEqual((await call('budget.set', { body: { film: 'demo', cap: 150 } })).body, { cap: 150, told: false })
  assert.equal((await row()).cap, 150)
})

test('the director is told the limit where it begins, and nothing when there is nothing to tell', () => {
  assert.equal(budgetLine(null), '')
  assert.equal(budgetLine({ cap: null, spent: null }), '')
  assert.match(budgetLine({ cap: 100, spent: 46.4 }), /上限 ¥100，花了约 ¥46，还剩 ¥54/)
  assert.match(budgetLine({ cap: 50, spent: 60 }), /还剩 ¥0/)
  assert.match(budgetLine({ cap: null, spent: 82 }), /¥82，没设上限/)
})

test('a copy keeps the limit and starts its own account', async (t) => {
  const dir = await tempDir(t), from = { dir: join(dir, 'a') }, to = { dir: join(dir, 'b') }
  const store = createStore({ root: join(dir, 'store'), filmsRoot: dir })
  await mkdir(from.dir); await mkdir(to.dir)
  await carryCap(store, from, to)
  assert.equal((await readBudget(to)).cap, null)
  await writeFile(join(from.dir, '.cb-budget.json'), JSON.stringify({ cap: 80 }))
  await writeFile(join(from.dir, '.cb-spend.json'), JSON.stringify({ spent: 69 }))
  await carryCap(store, from, to)
  assert.deepEqual(await readBudget(to), { cap: 80, spent: null, takes: 0, unknown: 0, ask: null })
})
