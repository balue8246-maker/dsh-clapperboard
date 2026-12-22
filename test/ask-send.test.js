import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {sendWorld} from './send-world.js'

const src=await readFile(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)))
const source='clapperboard-ask:a1'
// The real codec in tab B, sharing the held ledger written by tab A's real settleSends.
function tabs(room='s') {
  const storage=new Map(),a=sendWorld(src,{storage}),account={ok:true,sources:[]}
  const film={}
  const codec=runInNewContext([
    part('const clip=text', 'const expectedDraft='),
    part('async function serializeChip(', 'function ensureSource('),
    part('const heldSeen=', 'function heldSave('),
    part('function sentLocal(', 'function chipsDoc('),
    'serializeChip',
  ].join('\n'),{sidOfFilm:()=>room,localStorage:{getItem:k=>storage.get(k)},Date:{now:()=>a.t},t:s=>s,
    request:async (path,{id})=>{assert.equal(path,'film');return {film,delivered:id==='f'?account:{ok:true,sources:[]}}}})
  const send=(id='a1',film='f')=>codec(JSON.stringify({kind:'ask',film,id,what:'画风',shot:'s1'}))
  return {a,send,storage,account,film}
}

test('ask: the second tab cannot send a copy after acceptance, even before the next film poll',async()=>{
  const {a,send,storage}=tabs()
  assert.match(await send(),/clapperboard-ask:a1/)
  a.accept(source,0)
  await assert.rejects(send(),/小样/)
  assert.match(await send('a2'),/clapperboard-ask:a2/)
  assert.match(await send('a1','other'),/clapperboard-ask:a1/)
  a.queue=[source];a.look();await assert.rejects(send(),/小样/)
  a.queue=[];a.here.add(source);a.look() // native queue edit put the chip back, not a receipt
  assert.match(await send(),/clapperboard-ask:a1/)
  storage.set('cb-sent:f',JSON.stringify([source]))
  await assert.rejects(send(),/小样/)
})

test('ask: a stale page checks the bound session, not just its local draft',async()=>{
  const {send,account}=tabs()
  account.sources=[source]
  await assert.rejects(send(),/小样/)
  account.sources=[];account.ok=false
  await assert.rejects(send(),/核对/)
})

test('ask: an unrelated acceptance or receipt never replaces the other tab’s outstanding request',async()=>{
  const n='clapperboard-note:n2'
  for(const restored of [true,false])for(const steer of [true,false]){
    const {a,storage,send}=tabs(),b=sendWorld(src,{storage})
    if(restored)sendWorld(src,{storage}).accept(n,1)
    a.look();b.look();b.here.add(source)
    a.accept(source,0);a.queue=[source];a.look()
    if(steer){a.queue=[];a.look()}
    if(!restored)b.accept(n,1)
    await assert.rejects(send(),/小样/)
    b.notes=[{id:'n2',rev:1,state:'sent'}];b.answer()
    await assert.rejects(send(),/小样/)
    a.pass(3000);a.answer()
    assert.deepEqual(JSON.parse(storage.get('cb-held:f')).map(([key])=>key),[source])
    assert.match(await send('a2'),/clapperboard-ask:a2/)
  }
})

test('ask: a shared queue leaving in either order, or a late restore with a copy, is not an edit',async()=>{
  for(const order of ['first','last','late']){
    const {a,storage,send}=tabs(),b=sendWorld(src,{storage})
    b.here.add(source)
    if(order!=='late')b.look()
    a.accept(source,0);a.queue=[source];a.look()
    if(order!=='late'){b.queue=[source];b.look()}
    const leave=p=>{p.queue=[];p.look()}
    if(order==='first')leave(b)
    leave(a)
    if(order!=='first')leave(b)
    b.pass(3000);b.answer()
    assert.equal(b.said('unsent'),0)
    await assert.rejects(send(),/小样/)
    b.delivered.sources=[source];b.answer()
    assert.equal(b.said('sent'),1)
    a.pass(5000);a.answer();assert.ok(!storage.has('cb-held:f'))
  }
})

test('ask: edit then resubmit in the same clock tick; an older observer cannot revive or settle it',async()=>{
  const {a,send,storage}=tabs(),b=sendWorld(src,{storage}),c=sendWorld(src,{storage})
  a.queue=[source];a.accept(source,0);b.look();c.look()
  a.queue=[];a.here.add(source);a.look()
  b.accept('clapperboard-note:n2',1)
  assert.match(await send(),/clapperboard-ask:a1/)
  a.here.clear();a.accept(source,0)
  const latest=storage.get('cb-held:f')
  c.delivered.sources=[source];c.answer()
  assert.equal(storage.get('cb-held:f'),latest)
  await assert.rejects(send(),/小样/)
})

test('ask: native conversation uses bound session; legacy rows survive other sessions and expire or settle',async()=>{
  const {a,send,film,storage}=tabs(null)
  const old=[source,{sid:'s',at:a.t}],foreign=[source,{sid:'else',at:a.t}]
  storage.set('cb-held:f',JSON.stringify([old,foreign]))
  film.session={id:'s'};await assert.rejects(send(),/小样/)
  film.session.id='s2';assert.match(await send(),/clapperboard-ask:a1/)
  film.session.id='s';a.here.add(source);a.look();a.working=false
  a.pass(2000);a.answer();a.pass(7999);a.answer();await assert.rejects(send(),/小样/)
  a.pass(1);a.answer();assert.deepEqual(JSON.parse(storage.get('cb-held:f')),[foreign])
  assert.match(await send(),/clapperboard-ask:a1/)
  film.session.id='else';await assert.rejects(send(),/小样/)
  a.pass(86400000);assert.match(await send(),/clapperboard-ask:a1/)
})
