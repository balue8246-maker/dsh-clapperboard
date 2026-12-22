import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const src=readFileSync(new URL('../client/src/42-cut.js',import.meta.url),'utf8')
function undo(prev){
  const noop=()=>{},kept={id:'chip',at:2,sig:'B'},s={clips:'B',stack:[null,prev],kept}
  let next,removed=false
  const env={now:{current:s},locked:false,setPlaying:noop,setTrial:noop,setSel:noop,o:{},setOffer:noop,
    origin:{current:null},setPos:noop,set:x=>next=x,cutSig:x=>x,cutStep:x=>x.stack.length,cutBase:()=>'director',shots:[],label:'v1',
    forget:()=>{removed=true},chipAt:()=>({source:'clapperboard-cut:chip'}),sid:'sid',id:'f',showUpdate:noop}
  new Function(...Object.keys(env),src.slice(src.indexOf('function undo()'),src.indexOf('async function forget('))+';undo()')(...Object.values(env))
  return [next?.clips,next?.kept?.id,removed]
}
test('undo before first join keeps the reference for automatic replacement',()=>{
  assert.deepEqual(undo('A'),['A','chip',false])
})
test('undo removes the joined cut only when the director order is reached',()=>{
  assert.deepEqual(undo(null),[undefined,undefined,true]);assert.deepEqual(undo('director'),[undefined,undefined,true])
})
