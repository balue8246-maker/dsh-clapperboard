import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { sendDrafts } from '../host/director.js'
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

const TEXT1 = '我写下了第一句话。'
const TEXT2 = '第二行字'
const BOX1 = [0.1, 0.8, 0.6, 0.1]
const BOX2 = [0.2, 0.7, 0.4, 0.08]

function textShots() {
  return minimalShots({
    shots: [
      {
        id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'shot a', caption: '第一镜',
        texts: [
          { id: 't1', text: TEXT1, box: BOX1, in: 0, out: 12 },
          { id: 't2', text: TEXT2, box: BOX2, in: 2, out: 10 },
        ],
      },
      { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'shot b', caption: '第二镜', texts: [] },
    ],
  })
}

async function noteFixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演' } } }],
    prompts: [],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    // A readable, empty session: drafts are known to be unsent, so a re-edit may replace them.
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(request) { this.prompts.push(request); return { accepted: true } },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', textShots())
  return { dir, store, controller, handlers, byName }
}

test('editing a line does not erase a pending circled follow-up or its image', async t => {
  const {store}=await noteFixture(t)
  const write=to=>store.addNote('demo',{version:'v01',shot:'a',frame:5,kind:'text',text:{id:'t1',to}})
  const {note}=await write('第一稿')
  await store.writeNotes('demo',[{...note,state:'review',sentSeq:1,answer:{text:'好了'}}])
  const reply=await store.updateNote('demo',note.id,{followup:{version:'v01',comment:'这里还不对',image:TINY_JPEG_B64}})
  const path=reply.note.thread.at(-1).imagePath
  assert.ok(existsSync(path))
  const next=await write('第二稿')
  assert.notEqual(next.note.id,note.id)
  const notes=await store.readNotes('demo')
  assert.equal(notes[0].state,'draft')
  assert.equal(notes[0].thread.at(-1).text,'这里还不对')
  assert.ok(existsSync(path))
})

for (const kind of ['text','final']) test(`two pages: ${kind} outdated edit, trash and message cannot claim the newer draft`,async t=>{
  const {store,controller}=await noteFixture(t)
  await store.writeVersions('demo',[minimalVersion('v01'),minimalVersion('v02')])
  const save=(to,expected)=>kind==='text'?store.addNote('demo',{version:'v01',shot:'a',frame:5,kind:'text',text:{id:'t1',to},expected}):store.decide('demo',{final:to,expected})
  const a=(await save('v01',null)).note,expected={id:a.id,rev:a.rev??0}
  const results=await Promise.all([save('v02',expected),save('v01',expected)])
  assert.equal(results.filter(r=>r.error==='stale').length,1)
  const b=results.find(r=>r.note).note
  assert.equal(b.id,a.id);assert.notEqual(a.rev,b.rev)
  assert.equal((await store.trashNote('demo',a.id,expected.rev)).error,'stale')
  assert.equal((await store.trashNote('demo',a.id)).error,'stale')
  const {reconcileFilm}=await import('../host/thread.js')
  const emit=async(seq,tag)=>{
    const event={type:'user/message',seq,time:Date.now(),data:{role:'user',source:{kind:'user'},content:[{type:'text',text:`clapperboard-note:${a.id}${tag}`}]}}
    controller.events=async()=>({records:[{type:'event',event}],hasMore:false,cursor:seq})
    await reconcileFilm(store,controller,'demo')
    return (await store.readNotes('demo'))[0].state
  }
  assert.equal(await emit(1,`@${a.rev}`),'draft')
  assert.equal(await emit(2,''),'draft')
  assert.equal(await emit(3,`@${b.rev}`),'sent')
})

for(const kind of ['text','final'])test(`upgrade ${kind}: legacy, restored and superseded drafts`, async t=>{
  const {store,handlers}=await noteFixture(t)
  await store.writeVersions('demo',[minimalVersion('v01'),minimalVersion('v02')])
  const save=(to,expected)=>kind==='text'?store.addNote('demo',{version:'v01',shot:'a',frame:5,kind:'text',text:{id:'t1',to},expected}):store.decide('demo',{final:to,expected})
  const old=(await save('v01')).note
  const check=(rev,extra={})=>call(handlers,'/api/clapperboard.composer.check',{method:'POST',body:{film:'demo',kind:'note',id:old.id,rev,...extra}})
  assert.equal((await check(0)).status,200)
  assert.equal((await check(0,kind==='text'?{retext:'『旧字』→『旧稿』'}:{final:'v02'})).status,409)
  const first=(await save('v02',{id:old.id,rev:0})).note
  assert.equal((await check(0)).status,409)
  assert.equal((await save('v01')).error,'stale')
  const del=()=>store.trashNote('demo',first.id,first.rev)
  const restore=trash=>store.restoreTrash('demo',trash)
  const saved=await del()
  assert.equal((await check(first.rev)).status,409)
  assert.deepEqual((await restore(saved.trash)).note,first)
  assert.equal((await check(first.rev)).status,200)
  const again=await del()
  const replacement=(await save('v01',null)).note
  assert.equal((await restore(again.trash)).error,'trash_changed')
  assert.deepEqual((await store.readNotes('demo')).map(n=>n.id),[replacement.id])
})

async function publishFixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({
    fps: 24,
    frames: 24,
    size: [64, 36],
    shots: [
      { id: 'k3', start: 0, end: 12, kind: 'code', motion: 'info' },
      { id: 'k4', start: 12, end: 24, kind: 'model', motion: 'model' },
    ],
  }))
  let cutSerial = 0
  let cutPath = ''
  async function putCut(shots) {
    cutSerial += 1
    cutPath = join(work, `cut-${cutSerial}.json`)
    await writeFile(cutPath, JSON.stringify({ shots }))
    return cutPath
  }
  let deliverySerial = 0
  async function delivery(overrides = {}) {
    deliverySerial += 1
    const path = join(work, `delivery-${deliverySerial}.json`)
    await writeFile(path, JSON.stringify({
      film: 'demo',
      label: 'v05',
      base: null,
      kind: null,
      video,
      timeline,
      cut: cutPath || null,
      say: '',
      changed: [],
      open: [],
      decide: [],
      gates: [],
      answers: [],
      produced_by: 'deliver.py v05',
      ...overrides,
    }))
    return path
  }
  await store.createFilm(minimalFilm('demo', { title: 'Demo' }))
  const handlers = createRouteHandlers({ store, getController: () => null })
  return { dir, store, work, video, timeline, putCut, delivery, handlers }
}

test('texts: delivery publishes texts with stable tN ids and concrete in/out; GET shots returns them; redelivery follows new texts', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  await putCut([
    {
      id: 'k3',
      texts: [
        { text: TEXT1, box: BOX1 },
        { text: TEXT2, box: BOX2, in: 2, out: 10 },
      ],
    },
    { id: 'k4' },
  ])
  const first = await publishDelivery(store, 'demo', await delivery())
  assert.equal(first.error, undefined)

  const res = await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })
  assert.equal(res.status, 200)
  const doc = await res.json()
  assert.deepEqual(doc.shots.find((shot) => shot.id === 'k3').texts, [
    { id: 't1', text: TEXT1, box: BOX1, in: 0, out: 12 },
    { id: 't2', text: TEXT2, box: BOX2, in: 2, out: 10 },
  ])
  assert.deepEqual(doc.shots.find((shot) => shot.id === 'k4').texts, [])

  await putCut([
    {
      id: 'k3',
      texts: [
        { text: TEXT1, box: BOX1 },
        { text: '改过的第二行', box: BOX2, in: 1, out: 11 },
        { text: '新增第三行', box: [0, 0, 1, 1] },
      ],
    },
    { id: 'k4' },
  ])
  const again = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '重交' }))
  assert.equal(again.error, undefined)
  assert.equal(again.mode, 'redeliver')
  const doc2 = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  // Only a line whose original words and box match keeps its id; the rewritten second line is a new line
  // (t3) and does not inherit t2, which an open page may still show as the old words.
  assert.deepEqual(doc2.shots.find((shot) => shot.id === 'k3').texts, [
    { id: 't1', text: TEXT1, box: BOX1, in: 0, out: 12 },
    { id: 't3', text: '改过的第二行', box: BOX2, in: 1, out: 11 },
    { id: 't4', text: '新增第三行', box: [0, 0, 1, 1], in: 0, out: 12 },
  ])
})

test('texts: accepts 12 items and box bounds 0/1', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  const twelve = Array.from({ length: 12 }, (_, i) => ({
    text: `字${i + 1}`,
    box: i === 0 ? [0, 0, 1, 1] : [0.1, 0.1, 0.2, 0.2],
    ...(i === 0 ? { in: 0, out: 12 } : {}),
  }))
  await putCut([{ id: 'k3', texts: twelve }, { id: 'k4' }])
  const result = await publishDelivery(store, 'demo', await delivery())
  assert.equal(result.error, undefined)
  const doc = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  const texts = doc.shots.find((shot) => shot.id === 'k3').texts
  assert.equal(texts.length, 12)
  assert.equal(texts[11].id, 't12')
  assert.deepEqual(texts[0].box, [0, 0, 1, 1])
  assert.deepEqual([texts[0].in, texts[0].out], [0, 12])
  assert.deepEqual([texts[1].in, texts[1].out], [0, 12])
})

test('texts: bad texts reject the whole delivery naming the shot and item', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  const cases = [
    {
      name: 'not an array',
      texts: 'nope',
      expect: [/镜头 k3/, /texts/, /数组/],
    },
    {
      name: 'missing text',
      texts: [{ text: TEXT1, box: BOX1 }, { box: BOX1 }],
      expect: [/镜头 k3/, /第 2 项/, /text/],
    },
    {
      name: 'missing box',
      texts: [{ text: TEXT1, box: BOX1 }, { text: TEXT2 }],
      expect: [/镜头 k3/, /第 2 项/, /box/],
    },
    {
      name: 'box number out of range',
      texts: [{ text: TEXT1, box: BOX1 }, { text: TEXT2, box: [-0.1, 0.1, 0.2, 0.2] }],
      expect: [/镜头 k3/, /第 2 项/, /0 到 1/],
    },
    {
      name: 'more than 12 items',
      texts: Array.from({ length: 13 }, (_, i) => ({ text: `字${i + 1}`, box: BOX1 })),
      expect: [/镜头 k3/, /12/, /第 13 项/],
    },
    {
      name: 'in/out outside this shot',
      texts: [{ text: TEXT1, box: BOX1 }, { text: TEXT2, box: BOX2, in: 5, out: 13 }],
      expect: [/镜头 k3/, /第 2 项/, /in\/out/, /12/],
    },
    {
      name: 'text too long',
      texts: [{ text: '字'.repeat(201), box: BOX1 }],
      expect: [/镜头 k3/, /第 1 项/, /200/],
    },
    {
      name: 'text empty',
      texts: [{ text: '   ', box: BOX1 }],
      expect: [/镜头 k3/, /第 1 项/, /text/],
    },
  ]
  for (const item of cases) {
    await putCut([{ id: 'k3', texts: item.texts }, { id: 'k4' }])
    const result = await publishDelivery(store, 'demo', await delivery())
    assert.equal(result.error, 'bad_texts', `${item.name}: ${result.error || 'accepted'}`)
    for (const pattern of item.expect) {
      assert.match(result.message, pattern, `${item.name}: ${result.message}`)
    }
  }
  assert.deepEqual(await store.readVersions('demo'), [])
  assert.equal(existsSync(store.mediaPath('demo', 'v05')), false)
})

test('text note: POST note kind=text stores from/to/box from shot table, ignores page copy, keeps image', async (t) => {
  const { store, handlers } = await noteFixture(t)
  const res = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: {
      film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text',
      text: { id: 't1', from: '页面乱写', to: '我写下第一句话。', box: [9, 9, 9, 9] },
      comment: '语气再软一点',
      image: TINY_JPEG_B64,
    },
  })
  assert.equal(res.status, 200)
  const { note } = await res.json()
  assert.equal(note.kind, 'text')
  assert.equal(note.state, 'draft')
  assert.equal(note.comment, '语气再软一点')
  assert.equal(note.shot.id, 'a')
  assert.equal(note.shot.index, 1)
  assert.equal(note.frame, 5)
  assert.ok(note.tc)
  assert.deepEqual(note.text, { id: 't1', from: TEXT1, to: '我写下第一句话。', box: BOX1 })
  assert.equal(note.image, `notes/${note.id}.jpg`)
  assert.ok(existsSync(note.imagePath))

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(film.film.counts.draft, 1)
  const stored = film.notes.find((item) => item.id === note.id)
  assert.deepEqual(stored.text, note.text)
  assert.equal(stored.imagePath, note.imagePath)

  const bare = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 3, kind: 'text', text: { id: 't2', to: '改后第二行' } },
  })
  assert.equal(bare.status, 200)
  const bareNote = (await bare.json()).note
  assert.equal(bareNote.comment, '')
  assert.equal(bareNote.image, undefined)
  assert.equal(bareNote.text.from, TEXT2)
  assert.deepEqual(bareNote.text.box, BOX2)
})

test('text note: editing same line twice keeps one draft; after sent a new edit creates a new note; draft can be deleted', async (t) => {
  const { store, handlers, controller } = await noteFixture(t)
  const post = (body) => call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text', ...body },
  })
  const first = (await (await post({ text: { id: 't1', to: '第一种改法' }, comment: '先这样' })).json()).note
  const secondRes = await post({ text: { id: 't1', to: '第二种改法' }, comment: '还是这样' })
  assert.equal(secondRes.status, 200)
  const second = (await secondRes.json()).note
  assert.equal(second.id, first.id)
  assert.equal(second.text.to, '第二种改法')
  assert.equal(second.comment, '还是这样')
  let notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, first.id)

  controller.bySession = {
    s1: [{
      type: 'user/message', seq: 5, time: Date.UTC(2026, 0, 1) + 5000,
      data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: `clapperboard-note:${first.id}` }] },
    }],
  }
  controller.events = async (request) => {
    const all = controller.bySession[request.address.sessionId] || []
    return { records: all.map((event) => ({ type: 'event', event })), hasMore: false, cursor: all.length ? all[all.length - 1].seq : 0 }
  }
  await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  notes = await store.readNotes('demo')
  assert.equal(notes.find((note) => note.id === first.id).state, 'sent')

  const third = (await (await post({ text: { id: 't1', to: '第三次改法' } })).json()).note
  assert.notEqual(third.id, first.id)
  notes = await store.readNotes('demo')
  assert.equal(notes.length, 2)
  assert.equal(notes.find((note) => note.id === first.id).state, 'sent')
  assert.equal(notes.find((note) => note.id === first.id).text.to, '第二种改法')
  assert.equal(notes.find((note) => note.id === third.id).state, 'draft')
  assert.equal(notes.find((note) => note.id === third.id).text.to, '第三次改法')

  const deleted = await call(handlers, '/api/clapperboard.note.update', {
    method: 'POST',
    body: { film: 'demo', note: third.id, delete: true },
  })
  assert.equal(deleted.status, 200)
  assert.equal((await deleted.json()).deleted, third.id)
  assert.equal((await store.readNotes('demo')).length, 1)
})

test('text note: rejects to==from, unknown id, frame outside visible range, unknown shot', async (t) => {
  const { store, handlers } = await noteFixture(t)
  const post = (body) => call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text', ...body },
  })
  const same = await post({ text: { id: 't1', to: ` ${TEXT1} ` } })
  assert.equal(same.status, 400)
  assert.equal((await same.json()).error, 'bad_text')

  const unknown = await post({ text: { id: 't9', to: '改后' } })
  assert.equal(unknown.status, 404)
  assert.equal((await unknown.json()).error, 'no_text')

  const before = await post({ frame: 1, text: { id: 't2', to: '改后' } })
  assert.equal(before.status, 400)
  assert.equal((await before.json()).error, 'bad_frame')

  const after = await post({ frame: 10, text: { id: 't2', to: '改后' } })
  assert.equal(after.status, 400)
  assert.equal((await after.json()).error, 'bad_frame')

  const tooLong = await post({ text: { id: 't1', to: '长'.repeat(201) } })
  assert.equal(tooLong.status, 400)
  assert.equal((await tooLong.json()).error, 'bad_text')

  const badShot = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'nope', frame: 5, kind: 'text', text: { id: 't1', to: '改后' } },
  })
  assert.equal(badShot.status, 404)
  assert.equal((await badShot.json()).error, 'no_shot')

  assert.equal((await store.readNotes('demo')).length, 0)
})

test('text note: clapperboard_notes list line has text change, comment and image path; send and answer follow existing paths', async (t) => {
  const { store, handlers, controller, byName } = await noteFixture(t)
  const posted = (await (await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: {
      film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text',
      text: { id: 't1', to: '我写下第一句话。' }, comment: '语气再软一点', image: TINY_JPEG_B64,
    },
  })).json()).note

  const sent = await sendDrafts(store, controller, 'demo')
  assert.equal(sent.sent, 1)
  const message = controller.prompts[0].content[0].text
  // The send message has no shot table at hand, so it names the shot and the words but no line number.
  assert.ok(message.includes(`改字（镜 a）：『${TEXT1}』→『我写下第一句话。』`), message)
  assert.ok(message.includes('语气再软一点'))
  assert.ok(message.includes(posted.imagePath))

  const list = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo', state: 'sent' })
  assert.ok(list.text.includes(`改字（镜 a 第 1 行）：『${TEXT1}』→『我写下第一句话。』`), list.text)
  assert.ok(list.text.includes('语气再软一点'))
  assert.ok(list.text.includes(posted.imagePath))

  const answered = await byName.clapperboard_notes.execute({
    action: 'answer', film: 'demo', note: posted.id, verdict: 'fixed', text: '改了第一行', shots: ['a'],
  })
  assert.ok(answered.text.includes(`已回批注 ${posted.id}`))
  const note = (await store.readNotes('demo')).find((item) => item.id === posted.id)
  assert.equal(note.state, 'review')
  assert.equal(note.answer.verdict, 'fixed')
  assert.deepEqual(note.answer.shots, ['a'])
})

test('texts: old delivery without texts keeps everything else the same and GET shots returns empty texts', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  await putCut([{ id: 'k3', note: 'cut note k3' }])
  const result = await publishDelivery(store, 'demo', await delivery())
  assert.equal(result.error, undefined)
  const res = await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })
  assert.equal(res.status, 200)
  const doc = await res.json()
  assert.equal(doc.fps, 24)
  assert.equal(doc.frames, 24)
  assert.equal(doc.shots.length, 2)
  for (const shot of doc.shots) {
    assert.deepEqual(shot.texts, [])
    assert.equal(shot.caption, '')
    assert.ok(Number.isInteger(shot.takes))
    assert.equal(shot.react, null)
  }
  assert.equal(doc.shots.find((shot) => shot.id === 'k3').note, 'cut note k3')

  // An existing shot table written before texts existed still reads back with texts: [].
  await store.writeShots('demo', 'v05', minimalShots())
  const res2 = await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })
  assert.equal(res2.status, 200)
  const doc2 = await res2.json()
  for (const shot of doc2.shots) assert.deepEqual(shot.texts, [])
  assert.equal(doc2.shots.find((shot) => shot.id === 'a').note, 'shot a')
})

test('B12 texts: same-number redelivery keeps line ids by original text+box, prepended line gets a new id, and re-editing stays on the original line', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  await putCut([
    {
      id: 'k3',
      texts: [
        { text: TEXT1, box: BOX1 },
        { text: TEXT2, box: BOX2, in: 2, out: 10 },
      ],
    },
    { id: 'k4' },
  ])
  const first = await publishDelivery(store, 'demo', await delivery())
  assert.equal(first.error, undefined)
  const posted = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: {
      film: 'demo', version: 'v05', shot: 'k3', frame: 5, kind: 'text',
      text: { id: 't1', to: '改过的第一行' }, comment: '语气软点',
    },
  })
  assert.equal(posted.status, 200)
  const note = (await posted.json()).note
  const BOX3 = [0.3, 0.1, 0.5, 0.1]

  await putCut([
    {
      id: 'k3',
      texts: [
        { text: '补登记的一行', box: BOX3 },
        { text: TEXT1, box: BOX1 },
        { text: TEXT2, box: BOX2, in: 2, out: 10 },
      ],
    },
    { id: 'k4' },
  ])
  const again = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '补了一行' }))
  assert.equal(again.error, undefined)
  assert.equal(again.mode, 'redeliver')

  const doc = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  const texts = doc.shots.find((shot) => shot.id === 'k3').texts
  assert.deepEqual(texts.map((item) => item.text), ['补登记的一行', TEXT1, TEXT2])
  const original = texts.find((item) => item.text === TEXT1)
  assert.equal(original.id, note.text.id)
  assert.equal(texts.find((item) => item.text === TEXT2).id, 't2')
  const added = texts.find((item) => item.text === '补登记的一行')
  assert.notEqual(added.id, note.text.id)
  assert.notEqual(added.id, 't2')

  const list = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  const film = await list.json()
  const still = film.notes.find((item) => item.id === note.id)
  assert.equal(still.text.id, note.text.id)
  assert.equal(still.text.from, TEXT1)
  assert.deepEqual(still.text.box, BOX1)
  const alertList = await listAfterSending(store)
  // The prepended line pushed the original words to line 2 of the current table.
  assert.ok(alertList.text.includes(`改字（镜 k3 第 2 行）：『${TEXT1}』→『改过的第一行』`), alertList.text)
  assert.ok(alertList.text.includes('；语气软点'), alertList.text)

  // Editing the same line again still resolves to the original words and box, not the prepended line.
  const reedited = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: {
      film: 'demo', version: 'v05', shot: 'k3', frame: 5, kind: 'text',
      text: { id: note.text.id, to: '第二次改字' },
    },
  })
  assert.equal(reedited.status, 200)
  const next = (await reedited.json()).note
  assert.equal(next.id, note.id)
  assert.equal(next.text.from, TEXT1)
  assert.deepEqual(next.text.box, BOX1)
  assert.equal(next.text.to, '第二次改字')
})

function byNameList(store) {
  const tools = createTools({ store, getController: () => null })
  return Object.fromEntries(tools.map((tool) => [tool.name, tool]))
}

test('B12 texts: same-number redelivery keeps an unmatched old edit pending instead of moving it to another line', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  await putCut([
    {
      id: 'k3',
      texts: [
        { text: TEXT1, box: BOX1 },
        { text: TEXT2, box: BOX2, in: 2, out: 10 },
      ],
    },
    { id: 'k4' },
  ])
  assert.equal((await publishDelivery(store, 'demo', await delivery())).error, undefined)
  const posted = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: {
      film: 'demo', version: 'v05', shot: 'k3', frame: 5, kind: 'text',
      text: { id: 't1', to: '改过的第一行' }, comment: '语气软点',
    },
  })
  assert.equal(posted.status, 200)
  const note = (await posted.json()).note

  await putCut([
    {
      id: 'k3',
      texts: [
        { text: `${TEXT1}（原文已改）`, box: BOX1 },
        { text: TEXT2, box: BOX2, in: 2, out: 10 },
      ],
    },
    { id: 'k4' },
  ])
  const again = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '改原文' }))
  assert.equal(again.error, undefined)
  const doc = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  const texts = doc.shots.find((shot) => shot.id === 'k3').texts
  assert.equal(texts.find((item) => item.text === TEXT2).id, 't2')
  const changed = texts.find((item) => item.text === `${TEXT1}（原文已改）`)
  assert.notEqual(changed.id, note.text.id)
  assert.equal(texts.some((item) => item.id === note.text.id), false)

  const film = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const pending = film.notes.find((item) => item.id === note.id)
  assert.equal(pending.text.id, note.text.id)
  assert.equal(pending.text.from, TEXT1)
  assert.deepEqual(pending.text.box, BOX1)
  const list = await listAfterSending(store)
  assert.ok(list.text.includes('state=sent · 1 条'), list.text)
  // The edited line is no longer in the current table, so the list names no line number.
  assert.ok(list.text.includes(`改字（镜 k3）：『${TEXT1}』→『改过的第一行』`), list.text)
})

test('B12 texts: same-number redelivery without a cut table keeps registered texts; an explicit empty texts clears them', async (t) => {
  const { store, handlers, putCut, delivery } = await publishFixture(t)
  await putCut([
    { id: 'k3', texts: [{ text: TEXT1, box: BOX1 }] },
    { id: 'k4' },
  ])
  assert.equal((await publishDelivery(store, 'demo', await delivery())).error, undefined)

  const noCut = await publishDelivery(store, 'demo', await delivery({ label: 'v05', cut: null, say: '没带剪辑表' }))
  assert.equal(noCut.error, undefined)
  assert.equal(noCut.mode, 'redeliver')
  let doc = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  assert.deepEqual(doc.shots.find((shot) => shot.id === 'k3').texts, [
    { id: 't1', text: TEXT1, box: BOX1, in: 0, out: 12 },
  ])

  await putCut([{ id: 'k3', texts: [] }, { id: 'k4' }])
  const cleared = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '清空' }))
  assert.equal(cleared.error, undefined)
  doc = await (await call(handlers, '/api/clapperboard.shots', { query: { film: 'demo', version: 'v05' } })).json()
  assert.deepEqual(doc.shots.find((shot) => shot.id === 'k3').texts, [])
})

test('C1 text note: a page whose words are stale (was differs, or the id is gone) gets text_changed and nothing is written; no was keeps the old path', async (t) => {
  const { store } = await noteFixture(t)
  const base = { version: 'v01', shot: 'a', frame: 5, kind: 'text' }
  assert.deepEqual(await store.addNote('demo', { ...base, text: { id: 't1', to: '改后', was: '页面上的旧字' } }), { error: 'text_changed' })
  assert.deepEqual(await store.addNote('demo', { ...base, text: { id: 't9', to: '改后', was: TEXT1 } }), { error: 'text_changed' })
  assert.deepEqual(await store.readNotes('demo'), [])
  // Old pages that do not send `was` keep the old answers.
  assert.deepEqual(await store.addNote('demo', { ...base, text: { id: 't9', to: '改后' } }), { error: 'no_text' })

  const ok = await store.addNote('demo', { ...base, text: { id: 't1', to: '改后', was: TEXT1 } })
  assert.equal(ok.error, undefined)
  assert.deepEqual(ok.note.text, { id: 't1', from: TEXT1, to: '改后', box: BOX1 })
  // A stale edit of a line that already has a draft does not replace that draft either.
  assert.deepEqual(await store.addNote('demo', { ...base, text: { id: 't1', to: '再改', was: '页面上的旧字' } }), { error: 'text_changed' })
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].text.to, '改后')
})

test('C1 text note: POST note answers 409 {code:"text_changed"} for stale words [green once cl-host-b routes.js line is merged]', async (t) => {
  const { store, handlers } = await noteFixture(t)
  const res = await call(handlers, '/api/clapperboard.note', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 5, kind: 'text', text: { id: 't1', to: '改后', was: '页面上的旧字' } },
  })
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { code: 'text_changed' })
  assert.deepEqual(await store.readNotes('demo'), [])
})

test('C1 texts: same-number redelivery [甲,乙]→[乙,丙] gives 丙 a new id, an old page editing 甲 is refused, and the list places 乙 by the current table', async (t) => {
  const { store, putCut, delivery } = await publishFixture(t)
  const JIA = '甲：原来的第一行'
  const YI = '乙：原来的第二行'
  const BING = '丙：补登记的一行'
  const BOX3 = [0.3, 0.1, 0.5, 0.1]
  await putCut([{ id: 'k3', texts: [{ text: JIA, box: BOX1 }, { text: YI, box: BOX2 }] }, { id: 'k4' }])
  assert.equal((await publishDelivery(store, 'demo', await delivery())).error, undefined)
  // 乙 has an edit, 甲 has none.
  const yi = await store.addNote('demo', { version: 'v05', shot: 'k3', frame: 5, kind: 'text', text: { id: 't2', to: '乙改过', was: YI } })
  assert.equal(yi.error, undefined)

  await putCut([{ id: 'k3', texts: [{ text: YI, box: BOX2 }, { text: BING, box: BOX3 }] }, { id: 'k4' }])
  const again = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '同号补登记' }))
  assert.equal(again.error, undefined)
  assert.equal(again.mode, 'redeliver')
  const texts = (await store.readShots('demo', 'v05')).shots.find((shot) => shot.id === 'k3').texts
  assert.deepEqual(texts.map((item) => item.text), [YI, BING])
  assert.equal(texts[0].id, 't2')
  // 丙 must not inherit 甲's old id: a page still showing [甲, 乙] would edit 丙 while meaning 甲.
  assert.notEqual(texts[1].id, 't1')
  assert.notEqual(texts[1].id, 't2')

  const stale = await store.addNote('demo', { version: 'v05', shot: 'k3', frame: 5, kind: 'text', text: { id: 't1', to: '甲改过', was: JIA } })
  assert.deepEqual(stale, { error: 'text_changed' })
  assert.equal((await store.readNotes('demo')).length, 1)

  const list = await listAfterSending(store)
  assert.ok(list.text.includes(`改字（镜 k3 第 1 行）：『${YI}』→『乙改过』`), list.text)
  assert.ok(!list.text.includes('第 2 行'), list.text)
})

// Project the fixture after sending without changing the draft used by later edit assertions.
async function listAfterSending(store) {
  const notes = await store.readNotes('demo')
  const view = { ...store, readNotes: async () => notes.map(n => n.state === 'draft' ? { ...n, state:'sent', sentAt:new Date().toISOString() } : n) }
  return byNameList(view).clapperboard_notes.execute({ action: 'list', film: 'demo' })
}

test('RV3-2 texts: line numbers are never handed out twice across same-number redeliveries ([甲,乙]→[甲]→[甲,丙]; clear then re-add)', async (t) => {
  const { store, putCut, delivery } = await publishFixture(t)
  const JIA = '甲：原来的第一行'
  const YI = '乙：原来的第二行'
  const BING = '丙：后来补的一行'
  const BOX3 = [0.3, 0.1, 0.5, 0.1]
  const k3 = async () => (await store.readShots('demo', 'v05')).shots.find((shot) => shot.id === 'k3').texts
  const redeliver = async (texts, say) => {
    await putCut([{ id: 'k3', texts }, { id: 'k4' }])
    const result = await publishDelivery(store, 'demo', await delivery({ label: 'v05', say }))
    assert.equal(result.error, undefined)
    assert.equal(result.mode, 'redeliver')
  }
  await putCut([{ id: 'k3', texts: [{ text: JIA, box: BOX1 }, { text: YI, box: BOX2 }] }, { id: 'k4' }])
  assert.equal((await publishDelivery(store, 'demo', await delivery())).error, undefined)
  assert.deepEqual((await k3()).map((item) => item.id), ['t1', 't2'])

  // 乙 has no edit pointing at it; dropping it and adding 丙 two deliveries later must not give 丙 t2.
  await redeliver([{ text: JIA, box: BOX1 }], '删掉末行')
  assert.deepEqual((await k3()).map((item) => item.id), ['t1'])
  await redeliver([{ text: JIA, box: BOX1 }, { text: BING, box: BOX3 }], '再加一行')
  assert.deepEqual((await k3()).map((item) => [item.id, item.text]), [['t1', JIA], ['t3', BING]])

  // A page opened at the first delivery edits t2 (乙): without `was` it is refused (t2 is gone), not stored as 丙→改乙.
  const old = await store.addNote('demo', { version: 'v05', shot: 'k3', frame: 5, kind: 'text', text: { id: 't2', to: '改乙' } })
  assert.deepEqual(old, { error: 'no_text' })
  assert.deepEqual(await store.readNotes('demo'), [])

  // Clearing (texts: []) does not bring the numbers back down either.
  await redeliver([], '清空')
  assert.deepEqual(await k3(), [])
  await redeliver([{ text: BING, box: BOX2 }], '清空后重加')
  assert.deepEqual((await k3()).map((item) => item.id), ['t4'])
})

test('RV3-2 texts: a table registered before the high-water mark starts from its largest line number', async (t) => {
  const { store, putCut, delivery } = await publishFixture(t)
  await putCut([{ id: 'k3', texts: [{ text: TEXT1, box: BOX1 }, { text: TEXT2, box: BOX2 }] }, { id: 'k4' }])
  assert.equal((await publishDelivery(store, 'demo', await delivery())).error, undefined)
  // As stored before this fix: lines t1 and t5, no high-water field on the shot.
  const doc = await store.readShots('demo', 'v05')
  const shot = doc.shots.find((item) => item.id === 'k3')
  shot.texts[1].id = 't5'
  for (const key of Object.keys(shot)) if (/max/i.test(key)) delete shot[key]
  await store.writeShots('demo', 'v05', doc)
  await putCut([{ id: 'k3', texts: [{ text: TEXT1, box: BOX1 }, { text: '新的一行', box: [0, 0, 1, 1] }] }, { id: 'k4' }])
  assert.equal((await publishDelivery(store, 'demo', await delivery({ label: 'v05', say: '补' }))).error, undefined)
  const texts = (await store.readShots('demo', 'v05')).shots.find((item) => item.id === 'k3').texts
  assert.deepEqual(texts.map((item) => item.id), ['t1', 't6'])
})
