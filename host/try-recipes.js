import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isId } from './store.js'

const MAX_LOOKS = 24
const tryPath = (store, film) => join(store.filmDir(film), 'try.json')
const looksPath = store => join(store.root, 'try-looks.json')
export const emptyTry = () => ({ rev: '', assets: [null, null, null], cuts: [0, 1/3, 2/3, 1], picks: [0, 1, 2], output: null })
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// A look can be applied before any footage is imported. Its picks name slots,
// never files. Copy only the validated fields, including when reading from disk.
function timeline(value) {
  if (!record(value)) return null
  const { cuts, picks } = value
  if (!Array.isArray(picks) || picks.length < 1 || picks.length > 8 ||
      !Array.isArray(cuts) || cuts.length !== picks.length + 1 || cuts[0] !== 0 || cuts.at(-1) !== 1) return null
  for (let i = 0; i < picks.length; i++) {
    if (!Number.isInteger(picks[i]) || picks[i] < 0 || picks[i] > 2 ||
        !Number.isFinite(cuts[i + 1]) || cuts[i + 1] <= cuts[i]) return null
  }
  return { cuts: [...cuts], picks: [...picks] }
}

/** Two clips are enough, A among them: it gives the length, the picture size and the sound. */
export const tryReady = ({ assets }) => !!assets[0] && assets.filter(Boolean).length > 1
/** A part whose take has no clip (a look made from three, used on two) stays on A. */
export const tryPicks = ({ assets, picks }) => picks.map(pick => assets[pick] ? pick : 0)

// null denotes an empty slot. undefined denotes invalid or missing metadata.
function asset(value) {
  if (value === null) return null
  if (!record(value)) return undefined
  const { id, duration, audio } = value
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) ||
      !Number.isFinite(duration) || duration < 1 || duration > 60 || typeof audio !== 'boolean') return undefined
  return { id, duration, audio }
}

function recipe(value) {
  const plan = timeline(value)
  if (!plan || !Array.isArray(value.assets) || value.assets.length !== 3) return null
  const assets = Array.from(value.assets, asset)
  const output = asset(value.output)
  if (assets.includes(undefined) || output === undefined) return null
  return { assets, ...plan, output }
}

function look(value) {
  const plan = timeline(value)
  if (!plan || typeof value.title !== 'string' || /[\x00-\x1f\x7f-\x9f]/.test(value.title)) return null
  const title = value.title.trim()
  return title && title.length <= 40 ? { title, ...plan } : null
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

export async function readTry(store, film) {
  if (!isId(film)) return emptyTry()
  const raw = await readJson(tryPath(store, film))
  if (raw === undefined) return emptyTry()
  const value = recipe(raw)
  // A damaged record must not turn into an empty revision that a fresh tab can replace.
  if (!value || !isId(raw.rev)) throw new Error('invalid try recipe')
  return { rev: raw.rev, ...value }
}

export async function saveTry(store, film, body) {
  if (!isId(film)) return { error: 'no_film' }
  const value = recipe(body)
  const expected = body?.expected
  if (!value || !Object.hasOwn(body, 'expected') || (expected !== '' && !isId(expected))) return { error: 'bad_body' }
  return store.withFilmLock(film, async () => {
    const current = await store.getFilm(film)
    if (!current || current.state === 'archived') return { error: 'no_film' }
    if ((await readTry(store, film)).rev !== expected) return { error: 'stale' }
    const next = { rev: randomUUID(), ...value }
    await store.atomicWrite(tryPath(store, film), JSON.stringify(next) + '\n')
    return next
  })
}

export async function listTryLooks(store) {
  const raw = await readJson(looksPath(store))
  if (raw === undefined) return []
  if (!Array.isArray(raw?.looks) || raw.looks.length > MAX_LOOKS) throw new Error('invalid try looks')
  return raw.looks.map(row => {
    const value = look(row)
    if (!value || !isId(row.id)) throw new Error('invalid try look')
    return { id: row.id, ...value }
  })
}

export async function saveTryLook(store, body) {
  const value = look(body)
  if (!value) return { error: 'bad_body' }
  return store.withFilmsLock(async () => {
    const looks = await listTryLooks(store)
    if (looks.length >= MAX_LOOKS) return { error: 'looks_full' }
    const next = { id: randomUUID(), ...value }
    await store.atomicWrite(looksPath(store), JSON.stringify({ looks: [next, ...looks] }) + '\n')
    return next
  })
}
