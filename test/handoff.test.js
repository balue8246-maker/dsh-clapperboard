import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createStore } from '../host/store.js'
import { createTools, skillFile } from '../host/tools.js'
import { writeCut } from '../host/cut.js'
import { addCards, pickCard, readCards } from '../host/cards.js'
import { addSampleWall, pickSample, readSamples } from '../host/samples.js'
import { addStory, arrangeStory, readStoryDoc, writeStoryDoc } from '../host/story.js'
import { agentsMarkdown, ensureRootAgents } from '../host/director.js'
import { tempDir, minimalFilm, minimalVersion, minimalShots, TINY_JPEG_B64 } from './helpers.js'

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SKILL_LOCATION = `技能：${skillFile('SKILL.md')}（只用这一份，机器上别处同名的副本不要用，不要满盘搜）`

function fakeController() {
  return {
    prompts: [],
    sessions: [{ sessionId: 's1', running: false, cwd: '/work/demo', updatedAt: 1, projections: { values: { title: '导演会话' } } }],
    async list() { return { items: this.sessions } },
    async state() { return { running: false, pendingInput: [] } },
    async events() { return { records: [], hasMore: false, cursor: 0 } },
    async prompt(request) {
      this.prompts.push(request.content.map((block) => block.text).join(''))
      return { accepted: true }
    },
  }
}

/** Every absolute path under the package's skill/ that appears in a reply (prose, parenthetical or shell-quoted). */
function packagePathsIn(text) {
  const skillRoot = skillFile('')
  const found = new Set()
  let from = 0
  for (;;) {
    const at = text.indexOf(skillRoot, from)
    if (at < 0) break
    let end = at + skillRoot.length
    while (end < text.length && !/[\s'"，。；、（）()「」：\n]/.test(text[end])) end++
    found.add(text.slice(at, end))
    from = at + 1
  }
  return [...found]
}

function blockOf(text, id) {
  const marker = `\n- ${id} · `
  const start = text.indexOf(marker)
  if (start < 0) return ''
  const from = start + 1
  const ends = ['\n- ', '\n拼接单 ', '\n故事卡改动 ', '\n这一版（']
    .map((token) => text.indexOf(token, from + 1))
    .filter((index) => index >= 0)
  return text.slice(from, ends.length ? Math.min(...ends) : text.length)
}

function tailOf(text, startMarker, endMarkers) {
  const start = text.indexOf(startMarker)
  if (start < 0) return ''
  const from = start + startMarker.length
  const ends = endMarkers.map((token) => text.indexOf(token, from)).filter((index) => index >= 0)
  return text.slice(start, ends.length ? Math.min(...ends) : text.length)
}

/** One realistic opinion of every kind the board can hand the director. */
async function buildFixture(t, { filmDir } = {}) {
  const dir = await tempDir(t)
  const filmsRoot = join(dir, 'Clapperboard')
  const projectDir = filmDir === undefined ? join(dir, '项目', '听见 微光') : filmDir
  if (projectDir) await mkdir(projectDir, { recursive: true })
  const store = createStore({ root: join(dir, 'store'), filmsRoot })
  const controller = fakeController()
  await store.createFilm(minimalFilm('demo', {
    title: '海边来信', dir: projectDir, session: { id: 's1', title: '导演会话' },
  }))
  await store.writeShots('demo', 'v01', minimalShots({
    shots: [
      { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'shot a', texts: [{ id: 't1', text: '原文一行', box: [0.1, 0.1, 0.5, 0.2] }] },
      { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'shot b' },
    ],
  }))
  await store.writeVersions('demo', [minimalVersion('v01', {
    video: 'media/v01.mp4',
    decide: [
      { id: 'q1', q: '用哪版收尾', options: ['甲', '乙'], assume: 0, blocking: false },
      { id: 'd1', q: '这一镜放慢一点', kind: 'idea', at: { shot: 'a' }, options: [{ label: '现在这样' }, { label: '导演想这样' }], assume: 0, blocking: false },
    ],
  })])

  const img1 = join(dir, 'one.jpg')
  const img2 = join(dir, 'two.jpg')
  await writeFile(img1, Buffer.from(TINY_JPEG_B64, 'base64'))
  await writeFile(img2, Buffer.from(TINY_JPEG_B64, 'base64'))

  const ids = {}
  ids.frame = (await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 14, comment: '这一镜糊', image: TINY_JPEG_B64 })).note.id
  ids.text = (await store.addNote('demo', { version: 'v01', kind: 'text', shot: 'a', frame: 2, text: { id: 't1', to: '新文一行' }, comment: '语气再软一点' })).note.id
  ids.mark = (await store.addNote('demo', { version: 'v01', kind: 'mark', frame: 5, image: TINY_JPEG_B64 })).note.id
  ids.film = (await store.addNote('demo', { version: 'v01', kind: 'film', comment: '整片说一句' })).note.id
  ids.spoken = (await store.addSpoken('demo', { version: 'v01', comment: '声音小一点', shot: 'a', frame: 3 })).note.id

  await addCards(store, 'demo', { name: '小林', kind: 'person', options: [{ image: img1 }, { image: img2 }] })
  const card = (await readCards(store, 'demo'))[0]
  const picked = await pickCard(store, 'demo', card.id, 1)
  ids.cardFilm = picked.noteId

  await addSampleWall(store, 'demo', { shot: 'a', version: 'v01', kind: '画风', items: [{ label: '冷一点', image: img1 }, { label: '暖一点', image: img2 }] })
  const wall = (await readSamples(store, 'demo'))[0]
  const pickedSample = await pickSample(store, 'demo', wall.id, [0])
  ids.sampleFrame = pickedSample.noteId

  ids.idea = (await store.decide('demo', { version: 'v01', id: 'd1', answer: '1' })).note.id
  ids.ask = (await store.decide('demo', { version: 'v01', id: 'q1', answer: '0' })).note.id
  ids.final = (await store.decide('demo', { final: 'v01' })).note.id

  const rid = 'rhandoff1'
  const recamDir = join(store.filmDir('demo'), 'recam', rid)
  await mkdir(recamDir, { recursive: true })
  await writeFile(join(recamDir, 'white.png'), 'white')
  await writeFile(join(recamDir, 'reproj.png'), 'reproj')
  await writeFile(join(recamDir, 'mask.png'), 'mask')
  await writeFile(join(recamDir, 'prompt.txt'), '把画面补全。\n')
  await writeFile(join(recamDir, 'report.json'), '{"hole_fraction":0.25}\n')
  await mkdir(join(store.filmDir('demo'), 'depth'), { recursive: true })
  await writeFile(join(store.filmDir('demo'), 'depth', 'v01-2.jpg'), 'frame')
  ids.camera = 'ncamhandoff1'
  const notes = await store.readNotes('demo')
  notes.push({
    id: ids.camera, film: 'demo', version: 'v01', kind: 'camera', state: 'draft',
    comment: '这一镜换个角度：往右绕一点、放低一点', frame: 2, tc: '00:00:00:02', t_s: 0.083,
    shot: { id: 'a', index: 1, start: 0, end: 12, note: 'shot a' },
    camera: { right: 3.98, up: -3.57, back: 1, pivot: [0.5, 0.5] },
    recam: rid, image: `recam/${rid}/white.png`, frameImage: 'depth/v01-2.jpg',
    by: 'owner', created: new Date().toISOString(),
  })
  // Everything has already been sent to the director, so the default list (state=sent) shows every kind.
  for (const note of notes) Object.assign(note,{state:'sent',sentAt:new Date().toISOString()})
  await store.writeNotes('demo', notes)

  await writeCut(store, 'demo', {
    id: 'cut1', film: 'demo', state: 'sent', base: 'v01', frames: 24,
    edlPath: join(store.filmDir('demo'), 'cuts', 'cut1.json'),
    clips: [{ shot: 'b', version: 'v01' }, { shot: 'a', version: 'v01' }],
  })

  await addStory(store, 'demo', { cards: [{ key: 'k1', line: '第一拍' }, { key: 'k2', line: '第二拍' }] })
  await arrangeStory(store, 'demo', { rev: 1, order: ['k2', 'k1'], gaps: [{ after: 'k2' }] })
  const storyDoc = await readStoryDoc(store, 'demo')
  storyDoc.arrangement.state = 'sent'
  await writeStoryDoc(store, 'demo', storyDoc)

  const tools = createTools({ store, getController: () => controller })
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  return { dir, filmsRoot, projectDir, store, controller, byName, ids, rid }
}

test('notes list opens with the packaged skill location; camera gets recam.md and copyable gen.py commands', async (t) => {
  const { store, byName, ids, projectDir, rid, filmsRoot } = await buildFixture(t)
  const listed = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  const text = listed.text
  assert.equal(text.split('\n')[0], SKILL_LOCATION)
  assert.ok(text.split('\n')[1].startsWith('片子 海边来信（demo）· state=sent · '))
  assert.ok(existsSync(skillFile('SKILL.md')))
  // Even a list that cannot find the film opens with the same skill location.
  const missing = await byName.clapperboard_notes.execute({ action: 'list', film: 'nope' }, { agent: { id: 's1' } })
  assert.equal(missing.text.split('\n')[0], SKILL_LOCATION)
  assert.ok(missing.text.includes('没有这部片：nope'))
  const unbound = await byName.clapperboard_notes.execute({ action: 'list' }, { agent: { id: 'nobody' } })
  assert.equal(unbound.text.split('\n')[0], SKILL_LOCATION)

  // The reported case: a camera note tells the director where recam.md is.
  const recamDoc = skillFile('references/recam.md')
  const refVideoDoc = skillFile('references/reference-video.md')
  const cameraBlock = blockOf(text, ids.camera)
  assert.ok(cameraBlock.includes('这一镜换个角度：往右绕一点、放低一点'))
  assert.ok(cameraBlock.includes(recamDoc), cameraBlock)
  assert.ok(cameraBlock.includes(refVideoDoc), cameraBlock)
  assert.ok(existsSync(recamDoc))
  assert.ok(existsSync(refVideoDoc))
  assert.ok(!cameraBlock.includes('camera'), 'camera guidance must not mention the raw camera key')

  // Remaining steps from recam.md §3: gen.py dry-run then real, through the one path helper.
  const q = (value) => (/^[A-Za-z0-9_/.:@%+=,-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`)
  const uv = `UV_CACHE_DIR=${q(join(filmsRoot, '.uv-cache'))} uv run --script`
  const gen = `${uv} ${q(skillFile('scripts/gen.py'))} ${q(projectDir)} ${q(join(projectDir, 'jobs.json'))} recam-${rid}`
  assert.ok(cameraBlock.includes(`补全先看路由：${gen} --dry-run`), cameraBlock)
  assert.ok(cameraBlock.split('\n').includes(`  补全：${gen}`), cameraBlock)
  const recamDir = join(store.filmDir('demo'), 'recam', rid)
  assert.ok(cameraBlock.includes(join(recamDir, 'reproj.png')))
  assert.ok(cameraBlock.includes(join(recamDir, 'prompt.txt')))
  assert.ok(cameraBlock.includes(join(store.filmDir('demo'), 'depth', 'v01-2.jpg')))
  assert.ok(cameraBlock.includes('clapperboard_idea'))

  // Every absolute path under the packaged skill that the reply names is a real file.
  const paths = packagePathsIn(text)
  assert.ok(paths.length >= 4, JSON.stringify(paths))
  for (const path of paths) assert.ok(existsSync(path), `missing packaged path in notes reply: ${path}`)
})

test('camera opinion on a film without a directory still names recam.md but gives no invented project paths', async (t) => {
  const { byName, ids } = await buildFixture(t, { filmDir: '' })
  const { text } = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  const cameraBlock = blockOf(text, ids.camera)
  assert.ok(cameraBlock.includes(skillFile('references/recam.md')), cameraBlock)
  assert.ok(cameraBlock.includes('clapperboard_film'))
  assert.ok(cameraBlock.includes('register'))
  assert.ok(!cameraBlock.includes('uv run --script') && !cameraBlock.includes('--dry-run'), cameraBlock)
  for (const path of packagePathsIn(text)) assert.ok(existsSync(path), path)
})

test('each opinion kind gets exactly the doc/command the skill prescribes, and nothing invented', async (t) => {
  const { byName, ids, rid } = await buildFixture(t)
  const { text } = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  const recamDoc = skillFile('references/recam.md')
  const probingDoc = skillFile('references/probing.md')
  const spliceDoc = skillFile('references/splice.md')
  assert.ok(existsSync(recamDoc) && existsSync(probingDoc) && existsSync(spliceDoc))

  // Sample pick: the chosen look is applied per probing.md ("他点了之后怎么用").
  const sampleBlock = blockOf(text, ids.sampleFrame)
  assert.ok(sampleBlock.includes('照这个来：冷一点'), sampleBlock)
  assert.ok(sampleBlock.includes(probingDoc), sampleBlock)
  assert.ok(sampleBlock.includes('他点了之后怎么用'), sampleBlock)
  assert.ok(!sampleBlock.includes(spliceDoc) && !sampleBlock.includes(recamDoc), sampleBlock)

  // Cut: existing copyable commands stay, now also naming splice.md (and ui-frame.md when reframing is required).
  const cutBlock = tailOf(text, '\n拼接单 cut1：', ['\n故事卡改动 ', '\n这一版（'])
  assert.ok(cutBlock.includes(`拼接单 cut1：照 ${spliceDoc} 做`), cutBlock)
  assert.ok(cutBlock.includes(skillFile('scripts/splice.py')), cutBlock)
  assert.ok(cutBlock.includes(skillFile('scripts/deliver.py')), cutBlock)
  assert.ok(cutBlock.includes('--cut-id cut1'), cutBlock)
  assert.match(cutBlock, /\n  预演：.* --dry-run\n  合成：.*\n  合成（配乐连续）：.* --score-continuous\n/)
  assert.ok(cutBlock.indexOf('先定声音怎么铺') > 0 && cutBlock.indexOf('先定声音怎么铺') < cutBlock.indexOf('预演：'), cutBlock)
  for (const path of packagePathsIn(cutBlock)) assert.ok(existsSync(path), path)

  // Story arrangement keeps its plain-language change block and needs no extra doc.
  const storyBlock = tailOf(text, '\n故事卡改动 ', ['\n这一版（'])
  assert.ok(storyBlock.includes('现在的顺序：「第二拍」 → 「第一拍」'), storyBlock)
  assert.ok(!storyBlock.includes('/references/') && !storyBlock.includes('SKILL.md'), storyBlock)

  // Camera is the only ordinary note kind that carries additional guidance.
  assert.ok(blockOf(text, ids.camera).includes(recamDoc))
  // Ordinary circle, text edit, whole-film, identified card (film), idea answer, question answer,
  // spoken and a wordless mark are all covered by the loaded SKILL.md and the note's own fields.
  for (const id of [ids.frame, ids.text, ids.film, ids.cardFilm, ids.idea, ids.ask, ids.final, ids.spoken, ids.mark]) {
    const block = blockOf(text, id)
    assert.ok(block.length > 0, `no block for ${id}`)
    assert.ok(!block.includes('/skill/'), `unexpected skill path in ${id}:\n${block}`)
    assert.ok(!block.includes('照 '), `unexpected guidance in ${id}:\n${block}`)
  }
  assert.ok(blockOf(text, ids.text).includes('改字（镜 a 第 1 行）：『原文一行』→『新文一行』'))
  assert.ok(blockOf(text, ids.cardFilm).includes('认定「小林」：就是第 2 张'))
  assert.ok(blockOf(text, ids.idea).includes('这一镜放慢一点，按这个改'))
  assert.ok(blockOf(text, ids.final).includes('"final":"v01"'))
  assert.ok(blockOf(text, ids.mark).includes('看的时候在这里点了一下，没说话'))
  assert.ok(blockOf(text, ids.spoken).includes('声音小一点'))

  // Everything the packaged skill names in the whole reply exists (a renamed file turns this red).
  for (const path of packagePathsIn(text)) assert.ok(existsSync(path), `missing packaged path: ${path}`)
})

test('cut needing a reframe names the absolute ui-frame.md doc from the one path helper', async (t) => {
  const { store, byName, dir } = await buildFixture(t)
  // A version that carries the default bottom title band is not spliced from finished cuts.
  const shots = await store.readShots('demo', 'v01')
  shots.size = [1920, 1080]
  shots.shots[0].texts = [{ text: '烧进去的字', box: [64 / 1920, 0.9, 0.3, 0.05] }]
  await store.writeShots('demo', 'v01', shots)
  const { text } = await byName.clapperboard_notes.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  const cutBlock = tailOf(text, '\n拼接单 cut1：', ['\n故事卡改动 ', '\n这一版（'])
  assert.match(cutBlock, /全片进度线/)
  assert.ok(cutBlock.includes(skillFile('references/ui-frame.md')), cutBlock)
  assert.ok(cutBlock.includes(skillFile('references/splice.md')), cutBlock)
  assert.ok(!cutBlock.includes('splice.py'), cutBlock)
  for (const path of packagePathsIn(cutBlock)) assert.ok(existsSync(path), path)
  assert.ok(dir)
})

test('film tool (no args) names the packaged skill after the film directory and before recognised pictures', async (t) => {
  const { byName, store } = await buildFixture(t)
  const { text } = await byName.clapperboard_film.execute({}, { agent: { id: 's1' } })
  const lines = text.split('\n')
  const skillLine = lines.filter((line) => line === SKILL_LOCATION)
  assert.equal(skillLine.length, 1, text)
  const dirIndex = lines.findIndex((line) => line === `dir：${join(dirname(store.filmsRoot), '项目', '听见 微光')}`)
  assert.ok(dirIndex >= 0, text)
  const filesIndex = lines.findIndex((line) => line.startsWith('这部片的所有文件都放进 '))
  const skillIndex = lines.indexOf(SKILL_LOCATION)
  const refsIndex = lines.indexOf('认可过的画面（后面每一镜都拿这些当参考）：')
  assert.ok(filesIndex >= 0 && refsIndex >= 0, text)
  assert.ok(dirIndex < filesIndex && filesIndex < skillIndex && skillIndex < refsIndex, text)
  for (const path of packagePathsIn(text)) assert.ok(existsSync(path), path)
})

test('paths with spaces, Chinese and single quotes stay copyable in camera and splice commands', async (t) => {
  const dir = await tempDir(t)
  const copyRoot = join(dir, "插件包 副本's 目录")
  cpSync(join(PACKAGE_ROOT, 'host'), join(copyRoot, 'host'), { recursive: true })
  cpSync(join(PACKAGE_ROOT, 'skill'), join(copyRoot, 'skill'), { recursive: true })
  const copied = await import(pathToFileURL(join(copyRoot, 'host', 'tools.js')).href)
  const copiedSkill = copied.skillFile('')

  const filmsRoot = join(dir, "Clapperboard 根's 目录")
  const projectDir = join(dir, "项目 目录's 听见 微光")
  await mkdir(join(projectDir, 'out'), { recursive: true })
  const store = createStore({ root: join(dir, 'store'), filmsRoot })
  const controller = fakeController()
  await store.createFilm(minimalFilm('demo', { title: '海边来信', dir: projectDir, session: { id: 's1', title: '导演会话' } }))
  await store.writeShots('demo', 'v01', minimalShots())
  await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  const rid = 'rspace1'
  const recamDir = join(store.filmDir('demo'), 'recam', rid)
  await mkdir(recamDir, { recursive: true })
  await writeFile(join(recamDir, 'prompt.txt'), 'prompt\n')
  await writeFile(join(recamDir, 'white.png'), 'white')
  await mkdir(join(store.filmDir('demo'), 'depth'), { recursive: true })
  await writeFile(join(store.filmDir('demo'), 'depth', 'v01-2.jpg'), 'frame')
  await store.writeNotes('demo', [{
    id: 'ncamspace1', film: 'demo', version: 'v01', kind: 'camera', state: 'sent', sentAt:new Date().toISOString(),
    comment: '这一镜换个角度：往右绕一点、放低一点', frame: 2, tc: '00:00:00:02', t_s: 0.083,
    shot: { id: 'a', index: 1, start: 0, end: 12, note: 'shot a' },
    camera: { right: 3.98, up: -3.57, back: 1, pivot: [0.5, 0.5] },
    recam: rid, image: `recam/${rid}/white.png`, frameImage: 'depth/v01-2.jpg',
    by: 'owner', created: new Date().toISOString(),
  }])
  await writeCut(store, 'demo', {
    id: 'cutspace1', film: 'demo', state: 'sent', base: 'v01', frames: 24,
    edlPath: join(projectDir, 'cuts', 'cutspace1.json'),
    clips: [{ shot: 'a', version: 'v01' }],
  })

  const tools = copied.createTools({ store, getController: () => controller })
  const notesTool = tools.find((tool) => tool.name === 'clapperboard_notes')
  const { text } = await notesTool.execute({ action: 'list', film: 'demo' }, { agent: { id: 's1' } })
  assert.ok(text.includes(join(copiedSkill, 'SKILL.md')), text)
  assert.ok(text.includes(copied.skillFile('references/recam.md')), text)

  // A stub uv records exactly what the shell hands each executable; the copied package and film folder have
  // spaces, Chinese and a single quote, so an unquoted path would split or break the command.
  const binDir = join(dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const log = join(dir, 'uv.log')
  const uv = join(binDir, 'uv')
  writeFileSync(uv, [
    '#!/bin/sh',
    'log="${STUB_LOG:-/dev/null}"',
    'printf "ENV %s\\n" "${UV_CACHE_DIR:-}" >> "$log"',
    'for a in "$@"; do printf "ARG %s\\n" "$a" >> "$log"; done',
    'printf "%s\\n" "--" >> "$log"',
    'case "$3" in',
    '  *check.py|*motion.py|*halfcut.py) printf "结果：PASS\\n" ;;',
    '  *) printf "report\\n" ;;',
    'esac',
    'exit 0',
    '',
  ].join('\n'))
  await chmod(uv, 0o755)
  const runSh = (command) => spawnSync('/bin/sh', ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH}`, STUB_LOG: log },
  })
  const calls = async () => {
    const raw = (await readFile(log, 'utf8')).trim()
    return raw.split('\n--\n').filter(Boolean).map((chunk) => {
      const lines = chunk.split('\n')
      const env = lines.find((line) => line.startsWith('ENV ')).slice(4)
      return { env, args: lines.filter((line) => line.startsWith('ARG ')).map((line) => line.slice(4)) }
    })
  }
  const lineWith = (prefix) => text.split('\n').find((line) => line.trim().startsWith(prefix))
  const writeLog = async (value = '') => writeFile(log, value)

  // Camera: both gen.py commands, including the quoted uv cache, script, project directory and jobs file.
  const dry = lineWith('补全先看路由：').trim().replace(/^补全先看路由：/, '')
  const real = lineWith('补全：').trim().replace(/^补全：/, '')
  await writeLog()
  const dryRun = runSh(dry)
  assert.equal(dryRun.status, 0, dryRun.stderr)
  let recorded = await calls()
  assert.equal(recorded.length, 1)
  assert.equal(recorded[0].env, join(filmsRoot, '.uv-cache'))
  assert.deepEqual(recorded[0].args, [
    'run', '--script', join(copiedSkill, 'scripts', 'gen.py'), projectDir, join(projectDir, 'jobs.json'), `recam-${rid}`, '--dry-run',
  ])
  await writeLog()
  const realRun = runSh(real)
  assert.equal(realRun.status, 0, realRun.stderr)
  recorded = await calls()
  assert.deepEqual(recorded[0].args, [
    'run', '--script', join(copiedSkill, 'scripts', 'gen.py'), projectDir, join(projectDir, 'jobs.json'), `recam-${rid}`,
  ])

  // Splice: the dry-run-plus-real line and the delivery line carry the quoted copied script and film paths.
  await writeLog()
  for (const prefix of ['预演：', '合成：']) {
    const spliced = runSh(lineWith(prefix).trim().slice(prefix.length))
    assert.equal(spliced.status, 0, spliced.stderr)
  }
  recorded = await calls()
  assert.equal(recorded.length, 2)
  for (const call of recorded) {
    assert.equal(call.env, join(filmsRoot, '.uv-cache'))
    assert.equal(call.args[2], join(copiedSkill, 'scripts', 'splice.py'))
    assert.ok(call.args.includes(join(projectDir, 'out', 'v02.mp4')), JSON.stringify(call.args))
    assert.ok(call.args.includes(join(projectDir, 'out', 'timeline_v02.json')), JSON.stringify(call.args))
  }

  const deliverLine = lineWith('交片：').trim().replace(/^交片：/, '')
  await writeLog()
  const delivered = runSh(deliverLine)
  assert.equal(delivered.status, 0, delivered.stderr)
  recorded = await calls()
  assert.equal(recorded[0].args[2], join(copiedSkill, 'scripts', 'deliver.py'))
  assert.equal(recorded[0].args[3], join(projectDir, 'out', 'v02.mp4'))
  assert.ok(recorded[0].args.includes(join(projectDir, 'out', 'delivery_v02.json')))

  // Check: the copied check.py path arrives intact; gates land inside the quoted film folder.
  const checkLine = lineWith('检查：').trim().replace(/^检查：/, '')
  await writeLog()
  const checked = runSh(checkLine)
  assert.equal(checked.status, 0, checked.stderr + checked.stdout)
  recorded = await calls()
  assert.equal(recorded[0].args[2], join(copiedSkill, 'scripts', 'check.py'))
  assert.ok(recorded[0].args.includes(join(projectDir, 'out', 'v02.mp4')))
  assert.ok(existsSync(join(projectDir, 'study', 'gates_v02', 'check.txt')))
})

test('workspace instructions carry the skill rule; owner edits stay, known old templates upgrade', async (t) => {
  const dir = await tempDir(t)
  const filmsRoot = join(dir, 'Clapperboard')
  const store = createStore({ root: join(dir, 'store'), filmsRoot })
  const root = store.filmsRoot
  const current = agentsMarkdown(root)
  assert.ok(current.includes('技能：'), current)
  assert.ok(current.includes('机器上别处同名的副本不要用，不要满盘搜'), current)
  const owner = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).homepage.split('/')[3]
  assert.ok(!current.includes(owner.slice(0, 5)), 'no trace of whoever publishes it')

  // The template written by the previous version (before the skill-location rule) is a known old template.
  const uvHint = join(root, '.uv-cache')
  const previous = [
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
    `- 跑技能脚本（\`uv run …\`）之前先在同一条命令里设缓存目录：\`export UV_CACHE_DIR="${uvHint}"\`。这里的沙箱不让写工作区以外的地方，不设会报 \`Could not acquire lock … Operation not permitted\`；这不是坏了，也不用申请更高权限。`,
    '',
  ].join('\n')
  // The older template (before the board markers and uv cache note existed) still upgrades too.
  const oldest = previous.split('\n').filter((line) => !/clapperboard-cut:|UV_CACHE_DIR/.test(line)).join('\n')

  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'AGENTS.md'), previous)
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), current)

  await writeFile(join(root, 'AGENTS.md'), oldest)
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), current)

  // An owner who edited the note (even on top of an old template) keeps every word; startup only warns.
  const edited = previous.replace('- 按 `codetovideo` 技能做。', '- 按 `codetovideo` 技能做。\n- 我自己的规矩：交片前先给我看一版。')
  await writeFile(join(root, 'AGENTS.md'), edited)
  const warn = t.mock.method(console, 'warn', () => {})
  assert.equal(await ensureRootAgents(store, { present: true }), false)
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), edited)
  assert.match(warn.mock.calls[0].arguments.join(' '), /别处同名的副本/)

  // A fresh workspace gets the current rule.
  await rmRoot(root)
  assert.equal(await ensureRootAgents(store), true)
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), current)
})

async function rmRoot(root) {
  const { rm } = await import('node:fs/promises')
  await rm(join(root, 'AGENTS.md'), { force: true })
}
