import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeComposer, note } from './fake-composer.js'

// What Clapperboard asks DSH's composer to do, call by call. Written against 30-chat.js before the host-facing half moved
// to 31-composer-port.js; it has to read the same on both sides of the move.
const plain = x => JSON.parse(JSON.stringify(x))
const names = c => plain(c.api.chipList('s').map(x => x.source))
const spans = c => c.calls.filter(x => x[0] === 'slash/input-consume-token').map(x => x[1].guard)

test('port: a chip goes in through addReferences, once, and the director column is brought out', () => {
  const c = fakeComposer()
  c.api.insertChip('s', note('a'), '再亮一点')
  assert.deepEqual(plain(c.calls), [['addReferences', ['clapperboard-note:a']]])
  assert.deepEqual(c.shown, ['s'])
  c.api.insertChip('s', note('a'), '再亮一点')
  assert.equal(c.calls.length, 1, 'the same chip again changes nothing')
  assert.deepEqual(names(c), ['clapperboard-note:a'])
  assert.equal(c.api.chipAt('s', 'clapperboard-note:a').r.words, '再亮一点')
})

test('port: new words take the old chip out first, then put the new one in', () => {
  const c = fakeComposer()
  c.api.insertChip('s', note('a'), '再亮一点')
  c.api.insertChip('s', note('a', '再暗一点'), '再暗一点')
  assert.deepEqual(c.calls.map(x => x[0]), ['addReferences', 'slash/input-consume-token', 'addReferences'])
  assert.equal(c.s.occurrences.length, 1)
  assert.equal(c.api.chipList('s')[0].label, '再暗一点')
})

test('port: when addReferences is refused, the caret span from the slot is used, collapsed to its end', () => {
  const c = fakeComposer()
  c.s.can = false; c.s.inserts = true
  c.api.editors.set('s', { captureInsertion: () => ({ start: 2, end: 5, draftRev: 1 }) })
  c.api.insertChip('s', note('a'), 'x')
  assert.equal(c.calls[0][0], 'slash/input-insert-reference')
  assert.deepEqual(plain(c.calls[0][1].span), { start: 5, end: 5, draftRev: 1 })
  assert.deepEqual(c.shown, ['s'])
})

test('port: refused both ways is an error, never a silent nothing', () => {
  const c = fakeComposer()
  c.s.takes = false
  c.api.editors.set('s', { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }) })
  assert.throws(() => c.api.insertChip('s', note('a'), 'x'))
  assert.deepEqual(names(c), [])
  assert.deepEqual(c.shown, [])
  assert.throws(() => fakeComposer({ bound: false }).api.insertChip('s', note('a'), 'x'))
})

test('port: a chip comes out by its own span (chips count one) with the space after it; his words stay', () => {
  const c = fakeComposer()
  c.type('先')
  c.api.insertChip('s', note('a'), 'A'); c.api.insertChip('s', note('b'), 'B')
  c.type('后')
  const rev = c.s.draftRev
  assert.equal(c.api.dropChip('s', 'clapperboard-note:b'), true)
  assert.deepEqual(plain(spans(c)), [{ kind: 'span', span: { start: 3, end: 5, draftRev: rev } }])
  assert.deepEqual(names(c), ['clapperboard-note:a'])
  assert.ok(c.s.draft.startsWith('先') && c.s.draft.endsWith(' 后'))
  assert.equal(c.api.dropChip('s', 'clapperboard-note:none'), true, 'nothing to take is done')
})

test('port: no taking out while DSH is sending, nor by guess when a quote is in the draft', () => {
  const c = fakeComposer()
  c.api.insertChip('s', note('a'), 'A')
  c.s.phase = 'sending'
  assert.equal(c.api.dropChip('s', 'clapperboard-note:a'), false)
  assert.equal(c.api.chipFree('s', 'clapperboard-note:a'), false)
  c.s.phase = 'plain'
  assert.equal(c.api.chipFree('s', 'clapperboard-note:a'), true)
  c.type('\n> 引用的话')
  assert.equal(c.api.dropChip('s', 'clapperboard-note:a'), false)
  assert.throws(() => c.api.takeChip('s', 'clapperboard-note:a'), e => e.code === 'composer')
  assert.equal(spans(c).length, 0, 'DSH was never asked')
  c.s.consumes = false; c.s.draft = c.s.draft.replace('\n> 引用的话', '')
  assert.equal(c.api.dropChip('s', 'clapperboard-note:a'), false, 'DSH refused: said so, the chip is still there')
  assert.deepEqual(names(c), ['clapperboard-note:a'])
})

test('port: putting back reads the composer again before it says so', async () => {
  const c = fakeComposer()
  assert.equal(await c.api.backChip('s', { r: note('a'), label: 'A' }), true)
  c.s.takes = false
  assert.equal(await c.api.backChip('s', { r: note('b'), label: 'B' }), false)
  assert.equal(await c.api.backChip('s', null), false)
})

test('port: without a held session there is no input, and reading says nothing is there', () => {
  const c = fakeComposer({ bound: false })
  assert.equal(c.api.chipInputOf('s'), null)
  assert.deepEqual(names(c), [])
  assert.equal(c.api.chipIn('s', 'clapperboard-note:a'), false)
  assert.equal(fakeComposer().api.chipInputOf('s') !== null, true)
})

const saved = { sid: 's', chips: [] }
const kept = (text, references = []) => new Map([['cb-draft:f:s', JSON.stringify({ text, references, tab: 'old' })]])
test('port: words kept from last time go back into an empty composer in one piece', async () => {
  const c = fakeComposer({ storage: kept('雨夜的小店'), answers: { composer: saved } })
  await c.api.restoreDraft('s', 'f')
  assert.deepEqual(plain(c.calls), [['requestDraftInitialization', { prompt: { text: '雨夜的小店', references: [] } }]])
  assert.equal(c.s.draft, '雨夜的小店')
})

test('port: what he already has in the composer is not replaced; only our chips are added to it', async () => {
  const a = fakeComposer(); a.api.insertChip('s', note('a'), 'A')
  const refs = plain(a.s.occurrences), text = a.s.draft
  const c = fakeComposer({ storage: kept(text, refs), answers: { composer: saved, film: { film: {}, notes: [{ id: 'a', state: 'draft', rev: 1 }] } } })
  c.type('我刚打的')
  await c.api.restoreDraft('s', 'f')
  assert.deepEqual(c.calls.map(x => x[0]), ['addReferences'])
  assert.ok(c.s.draft.startsWith('我刚打的'))
})

// ---- After the move: what he wrote is never dropped in silence
const aside = c => plain(c.api.keepers.get('s')?.aside ?? null)
test('kept words: DSH says no → they stay, he can put them back, and what he types meanwhile does not push them out', async () => {
  for (const answer of ['blocked', 'preserved']) {
    const c = fakeComposer({ storage: kept('雨夜的小店'), answers: { composer: saved } })
    c.s.inits = answer
    await c.api.restoreDraft('s', 'f')
    assert.equal(aside(c).text, '雨夜的小店', answer)
    c.type('新写的'); c.api.keepDraft('s', c.input)
    const stored = JSON.parse(c.storage.get('cb-draft:f:s'))
    assert.equal(stored.text, '新写的')
    assert.equal(stored.aside.text, '雨夜的小店')
    c.s.inits = 'applied'
    await c.api.restoreDraft('s', 'f', true)
    const last = c.calls.at(-1)
    assert.equal(last[1].whenDraftExists, 'append', 'added after his words, never over them')
    assert.equal(last[1].prompt, '雨夜的小店', 'plain text: DSH throws on anything else here')
    assert.equal(aside(c), null)
  }
})

test('kept words: Host cannot be asked → kept; its next answer puts them back by itself', async () => {
  const c = fakeComposer({ storage: kept('雨夜的小店'), answers: { composer: Error('503') } })
  await c.api.restoreDraft('s', 'f')
  assert.equal(aside(c).text, '雨夜的小店')
  c.type('新写的'); c.api.keepDraft('s', c.input)
  assert.equal(JSON.parse(c.storage.get('cb-draft:f:s')).aside.text, '雨夜的小店')
  c.env.request = async () => saved
  c.api.syncChips('s', 'f', { notes: [], versions: [] }, Date.now())
  await new Promise(r => setTimeout(r, 20))
  assert.equal(c.calls.at(-1)[1].prompt, '雨夜的小店')
  assert.equal(aside(c), null)
})

test('kept words: a message that was going out when the page closed is not offered again without asking Host', async () => {
  const doc = { text: '发到一半', references: [], sending: 5, tab: 'old' }
  const c = fakeComposer({ storage: new Map([['cb-draft:f:s', JSON.stringify(doc)]]), answers: { composer: Error('503') } })
  await c.api.restoreDraft('s', 'f')
  assert.equal(aside(c).sending, 5)
  c.env.request = async p => p === 'film' ? { film: {}, notes: [] } : saved
  await c.api.restoreDraft('s', 'f', true)
  assert.equal(c.calls.length, 0, 'it cannot be proven unsent: not put back to go out twice')
  assert.equal(aside(c), null)
})

test('kept chips: "could not ask" is not "gone" — the cut chip waits instead of vanishing', async () => {
  const ref = { source: 'clapperboard-cut:c1', ref: JSON.stringify({ kind: 'cut', film: 'f', id: 'c1', say: '拼法' }), label: '拼法' }
  const c = fakeComposer({ answers: { composer: { sid: 's', chips: [ref] }, cut: Error('503') } })
  await c.api.restoreDraft('s', 'f')
  assert.deepEqual(names(c), [])
  assert.equal(c.api.keepers.get('s').unread, true)
  c.env.request = async p => p === 'cut' ? { state: 'draft', id: 'c1' } : { sid: 's', chips: [ref] }
  await c.api.restoreDraft('s', 'f', true)
  assert.equal(c.calls.at(-1)[1].prompt.references[0].source, 'clapperboard-cut:c1')
})

test('storage refuses: said on the page, and taken back once it is stored', async () => {
  const c = fakeComposer({ answers: { composer: saved } })
  await c.api.restoreDraft('s', 'f')
  c.storage.full = true
  assert.equal(c.api.keepLocal('f', 's', { text: 'x', references: [] }), false)
  c.type('很长的一段话'); c.api.keepDraft('s', c.input)
  assert.equal(c.api.keepers.get('s').unsaved, true)
  c.storage.full = false; c.type('。'); c.api.keepDraft('s', c.input)
  assert.equal(c.api.keepers.get('s').unsaved, false)
})

test('withdraw: Host refuses and the chip cannot go back either → it is kept for him, and the refusal still shows', async () => {
  const c = fakeComposer({ answers: { composer: saved } })
  await c.api.restoreDraft('s', 'f')
  c.api.insertChip('s', note('a'), '再亮一点')
  await assert.rejects(c.api.withdraw('s', 'clapperboard-note:a', async () => { c.s.takes = false; throw Error('409') }), /409/)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(aside(c).references[0].source, 'clapperboard-note:a')
})

test('DSH changed shape: every door answers instead of throwing, and nothing says it went in', async () => {
  const broken = {
    'no conversation': c => { c.host.conversation = undefined },
    'no input': c => { c.host.conversation.input = undefined },
    'for() throws': c => { c.host.conversation.input.for = () => { throw Error('x') } },
    'no state': c => { delete c.input.state },
    'nothing to insert with': c => { delete c.input.addReferences; delete c.input.canInsertReferences },
  }
  for (const [name, wreck] of Object.entries(broken)) {
    const c = fakeComposer({ storage: kept('雨夜的小店'), answers: { composer: saved } })
    wreck(c)
    assert.equal(c.api.composerThere('s'), false, name)
    assert.deepEqual(names(c), [], name)
    assert.throws(() => c.api.insertChip('s', note('a'), 'x'), { message: 'composer' }, name)
    await c.api.restoreDraft('s', 'f')
    assert.equal(c.api.localDraft('f', 's')?.text ?? c.s.draft, '雨夜的小店', name + ': his words are still there')
  }
  const c = fakeComposer()
  c.host.conversation.input.requestDraftInitialization = undefined
  assert.equal(c.api.composerFill('s', { text: 'x', references: [] }), 'missing')
  // the marks DSH leaves on the page are gone too: a chip still comes out, counted from the draft
  c.api.insertChip('s', note('a'), 'A')
  c.env.document.querySelectorAll = () => { throw Error('no such page') }
  assert.equal(c.api.dropChip('s', 'clapperboard-note:a'), true)
})

// Out of sight (his column folded, or a closed drawer) these numbers are all he has to go by.
test('not sent: what could not go into the box is counted and said, with the chips and words that are in it', () => {
  const c = fakeComposer({ names: ['pending', 'pendingWords', 'pendingKept', 'pendingCount', 'onPending', 'boxGone'] })
  let told = 0
  const stop = c.api.onPending(() => told++)
  assert.equal(c.api.pendingCount('f'), 0)
  c.api.insertChip('s', note('a'), 'A'); c.type('慢一点')
  assert.equal(c.api.pendingCount('f'), 2)
  c.api.keepers.set('s', { film: 'f', input: c.input, ready: true })
  c.api.setAside('s', { text: '上次那句', references: [] })
  assert.ok(told > 0, 'the line and the button hear of it')
  assert.deepEqual(plain(c.api.pendingKept('f')), { words: '上次那句', notes: 0 })
  assert.equal(c.api.pendingCount('f'), 3)
  c.api.setAside('s', null)
  assert.equal(c.api.pendingCount('f'), 2)
  const before = told; stop(); c.api.setAside('s', { text: 'x', references: [] })
  assert.equal(told, before)
})

test('not sent: no box at all → what this browser stored is counted, once it is sure there is none', () => {
  const c = fakeComposer({ bound: false, names: ['pendingKept', 'pendingCount', 'boxGone'] })
  c.api.keepLocal('f', 's', { text: '招牌灯再暗一点', references: [] })
  assert.equal(c.api.pendingCount('f'), 0, 'a slow start is not a loss')
  c.api.boxGone.add('s')
  assert.deepEqual(plain(c.api.pendingKept('f')), { words: '招牌灯再暗一点', notes: 0 })
  assert.equal(c.api.pendingCount('f'), 1)
  // judged gone, yet DSH still answers: nothing is counted twice
  const d = fakeComposer({ names: ['pendingCount', 'boxGone'] })
  d.type('一句'); d.api.keepLocal('f', 's', { text: '一句', references: [] }); d.api.boxGone.add('s')
  assert.equal(d.api.pendingCount('f'), 1)
})

test('not sent: 去发送 brings out the director\'s column first, then puts the caret in the box', () => {
  const c = fakeComposer({ names: ['turnToComposer'] })
  c.api.turnToComposer('s', true)
  assert.deepEqual(c.shown, ['s'])
  assert.deepEqual(plain(c.calls), [['focus']])
})

test('kept words: put back beside what he has typed since — his words, then the kept ones, then their chips', async () => {
  const from = fakeComposer()
  from.type('上次那句 '); from.api.insertChip('s', note('a'), 'A')
  const kept = { text: from.s.draft, references: plain(from.s.occurrences) }
  const c = fakeComposer({ answers: { composer: { chips: [] }, film: { notes: [{ id: 'a', state: 'draft' }] } }, names: ['pendingKept'] })
  c.api.keepLocal('f', 's', { text: '新写的一句', references: [], aside: kept })
  c.type('新写的一句')
  await c.api.restoreDraft('s', 'f')
  assert.deepEqual(plain(c.api.pendingKept('f')), { words: '上次那句', notes: 1 })
  await c.api.restoreDraft('s', 'f', true)
  assert.deepEqual(plain(c.api.pendingKept('f')), { words: '', notes: 0 })
  assert.ok(c.s.draft.startsWith('新写的一句\n上次那句'), c.s.draft)
  assert.deepEqual(names(c), ['clapperboard-note:a'])
  // the chip refused: only it stays behind
  const d = fakeComposer({ answers: { composer: { chips: [] }, film: { notes: [{ id: 'a', state: 'draft' }] } }, names: ['pendingKept'] })
  d.api.keepLocal('f', 's', { text: '新写的一句', references: [], aside: kept })
  d.type('新写的一句')
  await d.api.restoreDraft('s', 'f')
  d.s.takes = false
  await d.api.restoreDraft('s', 'f', true)
  assert.deepEqual(plain(d.api.pendingKept('f')), { words: '', notes: 1 })
  assert.ok(d.s.draft.includes('上次那句'))
})
