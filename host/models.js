// Machine-wide model settings. Only doctor decides capability and credential availability.
import { readFileSync } from 'node:fs'
import { chmod, link, lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFilmJSON } from './work.js'

const catalog = JSON.parse(readFileSync(new URL('../skill/scripts/capabilities.json', import.meta.url), 'utf8'))
const copy = {
  'img.gen': ['出图', '没有它，导演做不出新画面'],
  'img.ref': ['改图', '不能照着参考图改画面'],
  'vid.i2v': ['让图片动起来', '不能把选好的图拍成视频'],
  'vid.flf': ['指定开头和结尾', '不能指定视频从哪张图变到哪张图'],
  'vid.t2v': ['按文字拍视频', '要先准备图片才能拍视频'],
  'aud.music': ['配乐', '需要自己提供音乐'],
  'aud.sfx': ['音效', '需要自己提供声音素材'],
  'aud.tts': ['配音', '需要自己录旁白'],
  asr: ['把语音转成文字', '不能自动听写对白'],
}
const local = [
  ['uv', 'uv', '到 astral.sh/uv 安装 uv，再重开应用。', 'local.python'],
  ['ffmpeg', 'ffmpeg', '到 ffmpeg.org 下载并安装完整版。', 'local.ffmpeg'],
  ['text', '中文字体', '请在系统字体册里安装中文字体。', 'local.text'],
  ['chrome', 'Chrome（只在录界面时需要）', '到 google.com/chrome 安装 Chrome。'],
  ['blender', 'Blender（做三维画面时用）', '到 blender.org 安装 Blender。', 'local.blender'],
  ['node', 'Node.js', '到 nodejs.org 安装长期支持版。', 'local.node'],
  ['codex', 'Codex（也可以用来出图）', '请安装 Codex 并登录。', 'local.codex'],
]
const unique = xs => [...new Set(xs)]
// Accepted by all routes, not necessarily authorized for every model.
export function mainKey(adapters) {
  if (adapters.some(a => a.env_all?.length)) return null
  const lists = adapters.map(a => a.env || [])
  return lists[0]?.find(key => lists.every(list => list.includes(key))) ?? null
}
const providers = new Map()
const adapterInfo = new Map()
const variables = new Map()
const gatewayKeys = new Set(['MOPASS_API_KEY', 'MOPASS_IMAGE_AUTH', 'MOPASS_VIDEO_AUTH'])
for (const [id, p] of Object.entries(catalog.providers)) {
  for (const [aid, ad] of Object.entries(p.adapters)) {
    adapterInfo.set(aid, { ...ad, provider: id, name: p.name.split('（')[0].trim().replace(' 网关', '') })
  }
  const adapters = Object.values(p.adapters).filter(a => a.status !== 'catalog' && (a.env?.length || a.env_all?.length))
  if (!adapters.length) continue
  const main = mainKey(adapters)
  const all = unique(adapters.flatMap(a => [...(a.env || []), ...(a.env_all || [])]))
  const vars = (main ? [main, ...all.filter(key => key !== main)] : all)
    .filter(key => key !== 'MOPASS_BASE_URL' && (id === 'mopass') === gatewayKeys.has(key))
  for (const key of vars) variables.set(key, id)
  const name = p.name.split('（')[0].trim().replace(' 网关', '')
  const where = p.key_url ? `去 ${p.key_url} 申请密钥。` : '请向公司管理员申请密钥。'
  providers.set(id, { id, name, gives: unique(adapters.flatMap(a => a.caps)), vars, main, where })
}

async function info(path) {
  try { return await lstat(path, { bigint: true }) } catch (e) { if (e.code !== 'ENOENT') throw e }
}

// link publishes only if absent; rename replaces only our own per-variable file.
async function atomic(path, data, createOnly = false) {
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' })
    if (createOnly) {
      try { await link(tmp, path) } catch (e) { if (e.code !== 'EEXIST') throw e }
    } else await rename(tmp, path)
  } finally {
    await unlink(tmp).catch(e => { if (e.code !== 'ENOENT') throw e })
  }
}

const replies = new Map([
  ['ok', '密钥能用。'], ['bad_key', '对方没接受这把密钥，请检查密钥和权限。'],
  ['skip', '这家不提供免费检查，暂时不能确认密钥能不能用。'],
  ['down', '没连上，请检查网络后再试。'],
])
const error = (status, error) => ({ status, body: { error } })
const success = body => ({ status: 200, body })

// Read only tiny fixed-name records. Bound concurrency and don't hold up settings
// for disconnected film volumes. Doctor's expensive machine check remains cached.
async function filmAccess(store, report) {
  const latest = new Map()
  if (!store || !Object.keys(report?.tags || {}).length) return latest
  const films = await store.listFilms().catch(() => [])
  await Promise.all(films.map(async film => {
    if (typeof film?.dir !== 'string' || !film.dir) return
    const rows = await readFilmJSON(join(film.dir, 'gen/.mopass-access.json'))
    for (const { cap, adapter, alternative } of report.caps) {
      const row = rows?.[cap]
      if (row?.tag && row.tag === report.tags[adapter || alternative] && typeof row.denied === 'boolean' &&
          Number.isSafeInteger(row.at) && row.at <= Date.now() && row.at > (latest.get(cap)?.at || 0)) latest.set(cap, row)
    }
  }))
  return latest
}

export function createModels({ runner, store, home = homedir(), ttl = 30_000, platform = process.platform }) {
  if (!['darwin', 'linux'].includes(platform)) {
    const unsupported = platform === 'win32' ? '这一版只支持 Mac。这台电脑是 Windows，暂时用不了。' : '这一版只支持 Mac。这台电脑暂时用不了。'
    const reject = async () => error(409, 'unsupported')
    return { get: async () => success({ ready:false, unsupported, abilities:[], providers:[], local:[] }),
      summary: async () => `能力：${unsupported}`, key:reject, route:reject, test:reject }
  }
  const dir = join(home, '.config/codetovideo')
  const config = join(dir, 'config.json')
  const panel = join(dir, 'panel')
  const file = key => join(panel, key + '.json')
  const tested = new Map()
  let cache, revision, configStamp

  async function doctor(probe) {
    const extra = probe ? ['--probe', '--probe-provider', probe] : []
    const keyVars = probe ? providers.get(probe).vars : [...variables.keys()]
    const result = await runner.run({ script: 'doctor.py', home, keyVars, args: ['--json', '-', ...extra] })
    if (result.error === 'uv_missing') return null
    if (!result.ok) throw new Error('doctor_failed')
    return JSON.parse(result.stdout)
  }

  // Atomic publish/unlink changes the directory even in a second DSH process.
  async function refresh() {
    const stamp = (await info(panel))?.mtimeNs
    const changed = (await info(config))?.mtimeNs
    if (changed !== configStamp) { configStamp = changed; cache = null }
    if (stamp !== revision) {
      revision = stamp
      cache = null
      tested.clear()
    }
    if (!cache || cache.expires <= Date.now()) {
      const entry = { expires: Date.now() + ttl, report: doctor() }
      cache = entry
      entry.report.catch(() => { if (cache === entry) cache = null })
    }
    return cache.report
  }

  async function status() {
    const report = await refresh()
    const mopassConfigured = report?.mopassConfigured === true
    const access = mopassConfigured ? await filmAccess(store, report) : new Map()
    const caps = new Map(report?.caps.map(c => [c.cap, c]))
    const abilities = Object.entries(catalog.capabilities).filter(([, c]) => !c.local).map(([id, c]) => {
      const row = caps.get(id)
      const [name, lacking] = copy[id] || [c.name, '暂时不能用这项能力。']
      const must = row ? row.level === '必配' : catalog.films.promo.required.includes(id)
      const event = access.get(id)
      if (row?.state === '缺' && row.limited) {
        const target = unique(row.limited.map(a => adapterInfo.get(a)?.name).filter(Boolean)).join('、') || '指定的服务'
        const alt = adapterInfo.get(row.alternative)
        const switchTo = alt?.caps.includes(id) && alt.status !== 'catalog' && !event?.denied && (alt.provider !== 'mopass' || mopassConfigured)
          ? { adapter: row.alternative, name: alt.name } : null
        return { id, name, must, state:'missing', via:null,
          lacking:`这台电脑的配置把${name}指给了${target}，${target}现在用不了` + (switchTo ? `；${switchTo.name}可以用。` : '。'),
          ...(switchTo && { switchTo }) }
      }
      if (row?.via === 'mopass' && !mopassConfigured) return { id, name, must, state:'missing', via:null, lacking }
      if (row?.via === 'mopass' && event?.denied) {
        const kind = id.startsWith('img.') ? '出图' : '视频'
        return { id, name, must, state: 'denied', via: 'mopass', at: new Date(event.at).toISOString(),
          lacking: `这把 Mopass 密钥没有开通${kind}模型。请向管理员申请开通，或在「模型」里另填一把${kind}专用密钥。` }
      }
      const state = row?.state === '有' ? 'ok' : row?.state === '部分' ? 'partial' : 'missing'
      return { id, name, must, state, via: Object.hasOwn(catalog.providers, row?.via) ? row.via : null, lacking }
    })
    const tools = local.filter(([id]) => report || id === 'uv').map(([id, name, hint, cap]) => {
      const ok = id === 'chrome' ? !!report.chrome : caps.get(cap)?.state === '有'
      return { id, name, ok, say: ok ? '' : hint }
    })
    const list = await Promise.all([...providers.values()].map(async ({ vars, main, ...p }) => {
      const keys = await Promise.all(vars.map(async key => {
        const source = report?.sources[key]
        const meta = source === 'panel' || !report ? await info(file(key)) : null
        const from = ['env', 'file'].includes(source) ? source : meta ? 'panel' : null
        return { var: key, main: key === main, set: !!from, from, at: meta ? new Date(Number(meta.mtimeMs)).toISOString() : null }
      }))
      const blocked = p.id === 'mopass' && !mopassConfigured
      return { ...p, keys, ...(blocked && { blocked: report ? 'no_endpoint' : 'uv_missing' }), tested: blocked ? null : tested.get(p.id) || null }
    }))
    return { ready: report?.exit === 0 && !abilities.some(a => a.must && ['denied','missing'].includes(a.state)), abilities, providers: list, local: tools }
  }

  async function key(body) {
    const { var: name, value } = body || {}
    if (!variables.has(name)) return error(400, 'bad_var')
    const remove = value === '' || value === null
    if (!remove && (typeof value !== 'string' || !value.trim() || [...value].length > 4096 ||
        /[\0\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/.test(value))) return error(400, 'bad_value')
    const existing = await info(panel)
    if (existing && !existing.isDirectory()) throw new Error('invalid_panel')
    // A stale page must not create a hidden fallback under a machine credential.
    const report = await refresh()
    if (!remove && variables.get(name) === 'mopass' && report?.mopassConfigured !== true) {
      return report ? error(409, 'no_endpoint') : error(503, 'uv_missing')
    }
    if (['env', 'file'].includes(report?.sources[name])) return success(await status())
    if (remove) {
      await unlink(file(name)).catch(e => { if (e.code !== 'ENOENT') throw e })
    } else {
      await mkdir(panel, { recursive: true, mode: 0o700 })
      await chmod(panel, 0o700)
      // gen.py requires a config, but an empty routes map enables its live default_order.
      if (!await info(config)) await atomic(config, { routes: {} }, true)
      await atomic(file(name), { value })
    }
    cache = null
    tested.clear()
    return success(await status())
  }

  async function test(body) {
    const id = body?.provider
    if (!providers.has(id)) return error(404, 'no_provider')
    const report = await refresh()
    if (!report) return error(503, 'uv_missing')
    if (id === 'mopass' && report.mopassConfigured !== true) return error(409, 'no_endpoint')
    if (!providers.get(id).vars.some(k => report.sources[k])) return error(409, 'no_key')
    const before = revision
    const result = await doctor(id)
    if (!result) return error(503, 'uv_missing')
    if (result.probe === 'no_endpoint') { cache = null; tested.delete(id); return error(409, 'no_endpoint') }
    if (result.probe === 'no_key') return error(409, 'no_key')
    const say = id === 'mopass' && result.probe === 'ok' ? '已读取模型列表，未验证生成功能。' : replies.get(result.probe) || '对方暂时没法确认，请稍后再试。'
    const answer = { ok: result.probe === 'ok', say, at: new Date().toISOString() }
    const current = before === (await info(panel))?.mtimeNs
    if (current) tested.set(id, answer)
    return success(answer)
  }

  async function route({ cap, adapter } = {}) {
    if (!Object.hasOwn(catalog.capabilities, cap) || !adapterInfo.get(adapter)?.caps.includes(cap)) return error(400, 'bad_route')
    const conflict = () => error(409, 'route_changed')
    // Acquire an exclusive lock shared between instances, recheck the suggested
    // route and snapshot the exact bytes before touching the existing config.
    const lock = config + '.switching'
    try { await writeFile(lock, '', { flag:'wx', mode:0o600 }) } catch (e) {
      return e.code === 'EEXIST' ? conflict() : error(500, 'route_failed')
    }
    try {
      if (!(await info(config))?.isFile()) return conflict()
      const raw = await readFile(config, 'utf8')
      const cfg = JSON.parse(raw)
      if (!Array.isArray(cfg.routes?.[cap]) || !cfg.routes[cap].length) return conflict()
      cache = null
      const row = (await status()).abilities.find(a => a.id === cap)
      if (row?.switchTo?.adapter !== adapter || await readFile(config, 'utf8') !== raw) return conflict()
      await writeFile(`${config}.${randomUUID()}.bak`, raw, { flag:'wx', mode:0o600 })
      cfg.routes[cap] = [adapter]
      await atomic(config, cfg)
      cache = null
      return success(await status())
    } catch { return error(500, 'route_failed') }
    finally { await unlink(lock).catch(() => {}) }
  }

  async function summary() {
    try {
      const { abilities, local } = await status()
      const names = state => abilities.filter(a => a.state === state).map(a => a.name).join('、')
      // What a film cannot be made without is "缺"; an ability only some films use (turning speech into text) is not
      // something to stop for or to send the owner off to configure before the first cut.
      const lack = must => abilities.filter(a => a.state === 'missing' && !!a.must === must).map(a => a.name).join('、')
      const missing = [lack(true), ...local.filter(l => !l.ok && ['uv', 'text', 'ffmpeg'].includes(l.id)).map(l => l.name)].filter(Boolean)
      const spare = lack(false)
      const partial = names('partial'), denied = names('denied')
      const routes = abilities.filter(a => a.switchTo).map(a => a.lacking).join('')
      return '能力：有' + (names('ok') || '（暂无）') + (partial ? `；部分可用：${partial}` : '') +
        (routes ? `；${routes}` : '') + (denied ? `；Mopass 密钥被拒：${denied}，请管理员开通或补专用密钥，先别重试` : '') +
        (missing.length ? `；缺：${missing.join('、')}` : '') + (missing.length || partial || denied ? '，请负责人在板子的『模型』里配。' : '。') +
        (spare ? `没配、但不配也能做片：${spare}（这部片真用到时再请他配，现在不用停下、不用让他去配）。` : '')
    } catch { return '能力：暂时查不到，请负责人在板子的『模型』里检查。' }
  }
  return { get: async () => success(await status()), key, route, test, summary }
}
