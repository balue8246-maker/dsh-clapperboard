import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = name => readFileSync(new URL('../client/src/' + name + '.js', import.meta.url), 'utf8')
const viewer = src('70-viewer'), retext = src('54-retext')
const run = (env, code) => Function(...Object.keys(env), code)(...Object.values(env))
const between = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j) }
const storage = () => { const db = new Map(); return { db, getItem: k => db.get(k) ?? null, setItem: (k, v) => db.set(k, String(v)), removeItem: k => db.delete(k) } }
const settle = () => new Promise(r => setImmediate(r))
const noop = () => {}
const lines = [[[1, 2], [2, 3]]]

// The stores as the page has them, over a storage of our own (a cold start is a second call on the same storage).
const stores = localStorage => run({ localStorage }, viewer.split('function Viewer(')[0] + between(retext, 'const retextOwed=', '// Which way a line grows') +
  ';return {inkKept,inkOwed,inkOwe,retextOwed,retextOwe}')

function leave({ post, screen, made = stores(storage()), id = 'f', label = 'v2', ...more }) {
  const env = { ...made, id, sid: 's', notes: [], label, aim: null, lines, frame: 22, shot: null, size: [], v: { fps: 24 }, latest: { label }, video: { current: {} },
    root: { current: { focus: noop } }, atPicture: () => true, capture: () => ({ version: label, frame: 22 }), setAim: a => screen.push(['aim', a]), keep: noop,
    undo: noop, draw: l => screen.push(['draw', l]), write: w => screen.push(['write', w]), refresh: noop, refreshList: noop, setOffer: noop,
    noteRef: () => ({}), fail: e => screen.push(['fail', e.message]), post, insertChip: noop, tellAdded: noop, ...more }
  run(env, between(viewer, 'function leave(comment)', 'function annotate()') + ";leave('门再亮一点')")
  return made
}

test('a circle whose saving fails goes back under the film and cut it was made on, never onto the screen as it is by then', async () => {
  const screen = [], disk = storage()
  leave({ screen, made: stores(disk), aim: { index: 1 }, post: async () => { throw Error('offline') } })
  await settle()
  assert.deepEqual(screen, [['aim', null], ['fail', 'offline']])
  assert.deepEqual(stores(disk).inkOwed.get('f|v2'), [{ frame: 22, lines, text: '门再亮一点', aim: { index: 1 } }], 'and a restart still has it')
  assert.equal(stores(disk).inkOwed.get('f|v1'), undefined)
})

test('a circle that is saved is not given back when a later step fails: he would leave it twice', async () => {
  const screen = []
  const made = leave({ screen, aim: { index: 0, kind: 'ask' }, post: async path => { if (path === 'ack') throw Error('ack'); return { note: { id: 'n' } } } })
  await settle()
  assert.deepEqual(screen.at(-1), ['fail', 'ack'])
  assert.equal(made.inkOwed.get('f|v2'), undefined)
})

function takeUp(made, over = {}) {
  const screen = []
  const env = { inkOwed: made.inkOwed, id: 'f', label: 'v2', lines: [], text: '', missing: false, compareOn: false, ct: { on: false }, root: { current: { offsetWidth: 9 } },
    seek: f => screen.push(['seek', f]), pen: on => screen.push(['pen', on]), draw: l => screen.push(['draw', l]), write: w => screen.push(['write', w]),
    setAim: a => screen.push(['aim', a]), setOffer: noop, ...over }
  run(env, between(viewer, 'function takeOwed()', 'useEffect(()=>{if(owed)takeOwed()})') + ';takeOwed()')
  return screen
}

test('it comes up on its own cut only, on its own frame, one at a time, and never over a circle he is drawing', () => {
  const made = stores(storage()), first = { frame: 22, lines, text: '一', aim: null }, second = { frame: 40, lines, text: '二', aim: { index: 1 } }
  made.inkOwe('f|v2', first); made.inkOwe('f|v2', second)
  for (const other of [{ label: 'v1' }, { id: 'g' }, { lines }, { text: '写了一半' }, { ct: { on: true } }, { compareOn: true }, { missing: true }, { root: { current: { offsetWidth: 0 } } }])
    assert.deepEqual(takeUp(made, other), [], JSON.stringify(other))
  assert.deepEqual(takeUp(made), [['seek', 22], ['pen', true], ['draw', lines], ['write', '一'], ['aim', null]])
  assert.deepEqual(takeUp(made), [['seek', 40], ['pen', true], ['draw', lines], ['write', '二'], ['aim', { index: 1 }]])
  assert.deepEqual(takeUp(made), [])
})

test('a note taken back while he moves on waits under its own cut too', async () => {
  const made = stores(storage()), screen = []
  const env = { ...made, id: 'f', sid: 's', label: 'v2', busy: false, frame: 3, lock: noop, fail: noop, setOffer: noop, refresh: noop, refreshList: noop, chipIn: () => true, dropChip: () => true,
    backChip: async () => true, chipAside: noop, request: async () => ({ notes: [{ id: 'n', state: 'draft' }] }), post: async () => ({}),
    setAim: noop, seek: f => screen.push(f), pen: noop, draw: l => screen.push(l), write: noop }
  run(env, between(viewer, 'async function takeBack(o)', '// 「撤销」刚加入的这件事') + ";takeBack({kind:'note',note:'n',ref:{},label:'x',frame:22,lines:[[[1,2],[2,3]]],text:'x'})")
  await settle(); await settle()
  assert.deepEqual(screen, [])
  assert.deepEqual(made.inkOwed.get('f|v2'), [{ frame: 22, lines, text: 'x', aim: null }])
})

// The box the words are written in.
function field(props) {
  const said = [], active = props.active ?? null
  const el = { current: { focus: () => said.push('focus'), textContent: '', get innerText() { return this.textContent } } }
  const refs = [el, { current: false }]
  const document = { activeElement: active, createRange: () => ({ selectNodeContents: noop }) }
  const make = run({ useRef: () => refs.shift(), useLayoutEffect: fn => fn(), h: (_, p) => p, t: x => x, document, getSelection: () => ({ removeAllRanges: noop, addRange: noop }) },
    between(retext, 'function RetextField(', '    function Retext(') + ';return RetextField')
  const box = make({ style: {}, keep: w => said.push(['keep', w]), cancel: () => said.push('cancel'), ...props })
  return { said, enter: () => box.onKeyDown({ key: 'Enter', nativeEvent: {}, stopPropagation: noop, preventDefault: noop }) }
}

test('Enter on words that failed sends them again; only the words the picture shows count as unchanged', () => {
  const again = field({ start: '门要等几天', was: '第一封信', focus: true }); again.enter()
  assert.deepEqual(again.said, ['focus', ['keep', '门要等几天']])
  const same = field({ start: '第一封信', was: '第一封信', focus: true }); same.enter()
  assert.deepEqual(same.said, ['focus', 'cancel'])
})

test('words coming back do not take the keys from where he is writing now', () => {
  assert.deepEqual(field({ start: 'a', was: 'b', focus: true, active: { matches: () => true } }).said, [])
  assert.deepEqual(field({ start: 'a', was: 'b', focus: false }).said, [])
})

test('words whose saving fails wait under their film, cut and line; saved or let go, they are gone', async () => {
  const disk = storage(), made = stores(disk)
  made.retextOwe('f|v2', '3/a', { to: '甲', frame: 50, at: 1 }); made.retextOwe('f|v2', '4/b', { to: '乙', frame: 90, at: 2 })
  assert.deepEqual(stores(disk).retextOwed.get('f|v2'), { '3/a': { to: '甲', frame: 50, at: 1 }, '4/b': { to: '乙', frame: 90, at: 2 } })
  assert.equal(stores(disk).retextOwed.get('f|v1'), undefined)
  made.retextOwe('f|v2', '3/a'); made.retextOwe('f|v2', '4/b')
  assert.equal([...disk.db.keys()].length, 0)

  const keepIt = failing => {
    const calls = [], env = { ...made, cutKey: 'f|v2', label: 'v2', id: 'f', sid: 's', setEditing: x => calls.push(['editing', x]), refocus: {}, hot: {}, mineNow: { current: new Map() }, retextKey: (s, l) => s + '/' + l,
      show: noop, forget: noop, send: async () => { if (failing === 'send') throw Error('offline'); return { id: 'n' } }, refresh: async () => { if (failing === 'refresh') throw Error('late') },
      setOffer: noop, moved: () => false, fail: e => calls.push(e.message), takeBack: noop, withdraw: noop, post: noop }
    run(env, between(retext, 'async function keep(e,to,back)', "return div('cb-retext'") + ";return keep({shot:'3',line:'a',frame:50,from:'第一封信',now:null},'门要等几天',true)")
    return calls
  }
  let calls = keepIt('send'); await settle()
  assert.deepEqual(calls, [['editing', null], 'offline'], 'nothing is put on whatever is on screen by then')
  const kept = made.retextOwed.get('f|v2')['3/a']
  assert.equal(kept.to, '门要等几天'); assert.equal(kept.frame, 50)
  calls = keepIt('refresh'); await settle()
  assert.deepEqual(calls, [['editing', null], 'late'])
  assert.equal(made.retextOwed.get('f|v2'), undefined, 'saved: not given back')
})
