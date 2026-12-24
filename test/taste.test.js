import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { createTaste } from '../host/taste.js'
import { mountClient } from './mount.js'
import { minimalFilm, tempDir } from './helpers.js'

// 口味: his standing wishes. One file, read by the director before a film, seen and changed on the board.
const DOC = `# 口味档案

来源：几部片的原话。

## 字

- 能靠画面讲的就不写字。不加解释性字幕。
- 界面画面有两种情况：
  - 真 App 录屏。
  - 用代码重画。

## 片尾

- 片尾要干脆，不拖。12-14 原话：「有点拖」。
`

async function host(t, config) {
  const home = await tempDir(t), dir = join(home, '.config/codetovideo')
  if (config !== undefined) { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'config.json'), config) }
  const taste = createTaste({ home }), store = createStore({ root: join(home, 'store'), filmsRoot: join(home, 'films') })
  const controller = { async list() { return { items: [] } }, async state() { return { running: false, pendingInput: [] } } }
  const handlers = createRouteHandlers({ store, getController: () => controller, taste })
  const call = async (method, body) => {
    const h = handlers.find(x => x.path === '/api/clapperboard.taste' && x.methods.includes(method))
    const r = await h.fetch(new Request('http://local/api/clapperboard.taste', { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }))
    return [r.status, await r.json()]
  }
  return { dir, taste, store, controller, call }
}

test('taste: nothing yet reads as empty; the first save makes the file, the next keeps the one before', async t => {
  const { dir, call } = await host(t), path = join(dir, 'taste/mine.md')
  const [, none] = await call('GET')
  assert.equal(none.text, '')
  const [status, first] = await call('POST', { text: '## 字\n\n- 少写字\n', rev: none.rev })
  assert.equal(status, 200)
  assert.equal(await readFile(path, 'utf8'), '## 字\n\n- 少写字\n')
  await call('POST', { text: '', rev: first.rev })
  assert.equal(await readFile(path + '.bak', 'utf8'), '## 字\n\n- 少写字\n')
})

test('taste: what the director wrote in between is not written over', async t => {
  const { dir, call } = await host(t, '{"taste":"mine"}'), path = join(dir, 'taste/mine.md')
  await mkdir(join(dir, 'taste')); await writeFile(path, DOC)
  const [, seen] = await call('GET')
  assert.equal(seen.text, DOC)
  await writeFile(path, DOC + '- 导演刚加的\n')
  assert.deepEqual(await call('POST', { text: 'x', rev: seen.rev }), [409, { error: 'stale' }])
  assert.match(await readFile(path, 'utf8'), /导演刚加的/)
})

test('taste: a name that is a path, a broken config and a body that is not text touch nothing else', async t => {
  for (const config of ['{"taste":"../../x"}', '{"taste":7}', 'not json']) {
    const { dir, taste } = await host(t, config)
    assert.equal((await taste.read()).path, join(dir, 'taste/mine.md'))
  }
  const { call } = await host(t)
  for (const body of [{ text: 5, rev: '' }, { text: 'x' }, { text: 'x'.repeat(200_001), rev: '' }]) assert.equal((await call('POST', body))[0], 400)
})

test('taste: the director is told where it is and how much there is, before the film begins', async t => {
  const { dir, taste, store, controller } = await host(t)
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  const film = createTools({ store, getController: () => controller, taste }).find(x => x.name === 'clapperboard_film')
  const say = async () => (await film.execute({}, { agent: { id: 's1' } })).text
  assert.match(await say(), /他的口味清单还是空的/)
  await mkdir(join(dir, 'taste'), { recursive: true }); await writeFile(join(dir, 'taste/mine.md'), DOC)
  assert.ok((await say()).includes(`他的口味清单：${join(dir, 'taste/mine.md')}（3 条，开工前先读完`))
})

const pure = () => {
  const s = readFileSync(new URL('../client/src/16-taste.js', import.meta.url), 'utf8')
  return Function(s.slice(s.indexOf('// <pure:taste>'), s.indexOf('// </pure:taste>')) + '\nreturn {tasteRead,tasteWrite,tasteText,tasteRaw,tasteLead,tasteEdit,tasteAdd}')()
}

test('taste: read and written back, the file is the same, with what is set in under a thing kept to it', () => {
  const { tasteRead, tasteWrite, tasteText, tasteRaw, tasteLead } = pure()
  assert.equal(tasteWrite(tasteRead(DOC)), DOC)
  const raw = tasteRead(DOC).groups[0].items[1]
  assert.equal(tasteText(raw), '界面画面有两种情况：\n- 真 App 录屏。\n- 用代码重画。')
  assert.equal(tasteRaw(tasteText(raw)), raw)
  assert.deepEqual(tasteLead('- 片尾要干脆，不拖。12-14 原话：「有点拖」。'), ['片尾要干脆，不拖。', '12-14 原话：「有点拖」。'])
  assert.deepEqual(tasteLead('- 只有一句'), ['只有一句', ''])
  // No heading at all, and lines that are not a list: still his words.
  for (const s of ['- 甲\n- 乙\n', '## 字\n\n一段话\n- 甲\n', '']) assert.equal(tasteWrite(tasteRead(s)).trim(), s.trim())
})

const pages = []
after(() => pages.forEach(p => p.leave()))
async function panel({ text = DOC, storage } = {}) {
  const file = { text, rev: 1, down: false }
  const page = mountClient({ storage, answers: { taste: (_, body) => {
    if (!body) return { text: file.text, rev: String(file.rev) }
    if (file.down) return { error: 'x' }
    if (body.rev !== String(file.rev)) return { error: 'stale' }
    file.text = body.text; file.rev++
    return { text: file.text, rev: String(file.rev) }
  } } })
  pages.push(page)
  await page.show('TastePanel', { close() {} }); await page.settle(5)
  const item = words => page.all(n => /cb-taste-item$/.test(n.props.className || '') && JSON.stringify(n.kids).includes(words)).at(0)
  return { page, file, item, open: async words => { item(words).props.onClick({}); await page.settle() } }
}

test('taste page: he writes one and it is in the file, under its own heading at the top', async () => {
  const { page, file, item } = await panel()
  await page.write(0, '转场别用黑场'); await page.press('记下'); await page.settle(5)
  assert.match(file.text, /^# 口味档案\n\n来源：几部片的原话。\n\n## 新记下的\n\n- 转场别用黑场\n\n## 字/)
  assert.ok(item('转场别用黑场'))
  assert.equal(page.fields()[0].props.value, '')
})

test('taste page: he changes one, takes one out and puts it back; nothing else in the file moves', async () => {
  const { page, file, open } = await panel()
  await open('片尾要干脆'); await page.write(1, '片尾两秒内收'); await page.press('存好'); await page.settle(5)
  assert.equal(file.text, DOC.replace('片尾要干脆，不拖。12-14 原话：「有点拖」。', '片尾两秒内收'))
  const before = file.text
  await open('界面画面有两种情况'); await page.press('删掉'); await page.settle(5)
  assert.doesNotMatch(file.text, /真 App 录屏/)
  await page.press('放回去'); await page.settle(5)
  assert.equal(file.text, before)
  // The only one under its heading: the way back stays where it was.
  await open('片尾两秒内收'); await page.press('删掉'); await page.settle(5)
  assert.match(page.text, /片尾0 条删掉了放回去/)
  await page.press('放回去'); await page.settle(5)
  assert.equal(file.text, before)
})

test('taste page: the director wrote to the file meanwhile, and both changes are there', async () => {
  const { page, file, open } = await panel()
  await open('片尾要干脆')
  file.text = file.text.replace('- 片尾要干脆，不拖。12-14 原话：「有点拖」。', '- 导演改过这条') + '- 导演刚加的\n'; file.rev++
  await page.write(1, '片尾两秒内收'); await page.press('存好'); await page.settle(5)
  for (const words of ['导演改过这条', '导演刚加的', '片尾两秒内收']) assert.ok(file.text.includes('- ' + words), words)
})

test('taste page: a save that fails says so and keeps his words, also after a reload', async () => {
  const storage = new Map(), { page, file, open } = await panel({ storage })
  file.down = true
  await page.write(0, '写了一半'); await page.press('记下'); await page.settle(5)
  assert.match(page.text, /没存上，你写的还在/)
  await open('片尾要干脆'); await page.write(1, '改了一半')
  const again = await panel({ storage })
  assert.deepEqual(again.page.fields().map(f => f.props.value), ['写了一半', '改了一半'])
  assert.equal(file.text, DOC)
})

test('taste page: an empty list says how to begin, and a long one opens folded', async () => {
  assert.match((await panel({ text: '' })).page.text, /还没有。写一条/)
  const long = await panel({ text: '## 字\n\n' + Array.from({ length: 13 }, (_, i) => `- 第${i}条`).join('\n') + '\n' })
  assert.match(long.page.text, /字13 条/)
  assert.doesNotMatch(long.page.text, /第0条/)
  await long.page.press('字13 条')
  assert.match(long.page.text, /第0条/)
})

test('the foot of the films opens it', async () => {
  const page = mountClient({ answers: { taste: { text: DOC, rev: '1' } } }); pages.push(page)
  await page.show('FirstRun', { films: [{ id: 'f' }], film: null, E: {}, showRail() {} })
  page.inside("firstRun.open('taste')"); await page.settle(5)
  assert.match(page.text, /口味每部片开工前/)
})
