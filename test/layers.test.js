import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createTools } from '../host/tools.js'
import { publishDelivery } from '../host/publish.js'
import { readLayers } from '../host/layers.js'
import { tempDir, minimalFilm, makeVideo } from './helpers.js'

const white = { v: 1, fps: 24, frames: 12, size: [64, 36], room: [], camera: { keys: [{ f: 0 }] },
  people: { her: { name: '小林', keys: [{ f: 0, at: [0, 0] }] } }, things: {}, his: [] }
const rows = [{ id: 'a', start: 0, end: 12, caption: '门开了' }, { id: 'b', start: 12, end: 24, caption: '她走到桌前' }]

async function setup(t) {
  const dir = await tempDir(t), work = join(dir, 'films', '木里')
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  for (const sub of ['cuts', 'gen', 'plates', 'shots', 'out']) await mkdir(join(work, sub), { recursive: true })
  await store.createFilm(minimalFilm('demo', { title: '木里', dir: work, session: { id: 's1' } }))
  const video = makeVideo(join(work, 'out', 'v.mp4'), { frames: 24, color: 'red' })
  const put = (name, value) => writeFile(join(work, name), typeof value === 'string' ? value : JSON.stringify(value))
  const publish = async (label, { shots, ...extra } = {}) => {
    await put('out/timeline.json', { frames: 24, fps: 24, size: [64, 36], shots: extra.rows || rows })
    if (shots) await put('cuts/cut.json', { fps: 24, size: [64, 36], shots })
    delete extra.rows
    await put('out/delivery.json', { label, video, timeline: join(work, 'out/timeline.json'), ...(shots ? { cut: join(work, 'cuts/cut.json') } : {}), ...extra })
    return publishDelivery(store, 'demo', join(work, 'out/delivery.json'), null)
  }
  const picture = async (version, shot, film = 'demo') => {
    const name = (await readLayers(store, film, version))?.pictures[shot]
    return name ? readFile(join(store.filmDir(film), 'layers', 'pic', name), 'utf8') : null
  }
  await put('BRIEF.md', '# 木里\n一个人收到一封信')
  await put('white.json', white)
  await put('plates/door.png', 'door'); await put('plates/desk.png', 'desk'); await put('plates/desk2.png', 'desk again')
  await put('gen/door-1.mp4', 'x'); await put('shots/b.mp4', 'x')
  await put('gen/calls.jsonl', ['not json', JSON.stringify({ status: 'failed', params: { first_frame: 'plates/desk.png' }, output: 'gen/door-1.mp4' }),
    JSON.stringify({ status: 'ok', params: { first_frame: 'plates/door.png' }, output: join(work, 'gen/door-1.mp4') })].join('\n'))
  const cut = [{ id: 'a', src: '../gen/door-1.mp4', frames: 12 }, { id: 'b', src: '../shots/b.mp4', picture: '../plates/desk.png', frames: 12 }]
  return { store, work, put, publish, picture, cut }
}

test('layers: a version keeps its idea and the picture of every shot, and outlives the working folder', async t => {
  const { store, work, publish, picture, cut } = await setup(t)
  assert.equal((await publish('v1', { shots: cut, clay: { b: '../white.json' } })).ok, true)
  assert.deepEqual([await picture('v1', 'a'), await picture('v1', 'b')], ['door', 'desk'])
  await rm(work, { recursive: true })
  const tool = createTools({ store, getController: () => null }).find(x => x.name === 'clapperboard_film')
  const { text } = await tool.execute({ action: 'layers' }, { agent: { id: 's1' } })
  for (const word of ['《木里》v1', '一个人收到一封信', '脚本：她走到桌前', join('layers', 'pic'), join('clay', 'v1', 'b.json'), store.mediaPath('demo', 'v1')]) assert.ok(text.includes(word), word + '\n' + text)
  assert.equal(text.match(/白模：（没有）/g).length, 1)
  assert.match((await tool.execute({ action: 'layers', version: 'v9' }, { agent: { id: 's1' } })).text, /没有 v9 这一版，现有：v1/)
  const copy = await store.copyFilm('demo')
  assert.equal(await picture('v1', 'b', copy.film.id), 'desk')
})

test('layers: only the shot made again gets a new picture; an older version keeps its own', async t => {
  const { put, publish, picture, cut, store } = await setup(t)
  await publish('v1', { shots: cut })
  await put('BRIEF.md', '# 木里\n她没有拆开信')
  await put('shots/b2.mp4', 'x')
  // Shot a is named without its picture: it was not made again, so it keeps the one it had.
  const next = [{ id: 'a', src: '../shots/b.mp4', frames: 12 }, { id: 'b', src: '../shots/b2.mp4', picture: '../plates/desk2.png', frames: 12 }]
  assert.equal((await publish('v2', { base: 'v1', shots: next, changed: [{ shots: ['b'], say: '换了桌子' }] })).ok, true)
  assert.deepEqual([await picture('v2', 'a'), await picture('v2', 'b')], ['door', 'desk again'])
  assert.deepEqual([await picture('v1', 'a'), await picture('v1', 'b')], ['door', 'desk'])
  assert.match((await readLayers(store, 'demo', 'v1')).idea, /收到一封信/)
  assert.match((await readLayers(store, 'demo', 'v2')).idea, /没有拆开信/)
  // Put back from v1 on the board: the picture of v1 comes with it.
  await publish('v3', { base: 'v2', rows: [rows[0], { ...rows[1], from: 'v1' }] })
  assert.equal(await picture('v3', 'b'), 'desk')
  assert.equal((await readdir(join(store.filmDir('demo'), 'layers', 'pic'))).length, 3)
})

test('layers: a shot made again without a known picture says so instead of showing the old one', async t => {
  const { store, publish, picture, cut } = await setup(t)
  await publish('v1', { shots: cut })
  await publish('v2', { base: 'v1', shots: [cut[0], { id: 'b', src: '../shots/b.mp4', frames: 12 }], changed: [{ shots: ['b'], say: '重拍' }] })
  assert.equal(await picture('v2', 'b'), null)
  const tool = createTools({ store, getController: () => null }).find(x => x.name === 'clapperboard_film')
  assert.match((await tool.execute({ action: 'layers', id: 'demo' }, {})).text, /没记下照哪张图拍的/)
})

test('layers: what cannot be read never turns a delivery away', async t => {
  const { store, work, publish, picture } = await setup(t)
  await rm(join(work, 'BRIEF.md')); await rm(join(work, 'gen'), { recursive: true })
  assert.equal((await publish('v1', { shots: [{ id: 'a', src: '../gone.mp4', picture: '../gone.png', frames: 12 }, { id: 'b', src: 7, picture: '../BRIEF.txt', frames: 12 }] })).ok, true)
  assert.deepEqual([await picture('v1', 'a'), await picture('v1', 'b')], [null, null])
  await writeFile(join(store.filmDir('demo'), 'layers', 'v1.json'), 'broken')
  assert.equal((await publish('v2', { base: 'v1' })).ok, true)
})

test('layers: a version with acted shots and no white model at all tells the director to add them, once', async t => {
  const { store, work, publish, put } = await setup(t)
  const acted = [{ ...rows[0], motion: 'model' }, { ...rows[1], motion: 'info' }]
  await publish('v1', { rows: acted })
  const tool = createTools({ store, getController: () => null }).find(x => x.name === 'clapperboard_publish')
  const again = async () => (await tool.execute({ film: 'demo', delivery: join(work, 'out/delivery.json') }, {})).text
  assert.match(await again(), /这一版还没有白模.*：a 里有人走动/s)
  await put('out/delivery.json', { label: 'v1', clay_only: true, clay: { a: '../white.json' }, video: join(work, 'out', 'v.mp4'), produced_by: 'deliver.py' })
  const text = await again()
  assert.match(text, /^已交片/); assert.doesNotMatch(text, /还没有白模/)
  await publish('v2', { rows: rows.map(row => ({ ...row, motion: 'info' })) })
  assert.doesNotMatch(await again(), /还没有白模/)
})

test('layers: a version the board makes itself hands the layers on to the next one', async t => {
  const { store, work, put, publish, picture, cut } = await setup(t)
  await publish('v1', { shots: cut })
  await put('BRIEF.md', 'half-written')
  await put('out/delivery.json', { label: 'v2', base: 'v1', video: join(work, 'out/v.mp4'), timeline: join(work, 'out/timeline.json') })
  const made = await publishDelivery(store, 'demo', join(work, 'out/delivery.json'), null, { head: 'v1', tryCut: true })
  assert.equal(made.ok, true, made.message)
  assert.match((await readLayers(store, 'demo', 'v2')).idea, /收到一封信/)
  await publish('v3', { base: 'v2' })
  assert.deepEqual([await picture('v2', 'b'), await picture('v3', 'a'), await picture('v3', 'b')], ['desk', 'door', 'desk'])
  // A director who forgets to name the version before still goes on from the latest, as white models do.
  await publish('v4')
  assert.deepEqual([await picture('v4', 'a'), await picture('v4', 'b')], ['door', 'desk'])
})

test('layers: a trimmed take whose picture nobody named is asked about, one made from words alone is not', async t => {
  const { work, put, publish, picture, store } = await setup(t)
  await put('gen/words-1.mp4', 'x')
  await put('gen/calls.jsonl', [{ status: 'ok', params: { first_frame: 'plates/door.png' }, output: 'gen/door-1.mp4' }, { status: 'ok', params: {}, output: 'gen/words-1.mp4' }].map(x => JSON.stringify(x)).join('\n'))
  const shots = [{ id: 'a', kind: 'gen-video', src: '../shots/b.mp4', frames: 12 }, { id: 'b', kind: 'gen-video', src: '../gen/words-1.mp4', frames: 12 }]
  assert.deepEqual((await publish('v1', { shots })).unnamed, ['a'])
  const tool = createTools({ store, getController: () => null }).find(x => x.name === 'clapperboard_publish')
  assert.match((await tool.execute({ film: 'demo', delivery: join(work, 'out/delivery.json') }, {})).text, /\na 照哪张图拍的没认出来/)
  // Named, and handed over again under the same version.
  shots[0].picture = '../plates/door.png'
  const again = await publish('v1', { shots })
  assert.deepEqual([again.ok, again.mode, again.unnamed], [true, 'redeliver', undefined])
  assert.equal(await picture('v1', 'a'), 'door')
  // Known from the version before: not asked about again.
  delete shots[0].picture
  assert.equal((await publish('v2', { base: 'v1', shots })).unnamed, undefined)
})
