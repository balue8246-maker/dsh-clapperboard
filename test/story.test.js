import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { addStory, readStoryDoc, writeStoryDoc } from '../host/story.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

function makeEvents() {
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
      return { records: all.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
    },
  }
}

function userEvent(seq, text) {
  return {
    type: 'user/message',
    seq,
    time: Date.UTC(2026, 0, 1) + seq * 1000,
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

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = makeEvents()
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const srcDir = join(dir, 'src')
  await mkdir(srcDir, { recursive: true })
  const images = []
  for (let i = 0; i < 3; i++) {
    const path = join(srcDir, `sketch-${i}.png`)
    await writeFile(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, i, 9, 9, 9]))
    images.push(path)
  }
  return { dir, store, controller, handlers, byName, images }
}

test('story: case-only keys retain distinct images and inherited old paths still work', async (t) => {
  const { store, handlers, images } = await fixture(t)
  const legacy = 'story/1/old.png'
  await store.atomicWrite(join(store.filmDir('demo'), legacy), await readFile(images[2]))
  await writeStoryDoc(store, 'demo', { latestRev: 1, revisions: [{ rev: 1, cards: [{ key: 'old', line: '旧图', image: legacy }] }] })
  const keys = ['A', 'a', 'old']
  const cards = keys.map((key, i) => ({ key, line: key, image: i < 2 ? images[i] : null }))
  assert.equal((await addStory(store, 'demo', { cards })).rev, 2)
  const saved = (await readStoryDoc(store, 'demo')).revisions[1].cards
  assert.notEqual(saved[0].image.toLowerCase(), saved[1].image.toLowerCase())
  assert.equal(saved[2].image, legacy)
  for (const [i, key] of keys.entries()) {
    const media = await call(handlers, '/api/clapperboard.story.media', { query: { film: 'demo', rev: '2', key } })
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), await readFile(images[i]))
  }
})

test('story: tool delivers cards, copies sketches, GET story and media work; invalid rows rejected', async (t) => {
  const { store, handlers, byName, images } = await fixture(t)
  const tool = byName.clapperboard_story
  const unbound = await tool.execute({ cards: [{ line: '一' }] }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))

  const out = await tool.execute({
    say: '先排三拍',
    cards: [
      { key: 'open', line: '开场：夜里一条空街', image: images[0] },
      { line: '主角走进画面' },
      { key: 'end', line: '灯灭了', image: images[1] },
    ],
  }, { agent: { id: 's1' } })
  assert.ok(out.text.includes('已交第 1 排故事卡'))
  assert.ok(out.text.includes('3 张'))
  assert.ok(out.text.includes('open'))
  assert.ok(out.text.includes('end'))

  const story = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(story.rev, 1)
  assert.equal(story.say, '先排三拍')
  assert.equal(story.cards.length, 3)
  assert.equal(story.cards[0].key, 'open')
  assert.equal(story.cards[0].line, '开场：夜里一条空街')
  assert.equal(story.cards[0].hasImage, true)
  assert.equal(story.cards[1].hasImage, false)
  assert.match(story.cards[1].key, /^[a-z0-9][a-z0-9._-]*$/i)
  assert.equal(story.changes, null)
  assert.ok(!JSON.stringify(story).includes(images[0]))

  const media = await call(handlers, '/api/clapperboard.story.media', {
    query: { film: 'demo', rev: '1', key: 'open' },
  })
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), await readFile(images[0]))
  const noMedia = await call(handlers, '/api/clapperboard.story.media', {
    query: { film: 'demo', rev: '1', key: story.cards[1].key },
  })
  assert.equal(noMedia.status, 404)
  assert.deepEqual(await noMedia.json(), { error: 'no_media' })
  const noCard = await call(handlers, '/api/clapperboard.story.media', {
    query: { film: 'demo', rev: '1', key: 'nope' },
  })
  assert.equal(noCard.status, 404)
  assert.deepEqual(await noCard.json(), { error: 'no_card' })

  const empty = await tool.execute({ cards: [] }, { agent: { id: 's1' } })
  assert.ok(empty.text.includes('1 到 40 张'))
  const tooMany = await tool.execute({ cards: Array.from({ length: 41 }, (_, i) => ({ line: `第${i}拍` })) }, { agent: { id: 's1' } })
  assert.ok(tooMany.text.includes('1 到 40 张'))
  const noLine = await tool.execute({ cards: [{ key: 'a', line: '' }] }, { agent: { id: 's1' } })
  assert.ok(noLine.text.includes('line'))
  const dup = await tool.execute({ cards: [{ key: 'a', line: '一' }, { key: 'a', line: '二' }] }, { agent: { id: 's1' } })
  assert.ok(dup.text.includes('重复'))
  const badMedia = await tool.execute({ cards: [{ line: '一', image: join(images[0], '..', 'missing.png') }] }, { agent: { id: 's1' } })
  assert.ok(badMedia.text.includes('读不到'))
  assert.equal((await readStoryDoc(store, 'demo')).revisions.length, 1)
})

test('story: second delivery keeps keys and inherits unchanged sketch; old rev media still readable', async (t) => {
  const { store, handlers, byName, images } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '第一拍', image: images[0] }, { key: 'b', line: '第二拍', image: images[1] }],
  }, { agent: { id: 's1' } })
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '第一拍改了字' }, { key: 'c', line: '新的一拍', image: images[2] }],
  }, { agent: { id: 's1' } })
  const story = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(story.rev, 2)
  assert.deepEqual(story.cards.map((card) => card.key), ['a', 'c'])
  assert.equal(story.cards[0].line, '第一拍改了字')
  assert.equal(story.cards[0].hasImage, true)
  const old = await call(handlers, '/api/clapperboard.story.media', { query: { film: 'demo', rev: '1', key: 'b' } })
  assert.equal(old.status, 200)
  const inherited = await call(handlers, '/api/clapperboard.story.media', { query: { film: 'demo', rev: '2', key: 'a' } })
  assert.equal(inherited.status, 200)
  assert.deepEqual(Buffer.from(await inherited.arrayBuffer()), await readFile(images[0]))
})

test('story: arrange saves draft with order/deletions/gaps; clear removes it', async (t) => {
  const { handlers, byName, store } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [
      { key: 'a', line: '第一拍' },
      { key: 'b', line: '第二拍' },
      { key: 'c', line: '第三拍' },
    ],
  }, { agent: { id: 's1' } })

  const badOrder = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['a', 'nope'], gaps: [] },
  })
  assert.equal(badOrder.status, 400)
  assert.deepEqual(await badOrder.json(), { error: 'bad_order' })
  const badGaps = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['a'], gaps: [{ after: 'nope' }] },
  })
  assert.equal(badGaps.status, 400)
  assert.deepEqual(await badGaps.json(), { error: 'bad_gaps' })

  const arranged = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST',
    body: { film: 'demo', rev: 1, order: ['c', 'a'], gaps: [{ after: null }, { after: 'c' }] },
  })
  assert.equal(arranged.status, 200)
  const arrangedBody = await arranged.json()
  assert.ok(arrangedBody.id)
  assert.equal(Object.keys(arrangedBody).length, 1)

  const story = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(story.changes.id, arrangedBody.id)
  const check = () => call(handlers, '/api/clapperboard.composer.check', {method:'POST',body:{film:'demo',kind:'story',id:arrangedBody.id,rev:1}})
  assert.equal((await check()).status, 200)
  assert.equal(story.changes.rev, 1)
  assert.deepEqual(story.changes.order, ['c', 'a'])
  assert.deepEqual(story.changes.gaps, [{ after: null }, { after: 'c' }])

  const cleared = await call(handlers, '/api/clapperboard.story.clear', { method: 'POST', body: { film: 'demo' } })
  assert.equal(cleared.status, 200)
  assert.deepEqual(await cleared.json(), { cleared: true })
  assert.equal((await check()).status, 409)
  const after = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(after.changes, null)
  assert.equal((await readStoryDoc(store, 'demo')).arrangement, null)
})

test('story: marker reconciles draft to sent, notes list explains changes in plain words, next story or publish marks done', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [
      { key: 'a', line: '开场空街' },
      { key: 'b', line: '主角进门' },
      { key: 'c', line: '灯灭了' },
    ],
  }, { agent: { id: 's1' } })
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST',
    body: { film: 'demo', rev: 1, order: ['c', 'a'], gaps: [{ after: 'c' }, { after: null }] },
  })).json()

  controller.bySession.s1 = [userEvent(5, `排好了\nclapperboard-story:${arranged.id}\n发你了`)]
  const story = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(story.changes.id, arranged.id)
  assert.equal(story.changes.state, 'sent')
  assert.deepEqual(story.changes.order, ['c', 'a'])
  const doc = await readStoryDoc(store, 'demo')
  assert.equal(doc.arrangement.state, 'sent')
  assert.equal(doc.arrangement.sentSeq, 5)
  assert.equal(doc.arrangement.sentAt, new Date(Date.UTC(2026, 0, 1) + 5000).toISOString())

  const listed = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo', state: 'sent' }, { agent: { id: 's1' } })
  assert.ok(listed.text.includes('故事卡改动'))
  assert.ok(listed.text.includes(arranged.id))
  assert.ok(listed.text.includes('「灯灭了」'))
  assert.ok(listed.text.includes('→'))
  assert.ok(listed.text.includes('删了'))
  assert.ok(listed.text.includes('「主角进门」'))
  assert.ok(listed.text.includes('在「灯灭了」和「开场空街」之间'))
  assert.ok(listed.text.includes('在最前面'))

  // Director delivers a new story row -> arrangement is done and no longer listed.
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '新开场' }, { key: 'b', line: '主角进门' }, { key: 'c', line: '天亮了' }],
  }, { agent: { id: 's1' } })
  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'done')
  const listedAfter = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo', state: 'sent' }, { agent: { id: 's1' } })
  assert.ok(!listedAfter.text.includes('故事卡改动'))
})

test('story: GET story changes reports draft, sent until the director redelivers, then none', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '一' }, { key: 'b', line: '二' }, { key: 'c', line: '三' }],
  }, { agent: { id: 's1' } })

  const before = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(before.changes, null)

  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['c', 'a'], gaps: [{ after: 'c' }] },
  })).json()
  const draft = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.deepEqual(draft.changes, {
    id: arranged.id,
    rev: 1,
    state: 'draft',
    order: ['c', 'a'],
    gaps: [{ after: 'c' }],
    at: draft.changes.at,
  })
  assert.equal(typeof draft.changes.at, 'string')

  controller.bySession.s1 = [userEvent(7, `排好了\nclapperboard-story:${arranged.id}`)]
  const sent = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.deepEqual(sent.changes, {
    id: arranged.id,
    rev: 1,
    state: 'sent',
    order: ['c', 'a'],
    gaps: [{ after: 'c' }],
    at: draft.changes.at,
  })

  // The director delivers a new row: rev changes, the sent change is no longer returned.
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '新一' }, { key: 'b', line: '新二' }],
  }, { agent: { id: 's1' } })
  const after = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(after.rev, 2)
  assert.equal(after.changes, null)
  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'done')
})

test('story: director redelivery clears a draft arrangement; identical redelivery keeps it; old rev arrange rejected', async (t) => {
  const { store, handlers, byName } = await fixture(t)
  const deliver = (cards, say) => byName.clapperboard_story.execute(
    { cards, ...(say === undefined ? {} : { say }) },
    { agent: { id: 's1' } },
  )
  await deliver([{ key: 'a', line: '一' }, { key: 'b', line: '二' }], '第一排')
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['b', 'a'], gaps: [] },
  })).json()
  const draft = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(draft.changes.id, arranged.id)
  assert.equal(draft.changes.state, 'draft')

  // New row (rev changes): the unsent draft is cleared too.
  await deliver([{ key: 'a', line: '新一' }, { key: 'c', line: '新三' }], '第二排')
  const afterNewRow = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(afterNewRow.rev, 2)
  assert.equal(afterNewRow.changes, null)
  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'done')

  // Old rev cannot be arranged again after the row moved on.
  const oldRev = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['b', 'a'], gaps: [] },
  })
  assert.equal(oldRev.status, 404)
  assert.deepEqual(await oldRev.json(), { error: 'no_story' })

  // Identical redelivery (same content) keeps the same rev and leaves a draft alone.
  const arranged2 = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 2, order: ['c', 'a'], gaps: [{ after: null }] },
  })).json()
  const beforeSame = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(beforeSame.changes.id, arranged2.id)
  await deliver([{ key: 'a', line: '新一' }, { key: 'c', line: '新三' }], '第二排')
  const afterSame = await (await call(handlers, '/api/clapperboard.story', { query: { film: 'demo' } })).json()
  assert.equal(afterSame.rev, 2)
  assert.equal(afterSame.changes.id, arranged2.id)
  assert.equal(afterSame.changes.state, 'draft')
})

test('story: successful publish marks a sent arrangement done', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({ cards: [{ key: 'a', line: '一' }, { key: 'b', line: '二' }] }, { agent: { id: 's1' } })
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['b', 'a'], gaps: [] },
  })).json()
  controller.bySession.s1 = [userEvent(3, `clapperboard-story:${arranged.id}`)]
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'sent')

  const work = join(store.filmsRoot, '..', 'work-story')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'video.mp4'), { color: 'blue', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = join(work, 'delivery.json')
  await writeFile(delivery, JSON.stringify({ label: 'v02', video, timeline, say: '', changed: [], open: [], decide: [], gates: [], answers: [] }))
  const result = await publishDelivery(store, 'demo', delivery)
  assert.equal(result.error, undefined)
  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'done')
})

test('story: sent arrangement rejects clear and another arrange with 409 already_sent; notes list keeps showing it', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '一' }, { key: 'b', line: '二' }, { key: 'c', line: '三' }],
  }, { agent: { id: 's1' } })
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['c', 'a'], gaps: [] },
  })).json()

  // Send marker is in the session but the page never refreshed: clear reconciles first and refuses.
  controller.bySession.s1 = [userEvent(5, `排好了\nclapperboard-story:${arranged.id}`)]
  const cleared = await call(handlers, '/api/clapperboard.story.clear', { method: 'POST', body: { film: 'demo' } })
  assert.equal(cleared.status, 409)
  assert.deepEqual(await cleared.json(), { code: 'already_sent' })
  const rearranged = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['a', 'c'], gaps: [] },
  })
  assert.equal(rearranged.status, 409)
  assert.deepEqual(await rearranged.json(), { code: 'already_sent' })

  const doc = await readStoryDoc(store, 'demo')
  assert.equal(doc.arrangement.id, arranged.id)
  assert.equal(doc.arrangement.state, 'sent')
  assert.deepEqual(doc.arrangement.order, ['c', 'a'])

  const listed = await byName.clapperboard_notes.execute(
    { action: 'list', film: 'demo', state: 'sent' },
    { agent: { id: 's1' } },
  )
  assert.ok(listed.text.includes('故事卡改动'))
  assert.ok(listed.text.includes(arranged.id))
  assert.ok(listed.text.includes('「三」'))
})

test('story: clear and arrange reconcile first; unreadable session returns 503 try_again without touching the draft', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '一' }, { key: 'b', line: '二' }],
  }, { agent: { id: 's1' } })
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['b', 'a'], gaps: [] },
  })).json()

  controller.errors.add('s1')
  const cleared = await call(handlers, '/api/clapperboard.story.clear', { method: 'POST', body: { film: 'demo' } })
  assert.equal(cleared.status, 503)
  assert.deepEqual(await cleared.json(), { code: 'try_again' })
  const rearranged = await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['a', 'b'], gaps: [] },
  })
  assert.equal(rearranged.status, 503)
  assert.deepEqual(await rearranged.json(), { code: 'try_again' })
  let doc = await readStoryDoc(store, 'demo')
  assert.equal(doc.arrangement.id, arranged.id)
  assert.equal(doc.arrangement.state, 'draft')
  assert.deepEqual(doc.arrangement.order, ['b', 'a'])

  controller.errors.delete('s1')
  const clearedAgain = await call(handlers, '/api/clapperboard.story.clear', { method: 'POST', body: { film: 'demo' } })
  assert.equal(clearedAgain.status, 200)
  assert.deepEqual(await clearedAgain.json(), { cleared: true })
  doc = await readStoryDoc(store, 'demo')
  assert.equal(doc.arrangement, null)
})

test('story: publish reconciles a sent arrangement before marking it done even when the page never refreshed', async (t) => {
  const { store, controller, handlers, byName } = await fixture(t)
  await byName.clapperboard_story.execute({
    cards: [{ key: 'a', line: '一' }, { key: 'b', line: '二' }],
  }, { agent: { id: 's1' } })
  const arranged = await (await call(handlers, '/api/clapperboard.story.arrange', {
    method: 'POST', body: { film: 'demo', rev: 1, order: ['b', 'a'], gaps: [] },
  })).json()
  controller.bySession.s1 = [userEvent(3, `clapperboard-story:${arranged.id}`)]

  const work = join(store.filmsRoot, '..', 'work-story-publish')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'video.mp4'), { color: 'blue', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = join(work, 'delivery.json')
  await writeFile(delivery, JSON.stringify({
    label: 'v02', video, timeline, say: '', changed: [], open: [], decide: [], gates: [], answers: [],
  }))

  assert.equal((await readStoryDoc(store, 'demo')).arrangement.state, 'draft')
  const published = await byName.clapperboard_publish.execute(
    { film: 'demo', delivery },
    { agent: { id: 's1' } },
  )
  assert.ok(published.text.includes('已交片 demo · v02'))
  const doc = await readStoryDoc(store, 'demo')
  assert.equal(doc.arrangement.id, arranged.id)
  assert.equal(doc.arrangement.state, 'done')
  const listed = await byName.clapperboard_notes.execute(
    { action: 'list', film: 'demo', state: 'sent' },
    { agent: { id: 's1' } },
  )
  assert.ok(!listed.text.includes('故事卡改动'))
})
