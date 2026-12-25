// 白模 on the page, run against the real Host: what he drags is kept, or he is told; two pages do not wipe each other out; a pose
// he sent can be taken back. The page is the shipped client (mount.js), so each page has its own memory and its own composer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createClayService } from '../host/clay.js'
import { publishDelivery } from '../host/publish.js'
import { cameraAt, change, grab, handles, lost, personAt, problems, project, pull, remember, thingAt } from '../skill/scripts/clay/core.mjs'
import { fakeComposer } from './fake-composer.js'
import { makeVideo, minimalFilm, tempDir } from './helpers.js'
import { mountClient } from './mount.js'

const SAVED = '记下了。发给导演以后，只重拍这一镜', NOT_SAVED = '还没存上，先别刷新再存一次', THEIRS = '另一页刚摆过，这是最新的样子', AS_DELIVERED = '这一镜不用改了，照原来的样子'
const ball = (name, x) => ({ name, parts: [{ shape: 'ball', r: 0.25 }], keys: [{ f: 0, at: [x, 1, 0.25] }] })
const original = { v: 1, fps: 24, frames: 24, size: [1920, 1080], room: [{ shape: 'box', at: [0, 1.5, -0.05], size: [8, 8, 0.1] }],
  camera: { keys: [{ f: 0, at: [0, -4, 1.5], look: [0, 1, 0.6], lens: 30 }] }, people: {}, things: { box: ball('盒子', -0.9), lamp: ball('台灯', 0.9) }, his: [] }
const drag = (scene, id, at) => remember(change(scene, id, 12, { at }).scene, id, 0)
const paths = scene => scene.his.map(x => x.path).sort()
const until = async (page, test, what) => { for (let i = 0; i < 60; i++) { if (await test()) return; await page.settle(50) } assert.fail('never: ' + what) }

async function host(t) {
  const dir = await tempDir(t), store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', { session: { id: 's1' } }))
  const file = async (name, value) => { const path = join(dir, name); await writeFile(path, JSON.stringify(value)); return path }
  const records = [], controller = { events: async () => ({ records, cursor: records.length, hasMore: false }) }
  const service = createClayService({ store, getController: () => controller, render: () => Buffer.from('x') })
  assert.equal((await publishDelivery(store, 'demo', await file('d.json', { label: 'v1', video: makeVideo(join(dir, 'v.mp4'), { frames: 24, color: 'red' }),
    timeline: await file('t.json', { frames: 24, fps: 24, size: [64, 36], shots: [{ id: 'b', start: 0, end: 24 }] }), clay: { b: await file('b.json', original) } }), controller)).ok, true)
  const at = { film: 'demo', version: 'v1', shot: 'b' }
  return {
    store, service, posts: 0, down: null,
    // The message reached the director: his session shows the note.
    arrive: id => records.push({ type: 'event', event: { type: 'user/message', seq: records.length + 1, time: Date.now(),
      data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'clapperboard-note:' + id }] } } }),
    get: () => service.getClay(at), post: (scene, more) => service.createClay({ ...at, frame: 12, scene, ...more }),
    notes: async () => (await store.readNotes('demo')).filter(n => n.kind === 'clay'),
    // What POST clay and note.update answer a page; `down` is what goes wrong first.
    async clay(params, body) {
      if (!body) return service.getClay(params)
      this.posts++
      const wrong = await this.down?.(body)
      return wrong || service.createClay(body)
    },
    async update(body) {
      const r = await store.trashNote('demo', body.note, 0)
      return r.error ? { error: r.error } : { ok: true }
    },
  }
}

async function open(H) {
  const composer = fakeComposer({ films: 's1:demo' }), errors = []
  const page = mountClient({ composer, answers: { clay: (p, b) => H.clay(p, b), 'note.update': (p, b) => H.update(b) } })
  page.env.devicePixelRatio = 1
  page.inside('clayGL=()=>({draw(){},drop(){}})')
  page.inside('CLAY_AGAIN.splice(0,3,20,20,20);CLAY_LOOSE[0]=20')
  page.inside("roomsLive.set('s1','demo')")
  page.inside("window.Board=function(p){useChipRev(p.sid);const c=useClay(p);return h('div',{},c.button,c.layer,c.row)}")
  const props = { film: 'demo', v: { label: 'v1', table: 1, fps: 24, frames: 24, video: true }, shot: { id: 'b', start: 0, end: 24, clay: true, caption: '桌上' }, frame: 12,
    playing: false, sid: 's1', notes: [], refresh: async () => {}, fail: e => errors.push(e.code || e.message), seek() {}, stop() {}, play() {}, blocked: false, enter() {}, size: [1920, 1080] }
  await page.show('window.Board', props)
  await page.press('白模'); await page.settle(20)
  const shown = () => page.all(x => String(x.props?.className || '').startsWith('cb-clay') && x.props.onPointerDown && x.props.onPointerUp).at(0)
  const layer = () => {
    const l = shown()
    l.props.ref.current.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 })
    return l.props
  }
  const ev = (u, v) => ({ type: 'pointerup', clientX: u * 960, clientY: v * 540, pointerId: 1, button: 0, pointerType: 'mouse', target: { closest: () => null }, currentTarget: {}, preventDefault() {}, stopPropagation() {} })
  // Empty space (the camera), or a thing taken by its middle, where it stands on the page.
  const where = id => { const s = H.seen || original; return id === 'camera' ? { u: 0.04, v: 0.04 } : project(cameraAt(s, 12), 16 / 9, thingAt(s, id, 12).at.map((x, i) => i === 2 ? 0.25 : x)) }
  return {
    page, errors, composer, props,
    // What the ten-second round brings the page.
    async hears() { await page.show('window.Board', { ...props, notes: await H.notes() }); await page.settle(80) },
    // A slow machine takes longer to open it than he would to reach for it.
    async take(id, du = 0.06) { await until(page, shown, '白模 is open'); const p = where(id); layer().onPointerDown(ev(p.u, p.v)); await page.settle(); layer().onPointerMove(ev(p.u + du, p.v)); await page.settle(); return () => { layer().onPointerUp(ev(p.u + du, p.v)); return page.settle(30) } },
    async drag(id, du) { await (await this.take(id, du))() },
    say: () => page.all(x => String(x.props?.className || '').startsWith('cb-clay-say')).map(x => { const text = k => typeof k === 'string' ? k : k.kids.map(text).join(''); return text(x) }).join('|'),
    chips: () => composer.snapshot().occurrences.map(o => o.source.replace('clapperboard-note:', '')),
    undo: () => page.press('撤一步'), reset: () => page.press('还原'),
  }
}

test('clay page: 记下了 is said when Host has it, not before', async t => {
  const H = await host(t), A = await open(H)
  let go
  H.down = () => new Promise(r => { go = () => r(null) })
  await A.drag('box')
  assert.equal(A.say(), '')
  go(); await until(A.page, () => A.say() === SAVED, SAVED)
  assert.deepEqual(A.chips(), [(await H.get()).draft.note.id])
})

test('clay page: what failed is kept by itself once Host answers again, with the pose as it is by then', async t => {
  const H = await host(t), A = await open(H)
  let left = 2
  H.down = () => left-- > 0 ? { error: 'render_failed' } : null
  await A.drag('box')
  await until(A.page, () => A.say() === SAVED, SAVED)
  assert.equal(H.posts, 3)
  assert.deepEqual(paths((await H.get()).draft.scene), ['box'])
  // Down again; he goes on dragging meanwhile.
  left = 2; A.page.inside('CLAY_AGAIN.splice(0,3,150,150,150)')
  await A.drag('lamp'); await A.drag('camera')
  await until(A.page, async () => paths((await H.get()).draft.scene).length === 3, 'all three')
  assert.deepEqual(A.errors, [])
  assert.equal((await H.notes()).length, 1)
})

test('clay page: when it does not help, it stops, says so in the same place, and keeps it when he asks', async t => {
  const H = await host(t), A = await open(H)
  let off = true, asked = 0
  A.page.env.fetch = (f => (address, o) => {
    if (o?.method === 'POST' && String(address).endsWith('.clay')) asked++
    return off && o?.method === 'POST' ? Promise.reject(TypeError('Failed to fetch')) : f(address, o)
  })(A.page.env.fetch)
  await A.drag('box')
  await until(A.page, () => A.say() === NOT_SAVED, NOT_SAVED)
  assert.equal(asked, 4)
  await A.page.settle(300)
  assert.equal(asked, 4, 'it does not go on for ever')
  assert.deepEqual(A.errors, [], 'one sentence, in one place')
  await A.page.press('再存一次'); await A.page.settle(100)
  assert.equal(A.say(), NOT_SAVED)
  off = false
  await A.page.press('再存一次')
  await until(A.page, () => A.say() === SAVED, SAVED)
  assert.equal(H.posts, 1)
  assert.deepEqual(paths((await H.get()).draft.scene), ['box'])
})

test('clay page: put away while it could not be kept, he is told in the notice instead', async t => {
  const H = await host(t), A = await open(H)
  H.down = () => ({ error: 'render_failed' })
  await A.drag('box'); await A.page.press('盖回去')
  await until(A.page, () => A.errors.length, 'the notice')
  await A.page.settle(200)
  assert.deepEqual(A.errors, ['render_failed'])
  await A.page.press('白模'); await A.page.settle(20)
  assert.equal(A.say(), NOT_SAVED)
})

test('clay page: dragged again while Host is being asked for the film: that one is kept too', async t => {
  const H = await host(t), A = await open(H)
  let go
  await A.page.show('window.Board', { ...A.props, refresh: () => new Promise(r => { go = r }) })
  await A.drag('box'); await until(A.page, () => go, 'the film asked for')
  await A.drag('lamp'); go()
  await until(A.page, async () => paths((await H.get()).draft.scene).length === 2, 'both')
})

test('clay page: dragged while his message is going out: kept once it is out, and the one that went out stays', async t => {
  const H = await host(t), A = await open(H)
  await A.drag('box')
  const first = (await H.get()).draft.note.id
  A.composer.s.phase = 'sending'; A.composer.type('')
  await A.drag('lamp'); await A.page.settle(600)
  assert.deepEqual((await H.notes()).map(n => n.id), [first])
  assert.equal(A.say(), '')
  // It is out of the box, but waits behind the director's work: his session does not show it yet.
  A.composer.s.phase = 'plain'; A.composer.s.draft = ''; A.composer.s.occurrences = []; A.composer.type('')
  await until(A.page, async () => (await H.notes()).length === 2, 'the second one')
  const went = (await H.notes())[0]
  assert.equal(went.id, first)
  assert.deepEqual(paths(JSON.parse(await readFile(join(H.store.filmDir('demo'), went.image.replace('.png', '.json')), 'utf8'))), ['box'])
  H.arrive(first)
  const { draft, sent } = await H.get()
  assert.equal(sent.note.id, first)
  assert.deepEqual(paths(draft.scene), ['box', 'lamp'])
  await until(A.page, () => A.chips().length === 1, 'the chip'); assert.deepEqual(A.chips(), [draft.note.id])
  assert.deepEqual(A.errors, [])
})

test('clay page: two pages: the later drag goes on top of the newer one; both stay, and one step back takes only his own', async t => {
  const H = await host(t), A = await open(H), B = await open(H)
  await B.drag('lamp')
  const theirs = (await H.get()).draft
  await A.drag('box')
  await until(A.page, () => A.say() === SAVED, SAVED)
  const both = (await H.get()).draft
  assert.deepEqual(paths(both.scene), ['box', 'lamp'])
  assert.deepEqual(both.scene.things.lamp, theirs.scene.things.lamp)
  assert.deepEqual(problems(both.scene), [])
  assert.deepEqual(A.chips(), [both.note.id])
  await A.undo()
  await until(A.page, async () => paths((await H.get()).draft.scene).length === 1, 'the step back')
  assert.deepEqual((await H.get()).draft.scene, theirs.scene)
  assert.deepEqual([...A.errors, ...B.errors], [])
})

test('clay page: two pages: what he moved on one goes out from the other too, and is what he sees there', async t => {
  const H = await host(t), A = await open(H), B = await open(H)
  await A.drag('box')
  const old = (await H.get()).draft.note.id
  assert.deepEqual(A.chips(), [old])
  await B.drag('lamp')
  await until(B.page, async () => (await H.get()).draft.note.id !== old, 'the second pose')
  const both = (await H.get()).draft
  assert.deepEqual(paths(both.scene), ['box', 'lamp'])
  await A.hears()
  await until(A.page, () => A.chips()[0] === both.note.id, 'the new pose in the box of the first page')
  assert.deepEqual(A.chips(), [both.note.id], 'in place of the old one')
  // A step on from there keeps both.
  H.seen = both.scene
  await A.drag('camera')
  await until(A.page, async () => paths((await H.get()).draft.scene).length === 3, 'all three')
  // A page opened later has it in its box as well.
  const last = (await H.get()).draft.note.id, C = await open(H)
  await C.hears()
  await until(C.page, () => C.chips()[0] === last, 'the pose in a page opened later')
  assert.deepEqual([...A.errors, ...B.errors, ...C.errors], [])
})

test('clay page: two pages: one that went out on the other page is not put in again', async t => {
  const H = await host(t), A = await open(H), B = await open(H)
  await A.drag('box')
  const stale = await H.notes()
  H.arrive(stale[0].id)
  await B.page.show('window.Board', { ...B.props, notes: stale }); await B.page.settle(120)
  assert.deepEqual(B.chips(), [])
})

test('clay page: two pages: also when the other one was sent, and when it comes in while he holds something', async t => {
  const H = await host(t), A = await open(H), B = await open(H)
  await B.drag('lamp'); H.arrive((await H.get()).draft.note.id)
  await A.drag('box')
  await until(A.page, async () => !!(await H.get()).draft, 'a draft')
  assert.deepEqual(paths((await H.get()).draft.scene), ['box', 'lamp'])
  // B is behind now. The answer to its drag comes while it already holds the camera: nothing moves under his hand.
  let go
  H.down = () => { H.down = null; return new Promise(r => { go = () => r(null) }) }
  const was = H.posts
  await B.drag('lamp', 0.03)
  const drop = await B.take('camera'); go(); await B.page.settle(700)
  assert.equal(H.posts, was + 1, 'it waits for his hand')
  await drop()
  await until(B.page, async () => paths((await H.get()).draft.scene).length === 3, 'all three')
  assert.deepEqual(B.errors, [])
})

test('clay page: two pages: a step back cannot go on top: the latest is shown, and said', async t => {
  const H = await host(t), A = await open(H)
  await A.drag('box')
  const B = await open(H)
  await B.drag('lamp')
  const theirs = (await H.get()).draft
  await A.reset()
  await until(A.page, () => A.say() === THEIRS, THEIRS)
  assert.deepEqual((await H.get()).draft, theirs)
  assert.deepEqual(A.chips(), [theirs.note.id])
  // Now he has seen it: the same press clears the shot.
  await A.reset()
  await until(A.page, async () => !(await H.get()).draft, 'cleared')
  assert.deepEqual(A.chips(), [])
  assert.deepEqual(A.errors, [])
})

test('clay page: kept, but the answer got lost: it finds its own again, and what he did since holds', async t => {
  const H = await host(t), A = await open(H)
  A.page.inside('CLAY_AGAIN.splice(0,3,200,200,200)')
  A.page.env.fetch = (f => async (address, o) => { const r = await f(address, o); if (H.deaf && o?.method === 'POST') { H.deaf = false; throw TypeError('Failed to fetch') } return r })(A.page.env.fetch)
  H.deaf = true
  await A.drag('box')
  assert.deepEqual(paths((await H.get()).draft.scene), ['box'])
  await A.reset()
  await until(A.page, async () => !(await H.get()).draft, 'cleared')
  assert.equal(A.say(), '')
  const posts = H.posts
  H.deaf = true
  await A.drag('box')
  await until(A.page, () => A.chips().length, 'the chip')
  assert.deepEqual(A.chips(), [(await H.get()).draft.note.id])
  assert.equal(H.posts, posts + 2, 'asked once more, and not a third time')
  assert.deepEqual(A.errors, [])
})

test('clay page: sent, then back as delivered: a draft that tells the director to leave the shot; not sent: the draft goes', async t => {
  const H = await host(t), A = await open(H)
  await A.drag('box'); await A.reset()
  await until(A.page, async () => !(await H.notes()).length, 'the draft gone')
  assert.deepEqual(A.chips(), [])
  await A.drag('box')
  const sent = (await H.get()).draft.note.id
  A.composer.s.phase = 'sending'; A.composer.type(''); A.composer.input.submit()
  A.composer.s.phase = 'plain'; A.composer.type('')
  // Still waiting behind the director's work: it is on its way all the same.
  await A.reset()
  await until(A.page, async () => (await H.notes()).length === 2, 'the taking back')
  H.arrive(sent)
  const now = await H.get()
  assert.equal(now.sent.note.id, sent)
  assert.equal(now.draft.note.comment, AS_DELIVERED)
  assert.deepEqual(now.draft.scene, original)
  assert.match(A.composer.s.draft, new RegExp(AS_DELIVERED + '[^]*clapperboard-note:' + now.draft.note.id))
  assert.deepEqual(A.errors, [])
  // The page opened anew shows the shot as delivered; there is nothing left to reset.
  const B = await open(H)
  assert.equal(B.page.button('还原'), undefined)
  // He changes his mind once more: one draft, the drag.
  H.seen = original
  await B.drag('lamp')
  await until(B.page, async () => /照白模重拍/.test((await H.get()).draft.note.comment), 'the drag')
  assert.equal((await H.notes()).length, 2)
  assert.deepEqual(B.errors, [])
})

test('clay page: what he moved goes on top of what the other page moved, whoever or whatever it was', () => {
  const over = mountClient().inside('clayOver'), A = 16 / 9
  const scene = { ...original, frames: 48, people: { her: { name: '她', keys: [{ f: 0, at: [-1, 1] }, { f: 47, at: [1, 1] }] } } }
  const moved = (s, path, f, du, dv) => {
    const dot = handles(s, f).find(x => x.path === path), p = path === 'camera' ? { u: 0.1, v: 0.1 } : project(cameraAt(s, f), A, dot ? dot.at : [...personAt(s.people[path], f).at, 0.8])
    const r = pull(grab(s, f, A, path, p.u, p.v, dot ? null : [0, 0, 0.8]), p.u + du, p.v + dv)
    return remember(r.scene, path, r.f)
  }
  for (const [theirs, tf] of [['camera', 0], ['her.head', 47], ['her.rh', 0], ['her', 0], ['her', 47], ['her.turn', 20]]) {
    for (const [mine, mf] of [['camera', 47], ['her.head', 0], ['her.rh', 47], ['her', 47], ['her.turn', 47]]) {
      const top = moved(scene, theirs, tf, 0.05, 0.03), now = moved(scene, mine, mf, -0.06, -0.05), both = JSON.parse(JSON.stringify(over(scene, now, top))), what = `${mine} on ${theirs}`
      assert.deepEqual(problems(both), [], what)
      assert.deepEqual(lost(now.his, both), [], what)
      // The same thing at the same moment: the later drag counts. (A camera with one pose has one moment, wherever he stopped.)
      assert.deepEqual(lost(top.his.filter(x => !now.his.some(y => y.path === x.path && y.f === x.f)), both), [], what)
      // Host takes the words about a pose from the pose itself; they have to agree.
      for (const x of both.his) assert.deepEqual(x, remember({ ...both, his: [] }, x.path, x.f).his[0], what)
    }
  }
  const one = moved(scene, 'her', 47, 0.05, 0)
  assert.equal(over(one, scene, moved(one, 'camera', 0, 0.1, 0)), null, 'a step taken back')
})

test('clay host: the draft in hand is checked only when the page names it', async t => {
  const H = await host(t), one = drag(original, 'box', [-0.4, 1, 0.25]), two = drag(original, 'lamp', [0.4, 1, 0.25])
  const first = (await H.post(one)).note
  for (const draft of [null, '', 'nsomeoneelse']) {
    const r = await H.post(two, { draft })
    assert.deepEqual([r.error, r.status], ['clay_newer', 409])
  }
  assert.equal((await H.post(original, { draft: null })).error, 'clay_newer', 'a reset does not wipe it either')
  assert.deepEqual((await H.notes()).map(n => n.id), [first.id])
  const second = (await H.post(two, { draft: first.id })).note
  const third = (await H.post(one)).note
  assert.deepEqual((await H.notes()).map(n => n.id), [third.id], 'an older page goes on as before')
  assert.notEqual(second.id, third.id)
  H.arrive(third.id)
  assert.ok((await H.post(two, { draft: null })).note, 'nothing unsent: nothing in the way')
})

test('clay host: two at once with the same draft in hand: one of them is told', async t => {
  const H = await host(t), first = (await H.post(drag(original, 'box', [-0.4, 1, 0.25]))).note
  const all = await Promise.all([[-0.3], [-0.2]].map(([x]) => H.post(drag(original, 'box', [x, 1, 0.25]), { draft: first.id })))
  assert.deepEqual(all.map(r => r.error || 'kept').sort(), ['clay_newer', 'kept'])
  assert.equal((await H.notes()).length, 1)
})

test('clay host: back as delivered also stays after the director could not make the pose', async t => {
  const H = await host(t), first = (await H.post(drag(original, 'box', [-0.4, 1, 0.25]))).note
  H.arrive(first.id); await H.get()
  const notes = await H.store.readNotes('demo')
  await H.store.writeNotes('demo', notes.map(n => ({ ...n, state: 'review', answer: { verdict: 'not_fixed', version: 'v1', text: '没拍成' } })))
  assert.equal((await H.get()).sent.note.id, first.id, 'still what he sees')
  const back = (await H.post(original, { draft: null, sent: [first.id] })).note
  assert.equal(back?.comment, AS_DELIVERED)
  H.arrive(back.id)
  const now = await H.get()
  assert.deepEqual([now.draft, now.sent.note.id, now.sent.scene.his], [null, back.id, []])
})

test('clay host: a thing a hair under the floor is still a drag', async t => {
  const H = await host(t)
  const r = await H.post(remember(change(original, 'box', 12, { at: [-0.4, 1, -0.00002] }).scene, 'box', 0))
  assert.equal(r.error, undefined, r.message)
})

test('clay host: back as delivered is kept only while a pose of his is with the director, without what he set before', async t => {
  const H = await host(t), one = drag(original, 'box', [-0.4, 1, 0.25])
  assert.equal((await H.post(original)).error, 'clay_unchanged')
  const first = (await H.post(one)).note
  assert.equal((await H.post(original, { draft: first.id })).error, 'clay_unchanged')
  H.arrive(first.id)
  const back = (await H.post(original, { draft: first.id })).note
  assert.equal(back.comment, AS_DELIVERED)
  assert.deepEqual((await H.get()).draft.scene.his, [])
  H.arrive(back.id)
  assert.equal((await H.post(original, { draft: back.id })).error, 'clay_unchanged', 'the last word is already that')
  const again = (await H.post(one, { draft: back.id })).note
  H.arrive(again.id)
  assert.equal((await H.post(original, { draft: again.id })).note.comment, AS_DELIVERED)
  const notes = await H.store.readNotes('demo')
  await H.store.writeNotes('demo', notes.map(n => ({ ...n, state: 'review' })))
  assert.equal((await H.post(original)).error, 'clay_unchanged', 'answered: nothing to take back')
})
