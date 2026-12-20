/** One confirmed, possibly billable TikHub GET and at most one public MP4 GET.
 * https://docs.tikhub.io/186826220e0.md — share_url; never retry filtered posts on Web.
 * https://docs.tikhub.io/420136392e0.md — note_id OR share_text. Invalid notes can
 * still be billed; the image endpoint doesn't supply video. No preliminary probe.
 * https://github.com/TikHub/tikhub-plugin/blob/main/skills/social-media-downloader/SKILL.md
 * The API returns metadata, not bytes. Its nested fields/CDNs aren't guaranteed
 * by OpenAPI: unknown shapes, redirects and unsupported delivery hosts stop here.
 */
import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIPv4 } from 'node:net'

const record = 'clapperboard/tikhub'
const maxVideo = 32 * 1024 * 1024
const isKey = key => typeof key === 'string' && /^[\x21-\x7e]{1,2048}$/.test(key)
const hold = reason => ({ error: `HOLD_${reason}` })

// Only pass an isolated, canonical video URL or id. Never send surrounding text,
// tracking parameters, xsec_token or a URL selected from multiple pasted links.
function target(link) {
  if (typeof link !== 'string' || link.length > 4096 || link.match(/https?:\/\//gi)?.length !== 1) return
  const text = link.match(/https?:\/\/[^\s，。！？、；【】（）<>"'“”]+/i)?.[0]
  if (!text || /[\\\x00-\x1f]/.test(text)) return
  const path = text.split(/[?#]/, 1)[0].replace(/^https?:\/\//i, '').replace(/[.,!;)]+$/, '')
  const dy = /^(?:(?:www\.)?douyin\.com\/video|(?:www\.)?iesdouyin\.com\/share\/video)\/(\d{16,20})\/?$/i.exec(path)
  if (dy || /^v\.douyin\.com\/[\w-]{4,64}\/?$/i.test(path)) {
    const api = new URL('https://api.tikhub.io/api/v1/douyin/app/v3/fetch_one_video_by_share_url')
    api.searchParams.set('share_url', `https://${path}`)
    return { platform: 'douyin', api, id: dy?.[1] }
  }
  const xhs = /^(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item|search_result)\/([0-9a-f]{24})\/?$/i.exec(path)
  if (xhs || /^xhslink\.(?:com|cn)\/(?:[oa]\/)?[\w-]{4,64}\/?$/i.test(path)) {
    const api = new URL('https://api.tikhub.io/api/v1/xiaohongshu/app_v2/get_video_note_detail')
    if (xhs) api.searchParams.set('note_id', xhs[1])
    else api.searchParams.set('share_text', `https://${path}`)
    return { platform: 'xiaohongshu', api, id: xhs?.[1] }
  }
}

// Resolve once, at connection time. No second resolver, IPv6-mapped addresses,
// local routes, proxy agent, connection reuse or automatic redirects.
const reserved = new BlockList()
// IANA special-purpose IPv4 ranges: prefix length, then the non-zero network octets.
for (const [bits,a,b=0,c=0] of [[8,0],[8,10],[10,100,64],[8,127],[16,169,254],
  [12,172,16],[24,192,0],[24,192,0,2],[24,192,88,99],[16,192,168],
  [15,198,18],[24,198,51,100],[24,203,0,113],[3,224]]) {
  reserved.addSubnet([a,b,c,0].join('.'),bits)
}
const cdns = {
  douyin: /^v\d+(?:-[a-z0-9]+)*\.douyinvod\.com$/,
  xhs: /^sns-video(?:-[a-z0-9]+)*\.xhscdn\.com$/,
}
// Trusted TUN / Fake-IP is an operator decision, never a field in a share link.
// Retain the destination allowlist, TLS hostname check and the single pinned lookup.
export function publicLookup(host, options, done) {
  const denied = code => done(Object.assign(new Error('Unavailable address'), { code }))
  if (host !== 'api.tikhub.io' && !Object.values(cdns).some(re => re.test(host))) return denied('CB_BLOCKED_DNS')
  dns.lookup(host, { family: 4 }, (error, ip) => {
    if (error || !isIPv4(ip)) return denied('CB_DNS')
    if (/^198\.(?:18|19)\./.test(ip)) {
      if (process.env.CB_TIKHUB_FAKE_IP !== '1') return denied('CB_PROXY_DNS')
    } else if (reserved.check(ip)) return denied('CB_BLOCKED_DNS')
    done(null, ip, 4)
  })
}

function apiFailure(code) {
  if (code === 401 || code === 403) return hold('AUTH')
  if (code === 402) return hold('QUOTA')
  if (code === 429) return hold('RATE')
  if ([400, 422].includes(code)) return hold('PARAMETER')
  if (code >= 500 && code < 600) return hold('SERVICE')
  return hold('TIKHUB')
}

async function get(url, key) {
  const api = key !== undefined
  const limit = api ? 2 * 1024 * 1024 : maxVideo
  const signal = AbortSignal.timeout(api ? 15_000 : 30_000)
  const failed = hold(api ? 'TIKHUB' : 'MEDIA')
  let res
  try {
    res = await new Promise((resolve, reject) => {
      https.get(url, {
        signal, family: 4, lookup: publicLookup, agent: false, rejectUnauthorized: true,
        headers: api ? { Authorization: `Bearer ${key}`, Accept: 'application/json' } : { Accept: 'video/mp4, application/octet-stream' },
      }, resolve).on('error', reject)
    })
    if (res.statusCode !== 200) return api ? apiFailure(res.statusCode) : failed
    const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase()
    if (api ? type !== 'application/json' : !['video/mp4', 'application/octet-stream'].includes(type)) return failed
    const length = res.headers['content-length']
    const oversized = api ? failed : hold('TOO_LARGE')
    if (Number(length) > limit) return oversized
    const chunks = []
    let size = 0
    for await (const chunk of res) {
      size += chunk.length
      if (size > limit) return oversized
      chunks.push(chunk)
    }
    if (!size || (length !== undefined && Number(length) !== size)) return failed
    const bytes = Buffer.concat(chunks, size)
    if (api) {
      const body = JSON.parse(bytes.toString('utf8'))
      if (body.code !== 200) return apiFailure(body.code)
      return { data: typeof body.data === 'string' ? JSON.parse(body.data) : body.data }
    }
    // Container sniff only; the local analyzer must still validate the video track.
    if (size < 24 || bytes.toString('latin1', 4, 8) !== 'ftyp' || bytes.readUInt32BE(0) < 16 || bytes.readUInt32BE(0) > size - 8) return failed
    return { bytes }
  } catch (error) {
    if (signal.aborted || error.code === 'ETIMEDOUT') return hold('TIMEOUT')
    if (!api) return failed
    if (error.code === 'CB_PROXY_DNS') return hold('PROXY')
    if (error.code === 'CB_BLOCKED_DNS') return hold('ADDRESS')
    if (error.code === 'CB_DNS' || /^(?:E(?:NOTFOUND|CONN|HOST|NET|PIPE|AI_)|ERR_TLS|CERT_|UNABLE_TO_VERIFY)/.test(error.code)) return hold('NETWORK')
    return failed
  } finally {
    res?.destroy()
  }
}

function mediaURL(raw, platform, key) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\/[a-z0-9.-]+\//i.test(raw) || /[\s\x00-\x1f\x7f\\#]/.test(raw)) return
  const url = URL.parse(raw)
  if (!url || url.pathname === '/' || raw.includes(key) || raw.includes(encodeURIComponent(key))) return
  const cdn = platform === 'douyin' ? cdns.douyin : cdns.xhs
  if (!cdn.test(url.hostname)) return
  // Some playback fields use http. Only ever issue TLS requests, even then.
  url.protocol = 'https:'
  return url
}

function restricted(info) {
  if (!info) return false
  const flag = value => ![undefined, null, 0, '0', false, 'false'].includes(value)
  return [info.private_status, info.is_private, info.private, info.is_delete, info.is_prohibited,
    info.is_blocked, info.friends_only, info.is_hidden, info.secret, info.is_secret].some(flag) ||
    [info.is_public, info.allow_share, info.allow_download].some(v => [0, '0', false, 'false'].includes(v)) ||
    (info.visibility != null && ![0, '0', 'public'].includes(info.visibility))
}

function playback(data, { platform, id }, key) {
  if (data?.filter_list?.length) return hold([5, 10, '5', '10'].includes(data.filter_list[0]?.reason) ? 'PRIVATE' : 'NO_VIDEO')
  if (restricted(data)) return hold('PRIVATE')
  if (!data || data.success === false || (data.status_code ?? 0) !== 0 || (data.code ?? 0) !== 0) return hold('NO_VIDEO')
  const dy = platform === 'douyin'
  // Do not walk arbitrary nested URLs (avatars, recommendations, covers, etc.).
  // App V2's video note has its own stream, unlike the image-note wrapper.
  let post = data.aweme_detail
  if (!dy) {
    const notes = data.data
    if (!Array.isArray(notes) || (!id && notes.length !== 1)) return hold('NO_VIDEO')
    post = id ? notes.find(n => n?.id === id || n?.note_id === id) : notes[0]
  }
  if (!post || (dy && id && post.aweme_id !== id)) return hold('NO_VIDEO')
  if ([post, post.status, post.author, post.user, post.video_control].some(restricted)) return hold('PRIVATE')
  if (dy ? post.images?.length : post.type && post.type !== 'video') return hold('NO_VIDEO')
  const video = dy ? post.video : post.video_info_v2 ?? post.video
  const streams = video?.media?.stream
  const list = dy ? video?.play_addr?.url_list : streams?.h264 ?? streams?.h265
  if (!Array.isArray(list) || !list.length) return hold('NO_VIDEO')
  for (const item of list.slice(0, 16)) {
    const url = mediaURL(dy ? item : item?.master_url, platform, key)
    if (url) return { url, post }
  }
  return hold('MEDIA')
}

function text(value, key, max) {
  if (typeof value !== 'string') return ''
  return value.replaceAll(key, '').replace(/(?:[a-z]{1,16}:\/\/|\/\/|www\.)\S+/gi, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max)
}

export function createTikHub(ctx) {
  async function status() {
    try {
      const info = await ctx.get('credentials').describeRecord(record)
      return { configured: info.configured === true && info.kind === 'api-key', available: info.writable === true }
    } catch {
      return { configured: false, available: false }
    }
  }

  async function save(input) {
    if (input?.key !== '' && !isKey(input?.key)) return hold('KEY')
    try {
      const credentials = ctx.get('credentials')
      const { key } = input
      if (key === '') await credentials.deleteRecord(record)
      else await credentials.modifyRecord(record, async () => ({ kind: 'api-key', key }))
      return { configured: key !== '', available: true }
    } catch {
      return hold('CREDENTIALS')
    }
  }

  async function read(input) {
    if (input?.confirm !== true) return hold('CONFIRM')
    const request = target(input.link)
    if (!request) return hold('LINK')
    let current
    try {
      current = await ctx.get('credentials').readRecord(record)
    } catch {
      return hold('CREDENTIALS')
    }
    if (current?.kind !== 'api-key' || !isKey(current.key)) return hold('KEY')
    const { key } = current
    const result = await get(request.api, key)
    if (result.error) return result
    const media = playback(result.data, request, key)
    if (media.error) return media
    const video = await get(media.url)
    if (video.error) return video
    const description = text(media.post.desc, key, 1000)
    const title = text(media.post.title, key, 120) || description.slice(0, 120)
    return { platform: request.platform, title, description, bytes: video.bytes }
  }

  return { status, save, read }
}
