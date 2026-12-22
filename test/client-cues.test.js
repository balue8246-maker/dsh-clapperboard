import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'

const source=readFileSync(new URL('../client/src/69-series.js',import.meta.url),'utf8')
const first={heading:'清晨',detail:'晨光照进窗',locked:false}
const other=[{heading:'傍晚',detail:'晚风吹来',cue:'晚风'},{heading:'夜里',detail:'灯光闪烁',cue:''}]

// Mount the actual studio. Stand in for React's hook slots, image decoding and the board API.
async function studio({line=first,result={label:'v04'},fresh=false,seed,folded=false,nth}={}){
  const hooks=[],sent=[],ready=[],lines=[line,{heading:'结尾',detail:'慢慢慢下来',locked:false}]
  let closed=0,i,buttons,inputs,form,notice
  const h=(tag,p,...children)=>{
    if(tag==='input')inputs.push(p)
    if(p?.role==='alert'||p?.role==='status')notice=children[0]
    return p
  }
  const button=(label,onClick,cls,p)=>buttons.push({label,onClick,...p})
  const env={STYLES:[],icon(){},en:{},zh:{},formKept:()=>null,formKeep(){},StartSaid(){},fileDrop:()=>({}),t:String,h,group:(...items)=>items.join(''),btn:button,tool:(_,s,f,p)=>button(s,f,'',p),span(cls,s){if(cls==='cb-clock')clock=s},div(){},url(){},
    useRef:current=>hooks[i++]??={current},useLayoutEffect(){},useEffect:f=>{const k=i++;if(!hooks[k]){hooks[k]=true;f()}},
    useState:init=>{const k=i++;if(!(k in hooks))hooks[k]=typeof init==='function'?init():init;return [hooks[k],v=>{hooks[k]=v}]},
    request:async()=>({name:'杯子',language:'zh',lines}),post:async(path,body)=>{sent.push({path,body});if(result instanceof Error)throw result;return result},
    createImageBitmap:async()=>({width:1,height:1,close(){}}),document:{createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>'data:image/png;base64,AA=='})}}
  let clock=''
  const renderStudio=Function(...Object.keys(env),source+';return SeriesStudio')(...Object.values(env))
  function render(){
    i=0;buttons=[];inputs=[];notice=''
    form=renderStudio({id:'film',nth,...(!fresh&&{version:{label:'v01',series:{pages:lines}},latest:'v02'}),seed,close:()=>closed++,ready:(...args)=>ready.push(args)})
  }
  const btn=s=>buttons.find(b=>b.label===s)
  function click(s){const b=btn(s);assert.ok(b&&!b.disabled,s);const ret=b.onClick();render();return ret}
  function fill(index,value){const p=inputs[index];assert.ok(!p.disabled&&!p.readOnly);p.onChange({target:{value}});render()}
  render();await new Promise(r=>setImmediate(r));render()
  if(!folded&&btn('更多选项'))click('更多选项')
  return {get closed(){return closed},btn,click,fill,render,ready,sent,get notice(){return notice},get clock(){return clock},get inputs(){return inputs},get guard(){return form['data-cb-guard']}}
}

test('a selection only becomes a cue by request; edits must preserve a unique exact match',async()=>{
  const s=await studio()
  s.inputs[2].onSelect({currentTarget:{value:first.detail,selectionStart:1,selectionEnd:3}});s.render()
  assert.equal(s.guard,undefined);s.click('设为节拍词');assert.equal(s.inputs[3].value,'光照')
  assert.equal(s.guard,'dirty');s.fill(2,'光照光照');assert.ok(s.btn('做成新版').disabled)
  s.fill(2,'新文案');assert.ok(s.inputs[3]['aria-invalid']);s.fill(2,first.detail)
  s.fill(6,'慢慢');assert.ok(s.btn('做成新版').disabled);s.fill(6,'')
  await s.click('做成新版')
  assert.deepEqual(s.sent,[{path:'series.make',body:{film:'film',base:'v01',head:'v02',edits:[{id:'b1',cue:'光照'}]}}])
})

test('clearing an existing cue sends an empty string; unlocking takes its own version',async()=>{
  const s=await studio({line:{...first,cue:'晨光'}})
  s.fill(3,'');await s.click('做成新版');assert.deepEqual(s.sent[0].body.edits,[{id:'b1',cue:''}])
  const locked=await studio({line:{...first,locked:true}})
  assert.ok(locked.btn('试三个开场').disabled);locked.click('解锁')
  assert.ok(locked.inputs[3].disabled);assert.ok(locked.btn('试三个开场').disabled)
})

test('reuse the current version, guard alternate drafts, submit once and acknowledge partial delivery',async()=>{
  const s=await studio({result:{ok:true,label:'v03',openingsMade:2,partial:true}})
  s.click('试三个开场');assert.ok(s.btn('做三版').disabled)
  s.fill(4,first.heading);s.fill(5,first.detail+' ');assert.match(s.notice,/重复/)
  s.click('试三个开场');assert.equal(s.guard,'dirty');s.click('关闭');s.click('继续改');s.click('试三个开场')
  assert.equal(s.inputs[4].value,first.heading)
  other.forEach((l,i)=>Object.values(l).forEach((value,j)=>s.fill(4+3*i+j,value)))
  s.fill(9,'灯光 ');assert.ok(s.btn('做三版').disabled);s.fill(9,'')
  const submit=s.btn('做三版').onClick
  await Promise.all([submit(),submit()]);s.render()
  assert.equal(s.sent.length,1);assert.deepEqual(s.sent[0].body,{film:'film',base:'v01',head:'v02',edits:[],openings:other})
  assert.match(s.notice,/已保留前 2 版/);assert.equal(s.btn('做三版'),undefined);assert.equal(s.ready.length,0)
  assert.equal(s.inputs[8].value,other[1].detail);assert.ok(s.inputs[8].readOnly)
  s.click('查看成片');assert.deepEqual(s.ready,[['v03','b1']]);assert.equal(s.sent.length,1)
})

test('first export sends the cue inside copy.lines and opens the last successful cut',async()=>{
  const s=await studio({fresh:true,result:{label:'v03',openingsMade:3}})
  await s.inputs[0].onChange({target:{files:[{size:10,type:'image/png'}]}});s.render()
  ;['杯子',first.heading,first.detail,'晨光','结尾','慢下来'].forEach((v,i)=>s.fill(i+1,v))
  s.click('试三个开场')
  other.forEach((l,i)=>Object.values(l).forEach((value,j)=>s.fill(5+3*i+j,value)))
  await s.click('做三版');assert.deepEqual(s.sent[0].body.openings,other)
  assert.equal(s.sent[0].body.copy.lines[0].cue,'晨光');assert.deepEqual(s.ready,[['v03','b1']])
})

test('a failed first cut leaves all drafts editable without triggering another request',async()=>{
  const s=await studio({result:Object.assign(new Error(),{code:'stale'})})
  s.fill(3,'晨光');s.click('试三个开场')
  other.forEach((l,i)=>Object.values(l).forEach((v,j)=>s.fill(4+3*i+j,v)))
  await s.click('做三版');s.render()
  assert.equal(s.sent.length,1);assert.equal(s.guard,'dirty');assert.match(s.notice,/已有新版/)
  assert.equal(s.inputs[3].value,'晨光');assert.equal(s.inputs[6].value,'晚风');s.fill(8,'新的夜色')
  assert.equal(s.sent.length,1);assert.equal(s.ready.length,0)
})

test('a new short starts plain: accent words and the three openings wait behind 更多选项, and stay open once a cue is there',async()=>{
  const s=await studio({fresh:true,folded:true})
  assert.equal(s.inputs.length,6);assert.equal(s.btn('试三个开场'),undefined)
  s.click('更多选项');assert.equal(s.inputs.length,8);assert.ok(s.btn('试三个开场'));assert.equal(s.btn('更多选项'),undefined)
  assert.ok((await studio({line:{...first,cue:'晨光'},folded:true})).btn('试三个开场'))
})

test('the picture he came in with is not an edit: leaving asks nothing until he changes something',async()=>{
  const photo={size:10,type:'image/png'}
  const s=await studio({fresh:true,folded:true,seed:{photo,text:'青瓷杯'}})
  assert.equal(s.inputs[1].value,'青瓷杯');assert.equal(s.guard,undefined)
  s.click('关闭');assert.equal(s.closed,1)
  s.fill(2,'清晨');assert.equal(s.guard,'dirty');s.click('关闭');assert.equal(s.closed,1);assert.ok(s.btn('放弃修改'))
  const long=await studio({fresh:true,folded:true,seed:{photo,text:'拍一只猫，暖色'}})
  assert.equal(long.inputs[1].value,'')
})

test('the short: the cut being changed is named by its place, not its label; learning from a clip hands the name on',async()=>{
  assert.equal((await studio({nth:'第 2 版'})).clock,'第 2 版')
  assert.equal((await studio()).clock,'v01')
  assert.equal((await studio({fresh:true})).clock,'')
  const page=readFileSync(new URL('../client/src/68-reference.js',import.meta.url),'utf8')
  assert.equal(page.match(/h\((?:Series|Voice)Studio,\{id,version,nth,/g)?.length,2)
})

test('no page shows a cut by its label (v02): the viewer hands every desk the name he sees, and the downloads carry it',()=>{
  const dir=new URL('../client/src/',import.meta.url),read=f=>readFileSync(new URL(f,dir),'utf8')
  for(const f of readdirSync(dir).filter(f=>f.endsWith('.js')))assert.doesNotMatch(read(f),/(?:span|cut|words)\((?:'[^']*',)?(?:v|version|latest|item|result)\.label\)/,f)
  const viewer=read('70-viewer.js')
  for(const desk of ['VoiceStudio','ReferenceDesk','SeriesStudio','SeriesPages'])assert.match(viewer,new RegExp('h\\('+desk+',\\{[^}]*nth:nth\\(v\\)'),desk)
  assert.equal(viewer.match(/download:1,name:nth/g)?.length,2)
})
