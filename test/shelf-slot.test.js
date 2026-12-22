import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const shelf = readFileSync(new URL('../client/src/14-shelf.js', import.meta.url), 'utf8')

// Empty places standing under 收藏 all the time read as films with no picture and no name.
test('the shelf draws one empty place, and only while a strip cell is up', () => {
  assert.equal(shelf.match(/className:'cb-shelf-slot/g)?.length, 1)
  assert.match(shelf, /lifting&&h\('i',\{key:'next',className:'cb-shelf-slot'\}\),tiles\)/, 'first: a new shot lands on top')
  assert.match(shelf, /if\(lifting&&grid\.current\)grid\.current\.scrollTop=0/, 'and in sight when the shelf is scrolled')
})

test('the shelf is as tall as what is kept: no height is set aside for it', () => {
  const tray = [...shelf.matchAll(/^ ?(?:\.cb-rail-slim |\.cb-split-wall )?\.cb-shelf-tray\{([^}]*)\}/gm)].map(m => m[1])
  assert.equal(tray.length, 3)
  assert.match(tray[0], /flex:0 1 auto;max-height:42%/)
  for (const rule of tray.slice(1)) { assert.match(rule, /max-height:\d+%/); assert.doesNotMatch(rule, /flex:0 [01] \d+%/) }
})
