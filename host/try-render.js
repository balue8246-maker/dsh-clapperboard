import { createHash, randomUUID } from 'node:crypto'
import { constants, open, rename, unlink } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { FFMPEG, FFPROBE } from './media.js'
import { isId } from './store.js'
import { tryAssetPath } from './try-assets.js'
import { tryPicks, tryReady } from './try-recipes.js'
import { HANG, runError, spawnLimited } from './try-run.js'

const fps = 24, maxBytes = 32 * 1024 * 1024
const mov = ['-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
  '-max_pixels', '9000000', '-max_streams', '16', '-threads', '2']
let pending

function plan({ assets, cuts, picks }) {
  if (!Array.isArray(assets) || assets.length !== 3 || !tryReady({ assets }) || [...assets].some(a => a !== null && (
    typeof a?.id !== 'string' || !/^[0-9a-f]{64}$/.test(a.id) || typeof a.audio !== 'boolean' ||
    !Number.isFinite(a.duration) || a.duration < 1 || a.duration > 60))) return { error: 'bad_assets' }
  if (!Array.isArray(cuts) || cuts.length < 2 || cuts.length > 9 || cuts[0] !== 0 || cuts.at(-1) !== 1 ||
      [...cuts].some((c, i) => !Number.isFinite(c) || (i && c <= cuts[i-1]))) return { error: 'bad_cuts' }
  if (!Array.isArray(picks) || picks.length !== cuts.length - 1 ||
      [...picks].some(p => !Number.isInteger(p) || p < 0 || p > 2)) return { error: 'bad_picks' }
  const frames = Math.round(assets[0].duration * fps)
  if (frames < picks.length) return { error: 'bad_cuts' }
  // Snap shared boundaries only once. Even very close cuts get a frame each.
  const edges = [0]
  for (let i = 1; i < cuts.length; i++) {
    edges.push(Math.min(frames - (picks.length - i), Math.max(edges[i-1] + 1, Math.round(cuts[i] * frames))))
  }
  // From here on a clip is its place among the ones there are, so a missing one leaves no gap in FFmpeg's inputs.
  const have = [0, 1, 2].filter(i => assets[i])
  return { assets: have.map(i => ({ id: assets[i].id, duration: assets[i].duration, audio: assets[i].audio })), frames, edges,
    takes: tryPicks({ assets, picks }), picks: tryPicks({ assets, picks }).map(pick => have.indexOf(pick)) }
}

// Only seekable, already-open regular files reach the MOV demuxer. No paths in
// the filter language, playlist probing, external tracks or network protocols.
async function run(bin, args, files, seconds) {
  const handles = []
  try {
    for (const path of files) {
      const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      handles.push(h)
      const info = await h.stat()
      if (!info.isFile() || !info.size || info.size > maxBytes) throw Error('bad_assets')
    }
    return await new Promise((resolve, reject) => {
      const stdio = bin === FFPROBE ? [handles[0].fd, 'pipe', 'ignore'] : ['ignore', 'ignore', 'ignore', ...handles.map(h => h.fd)]
      const child = spawnLimited(bin, ['-v', 'error', '-max_alloc', '134217728', ...args], seconds, {
        stdio, env: { PATH: process.env.PATH }, timeout: HANG, killSignal: 'SIGKILL'
      })
      let data = ''
      child.stdout?.on('data', chunk => {
        data += chunk
        if (data.length > 65536) child.kill('SIGKILL')
      })
      child.on('error', () => reject(Error('try_unavailable')))
      child.on('close', (code, signal) => {
        const error = runError(code, signal)
        error ? reject(Error(error)) : resolve(data)
      })
    })
  } finally { await Promise.all(handles.map(h => h.close())) }
}

async function probe(path) {
  const { streams } = JSON.parse(await run(FFPROBE, ['-show_entries',
    'stream=codec_type,codec_name,width,height,sample_aspect_ratio,nb_frames,avg_frame_rate,duration,color_space,color_primaries,color_transfer:stream_disposition=attached_pic:stream_side_data=rotation',
    '-of', 'json', ...mov, '-i', 'fd:'], [path], 20))
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!video?.width || !video.height) throw Error('bad_assets')
  return { video, audio: streams.find(s => s.codec_type === 'audio') }
}

function canvas(video) {
  const [n, d] = String(video.sample_aspect_ratio).split(':').map(Number)
  let w = video.width * (n > 0 && d > 0 ? n/d : 1), h = video.height
  const rotation = video.side_data_list?.find(s => Number.isFinite(s.rotation))?.rotation || 0
  if (Math.abs(rotation % 180) === 90) [w, h] = [h, w]
  const ratio = Math.min(1, 1280 / Math.max(w, h), 720 / Math.min(w, h))
  return [w, h].map(side => Math.max(2, 2 * Math.round(side * ratio / 2)))
}

function filters({ assets, frames, edges, picks }, w, h) {
  // Keep each used version running on one continuous A clock. A switch picks
  // the same instant in that version, even on a return or a one-frame cut.
  const used = [...new Set(picks)]
  const graph = used.map(i => `[${i}:V:0]settb=1/2400000,setpts=round((PTS-STARTPTS)*${assets[0].duration}/${assets[i].duration}),` +
    `fps=${fps}:start_time=0:round=up:eof_action=pass,tpad=stop_mode=clone:stop=${frames},trim=end_frame=${frames},` +
    `scale='max(2,2*round(min(${w},${h}*dar)/2))':'max(2,2*round(min(${h},${w}/dar)/2))':out_color_matrix=bt709:out_range=tv,` +
    `format=yuv420p,setsar=1,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2[v${i}]`)
  let top = `v${used[0]}`
  for (const i of used.slice(1)) {
    const enable = picks.flatMap((pick, j) => pick === i ? [`between(t,${edges[j]-.5}/${fps},${edges[j+1]-.5}/${fps})`] : []).join('+')
    graph.push(`[${top}][v${i}]overlay=shortest=1:enable='${enable}'[mix${i}]`)
    top = `mix${i}`
  }
  graph.push(`[${top}]settb=1/${fps},setpts=N,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709[out]`)
  if (assets[0].audio) {
    const samples = Math.round(assets[0].duration * 48000)
    graph.push(`[0:a:0]aresample=48000:async=1:first_pts=0,apad=whole_len=${samples},atrim=end_sample=${samples}[sound]`)
  }
  return graph.join(';')
}

async function render(store, film, files, edit) {
  const { frames, assets } = edit
  const { video: base } = await probe(files[0])
  const [w, h] = canvas(base)
  const temp = join(dirname(files[0]), `.render-${randomUUID()}.mp4`)
  try {
    await run(FFMPEG, ['-nostdin', '-n', '-xerror', '-filter_complex_threads', '2',
      ...files.flatMap((_, i) => [...mov, '-fd', String(i+3), '-i', 'fd:']),
      '-filter_complex', filters(edit, w, h), '-map', '[out]',
      ...(assets[0].audio ? ['-map', '[sound]', '-c:a', 'aac', '-b:a', '192k', '-ac', '2'] : ['-an']),
      '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'libx264', '-threads', '3', '-preset', 'veryfast',
      '-crf', '17', '-maxrate:v', '4M', '-bufsize:v', '4M', '-pix_fmt', 'yuv420p', '-r', String(fps), '-fps_mode', 'cfr',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-video_track_timescale', '24000', '-movie_timescale', '24000', '-movflags', '+faststart', '-fs', String(maxBytes), '-f', 'mp4', temp
    ], files, 1200)
    const { video, audio } = await probe(temp)
    if (video.codec_name !== 'h264' || video.width !== w || video.height !== h || Number(video.nb_frames) !== frames ||
        video.avg_frame_rate !== `${fps}/1` || [video.color_space, video.color_primaries, video.color_transfer].some(c => c !== 'bt709') ||
        (assets[0].audio ? audio?.codec_name !== 'aac' || !(Math.abs(Number(audio.duration) - assets[0].duration) < 0.025) : audio)) {
      throw Error('try_render_failed')
    }
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(temp)) hash.update(chunk)
    const id = hash.digest('hex')
    await rename(temp, tryAssetPath(store, film, id))
    return { id, duration: frames / fps, audio: !!audio }
  } finally { await unlink(temp).catch(() => {}) }
}

/** What the combined cut is made of, for putting it into the film: one shot per stretch that stays on one take. */
export async function tryCut(store, film, input) {
  const edit = plan(input || {})
  if (edit.error) return edit
  const path = tryAssetPath(store, film, input.output?.id)
  const { video } = await probe(path)
  const shots = []
  edit.takes.forEach((pick, i) => {
    const last = shots.at(-1)
    if (last?.pick === pick) last.end = edit.edges[i+1]
    else shots.push({ pick, start: edit.edges[i], end: edit.edges[i+1] })
  })
  return { path, fps, frames: edit.frames, size: [video.width, video.height], shots }
}

/** Render one edit at a time. Duplicate clicks share the running export. */
export async function renderTry(store, film, input) {
  if (!isId(film)) return { error: 'no_film' }
  const edit = plan(input || {})
  if (edit.error) return edit
  let files
  try {
    files = edit.assets.map(a => tryAssetPath(store, film, a.id))
    if (!files.every(isAbsolute)) return { error: 'bad_assets' }
  } catch { return { error: 'bad_assets' } }
  const key = JSON.stringify([files, edit])
  if (pending) return pending.key === key ? pending.result : { error: 'try_busy' }
  const result = render(store, film, files, edit).catch(e => ({
    error: ['bad_assets', 'try_timeout', 'try_unavailable'].includes(e.message) ? e.message : 'try_render_failed'
  }))
  pending = { key, result }
  try { return await result } finally { pending = null }
}
