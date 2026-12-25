// clay_people.py says where heads, shoulders and hands are in the picture; fit.mjs turns that into people in the room.
// Here the picture is drawn from a room that is known, so what comes back can be held against it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraAt, personAt, project, skeleton, problems, CLAY_V } from '../skill/scripts/clay/core.mjs'
import { fitPeople, marks, resize, rightSize, standBack } from '../skill/scripts/clay/fit.mjs'

const SIZE = [1920, 1080], ASPECT = 16 / 9
const room = () => ({ v: CLAY_V, fps: 24, frames: 97, size: SIZE,
  camera: { keys: [{ f: 0, at: [0.4, -2.6, 1.45], look: [0, 1, 1.05], lens: 32 }, { f: 96, at: [-0.3, -2.1, 1.4], look: [0, 1, 1.05], lens: 32 }] },
  room: [{ shape: 'box', size: [10, 10, 0.1], at: [0, 1, -0.05] }, { shape: 'box', size: [2.4, 0.6, 0.06], at: [0, 0.3, 0.91], tone: 0.57 }],
  people: {
    guest: { name: '客人', height: 1.68, keys: [{ f: 0, at: [0.55, 1.05], turn: -15, hip: 0.68, lh: [0.42, 0.12, 0.99], rh: [0.4, -0.12, 0.99] }, { f: 96, lh: [0.36, 0.2, 1.2] }] },
    walker: { name: '走路的人', height: 1.68, keys: [{ f: 0, at: [-1.9, 2.6], turn: 40 }, { f: 90, at: [-0.7, 1.3], turn: 10, rh: [0.4, -0.1, 1.1] }] },
  } })
// The same twenty-six points the recogniser gives, up to three pixels off; what is behind the counter it is not sure of.
function seenOf(scene) {
  let n = 0
  const shake = () => { n = (n * 9301 + 49297) % 233280; return (n / 233280 - 0.5) * 6 }
  const fs = [0, 12, 24, 36, 48, 60, 72, 84, 96]
  return Object.values(scene.people).map((p) => fs.map((f) => {
    const m = marks(skeleton(p, personAt(p, f))), q = Array.from({ length: 26 }, () => [0.5, 0.5, 0])
    for (const i in m) { const a = project(cameraAt(scene, f), ASPECT, m[i]); q[i] = [a.u + shake() / SIZE[0], a.v + shake() / SIZE[1], i > 10 && i < 13 ? 0.3 : 0.85] }
    return { f, p: q }
  }))
}
const far = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const miss = (scene, was, now, f) => {
  const a = marks(skeleton(was, personAt(was, f))), b = marks(skeleton(now, personAt(now, f)))
  return Object.fromEntries([17, 9, 10].map((i) => { const p = project(cameraAt(scene, f), ASPECT, a[i]), q = project(cameraAt(scene, f), ASPECT, b[i]); return [i, Math.hypot((p.u - q.u) * SIZE[0], (p.v - q.v) * SIZE[1])] }))
}

test('people come back where they were: in the picture, in the room, and facing the same way', () => {
  const scene = room(), was = Object.values(scene.people), got = fitPeople({ ...scene, people: {} }, seenOf(scene)).map((x) => x.person)
  assert.equal(got.length, 2)
  got.forEach((now, n) => {
    for (const f of [0, 30, 60, 90]) {
      const off = miss(scene, was[n], now, f)
      assert.ok(off[17] < 40, `${was[n].name} head at ${f}: ${off[17].toFixed(0)} px`)
      assert.ok(Math.max(off[9], off[10]) < (n ? 60 : 40), `${was[n].name} hands at ${f}: ${off[9].toFixed(0)}, ${off[10].toFixed(0)} px`)
      const a = personAt(was[n], f), b = personAt(now, f)
      assert.ok(far(a.at, b.at) < 0.35, `${was[n].name} stands ${far(a.at, b.at).toFixed(2)} m off at ${f}`)
      assert.ok(Math.abs(((a.turn - b.turn + 540) % 360 + 360) % 360 - 180) < 25, `${was[n].name} turned ${a.turn} but came back ${b.turn} at ${f}`)
    }
    assert.ok(now.keys.length <= 7, `${now.keys.length} keys are too many to drag`)
  })
  assert.ok(Math.max(...got[0].keys.map((k) => k.hip)) < 0.8, 'the one on the stool sits')
  assert.deepEqual(problems({ ...scene, people: { p1: got[0], p2: got[1] } }), [])
})

test('someone who stays put does not slide about', () => {
  const scene = room(), [guest] = fitPeople({ ...scene, people: {} }, seenOf(scene))
  const xs = guest.person.keys.map((k) => k.at)
  assert.equal(guest.moves, false)
  assert.ok(Math.max(...xs.map((p) => far(p, xs[0]))) < 0.03)
})

test('a hand nobody can see hangs down, whatever the recogniser guessed', () => {
  const scene = room(), seen = seenOf(scene)
  for (const s of seen[0]) { s.p[9] = [0.2, 0.05, 0.3]; s.p[7] = [0.22, 0.1, 0.3] }
  const [guest] = fitPeople({ ...scene, people: {} }, seen)
  assert.equal(guest.off.lh, null)
  for (const k of guest.person.keys) assert.ok(k.lh[2] < k.hip + 0.45, `the unseen hand is at ${k.lh[2]} m`)
})

test('a room built too large shrinks to how tall people are, and only when it was a guess', () => {
  const scene = room(), seen = seenOf(scene), big = resize({ ...scene, people: {}, guess: 0.94 }, 1.6)
  const { scene: back, k } = rightSize(big, seen)
  assert.ok(Math.abs(k * 1.6 - 1) < 0.25, `came back at ${(k * 1.6).toFixed(2)} of the true size`)
  assert.equal(back.guess, undefined)
  assert.ok(Math.abs(back.room[1].at[2] + back.room[1].size[2] / 2 - 0.94) < 1e-6, 'the table keeps its height')
  delete big.guess
  assert.equal(rightSize(big, seen).scene, big)
})

test('a wall whose distance was a guess ends up behind whoever walked through it, and covers the same part of the picture', () => {
  const wall = { shape: 'box', at: [0.4, 1.12, 1.4], size: [5, 0.06, 2.8], tone: 0.6 }, post = { shape: 'box', at: [0.8, 1, 1.35], size: [0.06, 0.06, 2.3], tone: 0.28 }, floor = { shape: 'box', at: [0, 1, -0.05], size: [12, 12, 0.1], tone: 0.43 }
  const scene = { v: 1, fps: 24, frames: 10, size: [1920, 1080], camera: { keys: [{ f: 0, at: [0, -4, 1.5], look: [0, 1, 1.2], lens: 35 }] }, room: [floor, wall, post], people: { p1: { name: '人', keys: [{ f: 0, at: [0, 0] }, { f: 9, at: [0.2, 2] }] } }, things: {}, wall: 'guess' }
  const back = standBack(scene), [f, w, p] = back.room, cam = cameraAt(scene, 0)
  assert.equal(back.wall, undefined)
  assert.equal(f, floor)
  assert.ok(Math.min(w.at[1], p.at[1]) >= 2.39, `${w.at[1]} ${p.at[1]}`)
  const top = (b) => project(cam, 16 / 9, [b.at[0], b.at[1], b.at[2] + b.size[2] / 2])
  for (const [a, b] of [[wall, w], [post, p]]) for (const n of ['u', 'v']) assert.ok(Math.abs(top(a)[n] - top(b)[n]) < 0.004, `${n} ${top(a)[n]} ${top(b)[n]}`)
  const front = { ...scene, people: {} }
  assert.deepEqual(standBack(front).room, scene.room)
  const { wall: _, ...known } = scene
  assert.equal(standBack(known), known)
})
