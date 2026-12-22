import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { awaitsReply, computeInbox, inboxCounts, noteForOwner, serviceTrouble } from '../host/inbox.js'
import { minimalFilm, minimalVersion, tempDir } from './helpers.js'

// The lamp's number is what he really has to answer, and the bar that says it never moves or covers the picture.
async function page() {
  const text = await readFile(new URL('../client/src/19-said.js', import.meta.url), 'utf8')
  const start = text.indexOf('function saidKind('), end = text.indexOf('\n    // ---- end of the pure rules', start)
  assert.ok(start > 0 && end > start, 'the pure rules are found in 19-said.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { awaitsReply, saidPile, bubblePlace, askFirst }`)()
}
const RAW = '天空已经换成晚霞了，但去掉电线杆这一步没跑通：出图通道报「gpt-image-test 模型不支持当前 ChatGPT 账号」。先把还有电线杆的给你看，通道配好再去掉。'

test('trouble: a raw service error becomes one plain sentence, whatever the service and the wording', () => {
  assert.equal(serviceTrouble(RAW), '出图现在用不了，这一处还没改成。')
  for (const [text, say] of [
    ['出视频返回 429，额度用完了，这一镜没换。', '出视频'],
    ['配音接口报错：401 Unauthorized', '配音'],
    ['音乐那边 API 密钥过期，没出来。', '配乐'],
    ['出图报错：余额不足', '出图'],
    ['Image request failed: HTTP 403 forbidden', '出图'],
    ['error: rate limit exceeded', '导演用的一个模型'],
    ['openai 请求超时，没拿到结果。', '导演用的一个模型'],
  ]) assert.equal(serviceTrouble(text), `${say}现在用不了，这一处还没改成。`, text)
})

test('trouble: a sentence about the film is never taken for one', () => {
  for (const text of [
    '出视频的模型不支持竖屏，这一镜没改成。', '把手机上的字改成余额不足，还没改。', '海报「权限」那两个字没改。',
    '片尾的网址 https://example.com 和账号放不下，没改。', 'shot-03 这一镜超时两秒，没压下来。', '屏幕上那行报错「权限不足」没改成白色。',
    'ChatGPT 的账号页面这一镜没重拍。', '墙上的密钥图案没改成。', '我做不了真人实拍。', '', null, undefined,
  ]) assert.equal(serviceTrouble(text), '', String(text))
})

test('trouble: the page never gets the raw words, in the answer or in the thread; what is stored is untouched', () => {
  const answer = { verdict: 'not_fixed', text: RAW, version: 'v01', at: '2026-12-20T00:00:00.000Z' }
  const note = { id: 'n1', state: 'review', answer, thread: [{ by: 'owner', text: '补一下' }, { by: 'director', text: RAW, answer }] }
  const kept = structuredClone(note), shown = noteForOwner(note)
  assert.doesNotMatch(JSON.stringify(shown), /gpt-|ChatGPT/)
  assert.equal(shown.thread[0].text, '补一下')
  assert.deepEqual(note, kept)
  // One that was fixed keeps its words even when it tells of an error on the way.
  const fixed = { id: 'n2', answer: { ...answer, verdict: 'fixed' } }
  assert.equal(noteForOwner(fixed).answer.text, RAW)
  assert.deepEqual(noteForOwner({ id: 'n3' }), { id: 'n3' })
})

async function count(t, { versions, notes = [] }) {
  const dir = await tempDir(t), store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const film = minimalFilm('demo')
  await store.createFilm(film)
  const { items } = await computeInbox(store, film, versions, notes, { directorContinued: false })
  const { lamp } = await inboxCounts(store, film, versions, notes, { directorContinued: false })
  const rules = await page()
  assert.deepEqual(items.map(rules.awaitsReply), items.map(awaitsReply), 'the page and Host count by the same rule')
  assert.equal(items.filter(rules.awaitsReply).length, lamp, 'the cover and the lamp say the same number')
  return { lamp, items, piles: items.map((i) => rules.saidPile(i, i.state === 'new' ? null : i.state, true, false)) }
}
const reply = (id, answer, extra = {}) => ({ id, film: 'demo', version: 'v01', kind: 'note', state: 'review', comment: 'c', shot: { id: 'a' }, frame: 1, created: '2026-12-01T00:00:00.000Z',
  answer: { version: 'v02', at: '2026-12-20T00:00:00.000Z', shots: ['a'], verdict: 'fixed', text: '改好了', ...answer }, ...extra })
const cuts = (last = {}) => [minimalVersion('v01', { at: '2026-12-01T00:00:00.000Z' }), minimalVersion('v02', { at: '2026-12-20T00:00:00.000Z', ...last })]

test('count: 没改成 waits on him; the same reply that only carries a service error does not, and lies under 告诉你一声的', async (t) => {
  const plain = await count(t, { versions: cuts(), notes: [reply('n1', { verdict: 'not_fixed', text: '我做不了真人实拍' })] })
  assert.equal(plain.lamp, 1)
  assert.deepEqual(plain.piles, ['wait'])
  const raw = await count(t, { versions: cuts(), notes: [reply('n1', { verdict: 'not_fixed', text: RAW })] })
  assert.equal(raw.lamp, 0)
  assert.deepEqual(raw.piles, ['tell'])
  assert.doesNotMatch(raw.items[0].say, /gpt-|ChatGPT/)
})

test('count: an idea taken back, a telling and a change a newer cut replaced do not wait; what was not done does', async (t) => {
  const idea = (extra) => ({ id: 'i1', kind: 'idea', q: '让光先进来', at: { shot: 'a' }, options: [{ label: '现在这样', shot: 'a' }, { label: '按这个改', shot: 'a' }], ...extra })
  assert.equal((await count(t, { versions: cuts({ decide: [idea()] }) })).lamp, 1)
  assert.equal((await count(t, { versions: cuts({ decide: [idea({ withdrawn: true, withdrawnAt: '2026-12-20T01:00:00.000Z' })] }) })).lamp, 0)
  assert.equal((await count(t, { versions: cuts({ open: [{ say: '片尾还没配乐', shots: ['b'] }] }) })).lamp, 0)
  const [first, last] = cuts()
  assert.equal((await count(t, { versions: [{ ...first, changed: [{ say: '推近', shots: ['a'] }] }, last] })).lamp, 0)
  // His note is on the older cut. Answered in the newest: waits. Answered in the older one: only what was not done still waits.
  assert.equal((await count(t, { versions: cuts(), notes: [reply('n1')] })).lamp, 1)
  assert.equal((await count(t, { versions: cuts(), notes: [reply('n1', { version: 'v01' })] })).lamp, 0)
  assert.equal((await count(t, { versions: cuts(), notes: [reply('n1', { version: 'v01', verdict: 'not_fixed', text: '做不了' })] })).lamp, 1)
})

// test/eff-counts.test.js seeds a reply he has passed; this is the rule that made its shot matter.
test('count: a reply he already said 行 to takes in the delivery line about the same shot, and only that one', async (t) => {
  const changed = [{ say: '甲推近', shots: ['a'] }, { say: '乙压暗', shots: ['b'] }]
  const { lamp, items } = await count(t, { versions: cuts({ changed }), notes: [reply('n1', {}, { state: 'passed' })] })
  assert.equal(lamp, 1)
  assert.deepEqual(items.filter(awaitsReply).map((i) => i.say), ['乙压暗'])
})

test('bar: at every measured window it lies clear of the picture, and has one height for everything', async () => {
  const { bubblePlace } = await page()
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })
  for (const [name, view, head, film, row, at] of [
    ['1440x884', box(392, 12, 707, 860), box(392, 12, 707, 64), box(392, 136, 707, 398), box(561, 534, 538, 54), 'top'],
    ['1440x760', box(392, 12, 707, 736), box(392, 12, 707, 64), box(392, 91, 707, 398), box(561, 489, 538, 54), 'row'],
    ['1000x760', box(168, 12, 496, 736), box(168, 12, 496, 64), box(168, 121, 496, 279), box(168, 454, 496, 44), 'row'],
    ['tall film', box(392, 12, 707, 860), box(392, 12, 707, 64), box(600, 76, 291, 518), box(673, 594, 426, 54), 'row'],
  ]) {
    const p = bubblePlace(view, head, film, row), top = view.top + p.top, bottom = top + p.height
    assert.equal(p.at, at, name)
    assert.ok(p.height >= 44, name)
    assert.ok(bottom <= film.top || top >= film.bottom, `${name}: clear of the picture`)
    assert.ok(top >= head.bottom, `${name}: clear of the head`)
    if (at === 'row') assert.equal(bottom, row.bottom, `${name}: level with the line it stands in for`)
  }
  assert.equal(bubblePlace(box(0, 0, 500, 700), box(0, 0, 500, 64), undefined, undefined).at, 'top')
})

test('order: nobody pops before both are known; a blocking question, then a 设定 to pick, then the rest', async () => {
  const { askFirst } = await page()
  for (const [cards, bubble, first] of [
    ['wait', true, null], [true, 'wait', null], ['wait', 'nod', null],
    [true, 'nod', 'bubble'], [true, true, 'cards'], [false, true, 'bubble'], [true, false, 'cards'], [false, false, null],
    [undefined, true, 'bubble'], [true, undefined, 'cards'], [undefined, undefined, null],
  ]) assert.equal(askFirst({ cards, bubble }), first, `${cards} / ${bubble}`)
})
