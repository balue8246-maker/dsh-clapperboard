/**
 * The director's lamp inbox: everything the director proactively said across
 * every version of a film (ideas, open questions, changed items, open items),
 * newest version first, plus seen bookkeeping and the consecutive-ignore count.
 */
import { ackMatchesFor, readAcks } from './acks.js'
import { readDirectorState } from './director.js'
import { readLampState, writeLampState } from './lamp-state.js'
import { readStatus } from './status.js'
import { isId } from './store.js'

const enc = (value) => encodeURIComponent(String(value ?? ''))

function decideMediaUrl(filmId, versionLabel, qid, n) {
  return `/api/clapperboard.decide.media?film=${enc(filmId)}&label=${enc(versionLabel)}&id=${enc(qid)}&n=${n}`
}

function thumbUrl(filmId, versionLabel, shot) {
  return `/api/clapperboard.thumb?film=${enc(filmId)}&version=${enc(versionLabel)}&shot=${enc(shot)}`
}

function normalizeAtValue(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const shot = raw.shot !== undefined && raw.shot !== null ? String(raw.shot) : ''
  if (!shot) return null
  const out = { shot }
  if (Number.isInteger(raw.frame)) out.frame = raw.frame
  return out
}

function lastOwnerFollowup(note) {
  const thread = Array.isArray(note && note.thread) ? note.thread : []
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i] && thread[i].by === 'owner') return thread[i]
  }
  return null
}

import { optionIds } from './choice.js'

// Keep all options, even a text-only one. Never zip a filtered media list to another snapshot.
function questionMedia(filmId, versionLabel, question) {
  const ids = optionIds(versionLabel,question)
  const options = (question.options || []).map((option,n) => {
    const item = {optionId:ids[n],label:option.label ?? option,shot:option.shot,version:option.version}
    if (option.hasVideo || option.hasImage || option.video || option.image) {
      item.src = decideMediaUrl(filmId, versionLabel, question.id, n) + (question.round ? `&round=${question.round}` : '')
      item.kind = option.hasVideo || option.video ? 'video' : 'image'
    } else if (option.shot) {
      item.src = thumbUrl(filmId, option.version || versionLabel, option.shot)
      item.kind = 'image'
    }
    return item
  })
  const media = options.filter(o=>o.src)
  return { options, images:media.map(o=>o.src), kinds:media.map(o=>o.kind) }
}

// What a service answered when it turned the director away (an account, a key, a quota, a status code) is for the
// director to read. The owner gets one plain sentence, and the board puts the way to the models panel beside it.
// Two signs are needed, so a sentence about the film never matches: it quotes a machine, and what failed is the access.
// 「出视频的模型不支持竖屏」, 「海报上「权限」两个字没改」 and 「片尾的网址和账号没放下」 stay as they are.
const QUOTES_MACHINE = /(?<![的行个条])报错\s*[：:「“"]|返回\s*[「“"]?\d{3}|密钥\s*(?:无效|过期|失效|不对|错误|没)|\bapi\b|\bhttp\s*\d{3}|\berror\b|exception|status code|chatgpt|openai|\b(?!shot-|scene-|cut-)[a-z]{2,}-\d[\w.-]*/i
const NO_ACCESS = new RegExp([
  '(?:不支持|没开通|未开通|无权)[^，。]{0,16}账号|账号[^，。]{0,8}(?:不支持|没开通|未开通|无权|受限|欠费|过期|失效|被)',
  '(?:没有?|无|缺|超出?)[^，。]{0,6}(?:权限|额度|余额)|(?:权限|额度|余额)[^，。]{0,6}(?:不足|不够|用完|耗尽|超|没)',
  '密钥|欠费|限流|(?:请求|接口|调用|连接|响应|通道|服务)[^，。]{0,6}超时',
  '(?:http|状态码?|返回|报错|code|status|error)\\D{0,8}[45]\\d\\d\\b',
  'unauthor|forbidden|denied|invalid|not supported|unsupported|quota|rate.?limit|insufficient|exceeded|timed? ?out|unavailable|econn',
].join('|'), 'i')
const MAKES = [
  ['出图', /出图|生图|画图/], ['配音', /配音|口播|语音|\btts\b|speech/i], ['配乐', /配乐|音乐|music/i],
  ['出视频', /视频|video/i], ['出图', /图片|画面|关键帧|image/i],
]

/** The plain sentence for a raw service error in the director's words, or '' when there is none. */
export function serviceTrouble(text) {
  const said = typeof text === 'string' ? text : ''
  if (!QUOTES_MACHINE.test(said) || !NO_ACCESS.test(said)) return ''
  const what = MAKES.find(([, pattern]) => pattern.test(said))
  return `${what ? what[0] : '导演用的一个模型'}现在用不了，这一处还没改成。`
}

function answerForOwner(answer) {
  const say = answer && answer.verdict !== 'fixed' ? serviceTrouble(answer.text) : ''
  return say ? { ...answer, text: say } : answer
}

/** A note as the page shows it: the director's replies without raw service errors. What is stored stays as he wrote it. */
export function noteForOwner(note) {
  if (!note || !note.answer) return note
  return {
    ...note,
    answer: answerForOwner(note.answer),
    ...(Array.isArray(note.thread) ? { thread: note.thread.map((entry) => {
      if (!entry || entry.by !== 'director' || !entry.answer) return entry
      const answer = answerForOwner(entry.answer)
      return answer === entry.answer ? entry : { ...entry, text: answer.text, answer }
    }) } : {}),
  }
}

function ideaUsed(answer) {
  const value = typeof answer === 'string' ? answer.trim() : answer
  if (value === '0' || value === 0 || value === '不用' || value === '现在这样') return false
  return true
}

/** One `open` line by what it says and which shots it is about (a string item is a sentence about no shot). */
function openKey(item) {
  const say = typeof item === 'string' ? item : (item && typeof item.say === 'string' ? item.say : '')
  const shots = item && Array.isArray(item.shots) ? item.shots.map(String) : []
  return JSON.stringify([say.trim(), shots])
}

export function inboxItemKey(version, id) {
  return `${version}:${id}`
}

export function replyItemKey(version, noteId, at) {
  return `${version}:note:${noteId}@${at == null ? '' : String(at)}`
}

/** Old `suggest` (label) wins; new questions fall back to the `assume` option index. */
export function decideSuggest(question) {
  if (!question || typeof question !== 'object') return undefined
  if (question.suggest !== undefined && question.suggest !== null) return question.suggest
  if (question.assume !== undefined && question.assume !== null) return question.assume
  return undefined
}

/**
 * Build inbox items for one film. `versions` may be raw or decorated; `notes`
 * and `acks` are read from storage by the caller (or loaded here).
 */
export async function computeInbox(store, film, versions, notes, options = {}) {
  const filmId = film.id
  const list = Array.isArray(versions) ? versions : []
  const noteList = Array.isArray(notes) ? notes : []
  const lampState = await readLampState(store, filmId)
  const seenSet = new Set(lampState.seen)
  const acks = await readAcks(store, filmId)

  let directorContinued
  if (typeof options.directorContinued === 'boolean') {
    directorContinued = options.directorContinued
  } else {
    let director = options.director || null
    if (!director && options.controller && film.session && film.session.id) {
      director = await readDirectorState(options.controller, film.session.id)
    }
    const status = options.status !== undefined ? options.status : await readStatus(store, filmId)
    directorContinued = Boolean((director && director.running === true) || status)
  }

  const answers = new Map()
  for (const note of noteList) {
    if (!note || note.kind !== 'decision' || !note.decision) continue
    if (typeof note.decision.version !== 'string' || typeof note.decision.id !== 'string') continue
    answers.set(`${note.decision.version}:${note.decision.id}`, {
      answer: note.decision.answer,
      at: note.decisionAt || note.created || null,
    })
  }

  const collected = []
  for (let vi = 0; vi < list.length; vi++) {
    const version = list[vi]
    if (!version || typeof version !== 'object' || !version.label) continue
    const hasNewer = vi < list.length - 1
    const versionAt = version.at || null
    const ackMatches = ackMatchesFor(version, acks)
    const decideList = Array.isArray(version.decide) ? version.decide : []
    for (const question of decideList) {
      if (!question || typeof question !== 'object') continue
      const kind = question.kind === 'idea' ? 'idea' : 'ask'
      const id = String(question.id ?? '')
      const key = inboxItemKey(version.label, id)
      const storedAnswer = kind === 'idea' && question.answer !== undefined && question.answer !== null
        ? { answer: question.answer, at: question.answeredAt || null }
        : null
      const answered = storedAnswer || answers.get(key) || null
      const blocking = kind === 'idea' ? false : (typeof question.blocking === 'boolean' ? question.blocking : true)
      const withdrawn = question.withdrawn === true
      const suggest = decideSuggest(question)
      let state
      if (withdrawn) state = 'withdrawn'
      else if (answered) state = (kind === 'idea' ? (ideaUsed(answered.answer) ? 'used' : 'unused') : 'used')
      // An idea is never done for him: unanswered, it stays open on whatever cut it came with, so he can still take it.
      else if (kind !== 'idea' && (hasNewer || (!blocking && directorContinued))) state = 'assumed'
      else state = 'new'
      // Only a question still open on the newest cut can demand a nod; once a newer cut exists the director has moved on.
      const mustNod = kind === 'ask' && blocking && state === 'new'
      collected.push({
        id,
        key,
        version: version.label,
        versionAt,
        kind,
        say: String(question.q ?? ''),
        q: question.q, assume:question.assume,
        ...(question.pastRounds && {pastRounds:question.pastRounds.map(r => ({
          round:r.round, q:r.q, kind:r.kind ?? question.kind ?? 'ask', at:r.at,
          options:questionMedia(filmId,version.label,{...r,id:question.id}).options,
        }))}),
        ...(question.round && {round:question.round}),
        at: normalizeAtValue(question.at),
        ...(suggest !== undefined ? { suggest } : {}),
        ...questionMedia(filmId, version.label, question),
        state,
        mustNod,
        seen: seenSet.has(key),
        answeredAt: answered ? answered.at : null,
        _time: question.created || versionAt || '',
        _order: collected.length,
      })
    }
    // Something he was only told is told once: the same `open` sentence about the same shots, carried over from
    // the cut just before, stays on the cut that first said it and is not listed again under every newer cut.
    const toldBefore = new Set((vi > 0 && list[vi - 1] && Array.isArray(list[vi - 1].open) ? list[vi - 1].open : [])
      .map((item) => openKey(item)))
    for (const kind of ['changed', 'open']) {
      const matches = ackMatches[kind] || []
      for (let index = 0; index < matches.length; index++) {
        const { item, ack, at: ackAt } = matches[index]
        if (kind === 'open' && item.say && toldBefore.has(openKey(item))) continue
        const id = `${kind}:${version.label}:${index}`
        const key = inboxItemKey(version.label, id)
        const state = ack === 'ok' ? 'used' : ack === 'noted' ? 'unused' : 'new'
        const shots = Array.isArray(item.shots) ? item.shots.map(String) : []
        const trouble = kind === 'open' ? serviceTrouble(item.say) : ''
        collected.push({
          id,
          key,
          version: version.label,
          versionAt,
          kind,
          say: trouble || item.say || '',
          ...(trouble ? { trouble: true } : {}),
          at: shots.length ? { shot: shots[0] } : null,
          images: shots.map((shot) => thumbUrl(filmId, version.label, shot)),
          kinds: shots.map(() => 'image'),
          state,
          mustNod: false,
          seen: seenSet.has(key),
          answeredAt: ackAt,
          _time: versionAt || '',
          _order: collected.length,
          _shots: shots,
        })
      }
    }
  }

  // "You said this, I changed it": every note the director answered. One matter is one item: the delivery's own
  // `changed` line about the same shot in the same version is that very change told twice (the director words the two
  // lines differently), so the reply takes it in. What it said differently stays readable under `also`.
  const labels = new Set(list.filter((version) => version && version.label).map((version) => version.label))
  const latestLabel = list.length && list[list.length - 1] ? list[list.length - 1].label : ''
  for (const note of noteList) {
    if (!note || !note.answer || typeof note.answer !== 'object') continue
    const answer = note.answer
    const versionLabel = labels.has(answer.version) ? answer.version : latestLabel
    if (!versionLabel) continue
    const follow = lastOwnerFollowup(note)
    const shots = Array.isArray(answer.shots) ? answer.shots.map(String) : []
    const noteShot = note.shot && note.shot.id ? String(note.shot.id) : ''
    const followShot = follow && follow.shot && follow.shot.id !== undefined && follow.shot.id !== null && follow.shot.id !== ''
      ? String(follow.shot.id)
      : ''
    const targetShot = followShot || noteShot
    const targetVersion = follow && follow.version ? follow.version : (note.version ?? null)
    const targetFrame = follow && Number.isInteger(follow.frame)
      ? follow.frame
      : (Number.isInteger(note.frame) ? note.frame : null)
    const shot = shots[0] || targetShot
    const trouble = answer.verdict !== 'fixed' ? serviceTrouble(answer.text) : ''
    const also = []
    if (shot && answer.verdict !== 'not_fixed') {
      const replyText = String(answer.text ?? '').trim()
      const about = new Set(shots.length ? shots : [shot])
      for (let i = collected.length - 1; i >= 0; i--) {
        const item = collected[i]
        // One he already answered stays where it is, as his answer.
        if (item.kind !== 'changed' || item.version !== versionLabel || item.state !== 'new') continue
        // Every shot the line names has to be in this reply: a line about more shots says something more.
        if (!item._shots.length || !item._shots.every((id) => about.has(id))) continue
        const said = String(item.say ?? '').trim()
        if (said && said !== replyText) also.unshift(said)
        collected.splice(i, 1)
      }
    }
    const id = `note:${note.id}`
    const key = replyItemKey(versionLabel, note.id, answer.at)
    const noteVersion = note.version ?? null
    const version = list.find((item) => item && item.label === versionLabel)
    const images = []
    if (note.image) images.push(`/api/clapperboard.image?film=${enc(filmId)}&note=${enc(note.id)}`)
    if (shot) images.push(thumbUrl(filmId, versionLabel, shot))
    collected.push({
      id,
      key,
      version: versionLabel,
      versionAt: (version && version.at) || null,
      kind: 'reply',
      say: trouble || String(answer.text ?? ''),
      // A service turned the director away: nothing about the film to answer, so it never waits on him (awaitsReply).
      ...(trouble ? { trouble: true } : {}),
      ...(also.length ? { also } : {}),
      // The receipt, as the director gave it (fixed / not_fixed / …): the page says 导演没改成 from this, never from `say`.
      ...(typeof answer.verdict === 'string' && answer.verdict ? { verdict: answer.verdict } : {}),
      at: shot ? { shot, ...(targetVersion === versionLabel && shot === targetShot && Number.isInteger(targetFrame) ? { frame: targetFrame } : {}) } : null,
      images,
      kinds: images.map(() => 'image'),
      state: note.state === 'review' ? 'new' : note.state === 'passed' ? 'used' : 'unused',
      mustNod: false,
      seen: seenSet.has(key),
      answeredAt: note.state === 'passed' ? (note.passedAt || null) : null,
      noteId: note.id,
      rev: note.rev || 0,
      replyAt: answer.at ?? null,
      noteVersion,
      comment: String(note.comment ?? ''),
      _time: answer.at || (version && version.at) || '',
      _order: collected.length,
    })
  }

  const versionOrder = new Map()
  list.forEach((version, index) => { if (version && version.label) versionOrder.set(version.label, index) })
  collected.sort((a, b) => {
    const va = versionOrder.has(a.version) ? versionOrder.get(a.version) : -1
    const vb = versionOrder.has(b.version) ? versionOrder.get(b.version) : -1
    if (va !== vb) return vb - va
    const ta = String(a._time || '')
    const tb = String(b._time || '')
    if (ta !== tb) return tb.localeCompare(ta)
    return a._order - b._order
  })
  // A newer cut is there: a change he never answered on an older one no longer waits on him. It keeps its state and its
  // moves in the past pile. What was not done, an idea and a question stay open whichever cut they came with.
  const items = collected.map(({ _time, _order, _shots, ...rest }) => (
    rest.state === 'new' && rest.version !== latestLabel
      && (rest.kind === 'changed' || (rest.kind === 'reply' && rest.verdict !== 'not_fixed'))
      ? { ...rest, passedBy: latestLabel } : rest))
  return {
    items,
    quiet: film.lampQuiet === true || lampState.ignored >= 2,
    lampQuiet: film.lampQuiet === true,
    ignored: lampState.ignored,
  }
}

/**
 * The one rule for the lamp number (UX-PLAN-1220): it counts what still waits on his answer —
 * an idea (要 / 不要), a change or a reply (行 / 不行), a question (pick one) — and nothing else.
 * Something he was only told (`open`), a choice made for him (`assumed`), anything handled or
 * withdrawn never counts, nor does a change on a cut that a newer one has replaced (`passedBy`),
 * nor a service that turned the director away (`trouble`: the models panel solves it, not an answer).
 * Looking at an item does not change the number; answering it does.
 * The page counts with the same rule (client/src/19-said.js awaitsReply; test/said.test.js).
 */
export function awaitsReply(item) {
  return Boolean(item) && item.state === 'new' && item.kind !== 'open' && !item.passedBy && !item.trouble
}

/** A note that went out once: not a draft, or the director has answered it (the page: 20-lamp.js noteWentOut). */
function noteWentOut(note) {
  return Boolean(note) && (note.state !== 'draft' || Boolean(note.answer)
    || (Array.isArray(note.thread) && note.thread.some((entry) => entry && entry.answer)))
}

/**
 * An answer he gave (要 / a pick) that is still a draft note, while its chip is in no composer: it cannot go out, and
 * nothing on the page can add it back. The page shows such an item as not answered (20-lamp.js strandedAnswer), so
 * the number counts it as waiting again — the number is what he sees. `sources`: the chips in the film's saved
 * composer (store.readComposer). The item itself keeps its state; only the count follows.
 */
export function strandedAnswer(item, notes, sources) {
  if (!item || item.state !== 'used' || (item.kind !== 'idea' && item.kind !== 'ask')) return false
  const note = (Array.isArray(notes) ? notes : []).find((entry) => entry && entry.decision
    && entry.decision.id === item.id && entry.decision.version === item.version)
  if (!note || noteWentOut(note)) return false
  return !(sources && sources.has('clapperboard-note:' + note.id))
}

/** The chips in the film's saved composer (what he has not sent yet), by source. */
async function composerSources(store, filmId) {
  if (typeof store.readComposer !== 'function') return new Set()
  const draft = await store.readComposer(filmId)
  return new Set((draft && Array.isArray(draft.chips) ? draft.chips : []).map((entry) => entry && entry.source).filter(Boolean))
}

/** The one count behind the lamp and the cover: what waits on his answer, a stranded answer included. */
export async function waitingCount(store, filmId, items, notes) {
  const sources = await composerSources(store, filmId)
  return (Array.isArray(items) ? items : []).filter((item) => awaitsReply(item) || strandedAnswer(item, notes, sources)).length
}

/** Inbox counts for FilmRow: how many items wait on his answer, and how many of them block the director. */
export async function inboxCounts(store, film, versions, notes, options = {}) {
  const inbox = await computeInbox(store, film, versions, notes, options)
  let mustNod = 0
  for (const item of inbox.items) {
    if (item.mustNod) mustNod++
  }
  return { lamp: await waitingCount(store, film.id, inbox.items, notes), mustNod }
}

export async function readInbox(store, controller, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  const film = await store.getFilm(filmId)
  if (!film) return { error: 'no_film' }
  const versions = await store.readVersions(filmId)
  const notes = await store.readNotes(filmId)
  const inbox = await computeInbox(store, film, versions, notes, { controller })
  return {
    film: filmId,
    items: inbox.items,
    waiting: await waitingCount(store, filmId, inbox.items, notes),
    quiet: inbox.quiet,
    lampQuiet: inbox.lampQuiet,
    ignored: inbox.ignored,
  }
}

export async function markInboxSeen(store, filmId, input) {
  if (!isId(filmId)) return { error: 'no_film' }
  let rawKeys = []
  let rawIds = []
  if (Array.isArray(input)) {
    rawIds = input
  } else if (input && typeof input === 'object') {
    if (input.keys !== undefined) {
      if (!Array.isArray(input.keys)) return { error: 'bad_body' }
      rawKeys = input.keys
    }
    if (input.ids !== undefined) {
      if (!Array.isArray(input.ids)) return { error: 'bad_body' }
      rawIds = input.ids
    }
    if (input.keys === undefined && input.ids === undefined) return { error: 'bad_body' }
  } else {
    return { error: 'bad_body' }
  }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const versions = await store.readVersions(filmId)
    const notes = await store.readNotes(filmId)
    const inbox = await computeInbox(store, film, versions, notes, { directorContinued: false })
    const wantedKeys = new Set(rawKeys.map((key) => String(key)))
    const wantedIds = new Set(rawIds.map((id) => String(id)))
    const versionOrder = new Map()
    versions.forEach((version, index) => {
      if (version && version.label) versionOrder.set(version.label, index)
    })
    const idTargets = new Map()
    for (const item of inbox.items) {
      if (!wantedIds.has(item.id)) continue
      const rank = versionOrder.has(item.version) ? versionOrder.get(item.version) : -1
      const previous = idTargets.get(item.id)
      if (!previous || rank > previous.rank) idTargets.set(item.id, { item, rank })
    }
    const lampState = await readLampState(store, filmId)
    const seenSet = new Set(lampState.seen)
    let marked = 0
    for (const item of inbox.items) {
      const byKey = wantedKeys.has(item.key)
      const byId = idTargets.has(item.id) && idTargets.get(item.id).item === item
      if (!byKey && !byId) continue
      if (!seenSet.has(item.key)) marked++
      seenSet.add(item.key)
    }
    await writeLampState(store, filmId, { seen: [...seenSet], ignored: lampState.ignored })
    const lamp = await waitingCount(store, filmId, inbox.items, notes)
    const ids = [...new Set([...wantedIds, ...wantedKeys])]
    return { film: filmId, seen: marked, ids, lamp }
  })
}

export async function markInboxIgnored(store, filmId) {
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    const lampState = await readLampState(store, filmId)
    const ignored = lampState.ignored + 1
    await writeLampState(store, filmId, { seen: lampState.seen, ignored })
    return { film: filmId, ignored, quiet: film.lampQuiet === true || ignored >= 2 }
  })
}
