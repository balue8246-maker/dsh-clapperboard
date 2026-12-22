import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// His words by the ring he drew do not lie on the film's own caption along the foot of the picture (client/src/50-ink.js).
async function pure() {
  const text = await readFile(new URL('../client/src/50-ink.js', import.meta.url), 'utf8')
  const a = text.indexOf('// <pure:said-place>'), b = text.indexOf('// </pure:said-place>')
  assert.ok(a >= 0 && b > a, '<pure:said-place> is in client/src/50-ink.js')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn {saidPlace,SAID_BAND}`)()
}
const at = (top, bottom, more = {}) => ({ H: 294, high: 30, left: 200, right: 300, top, bottom, say: null, ...more })

test('said place: under the ring while that is clear of the caption band', async () => {
  const { saidPlace } = await pure()
  assert.equal(saidPlace(at(20, 50)), 'b')
  assert.equal(saidPlace(at(10, 60)), 'b', '60% + 10px + 30px = 216 of 294, above the band at 223')
})

test('said place: a ring whose foot is near the caption has his words over it (the walk: ring 27–72%)', async () => {
  const { saidPlace } = await pure()
  assert.equal(saidPlace(at(27, 72)), 'a')
  assert.equal(saidPlace(at(40, 66)), 'a')
  assert.equal(saidPlace(at(70, 95)), 'a', 'the ring itself at the foot')
})

test('said place: no room over the ring either: it stays by the ring, never away from it', async () => {
  const { saidPlace } = await pure()
  assert.equal(saidPlace(at(4, 72)), 'b', 'a ring from the top: under it, on the band, still by the ring')
  assert.equal(saidPlace(at(2, 98)), 'a', 'a ring as tall as the picture')
})

test('said place: never on the director\'s line', async () => {
  const { saidPlace } = await pure()
  const say = { left: 150, right: 420, top: 150, bottom: 190 }
  assert.equal(saidPlace(at(20, 48, { say })), 'a', 'under the ring would lie on it')
  assert.equal(saidPlace(at(60, 70, { say })), 'b', 'over the ring is the director: under it, on the band, rather than on his line')
  const low = { left: 150, right: 420, top: 120, bottom: 290 }
  assert.equal(saidPlace(at(36, 60, { say: low })), 'a', 'over the ring (66–96 px) is clear of the director')
  assert.equal(typeof saidPlace(at(30, 60, { say: { left: 0, right: 500, top: 20, bottom: 280 } })), 'number', 'nowhere clear: above the director\'s line')
})
