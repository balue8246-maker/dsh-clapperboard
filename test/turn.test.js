import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// 「现在轮到谁」: the one line on the board. What it says in every combination of states is decided by plain functions
// between `// <pure:turn>` and `// </pure:turn>` in client/src/18-turn.js, run here as the page runs them.
async function pure(names) {
  const text = await readFile(new URL('../client/src/18-turn.js', import.meta.url), 'utf8')
  const a = text.indexOf('// <pure:turn>'), b = text.indexOf('// </pure:turn>')
  assert.ok(a >= 0 && b > a, '<pure:turn> is in client/src/18-turn.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn {${names.join(',')}}`)()
}
const NOW = Date.parse('2026-12-20T04:00:00Z')
const min = (n) => n * 60000
const iso = (ms) => new Date(ms).toISOString()
const idle = { now: NOW, flash: null, work: null, things: 0, fresh: 0, refused: { n: 0, why: '' }, waiting: 0, cuts: 2, bound: true }
const work = (sinceAgo, atAgo, say = null) => ({ since: iso(NOW - sinceAgo), at: iso(NOW - atAgo), say, sayAt: say ? iso(NOW - atAgo) : null })
const same = (s) => s

test('turn: read one visible refusal, not the whole film or a later answer', async () => {
  const {turnRefused}=await pure(['turnRefused'])
  const at=iso(NOW)
  const notes=['a','b'].map((id,i)=>({id,version:'v'+i,answer:{verdict:'not_fixed',at}}))
  const read={seen:{a:at}}
  assert.deepEqual(turnRefused(notes,read).map(n=>n.id),['b'])
  notes[0].answer.at=iso(NOW+1000)
  assert.deepEqual(turnRefused(notes,read).map(n=>n.id),['a','b'])
})

test('turn: 看看 passes version and delays read until the target row is in view', async()=>{
  const text=await readFile(new URL('../client/src/18-turn.js',import.meta.url),'utf8')
  const part=text.slice(text.indexOf('function TurnLine('),text.indexOf('const body=say&&group('))
  const entry={id:'n',version:'old',answer:{at:iso(NOW)}}
  let reads=0,seen,opened
  const env={useTurn:()=>({pick:{kind:'refused'},target:entry,readRefused:()=>reads++}),useState:()=>[false],useEffect(){},
    useAsking:()=>({}),useSayUp(){},sayPanel:()=>null,sayNow:()=>({turn:'waiting'}),openCast(){},budgetActs:()=>({}),budgetAsk:()=>null,
    document:{hidden:false},IntersectionObserver:class {constructor(f){seen=f} observe(){} disconnect(){}}}
  const act=Function(...Object.keys(env),part+'return acts.refused};return TurnLine')(...Object.values(env))
  act({openNotes:(...args)=>{opened=args}})()
  assert.equal(reads,0);assert.equal(opened[0],'old')
  const row=opened[1];assert.equal(row.id,'n')
  row.ref({scrollIntoView(){},isConnected:true});seen([{isIntersecting:false}]);assert.equal(reads,0)
  seen([{isIntersecting:true,intersectionRatio:1}]);assert.equal(reads,1)
})

test('turn: how long is said in whole minutes, never rounded up', async () => {
  const { turnAgo } = await pure(['turnAgo'])
  assert.deepEqual(turnAgo(0), { k: 'lt1' })
  assert.deepEqual(turnAgo(59999), { k: 'lt1' })
  assert.deepEqual(turnAgo(60000), { k: 'min', m: 1 })
  assert.deepEqual(turnAgo(min(6) + 59000), { k: 'min', m: 6 })
  assert.deepEqual(turnAgo(min(59) + 59000), { k: 'min', m: 59 })
  assert.deepEqual(turnAgo(min(60)), { k: 'hr', h: 1, m: 0 })
  assert.deepEqual(turnAgo(min(133)), { k: 'hr', h: 2, m: 13 })
  assert.deepEqual(turnAgo(-5000), { k: 'lt1' }, 'a clock a little ahead is not a negative wait')
  assert.deepEqual(turnAgo(NaN), { k: 'lt1' })
})

test('turn: a round counts as gone quiet after 10 minutes without a sign of life, not before', async () => {
  const { turnStale } = await pure(['turnStale'])
  assert.equal(turnStale(work(min(30), min(9) + 59000), NOW), false)
  assert.equal(turnStale(work(min(30), min(10)), NOW), true)
  assert.equal(turnStale({ since: iso(NOW - min(30)), at: null }, NOW), false, 'no time to go by: never called quiet')
  assert.equal(turnStale(null, NOW), false)
})

test('turn: one thing at a time, the most pressing first', async () => {
  const { turnPick } = await pure(['turnPick'])
  const all = { ...idle, work: work(min(6), 5000, '在出第 2 个镜头（共 5 个）'), things: 3, fresh: 3, refused: { n: 1, why: '做不了实拍' }, waiting: 4 }
  // 没发出去 beats everything: he thinks he sent it.
  assert.deepEqual(turnPick({ ...all, flash: { type: 'failed', at: NOW - min(3) } }), { kind: 'failed' })
  // 已发给导演 for a moment, then the director at work.
  // fx-restore 5: while it says that, what he has noted since and not sent keeps an entry at the end of the line (left).
  assert.deepEqual(turnPick({ ...all, flash: { type: 'sent', at: NOW - 1000 } }), { kind: 'sent', left: 3 })
  assert.deepEqual(turnPick({ ...all, things: 0, flash: { type: 'sent', at: NOW - 1000 } }), { kind: 'sent' })
  assert.equal(turnPick({ ...all, flash: { type: 'sent', at: NOW - 3000 } }).kind, 'doing')
  // 1 导演在做
  assert.deepEqual(turnPick(all), { kind: 'doing', ago: { k: 'min', m: 6 }, say: '在出第 2 个镜头（共 5 个）', first: false, left: 3 })
  assert.deepEqual(turnPick({ ...all, things: 0 }), { kind: 'doing', ago: { k: 'min', m: 6 }, say: '在出第 2 个镜头（共 5 个）', first: false })
  // 2 你有话还没发：条 + 他自己打的字算一条
  assert.deepEqual(turnPick({ ...all, work: null }), { kind: 'unsent', n: 3 })
  assert.deepEqual(turnPick({ ...all, work: null, things: 1 }), { kind: 'unsent', n: 1 })
  // then what just came back and he has not looked at: a new cut, or the director saying it did not change it
  assert.deepEqual(turnPick({ ...all, work: null, things: 0 }), { kind: 'newcut', n: 3 })
  assert.deepEqual(turnPick({ ...all, work: null, things: 0, fresh: 0 }), { kind: 'refused', n: 1, why: '做不了实拍' })
  // then the standing count of what the director waits on him for
  assert.deepEqual(turnPick({ ...all, work: null, things: 0, fresh: 0, refused: { n: 0 } }), { kind: 'waiting', n: 4 })
  // nothing: a film with cuts says nothing; an empty film says how to start (only once it has a director to tell)
  assert.equal(turnPick(idle), null)
  assert.deepEqual(turnPick({ ...idle, cuts: 0 }), { kind: 'start' })
  assert.equal(turnPick({ ...idle, cuts: 0, bound: false }), null)
})

test('turn: sent holds until the director is seen at work (no flicker through 等你回), and lets go after 15 s', async () => {
  const { turnPick } = await pure(['turnPick'])
  const waiting = { ...idle, waiting: 4 }
  assert.deepEqual(turnPick({ ...waiting, flash: { type: 'sent', at: NOW - 6000 } }), { kind: 'sent' })
  assert.deepEqual(turnPick({ ...waiting, flash: { type: 'sent', at: NOW - 14999 } }), { kind: 'sent' })
  assert.deepEqual(turnPick({ ...waiting, flash: { type: 'sent', at: NOW - 15000 } }), { kind: 'waiting', n: 4 })
  assert.equal(turnPick({ ...waiting, work: work(2000, 2000), flash: { type: 'sent', at: NOW - 2600 } }).kind, 'doing')
})

test('turn: the director at work — elapsed, what it last said, the honest wait for a first cut, and going quiet', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  const say = (s) => turnWords(turnPick(s), same)
  assert.equal(say({ ...idle, work: work(min(6) + 20000, 3000, '在出第 2 个镜头（共 5 个）') }).text, '导演在做 · 已经 6 分钟 · 刚才：在出第 2 个镜头（共 5 个）')
  assert.equal(say({ ...idle, work: work(20000, 3000) }).text, '导演在做 · 刚开始')
  assert.equal(say({ ...idle, work: work(min(75), 3000) }).text, '导演在做 · 已经 1 小时 15 分钟')
  // No progress from anywhere on a first cut: the minutes and one honest sentence, not a promise.
  const first = say({ ...idle, cuts: 0, work: work(min(12), 3000) })
  assert.equal(first.text, '导演在做 · 已经 12 分钟 · 第一版可能要等半小时左右')
  assert.ok(first.spin && first.go === 'chat')
  // With a line of progress the wait moves to the second sentence (the empty stage has room for it).
  const told = say({ ...idle, cuts: 0, work: work(min(12), 3000, '在出一段视频') })
  assert.equal(told.text, '导演在做 · 已经 12 分钟 · 刚才：在出一段视频')
  assert.equal(told.more, '第一版可能要等半小时左右')
  // A later cut makes no claim about how long.
  assert.equal(say({ ...idle, work: work(min(2), 3000) }).text, '导演在做 · 已经 2 分钟')
  // The start cannot be told (Host could not say): no minutes, never a made-up number.
  assert.equal(say({ ...idle, work: { since: null, at: iso(NOW - 3000), say: '在排分镜' } }).text, '导演在做 · 刚才：在排分镜')
  // Ten minutes without a sign of life: say so, do not call it broken.
  const quiet = say({ ...idle, work: work(min(31), min(13), '在出一段视频') })
  assert.equal(quiet.text, '导演 13 分钟没动静')
  assert.equal(quiet.tip, '去对话里看导演在做什么')
  assert.ok(!quiet.spin && quiet.go === 'chat')
  assert.ok(!/坏|出错|失败|卡住/.test(quiet.text))
  assert.equal(say({ ...idle, work: work(min(200), min(75)) }).text, '导演 75 分钟没动静')
})

test('turn: the words and buttons of every other state', async () => {
  const { turnWords } = await pure(['turnWords'])
  const w = (p) => { const s = turnWords(p, same); return [s.text, s.acts.map((a) => a.label).join('/')] }
  assert.deepEqual(w({ kind: 'sent' }), ['已发给导演', ''])
  assert.deepEqual(w({ kind: 'failed' }), ['没发出去 · 你写的都还在', '去发送'])
  assert.deepEqual(w({ kind: 'unsent', n: 2 }), ['你有 2 条还没发给导演', '看看/去发送'])
  assert.deepEqual(w({ kind: 'newcut', n: 3 }), ['新的一版好了 · 第 3 版', '看新版'])
  assert.deepEqual(w({ kind: 'refused', n: 1, why: '做不了实拍' }), ['导演回话了：没改成', '看看'])
  assert.equal(turnWords({ kind: 'refused', n: 1, why: '做不了实拍' }, same).more, '做不了实拍')
  assert.deepEqual(w({ kind: 'refused', n: 3, why: 'x' }), ['导演回话了：有 3 条没改成', '看看'])
  assert.deepEqual(w({ kind: 'waiting', n: 3 }), ['导演有 3 件事等你回', '看看'])
  assert.deepEqual(w({ kind: 'start' }), ['说一句想拍什么，按发送', ''])
  assert.equal(turnWords(null, same), null)
  // Nothing sends for him: no button anywhere is called 发送.
  for (const kind of ['sent', 'failed', 'unsent', 'newcut', 'refused', 'waiting', 'start', 'doing', 'quiet']) {
    const s = turnWords({ kind, n: 2, ago: { k: 'min', m: 3 }, say: '' }, same)
    assert.ok(!s.acts.some((a) => a.label === '发送'), kind)
  }
})

test('turn: every sentence has an English one', async () => {
  const { turnWords } = await pure(['turnWords'])
  const head = await readFile(new URL('../client/src/00-head.js', import.meta.url), 'utf8')
  const asked = new Set()
  const t = (s) => { asked.add(s); return s }
  for (const p of [{ kind: 'sent' }, { kind: 'failed' }, { kind: 'unsent', n: 2 }, { kind: 'newcut', n: 3 }, { kind: 'refused', n: 1 }, { kind: 'refused', n: 2 },
    { kind: 'waiting', n: 3 }, { kind: 'start' }, { kind: 'quiet', ago: { k: 'min', m: 12 } }, { kind: 'doing', ago: { k: 'lt1' }, say: 'x', first: true },
    { kind: 'doing', ago: { k: 'min', m: 3 }, say: '', first: true }, { kind: 'doing', ago: { k: 'hr', h: 1, m: 2 }, say: '', first: false }]) turnWords(p, t)
  for (const s of asked) assert.ok(head.includes(`'${s}':`), `00-head.js has English for: ${s}`)
})

test('turn: 没改成 comes from the receipt (verdict not_fixed), newest first, only what he has not looked at', async () => {
  const { turnRefused, turnNoteNo } = await pure(['turnRefused', 'turnNoteNo'])
  const note = (id, verdict, at, state = 'review', text = '') => ({ id, state, comment: '把这个镜头换成真人实拍', answer: verdict ? { verdict, text, at } : undefined })
  const notes = [
    note('a', 'not_fixed', '2026-12-20T03:00:00Z', 'review', '我做不了真人实拍'),
    note('b', 'fixed', '2026-12-20T03:10:00Z'),
    note('c', 'not_fixed', '2026-12-20T03:20:00Z'),
    note('d', 'not_fixed', '2026-12-20T03:30:00Z', 'draft'), // he has followed up: that round is his again
    note('e', null),
    // The words of an answer never decide: a 'fixed' receipt that says 没改 is fixed.
    note('f', 'fixed', '2026-12-20T03:40:00Z', 'review', '这条没改，做不了'),
    note('g', 'not_fixed', '2026-12-20T03:50:00Z', 'passed'), // he pressed 知道了: the lamp has let it go, so does this line
  ]
  assert.deepEqual(turnRefused(notes, '').map((n) => n.id), ['c', 'a'])
  assert.deepEqual(turnRefused(notes, '2026-12-20T03:00:00Z').map((n) => n.id), ['c'])
  assert.deepEqual(turnRefused(notes, '2026-12-20T03:20:00Z').map((n) => n.id), [])
  assert.deepEqual(turnRefused(undefined, ''), [])
  assert.deepEqual(turnNoteNo(notes[0]), { why: '我做不了真人实拍' })
  assert.deepEqual(turnNoteNo(notes[2]), { why: '' })
  assert.equal(turnNoteNo(notes[1]), null)
  assert.equal(turnNoteNo(notes[3]), null)
  assert.equal(turnNoteNo(notes[5]), null)
})

test('turn: the moment of sending — accepted (the box clears) is 已发, refused (the box is as it was) is 没发出去', async () => {
  const { sendStep } = await pure(['sendStep'])
  const run = (snaps) => { let prev = null; const out = []; for (const s of snaps) { const r = sendStep(prev, s); prev = r.cur; out.push(r.event) } return out }
  const typed = { phase: 'plain', draft: '杯子再大一点 ￼', att: 0 }
  assert.deepEqual(run([typed, { ...typed, phase: 'sending' }, { phase: 'plain', draft: '', att: 0 }]), [null, 'sending', 'sent'])
  assert.deepEqual(run([typed, { ...typed, phase: 'sending' }, { ...typed, phase: 'sending' }, typed]), [null, 'sending', null, 'failed'])
  // Only a picture attached, no words: refused keeps the picture, accepted drops it.
  const pic = { phase: 'plain', draft: '', att: 1 }
  assert.deepEqual(run([pic, { ...pic, phase: 'sending' }, pic]), [null, 'sending', 'failed'])
  assert.deepEqual(run([pic, { ...pic, phase: 'sending' }, { phase: 'plain', draft: '', att: 0 }]), [null, 'sending', 'sent'])
  // A slash command is not a message to the director; typing is an edit (it takes 没发出去 away).
  assert.deepEqual(run([{ phase: 'plain', draft: '/clear', att: 0 }, { phase: 'adjudicating', draft: '/clear', att: 0 }, { phase: 'submitting', draft: '/clear', att: 0 }, { phase: 'plain', draft: '', att: 0 }]), [null, null, null, null])
  assert.deepEqual(run([typed, { ...typed, draft: typed.draft + '啊' }]), [null, 'edit'])
  // The first look at a box (a cold bind) is never an event.
  assert.deepEqual(run([{ phase: 'plain', draft: '留着的字', att: 0 }]), [null])
})

test('turn: the rail dot, the empty stage and the line ask one question', async () => {
  const { turnDoing } = await pure(['turnDoing'])
  assert.equal(turnDoing({ work: { since: null, at: iso(NOW), say: null } }), true)
  assert.equal(turnDoing({ work: null, status: { doing: '忘了清的一句' }, director: { running: false } }), false)
  assert.equal(turnDoing(null), false)
  const rail = await readFile(new URL('../client/src/12-rail.js', import.meta.url), 'utf8')
  const guide = await readFile(new URL('../client/src/17-guide.js', import.meta.url), 'utf8')
  assert.match(rail, /const doing=turnDoing\(film\)/)
  assert.ok(!/director\?\.running\|\|film\.status/.test(rail + guide), 'no second way of telling whether the director is at it')
  assert.match(guide, /useTurn\(\{film,sid\}\)/)
  // 等你回的件数 is the lamp's and the rail's own number (19-said.js cbWaiting), and 看看 opens the lamp through its door.
  const turn = await readFile(new URL('../client/src/18-turn.js', import.meta.url), 'utf8')
  const viewer = await readFile(new URL('../client/src/70-viewer.js', import.meta.url), 'utf8')
  const lamp = await readFile(new URL('../client/src/20-lamp.js', import.meta.url), 'utf8')
  assert.ok(!/function cbWaiting/.test(turn), 'no second count of what the director waits for')
  assert.match(turn, /waiting:hush\?\.wait\?0:cbWaiting\(film\)\.n/)
  assert.match(rail, /cbWaiting\(film\)/)
  assert.match(viewer, /openLamp:\(\)=>openLamp\(id\)/)
  assert.match(lamp, /function openLamp\(filmId\)/)
  assert.ok(!/querySelector\('\.cb-head \.cb-lamp'\)/.test(viewer + turn), 'the lamp is not opened by clicking its DOM')
})

// ---- fx-restore 4 / 5
test('turn: the host taking a message into its queue is not 已发给导演', async () => {
  const { sendStep, turnPick, turnWords } = await pure(['sendStep', 'turnPick', 'turnWords'])
  const run = (snaps) => { let prev = null; const out = []; for (const s of snaps) { const r = sendStep(prev, s); prev = r.cur; out.push(r.event) } return out }
  const plain = (draft, queue, at) => ({ phase: 'plain', draft, att: 0, queue, at }), sending = (draft, queue, at) => ({ phase: 'sending', draft, att: 0, queue, at })
  // the director is idle: accepted, the queue stays empty
  assert.deepEqual(run([plain('话', 0, 0), sending('话', 0, 10), plain('', 0, 20), plain('', 0, 4000)]), [null, 'sending', 'sent', null])
  // the director is busy: the queue grew with the send
  assert.deepEqual(run([plain('话', 0, 0), sending('话', 0, 10), plain('', 1, 20)]), [null, 'sending', 'queued'])
  // … or grew a moment after it (the queue's news comes a beat late); long after, a longer queue is someone else's
  assert.deepEqual(run([plain('话', 0, 0), sending('话', 0, 10), plain('', 0, 20), plain('', 1, 900)]), [null, 'sending', 'sent', 'queued'])
  assert.deepEqual(run([plain('话', 0, 0), sending('话', 0, 10), plain('', 0, 20), plain('', 1, 9000)]), [null, 'sending', 'sent', null])
  // it leaves the queue (delivered, or he took it out there)
  assert.deepEqual(run([plain('话', 1, 0), plain('话', 0, 10)]), [null, 'dequeued'])
  // a failed send is still a failed send
  assert.deepEqual(run([plain('话', 0, 0), sending('话', 0, 10), plain('话', 0, 20)]), [null, 'sending', 'failed'])
  const busy = { ...idle, work: work(min(6), 5000) }
  assert.deepEqual(turnPick({ ...busy, flash: { type: 'queued', at: NOW - min(2) } }), { kind: 'queued' })
  assert.equal(turnWords({ kind: 'queued' }, same).text, '排在导演手头这件事后面')
  assert.equal(turnWords({ kind: 'queued' }, same).ok, undefined, 'no tick: it has not reached the director')
})

test('turn: what he noted while the director works, or right after a send, is never without an entry', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  const doing = turnPick({ ...idle, work: work(min(6), 5000), things: 2 })
  assert.equal(doing.left, 2)
  assert.deepEqual(turnWords(doing, same).acts, [{ id: 'list', label: '还有 2 条没发' }])
  assert.deepEqual(turnWords(turnPick({ ...idle, work: work(min(30), min(12)), things: 1 }), same).acts, [{ id: 'list', label: '还有 1 条没发' }])
  // within the 15 s after a send, a new draft takes the line back (不再被「已发给导演」遮住)
  assert.deepEqual(turnPick({ ...idle, flash: { type: 'sent', at: NOW - 6000 }, things: 1 }), { kind: 'unsent', n: 1 })
  assert.deepEqual(turnPick({ ...idle, flash: { type: 'sent', at: NOW - 6000 } }), { kind: 'sent' })
  assert.deepEqual(turnWords({ kind: 'doing', ago: null, say: '', first: false }, same).acts, [])
})

test('turn: what the director last said is not left hanging — 刚才 for a minute, N 分钟前 up to five, then gone', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  const at = (sayAgo) => turnWords(turnPick({ ...idle, work: { since: iso(NOW - min(8)), at: iso(NOW - 2000), say: '在看你的意见', sayAt: iso(NOW - sayAgo) } }), same).text
  assert.equal(at(20000), '导演在做 · 已经 8 分钟 · 刚才：在看你的意见')
  assert.equal(at(59000), '导演在做 · 已经 8 分钟 · 刚才：在看你的意见')
  assert.equal(at(min(1)), '导演在做 · 已经 8 分钟 · 1 分钟前：在看你的意见')
  assert.equal(at(min(3) + 5000), '导演在做 · 已经 8 分钟 · 3 分钟前：在看你的意见')
  assert.equal(at(min(5)), '导演在做 · 已经 8 分钟', 'five minutes old: it is not 刚才 any more, the line says only what is still true')
  // Host could not date the sentence: it is shown as it was (never a made-up age).
  assert.equal(turnWords(turnPick({ ...idle, work: { since: null, at: iso(NOW - 3000), say: '在排分镜', sayAt: null } }), same).text, '导演在做 · 刚才：在排分镜')
})

test('turn: on an older cut the way back to the newest is always on the line (the head has none)', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  const w = (s) => { const r = turnWords(turnPick(s), same); return [r.text, ...r.acts.map((a) => a.label)] }
  assert.deepEqual(w({ ...idle, old: 2 }), ['你在看第 2 版', '看新版'])
  assert.deepEqual(w({ ...idle, old: 2, waiting: 9 }), ['你在看第 2 版', '看新版'], 'it goes before 等你回 (the lamp still carries the number)')
  assert.deepEqual(w({ ...idle, old: 2, things: 1 }), ['你有 1 条还没发给导演', '看看', '去发送', '看新版'])
  assert.deepEqual(w({ ...idle, old: 2, work: work(min(2), 3000) }), ['导演在做 · 已经 2 分钟', '看新版'])
  assert.deepEqual(w({ ...idle, old: 2, things: 1, work: work(min(2), 3000) }), ['导演在做 · 已经 2 分钟', '还有 1 条没发', '看新版'])
  assert.deepEqual(w({ ...idle, old: 2, refused: { n: 1, why: '没改：做不了' } }), ['导演回话了：没改成', '看看', '看新版'])
  assert.deepEqual(w({ ...idle, old: 1, fresh: 3 }), ['新的一版好了 · 第 3 版', '看新版'], 'one 看新版, not two')
  assert.deepEqual(w({ ...idle, old: 0, waiting: 9 }), ['导演有 9 件事等你回', '看看'])
})

test('turn: the director put looks up for him to choose — said on the line, before 等你回', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  const w = (s) => { const r = turnWords(turnPick(s), same); return [r.text, ...r.acts.map((a) => a.id)] }
  assert.deepEqual(w({ ...idle, cast: 3 }), ['导演出了样子给你挑 · 3 项', 'cast'])
  assert.deepEqual(w({ ...idle, cast: 3, waiting: 2 }), ['导演出了样子给你挑 · 3 项', 'cast'])
  assert.equal(turnPick({ ...idle, cast: 3, things: 1 }).kind, 'unsent')
  assert.equal(turnPick({ ...idle, cast: 0, cuts: 0 }).kind, 'start')
  assert.equal(turnPick({ ...idle, cast: 2, cuts: 0 }).kind, 'cast', 'an empty film too: the looks come before the first cut')
})

test('turn: the director\'s reason is not read twice beside 导演没改成', async () => {
  const { saidBody, turnPick, turnWords } = await pure(['saidBody', 'turnPick', 'turnWords'])
  assert.equal(saidBody('没改：现在还没配能出视频的能力。'), '现在还没配能出视频的能力。')
  assert.equal(saidBody('没改成: 做不了'), '做不了')
  assert.equal(saidBody('改了：满墙的便签那一镜提亮了。'), '满墙的便签那一镜提亮了。')
  assert.equal(saidBody('没改'), '没改', 'nothing left: the words stay')
  assert.equal(saidBody('没改动构图，只调了光。'), '没改动构图，只调了光。', 'only the label and its colon go')
  assert.equal(saidBody(null), '')
  assert.equal(turnWords(turnPick({ ...idle, refused: { n: 1, why: '没改：做不了' } }), same).more, '做不了')
})

test('turn: a cut handed over while the director is still checking it says so, last of all', async () => {
  const { turnPick, turnWords } = await pure(['turnPick', 'turnWords'])
  assert.deepEqual(turnPick({ ...idle, checking: true }), { kind: 'checking' })
  assert.equal(turnWords(turnPick({ ...idle, checking: true }), same).text, '导演还在检查这一版')
  assert.equal(turnPick({ ...idle, checking: true, waiting: 2 }).kind, 'waiting')
  assert.equal(turnPick({ ...idle, checking: true, things: 1 }).kind, 'unsent')
  assert.equal(turnPick({ ...idle, checking: false }), null)
})

// ---- r12 复核 R8 / R9：这一行不拿自己看见的说「已发给导演」，带着条的发送跟着 30-chat.js 的判定走
test('the 现在 row follows the chips\' own judgement: 排着 while one is called queued, 已发给导演 only once the host has it', async () => {
  const text = await readFile(new URL('../client/src/18-turn.js', import.meta.url), 'utf8')
  const { turnPick } = await pure(['turnPick'])
  const NOW = 5000000, base = { now: NOW, flash: null, work: { since: new Date(NOW - 360000).toISOString(), at: new Date(NOW - 5000).toISOString(), say: '' }, things: 0, fresh: 0, refused: { n: 0 }, waiting: 0, cuts: 2, bound: true }
  // the host took the message and its queue did not grow (插话发送 / sent straight): this row saw "sent", the host has not booked it
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500 }, open: 1, queued: 0 }).kind, 'doing', 'not 已发给导演 on what the row saw itself')
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500 }, open: 1, queued: 1 }).kind, 'queued')
  // out of the queue (the row's own queued flash is gone) but not booked: still 排着, the same as 意见 and the sentence in place
  assert.equal(turnPick({ ...base, open: 1, queued: 1 }).kind, 'queued')
  assert.equal(turnPick({ ...base, work: null, open: 1, queued: 1 }).kind, 'queued')
  // the host booked it: the 'sent' event sets a proven flash
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500, proven: true }, open: 0, queued: 0 }).kind, 'sent')
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500, proven: true }, open: 1, queued: 0 }).kind, 'sent', 'another one still on its way does not hide it')
  // words only, no chip: nothing to book — as before
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500 }, open: 0, queued: 0 }).kind, 'sent')
  assert.equal(turnPick({ ...base, flash: { type: 'sent', at: NOW - 500 } }).kind, 'sent')
  assert.equal(turnPick({ ...base, work: null, flash: { type: 'sent', at: NOW - 6000 }, open: 1, queued: 0 }), null, 'nor in the hold after the flash')
  assert.match(text, /if\(e\.type==='sent'\)setFlash\(\{type:'sent',at:Date\.now\(\),proven:true\}\)/)
  assert.match(text, /const sends=sendsOpen\(sid\)/)
})
