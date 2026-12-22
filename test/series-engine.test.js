import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { hasEngine, makeError, makeLocal } from '../host/series-local.js'
import { version } from '../skill/scripts/series.mjs'
import { tempDir } from './helpers.js'

const image = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(48)]).toString('base64')
const copy = { name: '纸船', language: 'zh', lines: [{ heading: '出发', detail: '顺着河走' }, { heading: '靠岸', detail: '桥下有光' }] }

test('series: the engine counts as there only in the version this plugin was made for', async (t) => {
  const dir = await tempDir(t), script = join(dir, 'series.mjs'), pkg = join(dir, 'node_modules/popost/package.json')
  assert.equal(await hasEngine(script), false)
  await mkdir(join(dir, 'node_modules/popost'), { recursive: true })
  await writeFile(pkg, JSON.stringify({ name: 'popost', version: '4.0.0' }))
  assert.equal(await hasEngine(script), false)
  await writeFile(pkg, JSON.stringify({ name: 'popost', version }))
  assert.equal(await hasEngine(script), true)
  assert.equal(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).dependencies.popost, version)
})

test('series: a missing part is named, and anything else stays the general failure', async () => {
  const missing = await promisify(execFile)('/nowhere/node', []).catch((e) => e)
  assert.equal(makeError(missing).error, 'series_node')
  // A file that is not there is not a missing Node.
  assert.equal(makeError(await readFile('/nowhere/delivery.json').catch((e) => e)).error, 'series_failed')
  assert.equal(makeError(Object.assign(Error('Popost video'), { code: 1 })).error, 'series_failed')
  const store = { getFilm: async () => ({ state: 'active' }), readVersions: async () => [] }
  const make = (film, thrown) => makeLocal(store, { film, head: null, image, copy }, () => { throw thrown })
  assert.equal((await make('boat', Object.assign(Error('series_engine'), { lacks: 'series_engine' }))).error, 'series_engine')
  assert.equal((await make('boat', Error('no space'))).error, 'series_failed')
})
