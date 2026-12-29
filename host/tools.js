import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { budgetLine, readBudget } from './budget.js'
import { addCards } from './cards.js'
import { readAcks } from './acks.js'
import { findSession, sessionTakenMessage } from './director.js'
import { addIdea, withdrawIdea } from './ideas.js'
import { failedFilmIds } from './migrate.js'
import { ownerWords, plainReminder, versionWords } from './plain.js'
import { publishDelivery } from './publish.js'
import { collectTaste, reactionsTextForVersion } from './reactions.js'
import { collectLockState } from './references.js'
import { syncLocks } from './locks.js'
import { transferLines } from './study-plan.js'
import { sentView } from './sent.js'
import { directorPlan } from './series.js'
import { currentStudy, directorStudy, studyParameters } from './study.js'
import { expandHome, filmNames, isId, nowIso, storageKey, textNoteWords } from './store.js'
import { readCut } from './cut.js'
import { readShelf } from './shelf.js'
import { addSampleWall, listSamples } from './samples.js'
import { cameraNotePaths } from './recam.js'
import { clayLines } from './clay.js'
import { layerLines } from './layers.js'
import { setStatus } from './status.js'
import { noteTool, toolSay } from './work.js'
import { addStory, readStoryDoc, storyArrangementText } from './story.js'
import { reconcileBeforeWrite, reconcileFilm } from './thread.js'
import { buildFilmRows } from './views.js'

const output = {
  schema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false,
  },
  render: (_args, value) => [{ type: 'text', text: String(value && value.text || '') }],
}

function slugFromTitle(title) {
  const base = String(title || '').toLowerCase().trim()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64)
  return isId(base) ? base : ''
}

function uniqueFilmId(base, taken) {
  if (!taken.has(base)) return base
  for (let i = 2; i < 100; i++) {
    const candidate = `${base.slice(0, 60)}-${i}`
    if (!taken.has(candidate)) return candidate
  }
  return `film-${Date.now().toString(36)}`
}

const NO_BOUND_FILM = '没找到当前会话绑定的片子：在片库里新开一部片，或先用 clapperboard_film register 把片子绑到这个会话。'

/**
 * The skill directory inside the plugin package. Every absolute path this file hands to a
 * director (docs, scripts, SKILL.md) goes through skillFile(); nothing is hardcoded or guessed.
 */
const SKILL_DIR = fileURLToPath(new URL('../skill', import.meta.url))

export function skillFile(relative) {
  return join(SKILL_DIR, relative)
}

const SKILL_LOCATION = `技能：${skillFile('SKILL.md')}（只用这一份，机器上别处同名的副本不要用，不要满盘搜）`

/** The one page that says how to talk to the owner; every tool that puts words in front of him points here. */
const SPEAK_DOC = skillFile('references/speak.md')
const SPEAK_RULE = `Words the owner sees must be plain Chinese with no inside words (rules and a word table: ${SPEAK_DOC}).`

function withReminder(text, words) {
  const reminder = plainReminder(words, SPEAK_DOC)
  return reminder ? `${text}\n${reminder}` : text
}

function shellArg(value) {
  const text = String(value)
  return /^[A-Za-z0-9_/.:@%+=,-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/** Standalone `uv run --script` prefix with the one uv cache the director's sandbox may write. */
function uvRun(filmsRoot) {
  return `${filmsRoot ? `UV_CACHE_DIR=${shellArg(join(filmsRoot, '.uv-cache'))} ` : ''}uv run --script`
}

/** Next free version label after the latest one (v3 → v4, v04r → v05); the director may still pick another. */
function nextVersionLabel(versions) {
  const taken = new Set(versions.map((version) => storageKey(String(version?.label || ''))))
  const latest = versions.length ? String(versions[versions.length - 1].label || '') : ''
  const match = /^([a-z]*)(\d+)/i.exec(latest)
  const prefix = match ? match[1] : 'v'
  const width = match ? match[2].length : 2
  let n = BigInt(match ? match[2] : versions.length)
  for (let attempt = 0; attempt < 100; attempt++) {
    const label = `${prefix}${String(++n).padStart(width, '0')}`
    if (!isId(label)) break // Carry would exceed the 64-character limit.
    if (!taken.has(storageKey(label))) return label
  }
  // At least one of these taken.size + 1 distinct short names must be free.
  for (let i = 1; i <= taken.size + 1; i++) {
    const label = `v${String(i).padStart(2, '0')}`
    if (!taken.has(label)) return label
  }
}

// Old versions kept neither the UI cut nor the sidecar. Recognize the default
// uiframe title band, not arbitrary clickable text or a generic form gate.
async function cutNeedsReframe(store, filmId, versions, cut) {
  const clips = Array.isArray(cut.clips) ? cut.clips : []
  const labels = new Set([cut.base, ...clips.map(c => c?.version).filter(Boolean)])
  async function marked(id, version) {
    if (!version) return false
    if (version.burnedProgress || version.gates?.some(g => /进度线|uiframe/i.test(`${g.name} ${g.line}`))) return true
    const doc = await store.readShots(id, version.label)
    return doc?.size?.[0] === 1920 && doc.size[1] === 1080 && doc.shots?.some(s => s.texts?.some(t => {
      const [x, y, , h] = t.box || []
      return Math.abs(x * 1920 - 64) <= 10 && y * 1080 >= 957 && (y + h) * 1080 <= 1059
    }))
  }
  for (const version of versions) {
    if (labels.has(version.label) && await marked(filmId, version)) return true
  }
  const shelf = new Set(clips.map(c => c?.shelf).filter(Boolean))
  if (shelf.size) {
    for (const { id, from } of await readShelf(store)) {
      if (!shelf.has(id) || !from?.created || (await store.getFilm(from.film))?.created !== from.created) continue
      if (await marked(from.film, (await store.readVersions(from.film)).find(v => v.label === from.version))) return true
    }
  }
  return false
}

/**
 * Standalone shell lines for a sent cut. Do not inherit a previous shell's working directory or variables.
 * Each sets the uv cache the director's sandbox may write (the same one the folder note names), so it runs as copied.
 */
async function cutCommands(cut, film, filmId, label, store, versions) {
  const dir = film && typeof film.dir === 'string' && film.dir.trim() ? expandHome(film.dir.trim()) : ''
  const spliceDoc = skillFile('references/splice.md')
  if (!isAbsolute(dir)) {
    return { instruction: `先在本片导演会话用 clapperboard_film（action=register，id=${filmId}，dir=工作区内本片独占子目录的绝对路径）登记，再取 clapperboard_notes（action=list）；拼接单照 ${spliceDoc} 做。` }
  }
  if (await cutNeedsReframe(store, filmId, versions, cut)) {
    // A new cut sheet is written by hand here, so say what the base was: without it the checks judge a fast promo.
    const { kind, black } = (await store.readShots(filmId, cut.base)) || {}
    const kept = kind ? `新版剪辑表顶层照底版写 "kind": "${kind}"${black ? `、"black": ${JSON.stringify(black)}` : ''}，界面镜照旧标 ui: true；漏了，检查会按快剪片判。` : ''
    return { instruction: `照 ${spliceDoc} 核对。来源可能烧有全片进度线，不能直接切拼成片。回原素材按新顺序、时长和停顿重新套框、重新合成并查形式锁（${skillFile('references/ui-frame.md')} §1–2）；按 ${cut.edlPath} 做，交片带 --base ${cut.base} --cut-id ${cut.id} 和新版剪辑表。${kept}` }
  }
  const { filmsRoot } = store
  const baseVersion = versions.find(v => v.label === cut.base)
  const baseShots = baseVersion && (!baseVersion.size || !baseVersion.fps) ? await store.readShots(filmId, cut.base) : null
  const path = (name) => join(dir, name)
  const at = (name) => shellArg(path(name))
  const uv = uvRun(filmsRoot)
  const video = at(`out/${label}.mp4`)
  const timeline = at(`out/timeline_${label}.json`)
  const base = typeof cut.base === 'string' && cut.base ? ` --base ${shellArg(cut.base)}` : ''
  const delivery = path(`out/delivery_${label}.json`)
  const gates = at(`study/gates_${label}`)
  // Match the EDL defaults in cut.js, not check.py's default 1080p at 24fps.
  const fps = Number(baseVersion?.fps) || Number(baseShots?.fps) || 24
  const size = baseVersion?.size || baseShots?.size || []
  const target = `--size ${Number(size[0]) || 1920}x${Number(size[1]) || 1080} --fps ${fps} --dur ${Number(cut.frames) / fps}`
  const render = `${uv} ${shellArg(skillFile('scripts/splice.py'))} --edl ${shellArg(cut.edlPath)} --out ${video} --timeline-out ${timeline} --report ${at(`study/splice_${label}.json`)}`
  return {
    // Three separate lines, never chained: how the sound is laid is decided between the preview and the render.
    preview: `${render} --dry-run`,
    render,
    // Only for a film whose whole sound is one score: the base cut's sound runs through unchanged, so the music
    // does not jump at the new cuts. On a film with sound that belongs to its shots it would put one shot's line
    // under another shot's picture, which is why it is not the default and not the first line.
    renderScore: `${render} --score-continuous`,
    // Preserve each exit status without pipefail. Only a verdict of FAIL explains exit 1.
    check: '(' + [
      `g=${gates}; mkdir -p "$g" || exit 1; bad=0`,
      `run() { s=$1; shift; ${uv} ${shellArg(skillFile('scripts'))}/"$s" ${video} --timeline ${timeline} "$@"; }`,
      'gate() { f="$g/${1%.py}.txt"; rc=0; run "$@" >"$f" 2>&1 || rc=$?; cat "$f" || bad=1; '
        + '[ "$rc" = 0 ] && grep -Eq "^结果：(PASS|全部通过)" "$f" && return 0; '
        + '[ "$rc" = 1 ] && grep -Eq "^结果：.*FAIL" "$f" && return 0; '
        + 'bad=1; echo "$1 检查异常 (exit $rc)：请查 $f" >&2; '
        + 'if grep -q 结果： "$f"; then printf "\\n结果：运行异常\\n" >>"$f"; fi; }',
      `gate check.py ${target}`,
      'gate motion.py --out "$g/motion.md"',
      'gate halfcut.py',
      'run seams.py --out "$g/seams.md" || { echo "seams.py 报告失败 (exit $?)" >&2; bad=1; }',
      'exit "$bad"',
    ].join('; ') + ')',
    deliver: `${uv} ${shellArg(skillFile('scripts/deliver.py'))} ${video} --film ${shellArg(filmId)} --label ${label}${base} --timeline ${timeline} --cut-id ${shellArg(cut.id)} --gates ${gates} -o ${shellArg(delivery)}`,
    publish: `然后 clapperboard_publish（delivery=${delivery}）`,
  }
}

async function filmBoundToSession(store, exec) {
  const sessionId = exec && exec.agent && exec.agent.id ? String(exec.agent.id) : ''
  if (!sessionId) return null
  const films = (await store.listFilms())
    .filter((film) => film && film.session && film.session.id === sessionId)
    .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))
  // An archived film keeps its old session for history; the session's current film is the one not archived.
  return films.find((film) => film.state !== 'archived') || films[0] || null
}

function explicitFilmId(value) {
  if (value === undefined || value === null || value === '') return ''
  return String(value)
}

async function resolveSession(controller, requested, exec, existingFilm) {
  let sessionId = null
  if (requested !== undefined && requested !== null && requested !== '') {
    sessionId = String(requested)
  } else if (exec && exec.agent && exec.agent.id) {
    sessionId = String(exec.agent.id)
  }
  if (!sessionId) {
    if (existingFilm) return { session: existingFilm.session || null }
    return { session: null }
  }
  if (!isId(sessionId)) return { error: `session 要是会话 id（字母数字和 . _ -），给的 ${sessionId} 不合法。` }
  if (controller) {
    let found = null
    try { found = await findSession(controller, sessionId) } catch { found = null }
    if (!found) return { error: `会话 ${sessionId} 不存在，先在 DSH 会话列表里核对会话 id 再登记。` }
    return { session: { id: sessionId, title: found.title || '' } }
  }
  const existingTitle = existingFilm && existingFilm.session && existingFilm.session.id === sessionId
    ? (existingFilm.session.title || '')
    : ''
  return { session: { id: sessionId, title: existingTitle } }
}

function shotText(note) {
  if (!note.shot) return '—'
  const index = note.shot.index !== undefined ? `（第 ${note.shot.index} 镜）` : ''
  return `${note.shot.id}${index}`
}

function shotPhrase(shot) {
  if (!shot || shot.id === undefined || shot.id === null || shot.id === '') return ''
  const index = shot.index !== undefined ? `（第 ${shot.index} 镜）` : ''
  return `镜头 ${shot.id}${index}`
}

function threadText(store, filmId, thread, fallbackShot) {
  if (!Array.isArray(thread) || thread.length === 0) return '无'
  return thread.map((entry) => {
    let line = `${entry.by || '?'}`
    if (entry.version) line += ` ${entry.version}`
    if (entry.at) line += ` ${entry.at}`
    if (entry.by === 'owner') {
      const phrase = shotPhrase(entry.shot || fallbackShot)
      if (phrase) line += ` · ${phrase}`
    }
    line += `：${entry.text || ''}`
    if (entry.frame !== undefined && entry.frame !== null) line += `（帧 ${entry.frame}）`
    if (entry.answer) {
      line += `［${entry.answer.verdict || ''}`
      if (entry.answer.version) line += ` · ${entry.answer.version}`
      if (Array.isArray(entry.answer.shots) && entry.answer.shots.length) line += ` · 镜头 ${entry.answer.shots.join('、')}`
      line += '］'
    }
    if (entry.image) line += ` 带圈图 ${store.imageAbs(filmId, entry.image)}`
    return line
  }).join('\n    ')
}

/** Next steps from skill/references/recam.md after the Host has already run depth.py and recam.py. */
function cameraGuidance(store, film, filmId, note, paths) {
  const recamDoc = skillFile('references/recam.md')
  const refVideoDoc = skillFile('references/reference-video.md')
  const rid = typeof note.recam === 'string' && note.recam ? note.recam : ''
  const task = `recam-${rid || note.id}`
  const reproj = join(paths.dir, 'reproj.png')
  const recipe = `refs 依次用 ${reproj}（重投影图）、${paths.frame}（原画面），prompt 用 ${paths.prompt} 的全文`
  const handoff = `补全图回来后用 clapperboard_idea 交回「现在这样 / 新角度」，负责人点「试试」后才拿它当首帧重拍（首帧用这张干净画面，提示词里打开固定机位，见 ${refVideoDoc}）。`
  const dir = film && typeof film.dir === 'string' && film.dir.trim() ? expandHome(film.dir.trim()) : ''
  if (!isAbsolute(dir)) {
    return `  照 ${recamDoc} 做：后台已经跑过 depth.py 和 recam.py；本片还没登记工作目录（dir）：先在本片导演会话用 clapperboard_film（action=register，id=${filmId}，dir=工作区内本片独占子目录的绝对路径）登记，再在项目 jobs.json 里加一个 img.ref 任务 ${task}（${recipe}），照 recam.md 第 3 步跑 gen.py；${handoff}`
  }
  const jobs = join(dir, 'jobs.json')
  const uv = uvRun(store.filmsRoot)
  const genArgs = `${shellArg(skillFile('scripts/gen.py'))} ${shellArg(dir)} ${shellArg(jobs)} ${shellArg(task)}`
  return [
    `  照 ${recamDoc} 做：后台已经跑过 depth.py 和 recam.py；在 ${jobs} 里加一个 img.ref 任务 ${task}：${recipe}；${handoff}`,
    `  补全先看路由：${uv} ${genArgs} --dry-run`,
    `  补全：${uv} ${genArgs}`,
  ].join('\n')
}

/** A frame note made by picking on a sample wall ("照这个来：…"), found by wall noteId or its wording. */
function samplePickOf(note, sampleByNote) {
  if (!note || note.kind !== 'frame') return null
  const wall = sampleByNote instanceof Map ? sampleByNote.get(note.id) : null
  if (wall) return wall
  const comment = typeof note.comment === 'string' ? note.comment.trim() : ''
  if (/^照这个来：/.test(comment) || /^介于 .+ 和 .+ 之间$/.test(comment)) return { kind: '', items: [] }
  return null
}

function sampleGuidance(note, sampleByNote) {
  const wall = samplePickOf(note, sampleByNote)
  if (!wall) return ''
  const items = Array.isArray(wall.items) ? wall.items : []
  const audioOnly = items.length > 0 && items.every((item) => item && item.type === 'audio')
  if (audioOnly && /配乐|音乐|曲子|旋律|声音|音频/.test(String(wall.kind || ''))) {
    return `  照 ${skillFile('references/music.md')} 把选中的这条声音小样用进片子（量结构、按锚点对时、小样本身也过响度门）。`
  }
  return `  照 ${skillFile('references/probing.md')}「他点了之后怎么用」做：选中的样子把那张图实际用的样子句定为整片画风句，后面每一镜的提示词都逐字带上；介于两张之间就照中间步固化，没被选中的样子丢掉；参考片四张卡照卡里的数写进 FORM.md / form_check.py / 剪辑表。`
}

function noteText(store, filmId, note, shotsDoc = null, context = {}) {
  const words = note.kind === 'mark' && !note.comment
    ? '看的时候在这里点了一下，没说话'
    : note.kind === 'text'
      ? textNoteWords(note, shotsDoc)
      : note.comment
  const lines = [
    `- ${note.id} · ${note.version} · 镜头 ${shotText(note)} · 帧 ${note.frame !== undefined && note.frame !== null ? note.frame : '—'}${note.tc ? `（${note.tc}）` : ''}${note.kind === 'spoken' ? ' · 口头' : ''}`,
    `  原话：「${words}」`,
    `  带圈图：${note.image ? store.imageAbs(filmId, note.image) : '无'}`,
    ...(note.renderMismatch ? [`  注意：这条写在旧版成片上，帧号可能已经对不上，${note.image ? '先看原来的带圈图确认画面' : '请先核对旧版画面'}。`] : []),
    `  thread：${threadText(store, filmId, note.thread, note.shot)}`,
  ]
  // 「不行，我来圈」 on one of the director's own lines: the circle is his answer to that line, not a new subject.
  for (const ack of Array.isArray(context.acks) ? context.acks : []) {
    if (!ack || ack.state !== 'noted' || ack.note !== note.id || typeof ack.say !== 'string' || !ack.say) continue
    const shots = Array.isArray(ack.shots) && ack.shots.length ? `，镜头 ${ack.shots.join('、')}` : ''
    lines.push(`  这条是对你在 ${ack.version} 说的「${ack.say}」${shots}回的「不行」：他认为那一处还没改对，照这条原话和带圈图接着改那一处。`)
  }
  if (note.kind === 'decision') lines.push(`  决定：${JSON.stringify(note.decision)}`)
  if (note.kind === 'clay') lines.push(...clayLines(store, filmId, note))
  if (note.kind === 'camera') {
    const paths = cameraNotePaths(store, filmId, note)
    lines.push(`  机位：${JSON.stringify(note.camera)}`)
    lines.push(`  产物目录：${paths.dir}`)
    lines.push(`  补全提示词：${paths.prompt}`)
    lines.push(`  原画面：${paths.frame}`)
    lines.push(cameraGuidance(store, context.film, filmId, note, paths))
  }
  if (note.answer) {
    lines.push(`  最新回话：${note.answer.verdict}${note.answer.text ? `：${note.answer.text}` : ''}${note.answer.version ? `（${note.answer.version}）` : ''}`)
  }
  const guidance = note.kind === 'camera' ? '' : sampleGuidance(note, context.sampleByNote)
  if (guidance) lines.push(guidance)
  return lines.join('\n')
}

export function createTools({ store, getController, ready = Promise.resolve(), models, extras, taste }) {
  const filmTool = {
    name: 'clapperboard_film',
    description: [
      'Clapperboard film library. Call with no arguments to get the film bound to the calling session: its title and the absolute subdirectory under the Clapperboard folder where all files for this film must go.',
      'action=list returns every film id, title, bound director session, latest version and note counts.',
      'action=layers reads one version from the idea down: the brief, then for each shot its line, the picture it was filmed after and its white model, with the file each is in. Read it before remaking a shot or taking over a film.',
      'action=register adds a film (title, dir, optional id, optional session); if id already exists it only updates title / dir / session.',
      'Session defaults to the session calling this tool.',
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'register', 'layers'], description: 'Omit to get the film bound to the calling session.' },
        title: { type: 'string', description: 'register: film title.' },
        dir: { type: 'string', description: 'register: absolute path of the director working directory (may be empty).' },
        id: { type: 'string', description: 'register: optional film id (lowercase letters, digits, . _ -). layers: film id; omit for the bound film.' },
        version: { type: 'string', description: 'layers: version label; omit for the latest.' },
        session: { type: 'string', description: 'register: director session id; omit to bind the calling session.' },
      },
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: (args) => !args || !args.action || args.action === 'list' || args.action === 'layers',
    async execute(args, exec) {
      await ready
      const a = args || {}
      if (!a.action) {
        const bound = await filmBoundToSession(store, exec)
        const abilities = models && await models.summary()
        if (!bound) return { text: abilities ? `${NO_BOUND_FILM}\n${abilities}` : NO_BOUND_FILM }
        const lines = [
          '当前会话的片子：',
          `title：${bound.title}`,
          `dir：${bound.dir || ''}`,
        ]
        if (bound.folder) lines.push(`folder：${bound.folder}`)
        lines.push(`这部片的所有文件都放进 ${bound.dir || 'dir 指向的子目录'}`)
        const money = budgetLine(await readBudget(bound))
        if (money) lines.push(money)
        lines.push(SKILL_LOCATION)
        if (taste) lines.push(await taste.forDirector())
        if (abilities) lines.push(abilities)
        if (extras) lines.push(await extras.forDirector())
        await reconcileFilm(store, getController(), bound.id)
        const refs = []
        const snapshot = await syncLocks(store, bound.id, refs).catch(() => {
          refs.length = 0
          lines.push('定稿信息未能同步到片目录，先不要外发素材或提交任务。')
        })
        const { assets } = snapshot || await collectLockState(store, bound.id, refs)
        lines.push('', '认可过的画面（后面每一镜都拿这些当参考）：')
        if (refs.length) {
          for (const ref of refs) {
            const asset = assets.find(a => a.path === ref.path)
            const traits = asset?.traits?.length ? `（特征：${asset.traits.join('、')}）` : ''
            lines.push(`- ${ref.about}：${ref.path}${traits}${asset?.private ? '（私密图，仅限本地，不可外发）' : ''}`)
          }
        } else {
          lines.push('- （还没有）')
        }
        const transfer = snapshot ? snapshot.transfer : (await currentStudy(store, bound.id).catch(() => null))?.director?.transfer
        if (transfer) lines.push(...transferLines({ director: { transfer } }))
        const marked = await collectTaste(store)
        lines.push('', '他的口味（最近的多来点、少来点，各最多 20 条）：')
        const formatTaste = (entries, label) => {
          lines.push(`${label}：`)
          if (!entries.length) {
            lines.push('- （没有）')
            return
          }
          for (const entry of entries) {
            const desc = entry.description ? `「${entry.description}」` : ''
            lines.push(`- 《${entry.filmTitle}》镜头 ${entry.shot}${desc}：${entry.thumbPath}`)
          }
        }
        formatTaste(marked.more, '多来点')
        formatTaste(marked.less, '少来点')
        return { text: lines.join('\n') }
      }
      if (a.action === 'list') {
        const films = await buildFilmRows(store, getController(), await store.listFilms())
        if (!films.length) return { text: '还没有片子。' }
        return {
          text: films.map((film) => {
            const director = film.director ? (film.director.title || film.director.id) : '未绑定'
            const latest = film.latest ? film.latest.label : '—'
            return `- ${film.id}：${film.title}｜导演 ${director}｜最新 ${latest}｜待改 ${film.counts.sent} · 等你看 ${film.counts.review} · 过了 ${film.counts.passed}`
          }).join('\n'),
        }
      }
      if (a.action === 'layers') {
        const film = a.id ? await store.getFilm(String(a.id)) : await filmBoundToSession(store, exec)
        if (!film) return { text: a.id ? `没有这部片：${a.id}。用 clapperboard_film list 看真实片子 id。` : NO_BOUND_FILM }
        const labels = (await store.readVersions(film.id)).filter((version) => version?.video).map((version) => String(version.label))
        const label = a.version ? String(a.version) : labels.at(-1)
        if (!label) return { text: '这部片还没有交过版本，想法在 dir 里的 BRIEF.md。' }
        if (!labels.includes(label)) return { text: `没有 ${label} 这一版，现有：${labels.join('、')}。` }
        return { text: (await layerLines(store, film, label)).join('\n') }
      }
      if (a.action === 'register') {
        const controller = getController()
        const explicitId = a.id !== undefined && a.id !== null && a.id !== '' ? String(a.id) : null
        if (explicitId && !isId(explicitId)) {
          return { text: 'id 要匹配 ^[a-z0-9][a-z0-9._-]{0,63}$（字母数字开头，可含 . _ -），改好再登记。' }
        }
        const existing = explicitId ? await store.getFilm(explicitId) : null
        const title = a.title !== undefined && a.title !== null ? String(a.title).trim() : ''
        const dirInput = a.dir !== undefined && a.dir !== null ? String(a.dir).trim() : undefined
        if (dirInput && !isAbsolute(dirInput)) {
          return { text: 'dir 要给导演工作目录的绝对路径（或留空），改好再登记。' }
        }
        if (existing) {
          const patch = {}
          if (title) patch.title = title
          if (dirInput !== undefined) patch.dir = dirInput
          const sessionResult = await resolveSession(controller, a.session, exec, existing)
          if (sessionResult.error) return { text: sessionResult.error }
          const nextSession = sessionResult.session || null
          if (nextSession && nextSession.id !== (existing.session && existing.session.id)) {
            const owner = await store.sessionOwner(nextSession.id, existing.id)
            if (owner) return { text: sessionTakenMessage(owner) }
          }
          if (sessionResult.session !== undefined) patch.session = sessionResult.session
          if (existing.state !== 'archived') patch.expectedSession = existing.session?.id ?? null
          const updated = await store.updateFilm(existing.id, patch)
          if (updated?.error === 'session_taken') return { text: sessionTakenMessage(updated.owner) }
          if (!updated || updated.error) return { text: '片子已变化，请先刷新片库再登记。' }
          if (patch.dir) await syncLocks(store, updated.id).catch(() => {})
          const director = updated.session ? `（导演 ${updated.session.title || updated.session.id}）` : '（未绑定导演）'
          return { text: `已更新片子 ${updated.id}：${updated.title}${director}。` }
        }
        if (!title) return { text: 'register 要给片名 title（dir 是导演工作目录，可空）。' }
        const films = await store.listFilms()
        const taken = new Set((await filmNames(store.root, films)).map(storageKey))
        for (const reserved of await failedFilmIds(store)) {
          if (explicitId && storageKey(explicitId) === storageKey(reserved)) return { text: `旧片 ${reserved} 尚未迁移成功，旧资料仍在原处。请先修复并重启，或换一个 id 登记新片。` }
          taken.add(storageKey(reserved))
        }
        if (explicitId && taken.has(storageKey(explicitId))) return { text: `片子 ${explicitId} 的目录已被占用，请换一个 id 登记。` }
        let id = explicitId || slugFromTitle(title) || 'film-' + Date.now().toString(36)
        if (!explicitId) id = uniqueFilmId(id, taken)
        const sessionResult = await resolveSession(controller, a.session, exec, null)
        if (sessionResult.error) return { text: sessionResult.error }
        if (sessionResult.session) {
          const owner = await store.sessionOwner(sessionResult.session.id)
          if (owner) return { text: sessionTakenMessage(owner) }
        }
        const stamp = nowIso()
        const film = {
          id,
          title,
          dir: dirInput || '',
          session: sessionResult.session || null,
          state: 'active',
          created: stamp,
          updated: stamp,
        }
        const saved = await store.createFilm(film)
        if (saved.error === 'session_taken') return { text: sessionTakenMessage(saved.owner) }
        if (saved.error) return { text: `片子 ${id} 已经登记过。` }
        const director = film.session ? `（导演 ${film.session.title || film.session.id}）` : '（未绑定导演）'
        return { text: `已登记片子 ${film.id}：${film.title}${director}。` }
      }
      return { text: '未知 action，用 list 或 register。' }
    },
  }

  const publishTool = {
    name: 'clapperboard_publish',
    description: [
      'Deliver one version of a registered Clapperboard film from a delivery JSON file (produced by the codetovideo deliver step).',
      'Include clay as a map from shot id to scene JSON path, relative to the delivery file or absolute.',
      'Validates the video and shot table (frame counts within 1), copies the share cut into Clapperboard media, writes the shot table and version, and records each answers[] reply back onto its note.',
      'Same label with a different file is rejected: use a new version label. Missing video on a migrated version is the one exception that may be backfilled.',
      'film is optional when this session is the film\'s bound director session; film in the delivery JSON may also be omitted then.',
      'The same label with the same video file may be delivered again to correct its words or to add the check results after a first-look delivery.',
      SPEAK_RULE,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        film: { type: 'string', description: 'Film id from clapperboard_film list; omit to use the film bound to the calling session.' },
        delivery: { type: 'string', description: 'Absolute path to the delivery JSON file.' },
      },
      required: ['delivery'],
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const a = args || {}
      let filmId = explicitFilmId(a.film)
      if (!filmId) {
        const bound = await filmBoundToSession(store, exec)
        if (!bound) return { text: NO_BOUND_FILM }
        filmId = bound.id
      }
      const result = await publishDelivery(store, filmId, a.delivery, getController())
      if (result.error) return { text: `没交成：${result.message}` }
      let summary = `已交片 ${result.film} · ${result.label}：${result.shotCount} 镜 / ${result.frames} 帧`
      if (result.base) {
        const diff = Array.isArray(result.diff) ? result.diff : []
        summary += `；备选和 ${result.base} 差 ${diff.length} 镜${diff.length ? `（${diff.join('、')}）` : ''}`
      }
      if (result.answers) summary += `；回了 ${result.answers} 条批注`
      summary += '。'
      if (result.checking) summary += '这一版标着「导演还在检查」：现在接着检查；检查完没有要改的，用同一个版本号、同一个成片带上检查结果再交一次，标记就去掉；有要改的，改好交下一版并说明改了什么。'
      // Without a white model he can only talk about a shot; said here because this is the moment there is time to make one.
      const shots = (await store.readShots(result.film, result.label).catch(() => null))?.shots || []
      const acted = shots.some((shot) => shot.clay) ? [] : shots.filter((shot) => shot.motion === 'model').map((shot) => shot.id)
      if (acted.length) summary += `\n这一版还没有白模，他只能看，不能动手摆。先做这一步，再做别的：${acted.join('、')} 里有人走动或有运镜的，照 ${skillFile('references/clay.md')}「给一镜搭白模」的三条命令补上，用 deliver.py --clay-only 同一个版本号交，片子不变（写法见 ${skillFile('references/first-cut.md')} 第 3 节）。脸部特写和产品微距不用补，算不出来的先放下。`
      if (result.unnamed?.length) summary += `\n${result.unnamed.join('、')} 照哪张图拍的没认出来，素材剪过或合成过，对不上生成记录。在剪辑表这一镜里写 picture（那张分镜图或首帧图的路径），用同一个版本号、同一个成片再交一次，以后改这一镜才找得到长相。只凭文字拍的不用管。`
      let delivered = null
      try { delivered = (await store.readVersions(result.film)).find((version) => version && version.label === result.label) } catch { /* the reminder is only a courtesy */ }
      return { text: withReminder(summary, versionWords(delivered)) }
    },
  }

  const notesTool = {
    name: 'clapperboard_notes',
    description: [
      'Read the owner\'s Clapperboard review notes on a film (frame-accurate comments with circled frame JPGs).',
      'action=list returns notes (default state=sent, i.e. still to fix; pass state; film is optional and defaults to the film bound to this session), including id, version, shot, frame, exact words, absolute circled-image path and thread.',
      'action=answer replies to one note: verdict fixed (shots required, shot ids from that version) / not_fixed / shot_removed; version defaults to the latest version.',
      'action=spoken records the owner\'s spoken comment verbatim as a sent note for a version (optional shot id or frame).',
      'Before changing a shot, open the circled image with read_image.',
      `The answer text is shown to the owner. ${SPEAK_RULE}`,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'answer', 'spoken'] },
        film: { type: 'string', description: 'Film id; omit to use the film bound to the calling session.' },
        state: { type: 'string', description: 'list: sent (default), review or passed only. Drafts are private.' },
        note: { type: 'string', description: 'answer: note id.' },
        verdict: { type: 'string', enum: ['fixed', 'not_fixed', 'shot_removed'], description: 'answer: what happened to the note.' },
        text: { type: 'string', description: 'answer: one-line reply for the owner.' },
        version: { type: 'string', description: 'answer/spoken: version label, e.g. v05.' },
        shots: { type: 'array', items: { type: 'string' }, description: 'answer: shot ids changed in this version (required for fixed).' },
        comment: { type: 'string', description: 'spoken: the owner\'s exact words.' },
        shot: { type: 'string', description: 'spoken: shot id the comment refers to.' },
        frame: { type: 'integer', description: 'spoken: frame number the comment refers to.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: (args) => !args || args.action === 'list',
    async execute(args, exec) {
      await ready
      const a = args || {}
      const withSkill = (message) => (a.action === 'list' ? `${SKILL_LOCATION}\n${message}` : message)
      let filmId = explicitFilmId(a.film)
      if (!filmId) {
        const bound = await filmBoundToSession(store, exec)
        if (!bound) return { text: withSkill(NO_BOUND_FILM) }
        filmId = bound.id
      }
      if (a.action === 'list') {
        const state = typeof a.state === 'string' && a.state ? a.state : 'sent'
        if (!['sent','review','passed'].includes(state)) return { text: withSkill('尚未发送的意见只有负责人能看。请查 sent、review 或 passed。') }
        if (!isId(filmId)) return { text: withSkill(`片子 id 不合法：${filmId}`) }
        const film = await store.getFilm(filmId)
        if (!film) return { text: withSkill(`没有这部片：${filmId}。用 clapperboard_film list 看真实片子 id。`) }
        await reconcileFilm(store, getController(), filmId)
        const notes = (await store.readNotes(filmId)).filter(note => note?.state === state).map(sentView).filter(Boolean)
        // Text edits are placed by the current table of their version, not by their line id.
        const textTables = new Map()
        for (const note of notes) {
          const label = note.kind === 'text' ? String(note.version || '') : ''
          if (!label || textTables.has(label) || !isId(label)) continue
          textTables.set(label, await store.readShots(filmId, label))
        }
        const sampleByNote = new Map()
        try {
          for (const wall of await listSamples(store, filmId)) {
            if (wall && typeof wall.noteId === 'string' && wall.noteId) sampleByNote.set(wall.noteId, wall)
          }
        } catch {
          // A damaged samples.json must not stop the director from reading its notes; wording still identifies a pick.
        }
        let acks = []
        try { acks = await readAcks(store, filmId) } catch { /* a damaged acks.json only loses the "answers this line" hint */ }
        const context = { film, sampleByNote, acks }
        const header = `${SKILL_LOCATION}\n片子 ${film.title}（${film.id}）· state=${state} · ${notes.length} 条`
        let text = header + (notes.length
          ? '\n' + notes.map((note) => noteText(store, filmId, note, textTables.get(String(note.version || '')), context)).join('\n')
          : '\n（没有）')
        // Said once for all of them: the script finds each circle from the picture path, so the notes carry no coordinates.
        const circled = notes.filter((note) => note.kind === 'frame' && note.image && Array.isArray(note.strokes) && note.strokes.length)
        if (circled.length) {
          text += `\n圈过的（${circled.map((note) => note.id).join('、')}）如果只想改圈里那一处：照 ${skillFile('references/circle.md')} 只改圈里，别处不动。没配能改视频的模型、或脚本说这条路走不通，才照第 4 节整镜重拍，并告诉他原因和可能会跟着变的地方。`
        }
        const cut = await readCut(store, filmId)
        const versions = await store.readVersions(filmId)
        const editions = versions.filter(v => v.series && (v===versions.at(-1) || notes.some(n=>n.version===v.label) || v.label===a.version))
        if (editions.length) {
          text += `\n系列见 ${skillFile('references/series.md')}。只读底版，输出到本片工作区新目录。核对原话、追评和画面后再用建议，实看两边再交。`
          for (const v of editions) {
            const plan=directorPlan(store.filmDir(filmId), filmId, v, notes, textTables.get(v.label), nextVersionLabel(versions))
            if (plan) text+=`\n  ${v.label} ${plan.conflict?'改字有冲突，核对后再做':plan.edits?'改字建议（多版分开做，每次交片后重取）':'只读工程'}：${JSON.stringify(plan)}`
          }
        }
        if (cut && cut.state === 'sent') {
          const shelfSegments = Array.isArray(cut.clips)
            ? cut.clips.filter((clip) => clip && typeof clip === 'object'
              && typeof clip.shelf === 'string' && clip.shelf).length
            : 0
          const label = nextVersionLabel(versions)
          const commands = await cutCommands(cut, film, filmId, label, store, versions)
          text += `\n拼接单 ${cut.id}：`
          if (commands.instruction) {
            text += commands.instruction
          } else {
            text += `照 ${skillFile('references/splice.md')} 做，按它合成后交片，按行照抄（${label} 要换就全换）；检查报错先修，仍没验或保留 FAIL 时交片加 --gates-note '一句说明'；回意见加 --note。`
            text += '\n  先定声音怎么铺（合成前，两种只选一种）：这部片有没有跟着镜头走的声音——同期声、对白、旁白或配音？'
              + '看你当时怎么混的音。有，或者拿不准：用「合成」那一行，每一镜的声音跟着镜头走。'
              + '确定整部片只有一条配乐、没有任何人声：用「合成（配乐连续）」那一行，配乐才不会在新剪点跳；'
              + '它被拒（有镜头不是从底版来的、自己带声音）就回到「合成」那一行。'
            text += `\n  预演：${commands.preview}`
            text += `\n  合成：${commands.render}`
            text += `\n  合成（配乐连续）：${commands.renderScore}`
            text += `\n  检查：${commands.check}`
            text += `\n  交片：${commands.deliver}`
            text += `\n  ${commands.publish}`
            if (shelfSegments > 0) {
              text += `\n  其中 ${shelfSegments} 段来自别的片，已写在拼接单里，照单合成即可`
            }
          }
        }
        const storyText = storyArrangementText(await readStoryDoc(store, filmId))
        if (storyText) text += `\n${storyText}`
        if (versions.length) {
          const reactText = await reactionsTextForVersion(store, filmId, versions[versions.length - 1].label)
          if (reactText) text += `\n${reactText}`
        }
        return { text }
      }
      if (a.action === 'answer') {
        if (!a.note) return { text: 'answer 要给 note（批注 id）。' }
        // The owner's latest follow-up may have gone out unreconciled: reconcile so the reply closes that round.
        const noteId = String(a.note)
        const synced = await reconcileBeforeWrite(store, getController(), filmId, (note) => note.id === noteId)
        if (!synced.ok) {
          return { text: `没回成：暂时读不到这部片绑定的会话，确认不了负责人对批注 ${noteId} 的最新追评发没发出；什么都没改，过几秒再回一次。` }
        }
        const result = await store.answerNote(filmId, String(a.note), {
          verdict: a.verdict,
          text: a.text,
          version: a.version,
          shots: a.shots,
        })
        if (result.error) {
          const fallback = result.error === 'no_film'
            ? `没有这部片：${filmId}，用 clapperboard_film list 看真实 id。`
            : result.error === 'note_not_found'
              ? `批注 ${a.note} 不存在，用 clapperboard_notes list 看真实 id。`
              : result.error === 'no_version'
                ? `版本不存在：先给出这一版存在的 version（例如 v05）再回。`
                : result.error
          return { text: `没回成：${result.message || fallback}` }
        }
        const note = result.note
        const answer = result.answer
        return {
          text: `已回批注 ${note.id}：${answer.verdict}（${answer.version}${answer.shots ? ` · 镜头 ${answer.shots.join('、')}` : ''}）${answer.text ? `：${answer.text}` : ''}。`,
        }
      }
      if (a.action === 'spoken') {
        if (!a.version || typeof a.comment !== 'string') {
          return { text: 'spoken 要给 version 和 comment（负责人原话，照抄）。' }
        }
        const result = await store.addSpoken(filmId, {
          version: String(a.version),
          comment: a.comment,
          shot: a.shot,
          frame: a.frame,
        })
        if (result.error) {
          const message = result.error === 'no_film'
            ? `没有这部片：${filmId}，用 clapperboard_film list 看真实 id。`
            : result.error === 'no_version'
              ? `版本不存在：${a.version}，先在 shots 里核对版本号。`
              : result.error === 'empty_note'
                ? 'spoken 要给 comment（负责人原话）。'
                : result.error === 'bad_frame'
                  ? `帧 ${a.frame} 超出这一版的范围，改成这一版里的帧号再记。`
                  : result.error === 'no_shot'
                    ? `这一版的镜头表里没有镜头号 ${a.shot}，先从 shots 核对镜头号再记。`
                    : result.error
          return { text: `没记成：${message}` }
        }
        const note = result.note
        return {
          text: `已记下口头意见 ${note.id}（${note.version}${note.shot ? ` · 镜头 ${note.shot.id}（第 ${note.shot.index} 镜）` : ''}${note.frame !== undefined ? ` · 帧 ${note.frame}` : ''}）：原话「${note.comment}」。`,
        }
      }
      return { text: '未知 action，用 list / answer / spoken。' }
    },
  }

  const samplesTool = {
    name: 'clapperboard_samples',
    description: [
      ' Deliver a sample wall for one shot of the film bound to this session: 2 to 6 alternative looks (kind is a free short word such as 画风 / 色调 / 时间 / 配乐 / 配音).',
      'Each item gives a label and one local media path (image, video or audio); the files are copied into the panel storage so the owner can pick one or a between-two blend on the board.',
      'shot is a shot id from the film\'s shot table; version defaults to the latest version. say is an optional one-line note for the owner.',
      SPEAK_RULE,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        shot: { type: 'string', description: 'Shot id the samples belong to.' },
        version: { type: 'string', description: 'Version label; omit for the latest version.' },
        kind: { type: 'string', description: 'Free short word for what varies, e.g. 画风, 色调, 时间, 配乐, 配音.' },
        items: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Short readable label for this sample.' },
              image: { type: 'string', description: 'Local image file path.' },
              video: { type: 'string', description: 'Local video file path.' },
              audio: { type: 'string', description: 'Local audio file path.' },
            },
            required: ['label'],
            additionalProperties: false,
          },
        },
        say: { type: 'string', description: 'Optional one-line note for the owner.' },
      },
      required: ['shot', 'kind', 'items'],
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const a = args || {}
      const bound = await filmBoundToSession(store, exec)
      if (!bound) return { text: NO_BOUND_FILM }
      const result = await addSampleWall(store, bound.id, a)
      if (result.error) {
        const message = result.error === 'no_version'
          ? `版本不存在或还没交片，先在 shots 里核对版本号（${a.version || '最新版'}）再交小样。`
          : result.error === 'no_shot'
            ? (result.message || `这一版镜头表里没有镜头号 ${a.shot}，先从 shots 核对镜头号再交小样。`)
            : result.message || result.error
        return { text: `没交成小样：${message}` }
      }
      const wall = result.wall
      await syncLocks(store, bound.id).catch(() => {})
      return { text: `已交小样 ${wall.id}：镜头 ${wall.shot}（${wall.version}）· ${wall.kind} · ${wall.items.length} 个（${wall.items.map((item) => item.label).join('、')}），负责人在板子上挑。` }
    },
  }

  const statusTool = {
    name: 'clapperboard_status',
    description: [
      'Tell the owner what you are doing right now on the film bound to this session, so the board can show it.',
      'doing is one line of your own words (at most 40 characters, no line breaks); eta is optional estimated seconds still needed.',
      'Pass done: true to clear the status. Status also clears when a delivery succeeds and expires after max(eta*3, 600) seconds.',
      SPEAK_RULE,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        doing: { type: 'string', description: 'One line saying what you are doing (at most 40 characters, no line breaks).' },
        eta: { type: 'number', description: 'Optional estimated seconds still needed.' },
        done: { type: 'boolean', description: 'true clears the current status.' },
      },
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const bound = await filmBoundToSession(store, exec)
      if (!bound) return { text: NO_BOUND_FILM }
      const result = await setStatus(store, bound.id, args || {})
      if (result.error) return { text: `没设成状态：${result.message}` }
      if (result.cleared) return { text: `已清掉当前状态（${bound.title}）。` }
      const eta = result.status.eta === null ? '' : `，预计还要 ${result.status.eta} 秒`
      return { text: `已记下当前在做什么：${result.status.doing}${eta}。` }
    },
  }

  const cardsTool = {
    name: 'clapperboard_cards',
    description: [
      'Start a recognize-it card (定稿卡) on the film bound to this session: name + kind (person / thing / place / look) + 2 to 4 local image paths.',
      'The owner picks one on the board; the card locks to that picture and creates a draft note. Calling again with the same name and kind starts a new round of the same card while keeping the old lock until a new pick.',
      SPEAK_RULE,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Who or what this card is about, e.g. 小林 or 红色盒子.' },
        kind: { type: 'string', enum: ['person', 'thing', 'place', 'look'], description: 'What kind of thing to recognize.' },
        traits: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 80 }, description: 'Short identifying details to preserve.' },
        private: { type: 'boolean', description: 'Client image or real screen. Keep local; never send to a generation API.' },
        options: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            properties: { image: { type: 'string', description: 'Local image file path.' } },
            required: ['image'],
            additionalProperties: false,
          },
          description: '2 to 4 candidate pictures.',
        },
        say: { type: 'string', description: 'Optional one-line note for the owner.' },
      },
      required: ['name', 'kind', 'options'],
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const a = args || {}
      const bound = await filmBoundToSession(store, exec)
      if (!bound) return { text: NO_BOUND_FILM }
      const result = await addCards(store, bound.id, a)
      if (result.error) return { text: `没发起成：${result.message || result.error}` }
      const card = result.card
      await syncLocks(store, bound.id).catch(() => {})
      return { text: `已发起认一认卡片 ${card.id}：${card.name}（${card.kind}）· 第 ${card.round} 轮 · ${card.options.length} 张图，负责人在板子上挑。` }
    },
  }

  const storyTool = {
    name: 'clapperboard_story',
    description: [
      'Deliver a row of story cards (1 to 40) for the film bound to this session: each card is one line of what happens next, optionally with one local sketch image.',
      'Give a key to keep the same card across deliveries; omit key and one is generated. New deliveries replace the row as the latest revision and mark a sent owner arrangement done.',
      SPEAK_RULE,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        cards: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'Optional stable key; omit to generate one.' },
              line: { type: 'string', description: 'One sentence for this story beat.' },
              image: { type: 'string', description: 'Optional local sketch image path.' },
            },
            required: ['line'],
            additionalProperties: false,
          },
        },
        say: { type: 'string', description: 'Optional one-line note for the owner.' },
      },
      required: ['cards'],
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const bound = await filmBoundToSession(store, exec)
      if (!bound) return { text: NO_BOUND_FILM }
      const result = await addStory(store, bound.id, args || {})
      if (result.error) return { text: `没交成故事卡：${result.message || result.error}` }
      return { text: `已交第 ${result.rev} 排故事卡：${result.story.cards.length} 张（${result.keys.join('、')}），负责人在板子上排。` }
    },
  }

  const ideaTool = {
    name: 'clapperboard_idea',
    description: [
      'Offer the owner one idea for the film bound to this session: one sentence of your own words (say), the lane/frame it is about (shot?, frame?), and the media you propose (proposed: local image or video path; now?: optional local image of how it looks now).',
      'The idea becomes a two-option question on the latest version: option 0 is 「现在这样」 and option 1 is 「导演想这样」; when now is omitted and shot/frame is given, Host fills option 0 with a screenshot of that frame.',
      'At most three active ideas per version; to replace one, call clapperboard_idea with {withdraw: <idea id>} on an idea the owner has not answered.',
      `Anything the owner has to decide goes through this tool or a delivery's decide[] (something he can click), never as a line of text saying 「你定」. ${SPEAK_RULE}`,
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        film: { type: 'string', description: 'Film id; omit to use the film bound to the calling session.' },
        say: { type: 'string', description: 'One sentence in your own words for the idea.' },
        shot: { type: 'string', description: 'Optional shot id this idea is about.' },
        frame: { type: 'integer', description: 'Optional frame number this idea is about (within that shot).' },
        proposed: { type: 'string', description: 'Local image or video path of what you propose.' },
        now: { type: 'string', description: 'Optional local image path of how it looks now; omit to screenshot the frame at shot/frame.' },
        withdraw: { type: 'string', description: 'Idea id to withdraw (only unanswered ideas).' },
      },
      additionalProperties: false,
    },
    output,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await ready
      const a = args || {}
      let filmId = explicitFilmId(a.film)
      if (!filmId) {
        const bound = await filmBoundToSession(store, exec)
        if (!bound) return { text: NO_BOUND_FILM }
        filmId = bound.id
      }
      if (a.withdraw !== undefined && a.withdraw !== null && a.withdraw !== '') {
        const result = await withdrawIdea(store, filmId, a.withdraw)
        if (result.error) return { text: `没撤成主意：${result.message || result.error}` }
        return { text: result.message }
      }
      if (typeof a.say !== 'string' || !a.say.trim()) {
        return { text: '没加成主意：主意要给 say（一句导演的原话）。' }
      }
      if (typeof a.proposed !== 'string' || !a.proposed.trim()) {
        return { text: '没加成主意：主意要给 proposed（导演想这样的图或视频的本机路径）。' }
      }
      const result = await addIdea(store, filmId, a)
      if (result.error) return { text: `没加成主意：${result.message || result.error}` }
      const at = result.question.at
      const atText = at
        ? `，落在镜头 ${at.shot}${at.frame !== undefined ? ` 第 ${at.frame} 帧` : ''}`
        : ''
      return { text: `已加主意 ${result.id}（${result.version}${atText}）：${result.say}` }
    },
  }

  // Each call of one of our tools is also a line the board can show while the director is at it (work.js):
  // 「刚才：在看你的意见」. Said before the tool runs; a tool that fails still was what it was doing.
  const said = (tool) => ({
    ...tool,
    async execute(args, exec) {
      try { noteTool(exec && exec.agent && exec.agent.id ? String(exec.agent.id) : '', toolSay(tool.name, args)) } catch { /* never in the tool's way */ }
      const result = await tool.execute(args, exec)
      // The backstop of skill/references/speak.md: inside words in what the owner will read get a reminder, never a refusal.
      if (!result || typeof result.text !== 'string') return result
      return { ...result, text: withReminder(result.text, ownerWords(tool.name, args)) }
    },
  })
  const referenceTool={
    name:'clapperboard_reference',
    description:'When the owner sends a reference study id and rev, read that film’s sampled evidence. Omit plan to inspect first. Return the same id and rev with plan to deliver the shot-by-shot interpretation, not a film. ' +
      `He reads the plan on the board: plain Chinese with no inside words (rules and a word table: ${SPEAK_DOC}).`,
    parameters:studyParameters,output,isConcurrencySafe:()=>false,
    async execute(args,exec){
      await ready
      const film=await filmBoundToSession(store,exec)
      return film?directorStudy(store,film,args||{}):{text:NO_BOUND_FILM}
    },
  }
  return [filmTool, publishTool, notesTool, samplesTool, statusTool, cardsTool, storyTool, ideaTool, referenceTool].map(said)
}
