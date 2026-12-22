import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { publishDelivery } from '../host/publish.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo, TINY_JPEG_B64 } from './helpers.js'

// A follow-up (or a first note) that went out with the owner's message is still `draft` until the next
// reconcile. Replacing it, answering it or delivering an answer to it must first reconcile; an unreadable
// session refuses only those writes (503 try_again) and keeps everything as it was.

function sessionApi() {
  return {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    log: [],
    unreadable: false,
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events(request) {
      if (this.unreadable) throw new Error('session unreadable')
      let list = this.log
      if (request.throughSeq !== undefined) list = list.filter((event) => event.seq <= request.throughSeq)
      if (request.beforeSeq !== undefined) list = list.filter((event) => event.seq < request.beforeSeq)
      return { records: list.map((event) => ({ type: 'event', event })), hasMore: false, cursor: this.log.length ? this.log[this.log.length - 1].seq : 0 }
    },
    /** The owner presses send in the director column: a user message carrying the note markers. */
    send(...noteIds) {
      const seq = (this.log.length ? this.log[this.log.length - 1].seq : 0) + 10
      const text = noteIds.map((id) => `<!-- clapperboard-note:${id} -->`).join('\n') + '\n看下这几条'
      this.log.push({ type: 'user/message', seq, time: Date.UTC(2026, 0, 1) + seq * 1000, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] } })
      return seq
    },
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

const argValue = (args, name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

function recamRunner(during = async () => {}) {
  const calls = []
  return {
    calls,
    async run(job) {
      calls.push(job.script)
      if (job.script !== 'recam.py') throw new Error(`unexpected script ${job.script}`)
      await during()
      const outDir = argValue(job.args, '--out-dir')
      await mkdir(outDir, { recursive: true })
      for (const name of ['reproj', 'white', 'mask']) await writeFile(join(outDir, `${name}.png`), Buffer.from(name))
      await writeFile(join(outDir, 'prompt.txt'), '请补全图1。\n')
      await writeFile(join(outDir, 'report.json'), JSON.stringify({ hole_fraction: 0.2, camera: JSON.parse(argValue(job.args, '--camera')) }) + '\n')
      return { ok: true }
    },
  }
}

async function fixture(t, { runner } = {}) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const api = sessionApi()
  const handlers = createRouteHandlers({ store, getController: () => api, ...(runner ? { runner } : {}) })
  const tools = createTools({ store, getController: () => api })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  const shots = minimalShots()
  shots.shots[0].texts = [
    { id: 't1', text: '第一句', box: [0.1, 0.8, 0.6, 0.1], in: 0, out: 12 },
    { id: 't2', text: '第二句', box: [0.2, 0.7, 0.4, 0.08], in: 0, out: 12 },
  ]
  await store.writeShots('demo', 'v01', shots)
  await mkdir(join(store.filmDir('demo'), 'depth'), { recursive: true })
  await writeFile(join(store.filmDir('demo'), 'depth', 'v01-5.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
  await writeFile(join(store.filmDir('demo'), 'depth', 'v01-5.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  const answer = (note, text, extra = {}) => notesTool.execute({ action: 'answer', film: 'demo', note, verdict: 'fixed', text, shots: ['a'], ...extra })
  const list = (state = 'sent') => notesTool.execute({ action: 'list', film: 'demo', state })
  const editLine = (to, line = 't1') => call(handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text', text: { id: line, to }, comment: to },
  })
  return { dir, store, api, handlers, answer, list, editLine }
}

/** A text note that went out, got an answer, then a circled follow-up which the owner sent too (not yet reconciled). */
async function sentFollowupUnreconciled(f) {
  const first = (await (await f.editLine('撞一下')).json()).note
  f.api.send(first.id)
  await call(f.handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.ok((await f.answer(first.id, '改好了')).text.includes(`已回批注 ${first.id}`))
  const follow = await call(f.handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: first.id, followup: { version: 'v01', frame: 5, comment: '还不对，看圈的地方', image: TINY_JPEG_B64 } },
  })
  assert.equal(follow.status, 200)
  const followed = (await follow.json()).note
  assert.equal(followed.state, 'draft')
  const image = followed.thread[followed.thread.length - 1].image
  assert.ok(image && existsSync(join(f.store.filmDir('demo'), image)))
  f.api.send(first.id)
  return { id: first.id, image }
}

test('W1 re-editing a line whose follow-up already went out keeps the follow-up and its circled image', async (t) => {
  const f = await fixture(t)
  const { id, image } = await sentFollowupUnreconciled(f)

  const again = await f.editLine('再改一次')
  assert.equal(again.status, 200)
  const next = (await again.json()).note
  assert.notEqual(next.id, id)
  assert.equal(next.state, 'draft')

  assert.ok(existsSync(join(f.store.filmDir('demo'), image)), 'the circled image the director was pointed at must stay')
  const old = (await f.store.readNotes('demo')).find((note) => note.id === id)
  assert.equal(old.state, 'sent')
  assert.deepEqual(old.thread.map((entry) => entry.by), ['director', 'owner'])
  assert.equal(old.thread[1].text, '还不对，看圈的地方')
  const todo = await f.list('sent')
  assert.ok(todo.text.includes('state=sent · 1 条'), todo.text)
  assert.ok(todo.text.includes(id) && todo.text.includes('还不对，看圈的地方'), todo.text)
})

async function directAnswerOutcome(t, listFirst) {
  const f = await fixture(t)
  const { id } = await sentFollowupUnreconciled(f)
  if (listFirst) await f.list('sent')
  assert.ok((await f.answer(id, '又改了')).text.includes(`已回批注 ${id}`))
  if (!listFirst) await f.list('sent')
  const note = (await f.store.readNotes('demo')).find((item) => item.id === id)
  const inbox = await (await call(f.handlers, '/api/clapperboard.inbox', { query: { film: 'demo' } })).json()
  const lamp = inbox.items.find((item) => item.kind === 'reply' && item.noteId === id)
  return {
    state: note.state,
    thread: note.thread.map((entry) => `${entry.by}:${entry.text}`),
    lamp: lamp ? lamp.state : null,
  }
}

test('W2 a direct answer lands on the round the director received: answer-then-list equals list-then-answer', async (t) => {
  const expected = {
    state: 'review',
    thread: ['director:改好了', 'owner:还不对，看圈的地方', 'director:又改了'],
    lamp: 'new',
  }
  assert.deepEqual(await directAnswerOutcome(t, false), expected)
  assert.deepEqual(await directAnswerOutcome(t, true), expected)
})

test('W3 unreadable session: writes that reach a possibly-sent draft answer try_again and keep everything', async (t) => {
  const f = await fixture(t)
  const { id, image } = await sentFollowupUnreconciled(f)
  const before = JSON.stringify(await f.store.readNotes('demo'))
  f.api.unreadable = true

  const edit = await f.editLine('再改一次')
  assert.equal(edit.status, 503)
  assert.deepEqual(await edit.json(), { code: 'try_again' })
  const answered = await f.answer(id, '又改了')
  assert.ok(answered.text.startsWith('没回成'), answered.text)
  assert.equal(JSON.stringify(await f.store.readNotes('demo')), before)
  assert.ok(existsSync(join(f.store.filmDir('demo'), image)))

  // Readable again: the same edit goes through on the reconciled state.
  f.api.unreadable = false
  assert.equal((await f.editLine('再改一次')).status, 200)
  assert.equal((await f.store.readNotes('demo')).find((note) => note.id === id).state, 'sent')
})

test('W4 unreadable session: writes that reach no draft are unaffected', async (t) => {
  const f = await fixture(t)
  const out = (await (await call(f.handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'film', comment: '整体再快一点' },
  })).json()).note
  f.api.send(out.id)
  await call(f.handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal((await f.store.readNotes('demo'))[0].state, 'sent')
  f.api.unreadable = true

  const plain = await call(f.handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'frame', frame: 3, comment: '这里亮一点' },
  })
  assert.equal(plain.status, 200)
  const otherLine = await f.editLine('第二句改了', 't2')
  assert.equal(otherLine.status, 200)
  assert.equal((await otherLine.json()).note.state, 'draft')
  const answered = await f.answer(out.id, '快了一些')
  assert.ok(answered.text.includes(`已回批注 ${out.id}`), answered.text)
  assert.equal((await f.store.readNotes('demo')).find((note) => note.id === out.id).state, 'review')
})

test('W7 a follow-up on a note that just went out waits for its own send instead of riding the old marker', async (t) => {
  const f = await fixture(t)
  const note = (await (await call(f.handlers, '/api/clapperboard.note', {
    method: 'POST', body: { film: 'demo', version: 'v01', kind: 'film', comment: '整体再快一点' },
  })).json()).note
  const firstSeq = f.api.send(note.id)
  const follow = await call(f.handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, followup: { version: 'v01', comment: '尤其是开头' } },
  })
  assert.equal(follow.status, 200)
  await call(f.handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  let stored = (await f.store.readNotes('demo'))[0]
  assert.equal(stored.state, 'draft', 'the follow-up was never sent; the earlier message must not mark it sent')
  assert.equal(stored.sentSeq, firstSeq)

  const secondSeq = f.api.send(note.id)
  await call(f.handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  stored = (await f.store.readNotes('demo'))[0]
  assert.equal(stored.state, 'sent')
  assert.equal(stored.sentSeq, secondSeq)

  f.api.unreadable = true
  const plainFollow = await call(f.handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, followup: { version: 'v01', comment: '再补一句' } },
  })
  assert.equal(plainFollow.status, 200, 'a follow-up on a note that is not a draft reaches no draft')
  const refused = await call(f.handlers, '/api/clapperboard.note.update', {
    method: 'POST', body: { film: 'demo', note: note.id, followup: { version: 'v01', comment: '又一句' } },
  })
  assert.equal(refused.status, 503)
  assert.equal((await f.store.readNotes('demo'))[0].thread.length, 2)
})

test('W5 camera: a send during the render is reconciled before saving; the sent angle stays', async (t) => {
  let sendDuringRender = null
  const runner = recamRunner(async () => { if (sendDuringRender) sendDuringRender() })
  const f = await fixture(t, { runner })
  const drag = (right) => call(f.handlers, '/api/clapperboard.recam', {
    method: 'POST', body: { film: 'demo', version: 'v01', shot: 'a', frame: 5, camera: { right, up: 0, back: 1 } },
  })
  const firstRes = await drag(5)
  assert.equal(firstRes.status, 200)
  const first = (await firstRes.json()).note
  assert.equal(first.state, 'draft')

  sendDuringRender = () => f.api.send(first.id)
  const secondRes = await drag(-6)
  assert.equal(secondRes.status, 200)
  const second = (await secondRes.json()).note
  const notes = await f.store.readNotes('demo')
  const kept = notes.find((note) => note.id === first.id)
  assert.ok(kept, 'the angle that went out during the render must stay')
  assert.equal(kept.state, 'sent')
  assert.equal(kept.camera.right, 5)
  assert.equal(notes.find((note) => note.id === second.id).state, 'draft')

  // Unreadable before the render: nothing is rendered, nothing replaced.
  sendDuringRender = null
  f.api.unreadable = true
  const rendered = runner.calls.length
  const refused = await drag(7)
  assert.equal(refused.status, 503)
  assert.deepEqual(await refused.json(), { code: 'try_again' })
  assert.equal(runner.calls.length, rendered)
  assert.ok((await f.store.readNotes('demo')).find((note) => note.id === second.id))
})

test('W6 deliver: answers to a draft whose follow-up went out close that round; unreadable refuses only such answers', async (t) => {
  const f = await fixture(t)
  const { id } = await sentFollowupUnreconciled(f)
  const work = join(f.dir, 'work')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'v02.mp4'), { frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = async (label, answers) => {
    const path = join(work, `${label}.json`)
    await writeFile(path, JSON.stringify({ film: 'demo', label, video, timeline, say: '新版', changed: [], open: [], decide: [], gates: [], answers }))
    return path
  }

  f.api.unreadable = true
  const refused = await publishDelivery(f.store, 'demo', await delivery('v02', [{ note: id, verdict: 'fixed', text: '这版改了', shots: ['a'] }]), f.api)
  assert.equal(refused.error, 'try_again')
  assert.equal((await f.store.readVersions('demo')).length, 1)
  const plain = await publishDelivery(f.store, 'demo', await delivery('v02', []), f.api)
  assert.equal(plain.error, undefined)
  assert.equal((await f.store.readVersions('demo')).length, 2)

  f.api.unreadable = false
  const done = await publishDelivery(f.store, 'demo', await delivery('v03', [{ note: id, verdict: 'fixed', text: '这版改了', shots: ['a'] }]), f.api)
  assert.equal(done.error, undefined)
  const note = (await f.store.readNotes('demo')).find((item) => item.id === id)
  assert.equal(note.state, 'review')
  assert.deepEqual(note.thread.map((entry) => entry.by), ['director', 'owner', 'director'])
})

const decide = (f, body) => call(f.handlers, '/api/clapperboard.decide', { method: 'POST', body: { film: 'demo', ...body } })
const reconcile = (f) => call(f.handlers, '/api/clapperboard.film', { query: { id: 'demo' } })

test('two tabs cannot send, clear, or trash an answer from the previous revision', async t=>{
  const f=await fixture(t),versions=await f.store.readVersions('demo')
  versions[0].decide=[{id:'q1',q:'选哪个',options:['A','B']}]
  await f.store.writeVersions('demo',versions)
  const answer=(answer,expected)=>decide(f,{version:'v01',id:'q1',answer,expected})
  const a=(await (await answer('A',null)).json()).note
  assert.equal((await answer('B',null)).status,409)
  const b=(await (await answer('B',{id:a.id,rev:a.rev})).json()).note
  assert.equal(b.id,a.id);assert.equal(b.rev,2)
  assert.equal((await f.store.trashNote('demo',a.id,a.rev)).error,'stale')
  f.api.send(a.id+'@'+a.rev)
  assert.equal((await answer('A',{id:a.id,rev:a.rev})).status,409)
  assert.equal((await f.store.readNotes('demo')).find(n=>n.id===a.id).state,'draft')
})

test('W8 decide: re-answering a question or re-picking the final after sending keeps the sent one; the new one is its own draft', async (t) => {
  const f = await fixture(t)
  const versions = await f.store.readVersions('demo')
  versions[0].decide = [
    { id: 'q1', q: '选哪个', options: ['A', 'B'], assume: 0, blocking: true },
    { id: 'q2', q: '要不要字幕', options: ['要', '不要'], assume: 0, blocking: false },
  ]
  versions.push(minimalVersion('v02'))
  await f.store.writeVersions('demo', versions)

  // Same question: send A, change to B before the reconcile, never send B.
  const a = (await (await decide(f, { version: 'v01', id: 'q1', answer: 'A' })).json()).note
  const seqA = f.api.send(a.id)
  const bRes = await decide(f, { version: 'v01', id: 'q1', answer: 'B' })
  assert.equal(bRes.status, 200)
  const b = (await bRes.json()).note
  assert.notEqual(b.id, a.id, 'B is a new draft, not A rewritten')
  // Final: send v01, change to v02 before the reconcile.
  const f1 = (await (await decide(f, { final: 'v01' })).json()).note
  const seqF1 = f.api.send(f1.id)
  const f2 = (await (await decide(f, { final: 'v02' })).json()).note
  assert.notEqual(f2.id, f1.id)

  await reconcile(f)
  const byId = Object.fromEntries((await f.store.readNotes('demo')).map((note) => [note.id, note]))
  assert.equal(byId[a.id].state, 'sent')
  assert.equal(byId[a.id].decision.answer, 'A')
  assert.equal(byId[a.id].sentSeq, seqA)
  assert.equal(byId[b.id].state, 'draft', 'B never went out; the old marker must not mark it sent')
  assert.equal(byId[b.id].decision.answer, 'B')
  assert.equal(byId[f1.id].state, 'sent')
  assert.equal(byId[f1.id].decision.final, 'v01')
  assert.equal(byId[f1.id].sentSeq, seqF1)
  assert.equal(byId[f2.id].state, 'draft')
  assert.equal(byId[f2.id].decision.final, 'v02')

  // Unreadable: re-answering q1 (B is a draft that might be out) is refused and nothing changes;
  // a question with no draft yet is unaffected.
  f.api.unreadable = true
  const before = JSON.stringify(await f.store.readNotes('demo'))
  const refused = await decide(f, { version: 'v01', id: 'q1', answer: 'A' })
  assert.equal(refused.status, 503)
  assert.deepEqual(await refused.json(), { code: 'try_again' })
  const refusedFinal = await decide(f, { final: 'v01' })
  assert.equal(refusedFinal.status, 503)
  assert.equal(JSON.stringify(await f.store.readNotes('demo')), before)
  assert.equal((await decide(f, { version: 'v01', id: 'q2', answer: '要' })).status, 200)
})

async function sampleWall(f, extra = {}) {
  await writeFile(join(f.store.filmDir('demo'), 'samples.json'), JSON.stringify({
    samples: [{ id: 'w1', version: 'v01', shot: 'a', kind: '画风', items: [{ label: '甲' }, { label: '乙' }, { label: '丙' }], picked: null, ...extra }],
  }, null, 2) + '\n')
}
const pick = (f, picks) => call(f.handlers, '/api/clapperboard.sample.pick', { method: 'POST', body: { film: 'demo', id: 'w1', picks } })

test('W9 sample re-pick: the pick that went out stays (with its record); the new pick is its own draft', async (t) => {
  const f = await fixture(t)
  await sampleWall(f)
  const first = (await (await pick(f, [0])).json()).note
  const seq = f.api.send(first.id)
  const secondRes = await pick(f, [1])
  assert.equal(secondRes.status, 200)
  const second = (await secondRes.json()).note
  assert.notEqual(second.id, first.id)

  await reconcile(f)
  const byId = Object.fromEntries((await f.store.readNotes('demo')).map((note) => [note.id, note]))
  assert.ok(byId[first.id], 'the pick that went out must keep its record')
  assert.equal(byId[first.id].state, 'sent')
  assert.equal(byId[first.id].comment, '照这个来：甲')
  assert.equal(byId[first.id].sentSeq, seq)
  assert.equal(byId[second.id].state, 'draft')
  assert.equal(byId[second.id].comment, '照这个来：乙')
  const walls = await (await call(f.handlers, '/api/clapperboard.samples', { query: { film: 'demo' } })).json()
  assert.deepEqual(walls[0].picked, [1])

  // Unreadable: re-picking over the 乙 draft is refused and keeps it.
  f.api.unreadable = true
  const before = JSON.stringify(await f.store.readNotes('demo'))
  const refused = await pick(f, [2])
  assert.equal(refused.status, 503)
  assert.deepEqual(await refused.json(), { code: 'try_again' })
  assert.equal(JSON.stringify(await f.store.readNotes('demo')), before)
})

test('W9b legacy wall (no stored noteId): re-pick after sending keeps the sent pick; a first pick while unreadable is unaffected', async (t) => {
  const f = await fixture(t)
  await sampleWall(f)
  f.api.unreadable = true
  const firstRes = await pick(f, [0])
  assert.equal(firstRes.status, 200, 'a first pick reaches no draft')
  const first = (await firstRes.json()).note
  f.api.unreadable = false
  const path = join(f.store.filmDir('demo'), 'samples.json')
  const raw = JSON.parse(await readFile(path, 'utf8'))
  delete raw.samples[0].noteId
  await writeFile(path, JSON.stringify(raw, null, 2) + '\n')
  f.api.send(first.id)
  assert.equal((await pick(f, [2])).status, 200)
  await reconcile(f)
  const kept = (await f.store.readNotes('demo')).find((note) => note.id === first.id)
  assert.ok(kept)
  assert.equal(kept.state, 'sent')
})
