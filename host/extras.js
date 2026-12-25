// 高阶功能: abilities that need a big program of their own. Off until he turns one on; only then is it downloaded.
// Small one-time downloads (the depth model, the people models) stay automatic: a switch in front of them would only be in the way.
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { access, constants, mkdir, mkdtemp, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const catalog = JSON.parse(readFileSync(new URL('../skill/scripts/capabilities.json', import.meta.url), 'utf8'))
const { version } = catalog.capabilities['local.blender']
const file = `blender-${version}-macos-arm64.dmg`, at = `release/Blender${version.split('.').slice(0, 2).join('.')}/${file}`
/** The one program so far. The same bytes from any of the three: the checksum is the one blender.org publishes. */
export const BLENDER = Object.freeze({
  id: 'blender', version, size: 359925342, disk: 953e6,
  sha256: '06033f8b57a87dc29cd93ad0046cb9b8aabfdcc7f03414bf31d652670da7288f',
  urls: ['https://download.blender.org/', 'https://mirrors.tuna.tsinghua.edu.cn/blender/', 'https://mirrors.aliyun.com/blender/'].map(base => base + at),
})
const NEEDS = 1.6e9      // the download and the program side by side, and a little air
const SAY = {
  net: '没下完，多半是网络断了。接着下，会从断的地方继续。',
  left: '上次没下完。接着下，会从断的地方继续。',
  sum: '下回来的文件不对，没有装。再下一次。',
  disk: '磁盘放不下，要空出约 1.6 GB。',
  run: '装好了，但在这台电脑上打不开。',
  chip: '只有 M 系列芯片的 Mac 能自动装。',
  put: '没装成，再试一次。',
}
const problem = code => Object.assign(new Error(code), { code })
const ok = body => ({ status: 200, body })

/** Runs a program to its end. Its output comes back; a code other than 0 is an error, and so is being stopped. */
function runProgram(command, args, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { signal, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', data => { out = (out + data).slice(-4000) })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve(out) : reject(Object.assign(new Error(`${command} ${code}`), { exit: code })))
  })
}

export function createExtras({ home = homedir(), platform = process.platform, arch = process.arch, run = runProgram, item = BLENDER,
  own = ['/Applications/Blender.app/Contents/MacOS/Blender'], log = console.warn } = {}) {
  const config = join(home, '.config/codetovideo'), switches = join(config, 'extras.json')
  const root = join(home, '.cache/clapperboard/blender'), folder = join(root, item.version)
  const program = join(folder, 'Blender.app/Contents/MacOS/Blender'), part = join(root, 'blender.dmg.part'), busy = join(root, 'getting.pid')
  let job = null, issue = ''

  const there = path => access(path, constants.X_OK).then(() => true, () => false)
  const weight = path => stat(path).then(s => s.size, () => 0)
  const wanted = async () => { try { return JSON.parse(await readFile(switches, 'utf8'))[item.id] } catch { return undefined } }
  const mine = async () => { for (const path of own) if (await there(path)) return path; return null }

  async function want(on) {
    let all = {}
    try { all = JSON.parse(await readFile(switches, 'utf8')) } catch {}
    await mkdir(config, { recursive: true, mode: 0o700 })
    const tmp = `${switches}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify({ ...all, [item.id]: on }) + '\n', { mode: 0o600 })
    await rename(tmp, switches)
  }

  // Another DSH on this computer may be the one downloading.
  async function other() {
    const pid = Number(await readFile(busy, 'utf8').catch(() => 0))
    if (!pid || pid === process.pid) return false
    try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
  }

  async function row() {
    const got = await there(program), had = got ? null : await mine(), wish = await wanted()
    // He had Blender before there was a switch: it goes on working, and the switch says so.
    const on = wish ?? !!had, base = { id: item.id, on, size: item.size, disk: item.disk, installed: got, own: !!had }
    if (!on) return { ...base, state: 'off' }
    if (got || had) return { ...base, state: 'ready' }
    if (job) return { ...base, state: 'getting', step: job.step, got: Math.min(item.size, await weight(part)) }
    if (await other()) return { ...base, state: 'getting', step: 'download', got: Math.min(item.size, await weight(part)) }
    return { ...base, state: 'stopped', say: SAY[issue || 'left'], again: issue !== 'chip' }
  }

  // The nearest of the three, by asking each for its first megabytes at once.
  async function nearest(signal) {
    const speeds = await Promise.all(item.urls.map(url => run('/usr/bin/curl', ['-fsSL', '--proto', '=https', '-r', '0-2999999', '-m', '6', '-o', '/dev/null', '-w', '%{speed_download}', url], { signal })
      .then(Number, () => 0)))
    signal.throwIfAborted()
    return item.urls.map((url, i) => [url, speeds[i] || 0]).sort((a, b) => b[1] - a[1]).map(([url]) => url)
  }

  async function sum(path) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex')
  }

  async function download(signal) {
    if (await weight(part) > item.size) await rm(part, { force: true })
    if (await weight(part) < item.size) {
      for (const url of await nearest(signal)) {
        await run('/usr/bin/curl', ['-fsSL', '--proto', '=https', '--connect-timeout', '15', '--speed-limit', '30000', '--speed-time', '30', '-C', '-', '-o', part, url], { signal })
          .catch(e => { signal.throwIfAborted(); log(`[clapperboard] blender: ${e.message}`) })
        if (await weight(part) >= item.size) break
      }
    }
    if (await weight(part) < item.size) throw problem('net')
    job.step = 'install'
    if (await sum(part) !== item.sha256) { await rm(part, { force: true }); throw problem('sum') }
  }

  async function install(signal) {
    const mount = await mkdtemp(join(tmpdir(), 'cb-blender-')), staged = join(root, `new-${randomUUID()}`)
    try {
      await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, part], { signal })
      try { await run('/usr/bin/ditto', [join(mount, 'Blender.app'), join(staged, 'Blender.app')], { signal }) }
      finally { await run('/usr/bin/hdiutil', ['detach', '-force', mount]).catch(e => log(`[clapperboard] blender: ${e.message}`)) }
      const said = await run(join(staged, 'Blender.app/Contents/MacOS/Blender'), ['--background', '--factory-startup', '--version'], { signal }).catch(e => { signal.throwIfAborted(); return e.message })
      if (!said.includes(`Blender ${item.version}`)) throw problem('run')
      await rm(folder, { recursive: true, force: true })
      await rename(staged, folder)
      await rm(part, { force: true })
    } finally {
      await rm(staged, { recursive: true, force: true })
      await rm(mount, { recursive: true, force: true }).catch(() => {})
    }
  }

  function start() {
    const stop = new AbortController(), mineNow = { stop, step: 'download' }
    job = mineNow
    issue = ''
    mineNow.done = (async () => {
      try {
        await mkdir(root, { recursive: true })
        const disk = await statfs(root)
        if (disk.bavail * disk.bsize < NEEDS - await weight(part)) throw problem('disk')
        await writeFile(busy, String(process.pid))
        await download(stop.signal)
        await install(stop.signal)
      } catch (e) {
        if (stop.signal.aborted) await rm(part, { force: true })
        else { issue = SAY[e.code] ? e.code : 'put'; log(`[clapperboard] blender: ${e.stack || e}`) }
      } finally {
        await rm(busy, { force: true }).catch(() => {})
        if (job === mineNow) job = null
      }
    })()
  }
  async function halt() {
    const now = job
    if (!now) return
    now.stop.abort()
    await now.done
  }

  // One press at a time: on, off and delete each start from what the last one left.
  let turn = Promise.resolve()
  const inTurn = work => (...args) => (turn = turn.then(() => work(...args), () => work(...args)))

  async function set({ id, on } = {}) {
    if (id !== item.id || typeof on !== 'boolean') return { status: 400, body: { error: 'bad_extra' } }
    if (!on) { await want(false); await halt(); issue = ''; return get() }
    await want(true)
    if (job || await there(program) || await mine() || await other()) return get()
    if (platform !== 'darwin' || arch !== 'arm64') issue = 'chip'
    else start()
    return get()
  }
  async function remove({ id } = {}) {
    if (id !== item.id) return { status: 400, body: { error: 'bad_extra' } }
    await want(false)
    await halt()
    await rm(root, { recursive: true, force: true })
    return get()
  }
  async function get() { return ok({ extras: platform === 'darwin' ? [await row()] : [] }) }

  /** One line for the director: what is on, and that he, not the director, is the one who turns it on. */
  async function forDirector() {
    if (platform !== 'darwin') return ''
    const { state } = await row()
    return state === 'ready' ? '高阶功能：「产品镜头不走样」已打开。瓶子、包装、标签不能错的镜头照 references/product.md 做。'
      : state === 'getting' ? '高阶功能：「产品镜头不走样」正在下载，还不能用，先做别的镜头。'
      : '高阶功能：「产品镜头不走样」没打开。这部片有标签、瓶形不能错的镜头时，它是唯一的做法：不找别的软件代替，也不自己装 Blender。先不动手，直接对他说一句「标签要一个字不差，得先打开一样东西：板子左下角「模型」，拉到最下面的「高阶功能」，打开「产品镜头不走样」，要下载约 360 兆，好了跟我说一声」，说完就停下等他。片里还有别的镜头，就先做别的。没有这种镜头，不用提它。'
  }
  return { get, set: inTurn(set), remove: inTurn(remove), forDirector, settled: () => job?.done }
}
