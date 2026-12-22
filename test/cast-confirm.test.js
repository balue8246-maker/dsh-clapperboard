import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const cards=readFileSync(new URL('../client/src/25-cards.js',import.meta.url),'utf8')
const chat=readFileSync(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
const switchers=chat.slice(chat.indexOf('async function withdraw('),chat.indexOf('// A chip went in:'))
function panel({sid='s',locked=null,look=1,insertFails=false,stale=false,away=false}={}){
  const card={id:'c',round:1,options:[{},{}],locked,name:'A'},note={id:'b',rev:3,comment:'B',state:'draft'}
  const state=[[card],'c',{},null,false,null,look],r=[],posts=[],chips=[],effects=[]
  let i,j,buttons
  const env={useState:init=>{const k=i++;if(state[k]===undefined)state[k]=init;return [state[k],x=>{state[k]=typeof x==='function'?x(state[k]):x}]},
    useRef:init=>r[j++]??={current:init},useEffect:f=>effects.push(f),useLayoutEffect(){},document:{addEventListener(){},removeEventListener(){}},React:{useReducer:()=>[0,()=>{}]},useAsking:()=>({}),useOtherTip(){},useFilmPoll(){},useThings(){},
    watchBubble(){},setAsking(){},setAskNext(){},askTurn:()=>null,askingNow:{},setCastDue(){},castDoors:new Map(),onceSeen:()=>true,onceMark(){},sayPanel:()=>null,pollSame:()=>false,firstTime(){},Fragment(){},SaidQueued(){},SaidLive(){},useThingLive:()=>'unsent',LampIcon(){},Notice(){},Undo(){},tip(){},tipOf(){},tool(){},noteHidden:()=>false,
    btn:(s,f,css,props)=>buttons.set(s,{f,props}),icon:()=>'',span(){},h(){},group(){},div(){},words:String,url:String,t:String,rel:String,refreshList(){},
    takeChip(){return locked?{r:{id:locked.noteId,rev:locked.rev}}:null},backChip:(_,chip)=>{if(chip)chips.push(chip.r)},chipStuck:()=>Error('stuck'),putChip:(_,key,ref)=>{if(insertFails)throw Error('stuck');chips.push(ref)},
    request:async path=>path==='cards'?[card]:{notes:[note],versions:[],composing:{away}},thingState:(_,n,c)=>c?.away?'unsent':'out',
    post:async(path,body)=>{posts.push({path,...body});if(path==='composer.check')return {ok:true};if(body.n===null){if(stale)throw Object.assign(Error('changed'),{code:'stale'});return {card}}
      return {note,card:{...card,locked:{n:body.n,noteId:note.id,round:1,rev:note.rev}}}}}
  const view=Function(...Object.keys(env),switchers+cards.slice(0,cards.indexOf('STYLES.push'))+';return CastEntry')(...Object.values(env))
  const draw=()=>{i=j=0;buttons=new Map();view({id:'f',poll:0,sid,still:true});return buttons}
  return {draw,posts,chips,state,async load(){draw();for(const fn of effects.splice(0))fn();await new Promise(resolve=>setImmediate(resolve));state[6]=look;return draw()}}
}

test('an unbound card cannot lock or show queued success',async()=>{
  const p=panel({sid:null}),b=p.draw().get('就用这张');if(b&&!b.props?.disabled)await b.f()
  assert.equal(p.posts.length,0);assert.ok(!p.state[7])
})
test('failed chip insertion reverts exactly the newly locked revision',async()=>{
  const p=panel({insertFails:true});await p.draw().get('就用这张').f()
  assert.deepEqual(p.posts.map(x=>[x.n,x.expected]),[[1,null],[null,{id:'b',rev:3}]])
  assert.ok(!p.state[7]);assert.ok(p.state[5])
})
test('changed lock during compensation does not restore an obsolete chip',async()=>{
  const p=panel({locked:{noteId:'a',rev:2,n:0,round:1},insertFails:true,stale:true});await p.draw().get('换成这张').f()
  assert.deepEqual(p.posts[0].expected,{id:'a',rev:2});assert.deepEqual(p.chips,[]);assert.equal(p.state[5]?.code,'stale')
})
test('before first version a stranded lock rejoins from the large image without picking it again',async()=>{
  const locked={noteId:'b',rev:3,n:1,round:1},p=panel({locked}),buttons=await p.load()
  assert.ok(buttons.has('加入要发的话'));await buttons.get('加入要发的话').f()
  assert.deepEqual(p.posts.map(x=>x.path),['composer.check']);assert.equal(p.chips[0].rev,3)
  assert.ok(!(await panel({locked,away:true}).load()).has('加入要发的话'))
})
