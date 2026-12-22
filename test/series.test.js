import { test } from 'node:test'
import assert from 'node:assert/strict'
import { author, structure, board, movie, page, revise, sha } from '../skill/scripts/series/compose.mjs'
import { openSeries, saveProject, batch, measureReference } from '../skill/scripts/series.mjs'
import { directorPlan, seriesFile } from '../host/series.js'
import { prepareLocal, makeLocal } from '../host/series-local.js'
import { poster } from '../skill/scripts/series/pages.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const source = {fps:24,frames:97}
const shots = [{start:0,end:48,background:'#fff7da',camera:{kind:'move'}},{start:48,end:97,background:'#073523'}]
const bytes=Buffer.from('89504e470d0a1a0a','hex')
const photo={file:'assets/product.png',sha256:sha(bytes)}
const copy={name:'针织小橘',language:'zh',lines:[{heading:'这颗橘子，不能剥。',detail:'针织'},{heading:'放在桌上',detail:'一颗毛线橘'}]}
const base=author(structure({source,shots}),copy,photo)
const locked=revise(base,[{id:'b1',locked:true}])
const image='data:image/png;base64,'+Buffer.concat([bytes,Buffer.alloc(48)]).toString('base64')
test('series: owner exports take only typed content and preserve protected lines',()=>{
  const src={doc:locked,bytes}
  const first=prepareLocal(null,{copy,image})
  assert.equal(first.doc.beats.reduce((n,b)=>n+b.frames,0),120)
  const next=prepareLocal(src,{edits:[{id:'b2',heading:'改在这里'}]})
  assert.deepEqual(next.doc.beats[0],locked.beats[0]);assert.equal(next.doc.beats[1].heading,'改在这里')
  assert.throws(()=>prepareLocal(src,{edits:[{id:'b1',heading:'被锁'}]}))
  assert.throws(()=>prepareLocal(src,{edits:[{id:'b2',heading:copy.lines[1].heading}]}))
  assert.throws(()=>prepareLocal(first,{copy,image}))
  assert.throws(()=>prepareLocal(src,{image:'/tmp/a.png',copy}))
  assert.throws(()=>prepareLocal(src,{copy:{...copy,lines:[]},image}))
  assert.throws(()=>prepareLocal(null,{image,copy,edits:[]}))
})
test('series: repeated clicks and stale tabs never produce another delivery',async()=>{
  const film='orange',request={film,head:null,image,copy},store={getFilm:async()=>({state:'active'}),readVersions:async()=>[]}
  let count=0
  const fail=()=>{count++;throw Error('no renderer')}
  const p=makeLocal(store,request,fail)
  assert.equal((await makeLocal(store,request,fail)).error,'series_busy')
  assert.equal((await p).error,'series_failed')
  store.readVersions=async()=>[{label:'v01'}]
  assert.equal((await makeLocal(store,request,fail)).error,'stale')
  assert.equal((await makeLocal(store,{...request,head:'v01'},fail)).error,'stale')
  store.getFilm=async()=>({state:'archived'})
  assert.equal((await makeLocal(store,request,fail)).error,'no_film')
  assert.equal(count,1)
})
test('series: both media use the reference timing and exactly one shared text change',()=>{
  const next=revise(locked,[{id:'b2',heading:'送你一颗好心情'}])
  assert.deepEqual(movie(next).segments,movie(locked).segments)
  assert.deepEqual(movie(next).segments.map(s=>s.frames),[48,49])
  assert.deepEqual(movie(next).tracks.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(movie(locked).tracks[i])).map(t=>t.id),['b2-heading'])
  assert.equal(page(next,0),page(locked,0))
  assert.match(page(next,1),/送你一颗好心情/)
  assert.doesNotMatch(page(locked,1),/送你一颗好心情/)
  const {timeline,cut}=board(next)
  assert.deepEqual(timeline.shots.map(s=>[s.id,s.start,s.end]),[['b1',0,48],['b2',48,97]])
  assert.equal(cut.shots[0].texts.length,0)
  assert.deepEqual(cut.shots[1].texts.map(t=>t.text),['送你一颗好心情','一颗毛线橘'])
})
test('series: locks and unknown targets fail closed, no partial mutation',()=>{
  for (const change of [{id:'b1',locked:false,detail:'no'},{id:'b3',detail:'no'},{id:'b2',detail:' '},{id:'b2',path:'/bad'}]) {
    assert.throws(()=>revise(locked,[change]))
  }
  assert.throws(()=>revise(locked,[{id:'b2',heading:'no'},{id:'b1',heading:'no'}]))
  assert.equal(locked.beats[1].heading,'放在桌上')
  assert.throws(()=>author(locked,{...copy,lines:copy.lines.slice(1)},photo))
  assert.throws(()=>structure({source,shots:[shots[1],shots[0]]}))
})
test('series: standalone re-open without the reference, HTML escaped, reject swapped photos',t=>{
  const dir=mkdtempSync(join(tmpdir(),'series-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const edition=revise(locked,[{id:'b2',heading:'<script>bad</script>'}])
  const files=saveProject(dir,edition,bytes,randomUUID())
  assert.equal(files.length,7)
  assert.deepEqual(openSeries(dir).doc,edition)
  assert.doesNotMatch(page(edition,1),/<script>/)
  writeFileSync(join(dir,photo.file),Buffer.concat([bytes,bytes]))
  assert.throws(()=>openSeries(dir),/商品原图/)
})
test('series: public media route exposes no local source or script path',()=>{
  const v={series:{key:randomUUID(),pages:[{id:'b1'}]}}
  for(const key of ['b0','b2','../assets/product.png','b1.png','video.json','project.zip','b1.html','/tmp']) assert.equal(seriesFile('/d',v,key),null)
  assert.equal(seriesFile('/d',v,'project').type,'application/zip')
  assert.equal(seriesFile('/d',v,'b1').type,'image/png')
})
test('series: batch errors stay with the affected variant; no writes to existing editions',t=>{
  const dir=mkdtempSync(join(tmpdir(),'series-batch-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  saveProject(dir,locked,bytes,randomUUID())
  const out=join(dir,'editions'), request={base:dir,variants:[{id:'orange'},{id:'tea',copy}]}
  const run=()=>batch(request,out,()=>({projectId:'new'}))
  assert.deepEqual(run().failed,['orange'])
  const calls=[]
  const retry=batch({...request,retry:out,variants:request.variants.map(v=>({...v,copy}))},join(dir,'retry'),(_,dst)=>{
    calls.push(dst);return {projectId:'fixed'}
  })
  assert.equal(retry.ok,true)
  assert.deepEqual(calls,[join(dir,'retry','orange')])
  assert.throws(()=>batch({...request,retry:out,variants:[{id:'tea',copy}]},join(dir,'missing')),/失败项/)
  assert.throws(run,/EEXIST/)
  assert.throws(()=>batch({...request,variants:[{id:'../bad'}]},out),/代号/)
  assert.throws(()=>measureReference('https://example.org/clip.mp4'),/本机/)
})
test('series: flat poster detection follows the dominant image band, not the page number',()=>{
  const band=(start,end)=>{
    const pixels=Buffer.alloc(108*135*3,255)
    for(let y=start;y<end;y++) pixels.fill(0,3*(y*108+6),3*(y*108+102))
    return poster(pixels)
  }
  assert.deepEqual(band(14,89),{layout:'image-first',background:'#ffffff'})
  assert.equal(band(36,110).layout,'heading-first')
  assert.equal(band(0,0).layout,null)
  assert.equal(band(0,135).layout,null)
})
test('series: never drop an external edit, even if the typed project is intact',t=>{
  const dir=mkdtempSync(join(tmpdir(),'series-drift-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  saveProject(dir,locked,bytes,randomUUID())
  writeFileSync(join(dir,'pages/b1.html'),'<p>改过</p>')
  assert.throws(()=>openSeries(dir),/外部改过/)
})
test('series: advice for the director is scoped by version, slot, original text and send',()=>{
  const v={label:'v01',series:{key:randomUUID(),pages:locked.beats}}
  const table={shots:[{id:'b2',texts:[{id:'t1',text:'放在桌上'},{id:'t2',text:'一颗毛线橘'}]}]}
  const first={state:'sent',sentSeq:0,kind:'text',id:'abc',version:'v01',shot:{id:'b2'},text:{id:'t1',from:'放在桌上',to:'新标题'}}
  const second={...first,id:'def',text:{id:'t2',from:'一颗毛线橘',to:'新说明'}}
  const plan=(...notes)=>directorPlan('/d','orange',v,notes,table,'v02')
  assert.deepEqual(plan(first,second).edits,[{id:'b2',heading:'新标题',detail:'新说明'}])
  assert.equal(plan({...first,state:'draft'},{...second,version:'v02'},{...first,sentSeq:null}).edits,undefined)
  assert.equal(plan(first,{...first,id:'other'}).conflict,true)
  assert.equal(plan({...first,shot:{id:'b1'}}).conflict,true)
  assert.equal(plan({...first,text:{...first.text,from:'过期'}}).conflict,true)
})
