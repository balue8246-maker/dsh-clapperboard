import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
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
  await store.createFilm(minimalFilm('demo', { title: 'Demo Film', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots({ shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: '开场空街', caption: '夜里' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: '主角进门', caption: '他推开门' },
  ] }))
  return { dir, store, controller, handlers, byName }
}

test('react: set, change, cancel; shots route returns per-shot react; rejects bad input', async (t) => {
  const { store, handlers } = await fixture(t)
  const set = await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: 'more' },
  })
  assert.equal(set.status, 200)
  assert.deepEqual(await set.json(), { film: 'demo', version: 'v01', shot: 'b', react: 'more' })

  let shots = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v01' } })).json()
  assert.equal(shots.shots.find((shot) => shot.id === 'a').react, null)
  assert.equal(shots.shots.find((shot) => shot.id === 'b').react, 'more')

  const changed = await (await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: 'less' },
  })).json()
  assert.equal(changed.react, 'less')
  shots = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v01' } })).json()
  assert.equal(shots.shots.find((shot) => shot.id === 'b').react, 'less')

  const cancelled = await (await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: null },
  })).json()
  assert.equal(cancelled.react, null)
  shots = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v01' } })).json()
  assert.equal(shots.shots.find((shot) => shot.id === 'b').react, null)

  const badValue = await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: 'meh' },
  })
  assert.equal(badValue.status, 400)
  assert.deepEqual(await badValue.json(), { error: 'bad_value' })
  const badShot = await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'zzz', value: 'more' },
  })
  assert.equal(badShot.status, 404)
  assert.deepEqual(await badShot.json(), { error: 'no_shot' })
  const badVersion = await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v99', shot: 'b', value: 'more' },
  })
  assert.equal(badVersion.status, 404)
  assert.deepEqual(await badVersion.json(), { error: 'no_version' })
  const badFilm = await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'nope', version: 'v01', shot: 'b', value: 'more' },
  })
  assert.equal(badFilm.status, 404)
  assert.deepEqual(await badFilm.json(), { error: 'no_film' })
})

test('react: notes list appends this version reactions without owner sending a message', async (t) => {
  const { handlers, byName } = await fixture(t)
  await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: 'more' },
  })
  await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'a', value: 'less' },
  })
  const listed = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes('这一版（v01）上的反应'))
  assert.ok(listed.text.includes('镜头 b'))
  assert.ok(listed.text.includes('多来点'))
  assert.ok(listed.text.includes('镜头 a'))
  assert.ok(listed.text.includes('少来点'))
})

test('react: clapperboard_film (no args) returns taste across films with title, shot description and absolute thumbnail path', async (t) => {
  const { store, handlers, byName } = await fixture(t)
  await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'b', value: 'more' },
  })
  // second film with a real video so the thumbnail is generated
  const work = join(store.filmsRoot, '..', 'work-taste')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'taste.mp4'), { color: 'green', frames: 24 })
  await store.createFilm(minimalFilm('other', { title: '第二部片', session: { id: 's2', title: '导演2' } }))
  await store.writeVersions('other', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  await store.writeShots('other', 'v01', minimalShots({ shots: [
    { id: 'a', start: 0, end: 10, kind: 'code', motion: 'info', note: '说明 a' },
    { id: 'b', start: 10, end: 24, kind: 'model', motion: 'model', note: '说明 b' },
  ] }))
  await mkdir(join(store.filmDir('other'), 'media'), { recursive: true })
  await writeFile(store.mediaPath('other', 'v01'), await (await import('node:fs/promises')).readFile(video))
  await call(handlers, '/api/clapperboard.react', {
    method: 'POST', body: { film: 'other', version: 'v01', shot: 'a', value: 'less' },
  })

  const out = await byName.clapperboard_film.execute({}, { agent: { id: 's1' } })
  assert.ok(out.text.includes('他的口味'))
  assert.ok(out.text.includes('多来点'))
  assert.ok(out.text.includes('少来点'))
  assert.ok(out.text.includes('《Demo Film》'))
  assert.ok(out.text.includes('主角进门'))
  assert.ok(out.text.includes('《第二部片》'))
  assert.ok(out.text.includes('说明 a'))
  const thumbLines = out.text.split('\n').filter((line) => line.includes('.jpg'))
  assert.ok(thumbLines.length >= 2)
  for (const line of thumbLines) {
    const path = line.slice(line.lastIndexOf('：') + 1).trim()
    assert.equal(isAbsolute(path), true)
    assert.ok(path.includes(join('thumbs', 'v01')))
  }
})

test('react: taste keeps at most 20 most recent per kind', async (t) => {
  const { store, byName } = await fixture(t)
  const reactions = []
  for (let i = 0; i < 25; i++) {
    reactions.push({
      version: 'v01', shot: 'a', value: 'more',
      at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    })
  }
  await store.atomicWrite(join(store.filmDir('demo'), 'reactions.json'), JSON.stringify({ reactions }, null, 2))
  const out = await byName.clapperboard_film.execute({}, { agent: { id: 's1' } })
  const moreBlock = out.text.split('多来点：')[1].split('少来点：')[0]
  const lines = moreBlock.split('\n').filter((line) => line.trim().startsWith('- 《'))
  assert.equal(lines.length, 20)
})
