/**
 * One shot's takes across a film's versions.
 *
 * Two versions of the same shot id are the same take only when the stored
 * delivery comparison says so: the newer version names the older as `base`
 * and its `diff` (computed at publish from `diffShots`) does not include that
 * shot id. Without such a comparison basis two versions count as different.
 * A listed shot is never merged back by looking alike: the tables keep no
 * evidence that two versions used the same footage, and a re-shot of the same
 * length and fields would vanish. Diffs stored before `diffShots` compared
 * content (no `diffBy`) therefore keep the extra takes of shots that only slid.
 * `takeFrom` (shot id -> label, written at publish when the timeline copied
 * that shot uncut from a version other than the base) joins it to that take.
 */
import { isId } from './store.js'

async function loadFilmShots(store, filmId, versions) {
  const list = Array.isArray(versions) ? versions : await store.readVersions(filmId)
  return Promise.all(list.map(async (version) => {
    const shotsDoc = version && isId(version.label) ? await store.readShots(filmId, version.label) : null
    const shots = shotsDoc && Array.isArray(shotsDoc.shots) ? shotsDoc.shots : []
    const byId = new Map()
    for (let index = 0; index < shots.length; index++) {
      const shot = shots[index]
      if (shot && shot.id !== undefined && shot.id !== null) byId.set(String(shot.id), { shot, index })
    }
    return { version, shotsDoc, byId }
  }))
}

function shotTakeGroups(entries, shotId) {
  const parents = new Map()
  const find = (id) => {
    let root = id
    while (parents.get(root) !== root) root = parents.get(root)
    while (parents.get(id) !== root) {
      const next = parents.get(id)
      parents.set(id, root)
      id = next
    }
    return root
  }
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parents.set(ra, rb)
  }
  const byLabel = new Map()
  const withShot = []
  for (const entry of entries) {
    const label = entry.version && entry.version.label
    if (!label || !entry.byId.has(shotId)) continue
    parents.set(label, label)
    byLabel.set(label, entry)
    withShot.push(entry)
  }
  for (const entry of withShot) {
    const version = entry.version
    const baseLabel = version && typeof version.base === 'string' ? version.base : ''
    if (!baseLabel || baseLabel === version.label) continue
    const baseEntry = byLabel.get(baseLabel)
    if (!baseEntry) continue
    if (!Array.isArray(version.diff)) continue
    const changed = version.diff.map((id) => String(id)).includes(shotId)
    if (!changed) union(version.label, baseLabel)
  }
  for (const entry of withShot) {
    const takeFrom = entry.version && entry.version.takeFrom
    const from = takeFrom && typeof takeFrom === 'object' ? takeFrom[shotId] : undefined
    if (typeof from === 'string' && from !== entry.version.label && byLabel.has(from)) union(entry.version.label, from)
  }
  const groups = new Map()
  for (const entry of withShot) {
    const root = find(entry.version.label)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(entry)
  }
  return { groups, withShot, byLabel }
}

/** Map of shot id -> number of distinct takes across every version of the film. */
export async function takesCounts(store, filmId, versions) {
  const entries = await loadFilmShots(store, filmId, versions)
  const shotIds = new Set()
  for (const entry of entries) for (const shotId of entry.byId.keys()) shotIds.add(shotId)
  const counts = new Map()
  for (const shotId of shotIds) {
    const { groups } = shotTakeGroups(entries, shotId)
    counts.set(shotId, groups.size)
  }
  return counts
}

/** Distinct takes of one shot id, newest representative first. */
export async function takesList(store, filmId, shotId) {
  const versions = await store.readVersions(filmId)
  const entries = await loadFilmShots(store, filmId, versions)
  const { groups, withShot } = shotTakeGroups(entries, shotId)
  if (!withShot.length) return { error: 'no_shot' }
  const latestLabel = versions.length ? versions[versions.length - 1].label : null
  const versionIndex = new Map(versions.map((version, index) => [version.label, index]))
  const takes = []
  for (const group of groups.values()) {
    group.sort((a, b) => (versionIndex.get(a.version.label) ?? -1) - (versionIndex.get(b.version.label) ?? -1))
    const newest = group[group.length - 1]
    const shot = newest.byId.get(shotId).shot
    takes.push({
      version: newest.version.label,
      at: newest.version.at,
      start: shot.start,
      frames: shot.end - shot.start,
      current: newest.version.label === latestLabel,
    })
  }
  takes.sort((a, b) => {
    const ai = versionIndex.get(a.version) ?? -1
    const bi = versionIndex.get(b.version) ?? -1
    return bi - ai
  })
  return { takes }
}
