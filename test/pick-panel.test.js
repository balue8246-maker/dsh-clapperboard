import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const css=readFileSync(new URL('../client/src/45-wall.js',import.meta.url),'utf8')
test('the panel is no taller than three pictures across make it, and stands on the strip\'s foot',()=>{
  const box=css.match(/\.cb-view \.cb-pick-box\{[^}]*\}/)[0]
  assert.match(box,/max-height:calc\(96px \+ \(100cqw - 68px\) \/ 3 \/ var\(--ar,1\.7778\)\)/);assert.match(box,/margin-top:auto/)
})
