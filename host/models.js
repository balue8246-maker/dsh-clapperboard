// Machine-wide model settings. Only doctor decides capability and credential availability.
import { readFileSync } from 'node:fs'
import { chmod, link, lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFilmJSON } from './work.js'

const catalog = JSON.parse(readFileSync(new URL('../skill/scripts/capabilities.json', import.meta.url), 'utf8'))
// What each ability is to the owner (name, without, gain) and what each missing step is called (gaps) are written once,
// in the catalog: doctor.py, this panel and the reply of clapperboard_film all say the same.
const words = id => catalog.capabilities[id]?.owner
const local = [
  ['uv', 'uv', '到 astral.sh/uv 安装 uv，再重开应用。', 'local.python'],
  ['ffmpeg', 'ffmpeg', '到 ffmpeg.org 下载并安装完整版。', 'local.ffmpeg'],
  ['text', '中文字体', '请在系统字体册里安装中文字体。', 'local.text'],
  ['chrome', 'Chrome（只在录界面时需要）', '到 google.com/chrome 安装 Chrome。'],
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
// What the owner reads: 「Mopass 兼容网关（可选）」 in the catalog is simply Mopass to him (short_name in doctor.py).
const shortName = p => p.short || p.name.split('（')[0].trim()
const providers = new Map()
const adapterInfo = new Map()
const variables = new Map()
const gatewayKeys = new Set(['MOPASS_API_KEY', 'MOPASS_IMAGE_AUTH', 'MOPASS_VIDEO_AUTH'])
for (const [id, p] of Object.entries(catalog.providers)) {
  for (const [aid, ad] of Object.entries(p.adapters)) {
    adapterInfo.set(aid, { ...ad, provider: id, name: shortName(p) })
  }
  const adapters = Object.values(p.adapters).filter(a => a.status !== 'catalog' && (a.env?.length || a.env_all?.length))
  if (!adapters.length) continue
  const main = mainKey(adapters)
  const all = unique(adapters.flatMap(a => [...(a.env || []), ...(a.env_all || [])]))
  const vars = (main ? [main, ...all.filter(key => key !== main)] : all)
    .filter(key => key !== 'MOPASS_BASE_URL' && (id === 'mopass') === gatewayKeys.has(key))
  for (const key of vars) variables.set(key, id)
  const name = shortName(p)
  const where = p.key_url ? `去 ${p.key_url} 申请密钥。` : '密钥找给你网关地址的人要。'
  // checks: there is a free question to ask, so a key just saved is sent there once (probe_one in doctor.py).
  providers.set(id, { id, name, gives: unique(adapters.flatMap(a => a.caps)), vars, main, where, checks: !!p.probe && !p.probe.local_only })
}

const VIDEO_CAPS = ['vid.i2v', 'vid.flf', 'vid.t2v', 'vid.edit']
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const videoModel = x => typeof x === 'string' && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(x) && /^[A-Za-z0-9._:@/-]{1,160}$/.test(x.trim())
const builtInVideo = new Map([...adapterInfo].filter(([, ad]) => ad.status !== 'catalog' && ad.caps.some(c => VIDEO_CAPS.includes(c))))
const videoTemplates = new Map([['ark','ark:seedance'], ['dashscope','dashscope:happywan'], ['bach','bach:video'], ['h3','mopass:h3']])

// Keep custom endpoints and credentials out of the response. Only the bundled
// providers can accept a key in the panel, even when a custom engine names one.
function videoAdapters(cfg) {
  const adapters = new Map(builtInVideo)
  if (!record(cfg.custom_adapters)) return adapters
  for (const [aid, ad] of Object.entries(cfg.custom_adapters)) {
    if (adapterInfo.has(aid) || Object.hasOwn(catalog.providers, aid) || !/^[A-Za-z0-9._:-]+$/.test(aid) || !record(ad)) continue
    const template = builtInVideo.get(videoTemplates.get(ad.protocol))
    if (!template) continue
    // Match apply_custom_adapters in providers/common.py. The backend, not
    // the settings page, performs network checks on custom endpoints.
    const allowed = ['dashscope', 'bach'].includes(ad.protocol) ? VIDEO_CAPS : VIDEO_CAPS.slice(0, 3)
    const { model = template.model, caps = allowed, presets = [], outdir = aid.replaceAll(':', '-'),
      env = ad.protocol === 'bach' ? ['BACH_API_KEY'] : ['MOPASS_VIDEO_AUTH', 'MOPASS_API_KEY'] } = ad
    const label = ad.label || ad.name || aid
    if (!Array.isArray(caps) || !caps.length || !caps.every(c => allowed.includes(c))) continue
    if (!Array.isArray(presets) || ![label, model, ...presets].every(s => typeof s === 'string' && s.trim())) continue
    if (typeof outdir !== 'string' || !/^[A-Za-z0-9._-]+$/.test(outdir) || ['.', '..'].includes(outdir)) continue
    if ('base_url' in ad && (!('env' in ad) || typeof ad.base_url !== 'string' || !/^https:\/\/[^\s@?#]+$/.test(ad.base_url))) continue
    if (!Array.isArray(env) || !env.every(k => typeof k === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))) continue
    const provider = !ad.base_url && env.some(k => k.startsWith('MOPASS_')) ? 'mopass' : `custom:${aid}`
    if (ad.protocol === 'h3' && !ad.base_url && provider !== 'mopass') continue
    adapters.set(aid, { custom: true, provider, label, env, caps, model: model.trim(), presets })
  }
  return adapters
}

function videoLabel(aid, ad, providerName) {
  if (ad.custom) return ad.label || aid
  const engine = { seedance: 'Seedance', happywan: 'HappyWan', h3: 'MiniMax H3' }[aid.split(':')[1]]
  return engine ? `${providerName} · ${engine}` : providerName
}

function videoStatus(cfg, report) {
  const hasKey = k => Object.hasOwn(report?.sources || {}, k) && !!report.sources[k]
  const options = [...videoAdapters(cfg)].map(([adapter, ad]) => {
    const override = cfg.models?.[adapter], defaultModel = ad.model || ''
    const model = (typeof override === 'string' && override.trim()) || defaultModel
    const keyed = ad.env_all?.length ? ad.env_all.every(hasKey) : !ad.env?.length || ad.env.some(hasKey)
    return { adapter, provider: ad.provider, label: videoLabel(adapter, ad, ad.name), defaultModel, model, custom: model !== defaultModel,
      presets: unique([defaultModel, ...(Array.isArray(ad.presets) ? ad.presets : [])].filter(s => typeof s === 'string' && s)),
      caps: ad.caps.filter(c => VIDEO_CAPS.includes(c)), ready: keyed && (ad.provider !== 'mopass' || report?.mopassConfigured === true),
      isCustomAdapter: !!ad.custom }
  })
  const actual = report?.caps?.find(c => c.cap === 'vid.i2v')?.adapter
  let active = options.find(o => o.adapter === actual)
  const routes = cfg.routes?.['vid.i2v']
  if (!active && Array.isArray(routes)) for (const id of routes) {
    active = options.find(o => o.adapter === id || o.provider === id)
    if (active) break
  }
  active ||= options.find(o => o.ready) || options[0]
  if (!active) return null
  const { adapter, model, defaultModel, custom, label, ready } = active
  return { adapter, model, defaultModel, custom, label, ready, options }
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
// Which key it is, never the key: key_tag in skill/scripts/_env.py, the same way.
const keyTag = value => createHash('sha256').update('cb-gateway-key-v1:' + value.trim()).digest('hex')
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
      summary: async () => `能力：${unsupported}`, key:reject, gateway:reject, route:reject, video:reject, test:reject }
  }
  const dir = join(home, '.config/codetovideo')
  const config = join(dir, 'config.json')
  const panel = join(dir, 'panel')
  const file = key => join(panel, key + '.json')
  // The gateway's address as he confirmed it, which address each key belongs to, and every address he has confirmed:
  // { value, keys: { tag: address }, seen: [address] }.
  const address = file('MOPASS_BASE_URL')
  const tested = new Map()
  let cache, revision, configStamp, turn = Promise.resolve()
  // The address and the keys are one record: what changes it goes one at a time, each on what the last one left.
  const inTurn = work => (...args) => (turn = turn.then(() => work(...args), () => work(...args)))

  async function readConfig() {
    try {
      if (!(await info(config))?.isFile()) return {}
      const cfg = JSON.parse(await readFile(config, 'utf8'))
      return record(cfg) ? cfg : {}
    } catch { return {} }
  }

  async function doctor(probe, gateway) {
    const extra = probe ? ['--probe', '--probe-provider', probe] : gateway === undefined ? [] : ['--gateway=' + gateway]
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
    // Only a real generation can prove a refusal is over, and nobody retries while the board still says 「被拒」.
    // So a check that connects after the refusal lifts it; if nothing was opened, the next try writes it again.
    const recheck = tested.get('mopass')
    const refused = event => !!event?.denied && !(recheck?.ok && Date.parse(recheck.at) >= event.at)
    const caps = new Map(report?.caps.map(c => [c.cap, c]))
    const abilities = Object.entries(catalog.capabilities).filter(([, c]) => !c.local).map(([id, c]) => {
      const row = caps.get(id)
      const { name, without: lacking } = words(id) || { name: c.name, without: '暂时不能用这项能力。' }
      const must = row ? row.level === '必配' : catalog.films.promo.required.includes(id)
      const event = access.get(id)
      const gaps = row?.state === '缺' ? (row.gaps || []).filter(g => Object.hasOwn(catalog.gaps, g.step)) : []
      if (gaps.length || row?.state === '缺' && row.limited) {
        // doctor names every route that was asked for and the step it lacks; the panel gets the bare sentence too,
        // to say it in the owner's language.
        const alt = adapterInfo.get(row.alternative)
        const switchTo = alt?.caps.includes(id) && alt.status !== 'catalog' && !refused(event) && (alt.provider !== 'mopass' || mopassConfigured)
          ? { adapter: row.alternative, name: alt.name, ...(gaps.some(g => g.host && g.name === alt.name) && { here: true }) } : null
        return { id, name, must, state:'missing', via:null,
          lacking: [...gaps.map(g => g.say), ...(switchTo ? [switchTo.here ? `可以改用这台电脑上的 ${switchTo.name}` : `可以改用 ${switchTo.name}`] : [])].map(s => s + '。').join('') || lacking,
          gaps: gaps.map(({ step, provider, name, host, need }) => ({ step, provider, name, host, need, say: catalog.gaps[step].say, fix: catalog.gaps[step].fix })),
          how: unique(gaps.map(g => g.fix)),
          ...(switchTo && { switchTo }) }
      }
      if (row?.via === 'mopass' && !mopassConfigured) return { id, name, must, state:'missing', via:null, lacking }
      if (row?.via === 'mopass' && refused(event)) {
        const kind = id.startsWith('img.') ? '出图' : '视频'
        return { id, name, must, state: 'denied', via: 'mopass', at: new Date(event.at).toISOString(),
          lacking: `这把 Mopass 密钥没有开通${kind}模型。请找给你密钥的人开通，或在「模型」里另填一把${kind}专用密钥。` }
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
        return { var: key, main: key === main, set: !!from, ...(!from && report?.gateway?.held?.includes(key) && { held: true }), from, at: meta ? new Date(Number(meta.mtimeMs)).toISOString() : null }
      }))
      const blocked = p.id === 'mopass' && !mopassConfigured
      const { source = null, origin } = report?.gateway || {}
      return { ...p, keys, ...(p.id === 'mopass' && report && { gateway: { from: source, host: origin ? origin.replace('https://', '') : null } }),
        ...(blocked && { blocked: !report ? 'uv_missing' : source === 'env' ? 'bad_endpoint' : 'no_endpoint' }), tested: blocked ? null : tested.get(p.id) || null }
    }))
    return { ready: report?.exit === 0 && !abilities.some(a => a.must && ['denied','missing'].includes(a.state)), abilities, providers: list, local: tools,
      video: videoStatus(await readConfig(), report) }
  }

  async function folder() {
    const existing = await info(panel)
    if (existing && !existing.isDirectory()) throw new Error('invalid_panel')
    await mkdir(panel, { recursive: true, mode: 0o700 })
    await chmod(panel, 0o700)
    // gen.py requires a config, but an empty routes map enables its live default_order.
    if (!await info(config)) await atomic(config, { routes: {} }, true)
  }

  // Where the keys go. Nothing is saved until he has been shown the domain and sent it back (`confirm`): the page cannot
  // skip that, whatever it does. An address in the environment that started the app rules, so none is taken here then.
  async function gateway({ value, confirm } = {}) {
    if (typeof value !== 'string' || value.length > 300 || /[\0-\x1f\x7f]/.test(value.trim())) return error(400, 'gateway_bad')
    const report = await refresh()
    if (!report) return error(503, 'uv_missing')
    if (report.gateway?.source === 'env') return error(409, 'gateway_env')
    const plan = await doctor(null, value.trim())
    if (!plan) return error(503, 'uv_missing')
    if (plan.error) return error(400, plan.error)
    if (value.trim() && confirm !== plan.host) return success({ ask: { host: plan.host, sends: plan.sends, holds: plan.holds } })
    await folder()
    await atomic(address, plan.record)
    cache = null
    tested.clear()
    return success(await status())
  }

  async function key(body) {
    const { var: name, value, host } = body || {}
    if (!variables.has(name)) return error(400, 'bad_var')
    const remove = value === '' || value === null
    if (!remove && (typeof value !== 'string' || !value.trim() || [...value].length > 4096 ||
        /[\0\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/.test(value))) return error(400, 'bad_value')
    // A stale page must not create a hidden fallback under a machine credential.
    const report = await refresh()
    if (!remove && variables.get(name) === 'mopass' && report?.mopassConfigured !== true) {
      return report ? error(409, 'no_endpoint') : error(503, 'uv_missing')
    }
    const origin = variables.get(name) === 'mopass' && report?.gateway?.origin
    // He typed it for the address on his screen; another window may have changed that one since.
    if (!remove && origin && host !== origin.replace('https://', '')) return error(409, 'gateway_moved')
    if (['env', 'file'].includes(report?.sources[name])) return success(await status())
    if (remove) {
      await unlink(file(name)).catch(e => { if (e.code !== 'ENOENT') throw e })
    } else {
      await folder()
      let was = []
      if (origin) {
        // Typed while this address stands: the key is for this one, and stays behind when the address changes. The one it
        // takes the place of is kept when it was for another address: a film paid for there can still be fetched (gen.py).
        const kept = await info(address) ? JSON.parse(await readFile(address, 'utf8')) : { value: '' }
        const owner = key => kept.keys?.[keyTag(key)] || (kept.seen?.length > 1 ? null : origin)
        const prior = await info(file(name)) ? JSON.parse(await readFile(file(name), 'utf8')) : null
        was = prior ? [...new Set([prior.value, ...(prior.was || [])])].filter(key => key !== value && owner(key) !== origin) : []
        await atomic(address, { ...kept, keys: { ...kept.keys, [keyTag(value)]: origin } })
      }
      await atomic(file(name), { value, ...(was.length && { was }) })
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

  const conflict = () => error(409, 'route_changed')
  // Both kinds of switch share the lock across instances. Unlike a read-only
  // lookup, never treat an unreadable or malformed file as a new configuration.
  async function changeConfig(failure, create, update) {
    const lock = config + '.switching'
    try {
      if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(lock, '', { flag:'wx', mode:0o600 })
    } catch (e) {
      return e.code === 'EEXIST' ? conflict() : error(500, failure)
    }
    try {
      const existing = await info(config)
      if (existing ? !existing.isFile() : !create) return conflict()
      const raw = existing ? await readFile(config, 'utf8') : null
      const cfg = existing ? JSON.parse(raw) : { routes: {} }
      if (!record(cfg)) return error(500, failure)
      const rejected = await update(cfg)
      if (rejected) return rejected
      if (existing) {
        if (await readFile(config, 'utf8') !== raw) return conflict()
        await writeFile(`${config}.${randomUUID()}.bak`, raw, { flag:'wx', mode:0o600 })
      } else if (await info(config)) return conflict()
      await atomic(config, cfg)
      cache = null
      return success(await status())
    } catch { return error(500, failure) }
    finally { await unlink(lock).catch(() => {}) }
  }

  async function route({ cap, adapter } = {}) {
    if (!Object.hasOwn(catalog.capabilities, cap) || !adapterInfo.get(adapter)?.caps.includes(cap)) return error(400, 'bad_route')
    return changeConfig('route_failed', false, async cfg => {
      if (!Array.isArray(cfg.routes?.[cap]) || !cfg.routes[cap].length) return conflict()
      cache = null
      const row = (await status()).abilities.find(a => a.id === cap)
      if (row?.switchTo?.adapter !== adapter) return conflict()
      cfg.routes[cap] = [adapter]
    })
  }

  async function video(body = {}) {
    const { adapter, model } = body || {}
    if (typeof adapter !== 'string' || !adapter.trim() ||
        (!builtInVideo.has(adapter) && !videoAdapters(await readConfig()).has(adapter))) return error(400, 'bad_video_adapter')
    if (model !== undefined && model !== null && model !== '' && !videoModel(model)) return error(400, 'bad_video_model')
    return changeConfig('video_failed', true, cfg => {
      const ad = videoAdapters(cfg).get(adapter)
      if (!ad) return error(400, 'bad_video_adapter')
      if (!record(cfg.routes)) cfg.routes = {}
      for (const cap of VIDEO_CAPS) {
        if (!ad.caps.includes(cap)) continue
        const prev = Array.isArray(cfg.routes[cap]) ? cfg.routes[cap].filter(x => typeof x === 'string' && x.trim()) : []
        cfg.routes[cap] = [adapter, ...prev.filter(x => x !== adapter)]
      }
      if (model !== undefined) {
        const nextModel = typeof model === 'string' ? model.trim() : ''
        const nextModels = { __proto__: null, ...(record(cfg.models) ? cfg.models : {}) }
        if (!nextModel || nextModel === ad.model) delete nextModels[adapter]
        else nextModels[adapter] = nextModel
        if (Object.keys(nextModels).length) cfg.models = nextModels
        else delete cfg.models
      }
    })
  }

  async function summary() {
    try {
      const { abilities, local, video } = await status()
      const names = state => abilities.filter(a => a.state === state).map(a => a.name).join('、')
      // What a film cannot be made without is "缺"; an ability only some films use (turning speech into text) is not
      // something to stop for or to send the owner off to configure before the first cut.
      const lack = must => abilities.filter(a => a.state === 'missing' && !!a.must === must)
      // Said with each: the step that is missing and how to take it, what goes without it, what it gives. The ones that
      // lack the same step are said together.
      const reason = a => a.gaps?.length ? a.lacking : a.id
      const explain = list => unique(list.map(reason)).map(r => {
        const same = list.filter(a => reason(a) === r), [a] = same, each = key => same.map(x => words(x.id)?.[key]).filter(Boolean).join('、')
        return `${same.map(x => x.name).join('、')}（${[...(a.gaps?.length ? [a.lacking.replace(/。$/, '').replaceAll('。', '；'), ...a.how] : []),
          `不补的话，${each('without')}`, `补上以后，${each('gain')}`].join('；')}）`
      }).join('、')
      const missing = [explain(lack(true)), ...local.filter(l => !l.ok && ['uv', 'text', 'ffmpeg'].includes(l.id)).map(l => l.name)].filter(Boolean)
      // Set up by him but not working is not the same as never set up.
      const broken = explain(lack(false).filter(a => a.gaps?.length)), spare = lack(false).filter(a => !a.gaps?.length).map(a => a.name).join('、')
      const partial = names('partial'), denied = names('denied')
      return '能力：有' + (names('ok') || '（暂无）') + (partial ? `；部分可用：${partial}` : '') +
        (denied ? `；Mopass 密钥被拒：${denied}，请给密钥的人开通或补专用密钥，先别重试` : '') +
        (missing.length ? `；缺：${missing.join('、')}` : '') + (missing.length || partial || denied ? '，请负责人在板子的『模型』里配。' : '。') +
        (broken ? `配了但走不通：${broken}。` : '') +
        (missing.length || broken ? '缺的先告诉用户差什么、补了好在哪，等他定了补还是换做法再往下做，不要自己悄悄换。' : '') +
        (spare ? `没配、但不配也能做片：${spare}（这部片真用到时再请他配，现在不用停下、不用让他去配）。` : '') +
        (video?.adapter && abilities.find(a => a.id === 'vid.i2v')?.state === 'ok' ? ` 当前视频模型：${video.label}${video.model ? `（${video.model}）` : ''}。` : '')
    } catch { return '能力：暂时查不到，请负责人在板子的『模型』里检查。' }
  }
  return { get: async () => success(await status()), key: inTurn(key), gateway: inTurn(gateway), route, video: inTurn(video), test, summary }
}
