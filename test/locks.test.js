import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { addCards, readCards } from '../host/cards.js'
import { addSampleWall, readSamples } from '../host/samples.js'
import { syncLocks } from '../host/locks.js'
import { studyPlan } from '../host/study-plan.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion } from './helpers.js'

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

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

const readLock = async (work) => JSON.parse(await readFile(join(work, '.cb-locks.json'), 'utf8'))

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const controller = {
    calls: [],
    sessions: [{ sessionId: 's1', running: false, cwd: work, updatedAt: 1, projections: { values: { title: '导演' } } }],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(request) { this.calls.push(request); return { accepted: true } },
  }
  const handlers = createRouteHandlers({ store, getController: () => controller })
  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', dir: work, session: { id: 's1', title: '导演' } }))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const src = join(dir, 'src')
  await mkdir(src, { recursive: true })
  const images = []
  for (let i = 0; i < 8; i++) {
    const path = join(src, `pic-${i}.png`)
    const bytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(`clapperboard-image-${i}`),
    ])
    await writeFile(path, bytes)
    images.push({ path, sha: sha256(bytes), bytes })
  }
  return { dir, store, work, controller, handlers, byName, src, images }
}

const pick = (handlers, body) => call(handlers, '/api/clapperboard.card.pick', { method: 'POST', body })
const send = (handlers, film = 'demo') => call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film } })

test('locks: a picked card still in draft is pending (never an asset) and the pick route refreshes the snapshot', async (t) => {
  const { store, work, handlers, images } = await fixture(t)
  const added = await addCards(store, 'demo', {
    name: '小林', kind: 'person', traits: ['短卷发', '左眉有痣'], private: true,
    options: [{ image: images[0].path }, { image: images[1].path }],
  })
  assert.equal(added.error, undefined)
  const { card } = added
  const open = await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[2].path }, { image: images[3].path }],
  })
  assert.equal(open.error, undefined)

  const picked = await pick(handlers, { film: 'demo', id: card.id, n: 0, expected: null })
  assert.equal(picked.status, 200)
  const result = await picked.json()
  assert.equal(result.note.state, 'draft')
  assert.ok((await store.readNotes('demo')).every((note) => note.state === 'draft' && !note.sentAt))

  assert.equal(existsSync(join(work, '.cb-locks.json')), true)
  const snap = await readLock(work)
  assert.equal(snap.v, 1)
  assert.equal(snap.film, 'demo')
  assert.ok(!Number.isNaN(Date.parse(snap.updated)))
  assert.deepEqual(snap.assets, [])
  assert.equal(snap.assets.some((asset) => asset.id === card.id), false)
  assert.deepEqual(snap.confirmed_stills, [])
  assert.deepEqual(snap.private_files.map(row => row.sha256), [images[0].sha, images[1].sha])
  assert.equal(snap.transfer, null)

  const pending = new Map(snap.pending_cards.map((item) => [item.id, item]))
  assert.deepEqual(pending.get(card.id), {
    id: card.id, name: '小林', kind: 'person', state: 'locked', draft: true,
  })
  assert.deepEqual(pending.get(open.card.id), {
    id: open.card.id, name: '红色盒子', kind: 'thing', state: 'open', draft: false,
  })

  // An explicit sync on the same state returns the same shape and rewrites the file.
  const direct = await syncLocks(store, 'demo')
  assert.equal(direct.v, 1)
  assert.equal(direct.film, 'demo')
  assert.deepEqual(direct.pending_cards, snap.pending_cards)
  assert.deepEqual(direct.assets, [])
  assert.deepEqual(direct.confirmed_stills, [])
  assert.equal(direct.transfer, null)
  assert.deepEqual(await readLock(work), direct)
})

test('locks: the send route turns a confirmed card into an asset with real sha256, traits, private and confirmed stills', async (t) => {
  const { store, work, handlers, byName, images } = await fixture(t)
  const a = (await addCards(store, 'demo', {
    name: '小林', kind: 'person', traits: ['短卷发', '左眉有痣'], private: true,
    options: [{ image: images[0].path }, { image: images[1].path }],
  })).card
  const b = (await addCards(store, 'demo', {
    name: '红色盒子', kind: 'thing',
    options: [{ image: images[2].path }, { image: images[3].path }],
  })).card
  assert.equal((await pick(handlers, { film: 'demo', id: a.id, n: 0, expected: null })).status, 200)
  assert.equal((await pick(handlers, { film: 'demo', id: b.id, n: 1, expected: null })).status, 200)

  const sent = await send(handlers)
  assert.equal(sent.status, 200)
  assert.equal((await sent.json()).sent, 2)
  assert.ok((await store.readNotes('demo')).every((note) => note.state === 'sent' && typeof note.sentAt === 'string'))

  const cards = await readCards(store, 'demo')
  const lockA = cards.find((card) => card.id === a.id).locked
  const lockB = cards.find((card) => card.id === b.id).locked
  const pathA = join(store.filmDir('demo'), lockA.media)
  const pathB = join(store.filmDir('demo'), lockB.media)
  assert.ok(isAbsolute(pathA) && isAbsolute(pathB))

  const snap = await readLock(work)
  assert.equal(snap.assets.length, 2)
  const assetA = snap.assets.find((asset) => asset.id === a.id)
  const assetB = snap.assets.find((asset) => asset.id === b.id)
  assert.deepEqual(assetA, {
    id: a.id, name: '小林', kind: 'person', path: pathA, sha256: images[0].sha,
    round: 1, noteId: lockA.noteId, rev: 1, traits: ['短卷发', '左眉有痣'], private: true,
  })
  // No traits/private given: defaults are [] and false, and the second candidate is not the locked one.
  assert.deepEqual(assetB, {
    id: b.id, name: '红色盒子', kind: 'thing', path: pathB, sha256: images[3].sha,
    round: 1, noteId: lockB.noteId, rev: 1, traits: [], private: false,
  })
  // The hashes are of the real copied files, not of the request or the original candidate list.
  assert.equal(sha256(await readFile(pathA)), images[0].sha)
  assert.equal(sha256(await readFile(pathA)), assetA.sha256)
  assert.equal(sha256(await readFile(pathB)), images[3].sha)
  assert.equal(sha256(await readFile(pathB)), assetB.sha256)
  assert.equal(snap.assets.some((asset) => asset.sha256 === images[1].sha), false)

  assert.deepEqual(snap.pending_cards, [])
  const stills = new Map(snap.confirmed_stills.map((still) => [still.about, still]))
  assert.equal(stills.size, 2)
  assert.deepEqual(stills.get('认定卡「小林」（人）'), {
    source: 'card', about: '认定卡「小林」（人）', path: pathA, sha256: images[0].sha,
  })
  assert.deepEqual(stills.get('认定卡「红色盒子」（东西）'), {
    source: 'card', about: '认定卡「红色盒子」（东西）', path: pathB, sha256: images[3].sha,
  })

  // clapperboard_film shows the lock's traits and warns that a private picture must not leave this machine.
  const out = await byName.clapperboard_film.execute({}, { agent: { id: 's1' } })
  for (const word of ['短卷发', '左眉有痣', '不可外发', '特征']) assert.ok(out.text.includes(word), `film overview should mention ${word}`)
  assert.equal(out.text.includes('（特征：）'), false)
})

test('locks: re-picking another picture and sending again replaces the asset sha256 and confirmed still', async (t) => {
  const { store, work, handlers, images } = await fixture(t)
  const { card } = await addCards(store, 'demo', {
    name: '小林', kind: 'person', traits: ['短卷发'], private: true,
    options: [{ image: images[0].path }, { image: images[1].path }],
  })
  assert.equal((await pick(handlers, { film: 'demo', id: card.id, n: 0, expected: null })).status, 200)
  assert.equal((await send(handlers)).status, 200)
  const first = await readLock(work)
  assert.equal(first.assets.length, 1)
  assert.equal(first.assets[0].sha256, images[0].sha)
  const firstLock = (await readCards(store, 'demo'))[0].locked
  assert.equal(firstLock.rev, 1)

  // Same name + kind starts round 2 and keeps the old lock until the new pick.
  const again = await addCards(store, 'demo', {
    name: '小林', kind: 'person', traits: ['短卷发'], private: true,
    options: [{ image: images[2].path }, { image: images[3].path }],
  })
  assert.equal(again.card.round, 2)
  const picked = await pick(handlers, {
    film: 'demo', id: card.id, n: 1, round: 2,
    expected: { id: firstLock.noteId, rev: firstLock.rev },
  })
  assert.equal(picked.status, 200)
  assert.equal((await picked.json()).note.state, 'draft')

  // The new pick is a draft: it is pending, and the new picture is not an asset yet.
  const draft = await readLock(work)
  assert.deepEqual(draft.pending_cards, [{ id: card.id, name: '小林', kind: 'person', state: 'locked', draft: true }])
  assert.deepEqual(draft.assets.map(asset => asset.sha256), [images[0].sha])
  assert.deepEqual(draft.confirmed_stills.map(still => still.sha256), [images[0].sha])

  const resend = await send(handlers)
  assert.equal(resend.status, 200)
  assert.equal((await resend.json()).sent, 1)
  const snap = await readLock(work)
  const lock = (await readCards(store, 'demo'))[0].locked
  const assets = snap.assets.filter((asset) => asset.id === card.id)
  assert.equal(assets.length, 1)
  const asset = assets[0]
  assert.equal(asset.sha256, images[3].sha)
  assert.equal(asset.round, 2)
  assert.equal(asset.noteId, lock.noteId)
  assert.equal(asset.rev, 2)
  assert.equal(asset.path, join(store.filmDir('demo'), lock.media))
  assert.equal(sha256(await readFile(asset.path)), images[3].sha)
  assert.deepEqual(asset.traits, ['短卷发'])
  assert.equal(asset.private, true)
  assert.equal(snap.assets.some((item) => item.sha256 === images[0].sha), false)

  const stills = snap.confirmed_stills.filter((still) => still.source === 'card')
  assert.equal(stills.length, 1)
  assert.equal(stills[0].sha256, images[3].sha)
  assert.equal(stills[0].about, '认定卡「小林」（人）')
  assert.deepEqual(snap.pending_cards, [])
})

const REF_FRAMES = [
  { at: 0, text: '能剥开吗？', color: '#efe2cf', change: 0.12, image: 'data:image/jpeg;base64,AQID' },
  { at: 1.5, text: '答案藏在每一针里', color: '#efe2cf', change: 0.12, image: 'data:image/jpeg;base64,AQID' },
]
const transfer = {
  keep: ['庄园红墙与长桌中轴的气派'],
  change: ['人物从冷峻站姿改成放松的笑容与追逐'],
  why: '保留大牌质感的同时拉近亲和力',
}

test('locks: clapperboard_film refreshes the snapshot and prints the transfer summary; legacy studies without transfer stay readable', async (t) => {
  const { dir, store, byName } = await fixture(t)
  const studyBase = (director) => ({
    id: 'ref-1', rev: 'r1', duration: 4, frames: REF_FRAMES, local: studyPlan({ duration: 4, frames: REF_FRAMES }), director,
  })

  // A new study with an explicit migration constraint.
  const newDir = join(dir, 'film-new')
  await mkdir(newDir, { recursive: true })
  await store.createFilm(minimalFilm('fresh', { title: '青瓷杯', dir: newDir, session: { id: 's2', title: '新导演' } }))
  await store.atomicWrite(join(store.filmDir('fresh'), 'reference.json'), JSON.stringify(studyBase({
    thesis: '先让人猜，再展示证据', test: '提前揭晓会丢掉悬念。', name: '青瓷杯', transfer,
  })))
  const fresh = await byName.clapperboard_film.execute({}, { agent: { id: 's2' } })
  assert.ok(fresh.text.includes('参考片迁移约束'))
  assert.ok(fresh.text.includes('- 保留：庄园红墙与长桌中轴的气派'))
  assert.ok(fresh.text.includes('- 改掉：人物从冷峻站姿改成放松的笑容与追逐（理由：保留大牌质感的同时拉近亲和力）'))
  assert.ok(existsSync(join(newDir, '.cb-locks.json')))
  const freshSnap = await readLock(newDir)
  assert.equal(freshSnap.v, 1)
  assert.equal(freshSnap.film, 'fresh')
  assert.deepEqual(freshSnap.transfer, transfer)
  assert.deepEqual(freshSnap.assets, [])
  assert.deepEqual(freshSnap.pending_cards, [])
  assert.deepEqual(freshSnap.confirmed_stills, [])

  // An old study written before transfer existed: no crash, no invented constraint, lock says null.
  const oldDir = join(dir, 'film-old')
  await mkdir(oldDir, { recursive: true })
  await store.createFilm(minimalFilm('legacy', { title: '老片', dir: oldDir, session: { id: 's3', title: '老导演' } }))
  await store.atomicWrite(join(store.filmDir('legacy'), 'reference.json'), JSON.stringify(studyBase({
    thesis: '先让人猜，再展示证据', test: '提前揭晓会丢掉悬念。', name: '青瓷杯',
  })))
  const old = await byName.clapperboard_film.execute({}, { agent: { id: 's3' } })
  assert.ok(old.text.includes('认可过的画面'))
  assert.equal(old.text.includes('参考片迁移约束'), false)
  assert.equal(/[^\n]*改掉：[^\n]*/.test(old.text), false)
  assert.ok(existsSync(join(oldDir, '.cb-locks.json')))
  const oldSnap = await readLock(oldDir)
  assert.equal(oldSnap.v, 1)
  assert.equal(oldSnap.film, 'legacy')
  assert.equal(oldSnap.transfer, null)
  assert.deepEqual(oldSnap.assets, [])
})

test('locks: sample and decision stills are confirmed only when they are images; invalid optional fields are rejected', async (t) => {
  const { store, work, handlers, byName, images, src } = await fixture(t)

  // Invalid optional fields never create or partially store a card.
  const base = { name: '坏卡', kind: 'person', options: [{ image: images[0].path }, { image: images[1].path }] }
  for (const [extra, code] of [
    [{ traits: ['好', 3] }, 'bad_traits'],
    [{ traits: Array.from({ length: 9 }, (_, i) => `特征${i}`) }, 'bad_traits'],
    [{ traits: ['  '] }, 'bad_traits'],
    [{ traits: '短卷发' }, 'bad_traits'],
    [{ private: 'yes' }, 'bad_private'],
    [{ private: null }, 'bad_private'],
  ]) {
    const bad = await addCards(store, 'demo', { ...base, ...extra })
    assert.equal(bad.error, code)
  }
  assert.deepEqual(await readCards(store, 'demo'), [])
  // The director tool surfaces the same rejection and stores nothing.
  const badTraits = await byName.clapperboard_cards.execute({ ...base, traits: ['好', 3] }, { agent: { id: 's1' } })
  assert.ok(badTraits.text.includes('没发起成'))
  assert.ok(badTraits.text.includes('traits'))
  const badPrivate = await byName.clapperboard_cards.execute({ ...base, private: 'yes' }, { agent: { id: 's1' } })
  assert.ok(badPrivate.text.includes('没发起成'))
  assert.ok(badPrivate.text.includes('private'))
  assert.deepEqual(await readCards(store, 'demo'), [])

  // The reported boundaries still pass (8 short traits, explicit private:false).
  const edge = await addCards(store, 'demo', {
    name: '八条特征', kind: 'look', private: false,
    traits: Array.from({ length: 8 }, (_, i) => `特征${i}`),
    options: [{ image: images[0].path }, { image: images[1].path }],
  })
  assert.equal(edge.error, undefined)
  assert.deepEqual(edge.card.traits, Array.from({ length: 8 }, (_, i) => `特征${i}`))
  assert.equal(edge.card.private, false)

  // Decision questions: one image pick, one video pick. Only the image may become a confirmed still.
  const filmDir = store.filmDir('demo')
  await mkdir(join(filmDir, 'decide', 'v01'), { recursive: true })
  const redBytes = Buffer.from('decision-red-png')
  const blueBytes = Buffer.from('decision-blue-png')
  await writeFile(join(filmDir, 'decide', 'v01', 'red.png'), redBytes)
  await writeFile(join(filmDir, 'decide', 'v01', 'blue.png'), blueBytes)
  await writeFile(join(filmDir, 'decide', 'v01', 'in.mp4'), Buffer.from('decision-video-in'))
  await writeFile(join(filmDir, 'decide', 'v01', 'out.mp4'), Buffer.from('decision-video-out'))
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [
      { id: 'q-pic', q: '这一镜选哪张', options: [{ label: '暖红', image: 'decide/v01/red.png' }, { label: '冷蓝', image: 'decide/v01/blue.png' }], assume: 0 },
      { id: 'q-video', q: '这一镜选哪个视频', options: [{ label: '推近', video: 'decide/v01/in.mp4' }, { label: '拉远', video: 'decide/v01/out.mp4' }], assume: 0 },
    ],
  })])

  // Sample walls: one image-only wall, one video wall.
  const warmBytes = Buffer.from('sample-warm-png')
  const coldBytes = Buffer.from('sample-cold-png')
  await writeFile(join(src, 'sample-warm.png'), warmBytes)
  await writeFile(join(src, 'sample-cold.png'), coldBytes)
  await writeFile(join(src, 'move-in.mp4'), Buffer.from('sample-video-in'))
  await writeFile(join(src, 'move-out.mp4'), Buffer.from('sample-video-out'))
  const imageWall = await addSampleWall(store, 'demo', {
    shot: 'a', kind: '色调',
    items: [{ label: '暖色', image: join(src, 'sample-warm.png') }, { label: '清冷', image: join(src, 'sample-cold.png') }],
  })
  assert.equal(imageWall.error, undefined)
  const videoWall = await addSampleWall(store, 'demo', {
    shot: 'b', kind: '运镜',
    items: [{ label: '推近', video: join(src, 'move-in.mp4') }, { label: '拉远', video: join(src, 'move-out.mp4') }],
  })
  assert.equal(videoWall.error, undefined)
  assert.equal((await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: imageWall.wall.id, picks: [0] },
  })).status, 200)
  assert.equal((await call(handlers, '/api/clapperboard.sample.pick', {
    method: 'POST', body: { film: 'demo', id: videoWall.wall.id, picks: [0] },
  })).status, 200)
  assert.equal((await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q-pic', answer: '暖红' },
  })).status, 200)
  assert.equal((await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v01', id: 'q-video', answer: '推近' },
  })).status, 200)

  // Drafts are not confirmed yet; only the never-picked open card is pending.
  const draft = await readLock(work)
  assert.deepEqual(draft.assets, [])
  assert.deepEqual(draft.confirmed_stills, [])
  const pending = draft.pending_cards.find((item) => item.id === edge.card.id)
  assert.deepEqual(pending, { id: edge.card.id, name: '八条特征', kind: 'look', state: 'open', draft: false })

  const sent = await send(handlers)
  assert.equal(sent.status, 200)
  assert.ok((await sent.json()).sent >= 4)
  const snap = await readLock(work)
  assert.deepEqual(snap.assets, [])
  assert.equal(snap.confirmed_stills.length, 2)
  const stills = new Map(snap.confirmed_stills.map((still) => [still.source, still]))

  // The image sample pick, with the same wording as the references list.
  const walls = await readSamples(store, 'demo')
  const storedImageWall = walls.find((wall) => wall.id === imageWall.wall.id)
  assert.deepEqual(stills.get('sample'), {
    source: 'sample',
    about: '小样：镜头 a（v01）· 色调「暖色」',
    path: join(filmDir, storedImageWall.items[0].media),
    sha256: sha256(warmBytes),
  })
  // The image decision option, with the same wording as the references list.
  assert.deepEqual(stills.get('decision'), {
    source: 'decision',
    about: '你定了「这一镜选哪张」→「暖红」',
    path: join(filmDir, 'decide', 'v01', 'red.png'),
    sha256: sha256(redBytes),
  })
  // Neither the video sample pick nor the video decision option is a confirmed still.
  for (const still of snap.confirmed_stills) {
    assert.equal(/\.(mp4|mov|webm)$/i.test(still.path), false)
    assert.equal(/推近|拉远|运镜/.test(still.about), false)
  }
  assert.equal(JSON.stringify(snap.confirmed_stills).includes('冷蓝'), false)
})
