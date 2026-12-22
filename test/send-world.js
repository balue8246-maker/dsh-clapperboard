// Shared by test/things.test.js (green) and test/send-red.mjs (the same paths on the code before the table).
// A page around settleSends: the host's queue, the composer, what the host answers; `legacy` calls the judgement the way it was
// called before the table (to show the reviewed paths red on the old code: node test/send-red.mjs).
export function sendWorld(text, { legacy = false, storage = new Map(), drawn = [] } = {}) {
  const a = text.indexOf('    const chipSentOut=new Map(),chipPhase=new WeakMap()'), b = text.indexOf('    // Which chips a send took along', a)
  const c = text.indexOf('function queueText('), d = text.indexOf('\n    function chipsLeft(', c)
  const w = { t: 1000000, queue: [], here: new Set(), notes: [], delivered: { ok: true, sources: [] }, working: true, events: [], back: [], timers: 0 }
  const input = { state: { getSnapshot: () => ({ queue: w.queue.map((x) => ({ content: [{ type: 'text', text: x }] })), draft: '' }) } }
  const localStorage = { getItem: (k) => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) }
  // eslint-disable-next-line no-new-func
  const api = new Function('chipInputOf', 'roomsLive', 'chipIn', 'chipsSent', 'sentWatch', 'blockMemo', 'emitThings', 'draftSent', 'backChip', 'localStorage', 'Date', 'setTimeout',
    `${text.slice(a, b)}\n${text.slice(c, d)}\nreturn { settleSends, chipAccepted, chipSentOut, chipWent, sendsOpen: typeof sendsOpen === 'function' ? sendsOpen : null }`)(
    () => input, new Map([['s', 'f']]), (sid, source) => w.here.has(source), new Set(drawn), new Set(), { text: null }, (e) => w.events.push(e.type + ':' + (e.sources || []).join(',')),
    () => {}, (sid, chip) => { w.back.push(chip.source); w.here.add(chip.source) }, localStorage, { now: () => w.t }, () => { w.timers++ })
  w.api = api
  // the host took a chip along with his message
  w.accept = (source, rev) => { api.chipSentOut.set(source, w.t); api.chipAccepted.set(source, { at: w.t, chip: { source, r: { rev }, label: 'x' }, sid: 's', film: 'f', rev }); w.look() }
  // the composer changed (no word from the host) / the host answered a GET film asked `ago` ms before now
  w.look = () => api.settleSends('s')
  w.answer = (ago = 0) => legacy ? api.settleSends('s', w.notes, w.t - ago, w.delivered) : api.settleSends('s', { notes: w.notes, asked: w.t - ago, delivered: w.delivered, working: w.working })
  w.pass = (ms) => { w.t += ms }
  w.said = (type) => w.events.filter((x) => x.startsWith(type + ':')).length
  return w
}
