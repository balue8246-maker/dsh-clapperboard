// 「这件事不要了」是一笔（ux-core）：note.trash / note.restore / note.purge。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

function call(handlers, path, body) {
  const handler = handlers.find((item) => item.path === '/api/clapperboard.' + path && item.methods.includes(body ? 'POST' : 'GET'))
  assert.ok(handler, 'route ' + path)
  return handler.fetch(new Request('http://local/api/clapperboard.' + path + (body ? '' : '?film=demo'),
    body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}))
}

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{ id: 'idea1', kind: 'idea', q: '把结尾放慢' }],
    changed: [{ shots: ['a'], say: '第一镜调亮了' }],
  })])
  await store.writeShots('demo', 'v01', minimalShots())
  const handlers = createRouteHandlers({ store, getController: () => null })
  const post = async (path, body) => {
    const response = await call(handlers, path, { film: 'demo', ...body })
    return { status: response.status, ...(await response.json()) }
  }
  const film = store.filmDir('demo')
  const json = async (name) => JSON.parse(await readFile(join(film, name), 'utf8'))
  return { store, handlers, post, film, json }
}

const circle = { kind: 'frame', version: 'v01', frame: 3, strokes: [[[1, 1], [5, 5]]], comment: '太暗', image: TINY_JPEG_B64 }

test('note.trash takes the draft and what hangs on it in one write; note.restore puts the whole lot back', async (t) => {
  const { store, post, film, json } = await fixture(t)
  const { note } = await post('note', circle)
  // The same draft is a wall's choice, a card's lock and the record of 不行 on a change.
  await writeFile(join(film, 'samples.json'), JSON.stringify({ samples: [
    { id: 'w1', shot: 'a', version: 'v01', kind: 'style', items: [{ label: 'A', type: 'image' }], picked: [0], noteId: note.id }] }))
  await writeFile(join(film, 'cards.json'), JSON.stringify({ cards: [
    { id: 'c1', name: '主角', kind: 'person', round: 1, options: [{}, {}], state: 'locked', picked: 1, locked: { n: 1, round: 1, noteId: note.id }, lockHistory: [] }] }))
  assert.equal((await post('ack', { version: 'v01', kind: 'changed', index: 0, state: 'noted', note: note.id })).status, 200)
  const before = { notes: await store.readNotes('demo'), samples: await json('samples.json'), cards: await json('cards.json'), acks: await json('acks.json') }

  const gone = await post('note.trash', { note: note.id })
  assert.equal(gone.status, 200)
  assert.equal(gone.deleted, note.id)
  assert.ok(gone.trash)
  assert.deepEqual(await store.readNotes('demo'), [])
  assert.equal((await json('samples.json')).samples[0].picked, null)
  assert.equal((await json('cards.json')).cards[0].locked, null)
  assert.deepEqual((await json('acks.json')).acks, [], '「不行」的记录跟着草稿一起退')
  assert.ok(existsSync(join(film, note.image)), '图先留着，等恢复')

  const back = await post('note.restore', { trash: gone.trash })
  assert.equal(back.status, 200)
  assert.equal(back.note.id, note.id)
  assert.equal(back.partial, undefined)
  assert.deepEqual(await store.readNotes('demo'), before.notes)
  assert.deepEqual((await json('samples.json')).samples[0], before.samples.samples[0])
  assert.deepEqual((await json('cards.json')).cards[0].locked, before.cards.cards[0].locked)
  assert.deepEqual((await json('acks.json')).acks, before.acks.acks)
  assert.equal((await post('note.restore', { trash: gone.trash })).code, 'trash_gone', '恢复只有一次')

  // Thrown away again and the offer ran out: the picture goes, nothing can bring it back.
  const again = await post('note.trash', { note: note.id })
  assert.equal((await post('note.purge', { trash: again.trash })).purged, 1)
  assert.equal(existsSync(join(film, note.image)), false)
  assert.equal((await post('note.restore', { trash: again.trash })).code, 'trash_gone')
  assert.deepEqual(await store.readNotes('demo'), [])
})

test('note.trash on an idea answered 要: the answer on the question leaves with its draft, and comes back with it', async (t) => {
  const { store, post } = await fixture(t)
  const { note } = await post('decide', { version: 'v01', id: 'idea1', answer: 1 })
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, '1')
  const gone = await post('note.trash', { note: note.id })
  assert.equal(gone.status, 200)
  assert.equal((await store.readVersions('demo'))[0].decide[0].answer, undefined, '灯里的回答跟着草稿一起退')
  assert.equal((await post('note.restore', { trash: gone.trash })).status, 200)
  const question = (await store.readVersions('demo'))[0].decide[0]
  assert.equal(question.answer, '1')
  assert.equal(question.answeredAt, note.decisionAt)
  assert.deepEqual((await store.readNotes('demo')).map((item) => item.id), [note.id])
})

test('note.update {delete:true} is the same one write: the 不行 record does not outlive its draft', async (t) => {
  const { post, json } = await fixture(t)
  const { note } = await post('note', circle)
  await post('ack', { version: 'v01', kind: 'changed', index: 0, state: 'noted', note: note.id })
  const gone = await post('note.update', { note: note.id, delete: true })
  assert.deepEqual({ status: gone.status, deleted: gone.deleted, trash: gone.trash }, { status: 200, deleted: note.id, trash: undefined })
  assert.deepEqual((await json('acks.json')).acks, [])
  assert.deepEqual((await json('trash.json')).trash, [])
})

test('note.trash failing half way writes everything back: the draft, the wall and the answer are as they were', async (t) => {
  const { store, post, film, json } = await fixture(t)
  const { note } = await post('note', circle)
  const samples = { samples: [{ id: 'w1', shot: 'a', version: 'v01', kind: 'style', items: [{ label: 'A', type: 'image' }], picked: [0], noteId: note.id }] }
  await writeFile(join(film, 'samples.json'), JSON.stringify(samples))
  await post('ack', { version: 'v01', kind: 'changed', index: 0, state: 'noted', note: note.id })
  const before = { notes: await store.readNotes('demo'), acks: await json('acks.json') }
  // The last write of the lot (the record of 不行) cannot land: its temp file's place is taken by a directory.
  await mkdir(join(film, 'acks.json.tmp'))
  const gone = await post('note.trash', { note: note.id })
  assert.equal(gone.status, 503)
  assert.equal(gone.code, 'try_again')
  assert.deepEqual(await store.readNotes('demo'), before.notes, '草稿原样')
  assert.deepEqual(await json('samples.json'), samples, '墙上的勾原样')
  assert.deepEqual(await json('acks.json'), before.acks)
  assert.equal(existsSync(join(film, 'trash.json')), false)
  assert.ok(existsSync(join(film, note.image)))
})

test('note.trash refuses a note that went out; a sent note with an unsent follow-up loses only the follow-up', async (t) => {
  const { store, post } = await fixture(t)
  const { note } = await post('note', circle)
  await store.writeNotes('demo', [{ ...(await store.readNotes('demo'))[0], state: 'sent', sentAt: '2026-12-20T00:00:00Z' }])
  assert.deepEqual(await post('note.trash', { note: note.id }), { status: 409, code: 'already_sent' })
  const sent = { ...(await store.readNotes('demo'))[0], state: 'review', answer: { verdict: 'fixed', shots: ['a'] } }
  await store.writeNotes('demo', [sent])
  await post('note.update', { note: note.id, followup: { version: 'v01', comment: '还是暗' } })
  const withFollow = await store.readNotes('demo')
  const gone = await post('note.trash', { note: note.id })
  assert.equal(gone.trimmed, 1)
  assert.equal((await store.readNotes('demo'))[0].state, 'review')
  assert.equal((await store.readNotes('demo'))[0].thread.length, 0)
  assert.equal((await post('note.restore', { trash: gone.trash })).status, 200)
  assert.deepEqual(await store.readNotes('demo'), withFollow)
})

test('composer: only which things are in the composer is kept — never his own words; GET film says which', async (t) => {
  const { handlers, post, film } = await fixture(t)
  const get = async (path, q) => {
    const handler = handlers.find((item) => item.path === '/api/clapperboard.' + path && item.methods.includes('GET'))
    return (await handler.fetch(new Request('http://local/api/clapperboard.' + path + '?' + new URLSearchParams(q)))).json()
  }
  const file = async () => existsSync(join(film, 'composer.json')) ? readFile(join(film, 'composer.json'), 'utf8') : ''
  assert.deepEqual(await get('composer', { film: 'demo' }), { text: '', references: [], chips: [], sent: [], tab: '', sid: '', seq: 0, at: null })
  const chip = { source: 'clapperboard-note:n1', ref: '{"id":"n1"}', label: '太暗' }
  // a page from before this change posts his words and a host reference along: neither reaches the file
  const block = '\n\n意见：太暗\nclapperboard-note:n1\n\n'
  const old = { text: 'sk-SECRET-PASTED 先说一句 ' + block, tab: 'tab-a', references: [
    { ...chip, offset: 22, length: block.length, clipboardText: block },
    { source: 'file', ref: '/Users/x/secret.txt', offset: 0, length: 2, clipboardText: 'sk-SECRET-PASTED' }] }
  assert.equal((await post('composer', old)).status, 200)
  assert.equal((await file()).includes('SECRET'), false, 'no free text, no host reference in the film directory')
  assert.equal((await file()).includes('先说一句'), false)
  const saved = await get('composer', { film: 'demo' })
  assert.deepEqual(saved.chips, [chip])
  assert.equal(saved.text, '')
  assert.deepEqual(saved.references, [], 'an old page finds nothing it could misplace')
  assert.deepEqual((await get('film', { id: 'demo' })).composing, { tab: 'tab-a', sources: ['clapperboard-note:n1'] })
  // the new page: chips only, numbered; a late older write from the same page does not replace a newer one
  assert.equal((await post('composer', { tab: 'tab-b', sid: 's1', seq: 2, chips: [chip, { source: 'clapperboard-ask:a1', ref: '{}' }] })).status, 200)
  const late = await post('composer', { tab: 'tab-b', sid: 's1', seq: 1, chips: [] })
  assert.equal(late.stale, true)
  assert.deepEqual((await get('composer', { film: 'demo' })).chips.map((c) => c.source), ['clapperboard-note:n1', 'clapperboard-ask:a1'])
  // sent: the ask chip that went out is remembered and never handed back, whatever arrives afterwards
  assert.equal((await post('composer', { tab: 'tab-b', sid: 's1', seq: 3, chips: [], sent: ['clapperboard-ask:a1', 'clapperboard-note:n1'] })).status, 200)
  assert.deepEqual((await get('composer', { film: 'demo' })).sent, ['clapperboard-ask:a1'], 'notes are settled by notes.json, not here')
  assert.equal((await post('composer', { tab: 'tab-c', sid: 's1', seq: 1, chips: [chip, { source: 'clapperboard-ask:a1', ref: '{}' }] })).status, 200)
  assert.deepEqual((await get('composer', { film: 'demo' })).chips, [chip])
  // malformed: refused, nothing changes
  assert.equal((await post('composer', { chips: [{ source: 1 }] })).status, 400)
  assert.equal((await post('composer', { chips: 'x' })).status, 400)
  assert.deepEqual((await get('composer', { film: 'demo' })).chips, [chip])
  assert.equal((await get('composer', { film: 'nope' })).error, 'no_film')
})

test('composer: a film bound to another session does not take this page\'s list; an old file hands its words over once and loses them at the next write', async (t) => {
  const { store, post, film, handlers } = await fixture(t)
  const get = async () => (await handlers.find((item) => item.path === '/api/clapperboard.composer' && item.methods.includes('GET'))
    .fetch(new Request('http://local/api/clapperboard.composer?film=demo'))).json()
  // a file written before this change
  await writeFile(join(film, 'composer.json'), JSON.stringify({ text: '上一位导演听到的私话 @x', tab: 'old',
    references: [{ source: 'clapperboard-note:n1', ref: '{"id":"n1"}', offset: 11, length: 2 }] }))
  const first = await get()
  assert.equal(first.legacy.text, '上一位导演听到的私话 @x')
  assert.deepEqual(first.chips.map((c) => c.source), ['clapperboard-note:n1'])
  // a page that could not keep the words in the browser (storage full / disabled), or one from before this change:
  // its write goes through and the words stay where they are — nothing is erased unconfirmed
  assert.equal((await post('composer', { tab: 't', sid: 's1', seq: 1, chips: first.chips })).status, 200)
  assert.equal((await get()).legacy.text, '上一位导演听到的私话 @x')
  assert.equal((await post('composer', { text: '旧页面的字', references: [] })).status, 200)
  assert.equal((await get()).legacy.text, '上一位导演听到的私话 @x', 'an old page\'s late write does not erase them either')
  // the page says it has them (written to the browser and read back): now they leave the file
  assert.equal((await post('composer', { tab: 't', sid: 's1', seq: 2, chips: first.chips, moved: true })).status, 200)
  assert.equal((await readFile(join(film, 'composer.json'), 'utf8')).includes('私话'), false)
  assert.equal((await get()).legacy, undefined)
  // the film is bound to s2 now: a page still on s1 is refused and nothing is written
  await store.touchFilm('demo', (current) => { current.session = { id: 's2' } })
  const refused = await post('composer', { tab: 't', sid: 's1', seq: 3, chips: [] })
  assert.equal(refused.status, 409)
  assert.equal(refused.code, 'not_owner')
  assert.deepEqual((await get()).chips.map((c) => c.source), ['clapperboard-note:n1'])
  assert.equal((await post('composer', { tab: 'u', sid: 's2', seq: 1, chips: [] })).status, 200)
})

// ---- fx-restore 1: 删 A、改选 B、恢复 A —— 同一面墙 / 同一项设定 / 同一道题上已经有新的了：整件不写（写之前核）。
const wallFile = (picked, noteId) => JSON.stringify({ samples: [
  { id: 'w1', shot: 'a', version: 'v01', kind: 'style', items: [{ label: 'A', type: 'image' }, { label: 'B', type: 'image' }], picked, ...(noteId ? { noteId } : {}) }] })
const cardFile = (n, noteId) => JSON.stringify({ cards: [
  { id: 'c1', name: '主角', kind: 'person', round: 1, options: [{}, {}], state: 'locked', picked: n, locked: { n, round: 1, noteId }, lockHistory: [] }] })

test('note.restore after he chose again on the same wall: refused whole, nothing written, B stays the only choice', async (t) => {
  const { store, post, film, json } = await fixture(t)
  const a = (await post('note', { kind: 'frame', version: 'v01', frame: 3, comment: '照这个来：A' })).note
  await writeFile(join(film, 'samples.json'), wallFile([0], a.id))
  const gone = await post('note.trash', { note: a.id })
  assert.equal(gone.status, 200)
  const b = (await post('note', { kind: 'frame', version: 'v01', frame: 3, comment: '照这个来：B' })).note
  await writeFile(join(film, 'samples.json'), wallFile([1], b.id))
  const before = { notes: await store.readNotes('demo'), samples: await json('samples.json') }
  const back = await post('note.restore', { trash: gone.trash })
  assert.equal(back.status, 409)
  assert.equal(back.code, 'trash_changed')
  assert.deepEqual(await store.readNotes('demo'), before.notes, 'A did not come back beside B')
  assert.deepEqual(await json('samples.json'), before.samples)
  // nothing chosen again: the same restore goes through whole
  const c = (await post('note', { kind: 'frame', version: 'v01', frame: 5, comment: '另一条' })).note
  const gone2 = await post('note.trash', { note: c.id })
  const back2 = await post('note.restore', { trash: gone2.trash })
  assert.equal(back2.status, 200)
  assert.equal(back2.partial, undefined)
})

test('note.restore after the same setting was settled again: refused whole', async (t) => {
  const { store, post, film, json } = await fixture(t)
  const a = (await post('note', { kind: 'frame', version: 'v01', frame: 1, comment: '认定「主角」：就是第 1 张' })).note
  await writeFile(join(film, 'cards.json'), cardFile(0, a.id))
  const gone = await post('note.trash', { note: a.id })
  assert.equal(gone.status, 200)
  const b = (await post('note', { kind: 'frame', version: 'v01', frame: 1, comment: '认定「主角」：就是第 2 张' })).note
  await writeFile(join(film, 'cards.json'), cardFile(1, b.id))
  const before = { notes: await store.readNotes('demo'), cards: await json('cards.json') }
  const back = await post('note.restore', { trash: gone.trash })
  assert.equal(back.status, 409)
  assert.deepEqual(await store.readNotes('demo'), before.notes)
  assert.deepEqual(await json('cards.json'), before.cards)
})

test('note.restore after the same question was answered again (idea 不要 / a choice re-picked): refused whole', async (t) => {
  const { store, post } = await fixture(t)
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [{ id: 'idea1', kind: 'idea', q: '把结尾放慢' }, { id: 'ask1', q: '选哪个', options: ['甲', '乙'] }],
  })])
  // an idea: 要 → delete → 不要
  const yes = await post('decide', { version: 'v01', id: 'idea1', answer: 1 })
  assert.equal(yes.status, 200)
  const gone = await post('note.trash', { note: yes.note.id })
  assert.equal((await post('decide', { version: 'v01', id: 'idea1', answer: 0 })).status, 200)
  const before = await store.readNotes('demo')
  const question = async () => (await store.readVersions('demo'))[0].decide[0].answer
  const answer = await question()
  assert.equal((await post('note.restore', { trash: gone.trash })).status, 409)
  assert.deepEqual(await store.readNotes('demo'), before)
  assert.equal(await question(), answer)
  // a choice: 甲 → delete → 乙 (a new draft under a new id)
  const first = await post('decide', { version: 'v01', id: 'ask1', answer: '甲' })
  assert.equal(first.status, 200)
  const gone2 = await post('note.trash', { note: first.note.id })
  const second = await post('decide', { version: 'v01', id: 'ask1', answer: '乙' })
  assert.equal(second.status, 200)
  const now = await store.readNotes('demo')
  assert.equal((await post('note.restore', { trash: gone2.trash })).status, 409)
  assert.deepEqual(await store.readNotes('demo'), now, 'one draft answer for the question, the newer one')
})

test('note.restore of a 不行 after he answered that change again: refused whole', async (t) => {
  const { store, post, json } = await fixture(t)
  const { note } = await post('note', circle)
  assert.equal((await post('ack', { version: 'v01', kind: 'changed', index: 0, state: 'noted', note: note.id })).status, 200)
  const gone = await post('note.trash', { note: note.id })
  assert.equal((await post('ack', { version: 'v01', kind: 'changed', index: 0, state: 'ok' })).status, 200)
  const acks = await json('acks.json')
  assert.equal((await post('note.restore', { trash: gone.trash })).status, 409)
  assert.deepEqual(await store.readNotes('demo'), [])
  assert.deepEqual(await json('acks.json'), acks)
})

// ---- KNOWN 4：要小样 / 拼法 / 故事的条到没到导演手里，只认会话里读到的
test('delivered: an ask / cut / story chip counts as delivered only once the session carries it', async (t) => {
  const { readSessionEvents } = await import('../host/thread.js')
  assert.equal(typeof readSessionEvents, 'function')
  const { reconcileFilm, deliveredChips } = await import('../host/thread.js')
  const { store } = await fixture(t)
  await store.touchFilm('demo', (film) => { film.session = { id: 's1' } })
  let records = []
  const controller = { events: async () => ({ records, cursor: records.length ? records.at(-1).event.seq : 0, hasMore: false }) }
  const user = (seq, text) => ({ event: { seq, type: 'user/message', time: '2026-12-20T05:00:00Z', data: { content: [{ type: 'text', text }] } } })
  let done = await reconcileFilm(store, controller, 'demo')
  assert.deepEqual(await deliveredChips(store, controller, 'demo', done), { ok: true, sources: [] })
  records = [user(1, '要小样\nclapperboard-ask:a1\n\n我的拼法\nclapperboard-cut:c9')]
  done = await reconcileFilm(store, controller, 'demo')
  const got = await deliveredChips(store, controller, 'demo', done)
  if (got.sources.length) assert.deepEqual(got, { ok: true, sources: ['clapperboard-ask:a1', 'clapperboard-cut:c9'] })
  else assert.fail('the user message was not recognised as user-authored by the fixture: ' + JSON.stringify(done))
  // kept across later scans; an unreadable session says so
  records = [user(2, '再说一句')]
  done = await reconcileFilm(store, controller, 'demo')
  assert.deepEqual((await deliveredChips(store, controller, 'demo', done)).sources, ['clapperboard-ask:a1', 'clapperboard-cut:c9'])
  const down = await reconcileFilm(store, { events: async () => { throw new Error('down') } }, 'demo')
  assert.equal((await deliveredChips(store, controller, 'demo', down)).ok, false)
  // another session: nothing carried over
  await store.touchFilm('demo', (film) => { film.session = { id: 's2' } })
  assert.deepEqual((await deliveredChips(store, controller, 'demo', { ok: true })).sources, [])
})

// ---- r12 复核：清空不丢序号；读不了的文件不拖累片详情、不被空清单盖掉
test('composer: a clear keeps the sequence number; an unreadable file fails only its own route and is never written over', async (t) => {
  const { store, post, film, handlers } = await fixture(t)
  const route = (path) => handlers.find((item) => item.path === '/api/clapperboard.' + path && item.methods.includes('GET'))
  const chip = { source: 'clapperboard-note:n1', ref: '{"id":"n1"}', label: '太暗' }
  assert.equal((await post('composer', { tab: 't', sid: '', seq: 4, chips: [chip] })).status, 200)
  assert.equal((await post('composer', { tab: 't', sid: '', seq: 5, chips: [] })).status, 200)
  // a request the same page sent before the clear arrives after it: refused as stale, the list stays empty
  const late = await post('composer', { tab: 't', sid: '', seq: 4, chips: [chip] })
  assert.equal(late.stale, true)
  assert.deepEqual((await store.readComposer('demo')).chips, [])
  assert.equal((await store.readComposer('demo')).seq, 5)
  // the file cannot be read (here: a directory in its place)
  await rm(join(film, 'composer.json'), { force: true })
  await mkdir(join(film, 'composer.json'))
  assert.equal((await route('composer').fetch(new Request('http://local/api/clapperboard.composer?film=demo'))).status, 503)
  assert.equal((await post('composer', { tab: 't', sid: '', seq: 6, chips: [] })).status, 503)
  assert.equal((await stat(join(film, 'composer.json'))).isDirectory(), true, 'left as it was')
  // the film page and the inbox go on without it
  const page = await route('film').fetch(new Request('http://local/api/clapperboard.film?id=demo'))
  assert.equal(page.status, 200)
  assert.deepEqual((await page.json()).composing, { tab: '', sources: [] })
})
