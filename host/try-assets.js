import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { FFPROBE } from './media.js'
import { isId } from './store.js'
import { HANG, runError, spawnLimited } from './try-run.js'

const limit = 32 * 1024 * 1024
const readOnly = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
const invalid = () => { throw Error('try_invalid') }

// A renderer may request its destination before it exists. Never follow a link
// inside the store, including one replacing a whole film or its assets folder.
export function tryAssetPath(store, film, id) {
  if (!isId(film) || typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) invalid()
  try {
    const root = resolve(store.filmDir(film)), dir = join(root, 'tryouts', 'assets')
    for (const folder of [dirname(root), root, dirname(dir), dir]) {
      const info = lstatSync(folder, { throwIfNoEntry: false })
      if (info && !info.isDirectory()) invalid()
    }
    const path = join(dir, `${id}.mp4`)
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info && !info.isFile()) invalid()
    return path
  } catch { invalid() }
}

// Forcing the MOV demuxer prevents playlist parsing. Also reject actual external
// data references rather than merely asking the decoder to ignore them. Walk
// box boundaries, never search compressed media for byte strings like 'url '.
function selfContained(bytes) {
  let budget = 16384, movie = false, media = false, refs = 0
  function walk(start, end, parent, depth) {
    if (depth > 10) invalid()
    let count = 0
    for (let p = start; p < end;) {
      // QuickTime closes a user-data list with four zero bytes.
      if (parent === 'udta' && end - p === 4 && !bytes.readUInt32BE(p)) break
      if (--budget < 0 || p + 8 > end) invalid()
      const type = bytes.toString('latin1', p + 4, p + 8)
      let size = bytes.readUInt32BE(p), data = p + 8
      if (size === 1) {
        if (p + 16 > end) invalid()
        size = Number(bytes.readBigUInt64BE(data))
        data += 8
      } else if (size === 0) size = end - p
      const next = p + size
      if (next < data || next > end) invalid()
      if (p === 0 && (type !== 'ftyp' || next - data < 8 ||
          !/^(isom|iso[2-9]|mp4[12]|avc[13]|M4V |MSNV|dash|qt  )$/.test(bytes.toString('latin1', data, data + 4)))) invalid()
      if (parent === 'dref') {
        // The only supported entry is a self-contained URL (flags=1, no URL).
        if (type !== 'url ' || next - data !== 4 || bytes.readUInt32BE(data) !== 1) invalid()
      } else if (type === 'dref') {
        if (parent !== 'dinf' || next - data < 8 || bytes.readUInt32BE(data) !== 0) invalid()
        const n = bytes.readUInt32BE(data + 4)
        if (!n || walk(data + 8, next, type, depth + 1) !== n) invalid()
        refs++
      } else if (['rmra', 'rdrf', 'cmov', 'urn ', 'url ', 'alis'].includes(type)) invalid()
      else if (['moov', 'trak', 'mdia', 'minf', 'dinf', 'udta', 'meta'].includes(type)) {
        if (!parent && type === 'moov') movie = true
        if (type === 'meta' && next - data < 8) invalid()
        // MP4 puts a version before the boxes inside `meta`; a camera's MOV does not and starts with `hdlr`.
        walk(data + (type === 'meta' && bytes.toString('latin1', data + 4, data + 8) !== 'hdlr' ? 4 : 0), next, type, depth + 1)
      } else if (!parent && type === 'mdat' && next > data) media = true
      p = next
      count++
    }
    return count
  }
  walk(0, bytes.length, '', 0)
  if (!movie || !media || !refs) invalid()
}

// A seekable descriptor also handles a moov at EOF. No file/network protocols,
// path arguments, inherited credentials, or unbounded tool output.
function probe(fd, dir) {
  return new Promise(resolve => {
    const child = spawnLimited(FFPROBE, ['-v', 'error', '-max_alloc', '67108864',
      '-max_pixels', '9000000', '-max_streams', '16', '-threads', '2',
      '-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
      '-read_intervals', '%+#32', '-count_frames', '-show_entries',
      'stream=codec_type,codec_name,width,height,duration,nb_read_frames:stream_disposition=attached_pic:format=duration',
      '-of', 'json', '-i', 'fd:'], 20, {
      cwd: dir, stdio: [fd, 'pipe', 'pipe'],
      env: { HOME: dir, TMPDIR: dir, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' }
    })
    const output = []
    let remaining = 65536, error
    const stop = code => { error ||= code; child.kill('SIGKILL') }
    const timer = setTimeout(() => stop('try_timeout'), HANG)
    child.on('error', () => { error ||= 'try_unavailable' })
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('error', () => stop('try_failed')).on('data', chunk => {
        remaining -= chunk.length
        if (remaining < 0) stop('try_invalid')
        else if (stream === child.stdout) output.push(chunk)
        else error ||= 'try_invalid'
      })
    }
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const ended = runError(code, signal)
      // It ran and gave up by itself: that is the file. Nothing else here says the file is bad.
      if (error || ended) return resolve({ error: error || (ended === 'try_failed' ? 'try_invalid' : ended) })
      try {
        const { streams, format } = JSON.parse(Buffer.concat(output).toString())
        const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
        if (!video) invalid()
        if (video.codec_name !== 'h264') return resolve({ error: 'try_codec' })
        if (!(Number(video.nb_read_frames) > 0 && video.width > 0 && video.height > 0 &&
            Math.max(video.width, video.height) <= 8192 && video.width * video.height <= 9000000)) invalid()
        const duration = Number(video.duration ?? format?.duration)
        if (!(duration >= 1 && duration <= 60) || Number(format?.duration) > 60) return resolve({ error: 'try_duration' })
        resolve({ duration, audio: streams.some(s => s.codec_type === 'audio') })
      } catch { resolve({ error: 'try_invalid' }) }
    })
  })
}

export async function saveTryAsset(store, film, bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes)
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 16 || !isId(film)) return { error: 'try_invalid' }
  if (bytes.byteLength > limit) return { error: 'try_too_large' }
  // Keep validation, hash and saved bytes identical even if the caller reuses its buffer.
  bytes = Buffer.from(bytes)
  try { selfContained(bytes) } catch { return { error: 'try_invalid' } }
  const id = createHash('sha256').update(bytes).digest('hex')
  let tmp, owned
  try {
    const path = tryAssetPath(store, film, id), dir = dirname(path)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    tryAssetPath(store, film, id)
    tmp = join(dir, `.${randomUUID()}.tmp`)
    const writer = await open(tmp, 'wx', 0o600)
    try {
      owned = await writer.stat()
      await writer.writeFile(bytes)
    } finally { await writer.close() }
    const file = await open(tmp, readOnly)
    let info
    try {
      const opened = await file.stat()
      if (opened.dev !== owned.dev || opened.ino !== owned.ino || opened.size !== bytes.length) invalid()
      info = await probe(file.fd, dir)
    } finally { await file.close() }
    if (info.error) return info
    const now = await lstat(tmp)
    if (now.dev !== owned.dev || now.ino !== owned.ino || now.size !== bytes.length) invalid()
    await rename(tmp, tryAssetPath(store, film, id))
    owned = null
    return { id, ...info }
  } catch { return { error: 'try_failed' } }
  finally {
    if (owned) {
      const now = await lstat(tmp).catch(() => null)
      if (now?.dev === owned.dev && now.ino === owned.ino) await unlink(tmp).catch(() => {})
    }
  }
}

export async function tryVideoResponse(store, film, id, request) {
  let file
  try {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
    file = await open(tryAssetPath(store, film, id), readOnly)
    const stat = await file.stat(), size = stat.size
    if (!stat.isFile() || !size) invalid()
    const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff' }
    if (new URL(request.url, 'http://local').searchParams.get('download') === '1') {
      // The film's own name. Header text is ASCII, so the name itself goes in the encoded form beside a plain one.
      const title = String((await store.getFilm?.(film))?.title || '').replace(/[\s\x00-\x1f\x7f-\x9f/\\:*?"<>|]+/g, ' ').trim().toWellFormed()
      headers['content-disposition'] = `attachment; filename="film.mp4"; filename*=UTF-8''` +
        encodeURIComponent((title || 'film') + '.mp4').replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    }
    let start = 0, end = size - 1
    const range = request.headers.get('range')
    if (range !== null) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(range)
      if (m?.[1]) {
        start = Number(m[1])
        if (m[2]) end = Math.min(end, Number(m[2]))
      } else if (m?.[2]) start = Math.max(0, size - Number(m[2]))
      else start = size
      if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
      headers['content-range'] = `bytes ${start}-${end}/${size}`
    }
    headers['content-length'] = String(end - start + 1)
    const init = { status: range === null ? 200 : 206, headers }
    if (request.method === 'HEAD') return new Response(null, init)
    // Stream from the same no-follow descriptor we inspected, even if replaced.
    const body = Readable.toWeb(file.createReadStream({ start, end }), { strategy: { highWaterMark: 1 } })
    file = null // createReadStream owns it until EOF/cancellation
    return new Response(body, init)
  } catch { return new Response(null, { status: 404 }) }
  finally { await file?.close().catch(() => {}) }
}
