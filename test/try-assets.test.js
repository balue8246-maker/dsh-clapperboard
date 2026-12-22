import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, lstat, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { HANG } from '../host/try-run.js'
import { saveTryAsset, tryAssetPath, tryVideoResponse } from '../host/try-assets.js'

async function workspace(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'cb-test-try-')), owner = await lstat(root)
  t.after(async () => {
    const now = await lstat(root)
    if (now.dev === owner.dev && now.ino === owner.ino && await realpath(root) === root) await rm(root, { recursive: true })
  })
  return { root, filmDir: film => join(root, 'films', film) }
}

// One 16×16 H.264 I_PCM sample, no ffmpeg rendering or external test data.
const hex = s => Buffer.from(s, 'hex')
function words(...values) {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((n, i) => out.writeUInt32BE(n, i * 4))
  return out
}
function box(type, ...parts) {
  const data = Buffer.concat(parts)
  return Buffer.concat([words(data.length + 8), Buffer.from(type), data])
}
function sample(ms = 1000, ref = box('url ', words(1))) {
  const ftyp = box('ftyp', Buffer.from('isom'), words(0), Buffer.from('isomavc1'))
  const frame = Buffer.concat([hex('65b84a0d00'), Buffer.alloc(384, 128), hex('80')])
  const mdat = box('mdat', words(frame.length), frame)
  const avcc = box('avcC', hex('0142c00affe100066742c00ada7901000468ce3c80'))
  const avc1 = box('avc1', words(0, 1, 0, 0, 0, 0, 0x00100010, 0x00480000, 0x00480000, 0),
    hex('0001'), Buffer.alloc(32), hex('0018ffff'), avcc)
  const stbl = box('stbl', box('stsd', words(0, 1), avc1), box('stts', words(0, 1, 1, ms)),
    box('stsc', words(0, 1, 1, 1, 1)), box('stsz', words(0, 0, 1, frame.length + 4)), box('stco', words(0, 1, ftyp.length + 8)))
  const minf = box('minf', box('dinf', box('dref', words(0, 1), ref)), stbl)
  const mdia = box('mdia', box('mdhd', words(0, 0, 0, 1000, ms, 0)),
    box('hdlr', words(0, 0), Buffer.from('vide'), Buffer.alloc(13)), minf)
  return Buffer.concat([ftyp, mdat, box('moov', box('trak', mdia))])
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const request = (range, method = 'GET', query = '') => new Request('http://local/video' + query,
  { method, headers: range ? { range } : {} })

test('real seekable ffprobe validates the frame and inclusive duration bounds before publication', async t => {
  const store = await workspace(t)
  for (const ms of [999, 1000, 60000, 60001]) {
    const bytes = sample(ms), id = sha(bytes)
    const result = await saveTryAsset(store, 'film', bytes)
    if (ms === 999 || ms === 60001) assert.deepEqual(result, { error: 'try_duration' })
    else {
      assert.deepEqual(result, { id, duration: ms / 1000, audio: false })
      const path = tryAssetPath(store, 'film', id)
      assert.deepEqual(await readFile(path), bytes)
      assert.equal((await lstat(path)).mode & 0o077, 0)
    }
  }
  assert.deepEqual((await readdir(join(store.filmDir('film'), 'tryouts', 'assets'))).sort(),
    [1000, 60000].map(ms => `${sha(sample(ms))}.mp4`).sort())
})

test('playlists, external references, unsupported brands and oversized input never reach a decoder', async t => {
  const store = await workspace(t)
  const spawn = t.mock.method(childProcess, 'spawn', () => { throw Error('unexpected probe') })
  const mov = sample()
  mov.write('mjp2', 8)
  for (const input of [null, '', Buffer.from('#EXTM3U\n#EXTINF:2,\nhttps://example.invalid/file.mp4'),
    Buffer.from("ffconcat version 1.0\nfile '/tmp/untrusted.mp4'"), Buffer.from('not a media file'), mov,
    sample(1000, box('url ', words(0), Buffer.from('file:///tmp/untrusted.mp4\0'))),
    sample(1000, box('url ', words(1), Buffer.from('https://example.invalid/'))),
    sample(1000, box('alis', words(1))), sample().subarray(0, -1),
    Buffer.concat([sample(), box('udta', box('meta', words(0), box('dinf', box('dref', words(0, 1), box('urn ', words(0))))))]),
    Buffer.concat([sample(), box('rmra', box('rdrf', Buffer.from('https://example.invalid/')))])]) {
    assert.deepEqual(await saveTryAsset(store, 'film', input), { error: 'try_invalid' })
  }
  assert.deepEqual(await saveTryAsset(store, 'film', Buffer.alloc(32 * 1024 * 1024 + 1)), { error: 'try_too_large' })
  assert.equal(spawn.mock.callCount(), 0)
  assert.deepEqual(await readdir(store.root), [])
})

test('probe isolation and bounded failures do not disclose the tool output or leave temporary files', async t => {
  const store = await workspace(t), input = sample()
  const video = { codec_type: 'video', codec_name: 'h264', duration: '1.25', width: 16, height: 16, nb_read_frames: '1' }
  const audio = { codec_type: 'audio' }
  let streams, stderr, killed
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(),
      kill(signal) { killed = signal } })
    queueMicrotask(() => {
      if (stderr) child.stderr.emit('data', Buffer.from(stderr))
      child.stdout.emit('data', Buffer.from(JSON.stringify({ streams })))
      child.emit('close', 0)
    })
    return child
  })
  for (streams of [[audio], [{ ...video, disposition: { attached_pic: 1 } }], [{ ...video, nb_read_frames: '0' }],
    [{ ...video, width: 8193 }], [{ ...video, width: 4000, height: 3000 }]]) {
    assert.deepEqual(await saveTryAsset(store, 'film', input), { error: 'try_invalid' })
  }
  streams = [{ ...video, codec_name: 'hevc' }]
  assert.deepEqual(await saveTryAsset(store, 'film', input), { error: 'try_codec' })
  streams = [video, audio]
  stderr = `secret path ${store.root}`.repeat(2000)
  assert.deepEqual(await saveTryAsset(store, 'film', input), { error: 'try_invalid' })
  assert.equal(killed, 'SIGKILL')
  assert.deepEqual(await readdir(dirname(tryAssetPath(store, 'film', sha(input)))), [])
  stderr = ''
  assert.deepEqual(await saveTryAsset(store, 'film', new Uint8Array(input)), { id: sha(input), duration: 1.25, audio: true })
  const [, args, options] = spawn.mock.calls[0].arguments
  for (const [flag, value] of [['-protocol_whitelist', 'fd'], ['-f', 'mov'], ['-enable_drefs', '0'],
    ['-use_absolute_path', '0'], ['-i', 'fd:']]) assert.equal(args[args.indexOf(flag) + 1], value)
  assert.ok(Number.isInteger(options.stdio[0]))
  assert.deepEqual(Object.keys(options.env).sort(), ['HOME', 'PATH', 'TMPDIR'])
})

test('an ffprobe that hangs is killed in the end, is not blamed on the file, and publishes nothing', async t => {
  const store = await workspace(t), input = sample()
  let deadline, signal
  const schedule = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { deadline = ms; return schedule(fn, 0) })
  t.mock.method(childProcess, 'spawn', () => Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(),
    kill(value) { signal = value; this.emit('close', null) }
  }))
  assert.deepEqual(await saveTryAsset(store, 'film', input), { error: 'try_timeout' })
  assert.equal(deadline, HANG)
  assert.equal(signal, 'SIGKILL')
  assert.deepEqual(await readdir(dirname(tryAssetPath(store, 'film', sha(input)))), [])
})

test('only valid IDs and regular local paths can be used, including for a new output', async t => {
  const store = await workspace(t), id = sha(sample())
  for (const bad of ['../film', '', '.', null, 'film/a', 'film\\a']) assert.throws(() => tryAssetPath(store, bad, id))
  for (const bad of [id.slice(1), id.toUpperCase(), [id], `${id}.mp4`, '../file', `${id}\r\nFoo:1`]) {
    assert.throws(() => tryAssetPath(store, 'film', bad))
    assert.equal((await tryVideoResponse(store, 'film', bad, request())).status, 404)
  }
  const path = tryAssetPath(store, 'film', id)
  assert.equal(path, join(store.filmDir('film'), 'tryouts', 'assets', `${id}.mp4`))
  assert.equal((await tryVideoResponse(store, 'film', id, request())).status, 404)
  await mkdir(dirname(path), { recursive: true })
  const secret = join(store.root, 'secret')
  await writeFile(secret, 'private')
  await symlink(secret, path)
  await symlink(store.filmDir('film'), store.filmDir('linked'))
  await mkdir(store.filmDir('other'))
  await symlink(dirname(dirname(path)), join(store.filmDir('other'), 'tryouts'))
  for (const film of ['film', 'linked', 'other']) {
    assert.throws(() => tryAssetPath(store, film, id))
    assert.equal((await tryVideoResponse(store, film, id, request())).status, 404)
    assert.ok((await saveTryAsset(store, film, sample())).error)
  }
  assert.equal(await readFile(secret, 'utf8'), 'private')
})

test('rendered outputs support playback, suffix ranges, HEAD, safe download and 416', async t => {
  const store = await workspace(t), bytes = Buffer.from('0123456789'), id = sha(bytes)
  const path = tryAssetPath(store, 'film', id)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
  const get = (...args) => tryVideoResponse(store, 'film', id, request(...args))
  const full = await get()
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('accept-ranges'), 'bytes')
  assert.equal(full.headers.get('content-type'), 'video/mp4')
  assert.equal(full.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(full.headers.get('content-disposition'), null)
  assert.equal(await full.text(), '0123456789')
  for (const [range, start, end] of [['2-4', 2, 4], ['8-', 8, 9], ['-3', 7, 9], ['9-99', 9, 9]]) {
    const result = await get(`bytes=${range}`)
    assert.equal(result.status, 206)
    assert.equal(result.headers.get('content-range'), `bytes ${start}-${end}/10`)
    assert.equal(await result.text(), bytes.toString('ascii', start, end + 1))
  }
  const head = await get('bytes=1-2', 'HEAD', '?download=1&name=bad%0D%0AX-Test:1')
  assert.equal(head.body, null)
  assert.equal(head.headers.get('content-length'), '2')
  // Named after the film, whatever is in its title; nothing in the request or the title can add a header.
  assert.equal(head.headers.get('content-disposition'), `attachment; filename="film.mp4"; filename*=UTF-8''film.mp4`)
  const named = { ...store, getFilm: async () => ({ title: "山里的来信 (1)/a'\r\nX-Test: 1" }) }
  const name = (await tryVideoResponse(named, 'film', id, request('bytes=1-2', 'HEAD', '?download=1'))).headers.get('content-disposition')
  assert.equal(name, `attachment; filename="film.mp4"; filename*=UTF-8''${encodeURIComponent('山里的来信 (1) a')}%27%20X-Test%201.mp4`
    .replace('(1)', '%281%29'))
  for (const range of ['bytes=10-', 'bytes=9-4', 'bytes=-0', 'bytes=-', 'bytes=0-2,4-6']) {
    const bad = await get(range)
    assert.equal(bad.status, 416)
    assert.equal(bad.headers.get('content-range'), 'bytes */10')
  }
  assert.equal((await get(null, 'POST')).status, 405)
  assert.equal((await tryVideoResponse(store, 'other', id, request())).status, 404)
})
