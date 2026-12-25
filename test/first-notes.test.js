import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')

// Four places where someone giving notes for the first time went the long way round.

// ---- 1. 圈一下 stays in sight when a shot is picked, however narrow the board
test('no rule for a picked shot takes 圈一下 away; the other tools of the film may give way',()=>{
  const css=src('44-pick').slice(src('44-pick').lastIndexOf('STYLES.push('))
  const hiding=css.split('\n').filter(l=>l.includes('.cb-tools:not(.cb-pick-in)')&&l.includes('display:none'))
  assert.ok(hiding.length,'the film\'s other tools still give way')
  for(const l of hiding)assert.match(l,/:not\((\.cb-undo,:has\()?\.cb-pen\)/,l)
})

// ---- 2. the panel of samples opens on a press of his own, never on the way past
// The real hook, run render by render; what a render leaves behind (effects) runs after it, as on the page.
function board(){
  const text=src('44-pick'),part=text.slice(text.indexOf('function usePick('),text.lastIndexOf('STYLES.push('))
  const state=[],refs=[],deps=[]
  let i,j,k,effects=[],again=false
  const o={shot:{id:'s4'},playing:false,blocked:false,label:'v2',id:'film',frame:0}
  const changed=(d,n)=>{const was=deps[n];deps[n]=d;return !was||!d||d.some((x,m)=>!Object.is(x,was[m]))}
  const useEffect=(f,d)=>{const n=k++;if(changed(d,n))effects.push(f)}
  const node=(...a)=>a,scope={
    useState:x=>{const n=i++;if(!(n in state))state[n]=x;return [state[n],v=>{const next=typeof v==='function'?v(state[n]):v;if(!Object.is(next,state[n])){state[n]=next;again=true}}]},
    useRef:x=>refs[j++]??={current:x},useEffect,useLayoutEffect:(f,d)=>{k++},
    useTakes:()=>({any:()=>false,part:()=>({}),cover:null}),
    useWall:({open})=>({readyFor:id=>id==='s5'?'声音':null,readyAll:id=>id==='s5'?['声音']:[],chosenOn:()=>false,busyOn:()=>false,readyOn:()=>null,part:()=>({body:open}),cover:null}),
    useReact:()=>({of:()=>null}),useMarks:()=>({leave(){},pins:null}),useShelfHere:()=>null,TAKES:'拍法',LOOKS:[['画风','brush'],['声音','wave']],
    cbRecamLeave(){},cbRecam(){},cbCutHere:()=>({plain:true}),cutNow:{},focusSoon(){},React:{cloneElement:x=>x},
    document:{addEventListener(){},removeEventListener(){},querySelector:()=>null},
    btn:node,div:node,span:node,h:node,group:node,icon:node,t:x=>x}
  const hook=new Function(...Object.keys(scope),part+'\nreturn usePick')(...Object.values(scope))
  let pk
  const render=()=>{for(let n=0;n<9;n++){again=false;i=j=k=0;effects=[];pk=hook(o);effects.splice(0).forEach(f=>f());if(!again)return}throw new Error('never settles')}
  render()
  return {
    up:()=>!!pk.wall,on:()=>pk.on,
    go(id){o.shot={id};render()},                                   // the deck's buttons, the arrow keys, playing
    press(id){o.shot={id};render();pk.pick(null,false,id);render()},  // pointer down goes there, pointer up picks
    early(id){pk.pick(null,false,id);render();o.shot={id};render()},  // his own cut: the picture's shot comes after the press
    scrub(...ids){for(const id of ids){o.shot={id};render()}pk.pick(null,false,null);render()},
    enter(){pk.pick(null,true);render()},
    take(tab){pk.pick(tab);render()},
    picture(){pk.press();render()},
    play(x){o.playing=x;render()},cut(label){o.label=label;render()}}
}
test('his own press on a shot whose samples are back opens them',()=>{
  const b=board();b.press('s5');assert.equal(b.on(),true);assert.equal(b.up(),true)
})
test('in his own cut the shot comes under the playhead after the press: it opens just the same',()=>{
  const b=board();b.press('s4');b.early('s5');assert.equal(b.up(),true)
})
test('Enter on the strip is a press of his own too',()=>{
  const b=board();b.go('s5');b.enter();assert.equal(b.up(),true)
})
test('with a shot picked, going on to one whose samples are back keeps the panel shut',()=>{
  const b=board();b.press('s4');assert.equal(b.up(),false)
  b.go('s5');assert.equal(b.on(),true);assert.equal(b.up(),false)
  b.go('s6');b.go('s5');assert.equal(b.up(),false)
})
test('pulling the playhead along the strip and letting go there opens nothing',()=>{
  const b=board();b.scrub('s4','s5');assert.equal(b.on(),true);assert.equal(b.up(),false)
})
test('playing into it and stopping there opens nothing',()=>{
  const b=board();b.press('s4');b.play(true);b.go('s5');b.play(false);assert.equal(b.up(),false)
})
test('closed, it stays closed while he is on that shot; another shot and back by hand opens it again',()=>{
  const b=board();b.press('s5');b.picture();assert.equal(b.up(),false)
  b.press('s5');assert.equal(b.up(),false);b.enter();assert.equal(b.up(),false)
  b.press('s4');b.press('s5');assert.equal(b.up(),true)
})
test('closed after he opened it himself counts as closed, and he can always open it himself',()=>{
  const b=board();b.go('s5');b.take('声音');assert.equal(b.up(),true)
  b.picture();b.press('s5');assert.equal(b.up(),false);b.take('声音');assert.equal(b.up(),true)
})
test('with the row put away as well, a press on the same shot brings the row and leaves the panel shut',()=>{
  const b=board();b.press('s5');b.picture();b.picture();assert.equal(b.on(),false)
  b.press('s5');assert.equal(b.on(),true);assert.equal(b.up(),false)
})
test('another cut is a new start',()=>{
  const b=board();b.press('s5');b.picture();b.cut('v3');b.press('s5');assert.equal(b.up(),true)
})
test('the strip says whether he pressed a shot or pulled the playhead there',()=>{
  const up=src('40-strip').match(/onPointerUp:e=>\{(.*)\},\n/)[1]
  const run=(was,held,from,to,s={id:'s5'})=>{
    const said=[]
    new Function('e','dg','held','pressed','pick',up)({clientX:to},{up:()=>was},{current:held},{current:{x:from,s}},(...a)=>said.push(a[2]))
    return said
  }
  assert.deepEqual(run('click',false,100,102),['s5'])
  assert.deepEqual(run('click',false,100,102,{id:'k3',clip:{shot:'s5'}}),['s5'],'in his own cut, the shot behind the clip')
  assert.deepEqual(run('scrub',true,100,300),[null])
  assert.deepEqual(run(false,true,100,101),['s5'],'a strip he cannot rearrange is pressed just the same')
  assert.deepEqual(run(false,true,100,300),[null])
  assert.deepEqual(run(false,false,100,100),[],'a cell put down is not a pick')
})
test('his own cut hands on which shot he pressed',()=>assert.match(src('42-cut'),/p\.pick\?\.\(tab,keys,shot\)/))

// ---- 3. what is not sent is said whole, long or short
test('the line on the board falls back to a short whole sentence, never to one cut off',()=>{
  const turn=src('18-turn'),fit=new Function(turn.slice(turn.indexOf('function turnFit('),turn.indexOf('function TurnLine('))+'\nreturn turnFit')()
  const pill=(room,long,short=58,freed=0)=>{
    const on=new Set(),tight=()=>on.has('cb-turn-tight')
    const wide={'.cb-turn-long':()=>tight()?0:long,'.cb-turn-short':()=>tight()?short:0,'.cb-turn-text':()=>tight()?short:Math.min(room,long),'.cb-turn-say':()=>Math.min(room+(on.has('cb-turn-least')?freed:0),tight()?short:long)}
    return {on,classList:{remove:(...c)=>c.forEach(x=>on.delete(x)),toggle:(c,x)=>x?on.add(c):on.delete(c)},
      querySelector:s=>({getBoundingClientRect:()=>({width:wide[s]()})})}
  }
  const p=pill(84,160);fit(p);assert.equal(p.on.has('cb-turn-tight'),true);fit(p);assert.equal(p.on.has('cb-turn-tight'),true,'measured on the long one each time')
  assert.equal(p.on.has('cb-turn-least'),false)
  const r=pill(30,160);fit(r);assert.equal(r.on.has('cb-turn-least'),true,'too narrow for the short one: 看看 gives way to it')
  assert.equal(r.on.has('cb-turn-bare'),true,'still too narrow: 去发送 alone, never on top of the words')
  const n=pill(30,160,58,40);fit(n);assert.deepEqual([n.on.has('cb-turn-least'),n.on.has('cb-turn-bare')],[true,false],'the room 看看 left is enough')
  const q=pill(200,160);fit(q);assert.equal(q.on.has('cb-turn-tight'),false)
  const half=pill(159.6,160);fit(half);assert.equal(half.on.has('cb-turn-tight'),true,'half a pixel short is short')
  fit(null)
  assert.match(src('00-head'),/'\{n\} 条没发':'\{n\} not sent'/)
})

// ---- 4. the arrow left in the head says what it does, as every other icon there
test('撤销 in the head has the tip that comes at once, not the browser\'s slow one',()=>{
  assert.match(src('42-cut'),/tool\('undo','撤销',undo,\{\.\.\.tip\('撤销'[^)]*\),'data-cut-undo':''\}\)/)
})
