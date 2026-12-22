import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore, hashFile } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createTools } from '../host/tools.js'
import { readInbox } from '../host/inbox.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo, TINY_JPEG_B64 } from './helpers.js'

function timelineShots(noteB = '') {
  return [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info' },
    { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', ...(noteB ? { note: noteB } : {}) },
  ]
}

async function setup(t, { filmId = 'demo', withFilm = true, versions, shots, notes = [] } = {}) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const red = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const blue = makeVideo(join(work, 'blue.mp4'), { color: 'blue', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: timelineShots('nota cut') }))
  const cut = join(work, 'cut.json')
  await writeFile(cut, JSON.stringify({ shots: [{ id: 'b', note: 'cut note for b' }] }))
  const preview = join(work, 'preview.jpg')
  await writeFile(preview, Buffer.from(TINY_JPEG_B64, 'base64'))
  if (withFilm) {
    await store.createFilm(minimalFilm(filmId, { title: filmId }))
    if (versions) await store.writeVersions(filmId, versions)
    if (shots) await store.writeShots(filmId, shots.label, shots.doc)
  }
  const deliveries = []
  async function delivery(overrides = {}) {
    const path = join(work, `delivery-${deliveries.length + 1}.json`)
    deliveries.push(path)
    await writeFile(path, JSON.stringify({
      film: filmId,
      label: 'v05',
      base: null,
      kind: null,
      video: red,
      timeline,
      cut,
      say: '改好了',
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
  return { dir, store, work, red, blue, timeline, cut, preview, delivery }
}

test('publish: unchecked gate explanation reaches the board inbox without a shot', async (t) => {
  const { store, delivery } = await setup(t)
  const gates = [{ name: 'check', ok: null, line: '没读到结果' }]
  const say = 'check 没验：检查未运行'
  const open = [{ shots: [], say }]
  assert.equal((await publishDelivery(store, 'demo', await delivery({ gates, open }))).ok, true)
  const [version] = await store.readVersions('demo')
  assert.deepEqual(version.gates, gates)
  assert.deepEqual(version.open, open)
  const item = (await readInbox(store, null, 'demo')).items.find((entry) => entry.kind === 'open')
  assert.equal(item.say, say)
  assert.equal(item.at, null)
  assert.equal(item.state, 'new')
})

test('publish: reject a 65-character label before reading the video', async (t) => {
  const { store, delivery } = await setup(t)
  const result = await publishDelivery(store, 'demo', await delivery({ label: 'v' + '9'.repeat(64), video: '' }))
  assert.equal(result.error, 'bad_label')
  assert.match(result.message, /64/)
})

test('publish: case aliases cannot overwrite media or shots, even on identical video', async (t) => {
  const { store, delivery, timeline, red, blue } = await setup(t)
  const original = await delivery({ label: 'V02' })
  assert.equal((await publishDelivery(store, 'demo', original)).mode, 'new')
  const snapshot = async () => Promise.all([
    readFile(store.mediaPath('demo', 'V02')), readFile(join(store.filmDir('demo'), 'shots/V02.json')),
    store.readVersions('demo'),
  ])
  const before = await snapshot()
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, shots: timelineShots('different') }))
  for (const video of [blue, red]) {
    const result = await publishDelivery(store, 'demo', await delivery({ label: 'v02', video }))
    assert.equal(result.error, 'label_taken')
    assert.match(result.message, /V02.*换/)
    assert.deepEqual(await snapshot(), before)
  }
  assert.equal((await publishDelivery(store, 'demo', original)).mode, 'redeliver')
})

test('publish: success writes version, media, shots, diff and answers; same sha re-delivery updates slip only', async (t) => {
  const { store, red, preview, delivery } = await setup(t, {
    versions: [minimalVersion('v04', { video: 'media/v04.mp4' })],
    shots: { label: 'v04', doc: minimalShots({ shots: timelineShots() }) },
  })
  const note1 = (await store.addNote('demo', { version: 'v04', kind: 'film', comment: '整片意见' })).note
  const note2 = (await store.addNote('demo', { version: 'v04', kind: 'frame', frame: 15, comment: 'b 有问题' })).note
  const path = await delivery({
    label: 'v05',
    base: 'v04',
    kind: 'sample',
    say: '切半字的都修了',
    changed: ['改了 b'],
    open: ['c11 还糊'],
    decide: [{
      id: 'd1', q: '选哪个',
      options: [{ label: 'a', image: preview }, { label: 'b', image: preview }],
      suggest: 'a', assume: 0,
    }],
    gates: [{ name: 'check', ok: false, line: '结果：FAIL 1 项（刀长中位 1.88s > 1.5s）' }, { name: 'motion', ok: null, line: '' }],
    answers: [
      { note: note1.id, verdict: 'fixed', text: '改了 b 一镜', shots: ['b'] },
      { note: note2.id, verdict: 'not_fixed', text: '这条先不改，原因写在 open' },
    ],
  })
  const result = await publishDelivery(store, 'demo', path)
  assert.equal(result.error, undefined)
  assert.equal(result.ok, true)
  assert.equal(result.label, 'v05')
  assert.deepEqual(result.diff, ['b'])
  assert.equal(result.answers, 2)
  assert.equal(result.mode, 'new')

  const versions = await store.readVersions('demo')
  assert.deepEqual(versions.map((v) => v.label), ['v04', 'v05'])
  const v05 = versions[1]
  assert.equal(v05.base, 'v04')
  assert.equal(v05.kind, 'sample')
  assert.equal(v05.video, 'media/v05.mp4')
  assert.equal(v05.fps, 24)
  assert.equal(v05.frames, 24)
  assert.deepEqual(v05.size, [64, 36])
  assert.equal(v05.shotCount, 2)
  assert.equal(v05.say, '切半字的都修了')
  assert.deepEqual(v05.changed, [{ shots: [], say: '改了 b' }])
  assert.deepEqual(v05.open, [{ shots: [], say: 'c11 还糊' }])
  assert.deepEqual(v05.decide, [{
    id: 'd1', q: '选哪个',
    options: [
      { label: 'a', hasImage: true, image: 'decide/v05/q1-d1-0.jpg' },
      { label: 'b', hasImage: true, image: 'decide/v05/q1-d1-1.jpg' },
    ],
    suggest: 'a',
    assume: 0,
    blocking: false,
  }])
  assert.deepEqual(v05.gates, [
    { name: 'check', ok: false, line: '结果：FAIL 1 项（刀长中位 1.88s > 1.5s）' },
    { name: 'motion', ok: null, line: '' },
  ])
  assert.deepEqual(v05.diff, ['b'])
  assert.equal(v05.source.path, red)
  assert.equal(v05.source.sha256, await hashFile(red))
  assert.ok(v05.source.size > 0)
  assert.ok(v05.source.mtime)
  assert.ok(!Number.isNaN(Date.parse(v05.at)))

  const media = await readFile(store.mediaPath('demo', 'v05'))
  assert.deepEqual(media, await readFile(red))
  const shots = await store.readShots('demo', 'v05')
  assert.equal(shots.shots.find((shot) => shot.id === 'b').note, 'cut note for b')

  const notes = await store.readNotes('demo')
  const n1 = notes.find((note) => note.id === note1.id)
  const n2 = notes.find((note) => note.id === note2.id)
  assert.equal(n1.state, 'review')
  assert.equal(n1.answer.verdict, 'fixed')
  assert.deepEqual(n1.answer.shots, ['b'])
  assert.equal(n1.answer.version, 'v05')
  assert.equal(n1.answer.text, '改了 b 一镜')
  assert.ok(n1.answer.at)
  assert.equal(n1.thread.length, 1)
  assert.equal(n1.thread[0].by, 'director')
  assert.equal(n1.thread[0].version, 'v05')
  assert.equal(n1.thread[0].answer.verdict, 'fixed')
  assert.equal(n2.state, 'review')
  assert.equal(n2.answer.verdict, 'not_fixed')
  assert.equal(n2.answer.shots, undefined)
  assert.equal(n2.thread.length, 1)

  // Same label + same sha256: re-delivery only updates delivery slip and answers.
  const atBefore = v05.at
  const path2 = await delivery({
    label: 'v05',
    base: 'v04',
    video: red,
    say: '重交：只改了交片单',
    changed: ['只更新交片单'],
    decide: [],
    gates: [{ name: 'check', ok: true, line: '结果：PASS' }],
    answers: [{ note: note2.id, verdict: 'fixed', text: '又看了一眼，其实改了', shots: ['b'] }],
  })
  const redeliver = await publishDelivery(store, 'demo', path2)
  assert.equal(redeliver.error, undefined)
  assert.equal(redeliver.mode, 'redeliver')
  const versionsAfter = await store.readVersions('demo')
  assert.equal(versionsAfter.length, 2)
  assert.equal(versionsAfter[1].at, atBefore)
  assert.equal(versionsAfter[1].say, '重交：只改了交片单')
  assert.deepEqual(versionsAfter[1].changed, [{ shots: [], say: '只更新交片单' }])
  assert.equal(versionsAfter[1].video, 'media/v05.mp4')
  const n2After = (await store.readNotes('demo')).find((note) => note.id === note2.id)
  assert.equal(n2After.answer.verdict, 'fixed')
  assert.deepEqual(n2After.answer.shots, ['b'])
  assert.equal(n2After.thread.length, 2)
})

test('publish: reject unregistered film', async (t) => {
  const { store, delivery } = await setup(t, { withFilm: false })
  const path = await delivery()
  const result = await publishDelivery(store, 'nope', path)
  assert.ok(result.error)
  assert.ok(result.message.includes('先用 clapperboard_film register'))
  // via tool text too
  const [filmTool, publishTool] = createTools({ store, getController: () => null })
  const out = await publishTool.execute({ film: 'nope', delivery: path })
  assert.ok(out.text.includes('先用 clapperboard_film register'))
  assert.equal(filmTool.name, 'clapperboard_film')
})

test('publish: reject same label with a different sha256 (换一个版本号)', async (t) => {
  const { store, red, blue, delivery } = await setup(t)
  const first = await publishDelivery(store, 'demo', await delivery({ label: 'v05', video: red }))
  assert.equal(first.error, undefined)
  const versionsBefore = await readFile(store.versionsPath('demo'), 'utf8')
  const notesBefore = await readFile(store.notesPath('demo'), 'utf8').catch(() => '')
  const second = await publishDelivery(store, 'demo', await delivery({ label: 'v05', video: blue }))
  assert.equal(second.error, 'label_taken')
  assert.ok(second.message.includes('这个版本号已经交过别的文件，换一个版本号'))
  assert.equal(await readFile(store.versionsPath('demo'), 'utf8'), versionsBefore)
  assert.equal(await readFile(store.notesPath('demo'), 'utf8').catch(() => ''), notesBefore)
})

test('publish: reject unreadable video or timeline', async (t) => {
  const { store, work, delivery } = await setup(t)
  const noVideo = await publishDelivery(store, 'demo', await delivery({ video: join(work, 'missing.mp4') }))
  assert.equal(noVideo.error, 'no_video')
  assert.ok(noVideo.message.includes('成片读不到'))
  const noTimeline = await publishDelivery(store, 'demo', await delivery({ timeline: join(work, 'missing.json') }))
  assert.equal(noTimeline.error, 'no_timeline')
  assert.ok(noTimeline.message.includes('镜头表读不到'))
  assert.equal((await store.readVersions('demo')).length, 0)
})

test('publish: reject shot table whose frame count differs from video by more than 1', async (t) => {
  const { store, work, delivery } = await setup(t)
  const badTimeline = join(work, 'timeline-27.json')
  await writeFile(badTimeline, JSON.stringify({ fps: 24, frames: 27, size: [64, 36], shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info' },
    { id: 'b', start: 12, end: 27, kind: 'model', motion: 'model' },
  ] }))
  const result = await publishDelivery(store, 'demo', await delivery({ timeline: badTimeline }))
  assert.equal(result.error, 'frame_mismatch')
  assert.ok(result.message.includes('差超过 1 帧'))
  assert.equal((await store.readVersions('demo')).length, 0)
})

test('publish: reject answers whose note does not exist', async (t) => {
  const { store, delivery } = await setup(t)
  const result = await publishDelivery(store, 'demo', await delivery({
    answers: [{ note: 'nope', verdict: 'not_fixed', text: 'x' }],
  }))
  assert.equal(result.error, 'no_note')
  assert.ok(result.message.includes('批注 nope 不存在'))
  assert.equal((await store.readVersions('demo')).length, 0)
})

test('publish: reject verdict=fixed without shots, or with unknown shot ids', async (t) => {
  const { store, delivery } = await setup(t, { shots: { label: 'v04', doc: minimalShots() } })
  await store.writeVersions('demo', [minimalVersion('v04')])
  const note = (await store.addNote('demo', { version: 'v04', kind: 'film', comment: 'x' })).note

  const noShots = await publishDelivery(store, 'demo', await delivery({
    answers: [{ note: note.id, verdict: 'fixed', text: '改好了' }],
  }))
  assert.equal(noShots.error, 'missing_shots')
  assert.ok(noShots.message.includes('verdict=fixed 必须给 shots'))

  const badShots = await publishDelivery(store, 'demo', await delivery({
    answers: [{ note: note.id, verdict: 'fixed', text: '改好了', shots: ['zzz'] }],
  }))
  assert.equal(badShots.error, 'unknown_shots')
  assert.ok(badShots.message.includes('镜头表没有的镜头号：zzz'))
  assert.equal((await store.readVersions('demo')).length, 1)
})

test('publish: reject decide > 3 or any question with options > 4', async (t) => {
  const { store, delivery } = await setup(t)
  const fourDecide = [1, 2, 3, 4].map((i) => ({ id: `d${i}`, q: `q${i}`, options: ['a', 'b'] }))
  const tooManyDecide = await publishDelivery(store, 'demo', await delivery({ decide: fourDecide }))
  assert.equal(tooManyDecide.error, 'bad_decide')
  assert.ok(tooManyDecide.message.includes('decide 超过 3 个'))

  const fiveOptions = await publishDelivery(store, 'demo', await delivery({
    decide: [{ id: 'd1', q: '选哪个', options: ['a', 'b', 'c', 'd', 'e'], assume: 0 }],
  }))
  assert.equal(fiveOptions.error, 'bad_decide')
  assert.ok(fiveOptions.message.includes('最多 4 个选项'))
  assert.equal((await store.readVersions('demo')).length, 0)
})

test('publish: reject base that does not exist', async (t) => {
  const { store, delivery } = await setup(t, { versions: [minimalVersion('v04')] })
  const result = await publishDelivery(store, 'demo', await delivery({ label: 'v05-b', base: 'v00' }))
  assert.equal(result.error, 'no_base')
  assert.ok(result.message.includes('base 指的版本 v00 不存在'))
  assert.equal((await store.readVersions('demo')).length, 1)
})

test('publish: video null backfill is accepted; frame check still applies', async (t) => {
  const { store, blue, work, delivery } = await setup(t, {
    filmId: 'rig',
    versions: [minimalVersion('v28', { video: null })],
    shots: { label: 'v28', doc: minimalShots() },
  })
  const note = (await store.addNote('rig', { version: 'v28', kind: 'film', comment: '旧意见' })).note
  // mark it sent to mirror migrated state
  const notes = await store.readNotes('rig')
  notes[0].state = 'sent'
  await store.writeNotes('rig', notes)

  const badTimeline = join(work, 'rig-bad.json')
  await writeFile(badTimeline, JSON.stringify({ fps: 24, frames: 30, size: [64, 36], shots: [
    { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info' },
    { id: 'b', start: 12, end: 30, kind: 'model', motion: 'model' },
  ] }))
  const mismatch = await publishDelivery(store, 'rig', await delivery({
    film: 'rig', label: 'v28', video: blue, timeline: badTimeline,
  }))
  assert.equal(mismatch.error, 'frame_mismatch')
  assert.equal((await store.readVersions('rig'))[0].video, null)

  // Use the migrated/normalized shots file as the delivery timeline.
  const result = await publishDelivery(store, 'rig', await delivery({
    film: 'rig',
    label: 'v28',
    video: blue,
    timeline: store.shotsPath('rig', 'v28'),
    cut: null,
    say: '补齐成片',
    changed: ['补上成片'],
    answers: [{ note: note.id, verdict: 'not_fixed', text: '这一条先不改' }],
  }))
  assert.equal(result.error, undefined)
  assert.equal(result.mode, 'backfill')
  const versions = await store.readVersions('rig')
  assert.equal(versions.length, 1)
  assert.equal(versions[0].video, 'media/v28.mp4')
  assert.equal(versions[0].source.sha256, await hashFile(blue))
  assert.equal(versions[0].say, '补齐成片')
  assert.deepEqual(versions[0].changed, [{ shots: [], say: '补上成片' }])
  assert.equal(existsSync(store.mediaPath('rig', 'v28')), true)
  const rigShots = await store.readShots('rig', 'v28')
  assert.equal(rigShots.shots[0].note, 'shot a')
  assert.equal(rigShots.shots[1].note, 'shot b')
  const answered = (await store.readNotes('rig')).find((item) => item.id === note.id)
  assert.equal(answered.state, 'review')
  assert.equal(answered.answer.verdict, 'not_fixed')
})

test('publish: backfill also rejects another file when video already exists', async (t) => {
  const { store, red, blue, delivery } = await setup(t)
  assert.equal((await publishDelivery(store, 'demo', await delivery({ label: 'v05', video: red }))).error, undefined)
  const result = await publishDelivery(store, 'demo', await delivery({ label: 'v05', video: blue }))
  assert.equal(result.error, 'label_taken')
})

test('publish: timeline caption kept on shots and counts in diff; changed/open accept objects and normalize', async (t) => {
  const { store, work, timeline, preview, delivery } = await setup(t, {
    versions: [minimalVersion('v04', { video: 'media/v04.mp4' })],
    shots: { label: 'v04', doc: minimalShots({ shots: timelineShots() }) },
  })
  await writeFile(timeline, JSON.stringify({
    fps: 24, frames: 24, size: [64, 36],
    shots: [
      { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', caption: '开场一句人话' },
      { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', caption: '夜班车驶过路口' },
    ],
  }))
  const path = await delivery({
    label: 'v05',
    base: 'v04',
    changed: ['旧字符串一项', { shots: ['a'], say: '改了 a 这一镜' }],
    open: [{ shots: ['b'], say: 'b 还没修好' }, '旧字符串还没修'],
    decide: [{
      id: 'd1', q: '选哪个',
      options: [{ label: '就是那一镜', shot: 'b', version: 'v04' }, { label: '纯文字', image: preview }],
      suggest: '就是那一镜',
      assume: 1,
      blocking: true,
    }],
  })
  const result = await publishDelivery(store, 'demo', path)
  assert.equal(result.error, undefined)
  assert.deepEqual(result.diff, ['a', 'b'])
  const v05 = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  assert.deepEqual(v05.changed, [
    { shots: [], say: '旧字符串一项' },
    { shots: ['a'], say: '改了 a 这一镜' },
  ])
  assert.deepEqual(v05.open, [
    { shots: ['b'], say: 'b 还没修好' },
    { shots: [], say: '旧字符串还没修' },
  ])
  assert.deepEqual(v05.decide, [{
    id: 'd1', q: '选哪个',
    options: [
      { label: '就是那一镜', shot: 'b', version: 'v04', hasImage: false },
      { label: '纯文字', hasImage: true, image: 'decide/v05/q1-d1-1.jpg' },
    ],
    suggest: '就是那一镜',
    assume: 1,
    blocking: true,
  }])
  const shots = await store.readShots('demo', 'v05')
  assert.equal(shots.shots[0].caption, '开场一句人话')
  assert.equal(shots.shots[1].caption, '夜班车驶过路口')
})

test('publish: decide image option copies preview into panel storage; missing image rejected', async (t) => {
  const { store, work, preview, delivery } = await setup(t)
  const missing = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    decide: [{
      id: 'd1', q: '选哪张', assume: 1,
      options: [{ label: '缺图', image: join(work, 'nope.jpg') }, { label: '有图', image: preview }],
    }],
  }))
  assert.equal(missing.error, 'bad_decide')
  assert.ok(missing.message.includes('图读不到'))
  assert.equal((await store.readVersions('demo')).length, 0)

  const ok = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    decide: [{
      id: 'd1', q: '选哪张', assume: 0,
      options: [{ label: '有画面', image: preview }, { label: '另一张', image: preview }],
    }],
  }))
  assert.equal(ok.error, undefined)
  const v05 = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  const [withImage, withoutImage] = v05.decide[0].options
  assert.equal(withImage.hasImage, true)
  assert.equal(withImage.label, '有画面')
  assert.match(withImage.image, /^decide\/v05\//)
  assert.deepEqual(await readFile(join(store.filmDir('demo'), withImage.image)), Buffer.from(TINY_JPEG_B64, 'base64'))
  assert.equal(withoutImage.hasImage, true)
  assert.equal(v05.decide[0].assume, 0)
  assert.equal(v05.decide[0].blocking, false)

  // Redelivery with same video updates slip and replaces the preview bytes.
  const preview2 = join(work, 'preview2.png')
  await writeFile(preview2, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
  const redo = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    decide: [{
      id: 'd1', q: '选哪张', assume: 0,
      options: [{ label: '换图', image: preview2 }, { label: '另一张', image: preview }],
    }],
  }))
  assert.equal(redo.error, undefined)
  const v05b = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  assert.equal(v05b.decide[0].options[0].hasImage, true)
  assert.match(v05b.decide[0].options[0].image, /\.png$/)
  assert.deepEqual(await readFile(join(store.filmDir('demo'), v05b.decide[0].options[0].image)), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
})

test('publish: same-label redelivery merges decide by id, keeps answered/withdrawn/tool-added ideas', async (t) => {
  const { store, preview, delivery } = await setup(t)
  const { addIdea, withdrawIdea } = await import('../host/ideas.js')
  const firstPath = await delivery({
    label: 'v05',
    decide: [
      {
        id: 'd1', q: '旧问法', assume: 0,
        options: [{ label: 'a', image: preview }, { label: 'b', image: preview }],
      },
      {
        id: 'ia', q: '旧主意', kind: 'idea',
        options: [{ label: '现在这样', image: preview }, { label: '导演想这样', image: preview }],
      },
    ],
  })
  const first = await publishDelivery(store, 'demo', firstPath)
  assert.equal(first.error, undefined)

  const keepIdea = await addIdea(store, 'demo', { say: '追加保留的主意', proposed: preview, now: preview })
  assert.equal(keepIdea.error, undefined)
  const dropIdea = await addIdea(store, 'demo', { say: '追加再撤回的主意', proposed: preview, now: preview })
  assert.equal(dropIdea.error, undefined)

  const answered = await store.decide('demo', { version: 'v05', id: 'ia', answer: 0 })
  assert.equal(answered.error, undefined)
  const withdrawn = await withdrawIdea(store, 'demo', dropIdea.id)
  assert.equal(withdrawn.ok, true)
  const before = (await store.readVersions('demo')).find((version) => version.label === 'v05')
  const answeredAt = before.decide.find((question) => question.id === 'ia').answeredAt

  const secondPath = await delivery({
    label: 'v05',
    decide: [
      {
        id: 'd1', q: '新问法', assume: 1,
        options: [{ label: 'a2', image: preview }, { label: 'b2', image: preview }],
      },
      {
        id: 'ia', q: '新主意题面', kind: 'idea',
        options: [{ label: '现在这样', image: preview }, { label: '导演想这样', image: preview }],
      },
      {
        id: 'd2', q: '新题', assume: 0,
        options: [{ label: 'x', image: preview }, { label: 'y', image: preview }],
      },
    ],
  })
  const second = await publishDelivery(store, 'demo', secondPath)
  assert.equal(second.error, undefined)
  const after = (await store.readVersions('demo')).find((version) => version.label === 'v05')
  assert.equal(new Set(after.decide.map((question) => question.id)).size, after.decide.length)
  const byId = Object.fromEntries(after.decide.map((question) => [question.id, question]))

  assert.equal(byId.d1.q, '新问法')
  assert.equal(byId.d1.assume, 1)
  assert.deepEqual(byId.d1.options.map((option) => option.label), ['a2', 'b2'])
  assert.equal(byId.ia.q, '新主意题面')
  assert.equal(byId.ia.answer, '0')
  assert.equal(byId.ia.answeredAt, answeredAt)
  assert.equal((await store.decide('demo',{version:'v05',id:'d1',answer:'a',round:1})).error,'stale')
  assert.equal((await store.decide('demo',{version:'v05',id:'ia',answer:1,round:1})).error,'stale')
  const {optionIds} = await import('../host/choice.js')
  assert.equal((await store.decide('demo',{version:'v05',id:'d1',answer:'a2',round:2})).error,'stale')
  assert.equal((await store.decide('demo',{version:'v05',id:'d1',optionId:optionIds('v05',byId.d1)[0],round:2})).error,undefined)
  assert.notEqual(byId.d1.options[0].image,before.decide.find(q=>q.id==='d1').options[0].image)
  assert.ok(byId[keepIdea.id])
  assert.equal(byId[keepIdea.id].withdrawn, undefined)
  assert.equal(byId[dropIdea.id].withdrawn, true)
  assert.ok(byId.d2)
})

test('publish: same-label redelivery skips identical answer text, keeping passed and owner follow-up draft', async (t) => {
  const { store, delivery } = await setup(t, {
    versions: [minimalVersion('v04', { video: 'media/v04.mp4' })],
    shots: { label: 'v04', doc: minimalShots({ shots: timelineShots() }) },
  })
  const note1 = (await store.addNote('demo', { version: 'v04', kind: 'film', comment: '整片意见' })).note
  const note2 = (await store.addNote('demo', { version: 'v04', kind: 'film', comment: '另一条意见' })).note
  const answers = [
    { note: note1.id, verdict: 'fixed', text: '改好了 a', shots: ['a'] },
    { note: note2.id, verdict: 'not_fixed', text: '这条先不改' },
  ]
  const first = await publishDelivery(store, 'demo', await delivery({ label: 'v05', answers }))
  assert.equal(first.error, undefined)

  const receipt = (await store.readNotes('demo')).find(n => n.id===note1.id)
  await store.updateNote('demo', note1.id, { pass: true, rev:0, replyAt:receipt.answer.at })
  await store.updateNote('demo', note2.id, { followup: { version: 'v05', comment: '再补一句' } })
  const before1 = (await store.readNotes('demo')).find((note) => note.id === note1.id)
  const before2 = (await store.readNotes('demo')).find((note) => note.id === note2.id)
  assert.equal(before1.state, 'passed')
  assert.equal(before2.state, 'draft')
  assert.equal(before1.thread.length, 1)
  assert.equal(before2.thread.length, 2)

  const second = await publishDelivery(store, 'demo', await delivery({ label: 'v05', answers }))
  assert.equal(second.error, undefined)
  const after1 = (await store.readNotes('demo')).find((note) => note.id === note1.id)
  const after2 = (await store.readNotes('demo')).find((note) => note.id === note2.id)
  assert.equal(after1.state, 'passed')
  assert.equal(after1.thread.length, 1)
  assert.equal(after1.answer.text, '改好了 a')
  assert.equal(after2.state, 'draft')
  assert.equal(after2.thread.length, 2)
  assert.equal(after2.answer.text, '这条先不改')
})

test('N03: auto-numbered decide question with different q becomes a new id; old answered question stays; explicit ids keep inheriting', async (t) => {
  const { store, preview, delivery } = await setup(t)
  const opt = (label) => ({ label, image: preview })
  const firstPath = await delivery({
    label: 'v05',
    decide: [
      { q: '镜头 a 换暖色', options: [opt('甲'), opt('乙')], assume: 0 },
      { q: '保留的问题', options: [opt('甲'), opt('乙')], assume: 1 },
    ],
  })
  const first = await publishDelivery(store, 'demo', firstPath)
  assert.equal(first.error, undefined)
  const v1 = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  assert.deepEqual(v1.decide.map((question) => question.id), ['d1', 'd2'])
  await store.decide('demo', { version: 'v05', id: 'd1', answer: 0 })
  await store.decide('demo', { version: 'v05', id: 'd2', answer: '乙' })

  const secondPath = await delivery({
    label: 'v05',
    decide: [
      { q: '镜头 b 改标题', options: [opt('新甲'), opt('新乙')], assume: 1 },
      { q: '保留的问题', options: [opt('甲'), opt('乙')], assume: 1 },
    ],
  })
  const second = await publishDelivery(store, 'demo', secondPath)
  assert.equal(second.error, undefined)
  const v2 = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  assert.deepEqual(v2.decide.map((question) => question.id), ['d1-2', 'd2', 'd1'])
  const byId = Object.fromEntries(v2.decide.map((question) => [question.id, question]))
  assert.equal(byId['d1-2'].q, '镜头 b 改标题')
  assert.ok(byId['d1-2'].options[0].image.includes('-d1-2-'), byId['d1-2'].options[0].image)
  assert.equal(byId.d1.q, '镜头 a 换暖色')
  assert.ok(byId.d1.options[0].image.includes('-d1-'), byId.d1.options[0].image)
  assert.equal(byId.d2.q, '保留的问题')
  const inbox2 = await readInbox(store, null, 'demo')
  const item2 = (id) => inbox2.items.find((item) => item.version === 'v05' && item.id === id)
  assert.equal(item2('d1').state, 'used')
  assert.equal(item2('d2').state, 'used')
  assert.equal(item2('d1-2').state, 'new')

  const thirdPath = await delivery({
    label: 'v05',
    decide: [
      { id: 'd1', q: '镜头 a 换暖色（细一点）', options: [opt('甲'), opt('乙')], assume: 0 },
    ],
  })
  const third = await publishDelivery(store, 'demo', thirdPath)
  assert.equal(third.error, undefined)
  const v3 = (await store.readVersions('demo')).find((v) => v.label === 'v05')
  const explicit = v3.decide.find((question) => question.id === 'd1')
  assert.equal(explicit.q, '镜头 a 换暖色（细一点）')
  assert.ok(v3.decide.some((question) => question.id === 'd1-2'))
  const inbox3 = await readInbox(store, null, 'demo')
  assert.equal(inbox3.items.find((item) => item.version === 'v05' && item.id === 'd1').state, 'used')
})

test('R08: publish skips an answer only against the current answer (text, verdict, version, shots), never older thread', async (t) => {
  const { store, delivery } = await setup(t, {
    versions: [minimalVersion('v04', { video: 'media/v04.mp4' })],
    shots: { label: 'v04', doc: minimalShots({ shots: timelineShots() }) },
  })
  const note = (await store.addNote('demo', { version: 'v04', kind: 'film', comment: '整片意见' })).note
  const stored = await store.readNotes('demo')
  stored[0].state = 'sent'
  stored[0].sentAt = '2026-01-01T00:00:00.000Z'
  await store.writeNotes('demo', stored)
  await store.answerNote('demo', note.id, { verdict: 'not_fixed', text: '没改好', version: 'v04' })

  // Same words as the current reply, but new verdict/version/shots -> a new answer.
  const first = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    answers: [{ note: note.id, verdict: 'fixed', text: '没改好', shots: ['b'] }],
  }))
  assert.equal(first.error, undefined)
  assert.equal(first.answers, 1)
  let after = (await store.readNotes('demo')).find((item) => item.id === note.id)
  assert.equal(after.answer.verdict, 'fixed')
  assert.equal(after.answer.version, 'v05')
  assert.deepEqual(after.answer.shots, ['b'])
  assert.equal(after.thread.length, 2)

  // A later real reply replaces the current answer; the older thread text must not suppress a new answer.
  await store.answerNote('demo', note.id, { verdict: 'fixed', text: '当前回话', version: 'v05', shots: ['b'] })
  const second = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    answers: [{ note: note.id, verdict: 'not_fixed', text: '没改好' }],
  }))
  assert.equal(second.error, undefined)
  assert.equal(second.answers, 1)
  after = (await store.readNotes('demo')).find((item) => item.id === note.id)
  assert.equal(after.answer.verdict, 'not_fixed')
  assert.equal(after.answer.text, '没改好')
  assert.equal(after.answer.version, 'v05')
  assert.equal(after.thread.length, 4)

  // Exact current answer (text + verdict + version + shots) still skips.
  const third = await publishDelivery(store, 'demo', await delivery({
    label: 'v05',
    answers: [{ note: note.id, verdict: 'not_fixed', text: '没改好' }],
  }))
  assert.equal(third.error, undefined)
  assert.equal(third.answers, 0)
  after = (await store.readNotes('demo')).find((item) => item.id === note.id)
  assert.equal(after.thread.length, 4)
})

test('publish: the stored shot table keeps the kind of film as written, so a recut on the board is judged by the same numbers', async (t) => {
  const { store, work, cut, timeline, delivery } = await setup(t)
  const black = { head: { frames: 6, sound: true } }
  const table = async (label, overrides) => {
    assert.equal((await publishDelivery(store, 'demo', await delivery({ label, ...overrides }))).ok, true)
    const { kind, black: kept, shots } = await store.readShots('demo', label)
    return { kind, black: kept, ui: shots.filter((shot) => 'ui' in shot).map((shot) => [shot.id, shot.ui]) }
  }
  const sheet = (doc) => writeFile(cut, JSON.stringify({ shots: [{ id: 'a', ui: true }, { id: 'b' }], ...doc }))
  let n = 0
  for (const kind of ['story', 'ui', 'promo', 'later']) {
    await sheet({ kind, black })
    assert.deepEqual(await table(`v${++n}`, {}), { kind, black, ui: [['a', true]] }, kind)
    // Spliced on the board: no cut sheet, the timeline itself says what the film is and which shots are interface.
    const spliced = join(work, 'spliced.json')
    const shots = timelineShots().map((shot) => (shot.id === 'b' ? { ...shot, ui: true } : shot))
    await writeFile(spliced, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], kind, black, shots }))
    assert.deepEqual(await table(`v${++n}`, { timeline: spliced, cut: undefined }), { kind, black, ui: [['b', true]] }, kind)
  }
  // No kind written: the table is what it always was, key for key.
  await sheet({})
  await table('old', {})
  const old = await store.readShots('demo', 'old')
  assert.deepEqual(Object.keys(old), ['fps', 'frames', 'size', 'shots'])
  assert.deepEqual(Object.keys(old.shots[0]), ['id', 'start', 'end', 'kind', 'motion', 'note', 'caption', 'texts'])
  // Delivered again under the same label with the kind now written: the kept table learns it; without one it forgets nothing.
  await sheet({ kind: 'story', black })
  assert.deepEqual(await table('old', {}), { kind: 'story', black, ui: [['a', true]] })
  assert.deepEqual(await table('old', { cut: undefined, timeline }), { kind: 'story', black, ui: [['a', true]] })
  // Something that is not a name is not kept.
  await sheet({ kind: { a: 1 } })
  assert.deepEqual(await table('odd', {}), { kind: undefined, black: undefined, ui: [] })
})
