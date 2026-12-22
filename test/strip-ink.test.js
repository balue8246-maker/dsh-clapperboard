import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const src = name => readFileSync(new URL(`../client/src/${name}.js`,import.meta.url),'utf8')
const viewer = src('70-viewer'), cut = src('42-cut')
// Two distinct undo functions. The pill retains the cut callback from before drawing began.
function undoCut(lines,text,back=12){
  const state={lines,text,at:50,cut:true}
  const noop=()=>{}
  const scope={stop:noop,limit:n=>n,v:{frames:100},skimTo:{},setGlanced:noop,
    setFrame:n=>state.at=n,draw:l=>state.lines=l,write:t=>state.text=t,
    now:{current:{stack:[null]}},locked:false,setPlaying:noop,setTrial:noop,setSel:noop,o:{},setOffer:noop,
    origin:{current:back},setPos:noop,set:x=>state.cut=!!x,writing:{current:false}}
  const run=new Function(...Object.keys(scope),`
    ${viewer.slice(viewer.indexOf('function undo()'),viewer.indexOf('function reset()'))}
    return ((seek)=>{
      ${cut.slice(cut.indexOf('function undo()'),cut.indexOf('async function forget('))}
      return undo
    })(${viewer.match(/const ct=useCut\(\{.*?fail,seek(?::(\w+))?,/)[1]||'seek'})`)(...Object.values(scope))
  scope.writing.current=!!(lines.length||text)
  run()
  return state
}
test('last cut undo keeps a circle and its unsent words on frame 50, even via an older callback',()=>{
  for(const back of [12,50])for(const text of ['未写完','']){
    const lines=[[[10,10],[20,20]]]
    assert.deepEqual(undoCut(lines,text,back),{at:50,lines,text,cut:false})
  }
})
test('without ink last cut undo still goes back to frame 12',()=>{
  assert.deepEqual(undoCut([],''),{at:12,lines:[],text:'',cut:false})
})
