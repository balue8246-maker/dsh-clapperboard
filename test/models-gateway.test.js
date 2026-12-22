// The gateway's address decides where his keys go: it is saved only once he has been shown the domain and said yes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModels } from '../host/models.js'
import { createRouteHandlers } from '../host/routes.js'

const tag = '65ec4b4383f73c6bcb02f484fd45c8302e4eef890f643a8876b5b9a003978ece' // of sk-CBTEST-vector; skill/tests/test_gateway.py has the same one
async function setup(t, { source = null, slow } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'cb-gate-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, '.config/codetovideo/panel/MOPASS_BASE_URL.json'), calls = []
  const saved = async () => JSON.parse(await readFile(file, 'utf8').catch(() => '{}'))
  const runner = { async run({ args }) {
    calls.push(args.join(' '))
    const asked = args.find(a => a.startsWith('--gateway='))?.slice(10)
    if (asked === 'http://no.example') return { ok: true, stdout: '{"error":"gateway_https"}' }
    if (slow && asked !== undefined) await new Promise(r => setTimeout(r, 60))
    if (asked !== undefined) return { ok: true, stdout: JSON.stringify({ host: asked.replace('https://', ''), sends: true, holds: false, record: { value: asked, keys: (await saved()).keys || {} } }) }
    const origin = source === 'env' ? 'https://set.example' : (await saved()).value || null
    return { ok: true, stdout: JSON.stringify({ exit: 2, sources: { MOPASS_API_KEY: 'file' }, caps: [], mopassConfigured: !!origin, gateway: { origin, source: origin && (source || 'panel'), held: ['MOPASS_IMAGE_AUTH'] } }) }
  } }
  const route = createRouteHandlers({ store: {}, recamService: {}, models: createModels({ home, runner }) }).find(r => r.path === '/api/clapperboard.models.gateway')
  const models = createModels({ home, runner })
  const ask = async body => { const r = await route.fetch(new Request('http://local/', { method: 'POST', body: JSON.stringify(body) })); return [r.status, await r.json()] }
  const row = d => d.providers.find(p => p.id === 'mopass')
  return { file, saved, ask, row, models, calls, home }
}

test('nothing is saved before he has seen the domain and sent it back', async t => {
  const { ask, saved, home, row } = await setup(t), value = 'https://one.example'
  assert.deepEqual(await ask({ value }), [200, { ask: { host: 'one.example', sends: true, holds: false } }])
  for (const confirm of [true, 'other.example', '', 'https://one.example']) assert.ok((await ask({ value, confirm }))[1].ask, String(confirm))
  assert.deepEqual(await saved(), {})
  assert.deepEqual(await readdir(home), [], 'looking leaves nothing behind')
  const [status, data] = await ask({ value, confirm: 'one.example' })
  assert.equal(status, 200)
  assert.deepEqual(row(data).gateway, { from: 'panel', host: 'one.example' })
  assert.equal(row(data).blocked, undefined, 'it works at once, with no restart')
})

test('the record is his alone to read, and taking the address away asks nothing', async t => {
  const { ask, file, row } = await setup(t)
  await ask({ value: 'https://one.example', confirm: 'one.example' })
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  const [, data] = await ask({ value: '' })
  assert.deepEqual([row(data).blocked, row(data).gateway.host], ['no_endpoint', null])
})

test('an address that is not taken says why, and an odd body never reaches the script', async t => {
  const { ask, saved, calls } = await setup(t)
  assert.deepEqual(await ask({ value: 'http://no.example', confirm: 'no.example' }), [400, { error: 'gateway_https' }])
  const before = calls.length
  for (const value of [undefined, 5, 'a\nb', 'x\0y', 'a'.repeat(301)]) assert.deepEqual(await ask({ value, confirm: 'x' }), [400, { error: 'gateway_bad' }])
  assert.equal(calls.length, before)
  assert.deepEqual(await saved(), {})
})

test('an address set when the app started rules: it is shown, and none is taken here', async t => {
  const { ask, saved, models, row } = await setup(t, { source: 'env' })
  assert.deepEqual(row((await models.get()).body).gateway, { from: 'env', host: 'set.example' })
  assert.deepEqual(await ask({ value: 'https://one.example', confirm: 'one.example' }), [409, { error: 'gateway_env' }])
  assert.deepEqual(await saved(), {})
})

test('a key typed under an address is marked as belonging to it, by its print only', async t => {
  const { ask, saved, models, row, file } = await setup(t)
  await ask({ value: 'https://one.example', confirm: 'one.example' })
  const { body } = await models.key({ var: 'MOPASS_IMAGE_AUTH', value: ' sk-CBTEST-vector ', host: 'one.example' })
  assert.deepEqual(await saved(), { value: 'https://one.example', keys: { [tag]: 'https://one.example' } })
  assert.ok(!(await readFile(file, 'utf8')).includes('CBTEST'))
  assert.equal(row(body).keys.find(k => k.var === 'MOPASS_API_KEY').held, undefined)
})

test('a window that still shows the old address cannot file a key under the new one', async t => {
  const { ask, saved, models, home } = await setup(t)
  await ask({ value: 'https://one.example', confirm: 'one.example' })
  await ask({ value: 'https://two.example', confirm: 'two.example' })
  for (const host of ['one.example', undefined, null]) assert.deepEqual(await models.key({ var: 'MOPASS_IMAGE_AUTH', value: 'sk-CBTEST-vector', host }), { status: 409, body: { error: 'gateway_moved' } })
  assert.deepEqual((await saved()).keys, {})
  assert.deepEqual(await readdir(join(home, '.config/codetovideo/panel')), ['MOPASS_BASE_URL.json'])
  assert.equal((await models.key({ var: 'OPENAI_API_KEY', value: 'sk-CBTEST-other' })).status, 200, 'other services have no address')
})

test('the key of the address he left is kept for what it started; one replaced where it stands is not', async t => {
  const { ask, models, home } = await setup(t), name = 'MOPASS_IMAGE_AUTH'
  const file = async () => JSON.parse(await readFile(join(home, '.config/codetovideo/panel', name + '.json'), 'utf8'))
  const type = (value, host) => models.key({ var: name, value, host })
  await ask({ value: 'https://one.example', confirm: 'one.example' })
  await type('sk-CBTEST-1', 'one.example')
  await type('sk-CBTEST-2', 'one.example')
  assert.deepEqual(await file(), { value: 'sk-CBTEST-2' })
  await ask({ value: 'https://two.example', confirm: 'two.example' })
  await type('sk-CBTEST-3', 'two.example')
  assert.deepEqual(await file(), { value: 'sk-CBTEST-3', was: ['sk-CBTEST-2'] })
  await type('sk-CBTEST-4', 'two.example')
  assert.deepEqual(await file(), { value: 'sk-CBTEST-4', was: ['sk-CBTEST-2'] })
  await models.key({ var: name, value: '' })
  await assert.rejects(file(), { code: 'ENOENT' }, 'taking a key away takes every one')
})

test('a key saved while the address is being changed is not lost or filed under the wrong one', async t => {
  const { ask, saved, models } = await setup(t, { slow: true })
  await ask({ value: 'https://one.example', confirm: 'one.example' })
  const [, key] = await Promise.all([models.gateway({ value: 'https://two.example', confirm: 'two.example' }), models.key({ var: 'MOPASS_IMAGE_AUTH', value: 'sk-CBTEST-vector', host: 'one.example' })])
  assert.deepEqual([key.status, key.body.error, (await saved()).value], [409, 'gateway_moved', 'https://two.example'])
})
