// Every sentence the page says itself has its English. What is written for the director stays in Chinese and does not go
// through t(), so it is not looked at here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const dir = new URL('../client/src/', import.meta.url), HAN = /\p{Script=Han}/u
const parts = readdirSync(dir).filter(f => f.endsWith('.js')).sort().map(f => [f, readFileSync(new URL(f, dir), 'utf8')])

// The dictionary as the page has it: the built parts run, up to the last table, with nothing behind them.
function dictionary() {
  const nothing = new Proxy(function () {}, { get: (_, k) => k === Symbol.toPrimitive ? () => '' : nothing, apply: () => nothing, construct: () => nothing })
  let en
  const code = parts.map(([, s]) => s).join('').replace('\n    const zh = {', '\n    keep(en)\n    const zh = {')
  const window = { __ModuleLoader__: { load: m => m.factory(() => new Proxy({ Component: class {} }, { get: (o, k) => o[k] ?? nothing })) }, addEventListener() {}, removeEventListener() {} }
  Function('window', 'keep', 'document', 'localStorage', 'addEventListener', 'matchMedia', 'navigator', code)(window, x => { en = x }, nothing, { getItem: () => null, setItem() {} }, () => {}, () => ({ matches: false, addEventListener() {} }), { userAgent: '' })
  return en
}
// The Chinese literals inside every t(…) and tool(…), and the first words of a state that is shown through t().
function said(s) {
  const out = []
  for (const m of s.matchAll(/(?<![\w.$])(?:t|tool|useState)\(/g)) {
    let i = m.index + m[0].length, deep = 1
    while (deep && i < s.length) {
      const c = s[i]
      if (c === "'") { let v = ''; for (i++; s[i] !== "'"; i++) v += s[i] === '\\' ? s[++i] : s[i]; if (HAN.test(v)) out.push(v) }
      else if (c === '(') deep++
      else if (c === ')') deep--
      i++
    }
  }
  return out
}

test('everything the page says has its English', () => {
  const en = dictionary()
  assert.ok(Object.keys(en).length > 700)
  const missing = parts.flatMap(([f, s]) => [...new Set(said(s))].filter(v => !Object.hasOwn(en, v)).map(v => `${f}: ${v}`))
  assert.deepEqual(missing, [])
  const still = Object.entries(en).filter(([k, v]) => HAN.test(v) && !/「|《/.test(v)).map(([k]) => k)
  assert.deepEqual(still, [], 'an English entry is in English')
})

test('what fills the holes is the same in both languages', () => {
  const holes = s => [...String(s).matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join()
  const off = Object.entries(dictionary()).filter(([k, v]) => HAN.test(k) && holes(k) !== holes(v)).map(([k, v]) => `${k} → ${v}`)
  assert.deepEqual(off, [])
})
