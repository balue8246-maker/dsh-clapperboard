/**
 * 换个角度（白模）Host side:
 *   - depth: extract one frame with the existing ffmpeg capture, run depth.py,
 *     cache the 16-bit PNG and the source frame under films/<film>/depth/;
 *   - shared drag range (one definition used by depth.meta and POST recam);
 *   - POST recam: clamp camera → recam.py → films/<film>/recam/<id>/ →
 *     one draft camera note (white.png as its image);
 *   - camera note helper for the director message / clapperboard_notes list.
 */
import { statSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { captureFrameJpeg } from './media.js'
import { cameraPathsFor, expandHome, isId, nowIso, replaceableDraft, tc } from './store.js'
import { reconcileBeforeWrite } from './thread.js'

/**
 * What the wait is, the first time anyone on this machine asks for another angle: the tool (about 97 MB) is being
 * fetched. Sent with the 202 so the page can say it over the picture; the same words depth.py writes for the board.
 */
export const FIRST_DEPTH_SAY = '第一次换角度，要先下载一个工具（约 100 兆），只下这一次'

/** The one definition of the drag range (from skill/references/recam.md, measured on t2/l1). */
export const CAMERA_RANGE = Object.freeze({
  right: Object.freeze({ min: -15, max: 15 }),
  up: Object.freeze({ min: -5, max: 15 }),
  back: Object.freeze({ min: 0.8, max: 1.1 }),
})

export const CAMERA_DEFAULTS = Object.freeze({
  right: 0,
  up: 0,
  back: 1,
  pivot: Object.freeze([0.5, 0.5]),
})

/** Geometry parameters shared with recam.py (hfov/z0/eps are the three relief parameters). */
export const RELIEF_PARAMETERS = Object.freeze({
  hfov_deg: 55,
  z0: 10,
  eps_d: 0.05,
  depth_k: 1.0,
  splat: 2,
  near: 0.05,
})

/** Same fixed depth convention as depth.py / recam.md. */
export const DEPTH_CONVENTION = Object.freeze({
  near_bright: true,
  bit_depth: 16,
  type: 'relative_inverse_depth',
  k: 1.0,
  normalization: 'v = d / (d + k); q = round(v * 65535), d = max(raw, 0)',
  decode: 'v = q / 65535; d = k * v / (1 - v)',
  value_range: '0 = farthest/darkest, 65535 = nearest/brightest',
  note: '固定每张图不变的单调归一化；不是每图 min-max 拉伸。',
})

export const DEFAULT_WEIGHTS_DIR = join(homedir(), '.cache', 'clapperboard', 'depth-anything-v2-small-onnx')
const WEIGHT_FILES = [
  ['model.onnx', 127382],
  ['model.onnx_data', 98798080],
]

const DEPTH_MIN_MOVED = 0.05
const BACK_MIN_MOVED = 0.005

const isFile = async (path) => {
  try {
    const info = await stat(path)
    return info.isFile()
  } catch {
    return false
  }
}

const isNonEmptyFile = async (path) => {
  try {
    const info = await stat(path)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export function clampCamera(camera) {
  const right = clamp(camera.right, CAMERA_RANGE.right.min, CAMERA_RANGE.right.max)
  const up = clamp(camera.up, CAMERA_RANGE.up.min, CAMERA_RANGE.up.max)
  const back = clamp(camera.back, CAMERA_RANGE.back.min, CAMERA_RANGE.back.max)
  const clamped = right !== camera.right || up !== camera.up || back !== camera.back
  return {
    camera: { right, up, back, pivot: Array.isArray(camera.pivot) ? camera.pivot.slice(0, 2) : [0.5, 0.5] },
    clamped,
  }
}

/** Parse and validate the camera object (without clamping). */
export function parseCameraInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'bad_camera', message: 'camera 要写成 {right, up, back, pivot?} 的对象。' }
  }
  const allowed = new Set(['right', 'up', 'back', 'pivot'])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      return { error: 'bad_camera', message: `camera 里有不认识的键：${key}；只认 right、up、back、pivot。` }
    }
  }
  const num = (value, fallback, name) => {
    if (value === undefined || value === null) return { value: fallback }
    if (typeof value === 'boolean' || typeof value !== 'number' || !Number.isFinite(value)) {
      return { error: 'bad_camera', message: `camera.${name} 要是数字。` }
    }
    return { value }
  }
  const right = num(raw.right, 0, 'right')
  if (right.error) return right
  const up = num(raw.up, 0, 'up')
  if (up.error) return up
  const back = num(raw.back, 1, 'back')
  if (back.error) return back
  let pivot = [0.5, 0.5]
  if (raw.pivot !== undefined && raw.pivot !== null) {
    if (!Array.isArray(raw.pivot) || raw.pivot.length !== 2
      || typeof raw.pivot[0] !== 'number' || typeof raw.pivot[1] !== 'number'
      || !Number.isFinite(raw.pivot[0]) || !Number.isFinite(raw.pivot[1])) {
      return { error: 'bad_camera', message: 'camera.pivot 要是 [u, v] 两个数字（0 到 1）。' }
    }
    if (raw.pivot[0] < 0 || raw.pivot[0] > 1 || raw.pivot[1] < 0 || raw.pivot[1] > 1) {
      return { error: 'bad_camera', message: 'camera.pivot 的 u、v 都要在 0 到 1 之间。' }
    }
    pivot = [raw.pivot[0], raw.pivot[1]]
  }
  return { camera: { right: right.value, up: up.value, back: back.value, pivot } }
}

export function cameraMoved(camera) {
  return Math.abs(camera.right) >= DEPTH_MIN_MOVED
    || Math.abs(camera.up) >= DEPTH_MIN_MOVED
    || Math.abs(camera.back - 1) >= BACK_MIN_MOVED
}

/** Plain-language sentence for the owner; no degrees and no multiples. */
export function cameraComment(camera) {
  const parts = []
  if (Math.abs(camera.right) >= DEPTH_MIN_MOVED) {
    const dir = camera.right > 0 ? '往右绕' : '往左绕'
    const amount = Math.abs(camera.right) > 7.5 ? '一些' : '一点'
    parts.push(dir + amount)
  }
  if (Math.abs(camera.up) >= DEPTH_MIN_MOVED) {
    const dir = camera.up > 0 ? '抬高' : '放低'
    const amount = Math.abs(camera.up) > 4 ? '一些' : '一点'
    parts.push(dir + amount)
  }
  if (Math.abs(camera.back - 1) >= BACK_MIN_MOVED) {
    const dir = camera.back > 1 ? '往后退' : '往前推'
    const amount = Math.abs(camera.back - 1) > 0.05 ? '一些' : '一点'
    parts.push(dir + amount)
  }
  return `这一镜换个角度：${parts.join('、')}`
}

export function depthMetaFields() {
  return {
    depth_convention: DEPTH_CONVENTION,
    hfov_deg: RELIEF_PARAMETERS.hfov_deg,
    z0: RELIEF_PARAMETERS.z0,
    eps_d: RELIEF_PARAMETERS.eps_d,
    depth_k: RELIEF_PARAMETERS.depth_k,
    parameters: RELIEF_PARAMETERS,
    range: CAMERA_RANGE,
    dragRange: CAMERA_RANGE,
    defaults: CAMERA_DEFAULTS,
  }
}

/** Absolute paths for a camera note: recam dir, prompt.txt, original frame. */
export function cameraNotePaths(store, filmId, note) {
  return cameraPathsFor(resolve(store.filmDir(filmId)), note)
}

export function createRecamService({
  store,
  runner,
  weightsDir = DEFAULT_WEIGHTS_DIR,
  getController = () => null,
  logger = (...args) => console.error(...args),
} = {}) {
  if (!store) throw new Error('createRecamService needs store')
  if (!runner || typeof runner.run !== 'function') throw new Error('createRecamService needs runner')

  const depthStatus = new Map()
  const depthTasks = new Map()

  const depthDir = (filmId) => join(store.filmDir(filmId), 'depth')
  const depthPngPath = (filmId, label, frame) => join(depthDir(filmId), `${label}-${frame}.png`)
  const frameJpgPath = (filmId, label, frame) => join(depthDir(filmId), `${label}-${frame}.jpg`)
  const stateKey = (filmId, label, frame) => `${filmId}\u0000${label}\u0000${frame}`

  function weightsReady() {
    try {
      for (const [name, size] of WEIGHT_FILES) {
        const info = statSync(join(weightsDir, name))
        if (!info.isFile() || info.size !== size) return false
      }
      return true
    } catch {
      return false
    }
  }

  async function validateTarget(filmId, versionLabel, rawFrame, { requireVideo = false } = {}) {
    if (!isId(filmId)) return { error: 'no_film', status: 404 }
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film', status: 404 }
    if (!isId(versionLabel)) return { error: 'no_version', status: 404 }
    const versions = await store.readVersions(filmId)
    const version = versions.find((item) => item && item.label === versionLabel)
    if (!version) return { error: 'no_version', status: 404 }
    const shotsDoc = await store.readShots(filmId, versionLabel)
    if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_shots', status: 404 }
    if (rawFrame === undefined || rawFrame === null || rawFrame === '') {
      return { error: 'bad_frame', status: 400, message: '要给帧号 frame。' }
    }
    const frame = Number(rawFrame)
    if (!Number.isInteger(frame) || frame < 0) {
      return { error: 'bad_frame', status: 400, message: `帧号 ${rawFrame} 不是合法的整数帧号。` }
    }
    const meta = store.frameMeta(filmId, versionLabel, shotsDoc, frame)
    if (!meta || meta.error) {
      return { error: 'bad_frame', status: 400, message: `帧 ${frame} 超出这一版的范围。` }
    }
    if (requireVideo && !version.video) {
      return { error: 'no_video', status: 404, message: `版本 ${versionLabel} 没有成片，抽不出这一帧。` }
    }
    return { film, version, shotsDoc, frame, meta }
  }

  async function extractFrameIfNeeded(target) {
    const { film, version, shotsDoc, frame } = target
    const path = frameJpgPath(film.id, version.label, frame)
    if (await isFile(path)) return { ok: true, path }
    if (!version.video) return { ok: true, path, skipped: true }
    const fps = Number(version.fps) > 0 ? Number(version.fps) : (Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24)
    const widthRaw = Array.isArray(version.size) ? Number(version.size[0]) : 0
    const width = widthRaw > 0 ? Math.min(1920, widthRaw) : 960
    await mkdir(depthDir(film.id), { recursive: true })
    const ok = await captureFrameJpeg(store.mediaPath(film.id, version.label), frame, fps, path, width)
    if (!ok) {
      logger(`[clapperboard] frame capture failed: film=${film.id} version=${version.label} frame=${frame}`)
      return { ok: false, path, message: `抽不出第 ${frame} 帧，可能是成片文件不见了或读不了。`, error: 'frame_failed' }
    }
    return { ok: true, path }
  }

  async function runDepth(target) {
    const { film, version, frame } = target
    const depthPath = depthPngPath(film.id, version.label, frame)
    await mkdir(depthDir(film.id), { recursive: true })
    const frameRes = await extractFrameIfNeeded(target)
    if (!frameRes.ok) return frameRes
    const rawDir = typeof film.dir === 'string' ? film.dir.trim() : ''
    const progressDir = rawDir && isAbsolute(expandHome(rawDir)) ? expandHome(rawDir) : ''
    const result = await runner.run({
      film: film.id,
      script: 'depth.py',
      // The film's own folder, where the board reads 「刚才：…」 from (work.js readScript): depth.py says a line
      // there before and after the one-time download. No folder, no line.
      args: ['--image', frameRes.path, '--out', depthPath, ...(progressDir ? ['--progress-dir', progressDir] : [])],
    })
    if (!result.ok) return { error: result.error, message: result.message }
    if (!(await isNonEmptyFile(depthPath))) {
      const message = `depth.py 跑完了，但没有生成深度图（${depthPath}），可以再试一次。`
      logger(`[clapperboard] depth.py finished without output: ${depthPath}`)
      return { error: 'script_failed', message }
    }
    return { ok: true, path: depthPath, framePath: frameRes.path }
  }

  function startDepthTask(target) {
    const { film, version, frame } = target
    const key = stateKey(film.id, version.label, frame)
    const existing = depthTasks.get(key)
    if (existing) {
      const state = depthStatus.get(key)
      return { task: existing, first: state && typeof state.first === 'boolean' ? state.first : !weightsReady() }
    }
    const first = !weightsReady()
    depthStatus.set(key, { state: 'preparing', first })
    const task = (async () => {
      try {
        const result = await runDepth(target)
        if (!result.ok) {
          depthStatus.set(key, { state: 'failed', code: result.error, reason: result.message })
        } else {
          depthStatus.delete(key)
        }
        return result
      } catch (error) {
        const message = '深度图准备出错了，可以再试一次。'
        logger(`[clapperboard] depth task threw: ${String(error && error.stack || error)}`)
        depthStatus.set(key, { state: 'failed', code: 'script_failed', reason: message })
        return { error: 'script_failed', message }
      }
    })()
    depthTasks.set(key, task)
    task.then(() => {
      if (depthTasks.get(key) === task) depthTasks.delete(key)
    }, () => {
      if (depthTasks.get(key) === task) depthTasks.delete(key)
    })
    return { task, first }
  }

  async function getDepth({ film, version, frame, retry = false }) {
    const target = await validateTarget(film, version, frame, { requireVideo: true })
    if (target.error) return target
    const depthPath = depthPngPath(target.film.id, target.version.label, target.frame)
    if (await isFile(depthPath)) return { kind: 'png', path: depthPath }
    const key = stateKey(target.film.id, target.version.label, target.frame)
    const state = depthStatus.get(key)
    if (state && state.state === 'failed') {
      if (retry) {
        depthStatus.delete(key)
        if (depthTasks.has(key)) depthTasks.delete(key)
        const { first } = startDepthTask(target)
        return { kind: 'preparing', first }
      }
      return { kind: 'failed', reason: state.reason, code: state.code }
    }
    if (depthTasks.has(key)) {
      return { kind: 'preparing', first: state && typeof state.first === 'boolean' ? state.first : !weightsReady() }
    }
    const { first } = startDepthTask(target)
    return { kind: 'preparing', first }
  }

  async function ensureDepthReady(target) {
    const depthPath = depthPngPath(target.film.id, target.version.label, target.frame)
    if (await isFile(depthPath)) return { ok: true, path: depthPath }
    if (!target.version.video) {
      return { error: 'no_video', message: `版本 ${target.version.label} 没有成片，抽不出这一帧。` }
    }
    const key = stateKey(target.film.id, target.version.label, target.frame)
    const state = depthStatus.get(key)
    if (state && state.state === 'failed') {
      return { error: state.code, message: state.reason }
    }
    const { task } = startDepthTask(target)
    const result = await task
    if (!result || !result.ok) {
      return { error: result && result.error ? result.error : 'script_failed', message: result && result.message ? result.message : '深度图没准备好。' }
    }
    return { ok: true, path: depthPath }
  }

  async function depthMeta({ film, version, frame }) {
    const target = await validateTarget(film, version, frame)
    if (target.error) return target
    return {
      film: target.film.id,
      version: target.version.label,
      frame: target.frame,
      shot: target.meta.shot,
      ...depthMetaFields(),
      first: !weightsReady(),
    }
  }

  function nextRecamId() {
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  }

  async function createRecam(body) {
    const input = body || {}
    const target = await validateTarget(input.film, input.version, input.frame)
    if (target.error) return target
    const { film, version, shotsDoc, frame, meta } = target
    const shotId = input.shot === undefined || input.shot === null ? '' : String(input.shot)
    const shotIndex = shotsDoc.shots.findIndex((shot) => shot && String(shot.id) === shotId)
    if (!shotId || shotIndex < 0) {
      return { error: 'no_shot', status: 404, message: `这一版镜头表里没有镜头号 ${shotId || '(空)'}。` }
    }
    const shot = shotsDoc.shots[shotIndex]
    if (frame < Number(shot.start) || frame >= Number(shot.end)) {
      return { error: 'bad_frame', status: 400, message: `帧 ${frame} 不在镜头 ${shotId} 里（${shot.start}–${shot.end}）。` }
    }
    const parsed = parseCameraInput(input.camera)
    if (parsed.error) return { error: parsed.error, status: 400, message: parsed.message }
    const { camera, clamped } = clampCamera(parsed.camera)
    if (!cameraMoved(camera)) {
      return { error: 'camera_unchanged', status: 400, message: '这一镜几乎没怎么动，换个角度再松手。' }
    }
    // A new angle replaces this shot's camera draft. A draft that already went out with the owner's
    // message must stay, so reconcile first; again after the (slow) render, right before saving.
    const sameShotCamera = (note) => Boolean(note && note.kind === 'camera'
      && note.version === version.label && note.shot && String(note.shot.id) === shotId)
    const gate = async () => {
      const synced = await reconcileBeforeWrite(store, getController(), film.id, sameShotCamera)
      return synced.ok ? null : { error: 'try_again', status: 503, message: '暂时读不到导演会话，这一镜上一个机位可能已经发出，稍后再拖一次。' }
    }
    const refusedBefore = await gate()
    if (refusedBefore) return refusedBefore
    const depthReady = await ensureDepthReady(target)
    if (depthReady.error) {
      return { error: depthReady.error, message: depthReady.message }
    }
    // Best effort: make sure the source frame is on disk for recam.py / the director.
    const frameRes = await extractFrameIfNeeded(target)
    const framePath = frameRes.path
    const recamId = nextRecamId()
    const outDir = join(store.filmDir(film.id), 'recam', recamId)
    await mkdir(outDir, { recursive: true })
    const cameraArg = JSON.stringify(camera)
    const result = await runner.run({
      film: film.id,
      script: 'recam.py',
      args: [
        '--image', framePath,
        '--depth', depthReady.path,
        '--camera', cameraArg,
        '--out-dir', outDir,
      ],
    })
    if (!result.ok) return { error: result.error, message: result.message }
    let report
    try {
      report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8'))
    } catch {
      const message = 'recam.py 跑完了，但没有读到 report.json，可以再试一次。'
      logger(`[clapperboard] recam.py finished without readable report: ${join(outDir, 'report.json')}`)
      return { error: 'script_failed', status: 502, message }
    }
    const hole = report && Number.isFinite(Number(report.hole_fraction)) ? Number(report.hole_fraction) : null
    const comment = cameraComment(camera)
    const stamp = nowIso()
    const refusedAfter = await gate()
    if (refusedAfter) return refusedAfter
    const saved = await store.withFilmLock(film.id, async () => {
      const currentFilm = await store.getFilm(film.id)
      if (!currentFilm) return { error: 'no_film', status: 404 }
      const notes = await store.readNotes(film.id)
      const noteId = await store.nextNoteId(notes)
      const kept = notes.filter(note => !(sameShotCamera(note) && replaceableDraft(note)))
      const fps = Number(version.fps) > 0 ? Number(version.fps) : (Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24)
      const note = {
        id: noteId,
        film: film.id,
        version: version.label,
        kind: 'camera',
        state: 'draft',
        comment,
        frame,
        tc: meta.tc || tc(frame, fps),
        t_s: meta.t_s !== undefined ? meta.t_s : +(frame / fps).toFixed(3),
        shot: {
          id: String(shot.id),
          index: shotIndex + 1,
          start: shot.start,
          end: shot.end,
          note: shot.note || '',
        },
        camera,
        recam: recamId,
        image: `recam/${recamId}/white.png`,
        frameImage: `depth/${version.label}-${frame}.jpg`,
        by: 'owner',
        created: stamp,
      }
      kept.push(note)
      await store.writeNotes(film.id, kept)
      await store.touchFilm(film.id)
      return { note: store.noteWithImagePaths(film.id, note) }
    })
    if (saved.error) return saved
    return {
      note: saved.note,
      recam: { id: recamId, hole },
      clamped,
    }
  }

  async function recamMedia(filmId, id, name) {
    if (!isId(filmId)) return { error: 'no_film' }
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    if (!isId(id) || !['reproj', 'white', 'mask'].includes(name)) return { error: 'no_media' }
    const path = join(store.filmDir(filmId), 'recam', id, `${name}.png`)
    if (!(await isFile(path))) return { error: 'no_media' }
    return { path, mime: 'image/png' }
  }

  return {
    getDepth,
    depthMeta,
    createRecam,
    recamMedia,
    weightsReady,
  }
}
