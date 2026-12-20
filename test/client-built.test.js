import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { built } from '../dev/build-client.mjs'

// client.js is what DSH loads; client/src is what people edit. A change made in only one of them fails here.
test('client.js is what client/src builds', () => {
  assert.equal(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), built(), 'run: node dev/build-client.mjs')
})
