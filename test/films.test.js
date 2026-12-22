import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import {
  mkdir, lstat, readdir, readFile, symlink, writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

function fakeController() {
  return {
    calls: [],
    sessions: [
      {
        sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1700000000000,
        projections: { values: { title: '导演会话' } },
      },
      {
        sessionId: 's2', running: false, cwd: '/work/other', updatedAt: 1700000000001,
        projections: { values: { title: '另一个会话' } },
      },
    ],
    async list() { return { items: this.sessions } },
    async state({ sessionId }) {
      const listed = this.sessions.find((item) => item.sessionId === sessionId)
      return { running: Boolean(listed && listed.running), pendingInput: [] }
    },
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(request) {
      this.calls.push({ kind: 'prompt', request })
      return { accepted: true }
    },
    async create({ workspaceId }) {
      this.calls.push({ kind: 'create', workspaceId })
      const sessionId = 'session-new-' + this.sessions.length
      this.sessions.push({
        sessionId, running: false, cwd: '/work/new', updatedAt: Date.now(),
        projections: { values: { title: '新会话' } },
      })
      return { sessionId }
    },
    async rename({ sessionId, title }) {
      this.calls.push({ kind: 'rename', sessionId, title })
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
    createCalls: [],
    renameCalls: [],
    items: new Map(),
    byPath: new Map(),
    nextId: 1,
    async create({ path }) {
      this.createCalls.push({ path })
      const existing = this.byPath.get(path)
      if (existing) return { workspace: existing, created: false }
      const workspaceId = 'ws-' + (this.nextId++)
      const workspace = { workspaceId, id: workspaceId, title: 'films', path }
      this.items.set(workspaceId, workspace)
      this.byPath.set(path, workspace)
      return { workspace, created: true }
    },
    async get(workspaceId) { return this.items.get(workspaceId) },
    async resolveByPath(path) { return this.byPath.get(path) },
    async rename({ workspaceId, title }) {
      this.renameCalls.push({ workspaceId, title })
      const workspace = this.items.get(workspaceId)
      if (!workspace) throw new Error('workspace not found')
      workspace.title = title
      return { workspace }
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
  return { dir, store, handlers }
}

function call(handlers, path, { method = 'GET', body, query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const request = new Request(`http://local${path}${search}`, init)
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(request)
}

async function snapshotTree(root) {
  const files = new Map()
  async function walk(dir) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error && error.code === 'ENOENT') return
      throw error
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) files.set(path.slice(root.length + 1), await readFile(path))
    }
  }
  await walk(root)
  return files
}

function assertSnapshotEqual(after, before) {
  assert.deepEqual([...after.keys()], [...before.keys()])
  for (const [name, bytes] of before) {
    assert.deepEqual(after.get(name), bytes, `bytes unchanged: ${name}`)
  }
}

test('films: copy names number from 2, skip copies and deleted films, strip existing suffix', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  await store.createFilm(minimalFilm('source', { title: '海边来信' }))

  const titles = []
  for (let i = 0; i < 3; i++) {
    const response = await call(handlers, '/api/clapperboard.film.copy', {
      method: 'POST', body: { film: 'source' },
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    titles.push(body.film.title)
    assert.equal(body.film.state, 'active')
    assert.equal(body.film.archivedAt, null)
  }
  assert.deepEqual(titles, ['海边来信 2', '海边来信 3', '海边来信 4'])

  // Deleted films still occupy a title.
  await store.createFilm(minimalFilm('deleted-twin', { title: '雾中 2', state: 'archived' }))
  await store.createFilm(minimalFilm('mist', { title: '雾中' }))
  const skipDeleted = await (await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'mist' },
  })).json()
  assert.equal(skipDeleted.film.title, '雾中 3')

  // A source whose own title ends with a number continues numbering from its base.
  await store.createFilm(minimalFilm('suffixed', { title: '晚风 2' }))
  const fromSuffixed = await (await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'suffixed' },
  })).json()
  assert.equal(fromSuffixed.film.title, '晚风 3')
})

test('films: copy carries only latest version files, clears decide/changed/open, drops notes, leaves source bytes unchanged', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  await store.createFilm(minimalFilm('src', {
    title: '海边来信', folder: 'src', dir: join(store.filmsRoot, 'src'),
    session: { id: 's1', title: '导演会话' },
  }))
  await store.writeVersions('src', [
    minimalVersion('v01', { video: 'media/v01.mp4', say: '旧版', decide: [{ id: 'old', q: '旧题', options: ['a'] }] }),
    minimalVersion('v02', {
      video: 'media/v02.mp4', say: '最新的说明', base: 'v01', kind: 'fix', diff: ['a'],
      decide: [{ id: 'd1', q: '选哪个', options: ['a', 'b'] }],
      changed: [{ say: '改了这一镜', shots: ['a'] }],
      open: [{ say: '这个还没定', shots: ['b'] }],
      gates: [{ id: 'g1', ok: true }],
    }),
  ])
  await store.writeShots('src', 'v01', minimalShots())
  await store.writeShots('src', 'v02', minimalShots({ frames: 24 }))
  await mkdir(join(store.filmDir('src'), 'media'), { recursive: true })
  const videoV01 = Buffer.from('v01-video-bytes')
  const videoV02 = Buffer.from('v02-video-bytes')
  await writeFile(store.mediaPath('src', 'v01'), videoV01)
  await writeFile(store.mediaPath('src', 'v02'), videoV02)
  await mkdir(store.thumbsDir('src', 'v01'), { recursive: true })
  await mkdir(store.thumbsDir('src', 'v02'), { recursive: true })
  await writeFile(join(store.thumbsDir('src', 'v01'), 'a.jpg'), Buffer.from('v01-thumb'))
  await writeFile(join(store.thumbsDir('src', 'v02'), 'a.jpg'), Buffer.from('v02-thumb-a'))
  await writeFile(join(store.thumbsDir('src', 'v02'), 'b.jpg'), Buffer.from('v02-thumb-b'))
  // Things that must not be carried to the copy.
  await writeFile(store.notesPath('src'), JSON.stringify({
    id: 'n1', film: 'src', version: 'v02', kind: 'film', state: 'review', comment: '意见',
  }) + '\n')
  await writeFile(join(store.filmDir('src'), 'acks.json'), JSON.stringify({ acks: [{ version: 'v02', kind: 'changed', index: 0, state: 'ok' }] }))
  await writeFile(join(store.filmDir('src'), 'cut.json'), JSON.stringify({ cuts: [] }))
  await writeFile(join(store.filmDir('src'), 'samples.json'), JSON.stringify({ samples: [] }))
  await writeFile(join(store.filmDir('src'), 'inbox.json'), JSON.stringify({ seen: ['v02:d1'] }))
  await mkdir(join(store.filmDir('src'), 'decide', 'v02'), { recursive: true })
  await writeFile(join(store.filmDir('src'), 'decide', 'v02', 'd1.png'), Buffer.from('decide-image'))

  const sourceBefore = await snapshotTree(store.filmDir('src'))

  const response = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src' },
  })
  assert.equal(response.status, 200)
  const body = await response.json()
  const copied = body.film
  assert.notEqual(copied.id, 'src')
  assert.equal(copied.title, '海边来信 2')
  assert.equal(copied.state, 'active')
  assert.equal(copied.archivedAt, null)
  assert.equal(copied.copiedFrom.film, 'src')
  assert.equal(copied.copiedFrom.version, 'v02')
  assert.ok(!Number.isNaN(Date.parse(copied.copiedFrom.at)))
  assert.equal(copied.session.id, 'session-new-2')
  assert.equal(copied.session.title, '海边来信 2')
  assert.equal(copied.folder, '海边来信 2')
  assert.equal(copied.dir, join(store.filmsRoot, '海边来信 2'))
  assert.equal(existsSync(copied.dir), true)
  assert.equal(existsSync(join(store.filmsRoot, 'AGENTS.md')), true)
  assert.equal(workspaces.createCalls[0].path, store.filmsRoot)
  const createCall = controller.calls.find((item) => item.kind === 'create')
  assert.equal(createCall.workspaceId, 'ws-1')
  const renameCall = controller.calls.find((item) => item.kind === 'rename')
  assert.deepEqual({ sessionId: renameCall.sessionId, title: renameCall.title }, {
    sessionId: 'session-new-2', title: '海边来信 2',
  })

  const list = await (await call(handlers, '/api/clapperboard.films')).json()
  const listed = list.films.find((film) => film.id === copied.id)
  assert.deepEqual(copied, listed)

  const versions = await store.readVersions(copied.id)
  assert.equal(versions.length, 1)
  assert.equal(versions[0].label, 'v02')
  assert.equal(versions[0].say, '最新的说明')
  assert.deepEqual(versions[0].decide, [])
  assert.deepEqual(versions[0].changed, [])
  assert.deepEqual(versions[0].open, [])
  assert.deepEqual(versions[0].gates, [{ id: 'g1', ok: true }])
  assert.equal(versions[0].base, 'v01')
  assert.equal(versions[0].kind, 'fix')
  assert.deepEqual(versions[0].diff, ['a'])
  assert.equal(copied.latest.label, 'v02')
  assert.equal(copied.counts.review, 0)
  assert.equal(copied.counts.decide, 0)
  assert.equal(copied.counts.changed, 0)
  assert.equal(copied.counts.open, 0)

  // Latest version media, shots and thumbs are carried; hard links are preferred.
  assert.deepEqual(await readFile(store.mediaPath(copied.id, 'v02')), videoV02)
  assert.deepEqual(await readFile(store.shotsPath(copied.id, 'v02')), await readFile(store.shotsPath('src', 'v02')))
  assert.deepEqual(await readFile(join(store.thumbsDir(copied.id, 'v02'), 'a.jpg')), Buffer.from('v02-thumb-a'))
  assert.deepEqual(await readFile(join(store.thumbsDir(copied.id, 'v02'), 'b.jpg')), Buffer.from('v02-thumb-b'))
  assert.equal((await lstat(store.mediaPath(copied.id, 'v02'))).ino, (await lstat(store.mediaPath('src', 'v02'))).ino)
  assert.equal((await lstat(store.shotsPath(copied.id, 'v02'))).ino, (await lstat(store.shotsPath('src', 'v02'))).ino)
  assert.equal(
    (await lstat(join(store.thumbsDir(copied.id, 'v02'), 'a.jpg'))).ino,
    (await lstat(join(store.thumbsDir('src', 'v02'), 'a.jpg'))).ino,
  )

  // Only the latest version is carried.
  assert.equal(existsSync(store.mediaPath(copied.id, 'v01')), false)
  assert.equal(existsSync(store.shotsPath(copied.id, 'v01')), false)
  assert.equal(existsSync(store.thumbsDir(copied.id, 'v01')), false)

  // Notes, acks, cut, samples, inbox, decide images are not carried.
  assert.equal(existsSync(store.notesPath(copied.id)), false)
  assert.deepEqual(await store.readNotes(copied.id), [])
  assert.equal(existsSync(join(store.filmDir(copied.id), 'acks.json')), false)
  assert.equal(existsSync(join(store.filmDir(copied.id), 'cut.json')), false)
  assert.equal(existsSync(join(store.filmDir(copied.id), 'samples.json')), false)
  assert.equal(existsSync(join(store.filmDir(copied.id), 'inbox.json')), false)
  assert.equal(existsSync(join(store.filmDir(copied.id), 'decide')), false)

  const sourceAfter = await snapshotTree(store.filmDir('src'))
  assertSnapshotEqual(sourceAfter, sourceBefore)
  const sourceVersions = await store.readVersions('src')
  assert.equal(sourceVersions.length, 2)
  assert.equal(sourceVersions[1].decide.length, 1)
  assert.equal(sourceVersions[1].changed.length, 1)
  assert.equal(sourceVersions[1].open.length, 1)
})

test('films: copying a film without versions gives a versionless copy with copiedFrom.version null', async (t) => {
  const controller = fakeController()
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  await store.createFilm(minimalFilm('bare', { title: '空片' }))

  const response = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'bare' },
  })
  assert.equal(response.status, 200)
  const { film } = await response.json()
  assert.equal(film.title, '空片 2')
  assert.equal(film.copiedFrom.film, 'bare')
  assert.equal(film.copiedFrom.version, null)
  assert.equal(film.latest, null)
  assert.equal(film.line, '还没有版本')
  assert.deepEqual(await store.readVersions(film.id), [])
  assert.equal(existsSync(join(store.filmDir(film.id), 'versions.json')), false)
})

test('films: copy session binding reuses film.update checks; taken is 409 and creates nothing', async (t) => {
  const controller = fakeController()
  controller.sessions.push({
    sessionId: 's3', running: false, cwd: '/work/free', updatedAt: 1700000000002,
    projections: { values: { title: '第三个会话' } },
  })
  const workspaces = fakeWorkspaces()
  const { store, handlers } = await setup(t, controller, workspaces)
  await store.createFilm(minimalFilm('src', {
    title: '海边来信', session: { id: 's1', title: '导演会话' },
  }))
  await store.writeVersions('src', [minimalVersion('v01')])
  await store.writeShots('src', 'v01', minimalShots())
  const before = await store.listFilms()

  const taken = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 's1' },
  })
  assert.equal(taken.status, 409)
  const takenBody = await taken.json()
  assert.equal(takenBody.error, 'session_taken')
  assert.equal(takenBody.code, 'session_taken')
  assert.equal(takenBody.film, '海边来信')
  assert.equal(takenBody.message, '这个对话已经是《海边来信》的导演了，给这部片新开一个')
  assert.equal((await store.listFilms()).length, before.length)
  assert.deepEqual(await readdir(join(store.root, 'films')), ['src'])
  assert.equal(existsSync(store.filmsRoot), false)

  const missing = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 'nope' },
  })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_session' })

  const bad = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 'not valid' },
  })
  assert.equal(bad.status, 400)
  assert.deepEqual(await bad.json(), { error: 'bad_body' })

  const noFilm = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'nope' },
  })
  assert.equal(noFilm.status, 404)
  assert.deepEqual(await noFilm.json(), { error: 'no_film' })

  const noApiHandlers = createRouteHandlers({ store, getController: () => null })
  const noApi = await call(noApiHandlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src' },
  })
  assert.equal(noApi.status, 503)
  assert.deepEqual(await noApi.json(), { error: 'no_session_api' })
  const noApiWithSession = await call(noApiHandlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 's1' },
  })
  assert.equal(noApiWithSession.status, 503)
  assert.deepEqual(await noApiWithSession.json(), { error: 'no_session_api' })

  // A free forked session binds as-is without creating or renaming a session.
  const callsBefore = controller.calls.length
  const bound = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 's3' },
  })
  assert.equal(bound.status, 200)
  const boundBody = await bound.json()
  assert.deepEqual(boundBody.film.session, { id: 's3', title: '第三个会话' })
  assert.equal(boundBody.film.title, '海边来信 2')
  assert.equal(controller.calls.length, callsBefore)

  // Copying an archived film works and yields an active copy; archived films do not own a session.
  const archivedSource = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'src', archived: true },
  })
  assert.equal(archivedSource.status, 200)
  assert.equal(await store.sessionOwner('s1', ''), null)
  const fromDeleted = await call(handlers, '/api/clapperboard.film.copy', {
    method: 'POST', body: { film: 'src', session: 's1' },
  })
  assert.equal(fromDeleted.status, 200)
  const fromDeletedBody = await fromDeleted.json()
  assert.equal(fromDeletedBody.film.state, 'active')
  assert.equal(fromDeletedBody.film.archivedAt, null)
  assert.equal(fromDeletedBody.film.title, '海边来信 3')
  assert.deepEqual(fromDeletedBody.film.session, { id: 's1', title: '导演会话' })
})

test('films: delete records archivedAt, restore clears it, GET films rows carry archivedAt/copiedFrom', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller, fakeWorkspaces())
  await store.createFilm(minimalFilm('demo', {
    title: 'Demo', folder: 'Demo', dir: '/work/demo', state: 'active',
  }))
  await store.writeVersions('demo', [minimalVersion('v01')])

  const initial = await (await call(handlers, '/api/clapperboard.films')).json()
  const initialRow = initial.films.find((film) => film.id === 'demo')
  assert.equal(Object.prototype.hasOwnProperty.call(initialRow, 'archivedAt'), true)
  assert.equal(initialRow.archivedAt, null)
  assert.equal(Object.prototype.hasOwnProperty.call(initialRow, 'copiedFrom'), true)
  assert.equal(initialRow.copiedFrom, null)
  for (const key of ['id', 'title', 'folder', 'dir', 'session', 'state', 'created', 'updated',
    'lampQuiet', 'latest', 'counts', 'director', 'status', 'group', 'line']) {
    assert.equal(Object.prototype.hasOwnProperty.call(initialRow, key), true, `GET films row keeps ${key}`)
  }
  assert.equal(initialRow.title, 'Demo')
  assert.equal(initialRow.folder, 'Demo')
  assert.equal(initialRow.dir, '/work/demo')
  assert.equal(initialRow.state, 'active')
  assert.equal(initialRow.latest.label, 'v01')

  const deleted = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: true },
  })
  assert.equal(deleted.status, 200)
  const deletedBody = await deleted.json()
  assert.equal(deletedBody.film.state, 'archived')
  assert.equal(deletedBody.film.group, 'archived')
  assert.equal(deletedBody.film.line, '已删除')
  assert.equal(typeof deletedBody.film.archivedAt, 'string')
  assert.ok(!Number.isNaN(Date.parse(deletedBody.film.archivedAt)))
  const storedDeleted = await store.getFilm('demo')
  assert.equal(storedDeleted.archivedAt, deletedBody.film.archivedAt)

  const listedDeleted = await (await call(handlers, '/api/clapperboard.films')).json()
  const listedDeletedRow = listedDeleted.films.find((film) => film.id === 'demo')
  assert.equal(listedDeletedRow.archivedAt, deletedBody.film.archivedAt)
  assert.equal(listedDeletedRow.line, '已删除')
  assert.equal(listedDeletedRow.copiedFrom, null)

  const restored = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: false },
  })
  assert.equal(restored.status, 200)
  const restoredBody = await restored.json()
  assert.equal(restoredBody.film.state, 'active')
  assert.equal(restoredBody.film.archivedAt, null)
  assert.equal(restoredBody.film.copiedFrom, null)
  assert.equal(Object.prototype.hasOwnProperty.call(await store.getFilm('demo'), 'archivedAt'), false)
})

test('films: purge only works on deleted films, removes row and dir, keeps others and shelf', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller, fakeWorkspaces())
  await store.createFilm(minimalFilm('keep', { title: '留着', session: { id: 's2', title: '另一个会话' } }))
  await store.createFilm(minimalFilm('gone', { title: '删掉', session: { id: 's1', title: '导演会话' } }))
  await store.writeVersions('keep', [minimalVersion('v01')])
  await store.writeVersions('gone', [minimalVersion('v01')])
  await writeFile(join(store.filmDir('keep'), 'keep.txt'), 'keep')
  await writeFile(join(store.filmDir('gone'), 'gone.txt'), 'gone')
  await mkdir(join(store.filmsRoot, 'shelf'), { recursive: true })
  await writeFile(join(store.filmsRoot, 'shelf', 'shelf.json'), JSON.stringify({ items: [] }))

  const notDeleted = await call(handlers, '/api/clapperboard.film.purge', {
    method: 'POST', body: { film: 'gone' },
  })
  assert.equal(notDeleted.status, 409)
  assert.deepEqual(await notDeleted.json(), { error: 'not_deleted' })
  assert.equal(existsSync(store.filmDir('gone')), true)
  assert.equal((await store.getFilm('gone')).id, 'gone')

  const missing = await call(handlers, '/api/clapperboard.film.purge', {
    method: 'POST', body: { film: 'nope' },
  })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_film' })

  await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'gone', archived: true },
  })
  const purged = await call(handlers, '/api/clapperboard.film.purge', {
    method: 'POST', body: { film: 'gone' },
  })
  assert.equal(purged.status, 200)
  assert.deepEqual(await purged.json(), { purged: true, session: 's1' })
  assert.equal(existsSync(store.filmDir('gone')), false)
  assert.equal(await store.getFilm('gone'), null)
  const listed = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.deepEqual(listed.films.map((film) => film.id), ['keep'])
  assert.equal(existsSync(join(store.filmDir('keep'), 'keep.txt')), true)
  assert.equal(existsSync(join(store.filmsRoot, 'shelf', 'shelf.json')), true)
  // Host sessions are untouched.
  assert.ok(controller.sessions.some((session) => session.sessionId === 's1'))

  // Deleted film without a session returns session: null.
  await store.createFilm(minimalFilm('quiet', { title: '静默', state: 'archived' }))
  const quiet = await call(handlers, '/api/clapperboard.film.purge', {
    method: 'POST', body: { film: 'quiet' },
  })
  assert.equal(quiet.status, 200)
  assert.deepEqual(await quiet.json(), { purged: true, session: null })
  assert.equal(await store.getFilm('quiet'), null)
})

test('films: purge refuses a film dir that is a symlink and deletes nothing', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller, fakeWorkspaces())
  await store.createFilm(minimalFilm('victim', { title: '链接', session: { id: 's1', title: '导演会话' } }))
  await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'victim', archived: true },
  })
  const outside = join(dir, 'outside')
  await mkdir(outside, { recursive: true })
  await writeFile(join(outside, 'precious.txt'), 'do not delete')
  await mkdir(join(store.root, 'films'), { recursive: true })
  await symlink(outside, store.filmDir('victim'))

  const response = await call(handlers, '/api/clapperboard.film.purge', {
    method: 'POST', body: { film: 'victim' },
  })
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: 'bad_path' })
  assert.equal(existsSync(join(outside, 'precious.txt')), true)
  assert.equal((await lstat(store.filmDir('victim'))).isSymbolicLink(), true)
  assert.equal((await store.getFilm('victim')).id, 'victim')
  const listed = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.ok(listed.films.some((film) => film.id === 'victim'))
})

test('films: regression — rename, session bind conflict, restore unbound, archived sessionOwner', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller, fakeWorkspaces())
  await store.createFilm(minimalFilm('a', {
    title: 'A', folder: 'folder-a', dir: '/work/folder-a', session: { id: 's1', title: '导演会话' },
  }))
  await store.createFilm(minimalFilm('b', { title: 'B', folder: 'folder-b', dir: '/work/folder-b' }))

  const renamed = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'a', title: 'A 新名' },
  })
  assert.equal(renamed.status, 200)
  const renamedBody = await renamed.json()
  assert.equal(renamedBody.film.title, 'A 新名')
  assert.equal(renamedBody.film.folder, 'folder-a')
  assert.equal(renamedBody.film.session.title, 'A 新名')
  assert.deepEqual(controller.calls.find((item) => item.kind === 'rename'), {
    kind: 'rename', sessionId: 's1', title: 'A 新名',
  })

  const bindFree = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'b', session: 's2' },
  })
  assert.equal(bindFree.status, 200)
  assert.equal((await bindFree.json()).film.session.id, 's2')

  const bindTaken = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'b', session: 's1' },
  })
  assert.equal(bindTaken.status, 409)
  assert.equal((await bindTaken.json()).error, 'session_taken')

  const archived = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'a', archived: true },
  })
  assert.equal((await archived.json()).film.state, 'archived')
  assert.equal(await store.sessionOwner('s1', 'b'), null)
  const rebound = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'b', session: 's1' },
  })
  assert.equal(rebound.status, 200)
  assert.equal((await rebound.json()).film.session.id, 's1')

  const restored = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'a', archived: false },
  })
  assert.equal(restored.status, 200)
  const restoredBody = await restored.json()
  assert.equal(restoredBody.unbound, true)
  assert.equal(restoredBody.film.session, null)
  assert.equal(restoredBody.film.state, 'active')
  assert.equal((await store.getFilm('a')).session, null)
  assert.equal((await store.getFilm('b')).session.id, 's1')
})
