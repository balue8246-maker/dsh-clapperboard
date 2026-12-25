// 高阶功能: off until he turns it on; the download can be stopped, goes on from where it broke, and is checked before it is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { BLENDER, createExtras } from '../host/extras.js'

const bytes = 'not really blender', sha256 = createHash('sha256').update(bytes).digest('hex')
const item = { ...BLENDER, size: bytes.length, sha256 }
const has = path => stat(path).then(() => true, () => false)

async function setup(t, { curl, version = `Blender ${item.version}`, own = [], ...more } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'cb-extra-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const calls = [], root = join(home, '.cache/clapperboard/blender')
  const run = async (command, args, { signal } = {}) => {
    const name = command.split('/').at(-1)
    calls.push([name, ...args])
    if (name === 'curl' && args.includes('-w')) return args.at(-1).includes('aliyun') ? '9000000' : '1000'
    if (name === 'curl') return (curl || (async out => writeFile(out, bytes)))(args[args.indexOf('-o') + 1], args.at(-1), signal)
    if (name === 'ditto') { const p = join(args[1], 'Contents/MacOS/Blender'); await mkdir(dirname(p), { recursive: true }); await writeFile(p, 'x'); await chmod(p, 0o755) }
    if (name === 'Blender') return version
    return ''
  }
  const make = (over = {}) => createExtras({ home, platform: 'darwin', arch: 'arm64', run, item, own, log: () => {}, ...more, ...over })
  const row = async (extras, call = extras.get()) => (await call).body.extras[0]
  return { home, root, calls, make, row, part: join(root, 'blender.dmg.part'), program: join(root, item.version, 'Blender.app/Contents/MacOS/Blender') }
}

test('off: nothing is downloaded, and the director is told who turns it on', async t => {
  const { make, row, calls } = await setup(t), extras = make()
  assert.equal((await row(extras)).state, 'off')
  assert.match(await extras.forDirector(), /没打开.*不找别的软件代替，也不自己装 Blender.*「模型」.*「高阶功能」.*说完就停下等他/)
  assert.equal(calls.length, 0)
})

test('on: the nearest of the three is asked first, the file is checked, the program is tried once, the download is thrown away', async t => {
  const { make, row, calls, part, program } = await setup(t), extras = make()
  const now = await row(extras, extras.set({ id: 'blender', on: true }))
  assert.equal(now.state, 'getting')
  await extras.settled()
  assert.deepEqual([(await row(extras)).state, await has(program), await has(part)], ['ready', true, false])
  const real = calls.filter(c => c[0] === 'curl' && !c.includes('-w'))
  assert.equal(real.length, 1)
  assert.match(real[0].at(-1), /aliyun/)
  assert.ok(calls.some(c => c[0] === 'hdiutil' && c[1] === 'detach'), 'the disk image does not stay on his desktop')
  assert.match(await extras.forDirector(), /已打开/)
  const before = calls.length
  await extras.set({ id: 'blender', on: false })
  assert.equal((await row(extras)).installed, true, 'off keeps it: on again costs nothing')
  assert.equal((await row(extras, extras.set({ id: 'blender', on: true }))).state, 'ready')
  assert.equal(calls.length, before)
  assert.deepEqual([(await row(extras, extras.remove({ id: 'blender' }))).state, await has(program)], ['off', false])
})

test('the network breaks: what is there is kept, and pressing again goes on from it, also after a restart', async t => {
  let broken = true
  const { make, row, part } = await setup(t, { curl: async out => { await writeFile(out, broken ? bytes.slice(0, 5) : bytes); if (broken) throw new Error('curl 28') } })
  const extras = make()
  await extras.set({ id: 'blender', on: true })
  await extras.settled()
  const cut = await row(extras)
  assert.equal(cut.state, 'stopped')
  assert.match(cut.say, /接着下/)
  assert.equal(await readFile(part, 'utf8'), bytes.slice(0, 5))
  const later = make()
  assert.equal((await row(later)).state, 'stopped', 'a new start does not download by itself')
  broken = false
  await later.set({ id: 'blender', on: true })
  await later.settled()
  assert.equal((await row(later)).state, 'ready')
})

test('a wrong file is not installed and not kept', async t => {
  const { make, row, part, program, calls } = await setup(t, { curl: async out => writeFile(out, 'x'.repeat(bytes.length)) })
  const extras = make()
  await extras.set({ id: 'blender', on: true })
  await extras.settled()
  assert.match((await row(extras)).say, /文件不对/)
  assert.deepEqual([await has(part), await has(program), calls.some(c => c[0] === 'hdiutil')], [false, false, false])
})

test('a program that does not run here is not called ready', async t => {
  const { make, row, program, root } = await setup(t, { version: '' }), extras = make()
  await extras.set({ id: 'blender', on: true })
  await extras.settled()
  assert.match((await row(extras)).say, /打不开/)
  assert.equal(await has(program), false)
  assert.deepEqual((await readdir(root)).filter(n => n.startsWith('new-')), [])
})

test('turned off half way: it stops at once and leaves nothing behind', async t => {
  const { make, row, part } = await setup(t, { curl: (out, _url, signal) => writeFile(out, bytes.slice(0, 5)).then(() => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))))) })
  const extras = make()
  await extras.set({ id: 'blender', on: true })
  while (!await has(part)) await new Promise(go => setTimeout(go, 5))
  assert.equal((await row(extras)).got, 5)
  assert.equal((await row(extras, extras.set({ id: 'blender', on: false }))).state, 'off')
  assert.equal(await has(part), false)
})

test('he has Blender already: on without a download; turned off, it is off, and his own is never deleted', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cb-own-')), his = join(dir, 'Blender')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(his, 'x'); await chmod(his, 0o755)
  const { make, row, calls } = await setup(t, { own: [his] }), extras = make()
  assert.deepEqual([(await row(extras)).state, (await row(extras)).own], ['ready', true])
  assert.equal((await row(extras, extras.set({ id: 'blender', on: false }))).state, 'off')
  await extras.remove({ id: 'blender' })
  assert.equal(await has(his), true)
  assert.equal((await row(extras, extras.set({ id: 'blender', on: true }))).state, 'ready')
  assert.equal(calls.length, 0)
})

test('an Intel Mac is told why, a computer that is no Mac has no such switch, and another name is refused', async t => {
  const { make, row } = await setup(t), intel = make({ arch: 'x64' })
  const said = await row(intel, intel.set({ id: 'blender', on: true }))
  assert.deepEqual([said.state, said.again], ['stopped', false])
  assert.match(said.say, /M 系列/)
  assert.deepEqual((await make({ platform: 'linux' }).get()).body.extras, [])
  assert.equal((await intel.set({ id: 'other', on: true })).status, 400)
  assert.equal((await intel.set({ id: 'blender' })).status, 400)
})

test('the version is written once for the host and the checks; the shot program looks in the same place', () => {
  const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')
  assert.ok(BLENDER.urls.every(u => u.includes(BLENDER.version)))
  assert.match(read('skill/scripts/product_shot.py'), new RegExp(`blender/${BLENDER.version.replaceAll('.', '\\.')}/|${BLENDER.version.replaceAll('.', '\\.')}|local\\.blender`))
})

test('the panel: the size stands there before he presses; one press asks for it; how far it is, and the way on when it broke', async () => {
  const { mountClient } = await import('./mount.js')
  const x = { id: 'blender', on: false, size: 359925342, disk: 953e6, installed: false, own: false, state: 'off' }
  const show = async (over, then = over) => { const page = mountClient({ answers: { extras: { extras: [{ ...x, ...over }] }, 'extras.set': { extras: [{ ...x, ...then }] }, 'extras.remove': { extras: [x] } } }); return page.show('Extras', {}) }
  const off = await show({}, { on: true, state: 'getting', step: 'download', got: 120e6 })
  assert.match(off.text, /高阶功能.*产品镜头不走样.*要下载 Blender，约 360 兆，装好占 950 兆/s)
  assert.match((await show({ on: true, state: 'getting', step: 'download', got: 120e6 })).text, /已下载 120 \/ 360 兆，可以先关掉这里/)
  assert.match((await show({ on: true, state: 'stopped', say: '上次没下完。接着下，会从断的地方继续。', again: true })).text, /接着下/)
  const kept = await show({ installed: true })
  assert.match(kept.text, /已经下好，再打开不用重下/)
  await kept.press('删掉，腾出 950 兆')
  assert.deepEqual(kept.sent.map(s => s.path), ['extras.remove'])
})

test('a computer that cannot be checked still shows the switch', async () => {
  const { mountClient } = await import('./mount.js')
  const x = { id: 'blender', on: false, size: 359925342, disk: 953e6, installed: false, own: false, state: 'off' }
  const page = mountClient({ answers: { extras: { extras: [x] }, models: () => { throw Error('timeout') } } })
  const panel = await page.show('ModelsPanel', { close() {} })
  assert.match(panel.text, /高阶功能.*产品镜头不走样/s)
})

test('every sentence the host can say about a download stands in Chinese on a Chinese page', async () => {
  const { mountClient } = await import('./mount.js')
  const host = readFileSync(new URL('../host/extras.js', import.meta.url), 'utf8').split('/** One line for the director')[0]
  const said = [...host.matchAll(/'([^'\n]*[\u4e00-\u9fff][^'\n]*。)'/g)].map(m => m[1])
  assert.ok(said.length >= 7, said.join('\n'))
  for (const say of said) {
    const x = { id: 'blender', on: true, size: 359925342, disk: 953e6, installed: false, own: false, state: 'stopped', say, again: true }
    const shown = (await mountClient({ answers: { extras: { extras: [x] } } }).show('Extras', {})).text
    assert.ok(shown.includes(say), say + ' → ' + shown)
  }
})
