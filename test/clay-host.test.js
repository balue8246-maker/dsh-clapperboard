import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createClayService } from '../host/clay.js'
import { composeMessage } from '../host/director.js'
import { createTools } from '../host/tools.js'
import { publishDelivery } from '../host/publish.js'
import { createCut } from '../host/cut.js'
import { cameraAt, change, personKeys, problems, remember, sample, thingAt } from '../skill/scripts/clay/core.mjs'
import { tempDir, minimalFilm, makeVideo } from './helpers.js'

const original = { v: 1, fps: 24, frames: 12, size: [64, 36], room: [], camera: { keys: [{ f: 0 }] },
  people: { her: { name: '小林', keys: [{ f: 0, at: [0, 0] }] } },
  things: { box: { name: '盒子', parts: [{ shape: 'ball', r: 0.1 }], keys: [{ f: 0 }] } }, his: [] }
const move = x => remember(change(original, 'her', 0, { at: [x, 0] }).scene, 'her', 0)
const rows = [{ id: 'a', start: 0, end: 12 }, { id: 'b', start: 12, end: 24 }]
const clay = { b: 'before.json' }
const changed = [{ shots: ['b'], say: '换了站位' }]
const answer = note => [{ verdict: 'fixed', note: note.id, shots: ['b'], text: '站好了' }]

async function setup(t) {
  const dir = await tempDir(t), root = join(dir, 'store')
  const store = createStore({ root, filmsRoot: join(dir, 'films') })
  const film = minimalFilm('demo', { session: { id: 's1' } })
  await store.createFilm(film)
  const videos = new Map()
  const videoOf = frames => videos.get(frames) || videos.set(frames, makeVideo(join(dir, `video${frames}.mp4`), { frames, color: 'red' })).get(frames)
  const file = async (name, value) => {
    const path = join(dir, name)
    await writeFile(path, JSON.stringify(value))
    return path
  }
  await file('before.json', { ...original, his: move(5).his })
  const records = []
  const controller = { events: async () => ({ records, cursor: records.length, hasMore: false }) }
  const tell = text => records.push({ type: 'event', event: { type: 'user/message', seq: records.length + 1, time: Date.now() + records.length,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] } } })
  const send = note => tell(`clapperboard-note:${note.id}`)
  const publish = async (label, extra = {}, shots = rows) => {
    const frames = shots.at(-1).end
    const timeline = await file('timeline.json', { frames, fps: 24, size: [64, 36], shots })
    const path = await file('delivery.json', { label, video: videoOf(frames), timeline, ...extra })
    return publishDelivery(store, film.id, path, controller)
  }
  const opts = { store, getController: () => controller }
  const clayService = createClayService({ ...opts, render: (_, f) => Buffer.from(`frame:${f}`) })
  const routes = createRouteHandlers({ ...opts, clayService })
  const call = async (method, extra, status) => {
    const data = { film: film.id, version: 'v1', shot: 'b', ...extra }
    const path = '/api/clapperboard.clay'
    const route = routes.find(r => r.path === path && r.methods.includes(method))
    const response = await route.fetch(new Request(`http://local${path}?${new URLSearchParams(data)}`,
      method === 'GET' ? {} : { method, body: JSON.stringify(data), headers: { 'content-type': 'application/json' } }))
    const body = await response.json()
    assert.equal(response.status, status, JSON.stringify(body))
    return body
  }
  const get = (extra, status = 200) => call('GET', extra, status)
  const post = (scene, status = 200, extra) => call('POST', { scene, frame: 15, ...extra }, status)
  const snapshot = async () => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true })
    const files = entries.filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).sort()
    return Promise.all(files.map(async path => [path, await readFile(path)]))
  }
  const versions = async () => {
    const route = routes.find(r => r.path === '/api/clapperboard.film' && r.methods.includes('GET'))
    return (await (await route.fetch(new Request(`http://local/api/clapperboard.film?id=${film.id}`))).json()).versions
  }
  // The cut he makes on the board and sends, and the rows splice.py writes for it.
  const cut = async (base, clips) => {
    const made = await createCut(store, film.id, { base, clips })
    assert.ok(made.id, made.error)
    tell(`clapperboard-cut:${made.id}`)
    let at = 0
    const shots = JSON.parse(await readFile(made.edlPath, 'utf8')).clips.map(c => {
      const start = at, hold = c.hold || 0
      at += c.out - c.in + hold
      return { id: c.id, start, end: at, frames: at - start, from: c.from, src: c.src, in: c.in, out: c.out, speed: 1, hold }
    })
    return { id: made.id, shots }
  }
  return { store, film, opts, get, post, send, publish, snapshot, file, versions, cut }
}

test('clay: the default renderer stores a PNG beside the edit', async t => {
  const { publish, opts } = await setup(t)
  await publish('v1', { clay })
  const result = await createClayService(opts).createClay({ film: 'demo', version: 'v1', shot: 'b', frame: 15, scene: move(1) })
  assert.ok(result.note, result.message)
  const png = await readFile(result.note.imagePath)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [960, 540])
})

test('clay: only the unsent pose is replaced; a sent pose and both director paths survive', async t => {
  const { store, film, opts, get, post, send, publish } = await setup(t)
  assert.equal((await publish('v1', { clay })).ok, true)
  assert.deepEqual(await get(), { scene: original, draft: null, sent: null })
  assert.equal((await get({ shot: 'a' }, 404)).error, 'no_clay')
  const first = (await post(move(1))).note
  assert.equal(first.kind, 'clay')
  assert.equal(first.tc, '00:00+15')
  assert.equal(first.t_s, 0.625)
  assert.equal(first.shot.index, 2)
  assert.match(first.comment, /^这一镜照白模重拍：小林往右/)
  assert.equal(await readFile(first.imagePath, 'utf8'), 'frame:3')
  const second = (await post(move(2))).note
  assert.deepEqual((await store.readNotes('demo')).map(n => n.id), [second.id])
  assert.deepEqual((await get()).draft.scene, move(2))
  send(second)
  const third = (await post(move(3))).note
  const { draft, sent } = await get()
  assert.equal(draft.note.id, third.id)
  assert.equal(sent.note.id, second.id)
  assert.deepEqual(sent.scene, move(2))
  const message = composeMessage(store, film, await store.readVersions('demo'), [sent.note])
  const tools = createTools(opts)
  const tool = tools.find(tool => tool.name === 'clapperboard_notes')
  const list = await tool.execute({ action: 'list', film: 'demo' })
  for (const text of [message, list.text]) {
    assert.ok(text.includes(join(store.filmDir('demo'), `clay/edit/${second.clay}.json`)))
    assert.ok(text.includes(join(store.filmDir('demo'), 'clay/v1/b.json')))
    assert.match(text, /照 references\/clay.md 做：只重出这一镜/)
  }
})

test('clay: a thing he moved that other shots still show in its old place is named, with where to put it', async t => {
  const { store, film, get, post, publish, file } = await setup(t)
  const far = { ...original, things: { box: { ...original.things.box, keys: [{ f: 0, at: [2, 2, 0] }] } } }
  const other = { ...original, things: { box: { ...original.things.box, name: '另一个盒子' } } }
  const four = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, start: i * 6, end: i * 6 + 6 })), six = s => ({ ...s, frames: 6 })
  for (const n of ['same', 'far', 'other']) await file(`${n}.json`, six({ same: original, far, other }[n]))
  await file('before.json', six(original))
  assert.equal((await publish('v1', { clay: { a: 'same.json', b: 'before.json', c: 'far.json', d: 'other.json' } }, four)).ok, true)
  const lines = async () => composeMessage(store, film, await store.readVersions('demo'), [(await get()).draft.note])
  const box = remember(change(six(original), 'box', 0, { at: [0.5, 0.25, 0] }).scene, 'box', 0)
  assert.ok((await post(box, 200, { frame: 6 })).note)
  assert.match(await lines(), /盒子在别的镜头里也有，还在老地方：a（坐标和这一镜一样，新位置 at \[0.5,0.25,0\]）；c（坐标是另量的）。/)
  assert.ok((await post(remember(change(six(original), 'her', 0, { at: [1, 0] }).scene, 'her', 0), 200, { frame: 6 })).note)
  assert.doesNotMatch(await lines(), /还在老地方/)
})

test('clay: frame, room, people, things, timing and malformed poses are checked before saving', async t => {
  const { store, post, publish } = await setup(t)
  await publish('v1', { clay })
  assert.equal((await post(original, 400)).error, 'clay_unchanged')
  for (const frame of [11, 24, 13.5]) assert.equal((await post(move(1), 400, { frame })).error, 'bad_frame')
  for (const change of [{ room: [{ shape: 'ball', r: 1 }] }, { people: {} }, { things: {} }, { fps: 25 }, { frames: 11 },
    { people: { ...original.people, extra: original.people.her } }, { camera: { keys: {} } }, { his: move(2).his }]) {
    assert.equal((await post({ ...move(1), ...change }, 400)).error, 'bad_clay')
  }
  assert.deepEqual(await store.readNotes('demo'), [])
})

test('clay: same video backfill and corrections until the first note; copies keep their own original', async t => {
  const { store, publish, get, post, snapshot, file } = await setup(t)
  await publish('v1', { say: '看看这里', checking: true })
  const versions = await store.readVersions('demo')
  const before = await snapshot()
  const broken = { v: 0, frames: 0, fps: -1, size: [] }
  const issues = problems(broken)
  assert.ok(issues.length > 3)
  const result = await publish('v1', { clay: { b: await file('broken.json', broken) } })
  assert.equal(result.error, 'bad_clay')
  assert.equal(result.message, `镜头 b 的白模有误：${issues.slice(0, 3).join('；')}。`)
  for (const patch of [{ frames: 11 }, { fps: 30 }, { camera: {} }]) {
    await file('wrong.json', { ...original, ...patch })
    assert.equal((await publish('v1', { clay: { a: 'before.json', b: 'wrong.json' } })).error, 'bad_clay')
    assert.deepEqual(await snapshot(), before)
  }
  assert.equal((await publish('v1', { clay, timeline: undefined })).mode, 'redeliver')
  assert.deepEqual(await store.readVersions('demo'), versions)
  assert.equal((await store.readShots('demo', 'v1')).shots[1].clay, true)
  const path = await file('other.json', move(1))
  const copy = await store.copyFilm('demo')
  assert.equal((await publish('v1', { clay: { b: path } })).ok, true)
  assert.deepEqual((await get()).scene, { ...move(1), his: [] })
  await post(move(2))
  assert.equal((await publish('v1', { clay })).error, 'bad_clay')
  assert.equal((await publish('v1', { clay: { b: path } })).ok, true)
  assert.deepEqual((await get({ film: copy.film.id })).scene, original)
})

test('clay: no writes on lost poses, including reconciliation, questions, footage and answers', async t => {
  const { store, get, post, publish, send, snapshot } = await setup(t)
  await publish('v1', { clay })
  const { note } = await post(move(1))
  send(note)
  const before = await snapshot()
  const reply = { base: 'v1', changed, answers: answer(note) }
  const decide = [{ q: '哪个好？', assume: 0, options: [{ image: note.imagePath, label: '左' }, { shot: 'b', label: '右' }] }]
  for (const extra of [{}, { clay }, { clay: { a: 'before.json' }, decide }]) {
    const refused = await publish('v2', { ...reply, ...extra })
    assert.equal(refused.error, 'clay_lost')
    assert.match(refused.message, /b.*小林/)
    assert.deepEqual(await snapshot(), before)
  }
  assert.equal((await publish('v2', { ...reply, clay: { b: note.imagePath.replace(/\.png$/, '.json') } })).ok, true)
  assert.equal((await store.readNotes('demo'))[0].state, 'review')
  assert.deepEqual((await get({ version: 'v2' })).scene, move(1))
  assert.deepEqual((await publish('v3', { base: 'v2' })).diff, [])
  assert.deepEqual((await get({ version: 'v3' })).scene, move(1))
  const splice = rows.map(row => ({ ...row, from: 'v3', in: row.start, out: row.end, speed: 1, hold: 0 }))
  assert.deepEqual((await publish('v4', { base: 'v3', changed }, splice)).diff, [])
  assert.deepEqual((await get({ version: 'v4' })).scene, move(1))
  assert.equal((await publish('v5', { base: 'v4', changed })).error, 'clay_lost')
  assert.equal((await publish('v5', { changed })).error, 'clay_lost')
  assert.equal((await publish('v5', { base: 'v4', changed, clay_drop: { b: '他想重新摆。' } })).ok, true)
  assert.equal((await store.readVersions('demo')).at(-1).changed.at(-1).say, '他想重新摆。')
  assert.equal((await get({ version: 'v5' }, 404)).error, 'no_clay')
  assert.equal((await publish('v6', { base: 'v4' }, [{ id: 'a', start: 0, end: 24 }])).ok, true)
})

test('clay: a later fixed edit wins at the same moment; a changed shot with no owner edits need not carry clay', async t => {
  const { get, post, publish, send, file } = await setup(t)
  await publish('v1', { clay: { a: 'before.json', ...clay } })
  const first = (await post(move(1))).note
  send(first)
  const second = (await post(move(2))).note
  send(second)
  const newer = await file('newer.json', { ...move(2), his: [] })
  const result = await publish('v2', { changed: [{ shots: ['a', 'b'], say: '重拍' }], clay: { b: newer },
    answers: [...answer(first), ...answer(second)] })
  assert.equal(result.ok, true)
  assert.deepEqual((await get({ version: 'v2' })).scene, move(2))
  assert.equal((await get({ version: 'v2', shot: 'a' }, 404)).error, 'no_clay')
})

test('clay: a shot answered as fixed counts as changed; its white model goes on unless it was shot from another angle', async t => {
  const { store, film, get, publish } = await setup(t)
  await publish('v1', { clay: { a: 'before.json', ...clay } })
  const say = async (id, kind, shot) => {
    const notes = await store.readNotes(film.id), row = rows.find(r => r.id === shot)
    await store.writeNotes(film.id, [...notes, { id, film: film.id, version: 'v1', kind, state: 'sent', frame: row.start, shot: { id: shot, index: 1, start: row.start, end: row.end, note: '' },
      comment: '改一下', by: 'owner', created: new Date().toISOString() }])
  }
  await say('nwords', 'frame', 'b')
  await say('nangle', 'camera', 'a')
  const reply = (note, shot) => ({ note, verdict: 'fixed', shots: [shot], text: '改好了' })
  const kept = await publish('v2', { base: 'v1', answers: [reply('nwords', 'b')] })
  assert.deepEqual(kept.diff, ['b'], JSON.stringify(kept))
  assert.ok((await get({ version: 'v2', shot: 'b' })).scene)
  assert.ok((await get({ version: 'v2', shot: 'a' })).scene)
  const turned = await publish('v3', { base: 'v2', answers: [reply('nangle', 'a')] })
  assert.deepEqual(turned.diff, ['a'], JSON.stringify(turned))
  assert.equal((await get({ version: 'v3', shot: 'a' }, 404)).error, 'no_clay')
  assert.ok((await get({ version: 'v3', shot: 'b' })).scene)
})

test('clay: a pose that is replaced or deleted leaves no files; one he can still get back, and one he sent, keep theirs', async t => {
  const { store, post, send, publish, get } = await setup(t)
  await publish('v1', { clay })
  const files = async () => (await readdir(join(store.filmDir('demo'), 'clay', 'edit')).catch(() => [])).sort()
  const both = note => [`${note.clay}.json`, `${note.clay}.png`]
  await post(move(1))
  const second = (await post(move(2))).note
  assert.deepEqual(await files(), both(second), 'the replaced one is gone')
  const { trash } = await store.trashNote('demo', second.id, second.rev || 0)
  assert.deepEqual(await files(), both(second), 'he can still get it back')
  await store.restoreTrash('demo', trash)
  assert.deepEqual((await get()).draft.scene, move(2))
  await store.purgeTrash('demo', (await store.trashNote('demo', second.id, second.rev || 0)).trash)
  assert.deepEqual(await files(), [])
  const sent = (await post(move(3))).note
  send(sent); await get()
  const later = (await post(move(4))).note
  assert.deepEqual(await files(), [...both(sent), ...both(later)].sort())
})

test('clay: an open page can tell that a white model came in, or was corrected, under the version it already shows', async t => {
  const { publish, versions, get, file } = await setup(t)
  assert.equal((await publish('v1')).ok, true)
  const before = (await versions())[0].table
  assert.ok(before > 0)
  await get({}, 404)
  assert.equal((await versions())[0].table, before)
  assert.equal((await publish('v1', { clay })).ok, true)
  const added = (await versions())[0].table
  assert.ok(added > before)
  await get()
  await file('better.json', move(7))
  assert.equal((await publish('v1', { clay: { b: 'better.json' } })).ok, true)
  assert.ok((await versions())[0].table > added)
})

// She walks in and picks the cup up, the camera follows her. a: 0–12, b: 12–60.
const walk = { v: 1, fps: 24, frames: 48, size: [64, 36], room: [],
  camera: { keys: [{ f: 0, at: [0, -4, 1.5], look: [0, 0, 1] }, { f: 47, at: [0.6, -4, 1.5], look: [0.6, 0, 1] }] },
  people: { her: { name: '小林', keys: [{ f: 0, at: [0, 0] }, { f: 24, at: [0.8, 0], rh: [0.4, -0.1, 0.9] }, { f: 47, at: [1.6, 0] }] } },
  things: { lamp: { name: '台灯', parts: [{ shape: 'ball', r: 0.1 }], keys: [{ f: 0, at: [1, 1, 0] }] },
    cup: { name: '杯子', parts: [{ shape: 'ball', r: 0.05 }], keys: [{ f: 0, at: [0.9, -0.4, 0.9] }, { f: 10, in: 'her.rh', off: [0.06, 0, 0] }] } }, his: [] }
const long = [{ id: 'a', start: 0, end: 12 }, { id: 'b', start: 12, end: 60 }]
const drag = (scene, path, f, patch) => { const r = change(scene, path.split('.')[0], f, patch); return remember(r.scene, path, r.f) }
const his = scene => scene.his.map(x => `${x.path}@${x.f}`).sort()
const apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const posed = [['her', 0, { at: [0, 0.4] }], ['her', 47, { at: [2, 0.4] }], ['lamp', 0, { at: [1.4, 1, 0] }]].reduce((s, x) => drag(s, ...x), walk)

// v1 as delivered, and v2 with the three things he moved: both ends of her walk, and the lamp.
async function moved(t) {
  const film = await setup(t)
  await film.file('walk.json', walk)
  await film.file('posed.json', posed)
  assert.equal((await film.publish('v1', { clay: { b: 'walk.json' } }, long)).ok, true)
  const { note } = await film.post(posed, 200, { frame: 12 })
  film.send(note)
  const v2 = await film.publish('v2', { base: 'v1', changed, answers: answer(note), clay: { b: 'posed.json' } }, long)
  assert.equal(v2.ok, true, v2.message)
  return film
}

test('clay: a shot he shortened in his own cut takes its white model along, cut where he cut it', async t => {
  for (const [name, clip, kept] of [
    ['head', { in: 12, out: 48 }, ['her@35', 'lamp@0']],
    ['tail', { in: 0, out: 36 }, ['her@0', 'lamp@0']],
    ['both ends', { in: 6, out: 40 }, ['lamp@0']],
    ['one frame left', { in: 30, out: 31 }, ['lamp@0']],
    ['longer pause', { in: 0, out: 48, hold: 12 }, ['her@0', 'her@47', 'lamp@0']],
  ]) await t.test(name, async t => {
    const { publish, get, post, cut } = await moved(t)
    const order = await cut('v2', [{ shot: 'b', version: 'v2', ...clip }, { shot: 'a', version: 'v2' }])
    const done = await publish('v3', { base: 'v2', cutId: order.id, changed }, order.shots)
    assert.equal(done.ok, true, done.message)
    const { scene } = await get({ version: 'v3' }), hold = clip.hold || 0
    assert.equal(scene.frames, clip.out - clip.in + hold)
    assert.deepEqual(problems(scene), [])
    assert.deepEqual(his(scene), kept)
    for (let f = 0; f < scene.frames; f++) {
      const g = Math.min(f, clip.out - clip.in - 1) + clip.in, her = s => personKeys(s.people.her)
      assert.ok(apart(sample(her(scene), f).at, sample(her(posed), g).at) < 0.08, `she is off at ${f}`)
      assert.ok(apart(cameraAt(scene, f).at, cameraAt(posed, g).at) < 0.05, `the camera is off at ${f}`)
      for (const id of ['lamp', 'cup']) assert.ok(apart(thingAt(scene, id, f).at, thingAt(posed, id, g).at) < 0.15, `${id} is off at ${f}`)
      if (g >= 10) assert.equal(thingAt(scene, 'cup', f).held, 'her.rh')
    }
    // What he set there can be moved again, at any moment that is left.
    for (const f of new Set([0, scene.frames - 1])) {
      const again = drag(scene, 'her', f, { at: [3, 0.9] })
      assert.ok((await post(again, 200, { version: 'v3', frame: f })).note)
    }
    // Delivered once more with its check results, it is not cut a second time.
    assert.equal((await publish('v3', { base: 'v2', cutId: order.id, changed }, order.shots)).mode, 'redeliver')
    assert.deepEqual((await get({ version: 'v3' })).scene, scene)
  })
})

test('clay: going back to an older take in his cut brings the white model that take had, or none', async t => {
  for (const had of [true, false]) await t.test(had ? 'with one' : 'without', async t => {
    const { store, publish, get, post, send, file, cut } = await setup(t)
    await file('walk.json', walk)
    await publish('v1', had ? { clay: { b: 'walk.json' } } : {}, long)
    await publish('v2', { base: 'v1', changed, clay: { b: 'walk.json' } }, long)
    const { note } = await post(posed, 200, { version: 'v2', frame: 12 })
    send(note)
    const v3 = { base: 'v2', changed, answers: answer(note), clay: { b: note.imagePath.replace(/\.png$/, '.json') } }
    assert.equal((await publish('v3', v3, long)).ok, true)
    const order = await cut('v3', [{ shot: 'a', version: 'v3' }, { shot: 'b', version: 'v1', in: 0, out: 40 }])
    const done = await publish('v4', { base: 'v3', cutId: order.id }, order.shots)
    assert.equal(done.ok, true, done.message)
    assert.equal((await store.readShots('demo', 'v4')).shots[1].clay, had || undefined)
    if (!had) return get({ version: 'v4' }, 404)
    const { scene } = await get({ version: 'v4' })
    assert.deepEqual([scene.frames, his(scene)], [40, []])
  })
})

test('clay: only his own cut may cut a pose away; what the director loses is still refused', async t => {
  const { publish, get, post, send, cut } = await moved(t)
  const row = (from, a, b) => ({ id: 'b', start: 0, end: b - a, from, in: 12 + a, out: 12 + b, speed: 1, hold: 0 })
  // Nobody ordered this.
  assert.equal((await publish('v3', { base: 'v2', changed }, [row('v2', 12, 48)])).error, 'clay_lost')
  const order = await cut('v2', [{ shot: 'b', version: 'v2', in: 12, out: 48 }])
  // Ordered, but not these frames; not this take; and the order not named.
  for (const [extra, wrong] of [[{ cutId: order.id }, row('v2', 0, 36)], [{ cutId: order.id }, row('v1', 12, 48)], [{}, order.shots[0]]]) {
    assert.equal((await publish('v3', { base: 'v2', changed, ...extra }, [wrong])).error, 'clay_lost')
  }
  assert.equal((await publish('v3', { base: 'v2', cutId: order.id }, order.shots)).ok, true)
  // The same order spliced once more goes through, until he has moved something on what came of it.
  const again = order.shots.map(x => ({ ...x }))
  assert.equal((await publish('v4', { base: 'v2', cutId: order.id }, again)).ok, true)
  const { note } = await post(drag((await get({ version: 'v4' })).scene, 'lamp', 0, { at: [2, 1, 0] }), 200, { version: 'v4', frame: 0 })
  send(note)
  const v5 = { base: 'v4', changed, answers: answer(note), clay: { b: note.imagePath.replace(/\.png$/, '.json') } }
  assert.equal((await publish('v5', v5, [{ id: 'b', start: 0, end: 36 }])).ok, true)
  const late = await publish('v6', { base: 'v2', cutId: order.id }, again)
  assert.equal(late.error, 'clay_lost')
  assert.match(late.message, /台灯.*最新的 v5.*--base v5/)
})

test('clay: his cut composed again from the footage (its table names no source) goes through too', async t => {
  const { store, publish, get, send, cut } = await moved(t)
  const order = await cut('v2', [{ shot: 'b', version: 'v2', in: 12, out: 48 }, { shot: 'a', version: 'v2' }])
  const bare = order.shots.map(({ id, start, end }) => ({ id, start, end }))
  // Without the order nobody knows he cut it; and taken from another angle it is another picture.
  assert.equal((await publish('v3', { base: 'v2', changed }, bare)).error, 'clay_lost')
  const angle = { id: 'n50', film: 'demo', version: 'v2', kind: 'camera', state: 'draft', comment: '换个角度', shot: { id: 'b', index: 2 }, frame: 20, by: 'owner', created: new Date().toISOString() }
  await store.writeNotes('demo', [...await store.readNotes('demo'), angle])
  send(angle)
  assert.equal((await publish('v3', { base: 'v2', cutId: order.id, changed, answers: answer(angle) }, bare)).error, 'clay_lost')
  const short = bare.map(s => ({ ...s, start: Math.max(0, s.start - 1), end: s.end - 1 }))
  assert.equal((await publish('v3', { base: 'v2', cutId: order.id, changed }, short)).error, 'clay_lost')
  const done = await publish('v3', { base: 'v2', cutId: order.id, changed }, bare)
  assert.equal(done.ok, true, done.message)
  const { scene } = await get({ version: 'v3' })
  assert.deepEqual([scene.frames, his(scene)], [36, ['her@35', 'lamp@0']])
})

test('clay: a shot he split in two goes through, and so does the version after it', async t => {
  const { store, publish, cut } = await moved(t)
  const order = await cut('v2', [{ shot: 'b', version: 'v2', in: 0, out: 20 }, { shot: 'a', version: 'v2' }, { shot: 'b', version: 'v2', in: 20, out: 48 }])
  const done = await publish('v3', { base: 'v2', cutId: order.id }, order.shots)
  assert.equal(done.ok, true, done.message)
  assert.deepEqual((await store.readShots('demo', 'v3')).shots.map(s => !!s.clay), [false, false, false])
  assert.equal((await publish('v4', { base: 'v3', changed }, order.shots.map(({ id, start, end }) => ({ id, start, end })))).ok, true)
})

test('clay: a pose the director could not make stays on the picture until a later one, or until it is made', async t => {
  const { store, publish, get, post, send } = await setup(t)
  await publish('v1', { clay })
  const first = (await post(move(1))).note
  send(first)
  assert.equal((await get()).sent.note.id, first.id)
  const no = [{ note: first.id, verdict: 'not_fixed', text: '这一下没拍成' }]
  assert.equal((await publish('v2', { base: 'v1', answers: no })).ok, true)
  for (const version of ['v1', 'v2']) {
    const { scene, draft, sent } = await get({ version })
    assert.deepEqual([scene.his, draft, sent.note.id, sent.scene], [[], null, first.id, move(1)])
  }
  // He writes under it: it is a draft again until that goes out, and the pose stays where it is all the while.
  const wrote = await store.updateNote('demo', first.id, { rev: 0, followup: { version: 'v2', comment: '再试一次' } })
  assert.deepEqual([wrote.note.state, wrote.note.sentAt], ['draft', undefined], wrote.error)
  for (const went of [false, true]) {
    if (went) send({ id: `${first.id}@${wrote.note.rev || 0}` })
    for (const version of ['v1', 'v2']) assert.equal((await get({ version })).sent.note.id, first.id)
    assert.equal((await store.readNotes('demo'))[0].state, went ? 'sent' : 'draft')
  }
  // He moves it on, from what he sees, on the version he is looking at.
  const further = drag((await get({ version: 'v2' })).sent.scene, 'box', 0, { at: [0.5, 0, 0] })
  const second = (await post(further, 200, { version: 'v2' })).note
  assert.equal((await get({ version: 'v2' })).draft.note.id, second.id)
  send(second)
  assert.equal((await get({ version: 'v2' })).sent.note.id, second.id)
  const made = await publish('v3', { base: 'v2', changed, answers: answer(second), clay: { b: second.imagePath.replace(/\.png$/, '.json') } })
  assert.equal(made.ok, true, made.message)
  const now = await get({ version: 'v3' })
  assert.deepEqual([now.sent, his(now.scene)], [null, ['box@0', 'her@0']])
  assert.equal((await get({ version: 'v2' })).sent, null)
})

test('clay: of what he sent for one shot of one version, the last counts, in whatever order it is answered', async t => {
  for (const flip of [false, true]) await t.test(flip ? 'last answered first' : 'in order', async t => {
    const { opts, publish, get, post, send } = await setup(t)
    await publish('v1', { clay })
    const first = (await post(move(1))).note
    send(first)
    // He takes her back, and moves the box instead.
    const last = (await post(drag(original, 'box', 0, { at: [0.5, 0, 0] }))).note
    send(last)
    const answers = [...answer(first), ...answer(last)]
    if (flip) answers.reverse()
    const path = note => ({ b: note.imagePath.replace(/\.png$/, '.json') })
    await get()
    const { text } = await createTools(opts).find(tool => tool.name === 'clapperboard_notes').execute({ action: 'list', film: 'demo' })
    assert.ok(text.includes(`这一份不用做：同一镜他后来又发了一份（批注 ${last.id}）`))
    assert.equal(text.split('只重出这一镜').length, 2)
    assert.ok(text.includes(`clay/edit/${last.clay}.json`) && !text.includes(`clay/edit/${first.clay}.json`))
    assert.equal((await publish('v2', { base: 'v1', changed, answers, clay: path(first) })).error, 'clay_lost')
    const done = await publish('v2', { base: 'v1', changed, answers, clay: path(last) })
    assert.deepEqual([done.ok, done.answers], [true, 2], done.message)
    assert.deepEqual(his((await get({ version: 'v2' })).scene), ['box@0'])
  })
})

test('clay: a shot he sent, sent another of, and then wrote under is the one that went out last', async t => {
  const { store, publish, get, post, send } = await setup(t)
  await publish('v1', { clay })
  const first = (await post(move(1))).note
  send(first)
  const second = (await post(move(2))).note
  send(second)
  assert.equal((await get()).sent.note.id, second.id)
  const write = async rev => (await store.updateNote('demo', first.id, { rev, followup: { version: 'v1', comment: '还是照这个' } })).note
  send({ id: `${first.id}@${(await write(0)).rev}` })
  assert.equal((await get()).sent.note.id, first.id)
  // Another line he is still writing does not make it older.
  assert.equal((await write(1)).sentAt, undefined)
  assert.equal((await get()).sent.note.id, first.id)
})

test('clay: put back after it went out: the director is told to stop, and what was made meanwhile can go back', async t => {
  const { store, film, opts, publish, get, post, send, file } = await setup(t)
  await file('box.json', drag(original, 'box', 0, { at: [0.5, 0, 0] }))
  await publish('v0', { clay })
  const boxed = (await post(drag(original, 'box', 0, { at: [0.5, 0, 0] }), 200, { version: 'v0' })).note
  send(boxed)
  assert.equal((await publish('v1', { base: 'v0', changed, answers: answer(boxed), clay: { b: 'box.json' } })).ok, true)
  const v1 = (await get()).scene
  const first = (await post(drag(v1, 'her', 0, { at: [1, 0] }))).note
  send(first)
  const lines = async note => {
    const list = await createTools(opts).find(tool => tool.name === 'clapperboard_notes').execute({ action: 'list', film: 'demo' })
    return [composeMessage(store, film, await store.readVersions('demo'), [note]), list.text]
  }
  for (const text of await lines(first)) assert.match(text, /只重出这一镜/)
  assert.equal((await publish('v2', { base: 'v1', changed, answers: answer(first), clay: { b: first.imagePath.replace(/\.png$/, '.json') } })).ok, true)
  // As the page keeps it: the shot as delivered, with nothing of his. The words are not what tells it apart.
  const notes = await store.readNotes('demo')
  const back = { ...first, id: 'n99', state: 'draft', comment: '照旧', clay: 'back', created: new Date().toISOString() }
  await store.atomicWrite(join(store.filmDir('demo'), 'clay/edit/back.json'), JSON.stringify({ ...v1, his: [] }))
  await store.writeNotes('demo', [...notes, back])
  send(back)
  assert.deepEqual((await get()).sent.scene, { ...v1, his: [] })
  for (const text of await lines(back)) {
    assert.match(text, /不用重拍：这一镜他不改了，照他看的 v1 那一版。已经开工的停下/)
    assert.match(text, /不用出新版.*note=n99，verdict=fixed，version=v1，shots=\["b"\]/)
    assert.doesNotMatch(text, /只重出这一镜/)
  }
  // Asked for something since, it is a shot to make again.
  assert.match(composeMessage(store, film, await store.readVersions('demo'), [{ ...back, thread: [{ by: 'owner', text: '灯再亮点' }] }]), /只重出这一镜/)
  // v2 was made before that reached the director. Going back to v1's shot loses her pose, as he asked, and nothing else of his.
  const undo = { base: 'v2', changed, answers: answer(back) }
  assert.equal((await publish('v3', { ...undo, clay: { b: 'before.json' } })).error, 'clay_lost')
  const done = await publish('v3', { ...undo, clay: { b: join(store.filmDir('demo'), 'clay/v1/b.json') } })
  assert.equal(done.ok, true, done.message)
  assert.deepEqual(his((await get({ version: 'v3' })).scene), ['box@0'])
})

test('clay: 还原 on the page after two went out: nothing in the list still says to make the shot again', async t => {
  const { store, opts, publish, get, post, send } = await setup(t)
  await publish('v1', { clay })
  const went = []
  for (const x of [1, 2]) { went.push((await post(move(x))).note); send(went.at(-1)); await get() }
  const back = (await post((await get()).scene)).note
  assert.equal(back.kind, 'clay')
  send(back)
  assert.deepEqual((await get()).sent.scene, { ...original, his: [] })
  const notes = createTools(opts).find(tool => tool.name === 'clapperboard_notes')
  const { text } = await notes.execute({ action: 'list', film: 'demo' })
  assert.match(text, /不用重拍：这一镜他不改了，照他看的 v1 那一版。已经开工的停下/)
  assert.equal(text.split(`（批注 ${back.id}），只照那一份`).length, 3)
  assert.doesNotMatch(text, /只重出这一镜/)
  // Answered on the board, as the line says, with no new version: nothing is left on the shot.
  await notes.execute({ action: 'answer', film: 'demo', note: back.id, verdict: 'fixed', version: 'v1', shots: ['b'], text: '好，不动了' })
  assert.equal((await store.readNotes('demo')).find(n => n.id === back.id).state, 'review')
  assert.equal((await get()).sent, null)
  // The next version may then answer the two before it, with the shot as it was.
  const done = await publish('v2', { base: 'v1', answers: went.flatMap(answer) })
  assert.deepEqual([done.ok, done.answers], [true, 2], done.message)
  assert.deepEqual((await get({ version: 'v2' })).scene, { ...original, his: [] })
})

test('clay: an answer that comes late does not put a thing back where he had it before', async t => {
  const { publish, get, post, send, file } = await setup(t)
  await publish('v1', { clay })
  const early = (await post(drag(move(1), 'box', 0, { at: [0.5, 0, 0] }))).note
  send(early)
  await publish('v2', { base: 'v1' })
  const later = (await post(move(3), 200, { version: 'v2' })).note
  send(later)
  await file('three.json', move(3))
  assert.equal((await publish('v3', { base: 'v2', changed, answers: answer(later), clay: { b: 'three.json' } })).ok, true)
  // The first one is answered only now: its box is asked for, its place for her is not.
  const v4 = { base: 'v3', changed, answers: answer(early) }
  const refused = await publish('v4', { ...v4, clay: { b: 'three.json' } })
  assert.equal(refused.error, 'clay_lost')
  assert.match(refused.message, /盒子/)
  await file('both.json', drag(move(3), 'box', 0, { at: [0.5, 0, 0] }))
  assert.equal((await publish('v4', { ...v4, clay: { b: 'both.json' } })).ok, true)
  assert.deepEqual(his((await get({ version: 'v4' })).scene), ['box@0', 'her@0'])
})

test('clay: an older base does not lose what he moved since; the refusal names the version to start from', async t => {
  const { publish, get, post, send } = await setup(t)
  await publish('v1', { clay })
  const { note } = await post(move(1))
  send(note)
  const posedClay = { b: note.imagePath.replace(/\.png$/, '.json') }
  assert.equal((await publish('v2', { base: 'v1', changed, answers: answer(note), clay: posedClay })).ok, true)
  for (const extra of [{}, { changed }, { clay }]) {
    const refused = await publish('v3', { base: 'v1', ...extra })
    assert.equal(refused.error, 'clay_lost')
    assert.match(refused.message, /小林.*最新的 v2.*--base v2/)
  }
  // Kept, or given up because he said so, an older base is fine.
  assert.equal((await publish('v3', { base: 'v1', clay: posedClay })).ok, true)
  assert.deepEqual(his((await get({ version: 'v3' })).scene), ['her@0'])
  assert.equal((await publish('v4', { base: 'v1', clay_drop: { b: '你说回到第一版的站位' } })).ok, true)
  assert.deepEqual(his((await get({ version: 'v4' })).scene), [])
})

test('clay: white models added to a version that is out leave everything he reads there as it was', async t => {
  const { store, publish, get, send } = await setup(t)
  const words = { say: '第一版好了', changed: [{ shots: ['a'], say: '亮了' }], open: [{ shots: ['b'], say: '右边有点挤' }], gates: [{ name: '检查', ok: true, line: '结果：PASS' }] }
  assert.equal((await publish('v1', words)).ok, true)
  const ask = { id: 'n1', film: 'demo', version: 'v1', kind: 'frame', state: 'draft', comment: '给这一镜搭一个白模，我想自己摆', shot: { id: 'b', index: 2 }, frame: 15, by: 'owner', created: new Date().toISOString() }
  await store.writeNotes('demo', [ask])
  send(ask)
  const versions = await store.readVersions('demo')
  const only = { clay_only: true, clay, answers: answer(ask), produced_by: 'deliver.py' }
  assert.equal((await publish('v9', { ...only, timeline: undefined })).error, 'no_version')
  assert.equal((await publish('v1', { ...only, timeline: undefined, answers: answer({ id: 'nope' }) })).error, 'no_note')
  await get({}, 404)
  const done = await publish('v1', { ...only, timeline: undefined })
  assert.deepEqual([done.ok, done.answers], [true, 1], done.message)
  assert.deepEqual(await store.readVersions('demo'), versions)
  assert.deepEqual((await get()).scene, { ...original, his: [] })
  const [note] = await store.readNotes('demo')
  assert.deepEqual([note.state, note.answer.verdict, note.answer.version], ['review', 'fixed', 'v1'])
})

test('clay: a first look still being checked takes its white models and stays marked as being checked', async t => {
  const { store, publish, get } = await setup(t)
  assert.equal((await publish('v1', { checking: true })).ok, true)
  const versions = await store.readVersions('demo')
  assert.equal(versions[0].checking, true)
  assert.equal((await publish('v1', { clay_only: true, clay, produced_by: 'deliver.py', timeline: undefined })).ok, true)
  assert.deepEqual(await store.readVersions('demo'), versions)
  // The checks come in afterwards with the same film: the mark goes, the white model stays.
  assert.equal((await publish('v1', { gates: [{ name: '检查', ok: true, line: '结果：PASS' }] })).ok, true)
  assert.notEqual((await store.readVersions('demo'))[0].checking, true)
  assert.deepEqual((await get()).scene, { ...original, his: [] })
})
