import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { aim, between, where, who } from '../skill/scripts/clay/aim.mjs'
import * as C from '../skill/scripts/clay/core.mjs'

const size = [1920, 1080], A = 16 / 9, CLAY = fileURLToPath(new URL('../skill/scripts/clay/clay.mjs', import.meta.url))
const truth = [{ at: [-1.6, -1.95, 1.5], look: [0.15, 1.2, 1.1], lens: 30 }, { at: [-0.9, -1.4, 1.45], look: [0.2, 1.2, 1.05], lens: 30 }]
const corners = { 桌近左: [-0.95, 0.2, 0.75], 桌近右: [0.95, 0.2, 0.75], 桌远右: [0.95, 1.05, 0.75], 桌远左: [-0.95, 1.05, 0.75], 门左下: [-0.4, 4, 0], 门左上: [-0.4, 4, 2.1], 门右上: [0.5, 4, 2.1] }
const read = (c, f, off = () => 0) => Object.entries(corners).map(([name, at], i) => { const q = C.project(c, A, at); return { name, f, at, px: [q.u * size[0] + off(i, 0), q.v * size[1] + off(i, 1)] } })
const apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))

test('the camera is found again from corners read off the picture, moving or not', () => {
  const r = aim({ size, marks: [...read(truth[0], 0), ...read(truth[1], 96)] })
  assert.deepEqual(r.keys.map((k) => k.f), [0, 96])
  r.keys.forEach((k, i) => { assert.ok(apart(k.at, truth[i].at) < 0.01, `${k.at}`); assert.ok(Math.abs(k.lens - 30) < 0.1) })
  assert.ok(r.mean < 0.2 && !r.odd.length)
  for (const [i, [name, p]] of Object.entries(corners).entries()) assert.ok(name && Math.abs(C.project(r.keys[0], A, p).u * size[0] - read(truth[0], 0)[i].px[0]) < 1)
})

test('points read a few pixels off still give nearly the same place', () => {
  const r = aim({ size, marks: read(truth[0], 0, (i, k) => ((i * 7 + k * 5) % 11) - 5) })
  assert.ok(apart(r.keys[0].at, truth[0].at) < 0.25, `${r.keys[0].at}`)
})

test('a size he only guessed is worked out, a corner misread by far is named and does not bend the rest', () => {
  const marks = read(truth[0], 0).map((m) => (m.name === '桌近右' || m.name === '桌远右' ? { ...m, at: ['半长', m.at[1], m.at[2]] } : m.name.startsWith('桌') ? { ...m, at: ['-半长', m.at[1], m.at[2]] } : m))
  const r = aim({ size, sizes: { 半长: 1.2 }, marks })
  assert.ok(Math.abs(r.sizes.半长 - 0.95) < 0.05, `${r.sizes.半长}`)
  const wrong = read(truth[0], 0); wrong[1].px[0] += 240
  const w = aim({ size, marks: wrong })
  assert.deepEqual(w.odd.map((x) => x.name), ['桌近右'])
  assert.ok(apart(w.keys[0].at, truth[0].at) < 0.4, `${w.keys[0].at}`)
})

test('places nobody knows are found with the camera when the same points are read at both ends of a move', () => {
  const unknown = { 窗1: [1.1, 3.4, 1.2], 窗2: [-1.3, 3.4, 1.6], 罐子: [0.4, 0.8, 0.75], 墙角: [2, 3.4, 0] }, sizes = {}, marks = truth.flatMap((c, i) => read(c, i * 96).filter((m) => m.name.startsWith('桌')))
  for (const [name, p] of Object.entries(unknown)) {
    const at = p.map((x, i) => { if (name === '罐子' && i === 2) return x; const w = `${name}${'xyz'[i]}`; sizes[w] = x + (i === 0 ? 0.35 : -0.3); return w })
    truth.forEach((c, i) => { const q = C.project(c, A, p); marks.push({ name, f: i * 96, at, px: [q.u * size[0], q.v * size[1]] }) })
  }
  const r = aim({ size, sizes, marks })
  r.keys.forEach((k, i) => assert.ok(apart(k.at, truth[i].at) < 0.1, `${k.at}`))
  assert.ok(Math.abs(r.sizes.窗1x - 1.1) < 0.15 && Math.abs(r.sizes.罐子y - 0.8) < 0.05, JSON.stringify(r.sizes))
  assert.ok(r.mean < 3, `${r.mean}`)
})

test('too little to go on is said, not guessed', () => {
  assert.match(aim({ size, marks: read(truth[0], 0).slice(0, 3) }).bad.join(), /点不够/)
  assert.match(aim({ size, marks: [{ at: [0, '桌长', 0], px: [1, 2] }] }).bad.join(), /sizes/)
  assert.match(aim({ size, marks: [] }).bad.join(), /没有点/)
})

test('a point of the picture becomes a place in the room, one above the horizon does not reach the floor', () => {
  const q = C.project(truth[0], A, [0.3, 2, 0]), p = where(truth[0], A, q.u, q.v, 2, 0)
  assert.ok(apart(p, [0.3, 2, 0]) < 0.002)
  assert.equal(where(truth[0], A, 0.5, 0.01, 2, 0), null)
})

test('a person is found from the head and hands seen in the picture, even with the camera as high as the head', () => {
  const camera = { at: [0.4, -2.2, 1.45], look: [0, 1, 1.35], lens: 35 }, up = 0.074 * 1.7
  for (const key of [{ at: [-0.3, 0.9], turn: 60, lean: 8, hip: 0.6, lh: [0.38, 0.12, 1.0], rh: [0.42, -0.1, 0.9] }, { at: [0.5, 1.6], turn: -120, lean: 0, hip: 0.9, lh: [0.3, 0.2, 1.1], rh: [0.05, -0.25, 0.88] }]) {
    const p = { height: 1.7, keys: [{ f: 0, ...key }] }, k = C.skeleton(p, C.personAt(p, 0)), px = (q) => { const x = C.project(camera, A, q); return [x.u, x.v] }
    const head = [k.head[0], k.head[1]], r = who(camera, A, { height: 1.7, turn: key.turn, lean: key.lean, top: px([...head, k.head[2] + up]), chin: px([...head, k.head[2] - up]), lh: px(k.arm.l.end), rh: [...px(k.arm.r.end), k.arm.r.end[2]] })
    assert.ok(Math.hypot(r.key.at[0] - key.at[0], r.key.at[1] - key.at[1]) < 0.05 && Math.abs(r.key.hip - key.hip) < 0.04, JSON.stringify(r))
    assert.ok(apart(r.key.rh, C.personAt(p, 0).rh) < 0.09 && !r.short.length, JSON.stringify(r))
    // Put into the scene, both hands are seen where they were read.
    const again = { height: 1.7, keys: [{ f: 0, ...r.key }] }, b = C.skeleton(again, C.personAt(again, 0))
    for (const s of ['l', 'r']) assert.ok(Math.hypot(...px(b.arm[s].end).map((x, i) => x - px(k.arm[s].end)[i])) < 0.02)
    assert.ok(Math.abs(((who(camera, A, { height: 1.7, to: [key.at[0] + 1, key.at[1]], top: px([...head, k.head[2] + up]), chin: px([...head, k.head[2] - up]) }).key.turn) - 90)) < 12)
  }
  const bowl = [[0.1, 0.5, 1.45], [0.28, 0.5, 1.45]].map((q) => { const x = C.project(camera, A, q); return [x.u, x.v] })
  assert.ok(apart(between(camera, A, ...bowl, 0.18).at, [0.19, 0.5, 1.45]) < 0.02)
})

test('both are there on the command line, and the camera is written into the scene', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aim-')), scene = join(dir, 's.json'), marks = join(dir, 'm.json')
  writeFileSync(scene, JSON.stringify({ v: 1, fps: 24, frames: 97, size, camera: { keys: [{ f: 0, at: [0, -4, 1.4], look: [0, 1, 1], lens: 35 }] }, room: [{ shape: 'box', size: [8, 8, 0.1], at: [0, 1, -0.05] }] }))
  writeFileSync(marks, JSON.stringify({ size, marks: read(truth[0], 0) }))
  const run = (...a) => spawnSync(process.execPath, [CLAY, ...a], { encoding: 'utf8' }), a = run('aim', marks, '--into', scene)
  assert.equal(a.status, 0, a.stderr); assert.match(a.stdout, /平均 0/)
  assert.ok(apart(JSON.parse(readFileSync(scene, 'utf8')).camera.keys[0].at, truth[0].at) < 0.01)
  const q = C.project(truth[0], A, corners.桌近左), b = run('where', scene, '-f', '0', '--px', `${q.u * size[0]},${q.v * size[1]}`, '--z', '0.75')
  assert.equal(b.status, 0, b.stderr); assert.ok(apart(JSON.parse(b.stdout.split('→')[1]), corners.桌近左) < 0.01, b.stdout)
  const man = run('who', scene, '-f', '0', '--head', '900,300 900,420', '--turn', '-40', '--lh', '800,600'), wide = run('where', scene, '-f', '0', '--px', '800,600 900,600', '--long', '0.2')
  assert.equal(man.status, 0, man.stderr); assert.deepEqual(Object.keys(JSON.parse(man.stdout.split('\n')[0])).slice(0, 6), ['f', 'at', 'turn', 'lean', 'hip', 'lh']); assert.match(wide.stdout, /离镜头 [\d.]+ 米/)
  assert.equal(run('who', scene, '-f', '0', '--head', '900,300').status, 2)
  const half = run('still', scene, '-f', '0', '-o', join(dir, 'half.png'), '--width', '160'), done = run('check', scene)
  assert.equal(half.status, 0, half.stderr); assert.equal(done.status, 1)
  writeFileSync(marks, '{"marks":[{"at":[0,0,0],"px":[1,1]}]}')
  assert.equal(run('aim', marks).status, 1)
})

test('the grid is drawn on the very frame asked for, over the whole picture or an enlarged part; a frame that is not there is said', () => {
  const dir = mkdtempSync(join(tmpdir(), 'grid-')), film = join(dir, 'f.mp4'), run = (...a) => spawnSync(process.execPath, [CLAY, 'grid', film, ...a], { encoding: 'utf8' })
  const made = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=24:d=0.5', '-pix_fmt', 'yuv420p', film], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const whole = run('-f', '3', '-o', join(dir, 'a.png')), part = run('-f', '3', '--crop', '100,50,200,100', '-o', join(dir, 'b.png'))
  assert.equal(whole.status, 0, whole.stderr); assert.match(whole.stdout, /640x360/)
  assert.equal(part.status, 0, part.stderr); assert.match(part.stdout, /100,50 起 200x100/)
  assert.deepEqual([...readFileSync(join(dir, 'b.png')).subarray(16, 24)], [0, 0, 6, 64, 0, 0, 3, 32])
  const gone = run('-f', '99', '-o', join(dir, 'c.png'))
  assert.equal(gone.status, 1); assert.match(gone.stderr, /第 99 帧/)
  assert.equal(run('-f', '0', '--crop', '600,0,200,100', '-o', join(dir, 'd.png')).status, 2)
})

test('points crowded on two parallel lines are said to be shaky even when they fit well; spread out they are not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shaky-')), c = { f: 0, at: [2, -6, 1.6], look: [0.5, 1, 1], lens: 70 }
  const see = (P) => P.map((at, i) => { const q = C.project(c, A, at); return { name: `点${i}`, f: 0, at, px: [q.u * size[0] + (i % 3 - 1) * 3, q.v * size[1] + (i % 2 ? 3 : -3)] } })
  const lines = [[-0.9, 3.6, 2.3], [-0.45, 3.6, 2.3], [0, 3.6, 2.3], [0.45, 3.6, 2.3], [0.9, 3.6, 2.3], [-0.15, 1.75, 0.92], [0.45, 1.75, 0.92]]
  const spread = [[0, 0, 0.9], [2, 0, 0.9], [2, 0.7, 0.9], [0, 0.7, 0.9], [-0.8, 2.2, 0.9], [1.6, 2.2, 2.1], [-0.8, 2.2, 2.1], [1.2, 0.3, 1.15]]
  const say = (marks) => { const f = join(dir, 'm.json'); writeFileSync(f, JSON.stringify({ size, marks })); return spawnSync(process.execPath, [CLAY, 'aim', f], { encoding: 'utf8' }).stdout }
  const bad = aim({ size, marks: see(lines) }), good = aim({ size, marks: see(spread) })
  assert.ok(bad.mean < 6 && bad.shaky > 0.06, `${bad.mean} ${bad.shaky}`)
  assert.ok(good.shaky <= 0.06, `${good.shaky}`)
  assert.match(say(see(lines)), /镜头还不稳/)
  assert.doesNotMatch(say(see(spread)), /还不稳|不像真的/)
})
