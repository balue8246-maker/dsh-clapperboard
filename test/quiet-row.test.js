import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = name => readFileSync(new URL('../client/src/' + name + '.js', import.meta.url), 'utf8')

// The row under the strip rests as the clock and play; the other four buttons come up with the pointer or the keyboard.
test('the row under the strip hides four buttons at rest, and brings them back for the pointer and the keyboard', () => {
  const css = src('80-css')
  const rule = css.slice(css.indexOf('The row under the strip rests'), css.indexOf('opacity:0}', css.indexOf('The row under the strip rests')))
  assert.match(rule, /@media \(hover:hover\)/, 'a touch screen has no pointer to bring them up, so they stay')
  assert.match(rule, /:is\(\.cb-stage,\.cb-desk\):hover/)
  assert.match(rule, /\.cb-transport :focus-visible/)
  assert.doesNotMatch(rule, /display:none|visibility:hidden/, 'their places are kept and the keyboard still reaches them')
})

test('sound off and 缩小 are never hidden', () => {
  const css = src('80-css'), viewer = src('70-viewer')
  assert.match(css, /\.cb-tool:not\(\[data-on\],\[aria-pressed=true\]\)\{opacity:0\}/)
  assert.match(viewer, /muted\?\{'data-on':''\}:\{\}/)
  assert.match(viewer, /big\.on\?'缩小':'放大',big\.toggle,\{'aria-pressed':!!big\.on\}/)
})
