import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setAck } from '../host/acks.js'
import { agentsMarkdown, ensureRootAgents } from '../host/director.js'
import { insideWords, plainReminder } from '../host/plain.js'
import { createStore } from '../host/store.js'
import { createTools, skillFile } from '../host/tools.js'
import { latestOf } from '../host/views.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

async function setup(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const controller = {
    async list() { return { items: [{ sessionId: 's1', running: false, cwd: '/w', updatedAt: 1, projections: { values: { title: '导演' } } }] } },
    async state() { return { running: false, pendingInput: [] } },
    async prompt() { return { accepted: true } },
  }
  const tools = Object.fromEntries(createTools({ store, getController: () => controller }).map((tool) => [tool.name, tool]))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'red.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  let n = 0
  async function delivery(extra) {
    const path = join(work, `delivery-${++n}.json`)
    await writeFile(path, JSON.stringify({ film: 'demo', label: 'v01', video, timeline, say: '第一版好了', answers: [], ...extra }))
    return path
  }
  return { store, tools, delivery, exec: { agent: { id: 's1' } } }
}

// Made-up lines a director might say to the owner with inside words left in, and the same things in plain words.
const SAID = [
  '检查没过：三处刀长不合预设',
  '响度 -16 LUFS，真峰值没超',
  '盲看对账差一条',
  'seams 没验：脚本报错了',
  '照 cuts/cut_v07.json 再合一遍',
  '你看到的是 v05，v04 我没交',
]
const PLAIN = [
  '有三处换得偏慢，我觉得合适，想改就圈给我',
  '声音大小合适',
  '我检查过了，没发现问题',
  '配乐请你戴耳机听一遍',
  '码头那只小船整镜放大了，其他镜头没动',
  '第一版先给你看，我还在检查',
]

// Made-up lines that are plain already, with clock times, sizes and counts in them: none may draw a reminder.
const GOOD = [
  '已经放到板子上了：20 秒横屏，画面从天亮前推船下水、一直划到傍晚，收起船桨时水面还亮着，结尾一句「风停了，船还在走」。配乐是原创木吉他，点开时记得开声音。',
  '改了：码头那只小船整镜放大，现在占画面更多，仍然完整居中，握桨的手也还在画面里；其他镜头没动。',
  '四种画风已经放到板子上了：水粉、剪纸、铅笔速写、旧照片。点一张选就行。',
  '新顺序已经放到板子上了：推船下水 → 05:20 天亮 → 12:30 靠岸吃饭 → 傍晚收桨 → 水面还亮，全片正好 20 秒。',
  '记住了，就用第 3 张：蓝白船身、麻绳扶手、一面小红旗。',
  '在出第 2 个镜头（共 5 个）',
  '这一版我还在检查，先给你看；有要改的我会补一版。',
  '第一次换角度，要先下载一个工具（约 100 兆），只下这一次',
]

test('plain: every inside phrase is noticed; the plain versions are not', () => {
  for (const line of SAID) assert.ok(insideWords([line]).length > 0, line)
  for (const line of [...PLAIN, ...GOOD]) assert.deepEqual(insideWords([line]), [], line)
  assert.equal(plainReminder(PLAIN, '/x/speak.md'), '')
  const reminder = plainReminder([SAID[0]], '/x/speak.md')
  assert.ok(reminder.includes('「刀长」') && reminder.includes('「预设」') && reminder.includes('/x/speak.md'))
})

test('tools: inside words in what the owner will read get a reminder, not a refusal', async (t) => {
  const { store, tools, delivery, exec } = await setup(t)
  const plain = await tools.clapperboard_status.execute({ doing: '在出第 2 个镜头（共 5 个）' }, exec)
  assert.ok(plain.text.startsWith('已记下当前在做什么') && !plain.text.includes('提醒'))
  const inside = await tools.clapperboard_status.execute({ doing: '在跑门禁和盲看' }, exec)
  assert.ok(inside.text.startsWith('已记下当前在做什么'), 'still accepted')
  assert.ok(inside.text.includes('提醒') && inside.text.includes('「盲看」') && inside.text.includes(skillFile('references/speak.md')))

  const sent = await tools.clapperboard_publish.execute({ delivery: await delivery({ open: [{ shots: [], say: SAID[0] }] }) }, exec)
  assert.ok(sent.text.startsWith('已交片 demo · v01'), 'still delivered')
  assert.ok(sent.text.includes('提醒') && sent.text.includes('「刀长」'))
  assert.equal((await store.readVersions('demo')).length, 1)
  // The same label and file again, in plain words: accepted, and nothing left to remind.
  const again = await tools.clapperboard_publish.execute({ delivery: await delivery({ open: [{ shots: [], say: PLAIN[0] }] }) }, exec)
  assert.ok(again.text.startsWith('已交片 demo · v01') && !again.text.includes('提醒'))
  assert.equal((await store.readVersions('demo'))[0].open[0].say, PLAIN[0])
  for (const tool of Object.values(tools)) {
    if (tool.name !== 'clapperboard_film') assert.ok(tool.description.includes(skillFile('references/speak.md')), tool.name)
  }
})

test('publish: a first look is marked 导演还在检查 until the same file comes back with its checks', async (t) => {
  const { store, tools, delivery, exec } = await setup(t)
  const first = await tools.clapperboard_publish.execute({ delivery: await delivery({ checking: true, gates: [{ name: '检查', ok: null, line: '还在检查' }] }) }, exec)
  assert.ok(first.text.includes('导演还在检查'))
  let [version] = await store.readVersions('demo')
  assert.equal(version.checking, true)
  assert.equal(latestOf([version]).checking, true)
  assert.deepEqual(version.open, [{ shots: [], say: '这一版我还在检查，先给你看；有要改的我会补一版。' }], 'the mark is a line he can see in the lamp today')
  const done = await tools.clapperboard_publish.execute({ delivery: await delivery({ gates: [{ name: 'check', ok: true, line: '结果：PASS' }] }) }, exec)
  assert.ok(!done.text.includes('导演还在检查'))
  ;[version] = await store.readVersions('demo')
  assert.equal('checking' in version, false)
  assert.equal('checking' in latestOf([version]), false)
  assert.equal(version.gates[0].ok, true)
  assert.deepEqual(version.open, [])
  assert.equal((await store.readVersions('demo')).length, 1, 'still one version: the first one he saw')
  // The other way out: the checks found something, the fix comes as the next cut. The first look stops saying it is being checked.
  await tools.clapperboard_publish.execute({ delivery: await delivery({ checking: true }) }, exec)
  assert.equal((await store.readVersions('demo'))[0].checking, true)
  const next = await tools.clapperboard_publish.execute({ delivery: await delivery({ label: 'v02', changed: [{ shots: ['a'], say: '开头接得有点跳，我改顺了' }] }) }, exec)
  assert.ok(next.text.startsWith('已交片 demo · v02') && !next.text.includes('导演还在检查'))
  const both = await store.readVersions('demo')
  assert.deepEqual(both.map((item) => [item.label, item.checking === true, item.open.length]), [['v01', false, 0], ['v02', false, 0]])
})

test('notes list: a circle made with 不行 says which of the director\'s lines it answers', async (t) => {
  const { store, tools, exec } = await setup(t)
  await store.writeVersions('demo', [minimalVersion('v01', { video: 'media/v01.mp4', changed: [{ shots: ['b'], say: '结尾竖排大字换成了「船还在走」' }] })])
  await store.writeShots('demo', 'v01', minimalShots())
  const stamp = new Date().toISOString()
  await store.writeNotes('demo', [
    { id: 'n1', kind: 'frame', version: 'v01', frame: 18, shot: { id: 'b', index: 2 }, comment: '这行字再大一点', state: 'sent', created: stamp, sentAt:stamp, thread: [] },
    { id: 'n2', kind: 'frame', version: 'v01', frame: 3, shot: { id: 'a', index: 1 }, comment: '亮一点', state: 'sent', created: stamp, sentAt:stamp, thread: [] },
  ])
  const before = await tools.clapperboard_notes.execute({ action: 'list' }, exec)
  assert.ok(!before.text.includes('回的「不行」'))
  assert.equal((await setAck(store, 'demo', { version: 'v01', kind: 'changed', index: 0, state: 'noted', note: 'n1' })).ack, 'noted')
  const listed = await tools.clapperboard_notes.execute({ action: 'list' }, exec)
  const blocks = listed.text.split('\n- ')
  const n1 = blocks.find((block) => block.startsWith('n1'))
  const n2 = blocks.find((block) => block.startsWith('n2'))
  assert.ok(n1.includes('这条是对你在 v01 说的「结尾竖排大字换成了「船还在走」」，镜头 b回的「不行」'))
  assert.ok(!n2.includes('回的「不行」'))
})

test('lamp: the same open line carried from cut to cut is listed once, on the cut that first said it', async (t) => {
  const { store } = await setup(t)
  const { computeInbox } = await import('../host/inbox.js')
  const nag = { shots: [], say: '检查没过：有两处剪得偏慢' }
  const listen = { shots: [], say: '配乐请你戴耳机听一遍' }
  const versions = [
    minimalVersion('v01', { open: [nag, listen] }),
    minimalVersion('v02', { open: [nag, { shots: ['a'], say: '这一镜的手还有点糊' }, listen] }),
    minimalVersion('v03', { open: [nag] }),
    minimalVersion('v04', { open: [] }),
    minimalVersion('v05', { open: [nag] }),
  ]
  await store.writeVersions('demo', versions)
  const film = await store.getFilm('demo')
  const { items } = await computeInbox(store, film, versions, [], { directorContinued: false })
  const open = items.filter((item) => item.kind === 'open').map((item) => `${item.version} ${item.id} ${item.say}`)
  assert.deepEqual(open.sort(), [
    'v01 open:v01:0 检查没过：有两处剪得偏慢',
    'v01 open:v01:1 配乐请你戴耳机听一遍',
    'v02 open:v02:1 这一镜的手还有点糊',
    'v05 open:v05:0 检查没过：有两处剪得偏慢', // said again after a cut that did not say it: that is news
  ])
})

test('models summary: an ability only some films use is not something to stop for', async () => {
  const { createModels } = await import('../host/models.js')
  const caps = (asr) => [
    { cap: 'img.gen', level: '必配', state: '有', via: 'mopass' },
    { cap: 'vid.i2v', level: '必配', state: '有', via: 'mopass' },
    { cap: 'asr', level: asr, state: '缺' },
  ]
  const summary = async (asr, exit) => createModels({ home: '/nonexistent-cb-home', runner: { async run() { return { ok: true, stdout: JSON.stringify({ exit, sources: {}, caps: caps(asr) }) } } } }).summary()
  const optional = await summary('可选', 0)
  assert.match(optional, /没配、但不配也能做片：[^。]*把语音转成文字[^。]*现在不用停下、不用让他去配/)
  assert.ok(!/缺：[^。]*把语音转成文字/.test(optional), optional)
  const must = await summary('必配', 2)
  assert.match(must, /缺：[^。]*把语音转成文字[^。]*请负责人在板子的『模型』里配/)
})

test('folder note: one line sends the director to speak.md and first-cut.md; the note before that line upgrades', async (t) => {
  const { store } = await setup(t)
  const current = agentsMarkdown(store.filmsRoot)
  const rule = current.split('\n').filter((line) => line.startsWith('- 放到板子上给负责人看的每一句话'))
  assert.equal(rule.length, 1)
  for (const word of ['references/speak.md', 'references/first-cut.md', '白话', '能点的选项']) assert.ok(rule[0].includes(word), word)
  for (const doc of ['references/speak.md', 'references/first-cut.md']) assert.ok(existsSync(skillFile(doc)), doc)
  const previous = current.split('\n').filter((line) => line !== rule[0]).join('\n')
  await mkdir(store.filmsRoot, { recursive: true })
  await writeFile(join(store.filmsRoot, 'AGENTS.md'), previous)
  assert.equal(await ensureRootAgents(store, { present: true }), true)
  assert.equal(await readFile(join(store.filmsRoot, 'AGENTS.md'), 'utf8'), current)
})

test('skill: the rule on how to talk to the owner lives in one page; the others point to it', () => {
  const read = (relative) => readFileSync(skillFile(relative), 'utf8')
  const speak = read('references/speak.md')
  for (const word of ['刀长', 'LUFS', '盲看', '对账', '门禁', '预设', 'EDL', 'seed', 'token', '文件路径', '脚本名']) assert.ok(speak.includes(word), word)
  for (const plainLine of ['我检查过了，没发现问题', '声音大小合适', '想快就圈给我']) assert.ok(speak.includes(plainLine), plainLine)
  const skill = read('SKILL.md')
  assert.ok(skill.includes('references/speak.md') && skill.includes('references/first-cut.md'))
  // The word table itself is not copied into SKILL.md: the section on talking to him points to the page.
  const section = skill.slice(skill.indexOf('## 怎么问他、怎么对他说话'), skill.indexOf('## 他不在的时候'))
  assert.ok(section.includes('规矩只在 `references/speak.md`') && !section.includes('刀长') && !section.includes('LUFS'))
  const note = read('templates/delivery_note.json')
  assert.deepEqual(insideWords([note.replace(/"(shots|note|verdict|version|shot|id|image|video)":\s*("[^"]*"|\[[^\]]*\])/g, '')]), [])
  const first = read('references/first-cut.md')
  for (const word of ['20 分钟', '--checking', '一轮', '3 位']) assert.ok(first.includes(word), word)
})
