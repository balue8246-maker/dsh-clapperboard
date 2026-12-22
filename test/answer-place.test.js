import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// He answers the director in the lamp. The viewer used to have a second page for it that nothing opened any more; a rule
// changed in one place only would then have been half a change.
const dir = new URL('../client/src/', import.meta.url)
const files = Object.fromEntries(readdirSync(dir).filter((name) => name.endsWith('.js')).map((name) => [name, readFileSync(new URL(name, dir), 'utf8')]))

test('an answer to the director is given in the lamp and nowhere else', () => {
  const posts = Object.entries(files).flatMap(([name, text]) => [...text.matchAll(/post\('decide',\{([^}]*)\}/g)].map((m) => [name, /\boptionId:/.test(m[1]) ? 'option' : /\bfinal:/.test(m[1]) ? 'final cut' : m[1]]))
  assert.deepEqual(posts.sort(), [['20-lamp.js', 'option'], ['70-viewer.js', 'final cut']])
})

test('every way to take something back that has no act of its own is a circle', () => {
  const kinds = [...Object.values(files).join('\n').matchAll(/setOffer\(\{id:[^}]*?kind:'(\w+)'([^]*?)\}\)/g)].filter((m) => !m[2].includes('act:')).map((m) => m[1])
  assert.deepEqual([...new Set(kinds)].sort(), ['drop', 'note'])
})
