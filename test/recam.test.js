import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { createPythonRunner } from '../host/python.js'
import { cameraComment, CAMERA_RANGE } from '../host/recam.js'
import { tempDir, minimalFilm, minimalVersion, minimalShots, makeVideo } from './helpers.js'

const argValue = (args, name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

const DEPTH_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

function call(handlers, path, { method = 'GET', body, query, headers } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: { ...(headers || {}) } }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method === 'HEAD' ? 'HEAD' : method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

function fakeRunner({ hole = 0.25, depth } = {}) {
  const calls = []
  return {
    calls,
    async run(job) {
      calls.push(job)
      if (job.script === 'depth.py') {
        if (depth) return depth(job)
        const out = argValue(job.args, '--out')
        await writeFile(out, DEPTH_BYTES)
        return { ok: true }
      }
      if (job.script === 'recam.py') {
        const outDir = argValue(job.args, '--out-dir')
        const camera = JSON.parse(argValue(job.args, '--camera'))
        await mkdir(outDir, { recursive: true })
        await writeFile(join(outDir, 'reproj.png'), Buffer.from('reproj-png'))
        await writeFile(join(outDir, 'white.png'), Buffer.from('white-png'))
        await writeFile(join(outDir, 'mask.png'), Buffer.from('mask-png'))
        await writeFile(join(outDir, 'prompt.txt'), '请补全图1。\n')
        await writeFile(join(outDir, 'report.json'), JSON.stringify({ hole_fraction: hole, camera }) + '\n')
        return { ok: true }
      }
      throw new Error(`unexpected script ${job.script}`)
    },
  }
}

function fakeController() {
  return {
    prompts: [],
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演会话' } } }],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    // A readable, empty session: drafts are known to be unsent, so a new angle may replace them.
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(request) {
      this.prompts.push(request.content.map((block) => block.text).join(''))
      return { accepted: true }
    },
  }
}

function makeExecutable(path, content) {
  return writeFile(path, content, { mode: 0o755 })
}

async function setupFilm(t, { runner, controller, weightsDir } = {}) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo', {
    title: 'Demo', session: { id: 's1', title: '导演会话' },
  }))
  await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  await store.writeShots('demo', 'v01', minimalShots())
  const handlers = createRouteHandlers({
    store,
    getController: () => controller || null,
    runner: runner || fakeRunner(),
    ...(weightsDir ? { weightsDir } : {}),
  })
  return { dir, store, handlers }
}

async function seedDepth(store, film, version, frame) {
  const dir = join(store.filmDir(film), 'depth')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${version}-${frame}.png`), DEPTH_BYTES)
  await writeFile(join(dir, `${version}-${frame}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
}

const pollDepth = async (handlers, query, wanted, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await call(handlers, '/api/clapperboard.depth', { query })
    if (last.status === wanted || (wanted === 'failed' && last.status === 200)) {
      const body = await last.clone().json().catch(() => null)
      if (wanted === 'failed' && body && body.state === 'failed') return last
      if (wanted !== 'failed') return last
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 15))
  }
  return last
}

test('depth: preparing (first:true) → 200 16-bit PNG → cached hit does not rerun; depth.meta carries params + one drag range', async (t) => {
  let resolveDepth
  let depthJob
  const runner = fakeRunner({
    depth: (job) => {
      depthJob = job
      return new Promise((resolvePromise) => {
        resolveDepth = async () => {
          await writeFile(argValue(job.args, '--out'), DEPTH_BYTES)
          resolvePromise({ ok: true })
        }
      })
    },
  })
  const emptyWeights = await tempDir(t, 'cb-weights-')
  const { store, handlers, dir } = await setupFilm(t, { runner, weightsDir: emptyWeights })
  const video = store.mediaPath('demo', 'v01')
  makeVideo(video, { frames: 24 })

  const query = { film: 'demo', version: 'v01', frame: '4' }
  const first = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(first.status, 202)
  // The one wait nobody explained (20–35 s on a clean machine): the 202 carries a plain sentence for the page to show.
  assert.deepEqual(await first.json(), { state: 'preparing', first: true, say: '第一次换角度，要先下载一个工具（约 100 兆），只下这一次' })
  // depth.py is told the film's own folder, so it can say the same on the board (.cb-progress.json).
  for (let i = 0; i < 50 && !depthJob; i++) await new Promise((r) => setTimeout(r, 20))
  assert.equal(depthJob.args.includes('--progress-dir'), false, 'this film has no folder: no line is asked for')

  // Still preparing while the script is pending.
  const second = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(second.status, 202)
  assert.equal((await second.json()).state, 'preparing')

  const deadline = Date.now() + 3000
  while (!depthJob && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
  assert.ok(depthJob, 'background depth.py task started')
  assert.equal(depthJob.script, 'depth.py')
  assert.equal(depthJob.film, 'demo')
  assert.ok(existsSync(argValue(depthJob.args, '--image')), 'source frame was extracted')
  assert.equal(argValue(depthJob.args, '--out'), join(store.filmDir('demo'), 'depth', 'v01-4.png'))
  await resolveDepth()
  const ready = await pollDepth(handlers, query, 200)
  assert.equal(ready.status, 200)
  assert.equal(ready.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await ready.arrayBuffer()), DEPTH_BYTES)
  const callsAfterReady = runner.calls.length
  const cached = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(cached.status, 200)
  assert.deepEqual(Buffer.from(await cached.arrayBuffer()), DEPTH_BYTES)
  assert.equal(runner.calls.length, callsAfterReady, 'cache hit must not run depth.py again')
  assert.ok(existsSync(join(store.filmDir('demo'), 'depth', 'v01-4.png')))

  const metaRes = await call(handlers, '/api/clapperboard.depth.meta', { query })
  assert.equal(metaRes.status, 200)
  const meta = await metaRes.json()
  assert.equal(meta.depth_convention.bit_depth, 16)
  assert.equal(meta.depth_convention.near_bright, true)
  assert.equal(meta.hfov_deg, 55)
  assert.equal(meta.z0, 10)
  assert.equal(meta.eps_d, 0.05)
  assert.deepEqual(meta.range.right, { min: -15, max: 15 })
  assert.deepEqual(meta.range.up, { min: -5, max: 15 })
  assert.deepEqual(meta.range.back, { min: 0.8, max: 1.1 })
  assert.deepEqual(meta.dragRange, meta.range)
  assert.equal(meta.film, 'demo')
  assert.equal(meta.frame, 4)
  // Not used as a path check, just keep dir referenced.
  assert.ok(dir)
})

test('depth: failed state is reported with a plain-language reason and populated weights make first=false', async (t) => {
  let attempts = 0
  const runner = {
    calls: [],
    async run(job) {
      this.calls.push(job)
      attempts++
      return { ok: false, error: 'script_timeout', message: '跑 depth.py 太久了（超过 10 秒），已经停掉；可以再试一次。' }
    },
  }
  const weights = await tempDir(t, 'cb-weights-')
  await writeFile(join(weights, 'model.onnx'), Buffer.alloc(127382))
  await writeFile(join(weights, 'model.onnx_data'), Buffer.alloc(98798080))
  const { store, handlers } = await setupFilm(t, { runner, weightsDir: weights })
  makeVideo(store.mediaPath('demo', 'v01'), { frames: 24 })

  const query = { film: 'demo', version: 'v01', frame: '5' }
  const first = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(first.status, 202)
  assert.equal((await first.json()).first, false)

  const deadline = Date.now() + 3000
  let body
  while (Date.now() < deadline) {
    const res = await call(handlers, '/api/clapperboard.depth', { query })
    body = await res.json()
    if (body.state === 'failed') break
    await new Promise((r) => setTimeout(r, 15))
  }
  assert.equal(body.state, 'failed')
  assert.equal(body.code, 'script_timeout')
  assert.ok(body.reason.includes('太久了'))
  assert.equal(attempts, 1)
  // Failure stays sticky and does not rerun on poll.
  const after = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal((await after.json()).state, 'failed')
  assert.equal(attempts, 1)

  // Cached depth PNG is served directly (no runner).
  await seedDepth(store, 'demo', 'v01', 6)
  const callsBefore = runner.calls.length
  const hit = await call(handlers, '/api/clapperboard.depth', { query: { film: 'demo', version: 'v01', frame: '6' } })
  assert.equal(hit.status, 200)
  assert.equal(runner.calls.length, callsBefore)
})

test('depth: retry=1 clears a failed frame and starts a new task; preparing/cached ignore retry', async (t) => {
  let attempts = 0
  let releaseSecond
  const runner = fakeRunner({
    depth: (job) => {
      attempts++
      if (attempts === 1) {
        return Promise.resolve({ ok: false, error: 'script_failed', message: '网络断了，可以再试一次。' })
      }
      return new Promise((resolvePromise) => {
        releaseSecond = async () => {
          await writeFile(argValue(job.args, '--out'), DEPTH_BYTES)
          resolvePromise({ ok: true })
        }
      })
    },
  })
  const weights = await tempDir(t, 'cb-weights-')
  await writeFile(join(weights, 'model.onnx'), Buffer.alloc(127382))
  await writeFile(join(weights, 'model.onnx_data'), Buffer.alloc(98798080))
  const { store, handlers } = await setupFilm(t, { runner, weightsDir: weights })
  makeVideo(store.mediaPath('demo', 'v01'), { frames: 24 })
  const query = { film: 'demo', version: 'v01', frame: '5' }

  const first = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(first.status, 202)
  assert.deepEqual(await first.json(), { state: 'preparing', first: false })
  const failed = await pollDepth(handlers, query, 'failed')
  assert.equal((await failed.json()).state, 'failed')
  assert.equal(attempts, 1)

  // Without retry the failure stays sticky and no new task starts.
  const sticky = await call(handlers, '/api/clapperboard.depth', { query })
  assert.equal(sticky.status, 200)
  assert.equal((await sticky.json()).state, 'failed')
  assert.equal(attempts, 1)

  // retry=1 clears the failed state and starts a fresh depth.py run.
  const retried = await call(handlers, '/api/clapperboard.depth', { query: { ...query, retry: '1' } })
  assert.equal(retried.status, 202)
  assert.deepEqual(await retried.json(), { state: 'preparing', first: false })
  const deadline = Date.now() + 3000
  while (!releaseSecond && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
  assert.ok(releaseSecond, 'second depth.py task started')
  assert.equal(attempts, 2)

  // While preparing, retry does not start another task.
  const whilePreparing = await call(handlers, '/api/clapperboard.depth', { query: { ...query, retry: '1' } })
  assert.equal(whilePreparing.status, 202)
  assert.deepEqual(await whilePreparing.json(), { state: 'preparing', first: false })
  assert.equal(attempts, 2)

  await releaseSecond()
  const ready = await pollDepth(handlers, query, 200)
  assert.equal(ready.status, 200)
  assert.deepEqual(Buffer.from(await ready.arrayBuffer()), DEPTH_BYTES)

  // Cached depth ignores retry and does not rerun.
  const cached = await call(handlers, '/api/clapperboard.depth', { query: { ...query, retry: '1' } })
  assert.equal(cached.status, 200)
  assert.deepEqual(Buffer.from(await cached.arrayBuffer()), DEPTH_BYTES)
  assert.equal(attempts, 2)
})

test('recam: clamps camera, writes artifacts, makes camera draft note and serves recam.media/image', async (t) => {
  const runner = fakeRunner({ hole: 0.375 })
  const { store, handlers, dir } = await setupFilm(t, { runner })
  await seedDepth(store, 'demo', 'v01', 10)

  const res = await call(handlers, '/api/clapperboard.recam', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera: { right: 30, up: -20, back: 2 } },
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.clamped, true)
  assert.equal(body.recam.hole, 0.375)
  assert.equal(typeof body.recam.id, 'string')
  assert.equal(body.note.kind, 'camera')
  assert.equal(body.note.state, 'draft')
  assert.equal(body.note.version, 'v01')
  assert.equal(body.note.frame, 10)
  assert.equal(body.note.shot.id, 'a')
  assert.deepEqual(body.note.camera, { right: 15, up: -5, back: 1.1, pivot: [0.5, 0.5] })
  assert.equal(body.note.recam, body.recam.id)
  assert.equal(body.note.image, `recam/${body.recam.id}/white.png`)
  assert.equal(body.note.imagePath, join(store.filmDir('demo'), 'recam', body.recam.id, 'white.png'))
  assert.ok(existsSync(body.note.imagePath))
  assert.deepEqual(body.note.cameraPaths, {
    dir: join(store.filmDir('demo'), 'recam', body.recam.id),
    prompt: join(store.filmDir('demo'), 'recam', body.recam.id, 'prompt.txt'),
    frame: join(store.filmDir('demo'), body.note.frameImage),
  })

  const recamDir = join(store.filmDir('demo'), 'recam', body.recam.id)
  for (const name of ['reproj.png', 'white.png', 'mask.png', 'prompt.txt', 'report.json']) {
    assert.ok(existsSync(join(recamDir, name)), `${name} exists`)
  }
  const recamJob = runner.calls.find((job) => job.script === 'recam.py')
  assert.ok(recamJob)
  assert.deepEqual(JSON.parse(argValue(recamJob.args, '--camera')), body.note.camera)
  assert.equal(argValue(recamJob.args, '--out-dir'), recamDir)
  assert.equal(argValue(recamJob.args, '--image'), join(store.filmDir('demo'), 'depth', 'v01-10.jpg'))
  assert.equal(argValue(recamJob.args, '--depth'), join(store.filmDir('demo'), 'depth', 'v01-10.png'))

  for (const name of ['reproj', 'white', 'mask']) {
    const media = await call(handlers, '/api/clapperboard.recam.media', {
      query: { film: 'demo', id: body.recam.id, name },
    })
    assert.equal(media.status, 200)
    assert.equal(media.headers.get('content-type'), 'image/png')
    assert.equal((await media.arrayBuffer()).byteLength > 0, true)
  }
  const badName = await call(handlers, '/api/clapperboard.recam.media', {
    query: { film: 'demo', id: body.recam.id, name: 'prompt' },
  })
  assert.equal(badName.status, 404)
  const missing = await call(handlers, '/api/clapperboard.recam.media', {
    query: { film: 'demo', id: 'nope', name: 'white' },
  })
  assert.equal(missing.status, 404)

  const image = await call(handlers, '/api/clapperboard.image', {
    query: { film: 'demo', note: body.note.id },
  })
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.equal(Buffer.from(await image.arrayBuffer()).toString(), 'white-png')
  assert.ok(dir)
})

test('recam: plain-language comment for each direction, combination, sizes; rejects almost-no-move with 没怎么动', async (t) => {
  const c = (right, up, back) => cameraComment({ right, up, back, pivot: [0.5, 0.5] })
  assert.equal(c(5, 0, 1), '这一镜换个角度：往右绕一点')
  assert.equal(c(-5, 0, 1), '这一镜换个角度：往左绕一点')
  assert.equal(c(0, -3, 1), '这一镜换个角度：放低一点')
  assert.equal(c(0, 5, 1), '这一镜换个角度：抬高一些')
  assert.equal(c(0, 0, 1.03), '这一镜换个角度：往后退一点')
  assert.equal(c(0, 0, 1.08), '这一镜换个角度：往后退一些')
  assert.equal(c(0, 0, 0.9), '这一镜换个角度：往前推一些')
  assert.equal(c(5, -3, 1), '这一镜换个角度：往右绕一点、放低一点')
  assert.equal(c(10, 5, 0.9), '这一镜换个角度：往右绕一些、抬高一些、往前推一些')
  for (const value of [c(5, -3, 1), c(15, 15, 1.1), c(-15, -5, 0.8)]) {
    assert.equal(/\d/.test(value), false, `no numbers/degrees/multiples: ${value}`)
    assert.equal(/[度倍]/.test(value.replace('角度', '')), false, `no degree/multiple words: ${value}`)
  }
  assert.equal(CAMERA_RANGE.right.min, -15)

  const runner = fakeRunner()
  const { store, handlers } = await setupFilm(t, { runner })
  await seedDepth(store, 'demo', 'v01', 10)
  const ok = await call(handlers, '/api/clapperboard.recam', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera: { right: 5, up: -3, back: 1 } },
  })
  const okBody = await ok.json()
  assert.equal(ok.status, 200)
  assert.equal(okBody.clamped, false)
  assert.equal(okBody.note.comment, '这一镜换个角度：往右绕一点、放低一点')

  const callsBefore = runner.calls.length
  const tiny = await call(handlers, '/api/clapperboard.recam', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera: { right: 0.01, up: 0, back: 1 } },
  })
  assert.equal(tiny.status, 400)
  const tinyBody = await tiny.json()
  assert.equal(tinyBody.error, 'camera_unchanged')
  assert.ok(tinyBody.message.includes('没怎么动'))
  assert.equal(runner.calls.length, callsBefore, 'rejected before running recam.py')
})

test('recam: dragging the same shot again replaces the unsent draft; an already-sent note is untouched and a new draft is added', async (t) => {
  const runner = fakeRunner()
  const { store, handlers } = await setupFilm(t, { runner, controller: fakeController() })
  await seedDepth(store, 'demo', 'v01', 10)
  const post = async (camera) => {
    const res = await call(handlers, '/api/clapperboard.recam', {
      method: 'POST',
      body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera },
    })
    assert.equal(res.status, 200)
    return res.json()
  }

  const first = await post({ right: 5, up: 0, back: 1 })
  let notes = await store.readNotes('demo')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, first.note.id)

  const second = await post({ right: 8, up: 0, back: 1 })
  notes = await store.readNotes('demo')
  assert.equal(notes.length, 1, 'old draft camera note was replaced')
  assert.equal(notes[0].id, second.note.id)
  assert.equal(notes[0].camera.right, 8)
  assert.equal(notes[0].comment, '这一镜换个角度：往右绕一些')

  // Mark it as already sent; the next drag must not touch it.
  notes[0].state = 'sent'
  await store.writeNotes('demo', notes)
  const sentSnapshot = JSON.stringify((await store.readNotes('demo'))[0])
  const third = await post({ right: -5, up: 0, back: 1 })
  notes = await store.readNotes('demo')
  assert.equal(notes.length, 2)
  const sent = notes.find((note) => note.id === second.note.id)
  assert.equal(JSON.stringify(sent), sentSnapshot)
  const draft = notes.find((note) => note.id === third.note.id)
  assert.equal(draft.state, 'draft')
  assert.equal(draft.camera.right, -5)
})

test('python runner: one command shape per script with deps from script metadata; per-film queue', async (t) => {
  const dir = await tempDir(t)
  const skillDir = join(dir, 'skill')
  const seen = []
  const runner = createPythonRunner({
    skillDir,
    uv: '/fake/uv',
    log: () => {},
    execFileImpl: (cmd, args, opts, cb) => {
      seen.push({ cmd, args, opts })
      cb(null, 'ok\n', '')
    },
  })
  await runner.run({ film: 'f1', script: 'depth.py', args: ['--image', 'a.jpg', '--out', 'a.png'] })
  await runner.run({ film: 'f1', script: 'recam.py', args: ['--camera', '{}'] })
  assert.equal(seen[0].cmd, '/fake/uv')
  assert.deepEqual(seen[0].args, [
    'run', '--python', '>=3.11,<3.15', '--with', 'onnxruntime', '--with', 'numpy', '--with', 'pillow',
    'python', join(skillDir, 'scripts', 'depth.py'), '--image', 'a.jpg', '--out', 'a.png',
  ])
  assert.deepEqual(seen[1].args, [
    'run', '--with', 'numpy', '--with', 'opencv-python-headless',
    'python', join(skillDir, 'scripts', 'recam.py'), '--camera', '{}',
  ])

  // Queue: two jobs for one film do not overlap; another film can run meanwhile.
  const events = []
  const queuedRunner = createPythonRunner({
    skillDir,
    uv: '/fake/uv',
    log: () => {},
    execFileImpl: (_cmd, args, _opts, cb) => {
      const marker = args[args.length - 1]
      events.push(`start:${marker}`)
      setTimeout(() => {
        events.push(`end:${marker}`)
        cb(null, '', '')
      }, 40)
    },
  })
  const a1 = queuedRunner.run({ film: 'filmA', script: 'depth.py', args: ['one'] })
  const a2 = queuedRunner.run({ film: 'filmA', script: 'recam.py', args: ['two'] })
  const b1 = queuedRunner.run({ film: 'filmB', script: 'depth.py', args: ['other'] })
  await Promise.all([a1, a2, b1])
  const marks = ['start:one', 'end:one', 'start:two', 'end:two']
  const positions = marks.map((mark) => events.indexOf(mark))
  assert.ok(positions.every((index) => index >= 0), `all events present: ${events.join(',')}`)
  assert.deepEqual(positions.slice().sort((x, y) => x - y), positions, `film A serialized: ${events.join(',')}`)
  assert.ok(events.indexOf('start:other') > events.indexOf('start:one'), 'other film is not blocked behind film A')
})

test('python runner errors: uv missing / script failure / timeout each get codes, plain messages and raw logging', async (t) => {
  const dir = await tempDir(t)
  const skillDir = join(dir, 'skill')
  const logs = []

  const missing = createPythonRunner({ skillDir, uv: join(dir, 'no-such-uv'), log: (...args) => logs.push(args.join(' ')) })
  const missingRes = await missing.run({ film: 'f1', script: 'depth.py', args: [] })
  assert.equal(missingRes.ok, false)
  assert.equal(missingRes.error, 'uv_missing')
  assert.ok(missingRes.message.includes('uv'))
  assert.ok(logs.join('\n').includes('ENOENT'))

  const failingUv = join(dir, 'uv-fail')
  await makeExecutable(failingUv, '#!/bin/sh\necho "raw stdout line"\necho "raw stderr boom" >&2\nexit 3\n')
  const failingLogs = []
  const failing = createPythonRunner({ skillDir, uv: failingUv, log: (...args) => failingLogs.push(args.join(' ')) })
  const failRes = await failing.run({ film: 'f1', script: 'recam.py', args: [] })
  assert.equal(failRes.ok, false)
  assert.equal(failRes.error, 'script_failed')
  assert.ok(failRes.message.includes('recam.py'))
  assert.ok(failRes.message.includes('失败'))
  const rawLog = failingLogs.join('\n')
  assert.ok(rawLog.includes('raw stdout line'))
  assert.ok(rawLog.includes('raw stderr boom'))

  const slowUv = join(dir, 'uv-slow')
  await makeExecutable(slowUv, '#!/bin/sh\necho "started slow"\nsleep 2\n')
  const slowLogs = []
  const slow = createPythonRunner({ skillDir, uv: slowUv, timeoutMs: 80, log: (...args) => slowLogs.push(args.join(' ')) })
  const started = Date.now()
  const timeoutRes = await slow.run({ film: 'f1', script: 'depth.py', args: [] })
  assert.equal(timeoutRes.ok, false)
  assert.equal(timeoutRes.error, 'script_timeout')
  assert.ok(timeoutRes.message.includes('太久'))
  assert.ok(Date.now() - started < 1500, 'timeout killed the child promptly')
  assert.ok(slowLogs.join('\n').includes('started slow') || slowLogs.join('\n').includes('script_timeout'))
})

test('routes: recam surfaces uv_missing / script_failed / script_timeout to the page', async (t) => {
  const dir = await tempDir(t)
  const skillDir = join(dir, 'skill')
  const failingUv = join(dir, 'uv-fail')
  await makeExecutable(failingUv, '#!/bin/sh\necho "boom raw" >&2\nexit 2\n')
  const slowUv = join(dir, 'uv-slow')
  await makeExecutable(slowUv, '#!/bin/sh\nsleep 2\n')

  const cases = [
    ['uv_missing', createPythonRunner({ skillDir, uv: join(dir, 'no-uv'), log: () => {} }), 503],
    ['script_failed', createPythonRunner({ skillDir, uv: failingUv, log: () => {} }), 502],
    ['script_timeout', createPythonRunner({ skillDir, uv: slowUv, timeoutMs: 80, log: () => {} }), 504],
  ]
  for (const [code, runner, status] of cases) {
    const setup = await setupFilm(t, { runner })
    await seedDepth(setup.store, 'demo', 'v01', 10)
    const res = await call(setup.handlers, '/api/clapperboard.recam', {
      method: 'POST',
      body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera: { right: 5, up: 0, back: 1 } },
    })
    assert.equal(res.status, status, code)
    const body = await res.json()
    assert.equal(body.error, code)
    assert.equal(typeof body.message, 'string')
    assert.ok(body.message.length > 4)
  }
})

test('camera note reaches director: send text and clapperboard_notes list include camera JSON, recam dir, prompt.txt and source frame', async (t) => {
  const controller = fakeController()
  const runner = fakeRunner()
  const { store, handlers } = await setupFilm(t, { runner, controller })
  await seedDepth(store, 'demo', 'v01', 10)
  const posted = await call(handlers, '/api/clapperboard.recam', {
    method: 'POST',
    body: { film: 'demo', version: 'v01', shot: 'a', frame: 10, camera: { right: 5, up: -3, back: 1 } },
  })
  const postedBody = await posted.json()
  const recamDir = resolve(store.filmDir('demo'), 'recam', postedBody.recam.id)
  const promptPath = join(recamDir, 'prompt.txt')
  const framePath = resolve(store.filmDir('demo'), 'depth', 'v01-10.jpg')
  const cameraJson = JSON.stringify(postedBody.note.camera)

  const sent = await call(handlers, '/api/clapperboard.send', { method: 'POST', body: { film: 'demo' } })
  assert.equal(sent.status, 200)
  assert.equal(controller.prompts.length, 1)
  const text = controller.prompts[0]
  for (const needle of [cameraJson, recamDir, promptPath, framePath]) {
    assert.ok(text.includes(needle), `send text includes ${needle}\n---\n${text}`)
  }
  assert.ok(text.includes('这一镜换个角度：往右绕一点、放低一点'))

  const tools = createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const listed = await notesTool.execute({ action: 'list', film: 'demo', state: 'sent' })
  for (const needle of [cameraJson, recamDir, promptPath, framePath]) {
    assert.ok(listed.text.includes(needle), `notes list includes ${needle}\n---\n${listed.text}`)
  }
  assert.ok(listed.text.includes('camera') === false)
  const note = (await store.readNotes('demo'))[0]
  assert.equal(note.state, 'sent')
  // sanity check artifacts from recam
  const white = await stat(join(recamDir, 'white.png'))
  assert.ok(white.size > 0)
  assert.ok((await readFile(join(recamDir, 'report.json'), 'utf8')).includes('hole_fraction'))
})

test('depth: a film with a folder tells depth.py where the board reads its line from', async (t) => {
  let depthJob
  const runner = fakeRunner({ depth: async (job) => { depthJob = job; await writeFile(argValue(job.args, '--out'), DEPTH_BYTES); return { ok: true } } })
  const { store, handlers, dir } = await setupFilm(t, { runner, weightsDir: await tempDir(t, 'cb-weights-') })
  const folder = join(dir, 'films', 'Demo')
  await mkdir(folder, { recursive: true })
  await store.updateFilm('demo', { dir: folder })
  makeVideo(store.mediaPath('demo', 'v01'), { frames: 24 })
  const query = { film: 'demo', version: 'v01', frame: '4' }
  await call(handlers, '/api/clapperboard.depth', { query })
  for (let i = 0; i < 50 && !depthJob; i++) await new Promise((r) => setTimeout(r, 20))
  assert.equal(argValue(depthJob.args, '--progress-dir'), folder)
})
