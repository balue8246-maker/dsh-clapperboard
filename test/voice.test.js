import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtemp, mkdir, realpath, rm, writeFile, symlink, lstat} from 'node:fs/promises'
import {branch, planOf, putAsset, materialize, copyPlan} from '../skill/scripts/cuecut/plan.mjs'
import {voiceError, makeVoice} from '../host/voice.js'
import {createRouteHandlers} from '../host/routes.js'
import {randomUUID} from 'node:crypto'

async function workspace(t){
  const dir=await mkdtemp(join(await realpath(tmpdir()),'voice-spec-')),orig=await lstat(dir)
  t.after(async()=>{if(await realpath(dir)===dir && orig.ino===(await lstat(dir)).ino)await rm(dir,{recursive:true})})
  return dir
}
const hash='e'.repeat(64)
const shot={heading:'A',detail:'我的小星星',cue:'星星',voice:hash,backdrop:hash,layout:'top',hit:true}
const plan=planOf({shots:[{...shot,id:'b1'},{...shot,id:'b2'}]})
test('independent branches cannot carry paths, repeated cues, broken slots or unknown ids',()=>{
  const b=branch(plan,[{id:'b1',heading:'B'}]),c=branch(plan,[{id:'b1',heading:'C'}])
  assert.deepEqual([plan,b,c].map(d=>d.shots[0].heading),['A','B','C'])
  for(const patch of [{cue:'星'},{cue:'小鱼'},{voice:'file:///data'},{hit:1},{id:'b9'},{command:'ignored'}])
    assert.throws(()=>branch(plan,[{id:'b1',...patch}]))
  assert.throws(()=>planOf({...plan,music:'../foo'}))
})
test('asset writes deduplicate, copying a plan creates a self-contained film, symlinks are rejected',async t=>{
  const root=await workspace(t),base=join(root,'voice');await mkdir(base)
  const wav=Buffer.from('RIFF0000WAVE0000000000000'),pic=Buffer.from('89504e470d0a1a0a'+'00'.repeat(25),'hex')
  const voice=await putAsset(base,wav),image=await putAsset(base,pic)
  assert.deepEqual(await putAsset(base,pic),image)
  const d=planOf({shots:plan.shots.map(s=>({...s,voice:voice.asset,backdrop:image.asset}))})
  const key=randomUUID();await writeFile(join(base,key+'.json'),JSON.stringify(d))
  const target=join(root,'clone');await mkdir(target);await copyPlan(root,target,key)
  assert.equal((await materialize(join(target,'voice'),d)).shots.length,2)
  const bad=join(root,'bad');await mkdir(bad);await symlink(base,join(bad,'assets'))
  await assert.rejects(()=>putAsset(bad,pic));await assert.rejects(()=>materialize(base,plan))
})
test('asset endpoint bounds bytes and rejects invalid media; no voice paths leak in errors',async t=>{
  const root=await workspace(t),store={getFilm:async()=>({state:'active'}),withFilmLock:(_,f)=>f(),filmDir:()=>root,readVersions:async()=>[]}
  const handlers=createRouteHandlers({store,runner:{},recamService:{}})
  const api=handlers.find(r=>r.path.endsWith('voice.asset'))
  const call=(data,len)=>api.fetch(new Request('http://localhost/',{method:'POST',headers:{'content-type':'application/json',...(len?{'content-length':len}:{})},body:JSON.stringify({film:'star',data})}))
  assert.equal((await call('no')).status,400);assert.equal((await call('no','45000000')).status,413)
  const r=await call('data:audio/wav;base64,'+Buffer.from('RIFF0000WAVE0000000000000').toString('base64'))
  assert.equal((await r.json()).kind,'audio')
  assert.deepEqual(voiceError({code:'voice_unmatched',shot:'b1'}),{error:'voice_unmatched:b1'})
  assert.deepEqual(voiceError({code:'private/path',shot:'../../'}),{error:'voice_failed'})
  await assert.rejects(()=>makeVoice(store,{film:'star',head:'v09'}),{code:'stale'})
})
