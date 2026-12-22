import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { publishDelivery } from '../host/publish.js'
import { takesCounts, takesList } from '../host/takes.js'
import { tempDir, minimalFilm, makeVideo } from './helpers.js'

function get(handlers, path, query) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const handler = handlers.find((item) => item.path === path && item.methods.includes('GET'))
  assert.ok(handler, `route GET ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`))
}

async function workdir(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  await store.createFilm(minimalFilm('demo'))
  let seq = 0
  async function deliver(label, rows, extra = {}) {
    const frames = rows.reduce((max, row) => Math.max(max, Number(row.end)), 0)
    const n = ++seq
    const video = makeVideo(join(work, `${label}-${n}.mp4`), { frames })
    const timeline = join(work, `${label}-${n}.json`)
    await writeFile(timeline, JSON.stringify({ fps: 24, frames, size: [64, 36], shots: rows }))
    const path = join(work, `delivery-${label}-${n}.json`)
    await writeFile(path, JSON.stringify({ film: 'demo', label, video, timeline, ...extra }))
    return publishDelivery(store, 'demo', path)
  }
  return { store, handlers, deliver }
}

const table = {
  s1: { kind: 'model', motion: 'model', note: '街口', caption: '镜 s1' },
  s2: { kind: 'model', motion: 'model', note: '车站', caption: '镜 s2' },
  s3: { kind: 'code', motion: 'info', note: '字卡', caption: '镜 s3' },
  s4: { kind: 'model', motion: 'model', note: '天桥', caption: '镜 s4' },
}

// An ordinary delivery timeline (no `from`): each shot is 12 frames; `changes` overrides fields of chosen shots.
function timelineOf(order, changes = {}) {
  let k = 0
  return order.map((id) => {
    const row = { id, start: k, end: k + 12, ...table[id], ...(changes[id] || {}) }
    k += 12
    return row
  })
}

test('takes-declared: a declared re-shot with the same length and fields is in diff and gives two takes', async (t) => {
  const { store, handlers, deliver } = await workdir(t)
  const v1 = await deliver('v1', timelineOf(['s1', 's2', 's3', 's4']))
  assert.equal(v1.error, undefined)
  // v2: s2 only slides to the front; s1 is re-shot (same length, kind, motion, note and caption) and declared.
  const v2 = await deliver('v2', timelineOf(['s2', 's1', 's3', 's4']), {
    base: 'v1',
    changed: [{ shots: ['s1'], say: '调暖' }],
  })
  assert.equal(v2.error, undefined)
  assert.deepEqual(v2.diff, ['s1'])
  const v2Version = (await store.readVersions('demo')).find((version) => version.label === 'v2')
  assert.deepEqual(v2Version.diff, ['s1'])

  const counts = await takesCounts(store, 'demo')
  assert.deepEqual(['s1', 's2', 's3', 's4'].map((id) => counts.get(id)), [2, 1, 1, 1])

  const takes = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 's1' })).json()
  assert.deepEqual(takes.map((take) => take.version), ['v2', 'v1'])
  assert.deepEqual(takes.map((take) => take.current), [true, false])
  assert.deepEqual(takes.map((take) => take.frames), [12, 12])
  const moved = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 's2' })).json()
  assert.deepEqual(moved.map((take) => take.version), ['v2'])
  const route = await (await get(handlers, '/api/clapperboard.shots', { film: 'demo', version: 'v2' })).json()
  assert.deepEqual(route.shots.map((shot) => [shot.id, shot.takes]), [['s2', 1], ['s1', 2], ['s3', 1], ['s4', 1]])
})

test('takes-declared: unknown or repeated declared ids are ignored or deduped; natural changes count once; undeclared shots stay one take', async (t) => {
  const { store, handlers, deliver } = await workdir(t)
  const v1 = await deliver('v1', timelineOf(['s1', 's2', 's3', 's4']))
  assert.equal(v1.error, undefined)
  // v2: s2 slides to the front undeclared; s1 is re-shot in place (declared twice, with an id not in this version);
  // s3 changes its note (already a change by content, declared again); s4 is untouched and undeclared.
  const v2 = await deliver('v2', timelineOf(['s2', 's1', 's3', 's4'], { s3: { note: '字卡 改' } }), {
    base: 'v1',
    changed: ['旧写法只写一句话', { shots: ['s1', 's1', 's9'], say: '调暖' }, { shots: ['s3', 's1'], say: '又调了' }],
  })
  assert.equal(v2.error, undefined)
  assert.deepEqual(v2.diff, ['s1', 's3'])
  const v2Version = (await store.readVersions('demo')).find((version) => version.label === 'v2')
  assert.deepEqual(v2Version.diff, ['s1', 's3'])

  const counts = await takesCounts(store, 'demo')
  assert.deepEqual(['s1', 's2', 's3', 's4'].map((id) => counts.get(id)), [2, 1, 2, 1])
  const takes = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 's1' })).json()
  assert.deepEqual(takes.map((take) => take.version), ['v2', 'v1'])
  const moved = await (await get(handlers, '/api/clapperboard.takes', { film: 'demo', shot: 's2' })).json()
  assert.deepEqual(moved.map((take) => take.version), ['v2'])
})

test('takes-declared: on a board splice the row that names its footage outranks a declaration', async (t) => {
  const { store, deliver } = await workdir(t)
  assert.equal((await deliver('v1', timelineOf(['s1', 's2', 's3', 's4']))).error, undefined)
  // v2 is a splice timeline over v1: every row is an uncut copy of its own v1 shot (s2 merely slides to the front),
  // the rows prove nothing was re-shot, so a director listing the moved s2 as changed grows no take.
  const starts = { s1: 0, s2: 12, s3: 24, s4: 36 }
  let k = 0
  const spliced = ['s2', 's1', 's3', 's4'].map((id) => {
    const row = { id, start: k, end: k + 12, from: 'v1', in: starts[id], out: starts[id] + 12, speed: 1, hold: 0, caption: table[id].caption }
    k += 12
    return row
  })
  const v2 = await deliver('v2', spliced, { base: 'v1', changed: [{ shots: ['s2'], say: '挪到最前' }] })
  assert.equal(v2.error, undefined)
  assert.deepEqual(v2.diff, [])
  const v2Version = (await store.readVersions('demo')).find((version) => version.label === 'v2')
  assert.equal(v2Version.diffBy, 'content')

  const counts = await takesCounts(store, 'demo')
  assert.deepEqual(['s1', 's2', 's3', 's4'].map((id) => counts.get(id)), [1, 1, 1, 1])
  const takes = await takesList(store, 'demo', 's2')
  assert.deepEqual(takes.takes.map((take) => take.version), ['v2'])
})
