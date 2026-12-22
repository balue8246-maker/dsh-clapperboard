import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')

test('story undo to a private order does not rejoin its chip',async()=>{
  let joined=false
  const s=src('35-story'),env={sid:'s',id:'f',skey:'key',story:{rev:1},base:[],storySame:()=>false,setOffer(){},setItems(){},run:fn=>fn(),post:async()=>({id:'new'}),storyBody(){},storyRef(){},refreshList(){},t:x=>x,saved(){},fail(){},swapChip:async(s,k,fn)=>{joined=!!(await fn())}}
  const take=Function(...Object.keys(env),s.slice(s.indexOf('async function arrange('),s.indexOf('async function run('))+s.slice(s.indexOf('const takeBack=o'),s.indexOf('const clear=()=>'))+';return takeBack')(...Object.values(env))
  take({items:[{key:'c'}],had:false});await new Promise(setImmediate);assert.equal(joined,false)
  take({items:[{key:'c'}],had:true});await new Promise(setImmediate);assert.equal(joined,true)
})

test('story confirmed then cleared on same revision stops showing local order',()=>{
  let row={cards:[{}],rev:1},last={current:null},props
  const s=src('35-story'),env={useLoad:()=>({data:row,reload(){}}),useState:()=>[true],useRef:arg=>arg===null?last:{},useFilmPoll(){},useEffect(){},useStoryRow(){},group(){},btn(){},span(){},t:x=>x,storyIcon(){},StoryBoard(){},StoryEsc(){},h:(_,p)=>props=p}
  const render=Function(...Object.keys(env),s.slice(s.indexOf('function StoryEntry('),s.indexOf('\n    }',s.indexOf('function StoryEntry('))+6)+';return StoryEntry')(...Object.values(env))
  render({});props.saved({id:'a'});row={...row,changes:{id:'a',state:'sent'}};render({});row={...row,changes:null};render({});assert.equal(props.story.changes,null)
})

for(const kind of ['text','camera'])test(`rejoin ${kind}: use latest owner round`,async()=>{
  const v={label:'v1',fps:24},shots=[{id:'a'}];let got
  const env={id:'film',sid:'sid',v,shots,versions:[v],size:[64,36],t:x=>x,near(){},rel(){},time(){},showNotes(){},fail:e=>{throw e},putChip:(_,key,r)=>got=r,insertChip:(_,r)=>got=r,retextRef:()=>({words:'旧改字'}),recamRef:()=>({words:'旧机位'})}
  const chat=src('30-chat'),view=src('70-viewer')
  const receipts=[];env.tellAdded=n=>receipts.push(n.id)
  const add=Function(...Object.keys(env),chat.slice(chat.indexOf('function noteRef('),chat.indexOf('function Composer('))+view.slice(view.indexOf('async function addAgain('),view.indexOf('async function discard('))+';return addAgain')(...Object.values(env))
  await add({kind,id:'n',state:'draft',shot:shots[0],text:{id:'t1'},recam:{},thread:[{by:'director'},{by:'owner',text:'新意见',imagePath:'new.jpg'}]})
  assert.equal(got.words,'新意见');assert.equal(got.img,'new.jpg')
  assert.deepEqual(receipts,['n'])
})

test('edit after adding A updates composer to B without another click',async()=>{
  const effects=[],writes=[],states=[],refs=[]
  let si=0,ri=0,chip=null
  const hooks={tip:()=>({}),useRef:v=>refs[ri++]??={current:v},useState:v=>{const i=si++;if(!(i in states))states[i]=typeof v==='function'?v():v;return [states[i],x=>states[i]=typeof x==='function'?x(states[i]):x]},useEffect:f=>effects.push(f),useFilmPoll(){},useLoad:()=>({reload(){}}),onChipSent(){},limit:(x,a,b)=>Math.min(b,Math.max(a,x)),t:x=>x,group(){},div(){},btn(){},tool(){},span(){},icon(){},h(){},CutPlayer(){},rel(){},sessionStorage:{getItem(){},setItem(){},removeItem(){}},chipAt:()=>chip,chipSent:()=>false,chipSentOff:()=>false,putChip:(_,key,r)=>{chip={source:'clapperboard-cut:'+r.id,r}},post:async(_,x)=>({id:String(writes.push(x.clips))}),swapChip:async(sid,k,f)=>{const x=await f();hooks.putChip(sid,k,x.r);return x}}
  const useCut=Function(...Object.keys(hooks),src('42-cut').split('    function cutStrip')[0]+';function cutSee(){}; return useCut')(...Object.values(hooks))
  const shots=['a','b'].map((id,i)=>({id,start:i*12,end:i*12+12}))
  const render=()=>{si=ri=0;const ct=useCut({id:'film',sid:'sid',label:'v1',v:{fps:24,frames:24},shots,frame:0,seek(){},setOffer(){},data:{},fail:e=>{throw e}});effects.splice(0).forEach(f=>f());return ct}
  const ct=render(),a=ct.from().reverse(),b=a.map(c=>({...c,hold:4}))
  ct.edit(a);await render().keep();render().edit(b);render();await new Promise(setImmediate)
  assert.equal(writes.length,2);assert.equal(writes[1][0].hold,4);assert.equal(chip.r.sig,JSON.stringify(writes[1]))
  chip=null;render().edit(a);render();await new Promise(setImmediate);assert.equal(writes.length,2)
})
