import { readFile, stat } from 'node:fs/promises'
import { acksPath, readAcks, decorateVersion } from './acks.js'
import { readDirectorState } from './director.js'
import { decideSuggest, inboxCounts } from './inbox.js'
import { lampPath } from './lamp-state.js'
import { readStatus, statusFromRaw, statusPath } from './status.js'
import { isId } from './store.js'

const GROUP_ORDER = { you: 0, working: 1, idle: 2, archived: 3 }

/**
 * In-memory cache for the 15s sidebar refresh, one map per store instance (WeakMap,
 * so a dropped store frees its entries). Each film entry holds:
 *   status: { stamp, raw }  the parsed status.json body and its file stamp
 *   counts: { key, latest, counts, hasVersions }  static row pieces for that key
 * Every file the cached path reads is covered: versions, notes, acks and the lamp inbox
 * by file stamp; status by its file stamp (for the cached raw body) and by its truthiness
 * in the key. Whether the director is continued (director.running === true or a live
 * status) is also in the key because the lamp/mustNod state logic uses it. Director state
 * itself, status expiry and group/line are evaluated fresh on every call.
 */
const viewCaches = new WeakMap()

function viewCacheFor(store) {
  let cache = viewCaches.get(store)
  if (!cache) {
    cache = new Map()
    viewCaches.set(store, cache)
  }
  return cache
}

/** Diagnostics/tests: number of films currently cached for this store. */
export function viewCacheSize(store) {
  return viewCaches.get(store)?.size || 0
}

async function fileStamp(path) {
  try {
    const info = await stat(path, { bigint: true })
    // inode + ctime catch a same-size rewrite inside one mtime tick (atomic rename changes inode).
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
  } catch (error) {
    if (error && error.code === 'ENOENT') return 'missing'
    throw error
  }
}

async function cachedStatus(entry, path, stamp) {
  if (stamp === 'missing') {
    entry.status = { stamp, raw: undefined }
    return null
  }
  if (entry.status && entry.status.stamp === stamp) return statusFromRaw(entry.status.raw, Date.now())
  let raw
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
  entry.status = { stamp, raw }
  return statusFromRaw(raw, Date.now())
}

export function latestOf(versions) {
  if (!Array.isArray(versions) || versions.length === 0) return null
  const version = versions[versions.length - 1]
  const fps = Number(version.fps) > 0 ? Number(version.fps) : 24
  const frames = Number(version.frames) || 0
  return {
    label: version.label,
    at: version.at,
    say: version.say || '',
    seconds: Math.round((frames / fps) * 1000) / 1000,
    // A first look delivered while the director is still checking it (publish.js); gone once the checks are in.
    ...(version.checking === true ? { checking: true } : {}),
  }
}

export function countsOf(versions, notes) {
  const counts = { draft: 0, sent: 0, review: 0, passed: 0, decide: 0, assumed: 0, changed: 0, open: 0, waiting: 0, lamp: 0, mustNod: 0 }
  for (const note of notes || []) {
    if (note && note.state in counts && note.state !== 'decide') counts[note.state]++
  }
  const latest = Array.isArray(versions) && versions.length ? versions[versions.length - 1] : null
  if (latest && Array.isArray(latest.decide)) {
    const answered = new Set()
    for (const note of notes || []) {
      if (note && note.kind === 'decision' && note.decision && note.decision.version === latest.label && note.decision.id !== undefined) {
        answered.add(`${note.decision.version}\u0000${note.decision.id}`)
      }
    }
    for (const question of latest.decide) {
      if (!question || typeof question !== 'object') continue
      if (question.withdrawn === true) continue
      const storedIdeaAnswer = question.kind === 'idea' && question.answer !== undefined && question.answer !== null
      if (storedIdeaAnswer || answered.has(`${latest.label}\u0000${question.id}`)) continue
      const blocking = typeof question.blocking === 'boolean' ? question.blocking : true
      if (blocking) counts.decide++
      else counts.assumed++
    }
  }
  if (latest) {
    counts.changed = (Array.isArray(latest.changed) ? latest.changed : []).filter((item) => item && !item.ack).length
    counts.open = (Array.isArray(latest.open) ? latest.open : []).filter((item) => item && !item.ack).length
  }
  counts.waiting = counts.review + counts.decide + counts.changed + counts.open
  return counts
}

/** Versions with each decide question carrying assume / blocking / assumed. */
export function decorateDecideVersions(versions, notes) {
  const answered = new Set()
  for (const note of notes || []) {
    if (note && note.kind === 'decision' && note.decision && note.decision.version !== undefined && note.decision.id !== undefined) {
      answered.add(`${note.decision.version}\u0000${note.decision.id}`)
    }
  }
  return (versions || []).map((version) => {
    if (!version || typeof version !== 'object' || !Array.isArray(version.decide)) return version
    return {
      ...version,
      decide: version.decide.filter((question) => !(question && question.withdrawn === true)).map((question) => {
        if (!question || typeof question !== 'object') return question
        const kind = question.kind === 'idea' ? 'idea' : 'ask'
        const assume = kind === 'idea'
          ? (Number.isInteger(question.assume) ? question.assume : 0)
          : (Number.isInteger(question.assume) ? question.assume : null)
        const blocking = kind === 'idea' ? false : (typeof question.blocking === 'boolean' ? question.blocking : true)
        const isAnswered = (kind === 'idea' && question.answer !== undefined && question.answer !== null)
          || answered.has(`${version.label}\u0000${question.id}`)
        let at = null
        if (question.at && typeof question.at === 'object' && !Array.isArray(question.at) && question.at.shot !== undefined && question.at.shot !== null) {
          at = { shot: String(question.at.shot), ...(Number.isInteger(question.at.frame) ? { frame: question.at.frame } : {}) }
        }
        const suggest = decideSuggest(question)
        const { pastRounds, ...current } = question
        return {
          ...current,
          optionIds:optionIds(version.label,question),
          ...(suggest !== undefined ? { suggest } : {}),
          assume,
          blocking,
          assumed: !isAnswered && !blocking,
          kind,
          at,
        }
      }),
    }
  })
}

import { optionIds } from './choice.js'

export function groupAndLine(film, versions, counts, latest, director) {
  if (film.state === 'archived') return { group: 'archived', line: '已删除' }
  const unseen = !!latest && latest.label !== film.seen
  const waiting = !!(director && director.waiting)
  const isYou = counts.review > 0 || counts.decide > 0 || counts.draft > 0 || unseen || waiting
  if (isYou) {
    const parts = []
    if (counts.review > 0) parts.push(`等你看 ${counts.review}`)
    if (counts.decide > 0) parts.push(`要你定 ${counts.decide}`)
    if (unseen) parts.push(`${latest.label} 到了`)
    if (counts.draft > 0) parts.push(`你有 ${counts.draft} 条没发`)
    if (waiting) parts.push('导演在等你回话')
    return { group: 'you', line: parts.join(' · ') }
  }
  if (director && director.running) {
    const parts = ['导演在做']
    if (counts.sent > 0) parts.push(`待改 ${counts.sent}`)
    return { group: 'working', line: parts.join(' · ') }
  }
  if (counts.sent > 0) return { group: 'idle', line: `待改 ${counts.sent}` }
  if (film.final) return { group: 'idle', line: `已定稿 ${film.final}` }
  if (Array.isArray(versions) && versions.length > 0) return { group: 'idle', line: '没有待办' }
  return { group: 'idle', line: '还没有版本' }
}

async function buildFilmRowFromFiles(store, controller, film, versions, notes) {
  const rawVersions = versions || await store.readVersions(film.id)
  const acks = await readAcks(store, film.id)
  const v = rawVersions.map((version) => decorateVersion(version, acks))
  const n = notes || await store.readNotes(film.id)
  const latest = latestOf(v)
  const counts = countsOf(v, n)
  const status = await readStatus(store, film.id)
  let director = null
  if (film.session && film.session.id) {
    const state = await readDirectorState(controller, film.session.id)
    director = {
      id: film.session.id,
      title: film.session.title || '',
      running: state.running,
      waiting: state.waiting,
      stopped: state.stopped,
    }
  }
  const lampCounts = await inboxCounts(store, film, rawVersions, n, { director, status })
  counts.lamp = lampCounts.lamp
  counts.mustNod = lampCounts.mustNod
  const { group, line } = groupAndLine(film, v, counts, latest, director)
  return {
    ...film,
    lampQuiet: film.lampQuiet === true,
    archivedAt: typeof film.archivedAt === 'string' && film.archivedAt ? film.archivedAt : null,
    copiedFrom: film.copiedFrom && typeof film.copiedFrom === 'object' ? film.copiedFrom : null,
    latest,
    counts,
    director,
    status,
    group,
    line,
  }
}

async function buildFilmRowCached(store, controller, film) {
  if (!isId(film.id)) return buildFilmRowFromFiles(store, controller, film)
  const cache = viewCacheFor(store)
  let entry = cache.get(film.id)
  if (!entry) {
    entry = {}
    cache.set(film.id, entry)
  }
  const statusFile = statusPath(store, film.id)
  // The saved composer is part of the count (inbox.js strandedAnswer): an answer whose chip he deleted waits on him again.
  const [versionsStamp, notesStamp, acksStamp, inboxStamp, statusStamp, composerStamp] = await Promise.all([
    fileStamp(store.versionsPath(film.id)),
    fileStamp(store.notesPath(film.id)),
    fileStamp(acksPath(store, film.id)),
    fileStamp(lampPath(store, film.id)),
    fileStamp(statusFile),
    typeof store.composerPath === 'function' ? fileStamp(store.composerPath(film.id)) : null,
  ])
  const status = await cachedStatus(entry, statusFile, statusStamp)
  let director = null
  if (film.session && film.session.id) {
    const state = await readDirectorState(controller, film.session.id)
    director = {
      id: film.session.id,
      title: film.session.title || '',
      running: state.running,
      waiting: state.waiting,
      stopped: state.stopped,
    }
  }
  const directorContinued = Boolean((director && director.running === true) || status)
  const key = JSON.stringify([film.id, versionsStamp, notesStamp, acksStamp, inboxStamp, directorContinued, composerStamp])
  let cached = entry.counts
  if (!cached || cached.key !== key) {
    const rawVersions = await store.readVersions(film.id)
    const acks = await readAcks(store, film.id)
    const v = rawVersions.map((version) => decorateVersion(version, acks))
    const n = await store.readNotes(film.id)
    const latest = latestOf(v)
    const counts = countsOf(v, n)
    const lampCounts = await inboxCounts(store, film, rawVersions, n, { director, status })
    counts.lamp = lampCounts.lamp
    counts.mustNod = lampCounts.mustNod
    cached = { key, latest, counts, hasVersions: rawVersions.length > 0 }
    entry.counts = cached
  }
  // Fresh top-level objects per call, like the uncached path: callers cannot mutate cached data.
  const latest = cached.latest ? { ...cached.latest } : null
  const counts = { ...cached.counts }
  // groupAndLine only inspects whether any version exists, so the cached run keeps just that flag.
  const { group, line } = groupAndLine(film, cached.hasVersions ? [null] : [], counts, latest, director)
  return {
    ...film,
    lampQuiet: film.lampQuiet === true,
    archivedAt: typeof film.archivedAt === 'string' && film.archivedAt ? film.archivedAt : null,
    copiedFrom: film.copiedFrom && typeof film.copiedFrom === 'object' ? film.copiedFrom : null,
    latest,
    counts,
    director,
    status,
    group,
    line,
  }
}

export async function buildFilmRow(store, controller, film, versions, notes) {
  // Callers passing preloaded versions/notes (film detail, publish replies) keep the original
  // direct path; the cache serves the list refresh, where everything is read from the film dir.
  if (versions || notes) return buildFilmRowFromFiles(store, controller, film, versions, notes)
  return buildFilmRowCached(store, controller, film)
}

export async function buildFilmRows(store, controller, films) {
  const list = films || []
  const cache = viewCaches.get(store)
  if (cache) {
    // Drop entries for films no longer in the list, so deleted films do not accumulate in memory.
    const present = new Set()
    for (const film of list) if (film && film.id) present.add(film.id)
    for (const id of [...cache.keys()]) if (!present.has(id)) cache.delete(id)
  }
  const rows = await Promise.all(list.map((film) => buildFilmRow(store, controller, film)))
  rows.sort((a, b) => {
    const rank = (GROUP_ORDER[a.group] ?? 9) - (GROUP_ORDER[b.group] ?? 9)
    if (rank !== 0) return rank
    const time = String(b.updated || '').localeCompare(String(a.updated || ''))
    if (time !== 0) return time
    return String(a.id).localeCompare(String(b.id))
  })
  return rows
}
