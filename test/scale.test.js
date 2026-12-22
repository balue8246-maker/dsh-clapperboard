// One scale for the whole board: four sizes of words, five corners, one primary button, and no rule left behind for markup
// that is gone. The files of this line are held to it here; the others follow the same list.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
const dir = new URL('../client/src/', import.meta.url)
const src = name => readFileSync(new URL(name, dir), 'utf8')
const MINE = ['70-viewer.js', '72-play.js', '80-css.js', '85-head.js']
const css = src('80-css.js')

test('the scale is these sizes and corners', () => {
  for (const [name, value] of [['f-title', '22px'], ['f-lead', '16px'], ['f-text', '14px'], ['f-small', '13px'],
    ['r-s', '4px'], ['r-m', '8px'], ['r-l', '12px'], ['r-xl', '16px'], ['r-full', '999px']])
    assert.ok(css.includes(`--${name}:${value}`), `--${name} is ${value}`)
})

test('words and corners in these files come from the scale', () => {
  for (const file of MINE) {
    const s = src(file)
    const sizes = [...s.matchAll(/font-size:([^;}"'`]+)/g)].map(m => m[1].trim()).filter(v => !/^(var\(--f-(title|lead|text|small)\)(!important)?|inherit|0)$/.test(v))
    assert.deepEqual(sizes, [], file + ' font-size')
    // 1px and 2px are the ends of hairlines and little arrows, not corners of anything he presses.
    const corners = [...s.matchAll(/border-radius:([^;}"'`]+)/g)].map(m => m[1].trim())
      .filter(v => !v.replace('!important', '').split(/\s+/).every(x => /^(var\(--r-(s|m|l|xl|full)\)|50%|inherit|0|1px|2px)$/.test(x)))
    assert.deepEqual(corners, [], file + ' border-radius')
  }
})

test('every class styled in 80-css.js is still in the markup', () => {
  const markup = readdirSync(dir).filter(f => f.endsWith('.js') && f !== '80-css.js')
    .map(f => src(f).replace(/STYLES\.push\(`[\s\S]*?`\)/g, '')).join('\n')
  const names = new Set([...css.matchAll(/\.(cb-[a-z0-9-]+)/g)].map(m => m[1]))
  const gone = [...names].filter(n => !new RegExp(`(?<![\\w-])${n}(?![\\w-])`).test(markup))
  assert.deepEqual(gone, [])
})

test('there is one way to make the film big', () => {
  const viewer = src('70-viewer.js')
  assert.match(viewer, /const big=bar\?\.big\|\|\{on:wide,toggle:/)
  assert.doesNotMatch(viewer, /bar\?\.focus/)
})
