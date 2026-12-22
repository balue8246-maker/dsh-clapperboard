// The strip as the page draws it, with the real client over the small React of mount.js (the board is 1200 wide there and a
// cell 44, so five shots leave most of it free).
import test from 'node:test'
import assert from 'node:assert/strict'
import {mountClient} from './mount.js'

const shots=n=>Array.from({length:n},(_,i)=>({id:'s'+i,start:i*48,end:i*48+48,caption:'镜头'+i}))
const props=(n,more)=>({film:'f',v:{label:'v1',fps:24,frames:n*48,size:[1280,720]},shots:shots(n),current:shots(n)[0],marks:[],ideas:[],lit:null,frame:0,size:[1280,720],
  seek(){},glance(){},disabled:false,picked:null,...more})
const reel=page=>page.all(n=>n.props.className==='cb-reel')[0].props.style
const run=async(n,more)=>{const page=mountClient();await page.show('Strip',props(n,more));return page}

test('five shots stand in the middle of a wide board, and everything on the strip is told where',async()=>{
  const page=await run(5)
  assert.equal(reel(page).width,'232px');assert.equal(reel(page).transform,'translateX(484px)')
  assert.equal(page.inside('cutNow.strip.off'),-484)
  page.leave()
})
test('beside the cells there is no film to press or to skim, on either side',async()=>{
  const went=[],page=await run(5,{seek:f=>went.push(f),glance:f=>went.push('glance '+f)})
  const film=page.all(n=>n.props.role==='slider')[0].props,at=(clientX,on)=>({button:0,buttons:0,clientX,clientY:10,pointerId:1,target:{closest:s=>s===on?{}:null},currentTarget:{setPointerCapture(){}}})
  for(const x of [-200,-10,260,700]){film.onPointerDown(at(x));film.onPointerMove(at(x))}
  assert.deepEqual(went,[])
  film.onPointerDown(at(-10,'.cb-cut-grip'));assert.deepEqual(went,[0],'the grip on the playhead reaches past the first cell')
  page.leave()
})
test('more shots than fit scroll from the first one, as before',async()=>{
  const page=await run(60)
  assert.equal(reel(page).transform,undefined);assert.equal(page.inside('cutNow.strip.off'),0)
  await page.show('Strip',props(60,{frame:59*48+47}))
  assert.equal(reel(page).transform,'translateX(-1617px)')
  page.leave()
})
