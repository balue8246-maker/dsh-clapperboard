// Exercise the same import, asset, delivery and reopen operations used by the board.
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdir, mkdtemp, copyFile, readFile, writeFile } from 'node:fs/promises'
import { createStore } from '../../host/store.js'
import { importStudy } from '../../host/study.js'
import { draftVoice, makeVoice, readVoice, storeVoiceAsset } from '../../host/voice.js'

assert.equal(process.argv.length,3,'Pass the directory of local test media.')
const src=resolve(process.argv[2]),root=await mkdtemp(join(src,'check-')),film='whale'
console.log('Run:',root)
const store=await createStore({root:join(root,'store'),filmsRoot:join(root,'films')})
const stamp=new Date().toISOString(),dir=join(root,film)
await mkdir(dir)
await store.createFilm({id:film,title:'鲸灯',state:'active',dir,session:null,created:stamp,updated:stamp})
const input=async f=>readFile(join(src,f))
const asset=async name=>(await storeVoiceAsset(store,{film,data:'data:;base64,'+(await input(name)).toString('base64')})).asset
const {study,error}=await importStudy(store,null,film,'',await input('reference.mp4'))
assert.ok(study,error)
console.log('Measured reference cuts',study.local.beats.map(b=>b.start))
const rev=study.rev,mode='local',draft=await draftVoice(store,{film,rev,mode})
console.log('Reference speech',draft.heard,draft.shots.map(s=>s.source.speech?.start))
assert.equal(draft.shots.length,3)
const copy=JSON.parse(await input('copy.json')),shots=[]
for(const [i,line] of copy.entries()){
  const n=i+1
  shots.push({id:'b'+n,...line,hit:true,layout:draft.shots[i].layout,voice:await asset(`voice${n}.wav`),
    backdrop:await asset(i?`photo${n}.png`:'backdrop1.mp4'),insert:await asset(`insert${n}.png`)})
}
async function make(body){
  const start=performance.now(),result=await makeVoice(store,{film,rev,mode,language:'zh',...body})
  assert.ok(result.ok,result.error)
  const {label,report}=result
  console.log(label,Math.round(performance.now()-start)+'ms',report.shots.map(r=>[r.id,r.window.start,r.cueFrame,r.asrHit,r.renderHit]))
  await copyFile(store.mediaPath(film,label),join(root,label+'.mp4'))
  const v=(await store.readVersions(film)).at(-1)
  assert.equal(v.label,label)
  const project=await readVoice(store,film,v)
  assert.deepEqual(project.report,report)
  return project
}
const a=await make({shots,fresh:true,head:null,base:null})
const edit=structuredClone(a.shots)
edit[0].voice=await asset('slow1.wav')
const b=await make({shots:edit,head:'v01',base:'v01'})
assert.ok(b.report.shots[0].cueFrame>a.report.shots[0].cueFrame)
assert.deepEqual(b.report.shots.map(r=>[r.asrHit,r.renderHit]),[[false,false],[true,true],[true,true]])
const edit2=structuredClone(b.shots)
edit2[0].heading='是谁藏起了星星？'
const c=await make({shots:edit2,head:'v02',base:'v02'})
assert.deepEqual(c.report.shots.map(r=>[r.asrHit,r.renderHit]),[[true,false],[true,true],[true,true]])
assert.deepEqual((await store.readVersions(film)).at(-1).diff,['b1'])
const mismatched=structuredClone(edit2)
mismatched[0].detail=mismatched[0].cue='this phrase is absent'
await assert.rejects(()=>makeVoice(store,{film,rev,mode,language:'zh',shots:mismatched,head:'v03',base:'v03'}),e=>e.code==='voice_unmatched' && e.shot==='b1')
assert.equal((await store.readVersions(film)).length,3)
await writeFile(join(root,'timing.json'),JSON.stringify({heard:draft.heard,reference:draft.shots.map(s=>[s.source.start,s.source.end]),reports:[a,b,c].map(d=>d.report)},null,2))
console.log('verified')
