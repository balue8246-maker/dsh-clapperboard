import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { forgetSessions, observeSession, noteTool, scriptFromRaw, sessionSeen, toolSay, workOf, workPath, PROGRESS_FILE } from '../host/work.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

// 「导演在做」(CONTRACT §25): when the round started, the last sign of life, the latest plain line.
const T0 = Date.parse('2026-12-20T03:00:00Z')
const min = (n) => n * 60000

test('work: a round starts when the session is first seen running; the cursor moving is a sign of life', () => {
  forgetSessions()
  observeSession('s', { running: false, cursor: 4 }, T0)
  assert.equal(workOf({ running: false, seen: sessionSeen('s'), status: null, script: null, now: T0 }), null, 'not running: no work')
  observeSession('s', { running: true, cursor: 5 }, T0 + 1000)
  observeSession('s', { running: true, cursor: 5 }, T0 + min(3))
  let work = workOf({ running: true, seen: sessionSeen('s'), status: null, script: null, now: T0 + min(3) })
  assert.equal(work.since, new Date(T0 + 1000).toISOString())
  assert.equal(work.at, new Date(T0 + 1000).toISOString(), 'no step since the start: the start is the last sign of life')
  assert.equal(work.say, null)
  observeSession('s', { running: true, cursor: 9 }, T0 + min(4))
  work = workOf({ running: true, seen: sessionSeen('s'), status: null, script: null, now: T0 + min(5) })
  assert.equal(work.since, new Date(T0 + 1000).toISOString(), 'the start does not move')
  assert.equal(work.at, new Date(T0 + min(4)).toISOString(), 'a step moved it')
  // The round ends; the next one starts fresh.
  observeSession('s', { running: false, cursor: 12 }, T0 + min(6))
  assert.equal(sessionSeen('s').ended, T0 + min(6))
  observeSession('s', { running: true, cursor: 13 }, T0 + min(20))
  assert.equal(sessionSeen('s').since, T0 + min(20))
  // A read that cannot tell (no session API) changes nothing.
  observeSession('s', { running: null }, T0 + min(21))
  assert.equal(sessionSeen('s').running, true)
})

test('work: the latest of the director\'s own line, a script line and a tool line is what it says', () => {
  forgetSessions()
  observeSession('s', { running: true, cursor: 1 }, T0)
  noteTool('s', '在看你的意见', T0 + 2000)
  let work = workOf({ running: true, seen: sessionSeen('s'), status: null, script: null, now: T0 + 5000 })
  assert.deepEqual([work.say, work.from, work.sayAt], ['在看你的意见', 'tool', new Date(T0 + 2000).toISOString()])
  const status = { doing: '在出第 2 个镜头（共 5 个）', since: new Date(T0 + min(1)).toISOString(), eta: null }
  work = workOf({ running: true, seen: sessionSeen('s'), status, script: null, now: T0 + min(2) })
  assert.deepEqual([work.say, work.from], ['在出第 2 个镜头（共 5 个）', 'director'])
  const script = scriptFromRaw({ say: '在出一段视频', at: new Date(T0 + min(3)).toISOString(), wait: 900 })
  work = workOf({ running: true, seen: sessionSeen('s'), status, script, now: T0 + min(4) })
  assert.deepEqual([work.say, work.from], ['在出一段视频', 'script'])
  // A line left over from an earlier round is not this round's.
  const old = scriptFromRaw({ say: '一段视频出好了', at: new Date(T0 - min(30)).toISOString() })
  work = workOf({ running: true, seen: sessionSeen('s'), status: null, script: old, now: T0 + min(4) })
  assert.equal(work.say, '在看你的意见')
  // …even when it is the only line there is: this round has said nothing yet.
  forgetSessions()
  observeSession('s', { running: true, cursor: 1 }, T0)
  const oldStatus = { doing: '在改第二镜', since: new Date(T0 - min(8)).toISOString(), eta: null }
  work = workOf({ running: true, seen: sessionSeen('s'), status: oldStatus, script: old, now: T0 + min(4) })
  assert.deepEqual([work.say, work.sayAt, work.from], [null, null, null])
  assert.equal(work.at, new Date(T0).toISOString(), 'and it is no sign of life either')
})

test('work: a script waiting on a model counts as alive for as long as it said it may wait, no longer', () => {
  forgetSessions()
  observeSession('s', { running: true, cursor: 1 }, T0)
  const script = scriptFromRaw({ say: '在出一段视频', at: new Date(T0 + min(1)).toISOString(), wait: 900 })
  let work = workOf({ running: true, seen: sessionSeen('s'), status: null, script, now: T0 + min(9) })
  assert.equal(work.at, new Date(T0 + min(9)).toISOString(), 'still inside its 15 minutes: alive now')
  work = workOf({ running: true, seen: sessionSeen('s'), status: null, script, now: T0 + min(40) })
  assert.equal(work.at, new Date(T0 + min(16)).toISOString(), 'past them: the last sign of life is when the wait ran out')
  const done = scriptFromRaw({ say: '一段视频出好了', at: new Date(T0 + min(3)).toISOString() })
  work = workOf({ running: true, seen: sessionSeen('s'), status: null, script: done, now: T0 + min(40) })
  assert.equal(work.at, new Date(T0 + min(3)).toISOString(), 'a finished script waits on nothing')
})

test('work: without a session API an unexpired status still says the director is at it; a stopped session never does', () => {
  const status = { doing: '在排分镜', since: new Date(T0).toISOString(), eta: null }
  const work = workOf({ running: null, seen: null, status, script: null, now: T0 + min(2) })
  assert.deepEqual([work.since, work.say], [new Date(T0).toISOString(), '在排分镜'])
  assert.equal(workOf({ running: false, seen: null, status, script: null, now: T0 + min(2) }), null,
    'the session is known to have stopped: a status it forgot to clear does not keep 导演在做 on the board')
  assert.equal(workOf({ running: null, seen: null, status: null, script: null, now: T0 }), null)
})

test('work: script lines are one short line with a time, or nothing', () => {
  assert.equal(scriptFromRaw(null), null)
  assert.equal(scriptFromRaw({ say: '', at: new Date(T0).toISOString() }), null)
  assert.equal(scriptFromRaw({ say: '在出一张画面', at: 'yesterday' }), null)
  const long = scriptFromRaw({ say: '字'.repeat(80) + '\n第二行', at: new Date(T0).toISOString(), wait: 99999 })
  assert.equal(Array.from(long.say).length, 40)
  assert.equal(long.wait, 3600)
})

test('work: the tools the director calls say what it is doing in plain words; status and unknown tools say nothing', () => {
  assert.equal(toolSay('clapperboard_notes', { action: 'list' }), '在看你的意见')
  assert.equal(toolSay('clapperboard_notes', { action: 'answer' }), '在回你的意见')
  assert.equal(toolSay('clapperboard_publish', {}), '在把新的一版放上板子')
  assert.equal(toolSay('clapperboard_film', undefined), '在看这部片现在的情况')
  assert.equal(toolSay('clapperboard_film', { action: 'list' }), '')
  assert.equal(toolSay('clapperboard_status', { doing: 'x' }), '')
  for (const name of ['clapperboard_notes', 'clapperboard_publish', 'clapperboard_samples', 'clapperboard_cards', 'clapperboard_story', 'clapperboard_idea']) {
    const say = toolSay(name, {})
    assert.ok(say && !/[A-Za-z_]/.test(say), `${name}: plain words, no tool names (${say})`)
  }
})

function call(handlers, path, { method = 'GET', query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, { method }))
}

test('work: GET film and GET films carry the same `work` while the director session runs; null once it stops', async (t) => {
  forgetSessions()
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const state = { running: false, cursor: 1, pendingInput: [] }
  const controller = {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    async list() { return { items: this.sessions } },
    async state() { return { ...state } },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  const work = join(dir, 'films', 'demo-dir')
  await mkdir(work, { recursive: true })
  await store.createFilm(minimalFilm('demo', { title: 'Demo', dir: work, session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())

  let film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.work, null)

  state.running = true
  state.cursor = 2
  const before = Date.now()
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.ok(film.film.work, 'running: work is there')
  assert.ok(Date.parse(film.film.work.since) >= before - 5)
  assert.equal(film.film.work.say, null)

  // The director reads his notes: the board can say so.
  await byName.clapperboard_notes.execute({ action: 'list' }, { agent: { id: 's1' } })
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.deepEqual([film.film.work.say, film.film.work.from], ['在看你的意见', 'tool'])

  // Its own word is newer.
  await byName.clapperboard_status.execute({ doing: '在出第 2 个镜头（共 5 个）' }, { agent: { id: 's1' } })
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.deepEqual([film.film.work.say, film.film.work.from], ['在出第 2 个镜头（共 5 个）', 'director'])

  // A script of the skill writes its line into the film's own directory.
  await writeFile(join(work, PROGRESS_FILE), JSON.stringify({ say: '在出一段视频', at: new Date(Date.now() + 1000).toISOString(), wait: 900 }))
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.deepEqual([film.film.work.say, film.film.work.from], ['在出一段视频', 'script'])
  const rows = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.deepEqual(rows.films[0].work.say, film.film.work.say, 'the list row says the same')
  assert.equal(rows.films[0].work.since, film.film.work.since)

  // The Host restarts in the middle of the round: the round still counts from when it started.
  const since = film.film.work.since
  assert.equal(JSON.parse(await readFile(workPath(store, 'demo'), 'utf8')).since, since, 'the start is kept with the film')
  forgetSessions()
  await new Promise((resolve) => setTimeout(resolve, 15))
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.work.since, since, 'not from the restart')

  state.running = false
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.work, null, 'stopped: nothing is being done, whatever was last said')
  await assert.rejects(readFile(workPath(store, 'demo'), 'utf8'), { code: 'ENOENT' }, 'and the kept start goes with it')

  // The next round is a new start, even when the Host was not watching it begin (restarted while it ran).
  forgetSessions()
  state.running = true
  await new Promise((resolve) => setTimeout(resolve, 15))
  film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.ok(Date.parse(film.film.work.since) > Date.parse(since), 'a later round never inherits an earlier start')
})
