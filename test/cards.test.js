import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { addCards, readCards } from '../host/cards.js'
import { addSampleWall, pickSample, readSamples } from '../host/samples.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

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

async function fixture(t) {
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
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const srcDir = join(dir, 'src')
  await mkdir(srcDir, { recursive: true })
  const images = []
  for (let i = 0; i < 4; i++) {
    const path = join(srcDir, `card-${i}.png`)
    await writeFile(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, i, 1, 2, 3]))
    images.push(path)
  }
  return { dir, store, controller, handlers, byName, images }
}

test('cards: tool creates card, GET cards hides media paths, card.media serves images', async (t) => {
  const { store, handlers, byName, images } = await fixture(t)
  const tool = byName.clapperboard_cards
  const unbound = await tool.execute({ name: '小林', kind: 'person', options: [{ image: images[0] }, { image: images[1] }] }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))

  const out = await tool.execute({
    name: '小林', kind: 'person', say: '认一下是不是他',
    options: [{ image: images[0] }, { image: images[1] }, { image: images[2] }],
  }, { agent: { id: 's1' } })
  assert.ok(out.text.includes('已发起认一认卡片'))
  assert.ok(out.text.includes('小林'))
  assert.ok(out.text.includes('person'))
  assert.ok(out.text.includes('3 张图'))

  const list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list.length, 1)
  assert.equal(list[0].name, '小林')
  assert.equal(list[0].kind, 'person')
  assert.equal(list[0].say, '认一下是不是他')
  assert.equal(list[0].state, 'open')
  assert.equal(list[0].round, 1)
  assert.equal(list[0].picked, null)
  assert.deepEqual(list[0].options, [{ type: 'image' }, { type: 'image' }, { type: 'image' }])
  assert.ok(!JSON.stringify(list[0]).includes(images[0]))

  const stored = (await readCards(store, 'demo'))[0]
  const media = await call(handlers, '/api/clapperboard.card.media', {
    query: { film: 'demo', id: list[0].id, n: '1' },
  })
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), await readFile(images[1]))
  assert.equal(existsSync(join(store.filmDir('demo'), stored.options[1].media)), true)

  const missing = await call(handlers, '/api/clapperboard.card.media', { query: { film: 'demo', id: list[0].id, n: '9' } })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'no_media' })
  const noCard = await call(handlers, '/api/clapperboard.card.media', { query: { film: 'demo', id: 'zzz', n: '0' } })
  assert.equal(noCard.status, 404)
  assert.deepEqual(await noCard.json(), { error: 'no_card' })
})

test('cards: rejects wrong kind, 1 or 5 options, missing image; leaves cards untouched', async (t) => {
  const { store, byName, images } = await fixture(t)
  const tool = byName.clapperboard_cards
  const badKind = await tool.execute({ name: 'x', kind: 'animal', options: [{ image: images[0] }, { image: images[1] }] }, { agent: { id: 's1' } })
  assert.ok(badKind.text.includes('kind'))
  const one = await tool.execute({ name: 'x', kind: 'place', options: [{ image: images[0] }] }, { agent: { id: 's1' } })
  assert.ok(one.text.includes('2 到 4 张图'))
  const five = await tool.execute({
    name: 'x', kind: 'place',
    options: Array.from({ length: 5 }, (_, i) => ({ image: images[i % images.length] })),
  }, { agent: { id: 's1' } })
  assert.ok(five.text.includes('2 到 4 张图'))
  const missing = await tool.execute({
    name: 'x', kind: 'place',
    options: [{ image: join(images[0], '..', 'missing.png') }, { image: images[1] }],
  }, { agent: { id: 's1' } })
  assert.ok(missing.text.includes('读不到'))
  const badName = await tool.execute({ name: '', kind: 'thing', options: [{ image: images[0] }, { image: images[1] }] }, { agent: { id: 's1' } })
  assert.ok(badName.text.includes('name'))
  assert.deepEqual(await readCards(store, 'demo'), [])
})

for (const locked of [false,true]) test(`a stale round cannot pick a new picture (locked=${locked})`, async t => {
  const {store,handlers,images,byName} = await fixture(t)
  const add = offset => addCards(store,'demo',{name:'小林',kind:'person',options:images.slice(offset,offset+2).map(image=>({image}))})
  const {card:{id}}=await add(0)
  const pick = (round,expected) => call(handlers,'/api/clapperboard.card.pick',{method:'POST',body:{film:'demo',id,n:0,round,expected}})
  const note = locked && (await (await pick(1,null)).json()).note
  const expected = locked ? {id:note.id,rev:note.rev} : null
  await add(2)
  assert.equal((await pick(1,expected)).status,409)
  assert.equal((await pick(undefined,expected)).status,409)
  if (locked) {
    const preview=await call(handlers,'/api/clapperboard.card.media',{query:{film:'demo',id,n:'0',round:'1',note:note.id}})
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()),await readFile(images[0]))
    await store.writeNotes('demo',[{...note,state:'sent',sentAt:new Date().toISOString()}])
    const out=await byName.clapperboard_film.execute({},{agent:{id:'s1'}})
    assert.ok(out.text.includes(`cards/${id}/1/0.png`))
    assert.ok(!out.text.includes(`cards/${id}/2/0.png`))
  }
  assert.equal((await pick(2,expected)).status,200)
})

test('cards: pick locks card and creates draft note; picking another switches; new round keeps old lock until new pick', async (t) => {
  const { store, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  let list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  const id = list[0].id

  const badN = await call(handlers, '/api/clapperboard.card.pick', { method: 'POST', body: { film: 'demo', id, n: 5 } })
  assert.equal(badN.status, 400)
  assert.deepEqual(await badN.json(), { error: 'bad_n' })
  const noCard = await call(handlers, '/api/clapperboard.card.pick', { method: 'POST', body: { film: 'demo', id: 'zzz', n: 0 } })
  assert.equal(noCard.status, 404)
  assert.deepEqual(await noCard.json(), { error: 'no_card' })

  const first = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  assert.equal(first.note.state, 'draft')
  assert.equal(first.note.kind, 'film')
  assert.equal(first.note.version, 'v01')
  assert.ok(first.note.comment.includes('红色盒子'))
  assert.equal(first.noteId, first.note.id)
  assert.equal(first.picked, 0)
  assert.equal(first.card.state, 'locked')
  assert.equal(first.card.picked, 0)

  list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 0)

  const second = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()
  assert.equal(second.note.state, 'draft')
  assert.notEqual(second.note.id, first.note.id)
  assert.equal(second.picked, 1)
  assert.equal(second.card.picked, 1)
  assert.equal((await store.readNotes('demo')).length, 2)

  // Re-initiate the same name+kind: new round, old lock retained until the new pick.
  const round2 = await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing', say: '再认一下',
    options: [{ image: images[2] }, { image: images[3] }],
  })
  assert.equal(round2.card.id, id)
  assert.equal(round2.card.round, 2)
  assert.equal(round2.card.state, 'locked')
  assert.equal(round2.card.picked, 1)
  assert.equal(round2.card.locked.round, 1)
  let stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked.media, `cards/${id}/1/1.png`)
  assert.equal(stored.options[0].media, `cards/${id}/2/0.png`)

  const filmBefore = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(filmBefore.notes.length, 2)

  const newPick = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1, round:2 },
  })).json()
  assert.equal(newPick.card.round, 2)
  assert.equal(newPick.card.locked.round, 2)
  stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked.media, `cards/${id}/2/1.png`)
})

test('cards: withdraw pick (n:null) returns to open and removes its draft note; bad n unchanged', async (t) => {
  const { store, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '小林', kind: 'person',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = (await readCards(store, 'demo'))[0].id

  for (const body of [
    { film: 'demo', id },
    { film: 'demo', id, n: '0' },
    { film: 'demo', id, n: 1.5 },
  ]) {
    const bad = await call(handlers, '/api/clapperboard.card.pick', { method: 'POST', body })
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { error: 'bad_n' })
  }

  const picked = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()
  assert.equal(picked.card.state, 'locked')
  assert.equal((await store.readNotes('demo')).length, 1)

  const withdrawnRes = await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })
  assert.equal(withdrawnRes.status, 200)
  const withdrawn = await withdrawnRes.json()
  assert.equal(withdrawn.id, id)
  assert.equal(withdrawn.note, null)
  assert.equal(withdrawn.noteId, null)
  assert.equal(withdrawn.picked, null)
  assert.equal(withdrawn.card.id, id)
  assert.equal(withdrawn.card.state, 'open')
  assert.equal(withdrawn.card.picked, null)
  assert.equal(withdrawn.card.locked, null)
  assert.deepEqual(await store.readNotes('demo'), [])
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked, null)
  assert.equal(stored.state, 'open')
  const list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].state, 'open')
  assert.equal(list[0].picked, null)

  // Withdrawing an open card is a no-op with the same response shape.
  const again = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })).json()
  assert.equal(again.note, null)
  assert.equal(again.noteId, null)
  assert.equal(again.card.state, 'open')
  assert.equal(again.picked, null)
})

test('cards: withdraw after picking in the next round restores the previous round pick and keeps its note', async (t) => {
  const { store, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = (await readCards(store, 'demo'))[0].id
  const round1 = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  assert.equal(round1.card.locked.round, 1)

  await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing', say: '再认一下',
    options: [{ image: images[2] }, { image: images[3] }],
  })
  const round2 = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1, round:2 },
  })).json()
  assert.equal(round2.card.round, 2)
  assert.equal(round2.card.locked.round, 2)
  assert.equal(round2.card.picked, 1)
  assert.equal((await store.readNotes('demo')).length, 2)

  const res = await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })
  assert.equal(res.status, 200)
  const withdrawn = await res.json()
  assert.equal(withdrawn.id, id)
  assert.equal(withdrawn.note, null)
  assert.equal(withdrawn.noteId, null)
  assert.equal(withdrawn.card.id, id)
  assert.equal(withdrawn.card.state, 'locked')
  assert.equal(withdrawn.card.round, 2)
  assert.equal(withdrawn.card.picked, 0)
  assert.equal(withdrawn.card.locked.round, 1)
  assert.equal(withdrawn.card.locked.n, 0)
  assert.equal(withdrawn.picked, 0)
  assert.deepEqual((await store.readNotes('demo')).map((note) => note.id), [round1.noteId])
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.locked.media, `cards/${id}/1/0.png`)
  assert.equal(stored.state, 'locked')
  const list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 0)
  assert.equal(list[0].locked.round, 1)

  // Withdrawing once more goes back to open and removes the previous round's draft note too.
  const back = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })).json()
  assert.equal(back.card.state, 'open')
  assert.equal(back.card.picked, null)
  assert.deepEqual(await store.readNotes('demo'), [])
})

function userEvent(seq, text) {
  return {
    type: 'user/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

test('cards: withdraw refuses 409 already_sent when the pick note went out; card stays locked', async (t) => {
  const { store, controller, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '小林', kind: 'person',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = (await readCards(store, 'demo'))[0].id
  const picked = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  controller.bySession.s1 = [userEvent(4, `[Clapperboard 意见 ${picked.noteId}]`)]

  const res = await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { code: 'already_sent' })
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, picked.noteId)
  assert.equal(notes[0].state, 'sent')
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.state, 'locked')
  assert.equal(stored.locked.round, 1)
  assert.equal(stored.locked.n, 0)
  assert.equal(stored.picked, 0)
  const list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].picked, 0)
})

test('cards: withdraw refuses 409 when the pick note already has a director answer (noteWasSent)', async (t) => {
  const { store, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '小林', kind: 'person',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const id = (await readCards(store, 'demo'))[0].id
  const picked = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()
  const notes = await store.readNotes('demo')
  notes[0].answer = { verdict: 'fixed', text: '收到', version: 'v01', at: new Date().toISOString() }
  await store.writeNotes('demo', notes)

  const res = await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { code: 'already_sent' })
  assert.equal((await store.readNotes('demo'))[0].id, picked.noteId)
  const stored = (await readCards(store, 'demo'))[0]
  assert.equal(stored.state, 'locked')
  assert.equal(stored.locked.round, 1)
  assert.equal(stored.locked.n, 1)
})

test('cards: clapperboard_film (no args) lists locked cards, sample picks and answered question choices with absolute paths', async (t) => {
  const { store, byName, images } = await fixture(t)
  // locked card
  await addCards(store, 'demo', {
    name: '小林', kind: 'person',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  const cardId = (await readCards(store, 'demo'))[0].id
  await call(createRouteHandlers({ store, getController: () => null }), '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id: cardId, n: 1 },
  })
  // picked sample wall
  await addSampleWall(store, 'demo', {
    shot: 'b', kind: '画风',
    items: [{ label: '冷一点', image: images[0] }, { label: '暖一点', image: images[1] }],
  })
  const wall = (await readSamples(store, 'demo'))[0]
  await pickSample(store, 'demo', wall.id, [0])
  // answered question with an image option
  const dir = store.filmDir('demo')
  await mkdir(join(dir, 'decide', 'v01'), { recursive: true })
  await writeFile(join(dir, 'decide', 'v01', 'opt.jpg'), Buffer.from(TINY_JPEG_B64, 'base64'))
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{
      id: 'd1', q: '选哪张', assume: 1, blocking: false,
      options: [
        { label: '图 A', hasImage: true, image: 'decide/v01/opt.jpg' },
        { label: '图 B', hasImage: false },
      ],
    }],
  })])
  await store.decide('demo', { version: 'v01', id: 'd1', answer: '图 A' })

  const view = () => byName.clapperboard_film.execute({}, { agent: { id: 's1' } })
  const draft = await view()
  assert.doesNotMatch(draft.text, /小林|冷一点|图 A/)
  const blocked = await byName.clapperboard_notes.execute({ action:'list', film:'demo', state:'draft' })
  assert.match(blocked.text, /尚未发送/)
  assert.doesNotMatch(blocked.text, /小林|冷一点|图 A/)
  const notes = await store.readNotes('demo')
  await store.writeNotes('demo', notes.map(n => ({ ...n, state:'sent', sentAt:new Date().toISOString() })))
  for (const note of notes) {
    const res = await store.updateNote('demo', note.id, { followup:{version:'v01',comment:'还没发的追评'} })
    assert.equal(res.error, undefined)
  }
  const afterFollowup = await view()
  assert.match(afterFollowup.text, /图 A/)
  assert.match(afterFollowup.text, /小林/)
  assert.match(afterFollowup.text, /冷一点/)
  assert.doesNotMatch(afterFollowup.text, /还没发的追评/)
  await pickSample(store, 'demo', wall.id, [1])
  await store.decide('demo', { version:'v01', id:'d1', answer:'图 B' })
  await call(createRouteHandlers({ store, getController: () => null }), '/api/clapperboard.card.pick', {
    method: 'POST', body: { film:'demo', id:cardId, n:0 },
  })
  const out = await view()
  assert.doesNotMatch(out.text, /暖一点|图 B/)
  const cardAbs = join(store.filmDir('demo'), `cards/${cardId}/1/1.png`)
  const sampleAbs = join(store.filmDir('demo'), 'samples', wall.id, '0.png')
  const decisionAbs = join(dir, 'decide', 'v01', 'opt.jpg')
  assert.ok(out.text.includes('认可过的画面'))
  assert.ok(out.text.includes(cardAbs))
  assert.ok(out.text.includes('小林'))
  assert.ok(existsSync(cardAbs))
  assert.ok(out.text.includes(sampleAbs))
  assert.ok(out.text.includes('冷一点'))
  assert.ok(out.text.includes(decisionAbs))
  assert.ok(out.text.includes('选哪张'))
  assert.ok(out.text.includes('图 A'))
})

test('cards: public locked view carries noteId; legacy locked without noteId omits it', async (t) => {
  const { store, handlers, images } = await fixture(t)
  await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[0] }, { image: images[1] }],
  })
  let list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  const id = list[0].id
  const first = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 0 },
  })).json()
  assert.equal(first.card.locked.noteId, first.noteId)
  assert.equal((await call(handlers, '/api/clapperboard.card.pick', {
    method:'POST',body:{film:'demo',id,n:1,expected:null},
  })).status,409)
  list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.deepEqual(list[0].locked, { n: 0, round: 1, noteId: first.noteId })

  const second = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: 1 },
  })).json()
  assert.equal(second.card.locked.noteId, second.noteId)
  const check=id=>call(handlers,'/api/clapperboard.composer.check',{method:'POST',body:{film:'demo',id,kind:'note',rev:0}})
  assert.equal((await check(first.noteId)).status,409)
  assert.equal((await check(second.noteId)).status,200)
  const withdrawn = await (await call(handlers, '/api/clapperboard.card.pick', {
    method: 'POST', body: { film: 'demo', id, n: null },
  })).json()
  assert.equal(withdrawn.card.locked.noteId, first.noteId)
  assert.equal((await check(first.noteId)).status,200)
  list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].locked.noteId, first.noteId)

  // Old cards.json locked entries have no noteId: still read normally, key simply absent.
  const raw = JSON.parse(await readFile(join(store.filmDir('demo'), 'cards.json'), 'utf8'))
  delete raw.cards[0].locked.noteId
  await writeFile(join(store.filmDir('demo'), 'cards.json'), JSON.stringify(raw, null, 2) + '\n')
  list = await (await call(handlers, '/api/clapperboard.cards', { query: { film: 'demo' } })).json()
  assert.equal(list[0].state, 'locked')
  assert.equal(list[0].locked.n, 0)
  assert.equal(list[0].locked.round, 1)
  assert.equal(Object.prototype.hasOwnProperty.call(list[0].locked, 'noteId'), false)
})
