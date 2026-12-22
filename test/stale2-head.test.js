import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')
const section=(name,start,end)=>{const s=src(name),i=s.indexOf(start);assert.ok(i>=0);return s.slice(i,s.indexOf(end,i))}
const load=(env,s)=>Function(...Object.keys(env),s)(...Object.values(env))
test('settings explanation and entry remain readable in standard narrow layout',()=>{
  assert.doesNotMatch(src('25-cards'),/\.cb-cards-sub[^{}]*\{display:none/)
  assert.doesNotMatch(src('25-cards'),/\.cb-cards-word[^{}]*\{display:none/)
  assert.doesNotMatch(section('85-head','const HEAD_STEPS','const headChat').split('gap:6px')[0],/\.cb-cards-word\{display:none/)
})

