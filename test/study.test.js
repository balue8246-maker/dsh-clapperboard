import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { studyPlan, studyGrid } from '../host/study-plan.js'
import { prepareLocal } from '../host/series-local.js'
import { importStudy, currentStudy, directorStudy, validatePlan } from '../host/study.js'
import { createStore } from '../host/store.js'
const frame=(at,text)=>({at,text,color:'#efe2cf',change:.12,image:'data:image/jpeg;base64,AQID'})
const a={duration:4,frames:[frame(0,'能剥开吗？'),frame(.5,'能剥开吗？'),frame(1.5,'答案藏在每一针里')]}
const b={duration:5.5,frames:[frame(0,'成品是一颗毛线橘'),frame(2,'第一步，织好橘身'),frame(3.5,'第二步，缝上绿叶')]}
const target={name:'青瓷杯',language:'zh',lines:[{heading:'怎么腾出手？',detail:'出门还要拿伞。'},{heading:'提绳绕过手腕',detail:'手就能握伞了。'}]}
const image='data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(40)]).toString('base64')
test('same product: change the reference and the hook, shot count, cut, layout and answer test all change',()=>{
  const x=studyPlan(a),y=studyPlan(b)
  assert.match(x.thesis,/猜/);assert.match(y.thesis,/先亮结果/);assert.notEqual(x.test,y.test)
  const run=(r,local,copy)=>prepareLocal(null,{image,copy,reference:{rev:'ok',mode:'local'}},{...r,local,rev:'ok'}).doc
  const one=run(a,x,target),two=run(b,y,{...target,lines:[...target.lines,{heading:'撑伞',detail:'出门'}]})
  assert.deepEqual(one.beats.map(s=>s.frames),[36,60]);assert.deepEqual(two.beats.map(s=>s.frames),[48,36,48])
  assert.equal(one.photo.sha256,two.photo.sha256);assert.notEqual(one.beats[0].layout,two.beats[0].layout)
  assert(!JSON.stringify([one,two]).includes('橘'))
  const same=prepareLocal({doc:one},{image,copy:target,reference:{rev:'ok',mode:'local'}},{...a,local:x,rev:'ok'})
  assert.equal(same.doc.photo.sha256,one.photo.sha256)
  assert.throws(()=>prepareLocal({doc:one},{image,copy:target}))
})
test('a sustained departure and return is different from a single visual flash, without OCR',()=>{
  const frames=[0,0,.4,.4,0,0].map((fromOpen,i)=>({...frame(i*.5,''),fromOpen,change:i===2||i===4?.4:0}))
  const plan=studyPlan({frames,duration:3});assert(!plan.weak);assert.match(plan.thesis,/色块/)
  frames[3].fromOpen=0;assert(studyPlan({frames,duration:3}).weak)
})
test('weak evidence is not a recipe, even with a permanent question watermark',()=>{
  const raw={duration:4,frames:[frame(0,'为什么？'),frame(2,'为什么？')]},local=studyPlan(raw)
  assert(local.weak);assert.throws(()=>prepareLocal(null,{image,copy:target,reference:{rev:'x',mode:'local'}},{...raw,local,rev:'x'}))
})
test('commentary interjections cannot invent a plot; colour, layout and movement survive loss of OCR',()=>{
  const frames=['它竟然变了','开头竟然没说话','竟然还能继续','居然如此','没想到','其实不是'].map((text,i)=>({
    ...frame(i*.5,text),change:i===2?.34:0,interval:{held:.5,changing:i===3?.32:0,jumps:i===2?1:0},
    visual:i<2?{tone:'#dc7f34',name:'橙',share:68,light:50,detail:'下部'}:{tone:'#254ab1',name:'蓝',share:62,light:29,detail:'下部'}
  }))
  const ref={duration:3,frames},plan=studyPlan(ref)
  const silent=studyPlan({...ref,frames:frames.map(f=>({...f,text:''}))})
  assert.equal(plan.thesis,silent.thesis);assert.match(plan.thesis,/橙.*蓝/)
  assert.deepEqual(plan.contrast,silent.contrast);assert.deepEqual([plan.contrast.before,plan.contrast.after],[1,2])
  assert.ok(plan.style.some(s=>s.includes('0.32')))
  assert.ok(!plan.weak);assert.ok(plan.beats.every(b=>b.kind==='look'))
  const doc=prepareLocal(null,{image,copy:target,reference:{rev:'x',mode:'local'}},{...ref,rev:'x',local:plan}).doc
  assert.deepEqual(doc.beats.map(b=>[b.background,b.motion,b.layout,b.frames]),[
    ['#dc7f34','still','heading-first',24],['#254ab1','move','heading-first',48]])
  assert.doesNotMatch(JSON.stringify(doc),/竟然|居然/)
  const staticPlan=studyPlan({...ref,frames:frames.map(f=>({...frames[0],at:f.at,text:f.text}))})
  assert.ok(staticPlan.weak);assert.equal(staticPlan.contrast,undefined)
})
test('a localized change can matter even when the mean colour stays the same',()=>{
  const frames=[0,1,2].map((at,i)=>({...frame(at,''),change:i===1?.035:0,zones:i===1?[.1,.003,.002]:[],interval:{held:.5}}))
  const plan=studyPlan({frames,duration:3})
  assert.match(plan.contrast.caption,/上部/);assert.match(plan.beats[1].adapt,/上部/)
  assert.match(plan.test,/字幕/)
})
test('keep source timestamps and compress only long trial grids to the reopenable 120-second limit',()=>{
  for(const duration of [120,120.5,126,180]){
    const ref={duration,frames:[frame(0,'成品图'),frame(duration/3,'第一步，穿针'),frame(2*duration/3,'第二步，引线')]}
    const plan=studyPlan(ref),grid=studyGrid(ref,plan)
    assert.equal(plan.beats[1].start,duration/3)
    assert.deepEqual(grid.beats.map(b=>b.frames),[960,960,960])
  }
  assert.throws(()=>studyGrid({...a,duration:180.01},studyPlan(a)),/bad_beats/)
})
test('busy decoder blocks another film before any metered request, then releases on failure',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cb-study-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createStore({root,filmsRoot:root});store.getFilm=async id=>({id,state:'active'})
  let calls=0,release,started
  const hub={read:async()=>{calls++;return {error:'HOLD_PRIVATE'}}}
  const ready=new Promise(resolve=>{started=resolve})
  const pending=importStudy(store,null,'cup','',Buffer.alloc(2),()=>new Promise(resolve=>{release=resolve;started()}))
  await ready
  const enter=()=>importStudy(store,hub,'other','',{confirm:true})
  assert.equal((await enter()).error,'ref_busy');assert.equal(calls,0)
  release({error:'ref_invalid'});await pending
  assert.equal((await enter()).error,'HOLD_PRIVATE');assert.equal(calls,1)
})
test('older persisted readings refresh in memory without mutating the director plan, revision or file',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cb-study-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const file=join(root,'reference.json'),store={filmDir:()=>root}
  const data=JSON.stringify({...a,rev:'kept',director:{name:'保留'},local:{thesis:'打破预期'}})
  await writeFile(file,data)
  const ref=await currentStudy(store,'cup')
  assert.match(ref.local.thesis,/猜/);assert.equal(ref.director.name,'保留');assert.equal(ref.rev,'kept')
  assert.equal(await readFile(file,'utf8'),data)
})
test('director proposal is bound to the right film, evidence and revision; stale answers cannot overwrite',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cb-study-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createStore({root,filmsRoot:root}),film={id:'cup',state:'active',session:{id:'s'}}
  store.getFilm=async()=>film
  const {study}=await importStudy(store,null,film.id,'',Buffer.alloc(2),async()=>a)
  const {id,rev}=study
  const plan={name:target.name,thesis:'先让人猜，再展示证据',test:'提前揭晓会丢掉悬念。',beats:study.local.beats.map((b,i)=>({...b,...target.lines[i]}))}
  const read=await directorStudy(store,film,{id,rev});assert.match(read.text,/read_image/)
  assert.match(read.text,/只看画风或没有商品/);assert.match(read.text,/不要求补商品，不编卖点/)
  assert.throws(()=>validatePlan(study,{...plan,beats:plan.beats.slice().reverse()}))
  assert.throws(()=>validatePlan(study,{...plan,beats:[plan.beats[0],{...plan.beats[1],frame:66}]}))
  assert.match((await directorStudy(store,{...film,session:{id:'other'}},{id,rev,plan})).text,/不属于/)
  assert.match((await directorStudy(store,film,{id,rev,plan})).text,/已把/)
  assert.match((await directorStudy(store,film,{id,rev,plan})).text,/变更/)
  const current=await currentStudy(store,'cup');assert.deepEqual(studyGrid(current,current.director).beats.map(b=>b.frames),[36,60])
  const hub={read:async()=>({error:'HOLD_PRIVATE'})}
  assert.equal((await importStudy(store,hub,'cup',current.rev,{link:'',confirm:true})).error,'HOLD_PRIVATE')
  assert.equal((await currentStudy(store,'cup')).rev,current.rev)
})
