import test from 'node:test'
import assert from 'node:assert/strict'
import * as C from '../skill/scripts/clay/core.mjs'

export const desk = () => ({
  v: 1, fps: 24, frames: 97, size: [1920, 1080],
  room: [{ shape: 'box', at: [0, 1.5, -0.05], size: [8, 8, 0.1] }, { shape: 'box', at: [0, 0.6, 0.75], size: [1.9, 0.85, 0.06] }],
  people: { her: { name: '她', height: 1.65, wear: 'coat', keys: [{ f: 0, at: [0.35, 4.6] }, { f: 96, at: [0.2, 1.45] }] } },
  things: { lamp: { name: '台灯', parts: [{ shape: 'cyl', at: [0, 0, 0.2], r: 0.09, h: 0.4 }], keys: [{ f: 0, at: [-0.62, 0.72, 0.78] }] },
    letter: { name: '信', parts: [{ shape: 'box', at: [0, 0, 0.004], size: [0.3, 0.2, 0.008] }], keys: [{ f: 0, at: [0.12, 0.45, 0.78] }] } },
  camera: { keys: [{ f: 0, at: [-1.6, -1.95, 1.5], look: [0.15, 1.2, 1.1], lens: 30 }] },
})
const A = 16 / 9
const near = (a, b, e = 1e-6) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) <= e), `${a} is not ${b}`)

test('a written scene passes, a broken one says what is wrong in words', () => {
  assert.deepEqual(C.problems(desk()), [])
  const s = desk()
  s.people.her.keys[1].f = 200; s.people.her.name = ''; s.camera.keys[0].zoom = 2; s.things.lamp.parts[0].shape = 'cat'
  const bad = C.problems(s).join('|')
  for (const w of ['f 要是', 'name', '不认识 zoom', 'shape 只认']) assert.ok(bad.includes(w), w)
  assert.equal(C.problems(null).length, 1)
})

test('projection and ray are each other backwards', () => {
  const s = desk(), c = C.cameraAt(s, 0), p = [0.4, 1.1, 0.9], q = C.project(c, A, p), r = C.rayAt(c, A, q.u, q.v)
  const t = Math.hypot(...p.map((x, i) => x - r.o[i]))
  near(r.o.map((x, i) => x + r.d[i] * t), p, 1e-9)
  const m = C.viewProj(c, A), w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15], x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]
  assert.ok(Math.abs((x / w + 1) / 2 - q.u) < 1e-9)
})

test('she faces the camera at turn 0 and her left hand is on the right of the picture', () => {
  const s = desk(), h = Object.fromEntries(C.handles(s, 96).map((x) => [x.path, C.project(C.cameraAt(s, 96), A, x.at)]))
  assert.ok(h['her.lh'].u > h['her.rh'].u)
  assert.ok(h['her.head'].v < h['her.lh'].v && h['her.lh'].v < h['her.lf'].v)
})

test('bones keep their length wherever a hand goes', () => {
  const s = desk(), p = s.people.her
  for (const lh of [[0.3, 0.2, 1], [2, 0, 2], [0, 0.2, 0.9], [0, 0, 1.2]]) {
    const k = C.skeleton(p, { ...C.personAt(p, 96), lh }), d = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
    assert.ok(Math.abs(d(k.sho.l, k.arm.l.joint) - 0.168 * 1.65) < 1e-6)
    assert.ok(Math.abs(d(k.arm.l.joint, k.arm.l.end) - 0.168 * 1.65) < 1e-6)
  }
})

test('walking is made from the distance and rests at both ends', () => {
  const p = desk().people.her, foot = (f) => C.personAt(p, f).lf
  near(foot(0), foot(96), 1e-9)
  assert.ok(new Set([20, 30, 40, 50, 60].map((f) => foot(f)[0].toFixed(2))).size > 3)
})

test('keys pass through their own values without going beyond them', () => {
  const keys = C.filled([{ f: 0, x: 0 }, { f: 10, x: 1 }, { f: 20, x: 1 }, { f: 30, x: 0.5 }])
  for (const [f, x] of [[0, 0], [10, 1], [15, 1], [20, 1], [30, 0.5]]) assert.ok(Math.abs(C.sample(keys, f).x - x) < 1e-9)
  for (let f = 0; f <= 30; f++) { const x = C.sample(keys, f).x; assert.ok(x >= -1e-9 && x <= 1 + 1e-9) }
})

test('dragging a hand puts it under the pointer, and out of reach she leans', () => {
  let s = desk()
  const f = 96, h = C.handles(s, f).find((x) => x.path === 'her.rh'), q = C.project(C.cameraAt(s, f), A, h.at), g = C.grab(s, f, A, 'her.rh', q.u, q.v)
  const r = C.pull(g, q.u - 0.03, q.v - 0.05), to = C.project(C.cameraAt(r.scene, f), A, C.handles(r.scene, f).find((x) => x.path === 'her.rh').at)
  assert.ok(Math.abs(to.u - (q.u - 0.03)) < 0.004 && Math.abs(to.v - (q.v - 0.05)) < 0.004)
  assert.equal(r.f, 96)
  near(C.personAt(r.scene.people.her, 0).rh, C.personAt(s.people.her, 0).rh)
  const far = C.pull(g, q.u, q.v + 0.22)
  assert.ok(C.personAt(far.scene.people.her, f).lean > 5)
})

test('dragging her moves this moment only; a thing posed once moves for the whole shot', () => {
  const s = desk(), a = C.change(s, 'her', 95, { at: [-0.5, 1.4] }).scene
  near(C.personAt(a.people.her, 0).at, [0.35, 4.6]); near(C.personAt(a.people.her, 96).at, [-0.5, 1.4])
  const mid = C.change(s, 'her', 48, { at: [1, 3] })
  assert.equal(mid.scene.people.her.keys.length, 3)
  const b = C.change(s, 'lamp', 60, { at: [0.5, 0.5, 0.78] }).scene
  near(C.thingAt(b, 'lamp', 0).at, [0.5, 0.5, 0.78])
})

test('changing the first pose does not leak into later ones that leaned on it', () => {
  const s = desk(), r = C.change(s, 'her', 0, { lean: 30 }).scene
  assert.equal(C.personAt(r.people.her, 96).lean, 0)
})

test('a lamp stays on the desk, and off its edge goes to the floor', () => {
  const s = desk()
  assert.ok(Math.abs(C.ground(s, 0, 'lamp', 0.3, 0.6, 1.2) - 0.78) < 1e-9)
  assert.ok(Math.abs(C.ground(s, 0, 'lamp', 2.5, 0.6, 1.2)) < 1e-9)
  const at = C.project(C.cameraAt(s, 0), A, [-0.62, 0.72, 0.98]), got = C.pick(s, 0, A, at.u, at.v)
  assert.equal(got.path, 'lamp')
  const g = C.grab(s, 0, A, 'lamp', at.u, at.v, got.at), r = C.pull(g, at.u + 0.05, at.v)
  assert.ok(Math.abs(C.thingAt(r.scene, 'lamp', 0).at[2] - 0.78) < 1e-9)
  assert.ok(C.thingAt(r.scene, 'lamp', 0).at[0] > -0.6)
})

test('a letter in her hand goes with the hand', () => {
  const s = desk()
  s.things.letter.keys = [{ f: 0, at: [0.12, 0.45, 0.78] }, { f: 60, at: [0.12, 0.45, 0.78] }, { f: 72, in: 'her.rh' }]
  assert.deepEqual(C.problems(s), [])
  near(C.thingAt(s, 'letter', 30).at, [0.12, 0.45, 0.78], 1e-9)
  const hand = C.handles(s, 90).find((x) => x.path === 'her.rh').at, at = C.thingAt(s, 'letter', 90).at
  assert.ok(Math.hypot(...hand.map((x, i) => x - at[i])) < 0.08)
})

test('what he set by hand is remembered, said in words, and missed when it goes', () => {
  const s = desk(), a = C.change(s, 'her', 96, { at: [-0.6, 1.45] }), one = C.remember(a.scene, 'her', a.f)
  const cam = C.change(one, 'camera', 96, { at: C.orbit(C.cameraAt(one, 96), 30, 0) }), two = C.remember(cam.scene, 'camera', cam.f)
  assert.equal(two.his.length, 2)
  const words = C.say(s, two)
  assert.match(words[0], /^结尾，她往左挪了/)
  assert.match(words[1], /^镜头往右绕/)
  assert.deepEqual(C.lost(two.his, two), [])
  const back = structuredClone(two); back.people.her.keys = desk().people.her.keys
  assert.deepEqual(C.lost(two.his, back).map((x) => x.path), ['her'])
  delete back.people.her
  assert.equal(C.lost(two.his, back).length, 1)
  const again = C.remember(C.change(two, 'her', 95, { at: [-0.2, 1.4] }).scene, 'her', 96)
  assert.equal(again.his.filter((x) => x.path === 'her').length, 1)
})

test('the words say how long a change holds: someone who stands is moved from beginning to end', () => {
  const still = desk(); still.people.her.keys = [{ f: 0, at: [0.2, 1.45] }, { f: 50, lean: 5 }, { f: 96, lean: 10 }]
  const drag = (s, f, at) => { const r = C.change(s, 'her', f, { at }); return C.remember(r.scene, 'her', r.f) }
  const one = drag(still, 96, [1.2, 1.45])
  assert.match(C.say(still, one).join(), /^从头到尾，她往右挪了/)
  assert.match(C.say(still, drag(still, 0, [1.2, 1.45])).join(), /^从头到尾，她往右挪了/)
  // Put back at the beginning, it holds at the end only: now she walks there.
  assert.match(C.say(still, drag(one, 0, [0.2, 1.45])).join('；'), /结尾，她往右挪了/)
  assert.doesNotMatch(C.say(still, drag(one, 0, [0.2, 1.45])).join('；'), /从头到尾/)
  const walks = desk()
  assert.match(C.say(walks, drag(walks, 96, [-0.6, 1.45])).join(), /^结尾，她往左挪了/)
})

test('what he drags stays where he can see it: a lamp taken by its shade slides along the desk and never drops behind it', () => {
  const s = desk(), f = 96, c = C.cameraAt(s, f), at = C.project(c, A, [-0.62, 0.72, 1.12]), got = C.pick(s, f, A, at.u, at.v)
  assert.equal(got.path, 'lamp')
  const g = C.grab(s, f, A, 'lamp', at.u, at.v, got.at)
  let before = -0.62
  for (const [du, dv] of [[0.1, 0], [0.2, 0.01], [0.3, -0.01], [0.38, 0.01]]) {
    const p = C.thingAt(C.pull(g, at.u + du, at.v + dv).scene, 'lamp', f).at
    assert.ok(Math.abs(p[2] - 0.78) < 1e-9, `on the desk at ${du}: ${p}`)
    assert.ok(p[0] > before, `further right at ${du}: ${p}`); before = p[0]
  }
  // Up the screen: to the far edge of the desk, not over it.
  const back = C.thingAt(C.pull(g, at.u, at.v - 0.12).scene, 'lamp', f).at
  assert.ok(Math.abs(back[2] - 0.78) < 1e-9 && back[1] < 1.03, `${back}`)
  // Anywhere he pulls it, some of it can still be seen.
  for (let u = -0.4; u <= 0.8; u += 0.1) for (let v = -0.6; v <= 0.5; v += 0.1) {
    const r = C.pull(g, at.u + u, at.v + v)
    if (!r) continue
    const seen = [...Array(400)].some((_, i) => C.pick(r.scene, f, A, (i % 20 + 0.5) / 20, (Math.floor(i / 20) + 0.5) / 20)?.path === 'lamp')
    const p = C.thingAt(r.scene, 'lamp', f).at, q = C.project(c, A, [p[0], p[1], p[2] + 0.2])
    assert.ok(seen || (q.u >= 0 && q.u <= 1 && q.v >= 0 && q.v <= 1 && C.pick(r.scene, f, A, q.u, q.v)?.path === 'lamp'), `gone at ${u.toFixed(1)},${v.toFixed(1)}: ${p}`)
  }
})

test('taken by the shoulder she walks over the floor: level with his hand, not into the distance, not into the desk', () => {
  const s = desk(), f = 96, c = C.cameraAt(s, f), at = C.project(c, A, [0.2, 1.45, 1.3]), got = C.pick(s, f, A, at.u, at.v)
  assert.equal(got.path, 'her')
  const g = C.grab(s, f, A, 'her', at.u, at.v, got.at), where = (du, dv) => C.personAt(C.pull(g, at.u + du, at.v + dv).scene.people.her, f).at
  const u = (p) => C.project(c, A, [...p, 0]).u - C.project(c, A, [0.2, 1.45, 0]).u, side = where(-0.1, 0), along = where(0.15, 0), up = where(0, -0.03)
  assert.ok(Math.abs(u(side) + 0.1) < 1e-6)
  assert.ok(u(along) > 0.12 && along[1] > 1.02 + 0.1, `along the desk, beside his hand: ${along}`)
  assert.ok(Math.hypot(up[0] - 0.2, up[1] - 1.45) < 0.8, `a little up is a little back: ${up}`)
  s.people.her.keys[1].at = [0.2, 1.1]
  const by = C.project(c, A, [0.2, 1.1, 1.3]), g2 = C.grab(s, f, A, 'her', by.u, by.v, [0.2, 1.1, 1.3]), close = C.personAt(C.pull(g2, by.u + 0.15, by.v).scene.people.her, f).at
  assert.ok(close[1] > 1.025, `standing against the desk she still does not go into it: ${close}`)
  const into = where(-0.02, 0.12)
  assert.ok(into[1] > 1.02 + 0.1 || into[1] < 0.17, `not inside the desk: ${into}`)
})

test('the line between white model and film never opens on top of someone', () => {
  const at = (x) => { const s = desk(); s.people.her.keys = [{ f: 0, at: [x, 1.45] }]; return s }
  const covers = (s, u) => [...Array(33)].some((_, i) => C.pick(s, 96, A, u, 0.02 + i * 0.03)?.path === 'her')
  let moved = 0
  for (const x of [-1.6, -0.8, -0.4, 0, 0.3, 0.8, 1.6]) {
    const s = at(x), u = C.clearOf(s, 96, A)
    assert.ok(!covers(s, u), `she stands at ${x}, the line at ${u}`)
    if (u !== 0.5) moved++
  }
  assert.ok(moved > 0)
  const nobody = desk(); nobody.people = {}
  assert.equal(C.clearOf(nobody, 96, A), 0.5)
})

test('the dots are the first, the last, and the poses between', () => {
  const s = desk()
  assert.deepEqual(C.moments(s), [0, 96])
  assert.deepEqual(C.moments(C.change(s, 'her', 48, { at: [1, 3] }).scene), [0, 48, 96])
})

test('she can be turned by the point in front of her feet', () => {
  const s = desk(), f = 96, h = C.handles(s, f).find((x) => x.path === 'her.turn'), c = C.cameraAt(s, f), q = C.project(c, A, h.at), g = C.grab(s, f, A, 'her.turn', q.u, q.v)
  const to = C.project(c, A, [0.2 + 0.56, 1.45, 0]), r = C.pull(g, to.u, to.v)
  assert.ok(Math.abs(C.personAt(r.scene.people.her, f).turn - 90) < 1)
})

test('a foot behind the desk is not offered, a hand over it is', () => {
  const s = desk(), all = (f) => C.inSight(s, f, A).map((x) => x.path)
  s.people.her.keys[1] = { f: 96, at: [0.2, 1.45], lean: 20, rh: [0.55, -0.1, 0.95] }
  assert.ok(all(96).includes('her.lf'), 'seen under a bare table top')
  s.room.push({ shape: 'box', at: [0, 0.6, 0.37], size: [1.9, 0.85, 0.74] })
  assert.ok(all(96).includes('her.rh') && all(96).includes('her.head'))
  assert.ok(!all(96).includes('her.lf') && !all(96).includes('her.turn'))
  // The one he has just moved there stays, so that he can correct it.
  assert.deepEqual(C.inSight(s, 96, A, 'her.lf').map((x) => x.path).filter((x) => !all(96).includes(x)), ['her.lf'])
})

// He drags her at the end of a shot in which she has already reached the desk and stands there.
const stands = () => { const s = desk(); s.people.her.keys = [{ f: 0, at: [0.35, 4.6] }, { f: 60, at: [0.2, 1.6] }, { f: 80, at: [0.18, 1.5], lean: 10, rh: [0.2, -0.3, 0.8] }, { f: 100, lean: 25 }, { f: 119, rh: [0.4, -0.2, 0.9] }]; return s }
const speed = (s, a, b) => { let m = 0; for (let f = a; f < b; f++) { const p = C.personAt(s.people.her, f).at, q = C.personAt(s.people.her, f + 1).at; m = Math.max(m, Math.hypot(p[0] - q[0], p[1] - q[1]) * s.fps) } return m }
test('where she stands is one place: dragged at the end, she walks there and does not skid', () => {
  const s = stands(), r = C.change(s, 'her', 119, { at: [-0.3, 1.5] }).scene
  assert.ok(speed(r, 80, 119) < 0.4, 'she skids: ' + speed(r, 80, 119))
  for (const f of [80, 100, 119]) assert.ok(Math.abs(C.personAt(r.people.her, f).at[0] - -0.3) < 0.05, 'at ' + f)
  assert.deepEqual(C.personAt(r.people.her, 0).at, C.personAt(s.people.her, 0).at)
})
test('a place he set himself at another moment stays, and she goes from one to the other evenly', () => {
  let s = stands(); s.people.her.keys = [{ f: 0, at: [0.2, 1.5] }, { f: 40, lean: 5 }, { f: 80, lean: 10 }, { f: 119, lean: 0 }]
  s = C.remember(C.change(s, 'her', 0, { at: [0.6, 1.5] }).scene, 'her', 0)
  assert.ok(Math.abs(C.personAt(s.people.her, 119).at[0] - 0.6) < 1e-6)
  const r = C.remember(C.change(s, 'her', 119, { at: [-0.4, 1.5] }).scene, 'her', 119)
  assert.deepEqual(C.lost(s.his, r), [])
  const x = [0, 40, 80, 119].map((f) => C.personAt(r.people.her, f).at[0])
  assert.ok(x[0] === 0.6 && x[1] < x[0] - 0.2 && x[2] < x[1] - 0.2 && x[3] < x[2] - 0.2, String(x))
})
test('a hand gets the time a hand needs, the poses before that are as they were', () => {
  const s = stands(); s.people.her.keys.splice(4, 0, { f: 112 })
  const r = C.change(s, 'her', 119, { rh: [0.5, -0.2, 1.4] }).scene, h = (q, f) => C.personAt(q.people.her, f).rh
  assert.ok(h(r, 112)[2] > h(s, 112)[2] + 0.2)
  assert.deepEqual(h(r, 80), h(s, 80))
})

test('how a hand or a head he set stands is told in words, as it is and not as it was changed', () => {
  const s = desk(), told = (path, k) => { s.people.her.keys = [{ f: 0, at: [0, 1.5], ...k }]; return C.stands(s, path, 0) }
  assert.match(told('her.rh', { rh: [0.45, -0.1, 1.46] }), /的右手抬到脸那么高，往身前伸出去$/)
  assert.match(told('her.lh', { lh: [0.1, 0.2, 1.9] }), /的左手举过头顶$/)
  assert.match(told('her.lh', { lh: [0.05, 0.5, 1.35] }), /的左手抬到肩膀那么高，往自己的左边伸开$/)
  assert.match(told('her.rh', { rh: [0.03, -0.25, 0.75] }), /的右手垂在腰下面$/)
  assert.match(told('her.head', { lean: 30, look: 25 }), /上身往前弯，脸转向自己的左边$/)
  assert.match(told('her.rf', { rf: [0.3, -0.1, 0.4] }), /的右脚抬离地面$/)
  // Nothing worth a word: standing straight, a foot on the floor, where she stands, the camera, a thing.
  for (const path of ['her.head', 'her.lf', 'her', 'her.turn', 'camera']) assert.equal(told(path, {}), '', path)
})
