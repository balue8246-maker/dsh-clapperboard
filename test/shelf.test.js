import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { addToShelf, readShelf } from '../host/shelf.js'
import { createRouteHandlers } from '../host/routes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

function call(handlers, path, { method = 'GET', body, query, headers } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: { ...(headers || {}) } }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method === 'HEAD' ? 'HEAD' : method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  return { dir, store, handlers }
}

async function seedFilm(store, id, { title = id, version = 'v01', color = 'red' } = {}) {
  await store.createFilm(minimalFilm(id, { title }))
  await store.writeVersions(id, [minimalVersion(version, { video: `media/${version}.mp4` })])
  await store.writeShots(id, version, minimalShots({
    fps: 24,
    frames: 24,
    size: [64, 36],
    shots: [
      { id: 'a', start: 0, end: 8, kind: 'code', motion: 'info', note: 'a', caption: '开场' },
      { id: 'b', start: 8, end: 16, kind: 'model', motion: 'model', note: 'b' },
      { id: 'c', start: 16, end: 24, kind: 'code', motion: 'info', note: 'c' },
    ],
  }))
  makeVideo(store.mediaPath(id, version), { frames: 24, color })
  return { version, title }
}

const shelfRootOf = (store) => join(store.filmsRoot, 'shelf')
const shelfJsonOf = (store) => join(shelfRootOf(store), 'shelf.json')

test('shelf: add one, list is a bare array newest first without local paths, thumb and media range headers work', async (t) => {
  const { store, handlers } = await setup(t)
  await seedFilm(store, 'alpha', { title: '片甲' })

  const emptyRes = await call(handlers, '/api/clapperboard.shelf')
  assert.equal(emptyRes.status, 200)
  assert.deepEqual(await emptyRes.json(), [])

  const addedRes = await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['a'] },
  })
  assert.equal(addedRes.status, 200)
  const added = await addedRes.json()
  assert.deepEqual(Object.keys(added), ['items'])
  assert.equal(added.items.length, 1)
  const item = added.items[0]
  assert.match(item.id, /^[a-z0-9][a-z0-9._-]{0,63}$/i)
  assert.deepEqual(item.from, { film: 'alpha', title: '片甲' })
  assert.equal(item.caption, '开场')
  assert.equal(item.frames, 8)
  assert.equal(item.seconds, Math.round((8 / 24) * 1000) / 1000)
  assert.equal(item.fps, 24)
  assert.deepEqual(item.size, [64, 36])
  assert.equal(typeof item.addedAt, 'string')
  const addedText = JSON.stringify(added)
  assert.equal(addedText.includes(store.filmsRoot), false)
  assert.equal(addedText.includes('media/'), false)

  const stored = JSON.parse(await readFile(shelfJsonOf(store), 'utf8'))
  assert.equal(stored.items.length, 1)
  const record = stored.items[0]
  assert.deepEqual(Object.keys(record).sort(), [
    'addedAt', 'caption', 'fps', 'frames', 'from', 'id', 'media', 'size', 'start',
  ])
  assert.deepEqual(record.from, { film: 'alpha', title: '片甲', version: 'v01', shot: 'a', created: (await store.getFilm('alpha')).created })
  assert.equal(record.start, 0)
  assert.equal(record.frames, 8)
  assert.equal(record.fps, 24)
  assert.deepEqual(record.size, [64, 36])
  assert.match(record.media, /^media\/[a-f0-9]{64}\.mp4$/)
  const sourceAbs = store.mediaPath('alpha', 'v01')
  const mediaAbs = join(shelfRootOf(store), record.media)
  assert.equal(existsSync(mediaAbs), true)
  assert.equal((await stat(mediaAbs)).ino, (await stat(sourceAbs)).ino)
  assert.deepEqual(await readFile(mediaAbs), await readFile(sourceAbs))
  const thumbAbs = join(shelfRootOf(store), 'thumbs', `${record.id}.jpg`)
  assert.equal(existsSync(thumbAbs), true)
  const thumbFile = await readFile(thumbAbs)
  assert.equal(thumbFile[0], 0xff)
  assert.equal(thumbFile[1], 0xd8)

  const listedRes = await call(handlers, '/api/clapperboard.shelf')
  assert.equal(listedRes.status, 200)
  const listed = await listedRes.json()
  assert.ok(Array.isArray(listed))
  assert.deepEqual(listed, added.items)

  const thumbRes = await call(handlers, '/api/clapperboard.shelf.thumb', { query: { id: record.id } })
  assert.equal(thumbRes.status, 200)
  assert.equal(thumbRes.headers.get('content-type'), 'image/jpeg')
  const thumbBytes = Buffer.from(await thumbRes.arrayBuffer())
  assert.equal(thumbBytes[0], 0xff)
  assert.equal(thumbBytes[1], 0xd8)

  const mediaRes = await call(handlers, '/api/clapperboard.shelf.media', { query: { id: record.id } })
  assert.equal(mediaRes.status, 200)
  assert.equal(mediaRes.headers.get('content-type'), 'video/mp4')
  assert.equal(mediaRes.headers.get('x-clapperboard-start'), '0')
  assert.equal(mediaRes.headers.get('x-clapperboard-frames'), '8')
  assert.equal(mediaRes.headers.get('x-clapperboard-fps'), '24')
  const full = Buffer.from(await mediaRes.arrayBuffer())
  assert.deepEqual(full, await readFile(sourceAbs))

  const rangeRes = await call(handlers, '/api/clapperboard.shelf.media', {
    query: { id: record.id },
    headers: { range: 'bytes=2-5' },
  })
  assert.equal(rangeRes.status, 206)
  assert.equal(rangeRes.headers.get('content-range'), `bytes 2-5/${full.length}`)
  assert.equal(rangeRes.headers.get('x-clapperboard-start'), '0')
  assert.equal(rangeRes.headers.get('x-clapperboard-frames'), '8')
  assert.equal(rangeRes.headers.get('x-clapperboard-fps'), '24')
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), full.subarray(2, 6))

  const badThumb = await call(handlers, '/api/clapperboard.shelf.thumb', { query: { id: 'nope' } })
  assert.equal(badThumb.status, 404)
  assert.deepEqual(await badThumb.json(), { error: 'no_item' })
  const badMedia = await call(handlers, '/api/clapperboard.shelf.media', { query: { id: 'nope' } })
  assert.equal(badMedia.status, 404)
  assert.deepEqual(await badMedia.json(), { error: 'no_item' })
})

test('shelf: add three shares one media file, dedupes, remove deletes thumb and media only with the last item', async (t) => {
  const { store, handlers } = await setup(t)
  await seedFilm(store, 'alpha', { title: '片甲' })
  // No cached film thumbs: adding has to capture one on demand.
  await rm(store.thumbsDir('alpha', 'v01'), { recursive: true, force: true })

  const addedRes = await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['a', 'b', 'c'] },
  })
  assert.equal(addedRes.status, 200)
  const added = await addedRes.json()
  assert.deepEqual(added.items.map((item) => item.caption), ['开场', null, null])
  assert.deepEqual(added.items.map((item) => item.frames), [8, 8, 8])
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs', `${added.items[0].id}.jpg`)), true)

  const mediaNames = await readdir(join(shelfRootOf(store), 'media'))
  assert.equal(mediaNames.length, 1)
  const thumbNames = await readdir(join(shelfRootOf(store), 'thumbs'))
  assert.equal(thumbNames.length, 3)

  // Newest first, even when addedAt lands in the same millisecond.
  const listed = await (await call(handlers, '/api/clapperboard.shelf')).json()
  assert.deepEqual(listed.map((item) => item.id), [
    added.items[2].id, added.items[1].id, added.items[0].id,
  ])

  // Re-adding the same film/version/shot returns the existing item, in shots order.
  const dupRes = await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['b', 'a', 'b'] },
  })
  assert.equal(dupRes.status, 200)
  const dup = await dupRes.json()
  assert.deepEqual(dup.items.map((item) => item.id), [
    added.items[1].id, added.items[0].id, added.items[1].id,
  ])
  const stored = JSON.parse(await readFile(shelfJsonOf(store), 'utf8'))
  assert.equal(stored.items.length, 3)

  const ids = added.items.map((item) => item.id)
  const mediaPath = join(shelfRootOf(store), 'media', mediaNames[0])
  const r1 = await call(handlers, '/api/clapperboard.shelf.remove', { method: 'POST', body: { id: ids[0] } })
  assert.equal(r1.status, 200)
  assert.deepEqual(await r1.json(), { removed: true })
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs', `${ids[0]}.jpg`)), false)
  assert.equal(existsSync(mediaPath), true)

  const r2 = await call(handlers, '/api/clapperboard.shelf.remove', { method: 'POST', body: { id: ids[1] } })
  assert.equal(r2.status, 200)
  assert.equal(existsSync(mediaPath), true)
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs', `${ids[1]}.jpg`)), false)

  const r3 = await call(handlers, '/api/clapperboard.shelf.remove', { method: 'POST', body: { id: ids[2] } })
  assert.equal(r3.status, 200)
  assert.deepEqual(await r3.json(), { removed: true })
  assert.equal(existsSync(mediaPath), false)
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs', `${ids[2]}.jpg`)), false)
  assert.deepEqual(JSON.parse(await readFile(shelfJsonOf(store), 'utf8')), { items: [] })
  assert.deepEqual(await (await call(handlers, '/api/clapperboard.shelf')).json(), [])

  const missing = await call(handlers, '/api/clapperboard.shelf.remove', { method: 'POST', body: { id: ids[0] } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_item' })
})

test('shelf: reuse demo/v1/s1 after purge keeps 48 frames of 甲 and returns 24 of 乙', async (t) => {
  const { store } = await setup(t)
  const add = async () => (await addToShelf(store, 'demo', { version: 'v1', shots: ['s1'] })).items[0]
  async function register(title, frames, color) {
    await store.createFilm(minimalFilm('demo', { title }))
    await store.writeVersions('demo', [minimalVersion('v1', { frames })])
    await store.writeShots('demo', 'v1', minimalShots({ frames, shots: [{ id: 's1', start: 0, end: frames }] }))
    makeVideo(store.mediaPath('demo', 'v1'), { frames, color })
  }
  async function purge() {
    await store.updateFilm('demo', { state: 'archived' })
    assert.equal((await store.purgeFilm('demo')).purged, true)
  }
  await register('甲', 48, 'red')
  const first = await add()
  await purge()
  await register('乙', 24, 'blue')
  const second = await add()
  assert.equal(second.frames, 24)
  assert.equal(second.from.title, '乙')
  assert.notEqual(second.id, first.id)
  assert.deepEqual(await add(), second)
  const [a, b] = await readShelf(store)
  assert.equal(a.id, first.id)
  assert.equal(a.frames, 48)
  assert.notEqual(a.media, b.media)
  assert.ok(existsSync(join(shelfRootOf(store), a.media)))
  assert.deepEqual(await readFile(join(shelfRootOf(store), b.media)), await readFile(store.mediaPath('demo', 'v1')))
  await purge()
  await register('丙', 24, 'blue') // Even identical bytes and frames belong to a different film.
  assert.notEqual((await add()).id, second.id)
  assert.equal((await readShelf(store)).length, 3)
})

test('shelf: legacy items require matching media and frame range, not the current title', async (t) => {
  const { store } = await setup(t)
  await seedFilm(store, 'demo')
  const add = async () => (await addToShelf(store, 'demo', { version: 'v01', shots: ['a'] })).items[0]
  const first = await add()
  const [old] = await readShelf(store)
  delete old.from.created
  const save = () => writeFile(shelfJsonOf(store), JSON.stringify({ items: [old] }))
  await save()
  await store.updateFilm('demo', { title: '改名' })
  assert.deepEqual(await add(), first)
  old.start++
  await save()
  assert.notEqual((await add()).id, first.id)
  old.start--
  old.media = 'media/old.mp4'
  await save()
  assert.notEqual((await add()).id, first.id)
})

test('shelf: item keeps its old title and its thumb/media after film rename and whole film dir deletion', async (t) => {
  const { store, handlers } = await setup(t)
  await seedFilm(store, 'alpha', { title: '片甲' })
  const added = await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['a'] },
  })).json()
  const id = added.items[0].id
  const record = JSON.parse(await readFile(shelfJsonOf(store), 'utf8')).items[0]
  const mediaAbs = join(shelfRootOf(store), record.media)
  const mediaBytes = await readFile(mediaAbs)
  const thumbBytes = await readFile(join(shelfRootOf(store), 'thumbs', `${id}.jpg`))

  await store.updateFilm('alpha', { title: '改过的片名' })
  assert.equal((await store.getFilm('alpha')).title, '改过的片名')
  const renamedList = await (await call(handlers, '/api/clapperboard.shelf')).json()
  assert.equal(renamedList[0].from.title, '片甲')

  await rm(store.filmDir('alpha'), { recursive: true, force: true })
  assert.equal(existsSync(store.filmDir('alpha')), false)

  const listed = await (await call(handlers, '/api/clapperboard.shelf')).json()
  assert.equal(listed.length, 1)
  assert.deepEqual(listed[0].from, { film: 'alpha', title: '片甲' })

  const thumbRes = await call(handlers, '/api/clapperboard.shelf.thumb', { query: { id } })
  assert.equal(thumbRes.status, 200)
  assert.deepEqual(Buffer.from(await thumbRes.arrayBuffer()), thumbBytes)

  const mediaRes = await call(handlers, '/api/clapperboard.shelf.media', { query: { id } })
  assert.equal(mediaRes.status, 200)
  assert.equal(mediaRes.headers.get('x-clapperboard-start'), '0')
  assert.equal(mediaRes.headers.get('x-clapperboard-frames'), '8')
  assert.equal(mediaRes.headers.get('x-clapperboard-fps'), '24')
  assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), mediaBytes)
})

test('shelf: add rejects bad film/version/shot/body atomically and writes nothing on a bad batch', async (t) => {
  const { store, handlers } = await setup(t)
  await seedFilm(store, 'alpha', { title: '片甲' })

  const cases = [
    [{ film: 'nope', version: 'v01', shots: ['a'] }, 404, 'no_film'],
    [{ film: 'alpha', version: 'v99', shots: ['a'] }, 404, 'no_version'],
    [{ film: 'alpha', version: 'bad id!', shots: ['a'] }, 404, 'no_version'],
    [{ film: 'alpha', version: 'v01', shots: ['a', 'zzz'] }, 404, 'no_shot'],
    [{ film: 'alpha', version: 'v01', shots: [] }, 400, 'bad_body'],
    [{ film: 'alpha', version: 'v01', shots: Array.from({ length: 25 }, () => 'a') }, 400, 'bad_body'],
    [{ film: 'alpha', version: 'v01', shots: 'a' }, 400, 'bad_body'],
    [{ film: 'alpha', version: 'v01', shots: [''] }, 400, 'bad_body'],
  ]
  for (const [body, status, error] of cases) {
    const res = await call(handlers, '/api/clapperboard.shelf.add', { method: 'POST', body })
    assert.equal(res.status, status, JSON.stringify(body))
    assert.deepEqual(await res.json(), { error }, JSON.stringify(body))
  }
  assert.equal(existsSync(shelfJsonOf(store)), false)
  assert.equal(existsSync(join(shelfRootOf(store), 'media')), false)
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs')), false)

  const ok = await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['a'] },
  })).json()
  assert.equal(ok.items.length, 1)
  const mediaNamesBefore = await readdir(join(shelfRootOf(store), 'media'))
  const thumbNamesBefore = await readdir(join(shelfRootOf(store), 'thumbs'))

  const badBatch = await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['b', 'zzz'] },
  })
  assert.equal(badBatch.status, 404)
  assert.deepEqual(await badBatch.json(), { error: 'no_shot' })
  const stored = JSON.parse(await readFile(shelfJsonOf(store), 'utf8'))
  assert.equal(stored.items.length, 1)
  assert.equal(stored.items[0].id, ok.items[0].id)
  assert.deepEqual(await readdir(join(shelfRootOf(store), 'media')), mediaNamesBefore)
  assert.deepEqual(await readdir(join(shelfRootOf(store), 'thumbs')), thumbNamesBefore)
})

test('shelf: remove never deletes a media path outside shelf/', async (t) => {
  const { store, handlers } = await setup(t)
  await seedFilm(store, 'alpha', { title: '片甲' })
  const added = await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'alpha', version: 'v01', shots: ['a'] },
  })).json()
  const id = added.items[0].id
  const victim = join(store.filmsRoot, 'victim.mp4')
  await writeFile(victim, 'keep me')
  const stored = JSON.parse(await readFile(shelfJsonOf(store), 'utf8'))
  stored.items[0].media = '../victim.mp4'
  await writeFile(shelfJsonOf(store), JSON.stringify(stored, null, 2) + '\n')

  const res = await call(handlers, '/api/clapperboard.shelf.remove', { method: 'POST', body: { id } })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { removed: true })
  assert.equal(await readFile(victim, 'utf8'), 'keep me')
  assert.equal(existsSync(join(shelfRootOf(store), 'thumbs', `${id}.jpg`)), false)
})
