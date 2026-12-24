import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client/src/34-start.js', import.meta.url), 'utf8')
const pure = src.slice(src.indexOf('// <pure:start>'), src.indexOf('// </pure:start>'))
const { startKind, startAdd, startTake, fileDrop, START_LINK } = new Function(pure + '\nreturn {startKind,startAdd,startTake,fileDrop,START_LINK}')()
const clip = (name) => ({ name, type: 'video/mp4' }), photo = (name) => ({ name, type: 'image/png' })

test('the start box: what is in it decides what the button does', () => {
  assert.equal(startKind('', []), null)
  assert.equal(startKind('  \n', []), null)
  assert.equal(startKind('拍一只猫', []), 'talk')
  assert.equal(startKind('学这条 https://v.douyin.com/abc/ 的节奏', []), 'study')
  assert.equal(startKind('一句话', [photo('a.png')]), 'studio')
  assert.equal(startKind('一句话', [clip('a.mp4')]), 'study')
  assert.equal(startKind('', [clip('a.mp4'), clip('b.mp4')]), 'try')
  assert.equal(startKind('', [{ name: 'A.MOV', type: '' }]), 'study')
})

test('the start box: a link is cut out of a share text without its punctuation', () => {
  assert.equal(START_LINK.exec('看这个（https://v.douyin.com/abc/），很好')[0], 'https://v.douyin.com/abc/')
})

test('the start box: three clips at most, one picture, never both kinds, and a wrong file changes nothing', () => {
  const had = [clip('1.mp4'), clip('2.mp4')]
  assert.deepEqual(startAdd(had, [clip('3.mp4'), clip('4.mp4')]).map((f) => f.name), ['2.mp4', '3.mp4', '4.mp4'])
  assert.deepEqual(startAdd(had, [photo('a.png'), photo('b.png')]).map((f) => f.name), ['b.png'])
  assert.deepEqual(startAdd([photo('a.png')], [clip('1.mp4')]).map((f) => f.name), ['1.mp4'])
  assert.equal(startAdd(had, [{ name: 'a.pdf', type: 'application/pdf' }]), had)
})

test('the start box: only links the board can read open the study; any other address goes to the director with his words', () => {
  assert.equal(startKind('看 https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60718293a4b', []), 'study')
  assert.equal(startKind('http://xhslink.com/a/AbCd12', []), 'study')
  assert.equal(startKind('给 https://example.com/shop 拍个片子', []), 'talk')
  assert.equal(startKind('https://notdouyin.com/abc', []), 'talk')
})

test('the start box: a file over the limit never goes in, what was there stays, and he is told which limit', () => {
  const MB = 1024 * 1024, had = [clip('1.mp4')]
  const video = startTake(had, [{ ...clip('big.mp4'), size: 32 * MB + 1 }]), picture = startTake([], [{ ...photo('big.png'), size: 24 * MB + 1 }])
  assert.deepEqual(video.files, had)
  assert.match(video.note, /32 MB/)
  assert.deepEqual(picture.files, [])
  assert.match(picture.note, /24 MB/)
  assert.equal(startTake([], [{ ...clip('ok.mp4'), size: 32 * MB }]).note, '')
  assert.equal(startTake([], [{ ...photo('ok.png'), size: 24 * MB }]).files.length, 1)
})

test('the start box: whatever did not go in is said', () => {
  assert.match(startTake([], [{ name: 'a.pdf', type: 'application/pdf' }]).note, /JPG/)
  assert.match(startTake([], [clip('1.mp4'), { name: 'a.pdf', type: 'application/pdf' }]).note, /JPG/)
  assert.match(startTake([photo('a.png')], [clip('1.mp4')]).note, /留了视频/)
  assert.match(startTake([clip('1.mp4')], [photo('a.png')]).note, /留了图片/)
  assert.match(startTake([], ['1', '2', '3', '4'].map((n) => clip(n + '.mp4'))).note, /最后三段/)
  assert.equal(startTake([], [clip('1.mp4'), clip('2.mp4')]).note, '')
})

test('the start box: MOV clips are combined like MP4 ones, with nothing said against them', () => {
  const mov = { name: 'a.MOV', type: 'video/quicktime' }
  const { files, note } = startTake([mov], [clip('1.mp4')])
  assert.deepEqual(files, [mov, clip('1.mp4')])
  assert.equal(note, '')
  assert.equal(startKind('', files), 'try')
  assert.equal(startKind('', [mov]), 'study')
})

test('dragging a file: enter, over, leave and drop all stay with the board, so the cover DSH shows can never be left behind', () => {
  const got = [], lit = [], zone = fileDrop((files) => got.push(...files), (on) => lit.push(on))
  const fire = (name, types = ['Files']) => {
    const e = { stopped: 0, prevented: 0, stopPropagation() { this.stopped++ }, preventDefault() { this.prevented++ }, relatedTarget: null, currentTarget: { contains: () => false }, dataTransfer: { types, files: ['a.mp4'] } }
    zone[name](e)
    return e
  }
  for (const name of ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop']) {
    assert.equal(fire(name).stopped, 1, name)
    const text = fire(name, ['text/plain'])
    assert.deepEqual([text.stopped, text.prevented], [0, 0], name + ' leaves dragged text alone')
  }
  assert.deepEqual(got, ['a.mp4'])
  assert.deepEqual(lit, [true, true, false, false])
  const none = fileDrop()
  assert.doesNotThrow(() => none.onDrop({ stopPropagation() {}, preventDefault() {}, dataTransfer: { types: ['Files'], files: ['a'] } }))
})

test('the start box: his words leave it only when the director\'s box really took them', async () => {
  const from = src.indexOf('      async function tell(words){'), body = src.slice(from, src.indexOf('\n      }\n', from) + 9)
  const run = async (answer, box = { draft: '', occurrences: [] }, sends = true) => {
    const seen = { cleared: 0, said: [], opened: 0, asked: 0, sent: 0 }, startPut = new Set()
    const env = { film: { id: 'f' }, sidOf: () => 'sid', chipInputOf: () => box && { state: { getSnapshot: () => box } },
      composerFill: (sid, prompt) => { seen.asked++; assert.equal(sid, 'sid'); assert.deepEqual(prompt, { text: '拍一只猫', references: [] }); return answer },
      say: (x) => seen.said.push(x), talk: () => seen.opened++, startKept: new Map(), startPut, startDone: () => seen.cleared++,
      composerSend: () => { seen.sent++; return sends } }
    await new Function(...Object.keys(env), body + '\nreturn tell')(...Object.values(env))('拍一只猫')
    return { ...seen, waits: startPut.size }
  }
  assert.deepEqual(await run('applied'), { cleared: 1, said: [], opened: 1, asked: 1, sent: 1, waits: 0 })
  // DSH did not send them: they are in its box, waiting for his arrow, and not here as well.
  assert.deepEqual(await run('applied', undefined, false), { cleared: 1, said: [], opened: 1, asked: 1, sent: 1, waits: 1 })
  for (const [answer, words] of [['blocked', /话还在这里/], ['missing', /话还在这里/], ['preserved', /还有没发的话/]]) {
    const r = await run(answer)
    assert.equal(r.cleared, 0); assert.equal(r.sent, 0); assert.equal(r.opened, 1); assert.match(r.said[0], words)
  }
  const waiting = await run('applied', { draft: '还没发', occurrences: [] })
  assert.equal(waiting.asked, 0); assert.equal(waiting.sent, 0); assert.equal(waiting.cleared, 0)
})

test('the reference page: a film without a start box can get to combining takes from here; from the start box it is not said twice', () => {
  const page = readFileSync(new URL('../client/src/68-reference.js', import.meta.url), 'utf8')
  const at = page.indexOf('      function source(){'), body = page.slice(at, page.indexOf('\n      }\n', at) + 9)
  const labels = (over = {}) => {
    const seen = [], went = []
    const env = { hub: {}, link: '', file: null, error: '', studyError: {}, keys: false, busy: false, study: null, library: [], data: {}, from: undefined, confirm: false, video: {},
      h: () => null, t: String, group: () => null, div: () => null, span: () => null, cut: () => null, icon: () => null, note: () => null, controls: () => null, tool: () => null, small: () => null, main: () => null,
      btn: (label, run) => { seen.push(label); if (label === '从几版里挑着拼') run() }, view: (x) => went.push(x), settings() {}, analyze() {}, ...over }
    new Function(...Object.keys(env), body + '\nreturn source')(...Object.values(env))()
    return { said: seen.includes('从几版里挑着拼'), went }
  }
  assert.deepEqual(labels(), { said: true, went: ['try'] })
  assert.equal(labels({ from: {} }).said, false)
  assert.equal(labels({ study: { frames: [] } }).said, false)
  assert.equal(labels({ link: 'https://v.douyin.com/abc/' }).said, false)
  assert.match(src, /open\(k,\{text:text\.trim\(\)\}\)/)
})

test('the name over the box keeps its width inside a stage button, and its own colours on the dark stage', () => {
  const rule = src.match(/\.cb-view \.cb-start-list \.cb-mark-btn,[^}]*\}/)?.[0] || ''
  assert.match(rule, /justify-content:stretch/)
  assert.match(src, /\.cb-start-list>\.cb-mark-stage\{--cb-mark-ink:var\(--ink\)/)
})

test('the start box grows with the stage and hangs from the top, so what is put in it pushes nothing above', () => {
  const list = src.match(/\.cb-start-list\{--w:[^}]*\}/)?.[0] || ''
  const [, low, high] = list.match(/--w:clamp\((\d+)px,min\([\d.]+cqw,[\d.]+cqh\),(\d+)px\)/).map(Number)
  assert.ok(low === 560 && high > low, list)
  assert.ok(list.includes(`--g:calc((var(--w) - ${low}px)/${high - low})`), 'grown runs from 0 to 1px')
  assert.match(list, /margin:max\(0px,calc\(\(100cqh - var\(--h\)\)\*\.\d+\)\) auto auto/)
})
