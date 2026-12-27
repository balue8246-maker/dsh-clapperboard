/**
 * 「导演在做」: what the board can say about a round the director is in the middle of (CONTRACT §25).
 *
 * Three things only the Host can see, joined into `film.work`:
 *   - the director session itself: running or not, and its event cursor, which moves on every step it takes.
 *     First seen running is when the round started; the cursor moving is a sign of life.
 *   - what it said it is doing: `clapperboard_status` (status.js), and one plain line per clapperboard_* tool it
 *     calls (it reads his notes, it puts a cut on the board).
 *   - what the skill's own scripts wrote while they wait on a model: `<film dir>/.cb-progress.json`
 *     (skill/scripts/progress.py; gen.py writes it when a picture or a clip starts and when it is back).
 *
 * When a round started is also kept with the film (`films/<film>/work.json`), so a Host restart in the middle of a
 * round does not start 「已经 N 分钟」 over.
 */
import { lstat, readFile, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { readBudget } from './budget.js'
import { expandHome, isId } from './store.js'

export const PROGRESS_FILE = '.cb-progress.json'
const sessions = new Map()

/** Called with every passive session state read (director.js readDirectorState). */
export function observeSession(sessionId, state, now = Date.now()) {
  if (!sessionId) return null
  const running = state && typeof state.running === 'boolean' ? state.running : null
  let seen = sessions.get(sessionId)
  if (running === null) return seen || null
  if (!seen) {
    // `cold`: this process first saw it already running, so the round may be older than `now` (withWork asks the film).
    seen = { running: false, since: null, cursor: null, movedAt: null, tool: null, ended: null, cold: running, kept: null }
    sessions.set(sessionId, seen)
  }
  const cursor = state && Number.isFinite(state.cursor) ? state.cursor : null
  if (running) {
    if (!seen.running) {
      seen.since = now
      seen.movedAt = now
      seen.tool = null
      seen.ended = null
    } else if (cursor !== null && cursor !== seen.cursor) {
      seen.movedAt = now
    }
  } else if (seen.running) {
    seen.ended = now
    seen.tool = null
  }
  seen.running = running
  if (cursor !== null) seen.cursor = cursor
  return seen
}

/** One plain line for a clapperboard_* tool the director just called (tools.js). */
export function noteTool(sessionId, say, now = Date.now()) {
  if (!sessionId || !say) return
  let seen = sessions.get(sessionId)
  if (!seen) {
    seen = { running: false, since: null, cursor: null, movedAt: null, tool: null, ended: null, cold: false, kept: null }
    sessions.set(sessionId, seen)
  }
  seen.tool = { say, at: now }
  seen.movedAt = now
}

export const sessionSeen = (sessionId) => sessions.get(sessionId) || null
export const forgetSessions = () => sessions.clear()

/** What the director is doing with a tool of ours, in the owner's words. '' says nothing. */
export function toolSay(name, args) {
  const action = args && typeof args.action === 'string' ? args.action : ''
  if (name === 'clapperboard_film') return action ? '' : '在看这部片现在的情况'
  if (name === 'clapperboard_notes') return action === 'answer' ? '在回你的意见' : action === 'spoken' ? '在记你说的话' : '在看你的意见'
  if (name === 'clapperboard_publish') return '在把新的一版放上板子'
  if (name === 'clapperboard_samples') return '在给你准备小样'
  if (name === 'clapperboard_cards') return '在准备设定给你看'
  if (name === 'clapperboard_story') return '在排故事'
  if (name === 'clapperboard_idea') return '在准备一个想法给你看'
  return ''
}

/** Parse a `.cb-progress.json` body; null when it is not one. `wait`: seconds the script may still sit waiting. */
export function scriptFromRaw(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.say !== 'string' || !raw.say.trim()) return null
  const at = Date.parse(raw.at)
  if (!Number.isFinite(at)) return null
  const say = Array.from(raw.say.trim().replace(/\s+/g, ' ')).slice(0, 40).join('')
  const wait = typeof raw.wait === 'number' && Number.isFinite(raw.wait) && raw.wait > 0 ? Math.min(raw.wait, 3600) : 0
  return { say, at, wait }
}

// Film folders can be disconnected volumes. Reserve at least two default libuv
// worker slots for the main store. Aborting readFile cannot stop an in-flight
// kernel operation: release the slot only when the underlying read settles.
const last = new Map(), inflight = new Map(), waiting = new Set()
let active = 0
async function diskJSON(path, signal) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size > 8192) return null
  return JSON.parse(await readFile(path, { encoding:'utf8', signal }))
}
export function readFilmJSON(path, reader = signal => diskJSON(path, signal), timeout = 150) {
  if (inflight.has(path)) return inflight.get(path)
  const stop = new AbortController()
  const cached = () => last.get(path) ?? null
  let timer, start
  const result = new Promise(resolve => {
    timer = setTimeout(() => {
      waiting.delete(start)
      stop.abort()
      resolve(cached())
    }, timeout)
    start = async () => {
      waiting.delete(start)
      active++
      try {
        const value = await reader(stop.signal)
        if (!stop.signal.aborted) {
          last.set(path, value)
          if (last.size > 2048) last.delete(last.keys().next().value)
          resolve(value)
        }
      } catch (e) {
        if (e.code === 'ENOENT') last.delete(path)
        resolve(cached())
      } finally {
        active--
        waiting.values().next().value?.()
      }
    }
    if (active < 2) void start()
    else waiting.add(start)
  }).finally(() => { clearTimeout(timer); inflight.delete(path) })
  inflight.set(path, result)
  return result
}

export async function readScript(film) {
  const dir = film && typeof film.dir === 'string' && film.dir.trim() ? expandHome(film.dir.trim()) : ''
  if (!dir || !isAbsolute(dir)) return null
  try {
    return scriptFromRaw(await readFilmJSON(join(dir, PROGRESS_FILE)))
  } catch {
    return null
  }
}

const iso = (ms) => new Date(ms).toISOString()

/**
 * `film.work`: null when the director is not at it. Pure.
 *   running  the session's `running` (true / false / null = cannot tell)
 *   seen     this session's memory (observeSession / noteTool), or null
 *   status   the unexpired `clapperboard_status`, or null
 *   script   the parsed `.cb-progress.json`, or null
 * → { since, at, say, sayAt, from }
 *   since  when this round started (ISO), null when it cannot be told
 *   at     the last sign of life (ISO): a step in the session, a tool call, a status, a script line, or a script
 *          still inside the time it said it may wait
 *   say    the latest plain line of what it is doing, or null; sayAt its time; from 'director' | 'script' | 'tool'
 */
export function workOf({ running, seen, status, script, now = Date.now() }) {
  const on = running === true || (running === null && !!status)
  if (!on) return null
  const since = running === true && seen && seen.since ? seen.since : null
  // A line from before this round is about another round: only this round's lines count.
  const fresh = (at) => since === null || at >= since - 5000
  const lines = []
  const statusAt = status ? Date.parse(status.since) : NaN
  if (status && Number.isFinite(statusAt) && fresh(statusAt)) lines.push({ say: status.doing, at: statusAt, from: 'director' })
  if (script && fresh(script.at)) lines.push({ say: script.say, at: script.at, from: 'script' })
  if (seen && seen.tool && fresh(seen.tool.at)) lines.push({ say: seen.tool.say, at: seen.tool.at, from: 'tool' })
  lines.sort((a, b) => b.at - a.at)
  const last = lines[0] || null
  let at = Math.max(since || 0, seen && seen.movedAt ? seen.movedAt : 0, ...lines.map((line) => line.at))
  // A script waiting on a model writes nothing while it waits: it counts as alive for as long as it said it may wait.
  if (script && script.wait && fresh(script.at) && last && last.from === 'script') at = Math.max(at, Math.min(now, script.at + script.wait * 1000))
  if (!at) at = Number.isFinite(statusAt) ? statusAt : now
  return {
    since: since !== null ? iso(since) : (Number.isFinite(statusAt) ? iso(statusAt) : null),
    at: iso(Math.min(at, now)),
    say: last ? last.say : null,
    sayAt: last ? iso(last.at) : null,
    from: last ? last.from : null,
  }
}

export const workPath = (store, filmId) => join(store.filmDir(filmId), 'work.json')

async function readKept(store, filmId) {
  try {
    const raw = JSON.parse(await readFile(workPath(store, filmId), 'utf8'))
    const since = Date.parse(raw && raw.since)
    return raw && typeof raw.session === 'string' && Number.isFinite(since) ? { session: raw.session, since } : null
  } catch {
    return null
  }
}

// The round's start, kept with the film. Running: a round this process first saw already under way takes the kept
// start (same session, earlier), then whatever start is in memory is written once. Stopped: the kept start goes, so
// the next round never inherits it.
async function keepStart(store, filmId, sessionId, running, seen, cleared) {
  if (!store || !isId(filmId) || !sessionId || !seen) return
  try {
    if (running === true && seen.since) {
      if (seen.cold) {
        seen.cold = false
        const kept = await readKept(store, filmId)
        if (kept && kept.session === sessionId && kept.since < seen.since) {
          seen.since = kept.since
          seen.kept = kept.since
        }
      }
      if (seen.kept !== seen.since) {
        seen.kept = seen.since
        await store.atomicWrite(workPath(store, filmId), JSON.stringify({ session: sessionId, since: iso(seen.since) }) + '\n')
      }
    } else if (running === false && (seen.kept !== null || !cleared.has(filmId))) {
      seen.kept = null
      seen.cold = false
      cleared.add(filmId)
      await unlink(workPath(store, filmId)).catch((error) => { if (!error || error.code !== 'ENOENT') throw error })
    }
  } catch (error) {
    console.warn('[clapperboard] work.json', error && error.message)
  }
}
const clearedByStore = new WeakMap()

/** FilmRow + `work` + `budget` (routes.js). The row already carries director.running and status. */
export async function withWork(store, row, now = Date.now()) {
  if (!row || typeof row !== 'object') return row
  const sessionId = row.session && row.session.id
  const running = row.director ? row.director.running : null
  const seen = sessionSeen(sessionId)
  let cleared = clearedByStore.get(store)
  if (!cleared) clearedByStore.set(store, cleared = new Set())
  await keepStart(store, row.id, sessionId, running, seen, cleared)
  const on = running === true || (running === null && !!row.status)
  const work = on
    ? workOf({ running, seen, status: row.status || null, script: await readScript(row), now })
    : null
  return { ...row, work, budget: await readBudget(row) }
}
