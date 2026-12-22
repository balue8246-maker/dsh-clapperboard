import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FFMPEG, FFPROBE } from '../host/media.js'
import { createStore } from '../host/store.js'
import { tryAssetPath } from '../host/try-assets.js'
import { renderTry } from '../host/try-render.js'

const film = 'try-film'
const tools = [FFMPEG, FFPROBE].every(bin => /\bfd\b/.test(spawnSync(bin, ['-hide_banner', '-protocols'], { timeout: 5000 }).stdout?.toString()))
const mediaTest = { skip: tools ? false : 'requires FFmpeg and ffprobe with fd support' }
const run = (bin, args) => execFileSync(bin, ['-v', 'error', ...args], { timeout: 20000, maxBuffer: 4 * 1024 * 1024 })
const ff = (...args) => run(FFMPEG, ['-nostdin', ...args])
const sha = data => createHash('sha256').update(data).digest('hex')

test('校验三条素材、归一化剪点与每段选择，不接收路径或滤镜表达式', async () => {
  const good = { id: 'a'.repeat(64), duration: 2, audio: true }
  const assets = [good, good, good]
  const render = patch => renderTry({}, film, { assets, cuts: [0, 0.25, 1], picks: [0, 1], ...patch })
  for (const invalid of [null, [], assets.slice(1), [...assets, good], Array(3), [null, good, good], [good, null, null], [good, undefined, good]]) {
    assert.deepEqual(await render({ assets: invalid }), { error: 'bad_assets' })
  }
  for (const patch of [{ id: '../x' }, { id: 'A'.repeat(64) }, { duration: 0 }, { duration: Infinity },
    { duration: '1;movie=/tmp/bad' }, { duration: 61 }, { audio: 1 }]) {
    assert.deepEqual(await render({ assets: [good, good, { ...good, ...patch }] }), { error: 'bad_assets' })
  }
  for (const cuts of [null, [0], [0, 0.5, 0.5, 1], [0, 0.8, 0.7, 1], [0, NaN, 1], [0, , 1], [0, '0.1', 1],
    [0.1, 1], [0, 0.8], Array.from({ length: 10 }, (_, i) => i / 9)]) {
    assert.deepEqual(await render({ cuts }), { error: 'bad_cuts' })
  }
  for (const picks of [null, [1], [0, 1, 2], [-1, 0], [0, 3], [0, 1.5], ['1', 1], [0, ,]]) {
    assert.deepEqual(await render({ picks }), { error: 'bad_picks' })
  }
  assert.deepEqual(await renderTry({}, '../film', {}), { error: 'no_film' })
})

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "cb-试片 '[],%-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore({ root })
  const dir = join(store.filmDir(film), 'tryouts', 'assets')
  mkdirSync(dir, { recursive: true })
  const path = id => tryAssetPath(store, film, id)
  function put(data, duration, audio) {
    const id = sha(data)
    writeFileSync(path(id), data)
    return { id, duration, audio }
  }
  // Each slot has a distinct brightness band. Within the band a moving eight-step
  // pattern marks normalized time, so a seek to frame zero cannot pass as a cut.
  function fixture(slot, size, duration, rate, sound) {
    const raw = join(root, `clip-${slot}.mp4`)
    const lum = `${32 + slot*64}+8*mod(floor(N*48/${duration*rate}),8)`
    ff('-f', 'lavfi', '-i', `color=s=${size}:r=${rate}:d=${duration},geq=lum='${lum}':cb=128:cr=128`,
      ...(sound ? ['-f', 'lavfi', '-i', `aevalsrc=${sound}:s=48000:d=${duration}`, '-c:a', 'aac', '-b:a', '160k'] : []),
      '-threads', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0', '-pix_fmt', 'yuv420p', raw)
    return put(readFileSync(raw), duration, !!sound)
  }
  return { store, dir, path, fixture, put }
}

function checkVideo(path, width, height, expected) {
  const { streams, frames } = JSON.parse(run(FFPROBE, ['-of', 'json', '-show_frames', '-show_entries',
    'stream=codec_name,codec_type,width,height,color_space,color_transfer,color_primaries,pix_fmt,avg_frame_rate,time_base:frame=media_type,best_effort_timestamp', path]))
  const v = streams.find(s => s.codec_type === 'video')
  assert.deepEqual([v.codec_name, v.width, v.height, v.pix_fmt, v.avg_frame_rate], ['h264', width, height, 'yuv420p', '24/1'])
  assert.deepEqual([v.color_space, v.color_transfer, v.color_primaries], ['bt709', 'bt709', 'bt709'])
  const times = frames.filter(f => f.media_type === 'video').map(f => f.best_effort_timestamp)
  assert.equal(v.time_base, '1/24000')
  assert.deepEqual(times, expected.map((_, n) => n*1000), '24 fps, no missing or extra frames')
  const luma = ff('-i', path, '-vf', 'crop=4:4,extractplanes=y', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1')
  assert.equal(luma.length, expected.length * 16)
  expected.forEach((value, n) => assert.ok(Math.abs(luma[n*16] - value) <= 3, `frame ${n}: Y=${luma[n*16]}, expected ${value}`))
  return streams.filter(s => s.codec_type === 'audio').map(s => s.codec_name)
}

function checkSound(source, out) {
  const pcm = path => ff('-i', path, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1')
  const a = pcm(source), b = pcm(out)
  assert.ok(Math.abs(b.length/2 - 96000) <= 1024, 'two seconds including possible AAC padding')
  for (let n = 0; n < 48; n++) {
    let aa = 0, bb = 0, ab = 0
    for (let j = 0; j < 2000; j++) {
      const i = (n*2000+j)*2, x = a.readInt16LE(i), y = b.readInt16LE(i)
      aa += x*x
      bb += y*y
      ab += x*y
    }
    assert.ok(ab / Math.sqrt(aa*bb) > 0.94, `continuous A sound at frame ${n}`)
  }
}

test('长短不同的三版按比例逐帧切换，A 的声音从头到尾连续，并发导出不互踩', mediaTest, async t => {
  const { store, dir, path, fixture, put } = setup(t)
  const a = fixture(0, '160x90', 2, 24, '0.2*sin(2*PI*(260*t+70*t*t))')
  const b = fixture(1, '96x96', 4, 24, '0.2*sin(2*PI*880*t)')
  const c = fixture(2, '90x160', 1, 48, '0.2*sin(2*PI*1320*t)')
  const edges = [0, 5, 6, 13, 19, 23, 34, 41, 48]
  const picks = [1, 0, 1, 2, 2, 0, 1, 2]
  const edit = { assets: [a, b, c], cuts: edges.map(n => n/48), picks }
  const [out, same, busy] = await Promise.all([
    renderTry(store, film, edit), renderTry(store, film, edit), renderTry(store, film, { ...edit, picks: picks.map(() => 0) })
  ])
  assert.deepEqual(busy, { error: 'try_busy' })
  assert.deepEqual(out, same)
  assert.equal(out.error, undefined)
  const file = path(out.id)
  assert.deepEqual(out, { id: sha(readFileSync(file)), duration: 2, audio: true })
  const expected = Array.from({ length: 48 }, (_, n) => 32 + 64*picks[edges.findIndex(e => e > n)-1] + 8*(n%8))
  assert.deepEqual(checkVideo(file, 160, 90, expected), ['aac'])
  checkSound(path(a.id), file)

  const bad = put(Buffer.from(`ffconcat version 1.0\nfile '${path(b.id)}'\n`), 4, true)
  const before = readdirSync(dir).sort()
  assert.ok((await renderTry(store, film, { ...edit, assets: [a, bad, c] })).error)
  assert.deepEqual(readdirSync(dir).sort(), before, 'no partial export after a failed decode')
  assert.equal(sha(readFileSync(file)), out.id)
})

test('无声竖版 A 决定画幅和时长，即使整段都取有声的 B 也没有音轨', mediaTest, async t => {
  const { store, path, fixture } = setup(t)
  const a = fixture(0, '810x1440', 1, 24)
  const b = fixture(1, '128x96', 2, 24, '0.2*sin(2*PI*880*t)')
  const out = await renderTry(store, film, { assets: [a, b, a], cuts: [0, 1], picks: [1] })
  assert.equal(out.error, undefined)
  assert.deepEqual(out, { id: sha(readFileSync(path(out.id))), duration: 1, audio: false })
  const expected = Array.from({ length: 24 }, (_, n) => 96 + 8*((n*2)%8))
  assert.deepEqual(checkVideo(path(out.id), 720, 1280, expected), [])
})
