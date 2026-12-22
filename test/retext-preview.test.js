import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const source=readFileSync(new URL('../client/src/54-retext.js',import.meta.url),'utf8')
const preview=source.slice(source.indexOf('function retextAlign'),source.indexOf('function retextRef'))

// Capture what would actually be burned into the picture attached to the draft.
function paint(line,size=[1080,1920]){
  const draws=[],patches=[]
  const ctx={drawImage(){},beginPath(){},roundRect(x,y,w,h){patches.push([x,y,w,h])},fill(){},strokeText(){},
    measureText(text){return {width:Array.from(text).length*Number(this.font.match(/([\d.]+)px/)[1])}},
    fillText(text,x,y){draws.push({text,x,y,px:Number(this.font.match(/([\d.]+)px/)[1])})}}
  const document={createElement:()=>({getContext:()=>ctx,toDataURL(){}})}
  const frame=Function('document','t',preview+';return retextFrame')(document,x=>x)
  frame({}, {size}, [line])
  return {draws,patches}
}

test('portrait closing copy remains a single upright column in the original box',()=>{
  const box=[.11,.59,.13,.305]
  const {draws}=paint({box,text:'还是亮的',to:'还亮着呢'})
  assert.deepEqual(draws.map(d=>d.text),['还','亮','着','呢'])
  for(const [i,{x,y,px}] of draws.entries()){
    assert.ok(px<=box[2]*1080 && px>90)
    assert.ok(Math.abs(x-(box[0]+box[2]/2)*1080)<1)
    assert.ok(Math.abs(y-(box[1]+box[3]*(i+.5)/4)*1920)<1)
  }
})

test('editable and saved previews use the width of a vertical column for line height',()=>{
  const style=Function('t',preview+';return (s,l)=>retextPreviewStyle(retextLayout(s,l,{}),s[1])')(x=>x)
  const p=style([1080,1920],{box:[.11,.59,.13,.305],text:'还是亮的',to:'还亮着呢'})
  assert.equal(p.writingMode,'vertical-rl')
  assert.equal(p.textOrientation,'upright')
  assert.equal(p.lineHeight,'calc(var(--w)*100cqw)')
  assert.ok(parseFloat(p.fontSize)<7)
})

test('multiline, oversized and overlong edits become small labels, not repainted title cards',()=>{
  for(const [text,box,to] of [['从春\n到冬',[.1,.4,.4,.18],'还亮着呢'],['暗',[.1,.1,.8,.45],'亮'],
    ['还是亮的',[.11,.59,.13,.305],'还亮着呢'.repeat(30)]]){
    const {draws,patches}=paint({box,text,to})
    assert.equal(draws.length,1)
    assert.match(draws[0].text,/^改成：/)
    assert.ok(draws[0].px<=54)
    assert.equal(patches.length,1)
    const [[x,y,w,h]]=patches
    assert.ok(h<110 && x>=0 && y>=0 && x+w<=1080 && y+h<=1920)
  }
})

test('ordinary horizontal subtitle still follows its source box',()=>{
  const {draws}=paint({box:[.40,.82,.2,.09],text:'还是亮的',to:'还亮着呢'},[1920,1080])
  assert.equal(draws.length,1)
  assert.equal(draws[0].text,'还亮着呢')
  assert.equal(draws[0].x,960)
  assert.ok(draws[0].px<=.09*1080)
})
