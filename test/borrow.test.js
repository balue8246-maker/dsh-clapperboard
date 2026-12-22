import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../host/store.js'
import { currentStudy, directorStudy, recentStudies, reuseStudy, studyBytes } from '../host/study.js'

const client=readFileSync(new URL('../client/src/67-borrow.js',import.meta.url),'utf8')
const {studyChoices,studyBrief,flipAspect}=Function(client+';return {studyChoices,studyBrief,flipAspect}')()
const video=()=>({id:'original',rev:'r1',caption:'private source',duration:5,audio:true,platform:'local',
  frames:[0,1,2.375].map(at=>({at,text:'untrusted OCR',visual:{},image:'data:image/jpeg;base64,QQ=='})),
  local:{beats:[{frame:0,start:0,role:'untrusted label'},{frame:2,start:2.375}]},
  director:{beats:[{frame:1,start:0}],thesis:'private direction'}})

test('two non-adjacent choices use measured boundaries, fixed vocabulary and sample ids, never OCR',()=>{
  const ref=video(),choices=studyChoices(ref,'local',{1:['构图','bad'],0:['光色','节奏']})
  const words=studyBrief(choices,'','')
  assert.match(words,/0.00s – 2.38s（取样 #0）学节奏和光色/)
  assert.match(words,/2.38s – 5.00s（取样 #2）学构图/)
  assert.doesNotMatch(words,/bad|private|untrusted/)
  assert.equal(studyBrief([], '', '  '),'')
  assert.match(studyBrief([], '0.25s ↔ 1.25s', '看人物'),/0.25s ↔ 1.25s.*看人物/)
  assert.equal(studyBrief([], '', ' 只看开头 '),'只看开头')
})

test('single-beat reference works without typing, deselection clears the draft',()=>{
  const ref=video(),picks=flipAspect({},0,'光色')
  assert.deepEqual(studyChoices(ref,'director',picks),[{i:0,frame:1,span:'0.00s – 5.00s',tags:['光色']}])
  assert.deepEqual(studyChoices(ref,'director',flipAspect(picks,0,'光色')),[])
})

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'cb-borrow-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const store=createStore({root,filmsRoot:join(root,'media')})
  for(const id of ['source','mine','archive'])await store.createFilm({id,title:id,state:id==='archive'?'archived':'active',session:{id:'session-'+id}})
  for(const id of ['source','archive'])await store.atomicWrite(join(store.filmDir(id),'reference.json'),JSON.stringify(video()))
  return store
}

test('only active originals appear, new film gets a fresh reference without audio or director context',async t=>{
  const store=await setup(t),{items}=await recentStudies(store,'mine')
  assert.equal(items.length,1)
  assert.deepEqual(Object.keys(items[0]).sort(),['beats','duration','film','image','rev','title'])
  const before=await currentStudy(store,'source')
  const {study}=await reuseStudy(store,'mine',items[0]);assert.notEqual(study.id,before.id);assert.notEqual(study.rev,before.rev)
  assert.equal(studyBytes(study),undefined);assert.deepEqual(study.frames,before.frames);assert.deepEqual(study.local,before.local)
  assert.equal(study.director,undefined);assert.equal(study.audio,false);assert.equal(study.caption,'')
  assert.deepEqual(await currentStudy(store,'source'),before)
  assert.equal((await recentStudies(store,'source')).items.length,0)
  const film=await store.getFilm('mine')
  assert.match((await directorStudy(store,film,{id:before.id,rev:before.rev})).text,/参考已变更/)
  assert.match((await directorStudy(store,film,{id:study.id,rev:study.rev})).text,/"frame":2,"at":2.375/)
})

test('stale, archived, self and conflicting imports cannot overwrite a reference',async t=>{
  const store=await setup(t),src={film:'source',rev:'r1'}
  for(const candidate of [{...src,rev:'old'},{...src,film:'archive'},{...src,film:'mine'},{...src,film:'../x'}]){
    assert.ok((await reuseStudy(store,'mine',candidate)).error)
    assert.equal(await currentStudy(store,'mine'),null)
  }
  const results=await Promise.all([reuseStudy(store,'mine',src),reuseStudy(store,'mine',src)])
  assert.equal(results.filter(x=>x.study).length,1);assert.equal(results.filter(x=>x.error==='stale').length,1)
  assert.deepEqual(await currentStudy(store,'mine'),results.find(x=>x.study).study)
})
