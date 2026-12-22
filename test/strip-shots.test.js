import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const src=name=>readFileSync(new URL(`../client/src/${name}.js`,import.meta.url),'utf8')
const between=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i,a);return s.slice(i,j)}
const strip=src('40-strip'),cut=src('42-cut'),drag=src('43-drag')
const {stripWidths,stripTall,stripFull,stripStand}=new Function(between(strip,'// <pure:strip>','// </pure:strip>')+'\nreturn {stripWidths,stripTall,stripFull,stripStand}')()
const {cutSplitAt,cutWithout}=new Function(between(cut,'// <pure:shots>','// </pure:shots>')+'\nreturn {cutSplitAt,cutWithout}')()
const list=(...secs)=>{let at=0;return secs.map((n,i)=>({id:'s'+i,start:at,end:at+=n*24}))}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' is not '+b)

const wide=16/9,upright=9/16
const widths=(l,ar,tall)=>stripWidths(l,ar,tall)

test('every wide or square shot is exactly its picture, whatever it lasts, side by side to the end of the strip',()=>{
  for(const l of [list(2,2,2,2,2,2),list(1,2,.5,2.3,2.1,9)])for(const ar of [wide,1]){
    const tall=stripTall(l,1004,ar),w=widths(l,ar,tall)
    w.forEach(x=>near(x,tall*ar))
    assert.ok(stripFull(w)<=1004&&stripFull(w)>1004-6*2)
  }
})
test('an upright shot is as narrow as its picture, whatever it lasts, and stops at 44',()=>{
  widths(list(1,8,3),upright,71).forEach(x=>assert.equal(x,44));near(widths(list(1,8,3),upright,120)[1],67.5)
})
test('what an upright picture leaves of its cell is the well, never black',()=>{
  const css=strip.match(/\.cb-view \.cb-cell>img\{[^}]*\}/)[0]
  assert.match(css,/object-fit:contain/);assert.match(css,/background:var\(--well\)/)
})
test('cells that leave room stand in the middle; more than fit scroll as before',()=>{
  assert.equal(stripStand(692,1336,0),-322,'as much room left of them as right')
  assert.equal(stripStand(692,1336,90),-322,'wherever the strip was scrolled to')
  assert.equal(stripStand(1000,1000.4,0)+0,0)
  assert.equal(stripStand(2000,1000,300),300);assert.equal(stripStand(2000,1000,1800),1000);assert.equal(stripStand(2000,1000,-322),0)
})
test('while he has hold of the end of a shot the strip stays where it is, so the end stays under his hand',()=>{
  for(const full of [500,692,900,1336,1500])assert.equal(stripStand(full,1336,-322,true),-322,'full '+full)
  assert.equal(stripStand(1900,1000,950,true),900,'a long strip gives way at its end only');assert.equal(stripStand(900,1000,40,true),0)
})
test('a clip from the shelf lands before the cell whose middle is right of the pointer, where the cells stand',()=>{
  const line={style:{}},cells=[0,103,206].map((x,i)=>({s:{id:'s'+i},x,w:100}))
  const cutNow={ct:{editable:true},strip:{view:{current:{getBoundingClientRect:()=>({left:50,right:1050,top:0,bottom:70})}},slot:{current:line},cells,GAP:3,off:stripStand(306,1000,0)}}
  const drop=new Function('cutNow',cut.slice(cut.indexOf('function cbCutDropIndex('),cut.indexOf('\n    }\n',cut.indexOf('function cbCutDropIndex('))+6)+'\nreturn cbCutDropIndex')(cutNow)
  // The first cell starts at 50+347=397.
  assert.equal(drop(60,30),0);assert.equal(drop(397+40,30),0);assert.equal(drop(397+60,30),1);assert.equal(line.style.left,'101.5px')
  assert.equal(drop(397+103+60,30),2);assert.equal(drop(1040,30),3);assert.equal(line.style.left,'307.5px')
})
test('the strip never asks for more height than lets the cells end where it ends',()=>{
  for(const l of [list(3,3,3,3),list(1,2,.5,3,1,.6,1.4),list(5)])for(const ar of [wide,1]){
    const tall=stripTall(l,1000,ar);assert.ok(stripFull(widths(l,ar,tall))<=1000.001)
  }
})
test('no height before the board has a width, or without shots',()=>{
  assert.equal(stripTall(list(3),0,wide),null);assert.equal(stripTall([],900,wide),null);assert.equal(stripTall(null,900,wide),null)
})
test('no cell is filled with a blur of its picture',()=>assert.doesNotMatch(strip,/blur\(/))

const clip=(key,x={})=>({key,shot:key,version:'v1',start:100,full:96,in:0,out:96,hold:0,...x})
test('a split keeps every frame once and the beat at the end',()=>{
  const was=[clip('a'),clip('b',{hold:12}),clip('c')],next=cutSplitAt(was,1,140,24,'b~1')
  assert.deepEqual(next.map(c=>[c.key,c.in,c.out,c.hold]),[['a',0,96,0],['b',0,40,0],['b~1',40,96,12],['c',0,96,0]])
  assert.deepEqual(was[1],clip('b',{hold:12}))
})
test('a split counts from the trimmed shot and leaves half a second either side',()=>{
  const was=[clip('a',{in:20,out:60})]
  assert.equal(cutSplitAt(was,0,100+31,24,'x'),null);assert.equal(cutSplitAt(was,0,100+49,24,'x'),null)
  assert.deepEqual(cutSplitAt(was,0,100+32,24,'x').map(c=>[c.in,c.out]),[[20,32],[32,60]])
  assert.equal(cutSplitAt(was,3,140,24,'x'),null)
})
test('taking a shot out leaves the others, never an empty cut',()=>{
  const was=[clip('a'),clip('b')]
  assert.deepEqual(cutWithout(was,0).map(c=>c.key),['b']);assert.equal(cutWithout([clip('a')],0),null);assert.equal(cutWithout(was,5),null)
})

test('the director is told what was taken out or split, and an order only when it changed',()=>{
  const say=new Function('shelfItems','t','stamp',between(cut,'const cutSecs=','    // Server records back into clips')+'\nreturn cutSay')([],x=>x,x=>x)
  const shots=['a','b','c'].map((id,i)=>({id,start:i*96,end:i*96+96,caption:id.toUpperCase()}))
  const base=shots.map(s=>clip(s.id,{caption:s.caption})),tell=clips=>say(clips,shots,'v1',24,[])
  assert.equal(tell(base),'按导演的拼法；一共 12.0 秒')
  assert.equal(tell(cutWithout(base,1)),'拿掉「B」；一共 8.0 秒')
  assert.equal(tell(cutSplitAt(base,1,148,24,'b~')),'「B」切成 2 段：0.0 秒到 2.0 秒、2.0 秒到 4.0 秒；一共 12.0 秒')
  assert.match(tell([base[1],base[0],base[2]]),/^顺序改成 「B」 → 「A」 → 「C」；/)
})

test('a beat stops at two seconds, and there is none on a locked cut',()=>{
  const {cutBeat,cutBeatRoom}=new Function('cbRecamLeave',between(drag,'const cutBeatRoom=','    function useCutDrag(')+'\nreturn {cutBeat,cutBeatRoom}')(()=>{})
  let clips=[clip('a')]
  const board={editable:true,fps:24,from:()=>clips,edit:x=>{clips=x},setSel(){}}
  for(let i=0;i<6;i++)cutBeat(board,0)
  assert.equal(clips[0].hold,48);assert.equal(cutBeatRoom(board,0),false)
  clips=[clip('a')];cutBeat({...board,editable:false},0);assert.equal(clips[0].hold,0)
})
