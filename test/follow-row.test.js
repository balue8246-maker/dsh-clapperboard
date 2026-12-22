import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function part(name,begin,end){
  const text=readFileSync(new URL(`../client/src/${name}.js`,import.meta.url),'utf8')
  const a=text.indexOf(begin),b=text.indexOf(end,a)
  assert.ok(a>=0&&b>a)
  return text.slice(a,b)
}
const load=(env,src)=>Function(...Object.keys(env),src)(...Object.values(env))
const rules=part('19-said','function saidKind(', '// ---- end of the pure rules')
const v={label:'old',fps:30},versions=[v,{label:'new',fps:24}]
const n={id:'n',kind:'text',version:'old',image:'notes/n.jpg',shot:{id:'first'},frame:5,text:{from:'A',to:'B'},thread:[
  {by:'owner',text:'first follow-up',frame:90,image:'notes/n.0.jpg',version:'old'},
  {by:'director',text:'retry'},
  {by:'owner',text:'latest follow-up',frame:24,shot:{id:'next',index:2},image:'notes/n.2.jpg',version:'new'},
  {by:'director',text:'reply'},
]}
const base={t:x=>x,url:(_,query)=>query,h:(tag,props,...children)=>({tag,props,children})}

function row(note){
  const calls=[],buttons=[],labels=[]
  const env={...base,id:'f',sid:'s',v,versions,shots:[],label:v.label,lines:[],busy:false,history:true,here:[note],
    div(){},span(){},tool(){},words:String,cut:s=>labels.push(s),btn:(item,click)=>buttons.push({item,click}),
    turnNoteNo:()=>({}),reset(){},seek:f=>calls.push(f),setFrame:f=>calls.push(f),switchTo:s=>calls.push(s),showNotes(){},again:q=>calls.push(q)}
  load(env,rules+part('70-viewer','const noteAt=n=>','// Skimming the strip'))
  return {buttons,labels,calls}
}
test('opinion row uses latest owner text, image, frame and cut even after a director reply',()=>{
  const {buttons,labels,calls}=row(n)
  assert.equal(labels[0],'latest follow-up')
  assert.deepEqual(buttons[0].item.props.src,{film:'f',note:'n',n:2})
  buttons[0].click();buttons[1].click()
  assert.deepEqual(calls,['new',24,{version:'new',at:{frame:24,shot:'next'},noteId:'n'}])
})
test('a wordless follow-up has its own time and does not borrow the original picture',()=>{
  const {buttons,labels}=row({...n,thread:[{by:'owner',frame:24,version:'new',shot:{id:'next',index:2},text:''}]})
  assert.equal(labels[0],'圈了一处：第 2 个镜头 00:01')
  assert.equal(buttons[0].item,'再说一句')
})
test('sent image comes from that exact serialized round, including zero; not the last or the root',()=>{
  const env={...base,useFilms:()=>[{id:'f'}],sidOf:()=> 's',useState:()=>[false,()=>{}],chipsSent:new Set(),chipAccepted:new Map(),sentUnproven:()=>false,setTimeout(){}}
  const {textRule,SentChip}=load(env,part('30-chat','let blockMemo=','function FixedChat')+';return {textRule,SentChip}')
  function pic(path){
    const node=textRule.match(`意见（镜头 s）：文字${path?'\n带圈图 '+path:''}\nclapperboard-note:n@4`,0)
    return SentChip({node,sessionId:'s'}).children[0].props?.src
  }
  assert.deepEqual(pic('/tmp/notes/n.0.jpg'),{film:'f',note:'n',n:0})
  assert.deepEqual(pic('/tmp/notes/n.2.jpg'),{film:'f',note:'n',n:2})
  assert.deepEqual(pic('/tmp/notes/n.jpg'),{film:'f',note:'n'})
  assert.equal(pic(''),undefined)
})
