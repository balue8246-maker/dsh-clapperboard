import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')
const section=(name,start,end)=>{const s=src(name),i=s.indexOf(start);assert.ok(i>=0);return s.slice(i,s.indexOf(end,i))}
const load=(env,s)=>Function(...Object.keys(env),s)(...Object.values(env))
test('model denial in panel refers to fields below, leaving original checklist wording alone',()=>{
  const say='这把 Mopass 密钥没有开通出图模型。请找给你密钥的人开通，或在「模型」里另填一把出图专用密钥。'
  // The panel says a refusal once, at its top (ModelsVerdict), through modelsHere; the host's sentence itself is not changed.
  const modelsHere=load({},section('16-models','const modelsHere=','\n')+';return modelsHere')
  assert.match(modelsHere(say),/或在下面另填一把出图专用密钥/);assert.doesNotMatch(modelsHere(say),/「模型」/)
  assert.equal(modelsHere('别的话'),'别的话')
  assert.match(section('16-models','function ModelsVerdict','\n    }'),/n\.kind==='denied'\?modelsHere\(modelsWord\(n\.say\)\)/)
})
