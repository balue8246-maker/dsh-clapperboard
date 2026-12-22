import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const src=readFileSync(new URL('../client/src/43-drag.js',import.meta.url),'utf8')
// Drive the actual hook across renders. Check the returned render model BEFORE running layout effects.
function hand(){
  const state=[],refs=[],layout=[]
  let i,j,timer
  const pull={now:null},cut={board:'a',revision:{},editable:true,setPlaying(){},setSel(){},setGlanced(){},
    from:()=>['a','b','c'].map(key=>({key,in:0,out:48,full:48})),setTrial:x=>cut.trial=x}
  const scope={React:{useMemo:f=>f()},useState:x=>{const k=i++;return [state[k]??x,v=>state[k]=v]},
    useRef:x=>refs[j++]??={current:x},useEffect(){},useLayoutEffect:f=>layout.push(f),
    setTimeout:f=>timer=f,clearTimeout:()=>timer=null,cbRecamLeave(){},holdMs:400,limit:x=>x,cutSecs:String,
    group:(...args)=>args,h:(_,props)=>props,t:x=>x,icon(){}}
  const hook=new Function(...Object.keys(scope),src.slice(src.indexOf('function useCutDrag('))+'\nreturn useCutDrag')(...Object.values(scope))
  const render=(keys='abc')=>{
    i=j=layout.length=0
    const cells=Array.from(keys,(id,k)=>({s:{id,start:k*48,end:(k+1)*48},x:k*100,w:96}))
    return hook({cut,cells,picked:'c',off:{current:0},held:{current:false},GAP:4,view:{current:null},setPull:x=>pull.now=x})
  }
  const press=()=>render().down({target:{closest:()=>({dataset:{i:'2'}})},clientX:220,clientY:1},100)
  return {render,cut,pull,press,lift(){press();timer();assert.equal(render().d.i,2)},
    flush(){layout.forEach(f=>f())},timer:()=>timer}
}
for(const [name,keys,change] of [
  ['last cell gone','ab',{}],['same length but another key','acb',{}],
  ['same key but replaced list','bac',{revision:{}}],['locked','abc',{locked:true,editable:false}]
])test(`cancel lifted cell before rendering: ${name}`,()=>{
  const h=hand();h.lift();Object.assign(h.cut,change)
  const model=h.render(keys)
  assert.equal(model.d,null);assert.equal(model.shift(0),undefined)
  h.flush();assert.equal(h.render().d,null)
})
test('a lock cancels the hold timer',()=>{
  const h=hand();h.press();assert.ok(h.timer());h.cut.locked=true;h.render();h.flush();assert.equal(h.timer(),null)
})
test('a trim preview survives its own layout changes but not a lock',()=>{
  const h=hand()
  h.render().reel()[1].onPointerDown({stopPropagation(){},currentTarget:{setPointerCapture(){}},clientX:296})
  h.render().reel()[1].onPointerMove({clientX:280})
  assert.equal(h.cut.trial[2].out,40);assert.deepEqual(h.pull.now,{key:'c',ppf:2})
  assert.ok(h.render().tag)
  h.cut.locked=true;h.cut.editable=false
  assert.equal(h.render('ab').tag,null);h.flush();assert.equal(h.cut.trial,null);assert.equal(h.pull.now,null)
})
test('after undo in director mode, the first trial is editable until the handle is released',()=>{
  const cut=readFileSync(new URL('../client/src/42-cut.js',import.meta.url),'utf8')
  const trial=cut.slice(cut.indexOf('function trialTo('),cut.indexOf('// One step back.'))
  const editable=cut.match(/editable:([^,]*),from/)[1]
  const canEdit=new Function(`let clips=null,mine=false,locked=false
    const starts=()=>{},setTrial=t=>clips=t,setMine=m=>mine=m
    ${trial}
    trialTo([{key:'s0'}]);return ${editable}`)
  assert.equal(canEdit(),true)
})
