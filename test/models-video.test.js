import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModels } from '../host/models.js'
import { createRouteHandlers } from '../host/routes.js'
import { mountClient } from './mount.js'

const seed = 'mopass:seedance', happy = 'mopass:happywan', bach = 'bach:video'
const option = (video, id) => video.options.find(o => o.adapter === id)

async function setup(t, report = {}) {
  const home = await mkdtemp(join(tmpdir(), 'cb-models-video-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.config/codetovideo'), file = join(dir, 'config.json')
  const secret = randomUUID(), calls = []
  const runner = { async run(args) {
    calls.push(args)
    return { ok: true, stdout: JSON.stringify({ exit: 2, sources: {}, caps: [], ignored: secret, ...report }) }
  } }
  const models = createModels({ home, runner, platform: 'darwin' })
  const routes = createRouteHandlers({ store: {}, recamService: {}, models })
  async function request(body, expected = 200) {
    const method = body === undefined ? 'GET' : 'POST'
    const path = '/api/clapperboard.models' + (method === 'GET' ? '' : '.video')
    const route = routes.find(r => r.path === path && r.methods.includes(method))
    const res = await route.fetch(new Request('http://local' + path, { method, body: JSON.stringify(body) }))
    const text = await res.text()
    assert.ok(!text.includes(secret))
    assert.equal(res.status, expected)
    return JSON.parse(text)
  }
  async function config(cfg) {
    await mkdir(dir, { recursive: true })
    const raw = typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2)
    await writeFile(file, raw)
    return raw
  }
  return { models, request, dir, file, secret, calls, config, read: async () => JSON.parse(await readFile(file, 'utf8')) }
}

test('video GET lists runnable services and presets, checks both Mopass address and keys, and never creates a config', async t => {
  const { request, dir } = await setup(t, { sources: { MOPASS_VIDEO_AUTH: 'file', ARK_API_KEY: 'env' } })
  const { video } = await request()
  assert.equal(video.adapter, 'ark:seedance')
  assert.equal(video.label, '火山方舟 · Seedance')
  assert.equal(video.ready, true)
  assert.equal(video.custom, false)
  const s = option(video, seed)
  assert.equal(s.ready, false)
  assert.equal(s.model, 'doubao-seedance-2.0')
  assert.equal(s.defaultModel, s.model)
  assert.deepEqual(s.presets, [...new Set(s.presets)])
  assert.ok(s.presets.includes('doubao-seedance-2-6-261215'))
  assert.equal(option(video, 'mopass:h3').label, 'Mopass · MiniMax H3')
  assert.equal(option(video, 'dashscope:happywan').label, '阿里百炼 · HappyWan')
  assert.equal(option(video, bach).label, 'BACH')
  assert.ok(!option(video, 'kling:video') && !option(video, 'mopass:image'))
  await assert.rejects(stat(dir), { code: 'ENOENT' })
  const other = await setup(t, { mopassConfigured: true, sources: { MOPASS_VIDEO_AUTH: 'panel' } })
  const configured = (await other.request()).video
  assert.equal(configured.adapter, seed)
  assert.equal(option(configured, happy).ready, true)
  assert.equal(option(configured, 'mopass:h3').ready, false)
})

test('doctor wins over configured order; otherwise match route ids and provider ids in order', async t => {
  const f = await setup(t, { caps: [{ cap: 'vid.i2v', state: '有', adapter: happy, via: 'mopass' }], mopassConfigured: true })
  const cfg = { routes: { 'vid.i2v': ['unknown', 'bach', seed] }, models: { [bach]: '  Bach-1.0-Pro-Ads  ' } }
  await f.config(cfg)
  assert.equal((await f.request()).video.adapter, happy)
  const g = await setup(t, { sources: { ARK_API_KEY: 'env' } })
  await g.config(cfg)
  const { video } = await g.request()
  assert.equal(video.adapter, bach)
  assert.equal(video.model, 'Bach-1.0-Pro-Ads')
  assert.equal(video.custom, true)
  assert.equal(video.ready, false)
})

test('video POST saves only supported routes with fallbacks, backs up exact bytes, keeps or clears overrides', async t => {
  const { config, request, dir, file, secret, read } = await setup(t)
  const other = { hosts: { test: { value: secret } }, env_files: ['mine.env'] }
  const raw = await config({ ...other, models: { [bach]: 'Bach-1.0-Pro-Ads' }, routes: {
    'img.gen': ['openai'], 'vid.i2v': [happy, seed, '', null, 'ark', seed], 'vid.edit': [happy], 'vid.t2v': [bach] } })
  const model = 'doubao-seedance-3.0'
  const { video } = await request({ adapter: seed, model: ` ${model} ` })
  assert.equal(video.model, model)
  assert.equal(video.custom, true)
  assert.deepEqual(await read(), { ...other, models: { [bach]: 'Bach-1.0-Pro-Ads', [seed]: model }, routes: {
    'img.gen': ['openai'], 'vid.i2v': [seed, happy, 'ark'], 'vid.flf': [seed], 'vid.t2v': [seed, bach], 'vid.edit': [happy] } })
  const backup = join(dir, (await readdir(dir)).find(name => name.endsWith('.bak')))
  assert.equal(await readFile(backup, 'utf8'), raw)
  for (const path of [file, backup]) assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.equal((await request({ adapter: bach })).video.model, 'Bach-1.0-Pro-Ads')
  assert.deepEqual((await read()).routes['vid.edit'], [bach, happy])
  const reset = (await request({ adapter: bach, model: '' })).video
  assert.equal(reset.model, reset.defaultModel)
  assert.equal(reset.custom, false)
  assert.deepEqual((await read()).models, { [seed]: model })
  await request({ adapter: seed, model: video.defaultModel })
  assert.ok(!('models' in await read()))
})

test('a first save makes a private config; concurrent writes retain both models and honor the shared lock', async t => {
  const { dir, file, request, read } = await setup(t)
  await Promise.all([request({ adapter: seed, model: 'doubao-seedance-2-6-261215' }), request({ adapter: happy, model: 'studio/next:v1@beta_2' })])
  assert.equal((await stat(dir)).mode & 0o777, 0o700)
  const cfg = await read()
  assert.deepEqual(cfg.routes['vid.i2v'], [happy, seed])
  assert.deepEqual(cfg.models, { [seed]: 'doubao-seedance-2-6-261215', [happy]: 'studio/next:v1@beta_2' })
  await request({ adapter: happy, model: null })
  const before = await read()
  assert.equal(before.models[happy], undefined)
  await writeFile(file + '.switching', 'another writer')
  assert.equal((await request({ adapter: bach }, 409)).error, 'route_changed')
  assert.deepEqual(await read(), before)
  assert.equal(await readFile(file + '.switching', 'utf8'), 'another writer')
})

test('reject invalid adapters, bad model IDs and unsupported systems before any writes or doctor calls', async t => {
  const { request, calls, dir, secret } = await setup(t)
  for (const adapter of [undefined, null, 4, [seed], '', ' ', secret, 'mopass', 'mopass:image', 'kling:video', '__proto__']) {
    assert.deepEqual(await request({ adapter }, 400), { error: 'bad_video_adapter' })
  }
  for (const model of [true, 42, {}, ['x'], ' ', 'a b', 'a\n', 'a\r', '\tbad', 'a\0b', 'a\u2028', 'a"', 'a;echo', '$(cmd)', 'x'.repeat(161)]) {
    assert.deepEqual(await request({ adapter: seed, model }, 400), { error: 'bad_video_model' })
  }
  assert.equal(calls.length, 0)
  await assert.rejects(stat(dir), { code: 'ENOENT' })
  assert.deepEqual(await createModels({ platform: 'win32' }).video({ adapter: seed }), { status: 409, body: { error: 'unsupported' } })
})

test('invalid config is ignored on read but never overwritten or exposed on save', async t => {
  const { file, request, config, secret, dir } = await setup(t)
  await config('invalid ' + secret)
  assert.ok((await request()).video.options.length)
  assert.deepEqual(await request({ adapter: seed }, 500), { error: 'video_failed' })
  assert.equal(await readFile(file, 'utf8'), 'invalid ' + secret)
  assert.deepEqual(await readdir(dir), ['config.json'])
})

test('custom adapters are selectable without exposing endpoints or allowing collisions and non-video routes', async t => {
  const { request, config, secret, read } = await setup(t)
  const id = 'studio:movie'
  const custom = { protocol: 'ark', model: 'Studio-1', label: 'Studio', caps: ['vid.i2v'], presets: ['Studio-1', 'Studio-2'],
    env: [], base_url: `https://studio.example/${secret}` }
  await config({ custom_adapters: { [id]: custom, [seed]: custom, bad: { ...custom, caps: ['img.gen'] }, broken: null } })
  const { video } = await request()
  assert.equal(video.adapter, id)
  assert.equal(video.label, 'Studio')
  assert.deepEqual(video.options.filter(o => o.isCustomAdapter).map(o => o.adapter), [id])
  assert.deepEqual(option(video, id).presets, ['Studio-1', 'Studio-2'])
  assert.equal(option(video, seed).label, 'Mopass · Seedance')
  assert.equal((await request({ adapter: 'bad' }, 400)).error, 'bad_video_adapter')
  assert.equal((await request({ adapter: id, model: 'Studio-3' })).video.model, 'Studio-3')
  assert.deepEqual((await read()).routes, { 'vid.i2v': [id] })
})

test('summary only names the active model for a working image-to-video capability', async t => {
  const f = await setup(t, { caps: [{ cap: 'vid.i2v', state: '有', adapter: bach, via: 'bach' }] })
  await f.config({ models: { [bach]: 'Bach-1.0-Pro-Film' }, other: f.secret })
  const summary = await f.models.summary()
  assert.match(summary, / 当前视频模型：BACH（Bach-1.0-Pro-Film）。$/)
  assert.ok(!summary.includes(f.secret))
  assert.equal(summary.split('让图片动起来').length, 2)
  const g = await setup(t)
  const before = await g.models.summary()
  await g.request({ adapter: seed, model: 'future' })
  assert.equal(await g.models.summary(), before)
  assert.doesNotMatch(before, /当前视频模型/)
})

test('panel expands in place, selects presets, edits, reports errors, saves and restores defaults', async t => {
  const { request } = await setup(t, { mopassConfigured: true, sources: { MOPASS_API_KEY: 'env' } })
  const page = mountClient({ answers: { models: () => request(), 'models.video': (_, body) => request(body, body.model === 'bad id' ? 400 : 200) } })
  t.after(() => page.leave())
  await page.show('ModelsPanel', { close() {} })
  const header = '视频模型Mopass · Seedance · doubao-seedance-2.0'
  assert.equal(page.button(header).props['aria-expanded'], false)
  assert.doesNotMatch(page.text, /拍视频用哪家/)
  await page.press(header)
  assert.equal(page.button('保存').props.disabled, true)
  await page.press('doubao-seedance-2-6-261215')
  assert.equal(page.fields().at(-1).props.value, 'doubao-seedance-2-6-261215')
  assert.equal(page.sent.length, 0)
  await page.write(-1, 'bad id')
  await page.press('保存')
  assert.equal(page.all(n => n.props.role === 'alert').length, 1)
  await page.write(-1, 'doubao-seedance-3.0')
  await page.press('保存')
  assert.deepEqual(page.sent.at(-1).body, { adapter: seed, model: 'doubao-seedance-3.0' })
  assert.match(page.text, /已保存/)
  assert.equal(page.button('保存').props.disabled, true)
  await page.press('恢复默认')
  assert.equal(page.sent.at(-1).body.model, '')
  assert.equal(page.fields().at(-1).props.value, 'doubao-seedance-2.0')
  assert.ok(!page.button('恢复默认'))
})

test('a saved preference that still needs a key leaves the actual fallback visible and its key shortcut available', async t => {
  const { request } = await setup(t, { caps: [{ cap: 'vid.i2v', state: '有', adapter: seed, via: 'mopass' }],
    mopassConfigured: true, sources: { MOPASS_API_KEY: 'env' } })
  const page = mountClient({ answers: { models: () => request(), 'models.video': (_, body) => request(body) } })
  t.after(() => page.leave())
  await page.show('ModelsPanel', { close() {} })
  await page.press('视频模型Mopass · Seedance · doubao-seedance-2.0')
  await page.press('BACH需填密钥')
  await page.press('Bach-1.0-Pro-Ads')
  await page.press('保存')
  assert.match(page.text, /已保存，当前仍在用 Mopass · Seedance/)
  assert.equal(page.button('BACH需填密钥').props['aria-pressed'], true)
  assert.equal(page.button('保存').props.disabled, true)
  assert.ok(page.button('去填密钥'))
})

test('English video picker uses translated labels and messages, links to the provider and leaves a second Escape for the panel', async t => {
  const { request } = await setup(t)
  const page = mountClient(), filled = []
  t.after(() => page.leave())
  page.inside('t=s=>en[s]||s')
  await page.show('ModelsVideo', { video: (await request()).video, fill: id => filled.push(id) })
  await page.press('Video modelMopass · Seedance · doubao-seedance-2.0')
  await page.press('Alibaba DashScope · HappyWanKey needed')
  await page.press('Add key')
  assert.deepEqual(filled, ['dashscope'])
  assert.match(page.text, /Volcengine Ark · Seedance/)
  assert.doesNotMatch(page.text + page.fields()[0].props.placeholder, /\p{Script=Han}/u)
  for (const code of ['bad_video_adapter', 'bad_video_model', 'video_failed']) {
    assert.doesNotMatch(page.inside('modelsWord')(page.inside('modelsSay')(code)), /\p{Script=Han}/u)
  }
  let stopped = 0
  const esc = () => page.fields()[0].props.onKeyDown({ key: 'Escape', stopPropagation: () => stopped++ })
  esc(); await page.settle()
  assert.equal(page.fields()[0].props.value, '')
  esc()
  assert.equal(stopped, 1)
})
