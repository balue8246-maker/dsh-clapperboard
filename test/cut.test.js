import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { readCut, writeCut } from '../host/cut.js'
import { publishDelivery } from '../host/publish.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((path) => existsSync(path)) || 'ffmpeg'

function makeSizedVideo(path, { width = 64, height = 36, frames = 24, fps = 24, color = 'green' } = {}) {
  mkdirSync(dirname(path), { recursive: true })
  execFileSync(FFMPEG, [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${width}x${height}:r=${fps}`,
    '-frames:v', String(frames), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', path,
  ])
  return path
}

function fakeController() {
  return {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    bySession: {},
    errors: new Set(),
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events(request) {
      const sid = request.address.sessionId
      if (this.errors.has(sid)) throw new Error('unreadable')
      const all = this.bySession[sid] || []
      let list = all
      if (request.throughSeq !== undefined) list = list.filter((event) => event.seq <= request.throughSeq)
      if (request.beforeSeq !== undefined) list = list.filter((event) => event.seq < request.beforeSeq)
      return { records: list.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
    },
  }
}

function userEvent(seq, text) {
  return {
    type: 'user/message', seq, time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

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

async function setup(t, controller = fakeController()) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => controller })
  return { dir, store, handlers, controller }
}

async function seedDemo(store) {
  await store.createFilm(minimalFilm('demo', { title: 'Demo', dir: join(store.filmsRoot, 'demo'), session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01'), minimalVersion('v02')])
  await store.writeShots('demo', 'v01', minimalShots({ shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'a', caption: '开场' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'b' },
  ] }))
  await store.writeShots('demo', 'v02', minimalShots({ shots: [
    { id: 'a', start: 0, end: 8, kind: 'code', motion: 'info', note: 'a', caption: '开场' },
    { id: 'b', start: 8, end: 24, kind: 'model', motion: 'model', note: 'b' },
  ] }))
}

async function seedOther(store, id, { title = '别片', version = 'v01', fps = 24, size = [64, 36], color = 'green', shots } = {}) {
  await store.createFilm(minimalFilm(id, { title }))
  await store.writeVersions(id, [minimalVersion(version, { video: `media/${version}.mp4`, fps, frames: 24, size })])
  await store.writeShots(id, version, minimalShots({
    fps,
    frames: 24,
    size,
    shots: shots || [
      { id: 'x', start: 4, end: 10, kind: 'code', motion: 'info', note: 'x', caption: '别片的镜' },
      { id: 'y', start: 10, end: 18, kind: 'model', motion: 'model', note: 'y' },
    ],
  }))
  makeSizedVideo(store.mediaPath(id, version), { width: size[0], height: size[1], frames: 24, fps, color })
}

test('cut: reject sending the kept order A after editing to B, including stale ids', async t => {
  const {store,handlers}=await setup(t)
  await seedDemo(store)
  const post=async (name,body)=>call(handlers,'/api/clapperboard.'+name,{method:'POST',body:{film:'demo',...body}})
  const clips=['a','b'].map(shot=>({shot,version:'v01',in:0,out:12}))
  const a=await (await post('cut',{base:'v01',clips})).json()
  const check=(id,order)=>post('composer.check',{kind:'cut',id,version:'v01',sig:JSON.stringify(order)})
  const b=clips.toReversed()
  assert.equal((await check(a.id,b)).status,409)
  assert.equal((await check(a.id,clips)).status,200)
  const next=await (await post('cut',{base:'v01',clips:b})).json()
  assert.equal((await check(a.id,clips)).status,409)
  assert.equal((await check(next.id,b)).status,200)
})

test('cut: POST validates clips, generates complete edl.json, GET returns current draft, clear empties it', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [
        { shot: 'b', version: 'v01', in: 2, out: 10, hold: 3 },
        { shot: 'a', version: 'v02' },
      ],
    },
  })).json()
  assert.deepEqual(Object.keys(created).sort(), ['edlPath', 'frames', 'id', 'seconds'])
  assert.match(created.id, /^c[a-z0-9]+$/)
  assert.equal(created.frames, 8 + 3 + 8)
  assert.equal(created.seconds, Math.round(((19) / 24) * 1000) / 1000)
  assert.ok(created.edlPath.startsWith(store.filmDir('demo')))

  const edl = JSON.parse(await readFile(created.edlPath, 'utf8'))
  assert.equal(edl.fps, 24)
  assert.deepEqual(edl.size, [64, 36])
  // Nothing the board holds says whether this film's sound belongs to its shots, so the sheet keeps each shot's
  // sound with its shot (review r12 P1-6: laying the base sound through put one shot's line under another's picture).
  assert.deepEqual(edl.audio, { music: null, keep_clip_audio: true })
  assert.equal(edl.base.version, 'v02')
  assert.equal(edl.base.video, store.mediaPath('demo', 'v02'))
  assert.equal(edl.base.timeline, store.shotsPath('demo', 'v02'))
  assert.ok(edl.base.video.startsWith('/'))
  assert.ok(edl.base.timeline.startsWith('/'))
  assert.deepEqual(edl.color_match, { on: true })
  assert.equal(edl.clips.length, 2)
  assert.deepEqual(edl.clips[0], {
    id: 'b', src: store.mediaPath('demo', 'v01'), in: 14, out: 22, from: 'v01', hold: 3,
  })
  assert.deepEqual(edl.clips[1], {
    id: 'a', src: store.mediaPath('demo', 'v02'), in: 0, out: 8, from: 'v02', caption: '开场',
  })

  const current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.id, created.id)
  assert.equal(current.state, 'draft')
  assert.equal(current.base, 'v02')
  assert.equal(current.edlPath, created.edlPath)
  assert.deepEqual(current.clips, [
    { shot: 'b', version: 'v01', in: 2, out: 10, hold: 3, frames: 11 },
    { shot: 'a', version: 'v02', in: 0, out: 8, hold: 0, frames: 8 },
  ])

  // Posting again replaces the draft with a new id.
  const second = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST', body: { film: 'demo', base: 'v01', clips: [{ shot: 'a', version: 'v01' }] },
  })).json()
  assert.notEqual(second.id, created.id)
  assert.equal((await readFile(created.edlPath, 'utf8')).length > 0, true)
  const current2 = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current2.id, second.id)
  assert.equal(current2.frames, 12)

  const cleared = await (await call(handlers, '/api/clapperboard.cut.clear', { method: 'POST', body: { film: 'demo' } })).json()
  assert.deepEqual(cleared, { cleared: true })
  const missing = await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })
  assert.equal(missing.status, 200)
  assert.equal(await missing.json(), null)
})

test('cut: out-of-range, unknown shot/version, empty clips and bad film are rejected without touching the draft', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  const cases = [
    [{ film: 'nope', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] }, 404, 'no_film'],
    [{ film: 'demo', base: 'v99', clips: [{ shot: 'a', version: 'v02' }] }, 404, 'no_version'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v99' }] }, 404, 'no_version'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'zzz', version: 'v02' }] }, 404, 'no_shot'],
    [{ film: 'demo', base: 'v02', clips: [] }, 400, 'bad_clips'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v01', out: 13 }] }, 400, 'bad_frame'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v01', in: -1 }] }, 400, 'bad_frame'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v01', in: 4, out: 4 }] }, 400, 'bad_frame'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v01', hold: -1 }] }, 400, 'bad_frame'],
    [{ film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v01', hold: 1.5 }] }, 400, 'bad_frame'],
  ]
  for (const [body, status, error] of cases) {
    const response = await call(handlers, '/api/clapperboard.cut', { method: 'POST', body })
    assert.equal(response.status, status, JSON.stringify(body))
    assert.deepEqual(await response.json(), { error })
  }
  const current = await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })
  assert.equal(await current.json(), null)
})

test('cut: sent marker reconciles, notes list shows sent cut, delivery cut ref marks it done', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST', body: { film: 'demo', base: 'v02', clips: [{ shot: 'b', version: 'v01' }, { shot: 'a', version: 'v02' }] },
  })).json()

  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const before = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(!before.text.includes(created.edlPath))

  controller.bySession.s1 = [userEvent(4, `调整一下顺序\nclapperboard-cut:${created.id}`)]
  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.id, 'demo')
  let cut = await readCut(store, 'demo')
  assert.equal(cut.state, 'sent')
  assert.equal(cut.sentSeq, 4)

  const listed = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes(created.id))
  assert.ok(listed.text.includes(created.edlPath))
  assert.ok(listed.text.includes('skill/scripts/splice.py'))
  assert.ok(listed.text.includes('按它合成后交片'))
  assert.ok(!listed.text.includes('来自别的片'))

  // Publish a new version carrying the cut id: success marks the cut done.
  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const deliveryPath = join(work, 'delivery.json')
  await writeFile(deliveryPath, JSON.stringify({
    film: 'demo', label: 'v03', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: created.id,
    say: '照单合成', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published = await publishDelivery(store, 'demo', deliveryPath)
  assert.equal(published.error, undefined)
  assert.equal(published.ok, true)
  cut = await readCut(store, 'demo')
  assert.equal(cut.state, 'done')
  assert.equal(cut.doneVersion, 'v03')
  const after = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(!after.text.includes(created.edlPath))

  // An unknown cut reference is rejected before publishing anything.
  const badPath = join(work, 'delivery-bad-cut.json')
  await writeFile(badPath, JSON.stringify({
    film: 'demo', label: 'v04', base: 'v02', video, timeline: store.shotsPath('demo', 'v02'),
    cut: 'cut:nope', say: 'x', changed: [], open: [], decide: [], gates: [], answers: [],
  }))
  const bad = await publishDelivery(store, 'demo', badPath)
  assert.equal(bad.error, 'no_cut')
  assert.ok(!(await store.readVersions('demo')).some((version) => version.label === 'v04'))
})

test('cut: EDL without shelf clips is byte-for-byte unchanged', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [
        { shot: 'b', version: 'v01', in: 2, out: 10, hold: 3 },
        { shot: 'a', version: 'v02' },
      ],
    },
  })).json()
  const expected = {
    fps: 24,
    size: [64, 36],
    audio: { music: null, keep_clip_audio: true },
    base: {
      version: 'v02',
      video: store.mediaPath('demo', 'v02'),
      timeline: store.shotsPath('demo', 'v02'),
    },
    color_match: { on: true },
    clips: [
      { id: 'b', src: store.mediaPath('demo', 'v01'), in: 14, out: 22, from: 'v01', hold: 3 },
      { id: 'a', src: store.mediaPath('demo', 'v02'), in: 0, out: 8, from: 'v02', caption: '开场' },
    ],
  }
  assert.equal(await readFile(created.edlPath, 'utf8'), JSON.stringify(expected, null, 2) + '\n')
})

test('cut: interface shots stay marked in the splice sheet, whichever version they come from', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  for (const [version, id] of [['v01', 'b'], ['v02', 'a']]) {
    const doc = await store.readShots('demo', version)
    doc.kind = 'ui'
    doc.shots.find((shot) => shot.id === id).ui = true
    await store.writeShots('demo', version, doc)
  }
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST', body: { film: 'demo', base: 'v02', clips: ['v01 b', 'v02 a', 'v02 b'].map((x) => ({ version: x.slice(0, 3), shot: x.slice(4) })) },
  })).json()
  const { clips } = JSON.parse(await readFile(created.edlPath, 'utf8'))
  assert.deepEqual(clips.map((clip) => clip.ui), [true, true, undefined])
})

test('cut: shelf clips produce EDL from shelf media, absolute frames, caption and unique ids; GET cut adds frames', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  await seedOther(store, 'other', { title: '别片' })
  const added = await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'other', version: 'v01', shots: ['x', 'y'] },
  })).json()
  const [itemX, itemY] = added.items
  const shelfDoc = JSON.parse(await readFile(join(store.filmsRoot, 'shelf', 'shelf.json'), 'utf8'))
  const recX = shelfDoc.items.find((item) => item.id === itemX.id)
  const recY = shelfDoc.items.find((item) => item.id === itemY.id)
  assert.equal(recX.start, 4)
  assert.equal(recX.frames, 6)
  assert.equal(recX.caption, '别片的镜')
  assert.equal(recY.caption, null)

  // The shelf item must keep working after the source film directory is gone.
  await rm(store.filmDir('other'), { recursive: true, force: true })
  assert.equal(existsSync(store.filmDir('other')), false)

  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [
        { shot: 'a', version: 'v02' },
        { shelf: itemX.id, in: 1, out: 5, hold: 2 },
        { shelf: itemY.id },
      ],
    },
  })).json()
  assert.equal(created.error, undefined)
  assert.equal(created.frames, 8 + (4 + 2) + 8)
  const edl = JSON.parse(await readFile(created.edlPath, 'utf8'))
  assert.deepEqual(edl.clips[0], {
    id: 'a', src: store.mediaPath('demo', 'v02'), in: 0, out: 8, from: 'v02', caption: '开场',
  })
  assert.deepEqual(edl.clips[1], {
    id: `shelf-${itemX.id}`,
    src: join(store.filmsRoot, 'shelf', recX.media),
    in: 4 + 1,
    out: 4 + 5,
    from: 'shelf:other/v01',
    hold: 2,
    caption: '别片的镜',
  })
  assert.deepEqual(edl.clips[2], {
    id: `shelf-${itemY.id}`,
    src: join(store.filmsRoot, 'shelf', recY.media),
    in: 10,
    out: 18,
    from: 'shelf:other/v01',
  })
  assert.equal(existsSync(edl.clips[1].src), true)
  assert.equal(Object.prototype.hasOwnProperty.call(edl.clips[1], 'fit'), false)

  const current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.deepEqual(current.clips, [
    { shot: 'a', version: 'v02', in: 0, out: 8, hold: 0, frames: 8 },
    { shelf: itemX.id, in: 1, out: 5, hold: 2, frames: 6 },
    { shelf: itemY.id, in: 0, out: 8, hold: 0, frames: 8 },
  ])

  const twice = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [{ shelf: itemX.id }, { shelf: itemX.id, in: 2, out: 4 }],
    },
  })).json()
  const edl2 = JSON.parse(await readFile(twice.edlPath, 'utf8'))
  assert.equal(edl2.clips.length, 2)
  assert.equal(edl2.clips[0].id, `shelf-${itemX.id}`)
  assert.equal(edl2.clips[1].id, `shelf-${itemX.id}-2`)
  assert.notEqual(edl2.clips[0].id, edl2.clips[1].id)
  assert.equal(twice.frames, 6 + 2)
})

test('cut: shelf clip with fps different from base is rejected 400 shelf_fps without replacing the current draft', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  await seedOther(store, 'fast', { title: '快片', fps: 30, color: 'blue' })
  const item = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'fast', version: 'v01', shots: ['x'] },
  })).json()).items[0]
  assert.equal(item.fps, 30)

  const first = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] },
  })).json()
  const rejected = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shelf: item.id }] },
  })
  assert.equal(rejected.status, 400)
  assert.deepEqual(await rejected.json(), { error: 'shelf_fps' })
  const current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.id, first.id)
})

test('cut: shelf clip with a different size gets explicit fit cover in the EDL; same-size clips have no fit field', async (t) => {
  const { store, handlers } = await setup(t)
  await seedDemo(store)
  await seedOther(store, 'wide', { title: '宽片', size: [128, 36], color: 'green' })
  const wideItem = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'wide', version: 'v01', shots: ['x'] },
  })).json()).items[0]
  assert.deepEqual(wideItem.size, [128, 36])
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [{ shot: 'a', version: 'v02' }, { shelf: wideItem.id, in: 0, out: 3 }],
    },
  })).json()
  const edl = JSON.parse(await readFile(created.edlPath, 'utf8'))
  assert.equal(edl.clips[1].fit, 'cover')
  assert.equal(edl.clips[1].id, `shelf-${wideItem.id}`)
  assert.equal(created.frames, 8 + 3)
  const current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.clips[1].frames, 3)

  await seedOther(store, 'same', { title: '同尺寸', size: [64, 36], color: 'yellow' })
  const sameItem = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'same', version: 'v01', shots: ['x'] },
  })).json()).items[0]
  const created2 = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shelf: sameItem.id }] },
  })).json()
  const edl2 = JSON.parse(await readFile(created2.edlPath, 'utf8'))
  assert.equal(Object.prototype.hasOwnProperty.call(edl2.clips[0], 'fit'), false)
})

test('cut: shelf item used by a draft or sent cut cannot be removed (409 in_use); done releases it; notes list names shelf segments', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  await seedOther(store, 'other', { title: '别片' })
  const items = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'other', version: 'v01', shots: ['x', 'y'] },
  })).json()).items
  const [firstId, secondId] = items.map((item) => item.id)

  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [{ shot: 'a', version: 'v02' }, { shelf: firstId }, { shelf: secondId }],
    },
  })).json()

  const blockedDraft = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: firstId },
  })
  assert.equal(blockedDraft.status, 409)
  assert.deepEqual(await blockedDraft.json(), { error: 'in_use', film: 'demo' })
  assert.ok((await (await call(handlers, '/api/clapperboard.shelf')).json()).some((item) => item.id === firstId))

  controller.bySession.s1 = [userEvent(4, `调整一下顺序\nclapperboard-cut:${created.id}`)]
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  let cut = await readCut(store, 'demo')
  assert.equal(cut.state, 'sent')
  const blockedSent = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: firstId },
  })
  assert.equal(blockedSent.status, 409)
  assert.deepEqual(await blockedSent.json(), { error: 'in_use', film: 'demo' })

  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const listed = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes(created.edlPath))
  assert.ok(listed.text.includes('其中 2 段来自别的片，已写在拼接单里，照单合成即可'))

  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const deliveryPath = join(work, 'delivery.json')
  await writeFile(deliveryPath, JSON.stringify({
    film: 'demo', label: 'v03', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: created.id,
    say: '照单合成', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published = await publishDelivery(store, 'demo', deliveryPath)
  assert.equal(published.error, undefined)
  assert.equal(published.ok, true)
  cut = await readCut(store, 'demo')
  assert.equal(cut.state, 'done')
  assert.equal(cut.doneVersion, 'v03')

  const removed = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: firstId },
  })
  assert.equal(removed.status, 200)
  assert.deepEqual(await removed.json(), { removed: true })
  const removed2 = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: secondId },
  })
  assert.equal(removed2.status, 200)
})

test('cut: once sent, another POST cut or cut.clear returns 409 already_sent; notes list keeps it and shelf stays protected', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  await seedOther(store, 'other', { title: '别片' })
  const items = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'other', version: 'v01', shots: ['x'] },
  })).json()).items
  const shelfId = items[0].id

  const first = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [{ shot: 'b', version: 'v01' }, { shelf: shelfId }],
    },
  })).json()
  assert.equal(first.error, undefined)

  // A bound session that cannot be read refuses the write first (same pattern as withdrawal routes).
  controller.errors.add('s1')
  const unreadableSave = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] },
  })
  assert.equal(unreadableSave.status, 503)
  assert.deepEqual(await unreadableSave.json(), { code: 'try_again' })
  const unreadableClear = await call(handlers, '/api/clapperboard.cut.clear', {
    method: 'POST', body: { film: 'demo' },
  })
  assert.equal(unreadableClear.status, 503)
  assert.deepEqual(await unreadableClear.json(), { code: 'try_again' })
  controller.errors.delete('s1')
  assert.equal((await readCut(store, 'demo')).id, first.id)

  // Send marker exists in the session but has not been reconciled yet: the next write reconciles first.
  controller.bySession.s1 = [userEvent(4, `调整一下顺序\nclapperboard-cut:${first.id}`)]
  const sameBase = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] },
  })
  assert.equal(sameBase.status, 409)
  assert.deepEqual(await sameBase.json(), { code: 'already_sent' })
  const otherBase = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v01', clips: [{ shot: 'a', version: 'v01' }] },
  })
  assert.equal(otherBase.status, 409)
  assert.deepEqual(await otherBase.json(), { code: 'already_sent' })
  const clearedSent = await call(handlers, '/api/clapperboard.cut.clear', {
    method: 'POST', body: { film: 'demo' },
  })
  assert.equal(clearedSent.status, 409)
  assert.deepEqual(await clearedSent.json(), { code: 'already_sent' })

  const current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.id, first.id)
  assert.equal(current.state, 'sent')
  assert.ok(existsSync(current.edlPath))

  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const listed = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes(`拼接单 ${first.id}`))
  assert.ok(listed.text.includes(first.edlPath))

  const blocked = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: shelfId },
  })
  assert.equal(blocked.status, 409)
  assert.deepEqual(await blocked.json(), { error: 'in_use', film: 'demo' })

  // The director's delivery closes this cut; afterwards a new cut draft can replace it and be cleared.
  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const deliveryPath = join(work, 'delivery.json')
  await writeFile(deliveryPath, JSON.stringify({
    film: 'demo', label: 'v03', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: null, cutId: first.id,
    say: '照单合成', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published = await publishDelivery(store, 'demo', deliveryPath)
  assert.equal(published.error, undefined)
  assert.equal(published.ok, true)
  const done = await readCut(store, 'demo')
  assert.equal(done.id, first.id)
  assert.equal(done.state, 'done')
  assert.equal(done.doneVersion, 'v03')
  const listedAfter = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(!listedAfter.text.includes(first.edlPath))

  const replacement = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] },
  })
  assert.equal(replacement.status, 200)
  const replacementBody = await replacement.json()
  assert.notEqual(replacementBody.id, first.id)
  const cleared = await call(handlers, '/api/clapperboard.cut.clear', {
    method: 'POST', body: { film: 'demo' },
  })
  assert.equal(cleared.status, 200)
  assert.deepEqual(await cleared.json(), { cleared: true })
})

test('cut: delivery carrying cutId closes the cut, still reads cut table texts, and accepts bare and prefixed ids', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })

  const cutTable = join(work, 'cut.json')
  await writeFile(cutTable, JSON.stringify({
    shots: [{
      id: 'a',
      note: '剪辑表说明',
      texts: [{ text: '原文一行', box: [0.1, 0.1, 0.4, 0.2] }],
    }],
  }))

  const first = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'a', version: 'v02' }] },
  })).json()
  controller.bySession.s1 = [userEvent(4, `照这个拼\nclapperboard-cut:${first.id}`)]
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal((await readCut(store, 'demo')).state, 'sent')

  // This is the delivery shape deliver.py writes: cut table path in `cut`, splice cut id in `cutId`.
  const barePath = join(work, 'delivery-bare.json')
  await writeFile(barePath, JSON.stringify({
    film: 'demo', label: 'v03', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: cutTable, cutId: first.id,
    say: '照单合成', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published = await publishDelivery(store, 'demo', barePath)
  assert.equal(published.error, undefined)
  assert.equal(published.ok, true)
  assert.equal((await readCut(store, 'demo')).state, 'done')
  assert.equal((await readCut(store, 'demo')).doneVersion, 'v03')
  const shots = await store.readShots('demo', 'v03')
  assert.equal(shots.shots.find((shot) => shot.id === 'a').note, '剪辑表说明')
  assert.deepEqual(shots.shots.find((shot) => shot.id === 'a').texts, [
    { id: 't1', text: '原文一行', box: [0.1, 0.1, 0.4, 0.2], in: 0, out: 8 },
  ])
  const listedAfter = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(!listedAfter.text.includes(first.edlPath))

  // A second round with the prefixed id in `cut` is recognized too.
  const second = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v02', clips: [{ shot: 'b', version: 'v02' }] },
  })).json()
  controller.bySession.s1 = [userEvent(5, `再拼一版\nclapperboard-cut:${second.id}`)]
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  const prefixedPath = join(work, 'delivery-prefixed.json')
  await writeFile(prefixedPath, JSON.stringify({
    film: 'demo', label: 'v04', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: `clapperboard-cut:${second.id}`,
    say: '带前缀', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published2 = await publishDelivery(store, 'demo', prefixedPath)
  assert.equal(published2.error, undefined)
  assert.equal(published2.ok, true)
  const done2 = await readCut(store, 'demo')
  assert.equal(done2.id, second.id)
  assert.equal(done2.state, 'done')
  assert.equal(done2.doneVersion, 'v04')
})

test('cut: a sent cut gives way only to a newer base; old cut is done/replaced and frees its shelf; GET cut reports blocking', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  await seedOther(store, 'other', { title: '别片' })
  const items = (await (await call(handlers, '/api/clapperboard.shelf.add', {
    method: 'POST',
    body: { film: 'other', version: 'v01', shots: ['x'] },
  })).json()).items
  const shelfId = items[0].id
  const first = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: {
      film: 'demo', base: 'v02',
      clips: [{ shot: 'b', version: 'v01' }, { shelf: shelfId }],
    },
  })).json()
  assert.equal(first.error, undefined)

  // The message went out: the cut is sent and blocks while v02 is still the latest version.
  controller.bySession.s1 = [userEvent(4, `clapperboard-cut:${first.id}`)]
  let current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.state, 'sent')
  assert.equal(current.blocking, true)
  const blockedShelf = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: shelfId },
  })
  assert.equal(blockedShelf.status, 409)
  assert.deepEqual(await blockedShelf.json(), { error: 'in_use', film: 'demo' })

  // Director delivers v03 without the cut id: the sent cut is NOT closed automatically, but no longer blocks.
  const work = join(dir, 'work')
  const video = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const deliveryPath = join(work, 'delivery-v03.json')
  await writeFile(deliveryPath, JSON.stringify({
    film: 'demo', label: 'v03', base: 'v02', kind: null,
    video, timeline: store.shotsPath('demo', 'v02'), cut: null,
    say: '新版', changed: [], open: [], decide: [], gates: [], answers: [],
    produced_by: 'test',
  }))
  const published = await publishDelivery(store, 'demo', deliveryPath)
  assert.equal(published.ok, true)
  let cut = await readCut(store, 'demo')
  assert.equal(cut.id, first.id)
  assert.equal(cut.state, 'sent')
  current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.state, 'sent')
  assert.equal(current.blocking, false)
  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const listedBefore = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(listedBefore.text.includes(`拼接单 ${first.id}`), listedBefore.text)

  // Same base and earlier base still return 409 already_sent; cut.clear still refuses.
  for (const base of ['v02', 'v01']) {
    const rejected = await call(handlers, '/api/clapperboard.cut', {
      method: 'POST',
      body: { film: 'demo', base, clips: [{ shot: 'a', version: base }] },
    })
    assert.equal(rejected.status, 409, base)
    assert.deepEqual(await rejected.json(), { code: 'already_sent' })
  }
  const clearedSent = await call(handlers, '/api/clapperboard.cut.clear', {
    method: 'POST', body: { film: 'demo' },
  })
  assert.equal(clearedSent.status, 409)
  assert.deepEqual(await clearedSent.json(), { code: 'already_sent' })

  // A bad request on the newer base does not replace or close the sent cut.
  const badNew = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v03', clips: [] },
  })
  assert.equal(badNew.status, 400)
  assert.deepEqual(await badNew.json(), { error: 'bad_clips' })
  cut = await readCut(store, 'demo')
  assert.equal(cut.id, first.id)
  assert.equal(cut.state, 'sent')

  // He re-arranges on the newer v03 and presses keep: allowed; old cut is marked done/replaced, new one is draft.
  const secondRes = await call(handlers, '/api/clapperboard.cut', {
    method: 'POST',
    body: { film: 'demo', base: 'v03', clips: [{ shot: 'a', version: 'v03' }] },
  })
  assert.equal(secondRes.status, 200)
  const second = await secondRes.json()
  assert.notEqual(second.id, first.id)
  cut = await readCut(store, 'demo')
  assert.equal(cut.id, second.id)
  assert.equal(cut.state, 'draft')
  const closed = JSON.parse(await readFile(join(store.filmDir('demo'), 'cuts', `${first.id}.done.json`), 'utf8'))
  assert.equal(closed.id, first.id)
  assert.equal(closed.state, 'done')
  assert.equal(closed.closedBy, 'replaced')
  assert.equal(closed.replacedBy, second.id)
  assert.equal(existsSync(first.edlPath), true)

  const listed = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(!listed.text.includes(`拼接单 ${first.id}`), listed.text)
  assert.ok(!listed.text.includes(first.edlPath), listed.text)

  current = await (await call(handlers, '/api/clapperboard.cut', { query: { film: 'demo' } })).json()
  assert.equal(current.id, second.id)
  assert.equal(current.state, 'draft')
  assert.equal(current.blocking, false)

  // The replaced (done) cut no longer occupies the shelf slot; the new draft does not mention it.
  const removed = await call(handlers, '/api/clapperboard.shelf.remove', {
    method: 'POST', body: { id: shelfId },
  })
  assert.equal(removed.status, 200)
  assert.deepEqual(await removed.json(), { removed: true })
})

// Opt in on a render machine: runs the actual uv scripts, including a broken check in each shell.
if (process.env.CB_REAL_SPLICE === '1') test('real splice from V02 and failed check', async (t) => {
  const { dir, store, controller, handlers } = await setup(t)
  const folder = join(dir, "导演's 片子")
  await store.createFilm(minimalFilm('demo', { dir: folder, session: { id: 's1', title: '导演' } }))
  const video = makeSizedVideo(join(dir, 'source.mp4'), { width: 320, height: 180 })
  const timeline = join(dir, 'timeline.json')
  const original = join(dir, 'original.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, size: [320, 180], frames: 24,
    shots: [{ id: 'a', start: 0, end: 12 }, { id: 'b', start: 12, end: 24 }] }))
  await writeFile(original, JSON.stringify({ label: 'V02', video, timeline }))
  assert.equal((await publishDelivery(store, 'demo', original)).ok, true)
  const snapshot = () => Promise.all([readFile(store.mediaPath('demo', 'V02')), readFile(join(store.filmDir('demo'), 'shots/V02.json'))])
  const before = await snapshot()
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST', body: { film: 'demo', base: 'V02', clips: ['b', 'a'].map((shot) => ({ shot, version: 'V02' })) },
  })).json()
  controller.bySession.s1 = [userEvent(4, `调整一下顺序\nclapperboard-cut:${created.id}`)]
  const tools = createTools({ store, getController: () => controller })
  const execute = (name, args) => tools.find((tool) => tool.name === `clapperboard_${name}`).execute({ film: 'demo', ...args }, { agent: { id: 's1' } })
  const { text } = await execute('notes', { action: 'list' })
  assert.match(text, /--label V03 /)
  // How the sound is laid comes before any command, and the two ways are two lines: nothing is chained into one.
  const [, how, preview, splice, score, check, deliver] = text.match(/\n  (先定声音怎么铺.*)\n  预演：(.*)\n  合成：(.*)\n  合成（配乐连续）：(.*)\n  检查：(.*)\n  交片：(.*)/)
  for (const word of ['同期声', '对白', '旁白', '拿不准', '只有一条配乐']) assert.ok(how.includes(word), word)
  assert.ok(preview.endsWith(' --dry-run') && !preview.includes('&&') && !splice.includes('&&') && !splice.includes('--score-continuous'))
  assert.equal(score, `${splice} --score-continuous`)
  const delivery = join(folder, 'out/delivery_V03.json')
  for (const shell of ['/bin/zsh', '/bin/bash', '/bin/sh']) {
    const run = (command, status = 0) => {
      const result = spawnSync(shell, ['-c', command], { encoding: 'utf8', timeout: 90000 })
      assert.equal(result.status, status, result.stdout + result.stderr)
      return result.stdout + result.stderr
    }
    assert.match(run(preview), /保留镜头原声/)
    run(splice)
    assert.match(run(check), /结果：.*FAIL/)
    assert.match(run(deliver, 1), /--gates-note/)
    const broken = `uv() { case "$3" in */check.py) echo 'check unavailable' >&2; return 2;; *) command uv "$@";; esac; }; `
    assert.match(run(broken + check, 1), /check unavailable/)
    assert.match(run(deliver, 1), /check 没验/)
    run(`${deliver} --gates-note 检查未运行`)
    const data = JSON.parse(await readFile(delivery))
    assert.ok(data.open.some((item) => /没验成：检查未运行$/.test(item.say)) && !data.open.some((item) => /check/.test(item.say)), JSON.stringify(data.open))
    t.diagnostic(`${shell}: FAIL → 0/1; unavailable → 1/1; note → 0 ${JSON.stringify(data.open)}`)
  }
  const result = await execute('publish', { delivery })
  t.diagnostic(result.text)
  assert.match(result.text, /已交片 demo · V03/)
  assert.equal((await readCut(store, 'demo')).state, 'done')
  assert.deepEqual(await snapshot(), before)
})

test('cut: a burned progress line in base or alternate take requires reframing; unrelated versions do not', async (t) => {
  const { dir, store, controller } = await setup(t)
  await seedDemo(store)
  const delivery = join(dir, 'delivery.json')
  await writeFile(delivery, JSON.stringify({
    film: 'demo', label: 'v03', timeline: store.shotsPath('demo', 'v02'),
    video: makeVideo(join(dir, 'ui.mp4'), { frames: 24 }), burnedProgress: true,
  }))
  assert.equal((await publishDelivery(store, 'demo', delivery)).ok, true)
  const notes = createTools({ store, getController: () => controller }).find(t => t.name === 'clapperboard_notes')
  async function list(base, version) {
    await writeCut(store, 'demo', { id: 'order', state: 'sent', base, frames: 20, edlPath: '/film/order.json',
      clips: [{ shot: 'b', version }, { shot: 'a', version: base, hold: 3 }] })
    return (await notes.execute({ action: 'list', film: 'demo' })).text
  }
  for (const text of [await list('v03', 'v02'), await list('v02', 'v03')]) {
    assert.doesNotMatch(text, /splice\.py|照单合成/)
    assert.match(text, /拼接单 order：.*全片进度线.*原素材.*重新套框.*重新合成.*ui-frame\.md.*\/film\/order\.json/)
  }
  // Going back to the footage means a new cut sheet: it says which kind the base was, when the base says so.
  assert.doesNotMatch(await list('v03', 'v02'), /"kind"/)
  const kept = await store.readShots('demo', 'v03')
  await store.writeShots('demo', 'v03', { ...kept, kind: 'ui' })
  assert.match(await list('v03', 'v02'), /全片进度线.*"kind": "ui".*ui: true/)
  assert.match(await list('v02', 'v01'), /splice\.py/)
  const doc = await store.readShots('demo', 'v01')
  doc.size = [1920, 1080]
  doc.shots[1].texts = [{ text: '旧版主句', box: [0.0333, 0.9065, 0.2, 0.0546] }]
  await store.writeShots('demo', 'v01', doc)
  assert.match(await list('v02', 'v01'), /全片进度线/)
})

test('cut: sent splice carries only visible source texts through reorder, trim, hold and shelf', async (t) => {
  const { dir, store } = await setup(t)
  await seedDemo(store)
  const box = [0.2, 0.3, 0.4, 0.1]
  for (const version of ['v01', 'v02']) {
    const doc = await store.readShots('demo', version)
    for (const s of doc.shots) s.texts = [
      { text: `${version}-${s.id}`, box, in: 1, out: 5 }, { text: '最后', box, in: 5, out: 8 },
    ]
    await store.writeShots('demo', version, doc)
  }
  await writeCut(store, 'demo', { id: 'order', state: 'sent', base: 'v02', clips: [
    { shot: 'b', version: 'v01', in: 3, out: 7, hold: 3, frames: 7 },
    { shelf: 'other', in: 0, out: 5, hold: 0, frames: 5 },
    { shot: 'a', version: 'v02', in: 0, out: 5, hold: 0, frames: 5 },
  ] })
  const timeline = join(dir, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, size: [64, 36], frames: 17, shots: [
    { id: 'b', from: 'v01', start: 0, end: 7, in: 15, out: 19, speed: 1, hold: 3 },
    { id: 'shelf-other', from: 'shelf:else/v02', start: 7, end: 12, in: 0, out: 5, speed: 1, hold: 0 },
    { id: 'a', from: 'v02', start: 12, end: 17, in: 0, out: 5, speed: 1, hold: 0 },
  ] }))
  const path = join(dir, 'delivery.json')
  const video = makeVideo(join(dir, 'splice.mp4'), { frames: 17 })
  for (const [label, cutId] of [['v03', null], ['v04', 'order']]) {
    await writeFile(path, JSON.stringify({ film: 'demo', label, base: 'v02', video, timeline, cutId }))
    assert.equal((await publishDelivery(store, 'demo', path)).ok, true)
    const { shots } = await store.readShots('demo', label)
    assert.deepEqual(shots.map(s => s.texts.map(t => [t.text, t.in, t.out])), cutId
      ? [[['v01-b', 0, 2], ['最后', 2, 7]], [], [['v02-a', 1, 5]]] : [[], [], []])
  }
})

test('C3 cut: notes list gives a dry run, render, versioned checks and delivery with --gates', async (t) => {
  const controller = fakeController()
  const { dir, store, handlers } = await setup(t, controller)
  await seedDemo(store)
  const created = await (await call(handlers, '/api/clapperboard.cut', {
    method: 'POST', body: { film: 'demo', base: 'v02', clips: [{ shot: 'b', version: 'v01' }, { shot: 'a', version: 'v02' }] },
  })).json()
  controller.bySession.s1 = [userEvent(4, `调整一下顺序\nclapperboard-cut:${created.id}`)]
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal((await readCut(store, 'demo')).state, 'sent')

  const q = (value) => (/^[A-Za-z0-9_/.:@%+=,-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`)
  const skill = fileURLToPath(new URL('../skill', import.meta.url))
  // Each step sets the uv cache the director's sandbox may write.
  const uv = `UV_CACHE_DIR=${q(join(dir, 'films', '.uv-cache'))} uv run --script`
  const splice = `${uv} ${q(join(skill, 'scripts', 'splice.py'))}`
  const deliver = `${uv} ${q(join(skill, 'scripts', 'deliver.py'))}`
  const notesTool = createTools({ store, getController: () => controller }).find((tool) => tool.name === 'clapperboard_notes')

  // Same workspace, same next label: neither unassigned film may write into the workspace root.
  await store.updateFilm('demo', { dir: '' })
  await store.createFilm(minimalFilm('other'))
  await store.writeVersions('other', await store.readVersions('demo'))
  await writeCut(store, 'other', { ...created, film: 'other', id: 'other-cut', state: 'sent' })
  for (const film of ['demo', 'other']) {
    const { text } = await notesTool.execute({ action: 'list', film })
    assert.doesNotMatch(text, /splice\.py|检查：|交片：|out\/|study\//)
    assert.match(text, new RegExp(`clapperboard_film.*register.*id=${film}.*dir=.*绝对路径.*clapperboard_notes`))
  }

  // With a film folder (spaces and non-ASCII), every output lands in it and the paths are quoted for the shell.
  const folder = join(dir, 'Clapperboard', '听见 微光')
  const filmTool = createTools({ store, getController: () => controller }).find((tool) => tool.name === 'clapperboard_film')
  await filmTool.execute({ action: 'register', id: 'demo', dir: folder }, { agent: { id: 's1' } })
  const listed = (await notesTool.execute({ action: 'list' }, { agent: { id: 's1' } })).text
  assert.ok(/\n  预演：.* --dry-run\n  合成：.*\n  合成（配乐连续）：.* --score-continuous\n/.test(listed) && !listed.includes('splice --dry-run && splice'), listed)
  assert.match(listed, /检查：.*study\/gates_v03.*check\.py.*--size \d+x\d+.*--fps 24.*--dur 0\.833/)
  const out = (name) => q(join(folder, name))
  t.diagnostic(`cut block chars: ${listed.slice(listed.indexOf('拼接单 ')).length}`)
  assert.ok(listed.includes(`${splice} --edl ${q(created.edlPath)} --out ${out('out/v03.mp4')} --timeline-out ${out('out/timeline_v03.json')} --report ${out('study/splice_v03.json')}`), listed)
  assert.ok(listed.includes(`g=${out('study/gates_v03')}`))
  assert.ok(listed.includes(`交片：${deliver} ${out('out/v03.mp4')} --film demo --label v03 --base v02 --timeline ${out('out/timeline_v03.json')} --cut-id ${created.id} --gates ${out('study/gates_v03')} -o ${out('out/delivery_v03.json')}\n`), listed)
  assert.ok(listed.includes(`然后 clapperboard_publish（delivery=${join(folder, 'out/delivery_v03.json')}）`), listed)

  await store.updateFilm('demo', { dir: join(folder, "导演's") })
  const quoted = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  const command = quoted.text.match(/  检查：(.*)/)[1]
  for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh'].filter(existsSync)) {
    const run = (check) => spawnSync(shell, ['-c', `uv() { case "$3" in
      */check.py) ${check};; */seams.py) echo report;; *) echo 结果：PASS;; esac; }; ${command}`], { encoding: 'utf8' })
    const failed = run('echo 结果：1 项 FAIL; return 1')
    assert.equal(failed.status, 0, failed.stderr)
    assert.match(failed.stdout, /report/)
    assert.match(await readFile(join(folder, "导演's/study/gates_v03/check.txt"), 'utf8'), /FAIL/)
    for (const code of [0, 1, 2]) {
      const broken = run(`echo unavailable >&2; return ${code}`)
      assert.notEqual(broken.status, 0, shell)
      assert.match(broken.stderr, /check/)
      assert.match(broken.stdout + broken.stderr, /unavailable/)
      assert.match(broken.stdout, /report/)
    }
  }

  for (const [labels, next] of [
    [['V02'], 'V03'], [['V03', 'v02'], 'v04'], [['v04r'], 'v05'],
    [['v20261219235959000'], 'v20261219235959001'], [['v20261219235959124'], 'v20261219235959125'],
    [['V01', 'v' + '9'.repeat(63)], 'v02'],
    [[...Array.from({ length: 100 }, (_, i) => `cut${i + 1}`), 'cut0'], 'v01'],
  ]) {
    await store.writeVersions('demo', labels.map((label) => ({ label })))
    const { text } = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
    assert.ok(text.includes(`--label ${next} `), text.match(/--label \S+/)?.[0])
  }
})
