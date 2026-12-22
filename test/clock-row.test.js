import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mountClient} from './mount.js'

const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')
const page=mountClient()
page.inside('window.ClockTry=()=>clockRow(window.p_)')
const say=async props=>{page.env.p_=props;await page.show('window.ClockTry',{});return page.text}
const at=(frame,more)=>({at:frame,end:288,fps:24,still:true,...more})

test('stopped on the last frame the clock says the whole length',async()=>{
  assert.equal(await say(at(287)),'00:12 / 00:12')
  assert.equal(await say(at(286)),'00:11 / 00:12');assert.equal(await say(at(0)),'00:00 / 00:12')
  assert.equal(await say(at(287,{still:false})),'00:11 / 00:12','still playing, or only looked at')
})
test('his own cut says its length in the words on its right',async()=>{
  assert.equal(await say(at(287,{total:'12.0 秒'})),'12.0 秒 / 12.0 秒');assert.equal(await say(at(120,{total:'12.0 秒'})),'00:05 / 12.0 秒')
})
test('the shot is named after the time only while its panel lies over the strip',async()=>{
  assert.equal(await say(at(100,{name:'穿过圆环'})),'00:04 / 00:12穿过圆环')
  assert.equal(page.all(n=>n.props.className==='cb-clock-shot').length,1)
  assert.equal(await say(at(100,{name:null})),'00:04 / 00:12');assert.equal(page.all(n=>n.props.className==='cb-clock-shot').length,0)
  const viewer=src('70-viewer')
  assert.match(viewer,/const panel=pk\.wall/);assert.match(viewer,/name:panel&&shot&&/);assert.match(src('42-cut'),/name:panel&&ct\.segAt/)
})
test('a long name gives way, never play',()=>assert.match(src('80-css'),/\.cb-transport>\.cb-clock\{[^}]*max-width:100%[^}]*text-overflow:ellipsis/))
