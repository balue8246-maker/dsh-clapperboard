/**
 * The shared shelf (收藏): one place every film can put shots into and pull
 * shots out of. A shelf item keeps its own copy of the source version video
 * (content-hash named, hard-linked when possible) and a thumbnail, so it stays
 * usable after the source film is renamed or deleted.
 */
import { copyFile, link, mkdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { hashFile, isId, nowIso } from './store.js'
import { thumbFor } from './media.js'

const shelfLocks = new WeakMap()

function withLock(store, fn) {
  let map = shelfLocks.get(store)
  if (!map) {
    map = new Map()
    shelfLocks.set(store, map)
  }
  const prev = map.get('*') || Promise.resolve()
  const next = prev.then(fn, fn)
  map.set('*', next.catch(() => {}))
  return next
}

export const withShelfLock = (store, fn) => withLock(store, fn)

export const shelfDir = (store) => join(store.filmsRoot, 'shelf')
export const shelfJsonPath = (store) => join(shelfDir(store), 'shelf.json')
const mediaDir = (store) => join(shelfDir(store), 'media')
const thumbsDir = (store) => join(shelfDir(store), 'thumbs')

function isInside(parent, child) {
  const p = resolve(parent)
  const c = resolve(child)
  return c === p || c.startsWith(p + sep)
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

export async function readShelf(store) {
  try {
    const raw = JSON.parse(await readFile(shelfJsonPath(store), 'utf8'))
    return raw && Array.isArray(raw.items)
      ? raw.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeShelf(store, items) {
  await store.atomicWrite(shelfJsonPath(store), JSON.stringify({ items }, null, 2) + '\n')
}

function secondsOf(frames, fps) {
  const rate = Number(fps) > 0 ? Number(fps) : 24
  return Math.round((Number(frames) / rate) * 1000) / 1000
}

/** The page-facing view: no local paths, no internal frame offsets. */
export function publicShelfItem(item) {
  return {
    id: item.id,
    from: { film: item.from.film, title: item.from.title },
    caption: item.caption === undefined ? null : item.caption,
    frames: item.frames,
    seconds: secondsOf(item.frames, item.fps),
    fps: item.fps,
    size: Array.isArray(item.size) ? [item.size[0], item.size[1]] : item.size,
    addedAt: item.addedAt,
  }
}

export async function listShelf(store) {
  const items = await readShelf(store)
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const byTime = String(b.item.addedAt || '').localeCompare(String(a.item.addedAt || ''))
      return byTime || b.index - a.index
    })
    .map(({ item }) => publicShelfItem(item))
}

export async function getShelfItem(store, id) {
  if (!isId(id)) return null
  return (await readShelf(store)).find((item) => item && item.id === id) || null
}

/** Absolute path of a shelf item's media, only when it stays inside shelf/media/. */
export function shelfItemMediaPath(store, item) {
  if (!item || typeof item.media !== 'string' || !item.media) return null
  const path = resolve(shelfDir(store), item.media)
  if (!isInside(mediaDir(store), path)) return null
  return path
}

export function shelfThumbPath(store, id) {
  if (!isId(id)) return null
  const path = resolve(thumbsDir(store), `${id}.jpg`)
  return isInside(thumbsDir(store), path) ? path : null
}

export function shelfMediaMime(item) {
  const ext = extname(String(item && item.media || '')).toLowerCase()
  if (ext === '.mov') return 'video/quicktime'
  if (ext === '.webm') return 'video/webm'
  if (ext === '.m4v') return 'video/mp4'
  return 'video/mp4'
}

function newShelfId(taken) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const id = 'sh' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    if (isId(id) && !taken.has(id)) return id
  }
  throw new Error('cannot allocate shelf id')
}

async function ensureShelfMedia(store, source, relative, created) {
  const abs = join(shelfDir(store), relative)
  if (await pathExists(abs)) return abs
  await mkdir(dirname(abs), { recursive: true })
  try {
    await link(source, abs)
  } catch (error) {
    if (!error || error.code !== 'EEXIST') {
      const tmp = `${abs}.tmp`
      try {
        await copyFile(source, tmp)
        await rename(tmp, abs)
      } catch (copyError) {
        await unlink(tmp).catch(() => {})
        throw copyError
      }
    }
  }
  created.add(abs)
  return abs
}

async function writeShelfThumb(store, source, id, created) {
  const abs = join(thumbsDir(store), `${id}.jpg`)
  await mkdir(dirname(abs), { recursive: true })
  const tmp = `${abs}.tmp`
  created.add(tmp)
  await copyFile(source, tmp)
  await rename(tmp, abs)
  created.add(abs)
  return abs
}

async function cleanupFiles(paths) {
  for (const path of paths) {
    await unlink(path).catch(() => {})
  }
}

async function readCutRecord(store, filmId) {
  try {
    const raw = JSON.parse(await readFile(join(store.filmDir(filmId), 'cut.json'), 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

/** A purged film's id may be registered again. Only reuse the original film's shot. */
export async function addToShelf(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const versionLabel = typeof input.version === 'string' ? input.version : ''
    if (!isId(versionLabel)) return { error: 'no_version' }
    const versions = await store.readVersions(filmId)
    const version = versions.find((item) => item && item.label === versionLabel)
    if (!version) return { error: 'no_version' }

    const rawShots = input.shots
    if (!Array.isArray(rawShots) || rawShots.length === 0 || rawShots.length > 24) {
      return { error: 'bad_body' }
    }
    const shotIds = []
    for (const raw of rawShots) {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { error: 'bad_body' }
      const shotId = String(raw)
      if (!shotId) return { error: 'bad_body' }
      shotIds.push(shotId)
    }

    const shotsDoc = await store.readShots(filmId, versionLabel)
    if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_shot' }
    const shotById = new Map()
    for (const shot of shotsDoc.shots) {
      if (shot && shot.id !== undefined && shot.id !== null) shotById.set(String(shot.id), shot)
    }
    const resolved = []
    for (const shotId of shotIds) {
      const shot = shotById.get(shotId)
      if (!shot) return { error: 'no_shot' }
      const start = Number(shot.start)
      const end = Number(shot.end)
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
        return { error: 'no_shot' }
      }
      resolved.push({ shotId, shot, start, frames: end - start })
    }

    const sourceMedia = store.mediaPath(filmId, versionLabel)
    let sourceInfo
    try {
      sourceInfo = await stat(sourceMedia)
    } catch {
      sourceInfo = null
    }
    if (!sourceInfo || !sourceInfo.isFile()) return { error: 'no_video' }

    const fps = Number(version.fps) > 0 ? Number(version.fps)
      : (Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24)
    const sizeRaw = Array.isArray(version.size) ? version.size
      : (Array.isArray(shotsDoc.size) ? shotsDoc.size : [1920, 1080])
    const size = [Number(sizeRaw[0]) || 1920, Number(sizeRaw[1]) || 1080]

    return withLock(store, async () => {
      const items = await readShelf(store)
      const requested = new Map(resolved.map((spec) => [spec.shotId, spec]))
      const byShot = new Map()
      let cachedMedia
      async function mediaPathForShelf() {
        if (!cachedMedia) {
          const ext = extname(sourceMedia).toLowerCase()
          cachedMedia = `media/${await hashFile(sourceMedia)}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.mp4'}`
        }
        return cachedMedia
      }
      for (const item of items) {
        const { from } = item
        if (!from || from.film !== filmId || from.version !== versionLabel) continue
        const spec = requested.get(String(from.shot))
        if (!spec || item.start !== spec.start || item.frames !== spec.frames) continue
        if (from.created && film.created) {
          if (from.created !== film.created) continue
        } else {
          // Older entries lack the creation stamp. Check chronology and actual media.
          if (Date.parse(item.addedAt) < Date.parse(film.created) || item.media !== await mediaPathForShelf()) continue
        }
        byShot.set(spec.shotId, item)
      }
      const takenIds = new Set(items.map((item) => item.id))
      const newItems = []
      const created = new Set()
      try {
        for (const spec of resolved) {
          if (byShot.has(spec.shotId)) continue
          const mediaRel = await mediaPathForShelf()
          await ensureShelfMedia(store, sourceMedia, mediaRel, created)
          const id = newShelfId(takenIds)
          const thumbSource = await thumbFor(store, filmId, versionLabel, shotsDoc, spec.shot)
          if (!thumbSource) throw new Error('thumb_failed')
          await writeShelfThumb(store, thumbSource, id, created)
          const item = {
            id,
            from: {
              film: filmId,
              created: film.created,
              title: film.title,
              version: versionLabel,
              shot: spec.shotId,
            },
            caption: typeof spec.shot.caption === 'string' && spec.shot.caption ? spec.shot.caption : null,
            media: mediaRel,
            start: spec.start,
            frames: spec.frames,
            fps,
            size: size.slice(),
            addedAt: nowIso(),
          }
          newItems.push(item)
          items.push(item)
          byShot.set(spec.shotId, item)
          takenIds.add(id)
        }
        if (newItems.length) await writeShelf(store, items)
      } catch (error) {
        await cleanupFiles(created)
        throw error
      }
      return {
        items: resolved.map((spec) => publicShelfItem(byShot.get(spec.shotId))),
      }
    })
  })
}

/** Remove one shelf item; the shared media file goes away when no other item uses it. */
export async function removeFromShelf(store, rawId) {
  const id = typeof rawId === 'string' ? rawId : ''
  if (!isId(id)) return { error: 'no_item' }
  return withLock(store, async () => {
    const items = await readShelf(store)
    const index = items.findIndex((item) => item && item.id === id)
    if (index < 0) return { error: 'no_item' }
    const item = items[index]

    const films = await store.listFilms()
    for (const film of films) {
      if (!film || !isId(film.id)) continue
      const cut = await readCutRecord(store, film.id)
      if (!cut) continue
      if ((cut.state === 'draft' || cut.state === 'sent')
        && Array.isArray(cut.clips)
        && cut.clips.some((clip) => clip && clip.shelf === id)) {
        return { error: 'in_use', film: film.id }
      }
    }

    const remaining = items.filter((_, itemIndex) => itemIndex !== index)
    await writeShelf(store, remaining)
    const thumb = shelfThumbPath(store, id)
    if (thumb) {
      await unlink(thumb).catch((error) => {
        if (!error || error.code !== 'ENOENT') throw error
      })
    }
    const stillUsed = remaining.some((other) => other && other.media === item.media)
    if (!stillUsed && typeof item.media === 'string' && item.media) {
      const media = shelfItemMediaPath(store, item)
      if (media) {
        await unlink(media).catch((error) => {
          if (!error || error.code !== 'ENOENT') throw error
        })
      }
    }
    return { removed: true }
  })
}
