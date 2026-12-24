import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mountClient } from './mount.js'
import { fakeComposer } from './fake-composer.js'

// What he wrote and nothing has used yet must never go without a word: the start box, and the three desks it opens.
const WORDS = '第一条的开头好，中间慢一点'
const clip = name => ({ name, type: 'video/mp4', size: 9, lastModified: 1 }), photo = { name: 'cup.png', type: 'image/png', size: 9, lastModified: 1 }
const cutOne = { label: 'v01', at: '2026-01-01T00:00:00Z', video: true, fps: 25, frames: 50 }
const beat = i => ({ start: i, frame: i, role: '开头', evidence: '近景', why: '抓人', adapt: '换成杯子', heading: '', detail: '' })
const plan = { thesis: '先近后远', test: '换掉开头', beats: [beat(0), beat(1)], name: '' }
const study = { id: 'st1', rev: 'r1', duration: 4, frames: [0, 1].map(at => ({ at, image: 'x' })), local: plan }

/** One film on the board. `world` can change between polls; `storage` is what a reload or a visit elsewhere leaves behind. */
async function board({ sid = 's', storage = new Map(), world = {}, more = {}, ...options } = {}) {
  Object.assign(world, { sid, versions: [], ...world })
  const film = () => ({ id: 'f', title: '片', latest: world.versions.at(-1) || null, session: world.sid ? { id: world.sid } : null })
  const composer = options.composer || fakeComposer({ films: 's:f', storage })
  const page = mountClient({ storage, composer, answers: {
    film: () => ({ film: film(), versions: world.versions, notes: [] }), films: () => ({ films: [film()] }), composer: { chips: [] }, sessions: { sessions: [] }, story: () => world.story || null,
    models: { ready: true, abilities: [], providers: [], local: [] }, reference: () => ({ study: world.study || null, hub: {} }), 'reference.recent': { items: [] }, ...more } })
  const draw = () => page.show('Room', { film: film(), back() {} })
  // The ten-second poll and the film list, now.
  const poll = async () => { page.inside("emitThings({type:'peer',film:'f'})"); await draw(); await page.settle() }
  await draw()
  return { page, world, storage, composer, poll, draw, box: () => composer.s.draft, start: () => page.fields().find(f => f.props['aria-label'] === '想拍什么？')?.props.value }
}
const times = (text, words) => text.split(words).length - 1

test('the start box: words not handed over yet are still there after a reload', async () => {
  const a = await board()
  await a.page.write(0, WORDS)
  a.page.leave()
  const b = await board({ storage: a.storage })
  assert.equal(b.start(), WORDS)
})

test('the start box: a first cut arrives while he is writing, and the words go in after what the director\'s box holds, once', async () => {
  const b = await board()
  b.composer.type('先说的一句')
  await b.page.write(0, WORDS)
  b.world.versions = [cutOne]
  await b.poll()
  assert.match(b.page.text, /看片界面/)
  assert.match(b.box(), new RegExp('^先说的一句\\s+' + WORDS + '$'))
  await b.poll(); await b.poll()
  assert.equal(times(b.box(), WORDS), 1)
  b.page.leave()
  const again = await board({ storage: b.storage, world: { versions: [cutOne] } })
  await again.poll()
  assert.equal(times(again.box(), WORDS), 1, 'back with the unsent draft it is part of, not a second time')
  assert.ok(![...b.storage.keys()].some(k => k.startsWith('cb-start:')))
})

test('the start box: a story board takes its place the same way', async () => {
  const b = await board()
  await b.page.write(0, WORDS)
  b.world.story = { film: 'f', rev: 1, cards: [{ key: 'a', line: '猫跳上窗台', hasImage: false }] }
  b.page.leave(); await b.draw(); await b.page.settle()
  assert.equal(b.start(), undefined)
  assert.equal(times(b.box(), WORDS), 1)
})

test('the start box: the words are let go only when the director\'s box really took them', async () => {
  const b = await board()
  await b.page.write(0, WORDS)
  b.composer.s.inits = 'blocked'
  b.world.versions = [cutOne]
  await b.poll()
  assert.equal(b.box(), '')
  assert.ok([...b.storage.values()].some(v => v.includes(WORDS)), 'still stored')
  b.composer.s.inits = 'applied'
  b.composer.type('他接着写'); await b.page.settle(20)
  assert.equal(times(b.box(), WORDS), 1)
})

test('the start box: with no director yet the words wait, he can see them where he looks for one, and they go in once there is one', async () => {
  const b = await board({ sid: null })
  await b.page.write(0, WORDS)
  b.world.versions = [cutOne]
  await b.poll()
  assert.equal(b.box(), '')
  await b.page.press('找导演')
  assert.match(b.page.text, new RegExp(WORDS))
  b.world.sid = 's'
  await b.poll()
  assert.equal(times(b.box(), WORDS), 1)
})

test('combining takes: the sentence he wrote with the clips is on that page, and reaches the director once the cut is in', async () => {
  const edit = { rev: 'e1', assets: [{ id: 'a', duration: 2 }, { id: 'b', duration: 2 }, null], cuts: [.33, .66], picks: [0, 1, 0], output: { id: 'o' } }
  const b = await board({ more: { try: { edit, looks: [] }, 'try.publish': () => { b.world.versions = [cutOne]; return { label: 'v01' } } } })
  await b.page.write(0, WORDS)
  await b.page.drop(clip('1.mp4'), clip('2.mp4'))
  b.page.inside('window.held_=f=>tryHeld.set(f,"f")'); b.page.inside('startKept').get('f').files.forEach(b.page.env.held_)
  b.page.inside("TryScreen=()=>null")   // the player, again
  await b.page.press('挑着拼成一条')
  assert.match(b.page.text, new RegExp(WORDS))
  await b.page.press('用作这部片')
  await b.poll()
  assert.match(b.page.text, /看片界面/)
  assert.equal(times(b.box(), WORDS), 1)
})

test('learning from a link: his words come along without the link, and once they are in a chip they are not sent again', async () => {
  const b = await board({ more: { 'reference.read': () => ({ study }) } })
  b.world.study = null
  await b.page.write(0, '学这条 https://v.douyin.com/abc/ 的节奏')
  await b.page.press('看它怎么拍的')
  assert.equal(b.page.fields().find(f => f.props['aria-label'] === '粘贴抖音或小红书链接').props.value, 'https://v.douyin.com/abc/')
  // Reading costs a call and needs a key; the answer is what counts here.
  b.page.leave()
  const c = await board({ storage: b.storage, more: { reference: { study: null, hub: { configured: true } }, 'reference.read': { study } } })
  await c.page.press('看它怎么拍的'); await c.page.press('读取一次'); await c.page.press('挑拍法')
  assert.equal(c.page.all(n => n.tag === 'textarea').at(-1).props.value, '学这条 的节奏')
  await c.page.press('加入待发')
  assert.equal(c.composer.s.occurrences.length, 1)
  assert.match(c.composer.s.occurrences[0].clipboardText + c.composer.s.occurrences[0].ref, /学这条 的节奏/)
  assert.equal(c.start(), '')
  c.world.versions = [cutOne]
  await c.poll()
  assert.equal(times(c.box(), 'v.douyin.com'), 0)
})

test('the start box: words given to the director by the button are not given again when the cut arrives', async () => {
  const b = await board()
  await b.page.write(0, WORDS)
  await b.page.press('发给导演')
  assert.deepEqual([...b.composer.s.sent], [WORDS])
  assert.equal(b.start(), '')
  b.world.versions = [cutOne]
  await b.poll()
  assert.equal(b.box(), '')
  assert.equal(b.composer.s.sent.length, 1)
})

test('two windows: words sent from one leave the other one too; different words there stay', async () => {
  const b = await board()
  await b.page.write(0, WORDS)
  const [key, stored] = [...b.storage].find(([, v]) => v.includes(WORDS))
  const gone = oldValue => { b.storage.delete(key); b.page.inside("window.dispatch_=(e)=>startStored(e)"); b.page.env.dispatch_({ key, oldValue, newValue: null }) }
  gone(stored); await b.page.settle()
  assert.equal(b.start(), '')
  await b.page.write(0, '另外一句')
  gone(stored); await b.page.settle()
  assert.equal(b.start(), '另外一句')
  assert.ok([...b.storage.values()].some(v => v.includes('另外一句')))
})

test('no director yet, and he hands it over: the words stay in sight until the new director\'s box has them, then once', async () => {
  const b = await board({ sid: null, more: { 'film.director': () => { b.world.sid = 's'; return { film: {} } } } })
  await b.page.write(0, WORDS)
  b.composer.s.inits = 'blocked'
  await b.page.press('发给导演'); await b.poll()
  assert.equal(b.start(), WORDS)
  b.composer.s.inits = 'applied'
  b.composer.type('你好'); await b.page.settle(20)
  assert.equal(times(b.box(), WORDS), 1)
  assert.equal(b.composer.s.sent.length, 0, 'something else of his is in that box: not ours to send')
  assert.equal(b.start(), '')
})

test('the director\'s column comes out for the words only when he pressed for it, never over a cut that arrived by itself', async () => {
  const watch = b => { b.page.env.shown_ = []; b.page.inside('revealChat=sid=>{window.shown_.push(sid)}'); return b.page.env.shown_ }
  const b = await board(), quiet = watch(b)
  await b.page.write(0, WORDS)
  b.world.versions = [cutOne]
  await b.poll()
  assert.equal(times(b.box(), WORDS), 1)
  assert.deepEqual([...quiet], [])
  const c = await board({ sid: null, more: { 'film.director': () => { c.world.sid = 's'; return { film: {} } } } }), asked = watch(c)
  await c.page.write(0, WORDS)
  await c.page.press('发给导演'); await c.poll()
  assert.deepEqual([...c.composer.s.sent], [WORDS])
  assert.equal(c.box(), '')
  assert.deepEqual([...asked], ['s'])
})

test('a photo with a sentence beside it: the sentence is not the name, so it still reaches the director; a name is in the film already', async () => {
  for (const [said, reaches] of [['拍得温柔一点，像早晨', 1], ['青瓷杯', 0]]) {
    const b = await board({ more: { 'series.make': () => { b.world.versions = [cutOne]; return { label: 'v01' } } } })
    await b.page.write(0, said)
    await b.page.drop(photo)
    await b.page.press('用这张图做短片')
    assert.equal(b.page.text.includes('这句会放进导演的输入框'), !!reaches)
    for (const [i, v] of ['青瓷杯', '标题', '说明', '标题二', '说明二'].entries()) await b.page.write(i + 1, v)   // the start box is field 0
    await b.page.press('做第一版'); await b.poll()
    assert.match(b.page.text, /看片界面/)
    assert.equal(times(b.box(), said), reaches, said)
  }
})

test('a pasted share text: the link and what the app wrote around it go, his own words stay', () => {
  const page = mountClient(), own = page.inside('startWordsOf')
  assert.equal(own('学这条 https://v.douyin.com/abc/ 的节奏'), '学这条 的节奏')
  assert.equal(own('7.92 复制打开抖音，看看【小明的作品】早安 https://v.douyin.com/abc/ Jic:/ 01/09\n只学开头'), '只学开头')
  assert.equal(own('学它的开头 7.92 复制打开抖音，看看【小明的作品】早安 https://v.douyin.com/abc/ Jic:/ 01/09'), '学它的开头')
  assert.equal(own('28 小明发布了一篇小红书笔记，快来看吧！ http://xhslink.com/a/x1，复制本条信息，打开【小红书】App查看精彩内容！'), '')
  assert.equal(own('https://v.douyin.com/abc/'), '')
})

test('files he had picked are not there when he comes back, and he is told so', async () => {
  const shots = ['b1', 'b2'].map(id => ({ id, heading: '原', detail: '原话', cue: '原', layout: 'top', hit: false, voice: 'a'.repeat(64), backdrop: 'b'.repeat(64), insert: null, voiceKind: 'audio' }))
  const props = { version: { label: 'v01', voice: true }, latest: 'v01' }, answers = { voice: { rev: 'x', mode: 'local', language: 'zh', music: null, shots } }
  const a = await desk('VoiceStudio', props, { answers })
  const slot = a.all(n => n.tag === 'input' && n.props.type === 'file' && /口播/.test(n.props['aria-label']))[0]
  slot.props.onChange({ target: { files: [{ name: 'new.wav', size: 9 }], value: '' } }); await a.settle()
  a.leave()
  const b = await desk('VoiceStudio', props, { storage: a.storage, answers })
  assert.match(b.text, /图片和文件要重新选/)
})

test('English: every word these pages can show has one', () => {
  const page = mountClient(), en = page.inside('en'), missing = []
  for (const name of ['34-start', '66-try', '68-reference', '69-series', '69-voice']) {
    const code = readFileSync(new URL('../client/src/' + name + '.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$|\s\/\/ .*$/gm, '')
    for (const [, words] of code.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) if (/[\u3400-\u9fff]/.test(words) && !/\\u/.test(words) && !(en[words] && !/[\u3400-\u9fff]/.test(en[words]))) missing.push(name + ' ' + words)
  }
  assert.deepEqual(missing, [])
})

const PUT = /已放进右边的框，按蓝色箭头才会发出去/
test('DSH does not send them: his words are in the box on the right, it says so where he is looking, and stops once they are sent or taken out', async () => {
  const b = await board()
  b.composer.s.sends = false
  assert.doesNotMatch(b.page.text, PUT)
  await b.page.write(0, WORDS)
  assert.equal(b.page.button('交给导演'), undefined)
  await b.page.press('发给导演')
  assert.equal(times(b.box(), WORDS), 1)
  assert.match(b.page.text, PUT)
  assert.doesNotMatch(b.page.text, /条还没发给导演/, 'said once')
  // Another film and back: they are still there, and so is the line.
  b.page.leave(); await b.draw(); await b.page.settle()
  assert.match(b.page.text, PUT)
  b.composer.s.draft = ''; b.composer.type(''); await b.page.settle(20)   // sent, or he took them out
  assert.doesNotMatch(b.page.text, PUT)
  // What he types there himself was not put there by this button.
  b.composer.type('自己写的'); await b.page.settle(20)
  assert.doesNotMatch(b.page.text, PUT)
})

test('no director yet: the line comes when the words are really in the new director\'s box, not before', async () => {
  const b = await board({ sid: null, more: { 'film.director': () => { b.world.sid = 's'; return { film: {} } } } })
  b.composer.s.sends = false
  await b.page.write(0, WORDS)
  b.composer.s.inits = 'blocked'
  await b.page.press('发给导演'); await b.poll()
  assert.doesNotMatch(b.page.text, PUT)
  b.composer.s.inits = 'applied'
  await b.poll(); await b.page.settle(20)
  b.page.leave(); await b.draw(); await b.page.settle(20)
  assert.equal(times(b.box(), WORDS), 1)
  assert.match(b.page.text, PUT)
})

test('一张图做短片 half filled: the way in says 接着做, also from a picture still in the box; given up, it is a new one again', async () => {
  const b = await board()
  await b.page.press('一张图做短片')
  await b.page.write(1, '青瓷杯'); await b.page.write(2, '一口清茶')
  b.page.leave(); await b.draw(); await b.page.settle()   // DSH's own sidebar, and back
  assert.match(b.page.text, /接着做/)
  assert.doesNotMatch(b.page.text, /一张图做短片/)
  assert.doesNotMatch(b.page.text, /重新选/, 'that is for the form to say')
  b.page.leave()
  const c = await board({ storage: b.storage })
  await c.page.drop(photo)
  assert.equal(c.page.button('用这张图做短片'), undefined)
  await c.page.press('拿掉')
  await c.page.press('接着做')
  assert.equal(c.page.fields()[1].props.value, '青瓷杯')
  await c.page.press('关闭'); if (c.page.button('放弃修改')) await c.page.press('放弃修改')
  else { await c.page.write(1, '杯'); await c.page.press('关闭'); await c.page.press('放弃修改') }
  assert.match(c.page.text, /一张图做短片/)
  assert.doesNotMatch(c.page.text, /接着做/)
})

const waysOff = b => /\boff\b/.test(b.page.all(n => /cb-start-ways/.test(n.props.className || ''))[0].props.className)
test('words alone leave the three ways in open: after a reload that is how he gets back to the clips he was picking from', async () => {
  const b = await board()
  assert.equal(waysOff(b), false)
  await b.page.write(0, WORDS)
  assert.equal(waysOff(b), false)
  await b.page.drop(clip('1.mp4'))
  assert.equal(waysOff(b), true)
})

test('a pick he had not finished says so in the row, in the place of starting one, and opens where he left it', async () => {
  const edit = { rev: 'e1', assets: [{ id: 'a', duration: 2 }, { id: 'b', duration: 2 }, null], cuts: [.33, .66], picks: [0, 1, 0], output: null }, world = { edit }
  const b = await board({ more: { try: () => ({ edit: world.edit, looks: [] }) } }), ways = () => b.page.all(n => n.tag === 'button' && /cb-start-way\b/.test(n.props.className || ''))
  await b.page.write(0, WORDS)
  assert.equal(waysOff(b), false)
  assert.match(b.page.text, /接着挑/)
  assert.doesNotMatch(b.page.text, /从几版里挑着拼/)
  assert.equal(ways().length, 3)
  b.page.inside('TryScreen=()=>null')
  await b.page.press('接着挑')
  assert.match(b.page.text, /用作这部片/)
  // He takes the clips out again and closes: there is nothing to go on with.
  world.edit = { ...edit, assets: [null, null, null] }
  await b.page.press('关闭')
  assert.match(b.page.text, /从几版里挑着拼/)
  assert.doesNotMatch(b.page.text, /接着挑/)
})

test('words alone, then 学一条视频的拍法: they stand in that box, and go with it once', async () => {
  const more = { reference: { study, hub: {} } }, b = await board({ more })
  await b.page.write(0, WORDS)
  await b.page.press('学一条视频的拍法'); await b.page.press('挑拍法')
  assert.equal(b.page.fields().at(-1).props.value, WORDS)
  await b.page.press('加入待发')
  assert.match(b.composer.s.occurrences[0].ref, new RegExp(WORDS))
  assert.equal(b.start(), '')
})

test('words that never stood in the study box are not let go with it', async () => {
  const more = { reference: { study, hub: {} } }, b = await board({ more })
  await b.page.press('学一条视频的拍法'); await b.page.press('挑拍法'); await b.page.write(-1, '再慢一点')
  b.page.leave()
  const c = await board({ storage: b.storage, more })
  await c.page.write(0, WORDS)
  await c.page.press('学一条视频的拍法')
  assert.equal(c.page.fields().at(-1).props.value, '再慢一点')
  await c.page.press('加入待发')
  assert.equal(c.start(), WORDS)
})

test('words alone, then 一张图做短片: a name is filled in, a sentence is shown to be waiting', async () => {
  const b = await board()
  await b.page.write(0, '青瓷杯'); await b.page.press('一张图做短片')
  assert.equal(b.page.fields()[1].props.value, '青瓷杯')
  const c = await board()
  await c.page.write(0, WORDS); await c.page.press('一张图做短片')
  assert.equal(c.page.fields()[1].props.value, '')
  assert.match(c.page.text, new RegExp('这句会放进导演的输入框：' + WORDS))
})

// ---- the desks
const desk = async (name, props, { storage = new Map(), answers = {} } = {}) => {
  const page = mountClient({ storage, answers }), done = { closed: 0, ready: [] }
  await page.show(name, { id: 'f', close: () => done.closed++, ready: x => done.ready.push(x), connect() {}, ...props })
  return Object.assign(page, { done })
}
const values = page => page.fields().map(f => f.props.value)

test('a short from one photo: what he typed is there when he comes back, and gone once he gives it up or makes the film', async () => {
  const a = await desk('SeriesStudio', { seed: { photo, text: '' } })
  await a.write(0, '青瓷杯'); await a.write(1, '一口清茶'); await a.write(2, '晨光落在杯沿')
  a.leave()
  const b = await desk('SeriesStudio', { seed: { photo, text: '' } }, { storage: a.storage })
  assert.deepEqual(values(b).slice(0, 3), ['青瓷杯', '一口清茶', '晨光落在杯沿'])
  await b.press('关闭'); assert.equal(b.done.closed, 0, 'it asks first')
  await b.press('放弃修改'); assert.equal(b.done.closed, 1)
  const c = await desk('SeriesStudio', { seed: { photo, text: '' } }, { storage: a.storage })
  assert.deepEqual(values(c).slice(0, 3), ['', '', ''])
  for (const [i, v] of ['杯', '标题', '说明', '标题二', '说明二'].entries()) await c.write(i, v)
  c.leave()
  const d = await desk('SeriesStudio', { seed: { photo, text: '' } }, { storage: a.storage, answers: { 'series.make': { label: 'v01' } } })
  await d.press('做第一版')
  assert.deepEqual(d.done.ready, ['v01'])
  assert.deepEqual(values(await desk('SeriesStudio', { seed: { photo, text: '' } }, { storage: a.storage })), ['', '', '', '', ''])
})

test('a picture that came with him from the start box is gone after a reload like any other, and the form says so', async () => {
  const a = await desk('SeriesStudio', { seed: { photo, text: '' } })
  await a.write(0, '青瓷杯'); a.leave()
  const still = await desk('SeriesStudio', { seed: { photo, text: '' } }, { storage: a.storage })
  assert.doesNotMatch(still.text, /重新选。/); still.leave()
  const b = await desk('SeriesStudio', {}, { storage: a.storage })
  assert.equal(values(b)[0], '青瓷杯')
  assert.match(b.text, /图片和文件要重新选/)
})

test('changing a cut: his edits come back to the cut they were made on, not to another one', async () => {
  const copy = { name: '杯', language: 'zh', lines: [{ heading: '原标题', detail: '原说明', locked: false }, { heading: '二', detail: '二二', locked: false }] }
  const version = label => ({ label, series: { pages: copy.lines } }), answers = { series: copy }
  const a = await desk('SeriesStudio', { version: version('v01'), latest: 'v01' }, { answers })
  await a.write(0, '改过的标题'); a.leave()
  assert.equal(values(await desk('SeriesStudio', { version: version('v02'), latest: 'v02' }, { storage: a.storage, answers }))[0], '原标题')
  const back = await desk('SeriesStudio', { version: version('v01'), latest: 'v01' }, { storage: a.storage, answers: { ...answers, 'series.make': { label: 'v02' } } })
  assert.equal(values(back)[0], '改过的标题')
  await back.press('做成新版')
  assert.deepEqual(back.sent.at(-1).body.edits, [{ id: 'b1', heading: '改过的标题' }])
})

test('a new product on an old cut: the new words never land on the old picture', async () => {
  const copy = { name: '杯', language: 'zh', lines: [{ heading: '原标题', detail: '原说明', locked: false }, { heading: '二', detail: '二二', locked: false }] }
  const props = { version: { label: 'v01', series: { pages: copy.lines } }, latest: 'v01' }, answers = { series: copy }
  const a = await desk('SeriesStudio', props, { answers })
  await a.drop(photo); await a.write(0, '茶壶'); await a.write(1, '新标题'); a.leave()
  const b = await desk('SeriesStudio', props, { storage: a.storage, answers })
  assert.deepEqual(values(b).slice(0, 2), ['茶壶', '新标题'])
  assert.match(b.text, /图片和文件要重新选/)
  assert.ok(b.button('做成新版').props.disabled)
})

test('voice and picture: captions and cues come back, the files are picked again', async () => {
  const shots = ['b1', 'b2'].map(id => ({ id, heading: '原', detail: '原话', cue: '原', layout: 'top', hit: false, voice: 'a'.repeat(64), backdrop: 'b'.repeat(64), insert: null, voiceKind: 'audio' }))
  const props = { version: { label: 'v01', voice: true }, latest: 'v01' }, answers = { voice: { rev: 'x', mode: 'local', language: 'zh', music: null, shots } }
  const a = await desk('VoiceStudio', props, { answers })
  const at = values(a).indexOf('原话')
  await a.write(at, '新的一句原话'); a.leave()
  const b = await desk('VoiceStudio', props, { storage: a.storage, answers })
  assert.equal(values(b)[at], '新的一句原话')
  assert.doesNotMatch(JSON.stringify([...a.storage]), /a{64}/)
  await b.press('关闭'); await b.press('放弃修改')
  assert.equal(values(await desk('VoiceStudio', props, { storage: a.storage, answers }))[at], '原话')
})

test('learning from a video: what he picked and wrote comes back with the same study, and is gone once it is in the box', async () => {
  const answers = { reference: { study, hub: {} } }, composer = () => fakeComposer({ films: 's:f' })
  const a = await desk('ReferenceDesk', { sid: 's' }, { answers })
  await a.press('挑拍法')
  await a.write(-1, '再慢一点'); a.leave()
  const b = await desk('ReferenceDesk', { sid: 's' }, { storage: a.storage, answers })
  assert.equal(values(b).at(-1), '再慢一点')
  await b.press('加入待发')
  assert.equal(b.composer.s.occurrences.length, 1)
  const c = await desk('ReferenceDesk', { sid: 's' }, { storage: a.storage, answers })
  await c.press('挑拍法')
  assert.equal(values(c).at(-1), '')
  const other = await desk('ReferenceDesk', { sid: 's' }, { storage: a.storage, answers: { reference: { study: { ...study, rev: 'r2' }, hub: {} } } })
  await other.press('挑拍法')
  assert.equal(values(other).at(-1), '')
})

// The whole page: which box he can type in, from a new film to the first cut. The director's column is DSH's own; here it is a mark.
const pages = []
after(() => pages.forEach(p => p.leave()))
async function whole({ world = {}, ...options } = {}) {
  Object.assign(world, { sid: 's', versions: [], ...world })
  const film = () => ({ id: 'f', title: '片', state: 'active', latest: world.versions.at(-1) || null, session: world.sid ? { id: world.sid } : null, work: world.work || null })
  const composer = options.composer || fakeComposer(), page = mountClient({ composer, storage: options.storage, answers: {
    film: () => ({ film: film(), versions: world.versions, notes: [] }), films: () => ({ films: [film()] }), composer: { chips: [] }, sessions: { sessions: [] }, story: null,
    'film.director': () => { world.sid = 's'; return { film: {} } }, models: { ready: true, abilities: [], providers: [], local: [] }, reference: { study: null, hub: {} }, 'reference.recent': { items: [] } } })
  pages.push(page)
  page.inside('Director=()=>div("the-director","导演的框")')
  await page.show('Shell', { slot: {} }); await page.settle(20)
  const shell = () => page.all(n => /cb-split-root/.test(n.props.className || '')).at(0).props.className
  return { page, world, composer, start: () => !!page.fields().find(f => f.props['aria-label'] === '想拍什么？'), right: () => !/cb-split-nochat/.test(shell()),
    poll: async () => { page.inside("emitThings({type:'peer',film:'f'});refreshList()"); await page.settle(20) } }
}

test('one box: a new film has the start box and no column; the press sends, and from then on the column is the one box', async () => {
  const w = await whole()
  assert.deepEqual([w.start(), w.right()], [true, false])
  await w.page.write(0, WORDS); await w.page.press('发给导演'); await w.page.settle(20)
  assert.deepEqual([...w.composer.s.sent], [WORDS])
  assert.deepEqual([w.start(), w.right()], [false, true])
  assert.match(w.page.text, /片子做好会出现在这里/)
  assert.ok(w.page.button('一张图做短片'), 'the other ways in are still there')
  w.world.versions = [cutOne]; await w.poll()
  assert.deepEqual([w.start(), w.right()], [false, true])
})

test('one box: a film nobody directs yet starts the same way, and the press finds its director and sends', async () => {
  const w = await whole({ world: { sid: null } })
  assert.equal(w.start(), true)
  await w.page.write(0, WORDS); await w.page.press('发给导演'); await w.poll(); await w.poll()
  assert.deepEqual([...w.composer.s.sent], [WORDS])
  assert.deepEqual([w.start(), w.right()], [false, true])
})

test('one box: he opens the column himself, and what he had begun in the middle goes along, unsent', async () => {
  const w = await whole()
  await w.page.write(0, WORDS); await w.page.press('和导演说话'); await w.page.settle(20)
  assert.deepEqual([w.start(), w.right()], [false, true])
  assert.equal(times(w.composer.s.draft, WORDS), 1)
  assert.equal(w.composer.s.sent.length, 0)
})

test('one box: words he left in the director\'s box, or a director already spoken to, open on the column', async () => {
  const left = fakeComposer(); left.type('上次没发的')
  const spoken = fakeComposer(); spoken.s.blank = false
  for (const composer of [left, spoken]) { const w = await whole({ composer }); assert.deepEqual([w.start(), w.right()], [false, true]) }
})

test('one box: DSH refuses to send, so the words are on the right with the column out, and nothing is lost', async () => {
  const w = await whole(); w.composer.s.sends = false
  await w.page.write(0, WORDS); await w.page.press('发给导演'); await w.page.settle(20)
  assert.deepEqual([w.start(), w.right()], [false, true])
  assert.equal(times(w.composer.s.draft, WORDS), 1)
  assert.match(w.page.text, /你有 1 条还没发给导演/)
})

test('one box: a clip dropped while the director works still has its box and its page', async () => {
  const w = await whole(); w.composer.s.blank = false; w.composer.type(''); await w.page.settle(20)
  assert.equal(w.start(), false)
  await w.page.drop(clip('a.mp4'))
  assert.ok(w.page.button('看它怎么拍的'))
})
