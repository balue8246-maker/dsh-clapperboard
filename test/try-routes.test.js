import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FFMPEG, FFPROBE } from '../host/media.js'
import { createRouteHandlers } from '../host/routes.js'
import { createStore } from '../host/store.js'
import { tryAssetPath } from '../host/try-assets.js'
import { saveTry } from '../host/try-recipes.js'

const plan = { cuts: [0, .25, .75, 1], picks: [2, 0, 1] }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

async function setup(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'cb-try-routes-'))
  const owner = await lstat(root)
  t.after(async () => {
    const now = await lstat(root)
    if (now.dev === owner.dev && now.ino === owner.ino && await realpath(root) === root) await rm(root, { recursive: true })
  })
  const store = createStore({ root, filmsRoot: join(root, 'media') })
  for (const id of ['one', 'two']) await store.createFilm({ id, title: id, state: 'active' })

  // Use the merged handlers registered with connection.fetch, including the host's
  // method dispatch, error mapping and readiness wrapper, without starting DSH.
  const routes = createRouteHandlers({ store, getController: () => null })
  function call(name, film, query = {}, init = {}) {
    const path = '/api/clapperboard.try' + (name ? '.' + name : '')
    const route = routes.find(r => r.path === path)
    const request = new Request(`http://local${path}?${new URLSearchParams({ film, ...query })}`, init)
    assert.ok(route?.methods.includes(request.method), `${request.method} ${path} must be registered`)
    return route.fetch(request)
  }
  const read = film => ok(call('', film))
  const post = (name, film, data) => call(name, film, {}, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  const upload = (film, slot, rev, body, headers) => call('asset', film, { slot, rev }, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body,
  })
  const video = (film, asset, init, query) => call('video', film, { asset, ...query }, init)
  return { store, call, read, post, upload, video }
}

async function ok(request) {
  const response = await request, body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return body
}

async function fails(request, status, error) {
  const response = await request
  assert.equal(response.status, status, error)
  assert.deepEqual(await response.json(), { error })
}

test('损坏的跨片拍法库不会锁住本片或被自动覆盖', async t => {
  const { store, read, post } = await setup(t)
  const library = join(store.root, 'try-looks.json')
  await writeFile(library, '{')
  const chosen = await ok(post('choose', 'one', { expected: '', ...plan }))
  const {edit,looks,looksUnavailable} = await read('one')
  assert.deepEqual(chosen,edit)
  assert.equal(looksUnavailable,true)
  assert.deepEqual(looks,[])
  assert.equal(await readFile(library,'utf8'),'{')
})

test('不存在或已归档的片子不能读、上传、选片、保存拍法或导出', async t => {
  const { store, call, post, upload, video } = await setup(t)
  await store.updateFilm('two', { archived: true })
  for (const film of ['missing', 'two', '../one']) {
    await fails(call('', film), 404, 'no_film')
    await fails(video(film, 'a'.repeat(64)), 404, 'no_film')
    await fails(upload(film, 0, '', 'clip'), 404, 'no_film')
    for (const name of ['choose', 'look', 'demo', 'render']) {
      await fails(post(name, film, { expected: '', title: '节奏', ...plan }), 404, 'no_film')
    }
  }
})

test('上传只收指定槽位的二进制视频，请求体不能指定素材或成片', async t => {
  const { read, post, upload } = await setup(t)
  const { edit } = await read('one')
  assert.equal(edit.rev, '')
  const clip = { id: 'a'.repeat(64), duration: 2, audio: true }
  const forged = { assets: [clip, clip, clip], output: clip, expected: '' }
  await fails(post('asset', 'one', forged), 400, 'bad_body')
  await fails(upload('one', 3, '', 'clip'), 400, 'bad_body')
  await fails(upload('one', 0, '', 'clip', { 'content-length': String(32 * 1024 * 1024 + 1) }), 400, 'try_too_large')
  await fails(upload('one', 0, '', JSON.stringify(forged)), 400, 'try_invalid')
  await fails(post('choose', 'one', plan), 400, 'bad_body')
  await fails(post('choose', 'one', { ...plan, expected: '', extra: 'x'.repeat(4096) }), 400, 'bad_body')
  await fails(post('render', 'one', forged), 400, 'bad_body')
  assert.deepEqual((await read('one')).edit, edit)
  const saved = await ok(post('choose', 'one', { ...forged, ...plan }))
  assert.ok(saved.rev)
  assert.deepEqual(saved, { ...edit, ...plan, rev: saved.rev, assets: [null, null, null], output: null })
  assert.deepEqual((await read('one')).edit, saved)
})

test('两个窗口同时提交只能成功一次，旧选择、上传和导出不能覆盖新版本', async t => {
  const { read, post, upload } = await setup(t)
  const first = await ok(post('choose', 'one', { ...plan, expected: '' }))
  const writes = await Promise.all([1, 2].map(slot => post('choose', 'one', {
    expected: first.rev, cuts: [0, 1], picks: [slot],
  })))
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409])
  await fails(writes.find(r => r.status === 409), 409, 'stale')
  const winner = await ok(writes.find(r => r.ok))
  assert.notEqual(winner.rev, first.rev)
  for (const name of ['choose', 'look', 'render', 'demo']) {
    await fails(post(name, 'one', { expected: first.rev, title: '过期', ...plan }), 409, 'stale')
  }
  await fails(upload('one', 1, first.rev, 'clip'), 409, 'stale')
  const { edit, looks } = await read('one')
  assert.deepEqual(edit, winner)
  assert.deepEqual(looks, [])
})

test('跨片套用只带剪点和选择，知道素材 ID 或文件仍在磁盘都不构成读取权限', async t => {
  const { store, read, post, video } = await setup(t)
  // Seed both films without codecs. Leave the same bytes in the destination
  // as an earlier edit might, so a missing file cannot mask an authorization bug.
  const bytes = Buffer.from('original take')
  const source = { id: sha(bytes), duration: 1, audio: false }
  const local = { id: sha('other take'), duration: 2, audio: true }
  for (const film of ['one', 'two']) await store.atomicWrite(tryAssetPath(store, film, source.id), bytes)
  const one = await saveTry(store, 'one', { ...plan, expected: '', assets: [source, null, null], output: local })
  const two = await saveTry(store, 'two', { cuts: [0, 1], picks: [1], expected: '', assets: [null, local, null], output: null })
  assert.deepEqual(Buffer.from(await (await video('one', source.id)).arrayBuffer()), bytes)
  await fails(video('two', source.id), 404, 'no_video')
  const look = await ok(post('look', 'one', { expected: one.rev, title: '快慢快', cuts: [0, 1], picks: [0], assets: one.assets }))
  assert.ok(look.id)
  assert.deepEqual(look, { id: look.id, title: '快慢快', ...plan })
  const { looks } = await read('two')
  assert.deepEqual(looks, [look])
  const { cuts, picks } = looks[0]
  const applied = await ok(post('choose', 'two', { expected: two.rev, cuts, picks, film: 'one', assets: one.assets, output: source }))
  assert.notEqual(applied.rev, two.rev)
  assert.deepEqual(applied, { ...two, ...plan, rev: applied.rev })
  assert.deepEqual((await read('two')).edit, applied)
  assert.deepEqual((await read('one')).edit, one)
  await fails(video('two', source.id, { headers: { range: 'bytes=0-2' } }, { download: 1 }), 404, 'no_video')
})

function clip(root, color) {
  const path = join(root, `${color}.mp4`)
  execFileSync(FFMPEG, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', `color=c=${color}:s=64x48:r=24:d=1`,
    '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path], { timeout: 120000 })
  return readFile(path)
}

test('合片放进片子就是新的一版，镜头按挑的段落分，期间来了新版就不放', async t => {
  if (spawnSync(FFMPEG, ['-version']).status || spawnSync(FFPROBE, ['-version']).status) return t.skip('FFmpeg not installed')
  const { store, read, post, upload } = await setup(t)
  let rev = ''
  for (const [slot, color] of ['red', 'green', 'blue'].entries()) {
    rev = (await ok(upload('one', slot, rev, await clip(store.root, color)))).rev
  }
  rev = (await ok(post('choose', 'one', { expected: rev, cuts: [0, .25, .5, 1], picks: [2, 2, 1] }))).rev
  await fails(post('publish', 'one', { expected: rev, head: null }), 400, 'bad_body') // nothing combined yet
  rev = (await ok(post('render', 'one', { expected: rev }))).rev
  await fails(post('publish', 'one', { expected: rev }), 400, 'bad_body')
  const made = await ok(post('publish', 'one', { expected: rev, head: null }))
  assert.equal(made.label, 'v01')
  const { shots, frames } = await store.readShots('one', 'v01')
  assert.equal(frames, 24)
  assert.deepEqual(shots.map(s => [s.id, s.start, s.end]), [['s1', 0, 12], ['s2', 12, 24]])
  // The same cut pressed again, from here or from a window that has not seen v01, is the version already there.
  for (const head of [null, 'v01']) assert.equal((await ok(post('publish', 'one', { expected: rev, head }))).label, 'v01')
  rev = (await ok(post('choose', 'one', { expected: rev, cuts: [0, .5, 1], picks: [0, 1] }))).rev
  const { output, ...kept } = await ok(post('render', 'one', { expected: rev }))
  await fails(post('publish', 'one', { expected: kept.rev, head: null }), 409, 'newer')
  assert.deepEqual((await read('one')).edit, { ...kept, output }, 'a newer version leaves his choices and the cut as they were')
  assert.equal((await ok(post('publish', 'one', { expected: kept.rev, head: 'v01' }))).label, 'v02')
  assert.deepEqual((await store.readVersions('one')).map(v => v.label), ['v01', 'v02'])
})

test('两段视频也能拼，空位按 A、B、C 顺着填，换一批素材不会混进旧的', async t => {
  if (spawnSync(FFMPEG, ['-version']).status || spawnSync(FFPROBE, ['-version']).status) return t.skip('FFmpeg not installed')
  const { store, read, post, upload, call } = await setup(t)
  const red = await clip(store.root, 'red'), green = await clip(store.root, 'green'), blue = await clip(store.root, 'blue')
  const first = await ok(upload('one', 2, '', red))
  assert.deepEqual(first.assets.map(a => a?.id), [sha(red), undefined, undefined])
  await fails(post('render', 'one', { expected: first.rev }), 400, 'bad_body')
  const two = await ok(upload('one', 1, first.rev, green))
  assert.deepEqual(two.picks, [0, 1, 2])
  const made = await ok(post('render', 'one', { expected: two.rev }))
  const { label } = await ok(post('publish', 'one', { expected: made.rev, head: null }))
  // The third part was C, which has no clip: it stays on A.
  assert.deepEqual((await store.readShots('one', label)).shots.map(s => [s.start, s.end, s.caption]),
    [[0, 8, '第 1 段 · A 版'], [8, 16, '第 2 段 · B 版'], [16, 24, '第 3 段 · A 版']])
  assert.match((await store.readVersions('one'))[0].say, /两段视频/)
  const third = await ok(upload('one', 2, made.rev, blue))
  assert.deepEqual([third.assets[2].id, third.picks, third.output], [sha(blue), [0, 1, 2], null])
  const cut = await ok(post('choose', 'one', { expected: third.rev, cuts: [0, 1], picks: [2] }))
  const fresh = await ok(call('asset', 'one', { slot: 0, rev: cut.rev, fresh: 1 },
    { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: green }))
  assert.deepEqual([fresh.assets.map(a => a?.id), fresh.picks], [[sha(green), undefined, undefined], [0, 1, 2]])
  assert.deepEqual((await read('one')).edit, fresh)
})

test('两部片同时拼，后一部排队等，不报错', async t => {
  if (spawnSync(FFMPEG, ['-version']).status || spawnSync(FFPROBE, ['-version']).status) return t.skip('FFmpeg not installed')
  const { store, post, upload } = await setup(t)
  const revs = {}, red = await clip(store.root, 'red'), green = await clip(store.root, 'green')
  for (const film of ['one', 'two']) {
    const a = await ok(upload(film, 0, '', red))
    revs[film] = (await ok(upload(film, 1, a.rev, green))).rev
  }
  const press = film => post('render', film, { expected: revs[film] })
  const [two, ...same] = await Promise.all([press('two'), press('one'), press('one')])
  assert.ok((await ok(two)).output)
  // Two presses on one film: either may get in line first. That one combines; the other waits, then finds it done.
  const [done, late] = same.sort((a, b) => a.status - b.status)
  assert.ok((await ok(done)).output)
  await fails(late, 409, 'stale')
})

test('排在前面的一部拼不成，后一部照样拼好，前一部挑的都还在', async t => {
  if (spawnSync(FFMPEG, ['-version']).status || spawnSync(FFPROBE, ['-version']).status) return t.skip('FFmpeg not installed')
  const { store, read, post, upload } = await setup(t)
  const revs = {}, red = await clip(store.root, 'red'), green = await clip(store.root, 'green')
  for (const film of ['one', 'two']) {
    const a = await ok(upload(film, 0, '', red))
    revs[film] = (await ok(upload(film, 1, a.rev, green))).rev
  }
  const before = (await read('one')).edit
  await writeFile(tryAssetPath(store, 'one', sha(green)), 'broken')
  const [one, two] = await Promise.all([post('render', 'one', { expected: revs.one }), post('render', 'two', { expected: revs.two })])
  assert.notEqual(one.status, 200)
  assert.ok((await ok(two)).output)
  assert.deepEqual((await read('one')).edit, before)
})

test('手机和剪辑软件存的 MOV 只要是 H.264 就能放进来', async t => {
  if (spawnSync(FFMPEG, ['-version']).status || spawnSync(FFPROBE, ['-version']).status) return t.skip('FFmpeg not installed')
  const { store, upload } = await setup(t)
  await clip(store.root, 'red')
  const mov = join(store.root, 'red.mov')
  execFileSync(FFMPEG, ['-v', 'error', '-nostdin', '-i', join(store.root, 'red.mp4'), '-c', 'copy', '-metadata', 'title=t', '-f', 'mov', mov])
  const bytes = await readFile(mov)
  assert.equal(bytes.toString('latin1', 8, 12), 'qt  ')
  assert.equal((await ok(upload('one', 0, '', bytes))).assets[0].id, sha(bytes))
})

test('FFmpeg 三版上传、选片、真导出和 Range 下载，重新选片后旧成片失效', async t => {
  for (const bin of [FFMPEG, FFPROBE]) {
    const protocols = spawnSync(bin, ['-hide_banner', '-protocols'], { timeout: 5000, encoding: 'utf8' })
    if (!/\bfd\b/.test(protocols.stdout)) return t.skip('requires FFmpeg and ffprobe with fd support')
  }
  const { store, read, upload, post, video } = await setup(t)
  let { edit } = await read('one')
  for (const [slot, color] of ['black', 'white', 'gray'].entries()) {
    const bytes = await clip(store.root, color)
    const next = await ok(upload('one', slot, edit.rev, bytes))
    assert.notEqual(next.rev, edit.rev)
    assert.deepEqual(next.assets[slot], { id: sha(bytes), duration: 1, audio: false })
    edit = next
  }
  const chosen = await ok(post('choose', 'one', { expected: edit.rev, ...plan }))
  assert.deepEqual(chosen.assets, edit.assets)
  const result = await ok(post('render', 'one', { expected: chosen.rev }))
  assert.deepEqual((await read('one')).edit, result)
  const { id } = result.output
  const download = await video('one', id, {}, { download: 1 })
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('content-type'), 'video/mp4')
  assert.equal(download.headers.get('content-disposition'), `attachment; filename="film.mp4"; filename*=UTF-8''one.mp4`)
  const bytes = Buffer.from(await download.arrayBuffer())
  assert.deepEqual(result.output, { id: sha(bytes), duration: 1, audio: false })
  // Decode the response itself. Returning any one input instead of the edit must fail.
  const luma = execFileSync(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=2:2,extractplanes=y',
    '-f', 'rawvideo', 'pipe:1'], { input: bytes, timeout: 15000 })
  assert.equal(luma.length, 24 * 4)
  for (let i = 0; i < 24; i++) {
    const expected = i < 6 ? 126 : i < 18 ? 16 : 235
    assert.ok(Math.abs(luma[i * 4] - expected) < 6, `unexpected brightness at frame ${i}: ${luma[i * 4]}`)
  }
  const range = await video('one', id, { headers: { range: 'bytes=4-19' } })
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-range'), `bytes 4-19/${bytes.length}`)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(4, 20))
  const head = await video('one', id, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal(head.headers.get('content-length'), String(bytes.length))
  assert.equal((await video('one', id, { headers: { range: `bytes=${bytes.length}-` } })).status, 416)
  await fails(video('two', id), 404, 'no_video')
  const changed = await ok(post('choose', 'one', { expected: result.rev, cuts: [0, 1], picks: [0] }))
  assert.equal(changed.output, null)
  await fails(video('one', id), 404, 'no_video')
})
