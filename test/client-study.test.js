import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createStore } from '../host/store.js'
import { reconcileFilm, deliveredChips } from '../host/thread.js'
import { minimalFilm, tempDir } from './helpers.js'
import { sendWorld } from './send-world.js'

const src=await readFile(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
const port=await readFile(new URL('../client/src/31-composer-port.js',import.meta.url),'utf8')
function page(storage=new Map()){
  const entries=[],posts=[],state={phase:'plain',occurrences:entries,draft:''}
  const input={state:{getSnapshot:()=>state,subscribe(){}},canInsertReferences:()=>true,addReferences:refs=>entries.push(...refs)}
  const host={sessions:{binding:()=>({ctx:{}})},conversation:{input:{for:()=>input,
    requestDraftInitialization:(_,{prompt})=>entries.push(...prompt.references)}},effect(){}}
  const data={film:{session:{id:'s'}},delivered:{ok:true,sources:[]}},saved={sid:'s',chips:[]}
  const api=runInNewContext(src.slice(0,src.indexOf('function thingState('))+port+`
    roomsLive.set('s','f');({insertChip,serializeChip,chipList,forgetThings,restoreThings,ownChips,restoreDraft,deliveredHere})`,{
    host,t:s=>s,revealChat(){},localStorage:{getItem:k=>storage.get(k)},
    request:async path=>({film:data,reference:{rev:'r'},composer:saved})[path],
    post:async path=>{posts.push(path);return {}},fetch:()=>new Promise(()=>{}),url:()=>'',clearTimeout,
  })
  const add=words=>api.insertChip('s',{kind:'study',id:'ref',studyRev:'r',film:'f',words},'拆参考')
  return {add,api,entries,posts,data,saved,state}
}

test('study: separate questions share the material, not the receipt; only a user event proves delivery',async t=>{
  const {add,api,entries,data}=page()
  add('只学画风');add('只学画风');add('学剪辑')
  assert.equal(entries.length,2)
  const [a,b]=entries
  assert.notEqual(a.source,b.source)
  const message=await api.serializeChip(a.ref)
  assert.match(message,/clapperboard_reference（id=ref，rev=r）.*交回.*不编卖点.*这次想学：只学画风/)
  assert.ok(message.trim().endsWith('\n'+a.source))
  const dir=await tempDir(t),store=createStore({root:join(dir,'store'),filmsRoot:join(dir,'films')})
  await store.createFilm(minimalFilm('f',{session:{id:'s'}}))
  const chips=api.ownChips({references:entries})
  await store.writeComposer('f',{chips,sid:'s'})
  assert.equal((await store.readComposer('f')).chips.length,2)
  const controller={events:async()=>({records:[{seq:1,type:'user/message',data:{content:message}},
    {seq:2,type:'assistant/message',data:{content:b.clipboardText}}]})}
  data.delivered=await deliveredChips(store,controller,'f',await reconcileFilm(store,controller,'f'))
  assert.deepEqual(data.delivered,{ok:true,sources:[a.source]})
  await assert.rejects(api.serializeChip(a.ref),/已发/)
  assert.ok((await api.serializeChip(b.ref)).includes(b.source))
  await store.writeComposer('f',{chips,sid:'s',sent:data.delivered.sources})
  assert.deepEqual((await store.readComposer('f')).chips.map(x=>x.source),[b.source])
  data.film.session.id='another'
  await assert.rejects(api.serializeChip(b.ref),/会话/)
})

test('study: queued copy on reopen cannot resend; receiving it does not refill after quiet polls',async()=>{
  const storage=new Map(),{add,api,entries}=page(storage),w=sendWorld(src,{storage})
  add('画风');const [item]=entries
  w.t=Date.now();w.queue=[item.clipboardText];w.accept(item.source,0)
  await assert.rejects(api.serializeChip(item.ref),/排着/)
  const fresh=sendWorld(src);fresh.queue=w.queue;fresh.look()
  assert.equal(fresh.api.chipWent(item.source),'queued')
  const reopened=page();reopened.saved.chips=[item];reopened.state.queue=w.queue
  await reopened.api.restoreDraft('s','f')
  assert.equal(reopened.entries.length,0)
  w.queue=[];w.working=false;w.delivered.sources=[item.source];w.answer()
  w.pass(3000);w.answer();w.pass(9000);w.answer()
  assert.equal(w.said('sent'),1);assert.deepEqual(w.back,[])
})

test('study: reopen only the pending question, then delete and undo without touching notes',async()=>{
  const first=page(),next=page()
  first.add('光影');first.add('节奏')
  next.saved.chips=first.api.ownChips({references:first.entries})
  next.data.delivered.sources=[first.entries[0].source]
  await next.api.restoreDraft('s','f')
  assert.deepEqual(next.entries.map(c=>c.source),[first.entries[1].source])
  const gone=next.api.chipList('s');next.entries.length=0
  await next.api.forgetThings('s',gone)
  assert.equal((await next.api.restoreThings('s'))[0].result,'ok')
  assert.equal(next.entries[0].source,first.entries[1].source)
  assert.deepEqual(next.posts,[])
})
