/**
 * clapperboard_publish: validate a delivery file, copy the share cut into media,
 * write the normalized shot table and version, and write director answers back
 * onto notes (all reject rules live here).
 */
import { copyFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { deliveryCutRef, readCut, writeCut } from './cut.js'
import { currentStudy } from './study.js'
import { captureFrameJpeg, videoFrameCount } from './media.js'
import { IDEA_LIMIT_MESSAGE, IDEA_NOW_LABEL, IDEA_PROPOSED_LABEL, validateAt } from './ideas.js'
import { clearStatusFile } from './status.js'
import { snapshotSeries } from './series.js'
import { finishStoryUnlocked } from './story.js'
import { planReconcileUnlocked } from './thread.js'
import { planClay } from './clay.js'
import { saveLayers } from './layers.js'
import {
  appendAnswer,
  diffShots,
  expandHome,
  fileSource,
  isId,
  isUncutCopy,
  nowIso,
  storageKey,
  validateAnswer,
} from './store.js'

const fail = (error, message) => ({ error, message })

async function readDeliveryFile(path) {
  try {
    const text = await readFile(path, 'utf8')
    return { value: JSON.parse(text) }
  } catch {
    return { error: fail('bad_delivery', `交片文件读不到或不是合法 JSON：${path || '(空)'}，检查路径和内容（出片脚本 deliver.py 产出的交片文件）再交。`) }
  }
}

function normalizeTexts(raw, shotId, shotFrames) {
  if (raw === undefined || raw === null) return { texts: [] }
  if (!Array.isArray(raw)) {
    return { error: `镜头 ${shotId} 的 texts 要是数组（每项 {text, box:[x,y,w,h], in?, out?}），改好交片文件再交。` }
  }
  if (raw.length > 12) {
    return { error: `镜头 ${shotId} 的 texts 有 ${raw.length} 项，一镜最多 12 项（第 13 项起删掉），改好交片文件再交。` }
  }
  const texts = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const tag = `镜头 ${shotId} 的 texts 第 ${i + 1} 项`
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `${tag} 要是对象 {text, box:[x,y,w,h], in?, out?}，改好交片文件再交。` }
    }
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text || text.length > 200) {
      return { error: `${tag} 的 text 要是 1 到 200 字的字符串（画面上那行字的原文），改好交片文件再交。` }
    }
    const box = item.box
    if (!Array.isArray(box) || box.length !== 4) {
      return { error: `${tag} 的 box 要是 [x, y, w, h] 四个数（左上角和宽高占画面的比例，0 到 1），改好交片文件再交。` }
    }
    if (!box.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)) {
      return { error: `${tag} 的 box 四个数都要在 0 到 1 之间（左上角和宽高占画面的比例），改好交片文件再交。` }
    }
    const inFrame = item.in === undefined || item.in === null ? 0 : item.in
    const outFrame = item.out === undefined || item.out === null ? shotFrames : item.out
    if (!Number.isInteger(inFrame) || !Number.isInteger(outFrame) || inFrame < 0 || inFrame >= outFrame || outFrame > shotFrames) {
      return {
        error: `${tag} 的 in/out 越出这一镜（镜内帧，要求 0 ≤ in < out ≤ ${shotFrames}，不写就是整镜 0 到 ${shotFrames}），改好交片文件再交。`,
      }
    }
    texts.push({ id: `t${i + 1}`, text, box: box.slice(), in: inFrame, out: outFrame })
  }
  return { texts }
}

function textLineKey(item) {
  return JSON.stringify([
    typeof item.text === 'string' ? item.text : '',
    Array.isArray(item.box) ? item.box.slice(0, 4) : [],
  ])
}

/**
 * Keep line ids stable when the same version is delivered again: a line keeps its id only when its original
 * text + box match an old line. Every other line gets a fresh id; an unmatched old id is never handed to a
 * different line (a page still showing the old table would edit that line while meaning the old one).
 * Old edits on dropped lines stay pending.
 * Fresh ids count up from `highWater`, the largest number this shot ever handed out (kept on the shot as
 * `textIdMax`, never lowered, also when lines are dropped or cleared); a table stored before that field
 * existed starts from its largest line number. Returns the lines and the new high-water mark.
 */
function reconcileTextLineIds(delivered, previous, protectedIds, highWater = 0) {
  const old = Array.isArray(previous) ? previous : []
  const protectedSet = protectedIds instanceof Set ? protectedIds : new Set(protectedIds || [])
  const result = new Array(delivered.length)
  const usedOld = new Set()
  const assigned = new Set()
  for (let i = 0; i < delivered.length; i++) {
    const key = textLineKey(delivered[i])
    for (let j = 0; j < old.length; j++) {
      if (usedOld.has(j)) continue
      const prev = old[j]
      if (!prev || prev.id === undefined || prev.id === null) continue
      if (textLineKey(prev) !== key) continue
      const id = String(prev.id)
      if (!id || assigned.has(id)) continue
      usedOld.add(j)
      assigned.add(id)
      result[i] = { ...delivered[i], id }
      break
    }
  }
  const oldIds = new Set()
  const numberOf = (id) => {
    const match = /^t(\d+)$/.exec(String(id))
    return match ? Number(match[1]) : 0
  }
  let maxNumber = Number.isSafeInteger(highWater) && highWater > 0 ? highWater : 0
  for (const id of protectedSet) maxNumber = Math.max(maxNumber, numberOf(id))
  for (let j = 0; j < old.length; j++) {
    const prev = old[j]
    if (!prev || prev.id === undefined || prev.id === null) continue
    const id = String(prev.id)
    oldIds.add(id)
    maxNumber = Math.max(maxNumber, numberOf(id))
  }
  let nextNumber = maxNumber + 1
  for (let i = 0; i < delivered.length; i++) {
    if (result[i]) continue
    let id = ''
    do { id = `t${nextNumber++}` } while (assigned.has(id) || protectedSet.has(id) || oldIds.has(id))
    assigned.add(id)
    result[i] = { ...delivered[i], id }
  }
  let textIdMax = maxNumber
  for (const item of result) textIdMax = Math.max(textIdMax, numberOf(item.id))
  return { texts: result, textIdMax }
}

// Only exact splice.py rows from the sent order. New framing and resampling need new boxes.
async function carrySpliceTexts(store, filmId, cut, timeline, shotsDoc) {
  const sources = new Map()
  for (const [i, clip] of (Array.isArray(cut.clips) ? cut.clips : []).entries()) {
    const row = timeline?.shots?.[i]
    if (!clip || clip.shelf || !row || row.id !== clip.shot || row.from !== clip.version
      || ![clip.in, clip.out, clip.hold].every(Number.isInteger) || clip.hold < 0 || clip.in < 0 || clip.in >= clip.out
      || row.speed !== 1 || row.hold !== clip.hold || row.end - row.start !== clip.out - clip.in + clip.hold) continue
    try {
      if (!sources.has(clip.version)) sources.set(clip.version, await store.readShots(filmId, clip.version))
      const doc = sources.get(clip.version)
      const src = doc.shots.find(s => s.id === clip.shot)
      if (!src?.texts?.length || row.in !== src.start + clip.in || row.out !== src.start + clip.out || row.out > src.end
        || doc.fps !== timeline.fps || !doc.size || doc.size.some((n, j) => n !== timeline.size?.[j])) continue
      const original = normalizeTexts(src.texts, row.id, src.end - src.start)
      if (original.error) continue
      const moved = original.texts.filter(t => t.in < clip.out && t.out > clip.in).map(t => ({
        ...t, in: Math.max(0, t.in - clip.in),
        out: Math.min(t.out, clip.out) - clip.in + (t.out >= clip.out ? clip.hold : 0),
      }))
      const result = normalizeTexts(moved, row.id, row.end - row.start)
      if (!result.error) shotsDoc.shots[i].texts = result.texts
    } catch { /* Missing legacy shot data must not prevent delivery. */ }
  }
}

function normalizeTimeline(timelineRaw, cutNotes, cutTexts = {}) {
  const tl = timelineRaw && typeof timelineRaw === 'object' ? timelineRaw : {}
  const shots = []
  for (const shot of (Array.isArray(tl.shots) ? tl.shots : [])) {
    const id = String(shot.id)
    const shotFrames = Number(shot.end) - Number(shot.start)
    const normalizedTexts = normalizeTexts(cutTexts[id], id, Number.isFinite(shotFrames) ? shotFrames : 0)
    if (normalizedTexts.error) return { error: normalizedTexts.error }
    shots.push({
      id,
      start: shot.start,
      end: shot.end,
      kind: shot.kind || '',
      motion: shot.motion || '',
      note: cutNotes[id] || shot.note || '',
      caption: typeof shot.caption === 'string' ? shot.caption.trim() : '',
      texts: normalizedTexts.texts,
    })
  }
  const fps = Number(tl.fps) > 0 ? Number(tl.fps) : 24
  const frames = Number(tl.frames) || (shots.length ? shots[shots.length - 1].end : 0)
  const size = Array.isArray(tl.size) ? tl.size : [1920, 1080]
  return { fps, frames, size, shots }
}

// Which kind of film this is, the black it meant to have at its ends, and which shots are interface: check.py picks its
// numbers by these. They are written in the cut sheet, or in the timeline a board recut was spliced into (it has no cut
// sheet), and the stored shot table keeps them as written, whatever the kind, because the next recut starts from it.
function filmKind(cut, timeline) {
  const first = (key, ok) => [cut?.[key], timeline?.[key]].find(ok)
  const kind = first('kind', (value) => typeof value === 'string' && /^[\w-]{1,40}$/.test(value))
  const black = first('black', (value) => value && typeof value === 'object')
  const rows = new Map([timeline, cut].flatMap((doc) => (Array.isArray(doc?.shots) ? doc.shots : []))
    .filter((shot) => shot?.id).map((shot) => [String(shot.id), shot.ui === true]))
  return {
    film: { ...(kind && { kind }), ...(black && { black }) },
    shot: (row) => (kind && rows.has(String(row.id)) ? withUi(row, rows.get(String(row.id))) : row),
  }
}

function withUi({ ui, ...row }, on) {
  return on ? { ...row, ui: true } : row
}

function normalizeItemList(raw, field) {
  if (raw === undefined || raw === null) return { items: [] }
  if (!Array.isArray(raw)) return { error: `${field} 要是数组，改好交片文件再交。` }
  const items = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (typeof item === 'string') {
      items.push({ shots: [], say: item })
      continue
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      if (item.shots !== undefined && item.shots !== null && !Array.isArray(item.shots)) {
        return { error: `${field} 第 ${i + 1} 项的 shots 要是镜头号数组，改好交片文件再交。` }
      }
      if (item.say !== undefined && item.say !== null && typeof item.say !== 'string') {
        return { error: `${field} 第 ${i + 1} 项的 say 要是字符串，改好交片文件再交。` }
      }
      items.push({
        shots: Array.isArray(item.shots) ? item.shots.map(String) : [],
        say: typeof item.say === 'string' ? item.say : '',
      })
      continue
    }
    return { error: `${field} 第 ${i + 1} 项要是字符串或 {shots, say}，改好交片文件再交。` }
  }
  return { items }
}

function questionTag(id, q) {
  const text = typeof q === 'string' ? q.trim() : ''
  return text ? `问题 ${id}「${text}」` : `问题 ${id}`
}

function normalizeDecide(raw, currentLabel) {
  if (raw === undefined || raw === null) return { decide: [] }
  if (!Array.isArray(raw)) return { error: 'decide 要是数组，改好交片文件再交。' }
  const rawIdeas = raw.filter((item) => item && typeof item === 'object' && item.kind === 'idea')
  if (rawIdeas.length > 3) return { error: IDEA_LIMIT_MESSAGE }
  if (raw.length > 3) return { error: `decide 超过 3 个（这份有 ${raw.length} 个），一版最多 3 个问题，删到 3 个以内再交。` }
  const decide = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object') return { error: `decide 第 ${i + 1} 个不是对象，改好交片文件再交。` }
    const autoId = item.id === undefined || item.id === null
    const id = String(autoId ? `d${i + 1}` : item.id)
    const rawKind = item.kind
    let kind = 'ask'
    if (rawKind !== undefined && rawKind !== null && rawKind !== '') {
      if (rawKind !== 'ask' && rawKind !== 'idea') {
        return { error: `decide 第 ${i + 1} 个的 kind 只能是 "ask" 或 "idea"，改好交片文件再交。` }
      }
      kind = rawKind
    }
    const q = String((kind === 'idea' ? (item.q ?? item.say ?? '') : (item.q ?? '')))
    const tag = questionTag(id, q)
    if (item.options !== undefined && item.options !== null && !Array.isArray(item.options)) {
      return { error: `${tag} 的 options 要是数组，改好交片文件再交。` }
    }
    let rawOptions = Array.isArray(item.options) ? item.options : []
    if (kind === 'idea' && rawOptions.length === 0 && typeof item.proposed === 'string' && item.proposed) {
      const proposedExt = extname(item.proposed).toLowerCase()
      const proposedOption = VIDEO_EXT.has(proposedExt)
        ? { label: IDEA_PROPOSED_LABEL, video: item.proposed }
        : { label: IDEA_PROPOSED_LABEL, image: item.proposed }
      rawOptions = [
        { label: IDEA_NOW_LABEL, ...(typeof item.now === 'string' && item.now ? { image: item.now } : {}) },
        proposedOption,
      ]
    }
    if (kind === 'idea' && rawOptions.length !== 2) {
      return { error: `${tag} 是主意，固定两个选项（0 现在这样、1 导演想这样），这份有 ${rawOptions.length} 个，改成 2 个再交。` }
    }
    const options = []
    for (let n = 0; n < rawOptions.length; n++) {
      const opt = rawOptions[n]
      if (typeof opt === 'string' && kind !== 'idea') {
        options.push({ label: opt })
        continue
      }
      if (kind === 'idea' && (typeof opt === 'string' || !opt || typeof opt !== 'object' || Array.isArray(opt))) {
        options.push({})
        continue
      }
      if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
        return { error: `${tag} 第 ${n + 1} 个选项要是字符串或 {label, shot?, version?, image?, video?}，改好交片文件再交。` }
      }
      if (kind !== 'idea' && (typeof opt.label !== 'string' || !opt.label.trim())) {
        return { error: `${tag} 第 ${n + 1} 个选项没写 label，改成 {label, ...} 再交。` }
      }
      const option = { label: typeof opt.label === 'string' ? opt.label : '' }
      if (opt.shot !== undefined && opt.shot !== null && opt.shot !== '') {
        if (typeof opt.shot !== 'string') return { error: `${tag} 第 ${n + 1} 个选项的 shot 要是镜头号字符串，改好再交。` }
        option.shot = opt.shot
      }
      if (opt.version !== undefined && opt.version !== null && opt.version !== '') {
        if (typeof opt.version !== 'string') return { error: `${tag} 第 ${n + 1} 个选项的 version 要是版本号字符串，改好再交。` }
        option.version = opt.version
      }
      if (option.shot && !option.version) option.version = currentLabel
      if (opt.image !== undefined && opt.image !== null && opt.image !== '') {
        if (typeof opt.image !== 'string') return { error: `${tag} 第 ${n + 1} 个选项的 image 要是本机路径字符串，改好再交。` }
        option._imageSource = opt.image
      }
      if (opt.video !== undefined && opt.video !== null && opt.video !== '') {
        if (typeof opt.video !== 'string') return { error: `${tag} 第 ${n + 1} 个选项的 video 要是本机路径字符串，改好再交。` }
        option._videoSource = opt.video
      }
      options.push(option)
    }
    const entry = {
      id,
      q,
      options,
      _autoId: autoId,
      ...(typeof item.suggest === 'string' ? { suggest: item.suggest } : {}),
      _assume: item.assume,
      _hasAssume: Object.prototype.hasOwnProperty.call(item, 'assume'),
      _blocking: item.blocking,
      _hasBlocking: Object.prototype.hasOwnProperty.call(item, 'blocking'),
      _kind: kind,
      _hasAt: Object.prototype.hasOwnProperty.call(item, 'at'),
      _at: item.at,
      _shot: item.shot,
      _frame: item.frame,
    }
    decide.push(entry)
  }
  return { decide }
}

const PREVIEW_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv'])

function readShotsFor(store, filmId, label, currentLabel, currentShots, versionLabels) {
  if (label === currentLabel) return currentShots
  if (!versionLabels.has(label)) return null
  return store.readShots(filmId, label)
}

async function validateAndPrepareDecide(store, filmId, label, decide, currentShots, versions, videoPath) {
  const versionLabels = new Set((versions || []).map((version) => version && version.label))
  const validated = []
  for (let qi = 0; qi < decide.length; qi++) {
    const question = decide[qi]
    const kind = question._kind || 'ask'
    const tag = questionTag(question.id, question.q)
    let rawAt = question._hasAt ? question._at : null
    if (kind === 'idea' && !question._hasAt && (question._shot !== undefined && question._shot !== null && question._shot !== ''
      || question._frame !== undefined && question._frame !== null && question._frame !== '')) {
      rawAt = { shot: question._shot, ...(question._frame !== undefined && question._frame !== null && question._frame !== '' ? { frame: question._frame } : {}) }
    }
    let at = null
    let atStartFrame = null
    if (rawAt !== undefined && rawAt !== null) {
      const checkedAt = validateAt(rawAt, currentShots)
      if (checkedAt.error) return { error: fail('bad_decide', `${tag} 的 at 不合格：${checkedAt.message}`) }
      at = checkedAt.at
      atStartFrame = checkedAt.startFrame
      if (kind === 'idea' && at && at.frame === undefined) atStartFrame = checkedAt.startFrame
    }
    const rawOptions = question.options || []
    if (kind === 'idea') {
      if (rawOptions.length !== 2) {
        return { error: fail('bad_decide', `${tag} 是主意，固定两个选项（0 现在这样、1 导演想这样），这份有 ${rawOptions.length} 个，改成 2 个再交。`) }
      }
    } else if (rawOptions.length < 2 || rawOptions.length > 4) {
      const countLine = rawOptions.length < 2
        ? `${tag} 只有 ${rawOptions.length} 个选项：每个问题要有 2 到 4 个选项，至少补到 2 个再交（每个选项都要有画面）。`
        : `${tag} 有 ${rawOptions.length} 个选项：每个问题最多 4 个选项，删到 4 个以内再交。`
      return { error: fail('bad_decide', countLine) }
    }
    const optionMedia = []
    for (let n = 0; n < rawOptions.length; n++) {
      const option = rawOptions[n]
      const optionLabel = kind === 'idea' ? (n === 0 ? IDEA_NOW_LABEL : IDEA_PROPOSED_LABEL) : option.label
      const optionTag = `${tag} 第 ${n + 1} 个选项「${optionLabel}」`
      const sources = [
        option._imageSource ? 'image' : null,
        option._videoSource ? 'video' : null,
        option.shot ? 'shot' : null,
      ].filter(Boolean)
      if (sources.length > 1) {
        return { error: fail('bad_decide', `${optionTag} 给了不止一种画面（${sources.join('、')}）：每个选项只给 image（图）、video（视频）或 shot+version（某一镜）其中一种，改好再交。`) }
      }
      if (sources.length === 0) {
        if (kind === 'idea' && n === 0 && at) {
          optionMedia.push({ kind: 'frame', frame: atStartFrame })
          continue
        }
        if (kind === 'idea' && n === 0) {
          return { error: fail('bad_decide', `${optionTag} 没有画面，也没写 at（落在哪一镜哪一帧）：给现在这样的图，或写 at 让 Host 用那一帧的截图补上。`) }
        }
        return { error: fail('bad_decide', `${optionTag} 没有画面：每个选项都要有画面，给 image（本机图片路径）、video（本机视频路径），或 shot+version 指一镜，补上再交。`) }
      }
      if (option._imageSource) {
        const source = expandHome(option._imageSource)
        let info = null
        try { info = await stat(source) } catch { info = null }
        if (!info || !info.isFile()) {
          return { error: fail('bad_decide', `${optionTag} 的图读不到：${option._imageSource}，检查路径再交（每个选项都要有一张读得到的图或视频）。`) }
        }
        optionMedia.push({ kind: 'image', source })
      } else if (option._videoSource) {
        const source = expandHome(option._videoSource)
        let info = null
        try { info = await stat(source) } catch { info = null }
        if (!info || !info.isFile()) {
          return { error: fail('bad_decide', `${optionTag} 的视频读不到：${option._videoSource}，检查路径再交（每个选项都要有一段读得到的视频或图）。`) }
        }
        optionMedia.push({ kind: 'video', source })
      } else {
        const versionLabel = option.version || label
        const shotsDoc = await readShotsFor(store, filmId, versionLabel, label, currentShots, versionLabels)
        if (!shotsDoc || !Array.isArray(shotsDoc.shots)) {
          return { error: fail('bad_decide', `${optionTag} 指向版本 ${versionLabel}，这部片没有这一版：改成已有的版本号，或给 image / video。`) }
        }
        if (!shotsDoc.shots.some((shot) => shot && String(shot.id) === String(option.shot))) {
          return { error: fail('bad_decide', `${optionTag} 指向镜头 ${option.shot}（版本 ${versionLabel}），这一版镜头表里没有这个镜头号：改成镜头表里的镜头号，或给 image / video。`) }
        }
        optionMedia.push({ kind: 'shot', version: versionLabel, shot: option.shot })
      }
    }
    if (kind === 'idea') {
      validated.push({ question, options: rawOptions, optionMedia, assume: 0, blocking: false, kind, at })
      continue
    }
    if (!Number.isInteger(question._assume)) {
      return { error: fail('bad_decide', `${tag} 没写 assume（你的建议是第几个选项，从 0 起）：加上 assume: 0 到 ${rawOptions.length - 1} 的整数，指向你建议的那个选项再交。`) }
    }
    if (question._assume < 0 || question._assume >= rawOptions.length) {
      return { error: fail('bad_decide', `${tag} 的 assume=${question._assume} 不在选项范围内（0 到 ${rawOptions.length - 1}）：改成你建议的那个选项下标再交。`) }
    }
    let blocking = false
    if (question._hasBlocking && question._blocking !== undefined) {
      if (typeof question._blocking !== 'boolean') {
        return { error: fail('bad_decide', `${tag} 的 blocking 要写 true 或 false（不写 = false，不挡流程），改好再交。`) }
      }
      blocking = question._blocking
    }
    validated.push({ question, options: rawOptions, optionMedia, assume: question._assume, blocking, kind, at })
  }

  // All questions validated: now copy the media into panel storage.
  const prepared = []
  for (let qi = 0; qi < validated.length; qi++) {
    const { question, options, optionMedia, assume, blocking, kind, at } = validated[qi]
    const previous = versions.find(v => v.label===label)?.decide?.find(q => q.id===question.id)
    const round = previous ? (previous.round || 1) + 1 : 1
    const storedOptions = []
    const safeId = (String(question.id).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || `q${qi + 1}`) + (previous ? `-round${round}` : '')
    for (let n = 0; n < options.length; n++) {
      const option = options[n]
      const item = optionMedia[n]
      const labelForOption = kind === 'idea' ? (n === 0 ? IDEA_NOW_LABEL : IDEA_PROPOSED_LABEL) : option.label
      const stored = { label: labelForOption, hasImage: false }
      if (option.shot) {
        stored.shot = option.shot
        stored.version = option.version || label
      }
      if (item.kind === 'frame') {
        const relative = `decide/${label}/q${qi + 1}-${safeId}-${n}.jpg`
        const frame = Number.isInteger(item.frame) ? item.frame : 0
        const ok = await captureFrameJpeg(videoPath, frame, currentShots.fps, store.imageAbs(filmId, relative), 960)
        if (!ok) {
          return { error: fail('bad_decide', `${questionTag(question.id, question.q)} 第 ${n + 1} 个选项「${labelForOption}」截不了第 ${frame} 帧：检查成片或给这一项一张 image 再交。`) }
        }
        stored.image = relative
        stored.hasImage = true
        storedOptions.push(stored)
        continue
      }
      if (item.kind === 'image') {
        let ext = extname(item.source).toLowerCase()
        if (!PREVIEW_EXT.has(ext)) ext = '.jpg'
        const relative = `decide/${label}/q${qi + 1}-${safeId}-${n}${ext}`
        const dest = store.imageAbs(filmId, relative)
        try {
          await mkdir(dirname(dest), { recursive: true })
          await copyFile(item.source, dest)
        } catch {
          return { error: fail('bad_decide', `${questionTag(question.id, question.q)} 第 ${n + 1} 个选项「${option.label}」的图拷不进插件存储：${option._imageSource}，检查磁盘和文件权限再交。`) }
        }
        stored.image = relative
        stored.hasImage = true
      } else if (item.kind === 'video') {
        let ext = extname(item.source).toLowerCase()
        if (!VIDEO_EXT.has(ext)) ext = '.mp4'
        const relative = `decide/${label}/q${qi + 1}-${safeId}-${n}${ext}`
        const dest = store.imageAbs(filmId, relative)
        try {
          await mkdir(dirname(dest), { recursive: true })
          await copyFile(item.source, dest)
        } catch {
          return { error: fail('bad_decide', `${questionTag(question.id, question.q)} 第 ${n + 1} 个选项「${option.label}」的视频拷不进插件存储：${option._videoSource}，检查磁盘和文件权限再交。`) }
        }
        stored.video = relative
        stored.hasVideo = true
      }
      storedOptions.push(stored)
    }
    const preparedQuestion = {
      id: question.id,
      ...(previous && {round, pastRounds:[...(previous.pastRounds || []),
        {round:previous.round || 1, q:previous.q, kind:previous.kind || 'ask', at:previous.at, options:previous.options}]}),
      q: question.q,
      options: storedOptions,
      ...(typeof question.suggest === 'string' ? { suggest: question.suggest } : {}),
      assume,
      blocking,
    }
    if (kind === 'idea') {
      preparedQuestion.kind = 'idea'
      preparedQuestion.at = at || null
    } else if (at) {
      preparedQuestion.at = at
    }
    prepared.push(preparedQuestion)
  }
  return { decide: prepared }
}

function normalizeGates(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter((gate) => gate && typeof gate === 'object').map((gate) => ({
    name: String(gate.name ?? ''),
    ok: gate.ok === true ? true : gate.ok === false ? false : null,
    line: String(gate.line ?? ''),
  }))
}

/**
 * Merge questions arriving with a redelivery into the stored version decide[]:
 * same id takes the new wording/options but keeps owner state, existing ids
 * absent from the file (e.g. ideas added by the tool) stay, new ids are added.
 */
function mergeDecideQuestions(existingDecide, incomingDecide) {
  const oldById = new Map()
  for (const question of Array.isArray(existingDecide) ? existingDecide : []) {
    if (question && question.id !== undefined) oldById.set(String(question.id), question)
  }
  const seen = new Set()
  const merged = []
  for (const question of Array.isArray(incomingDecide) ? incomingDecide : []) {
    if (!question || question.id === undefined) continue
    const id = String(question.id)
    seen.add(id)
    const old = oldById.get(id)
    if (!old) {
      merged.push(question)
      continue
    }
    const next = { ...question }
    for (const key of ['answer', 'answeredAt', 'withdrawn', 'withdrawnAt']) {
      if (Object.prototype.hasOwnProperty.call(old, key) && old[key] !== undefined) next[key] = old[key]
    }
    merged.push(next)
  }
  for (const question of Array.isArray(existingDecide) ? existingDecide : []) {
    if (!question || question.id === undefined) continue
    if (!seen.has(String(question.id))) merged.push(question)
  }
  return merged
}

/**
 * Drive-by position ids (`d1`, `d2`…) are not stable identities: on redelivery an
 * auto-numbered question inherits the old answer only when its wording is identical;
 * otherwise it gets a fresh id unused in this version and the old question stays.
 * Explicit ids keep their identity (same id = same question, reworded).
 */
function resolveAutoDecideIds(incomingDecide, existingDecide) {
  const existingList = Array.isArray(existingDecide) ? existingDecide : []
  const oldById = new Map()
  for (const question of existingList) {
    if (question && question.id !== undefined) oldById.set(String(question.id), question)
  }
  const used = new Set()
  for (const question of existingList) {
    if (question && question.id !== undefined) used.add(String(question.id))
  }
  for (const question of incomingDecide) {
    if (question && question.id !== undefined) used.add(String(question.id))
  }
  for (const question of incomingDecide) {
    if (!question) continue
    const auto = question._autoId === true
    delete question._autoId
    if (!auto) continue
    const id = String(question.id)
    const old = oldById.get(id)
    if (!old || old.q === question.q) continue
    let n = 2
    while (used.has(`${id}-${n}`)) n++
    const nextId = `${id}-${n}`
    used.add(nextId)
    question.id = nextId
  }
}

function sameAnswerShots(a, b) {
  const left = Array.isArray(a) ? a.map(String) : []
  const right = Array.isArray(b) ? b.map(String) : []
  return left.length === right.length && left.every((shot, index) => shot === right[index])
}

function hasSameCurrentAnswer(note, answer) {
  if (!note || !answer || !note.answer || typeof note.answer !== 'object') return false
  const current = note.answer
  return current.text === answer.text
    && current.verdict === answer.verdict
    && current.version === answer.version
    && sameAnswerShots(current.shots, answer.shots)
}

function labelConflict(versions, label) {
  const key = storageKey(label)
  const other = versions.find((v) => v.label !== label && storageKey(v.label) === key)
  return other && fail('label_taken', `版本号 ${label} 和已有版本 ${other.label} 只差大小写，会覆盖旧片，请换一个版本号。`)
}

/** What the lamp says on a first look the director is still checking (deliver.py --checking). */
export const CHECKING_SAY = '这一版我还在检查，先给你看；有要改的我会补一版。'

export async function publishDelivery(store, filmId, deliveryPath, controller = null, local = null) {
  if (!isId(filmId)) return fail('no_film', `片子 ${filmId || ''} 没登记，先用 clapperboard_film register 登记再交。`)
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return fail('no_film', `片子 ${filmId} 没登记，先用 clapperboard_film register 登记再交。`)
    const read = await readDeliveryFile(deliveryPath)
    if (read.error) return read.error
    const delivery = read.value
    if (!delivery || typeof delivery !== 'object') return fail('bad_delivery', '交片文件不是 JSON 对象，检查出片脚本 deliver.py 的输出再交。')
    if(local?.studyRev && (await currentStudy(store,filmId))?.rev!==local.studyRev)return fail('stale','参考更新了，请重新打开。')
    const sync = controller && film.session?.id ? await planReconcileUnlocked(store, controller, filmId) : null
    const notes = sync?.notes || await store.readNotes(filmId)
    if (sync && !sync.ok && Array.isArray(delivery.answers)) {
      const answered = new Set(delivery.answers.map(answer => String(answer?.note || '')))
      if (notes.some(n => n.state === 'draft' && answered.has(n.id))) return fail('try_again', '暂时读不到这部片绑定的会话，确认不了 answers 里还是草稿的批注（负责人的追评）发没发出；什么都没交，过几秒再交一次。')
    }
    const currentCut = sync?.cut || await readCut(store, filmId)
    // A manual export is not a director reply. Never consume an outstanding cut, story or check.
    const cutRef = local ? null : deliveryCutRef(delivery, currentCut)
    if (cutRef && (!currentCut || currentCut.id !== cutRef)) {
      return fail('no_cut', `交片文件里的 cut 指向拼接单 ${cutRef}，但这部片当前的拼接单是 ${currentCut ? currentCut.id : '（没有）'}，用 clapperboard_notes list 看真实 id 或去掉 cut。`)
    }
    if (delivery.film !== undefined && delivery.film !== null && delivery.film !== '' && String(delivery.film) !== filmId) {
      return fail('film_mismatch', `交片文件里的 film=${delivery.film} 和工具参数的 film=${filmId} 不一致，改成交片对的那部片再交。`)
    }
    const label = String(delivery.label || '')
    if (!isId(label)) return fail('bad_label', `label 最多 64 个字符，要匹配 ^[a-z0-9][a-z0-9._-]{0,63}$（不分大小写，例如 v05），改好交片文件再交。`)
    const versions = await store.readVersions(filmId)
    const conflict = labelConflict(versions, label)
    if (conflict) return conflict
    if (local && (film.state === 'archived' || (versions.at(-1)?.label ?? null) !== local.head ||
        versions.some(v => v.label === label) || (!delivery.series && !local.voicePlan && !local.tryCut) || delivery.answers?.length ||
        (local.baseKey && versions.find(v => v.label === delivery.base)?.series?.key !== local.baseKey))) {
      return fail('stale', '片子已有变化，请看最新一版再做。')
    }
    let base = null
    if (delivery.base !== undefined && delivery.base !== null && delivery.base !== '') {
      base = String(delivery.base)
      if (!isId(base)) return fail('bad_base', `base 要是版本号（例如 v04），改好交片文件再交。`)
      if (base === label) return fail('bad_base', `base 不能指向自己（${label}），改成别的版本号或去掉 base。`)
      if (!versions.some((version) => version.label === base)) {
        return fail('no_base', `base 指的版本 ${base} 不存在，改成已有的版本号或去掉 base。`)
      }
    }
    let kind = null
    if (delivery.kind !== undefined && delivery.kind !== null && delivery.kind !== '') {
      kind = String(delivery.kind)
      if (kind !== 'sample' && kind !== 'guide') return fail('bad_kind', `kind 只能是 "sample"（手感样片）、"guide"（引导片）或 null，改好交片文件再交。`)
    }
    const decideResult = normalizeDecide(delivery.decide, label)
    if (decideResult.error) return fail('bad_decide', decideResult.error)
    const changedResult = normalizeItemList(delivery.changed, 'changed')
    if (changedResult.error) return fail('bad_changed', changedResult.error)
    const openResult = normalizeItemList(delivery.open, 'open')
    if (openResult.error) return fail('bad_open', openResult.error)
    const changed = changedResult.items
    const open = openResult.items
    const gates = normalizeGates(delivery.gates)
    // A first look handed over while the director is still checking it (deliver.py --checking). The same file
    // delivered again under the same label with its check results takes the mark off.
    const checking = delivery.checking === true
    // The mark is also one line in the lamp, so he sees it on the page as it is today. Host adds it and Host takes it off.
    if (checking && !open.some((item) => item && item.say === CHECKING_SAY)) open.push({ shots: [], say: CHECKING_SAY })

    const videoPath = typeof delivery.video === 'string' ? delivery.video : ''
    if (!videoPath) return fail('no_video', '成片读不到：交片文件里没有 video 路径，补上成片的绝对路径再交。')
    let videoStat
    try { videoStat = await stat(videoPath) } catch { videoStat = null }
    if (!videoStat || !videoStat.isFile()) return fail('no_video', `成片读不到：${videoPath}，检查交片文件里的 video 路径再交。`)

    const existingIndex = versions.findIndex((version) => version.label === label)
    const existing = existingIndex >= 0 ? versions[existingIndex] : null
    // Only white models for a version that is out (deliver.py --clay-only), with the answer to his asking for one.
    const clayAlone = delivery.clay_only === true
    if (clayAlone && !existing?.video) return fail('no_version', `只补白模要用已经交过的版本，${label} 还没交过；新的一版照常交。`)
    const clayOnly = clayAlone || existing?.video && delivery.clay && Object.keys(delivery).every(k => ['film', 'label', 'video', 'clay', 'timeline'].includes(k))
    const timelinePath = typeof delivery.timeline === 'string' ? delivery.timeline : ''
    let timelineRaw
    if (timelinePath) {
      try { timelineRaw = JSON.parse(await readFile(timelinePath, 'utf8')) } catch {
        return fail('no_timeline', `镜头表读不到：${timelinePath}，检查交片文件里的 timeline 路径再交。`)
      }
    } else if (clayOnly) timelineRaw = await store.readShots(filmId, label)
    if (!timelineRaw) {
      return fail('no_timeline', '镜头表读不到：交片文件里没有 timeline 路径，补上镜头表的绝对路径再交。')
    }
    const cutNotes = {}
    const cutTexts = {}
    let cutRaw = null
    let burnedProgress = delivery.burnedProgress === true
    if (typeof delivery.cut === 'string' && delivery.cut) {
      try {
        const cut = JSON.parse(await readFile(delivery.cut, 'utf8'))
        if (cut.kind === 'ui') burnedProgress = true
        cutRaw = cut
        for (const shot of cut.shots || []) {
          if (!shot || !shot.id) continue
          const shotId = String(shot.id)
          cutNotes[shotId] = shot.note || ''
          if (shot.texts !== undefined) cutTexts[shotId] = shot.texts
        }
      } catch { /* cut is optional */ }
    }
    const shotsDoc = normalizeTimeline(timelineRaw, cutNotes, cutTexts)
    if (shotsDoc.error) return fail('bad_texts', shotsDoc.error)
    const written = filmKind(cutRaw, timelineRaw)
    Object.assign(shotsDoc, written.film, { shots: shotsDoc.shots.map(written.shot) })
    if (cutRef && currentCut.state === 'sent' && currentCut.base === base && !delivery.cut) {
      await carrySpliceTexts(store, filmId, currentCut, timelineRaw, shotsDoc)
    }
    if (!Number.isFinite(shotsDoc.frames) || shotsDoc.frames <= 0) {
      return fail('bad_timeline', `镜头表 ${timelinePath} 没有 frames，补上帧数再交。`)
    }
    let actualFrames
    try { actualFrames = await videoFrameCount(videoPath) } catch {
      return fail('no_video', `成片读不到或不是视频：${videoPath}，检查交片文件里的 video 路径再交。`)
    }
    if (Math.abs(shotsDoc.frames - actualFrames) > 1) {
      return fail('frame_mismatch', `镜头表 frames=${shotsDoc.frames} 和成片帧数 ${actualFrames} 差超过 1 帧，改镜头表或换成交片对应的成片再交。`)
    }

    const source = await fileSource(videoPath)
    let mode = 'new'
    if (existing) {
      if (existing.video === null || existing.video === undefined) {
        mode = 'backfill'
      } else {
        const existingSha = existing.source && existing.source.sha256
        if (existingSha !== source.sha256) {
          return fail('label_taken', `这个版本号已经交过别的文件，换一个版本号（${label} 已交过 sha256=${String(existingSha || '').slice(0, 12)}…，这次是 ${source.sha256.slice(0, 12)}…）。`)
        }
        mode = 'redeliver'
      }
    }

    const existingShots = mode === 'redeliver' ? await store.readShots(filmId, label) : null
    const effectiveShots = (existingShots && Array.isArray(existingShots.shots)) ? existingShots.shots : shotsDoc.shots
    const shotIds = effectiveShots.map((shot) => String(shot.id))

    const rawAnswers = delivery.answers === undefined || delivery.answers === null ? [] : delivery.answers
    if (!Array.isArray(rawAnswers)) return fail('bad_answers', 'answers 要是数组，改好交片文件再交。')
    const processed = []
    for (const rawAnswer of rawAnswers) {
      const noteId = String((rawAnswer && rawAnswer.note) || '')
      const note = notes.find((item) => item.id === noteId)
      if (!note) {
        return fail('no_note', `answers 里的批注 ${noteId || '(空)'} 不存在，用 clapperboard_notes list 看真实 id 再回。`)
      }
      const checked = validateAnswer(rawAnswer, label, shotIds)
      if (checked.error) return fail(checked.error, `批注 ${noteId}：${checked.message}`)
      // A resent delivery repeats an answer only when the note's current answer matches on all
      // identity fields. A note back in `sent` has a new follow-up from the owner, so its answer is new.
      if (note.state !== 'sent' && hasSameCurrentAnswer(note, checked.answer)) continue
      processed.push({ note, answer: checked.answer })
    }

    // A splice timeline says where each shot was cut from; a kept (redelivered) table does not.
    const sources = new Map()
    if (effectiveShots === shotsDoc.shots) {
      for (const row of Array.isArray(timelineRaw && timelineRaw.shots) ? timelineRaw.shots : []) {
        if (row && typeof row === 'object' && typeof row.from === 'string' && row.from) sources.set(String(row.id), row)
      }
    }
    let diff, baseShotsDoc
    const declared = changed.flatMap(item => item.shots)
    if (local?.newVisuals) declared.push(...effectiveShots.map(shot => shot.id))
    else if (local?.visualChanges) declared.push(...local.visualChanges)
    // A shot answered as fixed was changed too, whether or not the director lists it again. His white model survives that
    // (new words, a circled patch), unless the shot was taken from another angle.
    const answered = (test) => processed.filter(({ note, answer }) => answer.verdict === 'fixed' && test(note)).flatMap(({ answer }) => answer.shots || [])
    const reshot = [...declared, ...answered((note) => note.kind === 'camera')]
    declared.push(...answered(() => true))
    if (base) {
      baseShotsDoc = await store.readShots(filmId, base)
      if (!baseShotsDoc) return fail('no_base', `base 版本 ${base} 的镜头表读不到，重新交 base 或去掉 base。`)
      // The director declares which shots were re-shot in `changed`; union those ids into the computed diff
      // (a same-length, same-fields re-shot or recolour would otherwise look unchanged).
      diff = diffShots(effectiveShots, baseShotsDoc.shots || [], { sources, baseLabel: base, declared })
    }
    // Shots copied uncut from another version than the base (an older take picked on the board) are that take again.
    const takeFrom = {}
    const otherTables = new Map()
    for (const [shotId, row] of sources) {
      const from = row.from
      if (from === base || from === label || !isId(from) || !versions.some((version) => version.label === from)) continue
      if (!otherTables.has(from)) otherTables.set(from, await store.readShots(filmId, from))
      const table = otherTables.get(from)
      const shot = table && Array.isArray(table.shots) ? table.shots.find((item) => item && String(item.id) === shotId) : null
      if (shot && isUncutCopy(row, shot, from)) takeFrom[shotId] = from
    }

    // Recheck against this version on redelivery. Omitting base on a new cut must not bypass his poses.
    const redeliver = mode === 'redeliver'
    const clayBase = redeliver ? label : base || versions.at(-1)?.label
    const clayDoc = redeliver ? existingShots : baseShotsDoc || (clayBase && await store.readShots(filmId, clayBase))
    // An older base must not lose what he has moved since. (His own export of an older version is his choice.)
    const latest = mode === 'new' && !local && versions.at(-1)?.label || clayBase
    const refilmed = redeliver ? [] : diffShots(effectiveShots, clayDoc?.shots, { sources, baseLabel: clayBase, declared: reshot })
    const clay = await planClay(store, filmId, {
      delivery, deliveryPath, label, doc: existingShots || shotsDoc, base: clayBase, baseDoc: clayDoc,
      latest, latestDoc: latest === clayBase ? clayDoc : await store.readShots(filmId, latest),
      ...(redeliver ? {} : { rows: Array.isArray(timelineRaw.shots) ? timelineRaw.shots : [],
        // Done too: the same order spliced again as a further version.
        cut: cutRef && ['sent', 'done'].includes(currentCut.state) && currentCut.base === base ? currentCut : null }),
      diff: refilmed,
      processed, changed, redeliver, notes,
    })
    if (clay.error) return clay
    // Attaching white models to old footage must not consume a story edit or clear the director's checks.
    if (clayAlone && !existingShots) return fail('no_timeline', `${label} 的镜头表读不到，没法只补白模，请完整交一次。`)
    if (clayOnly && existingShots) {
      await clay.commit()
      if (clay.added) await store.writeShots(filmId, label, existingShots)
      if (processed.length) {
        await sync?.commit?.()
        for (const item of processed) appendAnswer(item.note, item.answer)
        await store.writeNotes(filmId, notes)
      }
      if (clay.added || processed.length) await store.touchFilm(filmId)
      return { ok: true, film: filmId, label, mode, base, diff, shotCount: effectiveShots.length, frames: existingShots.frames, answers: processed.length }
    }

    const incomingDecide = decideResult.decide
    resolveAutoDecideIds(incomingDecide, existing ? existing.decide : [])
    const preparedDecide = await validateAndPrepareDecide(
      store,
      filmId,
      label,
      incomingDecide,
      { ...shotsDoc, shots: effectiveShots },
      versions,
      videoPath,
    )
    if (preparedDecide.error) return preparedDecide.error
    const decide = preparedDecide.decide

    const stamp = nowIso()
    const mergedDecide = existing ? mergeDecideQuestions(existing.decide, decide) : decide
    let series
    if (mode==='redeliver' && existing.series && !existingShots) return fail('bad_series','旧版系列的镜头表缺失，请另交新版。')
    if (delivery.series!==undefined) {
      if (mode==='redeliver') {
        if (existing.series?.projectId!==delivery.series) return fail('label_taken','该版本已交过，修改系列请另交新版。')
      } else {
        try { series=await snapshotSeries(local ? {dir:local.root} : film,store.filmDir(filmId),delivery,source.sha256,shotsDoc) }
        catch { return fail('bad_series','视频、图文和工程对不上或无法保存。请在本片目录中用同一次输出交片。') }
      }
    }
    if (mode === 'new' || mode === 'backfill') {
      try {
        await mkdir(join(store.filmDir(filmId), 'media'), { recursive: true })
        const dest = store.mediaPath(filmId, label)
        await copyFile(videoPath, `${dest}.tmp`)
        await rename(`${dest}.tmp`, dest)
      } catch {
        return fail('media_copy_failed', `成片拷不进插件存储：${videoPath}，检查磁盘和文件权限再交。`)
      }
      await clay.commit()
      await store.writeShots(filmId, label, shotsDoc)
      const version = {
        label,
        ...(base ? { base } : {}),
        ...(kind ? { kind } : {}),
        at: stamp,
        video: `media/${label}.mp4`,
        ...(series ? {series} : {}),
        ...(local?.voicePlan ? {voice:true,voiceKey:local.voicePlan} : {}),
        ...(burnedProgress ? { burnedProgress: true } : {}),
        source,
        fps: shotsDoc.fps,
        frames: shotsDoc.frames,
        size: shotsDoc.size,
        shotCount: shotsDoc.shots.length,
        say: typeof delivery.say === 'string' ? delivery.say : '',
        changed,
        open,
        decide: mergedDecide,
        gates,
        ...(checking ? { checking: true } : {}),
        // diffBy: this diff compares content (a moved shot is not a change); older diffs compared positions.
        ...(base ? { diff, diffBy: 'content' } : {}),
        ...(Object.keys(takeFrom).length ? { takeFrom } : {}),
      }
      if (mode === 'new') {
        // A newer cut is in: whatever the checks of an earlier first look found is in this one. Nothing is "still being checked".
        for (const earlier of local ? [] : versions) {
          if (!earlier || earlier.checking !== true) continue
          delete earlier.checking
          if (Array.isArray(earlier.open)) earlier.open = earlier.open.filter((item) => !(item && item.say === CHECKING_SAY))
        }
        versions.push(version)
      } else versions[existingIndex] = version
    } else {
      await clay.commit()
      if (existing.series) {
        // Checks may be updated, not the registered shared copy, locks or hit boxes.
        if (clay.added) await store.writeShots(filmId, label, existingShots)
      } else if (existingShots && Array.isArray(existingShots.shots)) {
        const deliveredTexts = new Map(shotsDoc.shots.map((shot) => [String(shot.id), shot.texts || []]))
        const nextShots = {
          ...existingShots,
          ...written.film,
          shots: existingShots.shots.map(written.shot).map((shot) => {
            const shotId = String(shot.id)
            const previous = Array.isArray(shot.texts) ? shot.texts : []
            // No cut table in this delivery means "leave the registered words alone", not "clear them".
            if (!Object.prototype.hasOwnProperty.call(cutTexts, shotId)) {
              return { ...shot, texts: previous }
            }
            const protectedIds = new Set(notes
              .filter((note) => note && note.kind === 'text' && note.version === label
                && note.shot && String(note.shot.id) === shotId
                && note.text && note.text.id !== undefined && note.text.id !== null)
              .map((note) => String(note.text.id)))
            const reconciled = reconcileTextLineIds(deliveredTexts.get(shotId) || [], previous, protectedIds, shot.textIdMax)
            return {
              ...shot,
              texts: reconciled.texts,
              ...(reconciled.textIdMax > 0 ? { textIdMax: reconciled.textIdMax } : {}),
            }
          }),
        }
        await store.writeShots(filmId, label, nextShots)
      } else {
        await store.writeShots(filmId, label, shotsDoc)
      }
      const version = {
        ...existing,
        ...(burnedProgress ? { burnedProgress: true } : {}),
        say: typeof delivery.say === 'string' ? delivery.say : '',
        changed,
        open,
        decide: mergedDecide,
        gates,
      }
      if (checking) version.checking = true
      else delete version.checking
      versions[existingIndex] = version
    }
    await sync?.commit?.()
    await store.writeVersions(filmId, versions)
    // The film is in by now: a layer that cannot be kept is no reason to turn it away.
    // A version the board makes itself (a new voice, new words) comes from the one before it, not from the director's folder.
    const unnamed = await saveLayers(store, filmId, { label, base: redeliver ? null : clayBase, dir: film.dir && !local ? expandHome(film.dir) : '', shots: effectiveShots, diff: refilmed,
      cut: local ? null : cutRaw, cutPath: cutRaw && delivery.cut, rows: Array.isArray(timelineRaw.shots) ? timelineRaw.shots : [] })
      .catch(error => { console.warn(`[clapperboard] layers of ${filmId} ${label}: ${error.message}`); return [] })

    if (processed.length) {
      for (const item of processed) appendAnswer(item.note, item.answer)
      await store.writeNotes(filmId, notes)
    }
    if (cutRef && currentCut) {
      currentCut.state = 'done'
      currentCut.doneAt = nowIso()
      currentCut.doneVersion = label
      await writeCut(store, filmId, currentCut)
    }
    if (!local) {
      await clearStatusFile(store, filmId)
      await finishStoryUnlocked(store, filmId)
    }
    await store.touchFilm(filmId)
    return {
      ok: true,
      film: filmId,
      label,
      base,
      diff,
      shotCount: shotsDoc.shots.length,
      frames: shotsDoc.frames,
      answers: processed.length,
      mode,
      ...(checking ? { checking: true } : {}),
      ...(unnamed.length ? { unnamed } : {}),
    }
  })
}
