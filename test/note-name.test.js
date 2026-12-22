import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The name a thing of his carries in the composer (the chip) and in the 意见 list: it says what it is and what is in it, so
// two of them never read the same (「改字」「改字」, or two blank rows). Pure, read out of client/src/19-said.js.
async function rules() {
  const text = await readFile(new URL('../client/src/19-said.js', import.meta.url), 'utf8')
  const start = text.indexOf('function saidKind(')
  const end = text.indexOf('\n    // ---- end of the pure rules', start)
  assert.ok(start > 0 && end > start, 'the pure rules are found in 19-said.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { noteName, versionName }`)()
}
const t = s => s
const shots = [{ id: 's0', start: 0, end: 60 }, { id: 's1', start: 60, end: 150 }, { id: 's2', start: 150, end: 240 }]

test('note name: a changed line says both the old words and the new, cut short', async () => {
  const { noteName } = await rules()
  assert.equal(noteName({ kind: 'text', text: { from: '终于寄出去了', to: '终于寄到了' } }, shots, 30, t), '改字：「终于寄出去了 → 终于寄到了」')
  const long = noteName({ kind: 'text', text: { from: '很长很长很长很长的一句旧台词', to: '同样很长很长很长的一句新台词' } }, shots, 30, t)
  assert.equal(long, '改字：「很长很长很长很… → 同样很长很长很…」')
  // Two changes on one film never read the same.
  assert.notEqual(noteName({ kind: 'text', text: { from: 'A', to: 'B' } }, shots, 30, t), noteName({ kind: 'text', text: { from: 'A', to: 'C' } }, shots, 30, t))
  // A long line changed near its end: the name shows the part that differs, not the same opening twice.
  assert.equal(noteName({ kind: 'text', text: { from: '我写下了第一封信，终于寄出去了。', to: '我写下了第一封信，终于寄到了。' } }, shots, 30, t), '改字：「…于寄出去了。 → …于寄到了。」')
  assert.equal(noteName({ kind: 'text', text: { from: '我写下了第一封信，终于寄出去了。', to: '我写下了第一封信，终于寄出去了！！' } }, shots, 30, t), '改字：「…出去了。 → …出去了！！」')
  // A line emptied still says so.
  assert.equal(noteName({ kind: 'text', text: { from: '旧字', to: '' } }, shots, 30, t), '改字：「旧字 → （删掉）」')
})

test('note name: a look-back point says which shot and when', async () => {
  const { noteName } = await rules()
  assert.equal(noteName({ kind: 'mark', frame: 125 }, shots, 30, t), '回看点：第 2 个镜头 00:04 这里')
  assert.equal(noteName({ kind: 'mark', frame: 0 }, shots, 30, t), '回看点：第 1 个镜头 00:00 这里')
  // A frame past the last shot (a cut made shorter since) still names the time.
  assert.equal(noteName({ kind: 'mark', frame: 900 }, shots, 30, t), '回看点：00:30 这里')
  // His own sentence on it wins: that is what he will look for.
  assert.equal(noteName({ kind: 'mark', frame: 125, comment: '这里太暗' }, shots, 30, t), '这里太暗')
})

test('note name: his own words first; 定稿 and a wordless circle still get a name of their own', async () => {
  const { noteName } = await rules()
  assert.equal(noteName({ kind: 'frame', frame: 70, comment: '  这封信再亮一点 ' }, shots, 30, t), '这封信再亮一点')
  assert.equal(noteName({ decision: { final: 'v3' }, comment: 'x' }, shots, 30, t), '定稿')
  assert.equal(noteName({ kind: 'frame', frame: 70, comment: '' }, shots, 30, t), '圈了一处：第 2 个镜头 00:02')
  assert.equal(noteName({ kind: 'film', comment: '' }, shots, 30, t), '意见')
  // A 设定 he settled: the host's sentence to the director still says 认定 (host/cards.js); on the board it reads 设定.
  assert.equal(noteName({ kind: 'film', comment: '认定「阿禾」：就是第 2 张' }, shots, 30, t), '设定「阿禾」：用第 2 张')
  assert.equal(noteName({ kind: 'film', comment: '我认定这个结尾不行' }, shots, 30, t), '我认定这个结尾不行')
})

test('version name: 「第 N 版」 by its place among the cuts, with 最新 and 定稿 said in words', async () => {
  const { versionName } = await rules()
  const versions = [{ label: 'v1' }, { label: 'v2' }, { label: 'v7' }]
  // 12-20: the director's first cut was v02 behind the scenes (it never handed over v01). On the board the first cut he
  // sees is 「第 1 版」 whatever the director called it: the name is its place among the cuts he was given.
  assert.equal(versionName('v02', [{ label: 'v02' }], null, t), '第 1 版（最新）')
  assert.equal(versionName('v1', versions, null, t), '第 1 版')
  assert.equal(versionName('v7', versions, null, t), '第 3 版（最新）')
  assert.equal(versionName('v2', versions, 'v2', t), '第 2 版（定稿）')
  assert.equal(versionName('v7', versions, 'v7', t), '第 3 版（最新）（定稿）')
  assert.equal(versionName('nope', versions, null, t), '这一版')
})
