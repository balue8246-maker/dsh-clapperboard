/**
 * Per-film lamp state: which inbox items the owner has seen, and how many
 * director bubbles were ignored in a row. Stored in `films/<film>/inbox.json`.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const lampPath = (store, filmId) => join(store.filmDir(filmId), 'inbox.json')

export async function readLampState(store, filmId) {
  try {
    const raw = JSON.parse(await readFile(lampPath(store, filmId), 'utf8'))
    const seen = Array.isArray(raw && raw.seen)
      ? Array.from(new Set(raw.seen.filter((item) => typeof item === 'string' && item)))
      : []
    const ignored = Number.isFinite(raw && raw.ignored) && raw.ignored > 0 ? Math.floor(raw.ignored) : 0
    return { seen, ignored }
  } catch (error) {
    if (error && error.code === 'ENOENT') return { seen: [], ignored: 0 }
    throw error
  }
}

export async function writeLampState(store, filmId, state) {
  const next = {
    seen: Array.isArray(state && state.seen) ? Array.from(new Set(state.seen)) : [],
    ignored: Number.isFinite(state && state.ignored) && state.ignored > 0 ? Math.floor(state.ignored) : 0,
  }
  await store.atomicWrite(lampPath(store, filmId), JSON.stringify(next, null, 2) + '\n')
  return next
}

/** Any valid answer clears the consecutive-ignored counter. */
export async function resetLampIgnored(store, filmId) {
  const state = await readLampState(store, filmId)
  if (state.ignored === 0) return state
  state.ignored = 0
  return await writeLampState(store, filmId, state)
}
