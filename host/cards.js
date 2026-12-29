/**
 * Final-look cards (定稿卡): the director puts 2–4 pictures up for the owner
 * to recognize a person / thing / place / look. Picking one locks the card and
 * creates a draft note (like sample.pick). Re-asking the same name+kind starts
 * a new round of the same card; the old lock stays until a new pick is made.
 */
import { copyFile, mkdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { sampleMime } from './samples.js'
import { expandHome, isId, noteWasSent, nowIso } from './store.js'

export const CARD_KINDS = ['person', 'thing', 'place', 'look']
const CARD_KIND_LABELS = { person: '人', thing: '东西', place: '地方', look: '感觉' }
const CARD_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])

const cardsPath = (store, filmId) => join(store.filmDir(filmId), 'cards.json')

export async function readCards(store, filmId) {
  if (!isId(filmId)) return []
  try {
    const raw = JSON.parse(await readFile(cardsPath(store, filmId), 'utf8'))
    return raw && Array.isArray(raw.cards) ? raw.cards.filter((item) => item && typeof item === 'object') : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeCards(store, filmId, cards) {
  await store.atomicWrite(cardsPath(store, filmId), JSON.stringify({ cards }, null, 2) + '\n')
}

function features(card) {
  return {
    ...(Array.isArray(card.traits) ? { traits: card.traits } : {}),
    ...(typeof card.private === 'boolean' ? { private: card.private } : {}),
  }
}

function publicCard(card) {
  const options = Array.isArray(card.options) ? card.options : []
  return {
    id: card.id,
    name: card.name,
    kind: card.kind,
    ...features(card),
    say: typeof card.say === 'string' ? card.say : '',
    at: card.at,
    round: card.round || 1,
    state: card.locked ? 'locked' : 'open',
    options: options.map(() => ({ type: 'image' })),
    picked: card.locked ? card.locked.n : null,
    locked: card.locked
      ? {
        n: card.locked.n,
        round: card.locked.round,
        ...(typeof card.locked.noteId === 'string' && card.locked.noteId ? { noteId: card.locked.noteId } : {}),
        ...(card.locked.rev ? { rev: card.locked.rev } : {}),
      }
      : null,
  }
}

export async function listCards(store, filmId) {
  return (await readCards(store, filmId)).map(publicCard)
}

export function cardKindLabel(kind) {
  return CARD_KIND_LABELS[kind] || kind
}

/**
 * A draft note was deleted whole (note.update {delete:true}): a card that still names it is
 * not "locked" any more. Undo it like pickCard(n:null): fall back to the previous lock that
 * still has its note, else open; drop stale history entries so a later withdraw cannot bring
 * one back. Caller holds the film lock and passes the notes remaining after deletion.
 */
export async function clearCardLocksForDeletedNote(store, filmId, noteId, remainingNotes = []) {
  if (!isId(filmId) || !isId(noteId)) return false
  const cards = await readCards(store, filmId)
  if (!cards.length) return false
  const noteIds = new Set((Array.isArray(remainingNotes) ? remainingNotes : []).map((note) => note && note.id))
  const alive = (lock) => {
    if (!lock || typeof lock !== 'object') return false
    const id = typeof lock.noteId === 'string' ? lock.noteId : ''
    return id !== noteId && (!id || noteIds.has(id))
  }
  let changed = false
  for (const card of cards) {
    if (!card || typeof card !== 'object') continue
    const storedHistory = Array.isArray(card.lockHistory) ? card.lockHistory : []
    const history = storedHistory.filter(alive)
    let dirty = history.length !== storedHistory.length
    const locked = card.locked && typeof card.locked === 'object' ? card.locked : null
    if (locked && locked.noteId === noteId) {
      const previous = history.length ? history.pop() : null
      if (previous) {
        card.locked = { ...previous }
        card.picked = Number.isInteger(previous.n) ? previous.n : null
        card.state = 'locked'
      } else {
        card.locked = null
        card.picked = null
        card.state = 'open'
      }
      card.updated = nowIso()
      dirty = true
    }
    if (dirty) {
      card.lockHistory = history
      changed = true
    }
  }
  if (!changed) return false
  await writeCards(store, filmId, cards)
  return true
}

export async function cardMedia(store, filmId, id, rawN, round, noteId) {
  if (!isId(filmId)) return { error: 'no_film' }
  const cards = await readCards(store, filmId)
  const card = cards.find((item) => item.id === id)
  if (!card) return { error: 'no_card' }
  if (!/^\d+$/.test(String(rawN ?? ''))) return { error: 'no_media' }
  const option = noteId || !sameRound(card,round)
    ? [card.locked,...(card.lockHistory || [])].find(l => l && l.n === Number(rawN) && l.round === round && (!noteId || l.noteId === noteId))
    : card.options?.[Number(rawN)]
  if (!option || typeof option.media !== 'string' || option.media.includes('..')) return { error: 'no_media' }
  const path = join(store.filmDir(filmId), option.media)
  return { path, mime: sampleMime('image', extname(option.media)) }
}

function newCardId(taken) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    if (isId(id) && !taken.has(id)) return id
  }
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
}

export async function addCards(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) return { error: 'bad_name', message: 'name 要给一个名字（例如 小林 / 红色盒子）。' }
    const kind = typeof input.kind === 'string' ? input.kind.trim() : ''
    if (!CARD_KINDS.includes(kind)) {
      return { error: 'bad_kind', message: 'kind 只能是 person（人）/ thing（东西）/ place（地方）/ look（样子）之一。' }
    }
    if (input.say !== undefined && input.say !== null && typeof input.say !== 'string') {
      return { error: 'bad_body', message: 'say 要是字符串或省略。' }
    }
    const say = typeof input.say === 'string' ? input.say : ''
    if (input.traits !== undefined && (!Array.isArray(input.traits) || input.traits.length > 8 ||
      input.traits.some(t => typeof t !== 'string' || !t.trim() || t.length > 80 || /[\r\n]/.test(t)))) {
      return { error: 'bad_traits', message: 'traits 最多 8 条，每条写一个简短的识别特征（不超过 80 字）。' }
    }
    if (input.private !== undefined && typeof input.private !== 'boolean') {
      return { error: 'bad_private', message: 'private 要是布尔值或省略。' }
    }
    if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 4) {
      return { error: 'bad_options', message: 'options 要给 2 到 4 张图（每项 {image: 本机图片路径}）。' }
    }
    const existing = await readCards(store, filmId)
    const same = existing.find((card) => card.name === name && card.kind === kind)
    const id = same ? same.id : newCardId(new Set(existing.map((card) => card.id)))
    const round = same ? (Number(same.round) || 1) + 1 : 1
    const copied = []
    const options = []
    try {
      for (let n = 0; n < input.options.length; n++) {
        const raw = input.options[n]
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.image !== 'string') {
          return { error: 'bad_options', message: `第 ${n + 1} 张要是一个对象 {image: 本机图片路径}。` }
        }
        const source = expandHome(raw.image)
        let info
        try { info = await stat(source) } catch { info = null }
        if (!info || !info.isFile()) {
          return { error: 'bad_media', message: `第 ${n + 1} 张图读不到：${raw.image}。` }
        }
        let ext = extname(source).toLowerCase()
        if (!CARD_EXT.has(ext)) ext = '.jpg'
        const relative = `cards/${id}/${round}/${n}${ext}`
        const dest = join(store.filmDir(filmId), relative)
        await mkdir(join(store.filmDir(filmId), 'cards', id, String(round)), { recursive: true })
        await copyFile(source, `${dest}.tmp`)
        await rename(`${dest}.tmp`, dest)
        copied.push(dest)
        options.push({ media: relative })
      }
    } catch (error) {
      for (const path of copied) await unlink(path).catch(() => {})
      return { error: 'bad_media', message: `图拷不进面板存储：${String(error && error.message || error)}。` }
    }
    const stamp = nowIso()
    let card
    if (same) {
      card = {
        ...same,
        say,
        at: stamp,
        round,
        options,
        picked: null,
        updated: stamp,
      }
      // Keep the previous lock until a new pick is made.
      if (!card.locked) card.locked = null
    } else {
      card = {
        id,
        film: filmId,
        name,
        kind,
        say,
        at: stamp,
        round,
        state: 'open',
        options,
        picked: null,
        locked: null,
        created: stamp,
        updated: stamp,
      }
    }
    if (input.traits) card.traits = input.traits.map(t => t.trim())
    if (input.private !== undefined) card.private = input.private
    // Privacy covers every candidate, even before a pick or after a new round.
    if (card.private) card.privateMedia = [...(same?.privateMedia || []), ...options.map(({ media }, n) => ({
      media, original: resolve(expandHome(input.options[n].image)),
    }))]
    const index = existing.findIndex((item) => item.id === id)
    if (index >= 0) existing[index] = card
    else existing.push(card)
    await writeCards(store, filmId, existing)
    await store.touchFilm(filmId)
    return { card: publicCard(card) }
  })
}

import { acceptsChoice, sameRound } from './choice.js'
export async function pickCard(store, filmId, id, rawN, expected, round) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    if (!isId(id)) return { error: 'no_card' }
    const cards = await readCards(store, filmId)
    const card = cards.find((item) => item.id === id)
    if (!card) return { error: 'no_card' }
    if (!acceptsChoice(card.locked, expected)) return { error: 'stale' }
    if (rawN !== null && !sameRound(card, round)) return { error: 'stale' }
    const options = Array.isArray(card.options) ? card.options : []
    if (rawN === null) {
      const locked = card.locked && typeof card.locked === 'object' ? card.locked : null
      if (!locked) {
        const view = publicCard(card)
        return { note: null, noteId: null, id: card.id, picked: view.picked, card: view }
      }
      const noteId = typeof locked.noteId === 'string' ? locked.noteId : ''
      if (noteId) {
        const notes = await store.readNotes(filmId)
        const index = notes.findIndex((item) => item && item.id === noteId)
        if (index >= 0) {
          const note = notes[index]
          if (note.state !== 'draft' || noteWasSent(note)) return { error: 'already_sent' }
          notes.splice(index, 1)
          await store.writeNotes(filmId, notes)
        }
      }
      const history = Array.isArray(card.lockHistory) ? card.lockHistory.slice() : []
      const previous = history.length ? history.pop() : null
      card.lockHistory = history
      if (previous && typeof previous === 'object') {
        card.locked = { ...previous }
        card.picked = Number.isInteger(previous.n) ? previous.n : null
        card.state = 'locked'
      } else {
        card.locked = null
        card.picked = null
        card.state = 'open'
      }
      card.updated = nowIso()
      await writeCards(store, filmId, cards)
      await store.touchFilm(filmId)
      const view = publicCard(card)
      return { note: null, noteId: null, id: card.id, picked: view.picked, card: view }
    }
    const n = rawN
    if (!Number.isInteger(n) || n < 0 || n >= options.length) {
      return { error: 'bad_n', message: `n 要是 0 到 ${Math.max(0, options.length - 1)} 的整数（这张卡第几张图）。` }
    }
    const versions = await store.readVersions(filmId)
    const latest = versions.length ? versions[versions.length - 1] : null
    const notes = await store.readNotes(filmId)
    const noteId = await store.nextNoteId(notes)
    const stamp = nowIso()
    const comment = `认定「${card.name}」：就是第 ${n + 1} 张`
    const note = {
      id: noteId,
      ...(expected !== undefined ? { rev: (card.locked?.rev || 0) + 1, choice: { card: id } } : {}),
      film: filmId,
      version: latest ? latest.label : '',
      kind: 'film',
      state: 'draft',
      comment,
      by: 'owner',
      created: stamp,
    }
    notes.push(note)
    await store.writeNotes(filmId, notes)
    const previous = card.locked && typeof card.locked === 'object' ? card.locked : null
    const history = Array.isArray(card.lockHistory) ? card.lockHistory.slice() : []
    if (previous) history.push({ ...previous })
    card.picked = n
    card.state = 'locked'
    card.locked = { round: card.round || 1, n, media: options[n].media, noteId, ...features(card) }
    if (note.rev) card.locked.rev = note.rev
    card.lockHistory = history
    card.updated = stamp
    await writeCards(store, filmId, cards)
    await store.touchFilm(filmId)
    return { note: store.noteWithImagePaths(filmId, note), noteId, id: card.id, picked: n, card: publicCard(card) }
  })
}
