/**
 * 花费上限. The numbers are kept with the film's own files, where gen.py reads and writes them (skill/scripts/budget.py):
 *   .cb-budget.json      { cap }                                  his limit; only the board writes it
 *   .cb-spend.json       { spent, tokens, takes, unknown }        what the paid calls came to, written after each one
 *   .cb-budget-ask.json  { need, left, cap, spent, count, names } a batch that did not fit and was not sent
 * Money is the vendors' list price times what was used: an estimate, always shown as 「约」.
 */
import { readFile, stat, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { expandHome, isId, nowIso } from './store.js'
import { readFilmJSON } from './work.js'

const CAP = '.cb-budget.json', ASK = '.cb-budget-ask.json', SPEND = '.cb-spend.json'
export const MAX_CAP = 1_000_000

const amount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
const yuan = (n) => String(n < 10 ? Math.round(n * 100) / 100 : Math.round(n))

function folderOf(film) {
  const dir = film && typeof film.dir === 'string' && film.dir.trim() ? expandHome(film.dir.trim()) : ''
  return dir && isAbsolute(dir) ? dir : ''
}

function askOf(raw, cap) {
  const need = amount(raw?.need), spent = amount(raw?.spent)
  if (!need || spent === null || cap === null || spent + need <= cap + 0.005) return null
  return { need, spent, left: Math.max(0, cap - spent), count: Number.isInteger(raw.count) ? raw.count : 0 }
}

/** `film.budget` on every row: { cap, spent, takes, unknown, ask }, or null when the film has no folder. */
export async function readBudget(film) {
  const dir = folderOf(film)
  if (!dir) return null
  const [kept, spend, ask] = await Promise.all([CAP, SPEND, ASK].map((name) => readFilmJSON(join(dir, name)).catch(() => null)))
  const cap = amount(kept?.cap) || null
  return { cap, spent: amount(spend?.spent), takes: amount(spend?.takes) || 0, unknown: amount(spend?.unknown) || 0, ask: askOf(ask, cap) }
}

/** One line for the director (clapperboard_film): he set it on the board, so it is said where the director begins. */
export function budgetLine(row) {
  if (!row || (!row.cap && !row.spent)) return ''
  const spent = `花了约 ¥${yuan(row.spent || 0)}`
  return row.cap ? `花费：他定的上限 ¥${yuan(row.cap)}，${spent}，还剩 ¥${yuan(Math.max(0, row.cap - (row.spent || 0)))}。上限只有他能改，按剩下的钱排镜头。`
    : `花费：${spent}，没设上限。`
}

/** A copy keeps the limit he set (without it the copy would spend with none) and begins its own account. */
export async function carryCap(store, from, to) {
  const cap = amount((await readBudget(from))?.cap), dir = folderOf(to)
  if (cap && dir) await store.atomicWrite(join(dir, CAP), JSON.stringify({ cap, at: nowIso() }) + '\n')
}

const fresh = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')) } catch { return null } }

/** The same, counted again from the calls, with how much of what was shot the cut uses. */
export async function countBudget(store, runner, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  const film = await store.getFilm(filmId)
  if (!film) return { error: 'no_film' }
  const dir = folderOf(film), row = await readBudget(film)
  if (!dir || !(await stat(dir).catch(() => null))) return { budget: row }
  const ran = await runner.run({ film: `budget:${filmId}`, script: 'budget.py', args: ['show', dir, '--json'] })
  let got = null
  if (ran.ok) try { got = JSON.parse(ran.stdout) } catch { /* the row's own numbers stand */ }
  if (!got) return { budget: row }
  return { budget: { ...row, spent: amount(got.spent), takes: amount(got.takes) || 0, unknown: amount(got.unknown) || 0,
    shot: amount(got.shot_seconds), used: amount(got.used_seconds) } }
}

/**
 * body: { film, cap } sets the limit (null: none). go: 'less' leaves it and has the director finish with what it has.
 * A raise that makes room for the batch that waited tells the director to go on: he pressed once, that is enough.
 * tell(sessionId, words). → { cap, told }: told is null when there was nothing to tell.
 */
export async function setBudget(store, tell, body) {
  const input = body || {}, less = input.go === 'less'
  if (!isId(input.film)) return { error: 'no_film' }
  if (!less && input.cap !== null && !(amount(input.cap) > 0 && input.cap <= MAX_CAP)) return { error: 'bad_body' }
  return store.withFilmLock(input.film, async () => {
    const film = await store.getFilm(input.film)
    if (!film) return { error: 'no_film' }
    const dir = folderOf(film)
    if (!dir || !(await stat(dir).catch(() => null))) return { error: 'no_folder' }
    const kept = await fresh(join(dir, CAP)), waiting = await fresh(join(dir, ASK))
    const cap = less ? amount(kept?.cap) || null : input.cap
    const need = waiting ? askOf(waiting, amount(kept?.cap) || null) : null
    if (!less) await store.atomicWrite(join(dir, CAP), JSON.stringify({ cap, at: nowIso() }) + '\n')
    const go = need && !less && (cap === null || need.spent + need.need <= cap + 0.005)
    let told = null
    if (need && (go || less)) {
      const names = Array.isArray(waiting.names) ? waiting.names.filter((x) => typeof x === 'string').slice(0, 40).join('、') : ''
      const say = less ? '先不加钱。别再提交新的了，用已经拍好的素材把片子做完整，再交给我看。'
        : `${cap === null ? '花费上限去掉了' : `花费上限加到 ¥${yuan(cap)} 了`}。刚才没提交的接着拍${names ? `：${names}` : ''}。`
      try {
        await tell(film.session.id, say)
        told = true
        await unlink(join(dir, ASK)).catch((error) => { if (error.code !== 'ENOENT') throw error })
      } catch { told = false }      // the limit is saved either way; the page says the director has not heard
    }
    await store.touchFilm(input.film)
    return { cap, told }
  })
}
