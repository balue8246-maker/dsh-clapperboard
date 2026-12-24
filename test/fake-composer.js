// DSH's composer as Clapperboard meets it: the official input (state, addReferences, focus, draft initialisation) and the
// scoped events, with every call written down. The shipped client code runs against it unchanged.
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const read = name => readFile(new URL('../client/src/' + name, import.meta.url), 'utf8')
const chat = await read('30-chat.js')
// Before the move everything sat in 30-chat.js; after it the host-facing half is 31-composer-port.js. Same tests, both ways.
const port = await read('31-composer-port.js').catch(() => '')

export function fakeComposer({ films = 's:f', storage = new Map(), answers = {}, dom = null, names = [], bound = true } = {}) {
  const calls = [], said = [], shown = []
  const s = { phase: 'plain', draft: '', draftRev: 1, occurrences: [], queue: [], can: true, takes: true, consumes: true, inits: 'applied', sends: true, sent: [], blank: true }
  const subs = new Set(), tell = () => subs.forEach(f => f())
  const snapshot = () => ({ phase: s.phase, draft: s.draft, draftRev: s.draftRev, occurrences: s.occurrences.map(o => ({ ...o })), queue: s.queue })
  function append(refs) {
    for (const r of refs) {
      s.occurrences.push({ source: r.source, ref: r.ref, label: r.label, clipboardText: r.clipboardText, offset: s.draft.length, length: r.clipboardText.length })
      s.draft += r.clipboardText + ' '
    }
    s.draftRev++; tell()
  }
  // A span counts each chip as one character, as the editor does.
  function consume(span) {
    const cells = []
    for (let i = 0; i < s.draft.length;) {
      const o = s.occurrences.find(x => x.offset === i)
      cells.push(o || s.draft[i]); i += o ? o.length : 1
    }
    cells.splice(span.start, span.end - span.start)
    s.draft = ''; const left = []
    for (const c of cells) if (typeof c === 'string') s.draft += c; else { left.push({ ...c, offset: s.draft.length }); s.draft += c.clipboardText }
    s.occurrences = left; s.draftRev++; tell()
  }
  const input = {
    state: { getSnapshot: snapshot, subscribe: f => { subs.add(f); return () => subs.delete(f) } },
    canInsertReferences: () => s.can,
    addReferences(refs) { calls.push(['addReferences', refs.map(r => r.source)]); if (!s.takes) return false; append(refs); return true },
    focus() { calls.push(['focus']) },
    // DSH takes the draft away once it has it; a send it refuses leaves everything where it was.
    submit(...how) {
      calls.push(['submit', ...how])
      if (!s.sends || !s.draft.trim()) return
      s.sent.push(s.draft); s.draft = ''; s.occurrences = []; s.blank = false; s.draftRev++; tell()
    },
  }
  const ctx = {
    bail(self, event, request) {
      calls.push([event, JSON.parse(JSON.stringify(request))])
      if (event === 'slash/input-insert-reference') { if (!s.inserts) return undefined; append([request.reference]); return true }
      if (event === 'slash/input-consume-token') {
        if (!s.consumes || request.guard.span.draftRev !== s.draftRev) return undefined
        consume(request.guard.span); return true
      }
    },
  }
  const binding = { ctx }
  const host = {
    effect() {}, inputTriggers: {}, layout: { selectPanel: id => calls.push(['selectPanel', id]) },
    sessions: { binding: () => bound ? binding : undefined, list: { getSnapshot: () => ({ byId: { [films.split(':')[0]]: { blank: s.blank } } }), subscribe: f => { subs.add(f); return () => subs.delete(f) } } },
    conversation: { input: {
      for: c => { if (c !== ctx) throw Error('not retained'); return input },
      requestDraftInitialization(b, options) {
        calls.push(['requestDraftInitialization', JSON.parse(JSON.stringify(options))])
        // As DSH 0.3.0-rc.4 does it: a draft that is there is kept unless asked otherwise, and only plain text can be added to it.
        if (s.inits === 'applied' && s.draft) {
          if (options.whenDraftExists !== 'append') return 'preserved'
          if (typeof options.prompt !== 'string') throw TypeError('text.replace is not a function')
          s.draft += '\n' + options.prompt; s.draftRev++; tell(); return 'applied'
        }
        if (s.inits === 'applied') { const p = typeof options.prompt === 'string' ? { text: options.prompt, references: [] } : options.prompt; s.draft = p.text; s.occurrences = p.references.map(r => ({ ...r })); s.draftRev++; tell() }
        return s.inits
      },
    } },
  }
  const [sid, film] = films.split(':')
  const env = {
    host, t: x => x, console: { warn: (...a) => said.push(a.map(String).join(' ')) }, setTimeout, clearTimeout, Element: class {},
    revealChat: id => shown.push(id), url: () => '', fetch: () => new Promise(() => {}),
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { if (storage.full) throw Error('quota'); storage.set(k, v) }, removeItem: k => storage.delete(k) },
    document: dom || { querySelector: () => null, querySelectorAll: () => [] },
    request: async (path, params) => { const a = answers[path]; if (a instanceof Error) throw a; return typeof a === 'function' ? a(params) : a },
    post: async () => ({}),
  }
  const want = ['insertChip', 'dropChip', 'takeChip', 'backChip', 'putChip', 'withdraw', 'chipList', 'chipAt', 'chipFree', 'chipIn', 'chipInputOf', 'restoreDraft', 'keepLocal', 'localDraft',
    'chipDomSpan', 'chipBeforeCaret', 'settleSends', 'chipAccepted', 'editors', 'keepers', 'trackChipSend', ...(port ? ['composerFill', 'composerThere', 'keepDraft', 'syncChips', 'setAside'] : []), ...names]
  // `revealers` first: revealChat above is the test's own. The part that needs React (thingState on) stays out, but for the verbs.
  const cut = (from, to) => chat.slice(chat.indexOf(from), chat.indexOf(to, chat.indexOf(from)))
  const code = chat.slice(0, chat.indexOf('function thingState(')) + '\n' + cut('function putChip(', '// A chip went in:') + '\n' + port +
    `\nroomsLive.set(${JSON.stringify(sid)},${JSON.stringify(film)});({${want.join(',')}})`
  const api = runInNewContext(code, env)
  const type = text => { s.draft += text; s.draftRev++; tell() }
  return { api, calls, said, shown, s, type, host, input, binding, storage, env, snapshot }
}
export const note = (id, words = '再亮一点', more = {}) => ({ kind: 'note', film: 'f', id, rev: 1, version: 'v1', words, ...more })
