import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModels } from '../host/models.js'
import * as work from '../host/work.js'
import { checkFileList } from '../dev/pack.mjs'

const catalog = JSON.parse(await readFile(new URL('../skill/scripts/capabilities.json', import.meta.url), 'utf8'))

test('slow film IO reuses last value, aborts and limits inflight reads across callers', async () => {
  const path = '/fake/slow'
  const read = work.readFilmJSON
  assert.deepEqual(await read(path, async () => ({ a:1 })), { a:1 })
  let active = 0, peak = 0, aborted = 0
  const slow = signal => new Promise(resolve => {
    peak = Math.max(peak, ++active)
    signal.addEventListener('abort', () => { active--; aborted++; resolve(null) })
  })
  const rows = await Promise.all([path,path,...Array.from({length:12},(_,i)=>path+i)].map(p => read(p,slow,30)))
  assert.deepEqual(rows[0], { a:1 })
  assert.deepEqual(rows[1], rows[0])
  assert.ok(peak <= 2 && aborted > 0 && active === 0)
})

test('pack detects a single missing runtime script in a nonempty tree', () => {
  assert.match(JSON.stringify(checkFileList(['skill/scripts/gen.py'])), /skill\/scripts\/doctor.py/)
})

test('unsupported platform returns actionable status without launching bash', async () => {
  const m = createModels({ platform: 'win32' })
  assert.match((await m.get()).body.unsupported, /Windows/)
  assert.match(await m.summary(), /只支持 Mac/)
})

test('route change accepts only the fresh recommendation, backs up and edits one cap', async t => {
  const home = await mkdtemp(join(tmpdir(), 'cb-route-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.config/codetovideo'), path = join(dir, 'config.json')
  await mkdir(dir, { recursive: true })
  const cap = 'img.gen', adapter = 'mopass:image'
  const original = { routes: { [cap]: ['openai:image'], 'img.ref': ['codex-cli'] }, env_files: ['a.env'], hosts: {} }
  const raw = JSON.stringify(original, null, 2)
  await writeFile(path, raw)
  let mopassConfigured = false
  // The real report lists every ability a film needs; the rest of them work here.
  const others = catalog.films.promo.required.filter(id => id !== cap).map(id => ({ cap: id, level: '必配', state: '有', via: 'ark' }))
  const runner = { run: async () => {
    const changed = JSON.parse(await readFile(path)).routes[cap][0] === adapter
    return { ok: true, stdout: JSON.stringify({ mopassConfigured, sources: { MOPASS_API_KEY: 'file' }, exit: changed ? 0 : 2,
      caps: [{ cap, level: '必配', ...(changed ? {state:'有',via:'mopass',adapter} :
        {state:'缺',limited:['openai:image'], alternative:adapter, gaps:[{ step:'key', provider:'openai', name:'OpenAI', host:null, need:'', say:'OpenAI 还没填密钥', fix:'在板子的「模型」里填上它的密钥' }]}) }, ...others] }) }
  } }
  // No gateway address on this machine: Mopass cannot be reached, so it is not offered.
  const bare = (await createModels({ runner, home }).get()).body.abilities[0]
  assert.equal(bare.state, 'missing')
  assert.equal(bare.switchTo, undefined)
  mopassConfigured = true
  const m = createModels({ runner, home })
  const row = (await m.get()).body.abilities[0]
  assert.equal(row.state, 'missing')
  assert.equal(row.lacking, 'OpenAI 还没填密钥。可以改用 Mopass。')
  assert.deepEqual(row.switchTo, { adapter, name: 'Mopass' })
  assert.match(await m.summary(), /缺：出图（OpenAI 还没填密钥；可以改用 Mopass；/)
  assert.equal((await m.route({cap,adapter:'mopass:h3'})).status, 400)
  assert.equal((await m.route({cap,adapter})).body.ready, true)
  assert.equal((await m.route({cap,adapter})).status, 409)
  const backup = (await readdir(dir)).find(name => name.endsWith('.bak'))
  assert.equal(await readFile(join(dir, backup), 'utf8'), raw)
  original.routes[cap] = [adapter]
  assert.deepEqual(JSON.parse(await readFile(path)), original)
})
