import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createTools } from '../host/tools.js'
import { start } from '../index.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo, TINY_JPEG_B64 } from './helpers.js'

function fakeController() {
  return {
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1700000000000, projections: { values: { title: '导演会话' } } }],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async prompt() { return { accepted: true } },
  }
}

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = fakeController()
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演会话' } }))
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4',
    decide: [{ id: 'q1', q: '选哪个', options: ['a', 'b'] }],
  })])
  await store.writeShots('demo', 'v01', minimalShots())
  return { dir, store, controller, tools, byName }
}

test('tools: registration shapes and output.render follow v0.1', async (t) => {
  const { byName, tools } = await setup(t)
  assert.deepEqual(tools.map((tool) => tool.name), ['clapperboard_film', 'clapperboard_publish', 'clapperboard_notes', 'clapperboard_samples', 'clapperboard_status', 'clapperboard_cards', 'clapperboard_story', 'clapperboard_idea', 'clapperboard_reference'])
  for (const tool of tools) {
    assert.equal(tool.output.schema.required[0], 'text')
    assert.deepEqual(tool.output.render({}, { text: 'hi' }), [{ type: 'text', text: 'hi' }])
  }
  assert.deepEqual(byName.clapperboard_notes.parameters.properties.action.enum, ['list', 'answer', 'spoken'])
  assert.equal(byName.clapperboard_notes.parameters.properties.action.enum.includes('resolve'), false)
  assert.equal(byName.clapperboard_notes.parameters.properties.action.enum.includes('reopen'), false)
})

test('tool clapperboard_film: list and register (caller session, explicit session, existing id, rejects)', async (t) => {
  const { store, byName, controller } = await setup(t)
  controller.sessions.push({
    sessionId: 's2', running: false, cwd: '/work/other', updatedAt: 1700000000001,
    projections: { values: { title: '第二个会话' } },
  })
  controller.sessions.push({
    sessionId: 's3', running: false, cwd: '/work/third', updatedAt: 1700000000002,
    projections: { values: { title: '第三个会话' } },
  })
  const filmTool = byName.clapperboard_film
  const listed = await filmTool.execute({ action: 'list' }, {})
  assert.ok(listed.text.includes('demo：Demo'))
  assert.ok(listed.text.includes('导演 导演会话'))
  assert.ok(listed.text.includes('最新 v01'))

  const created = await filmTool.execute({ action: 'register', title: 'New Film', dir: '/work/new' }, { agent: { id: 's2' } })
  assert.ok(created.text.includes('已登记片子 new-film'))
  const newFilm = await store.getFilm('new-film')
  assert.equal(newFilm.title, 'New Film')
  assert.equal(newFilm.dir, '/work/new')
  assert.deepEqual(newFilm.session, { id: 's2', title: '第二个会话' })

  const explicit = await filmTool.execute({
    action: 'register', id: 'other', title: 'Other', dir: '', session: 's3',
  }, { agent: { id: 'unknown' } })
  assert.ok(explicit.text.includes('已登记片子 other'))
  assert.equal((await store.getFilm('other')).session.id, 's3')

  const updated = await filmTool.execute({ action: 'register', id: 'demo', title: 'Demo Renamed', dir: '/work/demo' }, { agent: { id: 's1' } })
  assert.ok(updated.text.includes('已更新片子 demo'))
  assert.equal((await store.getFilm('demo')).title, 'Demo Renamed')
  assert.equal((await store.getFilm('demo')).dir, '/work/demo')

  const missingSession = await filmTool.execute({ action: 'register', title: 'Bad', dir: '', session: 'nope' }, {})
  assert.ok(missingSession.text.includes('不存在'))
  assert.equal(await store.getFilm('bad'), null)

  const relativeDir = await filmTool.execute({ action: 'register', title: 'Rel', dir: 'relative/path' }, {})
  assert.ok(relativeDir.text.includes('绝对路径'))
  assert.equal(await store.getFilm('rel'), null)

  const badId = await filmTool.execute({ action: 'register', id: '../x', title: 'x', dir: '' }, {})
  assert.ok(badId.text.includes('id 要匹配'))
})

test('tool clapperboard_film: no arguments returns the film bound to the calling session; unbound explains', async (t) => {
  const { store, byName } = await setup(t)
  await store.updateFilm('demo', { dir: '/work/demo-dir', folder: 'Demo' })
  const filmTool = byName.clapperboard_film
  assert.equal(filmTool.parameters.required, undefined)
  const current = await filmTool.execute({}, { agent: { id: 's1' } })
  assert.ok(current.text.includes('Demo'))
  assert.ok(current.text.includes('/work/demo-dir'))
  const noArgs = await filmTool.execute(undefined, { agent: { id: 's1' } })
  assert.ok(noArgs.text.includes('/work/demo-dir'))
  const unbound = await filmTool.execute({}, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))
  const noCaller = await filmTool.execute({})
  assert.ok(noCaller.text.includes('没找到当前会话绑定的片子'))
})

test('tool clapperboard_notes: list default sent with fields and thread; state filter; missing film', async (t) => {
  const { store, byName } = await setup(t)
  const notesTool = byName.clapperboard_notes
  const frame = (await store.addNote('demo', {
    version: 'v01', kind: 'frame', frame: 14, comment: '这一镜糊', image: TINY_JPEG_B64,
  })).note
  const filmNote = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '整片说一句' })).note
  const draft = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '还没发' })).note
  await store.updateNote('demo', frame.id, {
    followup: { version: 'v01', comment: '还是糊', image: TINY_JPEG_B64 },
  })
  // simulate sent + director reply on frame note
  const notes = await store.readNotes('demo')
  for (const note of notes) {
    if (note.id === frame.id || note.id === filmNote.id) Object.assign(note,{state:'sent',sentAt:new Date().toISOString()})
  }
  await store.writeNotes('demo', notes)
  await store.answerNote('demo', frame.id, { verdict: 'fixed', text: '改了 k2', version: 'v01', shots: ['b'] })

  const sentList = await notesTool.execute({ action: 'list', film: 'demo' })
  assert.ok(!sentList.text.includes(frame.id))
  assert.ok(sentList.text.includes('整片说一句'))
  assert.ok(!sentList.text.includes(draft.id))

  const reviewList = await notesTool.execute({ action: 'list', film: 'demo', state: 'review' })
  assert.ok(reviewList.text.includes(frame.id))
  assert.ok(reviewList.text.includes('这一镜糊'))
  assert.ok(reviewList.text.includes('镜头 b（第 2 镜）'))
  assert.ok(reviewList.text.includes('帧 14'))
  assert.ok(reviewList.text.includes(join(store.filmDir('demo'), frame.image)))
  assert.ok(reviewList.text.includes('thread：'))
  assert.ok(reviewList.text.includes('还是糊'))
  assert.ok(reviewList.text.includes(`notes/${frame.id}.0.jpg`))

  const draftList = await notesTool.execute({ action: 'list', film: 'demo', state: 'draft' })
  assert.match(draftList.text, /尚未发送/)
  assert.ok(!draftList.text.includes(draft.id))
  assert.ok(!draftList.text.includes(frame.id))

  const bySession = await notesTool.execute({ action: 'list', state: 'sent' }, { agent: { id: 's1' } })
  assert.ok(bySession.text.includes('Demo（demo）'))

  const unbound = await notesTool.execute({ action: 'list', state: 'sent' }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))
  const noCaller = await notesTool.execute({ action: 'list', state: 'sent' })
  assert.ok(noCaller.text.includes('没找到当前会话绑定的片子'))

  const missing = await notesTool.execute({ action: 'list', film: 'nope' })
  assert.ok(missing.text.includes('没有这部片：nope'))
})

test('tool clapperboard_notes: answer rejects and success; resolve/reopen removed; spoken records verbatim', async (t) => {
  const { store, byName } = await setup(t)
  const notesTool = byName.clapperboard_notes
  const note = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: 'x' })).note
  const notes = await store.readNotes('demo')
  notes[0].state = 'sent'
  await store.writeNotes('demo', notes)

  const noShots = await notesTool.execute({ action: 'answer', film: 'demo', note: note.id, verdict: 'fixed', text: '改了' })
  assert.ok(noShots.text.includes('verdict=fixed 必须给 shots'))
  const unknownShot = await notesTool.execute({ action: 'answer', film: 'demo', note: note.id, verdict: 'fixed', text: '改了', shots: ['zzz'] })
  assert.ok(unknownShot.text.includes('镜头表没有的镜头号：zzz'))
  const missingNote = await notesTool.execute({ action: 'answer', film: 'demo', note: 'nope', verdict: 'not_fixed', text: 'x' })
  assert.ok(missingNote.text.includes('不存在'))

  const fixed = await notesTool.execute({ action: 'answer', film: 'demo', note: note.id, verdict: 'fixed', text: '改了 a', shots: ['a'] })
  assert.ok(fixed.text.includes('已回批注'))
  assert.ok(fixed.text.includes('fixed'))
  let updated = (await store.readNotes('demo')).find((item) => item.id === note.id)
  assert.equal(updated.state, 'review')
  assert.deepEqual(updated.answer.shots, ['a'])
  assert.equal(updated.answer.version, 'v01')

  const notFixed = await notesTool.execute({
    action: 'answer', film: 'demo', note: note.id, verdict: 'not_fixed', text: '先不改', version: 'v01',
  })
  assert.ok(notFixed.text.includes('已回批注'))
  updated = (await store.readNotes('demo')).find((item) => item.id === note.id)
  assert.equal(updated.answer.verdict, 'not_fixed')
  assert.equal(updated.thread.length, 2)

  const spoken = await notesTool.execute({
    action: 'spoken', film: 'demo', version: 'v01', comment: '原话 照抄', shot: 'a', frame: 3,
  }, { agent: { id: 's1' } })
  assert.ok(spoken.text.includes('已记下口头意见'))
  const spokenNote = (await store.readNotes('demo')).find((item) => item.kind === 'spoken')
  assert.equal(spokenNote.state, 'sent')
  assert.equal(spokenNote.comment, '原话 照抄')
  assert.equal(spokenNote.frame, 3)
  assert.equal(spokenNote.shot.id, 'a')
  assert.equal(spokenNote.version, 'v01')

  const badShot = await notesTool.execute({ action: 'spoken', film: 'demo', version: 'v01', comment: 'x', shot: 'zzz' })
  assert.ok(badShot.text.includes('没有镜头号 zzz'))
  const badFrame = await notesTool.execute({ action: 'spoken', film: 'demo', version: 'v01', comment: 'x', frame: 99 })
  assert.ok(badFrame.text.includes('超出这一版的范围'))
  const noComment = await notesTool.execute({ action: 'spoken', film: 'demo', version: 'v01', comment: '' })
  assert.ok(noComment.text.includes('comment'))

  const resolve = await notesTool.execute({ action: 'resolve', film: 'demo' })
  assert.ok(resolve.text.includes('未知 action'))
})

test('tool clapperboard_publish: success and reject text', async (t) => {
  const { store, byName } = await setup(t)
  const publishTool = byName.clapperboard_publish
  const work = join(store.filmsRoot, '..', 'work')
  await mkdir(work, { recursive: true })
  const red = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const blue = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = join(work, 'delivery.json')
  await writeFile(delivery, JSON.stringify({
    film: 'demo', label: 'v02', video: red, timeline, say: '新版本', answers: [],
  }))
  const ok = await publishTool.execute({ film: 'demo', delivery })
  assert.ok(ok.text.includes('已交片 demo · v02'))
  assert.ok(ok.text.includes('2 镜 / 24 帧'))
  assert.equal((await store.readVersions('demo')).length, 2)

  const badDelivery = join(work, 'delivery-bad.json')
  await writeFile(badDelivery, JSON.stringify({
    film: 'demo', label: 'v02', video: blue, timeline, say: '换文件',
  }))
  const rejected = await publishTool.execute({ film: 'demo', delivery: badDelivery })
  assert.ok(rejected.text.includes('换一个版本号'))
  assert.equal((await store.readVersions('demo')).length, 2)
})

test('tool clapperboard_publish: omits film, resolves by caller session; delivery film may be omitted; unbound says so', async (t) => {
  const { store, byName } = await setup(t)
  const publishTool = byName.clapperboard_publish
  const work = join(store.filmsRoot, '..', 'work-session')
  await mkdir(work, { recursive: true })
  const red = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const delivery = join(work, 'delivery.json')
  await writeFile(delivery, JSON.stringify({
    label: 'v03', video: red, timeline, say: '不带片子 id', answers: [],
  }))
  const ok = await publishTool.execute({ delivery }, { agent: { id: 's1' } })
  assert.ok(ok.text.includes('已交片 demo · v03'))
  assert.equal((await store.readVersions('demo')).length, 2)

  const unbound = await publishTool.execute({ delivery }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))
  const noCaller = await publishTool.execute({ delivery })
  assert.ok(noCaller.text.includes('没找到当前会话绑定的片子'))
})

test('tool clapperboard_notes: answer/spoken omit film and resolve by caller session', async (t) => {
  const { store, byName } = await setup(t)
  const notesTool = byName.clapperboard_notes
  const note = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: 'x' })).note
  const notes = await store.readNotes('demo')
  notes[0].state = 'sent'
  await store.writeNotes('demo', notes)
  const answered = await notesTool.execute({
    action: 'answer', note: note.id, verdict: 'fixed', text: '改了', shots: ['a'],
  }, { agent: { id: 's1' } })
  assert.ok(answered.text.includes(`已回批注 ${note.id}`))
  const spoken = await notesTool.execute({
    action: 'spoken', version: 'v01', comment: '原话',
  }, { agent: { id: 's1' } })
  assert.ok(spoken.text.includes('已记下口头意见'))
  const unbound = await notesTool.execute({
    action: 'answer', note: note.id, verdict: 'fixed', text: '改了', shots: ['a'],
  }, { agent: { id: 'nobody' } })
  assert.ok(unbound.text.includes('没找到当前会话绑定的片子'))
})

test('index apply registers the four director tools via ctx.inject(tools)', async (t) => {
  const dir = await tempDir(t)
  const dshHome = join(dir, '.dsh')
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  t.after(() => { if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome })
  const registered = []
  const controller = fakeController()
  const ctx = {
    get: (name) => (name === 'sessionController' ? controller : undefined),
    inject: (deps, cb) => {
      if (deps.includes('tools')) {
        cb({
          effect: (fn) => fn(),
          tools: { register: (tool) => { registered.push(tool); return () => {} } },
        })
      }
    },
  }
  const started = start(ctx, { filmsRoot: join(dir, 'films') })
  assert.deepEqual(registered.map((tool) => tool.name), ['clapperboard_film', 'clapperboard_publish', 'clapperboard_notes', 'clapperboard_samples', 'clapperboard_status', 'clapperboard_cards', 'clapperboard_story', 'clapperboard_idea', 'clapperboard_reference'])
  await started // startup still writes the folder note into dir
})

test('tool clapperboard_film register: refuses session bound to another active film; same film idempotent; archived frees', async (t) => {
  const { store, byName } = await setup(t)
  const filmTool = byName.clapperboard_film
  const message = '这个对话已经是《Demo》的导演了，给这部片新开一个'

  const newBind = await filmTool.execute({ action: 'register', id: 'other', title: 'Other', dir: '', session: 's1' }, {})
  assert.ok(newBind.text.includes(message))
  assert.equal(await store.getFilm('other'), null)

  await store.createFilm(minimalFilm('unbound', { title: 'Unbound' }))
  const existingBind = await filmTool.execute({ action: 'register', id: 'unbound', session: 's1' }, {})
  assert.ok(existingBind.text.includes(message))
  assert.equal((await store.getFilm('unbound')).session, null)

  const same = await filmTool.execute({ action: 'register', id: 'demo', session: 's1', dir: '/work/demo' }, {})
  assert.ok(same.text.includes('已更新片子 demo'))
  assert.equal((await store.getFilm('demo')).session.id, 's1')

  await store.updateFilm('demo', { archived: true })
  const freed = await filmTool.execute({ action: 'register', id: 'other', title: 'Other', dir: '', session: 's1' }, {})
  assert.ok(freed.text.includes('已登记片子 other'))
  assert.equal((await store.getFilm('other')).session.id, 's1')
})

test('tools without film: an archived film that still remembers the session does not shadow the active one', async (t) => {
  const { store, byName } = await setup(t)
  await store.updateFilm('demo', { archived: true })
  const freed = await byName.clapperboard_film.execute({ action: 'register', id: 'other', title: 'Other', dir: '', session: 's1' }, {})
  assert.ok(freed.text.includes('已登记片子 other'))
  // Touch the archived film afterwards so it is the most recently updated one.
  await store.updateFilm('demo', { title: 'Demo (old)' })
  const listed = await byName.clapperboard_notes.execute({ action: 'list' }, { agent: { id: 's1' } })
  assert.ok(!listed.text.includes('Demo (old)'), listed.text)
})
