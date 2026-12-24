// The whole shipped client, running without a browser: the real sources over a very small React, DSH's composer as
// fake-composer.js plays it, and Host answered from a table. For what crosses several files (a cut arriving while he writes).
import { runInNewContext } from 'node:vm'
import { built } from '../dev/build-client.mjs'
import { fakeComposer } from './fake-composer.js'

const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
const element = () => new Proxy({ offsetWidth: 900, clientWidth: 1200, offsetHeight: 600, clientHeight: 600, style: {}, dataset: {}, children: [] }, {
  get: (o, k) => k in o ? o[k] : k === 'closest' || k === 'querySelector' ? () => null : k === 'querySelectorAll' ? () => [] : k === 'contains' ? () => false :
    k === 'getBoundingClientRect' ? () => ({ left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, width: 0, height: 0 }) : typeof k === 'string' ? () => {} : undefined,
})

function tinyReact() {
  const slots = new Map(), Fragment = Symbol('fragment')
  let at = null, dirty = true, seen, layout, after, contexts = new Map()
  const hook = init => { const i = at.i++; return at.hooks[i] ??= init() }
  const effect = kind => (run, deps) => {
    const e = hook(() => ({ deps: null }))
    if (!e.ran || !deps || !same(e.deps, deps)) (kind === 'layout' ? layout : after).push(() => { e.stop?.(); e.stop = run() || null })
    e.ran = true; e.deps = deps; e.effect = true
  }
  const React = {
    Fragment, createElement: (type, props, ...children) => ({ type, props: { ...props, ...(children.length ? { children } : {}) }, key: props?.key }),
    useState: init => { const s = hook(() => ({ v: typeof init === 'function' ? init() : init })); s.set ??= v => { const n = typeof v === 'function' ? v(s.v) : v; if (!Object.is(n, s.v)) { s.v = n; dirty = true } }; return [s.v, s.set] },
    useReducer: (step, first) => { const s = hook(() => ({ v: first })); s.go ??= a => { s.v = step(s.v, a); dirty = true }; return [s.v, s.go] },
    useRef: v => hook(() => ({ current: v })), useEffect: effect('after'), useLayoutEffect: effect('layout'),
    useMemo: (f, deps) => { const m = hook(() => ({})); if (!m.deps || !same(m.deps, deps)) { m.v = f(); m.deps = deps } return m.v },
    useCallback: (f, deps) => React.useMemo(() => f, deps),
    useSyncExternalStore: (sub, get) => { const [, poke] = React.useReducer(n => n + 1, 0); React.useEffect(() => sub(poke), [sub]); return get() },
    createContext: v => { const c = { v }; c.Provider = { of: c }; return c }, useContext: c => contexts.has(c) ? contexts.get(c) : c.v,
    memo: f => f, forwardRef: f => f, useId: () => 'id',
    Component: class { constructor(props) { this.props = props } setState(s, done) { this.state = { ...this.state, ...s }; dirty = true; done?.() } },
  }
  function draw(node, path) {
    if (node == null || node === false || node === true) return []
    if (Array.isArray(node)) return node.flatMap((n, i) => draw(n, path + '/' + (n?.key ?? i)))
    if (typeof node !== 'object') return [String(node)]
    const { type, props } = node
    if (type === Fragment) return draw(props.children, path)
    if (type?.of) { const had = contexts; contexts = new Map(had).set(type.of, props.value); const out = draw(props.children, path + '/ctx'); contexts = had; return out }
    // A class (the guard round a film). What throws under it still throws here: a page that breaks must fail its test, not be put away.
    if (type?.prototype instanceof React.Component) {
      const key = path + '<' + type.name, slot = slots.get(key) || { hooks: [], self: new type(props) }
      slots.set(key, slot); seen.add(key); slot.self.props = props
      return draw(slot.self.render(), key)
    }
    if (typeof type === 'function') {
      const key = path + '<' + type.name, was = at, slot = slots.get(key) || { hooks: [] }
      slots.set(key, slot); seen.add(key); at = slot; slot.i = 0
      let out; try { out = type(props) } finally { at = was }
      return draw(out, key)
    }
    if (props.ref) { const key = path + '#el', slot = slots.get(key) || { hooks: [], el: element() }; slots.set(key, slot); seen.add(key); if (typeof props.ref === 'function') props.ref(slot.el); else props.ref.current = slot.el }
    return [{ tag: type, props, kids: draw(props.children, path + '>' + type) }]
  }
  const stop = slot => slot.hooks.forEach(e => { if (e?.effect) { e.stop?.(); e.stop = null } })
  return {
    React,
    render(root) {
      let tree, n = 0
      do {
        if (n++ > 60) throw Error('keeps redrawing')
        dirty = false; seen = new Set(); layout = []; after = []
        tree = draw(root, '')
        for (const [key, slot] of slots) if (!seen.has(key)) { slots.delete(key); stop(slot) }
        for (const f of [...layout, ...after]) f()
      } while (dirty)
      return tree
    },
    get dirty() { return dirty },
    unmount() { for (const slot of slots.values()) stop(slot); slots.clear() },
  }
}

const walk = (nodes, f) => nodes.forEach(n => { if (typeof n === 'object') { f(n); walk(n.kids, f) } })
const textOf = nodes => nodes.map(n => typeof n === 'string' ? n : textOf(n.kids)).join('')

/** `answers[path](params, body)`: what Host says; anything not listed is `{}`. `storage` outlives a mount, as localStorage does. */
export function mountClient({ storage = new Map(), answers = {}, composer = fakeComposer({ storage }), lang = {} } = {}) {
  const { React, render, unmount } = tinyReact(), sent = [], here = {}, tiny = { render, unmount }
  const url = 'http://board/', listeners = {}
  const env = {
    React, URL: class extends URL { static createObjectURL() { return 'blob:x' } static revokeObjectURL() {} }, URLSearchParams, AbortController, TextEncoder, structuredClone,
    console: { ...console, warn() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, queueMicrotask,
    requestAnimationFrame: f => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, performance, CSS: { escape: String },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} },
    Element: class {}, HTMLElement: class {}, Node: class {}, navigator: { language: 'zh-CN', userAgent: '' }, location: new URL(url), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({}), createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { if (storage.full) throw Error('quota'); storage.set(k, String(v)) }, removeItem: k => { storage.delete(k) } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: (type, f) => (listeners[type] ||= new Set()).add(f), removeEventListener: (type, f) => listeners[type]?.delete(f),
    document: { baseURI: url, hidden: false, activeElement: null, body: element(), documentElement: element(), head: element(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
      createElement: () => ({ ...element(), getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/png;base64,AA==', click() {} }) },
    fetch: async (address, options) => {
      const at = new URL(address), path = at.pathname.replace('/api/clapperboard.', ''), params = Object.fromEntries(at.searchParams)
      const body = typeof options?.body === 'string' ? JSON.parse(options.body) : options?.body
      if (options?.method === 'POST') sent.push({ path, params, body })
      let data = path in answers ? await (typeof answers[path] === 'function' ? answers[path](params, body) : answers[path]) : {}
      return { ok: !data?.error, status: data?.error ? 400 : 200, json: async () => data === null ? null : JSON.parse(JSON.stringify(data)) }
    },
  }
  env.window = env; env.globalThis = env
  env.__ModuleLoader__ = { load: def => { here.def = def } }
  // The register part is where the client hands itself to DSH; from inside it every name of the client can be reached.
  const code = built().replace("\n    return {\n      inject:", "\n    window.inside=code=>eval(code)\n    return {\n      inject:")
  runInNewContext(code, env)
  here.def.factory(name => { if (name === 'react') return React; throw Error(name) })
  if (!env.inside) throw Error('the client no longer ends as this expects (90-register.js)')
  env.host_ = { ...composer.host, effect: f => { f?.() }, inject() {}, inputTriggers: { registerSource: () => () => {} } }
  env.t_ = s => lang[s] ?? s
  env.inside('t=window.t_;host=window.host_')
  env.inside('markStage=()=>()=>{}')   // the name's little show draws and animates; test/wordmark-motion.test.js looks at it
  env.inside('Viewer=()=>div("the-viewer","看片界面")')   // the player needs a real browser; what matters here is that it took the box's place

  let root = null, tree = []
  const page = {
    composer, storage, sent, env, inside: env.inside,
    /** Draw `name` (any component of the client) with these props; later calls hand it new ones. */
    async show(name, props) { root = React.createElement(env.inside(name), props); await page.settle(); return page },
    async settle(ms = 0) { for (let i = 0; i < 12; i++) { tree = tiny.render(root); await new Promise(r => setTimeout(r, i === 5 ? ms : 0)) } tree = tiny.render(root) },
    get text() { return textOf(tree) },
    all(test) { const out = []; walk(tree, n => { if (test(n)) out.push(n) }); return out },
    button(label) { return page.all(n => n.tag === 'button' && (textOf(n.kids) === label || n.props['aria-label'] === label)).at(-1) },
    async press(label) { const b = page.button(label); if (!b || b.props.disabled) throw Error('no button to press: ' + label + ' in ' + page.text.slice(0, 300)); b.props.onClick({ currentTarget: element(), stopPropagation() {}, preventDefault() {} }); await page.settle(); return page },
    fields: () => page.all(n => (n.tag === 'input' && n.props.type !== 'file' || n.tag === 'textarea')),
    async write(i, value) { const f = page.fields().at(i); if (!f) throw Error('no field ' + i); f.props.onChange({ target: { value }, currentTarget: { value } }); await page.settle(); return page },
    async drop(...files) { page.all(n => n.props.onDrop).at(-1).props.onDrop({ stopPropagation() {}, preventDefault() {}, currentTarget: element(), dataTransfer: { types: ['Files'], files } }); await page.settle(); return page },
    leave() { tiny.unmount(); tree = [] },
  }
  return page
}
