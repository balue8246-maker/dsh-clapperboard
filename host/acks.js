/**
 * Per-item owner acknowledgements for a version's `changed` / `open` items.
 *
 * Stored per film in `films/<film>/acks.json` as content-keyed records
 * ({version, kind, index, say, shots, state, note?, at}) so a re-delivery of
 * the same version keeps an ack when the item's `say` and `shots` are equal,
 * and drops it when either changed.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isId, nowIso } from './store.js'
import { resetLampIgnored } from './lamp-state.js'

export const acksPath = (store, filmId) => join(store.filmDir(filmId), 'acks.json')

function normalizeShots(value) {
  return Array.isArray(value) ? value.map((shot) => String(shot)) : []
}

function sameShots(a, b) {
  const left = normalizeShots(a)
  const right = normalizeShots(b)
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  return true
}

function sameItem(record, item) {
  return record && record.say === (typeof item.say === 'string' ? item.say : '')
    && sameShots(record.shots, item.shots)
}

export async function readAcks(store, filmId) {
  if (!isId(filmId)) return []
  try {
    const raw = JSON.parse(await readFile(acksPath(store, filmId), 'utf8'))
    return raw && Array.isArray(raw.acks) ? raw.acks.filter((record) => record && typeof record === 'object') : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeAcks(store, filmId, acks) {
  await store.atomicWrite(acksPath(store, filmId), JSON.stringify({ acks }, null, 2) + '\n')
}

function normalizeItem(item) {
  const value = item && typeof item === 'object' ? item : {}
  return {
    shots: normalizeShots(value.shots),
    say: typeof value.say === 'string' ? value.say : '',
  }
}

/** Return a version copy whose changed/open items carry `ack: null | 'ok' | 'noted'`. */
export function decorateVersion(version, acks) {
  if (!version || typeof version !== 'object') return version
  const copy = { ...version }
  for (const kind of ['changed', 'open']) {
    const records = (acks || []).filter((record) => record && record.version === version.label && record.kind === kind)
    const pool = records.slice()
    const items = Array.isArray(version[kind]) ? version[kind] : []
    copy[kind] = items.map((rawItem, index) => {
      const item = normalizeItem(rawItem)
      let at = pool.findIndex((record) => Number(record.index) === index && sameItem(record, item))
      if (at < 0) at = pool.findIndex((record) => sameItem(record, item))
      const record = at >= 0 ? pool.splice(at, 1)[0] : null
      return { ...item, ack: record ? record.state : null }
    })
  }
  return copy
}

/** Match each changed/open item to its ack record (including the record time). */
export function ackMatchesFor(version, acks) {
  const out = { changed: [], open: [] }
  if (!version || typeof version !== 'object') return out
  for (const kind of ['changed', 'open']) {
    const records = (acks || []).filter((record) => record && record.version === version.label && record.kind === kind)
    const pool = records.slice()
    const items = Array.isArray(version[kind]) ? version[kind] : []
    out[kind] = items.map((rawItem, index) => {
      const item = normalizeItem(rawItem)
      let at = pool.findIndex((record) => Number(record.index) === index && sameItem(record, item))
      if (at < 0) at = pool.findIndex((record) => sameItem(record, item))
      const record = at >= 0 ? pool.splice(at, 1)[0] : null
      return {
        item,
        ack: record ? record.state : null,
        at: record && record.at ? record.at : null,
      }
    })
  }
  return out
}

/** Decorate every version of a film with its acknowledgements. */
export async function decorateVersions(store, filmId, versions) {
  const acks = await readAcks(store, filmId)
  return (versions || []).map((version) => decorateVersion(version, acks))
}

/** Save one item ack (ok | noted). Caller does not need the film lock. */
export async function setAck(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    const versionLabel = String(input.version || '')
    const versions = await store.readVersions(filmId)
    const version = versions.find((item) => item && item.label === versionLabel)
    if (!isId(versionLabel) || !version) return { error: 'no_version' }
    const kind = input.kind
    if (kind !== 'changed' && kind !== 'open') return { error: 'bad_kind' }
    const index = input.index
    if (!Number.isInteger(index) || index < 0) return { error: 'bad_index' }
    const rawItems = Array.isArray(version[kind]) ? version[kind] : []
    if (index >= rawItems.length) return { error: 'bad_index' }
    const item = normalizeItem(rawItems[index])
    const state = input.state
    // `state: null` is 撤销「行」: the 'ok' on this item is taken off and it waits on him again. A 'noted' record
    // (不行, with its note) is not this route's to take off: that note going away does it.
    const clear = state === null
    if (!clear && state !== 'ok' && state !== 'noted') return { error: 'bad_state' }
    let noteId
    if (input.note !== undefined && input.note !== null && input.note !== '') {
      noteId = String(input.note)
      if (!isId(noteId)) return { error: 'note_not_found' }
      const notes = await store.readNotes(filmId)
      if (!notes.some((note) => note && note.id === noteId)) return { error: 'note_not_found' }
    }
    const acks = await readAcks(store, filmId)
    const same = (record) => (
      record.version === versionLabel
      && record.kind === kind
      && record.say === item.say
      && sameShots(record.shots, item.shots)
    )
    if (clear && acks.some((record) => same(record) && record.state !== 'ok')) return { error: 'bad_state' }
    const kept = acks.filter((record) => !same(record))
    if (!clear) kept.push({
      version: versionLabel,
      kind,
      index,
      say: item.say,
      shots: item.shots,
      state,
      ...(noteId ? { note: noteId } : {}),
      at: nowIso(),
    })
    await writeAcks(store, filmId, kept)
    await store.touchFilm(filmId)
    await resetLampIgnored(store, filmId)
    return {
      film: filmId,
      version: versionLabel,
      kind,
      index,
      ack: state,
      item: { ...item, ack: state },
    }
  })
}
