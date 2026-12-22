import test from 'node:test'
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { sendDrafts } from '../host/director.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

const fakeController = () => ({
  prompts: [],
  async list() { return { items: [] } },
  async state() { return { running: false, pendingInput: [] } },
  async prompt(request) { this.prompts.push(request); return { accepted: true } },
})

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01', { decide: [{ id: 'q1', q: '选哪个', options: ['a', 'b'] }] })])
  await store.writeShots('demo', 'v01', minimalShots())
  return { dir, store }
}

test('state machine: new note draft → send sent → fixed/not_fixed/shot_removed review → pass passed', async (t) => {
  const { store } = await setup(t)
  const controller = fakeController()
  const n1 = (await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 3, comment: '一' })).note
  const n2 = (await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 4, comment: '二' })).note
  const n3 = (await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 5, comment: '三' })).note
  assert.deepEqual([n1.state, n2.state, n3.state], ['draft', 'draft', 'draft'])

  const sent = await sendDrafts(store, controller, 'demo')
  assert.equal(sent.sent, 3)
  let notes = await store.readNotes('demo')
  assert.ok(notes.every((note) => note.state === 'sent' && note.sentAt))

  const fixed = await store.answerNote('demo', n1.id, { verdict: 'fixed', text: '改了', version: 'v01', shots: ['a'] })
  assert.equal(fixed.note.state, 'review')
  assert.equal(fixed.note.answer.verdict, 'fixed')
  assert.deepEqual(fixed.note.answer.shots, ['a'])
  assert.equal(fixed.note.thread.length, 1)

  const notFixed = await store.answerNote('demo', n2.id, { verdict: 'not_fixed', text: '没改因为啥' })
  assert.equal(notFixed.note.state, 'review')
  assert.equal(notFixed.note.answer.verdict, 'not_fixed')
  assert.equal(notFixed.note.answer.version, 'v01')

  const removed = await store.answerNote('demo', n3.id, { verdict: 'shot_removed', text: '这一镜删了' })
  assert.equal(removed.note.state, 'review')
  assert.equal(removed.note.answer.verdict, 'shot_removed')

  const passed = await store.updateNote('demo', n1.id, { pass: true, rev:0, replyAt:fixed.note.answer.at })
  assert.equal(passed.note.state, 'passed')
  assert.ok(passed.note.passedAt)

  // invalid direct reply does not change state
  const n4 = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '四' })).note
  const bad = await store.answerNote('demo', n4.id, { verdict: 'fixed', text: 'x' })
  assert.equal(bad.error, 'missing_shots')
  assert.equal((await store.readNotes('demo')).find((note) => note.id === n4.id).state, 'draft')
})

test('state machine: follow-up goes into thread, back to draft, then send returns to sent', async (t) => {
  const { store } = await setup(t)
  const controller = fakeController()
  const note = (await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 3, comment: '原话' })).note
  await sendDrafts(store, controller, 'demo')
  await store.answerNote('demo', note.id, { verdict: 'fixed', text: '改好了', version: 'v01', shots: ['a'] })
  let current = (await store.readNotes('demo'))[0]
  assert.equal(current.state, 'review')
  assert.equal(current.thread.length, 1)

  const followed = await store.updateNote('demo', note.id, {
    followup: { version: 'v01', frame: 4, comment: '还得再看一下', image: TINY_JPEG_B64 },
  })
  assert.equal(followed.note.state, 'draft')
  assert.equal(followed.note.sentAt, undefined)
  assert.equal(followed.note.answer.verdict, 'fixed') // latest answer stays visible
  assert.equal(followed.note.thread.length, 2)
  assert.equal(followed.note.thread[1].by, 'owner')
  assert.equal(followed.note.thread[1].text, '还得再看一下')
  assert.equal(followed.note.thread[1].version, 'v01')
  assert.equal(followed.note.thread[1].frame, 4)
  assert.equal(followed.note.thread[1].image, `notes/${note.id}.1.jpg`)
  assert.equal(await stat(join(store.filmDir('demo'), followed.note.thread[1].image)).then((s) => s.size > 0), true)

  const resent = await sendDrafts(store, controller, 'demo')
  assert.equal(resent.sent, 1)
  current = (await store.readNotes('demo'))[0]
  assert.equal(current.state, 'sent')
  assert.ok(current.sentAt)
  assert.match(controller.prompts[1].content[0].text, new RegExp(`接着 ${note.id} 说：还得再看一下`))
})

test('state machine: spoken is recorded as sent directly; decisions answer/re-answer/final are drafts', async (t) => {
  const { store } = await setup(t)
  const spoken = await store.addSpoken('demo', {
    version: 'v01', comment: '  原话 照抄  ', shot: 'b', frame: 15,
  })
  assert.equal(spoken.note.kind, 'spoken')
  assert.equal(spoken.note.state, 'sent')
  assert.equal(spoken.note.by, 'director')
  assert.equal(spoken.note.comment, '  原话 照抄  ')
  assert.equal(spoken.note.shot.id, 'b')
  assert.equal(spoken.note.shot.index, 2)
  assert.equal(spoken.note.frame, 15)
  assert.ok(spoken.note.sentAt)
  assert.equal(spoken.note.version, 'v01')

  const d1 = await store.decide('demo', { version: 'v01', id: 'q1', answer: 'a' })
  assert.equal(d1.note.kind, 'decision')
  assert.equal(d1.note.state, 'draft')
  assert.deepEqual(d1.note.decision, { version: 'v01', id: 'q1', answer: 'a' })
  const d2 = await store.decide('demo', { version: 'v01', id: 'q1', answer: 'b' })
  assert.equal(d2.note.id, d1.note.id)
  assert.deepEqual(d2.note.decision, { version: 'v01', id: 'q1', answer: 'b' })
  assert.equal((await store.readNotes('demo')).filter((note) => note.kind === 'decision').length, 1)

  const final = await store.decide('demo', { final: 'v01' })
  assert.deepEqual(final.note.decision, { final: 'v01' })
  assert.equal(final.note.state, 'draft')
  const film = await store.getFilm('demo')
  assert.equal(film.final, 'v01')
  assert.equal(film.state, 'final')
  const finalAgain = await store.decide('demo', { final: 'v01' })
  assert.equal(finalAgain.note.id, final.note.id)
  assert.equal((await store.readNotes('demo')).filter((note) => note.kind === 'decision' && note.decision.final).length, 1)
})

test('state machine: delete removes note and its images', async (t) => {
  const { store } = await setup(t)
  const note = (await store.addNote('demo', {
    version: 'v01', kind: 'frame', frame: 3, comment: 'x', image: TINY_JPEG_B64,
  })).note
  await store.updateNote('demo', note.id, {
    followup: { version: 'v01', comment: 'y', image: TINY_JPEG_B64 },
  })
  const current = (await store.readNotes('demo'))[0]
  const paths = [join(store.filmDir('demo'), current.image), join(store.filmDir('demo'), current.thread[0].image)]
  for (const path of paths) assert.equal(await stat(path).then((s) => s.size > 0), true)
  const deleted = await store.updateNote('demo', note.id, { delete: true })
  assert.equal(deleted.deleted, note.id)
  assert.equal((await store.readNotes('demo')).length, 0)
  for (const path of paths) assert.equal(await stat(path).then(() => true, () => false), false)
})

test('N01: deleting a sent opinion trims only unsent owner follow-ups instead of removing the whole note', async (t) => {
  const { store } = await setup(t)
  const controller = fakeController()
  const note = (await store.addNote('demo', {
    version: 'v01', kind: 'frame', frame: 3, comment: '原话', image: TINY_JPEG_B64,
  })).note
  await sendDrafts(store, controller, 'demo')
  await store.answerNote('demo', note.id, { verdict: 'fixed', text: '改好了', version: 'v01', shots: ['a'] })
  await store.updateNote('demo', note.id, {
    followup: { version: 'v01', frame: 4, comment: '还不对', image: TINY_JPEG_B64 },
  })
  await store.updateNote('demo', note.id, {
    followup: { version: 'v01', comment: '再补一句', image: TINY_JPEG_B64 },
  })
  const current = (await store.readNotes('demo'))[0]
  assert.equal(current.state, 'draft')
  assert.equal(current.thread.length, 3)
  const ownerImages = current.thread.filter((entry) => entry.by === 'owner').map((entry) => join(store.filmDir('demo'), entry.image))
  for (const path of ownerImages) assert.equal(await stat(path).then((s) => s.size > 0), true)

  const trimmed = await store.updateNote('demo', note.id, { delete: true })
  assert.equal(trimmed.deleted, undefined)
  assert.equal(trimmed.trimmed, 2)
  assert.equal(trimmed.note.id, note.id)
  assert.equal(trimmed.note.state, 'review')
  assert.equal(trimmed.note.thread.length, 1)
  assert.equal(trimmed.note.thread[0].by, 'director')
  assert.equal(trimmed.note.answer.text, '改好了')
  const stored = await store.readNotes('demo')
  assert.equal(stored.length, 1)
  assert.equal(stored[0].id, note.id)
  assert.equal(stored[0].state, 'review')
  assert.equal(stored[0].thread.length, 1)
  for (const path of ownerImages) assert.equal(await stat(path).then(() => true, () => false), false)
  assert.equal(await stat(join(store.filmDir('demo'), current.image)).then((s) => s.size > 0), true)
})

test('N01: clearing or answering 0 keeps a sent decision opinion (even back in draft) and its question answer', async (t) => {
  const { store } = await setup(t)
  const controller = fakeController()
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4',
    decide: [{
      id: 'try1', kind: 'idea', q: '推近', assume: 0, blocking: false, at: { shot: 'a' },
      options: [{ label: '现在这样', hasImage: false }, { label: '导演想这样', hasImage: false }],
    }],
  })])
  const dec = (await store.decide('demo', { version: 'v01', id: 'try1', answer: 1 })).note
  await sendDrafts(store, controller, 'demo')
  await store.answerNote('demo', dec.id, { verdict: 'fixed', text: '推近了', version: 'v01', shots: ['a'] })
  await store.updateNote('demo', dec.id, { followup: { version: 'v01', comment: '字幕也要改' } })
  const before = (await store.readNotes('demo')).find((note) => note.id === dec.id)
  assert.equal(before.state, 'draft')
  assert.equal(before.thread.length, 2)
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, '1')

  const cleared = await store.clearDecision('demo', { version: 'v01', id: 'try1' })
  assert.deepEqual(cleared, { sent: true, cleared: 0 })
  let kept = (await store.readNotes('demo')).find((note) => note.id === dec.id)
  assert.ok(kept)
  assert.equal(kept.state, 'draft')
  assert.equal(kept.thread.length, 2)
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, '1')

  const asZero = await store.decide('demo', { version: 'v01', id: 'try1', answer: 0 })
  assert.deepEqual(asZero, { sent: true, cleared: 0 })
  kept = (await store.readNotes('demo')).find((note) => note.id === dec.id)
  assert.ok(kept)
  assert.equal(kept.state, 'draft')
  assert.equal(kept.thread.length, 2)
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, '1')
})
