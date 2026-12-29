/** Publish only sent selections; serialize snapshots with board writes so an older pick cannot win a race. */
import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { collectLockState } from './references.js'
import { expandHome, isId, nowIso } from './store.js'
import { currentStudy } from './study.js'

export async function syncLocks(store, filmId, refs) {
  if (!isId(filmId)) return null
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    const dir = typeof film?.dir === 'string' && expandHome(film.dir.trim())
    if (!dir || !isAbsolute(dir) || !(await stat(dir).catch(() => null))?.isDirectory()) return null
    const state = await collectLockState(store, filmId, refs)
    const study = await currentStudy(store, filmId).catch(() => null)
    const transfer = study?.director?.transfer ?? study?.local?.transfer ?? null
    const snapshot = { v: 1, film: filmId, updated: nowIso(), ...state, transfer }
    await store.atomicWrite(join(dir, '.cb-locks.json'), JSON.stringify(snapshot, null, 2) + '\n')
    return snapshot
  })
}
