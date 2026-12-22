import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createModels } from '../host/models.js'

test('latest result for the active credential wins across projects, not doctor cache', async t => {
  const home = await mkdtemp(join(tmpdir(), 'cb-denied-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, 'film')
  await mkdir(join(dir, 'gen'), { recursive: true })
  const adapter = 'mopass:image', tag = 'a'.repeat(64)
  const report = { exit: 0, mopassConfigured: true, tags: { [adapter]: tag }, sources: { MOPASS_API_KEY: 'panel' },
    caps: [{ cap: 'img.gen', state: '有', level: '必配', via: 'mopass', adapter }] }
  const runner = { run: async ({ args }) => ({ ok: true, stdout: JSON.stringify(args.includes('--probe') ?
    { probe: 'ok' } : report) }) }
  const models = createModels({ home, runner, store: { listFilms: async () => [{ dir }, { dir: home }] } })
  const get = async () => (await models.get()).body
  const row = data => data.abilities.find(a => a.id === 'img.gen')
  const record = (root, denied, at) => writeFile(join(root, 'gen/.mopass-access.json'),
    JSON.stringify({ 'img.gen': { tag, denied, at } }))
  assert.equal(row(await get()).state, 'ok')
  await record(dir, true, Date.now() - 2000)
  const denied = await get()
  assert.equal(row(denied).state, 'denied')
  assert.ok(row(denied).at && !denied.ready && !JSON.stringify(denied).includes(tag))
  assert.match(row(denied).lacking, /给你密钥的人/)
  assert.match(await models.summary(), /被拒：出图/)
  report.tags[adapter] = 'b'.repeat(64)
  await models.key({ var: 'MOPASS_IMAGE_AUTH', value: 'sk-CBTEST-replacement' })
  assert.equal(row(await get()).state, 'ok')
  report.tags[adapter] = tag
  await models.key({ var: 'MOPASS_IMAGE_AUTH', value: null })
  await mkdir(join(home, 'gen'))
  await record(home, false, Date.now() - 1000)
  assert.equal(row(await get()).state, 'ok')
  // The check only reads the model list. It never claims generation works, but it does let him try again after a refusal.
  await record(home, true, Date.now() - 500)
  assert.equal(row(await get()).state, 'denied')
  const probe = (await models.test({ provider: 'mopass' })).body
  assert.equal(probe.ok, true)
  assert.match(probe.say, /未验证生成/)
  assert.equal(row(await get()).state, 'ok')
  assert.doesNotMatch(await models.summary(), /被拒/)
  // Still not opened: the next attempt is refused again and the board says so again.
  await record(home, true, Date.now() + 5)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(row(await get()).state, 'denied')
  await record(home, false, Date.now())
  assert.equal(row(await get()).state, 'ok')
})
