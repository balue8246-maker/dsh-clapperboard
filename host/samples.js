/**
 * Sample walls (小样墙): a director tool copies 2–6 local media files into the
 * film's own storage; the owner picks one (照这个来) or two (介于两者之间),
 * which records the pick and creates a draft frame note on that shot.
 */
import { copyFile, mkdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { expandHome, isId, noteWasSent, nowIso, tc } from './store.js'

const samplesPath = (store, filmId) => join(store.filmDir(filmId), 'samples.json')
const TYPES = ['image', 'video', 'audio']
const DEFAULT_EXT = { image: '.jpg', video: '.mp4', audio: '.mp3' }

export async function readSamples(store, filmId) {
  if (!isId(filmId)) return []
  try {
    const raw = JSON.parse(await readFile(samplesPath(store, filmId), 'utf8'))
    return raw && Array.isArray(raw.samples) ? raw.samples.filter((item) => item && typeof item === 'object') : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeSamples(store, filmId, samples) {
  await store.atomicWrite(samplesPath(store, filmId), JSON.stringify({ samples }, null, 2) + '\n')
}

function publicSample(sample) {
  return {
    id: sample.id,
    shot: sample.shot,
    version: sample.version,
    kind: sample.kind,
    say: typeof sample.say === 'string' ? sample.say : '',
    at: sample.at,
    items: (Array.isArray(sample.items) ? sample.items : []).map((item) => ({ label: item.label, type: item.type })),
    picked: Array.isArray(sample.picked) ? sample.picked : null,
    ...(sample.noteId && sample.rev ? { rev: sample.rev } : {}),
    // Older picks are resolved on read by listSamples, using the same lookup as withdrawal.
    noteId: Array.isArray(sample.picked) && sample.picked.length && typeof sample.noteId === 'string' && sample.noteId
      ? sample.noteId
      : null,
  }
}

export async function listSamples(store, filmId) {
  const walls = (await readSamples(store, filmId)).map(publicSample)
  if (!walls.length) return walls
  // The version describes where the samples came from, not which cuts may display them.
  const numbers = new Map((await store.readVersions(filmId)).map((v, i) => [v.label, i + 1]))
  let notes
  for (const wall of walls) {
    if (numbers.has(wall.version)) wall.versionNumber = numbers.get(wall.version)
    if (wall.noteId || !wall.picked?.length) continue
    notes ??= await store.readNotes(filmId)
    const index = pickNoteIndex(notes, wall, wall.items, wall.picked)
    if (index >= 0) wall.noteId = notes[index].id
  }
  return walls
}

export function sampleMime(type, ext) {
  const e = String(ext || '').toLowerCase()
  if (type === 'image') {
    if (e === '.png') return 'image/png'
    if (e === '.webp') return 'image/webp'
    if (e === '.gif') return 'image/gif'
    return 'image/jpeg'
  }
  if (type === 'video') {
    if (e === '.webm') return 'video/webm'
    if (e === '.mov') return 'video/quicktime'
    return 'video/mp4'
  }
  if (e === '.wav') return 'audio/wav'
  if (e === '.m4a') return 'audio/mp4'
  if (e === '.ogg') return 'audio/ogg'
  if (e === '.aac') return 'audio/aac'
  return 'audio/mpeg'
}

export async function sampleMedia(store, filmId, id, rawN) {
  if (!isId(filmId)) return { error: 'no_film' }
  const samples = await readSamples(store, filmId)
  const sample = samples.find((item) => item.id === id)
  if (!sample) return { error: 'no_sample' }
  if (!/^\d+$/.test(String(rawN ?? ''))) return { error: 'no_media' }
  const item = Array.isArray(sample.items) ? sample.items[Number(rawN)] : null
  if (!item || typeof item.media !== 'string' || item.media.includes('..')) return { error: 'no_media' }
  const path = join(store.filmDir(filmId), item.media)
  const ext = extname(item.media)
  return { path, mime: sampleMime(item.type, ext), item }
}

function newSampleId(taken) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    if (isId(id) && !taken.has(id)) return id
  }
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
}

function pickComment(items, picks) {
  return picks.length === 1
    ? `照这个来：${items[picks[0]].label}`
    : `介于 ${items[picks[0]].label} 和 ${items[picks[1]].label} 之间`
}

/** Locate the draft note generated for the current pick; legacy walls have no stored noteId. */
function pickNoteIndex(notes, sample, items, picks) {
  if (typeof sample.noteId === 'string' && sample.noteId) {
    return notes.findIndex((item) => item && item.id === sample.noteId)
  }
  if (!Array.isArray(picks) || picks.length < 1 || picks.length > 2) return -1
  if (!picks.every((n) => Number.isInteger(n) && n >= 0 && n < items.length)) return -1
  const comment = pickComment(items, picks)
  for (let i = notes.length - 1; i >= 0; i--) {
    const note = notes[i]
    if (!note || note.kind !== 'frame' || note.version !== sample.version) continue
    if (String(note.shot && note.shot.id) !== String(sample.shot)) continue
    if (note.comment === comment) return i
  }
  return -1
}

/**
 * For the reconcile gate: the note of this wall's current pick, which a new pick replaces and an empty
 * pick withdraws (stored noteId; legacy walls fall back to the same lookup pickSample uses).
 */
export async function samplePickReaches(store, filmId, id) {
  const sample = (await readSamples(store, filmId)).find((item) => item.id === id)
  if (!sample) return () => false
  if (typeof sample.noteId === 'string' && sample.noteId) return (note) => note.id === sample.noteId
  if (!Array.isArray(sample.picked) || !sample.picked.length) return () => false
  const notes = await store.readNotes(filmId)
  const index = pickNoteIndex(notes, sample, Array.isArray(sample.items) ? sample.items : [], sample.picked)
  const noteId = index >= 0 ? notes[index].id : null
  return (note) => noteId !== null && note.id === noteId
}

/**
 * A draft note was deleted whole (note.update {delete:true}): a wall whose current pick points
 * at it must forget that pick, stored exactly like sample.pick {picks: []} withdraws it.
 * Caller holds the film lock; `gone` also lets legacy walls without a stored noteId match.
 */
export async function clearSamplePickForDeletedNote(store, filmId, noteId, gone = null) {
  if (!isId(filmId) || !isId(noteId)) return false
  const samples = await readSamples(store, filmId)
  let changed = false
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object') continue
    const stored = typeof sample.noteId === 'string' && sample.noteId
    const picks = Array.isArray(sample.picked) ? sample.picked : []
    const byId = stored === noteId
    const legacy = !stored && gone && picks.length > 0 && pickNoteIndex([gone], sample, Array.isArray(sample.items) ? sample.items : [], picks) === 0
    if (!byId && !legacy) continue
    sample.picked = null
    delete sample.noteId
    changed = true
  }
  if (!changed) return false
  await writeSamples(store, filmId, samples)
  return true
}

export async function addSampleWall(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    const versions = await store.readVersions(filmId)
    if (!versions.length) return { error: 'no_version' }
    const versionLabel = input.version === undefined || input.version === null || input.version === ''
      ? versions[versions.length - 1].label
      : String(input.version)
    if (!isId(versionLabel) || !versions.some((version) => version.label === versionLabel)) return { error: 'no_version' }
    const shotId = input.shot === undefined || input.shot === null ? '' : String(input.shot)
    if (!shotId) return { error: 'bad_body', message: 'shot 要给镜头号。' }
    const shotsDoc = await store.readShots(filmId, versionLabel)
    if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_version', message: `版本 ${versionLabel} 的镜头表读不到。` }
    const shotIndex = shotsDoc.shots.findIndex((shot) => shot && String(shot.id) === shotId)
    if (shotIndex < 0) return { error: 'no_shot', message: `版本 ${versionLabel} 的镜头表里没有镜头号 ${shotId}。` }
    const kind = typeof input.kind === 'string' ? input.kind.trim() : ''
    if (!kind) return { error: 'bad_kind', message: 'kind 要给一个字眼（例如 画风 / 色调 / 时间 / 配乐 / 配音）。' }
    if (input.say !== undefined && input.say !== null && typeof input.say !== 'string') {
      return { error: 'bad_body', message: 'say 要是字符串或省略。' }
    }
    const say = typeof input.say === 'string' ? input.say : ''
    if (!Array.isArray(input.items) || input.items.length < 2 || input.items.length > 6) {
      return { error: 'bad_items', message: 'items 要给 2 到 6 项小样。' }
    }

    const existing = await readSamples(store, filmId)
    const id = newSampleId(new Set(existing.map((sample) => sample.id)))
    const copied = []
    const items = []
    try {
      for (let n = 0; n < input.items.length; n++) {
        const raw = input.items[n]
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          return { error: 'bad_items', message: `第 ${n + 1} 项小样要是一个对象 {label, image?|video?|audio?}。` }
        }
        const label = typeof raw.label === 'string' ? raw.label.trim() : ''
        if (!label) return { error: 'bad_items', message: `第 ${n + 1} 项小样缺 label。` }
        const given = TYPES.filter((type) => raw[type] !== undefined && raw[type] !== null && raw[type] !== '')
        if (given.length !== 1) {
          return { error: 'bad_items', message: `第 ${n + 1} 项小样要只给 image / video / audio 其中一条本机路径。` }
        }
        const type = given[0]
        if (typeof raw[type] !== 'string') {
          return { error: 'bad_items', message: `第 ${n + 1} 项小样的 ${type} 要是本机文件路径。` }
        }
        const source = expandHome(raw[type])
        let info
        try { info = await stat(source) } catch { info = null }
        if (!info || !info.isFile()) {
          return { error: 'bad_media', message: `第 ${n + 1} 项小样（${label}）的 ${type} 读不到：${raw[type]}。` }
        }
        let ext = extname(source).toLowerCase()
        if (!/^\.[a-z0-9]{1,8}$/.test(ext)) ext = DEFAULT_EXT[type]
        const relative = `samples/${id}/${n}${ext}`
        const dest = join(store.filmDir(filmId), relative)
        await mkdir(join(store.filmDir(filmId), 'samples', id), { recursive: true })
        await copyFile(source, `${dest}.tmp`)
        await rename(`${dest}.tmp`, dest)
        copied.push(dest)
        items.push({ label, type, media: relative })
      }
    } catch (error) {
      for (const path of copied) await unlink(path).catch(() => {})
      return { error: 'bad_media', message: `小样拷不进面板存储：${String(error && error.message || error)}。` }
    }

    const wall = {
      id,
      film: filmId,
      shot: shotId,
      version: versionLabel,
      kind,
      say,
      at: nowIso(),
      items,
      picked: null,
    }
    existing.push(wall)
    await writeSamples(store, filmId, existing)
    await store.touchFilm(filmId)
    return { wall: publicSample(wall) }
  })
}

import { acceptsChoice } from './choice.js'
export async function pickSample(store, filmId, id, rawPicks, expected) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    if (!isId(id)) return { error: 'no_sample' }
    const samples = await readSamples(store, filmId)
    const sample = samples.find((item) => item.id === id)
    if (!sample) return { error: 'no_sample' }
    const items = Array.isArray(sample.items) ? sample.items : []
    if (!sample.noteId && sample.picked?.length) {
      const notes = await store.readNotes(filmId)
      sample.noteId = notes[pickNoteIndex(notes, sample, items, sample.picked)]?.id
    }
    if (!acceptsChoice(sample.noteId ? sample : null, expected)) return { error: 'stale' }

    if (Array.isArray(rawPicks) && rawPicks.length === 0) {
      const hadPick = Array.isArray(sample.picked) && sample.picked.length > 0
      const noteId = typeof sample.noteId === 'string' ? sample.noteId : ''
      if (!hadPick && !noteId) {
        return { note: null, noteId: null, id: null, picked: null }
      }
      if (hadPick || noteId) {
        const notes = await store.readNotes(filmId)
        const index = pickNoteIndex(notes, sample, items, sample.picked)
        if (index >= 0) {
          const note = notes[index]
          if (note.state !== 'draft' || noteWasSent(note)) return { error: 'already_sent' }
          notes.splice(index, 1)
          await store.writeNotes(filmId, notes)
        }
      }
      sample.picked = null
      delete sample.noteId
      await writeSamples(store, filmId, samples)
      await store.touchFilm(filmId)
      return { note: null, noteId: null, id: null, picked: null }
    }

    if (!Array.isArray(rawPicks) || rawPicks.length < 1 || rawPicks.length > 2) {
      return { error: 'bad_picks', message: 'picks 要给一个小样下标，或两个下标（介于两者之间），或空数组（撤掉）。' }
    }
    const picks = []
    for (const raw of rawPicks) {
      if (!Number.isInteger(raw) || raw < 0 || raw >= items.length) {
        return { error: 'bad_picks', message: `picks 里的 ${raw} 不是这一面墙里的小样下标（0 到 ${items.length - 1}）。` }
      }
      if (picks.includes(raw)) return { error: 'bad_picks', message: 'picks 里的两个下标不能相同。' }
      picks.push(raw)
    }
    const shotsDoc = await store.readShots(filmId, sample.version)
    if (!shotsDoc || !Array.isArray(shotsDoc.shots)) return { error: 'no_version' }
    const shotIndex = shotsDoc.shots.findIndex((shot) => shot && String(shot.id) === String(sample.shot))
    if (shotIndex < 0) return { error: 'no_shot' }
    const shot = shotsDoc.shots[shotIndex]
    const fps = Number(shotsDoc.fps) > 0 ? Number(shotsDoc.fps) : 24
    const frame = Number(shot.start)
    const comment = pickComment(items, picks)
    const notes = await store.readNotes(filmId)
    if (Array.isArray(sample.picked) && sample.picked.length) {
      const previousIndex = pickNoteIndex(notes, sample, items, sample.picked)
      // Preserve a pre-upgrade sent pick before replacing the wall's live pointer.
      if (previousIndex >= 0 && notes[previousIndex].state !== 'draft') {
        notes[previousIndex].samplePick ??= { id:sample.id, picks:sample.picked.slice() }
      }
      if (previousIndex >= 0 && notes[previousIndex].state === 'draft' && !notes[previousIndex].sentChoice && !noteWasSent(notes[previousIndex])) {
        notes.splice(previousIndex, 1)
      }
    }
    const noteId = await store.nextNoteId(notes)
    const stamp = nowIso()
    const note = {
      id: noteId,
      ...(expected !== undefined ? { rev: (sample.rev || 0) + 1, choice: { wall: id } } : {}),
      samplePick: { id: sample.id, picks: picks.slice() },
      film: filmId,
      version: sample.version,
      kind: 'frame',
      state: 'draft',
      comment,
      frame,
      tc: tc(frame, fps),
      t_s: +(frame / fps).toFixed(3),
      shot: {
        id: String(shot.id),
        index: shotIndex + 1,
        start: shot.start,
        end: shot.end,
        note: shot.note || '',
      },
      by: 'owner',
      created: stamp,
    }
    notes.push(note)
    await store.writeNotes(filmId, notes)
    sample.picked = picks.slice()
    sample.noteId = noteId
    if (note.rev) sample.rev = note.rev
    else delete sample.rev
    await writeSamples(store, filmId, samples)
    await store.touchFilm(filmId)
    return { note, noteId, picked: picks.slice() }
  })
}
