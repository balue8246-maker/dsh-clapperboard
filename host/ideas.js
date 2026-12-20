/**
 * Director ideas are ordinary `decide[]` questions with `kind: "idea"`:
 * option 0 is 「现在这样」, option 1 is 「导演想这样」, assume is fixed 0 and
 * blocking is fixed false. At most three active ideas per version.
 */
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import { captureFrameJpeg } from './media.js'
import { expandHome, isId, nowIso } from './store.js'

export const IDEA_LIMITS = 3
export const IDEA_LIMIT_MESSAGE = '这一版已经有三个主意了，挑最要紧的；要换就先用 withdraw 撤掉一个'
export const IDEA_NOW_LABEL = '现在这样'
export const IDEA_PROPOSED_LABEL = '导演想这样'
const PREVIEW_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv'])

async function fileExists(path) {
  try {
    const info = await stat(path)
    return info.isFile()
  } catch {
    return false
  }
}

function shotsOf(shotsDoc) {
  return shotsDoc && Array.isArray(shotsDoc.shots) ? shotsDoc.shots.filter((shot) => shot && shot.id !== undefined) : []
}

function totalFramesOf(shotsDoc, shots) {
  const total = Number(shotsDoc && shotsDoc.frames)
  if (Number.isFinite(total) && total > 0) return total
  return shots.length ? Number(shots[shots.length - 1].end) || 0 : 0
}

/** Validate `at: {shot, frame?}` against a version's shot table. */
export function validateAt(rawAt, shotsDoc) {
  if (rawAt === undefined || rawAt === null) return { at: null }
  if (typeof rawAt !== 'object' || Array.isArray(rawAt)) {
    return { error: 'bad_at', message: 'at 要写成 {shot, frame?}（落在哪一镜哪一帧），或留空。' }
  }
  const shotId = rawAt.shot !== undefined && rawAt.shot !== null ? String(rawAt.shot) : ''
  if (!shotId) return { error: 'bad_at', message: 'at 里要写 shot（哪一镜），改好再交。' }
  const shots = shotsOf(shotsDoc)
  const shot = shots.find((item) => String(item.id) === shotId)
  if (!shot) return { error: 'bad_at', message: `at 指的镜头 ${shotId} 不在这一版镜头表里，核对镜头号再交。` }
  let frame
  if (rawAt.frame !== undefined && rawAt.frame !== null && rawAt.frame !== '') {
    frame = Number(rawAt.frame)
    if (!Number.isInteger(frame)) return { error: 'bad_at', message: 'at.frame 要是整数帧号，改好再交。' }
    const total = totalFramesOf(shotsDoc, shots)
    if (frame < 0 || frame >= total) {
      return { error: 'bad_at', message: `at.frame=${frame} 超出这一版的范围（0 到 ${Math.max(0, total - 1)}），改成这一版里的帧号再交。` }
    }
    if (frame < Number(shot.start) || frame >= Number(shot.end)) {
      return { error: 'bad_at', message: `at.frame=${frame} 不在镜头 ${shotId} 里（${shot.start}–${shot.end}），改成这一镜里的帧号或换镜头再交。` }
    }
  }
  return {
    at: frame !== undefined ? { shot: shotId, frame } : { shot: shotId },
    startFrame: frame !== undefined ? frame : Number(shot.start) || 0,
  }
}

/** Resolve tool `shot` / `frame` into `at` plus the frame to screenshot. */
function resolveToolAt(input, shotsDoc) {
  const shots = shotsOf(shotsDoc)
  const total = totalFramesOf(shotsDoc, shots)
  const rawShot = input.shot !== undefined && input.shot !== null ? String(input.shot).trim() : ''
  const hasFrame = input.frame !== undefined && input.frame !== null && input.frame !== ''
  if (rawShot) {
    const shot = shots.find((item) => String(item.id) === rawShot)
    if (!shot) return { error: `这一版镜头表里没有镜头号 ${rawShot}，先从 shots 核对镜头号再交主意。` }
    if (hasFrame) {
      const frame = Number(input.frame)
      if (!Number.isInteger(frame) || frame < 0 || frame >= total) {
        return { error: `帧 ${input.frame} 要是这一版里的整数帧号（0 到 ${Math.max(0, total - 1)}）。` }
      }
      if (frame < Number(shot.start) || frame >= Number(shot.end)) {
        return { error: `帧 ${frame} 不在镜头 ${rawShot} 里（${shot.start}–${shot.end}），改一下 frame 或 shot。` }
      }
      return { at: { shot: rawShot, frame }, captureFrame: frame }
    }
    return { at: { shot: rawShot }, captureFrame: Number(shot.start) || 0 }
  }
  if (hasFrame) {
    const frame = Number(input.frame)
    if (!Number.isInteger(frame) || frame < 0 || frame >= total) {
      return { error: `帧 ${input.frame} 要是这一版里的整数帧号（0 到 ${Math.max(0, total - 1)}）。` }
    }
    const shot = shots.find((item) => frame >= Number(item.start) && frame < Number(item.end))
    if (!shot) return { error: `帧 ${frame} 不落在这一版任何一镜里，核对帧号再交。` }
    return { at: { shot: String(shot.id), frame }, captureFrame: frame }
  }
  return { at: null }
}

function nextIdeaId(versions) {
  const taken = new Set()
  for (const version of versions || []) {
    for (const question of (version && Array.isArray(version.decide) ? version.decide : [])) {
      if (question && question.id) taken.add(String(question.id))
    }
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    const id = 'idea-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)
    if (isId(id) && !taken.has(id)) return id
  }
  return 'idea-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

/** Add one idea to the film's latest version (director tool). */
export async function addIdea(store, filmId, input) {
  if (!isId(filmId)) return { error: 'no_film', message: `没有这部片：${filmId || '(空)'}。` }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film', message: `没有这部片：${filmId}。` }
    const versions = await store.readVersions(filmId)
    if (!versions.length) return { error: 'no_version', message: '这部片还没有交过版本，先把片交出来再加主意。' }
    const latest = versions[versions.length - 1]
    const shotsDoc = await store.readShots(filmId, latest.label)
    if (!shotsDoc) return { error: 'no_version', message: `最新一版 ${latest.label} 的镜头表读不到，先交片再加主意。` }
    const activeIdeas = (Array.isArray(latest.decide) ? latest.decide : [])
      .filter((question) => question && question.kind === 'idea' && question.withdrawn !== true)
    if (activeIdeas.length >= IDEA_LIMITS) {
      return { error: 'idea_limit', message: IDEA_LIMIT_MESSAGE }
    }
    const a = input || {}
    const say = typeof a.say === 'string' ? a.say.trim() : ''
    if (!say) return { error: 'bad_body', message: '主意要给 say（一句导演的原话）。' }
    const proposedRaw = typeof a.proposed === 'string' ? a.proposed.trim() : ''
    if (!proposedRaw) return { error: 'bad_body', message: '主意要给 proposed（导演想这样的图或视频的本机路径）。' }
    const proposed = expandHome(proposedRaw)
    if (!(await fileExists(proposed))) {
      return { error: 'no_media', message: `proposed 的图或视频读不到：${proposedRaw}，检查路径再交。` }
    }
    const nowRaw = typeof a.now === 'string' ? a.now.trim() : ''
    let nowPath = ''
    if (nowRaw) {
      nowPath = expandHome(nowRaw)
      if (!(await fileExists(nowPath))) {
        return { error: 'no_media', message: `now 的图读不到：${nowRaw}，检查路径再交（或留空，用 shot/frame 的那一帧截图补上）。` }
      }
    }
    const resolvedAt = resolveToolAt(a, shotsDoc)
    if (resolvedAt.error) return { error: 'bad_at', message: resolvedAt.error }
    const at = resolvedAt.at
    if (!nowPath && !at) {
      return {
        error: 'no_now',
        message: '没给 now 图，也没写 shot/frame（落在哪一镜哪一帧），第 0 个选项「现在这样」没有画面：给 now 图或写 shot/frame 再交。',
      }
    }
    const id = nextIdeaId(versions)
    const qi = (Array.isArray(latest.decide) ? latest.decide.length : 0) + 1
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48)
    const base = `decide/${latest.label}/q${qi}-${safeId}-`
    const dir = store.filmDir(filmId)
    let nowOption
    if (nowPath) {
      let ext = extname(nowPath).toLowerCase()
      if (!PREVIEW_EXT.has(ext)) ext = '.jpg'
      const relative = `${base}0${ext}`
      try {
        await mkdir(dirname(store.imageAbs(filmId, relative)), { recursive: true })
        await copyFile(nowPath, store.imageAbs(filmId, relative))
      } catch {
        return { error: 'bad_media', message: `now 的图拷不进插件存储：${nowRaw}，检查磁盘和文件权限再交。` }
      }
      nowOption = { label: IDEA_NOW_LABEL, hasImage: true, image: relative }
    } else {
      if (!latest.video) {
        return { error: 'no_video', message: `这一版 ${latest.label} 没有成片，截不了 at 那一帧：给 now 图再交。` }
      }
      const relative = `${base}0.jpg`
      const frame = resolvedAt.captureFrame
      const ok = await captureFrameJpeg(
        store.mediaPath(filmId, latest.label),
        frame,
        latest.fps || shotsDoc.fps,
        store.imageAbs(filmId, relative),
        960,
      )
      if (!ok) {
        return { error: 'bad_media', message: `截不了这一版第 ${frame} 帧的截图：给 now 图再交。` }
      }
      nowOption = { label: IDEA_NOW_LABEL, hasImage: true, image: relative }
    }
    let proposedExt = extname(proposed).toLowerCase()
    const isVideo = VIDEO_EXT.has(proposedExt)
    if (isVideo) {
      if (!proposedExt) proposedExt = '.mp4'
    } else if (!PREVIEW_EXT.has(proposedExt)) {
      proposedExt = '.jpg'
    }
    const proposedRelative = `${base}1${proposedExt}`
    try {
      await mkdir(dirname(store.imageAbs(filmId, proposedRelative)), { recursive: true })
      await copyFile(proposed, store.imageAbs(filmId, proposedRelative))
    } catch {
      return { error: 'bad_media', message: `proposed 的图或视频拷不进插件存储：${proposedRaw}，检查磁盘和文件权限再交。` }
    }
    const proposedOption = isVideo
      ? { label: IDEA_PROPOSED_LABEL, hasImage: false, hasVideo: true, video: proposedRelative }
      : { label: IDEA_PROPOSED_LABEL, hasImage: true, image: proposedRelative }
    const question = {
      id,
      q: say,
      kind: 'idea',
      options: [nowOption, proposedOption],
      assume: 0,
      blocking: false,
      at: at || null,
      created: nowIso(),
    }
    latest.decide = [...(Array.isArray(latest.decide) ? latest.decide : []), question]
    versions[versions.length - 1] = latest
    await store.writeVersions(filmId, versions)
    await store.touchFilm(filmId)
    return { id, version: latest.label, say, question }
  })
}

/** Withdraw one unanswered idea by question id. */
export async function withdrawIdea(store, filmId, qid) {
  if (!isId(filmId)) return { error: 'no_film', message: `没有这部片：${filmId || '(空)'}。` }
  const id = String(qid || '').trim()
  if (!id) return { error: 'bad_body', message: 'withdraw 要给主意 id（在信箱里看到的那条主意）。' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film', message: `没有这部片：${filmId}。` }
    const versions = await store.readVersions(filmId)
    let found = null
    for (let vi = versions.length - 1; vi >= 0; vi--) {
      const version = versions[vi]
      const list = Array.isArray(version && version.decide) ? version.decide : []
      const question = list.find((item) => item && String(item.id) === id && item.kind === 'idea')
      if (question) { found = { version, question, vi }; break }
    }
    if (!found) return { error: 'no_question', message: `没找到主意 ${id}：用信箱看主意 id。` }
    if (found.question.withdrawn === true) {
      return { ok: true, already: true, id, version: found.version.label, message: `主意 ${id} 已经撤掉了（${found.version.label}）。` }
    }
    if (found.question.answer !== undefined && found.question.answer !== null) {
      return { error: 'answered', message: `主意 ${id} 已经回答过了，撤不掉；要换主意只能用还没回答的那条。` }
    }
    const notes = await store.readNotes(filmId)
    const answered = notes.some((note) => note && note.kind === 'decision' && note.decision
      && note.decision.version === found.version.label && note.decision.id === id)
    if (answered) {
      return { error: 'answered', message: `主意 ${id} 已经回答过了，撤不掉；要换主意只能用还没回答的那条。` }
    }
    found.question.withdrawn = true
    found.question.withdrawnAt = nowIso()
    await store.writeVersions(filmId, versions)
    await store.touchFilm(filmId)
    return { ok: true, id, version: found.version.label, message: `已撤掉主意 ${id}（${found.version.label}）。` }
  })
}
