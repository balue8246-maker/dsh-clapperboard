/**
 * One-tap reactions on a shot of a version: "more" (多来点这种) or "less"
 * (少来点这种), null cancels. Stored per film in `films/<film>/reactions.json`.
 * No owner message is needed; the director reads them through notes list and
 * clapperboard_film (taste).
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { imageStem, thumbFor } from './media.js'
import { isId, nowIso } from './store.js'

export const REACTION_VALUES = ['more', 'less']
export const REACTION_LABELS = { more: '多来点', less: '少来点' }

const reactionsPath = (store, filmId) => join(store.filmDir(filmId), 'reactions.json')

export async function readReactions(store, filmId) {
  if (!isId(filmId)) return []
  try {
    const raw = JSON.parse(await readFile(reactionsPath(store, filmId), 'utf8'))
    return raw && Array.isArray(raw.reactions)
      ? raw.reactions.filter((item) => item && typeof item === 'object' && REACTION_VALUES.includes(item.value))
      : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeReactions(store, filmId, reactions) {
  await store.atomicWrite(reactionsPath(store, filmId), JSON.stringify({ reactions }, null, 2) + '\n')
}

export function reactionFor(reactions, version, shot) {
  const found = (reactions || []).find((item) => item && item.version === version && item.shot === shot)
  return found ? found.value : null
}

export async function setReaction(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    const versionLabel = String(input.version || '')
    const versions = await store.readVersions(filmId)
    if (!isId(versionLabel) || !versions.some((version) => version.label === versionLabel)) return { error: 'no_version' }
    const shotId = input.shot === undefined || input.shot === null ? '' : String(input.shot)
    if (!shotId) return { error: 'no_shot' }
    const shotsDoc = await store.readShots(filmId, versionLabel)
    if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_shots' }
    if (!shotsDoc.shots.some((shot) => shot && String(shot.id) === shotId)) return { error: 'no_shot' }
    const value = input.value === undefined ? undefined : input.value
    if (value !== null && !REACTION_VALUES.includes(value)) {
      return { error: 'bad_value', message: 'value 只能是 "more"（多来点）、"less"（少来点）或 null（取消）。' }
    }
    const reactions = await readReactions(store, filmId)
    const index = reactions.findIndex((item) => item.version === versionLabel && item.shot === shotId)
    if (value === null) {
      if (index >= 0) reactions.splice(index, 1)
    } else {
      const entry = { version: versionLabel, shot: shotId, value, at: nowIso() }
      if (index >= 0) reactions[index] = entry
      else reactions.push(entry)
    }
    await writeReactions(store, filmId, reactions)
    await store.touchFilm(filmId)
    return { film: filmId, version: versionLabel, shot: shotId, react: value }
  })
}

function shotDescription(shot) {
  if (!shot) return ''
  const parts = []
  if (typeof shot.caption === 'string' && shot.caption.trim()) parts.push(shot.caption.trim())
  if (typeof shot.note === 'string' && shot.note.trim() && !parts.includes(shot.note.trim())) parts.push(shot.note.trim())
  return parts.join(' / ')
}

/** Notes-list lines for the reactions on one version (usually the latest). */
export async function reactionsTextForVersion(store, filmId, versionLabel) {
  const reactions = (await readReactions(store, filmId)).filter((item) => item.version === versionLabel)
  if (!reactions.length) return ''
  const shotsDoc = await store.readShots(filmId, versionLabel)
  const shots = shotsDoc && Array.isArray(shotsDoc.shots) ? shotsDoc.shots : []
  const lines = reactions.map((item) => {
    const index = shots.findIndex((shot) => shot && String(shot.id) === item.shot)
    const shot = index >= 0 ? shots[index] : null
    const desc = shotDescription(shot)
    const indexPart = index >= 0 ? `（第 ${index + 1} 镜${desc ? `「${desc}」` : ''}）` : ''
    return `- 镜头 ${item.shot}${indexPart}：${REACTION_LABELS[item.value] || item.value}`
  })
  return `这一版（${versionLabel}）上的反应：\n${lines.join('\n')}`
}

const THUMB_CONCURRENCY = 4

/** Most recent more/less reactions across all films (at most `limit` each). */
export async function collectTaste(store, limit = 20) {
  const more = []
  const less = []
  let order = 0
  const films = await store.listFilms()
  for (const film of films) {
    if (!film || !film.id) continue
    const reactions = await readReactions(store, film.id)
    if (!reactions.length) continue
    const versions = await store.readVersions(film.id)
    const versionByLabel = new Map(versions.map((version) => [version.label, version]))
    const shotsCache = new Map()
    for (const item of reactions) {
      const version = versionByLabel.get(item.version)
      if (!version) continue
      if (!shotsCache.has(item.version)) shotsCache.set(item.version, await store.readShots(film.id, item.version))
      const shotsDoc = shotsCache.get(item.version)
      const shots = shotsDoc && Array.isArray(shotsDoc.shots) ? shotsDoc.shots : []
      const shot = shots.find((entry) => entry && String(entry.id) === item.shot)
      if (!shot) continue
      const candidate = {
        order: order++,
        filmId: film.id,
        version: item.version,
        shotsDoc,
        shot,
        entry: {
          filmId: film.id,
          filmTitle: film.title || film.id,
          version: item.version,
          shot: item.shot,
          description: shotDescription(shot),
          thumbPath: null,
          at: item.at || '',
        },
      }
      if (item.value === 'more') more.push(candidate)
      else less.push(candidate)
    }
  }
  const byRecent = (a, b) => String(b.entry.at).localeCompare(String(a.entry.at))
  more.sort(byRecent)
  less.sort(byRecent)
  const pickedMore = more.slice(0, limit)
  const pickedLess = less.slice(0, limit)
  // Only the reactions that actually make it into the result need thumbnails.
  // Build them with bounded concurrency, in the original scan order; a failed
  // or empty thumbnail still falls back to the cached path, and each entry
  // keeps its position and fields.
  const picked = [...pickedMore, ...pickedLess].sort((a, b) => a.order - b.order)
  let next = 0
  async function worker() {
    while (next < picked.length) {
      const { filmId, version, shotsDoc, shot, entry } = picked[next++]
      let thumbPath = null
      try {
        thumbPath = await thumbFor(store, filmId, version, shotsDoc, shot)
      } catch { thumbPath = null }
      if (!thumbPath) {
        thumbPath = join(store.thumbsDir(filmId, version), `${imageStem(shot.id)}.jpg`)
      }
      entry.thumbPath = thumbPath
    }
  }
  await Promise.all(Array.from({ length: Math.min(THUMB_CONCURRENCY, picked.length) }, worker))
  return {
    more: pickedMore.map(({ entry }) => entry),
    less: pickedLess.map(({ entry }) => entry),
  }
}
