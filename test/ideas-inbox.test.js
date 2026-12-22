import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { readInbox } from '../host/inbox.js'
import { sendDrafts } from '../host/director.js'
import { setStatus } from '../host/status.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo, TINY_JPEG_B64 } from './helpers.js'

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

function fakeController(overrides = {}) {
  const prompts = []
  const controller = {
    prompts,
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    async list() { return { items: this.sessions } },
    async state({ sessionId }) {
      const listed = this.sessions.find((item) => item.sessionId === sessionId)
      return { running: listed ? Boolean(listed.running) : false, pendingInput: [] }
    },
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(args) { prompts.push(args); return { accepted: true } },
    ...overrides,
  }
  return controller
}

async function fixture(t, { withMedia = false } = {}) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const jpg = join(work, 'now.jpg')
  await writeFile(jpg, Buffer.from(TINY_JPEG_B64, 'base64'))
  const png = join(work, 'proposed.png')
  await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
  const video = makeVideo(join(work, 'proposed.mp4'), { color: 'blue', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  if (withMedia) {
    await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4' })])
    await store.writeShots('demo', 'v01', minimalShots())
    await mkdir(join(store.filmDir('demo'), 'media'), { recursive: true })
    const source = makeVideo(join(work, 'v01.mp4'), { color: 'red', frames: 24 })
    await writeFile(store.mediaPath('demo', 'v01'), await readFile(source))
  }
  const controller = fakeController()
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  return { dir, work, store, controller, handlers, tools, byName, jpg, png, video, timeline }
}

async function publish(t, fx, overrides = {}) {
  const path = join(fx.work, `delivery-${Math.random().toString(36).slice(2)}.json`)
  await writeFile(path, JSON.stringify({
    film: 'demo', label: 'v01', video: fx.video, timeline: fx.timeline,
    say: '', changed: [], open: [], decide: [], gates: [], answers: [], ...overrides,
  }))
  return await publishDelivery(fx.store, 'demo', path)
}

test('idea tool: creates idea on latest version, fills option 0 from frame screenshot, caps at 3, withdraw', async (t) => {
  const fx = await fixture(t, { withMedia: true })
  const { byName, store, handlers } = fx
  const ideaTool = byName.clapperboard_idea
  const exec = { agent: { id: 's1' } }

  const first = await ideaTool.execute({
    say: '这一镜我想慢慢推近她', shot: 'a', frame: 5, proposed: fx.png,
  }, exec)
  assert.ok(first.text.includes('已加主意'), first.text)
  const versions1 = await store.readVersions('demo')
  const q1 = versions1[0].decide[0]
  assert.equal(q1.kind, 'idea')
  assert.equal(q1.q, '这一镜我想慢慢推近她')
  assert.equal(q1.assume, 0)
  assert.equal(q1.blocking, false)
  assert.deepEqual(q1.at, { shot: 'a', frame: 5 })
  assert.deepEqual(q1.options.map((opt) => opt.label), ['现在这样', '导演想这样'])
  assert.equal(q1.options[0].hasImage, true)
  assert.match(q1.options[0].image, /^decide\/v01\/.*-0\.jpg$/)
  assert.equal(existsSync(store.imageAbs('demo', q1.options[0].image)), true)
  assert.equal(q1.options[1].hasImage, true)
  assert.equal(existsSync(store.imageAbs('demo', q1.options[1].image)), true)
  const media = await call(handlers, '/api/clapperboard.decide.media', {
    query: { film: 'demo', label: 'v01', id: q1.id, n: '0' },
  })
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'image/jpeg')
  assert.ok((await media.arrayBuffer()).byteLength > 0)

  // now image + video proposed
  const second = await ideaTool.execute({
    say: '换一个蓝色调', shot: 'b', proposed: fx.video, now: fx.jpg,
  }, exec)
  assert.ok(second.text.includes('已加主意'))
  const q2 = (await store.readVersions('demo'))[0].decide[1]
  assert.deepEqual(q2.at, { shot: 'b' })
  assert.equal(q2.options[0].hasImage, true)
  assert.equal(q2.options[1].hasVideo, true)
  assert.equal(q2.options[1].hasImage, false)
  assert.match(q2.options[1].video, /^decide\/v01\/.*-1\.mp4$/)
  const inboxWithClip = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.deepEqual(inboxWithClip.items.find((item) => item.id === q2.id).kinds, ['image', 'video'])

  const third = await ideaTool.execute({ say: '再加一个', proposed: fx.png, now: fx.jpg }, exec)
  assert.ok(third.text.includes('已加主意'))
  const q3 = (await store.readVersions('demo'))[0].decide[2]
  assert.equal(q3.at, null)

  // fourth is rejected with the plain-language exact message
  const fourth = await ideaTool.execute({ say: '第四个', proposed: fx.png, now: fx.jpg }, exec)
  assert.ok(fourth.text.includes('这一版已经有三个主意了，挑最要紧的；要换就先用 withdraw 撤掉一个'), fourth.text)
  assert.equal((await store.readVersions('demo'))[0].decide.length, 3)

  // withdraw unanswered frees a slot
  const withdrawn = await ideaTool.execute({ withdraw: q2.id }, exec)
  assert.ok(withdrawn.text.includes('已撤掉主意'), withdrawn.text)
  const q2After = (await store.readVersions('demo'))[0].decide[1]
  assert.equal(q2After.withdrawn, true)
  const fourthRetry = await ideaTool.execute({ say: '换掉第二个', proposed: fx.png, now: fx.jpg }, exec)
  assert.ok(fourthRetry.text.includes('已加主意'), fourthRetry.text)

  // answered idea cannot be withdrawn
  await store.decide('demo', { version: 'v01', id: q1.id, answer: 1 })
  const cannot = await ideaTool.execute({ withdraw: q1.id }, exec)
  assert.ok(cannot.text.includes('已经回答过了，撤不掉'), cannot.text)

  // missing at and missing now is rejected; bad shot rejected
  const fx2 = await fixture(t)
  const okPublish = await publish(t, fx2, { label: 'v01' })
  assert.equal(okPublish.error, undefined)
  const missingVisual = await fx2.byName.clapperboard_idea.execute({ say: '没画面', proposed: fx2.png }, { agent: { id: 's1' } })
  assert.ok(missingVisual.text.includes('没加成主意'), missingVisual.text)
  assert.ok(missingVisual.text.includes('现在这样'), missingVisual.text)
  const badShot = await fx2.byName.clapperboard_idea.execute({ say: '坏镜头', shot: 'zzz', proposed: fx2.png }, { agent: { id: 's1' } })
  assert.ok(badShot.text.includes('镜头号 zzz'), badShot.text)
})

test('delivery decide kind idea: fixed labels/assume/blocking, option 0 screenshot from at, rejects missing visual and fourth idea', async (t) => {
  const fx = await fixture(t)
  const ok = await publish(t, fx, {
    label: 'v01',
    decide: [
      { id: 'new1', kind: 'idea', q: '这一镜慢慢推', at: { shot: 'a', frame: 3 }, options: [{}, { image: fx.png }] },
      { id: 'ask1', q: '选一个', assume: 1, blocking: true, options: [{ label: 'A', image: fx.png }, { label: 'B', image: fx.jpg }] },
    ],
  })
  assert.equal(ok.error, undefined, JSON.stringify(ok))
  const version = (await fx.store.readVersions('demo'))[0]
  const idea = version.decide.find((item) => item.id === 'new1')
  assert.equal(idea.kind, 'idea')
  assert.equal(idea.assume, 0)
  assert.equal(idea.blocking, false)
  assert.deepEqual(idea.at, { shot: 'a', frame: 3 })
  assert.deepEqual(idea.options.map((opt) => opt.label), ['现在这样', '导演想这样'])
  assert.equal(idea.options[0].hasImage, true)
  assert.equal(existsSync(fx.store.imageAbs('demo', idea.options[0].image)), true)
  const ask = version.decide.find((item) => item.id === 'ask1')
  assert.equal(ask.kind, undefined)
  assert.equal(ask.assume, 1)
  assert.equal(ask.blocking, true)

  const missing = await publish(t, fx, {
    label: 'v02',
    decide: [{ id: 'i1', kind: 'idea', q: '没画面', options: [{}, { image: fx.png }] }],
  })
  assert.equal(missing.error, 'bad_decide')
  assert.ok(missing.message.includes('现在这样'))
  assert.ok(missing.message.includes('at'))

  const tooMany = await publish(t, fx, {
    label: 'v03',
    decide: Array.from({ length: 4 }, (_, i) => ({
      id: `i${i}`, kind: 'idea', q: `主意${i}`, at: { shot: 'a' }, options: [{}, { image: fx.png }],
    })),
  })
  assert.equal(tooMany.error, 'bad_decide')
  assert.ok(tooMany.message.includes('这一版已经有三个主意了，挑最要紧的；要换就先用 withdraw 撤掉一个'))
})

test('decide idea answers: 1 drafts opinion with director say + 按这个改, 0 drafts nothing; re-answer replaces draft, new draft after sent; clear', async (t) => {
  const fx = await fixture(t, { withMedia: true })
  const { store, controller, handlers } = fx
  const add = await fx.byName.clapperboard_idea.execute({ say: '这一镜慢慢推近', shot: 'a', proposed: fx.png }, { agent: { id: 's1' } })
  assert.ok(add.text.includes('已加主意'))
  const qid = (await store.readVersions('demo'))[0].decide[0].id

  const ans1 = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 1 },
  })
  assert.equal(ans1.status, 200)
  let note = (await ans1.json()).note
  assert.equal(note.kind, 'decision')
  assert.equal(note.state, 'draft')
  assert.deepEqual(note.decision, { version: 'v01', id: qid, answer: '1' })
  assert.ok(note.comment.includes('这一镜慢慢推近'))
  assert.ok(note.comment.includes('按这个改'))
  assert.equal((await store.readNotes('demo')).length, 1)

  // send the opinion, then changing the answer creates a new draft and keeps the sent one
  const sent = await sendDrafts(store, controller, 'demo')
  assert.equal(sent.sent, 1)
  assert.ok(controller.prompts[0].content[0].text.includes('按这个改'))
  const notesAfterSend = await store.readNotes('demo')
  assert.equal(notesAfterSend[0].state, 'sent')

  const ans0 = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 0 },
  })
  assert.equal(ans0.status, 200)
  assert.equal((await ans0.json()).note, null)
  assert.equal((await store.readNotes('demo')).length, 1)
  assert.equal((await store.readNotes('demo'))[0].state, 'sent')

  // change back to 1 after sent -> a new draft alongside the sent one
  const ans1Again = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: '1' },
  })
  const draft2 = (await ans1Again.json()).note
  assert.equal(draft2.state, 'draft')
  assert.ok(draft2.id !== note.id)
  assert.equal((await store.readNotes('demo')).length, 2)

  // again while draft exists: replaces the draft in place (still 2 notes)
  const ans0Draft = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 0 },
  })
  assert.equal((await ans0Draft.json()).note, null)
  assert.equal((await store.readNotes('demo')).length, 1)
  assert.equal((await store.readNotes('demo'))[0].state, 'sent')

  // clear on only-sent answer: sent stays and reports sent:true
  const clearSent = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid },
  })
  assert.equal(clearSent.status, 200)
  assert.equal((await clearSent.json()).sent, true)
  assert.equal((await store.readNotes('demo')).length, 1)

  // fresh idea: answer 1 -> draft, re-answer 0 -> draft removed, answer 1 -> draft, clear -> sent:false
  const ansFresh1 = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 1 },
  })
  const freshDraft = (await ansFresh1.json()).note
  assert.equal(freshDraft.state, 'draft')
  const clearDraftWithSent = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid },
  })
  // one sent note still exists from earlier
  assert.equal((await clearDraftWithSent.json()).sent, true)
  assert.equal((await store.readNotes('demo')).length, 1)

  // draft-only clear
  await store.writeNotes('demo', [])
  const draftOnly = (await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 1 },
  })).json()).note
  assert.equal(draftOnly.state, 'draft')
  const clearOnly = await call(handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid },
  })
  assert.equal((await clearOnly.json()).sent, false)
  assert.equal((await store.readNotes('demo')).length, 0)

  // ask re-answer: draft replaced, sent kept and a new draft created
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4',
    decide: [{ id: 'ask1', q: '选哪个', options: ['A', 'B'], assume: 0, blocking: true }],
  })])
  const a1 = (await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'ask1', answer: 'A' },
  })).json()).note
  const a2 = (await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'ask1', answer: 'B' },
  })).json()).note
  assert.equal(a2.id, a1.id)
  assert.equal((await store.readNotes('demo')).length, 1)
  const notes = await store.readNotes('demo')
  notes[0].state = 'sent'
  await store.writeNotes('demo', notes)
  const a3 = (await (await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'ask1', answer: 'A' },
  })).json()).note
  assert.notEqual(a3.id, a1.id)
  assert.equal(a3.state, 'draft')
  assert.equal((await store.readNotes('demo')).length, 2)
})

test('inbox: five states, cross-version ordering and fields, changed/open merged, seen/counts, lampQuiet and ignored', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  const v1 = minimalVersion('v01', {
    at: '2026-01-01T00:00:00.000Z',
    changed: [{ shots: ['a'], say: '改好了 a' }],
    open: [{ shots: [], say: '这个做不了' }],
    decide: [
      { id: 'usedIdea', kind: 'idea', q: '换色调', assume: 0, blocking: false, at: { shot: 'a' }, options: [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }] },
      { id: 'unusedIdea', kind: 'idea', q: '不要这个', assume: 0, blocking: false, options: [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }] },
      { id: 'withdrawnIdea', kind: 'idea', q: '撤了', assume: 0, blocking: false, options: [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }] },
      { id: 'oldAskAssumed', q: '不挡的建议题', options: ['A', 'B'], assume: 1, blocking: false },
      { id: 'oldBlockingAsk', q: '上一版没答的必须题', options: ['A', 'B'], assume: 0, blocking: true },
    ],
  })
  v1.decide[2].withdrawn = true
  const v2 = minimalVersion('v02', {
    at: '2026-02-01T00:00:00.000Z',
    changed: [{ shots: [], say: '新改的一处' }],
    open: [{ shots: ['b'], say: '这一处待定' }],
    decide: [
      { id: 'newIdea', kind: 'idea', q: '新主意', assume: 0, blocking: false, at: { shot: 'b', frame: 15 }, options: [{ label: '现在这样', hasImage: true, image: 'decide/v02/x-0.jpg' }, { label: '导演想这样', hasImage: true, image: 'decide/v02/x-1.jpg' }] },
      { id: 'blockingAsk', q: '必须定的', options: ['A', 'B'], assume: 0, blocking: true },
    ],
  })
  await store.writeVersions('demo', [v1, v2])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  await store.writeNotes('demo', [
    { id: 'n1', film: 'demo', version: 'v02', kind: 'decision', state: 'sent', comment: 'B', decision: { version: 'v02', id: 'blockingAsk', answer: 'B' }, decisionAt: '2026-02-02T00:00:00.000Z', by: 'owner', created: '2026-02-02T00:00:00.000Z' },
    { id: 'n2', film: 'demo', version: 'v01', kind: 'decision', state: 'sent', comment: '1', decision: { version: 'v01', id: 'usedIdea', answer: '1' }, decisionAt: '2026-01-02T00:00:00.000Z', by: 'owner', created: '2026-01-02T00:00:00.000Z' },
    { id: 'n3', film: 'demo', version: 'v01', kind: 'decision', state: 'sent', comment: '0', decision: { version: 'v01', id: 'unusedIdea', answer: '0' }, decisionAt: '2026-01-03T00:00:00.000Z', by: 'owner', created: '2026-01-03T00:00:00.000Z' },
  ])
  // ack: v01 changed ok, v01 open noted, v02 open ok; v02 changed unchecked
  await call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v01', kind: 'changed', index: 0, state: 'ok' } })
  await call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v01', kind: 'open', index: 0, state: 'noted' } })
  await call(handlers, '/api/clapperboard.ack', { method: 'POST', body: { film: 'demo', version: 'v02', kind: 'open', index: 0, state: 'ok' } })

  const inboxRes = await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })
  assert.equal(inboxRes.status, 200)
  const inbox = await inboxRes.json()
  assert.equal(inbox.quiet, false)
  assert.ok(Array.isArray(inbox.items))
  // newest version first
  const versionsInOrder = inbox.items.map((item) => item.version)
  const lastV2 = versionsInOrder.lastIndexOf('v02')
  const firstV1 = versionsInOrder.indexOf('v01')
  assert.ok(lastV2 < firstV1, 'v02 items precede v01 items')
  for (const item of inbox.items) {
    for (const key of ['id', 'version', 'versionAt', 'kind', 'say', 'at', 'images', 'kinds', 'state', 'mustNod', 'seen', 'answeredAt']) {
      assert.ok(Object.prototype.hasOwnProperty.call(item, key), `item has ${key}`)
    }
  }
  const find = (version, id) => inbox.items.find((item) => item.version === version && item.id === id)
  assert.equal(find('v01', 'usedIdea').state, 'used')
  assert.equal(find('v01', 'usedIdea').answeredAt, '2026-01-02T00:00:00.000Z')
  assert.equal(find('v01', 'unusedIdea').state, 'unused')
  assert.equal(find('v01', 'withdrawnIdea').state, 'withdrawn')
  assert.equal(find('v01', 'oldAskAssumed').kind, 'ask')
  assert.equal(find('v01', 'oldAskAssumed').state, 'assumed') // newer version delivered
  assert.equal(find('v01', 'oldAskAssumed').mustNod, false)
  // a must-nod question he never answered stops asking once a newer cut exists: the director went on with the suggestion
  assert.equal(find('v01', 'oldBlockingAsk').state, 'assumed')
  assert.equal(find('v01', 'oldBlockingAsk').mustNod, false)
  assert.equal(find('v02', 'newIdea').state, 'new')
  // every address has a kind next to it, so the page can tell a clip from a still
  for (const item of inbox.items) assert.equal(item.kinds.length, item.images.length)
  assert.deepEqual(find('v02', 'newIdea').kinds, ['image', 'image'])
  assert.equal(find('v02', 'newIdea').kind, 'idea')
  assert.deepEqual(find('v02', 'newIdea').at, { shot: 'b', frame: 15 })
  assert.equal(find('v02', 'newIdea').mustNod, false)
  assert.equal(find('v02', 'blockingAsk').state, 'used') // answered via note above
  assert.equal(find('v02', 'blockingAsk').mustNod, false)
  // changed/open merged, state driven by ack
  const v1Changed = inbox.items.find((item) => item.version === 'v01' && item.kind === 'changed')
  const v1Open = inbox.items.find((item) => item.version === 'v01' && item.kind === 'open')
  const v2Changed = inbox.items.find((item) => item.version === 'v02' && item.kind === 'changed')
  const v2Open = inbox.items.find((item) => item.version === 'v02' && item.kind === 'open')
  assert.equal(v1Changed.state, 'used')
  assert.equal(v1Open.state, 'unused')
  assert.equal(v2Changed.state, 'new')
  assert.equal(v2Open.state, 'used')
  assert.equal(v1Changed.say, '改好了 a')
  assert.deepEqual(v1Changed.at, { shot: 'a' })
  assert.equal(v1Changed.images.length, 1)
  assert.ok(v1Changed.images[0].includes('/api/clapperboard.thumb?film=demo&version=v01&shot=a'))
  assert.ok(v1Changed.answeredAt)
  assert.equal(v2Changed.answeredAt, null)
  // idea images are direct addresses
  assert.equal(find('v02', 'newIdea').images.length, 2)
  assert.ok(find('v02', 'newIdea').images[0].includes('/api/clapperboard.decide.media?'))

  // counts.lamp counts what still waits on his answer (UX-PLAN-1220): new ideas, changes, replies and questions.
  // Something he was only told (open), a choice made for him (assumed), handled and withdrawn ones never count,
  // and looking at an item does not change the number.
  const lit = (list) => list.filter((item) => item.state === 'new' && item.kind !== 'open')
  let filmsBody = await (await call(handlers, '/api/clapperboard.films')).json()
  let row = filmsBody.films.find((film) => film.id === 'demo')
  assert.equal(row.counts.lamp, lit(inbox.items).length)
  assert.ok(lit(inbox.items).length < inbox.items.length)
  assert.equal(row.counts.mustNod, 0)
  assert.equal(row.lampQuiet, false)
  assert.equal(row.counts.waiting, row.counts.review + row.counts.decide + row.counts.changed + row.counts.open)

  // add an unanswered blocking ask on latest version for mustNod
  v2.decide.push({ id: 'blockingNew', q: '还要点头', options: ['A', 'B'], assume: 0, blocking: true })
  await store.writeVersions('demo', [v1, v2])
  const inbox2 = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox2.items.find((item) => item.id === 'blockingNew').mustNod, true)
  row = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(row.counts.mustNod, 1)
  assert.equal(row.counts.lamp, lit(inbox2.items).length)

  // looking at a must-nod question does not put the lamp out: it stays counted until he answers
  const nodSeen = await call(handlers, '/api/clapperboard.inbox.seen', { method: 'POST', body: { film: 'demo', ids: ['blockingNew'] } })
  assert.equal(nodSeen.status, 200)
  const afterNodSeen = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(afterNodSeen.counts.mustNod, 1)
  assert.equal(afterNodSeen.counts.lamp, row.counts.lamp)
  assert.equal((await nodSeen.json()).lamp, row.counts.lamp)

  // inbox.seen marks ids; counts.lamp does not move (only an answer changes it)
  const beforeLamp = row.counts.lamp
  const ids = lit(inbox2.items).filter((item) => !item.mustNod).slice(0, 2).map((item) => item.id)
  assert.equal(ids.length, 2)
  const seenRes = await call(handlers, '/api/clapperboard.inbox.seen', { method: 'POST', body: { film: 'demo', ids } })
  assert.equal(seenRes.status, 200)
  const seenBody = await seenRes.json()
  assert.equal(seenBody.lamp, beforeLamp)
  row = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(row.counts.lamp, beforeLamp)
  const inbox3 = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox3.items.filter((item) => item.seen).length, ids.length + 1) // plus the must-nod one looked at above

  // lampQuiet switch and consecutive ignored (quiet = lampQuiet OR ignored >= 2)
  const upd = await call(handlers, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'demo', lampQuiet: true } })
  assert.equal(upd.status, 200)
  const updBody = await upd.json()
  assert.equal(updBody.film.lampQuiet, true)
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, true)
  await call(handlers, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'demo', lampQuiet: false } })
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, false)
  const ign1 = await (await call(handlers, '/api/clapperboard.inbox.ignored', { method: 'POST', body: { film: 'demo' } })).json()
  assert.equal(ign1.ignored, 1)
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, false)
  const ign2 = await (await call(handlers, '/api/clapperboard.inbox.ignored', { method: 'POST', body: { film: 'demo' } })).json()
  assert.equal(ign2.ignored, 2)
  assert.equal(ign2.quiet, true)
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, true)
  // any answer clears ignored
  const ans = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v02', id: 'newIdea', answer: 1 },
  })
  assert.equal(ans.status, 200)
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, false)

  // turning the switch back on forgets that he ignored the bubbles
  await call(handlers, '/api/clapperboard.inbox.ignored', { method: 'POST', body: { film: 'demo' } })
  await call(handlers, '/api/clapperboard.inbox.ignored', { method: 'POST', body: { film: 'demo' } })
  assert.equal((await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()).quiet, true)
  await call(handlers, '/api/clapperboard.film.update', { method: 'POST', body: { film: 'demo', lampQuiet: false } })
  const back = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(back.quiet, false)
})

test('inbox: director replies to his notes appear as reply items and replace the same-shot changed line', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-02-01T00:00:00.000Z', changed: [{ shots: ['a'], say: '提亮了脸' }, { shots: ['b'], say: '顺手修了 b' }] }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  const reply = (text, shots) => ({ text, version: 'v02', shots, at: '2026-02-01T00:00:01.000Z' })
  await store.writeNotes('demo', [
    { id: 'nreview', version: 'v01', kind: 'frame', frame: 5, shot: { id: 'a' }, comment: '她的脸太暗了', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('提亮了脸', ['a']) },
    { id: 'npassed', version: 'v01', kind: 'film', comment: '片尾多停半秒', state: 'passed', passedAt: '2026-02-02T00:00:00.000Z', created: '2026-01-02T00:00:00.000Z', answer: { ...reply('片尾多停了半秒', []), verdict: 'not_fixed' } },
    { id: 'nagain', version: 'v01', kind: 'film', comment: '音乐太吵', state: 'sent', created: '2026-01-02T00:00:00.000Z', answer: reply('音乐压低了', []) },
    { id: 'nplain', version: 'v01', kind: 'film', comment: '还没回的', state: 'sent', created: '2026-01-02T00:00:00.000Z' },
  ])
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const byId = (id) => inbox.items.find((item) => item.id === id)
  assert.deepEqual(
    { kind: byId('note:nreview').kind, state: byId('note:nreview').state, say: byId('note:nreview').say, comment: byId('note:nreview').comment, noteId: byId('note:nreview').noteId, noteVersion: byId('note:nreview').noteVersion, at: byId('note:nreview').at },
    { kind: 'reply', state: 'new', say: '提亮了脸', comment: '她的脸太暗了', noteId: 'nreview', noteVersion: 'v01', at: { shot: 'a' } },
  )
  assert.equal(byId('note:npassed').state, 'used')
  assert.equal(byId('note:nagain').state, 'unused')
  assert.equal(byId('note:nplain'), undefined)
  // The receipt travels with the reply as the director gave it; a reply without one carries no `verdict` at all.
  assert.equal(byId('note:npassed').verdict, 'not_fixed')
  assert.equal('verdict' in byId('note:nreview'), false)
  // the delivery's own "changed" line for shot a is replaced by the reply; the one for shot b stays
  const changed = inbox.items.filter((item) => item.kind === 'changed')
  assert.deepEqual(changed.map((item) => item.say), ['顺手修了 b'])
  // only the reply still waiting on him lights the lamp (plus the remaining changed line)
  const row = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(row.counts.lamp, 2)
})

test('N02: a reply takes in the change it is about, and what that change said differently stays under `also`', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', {
      at: '2026-02-01T00:00:00.000Z',
      changed: [
        { shots: ['a'], say: '另改了字幕' },
        { shots: ['b'], say: ' 提亮了脸 ' },
      ],
    }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  await store.writeNotes('demo', [
    {
      id: 'ndec', film: 'demo', version: 'v01', kind: 'decision', state: 'review', comment: '推近',
      decision: { version: 'v01', id: 'idea1', answer: '1' }, shot: { id: 'a' }, created: '2026-01-02T00:00:00.000Z',
      answer: { verdict: 'fixed', text: '推近了', version: 'v02', shots: ['a'], at: '2026-02-01T00:00:01.000Z' },
    },
    {
      id: 'nord', film: 'demo', version: 'v01', kind: 'frame', frame: 5, shot: { id: 'b' }, state: 'review',
      comment: '脸暗', created: '2026-01-02T00:00:00.000Z',
      answer: { verdict: 'fixed', text: '提亮了脸', version: 'v02', shots: ['b'], at: '2026-02-01T00:00:02.000Z' },
    },
  ])
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const replies = inbox.items.filter((item) => item.kind === 'reply')
  assert.ok(replies.some((item) => item.noteId === 'ndec' && item.say === '推近了'))
  assert.ok(replies.some((item) => item.noteId === 'nord' && item.say === '提亮了脸'))
  const changed = inbox.items.filter((item) => item.kind === 'changed')
  assert.deepEqual(changed.map((item) => item.say), [])
  assert.deepEqual(replies.find((item) => item.noteId === 'ndec').also, ['另改了字幕'])
  assert.equal(replies.find((item) => item.noteId === 'nord').also, undefined)
})

test('inbox assumed via non-blocking question + director continued (status) without a newer version', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{ id: 'nb', q: '不挡的建议', options: ['A', 'B'], assume: 0, blocking: false }],
  })])
  let inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox.items[0].state, 'new')
  await setStatus(store, 'demo', { doing: '在改第二镜' })
  inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox.items[0].state, 'assumed')
  assert.equal(inbox.items[0].mustNod, false)
})

test('idea answer 0 (不用) creates no opinion but records unused in inbox; clear restores new', async (t) => {
  const fx = await fixture(t, { withMedia: true })
  await fx.byName.clapperboard_idea.execute({ say: '换个颜色', shot: 'a', proposed: fx.png }, { agent: { id: 's1' } })
  const qid = (await fx.store.readVersions('demo'))[0].decide[0].id
  const res = await call(fx.handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid, answer: 0 },
  })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).note, null)
  assert.equal((await fx.store.readNotes('demo')).length, 0)
  let inbox = await (await call(fx.handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox.items[0].state, 'unused')
  assert.ok(inbox.items[0].answeredAt)
  const cannotWithdraw = await fx.byName.clapperboard_idea.execute({ withdraw: qid }, { agent: { id: 's1' } })
  assert.ok(cannotWithdraw.text.includes('已经回答过了，撤不掉'))
  const clear = await (await call(fx.handlers, '/api/clapperboard.decide.clear', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: qid },
  })).json()
  assert.equal(clear.sent, false)
  inbox = await (await call(fx.handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox.items[0].state, 'new')
  assert.equal(inbox.items[0].answeredAt, null)
})

test('Z03: director reply to a decision opinion from 试试 appears as a reply item and can be passed', async (t) => {
  const fx = await fixture(t, { withMedia: true })
  const { store, handlers, byName, controller } = fx
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4',
    decide: [{
      id: 'try1', kind: 'idea', q: '这一镜慢慢推近', assume: 0, blocking: false, at: { shot: 'a' },
      options: [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }],
    }],
  })])
  const answered = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'try1', answer: 1 },
  })
  assert.equal(answered.status, 200)
  const decisionNote = (await answered.json()).note
  assert.equal(decisionNote.kind, 'decision')
  assert.ok(decisionNote.comment.includes('按这个改'))
  const sent = await sendDrafts(store, controller, 'demo')
  assert.equal(sent.sent, 1)

  const replied = await byName.clapperboard_notes.execute({
    action: 'answer', film: 'demo', note: decisionNote.id, verdict: 'fixed', text: '改成推近了', version: 'v01', shots: ['a'],
  }, { agent: { id: 's1' } })
  assert.ok(replied.text.includes(`已回批注 ${decisionNote.id}`), replied.text)

  let inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const idea = inbox.items.find((item) => item.kind === 'idea' && item.id === 'try1')
  const reply = inbox.items.find((item) => item.kind === 'reply' && item.noteId === decisionNote.id)
  assert.ok(idea)
  assert.ok(reply, 'reply to a decision opinion should be in the inbox')
  assert.equal(idea.state, 'used')
  assert.equal(reply.id, `note:${decisionNote.id}`)
  assert.equal(reply.state, 'new')
  assert.equal(reply.say, '改成推近了')
  assert.equal(reply.comment, decisionNote.comment)
  assert.deepEqual(reply.images.map((src) => src.includes('/api/clapperboard.thumb?')), [true])

  const before = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(before.counts.review, 1)
  const passed = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: decisionNote.id, pass: true, rev:reply.rev, replyAt:reply.replyAt },
  })
  assert.equal(passed.status, 200)
  inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(inbox.items.find((item) => item.kind === 'idea' && item.id === 'try1').state, 'used')
  assert.equal(inbox.items.find((item) => item.kind === 'reply' && item.noteId === decisionNote.id).state, 'used')
  const after = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo')
  assert.equal(after.counts.review, before.counts.review - 1)
})

test('Z04: an unanswered idea stays open on any cut (he can still take it, and take it back); ask still assumed', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  const options = [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }]
  await store.writeVersions('demo', [
    minimalVersion('v01', {
      at: '2026-01-01T00:00:00.000Z',
      decide: [{ id: 'oldIdea', kind: 'idea', q: '旧主意', assume: 0, blocking: false, options }],
    }),
    minimalVersion('v02', {
      at: '2026-02-01T00:00:00.000Z',
      decide: [
        { id: 'latestIdea', kind: 'idea', q: '新主意', assume: 0, blocking: false, options },
        { id: 'latestAsk', q: '不挡的建议', options: ['A', 'B'], assume: 0, blocking: false },
      ],
    }),
  ])
  await setStatus(store, 'demo', { doing: '在改第三镜' })
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const find = (version, id) => inbox.items.find((item) => item.version === version && item.id === id)
  assert.equal(find('v02', 'latestIdea').state, 'new')
  assert.equal(find('v02', 'latestIdea').mustNod, false)
  assert.equal(find('v02', 'latestAsk').state, 'assumed')
  // An idea left unanswered on an older cut can still be taken
  assert.equal(find('v01', 'oldIdea').state, 'new')
  const taken = await call(handlers, '/api/clapperboard.decide', { method: 'POST', body: { film: 'demo', version: 'v01', id: 'oldIdea', answer: 1 } })
  assert.equal(taken.status, 200)
  const after = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(after.items.find((item) => item.version === 'v01' && item.id === 'oldIdea').state, 'used')
  // taking it back before it is sent puts it back to open, with its two moves, not to "went ahead"
  const back = await call(handlers, '/api/clapperboard.decide.clear', { method: 'POST', body: { film: 'demo', version: 'v01', id: 'oldIdea' } })
  assert.equal(back.status, 200)
  const again = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(again.items.find((item) => item.version === 'v01' && item.id === 'oldIdea').state, 'new')
})

test('Z05: inbox items carry unique key; seen stored by key; second reply relights; inbox.seen accepts keys and legacy ids', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  const replyAt1 = '2026-02-02T00:00:01.000Z'
  const replyAt2 = '2026-02-02T00:00:02.000Z'
  await store.writeVersions('demo', [
    minimalVersion('v01', {
      at: '2026-01-01T00:00:00.000Z',
      changed: [{ shots: ['a'], say: 'v1改了a' }],
      open: [{ shots: ['b'], say: 'v1待定b' }],
      decide: [{ id: 'd1', q: 'v1题', options: ['A', 'B'], assume: 0, blocking: true }],
    }),
    minimalVersion('v02', {
      at: '2026-02-01T00:00:00.000Z',
      changed: [{ shots: ['b'], say: 'v2改了b' }],
      open: [{ shots: [], say: 'v2待定' }],
      decide: [{ id: 'd1', q: 'v2题', options: ['A', 'B'], assume: 0, blocking: true }],
    }),
  ])
  const baseNote = {
    id: 'nrep', film: 'demo', version: 'v02', kind: 'film', state: 'review', comment: '原话',
    created: '2026-02-01T00:00:00.000Z',
    answer: { verdict: 'fixed', text: '第一句', version: 'v02', shots: ['b'], at: replyAt1 },
  }
  await store.writeNotes('demo', [baseNote])
  // Legacy seen data stored by <version>:<id> stays valid for questions and changed/open.
  await writeFile(join(store.filmDir('demo'), 'inbox.json'), JSON.stringify({
    seen: ['v01:d1', 'v01:changed:v01:0', 'v01:open:v01:0'], ignored: 0,
  }) + '\n')

  let inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const find = (list, version, id) => list.items.find((item) => item.version === version && item.id === id)
  const reply1 = inbox.items.find((item) => item.kind === 'reply')
  assert.ok(reply1)
  assert.equal(reply1.key, `v02:note:nrep@${replyAt1}`)
  assert.equal(new Set(inbox.items.map((item) => item.key)).size, inbox.items.length)
  assert.deepEqual(reply1.seen, false)
  assert.equal(find(inbox, 'v01', 'd1').seen, true)
  assert.equal(find(inbox, 'v01', 'changed:v01:0').seen, true)
  assert.equal(find(inbox, 'v01', 'open:v01:0').seen, true)
  assert.equal(find(inbox, 'v02', 'd1').seen, false)

  // Legacy ids: a bare id marks only the newest version's item, not every same-id item.
  await writeFile(join(store.filmDir('demo'), 'inbox.json'), JSON.stringify({ seen: [], ignored: 0 }) + '\n')
  const byIds = await call(handlers, '/api/clapperboard.inbox.seen', {
    method: 'POST', body: { film: 'demo', ids: ['d1'] },
  })
  assert.equal(byIds.status, 200)
  const byIdsBody = await byIds.json()
  assert.equal(byIdsBody.film, 'demo')
  assert.equal(byIdsBody.seen, 1)
  assert.ok(Array.isArray(byIdsBody.ids))
  assert.equal(typeof byIdsBody.lamp, 'number')
  const storedAfterIds = JSON.parse(await readFile(join(store.filmDir('demo'), 'inbox.json'), 'utf8'))
  assert.deepEqual(storedAfterIds.seen, ['v02:d1'])
  inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  assert.equal(find(inbox, 'v02', 'd1').seen, true)
  assert.equal(find(inbox, 'v01', 'd1').seen, false)

  // New keys input marks exactly those items and stores their keys.
  const keys = ['v01:d1', 'v01:changed:v01:0', `v02:note:nrep@${replyAt1}`]
  const byKeys = await call(handlers, '/api/clapperboard.inbox.seen', {
    method: 'POST', body: { film: 'demo', keys },
  })
  assert.equal(byKeys.status, 200)
  const byKeysBody = await byKeys.json()
  assert.equal(byKeysBody.film, 'demo')
  assert.equal(byKeysBody.seen, 3)
  assert.ok(Array.isArray(byKeysBody.ids))
  assert.equal(typeof byKeysBody.lamp, 'number')
  const storedAfterKeys = JSON.parse(await readFile(join(store.filmDir('demo'), 'inbox.json'), 'utf8'))
  for (const key of ['v02:d1', ...keys]) assert.ok(storedAfterKeys.seen.includes(key), key)
  inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  for (const key of ['v02:d1', ...keys]) assert.equal(inbox.items.find((item) => item.key === key).seen, true, key)
  const again = await (await call(handlers, '/api/clapperboard.inbox.seen', {
    method: 'POST', body: { film: 'demo', keys },
  })).json()
  assert.equal(again.seen, 0)

  // A second director reply to the same note has a new key, so it is unseen again. The number does not move for that:
  // the note waited on his answer before (seen or not) and still does.
  const lampBefore = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo').counts.lamp
  await store.writeNotes('demo', [{
    ...baseNote,
    answer: { verdict: 'fixed', text: '第二句', version: 'v02', shots: ['b'], at: replyAt2 },
  }])
  inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const reply2 = inbox.items.find((item) => item.kind === 'reply')
  assert.equal(reply2.key, `v02:note:nrep@${replyAt2}`)
  assert.equal(reply2.say, '第二句')
  assert.equal(reply2.seen, false)
  const lampAfter = (await (await call(handlers, '/api/clapperboard.films')).json()).films.find((film) => film.id === 'demo').counts.lamp
  assert.equal(lampAfter, lampBefore)
})

test('Z07: questions without suggest expose assume as suggest on GET film and inbox; existing suggest stays', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [
      { id: 'qAssume1', q: '推荐第二张', options: [{ label: '甲', hasImage: false }, { label: '乙', hasImage: false }], assume: 1, blocking: true },
      { id: 'qAssume0', q: '推荐第一张', options: ['A', 'B'], assume: 0, blocking: false },
      { id: 'qOldSuggest', q: '旧建议', options: ['甲', '乙'], suggest: '乙', assume: 0, blocking: true },
      { id: 'qLegacy', q: '旧题没assume', options: ['A', 'B'], blocking: true },
      { id: 'qNullAssume', q: 'assume空', options: ['A', 'B'], assume: null, blocking: true },
    ],
  })])

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const q = (id) => film.versions[0].decide.find((item) => item.id === id)
  assert.equal(q('qAssume1').suggest, 1)
  assert.equal(q('qAssume0').suggest, 0)
  assert.equal(q('qOldSuggest').suggest, '乙')
  assert.equal(q('qLegacy').suggest, undefined)
  assert.equal(Object.prototype.hasOwnProperty.call(q('qLegacy'), 'suggest'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(q('qNullAssume'), 'suggest'), false)

  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const i = (id) => inbox.items.find((item) => item.id === id)
  assert.equal(i('qAssume1').suggest, 1)
  assert.equal(i('qAssume0').suggest, 0)
  assert.equal(i('qOldSuggest').suggest, '乙')
  assert.equal(i('qLegacy').suggest, undefined)
  assert.equal(Object.prototype.hasOwnProperty.call(i('qLegacy'), 'suggest'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(i('qNullAssume'), 'suggest'), false)
})

test('Z02: reply at.frame only when note version matches reply version; noteVersion records the note version', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-02-01T00:00:00.000Z' }),
  ])
  const reply = (text, shots) => ({ text, version: 'v02', shots, at: '2026-02-02T00:00:00.000Z' })
  await store.writeNotes('demo', [
    { id: 'nsame', film: 'demo', version: 'v02', kind: 'frame', frame: 9, shot: { id: 'b' }, comment: '同版', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('同版改了', ['b']) },
    { id: 'ncross', film: 'demo', version: 'v01', kind: 'frame', frame: 9, shot: { id: 'a' }, comment: '跨版', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('跨版改了', ['a']) },
  ])
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const same = inbox.items.find((item) => item.noteId === 'nsame')
  const cross = inbox.items.find((item) => item.noteId === 'ncross')
  assert.deepEqual(same.at, { shot: 'b', frame: 9 })
  assert.equal(same.noteVersion, 'v02')
  assert.deepEqual(cross.at, { shot: 'a' })
  assert.equal(cross.noteVersion, 'v01')
})

test('R02: reply at.frame only when the reply target shot is the same shot the owner circled', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-02-01T00:00:00.000Z' }),
  ])
  const reply = (text, shots) => ({ text, version: 'v02', shots, at: '2026-02-02T00:00:00.000Z' })
  await store.writeNotes('demo', [
    { id: 'nsame', film: 'demo', version: 'v02', kind: 'frame', frame: 9, shot: { id: 'b' }, comment: '同镜', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('改了 b', ['b']) },
    { id: 'ndiff', film: 'demo', version: 'v02', kind: 'frame', frame: 9, shot: { id: 'a' }, comment: '指到另一镜', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('改了 b', ['b']) },
    { id: 'nfallback', film: 'demo', version: 'v02', kind: 'frame', frame: 9, shot: { id: 'a' }, comment: '回话没写镜头', state: 'review', created: '2026-01-02T00:00:00.000Z', answer: reply('改了 a', []) },
  ])
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const byNote = (id) => inbox.items.find((item) => item.noteId === id)
  assert.deepEqual(byNote('nsame').at, { shot: 'b', frame: 9 })
  assert.deepEqual(byNote('ndiff').at, { shot: 'b' })
  assert.deepEqual(byNote('nfallback').at, { shot: 'a', frame: 9 })
})

test('B10: inbox reply item targets the latest owner follow-up shot and frame when the reply does not name one', async (t) => {
  const fx = await fixture(t)
  const { store, handlers } = fx
  await store.writeVersions('demo', [
    minimalVersion('v01', { at: '2026-01-01T00:00:00.000Z' }),
    minimalVersion('v02', { at: '2026-02-01T00:00:00.000Z' }),
  ])
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeShots('demo', 'v02', minimalShots())
  await store.writeNotes('demo', [
    {
      id: 'nfollow', film: 'demo', version: 'v02', kind: 'frame', frame: 5, shot: { id: 'a' },
      comment: 'A 镜这里不对', state: 'review', created: '2026-01-02T00:00:00.000Z',
      answer: { verdict: 'fixed', text: '都改了', version: 'v02', shots: [], at: '2026-02-02T00:00:00.000Z' },
      thread: [{
        by: 'owner', text: 'B 镜这里圈一下', at: '2026-02-01T12:00:00.000Z', version: 'v02', frame: 14,
        shot: { id: 'b', index: 2, start: 12, end: 24, note: 'shot b' },
      }],
    },
  ])
  const inbox = await (await call(handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const reply = inbox.items.find((item) => item.noteId === 'nfollow')
  assert.ok(reply)
  assert.deepEqual(reply.at, { shot: 'b', frame: 14 })
})

test('decide.clear: lock guards the expected note and its revision; legacy and sent stay compatible', async t => {
  const { store, handlers } = await fixture(t, { withMedia: true })
  const q = { film: 'demo', version: 'v01', id: 'ask1' }
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4', decide: [{ id: q.id, q: '选哪个', options: ['A','B'], assume: 0, blocking: true }],
  })])
  const post = async (path, fields) => (await call(handlers, '/api/clapperboard.' + path,
    { method:'POST', body: { ...q, ...fields } })).json()
  const decide = async answer => (await post('decide', { answer })).note
  const clear = n => post('decide.clear', n && { noteId:n.id, decisionAt:n.decisionAt })
  const a = await decide('A')
  assert.equal((await clear(a)).cleared, 1)
  const b = await decide('B')
  assert.notEqual(a.id, b.id)
  assert.equal((await clear(a)).changed, true)
  assert.equal((await clear({ ...b, decisionAt:'old' })).changed, true)
  assert.equal((await post('decide.clear', {noteId:b.id})).changed, true)
  assert.deepEqual(await store.readNotes('demo'), [b])
  assert.equal((await clear()).cleared, 1)
  const c = await decide('A')
  await store.writeNotes('demo', [{...c, state:'sent'}])
  assert.deepEqual(await clear(c), {sent:true, cleared:0})
  assert.equal((await store.readNotes('demo'))[0].state, 'sent')
})
