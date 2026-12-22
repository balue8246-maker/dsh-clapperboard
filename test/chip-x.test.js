import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

// Every chip Clapperboard puts in the composer (note, cut, ask, story; with or without pictures) must show the same ×
// on hover as the host's own quote chip (QuotePreview): a 16×16 hit box at the chip's left edge, a 12px close mark in
// the business colour fading in over 120ms, and the leading picture / @ giving way. Clicking it removes the whole chip
// through the same consume-token verb every board's 撤回 / replacement already uses (dropChip), never a second path.
const chat = await readFile(new URL('../client/src/31-composer-port.js', import.meta.url), 'utf8')
function load() {
  const start = chat.indexOf('const CHIP_X_SOURCES=')
  const end = chat.indexOf('// The × on one of our chips', start)
  assert.ok(start > 0, 'chip × helpers found in 31-composer-port.js')
  assert.ok(end > start, 'the hands found after them')
  // eslint-disable-next-line no-new-func
  return new Function('document', 'URL', `${chat.slice(start, end)}\nreturn { CHIP_X_SOURCES, CHIP_X_ICON, CHIP_X_W, CHIP_X_ICON_SIZE, isChipXSource, chipXHit, chipCss }`)(
    { baseURI: 'http://127.0.0.1:7915/' }, URL)
}
const X = load()

const SRC = ['clapperboard-note:n1', 'clapperboard-cut:c1', 'clapperboard-ask:a1', 'clapperboard-story:st1']
const PIC = { see: ['thumb?film=f&version=v&shot=s1'] }
const TWO = { see: ['thumb?film=f&version=v&shot=s1', 'recam.media?film=f&id=r&name=reproj'] }

test('chip ×: the box, icon and fade copy the host quote removal button', () => {
  const css = X.chipCss('clapperboard-note:n1', PIC)
  assert.match(css, /\[data-composer-chip="clapperboard-note:n1"\]>span\{position:relative\}/)
  assert.match(css, />span::after\{content:"";position:absolute;left:0;top:50%;width:16px;height:16px;transform:translateY\(-50%\)/)
  assert.match(css, /background:var\(--dsw-alias-state-business-primary\)/)
  // the two strokes of #dsw-icon-close-outline-regular, drawn at 12×12 inside the 16×16 slot
  assert.ok(css.includes('M2.5 2.5L13.5 13.5') && css.includes('M13.5 2.5L2.5 13.5'), 'close strokes')
  assert.match(css, /12px 12px no-repeat/)
  assert.match(css, /opacity:0;pointer-events:none;transition:opacity 120ms ease/)
  // on hover the × fades in and the thumbnail is dimmed; no hover capability keeps it shown (like the host quote)
  assert.match(css, /@media \(hover:hover\)\{[^}]*>span::after\{opacity:1\}/)
  assert.match(css, /:hover>span>\[aria-hidden\]\{opacity:\.25/)
  assert.match(css, /@media \(hover:none\)\{[^}]*>span::after\{opacity:1\}/)
  // the picture rule still lays out the thumbnail exactly as before
  assert.match(css, /\[data-composer-chip="clapperboard-note:n1"\]>span>\[aria-hidden\]\{font-size:0;color:transparent;flex:none;width:32px;height:18px;align-self:center;border-radius:4px;margin-right:2px;background:url\("http:\/\/127\.0\.0\.1:7915\/api\/clapperboard\.thumb\?film=f&version=v&shot=s1"\)/)
  assert.equal(X.CHIP_X_W, 16, 'same hit box as the host quote button')
  assert.equal(X.CHIP_X_ICON_SIZE, 12, 'same 12px close mark as the host quote')
})

test('chip ×: a chip without a picture gets the × too, on the @ it replaces', () => {
  const css = X.chipCss('clapperboard-story:st1', {})
  assert.ok(css.length > 0, 'no-picture chip is not left without rules')
  assert.match(css, /\[data-composer-chip="clapperboard-story:st1"\]>span::after\{/)
  assert.doesNotMatch(css, /width:32px;height:18px/, 'no thumbnail rule for a text-only chip')
  assert.match(css, /:hover>span>\[aria-hidden\]\{opacity:0;transition:opacity 120ms ease\}/)
  // every one of our chip kinds takes the same route
  for (const source of SRC) {
    assert.equal(X.isChipXSource(source), true, source)
    assert.match(X.chipCss(source, {}), />span::after\{/, source)
    assert.match(X.chipCss(source, PIC), />span::after\{/, source)
    assert.match(X.chipCss(source, TWO), />span::after\{/, source)
  }
  // never a host reference, the legacy chip, or anything else
  for (const other of ['reference', 'clapperboard-note', '', undefined, 'clapperboard-other:1']) {
    assert.equal(X.isChipXSource(other), false, String(other))
  }
})

test('chip ×: the hit box is exactly the 16×16 box at the left edge, vertically centred', () => {
  const rect = { left: 1108, top: 493.3, height: 21.8, width: 198 }
  const cy = rect.top + rect.height / 2
  assert.equal(X.chipXHit(rect, 1108, cy), true)
  assert.equal(X.chipXHit(rect, 1123.9, cy - 7.9), true)
  assert.equal(X.chipXHit(rect, 1107.9, cy), false, 'left of the box')
  assert.equal(X.chipXHit(rect, 1124, cy), false, 'right of the 16px box')
  assert.equal(X.chipXHit(rect, 1116, cy - 8), true, 'top edge is inside the 16px box')
  assert.equal(X.chipXHit(rect, 1116, cy - 8.01), false, 'above the box')
  assert.equal(X.chipXHit(rect, 1116, cy + 8), false, 'below the box')
  assert.equal(X.chipXHit(rect, 1200, cy), false, 'on the label is not a delete')
})

test('chip ×: the click goes through dropChip (consume-token), the one Backspace-equivalent verb, not a second path', () => {
  const start = chat.indexOf('function dropChip(')
  const end = chat.indexOf('\n    // The composer lets a chip out only', start)
  const drop = chat.slice(start, end)
  assert.match(drop, /ctx\.bail\(ctx,'slash\/input-consume-token',\{guard:\{kind:'span'/)
  assert.match(drop, /return !input\.state\.getSnapshot\(\)\.occurrences\.some\(x=>x\.source===source\)/)
  assert.doesNotMatch(chat, /REMOVE_QUOTE_COMMAND/, 'never the host quote removal command')
  // Composer wires pointerdown + click on the editor and hands the chip to dropChip itself
  const comp = chat.slice(chat.indexOf('function composerHands('), chat.indexOf('// Where the box stands'))
  assert.match(comp, /document\.addEventListener\('pointerdown',down,true\)/)
  assert.match(comp, /document\.addEventListener\('click',click,true\)/)
  assert.match(comp, /dropChip\(sessionId,hit\.source,hit\.chip\)/)
  // the host's own quote chip (`[data-composer-chip="reference"]`, `[data-composer-quote]`) is never touched
  assert.match(comp, /isChipXSource\(source\)/)
  assert.doesNotMatch(comp, /data-composer-quote/)
})

// quote-aware slot: the chip's detect offset read off the editor DOM (chips / quotes / line breaks one each, a newline
// between blocks). Builds a tiny fake DOM matching the browser shape: root > p > [quote] [" "] [chip] [" "].
function fakeDom(order) {
  const text = v => ({ nodeType: 3, nodeValue: v, childNodes: [] })
  const biff = (tag, attrs, childNodes) => ({ nodeType: 1, tagName: tag, childNodes, hasAttribute: k => k in attrs })
  const quote = biff('SPAN', { 'data-composer-quote': '' }, [])
  const gapSpan = biff('SPAN', { 'data-lexical-text': 'true' }, [text(' ')])
  const chip = biff('SPAN', { 'data-composer-chip': 'clapperboard-note:after' }, [])
  const blocks = []
  for (const x of order) {
    if (x === 'p') { blocks.push(biff('P', {}, [])); continue }
    blocks[blocks.length - 1].childNodes.push(x === 'quote' ? quote : x === 'gap' ? gapSpan : chip)
  }
  const root = { nodeType: 1, tagName: 'DIV', childNodes: blocks, contains: el => el === chip }
  chip.closest = sel => sel === '[data-composer-input]' ? root : null
  return { root, chip }
}
function loadSpan() {
  const start = chat.indexOf('function chipDomSpan(')
  const end = chat.indexOf('\n    function dropChip(', start)
  assert.ok(start > 0 && end > start, 'chipDomSpan found before dropChip')
  // eslint-disable-next-line no-new-func
  return new Function(`${chat.slice(start, end)}\nreturn chipDomSpan`)()
}

test('board withdrawal with native quote uses the actual chip slot, not clipboard lengths',()=>{
  const keys=readFileSync(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
  const d=fakeDom(['p','quote','gap','chip','gap']),source='clapperboard-note:n1'
  d.chip.getAttribute=()=>source
  d.chip.closest('[data-composer-input]').querySelector=()=>true
  const s={phase:'plain',draft:'> quoted text\n opinion ',occurrences:[{source,offset:15,length:7,ref:'{}'}],draftRev:7}
  const ctx={bail:(_,event,x)=>{assert.equal(event,'slash/input-consume-token');assert.deepEqual(x.guard.span,{start:2,end:4,draftRev:7});s.occurrences=[]}}
  const env={host:{sessions:{binding:()=>({ctx})},conversation:{input:{for:()=>({state:{getSnapshot:()=>s,subscribe(){}}})}}},document:{querySelectorAll:()=>[d.chip],querySelector:()=>d.chip},parse:JSON.parse,legacy:'clapperboard-note',chipExpected:new Map()}
  const {takeChip,chipFree}=Function(...Object.keys(env),chat+keys.slice(keys.indexOf('const chipKey='),keys.indexOf('function backChip('))+';return {takeChip,chipFree}')(...Object.values(env))
  assert.equal(chipFree('sid',source),true)
  assert.equal(takeChip('sid',source).source,source)
  assert.equal(s.occurrences.length,0)
})

test('chip ×: with a host quote before it, the chip slot is read off the DOM (not the clipboard offset)', () => {
  const span = loadSpan()
  // quote, space, *chip*, space -> detect "\uFFFC \uFFFC " -> chip+its trailing space is [2,4)
  let d = fakeDom(['p', 'quote', 'gap', 'chip', 'gap'])
  assert.deepEqual(span(d.chip), { start: 2, end: 4 })
  // chip first, quote after -> "\uFFFC \uFFFC " -> [0,2)
  d = fakeDom(['p', 'chip', 'gap', 'quote', 'gap'])
  assert.deepEqual(span(d.chip), { start: 0, end: 2 })
  // no trailing space -> only the chip itself
  d = fakeDom(['p', 'quote', 'gap', 'chip'])
  assert.deepEqual(span(d.chip), { start: 2, end: 3 })
  // the chip in the second paragraph: text (2) + gap newline (1) + text (2) -> 5, plus its space -> [5,7)
  const text = v => ({ nodeType: 3, nodeValue: v, childNodes: [] })
  const p1 = { nodeType: 1, tagName: 'P', childNodes: [text('ab')], hasAttribute: () => false }
  const chip = { nodeType: 1, tagName: 'SPAN', childNodes: [], hasAttribute: () => true }
  const p2 = { nodeType: 1, tagName: 'P', childNodes: [text('cd'), chip, text(' ')], hasAttribute: () => false }
  const root = { nodeType: 1, tagName: 'DIV', childNodes: [p1, p2], contains: el => el === chip }
  chip.closest = sel => sel === '[data-composer-input]' ? root : null
  assert.deepEqual(span(chip), { start: 5, end: 7 })
  // outside the composer: no slot
  chip.closest = () => null
  assert.equal(span(chip), null)
})

// ---- KNOWN 8：退格一下就删（只管我们自己的条）
test('one Backspace removes our chip when the caret sits after the space the host puts behind it — and nothing else is touched', () => {
  const a = chat.indexOf('function chipBeforeCaret('), b = chat.indexOf('\n    function dropChip(', a)
  assert.ok(a > 0 && b > a)
  // eslint-disable-next-line no-new-func
  const chipBeforeCaret = new Function('isChipXSource', `${chat.slice(a, b)}\nreturn chipBeforeCaret`)((s) => /^clapperboard-/.test(s))
  const el = (source) => ({ nodeType: 1, getAttribute: (k) => k === 'data-composer-chip' ? source : null, hasAttribute: () => false })
  const ours = el('clapperboard-note:n1'), file = el('file'), plain = el(null)
  const text = (data, prev, wrapped) => {
    const n = { nodeType: 3, data, previousSibling: wrapped ? null : prev }
    n.parentNode = wrapped ? { childNodes: [n], previousSibling: prev, hasAttribute: () => false } : { childNodes: [prev, n], hasAttribute: () => true }
    return n
  }
  const key = (over) => ({ key: 'Backspace', ...over }), at = (n, offset = 1, collapsed = true) => ({ anchorNode: n, anchorOffset: offset, isCollapsed: collapsed })
  assert.equal(chipBeforeCaret(key(), at(text(' ', ours))), ours)
  assert.equal(chipBeforeCaret(key(), at(text(' ', ours, true))), ours, 'the space wrapped in the editor\'s own span')
  assert.equal(chipBeforeCaret(key(), at(text('\u00a0', ours))), ours)
  assert.equal(chipBeforeCaret(key(), at(text(' 再亮一点', ours))), ours, 'words after the space: same as the host does for its quotes')
  // the host's own references keep the host's behaviour
  assert.equal(chipBeforeCaret(key(), at(text(' ', file))), null)
  assert.equal(chipBeforeCaret(key(), at(text(' ', plain))), null)
  // an input method composing (deleting pinyin), in either of the two ways a browser says so
  assert.equal(chipBeforeCaret(key({ isComposing: true }), at(text(' ', ours))), null)
  assert.equal(chipBeforeCaret(key({ keyCode: 229 }), at(text(' ', ours))), null)
  // word / line deletion, a selection, another key, another place
  for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) assert.equal(chipBeforeCaret(key({ [mod]: true }), at(text(' ', ours))), null, mod)
  assert.equal(chipBeforeCaret(key(), at(text(' ', ours), 1, false)), null)
  assert.equal(chipBeforeCaret(key({ key: 'Delete' }), at(text(' ', ours))), null)
  assert.equal(chipBeforeCaret(key({ key: 'z', metaKey: true }), at(text(' ', ours))), null)
  assert.equal(chipBeforeCaret(key(), at(text(' x', ours), 2)), null)
  assert.equal(chipBeforeCaret(key(), at(text('x', ours))), null)
  assert.equal(chipBeforeCaret(key(), at(ours, 1)), null)
  assert.equal(chipBeforeCaret(key(), null), null)
})
