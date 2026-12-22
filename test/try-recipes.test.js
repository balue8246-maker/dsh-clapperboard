import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createStore, isId } from '../host/store.js'
import { listTryLooks, readTry, saveTry, saveTryLook } from '../host/try-recipes.js'

const empty = () => ({ rev: '', assets: [null, null, null], cuts: [0, 1/3, 2/3, 1], picks: [0, 1, 2], output: null })
const clip = { id: 'a'.repeat(64), duration: 3.125, audio: true }
const plan = n => ({ cuts: Array.from({ length: n + 1 }, (_, i) => i / n), picks: Array(n).fill(2) })

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'cb-try-recipes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createStore({ root, filmsRoot: join(root, 'media') })
  for (const id of ['one', 'two']) await store.createFilm({ id, title: id, state: 'active' })
  return store
}

test('empty films are independent; a full save persists only public fields and can clear output', async t => {
  const store = await setup(t)
  const first = await readTry(store, 'one')
  assert.deepEqual(first, empty())
  first.picks[0] = 2
  assert.deepEqual(await readTry(store, 'two'), empty())
  const output = { id: 'b'.repeat(64), duration: 60, audio: false }
  const saved = await saveTry(store, 'one', {
    ...first, rev: 'client', expected: '', path: 'private',
    assets: [{ ...clip, path: 'private' }, null, { ...clip, duration: 1 }], output: { ...output, name: 'private' },
  })
  assert.ok(isId(saved.rev) && saved.rev !== 'client')
  assert.deepEqual(saved, { ...first, rev: saved.rev, assets: [clip, null, { ...clip, duration: 1 }], output })
  const reopened = createStore({ root: store.root, filmsRoot: store.filmsRoot })
  assert.deepEqual(await readTry(reopened, 'one'), saved)
  assert.deepEqual(await readTry(reopened, 'two'), empty())
  const cleared = await saveTry(reopened, 'one', { ...empty(), expected: saved.rev })
  assert.notEqual(cleared.rev, saved.rev)
  assert.deepEqual(await readTry(store, 'one'), { ...empty(), rev: cleared.rev })
})

test('initial and later saves compare the revision under the film lock', async t => {
  const store = await setup(t)
  let expected = ''
  for (let i = 0; i < 2; i++) {
    const writes = await Promise.all([1, 8].map(n => saveTry(store, 'one', { ...empty(), ...plan(n), expected })))
    assert.equal(writes.filter(r => r.error === 'stale').length, 1)
    const winner = writes.find(r => r.rev)
    assert.notEqual(winner.rev, expected)
    assert.deepEqual(await readTry(store, 'one'), winner)
    expected = winner.rev
  }
  assert.equal((await saveTry(store, 'two', { ...empty(), expected })).error, 'stale')
  assert.deepEqual(await readTry(store, 'two'), empty())
})

test('invalid, missing and newly archived films cannot be written; expected is mandatory', async t => {
  const store = await setup(t)
  const body = { ...empty(), expected: '' }
  for (const id of [null, ['one'], '../one', 'missing']) {
    assert.equal((await saveTry(store, id, body)).error, 'no_film')
  }
  const archive = store.updateFilm('one', { archived: true })
  const write = saveTry(store, 'one', body)
  await archive
  assert.equal((await write).error, 'no_film')
  assert.deepEqual(await readTry(store, 'one'), empty())
  for (const bad of [null, empty(), { ...body, expected: null }, { ...body, expected: 0 }, { ...body, expected: [''] }]) {
    assert.equal((await saveTry(store, 'two', bad)).error, 'bad_body')
  }
})

test('both outputs and three input slots require null or valid SHA-256, duration and audio', async t => {
  const store = await setup(t)
  const body = { ...empty(), expected: '' }
  for (const assets of [null, [], Array(3), [null, null], [null, null, null, null]]) {
    assert.equal((await saveTry(store, 'one', { ...body, assets })).error, 'bad_body')
  }
  for (const bad of [undefined, {}, false, ...[
    { id: 'a'.repeat(63) }, { id: 'a'.repeat(65) }, { id: 'g'.repeat(64) }, { id: [clip.id] },
    { duration: '5' }, { duration: NaN }, { duration: Infinity }, { duration: .999 }, { duration: 60.001 },
    { audio: 0 }, { audio: 'true' }, { audio: undefined },
  ].map(patch => ({ ...clip, ...patch }))]) {
    assert.equal((await saveTry(store, 'one', { ...body, assets: [null, null, bad] })).error, 'bad_body')
    assert.equal((await saveTry(store, 'one', { ...body, output: bad })).error, 'bad_body')
  }
  assert.deepEqual(await readTry(store, 'one'), empty())
})

test('both kinds of plan require 1–8 ordered relative spans and matching slot indices', async t => {
  const store = await setup(t)
  const body = { ...empty(), expected: '', title: '节奏' }
  for (const patch of [
    { cuts: [0], picks: [] }, plan(9), { cuts: [0, 1] }, { cuts: null }, { picks: null },
    { cuts: [.01, .2, .3, 1] }, { cuts: [0, .2, .3, .99] }, { cuts: [0, .3, .3, 1] },
    { cuts: [0, .7, .3, 1] }, { cuts: [0, .7, 1.1, 1] }, { cuts: [0, '0.2', .3, 1] },
    { cuts: [0, NaN, .3, 1] }, { cuts: [0, , .3, 1] }, { picks: [0, , 2] },
    ...[-1, 3, 1.5, '1', null].map(bad => ({ picks: [0, bad, 2] })),
  ]) {
    assert.equal((await saveTry(store, 'one', { ...body, ...patch })).error, 'bad_body')
    assert.equal((await saveTryLook(store, { ...body, ...patch })).error, 'bad_body')
  }
  assert.deepEqual(await listTryLooks(store), [])
  for (const n of [1, 8]) assert.ok((await saveTryLook(store, { ...body, ...plan(n) })).id)
})

test('a named look carries only the cuts and slots into a fresh film, even on disk', async t => {
  const store = await setup(t)
  for (const title of [null, 1, [], ' ', 'a\nb', 'a\0b', '纸'.repeat(41)]) {
    assert.equal((await saveTryLook(store, { ...plan(1), title })).error, 'bad_body')
  }
  const source = await saveTry(store, 'one', { ...empty(), ...plan(8), expected: '', assets: [clip, null, clip], output: clip })
  const title = '纸'.repeat(40)
  const saved = await saveTryLook(store, { ...source, id: 'client', film: 'one', title: ` ${title} ` })
  assert.ok(isId(saved.id) && saved.id !== 'client')
  assert.deepEqual(saved, { id: saved.id, title, ...plan(8) })
  assert.deepEqual(JSON.parse(await readFile(join(store.root, 'try-looks.json'), 'utf8')), { looks: [saved] })
  const [look] = await listTryLooks(createStore({ root: store.root }))
  const applied = await saveTry(store, 'two', { ...empty(), ...look, expected: '' })
  assert.deepEqual(applied, { ...empty(), ...plan(8), rev: applied.rev })
  assert.deepEqual(await readTry(store, 'one'), source)
})

test('concurrent look saves keep all 24 accepted records newest first without silently replacing any', async t => {
  const store = await setup(t)
  const writes = await Promise.all(Array.from({ length: 25 }, (_, i) => saveTryLook(store, { title: `拍法 ${i}`, ...plan(1) })))
  assert.equal(writes[24].error, 'looks_full')
  const saved = await listTryLooks(store)
  assert.equal(new Set(saved.map(row => row.id)).size, 24)
  assert.deepEqual(saved, writes.slice(0, 24).reverse())
})

test('damaged files never become empty records that a new tab can overwrite', async t => {
  const store = await setup(t)
  const path = join(store.filmDir('one'), 'try.json')
  const looks = join(store.root, 'try-looks.json')
  await store.atomicWrite(path, '{}')
  await store.atomicWrite(looks, '{')
  await assert.rejects(saveTry(store, 'one', { ...empty(), expected: '' }))
  await assert.rejects(saveTryLook(store, { title: '拍法', ...plan(1) }))
  assert.equal(await readFile(path, 'utf8'), '{}')
  assert.equal(await readFile(looks, 'utf8'), '{')
})
