import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const wall = readFileSync(new URL('../client/src/45-wall.js', import.meta.url), 'utf8')

test('samples are asked for again only while the board is on screen: not behind another docked tab, not in a hidden window', () => {
  const i = wall.indexOf('function useSamples('), j = wall.indexOf('// A choice on a wall as its chip', i)
  let asked = 0, tick
  const document = { hidden: false }, video = { current: { offsetWidth: 800 } }
  const use = Function('useState', 'useRef', 'useEffect', 'request', 'setInterval', 'clearInterval', 'document', 'wallAsk', wall.slice(i, j) + ';return useSamples')(
    x => [x, () => {}], x => ({ current: x }), fn => fn(), async () => { asked++; return [] }, fn => { tick = fn; return 1 }, () => {}, document, new Set())
  use('f', false, {}, video)
  assert.equal(asked, 1)
  tick(); assert.equal(asked, 2)
  video.current.offsetWidth = 0; tick(); assert.equal(asked, 2)
  video.current = null; tick(); assert.equal(asked, 2)
  video.current = { offsetWidth: 800 }; document.hidden = true; tick(); assert.equal(asked, 2)
  document.hidden = false; tick(); assert.equal(asked, 3)
})
