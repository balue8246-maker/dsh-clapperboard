import test from 'node:test'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { auditPackage, checkForbiddenFiles, checkFileList, LEAK_PATTERNS, namesLine, readPrivateNames } from '../dev/pack.mjs'

// 一个最小的「假包」：文件都是真的允许名单里的路径，内容干净。
// 允许名单用 dev/pack.mjs 里的真名单（所以假包也受真名单约束），只把必需清单缩到假包有的这些。
const FAKE_OPTIONS = {
  required: [
    'package.json',
    'README.md', 'LICENSE', 'NOTICE',
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
    'docs/INSTALL.md',
    'docs/preview.svg',
    'skill/SKILL.md',
    'skill/taste/README.md',
    'skill/taste/looks.json',
    'locale/en.json',
    'locale/zh.json',
  ],
  requiredTrees: ['host/', 'locale/', 'skill/references/', 'skill/scripts/', 'skill/templates/'],
}

// 真名单不进仓库，这里用编出来的名字；公开账号名从 package.json 取。
const NAMES = ['boxseven', 'relay.sh', 'quietuser']
const PUBLIC = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).homepage
const OWNER = PUBLIC.split('/')[3]

const FAKE_PKG = {
  name: 'dsh-fake-board',
  version: '1.0.0',
  private: true,
  type: 'module',
  exports: {
    '.': './index.js',
    './client': './client.js',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
  },
  dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
}

function baseFiles() {
  return {
    'package.json': JSON.stringify(FAKE_PKG, null, 2) + '\n',
    'README.md': '# Sample\n', 'LICENSE': 'MIT\n', 'NOTICE': 'Third-party licenses\n',
    'index.js': 'export function apply() {}\n',
    'client.js': '// client entry\n',
    'cordis.patch.yml': "- insert:\n    - id: fake-board\n      name: 'dsh-fake-board'\n",
    'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>\n',
    'locale/en.json': JSON.stringify({ meta: { title: 'Fake board', description: 'A fake board for tests.', detail: 'docs/DETAIL.md' } }) + '\n',
    'locale/zh.json': JSON.stringify({ meta: { title: '假板子', description: '测试用的假板子。', detail: 'docs/DETAIL.zh.md' } }) + '\n',
    'docs/DETAIL.md': '![A frame with a red circle on it](preview.svg)\n',
    'docs/DETAIL.zh.md': '![画面上画着一个红圈](preview.svg)\n',
    'docs/preview.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="30"></svg>\n',
    'docs/INSTALL.md': '# 安装\n\n把包装上。\n',
    'skill/SKILL.md': '---\nname: fake-skill\ndescription: fake\n---\n\n# fake\n',
    'skill/taste/README.md': '# 口味档案\n',
    'skill/taste/looks.json': '{"_about": "fake"}\n',
    'host/store.js': 'export const store = 1\n',
    'skill/references/a.md': '# 参考\n',
    'skill/scripts/a.py': 'print(1)\n',
    'skill/templates/a.md': '# 模板\n',
  }
}

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
}

/** 造一个临时假包，可先改文件，再 audit；用完删掉。 */
function auditFixture(mutate = () => {}, names = []) {
  const dir = mkdtempSync(join(tmpdir(), 'pk-pack-test-'))
  try {
    writeTree(dir, baseFiles())
    mutate(dir)
    return auditPackage(dir, { ...FAKE_OPTIONS, names })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function addFile(root, rel, content = 'x\n') {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

function editFile(root, rel, change) {
  const path = join(root, rel)
  writeFileSync(path, change(readFileSync(path, 'utf8')))
}

function editJson(root, rel, change) {
  editFile(root, rel, (text) => {
    const data = JSON.parse(text)
    change(data)
    return JSON.stringify(data) + '\n'
  })
}

function leakErrors(report) {
  return report.errors.filter((item) => item.check === 'leaks')
}

test('handoff: 升级只接受写明的旧版本，其他版本停下', {skip:process.platform !== 'darwin'}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-upgrade-test-'))
  try {
    const setup = readFileSync(new URL('../dev/handoff/setup.mjs', import.meta.url), 'utf8')
    writeTree(dir, {
      'setup.mjs': setup.replace('@VERSION@', '0.4.2').replace('@PACKAGE_HASH@', createHash('sha256').update('fixture').digest('hex')),
      'dsh-clapperboard-0.4.2.tgz': 'fixture',
      'package.json': '{"name":"@deepseek-ai/dsh","version":"0.3.0-rc.2"}',
    })
    const run = (...args) => spawnSync(process.execPath, ['setup.mjs', ...args], {cwd:dir, encoding:'utf8', env:{HOME:dir, DSH_PROFILE_DIR:dir, DSH_INSTALL_DIR:dir}})
    assert.equal(JSON.parse(run('plan').stdout).action, 'ask-to-install')
    for (const version of ['0.4.0-beta.2','0.4.0-beta.3','0.4.0-beta.3.1','0.4.0-beta.1','0.4.2','0.4.3','0.4.4']) {
      addFile(dir, 'node_modules/dsh-clapperboard/package.json', JSON.stringify({name:'dsh-clapperboard',version}))
      const allowed = version==='0.4.3' || /beta\.(2|3|3\.1)$/.test(version)
      assert.equal(JSON.parse(run('plan').stdout).action, allowed ? 'ask-to-upgrade' : version==='0.4.2' ? 'check-enabled' : 'stop-existing')
      assert.equal(run('stage','--approved-upgrade').status, allowed ? 0 : 1)
      assert.equal(run('stage','--approved').status, 1)
    }
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('pack: 干净的假包能过全部检查', () => {
  const report = auditFixture()
  assert.deepEqual(report.errors, [])
  assert.equal(report.ok, true)
  assert.equal(report.files.length, Object.keys(baseFiles()).length)
})

test('pack: 允许名单——多出任何不在名单里的文件都红', () => {
  for (const rel of ['docs/design/PRIVATE.md', 'skill/tests/test_x.py', 'dev/pack.mjs', 'test/pack.test.js', 'client/src/00-head.js', 'skill/taste/someone.md', 'README.private.md', 'node_modules/popost/index.js', 'host/node_modules/popost/index.js']) {
    const report = auditFixture((root) => addFile(root, rel))
    assert.equal(report.ok, false, rel)
    assert.ok(
      report.errors.some((item) => item.check === 'allowlist' && item.message.includes(rel)),
      `${rel} 应报不在允许名单：${JSON.stringify(report.errors)}`,
    )
  }
})

test('pack: 允许名单——必需的文件或目录少了也红', () => {
  for (const rel of ['README.md', 'LICENSE', 'NOTICE']) {
    assert.ok(checkFileList([]).some(item => item.message.endsWith(`：${rel}`)))
  }
  const missingFile = auditFixture((root) => unlinkSync(join(root, 'docs/INSTALL.md')))
  assert.ok(missingFile.errors.some((item) => item.check === 'allowlist' && item.message.includes('docs/INSTALL.md')))

  const emptyTree = auditFixture((root) => unlinkSync(join(root, 'host/store.js')))
  assert.ok(emptyTree.errors.some((item) => item.check === 'allowlist' && item.message.includes('host/')))
})

test('pack: 禁用文件——rec.json / .env / __pycache__ / .DS_Store 各报一条', () => {
  const cases = [
    ['skill/templates/rec.json', '{"frames": 1}\n', 'rec.json'],
    ['skill/templates/.env', 'KEY=x\n', '.env'],
    ['skill/scripts/__pycache__/a.cpython-312.pyc', 'bytecode\n', '__pycache__'],
    ['host/.DS_Store', 'junk\n', '.DS_Store'],
  ]
  for (const [rel, content, label] of cases) {
    const report = auditFixture((root) => addFile(root, rel, content))
    assert.equal(report.ok, false, rel)
    assert.ok(
      report.errors.some((item) => item.check === 'forbidden-files' && item.message.includes(label) && item.message.includes(rel)),
      `${rel} 应报禁用文件：${JSON.stringify(report.errors)}`,
    )
  }
})

test('pack: 禁词——每个禁词出现在文本文件里都红（带文件:行）', () => {
  const cases = [
    ['/Users/someone/x', '/Users/'],
    ['在 boxseven 上实测过', 'boxseven'],
    ['BoxSeven 上跑过', 'BoxSeven'],
    ['~/bin/relay.sh ssh', 'relay.sh'],
    ['~/.agents/skills/foo/run.py', '外部技能'],
    ['.dsh/skills/foo', '外部技能'],
    ['.codex/skills/foo', '外部技能'],
    ['quietuser 的家目录', 'quietuser'],
    ['http://100.64.0.1:7850/', '100.x'],
    ['http://x/?token=AbCdEfGhIjKlMnOp1234', 'token='],
    ['sk-AbCdEfGhIjKlMnOpQrStUvWx', 'sk-'],
  ]
  for (const [text, needle] of cases) {
    const report = auditFixture((root) => editFile(root, 'docs/INSTALL.md', (s) => `${s}\n${text}\n`), NAMES)
    const hits = leakErrors(report)
    assert.ok(hits.length >= 1, `${needle} 应被扫出来：${JSON.stringify(report.errors)}`)
    assert.ok(
      hits.some((item) => item.message.includes('docs/INSTALL.md:') && item.message.includes(needle)),
      `${needle} 的报错要带文件和行号：${JSON.stringify(hits)}`,
    )
  }
})

test('pack: 仅放行当前公开仓 HTTPS URL，不豁免整份文档、其他仓或后续路径', () => {
  const url = PUBLIC, short = OWNER.slice(0, 5)
  const check = text => leakErrors(auditFixture(root => addFile(root, 'README.md', text), [short]))
  assert.deepEqual(check(`[链接](${url}/releases) "git+${url}.git" ${url}`), [])
  for (const text of [url + '-private', url + '/' + short, url + ' ' + short, OWNER, url.replace('github.com', 'private.org'), url + '?token=123456789012']) {
    assert.ok(check(text).length, text)
  }
})

test('pack: 禁词——正常的数字、占位符、别的词不误报', () => {
  const report = auditFixture((root) => editFile(root, 'docs/INSTALL.md', (s) => `${s}
进度 100% 的时候，token=… 只是占位符；sk-learn 不是密钥；mini 也不是机器名；本文不写任何人的家目录；relayXsh 不是名单里的名字。
`), NAMES)
  assert.deepEqual(leakErrors(report), [])
  assert.equal(report.ok, true)
})

test('pack: 禁词——文件名里有机器名也红', () => {
  const report = auditFixture((root) => addFile(root, 'skill/references/boxseven-notes.md', 'clean text\n'), NAMES)
  assert.ok(leakErrors(report).some((item) => item.message.includes('boxseven-notes.md') && item.message.includes('文件名')))
})

test('pack: 禁词表覆盖了任务书要求的每一类', () => {
  const ids = LEAK_PATTERNS.map((p) => p.id)
  for (const id of ['home-path', 'skill-path', 'tailnet-100', 'token', 'sk-key']) {
    assert.ok(ids.includes(id), `缺 ${id}`)
  }
})

test('pack: 名单——在仓库外，没有也能打包并说清没查，指错位置就停', () => {
  const home = mkdtempSync(join(tmpdir(), 'pk-names-'))
  try {
    const none = readPrivateNames({}, home)
    assert.deepEqual(none.names, [])
    assert.match(namesLine(none), /机器名和用户名没查/)
    assert.ok(namesLine(none).includes(none.path))
    // 没有名单时，名字不报，别的照报。
    const report = auditFixture((root) => editFile(root, 'docs/INSTALL.md', (s) => `${s}\nboxseven /Users/someone/x\n`))
    assert.equal(leakErrors(report).length, 1)

    addFile(home, '.config/clapperboard/private-names.txt', '# 机器\nboxseven\r\n\n  quietuser  \n')
    const found = readPrivateNames({}, home)
    assert.deepEqual(found.names, ['boxseven', 'quietuser'])
    assert.match(namesLine(found), /查了名单里的 2 个/)

    addFile(home, 'other.txt', 'relay.sh\n')
    assert.deepEqual(readPrivateNames({ CLAPPERBOARD_PRIVATE_NAMES: join(home, 'other.txt') }, home).names, ['relay.sh'])
    assert.throws(() => readPrivateNames({ CLAPPERBOARD_PRIVATE_NAMES: join(home, 'gone.txt') }, home), /gone\.txt/)
    addFile(home, 'empty.txt', '# 还没写\n')
    assert.match(namesLine(readPrivateNames({ CLAPPERBOARD_PRIVATE_NAMES: join(home, 'empty.txt') }, home)), /没查/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('pack: exports——指到不存在的文件、通配匹配不到都红', () => {
  const missing = auditFixture((root) => editJson(root, 'package.json', (pkg) => { pkg.exports['./extra'] = './nope.js' }))
  assert.ok(missing.errors.some((item) => item.check === 'exports' && item.message.includes('./nope.js')))

  const glob = auditFixture((root) => editJson(root, 'package.json', (pkg) => { pkg.exports['./locale/*.json'] = './locales/*.json' }))
  assert.ok(glob.errors.some((item) => item.check === 'exports' && item.message.includes('./locales/*.json')))

  const gone = auditFixture((root) => unlinkSync(join(root, 'client.js')))
  assert.ok(gone.errors.some((item) => item.check === 'exports' && item.message.includes('./client.js')))
})

test('pack: cordis.patch.yml / dsh.bundle.patch——缺文件或 name 对不上都红', () => {
  const noFile = auditFixture((root) => unlinkSync(join(root, 'cordis.patch.yml')))
  assert.ok(noFile.errors.some((item) => item.check === 'patch' && item.message.includes('cordis.patch.yml')))

  const wrongName = auditFixture((root) => editFile(root, 'cordis.patch.yml', (s) => s.replace('dsh-fake-board', 'some-other-pkg')))
  assert.ok(wrongName.errors.some((item) => item.check === 'patch' && item.message.includes('dsh-fake-board') && item.message.includes('some-other-pkg')))

  const wrongTarget = auditFixture((root) => editJson(root, 'package.json', (pkg) => { pkg.dsh.bundle.patch = './nope.yml' }))
  assert.ok(wrongTarget.errors.some((item) => item.check === 'patch' && item.message.includes('./nope.yml')))
})

test('pack: meta.detail——指的文件不在包里就红', () => {
  const missing = auditFixture((root) => editJson(root, 'locale/en.json', (d) => { d.meta.detail = 'docs/NOPE.md' }))
  assert.ok(missing.errors.some((item) => item.check === 'meta-detail' && item.message.includes('docs/NOPE.md')))

  const deleted = auditFixture((root) => unlinkSync(join(root, 'docs/DETAIL.md')))
  assert.ok(deleted.errors.some((item) => item.check === 'meta-detail' && item.message.includes('docs/DETAIL.md')))
})

test('pack: meta.detail——详情文档要恰好一行图，alt 要有字，图要在包里', () => {
  const extra = auditFixture((root) => editFile(root, 'docs/DETAIL.md', () => '# 标题\n\n![图](preview.svg)\n'))
  assert.ok(extra.errors.some((item) => item.check === 'meta-detail' && item.message.includes('恰好一行')))

  const noAlt = auditFixture((root) => editFile(root, 'docs/DETAIL.md', () => '![](preview.svg)\n'))
  assert.ok(noAlt.errors.some((item) => item.check === 'meta-detail' && item.message.includes('alt')))

  const noImage = auditFixture((root) => unlinkSync(join(root, 'docs/preview.svg')))
  assert.ok(noImage.errors.some((item) => item.check === 'meta-detail' && item.message.includes('docs/preview.svg')))
})

test('pack: meta——title / description 空了就红', () => {
  const report = auditFixture((root) => editJson(root, 'locale/en.json', (d) => { d.meta.title = ' '; d.meta.description = '' }))
  assert.ok(report.errors.some((item) => item.check === 'meta' && item.message.includes('title')))
  assert.ok(report.errors.some((item) => item.check === 'meta' && item.message.includes('description')))
})

test('pack: 允许名单函数本身——名单外的文件、缺的必需项都能单独测', () => {
  const errors = checkFileList(['package.json', 'index.js', 'dev/x.mjs'], FAKE_OPTIONS)
  assert.ok(errors.some((item) => item.message.includes('dev/x.mjs')))
  assert.ok(errors.some((item) => item.message.includes('docs/INSTALL.md')))

  const forbidden = checkForbiddenFiles(['package.json', 'skill/templates/rec.json', 'host/.DS_Store'])
  assert.equal(forbidden.filter((item) => item.check === 'forbidden-files').length, 2)
})
