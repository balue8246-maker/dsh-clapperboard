import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Use the clock and font-ready path shipped to DSH, without the preview flag.
// An assertion on the first frame alone cannot catch a frozen welcome mark.
const bundle = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
function section(first,last) {
  const i=bundle.indexOf(first), j=bundle.indexOf(last,i+first.length)
  assert.ok(i>=0 && j>i, first)
  return bundle.slice(i,j)
}
test('director welcome automatically visits all six acts, waits for typing and resumes',()=>{
  const seen=[],state={hover:false,quiet:false,rate:1}
  let frame
  const queue=f=>{frame=f;return 1}
  const enter=k=>{seen.push(k);Object.assign(state,{k,t:0,L:{typed:400,out:3000,dur:3500},rate:1})}
  runInNewContext([
    section('const MARK_ROTATION=', '\n'),
    section('let only=null,frozen=null','function enter(n)'),
    section('function step(dt){','function draw(){'),
    section('let last=0,raf=0,live=true',"on(document,'visibilitychange'"),
    section('document.fonts.ready.then(()=>{\n        if(!live)return','return ()=>{')
  ].join('\n'), {S:state,MARK_ACTS:Array(8).fill(true),enter,draw(){},requestAnimationFrame:queue,
    localStorage:{getItem:()=>null},document:{fonts:{ready:{then:f=>f()}}}})
  let now=1
  function run(ms){for(let i=0;i<ms;i+=100){const tick=frame;frame=null;assert.equal(typeof tick,'function','the production clock stopped');tick(now+=100)}}
  run(19100)
  assert.deepEqual(seen,[0,1,2,3,4,7,0])
  state.quiet=true;run(8000);assert.equal(state.k,0)
  state.quiet=false;run(1700);assert.equal(state.k,1)
})
