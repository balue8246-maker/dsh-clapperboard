import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { imageStem } from '../host/media.js'
import { createRouteHandlers } from '../host/routes.js'
import { start } from '../index.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64, makeVideo } from './helpers.js'

async function setup(t, controller) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => controller || null })
  return { dir, store, handlers }
}

function call(handlers, path, { method = 'GET', body, headers, query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: { ...(headers || {}) } }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const request = new Request(`http://local${path}${search}`, init)
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method === 'HEAD' ? 'HEAD' : method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(request)
}

const fakeController = (overrides = {}) => ({
  sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1700000000000, projections: { values: { title: '导演会话' } } }],
  states: {},
  renames: [],
  async list() { return { items: this.sessions } },
  async state({ sessionId }) {
    if (this.states[sessionId] === 'throw') throw new Error('gone')
    const listed = this.sessions.find((item) => item.sessionId === sessionId)
    const base = { running: listed ? Boolean(listed.running) : false, pendingInput: [] }
    return { ...base, ...(this.states[sessionId] || {}) }
  },
  async events() { return { records: [], hasMore: false, cursor: 0 } },
  async rename({ sessionId, title }) {
    if (this.renameError) throw this.renameError
    this.renames.push({ sessionId, title })
    const item = this.sessions.find((session) => session.sessionId === sessionId)
    if (item) item.projections.values.title = title
    return { title, seq: 1 }
  },
  ...overrides,
})

test('routes: FilmRow counts/group/line and sorting', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  // archived film
  await store.createFilm(minimalFilm('arch', { title: 'Archived', state: 'archived' }))
  // you: review + decide + unseen latest + draft + waiting -> order fixed
  await store.createFilm(minimalFilm('you1', {
    title: 'You One', state: 'active', session: { id: 's1', title: '导演会话' }, seen: 'v01',
  }))
  await store.writeVersions('you1', [minimalVersion('v01'), minimalVersion('v02', {
    say: '改好了', decide: [{ id: 'd1', q: '选哪个', options: ['a', 'b'] }, { id: 'd2', q: '另一个', options: ['c'] }],
  })])
  await store.writeShots('you1', 'v02', minimalShots())
  await store.writeNotes('you1', [
    { id: 'n1', film: 'you1', version: 'v02', kind: 'film', state: 'review', comment: 'x', by: 'owner', created: '2026-01-01T00:00:00Z' },
    { id: 'n2', film: 'you1', version: 'v02', kind: 'film', state: 'review', comment: 'y', by: 'owner', created: '2026-01-01T00:00:00Z' },
    { id: 'n3', film: 'you1', version: 'v02', kind: 'film', state: 'draft', comment: 'z', by: 'owner', created: '2026-01-01T00:00:00Z' },
    { id: 'n4', film: 'you1', version: 'v02', kind: 'decision', state: 'draft', comment: 'a', decision: { version: 'v02', id: 'd1', answer: 'a' }, by: 'owner', created: '2026-01-01T00:00:00Z' },
  ])
  controller.states.s1 = { pendingInput: ['approval'] }

  // working: sent>0, running
  await store.createFilm(minimalFilm('work1', { title: 'Work One', seen: 'v01' }))
  await store.writeVersions('work1', [minimalVersion('v01')])
  await store.writeNotes('work1', [
    { id: 'w1', film: 'work1', version: 'v01', kind: 'film', state: 'sent', comment: 'x', by: 'owner', created: '2026-01-01T00:00:00Z' },
  ])
  // idle variants
  await store.createFilm(minimalFilm('idle-final', { title: 'Final', final: 'v01', state: 'final', seen: 'v01' }))
  await store.writeVersions('idle-final', [minimalVersion('v01')])
  await store.createFilm(minimalFilm('idle-none', { title: 'None' }))
  await store.createFilm(minimalFilm('idle-sent', { title: 'Idle Sent', seen: 'v01' }))
  await store.writeVersions('idle-sent', [minimalVersion('v01')])
  await store.writeNotes('idle-sent', [{ id: 'i1', film: 'idle-sent', version: 'v01', kind: 'film', state: 'sent', comment: 'x', by: 'owner', created: '2026-01-01T00:00:00Z' }])

  // temporarily make controller report running for work1's s1 only when asked? buildFilmRow calls same state for all s1;
  // assert work1 is grouped by running from s1 => all bound rows would be working or you. Use a second session.
  controller.sessions.push({ sessionId: 's2', running: true, cwd: '/w2', updatedAt: 2, projections: { values: { title: '在做' } } })
  await store.updateFilm('work1', { session: { id: 's2', title: '在做' } })

  const response = await call(handlers, '/api/clapperboard.films')
  assert.equal(response.status, 200)
  const body = await response.json()
  const byId = Object.fromEntries(body.films.map((film) => [film.id, film]))

  assert.equal(byId.arch.group, 'archived')
  assert.equal(byId.arch.line, '已删除')
  assert.equal(byId.you1.group, 'you')
  assert.equal(byId.you1.counts.review, 2)
  assert.equal(byId.you1.counts.draft, 2)
  assert.equal(byId.you1.counts.decide, 1)
  assert.equal(byId.you1.counts.sent, 0)
  assert.equal(byId.you1.latest.label, 'v02')
  assert.equal(byId.you1.latest.seconds, 1)
  assert.equal(byId.you1.latest.say, '改好了')
  assert.equal(byId.you1.line, '等你看 2 · 要你定 1 · v02 到了 · 你有 2 条没发 · 导演在等你回话')
  assert.deepEqual(byId.you1.director, { id: 's1', title: '导演会话', running: false, waiting: true, stopped: null })

  assert.equal(byId.work1.group, 'working')
  assert.equal(byId.work1.line, '导演在做 · 待改 1')
  assert.equal(byId.work1.director.running, true)

  assert.equal(byId['idle-final'].group, 'idle')
  assert.equal(byId['idle-final'].line, '已定稿 v01')
  assert.equal(byId['idle-none'].line, '还没有版本')
  assert.equal(byId['idle-none'].latest, null)
  assert.equal(byId['idle-none'].director, null)
  assert.equal(byId['idle-sent'].line, '待改 1')

  // group order: you, working, idle, archived
  const groups = body.films.map((film) => film.group)
  const firstArchived = groups.indexOf('archived')
  assert.ok(groups.lastIndexOf('working') < groups.indexOf('idle'))
  assert.ok(groups.indexOf('you') < groups.indexOf('working'))
  assert.ok(groups.slice(firstArchived).every((group) => group === 'archived'))
})

test('routes: GET film returns FilmRow + versions + notes; director state failure gives running null', async (t) => {
  const controller = fakeController()
  controller.states.s1 = 'throw'
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeNotes('demo', [{ id: 'n1', film: 'demo', version: 'v01', kind: 'film', state: 'draft', comment: 'hi', by: 'owner', created: '2026-01-01T00:00:00Z' }])
  const response = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.film.id, 'demo')
  assert.equal(body.film.director.running, null)
  assert.equal(body.film.director.waiting, false)
  assert.equal(body.versions.length, 1)
  assert.equal(body.notes.length, 1)
  const missing = await call(handlers, '/api/clapperboard.film', { query: { id: 'nope' } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_film' })
})

test('routes: note, note.update (pass/followup/delete), decide, film.update, shots/video/image', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演会话' } }))
  await store.writeVersions('demo', [
    minimalVersion('v01', { video: 'media/v01.mp4', decide: [{ id: 'q1', q: '剪不剪', options: ['剪', '不剪'] }] }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await mkdir(join(store.filmDir('demo'), 'media'), { recursive: true })
  await writeFile(store.mediaPath('demo', 'v01'), Buffer.from('0123456789abcdef'))

  const added = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', kind: 'frame', frame: 14, comment: '糊', image: TINY_JPEG_B64 },
  })
  assert.equal(added.status, 200)
  const { note } = await added.json()
  assert.equal(note.state, 'draft')
  assert.equal(note.shot.id, 'b')
  assert.equal(note.shot.index, 2)
  assert.equal(note.image, `notes/${note.id}.jpg`)
  assert.equal(isAbsolute(note.imagePath), true)
  assert.equal(note.imagePath, join(store.filmDir('demo'), note.image))
  assert.equal(existsSync(note.imagePath), true)

  const filmNote = await (await call(handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'film', comment: '整片说一句' },
  })).json()
  assert.equal(filmNote.note.kind, 'film')
  assert.equal(Object.prototype.hasOwnProperty.call(filmNote.note, 'imagePath'), false)

  // image initial
  const img = await call(handlers, '/api/clapperboard.image', { query: { film: 'demo', note: note.id } })
  assert.equal(img.status, 200)
  assert.equal(img.headers.get('content-type'), 'image/jpeg')
  assert.equal((await img.arrayBuffer()).byteLength > 0, true)
  const noImg = await call(handlers, '/api/clapperboard.image', { query: { film: 'demo', note: note.id, n: '0' } })
  assert.equal(noImg.status, 404)

  // followup with image -> thread image via ?n=0
  const follow = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST',
    body: { film: 'demo', note: note.id, followup: { version: 'v01', frame: 15, comment: '还是糊', image: TINY_JPEG_B64 } },
  })
  const followBody = await follow.json()
  assert.equal(followBody.note.state, 'draft')
  assert.equal(followBody.note.thread.length, 1)
  assert.equal(isAbsolute(followBody.note.thread[0].imagePath), true)
  assert.equal(followBody.note.thread[0].imagePath, join(store.filmDir('demo'), followBody.note.thread[0].image))
  assert.equal(existsSync(followBody.note.thread[0].imagePath), true)
  assert.equal(Object.prototype.hasOwnProperty.call(followBody.note, 'imagePath'), true)
  const plainFollow = await (await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, followup: { version: 'v01', comment: '没带图' } },
  })).json()
  assert.equal(plainFollow.note.thread.length, 2)
  assert.equal(Object.prototype.hasOwnProperty.call(plainFollow.note.thread[1], 'imagePath'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(plainFollow.note.thread[0], 'imagePath'), true)

  const filmRead = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const readFrame = filmRead.notes.find((item) => item.id === note.id)
  const readFilm = filmRead.notes.find((item) => item.id === filmNote.note.id)
  assert.equal(readFrame.imagePath, note.imagePath)
  assert.equal(readFrame.thread[0].imagePath, followBody.note.thread[0].imagePath)
  assert.equal(Object.prototype.hasOwnProperty.call(readFrame.thread[1], 'imagePath'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(readFilm, 'imagePath'), false)
  const followImg = await call(handlers, '/api/clapperboard.image', { query: { film: 'demo', note: note.id, n: '0' } })
  assert.equal(followImg.status, 200)
  const badN = await call(handlers, '/api/clapperboard.image', { query: { film: 'demo', note: note.id, n: '9' } })
  assert.equal(badN.status, 404)

  // pass
  const passed = await (await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, pass: true },
  })).json()
  assert.equal(passed.error, 'stale')

  // comment edit
  const edited = await (await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, comment: '改一句' },
  })).json()
  assert.equal(edited.note.comment, '改一句')

  // delete
  const deleted = await (await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: filmNote.note.id, delete: true },
  })).json()
  assert.equal(deleted.deleted, filmNote.note.id)

  // decide question + same question re-answer modifies same note
  const d1 = await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q1', answer: '剪' },
  })).json()
  assert.equal(d1.note.kind, 'decision')
  assert.equal(d1.note.state, 'draft')
  assert.deepEqual(d1.note.decision, { version: 'v01', id: 'q1', answer: '剪' })
  const d2 = await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q1', answer: '不剪' },
  })).json()
  assert.equal(d2.note.id, d1.note.id)
  assert.deepEqual(d2.note.decision, { version: 'v01', id: 'q1', answer: '不剪' })
  assert.equal((await store.readNotes('demo')).filter((n) => n.kind === 'decision').length, 1)
  const dFinal = await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', final: 'v01' },
  })).json()
  assert.deepEqual(dFinal.note.decision, { final: 'v01' })
  assert.equal((await store.getFilm('demo')).final, 'v01')
  assert.equal((await store.getFilm('demo')).state, 'final')

  // film.update: title/seen/archived/session
  const upd = await (await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', title: '新名字', seen: 'v01' },
  })).json()
  assert.equal(upd.film.title, '新名字')
  assert.equal(upd.film.session.title, '新名字')
  assert.equal(controller.renames.length, 1)
  assert.deepEqual(controller.renames[0], { sessionId: 's1', title: '新名字' })
  assert.equal(upd.film.seen, 'v01')
  assert.equal(upd.film.group, 'you') // draft decision + final decision remain draft
  const updSession = await (await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', session: 's1' },
  })).json()
  assert.deepEqual(updSession.film.session, { id: 's1', title: '新名字' })
  const badSession = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', session: 'nope' },
  })
  assert.equal(badSession.status, 404)
  assert.deepEqual(await badSession.json(), { error: 'no_session' })
  const archived = await (await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: true },
  })).json()
  assert.equal(archived.film.state, 'archived')
  assert.equal(archived.film.group, 'archived')

  // shots raw
  const shots = await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v01' } })
  assert.equal(shots.status, 200)
  assert.equal((await shots.json()).shots[0].id, 'a')

  // video Range + download header
  const range = await call(handlers, '/api/clapperboard.video', {
    query: { film: 'demo', version: 'v01' }, headers: { range: 'bytes=2-5' },
  })
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-range'), 'bytes 2-5/16')
  assert.equal(await range.text(), '2345')
  const download = await call(handlers, '/api/clapperboard.video', {
    query: { film: 'demo', version: 'v01', download: '1' }, method: 'HEAD',
  })
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="demo-v01.mp4"')

  // The page names the cut as he sees it; nothing in that name can break the header or the path.
  const saved = async (name) => (await call(handlers, '/api/clapperboard.video', {
    query: { film: 'demo', version: 'v01', download: '1', name }, method: 'HEAD',
  })).headers.get('content-disposition')
  const title = (await store.getFilm('demo')).title
  assert.equal(await saved('第 2 版'), `attachment; filename="demo-v01.mp4"; filename*=UTF-8''${encodeURIComponent(title + ' 第 2 版.mp4')}`)
  const odd = await saved('../a"\r\nx: 1\ud800')
  assert.doesNotMatch(odd, /[\r\n]|%2F|%22|%0D|%0A/)
})

test('routes: film.update title changes display name and session title only, never folder', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  const dir = join(store.filmsRoot, '旧片名')
  await store.createFilm(minimalFilm('demo', {
    title: '旧片名', folder: '旧片名', dir, session: { id: 's1', title: '旧片名' },
  }))
  const updated = await (await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', title: '新片名' },
  })).json()
  assert.equal(updated.film.title, '新片名')
  assert.equal(updated.film.folder, '旧片名')
  assert.equal(updated.film.dir, dir)
  assert.equal(updated.film.session.title, '新片名')
  assert.deepEqual(controller.renames, [{ sessionId: 's1', title: '新片名' }])
  const stored = await store.getFilm('demo')
  assert.equal(stored.title, '新片名')
  assert.equal(stored.folder, '旧片名')
  assert.equal(stored.session.title, '新片名')
})

test('routes: film.update title without sessionController or failed rename returns clear error and changes nothing', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', {
    title: '旧片名', folder: '旧片名', dir: '/work/old', session: { id: 's1', title: '旧片名' },
  }))
  const noApi = createRouteHandlers({ store, getController: () => null })
  const failed = await call(noApi, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'demo', title: '新片名' } })
  assert.equal(failed.status, 503)
  assert.deepEqual(await failed.json(), { error: 'no_session_api' })
  assert.equal((await store.getFilm('demo')).title, '旧片名')

  controller.renameError = new Error('rename broke')
  const renameFailed = await call(handlers, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'demo', title: '新片名' } })
  assert.equal(renameFailed.status, 502)
  assert.deepEqual(await renameFailed.json(), { error: 'rename_failed' })
  assert.equal((await store.getFilm('demo')).title, '旧片名')

  // No bound session: title still updates without needing the session API.
  await store.createFilm(minimalFilm('quiet', { title: '静', folder: '静', dir: '/work/quiet' }))
  const quiet = await call(noApi, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'quiet', title: '更静' } })
  assert.equal(quiet.status, 200)
  assert.equal((await quiet.json()).film.title, '更静')
})

test('routes: no sessionController -> film.update session returns no_session_api, other routes still work', async (t) => {
  const { store, handlers } = await setup(t, null)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  const response = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', session: 's1' },
  })
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'no_session_api' })
  const films = await call(handlers, '/api/clapperboard.films')
  assert.equal(films.status, 200)
  assert.equal((await films.json()).films[0].director, null)
})

test('routes: thumb generates and caches jpg per version directory', async (t) => {
  const { store, handlers } = await setup(t, null)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  const shotsDoc = minimalShots({ fps: 24, frames: 24 })
  await store.writeShots('demo', 'v01', shotsDoc)
  makeVideo(store.mediaPath('demo', 'v01'), { frames: 24, color: 'red' })
  const response = await call(handlers, '/api/clapperboard.thumb', {
    query: { film: 'demo', version: 'v01', shot: 'a' },
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(bytes[0], 0xff)
  assert.equal(bytes[1], 0xd8)
  const cached = join(store.thumbsDir('demo', 'v01'), `${imageStem('a')}.jpg`)
  assert.ok((await readFile(cached)).length > 0)
  const names = await readdir(store.thumbsDir('demo', 'v01'))
  assert.ok(names.every((name) => !name.endsWith('.tmp')))
  const missing = await call(handlers, '/api/clapperboard.thumb', {
    query: { film: 'demo', version: 'v01', shot: 'nope' },
  })
  assert.equal(missing.status, 404)
})

test('routes: shots returns caption; decide.image serves copied preview and guards params', async (t) => {
  const { store, handlers } = await setup(t, null)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{
      id: 'q1', q: '选哪张',
      options: [
        { label: 'A', shot: 'b', version: 'v01', hasImage: true, image: 'decide/v01/q1-q1-0.jpg' },
        { label: 'B', hasImage: false },
      ],
      suggest: 'A',
    }],
  })])
  const shotsDoc = minimalShots()
  shotsDoc.shots[0].caption = '开场一句'
  shotsDoc.shots[1].caption = '夜班车'
  await store.writeShots('demo', 'v01', shotsDoc)
  await mkdir(join(store.filmDir('demo'), 'decide', 'v01'), { recursive: true })
  await writeFile(join(store.filmDir('demo'), 'decide', 'v01', 'q1-q1-0.jpg'), Buffer.from(TINY_JPEG_B64, 'base64'))

  const shots = await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v01' } })
  assert.equal(shots.status, 200)
  const shotsBody = await shots.json()
  assert.equal(shotsBody.shots[0].caption, '开场一句')
  assert.equal(shotsBody.shots[1].caption, '夜班车')

  const image = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'demo', label: 'v01', id: 'q1', n: '0' },
  })
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(TINY_JPEG_B64, 'base64'))

  const noImage = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'demo', label: 'v01', id: 'q1', n: '1' },
  })
  assert.equal(noImage.status, 404)
  assert.deepEqual(await noImage.json(), { error: 'no_image' })
  const badN = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'demo', label: 'v01', id: 'q1', n: '9' },
  })
  assert.equal(badN.status, 404)
  assert.deepEqual(await badN.json(), { error: 'no_image' })
  const noQuestion = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'demo', label: 'v01', id: 'nope', n: '0' },
  })
  assert.equal(noQuestion.status, 404)
  assert.deepEqual(await noQuestion.json(), { error: 'no_question' })
  const noVersion = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'demo', label: 'v99', id: 'q1', n: '0' },
  })
  assert.equal(noVersion.status, 404)
  assert.deepEqual(await noVersion.json(), { error: 'no_version' })
  const noFilm = await call(handlers, '/api/clapperboard.decide.image', {
    query: { film: 'nope', label: 'v01', id: 'q1', n: '0' },
  })
  assert.equal(noFilm.status, 404)
  assert.deepEqual(await noFilm.json(), { error: 'no_film' })
})

test('index apply registers routes and awaits migration before serving', async (t) => {
  const dir = await tempDir(t)
  const dshHome = join(dir, '.dsh')
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  t.after(() => { if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome })
  const store = createStore({ root: join(dshHome, 'clapperboard'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  const routes = []
  const controller = fakeController()
  const child = {
    get: (name) => (name === 'sessionController' ? controller : undefined),
    effect: (fn) => fn(),
    connection: { fetch: { register: (handler) => { routes.push(handler); return () => {} } } },
  }
  const ctx = {
    get: child.get,
    inject: (deps, cb) => { if (deps.includes('connection')) cb(child) },
  }
  const started = start(ctx, { filmsRoot: join(dir, 'films') })
  assert.ok(routes.some((route) => route.path === '/api/clapperboard.films'))
  const handler = routes.find((route) => route.path === '/api/clapperboard.films')
  const response = await handler.fetch(new Request('http://local/api/clapperboard.films'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.films.map((film) => film.id), ['demo'])
  await started // startup still writes the folder note into dir
})

test('routes: binding a session on another active film is 409 session_taken; same film idempotent; archived frees; sessions list takenBy', async (t) => {
  const controller = fakeController()
  controller.sessions.push({
    sessionId: 's2', running: false, cwd: '/work/other', updatedAt: 1700000000001,
    projections: { values: { title: '另一个会话' } },
  })
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演会话' } }))
  await store.createFilm(minimalFilm('other', { title: 'Other' }))

  const taken = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'other', session: 's1' },
  })
  assert.equal(taken.status, 409)
  const takenBody = await taken.json()
  assert.equal(takenBody.code, 'session_taken')
  assert.equal(takenBody.film, 'Demo')
  assert.ok(takenBody.message.includes('这个对话已经是《Demo》的导演了，给这部片新开一个'))
  assert.equal((await store.getFilm('other')).session, null)

  const same = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', session: 's1' },
  })
  assert.equal(same.status, 200)
  assert.equal((await same.json()).film.session.id, 's1')

  const sessions = await (await call(handlers, '/api/clapperboard.sessions')).json()
  const byId = Object.fromEntries(sessions.sessions.map((session) => [session.id, session]))
  assert.equal(byId.s1.takenBy, 'Demo')
  assert.equal(Object.prototype.hasOwnProperty.call(byId.s2, 'takenBy'), false)

  await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: true },
  })
  const sessionsAfter = await (await call(handlers, '/api/clapperboard.sessions')).json()
  const s1After = sessionsAfter.sessions.find((session) => session.id === 's1')
  assert.equal(Object.prototype.hasOwnProperty.call(s1After, 'takenBy'), false)
  const freed = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'other', session: 's1' },
  })
  assert.equal(freed.status, 200)
  assert.equal((await store.getFilm('other')).session.id, 's1')
})

test('routes: concurrent boards both saw a free session; only the winner binds and renames it', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  for (const id of ['a', 'b']) await store.createFilm(minimalFilm(id, { title: id }))
  // Simulate two preflights that both completed before either index write.
  store.sessionOwner = async () => null
  const requests = ['a', 'b'].map(film => call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film, session: 's1', expectedSession: null, title: `new-${film}` },
  }))
  const results = await Promise.all(requests)
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const winner = (await results.find(r => r.ok).json()).film
  const conflict = await results.find(r => !r.ok).json()
  assert.equal(conflict.code, 'session_taken')
  assert.equal(conflict.film, winner.title)
  assert.deepEqual(controller.renames, [{ sessionId: 's1', title: winner.title }])
  const loser = (await store.listFilms()).find(f => f.id !== winner.id)
  assert.equal(loser.session, null)
  assert.equal(loser.title, loser.id)
})

test('routes: expectedSession protects a newly selected director against stale windows', async (t) => {
  const controller = fakeController()
  controller.sessions.push({ sessionId: 's2', projections: { values: { title: '第二个导演' } } })
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo'))
  const update = patch => call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', expectedSession: null, ...patch },
  })
  const results = await Promise.all(['s1', 's2'].map(session => update({ session })))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  assert.equal((await results.find(r => !r.ok).json()).error, 'stale')
  const winner = (await results.find(r => r.ok).json()).film
  const before = await store.getFilm('demo')
  assert.equal(before.session.id, winner.session.id)
  assert.equal((await update({ session: 's1', title: 'stale title' })).status, 409)
  assert.equal((await update({ session: null, expectedSession: false })).status, 400)
  assert.deepEqual(await store.getFilm('demo'), before)
  assert.deepEqual(controller.renames, [])
  assert.equal((await update({ session: null, expectedSession: winner.session.id })).status, 200)
  await store.updateFilm('demo', { archived: true })
  assert.equal((await update({ session: 's1' })).status, 409)
  assert.equal((await store.getFilm('demo')).session, null)
})

test('routes: a legacy binding request cannot overwrite a director created during lookup', async (t) => {
  const controller = fakeController()
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo'))
  controller.list = async () => {
    await store.updateFilm('demo', { session: { id: 'fresh' } })
    return { items: controller.sessions }
  }
  const response = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', session: 's1' },
  })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'stale')
  assert.equal((await store.getFilm('demo')).session.id, 'fresh')
})

test('routes: GET films includes migration.failed only when migration failures exist', async (t) => {
  const { store, handlers } = await setup(t, null)
  await store.createFilm(minimalFilm('demo'))
  const plain = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(Object.prototype.hasOwnProperty.call(plain, 'migration'), false)

  await writeFile(join(store.root, 'migrate-failed.json'), JSON.stringify({
    failed: [{ name: '坏片', reason: 'timeline_missing', path: '/old/bad' }],
  }))
  const withMigration = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.deepEqual(withMigration.migration, { failed: [{ name: '坏片', reason: 'timeline_missing' }] })
})

test('R10: restoring a film whose session was rebound to another active film unbinds it and reports unbound:true', async (t) => {
  const controller = fakeController()
  controller.sessions.push({
    sessionId: 's2', running: false, cwd: '/work/free', updatedAt: 1700000000001,
    projections: { values: { title: '另一个会话' } },
  })
  const { store, handlers } = await setup(t, controller)
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演会话' } }))
  await store.createFilm(minimalFilm('other', { title: 'Other' }))
  await store.createFilm(minimalFilm('free', { title: 'Free', session: { id: 's2', title: '另一个会话' } }))

  await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: true },
  })
  const rebound = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'other', session: 's1' },
  })
  assert.equal(rebound.status, 200)
  const restored = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'demo', archived: false },
  })
  assert.equal(restored.status, 200)
  const restoredBody = await restored.json()
  assert.equal(restoredBody.unbound, true)
  assert.equal(restoredBody.film.session, null)
  assert.equal((await store.getFilm('demo')).session, null)
  assert.equal((await store.getFilm('demo')).state, 'active')
  assert.equal((await store.getFilm('other')).session.id, 's1')

  // Restoring with a still-free session keeps it bound and does not report unbound.
  await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'free', archived: true },
  })
  const restoredFree = await call(handlers, '/api/clapperboard.film.update', {
    method: 'POST', body: { film: 'free', archived: false },
  })
  assert.equal(restoredFree.status, 200)
  const freeBody = await restoredFree.json()
  assert.equal(Object.prototype.hasOwnProperty.call(freeBody, 'unbound'), false)
  assert.equal(freeBody.film.session.id, 's2')
})
