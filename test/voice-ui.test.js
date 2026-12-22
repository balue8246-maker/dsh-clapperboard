import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {planOf} from '../skill/scripts/cuecut/plan.mjs'

const src=readFileSync(new URL('../client/src/69-voice.js',import.meta.url),'utf8')
const hash=n=>String(n).repeat(64)
const shots=[{id:'b1',heading:'微风',detail:'窗边没有风',cue:'风',hit:true,layout:'top'},
  {id:'b2',heading:'夜晚',detail:'星星亮了',cue:'亮',hit:false,layout:'bottom'}]
const report={shots:shots.map(({id},i)=>({id,window:{start:i+.12,end:i+.24,text:shots[i].cue},asrHit:true,renderHit:i===0}))}
const project={rev:'saved',mode:'director',language:'zh',music:hash(3),report,shots:shots.map((s,i)=>({...s,
  voice:hash(i+1),backdrop:hash(i+5),insert:i?hash(8):null,voiceKind:i?'video':'audio'}))}

// Render the actual desk with hook slots and a recording transport (no browser or ASR dependency).
async function mount({fresh=false,version,failures=[],nth}={}){
  const hooks=[],sent=[],ready=[]
  let cursor,controls,tree,output,closed=0
  const h=(tag,p,...children)=>{
    if(['input','textarea','select','button'].includes(tag))controls.push({tag,label:children[0],...p})
    return {tag,...p,children}
  }
  const env={STYLES:[],en:{},zh:{},formKept:()=>null,formKeep(){},fileDrop:()=>({}),t:String,h,div:(cls,...c)=>h('div',{className:cls},...c),group:(...c)=>c,span:(cls,...c)=>h('span',{className:cls},...c),cut:String,
    btn:(label,onClick,cls,p)=>h('button',{className:cls,onClick,...p},label),tool:(_,s,onClick,p)=>h('button',{onClick,...p},s),
    window:{addEventListener(){},removeEventListener(){}},useLayoutEffect(){},useRef:current=>hooks[cursor++]??={current},
    useState:initial=>{const i=cursor++;if(!(i in hooks))hooks[i]=initial;return [hooks[i],v=>{hooks[i]=v}]},
    useEffect:(fn,deps)=>{const i=cursor++,key=JSON.stringify(deps);if(hooks[i]!==key){hooks[i]=key;fn()}},
    FileReader:class{readAsDataURL(file){this.result='data:'+file.type+';base64,AA==';this.onload()}},
    request:async(path,data)=>{sent.push({path,data});return project},post:async(path,data)=>{
      sent.push({path,data})
      if(path==='voice.draft')return {shots:shots.map(s=>({...s,suggestion:'camera',source:{frame:0}})),heard:false}
      if(path==='voice.asset')return {asset:hash(sent.length),kind:data.data.slice(5).split('/')[0]}
      assert.equal(path,'voice.make');planOf(data)
      if(failures.length)throw {code:failures.shift()}
      return {ok:true,label:'v03',report}
    }}
  const studio=Function(...Object.keys(env),src+';return VoiceStudio')(...Object.values(env))
  function render(){
    controls=[];cursor=0
    tree=studio({id:'f',nth,version:version||(fresh?null:{label:'v01',voice:true}),latest:fresh?undefined:'v02',close:()=>closed++,ready:x=>ready.push(x),
      reference:fresh?{rev:'new',mode:'local',plan:{beats:[]},frames:[{image:'poster'}]}:null})
    output=JSON.stringify(tree)
  }
  function button(label){return controls.find(x=>x.tag==='button'&&x.label===label)}
  function click(label){const b=button(label);assert.ok(b&&!b.disabled,label);const p=b.onClick();render();return p}
  function file(label,name,type,size=100){const input=controls.find(c=>c.type==='file'&&c['aria-label']===label);assert.ok(input&&!input.disabled,label);input.onChange({target:{files:[{name,type,size}]}});render()}
  function fill(tag,i,value){controls.filter(c=>c.tag===tag&&c.type!=='file')[i].onChange({target:{value}});render()}
  render();await new Promise(r=>setImmediate(r));render()
  return {render,button,click,file,fill,sent,ready,get guard(){return tree['data-cb-guard']},get output(){return output},get closed(){return closed}}
}

test('reference: one upload per media file, linked video, known keys only, explicit result navigation',async()=>{
  const s=await mount({fresh:true})
  assert.match(s.output,/参考只用了画面/);assert.match(s.output,/poster/)
  s.file('第 1 个镜头 · 口播','local.mov','video/quicktime',24*1024*1024)
  s.file('第 2 个镜头 · 口播','speech.m4a','audio/mp4')
  assert.ok(s.button('做第一版').disabled)
  s.file('第 2 个镜头 · 主画面','frame.png','image/png')
  s.file('第 2 个镜头 · 特写','clip.mp4','video/mp4')
  s.file('配乐','private.wav','audio/wav')
  assert.deepEqual(s.sent,[{path:'voice.draft',data:{film:'f',rev:'new',mode:'local'}}])
  s.fill('select',0,'en');s.fill('select',1,'bottom')
  const make=s.button('做第一版').onClick
  const p=make();s.render();assert.equal(s.guard,'busy');await Promise.all([p,make()]);s.render()
  assert.equal(s.sent.length,7);assert.ok(!JSON.stringify(s.sent).includes('private.wav'))
  for(const {path,data} of s.sent.slice(1,-1)){assert.equal(path,'voice.asset');assert.deepEqual(Object.keys(data),['film','data'])}
  assert.deepEqual(s.sent.at(-1).data,{film:'f',head:null,base:null,rev:'new',mode:'local',fresh:true,music:hash(2),language:'en',shots:[
    {...shots[0],layout:'bottom',voice:hash(3),backdrop:hash(3),insert:null},{...shots[1],voice:hash(4),backdrop:hash(5),insert:hash(6)}]})
  assert.match(s.output,/第 0.1 秒/);assert.doesNotMatch(s.output,/复用|渲染/)
  assert.equal(s.guard,undefined);assert.deepEqual(s.ready,[]);s.click('查看成片');assert.deepEqual(s.ready,['v03'])
})

test('reopened cut uses saved rev and only uploads the changed shot; failed make is retryable in place',async()=>{
  const s=await mount({failures:['voice_unmatched:b2']})
  assert.deepEqual(s.sent,[{path:'voice',data:{film:'f',version:'v01'}}]);assert.ok(s.button('做成新版').disabled)
  s.file('第 2 个镜头 · 主画面','new.jpg','image/jpeg',24*1024*1024+1);assert.match(s.output,/24 MiB/);assert.equal(s.guard,undefined)
  s.file('第 2 个镜头 · 主画面','new.jpg','image/jpeg');assert.equal(s.guard,'dirty')
  s.click('关闭');s.click('继续改');assert.equal(s.closed,0)
  await s.click('做成新版');s.render();assert.equal(s.guard,'dirty');assert.match(s.output,/第 2 个镜头：没听到节拍词/)
  await s.click('重试');s.render();assert.deepEqual(s.sent.map(x=>x.path),['voice','voice.asset','voice.make','voice.make'])
  assert.deepEqual(s.sent[2],s.sent[3]);assert.deepEqual(s.sent[2].data,{film:'f',base:'v01',head:'v02',rev:project.rev,mode:project.mode,music:project.music,language:'zh',
    shots:project.shots.map(({voiceKind,...s},i)=>i?{...s,backdrop:hash(2)}:s)})
})

test('single-line codepoint limits, unique cues, rejecting non-voice versions and leaving safely',async()=>{
  const blocked=await mount({version:{label:'v01'}});assert.deepEqual(blocked.sent,[])
  const s=await mount();s.fill('input',0,'🌟'.repeat(20));assert.equal(s.button('做成新版').disabled,false)
  s.fill('input',0,'🌟'.repeat(21));assert.ok(s.button('做成新版').disabled);s.fill('input',0,'序幕')
  for(const text of ['没有','风很大风','风\n起','风'.padEnd(55,'a')]){s.fill('textarea',0,text);assert.ok(s.button('做成新版').disabled)}
  s.fill('textarea',0,'慢慢慢');s.fill('input',1,'慢慢');assert.ok(s.button('做成新版').disabled)
  s.click('关闭');s.click('放弃修改');assert.equal(s.closed,1);assert.equal(s.sent.length,1)
})

test('the cut is named as everywhere else, by its place; its label only stands in when the viewer gave no name',async()=>{
  const named=await mount({nth:'第 2 版'}),bare=await mount()
  assert.match(named.output,/第 2 版/);assert.doesNotMatch(named.output,/"v01"/)
  assert.match(bare.output,/"v01"/)
})
