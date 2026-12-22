import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'

export const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((path) => existsSync(path)) || 'ffmpeg'
export const FFPROBE = ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe'].find((path) => existsSync(path)) || 'ffprobe'

/** A download's name. Header text is ASCII, so the real name goes in the encoded form beside a plain one. */
export function attachment(plain, name = '') {
  const clean = String(name).replace(/[\s\x00-\x1f\x7f-\x9f/\\:*?"<>|]+/g, ' ').trim().toWellFormed()
  return `attachment; filename="${plain}"` + (clean ? `; filename*=UTF-8''` +
    encodeURIComponent(clean).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()) : '')
}

export async function fileResponse(path, type, request, extraHeaders = {}) {
  let info
  try { info = await stat(path) } catch { return jsonResponse(404, { error: 'missing_file' }) }
  const size = info.size
  const head = request.method === 'HEAD'
  const base = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store', ...extraHeaders }
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '')
  if (range && (range[1] !== '' || range[2] !== '')) {
    let start, end
    if (range[1] === '') {
      start = Math.max(0, size - Number(range[2]))
      end = size - 1
    } else {
      start = Number(range[1])
      end = range[2] === '' ? size - 1 : Math.min(size - 1, Number(range[2]))
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } })
    }
    const headers = { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) }
    if (head) return new Response(null, { status: 206, headers })
    return new Response(Readable.toWeb(createReadStream(path, { start, end })), { status: 206, headers })
  }
  const headers = { ...base, 'content-length': String(size) }
  if (head) return new Response(null, { status: 200, headers })
  return new Response(Readable.toWeb(createReadStream(path)), { status: 200, headers })
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

const thumbQueue = []
let thumbRunning = 0
function pump() {
  while (thumbRunning < 3 && thumbQueue.length) {
    const { job, resolve } = thumbQueue.shift()
    thumbRunning++
    job().then(resolve, () => resolve(false)).finally(() => { thumbRunning--; pump() })
  }
}
function queueThumb(job) {
  return new Promise((resolve) => {
    thumbQueue.push({ job, resolve })
    pump()
  })
}
function ffmpegFrame(video, seconds, out, width) {
  return new Promise((resolve) => {
    execFile(FFMPEG, ['-v', 'error', '-y', '-ss', seconds.toFixed(3), '-i', video, '-frames:v', '1',
      '-vf', `scale=${width}:-2`, '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg', out], { timeout: 30_000 }, (error) => resolve(!error))
  })
}

const inflight = new Map()
/** Capture one exact frame of a version video as a JPEG file. */
export async function captureFrameJpeg(video, frame, fps, out, width = 960) {
  try { await stat(video) } catch { return false }
  const rate = Number(fps) > 0 ? Number(fps) : 24
  const seconds = Math.max(0, Math.round(Number(frame) || 0)) / rate
  await mkdir(dirname(out), { recursive: true })
  const tmp = `${out}.tmp`
  const ok = await queueThumb(() => ffmpegFrame(video, seconds, tmp, width))
  if (!ok) return false
  try { await rename(tmp, out); return true } catch { return false }
}

// '~' cannot occur in legacy cache names. Hash the original code units, not
// the shortened hint, so case folding and lossy replacement don't alias ids.
export function imageStem(id) {
  const raw = String(id)
  const hint = raw.slice(0, 32).replace(/[^a-z0-9_-]+/gi, '_')
  return `${hint}~${createHash('sha256').update(raw, 'utf16le').digest('hex').slice(0, 32)}`
}

export async function thumbFor(store, filmId, versionLabel, shotsDoc, shot) {
  const versionPath = store.mediaPath(filmId, versionLabel)
  const outDir = store.thumbsDir(filmId, versionLabel)
  const out = join(outDir, `${imageStem(shot.id)}.jpg`)
  try {
    const [outInfo, videoInfo] = await Promise.all([stat(out), stat(versionPath)])
    if (outInfo.mtimeMs >= videoInfo.mtimeMs) return out
  } catch { /* build it */ }
  if (inflight.has(out)) return inflight.get(out)
  const run = (async () => {
    try { await stat(versionPath) } catch { return null }
    await mkdir(outDir, { recursive: true })
    const fps = Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24
    const mid = (shot.start + Math.max(0, (shot.end - shot.start) / 2 - 0.5)) / fps
    const tmp = `${out}.tmp`
    const ok = await queueThumb(() => ffmpegFrame(versionPath, mid, tmp, 384))
    if (!ok) return null
    return rename(tmp, out).then(() => out, () => null)
  })()
  inflight.set(out, run)
  try { return await run } finally { inflight.delete(out) }
}

function runProbe(args) {
  return new Promise((resolve, reject) => {
    execFile(FFPROBE, args, { timeout: 60_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(String(stdout))
    })
  })
}

/** Actual video frame count via ffprobe (nb_frames first, packet count fallback). */
export async function videoFrameCount(path) {
  try {
    const out = await runProbe(['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'default=nw=1:nk=1', path])
    const frames = Number.parseInt(out.trim().split('\n')[0], 10)
    if (Number.isFinite(frames) && frames > 0) return frames
  } catch { /* fall through to packet count */ }
  const out = await runProbe(['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'default=nw=1:nk=1', path])
  const frames = Number.parseInt(out.trim().split('\n')[0], 10)
  if (!Number.isFinite(frames) || frames <= 0) throw new Error('cannot read video frame count')
  return frames
}
