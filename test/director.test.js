import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { agentsMarkdown, ensureFilmsWorkspace, ensureRootAgents, composeMessage, sendDrafts, filmNew, sanitizeFilmFolderName } from '../host/director.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

function fakeController() {
  return {
    calls: [],
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1700000000000, projections: { values: { title: '导演会话' } } }],
    async list() { return { items: this.sessions } },
    async state({ sessionId }) {
      const item = this.sessions.find((s) => s.sessionId === sessionId)
      return { running: item ? Boolean(item.running) : false, pendingInput: [] }
    },
    async prompt(request, signal) {
      this.calls.push({ kind: 'prompt', request, hasSignal: !!signal })
      if (this.promptError) throw this.promptError
      return { accepted: true }
    },
    async create({ cwd, workspaceId }) {
      this.calls.push({ kind: 'create', cwd, workspaceId })
      const sessionId = 'session-new-' + this.sessions.length
      this.sessions.push({ sessionId, running: true, cwd: cwd || `/work/${workspaceId || 'ws'}`, updatedAt: Date.now(), projections: { values: { title: '新会话' } } })
      return { sessionId }
    },
    async rename({ sessionId, title }) {
      this.calls.push({ kind: 'rename', sessionId, title })
      if (this.renameError) throw this.renameError
      const item = this.sessions.find((session) => session.sessionId === sessionId)
      if (item) {
        item.projections = item.projections || { values: {} }
        item.projections.values.title = title
      }
      return { title, seq: 1 }
    },
  }
}

function fakeWorkspaces() {
  return {
    calls: [],
    createCalls: [],
    renameCalls: [],
    items: new Map(),
    byPath: new Map(),
    nextId: 1,
    async create({ path }) {
      this.calls.push({ path })
      this.createCalls.push({ path })
      const existing = this.byPath.get(path)
      if (existing) return { workspace: existing, created: false }
      const folder = path.split('/').filter(Boolean).pop()
      const workspaceId = 'ws-' + (this.nextId++)
      const workspace = { workspaceId, id: workspaceId, title: folder, path }
      this.items.set(workspaceId, workspace)
      this.byPath.set(path, workspace)
      return { workspace, created: true }
    },
    async get(workspaceId) {
      return this.items.get(workspaceId)
    },
    async resolveByPath(path) {
      return this.byPath.get(path)
    },
    async rename({ workspaceId, title }) {
      this.renameCalls.push({ workspaceId, title })
      const workspace = this.items.get(workspaceId)
      if (!workspace) throw new Error('workspace not found')
      workspace.title = title
      return { workspace }
    },
    removeWorkspace(workspaceId) {
      const workspace = this.items.get(workspaceId)
      if (!workspace) return
      this.items.delete(workspaceId)
      this.byPath.delete(workspace.path)
    },
  }
}

async function setup(t, controller, workspaces) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({
    store,
    getController: () => controller || null,
    getWorkspaces: () => workspaces || null,
  })
  return { dir, store, handlers, workspaces }
}

function call(handlers, path, { method = 'GET', body, query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

test('an imported film can open its own empty director exactly once, without sending or changing versions', async t => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller, fakeWorkspaces())
  const id = '60s', title = '60% Sunlight'
  await store.createFilm(minimalFilm(id, { title, session: null, dir: '' }))
  const versions = [minimalVersion('v04'), minimalVersion('v04-alt')]
  await store.writeVersions(id, versions)
  const open = film => call(handlers, '/api/clapperboard.film.director', { method: 'POST', body: { film } })
  const responses = await Promise.all([open(id), open(id)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const film = await store.getFilm(id)
  assert.equal(film.session.title, title)
  assert.ok(film.session.id && existsSync(film.dir))
  assert.equal((await open(id)).status, 409)
  assert.deepEqual(await store.readVersions(id), versions)
  assert.equal((await store.listFilms()).length, 1)
  assert.deepEqual(controller.calls.map(c => c.kind), ['create', 'rename'])
  await store.createFilm(minimalFilm('old', { state: 'archived', session: null }))
  assert.equal((await open('old')).status, 404)
  assert.equal((await open('missing')).status, 404)
  assert.equal(controller.calls.length, 2)
})

test('director setup failure preserves an existing project and never binds or sends', async t => {
  const controller = fakeController()
  const { store, dir, handlers } = await setup(t, controller, fakeWorkspaces())
  const project = join(dir, 'previous'), original = join(project, 'draft.txt')
  await mkdir(project)
  await writeFile(original, 'keep')
  await store.createFilm(minimalFilm('previous', { session: null, dir: project }))
  controller.create = async () => ({})
  const response = await call(handlers, '/api/clapperboard.film.director', { method: 'POST', body: { film: 'previous' } })
  assert.equal(response.status, 503)
  assert.equal(await readFile(original, 'utf8'), 'keep')
  assert.equal((await store.getFilm('previous')).session, null)
  assert.deepEqual(controller.calls, [])
})

test('send: composes IA-fable message, marks drafts sent only after prompt succeeds', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', {
    title: '60% Sunlight', session: { id: 's1', title: '导演会话' }, seen: 'v01',
  }))
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{ id: 'd1', q: 't1 还是 t1b', options: ['t1', 't1b'] }],
  })])
  await store.writeShots('demo', 'v01', minimalShots())
  const frame = (await store.addNote('demo', {
    version: 'v01', kind: 'frame', frame: 14, comment: '这一镜糊', image: TINY_JPEG_B64,
  })).note
  const filmNote = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '片尾多停半秒' })).note
  await store.decide('demo', { version: 'v01', id: 'd1', answer: 't1b' })
  // follow-up on frame note -> draft with thread image
  await store.updateNote('demo', frame.id, {
    followup: { version: 'v01', frame: 15, comment: '还是糊', image: TINY_JPEG_B64 },
  })

  const response = await call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'demo' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.sent, 3)
  assert.deepEqual(body.session, { id: 's1', title: '导演会话' })

  assert.equal(controller.calls.length, 1)
  const request = controller.calls[0].request
  assert.equal(request.sessionId, 's1')
  assert.equal(request.mode, 'queue')
  assert.ok(typeof request.requestId === 'string' && request.requestId.length > 10)
  assert.equal(request.content.length, 1)
  assert.equal(request.content[0].type, 'text')
  const text = request.content[0].text
  const lines = text.split('\n')
  assert.equal(lines[0], 'Clapperboard · 60% Sunlight · 负责人意见 3 条')
  assert.match(text, /^整片：片尾多停半秒$/m)
  assert.match(text, /^定了：① t1 还是 t1b → t1b$/m)
  assert.match(text, /^批注：$/m)
  assert.match(text, /^1\. v01 · b（第 2 镜）00:00\+14，帧 14：这一镜糊/m)
  assert.ok(text.includes(`（接着 ${frame.id} 说：还是糊；镜头 b（第 2 镜））`))
  assert.ok(text.includes(`带圈图 ${join(store.filmDir('demo'), frame.image)}`))
  assert.ok(text.includes(`带圈图 ${join(store.filmDir('demo'), `notes/${frame.id}.0.jpg`)}`))
  assert.equal(lines[lines.length - 1], '先看带圈图再改。改完用 clapperboard_notes 逐条回：改了（在哪一版哪几镜）或没改（为什么）。')

  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 3)
  assert.ok(notes.every((note) => note.state === 'sent' && typeof note.sentAt === 'string'))
})

test('send: prompt failure changes nothing and returns send_failed', async (t) => {
  const controller = fakeController()
  controller.promptError = new Error('network down')
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.addNote('demo', { version: 'v01', kind: 'film', comment: '一条' })
  const notesBefore = await readFile(store.notesPath('demo'), 'utf8')
  const filmBefore = (await store.getFilm('demo')).updated

  const response = await call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'demo' } })
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { error: 'send_failed' })
  assert.equal(await readFile(store.notesPath('demo'), 'utf8'), notesBefore)
  assert.equal((await store.getFilm('demo')).updated, filmBefore)
  assert.equal((await store.readNotes('demo'))[0].state, 'draft')
  assert.equal((await store.readNotes('demo'))[0].sentAt, undefined)
  assert.equal(controller.calls.length, 1)
})

test('send: no_session / nothing_to_send / no_session_api', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('unbound'))
  await store.writeVersions('unbound', [minimalVersion('v01')])
  await store.addNote('unbound', { version: 'v01', kind: 'film', comment: 'x' })
  const noSession = await call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'unbound' } })
  assert.equal(noSession.status, 400)
  assert.deepEqual(await noSession.json(), { error: 'no_session' })

  await store.createFilm(minimalFilm('quiet', { session: { id: 's1', title: '导演' } }))
  await store.writeVersions('quiet', [minimalVersion('v01')])
  const nothing = await call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'quiet' } })
  assert.equal(nothing.status, 400)
  assert.deepEqual(await nothing.json(), { error: 'nothing_to_send' })

  const noApiHandlers = createRouteHandlers({ store, getController: () => null })
  const noApi = await call(noApiHandlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'unbound' } })
  assert.equal(noApi.status, 503)
  assert.deepEqual(await noApi.json(), { error: 'no_session_api' })
})

test('sessions: returns id/title/cwd/updatedAt/running; missing controller -> no_session_api', async (t) => {
  const controller = fakeController()
  controller.sessions.push({ sessionId: 's2', running: true, cwd: '/other', updatedAt: 1700000000001, projections: { values: {} } })
  const { store, handlers } = await setup(t, controller)
  const response = await call(handlers, '/api/clapperboard.sessions')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.sessions[0], { id: 's1', title: '导演会话', cwd: '/work/demo', updatedAt: 1700000000000, running: false })
  assert.deepEqual(body.sessions[1], { id: 's2', title: '', cwd: '/other', updatedAt: 1700000000001, running: true })

  const nullHandlers = createRouteHandlers({ store, getController: () => null })
  const missing = await call(nullHandlers, '/api/clapperboard.sessions')
  assert.equal(missing.status, 503)
  assert.deepEqual(await missing.json(), { error: 'no_session_api' })
})

test('film.new: creates title folder under the one workspace, root AGENTS.md, session title and prompts say verbatim', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  const say = '拍一部十秒的片子，讲片库怎么用。\n不要加别的话。'
  const response = await call(handlers, '/api/clapperboard.film.new', {
    method: 'POST', body: { title: '  片库十秒  ', say },
  })
  assert.equal(response.status, 200)
  const { film } = await response.json()
  assert.equal(film.title, '片库十秒')
  assert.equal(film.folder, '片库十秒')
  assert.equal(film.session.id, 'session-new-1')
  assert.equal(film.session.title, '片库十秒')
  assert.equal(film.dir, join(store.filmsRoot, '片库十秒'))
  assert.equal(existsSync(film.dir), true)
  assert.match(film.id, /^[a-z0-9][a-z0-9._-]{0,63}$/i)
  assert.equal(film.group, 'working')
  assert.ok((await store.listFilms()).some((item) => item.id === film.id))

  assert.equal(workspaces.createCalls.length, 1)
  assert.equal(workspaces.createCalls[0].path, store.filmsRoot)
  assert.equal(workspaces.createCalls[0].path.split('/').pop(), 'films')
  assert.deepEqual(workspaces.renameCalls, [{ workspaceId: 'ws-1', title: 'Clapperboard' }])
  const createCall = controller.calls.find((call) => call.kind === 'create')
  assert.equal(createCall.workspaceId, 'ws-1')
  assert.equal(createCall.cwd, undefined)
  const renameCall = controller.calls.find((call) => call.kind === 'rename')
  assert.deepEqual({ sessionId: renameCall.sessionId, title: renameCall.title }, {
    sessionId: 'session-new-1', title: '片库十秒',
  })
  const promptCall = controller.calls.find((call) => call.kind === 'prompt')
  const text = promptCall.request.content[0].text
  assert.equal(text, say)

  assert.equal(existsSync(join(film.dir, 'AGENTS.md')), false)
  const agents = await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8')
  assert.ok(agents.includes('Clapperboard'))
  assert.ok(agents.includes('clapperboard_film'))
  assert.ok(agents.includes('codetovideo'))
  assert.ok(agents.includes('clapperboard_publish'))
  assert.ok(agents.includes('clapperboard_notes'))
  assert.ok(!agents.includes(film.id), 'AGENTS.md must not contain the internal film id')
  const record = JSON.parse(await readFile(store.workspaceFile, 'utf8'))
  assert.equal(record.workspaceId, 'ws-1')
})

test('film.new: three films (two same title) share one workspace/session workspaceId, distinct dirs, root-only AGENTS.md', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  const bodies = ['夜班车', '夜班车', '别的片'].map((title) => ({ title }))
  const films = []
  for (const body of bodies) {
    const response = await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body })
    assert.equal(response.status, 200)
    films.push((await response.json()).film)
  }
  assert.equal(workspaces.createCalls.length, 1)
  assert.equal(workspaces.createCalls[0].path, store.filmsRoot)
  const sessionCreates = controller.calls.filter((item) => item.kind === 'create')
  assert.equal(sessionCreates.length, 3)
  assert.deepEqual(sessionCreates.map((item) => item.workspaceId), ['ws-1', 'ws-1', 'ws-1'])
  assert.deepEqual(films.map((film) => film.folder), ['夜班车', '夜班车 2', '别的片'])
  assert.deepEqual(films.map((film) => film.dir), [
    join(store.filmsRoot, '夜班车'),
    join(store.filmsRoot, '夜班车 2'),
    join(store.filmsRoot, '别的片'),
  ])
  assert.equal(new Set(films.map((film) => film.dir)).size, 3)
  assert.deepEqual(controller.calls.filter((item) => item.kind === 'rename').map((item) => item.title), ['夜班车', '夜班车', '别的片'])
  assert.deepEqual(films.map((film) => film.session.title), ['夜班车', '夜班车', '别的片'])
  for (const film of films) {
    assert.equal(existsSync(film.dir), true)
    assert.equal(existsSync(join(film.dir, 'AGENTS.md')), false)
  }
  const entries = await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8')
  assert.equal(entries, agentsMarkdown(store.filmsRoot))
  assert.ok(!entries.includes(films[0].id))
  // Only an exact earlier template is refreshed on the next film.new.
  const earlier = agentsMarkdown(store.filmsRoot).split('\n').filter((line) => !line.startsWith('- 技能只有插件包自带这一份：') && !line.startsWith('- 干活时让负责人看得到进度：') && !line.startsWith('- 放到板子上给负责人看的每一句话')).join('\n')
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), earlier)
  const fourth = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '第四部' } })).json()
  assert.equal(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8'), agentsMarkdown(store.filmsRoot))
  // The director learns two things here that it otherwise burns a turn finding out: the board's markers are not skills,
  // and uv needs a cache inside the workspace (the sandbox refuses ~/.cache).
  // Plugin start: a note he rewrote himself stays; the note the previous version wrote is brought up to date.
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), 'his own words\n')
  assert.equal(await ensureRootAgents(store, { present: true }), false)
  assert.equal(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8'), 'his own words\n')
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), earlier)
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8'), agentsMarkdown(store.filmsRoot))
  await rm(join(store.filmsRoot, 'AGENTS.md'))
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await ensureRootAgents(store), false)
  const told = agentsMarkdown(store.filmsRoot)
  assert.match(told, /clapperboard-cut:…/)
  assert.match(told, /clapperboard_notes/)
  assert.ok(told.includes('UV_CACHE_DIR="' + join(store.filmsRoot, '.uv-cache') + '"'))
  assert.ok(!(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8')).includes(fourth.film.id))
  assert.equal(workspaces.createCalls.length, 1)
})

test('root instructions: startup, new film, copy and workspace retry preserve owner edits', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller, fakeWorkspaces())
  const path = join(store.filmsRoot, 'AGENTS.md')
  await mkdir(store.filmsRoot, { recursive: true })
  const custom = '我的规则\r\n'
  await writeFile(path, custom)
  const warn = t.mock.method(console, 'warn', () => {})
  const write = t.mock.method(store, 'atomicWrite')
  assert.equal(await ensureRootAgents(store, { present: true }), false)
  assert.equal(await ensureRootAgents(store), false)
  assert.equal(write.mock.callCount(), 0)
  assert.match(warn.mock.calls[0].arguments.join(' '), /UV_CACHE_DIR/)
  const create = (body) => call(handlers, '/api/clapperboard.film.new', { method: 'POST', body })
  const { film } = await (await create({ title: '原片' })).json()
  assert.equal(await readFile(path, 'utf8'), custom)
  const copy = await call(handlers, '/api/clapperboard.film.copy', { method: 'POST', body: { film: film.id } })
  assert.equal(copy.status, 200)
  assert.equal(await readFile(path, 'utf8'), custom)
  const fail = t.mock.method(controller, 'create', async () => { throw new Error('session unavailable') })
  assert.equal((await create({ title: '失败重试' })).status, 502)
  assert.equal(fail.mock.callCount(), 2)
  assert.equal(await readFile(path, 'utf8'), custom)
})

test('film.new: concurrent calls create only one workspace', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const originalCreate = workspaces.create.bind(workspaces)
  workspaces.create = async (request) => {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
    return originalCreate(request)
  }
  const { store, handlers } = await setup(t, controller, workspaces)
  const responses = await Promise.all([
    call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '并发一' } }),
    call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '并发二' } }),
  ])
  const bodies = await Promise.all(responses.map((response) => response.json()))
  assert.equal(bodies.every((body) => body.film && body.film.id), true)
  assert.equal(workspaces.createCalls.length, 1)
  assert.equal(workspaces.createCalls[0].path, store.filmsRoot)
  assert.notEqual(bodies[0].film.dir, bodies[1].film.dir)
  const sessionCreates = controller.calls.filter((item) => item.kind === 'create')
  assert.equal(sessionCreates.length, 2)
  assert.deepEqual(sessionCreates.map((item) => item.workspaceId), ['ws-1', 'ws-1'])
  assert.equal(existsSync(join(store.filmsRoot, 'AGENTS.md')), true)
})

test('film.new: stale recorded workspaceId is re-found or recreated', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  const first = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '旧一' } })).json()
  assert.equal(first.film.title, '旧一')
  assert.equal(JSON.parse(await readFile(store.workspaceFile, 'utf8')).workspaceId, 'ws-1')
  workspaces.removeWorkspace('ws-1')
  const second = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '旧二' } })).json()
  assert.equal(second.film.title, '旧二')
  assert.equal(workspaces.createCalls.length, 2)
  assert.equal(JSON.parse(await readFile(store.workspaceFile, 'utf8')).workspaceId, 'ws-2')
  const sessionCreates = controller.calls.filter((item) => item.kind === 'create')
  assert.deepEqual(sessionCreates.map((item) => item.workspaceId), ['ws-1', 'ws-2'])

  // Existing workspace at the path with a different id is adopted instead of duplicated.
  workspaces.removeWorkspace('ws-2')
  const existing = (await workspaces.create({ path: store.filmsRoot })).workspace
  assert.equal(existing.workspaceId, 'ws-3')
  const third = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '旧三' } })).json()
  assert.equal(third.film.title, '旧三')
  assert.equal(JSON.parse(await readFile(store.workspaceFile, 'utf8')).workspaceId, 'ws-3')
  assert.equal(workspaces.createCalls.length, 3)
  assert.equal(controller.calls.filter((item) => item.kind === 'create').at(-1).workspaceId, 'ws-3')
})

test('film.new: recovers when a recorded workspaceId is rejected by session create (no lookup API)', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  // Simulate a workspace API with only create (no get/resolveByPath) and an id the host rejects.
  const createOnly = {
    createCalls: [],
    items: new Map(),
    async create({ path }) {
      this.createCalls.push({ path })
      const workspaceId = 'fresh-' + (this.items.size + 1)
      const workspace = { workspaceId, title: 'Clapperboard', path }
      this.items.set(workspaceId, workspace)
      return { workspace, created: true }
    },
  }
  const { store, handlers } = await setup(t, controller, createOnly)
  await store.writeWorkspaceRecord({ workspaceId: 'gone-id', path: store.filmsRoot })
  const originalCreate = controller.create.bind(controller)
  let rejected = false
  controller.create = async (request) => {
    if (!rejected && request.workspaceId === 'gone-id') {
      rejected = true
      throw new Error('workspace not found')
    }
    return originalCreate(request)
  }
  const response = await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '恢复片' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.film.title, '恢复片')
  assert.equal(createOnly.createCalls.length, 1)
  assert.equal(JSON.parse(await readFile(store.workspaceFile, 'utf8')).workspaceId, 'fresh-1')
  assert.equal(controller.calls.filter((item) => item.kind === 'create').at(-1).workspaceId, 'fresh-1')
  assert.equal(workspaces.createCalls.length, 0)
})

test('film.new: duplicate titles get " 2"/" 3" folders; invalid filename characters become spaces; title is required', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  assert.equal(sanitizeFilmFolderName('a/b:c*?"<>|'), 'a b c')

  const first = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '夜班车' } })).json()
  const second = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '夜班车' } })).json()
  const third = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '夜班车' } })).json()
  assert.equal(first.film.folder, '夜班车')
  assert.equal(second.film.folder, '夜班车 2')
  assert.equal(third.film.folder, '夜班车 3')
  assert.equal(first.film.dir, join(store.filmsRoot, '夜班车'))
  assert.equal(second.film.dir, join(store.filmsRoot, '夜班车 2'))
  assert.equal(third.film.dir, join(store.filmsRoot, '夜班车 3'))
  assert.equal(second.film.title, '夜班车')
  assert.equal(controller.calls.filter((c) => c.kind === 'prompt').length, 0, 'no say -> no prompt')
  assert.equal(workspaces.createCalls.length, 1)
  assert.deepEqual(controller.calls.filter((c) => c.kind === 'rename').map((c) => c.title), ['夜班车', '夜班车', '夜班车'])

  const odd = await (await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: 'a/b:c 片' } })).json()
  assert.equal(odd.film.folder, 'a b c 片')
  assert.equal(odd.film.title, 'a/b:c 片')

  const bad = await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: '   ' } })
  assert.equal(bad.status, 400)
  assert.deepEqual(await bad.json(), { error: 'bad_body' })
  const missing = await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { say: 'only say' } })
  assert.equal(missing.status, 400)
})

test('film.new: no_session_api / no_workspace_api; session_failed when rename throws', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  const nullHandlers = createRouteHandlers({ store, getController: () => null })
  const noApi = await call(nullHandlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: 'x' } })
  assert.equal(noApi.status, 503)
  assert.deepEqual(await noApi.json(), { error: 'no_session_api' })

  const noWorkspaceHandlers = createRouteHandlers({ store, getController: () => controller, getWorkspaces: () => null })
  const noWsApi = await call(noWorkspaceHandlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: 'y' } })
  assert.equal(noWsApi.status, 503)
  assert.deepEqual(await noWsApi.json(), { error: 'no_workspace_api' })

  controller.renameError = new Error('rename broken')
  const failed = await call(handlers, '/api/clapperboard.film.new', { method: 'POST', body: { title: 'z' } })
  assert.equal(failed.status, 502)
  assert.deepEqual(await failed.json(), { error: 'session_failed' })
  assert.equal((await store.listFilms()).length, 0)
})

test('composeMessage: follow-up and spoken notes', async (t) => {
  const controller = fakeController()
  const { store } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const spoken = (await store.addSpoken('demo', { version: 'v01', comment: '口头意见原话', shot: 'a' })).note
  const note = {
    id: 'n1', film: 'demo', version: 'v01', kind: 'frame', state: 'draft', comment: '原话',
    frame: 3, tc: '00:00+03', shot: { id: 'a', index: 1, start: 0, end: 12, note: '' },
    thread: [{ by: 'owner', text: '接着说', at: new Date().toISOString(), version: 'v01' }],
  }
  const text = composeMessage(store, await store.getFilm('demo'), await store.readVersions('demo'), [spoken, note])
  assert.match(text, /^Clapperboard · Demo · 负责人意见 2 条$/m)
  assert.ok(text.includes('（接着 n1 说：接着说；镜头 a（第 1 镜））'))
  assert.ok(text.includes('口头意见原话'))
  assert.ok(text.includes('a（第 1 镜）'))
})

test('composeMessage: does not add a second period before the circled-image line', async (t) => {
  const controller = fakeController()
  const { store } = await setup(t, controller, fakeWorkspaces())
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const withPeriod = {
    id: 'n1', film: 'demo', version: 'v01', kind: 'frame', state: 'draft',
    comment: '把字再大一点。', image: 'notes/n1.jpg',
  }
  const noPeriod = {
    id: 'n2', film: 'demo', version: 'v01', kind: 'frame', state: 'draft',
    comment: '把字再大一点', image: 'notes/n2.jpg',
  }
  const withFollow = {
    id: 'n3', film: 'demo', version: 'v01', kind: 'frame', state: 'draft',
    comment: '把字再大一点。', image: 'notes/n3.jpg',
    thread: [{ by: 'owner', text: '还有这个。', at: new Date().toISOString(), version: 'v01', image: 'notes/n3.0.jpg' }],
  }
  const text = composeMessage(store, await store.getFilm('demo'), await store.readVersions('demo'), [withPeriod, noPeriod, withFollow])
  assert.ok(text.includes(`1. v01：把字再大一点。带圈图 ${join(store.filmDir('demo'), 'notes/n1.jpg')}`))
  assert.ok(!text.includes('。。'))
  assert.ok(text.includes(`2. v01：把字再大一点。带圈图 ${join(store.filmDir('demo'), 'notes/n2.jpg')}`))
  assert.ok(text.includes(`3. v01：把字再大一点。（接着 n3 说：还有这个。）。带圈图 ${join(store.filmDir('demo'), 'notes/n3.jpg')}。带圈图 ${join(store.filmDir('demo'), 'notes/n3.0.jpg')}`))
})

test('root instructions tell the director to say what it is doing; the template before that rule upgrades', async (t) => {
  // He waited 33 minutes for a first cut looking at an empty board: the only line the board can show while he waits is
  // the one the director reports with clapperboard_status, so the folder note every director thread starts from says when.
  const controller = fakeController()
  const { store } = await setup(t, controller, fakeWorkspaces())
  const current = agentsMarkdown(store.filmsRoot)
  const rule = current.split('\n').filter((line) => line.startsWith('- 干活时让负责人看得到进度：'))
  assert.equal(rule.length, 1, current)
  assert.match(rule[0], /clapperboard_status/)
  for (const when of ['开工', '每出完一个镜头', '开始合成', '开始检查']) assert.ok(rule[0].includes(when), when)
  assert.match(rule[0], /不超过 20 字/)
  // The note the previous version wrote (everything but this rule) is brought up to date; his own words stay.
  const previous = current.split('\n').filter((line) => !line.startsWith('- 干活时让负责人看得到进度：') && !line.startsWith('- 放到板子上给负责人看的每一句话')).join('\n')
  assert.notEqual(previous, current)
  await mkdir(store.filmsRoot, { recursive: true })
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), previous)
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8'), current)
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), previous + '我加的一句\n')
  assert.equal(await ensureRootAgents(store, { present: true }), false)
})

test('DSH 0.4 keeps a workspace folder in its environment: the recorded workspace is reused, one that moved away is not', async (t) => {
  const dir = await tempDir(t), films = join(dir, 'films')
  const store = createStore({ root: join(dir, 'store'), filmsRoot: films })
  await mkdir(films, { recursive: true })
  await store.writeWorkspaceRecord({ workspaceId: 'w1', path: films })
  let main = films, created = 0
  const registry = {
    get: (id) => id === 'w1' ? { id, title: 'Clapperboard', defaultEnvironmentId: 'e1', sessionIds: [] } : undefined,
    resolveByPath: async () => undefined,
    environments: { mainDirectory: (id) => { assert.equal(id, 'e1'); return main } },
  }
  const workspaces = { create: async ({ path }) => { created++; return { workspace: { workspaceId: 'w2', path, title: 'Clapperboard' } } } }
  assert.equal((await ensureFilmsWorkspace(store, workspaces, registry)).workspaceId, 'w1')
  assert.equal(created, 0)
  main = join(dir, 'elsewhere')
  assert.equal((await ensureFilmsWorkspace(store, workspaces, registry)).workspaceId, 'w2')
  assert.equal(created, 1)
})
