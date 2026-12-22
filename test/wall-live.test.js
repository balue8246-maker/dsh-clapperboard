import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=readFileSync(new URL('../client/src/45-wall.js',import.meta.url),'utf8')
const flush=()=>new Promise(resolve=>setImmediate(resolve))
async function fixture(initial={}){
  let i=0,row={id:'w',version:'v',kind:'look',shot:'s',items:[{label:'A'},{label:'B'}],...initial},offer,chip
  const calls=[],errors=[],hooks=[],timers=[]
  const env={useState(init){const k=i++;if(!(k in hooks))hooks[k]=typeof init==='function'?init():init;return [hooks[k],v=>{hooks[k]=typeof v==='function'?v(hooks[k]):v}]},
    useRef:v=>hooks[i++]??={current:v},useEffect(fn){const k=i++;if(!(k in hooks))hooks[k]=fn()},useThings(){},onChipSent(){},document:{hidden:false},chipList:()=>[],noteHidden:()=>false,
    setInterval:fn=>timers.push(fn),lookOf:x=>x,rel:String,request:async()=>[row],swapChip:async(_,k,fn)=>{chip=await fn();return chip},
    post:async(_,data)=>{calls.push(data);const id='n'+calls.length,rev=calls.length+1
      if(data.expected&&data.expected.id!==row.noteId)throw Object.assign(Error('stale'),{code:'stale'})
      row={...row,picked:data.picks,noteId:data.picks.length?id:null,rev};return {note:row.noteId?{id,rev}:null}}}
  const mount=Function(...Object.keys(env),src.slice(0,src.indexOf('const media=(wall'))+'return {choose,chosen}};return useWall')(...Object.values(env))
  const render=()=>{i=0;return mount({id:'f',sid:'s',label:'v',root:{current:{offsetWidth:800}},shot:{id:'s'},open:'look',fail:e=>errors.push(e.code),setOffer:x=>offer=x})}
  render();await flush()
  return {render,calls,errors,chip:()=>chip,undo:async()=>{offer.act();await flush()},choose:async n=>{render().choose(n);await flush()},
    poll:async change=>{row={...row,...change};for(const fn of timers)fn();await flush()}}
}

test('wall follows another tab after a local choice, including clearing the last tick',async()=>{
  const f=await fixture();await f.choose(0);assert.deepEqual(f.render().chosen,[0])
  await f.poll({picked:[1],noteId:'peer',rev:5});assert.deepEqual(f.render().chosen,[1])
  await f.poll({picked:null,noteId:null});assert.deepEqual(f.render().chosen,[])
})
test('new choice, revisioned chip and undo follow server receipts',async()=>{
  const f=await fixture();await f.choose(0);assert.equal(f.calls[0].expected,null);assert.equal(f.chip().r.rev,2)
  await f.choose(1);await f.undo();assert.deepEqual(f.calls.map(c=>c.expected),[null,{id:'n1',rev:2},{id:'n2',rev:3}])
})
test('legacy zero revision and stale undo do not overwrite another tab',async()=>{
  const f=await fixture({noteId:'legacy',picked:[0]});await f.choose(1);assert.deepEqual(f.calls[0].expected,{id:'legacy',rev:0})
  await f.poll({noteId:'peer',picked:[1],rev:4});await f.undo();assert.deepEqual(f.errors,['stale']);assert.deepEqual(f.render().chosen,[1])
})

test('rapid picks chain the actual first receipt, not the old displayed wall',async()=>{
  const f=await fixture(),w=f.render();w.choose(0);w.choose(1);await flush()
  assert.deepEqual(f.calls.map(c=>c.expected),[null,{id:'n1',rev:2}]);assert.deepEqual(f.render().chosen,[0,1])
})

test('undo of last deselection requires an empty wall',async()=>{
  const f=await fixture({noteId:'prior',picked:[0],rev:3});await f.choose(0);await f.undo()
  assert.deepEqual(f.calls.map(c=>c.expected),[{id:'prior',rev:3},null]);assert.deepEqual(f.render().chosen,[0])
})
