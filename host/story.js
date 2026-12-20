/**
 * Story cards (故事卡): the director delivers a row of 1–40 cards
 * ({key?, line, image?}), each revision keeps its own copied sketches.
 * The owner reorders / deletes / adds gaps on the board; that arrangement is
 * saved as a draft, then reconciled to sent via `clapperboard-story:<id>`, and
 * marked done on the director's next story delivery or film delivery.
 */
import { copyFile, mkdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { imageStem } from './media.js'
import { sampleMime } from './samples.js'
import { expandHome, isId, nowIso } from './store.js'

const STORY_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])
const MAX_CARDS = 40

const storyPath = (store, filmId) => join(store.filmDir(filmId), 'story.json')

function emptyDoc(filmId) {
  return { film: filmId, latestRev: 0, revisions: [], arrangement: null }
}

export async function readStoryDoc(store, filmId) {
  if (!isId(filmId)) return emptyDoc(filmId)
  try {
    const raw = JSON.parse(await readFile(storyPath(store, filmId), 'utf8'))
    if (!raw || typeof raw !== 'object') return emptyDoc(filmId)
    return {
      film: filmId,
      latestRev: Number(raw.latestRev) || (Array.isArray(raw.revisions) && raw.revisions.length ? raw.revisions[raw.revisions.length - 1].rev : 0),
      revisions: Array.isArray(raw.revisions) ? raw.revisions.filter((item) => item && typeof item === 'object') : [],
      arrangement: raw.arrangement && typeof raw.arrangement === 'object' ? raw.arrangement : null,
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyDoc(filmId)
    throw error
  }
}

export async function writeStoryDoc(store, filmId, doc) {
  await store.atomicWrite(storyPath(store, filmId), JSON.stringify(doc, null, 2) + '\n')
}

function publicRevision(revision) {
  return {
    film: revision.film,
    rev: revision.rev,
    at: revision.at,
    say: typeof revision.say === 'string' ? revision.say : '',
    cards: (Array.isArray(revision.cards) ? revision.cards : []).map((card) => ({
      key: card.key,
      line: card.line,
      hasImage: typeof card.image === 'string' && !!card.image,
    })),
  }
}

function publicChange(arrangement, state) {
  return {
    id: arrangement.id,
    rev: arrangement.rev,
    state,
    order: Array.isArray(arrangement.order) ? arrangement.order.slice() : [],
    gaps: (Array.isArray(arrangement.gaps) ? arrangement.gaps : []).map((gap) => ({ after: gap && gap.after })),
    at: arrangement.at,
  }
}

export async function getStory(store, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  const doc = await readStoryDoc(store, filmId)
  const latest = doc.revisions.length ? doc.revisions[doc.revisions.length - 1] : null
  if (!latest) return null
  const out = publicRevision({ ...latest, film: filmId })
  const arrangement = doc.arrangement
  if (arrangement && arrangement.state === 'draft' && Number(arrangement.rev) === Number(latest.rev)) {
    out.changes = publicChange(arrangement, 'draft')
  } else if (arrangement && arrangement.state === 'sent' && Number(arrangement.rev) === Number(latest.rev)) {
    out.changes = publicChange(arrangement, 'sent')
  } else {
    out.changes = null
  }
  return out
}

export async function storyMedia(store, filmId, rawRev, key) {
  if (!isId(filmId)) return { error: 'no_film' }
  const doc = await readStoryDoc(store, filmId)
  if (!doc.revisions.length) return { error: 'no_story' }
  if (!/^\d+$/.test(String(rawRev ?? ''))) return { error: 'no_story' }
  const revision = doc.revisions.find((item) => Number(item.rev) === Number(rawRev))
  if (!revision) return { error: 'no_story' }
  const card = (Array.isArray(revision.cards) ? revision.cards : []).find((item) => item.key === key)
  if (!card) return { error: 'no_card' }
  if (typeof card.image !== 'string' || !card.image || card.image.includes('..')) return { error: 'no_media' }
  const path = join(store.filmDir(filmId), card.image)
  return { path, mime: sampleMime('image', extname(card.image)) }
}

function generateKey(taken) {
  for (let n = 1; n < 100000; n++) {
    const key = `k${n}`
    if (!taken.has(key)) return key
  }
  return 'k' + Date.now().toString(36)
}

async function sameImageContent(store, filmId, previousCard, imageInput) {
  if (!imageInput) return true
  if (!previousCard || typeof previousCard.image !== 'string' || !previousCard.image || previousCard.image.includes('..')) {
    return false
  }
  try {
    const [previous, incoming] = await Promise.all([
      readFile(join(store.filmDir(filmId), previousCard.image)),
      readFile(expandHome(imageInput)),
    ])
    return previous.equals(incoming)
  } catch {
    return false
  }
}

async function sameRevisionContent(store, filmId, prev, parsed, say) {
  if (!prev) return false
  const previousSay = typeof prev.say === 'string' ? prev.say : ''
  if (previousSay !== say) return false
  const previousCards = Array.isArray(prev.cards) ? prev.cards : []
  if (previousCards.length !== parsed.length) return false
  for (let i = 0; i < parsed.length; i++) {
    const previous = previousCards[i]
    const incoming = parsed[i]
    if (!previous || previous.key !== incoming.key || previous.line !== incoming.line) return false
    if (!(await sameImageContent(store, filmId, previous, incoming.imageInput))) return false
  }
  return true
}

export async function addStory(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    if (!Array.isArray(input.cards) || input.cards.length < 1 || input.cards.length > MAX_CARDS) {
      return { error: 'bad_cards', message: `cards 要给 1 到 ${MAX_CARDS} 张故事卡（每张 {key?, line, image?}）。` }
    }
    if (input.say !== undefined && input.say !== null && typeof input.say !== 'string') {
      return { error: 'bad_body', message: 'say 要是字符串或省略。' }
    }
    const say = typeof input.say === 'string' ? input.say : ''
    const doc = await readStoryDoc(store, filmId)
    const prev = doc.revisions.length ? doc.revisions[doc.revisions.length - 1] : null
    const prevByKey = new Map((prev && Array.isArray(prev.cards) ? prev.cards : []).map((card) => [card.key, card]))
    const rev = (Number(doc.latestRev) || 0) + 1
    const parsed = []
    for (let i = 0; i < input.cards.length; i++) {
      const raw = input.cards[i]
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡要是一个对象 {key?, line, image?}。` }
      }
      let key = raw.key
      if (key !== undefined && key !== null && key !== '') {
        if (typeof key !== 'string') return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡的 key 要是字符串。` }
        key = key.trim()
        if (!isId(key)) return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡的 key「${raw.key}」要匹配字母数字和 . _ -（不能有空格之类）。` }
      } else {
        key = null
      }
      if (typeof raw.line !== 'string' || !raw.line.trim()) {
        return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡缺 line（一句话说明这张是什么）。` }
      }
      const line = raw.line.trim()
      if (raw.image !== undefined && raw.image !== null && raw.image !== '' && typeof raw.image !== 'string') {
        return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡的 image 要是本机图片路径。` }
      }
      parsed.push({ key, line, imageInput: typeof raw.image === 'string' && raw.image ? raw.image : null })
    }
    const explicitKeys = new Set()
    for (let i = 0; i < parsed.length; i++) {
      const key = parsed[i].key
      if (!key) continue
      if (explicitKeys.has(key)) {
        return { error: 'bad_cards', message: `第 ${i + 1} 张故事卡的 key「${key}」和前面某张重复了：同一排里每张卡的 key 要唯一。` }
      }
      explicitKeys.add(key)
    }
    const taken = new Set(explicitKeys)
    for (const item of parsed) {
      if (!item.key) item.key = generateKey(taken)
      taken.add(item.key)
    }
    if (await sameRevisionContent(store, filmId, prev, parsed, say)) {
      return { story: publicRevision({ ...prev, film: filmId }), rev: prev.rev, keys: (prev.cards || []).map((card) => card.key) }
    }
    const copied = []
    const cards = []
    try {
      await mkdir(join(store.filmDir(filmId), 'story', String(rev)), { recursive: true })
      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i]
        let image = null
        if (item.imageInput) {
          const source = expandHome(item.imageInput)
          let info
          try { info = await stat(source) } catch { info = null }
          if (!info || !info.isFile()) {
            for (const path of copied) await unlink(path).catch(() => {})
            return { error: 'bad_media', message: `第 ${i + 1} 张故事卡（${item.key}）的草图读不到：${item.imageInput}。` }
          }
          let ext = extname(source).toLowerCase()
          if (!STORY_EXT.has(ext)) ext = '.jpg'
          const relative = `story/${rev}/${imageStem(item.key)}${ext}`
          const dest = join(store.filmDir(filmId), relative)
          await copyFile(source, `${dest}.tmp`)
          await rename(`${dest}.tmp`, dest)
          copied.push(dest)
          image = relative
        } else {
          const old = prevByKey.get(item.key)
          if (old && typeof old.image === 'string' && old.image && !old.image.includes('..')) {
            image = old.image
          }
        }
        cards.push({ key: item.key, line: item.line, ...(image ? { image } : {}) })
      }
    } catch (error) {
      for (const path of copied) await unlink(path).catch(() => {})
      return { error: 'bad_media', message: `草图拷不进面板存储：${String(error && error.message || error)}。` }
    }
    const revision = { rev, at: nowIso(), say, cards }
    doc.revisions.push(revision)
    doc.latestRev = rev
    doc.film = filmId
    if (doc.arrangement && (doc.arrangement.state === 'sent' || doc.arrangement.state === 'draft')) {
      doc.arrangement.state = 'done'
      doc.arrangement.doneAt = nowIso()
    }
    await writeStoryDoc(store, filmId, doc)
    await store.touchFilm(filmId)
    return { story: publicRevision({ ...revision, film: filmId }), rev, keys: cards.map((card) => card.key) }
  })
}

function newArrangementId() {
  return 'st' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

export async function arrangeStory(store, filmId, body) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const input = body || {}
    const doc = await readStoryDoc(store, filmId)
    if (doc.arrangement && doc.arrangement.state === 'sent') return { error: 'already_sent' }
    if (!doc.revisions.length) return { error: 'no_story' }
    const rawRev = input.rev
    if (!/^\d+$/.test(String(rawRev ?? ''))) return { error: 'no_story' }
    if (Number(rawRev) !== Number(doc.latestRev)) return { error: 'no_story' }
    const revision = doc.revisions.find((item) => Number(item.rev) === Number(rawRev))
    if (!revision) return { error: 'no_story' }
    const cardByKey = new Map((revision.cards || []).map((card) => [card.key, card]))
    const order = input.order
    if (!Array.isArray(order)) return { error: 'bad_order', message: 'order 要是卡片 key 的数组（排好的顺序；没出现的 = 删掉）。' }
    const seen = new Set()
    for (const key of order) {
      if (typeof key !== 'string' || !cardByKey.has(key)) {
        return { error: 'bad_order', message: `order 里的「${String(key)}」不是这一排故事卡的 key。` }
      }
      if (seen.has(key)) return { error: 'bad_order', message: `order 里的「${key}」重复了：一张卡只能出现一次。` }
      seen.add(key)
    }
    const rawGaps = input.gaps === undefined || input.gaps === null ? [] : input.gaps
    if (!Array.isArray(rawGaps)) return { error: 'bad_gaps', message: 'gaps 要是数组，例如 [{after: null}] 或 [{after: "k1"}]（没有就写 []）。' }
    const gaps = []
    for (const raw of rawGaps) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { error: 'bad_gaps', message: 'gaps 每一项要是 {after: key 或 null}。' }
      }
      const after = raw.after === undefined || raw.after === null ? null : raw.after
      if (after !== null && (typeof after !== 'string' || !cardByKey.has(after))) {
        return { error: 'bad_gaps', message: `gaps 里的 after「${String(raw.after)}」不是这一排故事卡的 key。` }
      }
      gaps.push({ after })
    }
    const arrangement = {
      id: newArrangementId(),
      rev: Number(rawRev),
      at: nowIso(),
      order: order.slice(),
      gaps,
      state: 'draft',
    }
    doc.arrangement = arrangement
    await writeStoryDoc(store, filmId, doc)
    await store.touchFilm(filmId)
    return { id: arrangement.id }
  })
}

export async function clearStory(store, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const doc = await readStoryDoc(store, filmId)
    if (doc.arrangement && doc.arrangement.state === 'sent') return { error: 'already_sent' }
    if (doc.arrangement) {
      doc.arrangement = null
      await writeStoryDoc(store, filmId, doc)
      await store.touchFilm(filmId)
    }
    return { cleared: true }
  })
}

/** Mark a sent arrangement done (called inside publish after a successful delivery). */
export async function finishStoryUnlocked(store, filmId) {
  const doc = await readStoryDoc(store, filmId)
  if (doc.arrangement && doc.arrangement.state === 'sent') {
    doc.arrangement.state = 'done'
    doc.arrangement.doneAt = nowIso()
    await writeStoryDoc(store, filmId, doc)
    return true
  }
  return false
}

/** Plain-language description of a sent arrangement for clapperboard_notes list. */
export function storyArrangementText(doc) {
  const arrangement = doc && doc.arrangement
  if (!arrangement || arrangement.state !== 'sent') return ''
  const revision = (doc.revisions || []).find((item) => Number(item.rev) === Number(arrangement.rev))
  if (!revision) return ''
  const cards = Array.isArray(revision.cards) ? revision.cards : []
  const byKey = new Map(cards.map((card) => [card.key, card]))
  const lineOf = (key) => (byKey.get(key) ? byKey.get(key).line : key)
  const order = Array.isArray(arrangement.order) ? arrangement.order : []
  const orderText = order.length
    ? order.map((key) => `「${lineOf(key)}」`).join(' → ')
    : '（全删了）'
  const kept = new Set(order)
  const deleted = cards.filter((card) => !kept.has(card.key)).map((card) => `「${card.line}」`)
  const gapTexts = (Array.isArray(arrangement.gaps) ? arrangement.gaps : []).map((gap) => {
    if (gap.after === null || gap.after === undefined) {
      if (order.length) return `在最前面（「${lineOf(order[0])}」之前）`
      return '在空的一排上加一拍'
    }
    const index = order.indexOf(gap.after)
    if (index >= 0 && index + 1 < order.length) {
      return `在「${lineOf(gap.after)}」和「${lineOf(order[index + 1])}」之间`
    }
    return `在「${lineOf(gap.after)}」后面`
  })
  const lines = [
    `故事卡改动 ${arrangement.id}（第 ${arrangement.rev} 排）：`,
    `  现在的顺序：${orderText}`,
    `  删了：${deleted.length ? deleted.join('、') : '没有'}`,
    `  加一拍：${gapTexts.length ? gapTexts.join('；') : '没有'}`,
  ]
  return lines.join('\n')
}
