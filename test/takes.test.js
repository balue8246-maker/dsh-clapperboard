import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { publishDelivery } from '../host/publish.js'
import { takesCounts, takesList } from '../host/takes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  return { store, handlers }
}

function get(handlers, path, query) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const handler = handlers.find((item) => item.path === path && item.methods.includes('GET'))
  assert.ok(handler, `route GET ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`))
}

test('takes: shots carry distinct take count via publish diff; GET takes lists takes newest first with current flag', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-01-02T00:00:00.000Z', base: 'v01', diff: ['b'] }),
    minimalVersion('v03', { at: '2026-01-03T00:00:00.000Z', base: 'v02', diff: [] }),
  ])
  const shots = minimalShots()
  await store.writeShots('demo', 'v01', shots)
  const v02Shots = minimalShots({ shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'shot a' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'shot b new' },
  ] })
  await store.writeShots('demo', 'v02', v02Shots)
  const v03Shots = minimalShots({ shots: [
    { id: 'a', start: 0, end: 10, kind: 'code', motion: 'info', note: 'shot a' },
    { id: 'b', start: 10, end: 24, kind: 'model', motion: 'model', note: 'shot b new' },
  ] })
  await store.writeShots('demo', 'v03', v03Shots)

  const route = await (await get(handlers, '/api/clapperboard.shots', { film: 'demo', version: 'v03' })).json()
  assert.equal(route.shots.find((shot) => shot.id === 'a').takes, 1)
  assert.equal(route.shots.find((shot) => shot.id === 'b').takes, 2)

  const takes = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 'b' })).json()
  assert.equal(takes.length, 2)
  assert.equal(takes[0].version, 'v03')
  assert.equal(takes[0].at, '2026-01-03T00:00:00.000Z')
  assert.equal(takes[0].start, 10)
  assert.equal(takes[0].frames, 14)
  assert.equal(takes[0].current, true)
  assert.equal(takes[1].version, 'v01')
  assert.equal(takes[1].start, 12)
  assert.equal(takes[1].frames, 12)
  assert.equal(takes[1].current, false)

  const aTakes = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 'a' })).json()
  assert.equal(aTakes.length, 1)
  assert.equal(aTakes[0].version, 'v03')
  assert.equal(aTakes[0].start, 0)
  assert.equal(aTakes[0].frames, 10)
  assert.equal(aTakes[0].current, true)
})

test('takes: versions without a comparison basis count as different takes', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-01-02T00:00:00.000Z', base: 'v01', diff: [] }),
    minimalVersion('v03', { at: '2026-01-03T00:00:00.000Z' }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  await store.writeShots('demo', 'v03', minimalShots())

  const route = await (await get(handlers, '/api/clapperboard.shots', { film: 'demo', version: 'v03' })).json()
  assert.equal(route.shots[0].takes, 2)
  const takes = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 'a' })).json()
  assert.deepEqual(takes.map((item) => item.version), ['v03', 'v02'])
  assert.deepEqual(takes.map((item) => item.current), [true, false])
})

test('takes: missing film or unknown shot rejected', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const noFilm = await get(handlers, '/api/clapperboard.takes', { film: 'nope', shot: 'a' })
  assert.equal(noFilm.status, 404)
  assert.deepEqual(await noFilm.json(), { error: 'no_film' })
  const noShot = await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 'zzz' })
  assert.equal(noShot.status, 404)
  assert.deepEqual(await noShot.json(), { error: 'no_shot' })
})

test('takes: a reorder that moves one shot and trims one (with a hold) changes only the trimmed shot; moved shots keep one take', async (t) => {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  await store.createFilm(minimalFilm('demo'))
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  async function deliver(label, order, lengths, extra = {}) {
    let k = 0
    const shots = order.map((id) => {
      const frames = lengths[id] ?? 12
      const row = { id, start: k, end: k + frames, kind: 'model', motion: 'model', caption: `镜 ${id}` }
      k += frames
      return row
    })
    const video = makeVideo(join(work, `${label}.mp4`), { frames: k })
    const timeline = join(work, `${label}.json`)
    await writeFile(timeline, JSON.stringify({ fps: 24, frames: k, size: [64, 36], shots }))
    const path = join(work, `delivery-${label}.json`)
    await writeFile(path, JSON.stringify({ film: 'demo', label, video, timeline, ...extra }))
    return publishDelivery(store, 'demo', path)
  }
  assert.equal((await deliver('v1', ['a', 'b', 'c', 'd', 'e', 'f'], {})).error, undefined)
  // f moves to second place; c is trimmed from 12 to 8 frames and gets a 2-frame hold (10 frames).
  const v2 = await deliver('v2', ['a', 'f', 'b', 'c', 'd', 'e'], { c: 10 }, { base: 'v1' })
  assert.equal(v2.error, undefined)
  assert.deepEqual(v2.diff, ['c'])

  const counts = await takesCounts(store, 'demo')
  for (const id of ['a', 'b', 'd', 'e', 'f']) assert.equal(counts.get(id), 1, `shot ${id}`)
  assert.equal(counts.get('c'), 2)
  const moved = await takesList(store, 'demo', 'f')
  assert.deepEqual(moved.takes.map((take) => take.version), ['v2'])
  const trimmed = await takesList(store, 'demo', 'c')
  assert.deepEqual(trimmed.takes.map((take) => [take.version, take.frames]), [['v2', 10], ['v1', 12]])
  const route = await (await get(handlers, '/api/clapperboard.shots', { film: 'demo', version: 'v2' })).json()
  assert.deepEqual(route.shots.map((shot) => [shot.id, shot.takes]), [['a', 1], ['f', 1], ['b', 1], ['c', 2], ['d', 1], ['e', 1]])

  // A version published before this fix stored a diff by position (every shot that slid). Without evidence that a
  // listed shot is the same footage, that diff is taken as listed: the slid shots keep their (possibly fake) second take.
  const versions = await store.readVersions('demo')
  assert.equal(versions[1].diffBy, 'content')
  versions[1].diff = ['f', 'b', 'c', 'd', 'e']
  delete versions[1].diffBy
  await store.writeVersions('demo', versions)
  const legacy = await takesCounts(store, 'demo')
  assert.equal(legacy.get('a'), 1)
  for (const id of ['b', 'c', 'd', 'e', 'f']) assert.equal(legacy.get(id), 2, `legacy shot ${id}`)
})

test('RV3-3 takes: an old diff that listed a shot keeps both takes even when the tables look alike (blue v1, red v2 re-shot, same length, moved)', async (t) => {
  const { store, handlers } = await setup(t)
  await store.createFilm(minimalFilm('demo'))
  // v2 was published before diffBy existed; its diff (by position then) listed a and b.
  await store.writeVersions('demo', [
    minimalVersion('v1', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v2', { at: '2026-01-02T00:00:00.000Z', base: 'v1', diff: ['b', 'a'] }),
  ])
  await store.writeShots('demo', 'v1', minimalShots({ shots: [
    { id: 'a', start: 0, end: 12, kind: 'model', motion: 'model', note: '街口', caption: '' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: '车站', caption: '' },
  ] }))
  // The director re-shot a (blue → red): same length, same fields, now second.
  await store.writeShots('demo', 'v2', minimalShots({ shots: [
    { id: 'b', start: 0, end: 12, kind: 'model', motion: 'model', note: '车站', caption: '' },
    { id: 'a', start: 12, end: 24, kind: 'model', motion: 'model', note: '街口', caption: '' },
  ] }))
  const counts = await takesCounts(store, 'demo')
  assert.equal(counts.get('a'), 2)
  const listed = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 'a' })).json()
  assert.deepEqual(listed.map((take) => take.version), ['v2', 'v1'])
})

test('takes: a splice timeline (no kind/motion/note, as splice.py writes it) over a produced base still changes only the trimmed shot', async (t) => {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo'))
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  async function deliver(label, rows, extra = {}) {
    const frames = rows.reduce((sum, row) => sum + row.end - row.start, 0)
    const video = makeVideo(join(work, `${label}.mp4`), { frames })
    const timeline = join(work, `${label}.json`)
    await writeFile(timeline, JSON.stringify({ fps: 24, frames, size: [64, 36], shots: rows }))
    const path = join(work, `delivery-${label}.json`)
    await writeFile(path, JSON.stringify({ film: 'demo', label, video, timeline, ...extra }))
    return publishDelivery(store, 'demo', path)
  }
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  // The produced base knows kind, motion, note and caption for every shot.
  const produced = ids.map((id, i) => ({ id, start: i * 12, end: i * 12 + 12, kind: 'model', motion: 'model', note: `说明 ${id}`, caption: `镜 ${id}` }))
  assert.equal((await deliver('v1', produced)).error, undefined)
  // splice.py's timeline: id/start/end/frames/from/src/in/out/speed/hold and caption only.
  const order = [['a', 12], ['f', 12], ['b', 12], ['c', 10], ['d', 12], ['e', 12]]
  let k = 0
  const spliced = order.map(([id, frames]) => {
    const source = ids.indexOf(id) * 12
    const row = { id, start: k, end: k + frames, frames, from: 'v1', src: '/v1.mp4', in: source, out: source + Math.min(frames, 8 + (frames === 12 ? 4 : 0)), speed: 1, hold: frames === 12 ? 0 : 2, caption: `镜 ${id}` }
    k += frames
    return row
  })
  const v2 = await deliver('v2', spliced, { base: 'v1' })
  assert.equal(v2.error, undefined)
  assert.deepEqual(v2.diff, ['c'])
  const counts = await takesCounts(store, 'demo')
  assert.deepEqual(ids.map((id) => counts.get(id)), [1, 1, 2, 1, 1, 1])

  // v3 is cut on the board over v2 and picks v1's own take of c back (uncut): c differs from v2,
  // but it is v1's take again, not a third one.
  let at = 0
  const back = ids.map((id) => {
    const fromV1 = id === 'c'
    const two = spliced.find((row) => row.id === id)
    const row = fromV1
      ? { id, start: at, end: at + 12, frames: 12, from: 'v1', src: '/v1.mp4', in: 24, out: 36, speed: 1, hold: 0, caption: `镜 ${id}` }
      : { id, start: at, end: at + two.frames, frames: two.frames, from: 'v2', src: '/v2.mp4', in: two.start, out: two.end, speed: 1, hold: 0, caption: `镜 ${id}` }
    at = row.end
    return row
  })
  const v3 = await deliver('v3', back, { base: 'v2' })
  assert.equal(v3.error, undefined)
  assert.deepEqual(v3.diff, ['c'])
  const v3Version = (await store.readVersions('demo')).find((version) => version.label === 'v3')
  assert.deepEqual(v3Version.takeFrom, { c: 'v1' })
  const after = await takesCounts(store, 'demo')
  assert.deepEqual(ids.map((id) => after.get(id)), [1, 1, 2, 1, 1, 1])
})
