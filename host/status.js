/**
 * Director status (正在做什么): one line per film, stored in
 * `films/<film>/status.json`, expires at since + max(eta * 3, 600s).
 */
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { isId, nowIso } from './store.js'

export const statusPath = (store, filmId) => join(store.filmDir(filmId), 'status.json')

function statusTtlMs(eta) {
  const seconds = typeof eta === 'number' && Number.isFinite(eta) && eta > 0 ? eta : 0
  return Math.max(seconds * 3, 600) * 1000
}

/** Parse a status.json body at `now`; null when malformed or expired. */
export function statusFromRaw(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || typeof raw.doing !== 'string' || !raw.doing.trim()) return null
  const sinceMs = Date.parse(raw.since)
  if (!Number.isFinite(sinceMs)) return null
  const eta = typeof raw.eta === 'number' && Number.isFinite(raw.eta) ? raw.eta : null
  if (now > sinceMs + statusTtlMs(eta)) return null
  return { doing: raw.doing, since: raw.since, eta }
}

export async function readStatus(store, filmId, now = Date.now()) {
  if (!isId(filmId)) return null
  try {
    const raw = JSON.parse(await readFile(statusPath(store, filmId), 'utf8'))
    return statusFromRaw(raw, now)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

/** Delete the status file. Caller must hold the film lock (e.g. inside publish). */
export async function clearStatusFile(store, filmId) {
  try {
    await unlink(statusPath(store, filmId))
    return true
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw error
  }
}

/** Set or clear the director status. */
export async function setStatus(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    if (input.done === true) {
      await clearStatusFile(store, filmId)
      await store.touchFilm(filmId)
      return { cleared: true }
    }
    if (input.done !== undefined && input.done !== false) {
      return { error: 'bad_done', message: 'done 要是 true（清掉）或省略（不写就是 false）。' }
    }
    if (typeof input.doing !== 'string' || !input.doing.trim()) {
      return { error: 'bad_doing', message: 'doing 要给一句你正在做什么的话（不超过 40 字、不换行）；只想清掉就传 done: true。' }
    }
    const doing = input.doing.trim()
    if (/[\r\n]/.test(doing)) {
      return { error: 'bad_doing', message: 'doing 不能换行：写成一句不超过 40 字的话再设。' }
    }
    const length = Array.from(doing).length
    if (length > 40) {
      return { error: 'bad_doing', message: `doing 有 ${length} 字，超过 40 字：压到 40 字以内的一句话再设。` }
    }
    let eta = null
    if (input.eta !== undefined && input.eta !== null) {
      if (typeof input.eta !== 'number' || !Number.isFinite(input.eta) || input.eta < 0) {
        return { error: 'bad_eta', message: 'eta 要是预计还要多少秒（不小于 0 的数字），或省略。' }
      }
      eta = input.eta
    }
    const since = nowIso()
    const status = { doing, since, eta }
    await store.atomicWrite(statusPath(store, filmId), JSON.stringify(status, null, 2) + '\n')
    await store.touchFilm(filmId)
    return { status }
  })
}
