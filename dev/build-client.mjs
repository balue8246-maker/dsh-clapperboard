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
export const built = () => readdirSync(src).filter((f) => f.endsWith('.js')).sort().map((f) => readFileSync(join(src, f), 'utf8')).join('')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = built()
  const file = join(root, 'client.js')
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== out) { console.error('client.js is stale: edit client/src/*.js, then run node dev/build-client.mjs'); process.exit(1) }
    console.log('client.js is current')
  } else { writeFileSync(file, out); console.log('client.js written (' + out.split('\n').length + ' lines)') }
}
