import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {join} from 'node:path'
import {createStore} from '../host/store.js'
import {computeInbox} from '../host/inbox.js'
import {collectReferences} from '../host/references.js'
import {recordSend} from '../host/sent.js'
import {minimalFilm,minimalVersion,tempDir} from './helpers.js'

const src=await readFile(new URL('../client/src/20-lamp.js',import.meta.url),'utf8')
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)))
const old={id:'q',q:'旧色',options:[{label:'红',image:'red.jpg'},{label:'蓝',image:'blue.jpg'}]}
const current={...old,q:'新色',round:2,pastRounds:[{...old,round:1}],options:old.options.toReversed()}
const version=q=>minimalVersion('v01',{decide:[q]})
for(const reverse of [false,true])test(`unread fold and poll interleave, film ${reverse?'ahead':'behind'} inbox`,async t=>{
  const dir=await tempDir(t),store=createStore({root:join(dir,'store'),filmsRoot:join(dir,'films')})
  const film=minimalFilm('demo')
  await store.createFilm(film)
  await store.writeVersions('demo',[version(current)])
  const box=q=>computeInbox(store,film,[version(q)],[],{directorContinued:false})
  const newer=await box(current),older=await box(old)
  let displayed,body,seen=false,resolvePoll
  const noop=()=>{},pass=x=>x
  const handlers=runInNewContext([
    part('async function load(force)','boxNow.current=box'),part('function fold(item)','const latest=versions'),
    part('const ask=item','async function chip'),part('const pick=(item','// 行 is'),
    part('function said(item','const k=item.kind,s='),'return pics}', '({said,load,fold})',
  ].join('\n'),{
    versions:[version(reverse?current:old)],notes:[],id:'demo',sid:'s',ticket:{current:0},boxNow:{},pollSame:()=>false,
    request:()=>seen?(reverse?older:newer):new Promise(r=>{resolvePoll=r}),setBox:b=>{displayed=b},
    post:async(k,b)=>{if(k==='inbox.seen')seen=true;else body=b;return {}},keyOf:i=>i.id,unfold:null,label:'v01',told:null,
    setHeld:noop,setChanging:noop,setUnfold:noop,seenBody:noop,expectedAnswer:()=>null,working:false,changing:null,
    act:f=>f(),SAY_QUEUED:'',div:(_,x)=>x,btn:(view,go,_,attrs)=>({go,view,attrs}),group:pass,h:(_,props)=>props,
    pic:pass,Media:noop,spare:noop,span:noop,leans:noop,cut:pass,words:pass,t:pass,seeOf:pass,answerNote:noop,
  })
  const poll=handlers.load()
  handlers.fold(older.items[0])
  await new Promise(r=>setImmediate(r))
  resolvePoll(reverse?newer:older);await poll
  const item=displayed.items[0]
  const button=handlers.said(item)[reverse?1:0]
  assert.equal(button.view.src,item.images[reverse?1:0])
  await button.go()
  const result=await store.decide('demo',body)
  if(reverse){assert.equal(result.error,'stale');assert.deepEqual(await store.readNotes('demo'),[])}
  else {
    assert.equal(result.note.decision.answer,'蓝')
    recordSend(result.note,new Date().toISOString());await store.writeNotes('demo',[result.note])
    assert.match((await collectReferences(store,'demo'))[0].path,/blue.jpg$/)
    assert.equal((await store.decide('demo',{...body,optionId:'bad'})).error,'stale')
  }
  assert.equal(button.attrs['aria-label'],'蓝')
  assert.ok(body.optionId)
})

test('restoring a chip, duplicate labels and director references use the original edition',async t=>{
  const dir=await tempDir(t),store=createStore({root:join(dir,'store'),filmsRoot:join(dir,'films')})
  const film=minimalFilm('demo')
  await store.createFilm(film)
  const first={...old,options:old.options.map(o=>({...o,label:'同名'}))}
  await store.writeVersions('demo',[version(first)])
  const inbox=q=>computeInbox(store,film,[version(q)],[],{directorContinued:false})
  const optionId=(await inbox(first)).items[0].options[1].optionId
  const {note}=await store.decide('demo',{version:'v01',id:'q',round:1,optionId})
  const next={...current,pastRounds:[{...first,round:1}]}
  await store.writeVersions('demo',[version(next)])
  const rebuild=runInNewContext(part('function answerPreview','// What an inbox')+';rebuiltAnswer',{
    request:()=>inbox(next),words:x=>x,seeOf:x=>x,
  })
  const rebuilt=await rebuild('demo',note)
  assert.equal(rebuilt.r.q,'旧色')
  assert.match(rebuilt.r.see[0],/n=1&round=1/)
  recordSend(note,new Date().toISOString());await store.writeNotes('demo',[note])
  assert.match((await collectReferences(store,'demo'))[0].path,/blue.jpg$/)
})
