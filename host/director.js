import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isId, newFilmId, nowIso, textNoteWords } from './store.js'
import { cameraNotePaths } from './recam.js'
import { clayLines } from './clay.js'
import { observeSession } from './work.js'

export function sessionControllerFrom(ctx) {
  try {
    if (ctx && typeof ctx.get === 'function') return ctx.get('sessionController') || null
    return ctx && ctx.sessionController ? ctx.sessionController : null
  } catch {
    return null
  }
}

function sessionTitleOf(item) {
  if (!item) return ''
  const viaProjection = item.projections && item.projections.values && item.projections.values.title
  if (typeof viaProjection === 'string') return viaProjection
  if (typeof item.title === 'string') return item.title
  return ''
}

export function mapSessionItem(item) {
  return {
    id: item.sessionId,
    title: sessionTitleOf(item),
    cwd: item.cwd ?? '',
    updatedAt: item.updatedAt,
    running: typeof item.running === 'boolean' ? item.running : false,
  }
}

export async function listSessions(controller) {
  if (!controller) return []
  const result = await controller.list({}, new AbortController().signal)
  const items = Array.isArray(result) ? result : (result && Array.isArray(result.items) ? result.items : [])
  return items.map(mapSessionItem)
}

export async function findSession(controller, id) {
  if (!controller || !id) return null
  const sessions = await listSessions(controller)
  return sessions.find((session) => session.id === id) || null
}

export function sessionTakenMessage(film) {
  const name = (film && (film.title || film.id)) || ''
  return `这个对话已经是《${name}》的导演了，给这部片新开一个`
}

function pendingNonEmpty(pendingInput) {
  if (pendingInput === null || pendingInput === undefined) return false
  if (Array.isArray(pendingInput)) return pendingInput.length > 0
  if (typeof pendingInput === 'string') return pendingInput.length > 0
  if (typeof pendingInput === 'object') return Object.keys(pendingInput).length > 0
  return Boolean(pendingInput)
}

// How the last round ended, from DSH's own record of it (`turn/end`). `why: 'login'` only for the codes DSH gives when no
// model is signed in or has a key; the words of an error decide nothing. A round he stopped himself did end.
const NO_LOGIN = new Set(['MISSING_CREDENTIAL', 'ACCOUNT_SIGN_IN_REQUIRED'])
function stoppedBy(event) {
  const reason = event && event.type === 'turn/end' && event.data && event.data.reason
  if (!reason) return null
  const signedOut = reason.kind === 'aborted' && reason.reason && reason.reason.kind === 'hook' && reason.reason.reason === 'deepseek-account/signed-out'
  if (!signedOut && reason.kind !== 'error' && reason.kind !== 'interrupted') return null
  const login = signedOut || (reason.kind === 'error' && NO_LOGIN.has(reason.error && reason.error.code))
  return { at: new Date(Number.isFinite(event.time) ? event.time : 0).toISOString(), why: login ? 'login' : null }
}

// Asked with every state read, so the log is read once per change of the session (its cursor), one message back from its end.
const ends = new Map()
async function readStopped(controller, sessionId, state) {
  if (!state || state.running !== false || typeof controller.events !== 'function') return null
  const had = ends.get(sessionId)
  if (had && had.cursor === state.cursor) return had.stopped
  try {
    const page = await controller.events({ address: { kind: 'session', sessionId }, maxMessages: 1 }, new AbortController().signal)
    const last = ((page && page.records) || []).map((record) => (record && record.event) || record)
      .filter((event) => event && (event.type === 'turn/start' || event.type === 'turn/end')).pop()
    const stopped = stoppedBy(last)
    ends.set(sessionId, { cursor: state.cursor, stopped })
    return stopped
  } catch {
    return null // claims nothing; asked again at the next read
  }
}

export async function readDirectorState(controller, sessionId) {
  if (!controller || !sessionId) return { running: null, waiting: false, stopped: null }
  try {
    const state = await controller.state({ sessionId }, new AbortController().signal)
    // Every read is also when the board learns the round started and that it is still moving (work.js).
    observeSession(sessionId, state)
    return {
      running: typeof (state && state.running) === 'boolean' ? state.running : null,
      waiting: pendingNonEmpty(state && state.pendingInput),
      stopped: await readStopped(controller, sessionId, state),
    }
  } catch {
    return { running: null, waiting: false, stopped: null }
  }
}

export async function promptToSession(controller, sessionId, text) {
  const result = await controller.prompt({
    requestId: randomUUID(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text }],
  }, new AbortController().signal)
  if (result && result.accepted === false) throw new Error('prompt not accepted')
  return result
}

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'
const circled = (n) => CIRCLED[n - 1] || `${n}.`

function lastOwnerFollowup(note) {
  const thread = Array.isArray(note.thread) ? note.thread : []
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i] && thread[i].by === 'owner') return thread[i]
  }
  return null
}

function followupLine(note, follow) {
  const shot = follow && follow.shot && follow.shot.id !== undefined && follow.shot.id !== null && follow.shot.id !== ''
    ? follow.shot
    : (note && note.shot)
  let phrase = ''
  if (shot && shot.id !== undefined && shot.id !== null && shot.id !== '') {
    const indexPart = shot.index !== undefined ? `（第 ${shot.index} 镜）` : ''
    phrase = `；镜头 ${shot.id}${indexPart}`
  }
  return `（接着 ${note.id} 说：${follow.text || ''}${phrase}）`
}

function detailPrefix(note) {
  const shot = note.shot
  const framePart = note.frame !== undefined && note.frame !== null ? `，帧 ${note.frame}` : ''
  if (shot && shot.id) {
    const indexPart = shot.index !== undefined ? `（第 ${shot.index} 镜）` : ''
    return `${note.version} · ${shot.id}${indexPart}${note.tc || ''}${framePart}`
  }
  return note.version || ''
}

function withImageLine(line, store, filmId, relative) {
  const sep = /[。.!?！？；;，,]$/.test(line.trimEnd()) ? '' : '。'
  return `${line}${sep}带圈图 ${store.imageAbs(filmId, relative)}`
}

function noteWords(note) {
  if (note && note.kind === 'mark' && !note.comment) return '看的时候在这里点了一下，没说话'
  if (note && note.kind === 'text') return textNoteWords(note)
  return (note && note.comment) || ''
}

/** Compose one Clapperboard send message from a film's draft notes. */
export function composeMessage(store, film, versions, notes) {
  const lines = [`Clapperboard · ${film.title || film.id} · 负责人意见 ${notes.length} 条`]
  const filmNotes = notes.filter((note) => note.kind === 'film')
  const decisionNotes = notes.filter((note) => note.kind === 'decision')
  const annotationNotes = notes.filter((note) => note.kind !== 'film' && note.kind !== 'decision')

  for (const note of filmNotes) {
    const follow = lastOwnerFollowup(note)
    let line = `整片：${noteWords(note)}`
    if (follow) line += followupLine(note, follow)
    if (note.image) line = withImageLine(line, store, film.id, note.image)
    if (follow && follow.image) line = withImageLine(line, store, film.id, follow.image)
    lines.push(line)
  }

  if (decisionNotes.length) {
    const items = decisionNotes.map((note, index) => {
      const num = circled(index + 1)
      const decision = note.decision || {}
      if (decision.final !== undefined) return `${num} 定稿 → ${decision.final}`
      const version = (versions || []).find((item) => item.label === decision.version)
      const question = version && Array.isArray(version.decide)
        ? version.decide.find((item) => item && item.id === decision.id)
        : null
      const original = question && atRound(question,decision.round || 1)
      const q = original?.q || decision.id || ''
      if ((original?.kind ?? question?.kind) === 'idea') {
        return `${num} ${note.comment || `${q}，按这个改`}`
      }
      return `${num} ${q} → ${decision.answer ?? ''}`
    })
    lines.push(`定了：${items.join('  ')}`)
  }

  if (annotationNotes.length) {
    lines.push('批注：')
    annotationNotes.forEach((note, index) => {
      const follow = lastOwnerFollowup(note)
      let line = `${index + 1}. ${detailPrefix(note)}：${noteWords(note)}`
      if (follow) line += followupLine(note, follow)
      if (note.image) line = withImageLine(line, store, film.id, note.image)
      if (follow && follow.image) line = withImageLine(line, store, film.id, follow.image)
      lines.push(line)
      if (note.kind === 'clay') lines.push(...clayLines(store, film.id, note))
      if (note.kind === 'camera') {
        const paths = cameraNotePaths(store, film.id, note)
        lines.push(`   机位：${JSON.stringify(note.camera)}`)
        lines.push(`   产物目录：${paths.dir}`)
        lines.push(`   补全提示词：${paths.prompt}`)
        lines.push(`   原画面：${paths.frame}`)
      }
    })
  }

  lines.push('先看带圈图再改。改完用 clapperboard_notes 逐条回：改了（在哪一版哪几镜）或没改（为什么）。')
  return lines.join('\n')
}

export async function sendDrafts(store, controller, filmId) {
  if (!controller) return { error: 'no_session_api' }
  if (!isId(filmId)) return { error: 'no_film' }
  return store.withFilmLock(filmId, async () => {
    const film = await store.getFilm(filmId)
    if (!film) return { error: 'no_film' }
    if (!film.session || !film.session.id) return { error: 'no_session' }
    const notes = await store.readNotes(filmId)
    const drafts = notes.filter((note) => note && note.state === 'draft')
    if (!drafts.length) return { error: 'nothing_to_send' }
    const versions = await store.readVersions(filmId)
    const text = composeMessage(store, film, versions, drafts)
    try {
      await promptToSession(controller, film.session.id, text)
    } catch {
      return { error: 'send_failed' }
    }
    const stamp = nowIso()
    const ids = new Set(drafts.map((note) => note.id))
    for (const note of notes) {
      if (note && ids.has(note.id)) {
        recordSend(note, stamp)
      }
    }
    await store.writeNotes(filmId, notes)
    await store.touchFilm(filmId)
    return { sent: drafts.length, session: { id: film.session.id, title: film.session.title || '' } }
  })
}

/** Folder name for a film title: invalid filename characters become spaces, duplicate names get " 2", " 3", … */
export function sanitizeFilmFolderName(title) {
  const cleaned = String(title ?? '')
    .replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80)
  return cleaned
}

import { recordSend } from './sent.js'
import { atRound } from './choice.js'

/** The folder note every director thread starts from. `root` is the films root (the threads' workspace): one uv cache there serves every film. */
export function agentsMarkdown(root) {
  const UV_CACHE_HINT = root ? join(root, '.uv-cache') : '$PWD/.uv-cache'
  return [
    '# Clapperboard',
    '',
    '这个文件夹是 Clapperboard。这里每一条对话线程是一部片的导演线程。',
    '',
    '- 开工先调用 `clapperboard_film`（不带参数），拿到这部片的名字和放文件的子目录。',
    '- 这部片的所有文件都放进那个子目录，不要写到别的片的目录或根上。',
    '- 按 `codetovideo` 技能做。',
    '- 技能只有插件包自带这一份：工具回包（`clapperboard_notes` 开头、`clapperboard_film` 带 `技能：` 那一行）给了 `SKILL.md` 的绝对路径，照它读；只用这一份，机器上别处同名的副本不要用，不要满盘搜。',
    '- 交片用 `clapperboard_publish`，看负责人意见用 `clapperboard_notes`；这两个工具都不用带片子 id。',
    '- 负责人在板子上留的意见会随他的消息一起进来。',
    '- 他的消息里 `clapperboard-note:…`、`clapperboard-cut:…`、`clapperboard-ask:…`、`clapperboard-story:…` 这样的一行是板子打的记号，不是技能名、文件名或命令：看到就调用 `clapperboard_notes`（`action: "list"`），它会给出这件事的原话、带圈的图和能照抄的命令。不要去翻存储目录、日志或插件源码找它。',
    '- 跑技能脚本（`uv run …`）之前先在同一条命令里设缓存目录：`export UV_CACHE_DIR="' + UV_CACHE_HINT + '"`。这里的沙箱不让写工作区以外的地方，不设会报 `Could not acquire lock … Operation not permitted`；这不是坏了，也不用申请更高权限。',
    '- 干活时让负责人看得到进度：开工、每出完一个镜头、开始合成、开始检查时各调用一次 `clapperboard_status`，`doing` 写一句不超过 20 字的白话（不带镜头号和术语，如「在出第 2 个镜头（共 5 个）」）。他等片的时候板子上只看得到这一句，不报就是一片空白。',
    '- 放到板子上给负责人看的每一句话（交片说明、回话、状态、问题）都是白话：他没做过视频。规矩只在技能目录的 `references/speak.md` 一处，第一次交片或回话前读；检查结果里不用他做决定、也没改变他看到的东西的不告诉他，要他定的事给能点的选项。他还没看过任何一版时，第一版合成好就先交到板上再接着检查（`references/first-cut.md`）。',
    '',
  ].join('\n')
}

// Folder notes earlier versions wrote, word for word. Plugin start replaces only these: a note he rewrote himself stays.
// The second one has the markers + uv cache note (before the skill-location rule); the third came before the rule
// to say what it is doing; the fourth is this version's predecessor.
function earlierNotes(root) {
  const UV_CACHE_HINT = root ? join(root, '.uv-cache') : '$PWD/.uv-cache'
  return [
    [
      '# Clapperboard',
      '',
      '这个文件夹是 Clapperboard。这里每一条对话线程是一部片的导演线程。',
      '',
      '- 开工先调用 `clapperboard_film`（不带参数），拿到这部片的名字和放文件的子目录。',
      '- 这部片的所有文件都放进那个子目录，不要写到别的片的目录或根上。',
      '- 按 `codetovideo` 技能做。',
      '- 交片用 `clapperboard_publish`，看负责人意见用 `clapperboard_notes`；这两个工具都不用带片子 id。',
      '- 负责人在板子上留的意见会随他的消息一起进来。',
      '',
    ].join('\n'),
    [
      '# Clapperboard',
      '',
      '这个文件夹是 Clapperboard。这里每一条对话线程是一部片的导演线程。',
      '',
      '- 开工先调用 `clapperboard_film`（不带参数），拿到这部片的名字和放文件的子目录。',
      '- 这部片的所有文件都放进那个子目录，不要写到别的片的目录或根上。',
      '- 按 `codetovideo` 技能做。',
      '- 交片用 `clapperboard_publish`，看负责人意见用 `clapperboard_notes`；这两个工具都不用带片子 id。',
      '- 负责人在板子上留的意见会随他的消息一起进来。',
      '- 他的消息里 `clapperboard-note:…`、`clapperboard-cut:…`、`clapperboard-ask:…`、`clapperboard-story:…` 这样的一行是板子打的记号，不是技能名、文件名或命令：看到就调用 `clapperboard_notes`（`action: "list"`），它会给出这件事的原话、带圈的图和能照抄的命令。不要去翻存储目录、日志或插件源码找它。',
      '- 跑技能脚本（`uv run …`）之前先在同一条命令里设缓存目录：`export UV_CACHE_DIR="' + UV_CACHE_HINT + '"`。这里的沙箱不让写工作区以外的地方，不设会报 `Could not acquire lock … Operation not permitted`；这不是坏了，也不用申请更高权限。',
      '',
    ].join('\n'),
    [
      '# Clapperboard',
      '',
      '这个文件夹是 Clapperboard。这里每一条对话线程是一部片的导演线程。',
      '',
      '- 开工先调用 `clapperboard_film`（不带参数），拿到这部片的名字和放文件的子目录。',
      '- 这部片的所有文件都放进那个子目录，不要写到别的片的目录或根上。',
      '- 按 `codetovideo` 技能做。',
      '- 技能只有插件包自带这一份：工具回包（`clapperboard_notes` 开头、`clapperboard_film` 带 `技能：` 那一行）给了 `SKILL.md` 的绝对路径，照它读；只用这一份，机器上别处同名的副本不要用，不要满盘搜。',
      '- 交片用 `clapperboard_publish`，看负责人意见用 `clapperboard_notes`；这两个工具都不用带片子 id。',
      '- 负责人在板子上留的意见会随他的消息一起进来。',
      '- 他的消息里 `clapperboard-note:…`、`clapperboard-cut:…`、`clapperboard-ask:…`、`clapperboard-story:…` 这样的一行是板子打的记号，不是技能名、文件名或命令：看到就调用 `clapperboard_notes`（`action: "list"`），它会给出这件事的原话、带圈的图和能照抄的命令。不要去翻存储目录、日志或插件源码找它。',
      '- 跑技能脚本（`uv run …`）之前先在同一条命令里设缓存目录：`export UV_CACHE_DIR="' + UV_CACHE_HINT + '"`。这里的沙箱不让写工作区以外的地方，不设会报 `Could not acquire lock … Operation not permitted`；这不是坏了，也不用申请更高权限。',
      '',
    ].join('\n'),
    // This version's predecessor (before the rule to speak plainly and to show the first cut before checking it).
    [
      '# Clapperboard',
      '',
      '这个文件夹是 Clapperboard。这里每一条对话线程是一部片的导演线程。',
      '',
      '- 开工先调用 `clapperboard_film`（不带参数），拿到这部片的名字和放文件的子目录。',
      '- 这部片的所有文件都放进那个子目录，不要写到别的片的目录或根上。',
      '- 按 `codetovideo` 技能做。',
      '- 技能只有插件包自带这一份：工具回包（`clapperboard_notes` 开头、`clapperboard_film` 带 `技能：` 那一行）给了 `SKILL.md` 的绝对路径，照它读；只用这一份，机器上别处同名的副本不要用，不要满盘搜。',
      '- 交片用 `clapperboard_publish`，看负责人意见用 `clapperboard_notes`；这两个工具都不用带片子 id。',
      '- 负责人在板子上留的意见会随他的消息一起进来。',
      '- 他的消息里 `clapperboard-note:…`、`clapperboard-cut:…`、`clapperboard-ask:…`、`clapperboard-story:…` 这样的一行是板子打的记号，不是技能名、文件名或命令：看到就调用 `clapperboard_notes`（`action: "list"`），它会给出这件事的原话、带圈的图和能照抄的命令。不要去翻存储目录、日志或插件源码找它。',
      '- 跑技能脚本（`uv run …`）之前先在同一条命令里设缓存目录：`export UV_CACHE_DIR="' + UV_CACHE_HINT + '"`。这里的沙箱不让写工作区以外的地方，不设会报 `Could not acquire lock … Operation not permitted`；这不是坏了，也不用申请更高权限。',
      '- 干活时让负责人看得到进度：开工、每出完一个镜头、开始合成、开始检查时各调用一次 `clapperboard_status`，`doing` 写一句不超过 20 字的白话（不带镜头号和术语，如「在出第 2 个镜头（共 5 个）」）。他等片的时候板子上只看得到这一句，不报就是一片空白。',
      '',
    ].join('\n'),
  ]
}

// Startup runs alongside film creation. Workspace callers already hold this lock.
export async function ensureRootAgents(store, { present = false } = {}) {
  if (present && store.withWorkspaceLock) return store.withWorkspaceLock(() => syncRootAgents(store, true))
  return syncRootAgents(store, present)
}

async function syncRootAgents(store, startup) {
  const path = join(store.filmsRoot, 'AGENTS.md')
  const content = agentsMarkdown(store.filmsRoot)
  let current = null
  try {
    current = await readFile(path, 'utf8')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  if (current === content) return false
  if (current !== null && !earlierNotes(store.filmsRoot).includes(current)) {
    if (startup && (!current.includes('不要去翻存储目录、日志或插件源码') || !current.includes('UV_CACHE_DIR') || !current.includes('别处同名的副本不要用'))) {
      console.warn('[clapperboard] 保留了自定义根目录 AGENTS.md，请核对是否已说明不要翻插件源码、用 UV_CACHE_DIR 指向工作区的 .uv-cache、技能只用工具回包那一条绝对路径（别处同名的副本不要用）。')
    }
    return false
  }
  await store.atomicWrite(path, content)
  return true
}

async function canonicalPath(path) {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

async function sameWorkspacePath(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  return (await canonicalPath(a)) === (await canonicalPath(b))
}

function workspaceInfo(ws, fallbackId = '') {
  if (!ws) return null
  const workspaceId = ws.workspaceId || ws.id || fallbackId
  if (!workspaceId) return null
  return {
    workspaceId,
    path: typeof ws.path === 'string' ? ws.path : '',
    title: typeof ws.title === 'string' ? ws.title : '',
  }
}

// DSH 0.4 moved a workspace's folder into the environment it owns; 0.3 has it on the workspace itself.
function withDirectory(registry, ws) {
  if (!ws || typeof ws.path === 'string' || !ws.defaultEnvironmentId) return ws
  let path = ''
  try { path = registry.environments.mainDirectory(ws.defaultEnvironmentId) || '' } catch { /* its folder is unknown: the id still stands */ }
  return { id: ws.id, title: ws.title, path }
}

function hasLookupById(workspaces, registry) {
  return Boolean(
    (registry && typeof registry.get === 'function')
    || (workspaces && typeof workspaces.get === 'function'),
  )
}

function hasLookupByPath(workspaces, registry) {
  return Boolean(
    (registry && typeof registry.resolveByPath === 'function')
    || (workspaces && typeof workspaces.resolveByPath === 'function'),
  )
}

async function lookupWorkspaceById(workspaces, registry, id) {
  if (!id) return null
  if (registry && typeof registry.get === 'function') {
    try {
      const found = withDirectory(registry, await registry.get(id))
      if (found) return found
    } catch { /* fall through to controller-side lookup */ }
  }
  if (workspaces && typeof workspaces.get === 'function') {
    try {
      const found = await workspaces.get(id)
      if (found) return found
    } catch { /* stale id */ }
  }
  return null
}

async function findWorkspaceByPath(workspaces, registry, path) {
  if (registry && typeof registry.resolveByPath === 'function') {
    try {
      const found = await registry.resolveByPath(path)
      if (found) return found
    } catch { /* missing path or unavailable */ }
  }
  if (workspaces && typeof workspaces.resolveByPath === 'function') {
    try {
      const found = await workspaces.resolveByPath(path)
      if (found) return found
    } catch { /* missing path or unavailable */ }
  }
  return null
}

/**
 * Ensure the single Clapperboard workspace for filmsRoot exists and is reused.
 * Serialized per store; the workspace id is persisted in `<store>/workspace.json`.
 */
export async function ensureFilmsWorkspace(store, workspaces, registry = null, options = {}) {
  return store.withWorkspaceLock(async () => {
    await mkdir(store.filmsRoot, { recursive: true })
    await ensureRootAgents(store)
    const path = store.filmsRoot
    let record = options.forceRefresh ? {} : await store.readWorkspaceRecord()
    let workspace = null
    const recordedId = typeof record.workspaceId === 'string' && record.workspaceId ? record.workspaceId : ''
    if (recordedId) {
      const recordPath = typeof record.path === 'string' ? record.path : ''
      if (recordPath && !(await sameWorkspacePath(recordPath, path))) {
        record = {}
      } else {
        const found = await lookupWorkspaceById(workspaces, registry, recordedId)
        if (found) {
          workspace = workspaceInfo(found, recordedId)
          if (workspace && workspace.path && !(await sameWorkspacePath(workspace.path, path))) {
            workspace = null
          }
        } else if (!hasLookupById(workspaces, registry) && hasLookupByPath(workspaces, registry)) {
          const byPath = await findWorkspaceByPath(workspaces, registry, path)
          const info = workspaceInfo(byPath)
          if (info && info.workspaceId === recordedId) workspace = info
        } else if (!hasLookupById(workspaces, registry) && !hasLookupByPath(workspaces, registry)) {
          workspace = { workspaceId: recordedId, path: recordPath || path, title: typeof record.title === 'string' ? record.title : '' }
        }
      }
    }
    if (!workspace) {
      const byPath = await findWorkspaceByPath(workspaces, registry, path)
      if (byPath) {
        workspace = workspaceInfo(byPath)
      } else {
        if (typeof workspaces.create !== 'function') throw new Error('no_workspace_api')
        const value = await workspaces.create({ path })
        const createdWorkspace = value && value.workspace ? value.workspace : value
        workspace = workspaceInfo(createdWorkspace)
        if (!workspace) throw new Error('workspace create returned no id')
      }
    }
    if (workspace.title !== 'Clapperboard' && workspaces && typeof workspaces.rename === 'function') {
      try {
        const renamed = await workspaces.rename({ workspaceId: workspace.workspaceId, title: 'Clapperboard' })
        const next = renamed && renamed.workspace ? renamed.workspace : renamed
        if (next && typeof next.title === 'string' && next.title) workspace.title = next.title
        else workspace.title = 'Clapperboard'
      } catch (error) {
        console.error('[clapperboard] workspace rename failed:', error)
      }
    }
    const nextRecord = { workspaceId: workspace.workspaceId, path }
    if (record.workspaceId !== nextRecord.workspaceId || record.path !== nextRecord.path) {
      await store.writeWorkspaceRecord(nextRecord)
    }
    return workspace
  })
}

export async function reserveFilmFolder(store, baseName) {
  await mkdir(store.filmsRoot, { recursive: true })
  for (let n = 1; n < 1000; n++) {
    const folder = n === 1 ? baseName : `${baseName} ${n}`
    const dir = join(store.filmsRoot, folder)
    try {
      await mkdir(dir)
      return { folder, dir }
    } catch (error) {
      if (error && error.code === 'EEXIST') continue
      throw error
    }
  }
  throw new Error('too_many_folders')
}

export function filmSessionApiError(controller, workspaces) {
  if (!controller) return 'no_session_api'
  if (!workspaces || typeof workspaces.create !== 'function') return 'no_workspace_api'
  return null
}

/**
 * Shared by film.new and film.copy: reserve the film's workspace folder and open
 * a director session titled `title` in the single Clapperboard workspace.
 */
export async function provisionFilmSession(store, controller, { title, baseName, workspaces, registry = null, existingDir = '' }) {
  let workspace
  try {
    workspace = await ensureFilmsWorkspace(store, workspaces, registry)
  } catch (error) {
    console.error('[clapperboard] film.new workspace failed:', error)
    return { error: 'session_failed' }
  }
  let workspaceId = workspace.workspaceId
  let reserved
  try {
    reserved = existingDir ? { dir: existingDir } : await reserveFilmFolder(store, baseName)
  } catch (error) {
    console.error('[clapperboard] film folder failed:', error)
    return { error: 'session_failed' }
  }
  const { folder, dir } = reserved
  // Never clean up a pre-existing project when opening a new chat fails.
  const discard = () => !existingDir && rm(dir, { recursive: true, force: true }).catch(() => {})
  let created
  try {
    created = await controller.create({ workspaceId })
  } catch (error) {
    console.error('[clapperboard] film.new session failed:', error)
    try {
      const refreshed = await ensureFilmsWorkspace(store, workspaces, registry, { forceRefresh: true })
      workspaceId = refreshed.workspaceId
      created = await controller.create({ workspaceId })
    } catch (retryError) {
      console.error('[clapperboard] film.new workspace/session retry failed:', retryError)
      await discard()
      return { error: 'session_failed' }
    }
  }
  const sessionId = created && (created.sessionId || created.id)
  if (!sessionId) {
    await discard()
    return { error: 'session_failed' }
  }
  let sessionTitle = title
  try {
    const renamed = await controller.rename({ sessionId, title })
    if (renamed && typeof renamed.title === 'string' && renamed.title) sessionTitle = renamed.title
  } catch (error) {
    console.error('[clapperboard] film.new session rename failed:', error)
    await discard()
    return { error: 'session_failed' }
  }
  try {
    const found = await findSession(controller, sessionId)
    if (found && found.title) sessionTitle = found.title
  } catch { /* keep the title rename returned */ }
  return { folder, dir, session: { id: sessionId, title: sessionTitle } }
}

export async function filmNew(store, controller, body, workspaces = null, registry = null) {
  const apiError = filmSessionApiError(controller, workspaces)
  if (apiError) return { error: apiError }
  const input = body || {}
  if (typeof input.title !== 'string' || !input.title.trim()) return { error: 'bad_body' }
  const title = input.title.trim()
  if (input.say !== undefined && input.say !== null && typeof input.say !== 'string') return { error: 'bad_body' }
  const say = typeof input.say === 'string' && input.say.trim() ? input.say : ''
  const existing = await store.listFilms()
  const id = newFilmId(new Set(existing.map((film) => film.id)))
  const baseName = sanitizeFilmFolderName(title) || id
  const provisioned = await provisionFilmSession(store, controller, { title, baseName, workspaces, registry })
  if (provisioned.error) return provisioned
  const { folder, dir: filmDir, session } = provisioned
  const stamp = nowIso()
  const film = {
    id,
    title,
    folder,
    dir: filmDir,
    session,
    state: 'active',
    created: stamp,
    updated: stamp,
  }
  const saved = await store.createFilm(film)
  if (saved.error) {
    await rm(filmDir, { recursive: true, force: true }).catch(() => {})
    return saved
  }
  if (say) {
    try {
      await promptToSession(controller, session.id, say)
    } catch {
      return { error: 'send_failed', film }
    }
  }
  return { film }
}
