/**
 * A film's current cut list (拼接单): order/range/hold of shots picked from
 * existing versions, plus the ready-to-run splice.py edl.json generated from it.
 */
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { isId, nowIso } from './store.js'
import { readShelf, shelfItemMediaPath, withShelfLock } from './shelf.js'

const cutPath = (store, filmId) => join(store.filmDir(filmId), 'cut.json')
const cutsDir = (store, filmId) => join(store.filmDir(filmId), 'cuts')
export const edlPathFor = (store, filmId, id) => join(cutsDir(store, filmId), `${id}.json`)
const closedCutPath = (store, filmId, id) => join(cutsDir(store, filmId), `${id}.done.json`)

export async function readCut(store, filmId) {
  if (!isId(filmId)) return null
  try {
    const record = JSON.parse(await readFile(cutPath(store, filmId), 'utf8'))
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

export async function writeCut(store, filmId, record) {
  await store.atomicWrite(cutPath(store, filmId), JSON.stringify(record, null, 2) + '\n')
}

function newCutId() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function isFrameInt(value) {
  return typeof value === 'number' && Number.isInteger(value)
}

function mediaAbs(store, filmId, label) {
  return store.mediaPath(filmId, label)
}

/** Create/replace the current cut draft and generate its edl.json. */
export async function createCut(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const current = await readCut(store, filmId)
    const input = body || {}
    const baseLabel = typeof input.base === 'string' ? input.base : ''
    if (!isId(baseLabel)) return { error: 'no_version' }
    const versions = await store.readVersions(filmId)
    const versionByLabel = new Map(versions.map((version) => [version.label, version]))
    const baseVersion = versionByLabel.get(baseLabel)
    if (!baseVersion) return { error: 'no_version' }
    let replaceSent = false
    if (current && current.state === 'sent') {
      // A sent cut gives way only when the owner is laying out again on a version
      // delivered after that cut's base; same or earlier base stays refused.
      const baseIndex = versions.findIndex((version) => version && version.label === baseLabel)
      const currentBaseIndex = versions.findIndex((version) => version && version.label === current.base)
      if (currentBaseIndex < 0 || baseIndex <= currentBaseIndex) return { error: 'already_sent' }
      replaceSent = true
    }
    const baseShots = await store.readShots(filmId, baseLabel)
    if (!baseShots) return { error: 'no_shots' }
    if (!Array.isArray(input.clips) || input.clips.length === 0) return { error: 'bad_clips' }

    const shotsCache = new Map()
    async function shotsAt(label) {
      if (!shotsCache.has(label)) shotsCache.set(label, await store.readShots(filmId, label))
      return shotsCache.get(label)
    }

    return withShelfLock(store, async () => {
      const normalizedClips = []
      const edlClips = []
      let totalFrames = 0
      const fps = Number(baseVersion.fps) > 0 ? Number(baseVersion.fps)
        : (Number(baseShots.fps) > 0 ? Number(baseShots.fps) : 24)
      const sizeRaw = Array.isArray(baseVersion.size) ? baseVersion.size
        : (Array.isArray(baseShots.size) ? baseShots.size : [1920, 1080])
      const size = [Number(sizeRaw[0]) || 1920, Number(sizeRaw[1]) || 1080]

      const shelfById = new Map()
      if (input.clips.some((raw) => raw && typeof raw === 'object' && !Array.isArray(raw)
        && Object.prototype.hasOwnProperty.call(raw, 'shelf'))) {
        for (const item of await readShelf(store)) {
          if (item && typeof item.id === 'string') shelfById.set(item.id, item)
        }
      }
      // Any original clip id is kept as-is; shelf ids only need to avoid colliding with them.
      const usedEdlIds = new Set()
      for (const raw of input.clips) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
        if (Object.prototype.hasOwnProperty.call(raw, 'shelf')) continue
        if (raw.shot !== undefined && raw.shot !== null) usedEdlIds.add(String(raw.shot))
      }

      for (const raw of input.clips) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'bad_clips' }
        const hasShelf = Object.prototype.hasOwnProperty.call(raw, 'shelf')
        if (hasShelf) {
          const shelfId = typeof raw.shelf === 'string' ? raw.shelf : ''
          if (!shelfId) return { error: 'bad_clips' }
          if (raw.shot !== undefined || raw.version !== undefined) return { error: 'bad_clips' }
          if (!isId(shelfId)) return { error: 'no_item' }
          const item = shelfById.get(shelfId)
          if (!item) return { error: 'no_item' }
          const length = Number(item.frames)
          if (!Number.isFinite(length) || length <= 0) return { error: 'bad_frame' }
          const start = Number(item.start)
          if (!isFrameInt(start) || start < 0) return { error: 'bad_frame' }
          const inRaw = raw.in === undefined || raw.in === null ? 0 : raw.in
          const outRaw = raw.out === undefined || raw.out === null ? length : raw.out
          const holdRaw = raw.hold === undefined || raw.hold === null ? 0 : raw.hold
          if (!isFrameInt(inRaw) || !isFrameInt(outRaw) || !isFrameInt(holdRaw)) return { error: 'bad_frame' }
          if (inRaw < 0 || outRaw <= inRaw || outRaw > length || holdRaw < 0) return { error: 'bad_frame' }

          const srcFps = Number(item.fps) > 0 ? Number(item.fps) : 24
          if (Math.abs(srcFps - fps) > 1e-6) return { error: 'shelf_fps' }
          const itemSizeRaw = Array.isArray(item.size) ? item.size : null
          const itemSize = itemSizeRaw
            && Number(itemSizeRaw[0]) > 0 && Number(itemSizeRaw[1]) > 0
            ? [Number(itemSizeRaw[0]), Number(itemSizeRaw[1])]
            : null
          if (!itemSize) return { error: 'shelf_size' }
          const sizeDiffers = itemSize[0] !== size[0] || itemSize[1] !== size[1]
          const shelfMedia = shelfItemMediaPath(store, item)
          if (!shelfMedia) return { error: 'no_item' }

          const clipFrames = (outRaw - inRaw) + holdRaw
          totalFrames += clipFrames
          normalizedClips.push({ shelf: shelfId, in: inRaw, out: outRaw, hold: holdRaw, frames: clipFrames })

          const baseId = `shelf-${shelfId}`
          let edlId = baseId
          if (usedEdlIds.has(edlId)) {
            let seq = 2
            while (usedEdlIds.has(`${baseId}-${seq}`)) seq++
            edlId = `${baseId}-${seq}`
          }
          usedEdlIds.add(edlId)
          const caption = typeof item.caption === 'string' && item.caption ? { caption: item.caption } : {}
          const fromFilm = item.from && item.from.film ? item.from.film : ''
          const fromVersion = item.from && item.from.version ? item.from.version : ''
          edlClips.push({
            id: edlId,
            src: shelfMedia,
            in: start + inRaw,
            out: start + outRaw,
            from: `shelf:${fromFilm}/${fromVersion}`,
            ...(holdRaw > 0 ? { hold: holdRaw } : {}),
            ...caption,
            ...(sizeDiffers ? { fit: 'cover' } : {}),
          })
          continue
        }

        const shotId = raw.shot === undefined || raw.shot === null ? '' : String(raw.shot)
        const versionLabel = typeof raw.version === 'string' ? raw.version : ''
        if (!shotId || !isId(versionLabel)) return { error: 'bad_clips' }
        const version = versionByLabel.get(versionLabel)
        if (!version) return { error: 'no_version' }
        const shotsDoc = await shotsAt(versionLabel)
        if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_shots' }
        const shot = shotsDoc.shots.find((item) => item && String(item.id) === shotId)
        if (!shot) return { error: 'no_shot' }
        const length = Number(shot.end) - Number(shot.start)
        if (!Number.isFinite(length) || length <= 0) return { error: 'bad_frame' }
        const inRaw = raw.in === undefined || raw.in === null ? 0 : raw.in
        const outRaw = raw.out === undefined || raw.out === null ? length : raw.out
        const holdRaw = raw.hold === undefined || raw.hold === null ? 0 : raw.hold
        if (!isFrameInt(inRaw) || !isFrameInt(outRaw) || !isFrameInt(holdRaw)) return { error: 'bad_frame' }
        if (inRaw < 0 || outRaw <= inRaw || outRaw > length || holdRaw < 0) return { error: 'bad_frame' }

        const srcFps = Number(version.fps) > 0 ? Number(version.fps)
          : (Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : fps)
        const span = outRaw - inRaw
        const videoFrames = Math.abs(srcFps - fps) > 1e-6
          ? Math.max(1, Math.round(span * fps / srcFps))
          : span
        const clipFrames = videoFrames + holdRaw
        totalFrames += clipFrames

        normalizedClips.push({ shot: shotId, version: versionLabel, in: inRaw, out: outRaw, hold: holdRaw, frames: clipFrames })
        usedEdlIds.add(shotId)
        const caption = typeof shot.caption === 'string' && shot.caption ? { caption: shot.caption } : {}
        edlClips.push({
          id: shotId,
          src: mediaAbs(store, filmId, versionLabel),
          in: Number(shot.start) + inRaw,
          out: Number(shot.start) + outRaw,
          from: versionLabel,
          ...(holdRaw > 0 ? { hold: holdRaw } : {}),
          ...caption,
          ...(shot.ui === true ? { ui: true } : {}),
        })
      }

      let id = newCutId()
      for (let attempt = 0; attempt < 20 && !isId(id); attempt++) id = newCutId()
      const edlPath = edlPathFor(store, filmId, id)
      const edl = {
        fps,
        size,
        // He moved shots around; every shot brings the sound it had. This is the only safe thing to write here:
        // nothing the board holds (shots, timeline, delivery) says whether a film's sound belongs to its shots
        // (someone speaking, sound recorded with the picture, narration) or is one score laid under everything, and
        // the mixed film cannot be measured for it. Laying the base cut's sound through unchanged (splice.py
        // --score-continuous) puts one shot's line under another shot's picture when it is the first kind, so that
        // choice is made per film by the director, who mixed it: clapperboard_notes list gives both commands.
        audio: { music: null, keep_clip_audio: true },
        base: {
          version: baseLabel,
          video: mediaAbs(store, filmId, baseLabel),
          timeline: store.shotsPath(filmId, baseLabel),
        },
        color_match: { on: true },
        clips: edlClips,
      }
      await store.atomicWrite(edlPath, JSON.stringify(edl, null, 2) + '\n')
      const seconds = Math.round((totalFrames / fps) * 1000) / 1000
      const stamp = nowIso()
      if (replaceSent) {
        const closed = {
          ...current,
          state: 'done',
          closedBy: 'replaced',
          closedAt: stamp,
          replacedBy: id,
        }
        await store.atomicWrite(closedCutPath(store, filmId, current.id), JSON.stringify(closed, null, 2) + '\n')
      }
      const record = {
        id,
        film: filmId,
        base: baseLabel,
        clips: normalizedClips,
        edlPath,
        frames: totalFrames,
        seconds,
        state: 'draft',
        createdAt: stamp,
        updatedAt: stamp,
      }
      await writeCut(store, filmId, record)
      await store.touchFilm(filmId)
      return { id, edlPath, frames: totalFrames, seconds }
    })
  })
}

/** A sent cut blocks the owner only while its base is still the latest delivered version. */
export function isCutBlocking(cut, versions) {
  if (!cut || cut.state !== 'sent') return false
  const list = Array.isArray(versions) ? versions : []
  const latest = list.length ? list[list.length - 1] : null
  return Boolean(latest && latest.label === cut.base)
}

/** Clear the film's current cut record (files already handed out are left on disk). */
export async function clearCut(store, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const current = await readCut(store, filmId)
    if (current && current.state === 'sent') return { error: 'already_sent' }
    await unlink(cutPath(store, filmId)).catch((error) => {
      if (!error || error.code !== 'ENOENT') throw error
    })
    await store.touchFilm(filmId)
    return { cleared: true }
  })
}

/** Extract a cut-list id reference from a delivery file (without mistaking a legacy cut-table path). */
export function deliveryCutRef(delivery, currentCut) {
  if (!delivery || typeof delivery !== 'object') return ''
  const parse = (raw) => {
    if (typeof raw !== 'string') return ''
    const text = raw.trim()
    if (!text) return ''
    if (currentCut && currentCut.id && text === currentCut.id) return text
    let value = ''
    if (text.startsWith('clapperboard-cut:')) value = text.slice('clapperboard-cut:'.length)
    else if (text.startsWith('cut:')) value = text.slice('cut:'.length)
    else {
      const base = text.split(/[\\/]/).pop() || ''
      if (base.startsWith('clapperboard-cut:')) value = base.slice('clapperboard-cut:'.length)
      else if (base.startsWith('cut:')) value = base.slice('cut:'.length)
      else if (!/[\\/]/.test(text) && !/\.json$/i.test(text) && isId(text)) return text
      else return ''
    }
    value = value.trim()
    return isId(value) ? value : ''
  }
  if (delivery.cutId !== undefined && delivery.cutId !== null) {
    const ref = parse(String(delivery.cutId))
    if (ref) return ref
  }
  if (delivery.cut !== undefined && delivery.cut !== null) {
    if (typeof delivery.cut === 'string') {
      const ref = parse(delivery.cut)
      if (ref) return ref
    } else if (typeof delivery.cut === 'object' && !Array.isArray(delivery.cut)) {
      const ref = parse(String(delivery.cut.id || ''))
      if (ref) return ref
    }
  }
  for (const key of Object.keys(delivery)) {
    if (!key.startsWith('cut:')) continue
    const value = delivery[key]
    if (value === false || value === null || value === undefined) continue
    const ref = key.slice(4).trim()
    if (isId(ref)) return ref
  }
  return ''
}
