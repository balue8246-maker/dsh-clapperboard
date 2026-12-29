import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const version = '0.8.0-pre.1', archive = `dsh-clapperboard-${version}.tgz`

function fixture(t) {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, 'cb-upgrade043-'))
  t.after(() => {
    assert.equal(realpathSync(root), root)
    assert.equal(dirname(root), parent)
    rmSync(root, {recursive:true})
  })
  const put = (file, contents) => {
    mkdirSync(dirname(join(root,file)), {recursive:true})
    writeFileSync(join(root,file), contents)
  }
  return {root, put}
}

test('private preview packages try modules, three sample clips and cuecut sources without Python environments or ASR weights', t => {
  const {root, put} = fixture(t)
  assert.equal(JSON.parse(source('package.json')).version, version)
  for (const file of ['package.json','README.md','LICENSE','NOTICE','docs/INSTALL.md',
    'dev/handoff/package.py','dev/handoff/setup.mjs','dev/handoff/README.md']) put(file, source(file))
  const preview = ['host/try.js','host/try-assets.js','host/try-recipes.js','host/try-render.js','host/try-clean.js']
  const samples = ['a','b','c'].map(id => `samples/try/${id}.mp4`)
  for (const file of [...preview, ...samples, 'samples/try/notes.txt', 'samples/try/extra.mp4']) put(file, file)
  const scripts = ['asr.py', ...['align.mjs','art.py','build.mjs','plan.mjs','render.mjs','run.mjs'].map(f => 'cuecut/'+f)]
  for (const file of [...scripts, 'cuecut/.venv/lib/site.py','cuecut/.uv-cache/a.py','models/whisper-large-v3-turbo/config.json',
    'cuecut/weights.npz','cuecut/weights.safetensors','cuecut/__pycache__/art.pyc']) put('skill/scripts/'+file, '# fixture')
  const run = (bin,args) => execFileSync(bin,args,{cwd:root,encoding:'utf8'})
  mkdirSync(join(root,'dist'))
  run('npm',['pack','--offline','--ignore-scripts','--silent','--pack-destination','dist'])
  const files = run('tar',['-tzf','dist/'+archive]).trim().split('\n')
  assert.deepEqual(files.filter(f=>f.startsWith('package/samples/')).sort(), samples.map(f=>'package/'+f).sort())
  for (const file of preview) assert.ok(files.includes('package/'+file), file)
  assert.deepEqual(files.filter(f=>f.startsWith('package/skill/scripts/')).sort(), scripts.map(f=>'package/skill/scripts/'+f).sort())
  run('python3',['dev/handoff/package.py'])
  const zip = `dist/Clapperboard-${version}-DSH.zip`
  assert.deepEqual(run('unzip',['-Z1',zip]).trim().split('\n').sort(), [archive,'README.md','setup.mjs'].sort())
})

test('only known upgrades and fresh installs can stage, with separate approval', {skip:process.platform!=='darwin'}, t => {
  const {root, put} = fixture(t)
  const payload = 'offline fixture', hash = createHash('sha256').update(payload).digest('hex')
  put(archive, payload)
  put('setup.mjs', source('dev/handoff/setup.mjs').replace('@VERSION@',version).replace('@PACKAGE_HASH@',hash))
  put('runtime/package.json', JSON.stringify({name:'@deepseek-ai/dsh',version:'0.3.0-rc.2'}))
  put('profile/package.json','{}')
  const env = {HOME:root, DSH_PROFILE_DIR:join(root,'profile'), DSH_INSTALL_DIR:join(root,'runtime')}
  function setup(...args) {
    const result = spawnSync(process.execPath, ['setup.mjs',...args], {cwd:root,env,encoding:'utf8'})
    if (result.status === 0) return JSON.parse(result.stdout)
    assert.equal(result.status,1)
    assert.ok(JSON.parse(result.stderr).stop)
    return null
  }
  assert.equal(setup('plan').action,'ask-to-install')
  assert.equal(setup('stage','--approved-upgrade'),null)
  assert.equal(existsSync(join(root,'.clapperboard-packages')),false)
  const target = setup('stage','--approved').target
  assert.equal(dirname(target),join(root,'.clapperboard-packages'))
  assert.equal(readFileSync(target,'utf8'),payload)
  const installed = v => put('profile/node_modules/dsh-clapperboard/package.json', JSON.stringify({name:'dsh-clapperboard',version:v}))
  for (const v of ['0.7.0-pre.2','0.7.0-pre.1','0.6.0-pre.1','0.5.0-pre.6','0.5.0-pre.5','0.5.0-pre.3','0.4.3','0.4.2','0.4.0-beta.2','0.4.0-beta.3','0.4.0-beta.3.1']) {
    installed(v)
    assert.equal(setup('plan').action,'ask-to-upgrade',v)
    assert.equal(setup('stage'),null)
    assert.equal(setup('stage','--approved'),null)
    assert.deepEqual(setup('stage','--approved-upgrade'),{action:'install_bundle',target})
  }
  for (const v of [version,'0.4.4','0.4.1','0.4.0-beta.1']) {
    installed(v)
    assert.equal(setup('plan').action, v===version ? 'check-enabled' : 'stop-existing')
    assert.equal(setup('stage','--approved-upgrade'),null)
    assert.equal(setup('stage','--approved'),null)
  }
  installed('0.4.2')
  put(archive,'changed after plan')
  assert.equal(setup('stage','--approved-upgrade'),null)
})
