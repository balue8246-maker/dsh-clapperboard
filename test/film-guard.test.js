import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = name => readFileSync(new URL('../client/src/' + name + '.js', import.meta.url), 'utf8')
const split = src('32-split'), chat = src('30-chat')

function guard(props) {
  const i = split.indexOf('class FilmGuard extends'), j = split.indexOf('\n    }\n', i)
  assert.ok(i >= 0 && j > i, 'there is a guard round a film')
  const React = { Component: class { constructor(p) { this.props = p } setState(s, done) { this.state = { ...this.state, ...s }; done?.() } } }
  const h = (type, p, ...children) => ({ type, ...p, children })
  const Guard = Function('React', 'h', 'div', 'btn', 't', 'console', split.slice(i, j) + '\n}\nreturn FilmGuard')(React, h, (c, ...k) => h('div', { className: c }, ...k),
    (label, onClick) => h('button', { onClick, label }), x => x, { error() {} })
  const g = new Guard(props)
  return { g, fall(e) { g.state = { ...g.state, ...Guard.getDerivedStateFromError(e) }; g.componentDidCatch(e) } }
}
const flat = n => n && typeof n === 'object' ? [n, ...(n.children || []).flatMap(flat)] : [n]

test('a film that cannot be drawn says so in its own place, with the way to the other films and another try', () => {
  let turned = 0
  const { g, fall } = guard({ children: 'the film', home: 'the films switch', turned: () => turned++ })
  assert.equal(g.render(), 'the film')
  for (const thrown of [Error('bad data'), undefined]) {
    fall(thrown)
    const seen = flat(g.render())
    assert.ok(seen.includes('这部片没打开')); assert.ok(seen.includes('the films switch')); assert.ok(!seen.includes('the film'))
    const again = seen.find(n => n?.label === '再试一次')
    again.onClick()
    assert.equal(g.render(), 'the film')
  }
  assert.equal(turned, 4, 'the page hears of every swap: a lock the film had on the films column must not outlive it')
})

test('what it says is there in both languages', () => {
  for (const words of ['en', 'zh']) assert.match(split, new RegExp("Object\\.assign\\(" + words + ",\\{[^\\n]*'这部片没打开':'"))
})

test('every film stands inside the guard, and another film starts clean', () => {
  const rooms = [...(split + chat).matchAll(/h\(Room,\{/g)].length
  const guarded = [...(split + chat).matchAll(/h\(FilmGuard,\{key:film\.id[^\n]*?h\(Room,\{/g)].length
  assert.equal(rooms, 2); assert.equal(guarded, rooms)
  assert.match(split, /\},\[film\?\.id,turns\]\)/, 'the lock is looked at again after a swap')
})
