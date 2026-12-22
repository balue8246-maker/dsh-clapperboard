import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { link, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createStore } from '../host/store.js'
import { tryAssetPath, tryVideoResponse } from '../host/try-assets.js'
import { withTryWrite } from '../host/try-clean.js'
import { readTry, saveTry } from '../host/try-recipes.js'

const clip = data => ({ id: createHash('sha256').update(data).digest('hex'), audio: false, duration: 1 })
const missing = path => assert.rejects(lstat(path), { code: 'ENOENT' })

async function setup(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'cb-try-clean-'))
  const owned = await lstat(root)
  t.after(async () => {
    const now = await lstat(root)
    if (now.dev === owned.dev && now.ino === owned.ino && await realpath(root) === root) await rm(root, { recursive: true })
  })
  const store = createStore({ root, filmsRoot: join(root, 'media') })
  for (const id of ['one', 'two']) await store.createFilm({ id, title: id, state: 'active' })
  const path = (a, film = 'one') => tryAssetPath(store, film, a.id)
  async function put(data, film) {
    const a = clip(data), dest = path(a, film)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, data)
    return a
  }
  async function commit(assets, output = null) {
    const edit = await readTry(store, 'one')
    const result = await saveTry(store, 'one', { ...edit, expected: edit.rev, assets, output })
    assert.ok(result.rev)
    return result
  }
  return { store, put, path, commit }
}

test('replace inputs and output, retaining shared slots, other films and an open range response', async t => {
  const { store, put, path, commit } = await setup(t)
  const bytes = Buffer.alloc(256 * 1024, 42)
  const a = await put('shared'), b = await put('replace'), out = await put(bytes)
  await put('replace', 'two')
  await commit([a, a, b], out)
  const response = await tryVideoResponse(store, 'one', out.id,
    new Request('http://local/video', { headers: { range: 'bytes=10-' } }))
  assert.equal(response.status, 206)
  const result = await withTryWrite(store, 'one', async () => {
    const next = await put('new')
    return commit([next, a, next])
  })
  assert.deepEqual(result, await readTry(store, 'one'))
  await missing(path(b))
  await missing(path(out))
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(10))
  assert.equal(await readFile(path(b, 'two'), 'utf8'), 'replace')
  assert.equal(await readFile(path(a), 'utf8'), 'shared')
  assert.equal(await readFile(path(result.assets[0]), 'utf8'), 'new')
})

test('failed initial write and thrown error remove only newly published files and keep unknown old data', async t => {
  const { store, put, path } = await setup(t)
  const stale = { error: 'stale' }
  assert.equal(await withTryWrite(store, 'one', async () => { await put('lost'); return stale }), stale)
  await missing(path(clip('lost')))
  const old = await put('orphan')
  const source = join(store.root, 'source.mp4')
  await writeFile(source, 'original')
  const linked = path(clip('link')), hard = path(clip('hard')), tmp = join(dirname(path(old)), '.render.tmp')
  const error = Error('stopped')
  await assert.rejects(withTryWrite(store, 'one', async () => {
    await put('new-orphan')
    await symlink(source, linked)
    await link(source, hard)
    await writeFile(tmp, 'pending')
    throw error
  }), e => e === error)
  await missing(path(clip('new-orphan')))
  assert.equal(await readFile(path(old), 'utf8'), 'orphan')
  assert.ok((await lstat(linked)).isSymbolicLink())
  assert.equal(await readFile(hard, 'utf8'), 'original')
  assert.equal(await readFile(source, 'utf8'), 'original')
  assert.equal(await readFile(tmp, 'utf8'), 'pending')
})

test('a failed response after commit keeps the disk winner, while a damaged recipe disables collection', async t => {
  const { store, put, path, commit } = await setup(t)
  const winner = await put('winner')
  await assert.rejects(withTryWrite(store, 'one', async () => {
    const out = await put('published')
    await commit([winner, winner, winner], out)
    throw Error('response lost')
  }), /response lost/)
  assert.equal(await readFile(path(clip('published')), 'utf8'), 'published')
  await withTryWrite(store, 'one', async () => {
    await put('unconfirmed')
    await writeFile(join(store.filmDir('one'), 'try.json'), '{')
  })
  assert.equal(await readFile(path(winner), 'utf8'), 'winner')
  assert.equal(await readFile(path(clip('unconfirmed')), 'utf8'), 'unconfirmed')
})

test('a stale render only loses its uncommitted output, including when an old orphan has the same hash', async t => {
  const { store, put, path, commit } = await setup(t)
  const a = await put('input'), existing = await put('old-orphan')
  const original = await commit([a, a, a])
  const winner = await commit(original.assets, await put('winner'))
  for (const data of ['new-orphan', 'old-orphan']) {
    const result = await withTryWrite(store, 'one', async () => {
      const output = await put(data)
      return saveTry(store, 'one', { ...original, expected: original.rev, output })
    })
    assert.equal(result.error, 'stale')
  }
  await missing(path(clip('new-orphan')))
  assert.equal(await readFile(path(existing), 'utf8'), 'old-orphan')
  assert.equal(await readFile(path(winner.output), 'utf8'), 'winner')
  assert.deepEqual(await readTry(store, 'one'), winner)
})

test('same film waits for cleanup after failure, a second film can write immediately', { timeout: 5000 }, async t => {
  const { store, put, path, commit } = await setup(t)
  let start, finish
  const started = new Promise(r => { start = r }), gate = new Promise(r => { finish = r })
  const first = withTryWrite(store, 'one', async () => {
    await put('pending')
    start()
    await gate
    throw Error('cancelled')
  })
  await started
  let ran = false
  const second = withTryWrite(store, 'one', async () => {
    ran = true
    await missing(path(clip('pending')))
    return commit([await put('pending'), null, null])
  })
  try {
    await withTryWrite(store, 'two', async () => assert.equal(ran, false))
  } finally { finish() }
  await assert.rejects(first, /cancelled/)
  await second
  assert.equal(await readFile(path(clip('pending')), 'utf8'), 'pending')
})
