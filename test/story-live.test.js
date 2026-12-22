import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source=readFileSync(new URL('../client/src/35-story.js',import.meta.url),'utf8')
const row=changes=>({rev:2,cards:['a','b','c'].map(key=>({key,line:key})),changes})
const change=(id,order,state='draft')=>({id,rev:2,state,order,gaps:[]})

// Keep the real board mounted between GETs. Only React's hook storage, composer and HTTP are fake.
function board(initial){
  let story=initial,chip=null,live='',saved=null,i,effects,n=0,buttons,keys,rendered,cards
  const hooks=[],listeners={},refs={}
  const useRef=current=>hooks[i++]??={current}
  function useState(init){
    const k=i++
    if(!(k in hooks))hooks[k]=typeof init==='function'?init():init
    return [hooks[k],value=>{hooks[k]=typeof value==='function'?value(hooks[k]):value}]
  }
  function useEffect(fn,deps){
    const k=i++,old=hooks[k];hooks[k]=deps
    if(!deps||!old||deps.some((v,j)=>old[j]!==v))effects.push(fn)
  }
  const env={useRef,useState,useEffect,useLayoutEffect:useEffect,useThings(){},useThingLive:()=>chip?'unsent':live,
    h:(type,p)=>{if(p?.['data-k']){keys.push(p['data-k']);cards.push(p)}
      if(p?.ref)refs[p.className]=p.ref
      if(type==='Undo'||type==='SaidLive')rendered[type]=p},
    addEventListener:(type,fn)=>{listeners[type]=fn},removeEventListener:type=>{delete listeners[type]},requestAnimationFrame(){},
    tool:(_,label,fn)=>buttons.push({label,fn}),btn:(_,fn,cls)=>buttons.push({label:cls,fn}),span(){},div(){},group(){},icon(){},
    t:String,words:s=>s||'',one:String,Undo:'Undo',SaidLive:'SaidLive',refreshList(){},
    chipAt:()=>chip,takeChip:()=>{chip=null},post:async()=>({id:'local'+(++n)}),
    swapChip:async(_,key,fn)=>{chip=await fn();return chip}}
  const app=Function(...Object.keys(env),source.slice(0,source.indexOf('STYLES.push'))+';return {StoryBoard,useStoryRow}')(...Object.values(env))
  function render(next=story){
    story=next
    for(let pass=0;pass<2;pass++){
      i=0;effects=[];buttons=[];keys=[];rendered={};cards=[]
      app.useStoryRow('s','f',story)
      app.StoryBoard({sid:'s',id:'f',story,saved:ch=>{saved=ch}})
      effects.forEach(fn=>fn())
    }
    return {...rendered,keys,chip,saved}
  }
  render()
  async function drag(){
    const el={getBoundingClientRect:()=>({top:0,left:0,height:100,width:100,bottom:100}),scrollTop:0,
      querySelectorAll:()=>keys.map((_,i)=>({offsetLeft:i*100,offsetTop:0,offsetHeight:100,offsetWidth:100}))}
    for(const ref of Object.values(refs))ref.current=el
    cards[0].onPointerDown({button:0,target:{closest:()=>null},currentTarget:el,clientX:50,clientY:50})
    listeners.pointermove({clientX:250,clientY:50});listeners.pointerup()
    for(const ref of Object.values(refs))ref.current=null
    await new Promise(setImmediate);return render()
  }
  return {render,drag,click:async label=>{await buttons.find(b=>b.label===label).fn();return render()},
    remove:state=>{chip=null;live=state;return render()}}
}

test('story: delivery between polls resets the mounted draft even if sent was never seen',()=>{
  const b=board(row(change('draft',['c','a'])))
  assert.deepEqual(b.render(row(null)).keys,['a','b','c'])
})

test('story: same-revision replacement retires stale chip and undo, but own receipt does not',async()=>{
  const b=board(row(null)),own=await b.click('删除')
  assert.ok(b.render(row(own.saved)).Undo)
  const replaced=b.render(row(change('elsewhere',['c','a'])))
  assert.deepEqual(replaced.keys,['c','a']);assert.equal(replaced.chip,null);assert.equal(replaced.Undo,undefined)
})

test('story: edit followed by empty receipt on same revision does not leave a local order',async()=>{
  const b=board(row(null));await b.click('删除')
  const delivered=b.render(row(null))
  assert.deepEqual(delivered.keys,['a','b','c']);assert.equal(delivered.chip,null);assert.equal(delivered.Undo,undefined)
})

test('story: every joined edit announces the live state, including queued and removed',async()=>{
  const b=board(row(null)),first=await b.click('删除')
  assert.equal(first.SaidLive?.at,'unsent')
  const again=await b.click('加一拍')
  assert.equal(again.SaidLive?.at,'unsent');assert.notEqual(again.SaidLive.key,first.SaidLive.key)
  assert.equal(b.remove('queued').SaidLive?.at,'queued')
  assert.equal(b.remove('').SaidLive,undefined)
})

test('story: a drag announces the new arrangement and receipt locks editing before the next poll',async()=>{
  const b=board(row(null)),moved=await b.drag()
  assert.deepEqual(moved.keys,['b','c','a']);assert.equal(moved.SaidLive?.at,'unsent')
  const sent=b.remove('sent')
  assert.equal(sent.SaidLive,undefined);assert.equal(sent.Undo,undefined)
})
