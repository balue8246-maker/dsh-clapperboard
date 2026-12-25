/**
 * Clapperboard v0.2 store.
 *
 * One source of truth under `$DSH_HOME/clapperboard/`:
 *   films.json
 *   films/<film>/versions.json
 *   films/<film>/media/<label>.mp4
 *   films/<film>/shots/<label>.json
 *   films/<film>/thumbs/<label>/<shot>.jpg
 *   films/<film>/notes.jsonl
 *   films/<film>/notes/<id>.jpg  (follow-up: <id>.<n>.jpg)
 *
 * Every write goes through a `.tmp` + rename, and all writes to one film are
 * serialized. Page routes and agent tools share these functions.
 */
import { copyFile, link, lstat, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { resetLampIgnored } from './lamp-state.js'
import { clearSamplePickForDeletedNote, readSamples } from './samples.js'
import { clearCardLocksForDeletedNote, readCards } from './cards.js'
import { readAcks } from './acks.js'

export const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i
export const isId = (value) => typeof value === 'string' && ID.test(value)
// IDs are ASCII. Keep original spelling for display and references, but never
// allocate two names that would share a directory on case-insensitive APFS.
export const storageKey = (id) => id.toLowerCase()

export async function filmNames(root, films) {
  const names = films.map((film) => film.id)
  try {
    names.push(...await readdir(join(root, 'films')))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return names
}
export const MAX_NOTE_BYTES = 12 * 1024 * 1024
export const nowIso = () => new Date().toISOString()

export function newFilmId(taken) {
  let attempt = 0
  while (true) {
    attempt++
    const id = 'film-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + (attempt > 9 ? attempt : '')
    if (!taken.has(id) && isId(id)) return id
  }
}

/** The copied film's title: "<base> 2", "<base> 3", … skipping every title already in films.json. */
export function copyTitleFor(title, films) {
  const original = String(title ?? '')
  const suffix = /^(.*) (\d+)$/.exec(original)
  const base = suffix && suffix[1] ? suffix[1] : original
  const taken = new Set((films || []).map((film) => film && film.title))
  for (let n = 2; n < 10000; n++) {
    const candidate = `${base} ${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `${base} 10000`
}

async function linkOrCopyFile(source, dest) {
  await mkdir(dirname(dest), { recursive: true })
  try {
    await link(source, dest)
    return true
  } catch { /* fall back to a byte copy on another volume */ }
  await copyFile(source, dest)
  return true
}

async function copyFileIfExists(source, dest) {
  let info
  try {
    info = await stat(source)
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw error
  }
  if (!info.isFile()) return false
  await linkOrCopyFile(source, dest)
  return true
}

async function copyTreeIfExists(sourceDir, destDir) {
  let info
  try {
    info = await stat(sourceDir)
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw error
  }
  if (!info.isDirectory()) return false
  await mkdir(destDir, { recursive: true })
  const entries = await readdir(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    const source = join(sourceDir, entry.name)
    const dest = join(destDir, entry.name)
    if (entry.isDirectory()) await copyTreeIfExists(source, dest)
    else if (entry.isFile()) await linkOrCopyFile(source, dest)
  }
  return true
}

export function expandHome(path) {
  if (typeof path !== 'string') return path
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

export function defaultStoreRoot() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'clapperboard')
}

export function defaultFilmsRoot() {
  return join(homedir(), 'Clapperboard')
}

export function tc(frame, fps) {
  const rate = Number(fps) > 0 ? Number(fps) : 24
  const s = Math.floor(frame / rate)
  const f = Math.round(frame - s * rate)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}+${String(f).padStart(2, '0')}`
}

function sanitizeStrokes(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 64).map((stroke) => (Array.isArray(stroke) ? stroke.slice(0, 2000) : []))
}

function decodeJpeg(value) {
  if (typeof value !== 'string' || !value.length) return null
  const b64 = value.replace(/^data:image\/jpeg;base64,/, '')
  let buf
  try { buf = Buffer.from(b64, 'base64') } catch { return null }
  if (buf.length === 0 || buf.length >= MAX_NOTE_BYTES) return null
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null
  return buf
}

/** The one definition of where a camera note's files live: recam dir, prompt.txt, original frame. */
export function cameraPathsFor(filmDirAbs, note) {
  const dir = resolve(filmDirAbs, 'recam', typeof note.recam === 'string' ? note.recam : '')
  const frameRel = typeof note.frameImage === 'string' && note.frameImage
    ? note.frameImage
    : join('depth', `${note.version}-${note.frame}.jpg`)
  return { dir, prompt: join(dir, 'prompt.txt'), frame: resolve(filmDirAbs, frameRel) }
}

export function createStore({
  root = defaultStoreRoot(),
  filmsRoot = defaultFilmsRoot(),
} = {}) {
  const storeRoot = isAbsolute(root) ? root : resolve(root)
  const filmsRootPath = isAbsolute(expandHome(filmsRoot)) ? expandHome(filmsRoot) : resolve(expandHome(filmsRoot))
  const filmsFile = join(storeRoot, 'films.json')
  const workspaceFile = join(storeRoot, 'workspace.json')

  const filmLocks = new Map()
  const filmsLock = new Map()
  const workspaceLocks = new Map()

  function withLock(map, key, fn) {
    const prev = map.get(key) || Promise.resolve()
    const next = prev.then(fn, fn)
    map.set(key, next.catch(() => {}))
    return next
  }
  const withFilmLock = (id, fn) => withLock(filmLocks, id, fn)
  const withFilmsLock = (fn) => withLock(filmsLock, '*', fn)
  const withWorkspaceLock = (fn) => withLock(workspaceLocks, '*', fn)

  async function readWorkspaceRecord() {
    try {
      const raw = JSON.parse(await readFile(workspaceFile, 'utf8'))
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    } catch (error) {
      if (error && error.code === 'ENOENT') return {}
      throw error
    }
  }

  async function writeWorkspaceRecord(record) {
    await atomicWrite(workspaceFile, JSON.stringify(record, null, 2) + '\n')
  }

  async function atomicWrite(path, data) {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    await writeFile(tmp, data)
    await rename(tmp, path)
  }

  async function readFilmsDoc() {
    try {
      const raw = JSON.parse(await readFile(filmsFile, 'utf8'))
      return { version: 2, films: Array.isArray(raw.films) ? raw.films : [] }
    } catch (error) {
      if (error && error.code === 'ENOENT') return { version: 2, films: [] }
      throw error
    }
  }

  const filmDir = (id) => join(storeRoot, 'films', id)
  const storeSelf = { filmDir, atomicWrite }
  const versionsPath = (id) => join(filmDir(id), 'versions.json')
  const notesPath = (id) => join(filmDir(id), 'notes.jsonl')
  const shotsPath = (id, label) => join(filmDir(id), 'shots', `${label}.json`)
  const mediaPath = (id, label) => join(filmDir(id), 'media', `${label}.mp4`)
  const thumbsDir = (id, label) => join(filmDir(id), 'thumbs', label)
  const imageAbs = (id, relative) => join(filmDir(id), relative)

  function noteWithImagePaths(filmId, note) {
    if (!note || typeof note !== 'object') return note
    const decorated = { ...note }
    // A camera note carries where its white-model files live, so no caller rebuilds these paths.
    if (note.kind === 'camera' && typeof note.recam === 'string' && note.recam) {
      decorated.cameraPaths = cameraPathsFor(resolve(filmDir(filmId)), note)
    } else {
      delete decorated.cameraPaths
    }
    if (typeof note.image === 'string' && note.image) {
      decorated.imagePath = imageAbs(filmId, note.image)
    } else {
      delete decorated.imagePath
    }
    if (Array.isArray(note.thread)) {
      decorated.thread = note.thread.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry
        const next = { ...entry }
        if (typeof entry.image === 'string' && entry.image) {
          next.imagePath = imageAbs(filmId, entry.image)
        } else {
          delete next.imagePath
        }
        return next
      })
    }
    return decorated
  }

  async function listFilms() {
    return (await readFilmsDoc()).films
  }

  async function getFilm(id) {
    if (!isId(id)) return null
    return (await listFilms()).find((film) => film && film.id === id) || null
  }

  async function readVersions(id) {
    if (!isId(id)) return []
    try {
      const raw = JSON.parse(await readFile(versionsPath(id), 'utf8'))
      return Array.isArray(raw.versions) ? raw.versions : []
    } catch (error) {
      if (error && error.code === 'ENOENT') return []
      throw error
    }
  }

  async function writeVersions(id, versions) {
    await atomicWrite(versionsPath(id), JSON.stringify({ versions }, null, 2) + '\n')
  }

  async function readNotes(id) {
    if (!isId(id)) return []
    let raw
    try { raw = await readFile(notesPath(id), 'utf8') } catch (error) {
      if (error && error.code === 'ENOENT') return []
      throw error
    }
    return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  }

  async function writeNotes(id, notes) {
    await atomicWrite(notesPath(id), notes.map((note) => JSON.stringify(note)).join('\n') + (notes.length ? '\n' : ''))
  }

  async function readShots(id, label) {
    if (!isId(id) || !isId(label)) return null
    try {
      return JSON.parse(await readFile(shotsPath(id, label), 'utf8'))
    } catch (error) {
      if (error && error.code === 'ENOENT') return null
      throw error
    }
  }

  // Changes whenever this version's shot list is written again: a white model or new words can come in under the same label.
  async function shotsStamp(id, label) {
    if (!isId(id) || !isId(label)) return 0
    try { return Math.round((await stat(shotsPath(id, label))).mtimeMs) } catch { return 0 }
  }

  async function writeShots(id, label, shots) {
    await atomicWrite(shotsPath(id, label), JSON.stringify(shots, null, 2) + '\n')
  }

  async function writeImageRaw(id, relative, buffer) {
    await atomicWrite(imageAbs(id, relative), buffer)
  }

  // Check the very same index snapshot we commit. Different film locks alone
  // cannot stop two boards from claiming an unoccupied conversation at once.
  function sessionConflict(films, film) {
    if (film.state === 'archived' || !film.session?.id) return null
    const owner = ownerIn(films, film.session.id, film.id)
    return owner ? { error: 'session_taken', owner } : null
  }

  async function touchFilm(id, mutate, { expectedSession, restore, renameSession } = {}) {
    return withFilmsLock(async () => {
      const doc = await readFilmsDoc()
      const index = doc.films.findIndex((film) => film && film.id === id)
      if (index < 0) return null
      const film = doc.films[index]
      const previous = film.session?.id ?? null
      const archived = film.state === 'archived'
      if (expectedSession !== undefined && (archived || previous !== expectedSession)) return { error: 'stale' }
      if (mutate) mutate(film)
      if (archived || previous !== (film.session?.id ?? null) || renameSession) {
        const conflict = sessionConflict(doc.films, film)
        if (conflict) {
          if (!restore) return conflict
          film.session = null
        }
      }
      // Never rename a stale session before validating the binding, or write a
      // previously read session back over one selected in another window.
      if (renameSession && film.session?.id && film.state !== 'archived') {
        const renamed = await renameSession(film.session.id, film.title)
        if (renamed.error) return renamed
        film.session.title = renamed.title
      }
      film.updated = nowIso()
      doc.films[index] = film
      await atomicWrite(filmsFile, JSON.stringify({ version: 2, films: doc.films }, null, 2) + '\n')
      return film
    })
  }

  async function createFilm(film) {
    return withFilmLock(film.id, () => withFilmsLock(async () => {
      const doc = await readFilmsDoc()
      const names = await filmNames(storeRoot, doc.films)
      if (names.some((id) => storageKey(id) === storageKey(film.id))) return { error: 'film_exists' }
      const conflict = sessionConflict(doc.films, film)
      if (conflict) return conflict
      doc.films.push(film)
      await atomicWrite(filmsFile, JSON.stringify({ version: 2, films: doc.films }, null, 2) + '\n')
      return { film }
    }))
  }

  async function stageFilmCopy(sourceId, newId) {
    const versions = await readVersions(sourceId)
    const latest = versions.length ? versions[versions.length - 1] : null
    const label = latest && typeof latest === 'object' ? latest.label ?? null : null
    const parent = join(storeRoot, 'films')
    await mkdir(parent, { recursive: true })
    const tempDir = join(parent, `.copy-${newId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`)
    await mkdir(tempDir, { recursive: true })
    try {
      if (latest && typeof latest === 'object') {
        const copy = JSON.parse(JSON.stringify(latest))
        copy.decide = []
        copy.changed = []
        copy.open = []
        await atomicWrite(join(tempDir, 'versions.json'), JSON.stringify({ versions: [copy] }, null, 2) + '\n')
        if (isId(label)) {
          await copyFileIfExists(mediaPath(sourceId, label), join(tempDir, 'media', `${label}.mp4`))
          await copyFileIfExists(shotsPath(sourceId, label), join(tempDir, 'shots', `${label}.json`))
          await copyTreeIfExists(thumbsDir(sourceId, label), join(tempDir, 'thumbs', label))
          await copyTreeIfExists(join(filmDir(sourceId), 'clay', label), join(tempDir, 'clay', label))
          await (await import('./layers.js')).copyLayers(filmDir(sourceId), tempDir, label)
          const key = latest.series?.key
          if (typeof key === 'string' && /^[a-f0-9-]{36}$/.test(key)) {
            await copyTreeIfExists(join(filmDir(sourceId), 'series', key), join(tempDir, 'series', key))
          }
          if(latest.voice && /^[a-f0-9-]{36}$/.test(latest.voiceKey)){
            const {copyPlan}=await import('../skill/scripts/cuecut/plan.mjs')
            await copyPlan(filmDir(sourceId),tempDir,latest.voiceKey)
          }
        }
      }
      return { tempDir, label }
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  }

  /**
   * Copy a film's latest version into a fresh film directory, then write films.json last.
   * `options.provision({id, title, source})` may reserve a folder/session and return
   * `{folder, dir, session, rollback?}`; if it returns `{error}` nothing is committed.
   */
  async function copyFilm(sourceId, options = {}) {
    if (!isId(sourceId)) return { error: 'no_film' }
    return withFilmLock(sourceId, () => withFilmsLock(async () => {
      const doc = await readFilmsDoc()
      const source = doc.films.find((film) => film && film.id === sourceId)
      if (!source) return { error: 'no_film' }
      const title = options.title !== undefined ? options.title : copyTitleFor(source.title, doc.films)
      const taken = new Set((await filmNames(storeRoot, doc.films)).map(storageKey))
      const id = options.id || newFilmId(taken)
      if (taken.has(storageKey(id))) return { error: 'film_exists' }
      const staged = await stageFilmCopy(sourceId, id)
      let provisioned = {}
      try {
        if (typeof options.provision === 'function') {
          provisioned = await options.provision({ id, title, source })
        }
      } catch (error) {
        await rm(staged.tempDir, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      if (!provisioned) provisioned = {}
      if (provisioned.error) {
        await rm(staged.tempDir, { recursive: true, force: true }).catch(() => {})
        return provisioned
      }
      const stamp = nowIso()
      const film = {
        id,
        title,
        folder: typeof provisioned.folder === 'string' ? provisioned.folder : '',
        dir: typeof provisioned.dir === 'string' ? provisioned.dir : '',
        session: provisioned.session || null,
        state: 'active',
        created: stamp,
        updated: stamp,
        copiedFrom: { film: sourceId, version: staged.label, at: stamp },
      }
      const conflict = sessionConflict(doc.films, film)
      if (conflict) {
        await rm(staged.tempDir, { recursive: true, force: true }).catch(() => {})
        if (typeof provisioned.rollback === 'function') await provisioned.rollback().catch(() => {})
        return conflict
      }
      const target = filmDir(id)
      const rollback = async () => {
        await rm(target, { recursive: true, force: true }).catch(() => {})
        if (typeof provisioned.rollback === 'function') await provisioned.rollback().catch(() => {})
      }
      try {
        await mkdir(dirname(target), { recursive: true })
        await rename(staged.tempDir, target)
      } catch (error) {
        await rm(staged.tempDir, { recursive: true, force: true }).catch(() => {})
        await rollback()
        throw error
      }
      doc.films.push(film)
      try {
        await atomicWrite(filmsFile, JSON.stringify({ version: 2, films: doc.films }, null, 2) + '\n')
      } catch (error) {
        await rollback()
        throw error
      }
      return { film }
    }))
  }

  // A note's picture goes with the note. The picture of a white model he moved has the model itself beside it.
  async function dropImage(filmId, image) {
    const path = imageAbs(filmId, image)
    await unlink(path).catch(() => {})
    if (/^clay\/edit\/[^/]+\.png$/.test(image)) await unlink(path.replace(/png$/, 'json')).catch(() => {})
  }

  async function purgeFilm(id) {
    if (!isId(id)) return { error: 'no_film' }
    return withFilmLock(id, () => withFilmsLock(async () => {
      const doc = await readFilmsDoc()
      const index = doc.films.findIndex((film) => film && film.id === id)
      if (index < 0) return { error: 'no_film' }
      const film = doc.films[index]
      if (film.state !== 'archived') return { error: 'not_deleted' }
      const parent = resolve(storeRoot, 'films')
      const target = resolve(parent, id)
      if (dirname(target) !== parent || target !== resolve(filmDir(id))) return { error: 'bad_path' }
      let parentInfo = null
      try {
        parentInfo = await lstat(parent)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') return { error: 'bad_path' }
      }
      if (parentInfo && (parentInfo.isSymbolicLink() || !parentInfo.isDirectory())) return { error: 'bad_path' }
      let info = null
      try {
        info = await lstat(target)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') return { error: 'bad_path' }
      }
      if (info && (info.isSymbolicLink() || !info.isDirectory())) return { error: 'bad_path' }
      if (info) await rm(target, { recursive: true, force: true })
      doc.films.splice(index, 1)
      await atomicWrite(filmsFile, JSON.stringify({ version: 2, films: doc.films }, null, 2) + '\n')
      return {
        purged: true,
        session: film.session && typeof film.session.id === 'string' && film.session.id ? film.session.id : null,
      }
    }))
  }

  async function updateFilm(id, patch, renameSession) {
    if (!isId(id)) return null
    return withFilmLock(id, () => touchFilm(id, (film) => {
      for (const key of ['title', 'dir', 'session', 'state', 'final', 'seen', 'lampQuiet']) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) {
          if (patch[key] === undefined) delete film[key]
          else film[key] = patch[key]
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'archived')) {
        film.state = patch.archived ? 'archived' : (film.final ? 'final' : 'active')
        if (patch.archived) film.archivedAt = nowIso()
        else delete film.archivedAt
      }
    }, {
      expectedSession: patch.expectedSession,
      restore: patch.archived === false && !Object.hasOwn(patch, 'session'),
      renameSession,
    }))
  }

  /** The active (non-archived) film already bound to this session, if any. */
  function ownerIn(films, sessionId, exceptFilmId) {
    if (!sessionId) return null
    return films
      .filter((film) => film && film.id !== exceptFilmId && film.state !== 'archived'
        && film.session && film.session.id === sessionId)
      .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))[0] || null
  }

  async function sessionOwner(sessionId, exceptFilmId = '') {
    return ownerIn(await listFilms(), sessionId, exceptFilmId)
  }

  function frameMeta(filmId, versionLabel, shotsDoc, rawFrame) {
    const fps = Number(shotsDoc && shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24
    const total = Number(shotsDoc && shotsDoc.frames) || (shotsDoc && shotsDoc.shots && shotsDoc.shots.length ? shotsDoc.shots[shotsDoc.shots.length - 1].end : 0)
    const frame = Math.round(Number(rawFrame))
    if (!Number.isFinite(frame) || frame < 0 || frame >= total) return { error: 'bad_frame' }
    const list = (shotsDoc && shotsDoc.shots) || []
    const index = list.findIndex((shot) => frame >= shot.start && frame < shot.end)
    if (index < 0) return { error: 'bad_frame' }
    const s = list[index]
    return {
      frame,
      tc: tc(frame, fps),
      t_s: +(frame / fps).toFixed(3),
      shot: { id: String(s.id), index: index + 1, start: s.start, end: s.end, note: s.note || '' },
    }
  }

  async function nextNoteId(existing) {
    const taken = new Set(existing.map((note) => note.id))
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
      if (isId(id) && !taken.has(id)) return id
    }
    return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  }

  async function addNote(filmId, body) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const input = body || {}
      const versionLabel = String(input.version || '')
      if (!isId(versionLabel)) return { error: 'no_version' }
      const versions = await readVersions(filmId)
      if (!versions.some((version) => version.label === versionLabel)) return { error: 'no_version' }
      const kind = input.kind
      if (kind !== 'frame' && kind !== 'film' && kind !== 'mark' && kind !== 'text') return { error: 'bad_kind' }
      const comment = String(input.comment ?? '').trim()
      const strokes = sanitizeStrokes(input.strokes)
      if (!comment && !(kind === 'frame' && strokes.length) && kind !== 'mark' && kind !== 'text') return { error: 'empty_note' }
      let meta = null
      let textEdit = null
      let textShotId = ''
      if (kind === 'frame') {
        const shotsDoc = await readShots(filmId, versionLabel)
        if (!shotsDoc) return { error: 'no_version' }
        const built = frameMeta(filmId, versionLabel, shotsDoc, input.frame)
        if (built.error) return built
        meta = built
      } else if (kind === 'mark' && input.frame !== undefined && input.frame !== null) {
        const shotsDoc = await readShots(filmId, versionLabel)
        if (!shotsDoc) return { error: 'no_version' }
        const built = frameMeta(filmId, versionLabel, shotsDoc, input.frame)
        if (built.error) return built
        meta = built
      } else if (kind === 'text') {
        const shotsDoc = await readShots(filmId, versionLabel)
        if (!shotsDoc) return { error: 'no_version' }
        const list = Array.isArray(shotsDoc.shots) ? shotsDoc.shots : []
        textShotId = input.shot !== undefined && input.shot !== null ? String(input.shot) : ''
        const shotIndex = textShotId ? list.findIndex((item) => item && String(item.id) === textShotId) : -1
        if (shotIndex < 0) return { error: 'no_shot' }
        const shot = list[shotIndex]
        const rawText = input.text
        if (!rawText || typeof rawText !== 'object' || Array.isArray(rawText)) return { error: 'bad_body' }
        const textId = rawText.id !== undefined && rawText.id !== null ? String(rawText.id) : ''
        const line = Array.isArray(shot.texts)
          ? shot.texts.find((item) => item && String(item.id) === textId)
          : null
        // C1: `was` is the line as the page shows it. A table re-registered under the page (same-number
        // redelivery) may have moved or dropped that line; editing by id alone would land on another line.
        if (rawText.was !== undefined && rawText.was !== null) {
          const registered = line && typeof line.text === 'string' ? line.text : ''
          if (!line || String(rawText.was).trim() !== registered.trim()) return { error: 'text_changed' }
        }
        if (!textId || !line) return { error: 'no_text' }
        const from = typeof line.text === 'string' ? line.text : ''
        const to = typeof rawText.to === 'string' ? rawText.to.trim() : ''
        if (!to || to.length > 200 || to === from) return { error: 'bad_text' }
        const box = Array.isArray(line.box) ? line.box.slice(0, 4) : []
        textEdit = { id: String(line.id), from, to, box }
        const shotFrames = Number(shot.end) - Number(shot.start)
        const lineIn = Number.isInteger(line.in) ? line.in : 0
        const lineOut = Number.isInteger(line.out) ? line.out : shotFrames
        if (input.frame === undefined || input.frame === null) return { error: 'bad_frame' }
        const built = frameMeta(filmId, versionLabel, shotsDoc, input.frame)
        if (built.error) return built
        const shotFrame = built.frame - Number(shot.start)
        if (built.shot.id !== textShotId || shotFrame < lineIn || shotFrame >= lineOut) return { error: 'bad_frame' }
        meta = built
      }
      const notes = await readNotes(filmId)
      if (kind === 'text') {
        let existingIndex = -1
        for (let i = notes.length - 1; i >= 0; i--) {
          const item = notes[i]
          if (replaceableDraft(item) && isTextLineNote(item, versionLabel, textShotId, textEdit.id)) {
            existingIndex = i
            break
          }
        }
        if (!matchesDraft(notes[existingIndex], input.expected)) return { error: 'stale' }
        if (existingIndex >= 0) {
          const existing = notes[existingIndex]
          // An unanswered follow-up belongs to its original conversation, not this line edit.
          {
            const jpeg = decodeJpeg(input.image)
            let image
            if (jpeg) {
              image = `notes/${existing.id}.jpg`
              await writeImageRaw(filmId, image, jpeg)
            } else if (existing.image) {
              await unlink(imageAbs(filmId, existing.image)).catch(() => {})
            }
            const updated = {
              id: existing.id,
              ...(input.expected !== undefined ? {rev:(existing.rev || 0)+1} : {}),
              film: filmId,
              version: versionLabel,
              kind: 'text',
              state: 'draft',
              comment,
              frame: meta.frame,
              tc: meta.tc,
              t_s: meta.t_s,
              shot: meta.shot,
              text: textEdit,
              ...(Array.isArray(input.strokes) ? { strokes } : {}),
              ...(image ? { image } : {}),
              by: existing.by || 'owner',
              created: existing.created || nowIso(),
            }
            if (Array.isArray(existing.thread) && existing.thread.length) updated.thread = existing.thread
            notes[existingIndex] = updated
            await writeNotes(filmId, notes)
            await touchFilm(filmId)
            return { note: noteWithImagePaths(filmId, updated) }
          }
        }
      }
      const id = await nextNoteId(notes)
      let image
      const jpeg = decodeJpeg(input.image)
      if (jpeg) {
        image = `notes/${id}.jpg`
        await writeImageRaw(filmId, image, jpeg)
      }
      const note = {
        id,
        film: filmId,
        version: versionLabel,
        kind,
        state: 'draft',
        comment,
        ...(meta ? { frame: meta.frame, tc: meta.tc, t_s: meta.t_s, shot: meta.shot } : {}),
        ...(textEdit ? { text: textEdit } : {}),
        ...(textEdit && input.expected !== undefined ? {rev:1} : {}),
        ...(Array.isArray(input.strokes) ? { strokes } : {}),
        ...(image ? { image } : {}),
        by: 'owner',
        created: nowIso(),
      }
      notes.push(note)
      await writeNotes(filmId, notes)
      await touchFilm(filmId)
      return { note: noteWithImagePaths(filmId, note) }
    })
  }

  async function updateNote(filmId, noteId, change) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      if (!isId(noteId)) return { error: 'note_not_found' }
      const notes = await readNotes(filmId)
      const index = notes.findIndex((note) => note.id === noteId)
      if (index < 0) return { error: 'note_not_found' }
      const input = change || {}
      if ((input.delete || input.followup) && (notes[index].rev || 0) !== (input.rev ?? 0)) return { error: 'stale' }
      if (input.delete) {
        const note = notes[index]
        if (note.state !== 'draft') return { error: 'already_sent' }
        if (noteHasSentHistory(note)) {
          const removed = trimUnsentFollowups(note)
          notes[index] = note
          await writeNotes(filmId, notes)
          for (const entry of removed) {
            if (entry && entry.image) await dropImage(filmId, entry.image)
          }
          await touchFilm(filmId)
          return { note: noteWithImagePaths(filmId, note), trimmed: removed.length }
        }
        const [gone] = notes.splice(index, 1)
        await writeNotes(filmId, notes)
        // Best effort: the note is gone either way. A wall or card file that cannot be read or written must not leave
        // the deletion half done (its pictures kept, the caller told it failed and unable to retry); the stale pick
        // it would have cleared is then what there was before this cleanup existed.
        await clearSamplePickForDeletedNote(storeSelf, filmId, noteId, gone).catch(() => {})
        await clearCardLocksForDeletedNote(storeSelf, filmId, noteId, notes).catch(() => {})
        if (gone.image) await dropImage(filmId, gone.image)
        for (const entry of gone.thread || []) {
          if (entry && entry.image) await dropImage(filmId, entry.image)
        }
        if (gone.kind === 'decision' && gone.decision && gone.decision.final !== undefined) {
          const previous = [...notes].reverse().find((item) => item && item.kind === 'decision'
            && item.decision && item.decision.final !== undefined
            && (item.state !== 'draft' || noteHasSentHistory(item)))
          await touchFilm(filmId, (current) => {
            if (previous) {
              current.final = String(previous.decision.final)
              if (current.state !== 'archived') current.state = 'final'
            } else {
              delete current.final
              if (current.state !== 'archived') current.state = 'active'
            }
          })
        } else {
          await touchFilm(filmId)
        }
        return { deleted: noteId }
      }
      const note = notes[index]
      const stamp = nowIso()
      if (input.pass !== undefined && (typeof input.pass !== 'boolean' || input.followup || input.comment ||
          note.state !== (input.pass ? 'review' : 'passed') || input.rev !== (note.rev || 0) ||
          !note.answer || input.replyAt !== (note.answer.at ?? null))) return { error:'stale' }
      if (input.pass === true) {
        note.state = 'passed'
        note.passedAt = stamp
      }
      // 撤销「行」: a note he passed waits on him again. Only a passed note; anything else is left as it is.
      if (input.pass === false && note.state === 'passed') {
        note.state = 'review'
        delete note.passedAt
      }
      if (typeof input.comment === 'string' && input.comment.trim()) {
        note.comment = input.comment.trim()
      }
      if (input.followup && typeof input.followup === 'object') {
        const follow = input.followup
        const versionLabel = String(follow.version || '')
        const versions = await readVersions(filmId)
        if (!isId(versionLabel) || !versions.some((version) => version.label === versionLabel)) {
          return { error: 'no_version' }
        }
        const text = String(follow.comment ?? '').trim()
        const strokes = sanitizeStrokes(follow.strokes)
        let frame
        let shot
        if (follow.frame !== undefined && follow.frame !== null) {
          const shotsDoc = await readShots(filmId, versionLabel)
          if (!shotsDoc) return { error: 'no_version' }
          const built = frameMeta(filmId, versionLabel, shotsDoc, follow.frame)
          if (built.error) return built
          frame = built.frame
          shot = built.shot
        } else if (note.shot && typeof note.shot === 'object' && note.shot.id !== undefined && note.shot.id !== null) {
          shot = { ...note.shot }
        }
        const threadIndex = Array.isArray(note.thread) ? note.thread.length : 0
        let image
        const jpeg = decodeJpeg(follow.image)
        if (jpeg) {
          image = `notes/${note.id}.${threadIndex}.jpg`
          await writeImageRaw(filmId, image, jpeg)
        }
        if (!text && !strokes.length && !image) return { error: 'empty_note' }
        const entry = {
          by: 'owner',
          text,
          at: stamp,
          version: versionLabel,
          ...(frame !== undefined ? { frame } : {}),
          ...(shot ? { shot } : {}),
          ...(Array.isArray(follow.strokes) ? { strokes } : {}),
          ...(image ? { image } : {}),
        }
        note.thread = [...(Array.isArray(note.thread) ? note.thread : []), entry]
        // A pending follow-up must not withdraw a choice the director already saw.
        if (note.sentAt || Number.isInteger(note.sentSeq)) {
          note.sentChoice = { decision: note.decision, samplePick: note.samplePick }
        }
        if (input.rev !== undefined) note.rev = (note.rev || 0) + 1
        note.state = 'draft'
        delete note.sentAt
        delete note.passedAt
      }
      notes[index] = note
      await writeNotes(filmId, notes)
      await touchFilm(filmId)
      return { note: noteWithImagePaths(filmId, note) }
    })
  }

  // ---- 「这件事不要了」是一笔（ux-core）：一条没发的意见被删（输入口里手删、意见里的垃圾桶），它在后台连着的
  // 东西一起退——小样墙的勾、设定卡的锁、灯里主意的回答、对改动说「不行」的记录、定稿——都记在一条回收记录里，
  // 图先留着。note.restore 把整笔原样放回；note.purge（或十分钟后下一次有人删）才真的清掉图。
  // 中途任何一步写失败：这一笔动过的文件全部写回原样，回 try_again，等于没删。已发的历史从不进这一笔。
  const TRASH_KEEP_MS = 10 * 60 * 1000
  const trashPath = (id) => join(filmDir(id), 'trash.json')
  const txFiles = (id) => [notesPath(id), versionsPath(id), join(filmDir(id), 'samples.json'),
    join(filmDir(id), 'cards.json'), join(filmDir(id), 'acks.json'), trashPath(id)]
  const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const cloneJson = (value) => JSON.parse(JSON.stringify(value))

  async function readRaw(path) {
    try { return await readFile(path, 'utf8') } catch (error) {
      if (error && error.code === 'ENOENT') return null
      throw error
    }
  }

  async function readTrash(id) {
    const raw = await readRaw(trashPath(id))
    if (raw === null) return []
    try {
      const doc = JSON.parse(raw)
      return Array.isArray(doc.trash) ? doc.trash.filter((item) => item && typeof item === 'object') : []
    } catch { return [] }
  }

  async function writeTrash(id, trash) {
    await atomicWrite(trashPath(id), JSON.stringify({ trash }, null, 2) + '\n')
  }

  /** Run `fn` inside the film lock as one write: if it throws, every file it may have touched goes back as it was. */
  async function oneWrite(filmId, fn) {
    const film = await getFilm(filmId)
    const before = new Map()
    for (const path of txFiles(filmId)) before.set(path, await readRaw(path))
    try {
      return await fn()
    } catch {
      for (const [path, raw] of before) {
        try {
          if ((await readRaw(path)) === raw) continue
          if (raw === null) await unlink(path).catch(() => {})
          else await atomicWrite(path, raw)
        } catch {}
      }
      if (film) {
        await touchFilm(filmId, (current) => {
          if (film.final === undefined) delete current.final
          else current.final = film.final
          current.state = film.state
        }).catch(() => {})
      }
      return { error: 'try_again' }
    }
  }

  function changedById(before, after) {
    const out = []
    for (const item of before) {
      const now = after.find((other) => other && other.id === item.id)
      if (now && !sameJson(item, now)) out.push({ id: item.id, before: item, after: now })
    }
    return out
  }

  function trashImages(record) {
    const images = []
    const before = record.noteBefore || {}
    const kept = new Set()
    if (record.kind === 'trim' && record.noteAfter) {
      if (record.noteAfter.image) kept.add(record.noteAfter.image)
      for (const entry of record.noteAfter.thread || []) if (entry && entry.image) kept.add(entry.image)
    }
    if (before.image && !kept.has(before.image)) images.push(before.image)
    for (const entry of before.thread || []) if (entry && entry.image && !kept.has(entry.image)) images.push(entry.image)
    return images
  }

  async function dropTrashImages(filmId, records, notes) {
    const used = new Set()
    for (const note of notes) {
      if (note && note.image) used.add(note.image)
      for (const entry of (note && note.thread) || []) if (entry && entry.image) used.add(entry.image)
    }
    for (const record of records) {
      for (const image of trashImages(record)) {
        if (!used.has(image)) await dropImage(filmId, image)
      }
    }
  }

  function matchesDraft(note, expected) {
    if (expected === undefined) return !note?.rev
    return note ? expected?.id === note.id && expected.rev === (note.rev || 0) : expected === null
  }

  async function trashNote(filmId, noteId, rev = 0) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      if (!isId(noteId)) return { error: 'note_not_found' }
      const first = await readNotes(filmId)
      const found = first.find((note) => note.id === noteId)
      if (!found) return { error: 'note_not_found' }
      if (found.state !== 'draft') return { error: 'already_sent' }
      if ((found.rev || 0) !== rev) return { error: 'stale' }
      return oneWrite(filmId, async () => {
        const notes = await readNotes(filmId)
        const index = notes.findIndex((note) => note.id === noteId)
        const note = notes[index]
        const record = {
          id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          at: nowIso(),
          note: noteId,
          index,
          noteBefore: cloneJson(note),
        }
        let result
        if (noteHasSentHistory(note)) {
          // Sent before: only the words not sent yet go; the sent body and the director's replies stay his note.
          const removed = trimUnsentFollowups(note)
          notes[index] = note
          record.kind = 'trim'
          record.noteAfter = cloneJson(note)
          await writeNotes(filmId, notes)
          result = { note: noteWithImagePaths(filmId, note), trimmed: removed.length }
        } else {
          record.kind = 'whole'
          notes.splice(index, 1)
          await writeNotes(filmId, notes)
          // A wall or card file that cannot be read does not hold the deletion up (as before: its stale pick is what
          // there was before this cleanup existed). One that reads but cannot be written fails the whole write.
          const samplesBefore = await readSamples(storeSelf, filmId).then(cloneJson, () => null)
          if (samplesBefore && await clearSamplePickForDeletedNote(storeSelf, filmId, noteId, record.noteBefore)) {
            record.samples = changedById(samplesBefore, await readSamples(storeSelf, filmId))
          }
          const cardsBefore = await readCards(storeSelf, filmId).then(cloneJson, () => null)
          if (cardsBefore && await clearCardLocksForDeletedNote(storeSelf, filmId, noteId, notes)) {
            record.cards = changedById(cardsBefore, await readCards(storeSelf, filmId))
          }
          const decision = record.noteBefore.kind === 'decision' && record.noteBefore.decision
          if (decision && decision.final === undefined && decision.id !== undefined) {
            // 灯里的回答：主意的「要」记在题上，跟着这条草稿一起退（已发过的那次回答留着）。
            const versions = await readVersions(filmId)
            const version = versions.find((item) => item && item.label === decision.version)
            const question = version && (version.decide || []).find((item) => item && item.id === decision.id)
            if (question && question.kind === 'idea' && question.answer !== undefined) {
              const sent = notes.filter((item) => item && item.kind === 'decision' && item.decision
                && item.decision.version === decision.version && item.decision.id === decision.id
                && item.state !== 'draft').slice(-1)[0]
              const after = sent
                ? { answer: String(sent.decision.answer), answeredAt: sent.decisionAt || sent.created || nowIso() }
                : null
              record.question = {
                version: decision.version,
                id: decision.id,
                before: { answer: question.answer, answeredAt: question.answeredAt ?? null },
                after,
              }
              if (after) { question.answer = after.answer; question.answeredAt = after.answeredAt }
              else { delete question.answer; delete question.answeredAt }
              await writeVersions(filmId, versions)
            }
          }
          // 对改动说「不行」时记下的那一笔（ack=noted，指着这条草稿）：草稿不要了，它也回到没答。
          const acks = await readAcks(storeSelf, filmId)
          const noted = acks.filter((item) => item.note === noteId && item.state === 'noted')
          if (noted.length) {
            record.acks = noted
            await atomicWrite(join(filmDir(filmId), 'acks.json'),
              JSON.stringify({ acks: acks.filter((item) => !noted.includes(item)) }, null, 2) + '\n')
          }
          result = { deleted: noteId }
        }
        // Records nobody came back for (the page closed before its timeout): their pictures go now.
        const all = await readTrash(filmId)
        const stale = all.filter((item) => !(Date.now() - Date.parse(item.at) < TRASH_KEEP_MS))
        if (decision_final(record.noteBefore)) {
          const previous = [...notes].reverse().find((item) => item && item.kind === 'decision'
            && item.decision && item.decision.final !== undefined
            && (item.state !== 'draft' || noteHasSentHistory(item)))
          record.film = { before: { final: film.final ?? null, state: film.state } }
          const now = await touchFilm(filmId, (current) => {
            if (previous) {
              current.final = String(previous.decision.final)
              if (current.state !== 'archived') current.state = 'final'
            } else {
              delete current.final
              if (current.state !== 'archived') current.state = 'active'
            }
          })
          record.film.after = { final: (now && now.final) ?? null, state: now && now.state }
        } else {
          await touchFilm(filmId)
        }
        await writeTrash(filmId, [...all.filter((item) => !stale.includes(item)), record])
        await dropTrashImages(filmId, stale, notes).catch(() => {})
        return { ...result, trash: record.id }
      })
    })
  }

  function decision_final(note) {
    return !!(note && note.kind === 'decision' && note.decision && note.decision.final !== undefined
      && !noteHasSentHistory(note))
  }

  async function restoreTrash(filmId, trashId) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const record = (await readTrash(filmId)).find((item) => item.id === trashId)
      if (!record) return { error: 'trash_gone' }
      // 写之前核，冲突不写：跟着这条草稿一起退掉的每一样（墙上的勾、设定的锁、题上的回答、「不行」的记录、定稿）现在都还是
      // 退掉时的样子，同一件事（同一道题 / 同一行字 / 同一镜的机位）上也没有后来的草稿占着。有一样不是——他已经改选了——
      // 整件不恢复、什么都不写，回 trash_changed（409）。所以恢复要么整件回来，要么什么都没动；不再有「放回一半」。
      const notes = await readNotes(filmId)
      const at = notes.findIndex((note) => note.id === record.note)
      const old = record.noteBefore
      const acksNow = Array.isArray(record.acks) && record.acks.length ? await readAcks(storeSelf, filmId) : []
      const sameAck = (item) => (other) => other.version === item.version && other.kind === item.kind
        && other.say === item.say && sameJson(other.shots, item.shots)
      if (record.kind === 'trim') {
        if (at < 0 || !sameJson(notes[at], record.noteAfter)) return { error: 'trash_changed' }
      } else {
        if (at >= 0) return { error: 'trash_changed' }
        // A replacement gets a new id. Do not restore two drafts for one line, final, question or shot.
        if (record.film && ((film.final ?? null) !== record.film.after.final ||
          notes.some(n => n.state === 'draft' && decision_final(n)))) return { error: 'trash_changed' }
        const newer = (n) => n.state === 'draft' && !noteHasSentHistory(n) || n.created > old.created
        if (old.kind === 'text' && old.shot && old.text && notes.some(n =>
          isTextLineNote(n, old.version, old.shot.id, old.text.id) && newer(n))) return { error: 'trash_changed' }
        const decision = old.kind === 'decision' && old.decision
        if (decision && decision.final === undefined && decision.id !== undefined && notes.some(n =>
          n && n.kind === 'decision' && n.decision && n.decision.final === undefined
          && n.decision.version === decision.version && n.decision.id === decision.id && newer(n))) return { error: 'trash_changed' }
        if (['camera', 'clay'].includes(old.kind) && old.shot && notes.some(n => n && n.kind === old.kind && n.version === old.version
          && n.shot && String(n.shot.id) === String(old.shot.id) && newer(n))) return { error: 'trash_changed' }
        for (const [changes, read] of [[record.samples, readSamples], [record.cards, readCards]]) {
          if (!Array.isArray(changes) || !changes.length) continue
          const list = await read(storeSelf, filmId)
          if (changes.some((change) => !list.some((item) => item && item.id === change.id && sameJson(item, change.after)))) {
            return { error: 'trash_changed' }
          }
        }
        if (record.question) {
          const version = (await readVersions(filmId)).find((item) => item && item.label === record.question.version)
          const question = version && (version.decide || []).find((item) => item && item.id === record.question.id)
          const expected = record.question.after ? record.question.after.answer : undefined
          if (!question || question.withdrawn === true || question.answer !== expected) return { error: 'trash_changed' }
        }
        if (record.acks?.some((item) => acksNow.some(sameAck(item)))) return { error: 'trash_changed' }
      }
      return oneWrite(filmId, async () => {
        if (record.kind === 'trim') notes[at] = record.noteBefore
        else notes.splice(Math.min(Math.max(record.index, 0), notes.length), 0, record.noteBefore)
        await writeNotes(filmId, notes)
        const putBack = async (name, changes, read) => {
          if (!Array.isArray(changes) || !changes.length) return
          const list = await read(storeSelf, filmId)
          for (const change of changes) list[list.findIndex((item) => item && item.id === change.id)] = change.before
          await atomicWrite(join(filmDir(filmId), name + '.json'), JSON.stringify({ [name]: list }, null, 2) + '\n')
        }
        await putBack('samples', record.samples, readSamples)
        await putBack('cards', record.cards, readCards)
        if (record.question) {
          const versions = await readVersions(filmId)
          const version = versions.find((item) => item && item.label === record.question.version)
          const question = version.decide.find((item) => item && item.id === record.question.id)
          question.answer = record.question.before.answer
          if (record.question.before.answeredAt) question.answeredAt = record.question.before.answeredAt
          await writeVersions(filmId, versions)
        }
        if (Array.isArray(record.acks) && record.acks.length) {
          await atomicWrite(join(filmDir(filmId), 'acks.json'), JSON.stringify({ acks: [...acksNow, ...record.acks] }, null, 2) + '\n')
        }
        await writeTrash(filmId, (await readTrash(filmId)).filter((item) => item.id !== trashId))
        if (record.film) {
          await touchFilm(filmId, (current) => {
            if (record.film.before.final === null) delete current.final
            else current.final = record.film.before.final
            if (current.state !== 'archived') current.state = record.film.before.state
          })
        } else {
          await touchFilm(filmId)
        }
        await resetLampIgnored(storeSelf, filmId)
        return { note: noteWithImagePaths(filmId, record.noteBefore) }
      })
    })
  }

  async function purgeTrash(filmId, trashId) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      if (!(await getFilm(filmId))) return { error: 'no_film' }
      const all = await readTrash(filmId)
      const gone = all.filter((item) => item.id === trashId)
      if (!gone.length) return { purged: 0 }
      await writeTrash(filmId, all.filter((item) => item.id !== trashId))
      await dropTrashImages(filmId, gone, await readNotes(filmId))
      return { purged: gone.length }
    })
  }

  // ---- 哪几件事在输入口里（fx-restore）：composer.json 只记板子自己的条（source / ref / label），是哪一页、哪个会话写的。
  // 他在输入口里自己打的字、宿主的引用一个字都不进这个文件（片目录会被拷走；误贴进对话框的密钥不该变成这里的明文）
  // ——那一段由宿主和页面留在浏览器本地。条的 ref 是板子自己造的引用，指着的意见本来就存在 notes.json 里。
  // 写入带序号：同一页晚到的旧请求不盖新的。sid 和片现在绑的会话不是同一个：不写（not_owner）。
  // sent：跟着话发出去的「要小样 / 拼法 / 故事」条（没有 note 可对账的那几种）记一笔，之后任何一次写入、读取都不再带出它；
  // 意见条发没发以 notes 为准，不记在这里。旧文件里的 text / references：读的时候把字交给页面一次（legacy），
  // 下一次写入起文件里就没有字了。
  const composerPath = (id) => join(filmDir(id), 'composer.json')
  const emptyComposer = () => ({ chips: [], sent: [], tab: '', sid: '', seq: 0, at: null })
  const OWN_CHIP = /^clapperboard-(note|cut|ask|story|study):[^\s]{1,160}$/
  const ownChips = (list) => (Array.isArray(list) ? list : [])
    .filter((item) => item && typeof item === 'object' && typeof item.source === 'string' && OWN_CHIP.test(item.source)
      && typeof item.ref === 'string' && item.ref.length <= 20000)
    .map((item) => ({ source: item.source, ref: item.ref, ...(typeof item.label === 'string' ? { label: item.label.slice(0, 500) } : {}) }))
  const tombstones = (list) => [...new Set((Array.isArray(list) ? list : [])
    .filter((source) => typeof source === 'string' && OWN_CHIP.test(source) && !source.startsWith('clapperboard-note:')))].slice(-200)

  async function readComposer(filmId) {
    if (!isId(filmId) || !(await getFilm(filmId))) return { error: 'no_film' }
    // The file there but not readable (permissions, a disk error): say so. The film page and the inbox go on without it;
    // nothing is written over it (writeComposer refuses) — an empty list must never replace one that could not be read.
    let raw
    try { raw = await readRaw(composerPath(filmId)) } catch { return { ...emptyComposer(), unreadable: true } }
    if (raw === null) return emptyComposer()
    try {
      const doc = JSON.parse(raw)
      const sent = tombstones(doc.sent)
      const legacy = typeof doc.text === 'string' && doc.text.trim() && Array.isArray(doc.references)
        ? { text: doc.text, references: doc.references } : null
      return {
        chips: ownChips(doc.chips || doc.references).filter((item) => !sent.includes(item.source)),
        sent,
        tab: typeof doc.tab === 'string' ? doc.tab : '',
        sid: typeof doc.sid === 'string' ? doc.sid : '',
        seq: Number.isInteger(doc.seq) ? doc.seq : 0,
        at: doc.at || null,
        ...(legacy ? { legacy } : {}),
      }
    } catch { return emptyComposer() }
  }

  async function writeComposer(filmId, body) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const input = body || {}
      // A page from before this change still posts {text, references}: its chips are kept, its words are not.
      const list = input.chips !== undefined ? input.chips : input.references !== undefined ? input.references : []
      if (!Array.isArray(list) || list.length > 200) return { error: 'bad_body' }
      if (list.some((item) => !item || typeof item !== 'object' || typeof item.source !== 'string' || typeof item.ref !== 'string')) return { error: 'bad_body' }
      if (input.sent !== undefined && !Array.isArray(input.sent)) return { error: 'bad_body' }
      const sid = typeof input.sid === 'string' ? input.sid.slice(0, 128) : ''
      const tab = typeof input.tab === 'string' ? input.tab.slice(0, 64) : ''
      const bound = (film.director && film.director.id) || (film.session && film.session.id) || ''
      if (sid && bound && sid !== bound) return { error: 'not_owner' }
      const before = await readComposer(filmId)
      if (before.unreadable) return { error: 'try_again' }
      const seq = Number.isInteger(input.seq) && input.seq > 0 ? input.seq : 0
      if (seq && before.tab === tab && before.sid === sid && seq <= before.seq) return { chips: before.chips, sent: before.sent, tab, sid, seq: before.seq, at: before.at, stale: true }
      const sent = tombstones([...before.sent, ...(input.sent || [])])
      const chips = ownChips(list).filter((item) => !sent.includes(item.source))
      const doc = { chips, sent, tab, sid, seq, at: nowIso() }
      // Words an older version left in this file stay until a page says it has them (moved: it wrote them to the browser
      // and read them back). A page that could not store them, or one from before this change, erases nothing.
      const legacy = before.legacy && input.moved !== true ? { text: before.legacy.text, references: before.legacy.references } : null
      // An emptied list is written, not unlinked: the file keeps the sequence number, so a late request from the same
      // page cannot bring an old list back over the clear.
      await atomicWrite(composerPath(filmId), JSON.stringify(legacy ? { ...doc, ...legacy } : doc) + '\n')
      return doc
    })
  }


  async function decide(filmId, body) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const input = body || {}
      const versions = await readVersions(filmId)
      const notes = await readNotes(filmId)
      const stamp = nowIso()
      const hasFinal = Object.prototype.hasOwnProperty.call(input, 'final') && input.final !== undefined && input.final !== null
      if (hasFinal) {
        const label = String(input.final)
        if (!isId(label) || !versions.some((version) => version.label === label)) return { error: 'no_version' }
        let index = -1
        for (let i = notes.length - 1; i >= 0; i--) {
          const item = notes[i]
          if (item && item.kind === 'decision' && item.decision && item.decision.final !== undefined
            && item.state === 'draft' && !noteHasSentHistory(item)) {
            index = i
            break
          }
        }
        if (!matchesDraft(notes[index], input.expected)) return { error: 'stale' }
        if (index < 0) {
          const id = await nextNoteId(notes)
          notes.push({
            id,
            film: filmId,
            version: label,
            kind: 'decision',
            state: 'draft',
            comment: `定稿 ${label}`,
            decision: { final: label },
            by: 'owner',
            created: stamp,
          })
          index = notes.length - 1
        } else {
          const note = notes[index]
          note.version = label
          note.comment = `定稿 ${label}`
          note.decision = { final: label }
          note.state = 'draft'
          delete note.sentAt
          delete note.passedAt
          delete note.sentSeq
        }
        const note = notes[index]
        if (input.expected !== undefined) note.rev = (note.rev || 0) + 1
        await writeNotes(filmId, notes)
        await touchFilm(filmId, (current) => {
          current.final = label
          if (current.state !== 'archived') current.state = 'final'
        })
        await resetLampIgnored(storeSelf, filmId)
        return { note }
      }
      const versionLabel = String(input.version || '')
      if (!isId(versionLabel)) return { error: 'no_version' }
      const version = versions.find((item) => item.label === versionLabel)
      if (!version) return { error: 'no_version' }
      const qid = String(input.id || '')
      const question = (version.decide || []).find((item) => item && item.id === qid)
      if (!question || question.withdrawn === true) return { error: 'no_question' }
      if (!sameRound(question, input.round)) return { error:'stale' }
      const isIdea = question.kind === 'idea'
      // Unversioned first-edition callers predate option ids. A versioned
      // selection must prove the exact option, never just supply a label.
      let selection = input.answer
      if (input.optionId !== undefined || input.round !== undefined) {
        const index = optionIds(versionLabel,question).indexOf(input.optionId)
        if (index < 0) return { error:'stale' }
        const option = question.options[index]
        selection = isIdea ? index : option.label ?? option
        if (input.answer !== undefined && String(input.answer)!==String(selection)) return { error:'stale' }
      }
      if (selection === undefined || selection === null) return { error: 'bad_body' }
      let answer
      let comment
      if (isIdea) {
        const normalized = normalizeIdeaAnswer(selection)
        if (normalized === null) return { error: 'bad_body' }
        answer = normalized
        comment = normalized === '1' ? ideaChangeText(question.q) : ''
      } else {
        answer = String(selection)
        comment = answer
      }
      const matches = draftsReplacedByDecision({ version: versionLabel, id: qid })
      const prior = notes.findLast(note => matches(note) && note.state === 'draft' && !noteHasSentHistory(note))
      if (!matchesDraft(prior, input.expected)) return { error: 'stale' }
      if (isIdea && answer === '0' && notes.some((note) => matches(note) && noteWasSent(note))) {
        return { sent: true, cleared: 0 }
      }
      if (isIdea) {
        question.answer = answer
        question.answeredAt = stamp
        version.decide = version.decide.map((item) => (item && item.id === qid ? question : item))
        await writeVersions(filmId, versions)
      }
      if (isIdea && answer === '0') {
        // Answering an idea with 0 (不用) generates no opinion: drop any still-draft opinion for it.
        let removed = 0
        for (let i = notes.length - 1; i >= 0; i--) {
          if (notes[i] === prior) {
            notes.splice(i, 1)
            removed++
          }
        }
        if (removed) {
          await writeNotes(filmId, notes)
          await touchFilm(filmId)
        } else if (isIdea) {
          await touchFilm(filmId)
        }
        await resetLampIgnored(storeSelf, filmId)
        return { note: null }
      }
      let index = notes.indexOf(prior)
      if (index < 0) {
        const id = await nextNoteId(notes)
        notes.push({
          id,
          film: filmId,
          version: versionLabel,
          kind: 'decision',
          state: 'draft',
          comment,
          decision: { version: versionLabel, id: qid, answer, ...(question.round && {round:question.round}), ...(input.optionId && {optionId:input.optionId}) },
          by: 'owner',
          created: stamp,
          decisionAt: stamp,
        })
        index = notes.length - 1
      } else {
        const note = notes[index]
        note.version = versionLabel
        note.comment = comment
        note.decision = { version: versionLabel, id: qid, answer, ...(question.round && {round:question.round}), ...(input.optionId && {optionId:input.optionId}) }
        note.state = 'draft'
        note.decisionAt = stamp
        delete note.sentAt
        delete note.passedAt
        delete note.sentSeq
      }
      const note = notes[index]
      if (input.expected !== undefined) note.rev = (note.rev || 0) + 1
      await writeNotes(filmId, notes)
      await touchFilm(filmId)
      await resetLampIgnored(storeSelf, filmId)
      return { note }
    })
  }

  async function clearDecision(filmId, body) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const input = body || {}
      const versionLabel = String(input.version || '')
      if (!isId(versionLabel)) return { error: 'no_version' }
      const versions = await readVersions(filmId)
      const version = versions.find((item) => item && item.label === versionLabel)
      if (!version) return { error: 'no_version' }
      const qid = String(input.id || '')
      const question = (version.decide || []).find((item) => item && item.id === qid)
      if (!question || question.withdrawn === true) return { error: 'no_question' }
      const notes = await readNotes(filmId)
      const matches = (note) => note && note.kind === 'decision' && note.decision
        && note.decision.version === versionLabel && note.decision.id === qid
      if (notes.some((note) => matches(note) && noteWasSent(note))) {
        return { sent: true, cleared: 0 }
      }
      // Old clients send neither field. New clients must identify exactly the draft they saw;
      // a re-answer may keep the id but changes decisionAt. Never turn a partial guard into an unconditional clear.
      if ('noteId' in input || 'decisionAt' in input || notes.some(n => matches(n) && n.rev)) {
        if (notes.some(note => matches(note) && note.id === input.noteId && (note.state !== 'draft' || noteHasSentHistory(note)))) {
          return { sent: true, cleared: 0 }
        }
        const drafts = notes.filter(note => matches(note) && note.state === 'draft')
        const target = drafts.at(-1)
        // An idea may still be answered after its draft was discarded from 意见.
        const revision = target ? target.decisionAt || target.created : question.answeredAt
        if ((target?.rev || 0) !== (input.rev || 0) || drafts.length > 1 || input.noteId !== (target?.id ?? null) || !revision || input.decisionAt !== revision
          || (question.kind === 'idea' && question.answeredAt && question.answeredAt !== revision)) {
          return { changed: true, cleared: 0 }
        }
      }
      const kept = []
      let removed = 0
      let sent = false
      for (const note of notes) {
        const match = matches(note)
        if (!match) { kept.push(note); continue }
        if (note.state === 'draft') { removed++; continue }
        sent = true
        kept.push(note)
      }
      if (removed) {
        await writeNotes(filmId, kept)
        await touchFilm(filmId)
      }
      if (question.kind === 'idea') {
        const sentNote = kept.filter((note) => note && note.kind === 'decision' && note.decision
          && note.decision.version === versionLabel && note.decision.id === qid && note.state !== 'draft').slice(-1)[0]
        if (sentNote) {
          question.answer = String(sentNote.decision.answer)
          question.answeredAt = sentNote.decisionAt || sentNote.created || nowIso()
        } else {
          delete question.answer
          delete question.answeredAt
        }
        version.decide = version.decide.map((item) => (item && item.id === qid ? question : item))
        await writeVersions(filmId, versions)
        await touchFilm(filmId)
      }
      return { sent, cleared: removed }
    })
  }

  async function addSpoken(filmId, body) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      const input = body || {}
      const versionLabel = String(input.version || '')
      const versions = await readVersions(filmId)
      if (!isId(versionLabel) || !versions.some((version) => version.label === versionLabel)) return { error: 'no_version' }
      const comment = typeof input.comment === 'string' ? input.comment : ''
      if (!comment.trim()) return { error: 'empty_note' }
      const shotsDoc = await readShots(filmId, versionLabel)
      if (!shotsDoc) return { error: 'no_version' }
      const list = shotsDoc.shots || []
      let meta = null
      if (input.frame !== undefined && input.frame !== null) {
        const built = frameMeta(filmId, versionLabel, shotsDoc, input.frame)
        if (built.error) return built
        meta = { frame: built.frame, tc: built.tc, t_s: built.t_s, shot: built.shot }
        if (input.shot !== undefined && input.shot !== null && String(input.shot) !== built.shot.id) {
          return { error: 'no_shot' }
        }
      } else if (input.shot !== undefined && input.shot !== null && input.shot !== '') {
        const shotId = String(input.shot)
        const index = list.findIndex((shot) => String(shot.id) === shotId)
        if (index < 0) return { error: 'no_shot' }
        const s = list[index]
        meta = { shot: { id: String(s.id), index: index + 1, start: s.start, end: s.end, note: s.note || '' } }
      }
      const notes = await readNotes(filmId)
      const id = await nextNoteId(notes)
      const stamp = nowIso()
      const note = {
        id,
        film: filmId,
        version: versionLabel,
        kind: 'spoken',
        state: 'sent',
        comment,
        ...(meta ? meta : {}),
        by: 'director',
        created: stamp,
        sentAt: stamp,
      }
      notes.push(note)
      await writeNotes(filmId, notes)
      await touchFilm(filmId)
      return { note }
    })
  }

  async function answerNote(filmId, noteId, input) {
    if (!isId(filmId)) return { error: 'no_film' }
    return withFilmLock(filmId, async () => {
      const film = await getFilm(filmId)
      if (!film) return { error: 'no_film' }
      if (!isId(noteId)) return { error: 'note_not_found' }
      const notes = await readNotes(filmId)
      const index = notes.findIndex((note) => note.id === noteId)
      if (index < 0) return { error: 'note_not_found' }
      const versions = await readVersions(filmId)
      const versionLabel = input && input.version !== undefined && input.version !== null && input.version !== ''
        ? String(input.version)
        : (versions.length ? versions[versions.length - 1].label : '')
      if (!isId(versionLabel) || !versions.some((version) => version.label === versionLabel)) return { error: 'no_version' }
      const shotsDoc = await readShots(filmId, versionLabel)
      if (!shotsDoc) return { error: 'no_version' }
      const checked = validateAnswer(input || {}, versionLabel, (shotsDoc.shots || []).map((shot) => String(shot.id)))
      if (checked.error) return checked
      const note = notes[index]
      appendAnswer(note, checked.answer)
      notes[index] = note
      await writeNotes(filmId, notes)
      await touchFilm(filmId)
      return { note: noteWithImagePaths(filmId, note), answer: checked.answer }
    })
  }

  return {
    root: storeRoot,
    filmsRoot: filmsRootPath,
    filmsFile,
    workspaceFile,
    withFilmLock,
    withFilmsLock,
    withWorkspaceLock,
    readWorkspaceRecord,
    writeWorkspaceRecord,
    atomicWrite,
    filmDir,
    versionsPath,
    notesPath,
    shotsPath,
    mediaPath,
    thumbsDir,
    imageAbs,
    dropImage,
    listFilms,
    getFilm,
    readVersions,
    writeVersions,
    readNotes,
    writeNotes,
    readShots,
    shotsStamp,
    writeShots,
    writeImageRaw,
    touchFilm,
    createFilm,
    copyFilm,
    purgeFilm,
    updateFilm,
    sessionOwner,
    addNote,
    updateNote,
    trashNote,
    restoreTrash,
    purgeTrash,
    readComposer,
    composerPath,
    writeComposer,
    decide,
    clearDecision,
    addSpoken,
    answerNote,
    noteWithImagePaths,
    // internal helpers used by publish / director inside a film lock
    frameMeta,
    nextNoteId,
    decodeJpeg,
    sanitizeStrokes,
    exists: existsSync,
  }
}

function normalizeIdeaAnswer(value) {
  if (value === 1 || value === '1') return '1'
  if (value === 0 || value === '0') return '0'
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '1' || text === '试试' || text === '导演想这样') return '1'
    if (text === '0' || text === '不用' || text === '现在这样') return '0'
  }
  return null
}

export function ideaChangeText(say) {
  const base = String(say ?? '').trim()
  if (!base) return '按这个改'
  return /[。.!?！？；;，,]$/.test(base) ? `${base}按这个改` : `${base}，按这个改`
}

/** 1-based place of a text edit's line in a registered shot table; 0 when that table no longer has the line. */
function textLineNumber(shotsDoc, shotId, text) {
  const shots = shotsDoc && Array.isArray(shotsDoc.shots) ? shotsDoc.shots : null
  if (!shots || !shotId || text.id === undefined || text.id === null) return 0
  const shot = shots.find((item) => item && String(item.id) === shotId)
  const lines = shot && Array.isArray(shot.texts) ? shot.texts : []
  const index = lines.findIndex((item) => item && String(item.id) === String(text.id))
  if (index < 0) return 0
  if (typeof text.from === 'string' && lines[index].text !== text.from) return 0
  return index + 1
}

/**
 * Plain-language line for a kind=text note: 改字（镜 k3 第 2 行）：『old』→『new』；comment.
 * The line number comes only from `shotsDoc` (the note version's current table); without a table, or when
 * the table no longer has that line, it is left out (the old and new words already name the line).
 */
export function textNoteWords(note, shotsDoc = null) {
  const text = note && typeof note.text === 'object' && note.text ? note.text : {}
  const shotId = note && note.shot && note.shot.id !== undefined ? String(note.shot.id) : ''
  const lineNo = textLineNumber(shotsDoc, shotId, text)
  const where = lineNo ? `镜 ${shotId || '—'} 第 ${lineNo} 行` : `镜 ${shotId || '—'}`
  const head = `改字（${where}）：『${text.from ?? ''}』→『${text.to ?? ''}』`
  const comment = typeof note.comment === 'string' ? note.comment.trim() : ''
  return comment ? `${head}；${comment}` : head
}

/** A text note on this version, shot and line: a re-edit of that line takes the place of its draft. */
export function isTextLineNote(note, versionLabel, shotId, textId) {
  return Boolean(note && note.kind === 'text' && note.version === versionLabel
    && note.shot && String(note.shot.id) === shotId
    && note.text && String(note.text.id) === textId)
}

/** The drafts a POST note body would take the place of (a re-edited line), or null when it only adds. */
export function draftsReplacedBy(body) {
  if (!body || body.kind !== 'text' || !body.text || typeof body.text !== 'object') return null
  const versionLabel = String(body.version || '')
  const shotId = body.shot !== undefined && body.shot !== null ? String(body.shot) : ''
  const textId = body.text.id !== undefined && body.text.id !== null ? String(body.text.id) : ''
  return (note) => isTextLineNote(note, versionLabel, shotId, textId)
}

/**
 * The decision notes a POST decide body works on: a final pick takes the place of the final draft;
 * an answer rewrites (or, for an idea answered 0, drops) this question's draft.
 */
export function draftsReplacedByDecision(body) {
  if (!body || typeof body !== 'object') return null
  if (body.final !== undefined && body.final !== null) {
    return (note) => Boolean(note && note.kind === 'decision' && note.decision && note.decision.final !== undefined)
  }
  const versionLabel = String(body.version || '')
  const qid = String(body.id || '')
  return (note) => Boolean(note && note.kind === 'decision' && note.decision
    && note.decision.version === versionLabel && note.decision.id === qid)
}

/** A note has been sent once the director answered it, even if an owner follow-up pulled it back to draft. */
export function noteWasSent(note) {
  if (!note || typeof note !== 'object') return false
  if (note.answer) return true
  return Array.isArray(note.thread) && note.thread.some((entry) => entry && typeof entry === 'object' && entry.answer)
}

// A pending follow-up belongs to the earlier conversation, never to a replacement line or camera angle.
export function replaceableDraft(note) {
  return note?.state === 'draft' && !noteHasSentHistory(note) && !note.thread?.length
}

/** A note has sent history when the director answered or it was marked sent before a follow-up pulled it to draft. */
export function noteHasSentHistory(note) {
  if (!note || typeof note !== 'object') return false
  if (note.delivery) return true
  if (noteWasSent(note)) return true
  if (note.sentSeq !== undefined && note.sentSeq !== null) return true
  if (note.sentAt !== undefined && note.sentAt !== null) return true
  return note.state === 'sent' || note.state === 'review' || note.state === 'passed'
}

function splitPendingFollowups(note) {
  const thread = Array.isArray(note && note.thread) ? note.thread : []
  let lastAnswer = -1
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i] && thread[i].answer) { lastAnswer = i; break }
  }
  let cut = thread.length
  while (cut - 1 > lastAnswer && thread[cut - 1] && thread[cut - 1].by === 'owner') cut--
  return { thread, cut, pending: thread.slice(cut) }
}

/** Drop only the unsent owner follow-ups after the last director answer; the sent body and replies stay. */
export function trimUnsentFollowups(note) {
  if (!note || typeof note !== 'object') return []
  const { thread, cut, pending } = splitPendingFollowups(note)
  if (noteWasSent(note)) note.state = 'review'
  else if (noteHasSentHistory(note)) note.state = 'sent'
  delete note.passedAt
  if (!pending.length) return []
  note.thread = thread.slice(0, cut)
  return pending
}

/** Validate one director answer and build the stored `answer` object. */
export function validateAnswer(input, versionLabel, shotIds) {
  const verdict = input && input.verdict
  if (!['fixed', 'not_fixed', 'shot_removed'].includes(verdict)) {
    return { error: 'bad_verdict', message: 'verdict 只能是 fixed / not_fixed / shot_removed，改成合法值再交。' }
  }
  let shots
  if (input && input.shots !== undefined && input.shots !== null) {
    if (!Array.isArray(input.shots)) {
      return { error: 'bad_shots', message: 'shots 要是镜头号数组，例如 ["k2"]，改好再交。' }
    }
    const raw = input.shots.map((shot) => String(shot))
    const known = new Set(shotIds.map(String))
    const bad = raw.filter((shot) => !known.has(shot))
    if (bad.length) {
      return {
        error: 'unknown_shots',
        message: `shots 里有这一版镜头表没有的镜头号：${bad.join('、')}。改成这一版镜头表里有的镜头号再交。`,
      }
    }
    shots = raw
  }
  if (verdict === 'fixed' && (!shots || shots.length === 0)) {
    return { error: 'missing_shots', message: 'verdict=fixed 必须给 shots（这一版改在哪几镜，例如 ["k2"]），补上再交。' }
  }
  const answer = {
    verdict,
    text: input && input.text !== undefined && input.text !== null ? String(input.text) : '',
    version: versionLabel,
    ...(shots ? { shots } : {}),
    at: nowIso(),
  }
  return { answer }
}

import { sameRound, optionIds } from './choice.js'

/** Write one director answer onto a note: review state + latest answer + thread entry. */
export function appendAnswer(note, answer) {
  const openDraftRound = note && note.state === 'draft'
  const { thread, cut, pending } = splitPendingFollowups(note)
  const waiting = openDraftRound ? pending : []
  const answerCut = openDraftRound ? cut : thread.length
  note.answer = answer
  delete note.passedAt
  const entry = {
    by: 'director',
    text: answer.text,
    at: answer.at,
    ...(answer.version ? { version: answer.version } : {}),
    answer,
  }
  // An answer closes the round the director actually received; owner follow-ups still waiting to be sent stay on top.
  note.thread = [...thread.slice(0, answerCut), entry, ...waiting]
  note.state = waiting.length ? 'draft' : 'review'
}

const shotFrames = (shot) => Number(shot && shot.end) - Number(shot && shot.start)

/**
 * What the registered table can tell about a shot wherever it sits: the same length and the same kind, motion,
 * note and caption. The table keeps no source in/out, so this is the fallback when a timeline does not say where
 * a shot was cut from.
 */
export function sameShotContent(a, b) {
  const x = a || {}
  const y = b || {}
  if (shotFrames(x) !== shotFrames(y)) return false
  return ['kind', 'motion', 'note', 'caption'].every((field) => (x[field] || '') === (y[field] || ''))
}

/**
 * True when a splice timeline row (`from`/`in`/`out`/`hold`/`speed`) is `shot` of version `label` itself:
 * that shot's own frames, uncut, unheld, at speed 1.
 */
export function isUncutCopy(row, shot, label) {
  if (!row || !shot || typeof row.from !== 'string' || !row.from || row.from !== label) return false
  const speed = row.speed === undefined || row.speed === null ? 1 : Number(row.speed)
  return Number(row.in) === Number(shot.start)
    && Number(row.out) === Number(shot.end)
    && !(Number(row.hold) > 0)
    && speed === 1
    && shotFrames(row) === shotFrames(shot)
}

/**
 * Compare two shot tables by content and return shot ids that differ (new order first); a shot that only moved is
 * not a change. `sources` (shot id -> the timeline row splice.py writes: from, in, out, hold, speed) says which
 * stretch of which version a shot was cut from: the base's own frames of that shot, uncut, unheld, at speed 1 is
 * the same shot (splice timelines carry no kind/motion/note); a row from another version or other frames is a change.
 * `declared` (shot ids the director said were re-shot in this version's `changed` list) are unioned in after that
 * comparison: a listed id that is in this version's table is a change even when its length and fields look the same,
 * unless its timeline row names the footage it was cut from (then the row decides: the board's reorders, which a
 * director naturally lists as "changed", must not grow takes that are frame-for-frame the same);
 * ids not in this version's table are ignored, and no shot id appears twice in the result.
 */
export function diffShots(newShots, baseShots, { sources = null, baseLabel = '', declared = [] } = {}) {
  const baseById = new Map((baseShots || []).map((shot) => [String(shot.id), shot]))
  const newById = new Map((newShots || []).map((shot) => [String(shot.id), shot]))
  const declaredIds = new Set(Array.from(declared || [], (id) => String(id)))
  const diff = []
  for (const shot of newShots || []) {
    const id = String(shot.id)
    const base = baseById.get(id)
    const source = base && sources ? sources.get(id) : null
    const same = !base
      ? false
      : source && typeof source.from === 'string' && source.from
        ? shotFrames(shot) === shotFrames(base) && isUncutCopy(source, base, baseLabel)
        : sameShotContent(shot, base)
    // A timeline row that names its footage is evidence; a declaration only decides where there is none.
    const evidenced = !!(source && typeof source.from === 'string' && source.from)
    if (!same || (!evidenced && declaredIds.has(id))) diff.push(id)
  }
  for (const shot of baseShots || []) {
    const id = String(shot.id)
    if (!newById.has(id)) diff.push(id)
  }
  return diff
}

export async function hashFile(path) {
  const { createHash } = await import('node:crypto')
  const { createReadStream } = await import('node:fs')
  return await new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

export async function fileSource(path) {
  const info = await stat(path)
  return {
    path,
    size: info.size,
    mtime: info.mtime.toISOString(),
    sha256: await hashFile(path),
  }
}
