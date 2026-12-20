import { spawn } from 'node:child_process'
import { mkdtemp, open, realpath, lstat, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FFMPEG, FFPROBE } from './media.js'

export const maxStudySeconds = 180
const MiB = 1024 * 1024, pixels = 16 * 16 * 3, maxFrames = maxStudySeconds * 60
const ocrScript = fileURLToPath(new URL('./ref-ocr.js', import.meta.url))
let busy = false

// stdin is a seekable regular file: even a non-faststart MOV needs no file:
// permission. No URL from the input, inherited keys, or shell reaches a tool.
const input = ['-v', 'error', '-max_alloc', String(64 * MiB), '-max_pixels', '9000000',
  '-max_streams', '16', '-threads', '2', '-protocol_whitelist', 'fd', '-f', 'mov',
  '-enable_drefs', '0', '-use_absolute_path', '0', '-i', 'fd:']

async function run(job, bin, args, limit, ms, stdin) {
  const timeout = Math.min(ms, job.deadline - Date.now())
  if (timeout <= 0) throw Error('ref_timeout')
  const file = stdin === undefined ? await open(join(job.dir, 'video'), 'r') : null
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd: job.dir, env: { HOME: job.dir, TMPDIR: job.dir, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8' },
        stdio: [file?.fd ?? 'pipe', 'pipe', 'pipe', 'pipe']
      })
      let failure
      const stop = error => { failure ||= error; child.kill('SIGKILL') }
      const timer = setTimeout(() => stop('ref_timeout'), timeout)
      const output = [[], [], []]
      child.stdio.slice(1).forEach((stream, i) => {
        let remaining = [limit, 65536, MiB][i]
        stream.on('error', () => stop('ref_failed')).on('data', chunk => {
          remaining -= chunk.length
          if (remaining < 0) stop('ref_invalid')
          else output[i].push(chunk)
        })
      })
      child.on('error', () => { failure ||= 'ref_unavailable' })
      child.on('close', code => {
        clearTimeout(timer)
        if (failure) return reject(Error(failure))
        if (code !== 0) {
          const missing = /Protocol not found|Option .* not found|Unrecognized option/.test(Buffer.concat(output[1]).toString())
          return reject(Error(missing ? 'ref_unavailable' : 'ref_invalid'))
        }
        resolve({ data: Buffer.concat(output[0]), times: Buffer.concat(output[2]).toString() })
      })
      if (child.stdin) child.stdin.on('error', () => stop('ref_failed')).end(stdin)
    })
  } finally { await file?.close() }
}

async function probe(job) {
  const { data } = await run(job, FFPROBE, ['-show_entries',
    'stream=index,codec_type,width,height,duration,nb_frames:stream_disposition=attached_pic:format=duration',
    '-of', 'json', ...input], 65536, 5000)
  const { streams, format } = JSON.parse(data)
  const video = streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!video || !Number.isInteger(video.index) || !video.width || !video.height || Math.max(video.width, video.height) > 8192 ||
      video.width * video.height > 9000000 || Number(video.nb_frames) > maxFrames) throw Error('ref_invalid')
  const duration = Number(video.duration ?? format?.duration)
  if (!(duration >= 2 && duration <= maxStudySeconds)) throw Error('ref_duration')
  return { index: video.index, duration, audio: streams.some(s => s.codec_type === 'audio') }
}

function difference(a, b) {
  if (!b) return 0
  let total = 0
  for (let i = 0; i < pixels; i++) total += Math.abs(a[i] - b[i])
  return total / (pixels * 255)
}

const hex = channels => '#' + channels.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')
function color(rgb) {
  const channels = [0, 0, 0]
  for (let i = 0; i < pixels; i++) channels[i % 3] += rgb[i]
  return hex(channels.map(c => c / (pixels / 3)))
}

// Group actual grid cells by hue, not the average of complementary colours.
// The layout cue measures neighbouring contrast, never a subject or a gaze.
function appearance(rgb) {
  const bins = new Map(), edges = [0, 0, 0]
  let light = 0
  for (let i = 0; i < pixels; i += 3) {
    const r = rgb[i], g = rgb[i+1], b = rgb[i+2]
    const y = .299*r + .587*g + .114*b, high = Math.max(r,g,b), range = high - Math.min(r,g,b)
    light += y
    let name
    // A pale paper background and a saturated orange can have the same hue.
    // Keep high-key, low-saturation cells out of the product's colour bin.
    if (y >= 211 && range < high * .19) name = r-b >= 12 ? '米白' : b-r >= 12 ? '冷白' : '白'
    else if (range < 22 || high < 32) name = y < 40 ? '黑' : y < 105 ? '深灰' : y < 165 ? '灰' : y < 221 ? '浅灰' : '白'
    else {
      const hue = high === r ? (g-b)/range : high === g ? 2+(b-r)/range : 4+(r-g)/range
      name = ['红','橙','黄','黄绿','绿','青绿','青','天蓝','蓝','蓝紫','紫','玫红'][Math.round(hue*2+12)%12]
    }
    if (!bins.has(name)) bins.set(name, {name, count:0, sum:[0,0,0]})
    const bin = bins.get(name)
    bin.count++
    const band = i < 5*48 ? 0 : i < 11*48 ? 1 : 2
    for (let c=0; c<3; c++) {
      bin.sum[c] += rgb[i+c]
      if (i%48) edges[band] += Math.abs(rgb[i+c]-rgb[i+c-3])
      if (i>=48) edges[band] += Math.abs(rgb[i+c]-rgb[i+c-48])
    }
  }
  const [main] = [...bins.values()].sort((a,b)=>b.count-a.count)
  const total = edges.reduce((a,b)=>a+b), peak = Math.max(...edges)
  const detail = total>6000 && peak>total*.6 ? ['上部','中部','下部'][edges.indexOf(peak)] : null
  return {name:main.name, tone:hex(main.sum.map(v=>v/main.count)), share:Math.round(100*main.count/256),
    light:Math.round(100*light/(255*256)), detail}
}

// Spatial evidence without guessing what moved.
function zones(current,previous){
  if(!previous)return []
  const sums=[0,0,0]
  for(let n=0;n<pixels;n++){
    const row=Math.floor(n/48)
    sums[row<5?0:row<11?1:2]+=Math.abs(current[n]-previous[n])
  }
  return sums.map((sum,i)=>+(sum/(255*48*(i===1?6:5))).toFixed(3))
}

// Score every decoded frame, not the container's keyframes. Preserve both ends,
// prefer hard cuts, then fill the largest gaps with extra weight on the hook.
function choose({ data, times }, duration) {
  const rows = []
  for (const match of times.matchAll(/^frame:(\d+)\s+pts:(-?\d+)\s/gm)) {
    const n = Number(match[1]), at = Number(match[2]) / 1e6
    if (n !== rows.length || n >= maxFrames || at < 0 || at > duration + 0.1 || at < rows.at(-1)?.at) throw Error('ref_invalid')
    const rgb = data.subarray(n * pixels, (n + 1) * pixels)
    rows.push({ n, at, rgb, cut: difference(rgb, rows.at(-1)?.rgb) })
  }
  if (rows.length < 2 || data.length !== rows.length * pixels || rows.at(-1).at <= 0) throw Error('ref_invalid')
  const picked = [rows[0], rows.at(-1)]
  const count = Math.min(20, 12 + Math.ceil(Math.max(0, duration - 3) / 6))
  // A title/background change may occupy only a fraction of an otherwise static shot.
  const cuts = rows.filter((row,i) => row.cut > 0.08 || row.cut > 0.014 && row.cut > 4*Math.max(rows[i-1]?.cut||0,rows[i+1]?.cut||0)).sort((a, b) => b.cut - a.cut)
  for (const row of cuts) {
    if (picked.length >= 2 + Math.floor(count / 3)) break
    if (picked.every(p => Math.abs(row.at - p.at) >= 0.1)) picked.push(row)
  }
  const weight = Math.max(1.6, (duration - 3) / 4)
  const position = t => Math.min(t, 3) * weight + Math.max(0, t - 3)
  for (const row of rows) row.gap = Infinity
  let updated = 0
  while (picked.length < count) {
    let best = rows[0]
    const added = picked.slice(updated)
    updated = picked.length
    for (const row of rows) {
      for (const p of added) row.gap = Math.min(row.gap, Math.abs(position(row.at) - position(p.at)))
      if (row.gap > best.gap) best = row
    }
    if (!best.gap) break
    picked.push(best)
  }
  // A large difference between sparse samples might span many cuts. Keep
  // consecutive-frame evidence and exclude one-frame spikes from movement.
  picked.sort((a, b) => a.n - b.n)
  for (const [i, row] of picked.entries()) {
    const prior = picked[i-1]
    let jumps = 0, changing = 0, run = 0
    for (let j=(prior?.n ?? 0)+1; j<=row.n; j++) {
      const d = rows[j].cut, dt = rows[j].at-rows[j-1].at
      if (d>.08) jumps++
      run = d>=.006 && d<=.08 && dt<=.15 ? run+dt : 0
      changing = Math.max(changing, run)
    }
    let end = row.n
    while (end+1<rows.length && rows[end+1].at-row.at<=.5 && difference(row.rgb,rows[end+1].rgb)<.065) end++
    row.interval = {jumps, changing:+changing.toFixed(3), held:+((rows[end+1]?.at??duration)-row.at).toFixed(3)}
  }
  return picked
}

async function images(job, args, selected, edge, quality) {
  const select = selected.map(({ n }) => `eq(n,${n})`).join('+')
  const scale = `scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`
  const { data } = await run(job, FFMPEG, [...args, '-vf', `select='${select}',${scale},format=yuvj420p`,
    '-frames:v', String(selected.length), '-c:v', 'mjpeg', '-q:v', String(quality), '-f', 'mpjpeg', 'pipe:1'], 12 * MiB, 22000)
  // Parse only FFmpeg's multipart headers, never search through JPEG payloads.
  let pos = 0
  return selected.map(() => {
    const end = data.indexOf('\r\n\r\n', pos)
    if (end < pos || end - pos > 256) throw Error('ref_invalid')
    const size = Number(/Content-length:\s*(\d+)/i.exec(data.toString('ascii', pos, end))?.[1])
    pos = end + 4 + size
    if (!(size > 0) || pos > data.length) throw Error('ref_invalid')
    return data.subarray(end + 4, pos)
  })
}

async function recognize(job, encoded) {
  if (process.platform !== 'darwin') return null
  try {
    const unique = [...new Set(encoded)]
    const { data } = await run(job, '/usr/bin/osascript', ['-l', 'JavaScript', ocrScript], 256 * 1024, 16000, JSON.stringify(unique))
    const lines = JSON.parse(data)
    if (Array.isArray(lines) && lines.length === unique.length && lines.every(s => typeof s === 'string' && s.length <= 1000))
      return encoded.map(s => lines[unique.indexOf(s)])
  } catch { /* Vision unavailable: keep the visual evidence. */ }
  return null
}

// Reserve the same single decoder slot before fetching a metered input.
export async function withFrameSlot(work) {
  if (busy) return { error: 'ref_busy' }
  busy = true
  try { return await work(decode) } finally { busy = false }
}

export function extractFrames(bytes) {
  return withFrameSlot(read => read(bytes))
}

async function decode(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16) return { error: 'ref_invalid' }
  if (bytes.length > 32 * MiB) return { error: 'ref_too_large' }
  let temp, dir, owned
  try {
    temp = await realpath(tmpdir())
    dir = await mkdtemp(join(temp, 'cb-ref-'))
    owned = await lstat(dir)
    const job = { dir, deadline: Date.now() + 55000 }
    await writeFile(join(dir, 'video'), bytes, { flag: 'wx', mode: 0o600 })
    const { index, duration, audio } = await probe(job)
    const args = ['-nostdin', '-xerror', '-filter_threads', '1', ...input, '-map', `0:${index}`,
      '-an', '-sn', '-dn', '-threads', '1', '-fps_mode', 'passthrough']
    // Both passes apply FFmpeg's default display-matrix rotation. A private
    // side pipe carries the original VFR presentation times in microseconds.
    const scan = await run(job, FFMPEG, [...args, '-vf',
      "settb=AVTB,setpts=PTS-STARTPTS,scale=16:16:flags=bilinear,format=rgb24,metadata=mode=add:key=cb:value=1,metadata=mode=print:key=cb:file='pipe\\:3'",
      '-frames:v', String(maxFrames + 1), '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1'], (maxFrames + 1) * pixels, 22000)
    const selected = choose(scan, duration)
    // Base64 of 2.9 MB plus up to 20 × 1000 JSON-escaped UTF-16 code units
    // and all frame fields fits within the 4 MiB serialized response budget.
    let jpg = await images(job, args, selected, 720, 5)
    if (jpg.reduce((n, b) => n + b.length, 0) > 2900000) jpg = await images(job, args, selected, 480, 12)
    if (jpg.reduce((n, b) => n + b.length, 0) > 2900000) throw Error('ref_failed')
    const encoded = jpg.map(b => b.toString('base64'))
    const text = await recognize(job, encoded)
    const frames = selected.map(({ at, rgb, interval }, i) => ({
      at, image: 'data:image/jpeg;base64,' + encoded[i], text: text?.[i] || '',
      color: color(rgb), visual:appearance(rgb), interval, change: difference(rgb, selected[i - 1]?.rgb),
      fromOpen:difference(rgb,selected[0].rgb),zones:zones(rgb,selected[i-1]?.rgb)
    }))
    return { duration, frames, ocr: !!text, audio }
  } catch (e) {
    return { error: ['ref_timeout', 'ref_unavailable', 'ref_invalid', 'ref_duration'].includes(e.message) ? e.message : 'ref_failed' }
  } finally {
    if (owned) {
      const now = await lstat(dir).catch(() => null)
      if (now?.isDirectory() && now.dev === owned.dev && now.ino === owned.ino && dirname(dir) === temp && await realpath(dir).catch(() => null) === dir)
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
