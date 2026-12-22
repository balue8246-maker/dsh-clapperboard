import { lstat, readdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { isId } from './store.js'
import { tryAssetPath } from './try-assets.js'
import { readTry } from './try-recipes.js'

const writes = new Map()
const references = edit => new Set([...edit.assets, edit.output].filter(Boolean).map(a => a.id))

async function snapshot(store, film) {
  // Use the same directory and link checks as uploads, including before the first upload.
  const dir = dirname(tryAssetPath(store, film, '0'.repeat(64)))
  const edit = await readTry(store, film)
  let folder
  try { folder = await lstat(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
  return { folder, names: new Set(folder ? await readdir(dir) : []), live: references(edit), rev: edit.rev }
}

async function collect(store, film, before) {
  const after = await snapshot(store, film)
  // A missing recipe or replaced directory is not confirmation that the old files are disposable.
  if (!before || !after.folder || (before.rev && !after.rev)) return
  if (before.folder && (before.folder.dev !== after.folder.dev || before.folder.ino !== after.folder.ino)) return
  for (const name of after.names) {
    if (!/^[0-9a-f]{64}\.mp4$/.test(name)) continue
    const id = name.slice(0, -4)
    if (after.live.has(id) || (before.names.has(name) && !before.live.has(id))) continue
    try {
      // Only unlink a private regular file. Open video responses keep their own descriptor.
      const path = tryAssetPath(store, film, id)
      const info = await lstat(path)
      if (info.isFile() && info.nlink === 1) await unlink(path)
    } catch { /* A busy, missing or unsafe file is left alone. */ }
  }
}

// Serialise the entire operation per film, independently of saveTry's short commit lock.
// Never sweep pre-existing orphans: a previous run may have ended before committing its recipe.
export async function withTryWrite(store, film, fn) {
  if (!isId(film)) return { error: 'no_film' }
  const key = resolve(store.filmDir(film))
  const previous = writes.get(key) || Promise.resolve()
  const job = previous.then(async () => {
    const before = await snapshot(store, film).catch(() => null)
    try { return await fn() }
    finally {
      // Cleanup must never mask the writer's result or the original failure.
      try { await store.withFilmLock(film, () => collect(store, film, before)) } catch {}
    }
  })
  const tail = job.then(() => {}, () => {})
  writes.set(key, tail)
  try { return await job } finally { if (writes.get(key) === tail) writes.delete(key) }
}
