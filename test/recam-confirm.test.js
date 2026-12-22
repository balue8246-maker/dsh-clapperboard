import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

// Render the actual component without GL; dispatch its own pointer handlers and drain all timers.
function preview(){
  const src=readFileSync(new URL('../client/src/52-recam.js',import.meta.url),'utf8')
  const timers=new Set(),refs=[],posts=[],chips=[]
  const state=[{shot:'a',frame:1,n:1,phase:'turn'}]
  let index,ref,buttons,queued
  const env={paths:{},useState:init=>{
    const i=index++;if(state[i]===undefined)state[i]=init
    return [state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v}]
  },useRef:init=>refs[ref++]??={current:init},useEffect(){},useLayoutEffect(){},useThings(){},
  h(type,props){if(type===env.SaidQueued)queued=true;return props},SaidQueued(){},group:(...x)=>x.join(''),btn:(s,click)=>buttons.set(s,click),div(){},icon:()=>'',t:x=>x,url(){},time(){},rel(){},
  setTimeout:fn=>{timers.add(fn);return fn},clearTimeout:fn=>timers.delete(fn),requestAnimationFrame:()=>1,
  chipFree:()=>true,chipAt(){},chipIn:()=>chips.length>0,putChip:(_,key)=>chips.push(key),post:async path=>{posts.push(path);return {note:{id:'n'},recam:{id:'r'}}}}
  const Recam=Function(...Object.keys(env),src.slice(0,src.indexOf('STYLES.push'))+';return Recam')(...Object.values(env))
  const draw=()=>{
    index=ref=0;buttons=new Map();queued=false
    const props=Recam({film:'f',v:{label:'v1',fps:24},shot:{id:'a'},pk:{id:'a'},sid:'s',setOffer(){},refresh(){},fail:e=>{throw e}})
    return {props,buttons,queued}
  }
  const {props}=draw()
  Object.assign(refs[0].current,{mesh:{},cam:{right:0,up:0,back:1}})
  props.onPointerDown({target:{closest(){}},currentTarget:{setPointerCapture(){},clientWidth:520},clientX:100,clientY:100})
  props.onPointerMove({clientX:150,clientY:100})
  props.onPointerUp()
  return {draw,posts,chips,async drain(){for(const fn of timers)await fn()}}
}

test('camera preview never queues a turn just because the drag stopped',async()=>{
  const p=preview();await p.drain();assert.deepEqual(p.posts,[]);assert.deepEqual(p.chips,[])
})
test('camera preview queues one turn on explicit confirmation and shows queued feedback',async()=>{
  const p=preview(),click=p.draw().buttons.get('用这个角度')
  assert.equal(typeof click,'function');await click();await p.drain()
  assert.deepEqual(p.posts,['recam']);assert.deepEqual(p.chips,['recam:f:v1:a']);assert.ok(p.draw().queued)
  p.chips.pop();assert.equal(p.draw().queued,false)
})
