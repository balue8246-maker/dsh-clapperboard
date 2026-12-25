/**
 * Director-thread reconciliation (v0.3):
 *   - scan the session's user messages for `[Clapperboard 意见 <note id>]` markers
 *     and move matching draft notes to sent (persisting the scan cursor per film);
 *   - list files and links the owner sent into the thread (GET attachments).
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isId, nowIso } from './store.js'
import { readCut, writeCut } from './cut.js'
import { recordSend } from './sent.js'
import { readStoryDoc, writeStoryDoc } from './story.js'

const MESSAGE_BATCH = 500
const MAX_PAGES = 500
const MARKER = /\[Clapperboard 意见 ([^\]]+)\]/g
const NOTE_MARKER = /clapperboard-note:([a-z0-9][a-z0-9._-]{0,63})/gi
const CUT_MARKER = /clapperboard-cut:([a-z0-9][a-z0-9._-]{0,63})/gi
const STORY_MARKER = /clapperboard-story:([a-z0-9][a-z0-9._-]{0,63})/gi
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi

function normalizeEvent(record) {
  const event = record && record.event ? record.event : record
  if (!event || typeof event !== 'object') return null
  if (typeof event.seq !== 'number' || !event.type) return null
  return { type: String(event.type), seq: event.seq, time: event.time, data: event.data }
}

/**
 * Read session events from the log tail back through `afterSeq` (inclusive cut).
 * Returns {ok:true, events, cursor} sorted ascending, or {ok:false} when unreadable.
 */
export async function readSessionEvents(controller, sessionId, { afterSeq = -1 } = {}) {
  if (!controller || !sessionId || typeof controller.events !== 'function') return { ok: false }
  let throughSeq
  let beforeSeq
  let all = []
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const request = {
        address: { kind: 'session', sessionId },
        maxMessages: MESSAGE_BATCH,
      }
      if (throughSeq !== undefined) request.throughSeq = throughSeq
      if (beforeSeq !== undefined) request.beforeSeq = beforeSeq
      const response = await controller.events(request, new AbortController().signal)
      if (!response || !Array.isArray(response.records)) return { ok: false }
      if (throughSeq === undefined && typeof response.cursor === 'number') throughSeq = response.cursor
      const pageEvents = response.records.map(normalizeEvent).filter(Boolean)
      if (!pageEvents.length) break
      all = pageEvents.concat(all)
      const minSeq = pageEvents.reduce((min, event) => Math.min(min, event.seq), Infinity)
      if (minSeq <= afterSeq) break
      if (!response.hasMore) break
      if (beforeSeq !== undefined && minSeq >= beforeSeq) return { ok: false }
      beforeSeq = minSeq
    }
  } catch {
    return { ok: false }
  }
  const bySeq = new Map()
  for (const event of all) bySeq.set(event.seq, event)
  const events = [...bySeq.values()]
    .filter((event) => event.seq > afterSeq)
    .sort((a, b) => a.seq - b.seq)
  const cursor = throughSeq !== undefined
    ? throughSeq
    : (events.length ? events[events.length - 1].seq : 0)
  return { ok: true, events, cursor }
}

function isUserAuthored(event) {
  if (!event || event.type !== 'user/message') return false
  const data = event.data
  if (!data || typeof data !== 'object') return false
  const kind = data.source && typeof data.source === 'object' ? data.source.kind : undefined
  return kind === undefined || kind === 'user'
}

function serializedContent(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return ''
  const content = data.content
  if (typeof content === 'string') return JSON.stringify(content)
  return JSON.stringify(content ?? '')
}

function atOf(event) {
  const time = event && event.time
  if (typeof time === 'number' && Number.isFinite(time)) {
    const ms = time > 1e11 ? time : (time > 1e9 ? time * 1000 : time)
    const date = new Date(ms)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return nowIso()
}

export function markerNoteIds(text) {
  const ids = []
  for (const match of String(text || '').matchAll(MARKER)) {
    const id = match[1].trim()
    if (isId(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function markerNoteMarkerIds(serialized) {
  const ids = []
  for (const match of String(serialized || '').matchAll(NOTE_MARKER)) {
    const id = match[1].trim()
    if (isId(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function markerCutIds(text) {
  const ids = []
  for (const match of String(text || '').matchAll(CUT_MARKER)) {
    const id = match[1].trim()
    if (isId(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function markerStoryIds(text) {
  const ids = []
  for (const match of String(text || '').matchAll(STORY_MARKER)) {
    const id = match[1].trim()
    if (isId(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/** All note ids and cut ids the event's entire serialized content mentions. */
export function eventMarkerIds(event) {
  const serialized = serializedContent(event)
  return {
    notes: Array.from(new Set([...markerNoteIds(serialized), ...markerNoteMarkerIds(serialized)])),
    cuts: markerCutIds(serialized),
    stories: markerStoryIds(serialized),
  }
}

export function extractLinks(text) {
  const links = []
  for (const match of String(text || '').matchAll(URL_RE)) {
    const url = match[0].replace(/[.,;:!?，。；：！？、）)\]}]+$/u, '')
    if (url) links.push(url)
  }
  return links
}

function scanFilePath(store, filmId) {
  return join(store.filmDir(filmId), 'scan.json')
}

const OWN_MARKER = /clapperboard-(ask|cut|story|study):([a-z0-9][a-z0-9._-]{0,63})/gi

async function readScan(store, filmId) {
  try {
    const raw = JSON.parse(await readFile(scanFilePath(store, filmId), 'utf8'))
    if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.lastSeq)) return null
    return {
      sessionId: String(raw.sessionId || ''),
      lastSeq: raw.lastSeq,
      delivered: Array.isArray(raw.delivered) ? raw.delivered.filter((item) => typeof item === 'string') : [],
    }
  } catch {
    return null
  }
}

async function writeScan(store, filmId, sessionId, lastSeq, delivered = []) {
  await store.atomicWrite(scanFilePath(store, filmId), JSON.stringify({ sessionId, lastSeq, delivered }, null, 2) + '\n')
}

/**
 * Which of the board's own chips without a note behind them (让导演出小样 / 我的拼法 / 故事) the bound session's
 * user messages are known to carry: the page's only proof that such a chip reached the director (a message the
 * host merely queued is not in the session yet, and may be taken out of the queue again).
 * `ok` is false when the session could not be read this time: the list is then not the last word.
 */
export async function deliveredChips(store, controller, filmId, reconciled) {
  const film = await store.getFilm(filmId)
  const saved = await readScan(store, filmId)
  const same = !!(film && film.session && saved && saved.sessionId === film.session.id)
  return { ok: !!(reconciled && reconciled.ok), sources: same ? saved.delivered : [] }
}

/**
 * Reconcile draft notes from the bound director session's user messages.
 * When the session cannot be read nothing changes (neither notes nor scan cursor).
 */
export async function reconcileFilm(store, controller, filmId) {
  if (!isId(filmId)) return { ok: false, changed: false }
  return store.withFilmLock(filmId, async () => {
    const { commit, notes, cut, ...result } = await planReconcileUnlocked(store, controller, filmId)
    if (commit) await commit()
    return result
  })
}

// A delivery needs the actual sent notes and cut for its checks. Don't advance even the scan cursor if it refuses.
export async function planReconcileUnlocked(store, controller, filmId) {
    const writes = [], plan = {}
    const film = await store.getFilm(filmId)
    if (!film || !film.session || !film.session.id) return { ok: false, changed: false }
    const sessionId = film.session.id
    const saved = await readScan(store, filmId)
    const sameSession = saved && saved.sessionId === sessionId
    const lastSeq = sameSession ? saved.lastSeq : -1
    const read = await readSessionEvents(controller, sessionId, { afterSeq: lastSeq })
    if (!read.ok) return { ok: false, changed: false }

    const hits = new Map()
    const cutHits = new Map()
    const storyHits = new Map()
    const before = sameSession ? saved.delivered : []
    const delivered = new Set(before)
    for (const event of read.events) {
      if (event.seq <= lastSeq) continue
      if (!isUserAuthored(event)) continue
      const found = eventMarkerIds(event)
      const ids = new Set(found.notes)
      const cuts = new Set(found.cuts)
      const stories = new Set(found.stories || [])
      for (const m of serializedContent(event).matchAll(OWN_MARKER)) delivered.add('clapperboard-' + m[1].toLowerCase() + ':' + m[2])
      const revisions = new Map()
      for (const m of serializedContent(event).matchAll(/clapperboard-note:([a-z0-9][a-z0-9._-]{0,63})@(\d+)/gi)) revisions.set(m[1],m[2])
      for (const id of ids) {
        const key = id + '@' + (revisions.get(id) || '0')
        if (!hits.has(key) || event.seq < hits.get(key).seq) hits.set(key, { seq: event.seq, time: event.time })
      }
      for (const id of cuts) {
        if (!cutHits.has(id) || event.seq < cutHits.get(id).seq) {
          cutHits.set(id, { seq: event.seq, time: event.time })
        }
      }
      for (const id of stories) {
        if (!storyHits.has(id) || event.seq < storyHits.get(id).seq) {
          storyHits.set(id, { seq: event.seq, time: event.time })
        }
      }
    }

    let changed = false
    if (hits.size) {
      const notes = await store.readNotes(filmId)
      let notesChanged = false
      for (const note of notes) {
        if (!note || note.state !== 'draft') continue
        const hit = hits.get(note.id + '@' + (note.rev || 0))
        if (!hit) continue
        recordSend(note, atOf(hit))
        note.sentSeq = hit.seq
        notesChanged = true
      }
      if (notesChanged) {
        plan.notes = notes
        writes.push(() => store.writeNotes(filmId, notes))
        changed = true
      }
    }
    if (cutHits.size) {
      const cut = await readCut(store, filmId)
      const hit = cut && cut.state === 'draft' ? cutHits.get(cut.id) : null
      if (hit) {
        cut.state = 'sent'
        cut.sentAt = atOf(hit)
        cut.sentSeq = hit.seq
        cut.updatedAt = nowIso()
        plan.cut = cut
        writes.push(() => writeCut(store, filmId, cut))
        changed = true
      }
    }
    if (storyHits.size) {
      const doc = await readStoryDoc(store, filmId)
      if (doc.arrangement && doc.arrangement.state === 'draft' && storyHits.has(doc.arrangement.id)) {
        const hit = storyHits.get(doc.arrangement.id)
        doc.arrangement.state = 'sent'
        doc.arrangement.sentAt = atOf(hit)
        doc.arrangement.sentSeq = hit.seq
        writes.push(() => writeStoryDoc(store, filmId, doc))
        changed = true
      }
    }
    if (changed) writes.push(() => store.touchFilm(filmId))

    const cursor = Math.max(lastSeq, Number.isFinite(read.cursor) ? read.cursor : lastSeq)
    if (!sameSession || saved.lastSeq !== cursor || delivered.size !== before.length) {
      writes.push(() => writeScan(store, filmId, sessionId, cursor, [...delivered].slice(-300)))
    }
    return { ...plan, ok: true, changed, cursor, commit: async () => { for (const write of writes) await write() } }
}

/**
 * The one gate before any write that treats a stored draft as never sent: withdrawing it, replacing it
 * (the same line re-edited, the same shot re-angled), answering it, or delivering an answer to it.
 * A draft leaves with the owner's own message and only reconciliation sees that, so until the next
 * reconcile a "draft" may already be in the director's hands. Such a write re-reads the bound session
 * first and then works on the real state (what went out stays; an answer closes the round that went out).
 *
 * `reaches(note)` names the drafts this write would touch. Without it (withdrawals) a bound film always
 * re-reads and an unreadable session refuses. With it the session is only read when one of those drafts
 * exists, so writes that reach no draft are as fast as before and never refused.
 * Films without a bound session cannot have sent anything and pass straight through.
 * Returns {ok:true, read} or {ok:false, code:'try_again'} (unreadable: the caller writes nothing).
 */
export async function reconcileBeforeWrite(store, controller, filmId, reaches = null) {
  if (!isId(filmId)) return { ok: true, read: false }
  const film = await store.getFilm(filmId)
  if (!film || !film.session || !film.session.id) return { ok: true, read: false }
  if (typeof reaches === 'function') {
    const notes = await store.readNotes(filmId)
    if (!notes.some((note) => note && note.state === 'draft' && reaches(note))) return { ok: true, read: false }
  }
  const result = await reconcileFilm(store, controller, filmId)
  return result && result.ok ? { ok: true, read: true } : { ok: false, code: 'try_again' }
}

/** Everything the owner sent into the thread: file attachments and links, in event order. */
export async function filmAttachments(store, controller, film) {
  if (!film || !film.session || !film.session.id) return { attachments: [] }
  if (!controller) return { error: 'no_session_api' }
  const read = await readSessionEvents(controller, film.session.id, { afterSeq: -1 })
  if (!read.ok) return { error: 'session_unreadable' }
  const attachments = []
  for (const event of read.events) {
    if (!isUserAuthored(event)) continue
    const data = event.data || {}
    const content = Array.isArray(data.content) ? data.content : []
    const seq = event.seq
    const at = atOf(event)
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'file' && block.attachment) {
        const attachment = block.attachment
        attachments.push({
          kind: 'file',
          name: String(attachment.name ?? ''),
          ...(typeof attachment.bytes === 'number' ? { bytes: attachment.bytes } : {}),
          seq,
          at,
        })
      } else if (block.type === 'text' && typeof block.text === 'string') {
        for (const url of extractLinks(block.text)) {
          attachments.push({ kind: 'link', name: url, url, seq, at })
        }
      }
    }
  }
  return { attachments }
}
