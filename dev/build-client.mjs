#!/usr/bin/env node
// client.js is built: the parts in client/src, in name order, one after another. They share one scope
// (the loader's factory), so a part can use anything an earlier part declares.
//   node dev/build-client.mjs          write client.js
//   node dev/build-client.mjs --check  exit 1 when client.js is not what the parts make
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'client', 'src')
// The white model has one definition, the skill's (it runs there without the page): it is put in here whole, between
// 54 and 56, each file in a scope of its own.
const clay = () => {
  const part = (f) => {
    const s = readFileSync(join(root, 'skill', 'scripts', 'clay', f), 'utf8'), names = [...s.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1])
    if (/^import /m.test(s)) throw Error(f + ' must not import: it runs in the page')
    return '(()=>{\n' + s.replace(/^export /gm, '') + 'return {' + names.join(',') + '}\n})()'
  }
  return '    // skill/scripts/clay/core.mjs and look.mjs, put in by dev/build-client.mjs\n    const Clay={...' + part('core.mjs') + ',...' + part('look.mjs') + '}\n'
}
// [name, text] of every part, in order.
export const parts = () => [...readdirSync(src).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(join(src, f), 'utf8')]), ['55-clay.js', clay()]]
  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
export const built = () => parts().map((x) => x[1]).join('')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = built()
  const file = join(root, 'client.js')
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== out) { console.error('client.js is stale: edit client/src/*.js, then run node dev/build-client.mjs'); process.exit(1) }
    console.log('client.js is current')
  } else { writeFileSync(file, out); console.log('client.js written (' + out.split('\n').length + ' lines)') }
}
