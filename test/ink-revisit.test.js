import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')
const viewer=src('70-viewer')
function run(env,code){return Function(...Object.keys(env),code)(...Object.values(env))}
const mark={kind:'mark',id:'dot',state:'draft',version:'v1',frame:22}
const lines=[[[1,2],[2,3]]]

test('回看 only seeks and opens the pen; no chip until actual ink is saved',()=>{
  const calls=[]
  const useMarks=run({useState:x=>[x,()=>{}],h:(name,props)=>props,t:String,chipIn:()=>false,chipSentOff:()=>false,
    noteRef:()=>({}),noteName:()=>'',insertChip:()=>calls.push('chip')},src('47-mark').split('STYLES.push')[0]+';return useMarks')
  const {pins}=useMarks({id:'f',v:{fps:24},label:'v1',sid:'s',data:{notes:[mark]},shots:[],fail:assert.fail,
    seek:f=>calls.push(f),annotate:()=>calls.push('pen'),revisit:n=>calls.push(n.frame,'pen')})
  pins(Number)[0].onClick()
  assert.deepEqual(calls,[22,'pen'])
})

test('tapping the version menu does not clear uncaptioned ink',()=>{
  const start=viewer.indexOf('const putAway=e=>{')
  assert.ok(start>=0)
  let quit=false
  run({lines,menu:false,history:false,drawing:true,text:'',quit:()=>{quit=true},pk:{away(){}}},
    viewer.slice(start,viewer.indexOf("return h('section',{ref:root",start))+';putAway({target:{closest:s=>s.includes(\'button\')}})')
  assert.equal(quit,false)
})

test('a tap on the picture is not an instruction to erase the half circle',()=>{
  let dropped=false
  run({lines,text:'',drop:()=>{dropped=true},pad:{current:null}},viewer.slice(viewer.indexOf('function stroke('),viewer.indexOf('function leave(comment)'))+';stroke(null)')
  assert.equal(dropped,false)
})

test('a cold start restores only this film/version, and cancel clears it',()=>{
  const db=new Map(),localStorage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)}
  const page=()=>run({localStorage},viewer.split('function Viewer(')[0]+';return inkKept')
  const first=page(),draft={frame:22,lines,text:'',aim:{fromMark:'dot',version:'v1',frame:22}}
  first.set('a|v1',draft)
  const cold=page()
  assert.deepEqual(cold.get('a|v1'),draft)
  assert.equal(cold.get('a|v2'),undefined);assert.equal(cold.get('b|v1'),undefined)
  cold.delete('a|v1');assert.equal(page().get('a|v1'),undefined)
})

for(const failed of [false,true])test('revisited mark is consumed only after saving a circle: failure='+failed,async()=>{
  const actions=[],noop=()=>{},aim={fromMark:mark.id,version:'v1',frame:22}
  const env={id:'f',sid:'s',notes:[mark],label:'v1',aim,lines,frame:22,task:null,shot:null,size:[],v:{fps:24},video:{current:{}},
    root:{current:{focus:noop}},atPicture:()=>true,capture:()=>({version:'v1',frame:22}),setAim:noop,keep:noop,undo:noop,draw:noop,write:noop,
    refresh:noop,refreshList:noop,setOffer:noop,noteRef:()=>({id:'circle'}),fail:e=>actions.push(e.message),
    post:async(path,body)=>{actions.push([path,body.kind||body.note,body.frame]);if(failed)throw Error('offline');return {note:{id:'circle'}}},
    inkOwe:(cut,x)=>assert.deepEqual([cut,x.frame,x.lines,x.text],['f|v1',22,lines,'这里']),
    insertChip:(_,ref)=>actions.push(['chip',ref.id,ref.fromMark]),tellAdded:n=>actions.push(['told',n.id])}
  run(env,viewer.slice(viewer.indexOf('function leave(comment)'),viewer.indexOf('function annotate()'))+";leave('这里')")
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(actions,[['note','frame',22],...(failed?['offline']:[['note.update','dot',undefined],['chip','circle','dot'],['told','circle']])])
})
