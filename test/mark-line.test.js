import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = name => readFileSync(new URL('../client/src/' + name + '.js', import.meta.url), 'utf8')

// The line under the wordmark puts every character in an inline-block of its own. A space alone in one has no width
// unless white space is kept: the English line read 「Theamateurdirector’sdesk」.
test('the line under the wordmark keeps the spaces between English words', () => {
  const mark = src('05-mark')
  assert.match(mark, /\[\.\.\.t\(a\.text\)\]\.map\(ch=>/, 'one box per character')
  const rule = mark.match(/\.cb-mark-line>\*\{([^}]*)\}/)?.[1] || ''
  assert.match(rule, /display:inline-block/)
  assert.match(rule, /white-space:pre(;|$)/)
})
