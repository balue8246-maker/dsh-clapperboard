import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkDocVersions, checkSamples, scanLeaks } from '../dev/pack.mjs'
import { tempDir } from './helpers.js'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')), docs = ['README.md', 'docs/INSTALL.md']

test('docs: what they tell him to download and install is this version', () => {
  assert.deepEqual(checkDocVersions(pkg, docs, read), [])
  for (const file of docs) assert.ok(read(file).includes(`Clapperboard-${pkg.version}-DSH.zip`), `${file} names the package`)
  // Every way a stale version can be written in, with the line it is on.
  const old = checkDocVersions(pkg, ['docs/INSTALL.md'], () => [
    '# Clapperboard 0.4.3｜安装与上手', '下载 Clapperboard-0.4.3-DSH.zip', '填 `dsh-clapperboard-0.4.3.tgz`',
    'https://example.org/releases/download/v0.4.3/a.zip', '从 0.4.3 升级',
  ].join('\n'))
  assert.deepEqual(old.map((item) => /:(\d+):/.exec(item.message)[1]), ['1', '2', '3', '4'])
})

test('docs: every version the installer upgrades from is named to him, and no other', () => {
  const list = [.../upgradeFrom = new Set\(\[([^\]]+)\]/.exec(read('dev/handoff/setup.mjs'))[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  for (const v of ['0.4.2', '0.4.3', '0.5.0-pre.3', '0.5.0-pre.5', '0.5.0-pre.6', '0.6.0-pre.1', '0.7.0-pre.2']) assert.ok(list.includes(v), `${v} was given out in public`)
  const named = (text) => [...new Set(text.match(/\b0\.\d+\.\d+-(?:beta(?:\.\d+)+|pre\.\d+)|\b0\.4\.\d+/g))].sort()
  const line = (file, start) => read(file).split('\n').find((row) => row.includes(start))
  assert.deepEqual(named(line('dev/handoff/README.md', '帮我升级')), [...list].sort())
  assert.deepEqual(named(line('docs/INSTALL.md', '升级**：')), [...list].sort())
})

test('pack: a sample clip that is not the original is caught', async (t) => {
  const dir = await tempDir(t)
  mkdirSync(join(dir, 'samples/try'), { recursive: true })
  writeFileSync(join(dir, 'samples/try/a.mp4'), 'clip')
  const file = 'samples/try/a.mp4', sha = createHash('sha256').update('clip').digest('hex')
  assert.deepEqual(checkSamples(dir, [file], { [file]: sha }), [])
  assert.match(checkSamples(dir, [file])[0].message, /a\.mp4/)
})

test('pack: the public site address passes, the same name anywhere else does not', async (t) => {
  const [owner, repo] = pkg.homepage.split('/').slice(3), short = owner.slice(0, 5)
  const dir = await tempDir(t), site = `https://${owner}.github.io/${repo}`
  const scan = (text) => { writeFileSync(join(dir, 'README.md'), text); return scanLeaks(dir, ['README.md'], { names: [short] }).length }
  assert.equal(scan(`[看片](${site}/#rig) ![图](${site}/showcase/rig.gif)`), 0)
  for (const text of [site.replace(repo, 'other'), site + '/' + short, `${owner}.github.io`, site.replace('https', 'http')]) {
    assert.ok(scan(text) > 0, text)
  }
})
