import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, stat, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { createPythonRunner } from '../host/python.js'

const name = 'OPENAI_API_KEY'
const other = 'ARK_API_KEY'
const secret = () => randomBytes(32).toString('hex')
async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), 'cb-model-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.config/codetovideo')
  const file = k => join(dir, 'panel', k + '.json')
  const calls = []
  const value = secret()
  const runner = { async run(opts) {
    calls.push(opts)
    assert.equal(opts.home, home)
    if (opts.args.includes('--probe')) return { ok: true, stdout: JSON.stringify({ probe: 'bad_key', ignored: value }) }
    const sources = {}
    for (const key of [name, other]) if (await stat(file(key)).catch(() => null)) sources[key] = 'panel'
    return { ok: true, stdout: JSON.stringify({ exit: 2, chrome: true, ignored: value, sources, caps: [
      { cap: 'img.gen', level: '必配', state: sources[name] ? '有' : '缺', via: sources[name] ? 'openai' : null },
      { cap: 'vid.i2v', level: '必配', state: '缺' },
    ] }) }
  } }
  const make = async () => {
    const { createModels } = await import('../host/models.js')
    const models = createModels({ home, runner })
    const routes = createRouteHandlers({ store: {}, recamService: {}, models })
    async function request(suffix = '', body, status = 200) {
      const route = routes.find(r => r.path === '/api/clapperboard.models' + suffix)
      const method = body === undefined ? 'GET' : 'POST'
      assert.ok(route.methods.includes(method))
      const res = await route.fetch(new Request('http://local/', { method, body: JSON.stringify(body) }))
      const text = await res.text()
      assert.ok(!text.includes(value) && !text.includes(value.slice(-8)))
      assert.equal(res.status, status)
      return JSON.parse(text)
    }
    return { models, request }
  }
  return { home, dir, file, make, value, calls, runner, ...await make() }
}

test('model routes: cold, cached, save, test, director summary and delete', async t => {
  const { request, models, calls, file, value } = await setup(t)
  const [a, b] = await Promise.all([request(), request()])
  assert.deepEqual(a, b)
  assert.equal(a.ready, false)
  assert.ok(a.providers.every(p => p.keys.length > 0), 'do not ask for a key for local or manual tools')
  assert.ok(a.local.some(l => l.id === 'chrome' && l.ok))
  assert.equal(calls.length, 1)
  const key = d => d.providers.find(p => p.id === 'openai').keys[0]
  assert.equal(key(a).set, false)
  const saved = await request('.key', { var: name, value })
  assert.equal(key(saved).from, 'panel')
  assert.ok(Date.parse(key(saved).at))
  assert.equal((await stat(file(name))).mode & 0o777, 0o600)
  assert.equal((await stat(join(file(name), '..'))).mode & 0o777, 0o700)
  assert.equal(saved.abilities.find(c => c.id === 'img.gen').state, 'ok')
  const answer = await request('.test', { provider: 'openai' })
  assert.equal(answer.ok, false)
  assert.deepEqual((await request()).providers.find(p => p.id === 'openai').tested, answer)
  const [tool] = createTools({ models, store: {} })
  const reply = await tool.execute({})
  assert.match(reply.text, /能力：.*出图.*请负责人在板子的『模型』里配/)
  assert.ok(!reply.text.includes(value) && !reply.text.includes(name))
  assert.equal(key(await request('.key', { var: name, value: null })).set, false)
  assert.equal((await request()).providers.find(p => p.id === 'openai').tested, null)
  assert.equal((await request('.test', { provider: 'openai' }, 409)).error, 'no_key')
  assert.ok(!JSON.stringify(calls).includes(value))
})

test('reject injection, invalid names and unknown providers before IO', async t => {
  const { request, calls, value } = await setup(t)
  for (const key of ['PATH', '__proto__', '../' + name, value, [name]]) {
    assert.equal((await request('.key', { var: key, value }, 400)).error, 'bad_var')
  }
  for (const v of [undefined, 42, ' ', value.repeat(65), ...['\n','\r','\0','\u2028','\u0085'].map(c => value + c + other + '=')]) {
    assert.equal((await request('.key', { var: name, value: v }, 400)).error, 'bad_value')
  }
  assert.equal((await request('.test', { provider: value }, 404)).error, 'no_provider')
  assert.equal(calls.length, 0)
})

test('two host instances keep both credentials and preserve existing routes byte for byte', async t => {
  const { request, dir, make, file, value } = await setup(t)
  const config = join(dir, 'config.json')
  await mkdir(dir, { recursive: true })
  const prior = JSON.stringify({ hosts: {}, routes: { 'img.gen': ['ark'] }, taste: 'own' })
  await writeFile(config, prior)
  const second = await make()
  await Promise.all([request('.key', { var: name, value }), second.request('.key', { var: other, value: secret() })])
  for (const k of [name, other]) assert.ok(await stat(file(k)))
  assert.equal(await readFile(config, 'utf8'), prior)
  assert.equal((await request()).providers.flatMap(p => p.keys).filter(k => k.set).length, 2)
  await second.request('.key', { var: other, value: '' })
  assert.equal((await request()).providers.flatMap(p => p.keys).filter(k => k.set).length, 1)
})

test('doctor failure output stays out of logs, routes and runner errors', async t => {
  const { request, runner, value } = await setup(t)
  const logs = []
  runner.run = createPythonRunner({ skillDir: '/fixture', log: s => logs.push(s), execFileImpl(cmd, args, opts, cb) {
    cb(Object.assign(new Error(value), { code: 'ENOENT' }), value, value)
  } }).run
  const report = await request()
  assert.ok(report.local.some(l => l.id === 'uv' && !l.ok && l.say))
  assert.equal((await request('.test', { provider: 'openai' }, 503)).error, 'uv_missing')
  const result = await runner.run({ script: 'doctor.py' })
  assert.ok(!JSON.stringify([logs, result]).includes(value))
})

test('existing env or file keys stay read-only, no hidden credential or new config', async t => {
  const { runner, request, dir, value } = await setup(t)
  const sources = { [name]: 'env', [other]: 'file' }
  runner.run = async () => ({ ok: true, stdout: JSON.stringify({ caps: [], sources, exit: 2 }) })
  for (const key of [name, other]) {
    const saved = await request('.key', { var: key, value })
    assert.equal(saved.providers.flatMap(p => p.keys).find(k => k.var === key).from, sources[key])
    await request('.key', { var: key, value: null })
  }
  await assert.rejects(stat(dir), { code: 'ENOENT' })
})

test('one key that every route of a provider accepts is marked main and listed first', async () => {
  const { mainKey } = await import('../host/models.js')
  assert.equal(mainKey([{ env: ['A_IMAGE', 'A_KEY'] }, { env: ['A_VIDEO', 'A_KEY'] }, { env: ['A_KEY'] }]), 'A_KEY')
  assert.equal(mainKey([{ env: ['ONLY'] }, { env: ['ONLY'] }]), 'ONLY')
  assert.equal(mainKey([{ env: ['X'] }, { env: ['Y'] }]), null, 'no single key covers both: none is main')
  assert.equal(mainKey([{ env: ['X'], env_all: ['X', 'Z'] }]), null, 'a route that needs two keys has no single main key')
})
