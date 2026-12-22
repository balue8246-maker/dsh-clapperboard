import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { readSamples, listSamples } from '../host/samples.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

function call(handlers, path, { method = 'GET', body, query, headers } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: { ...(headers || {}) } }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

async function fixture(t, n = 3) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    bySession: {},
    errors: new Set(),
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events(request) {
      const sid = request.address.sessionId
      if (this.errors.has(sid)) throw new Error('unreadable')
      const all = this.bySession[sid] || []
      return { records: all.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
    },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [
    minimalVersion('v01'),
    minimalVersion('v02', { decide: [] }),
  ])
  await store.writeShots('demo', 'v02', minimalShots({ shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'a', caption: '开场' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'b', caption: '这一镜' },
  ] }))
  const files = []
  const srcDir = join(dir, 'src')
  await mkdir(srcDir, { recursive: true })
  for (let i = 0; i < n; i++) {
    const ext = i === 0 ? '.png' : (i === 1 ? '.mp4' : '.mp3')
    const path = join(srcDir, `sample-${i}${ext}`)
    await writeFile(path, Buffer.from(`media-${i}-` + 'x'.repeat(16 + i)))
    files.push(path)
  }
  return { dir, store, controller, handlers, byName, files }
}

test('samples: clapperboard_samples copies 2-6 media into panel storage; GET samples hides media paths', async (t) => {
  const { store, byName, handlers, files } = await fixture(t)
  const tool = byName.clapperboard_samples
  const out = await tool.execute({
    shot: 'b',
    kind: '画风',
    say: '挑一种感觉',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '快一点', video: files[1] },
      { label: '配乐 A', audio: files[2] },
    ],
  }, { agent: { id: 's1' } })
  assert.ok(out.text.includes('已交小样'))
  assert.ok(out.text.includes('镜头 b'))
  assert.ok(out.text.includes('v02'))
  assert.ok(out.text.includes('画风'))

  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.equal(list.length, 1)
  assert.equal(list[0].shot, 'b')
  assert.equal(list[0].version, 'v02')
  assert.equal(list[0].kind, '画风')
  assert.equal(list[0].say, '挑一种感觉')
  assert.equal(list[0].versionNumber, 2)
  assert.equal(list[0].picked, null)
  assert.deepEqual(list[0].items, [
    { label: '冷一点', type: 'image' },
    { label: '快一点', type: 'video' },
    { label: '配乐 A', type: 'audio' },
  ])
  assert.equal(Object.prototype.hasOwnProperty.call(list[0], 'media'), false)
  assert.ok(!JSON.stringify(list[0]).includes(files[0]))

  const stored = await readSamples(store, 'demo')
  assert.equal(stored[0].items.length, 3)
  for (let i = 0; i < 3; i++) {
    const dest = join(store.filmDir('demo'), stored[0].items[i].media)
    assert.deepEqual(await readFile(dest), await readFile(files[i]))
  }

  // media endpoint serves the copied file with Range support
  const whole = await call(handlers, '/api/clapperboard.sample.media', { query: { film: 'demo', id: list[0].id, n: '0' } })
  assert.equal(whole.status, 200)
  assert.equal(whole.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), await readFile(files[0]))
  const part = await call(handlers, '/api/clapperboard.sample.media', {
    query: { film: 'demo', id: list[0].id, n: '1' }, headers: { range: 'bytes=0-4' },
  })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-type'), 'video/mp4')
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), 'media')
  const audio = await call(handlers, '/api/clapperboard.sample.media', { query: { film: 'demo', id: list[0].id, n: '2' } })
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg')
  const missing = await call(handlers, '/api/clapperboard.sample.media', { query: { film: 'demo', id: list[0].id, n: '9' } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_media' })
})

test('samples: tool rejects wrong counts/missing media/unknown shot and unbounded session; reads no samples before', async (t) => {
  const { byName, files, handlers } = await fixture(t)
  const tool = byName.clapperboard_samples
  const tooFew = await tool.execute({ shot: 'a', kind: '画风', items: [{ label: 'one', image: files[0] }] }, { agent: { id: 's1' } })
  assert.ok(tooFew.text.includes('2 到 6 项'))
  const tooMany = await tool.execute({
    shot: 'a', kind: '画风',
    items: Array.from({ length: 7 }, (_, i) => ({ label: `l${i}`, image: files[0] })),
  }, { agent: { id: 's1' } })
  assert.ok(tooMany.text.includes('2 到 6 项'))
  const badShot = await tool.execute({ shot: 'zzz', kind: '画风', items: [{ label: 'a', image: files[0] }, { label: 'b', image: files[0] }] }, { agent: { id: 's1' } })
  assert.ok(badShot.text.includes('没有镜头号 zzz'))
  const badMedia = await tool.execute({ shot: 'a', kind: '画风', items: [{ label: 'a', image: join(files[0], '..', 'missing.png') }, { label: 'b', image: files[0] }] }, { agent: { id: 's1' } })
  assert.ok(badMedia.text.includes('读不到'))
  const mixed = await tool.execute({ shot: 'a', kind: '画风', items: [{ label: 'a', image: files[0], video: files[1] }, { label: 'b', image: files[0] }] }, { agent: { id: 's1' } })
  assert.ok(mixed.text.includes('只给 image / video / audio'))
  const unbound = await tool.execute({ shot: 'a', kind: '画风', items: [{ label: 'a', image: files[0] }, { label: 'b', image: files[0] }] }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list, [])
})

test('samples: sample.pick one and two generate draft notes hung on the shot and record picked', async (t) => {
  const { byName, handlers, store, files } = await fixture(t)
  const tool = byName.clapperboard_samples
  await tool.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
      { label: '亮一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const walls = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  const id = walls[0].id

  const one = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0] },
  })).json()
  assert.equal(one.note.state, 'draft')
  assert.equal(one.note.comment, '照这个来：冷一点')
  assert.equal(one.note.shot.id, 'b')
  assert.equal(one.note.shot.index, 2)
  assert.equal(one.note.frame, 12)
  assert.equal(one.note.version, 'v02')
  assert.equal(one.note.kind, 'frame')
  assert.equal(one.noteId, one.note.id)
  assert.deepEqual(one.picked, [0])

  let list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].picked, [0])

  const two = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0, 2] },
  })).json()
  assert.equal(two.note.comment, '介于 冷一点 和 亮一点 之间')
  assert.notEqual(two.note.id, one.note.id)
  assert.equal(two.note.shot.id, 'b')
  list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].picked, [0, 2])

  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, two.note.id)
  assert.deepEqual(notes.map((note) => note.state), ['draft'])

  const badPicks = [
    { film: 'demo', id, picks: [0, 1, 2] },
    { film: 'demo', id, picks: [0, 0] },
    { film: 'demo', id, picks: [9] },
  ]
  for (const body of badPicks) {
    const response = await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'bad_picks' })
  }
  const missing = await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id: 's_missing', picks: [0] } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_sample' })
})

function userEvent(seq, text) {
  return {
    type: 'user/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

test('samples: clearing picks (picks:[]) restores picked null and removes its draft note; idempotent', async (t) => {
  const { store, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const id = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[0].id

  // Never picked: clearing is a no-op 200 with the pick response shape.
  const never = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(never.status, 200)
  assert.deepEqual(await never.json(), { note: null, noteId: null, id: null, picked: null })
  assert.deepEqual(await store.readNotes('demo'), [])

  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [1] },
  })).json()
  assert.deepEqual(picked.picked, [1])
  assert.equal((await store.readNotes('demo')).length, 1)

  const clearedRes = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(clearedRes.status, 200)
  assert.deepEqual(await clearedRes.json(), { note: null, noteId: null, id: null, picked: null })
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.equal(list[0].picked, null)
  assert.deepEqual(await store.readNotes('demo'), [])

  // Clearing again stays idempotent.
  const again = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(again.status, 200)
  assert.deepEqual(await again.json(), { note: null, noteId: null, id: null, picked: null })
})

test('samples: clearing refuses 409 already_sent when the pick note went out or has a reply; pick stays', async (t) => {
  const { store, controller, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const id = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[0].id
  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0] },
  })).json()
  controller.bySession.s1 = [userEvent(4, `[Clapperboard 意见 ${picked.noteId}]`)]

  const res = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { code: 'already_sent' })
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, picked.noteId)
  assert.equal(notes[0].state, 'sent')
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].picked, [0])

  // A draft with a director answer (noteWasSent) is refused too.
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const otherId = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[1].id
  const second = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: otherId, picks: [1] },
  })).json()
  const allNotes = await store.readNotes('demo')
  allNotes.find((note) => note.id === second.noteId).answer = { verdict: 'fixed', text: '收到', version: 'v02', at: new Date().toISOString() }
  await store.writeNotes('demo', allNotes)
  const refused = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: otherId, picks: [] },
  })
  assert.equal(refused.status, 409)
  assert.deepEqual(await refused.json(), { code: 'already_sent' })
  assert.ok((await store.readNotes('demo')).some((note) => note.id === second.noteId))
  const list2 = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list2[1].picked, [1])
})

test('samples: clearing refuses 503 try_again when the bound session cannot be read', async (t) => {
  const { store, controller, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const id = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[0].id
  const picked = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0] },
  })).json()
  controller.errors.add('s1')

  const res = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(res.status, 503)
  assert.deepEqual(await res.json(), { code: 'try_again' })
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, picked.noteId)
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].picked, [0])
})

test('samples: changing the pick replaces the old unsent draft instead of leaving two', async (t) => {
  const { store, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
      { label: '亮一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const id = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[0].id

  const first = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0], expected:null },
  })).json()
  assert.equal((await call(handlers,'/api/clapperboard.sample.pick',{
    method:'POST',body:{film:'demo',id,picks:[],expected:null},
  })).status,409)
  assert.equal(first.note.rev,1)
  const second = await (await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [1, 2],expected:{id:first.note.id,rev:1} },
  })).json()
  assert.equal(second.note.rev,2)
  assert.notEqual(second.note.id, first.note.id)
  assert.equal(second.note.comment, '介于 暖一点 和 亮一点 之间')
  assert.deepEqual(second.picked, [1, 2])
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, second.note.id)
  assert.equal(notes[0].state, 'draft')
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].picked, [1, 2])
})

test('samples: clearing a legacy pick without stored noteId still removes its matching draft', async (t) => {
  const { store, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const id = (await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json())[0].id
  await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [0] },
  })
  const path = join(store.filmDir('demo'), 'samples.json')
  const raw = JSON.parse(await readFile(path, 'utf8'))
  delete raw.samples[0].noteId
  await writeFile(path, JSON.stringify(raw, null, 2) + '\n')

  const res = await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id, picks: [] },
  })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { note: null, noteId: null, id: null, picked: null })
  assert.deepEqual(await store.readNotes('demo'), [])
  const list = await (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.equal(list[0].picked, null)
})

test('skill/SKILL.md tells the director to use clapperboard_samples for looks', async () => {
  const text = await readFile(new URL('../skill/SKILL.md', import.meta.url), 'utf8')
  assert.ok(text.includes('clapperboard_samples'))
  assert.ok(text.includes('不要用文字描述'))
})

test('C2 samples: GET samples resolves legacy picks without changing modern walls or reading their notes', async (t) => {
  const { store, byName, handlers, files } = await fixture(t)
  await byName.clapperboard_samples.execute({
    shot: 'b', kind: '画风',
    items: [
      { label: '冷一点', image: files[0] },
      { label: '暖一点', image: files[0] },
    ],
  }, { agent: { id: 's1' } })
  const walls = async () => (await call(handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  let list = await walls()
  assert.equal(list[0].noteId, null)
  const id = list[0].id

  const one = await (await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id, picks: [0] } })).json()
  list = await walls()
  assert.equal(list[0].noteId, one.noteId)
  assert.ok(one.noteId)

  const two = await (await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id, picks: [0, 1] } })).json()
  list = await walls()
  assert.notEqual(two.noteId, one.noteId)
  assert.equal(list[0].noteId, two.noteId)

  await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id, picks: [] } })
  list = await walls()
  assert.equal(list[0].picked, null)
  assert.equal(list[0].noteId, null)

  // Modern walls keep the entire payload, without an extra notes read. Project the same id for a legacy wall.
  await call(handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id, picks: [1] } })
  const path = join(store.filmDir('demo'), 'samples.json')
  const raw = JSON.parse(await readFile(path, 'utf8'))
  const modern = await walls()
  assert.ok(modern[0].noteId)
  assert.deepEqual(await listSamples({...store, readNotes:()=>assert.fail('unexpected read')}, 'demo'), modern)
  delete raw.samples[0].noteId
  await writeFile(path, JSON.stringify(raw, null, 2) + '\n')
  list = await walls()
  assert.deepEqual(list[0].picked, [1])
  assert.deepEqual(list, modern)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), raw)
  await store.writeNotes('demo', [])
  assert.equal((await walls())[0].noteId, null)
})
