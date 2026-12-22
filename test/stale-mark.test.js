import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A note migrated from v0.1 whose film was rendered again since carries `renderMismatch: true` (CONTRACT §6). The page must
// not draw its ring on the picture now playing: it would circle the wrong thing. This keeps the rule in the two places it lives.
const ink = readFileSync(new URL('../client/src/50-ink.js', import.meta.url), 'utf8')
const viewer = readFileSync(new URL('../client/src/70-viewer.js', import.meta.url), 'utf8')

function fn(source, head) {
  const start = source.indexOf(head)
  assert.ok(start >= 0, head)
  return source.slice(start, source.indexOf('\n', start))
}

test('stale mark: no place on the picture, so no ring and no anchor', () => {
  const spotOf = () => ({ x: 50, top: 40, bottom: 60 })
  // eslint-disable-next-line no-new-func
  const markSpot = new Function('spotOf', fn(ink, 'const markSpot=') + '\nreturn markSpot')(spotOf)
  assert.equal(markSpot({ stale: true, strokes: [[[1, 1]]] }, [16, 9]), null)
  assert.deepEqual(markSpot({ strokes: [[[1, 1]]] }, [16, 9]), { x: 50, top: 40, bottom: 60 })
  assert.match(ink, /marks\.map\(m=>!m\.stale&&h\('g'/, 'the ring layer skips stale marks')
})

test('viewer hands renderMismatch to the marks as stale', () => {
  assert.match(viewer, /stale:n\.renderMismatch===true/)
})
