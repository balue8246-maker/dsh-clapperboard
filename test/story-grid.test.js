import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// How the cards of 故事 stand (client/src/35-story.js, <pure:story-grid>).
const src = readFileSync(new URL('../client/src/35-story.js', import.meta.url), 'utf8')
const a = src.indexOf('// <pure:story-grid>'), b = src.indexOf('// </pure:story-grid>')
assert.ok(a >= 0 && b > a)
const storyGrid = Function(src.slice(a, b) + '\nreturn storyGrid')()

// A card: its picture (1.08 wide to 1 high, 4 in from the edges) and two or three lines of words under it.
const card = w => Math.round((w - 8) / 1.08) + 4 + 24 + (w < 200 ? 72 : 48)
const lay = (n, width, height, over = {}) => storyGrid({ n, width, height, gap: 24, big: true, tall: (w, lines) => card(w) * lines, ...over })
const lines = (g, n) => Math.ceil(n / g.cols)
const high = (g, n) => card(g.w) * lines(g, n) + (lines(g, n) - 1) * g.gap

test('story grid: six cards on a wide board stand in two lines of large ones, wholly in sight', () => {
  const g = lay(6, 960, 700)
  assert.equal(g.cols, 3)
  assert.ok(g.w > 240, 'larger than the plain rule ever draws them: ' + g.w)
  assert.ok(high(g, 6) <= 700)
})

test('story grid: three cards stay in one line, and grow', () => {
  const g = lay(3, 960, 700)
  assert.equal(g.cols, 3)
  assert.ok(g.w > 240 && g.w <= 320)
})

test('story grid: many cards keep the plain rule and scroll', () => {
  assert.deepEqual(lay(13, 960, 700), lay(13, 960, 700, { big: false }))
})

test('story grid: a low board gives the cards a line, not two that are cut off', () => {
  const g = lay(6, 1300, 330)
  assert.equal(g.cols, 6)
  assert.ok(high(g, 6) <= 330)
})

test('story grid: a narrow board is as it was', () => {
  for (const n of [1, 3, 6, 13]) {
    const g = lay(n, 430, 560, { gap: 16, big: false }), most = Math.floor((430 + 16) / 136)
    assert.equal(g.cols, Math.ceil(n / Math.ceil(n / most)))
    assert.ok(g.w <= 240 && g.cols * g.w + (g.cols - 1) * 16 <= 430)
  }
})

test('story grid: never wider than the board, whatever the count', () => {
  for (let n = 1; n <= 40; n++) for (const width of [620, 760, 960, 1300]) {
    const g = lay(n, width, 640)
    assert.ok(g.cols >= 1 && g.w > 0 && g.cols * g.w + (g.cols - 1) * g.gap <= width, n + ' at ' + width)
  }
})
