import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=readFileSync(new URL('../client/src/70-viewer.js',import.meta.url),'utf8')

// Run the actual press and the paused-picture effect. The hover -> press doesn't change
// shownFrame, so no second effect runs before the first seeked event.
function simulation(){
  const el={currentTime:1,seeking:true,readyState:4,paused:true}
  const body=src.slice(src.indexOf('function glance('),src.indexOf('const onStrip='))
  const press=src.slice(src.indexOf('function seek(f)'),src.indexOf('function reset('))
  const listener=src.match(/onSeeked:(.*),\n/)[1]
  return new Function('el',`
    const video={current:el},skimTo={},v={fps:30,frames:200},label='v1',playing=false
    const stop=()=>{},undo=stop,limit=n=>n,setGlanced=x=>glanced=x,setFrame=x=>frame=x
    const useEffect=f=>f(),useLayoutEffect=useEffect,setLanded=x=>el.landed=x
    let frame=10,glanced=90,landed=null
    ${press}
    ${body}
    const event=${listener}
    seek(90)
    return {el,frame,glanced,land:()=>{el.seeking=false;event({target:el})},aligned:()=>atPicture(el,frame)}
  `)(el)
}
test('press commits hovered 90 from 10 while A is seeking; seeked still reaches 90',()=>{
  const s=simulation()
  assert.equal(s.frame,90);assert.equal(s.glanced,null)
  assert.equal(s.el.currentTime,1)
  s.land()
  assert.equal(s.el.currentTime,90.35/30)
})
test('do not take a still just because currentTime already reports the destination',()=>{
  const s=simulation()
  s.el.currentTime=90.35/30
  assert.equal(s.aligned(),false)
  s.land()
  assert.equal(s.aligned(),true)
  s.el.readyState=1
  assert.equal(s.aligned(),false)
  s.el.readyState=4;s.el.currentTime=1
  assert.equal(s.aligned(),false)
})
test('switching version drops the old hover target',()=>{
  const at=src.indexOf('function switchTo('),change=src.slice(at,src.indexOf('useLayoutEffect(',at))
  const run=new Function('lines','inkKept',`let glanced=90,frame=10,label='old',text='写了一半',aim=null,drawn=null;const id='f',reset=()=>{},select=x=>label=x,lost=reset,setOffer=reset,showAlbum=reset,
    setGlanced=x=>glanced=x,setFrame=x=>frame=x,pen=reset,draw=x=>drawn=x,write=reset,setAim=reset
    ${change}
    if(lines.length)inkKept.set(id+'|'+label,{frame,lines,text,aim}) // useLayoutEffect after drawing
    switchTo('new');const there=glanced??frame;frame=there;switchTo('old');return [there,frame,drawn]`)
  assert.deepEqual(run([],new Map()),[0,0,null])
  // ux-core #9: a circle drawn and not kept yet waits on its own cut — away and back, it is there again on its frame
  const ink=[[[1,1],[5,5]]],kept=new Map()
  assert.deepEqual(run(ink,kept),[0,10,ink])
  assert.deepEqual(kept.get('f|old').lines,ink) // still available after reload; only discard on explicit cancel or save
})
test('capture never reads a transitioning frame, including a mark just as playback starts',()=>{
  const ink=readFileSync(new URL('../client/src/50-ink.js',import.meta.url),'utf8')
  const capture=new Function(ink.slice(0,ink.indexOf('// Centre'))+';return capture')()
  assert.equal(capture({seeking:true,readyState:4},{label:'v3'},90,[],'').image,undefined)
})
