// The film's director cannot be reached (its conversation is not in the list): what the column says, and what 重新连接 does.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mountClient} from './mount.js'

const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function lost(){
  const page=mountClient(),sessions={there:false,asked:0,retain(){if(!sessions.there)throw Error('unknown session');return {release(){}}},refresh:async()=>{sessions.asked++}}
  page.env.s_=sessions;page.inside('host.sessions=window.s_;ComposerHelp=()=>null;window.sp=()=>div("the-chat","对话")')
  await page.show('Director',{sid:'s1',SessionProvider:page.env.sp,renderSlot:()=>null})
  return {page,sessions}
}
test('it says so, with one button',async()=>{
  const {page}=await lost()
  assert.match(page.text,/没连上这部片的导演，仍可看片和直接改。/);assert.ok(page.button('重新连接'))
  page.leave()
})
test('a press is seen even when the answer comes at once and is no: 连接中… stands, then the button is back',async()=>{
  const {page,sessions}=await lost(),was=sessions.asked
  await page.press('重新连接')
  assert.equal(sessions.asked,was+1);assert.match(page.text,/没连上这部片的导演/,'the words stay up');assert.equal(page.button('连接中…')?.props.disabled,true)
  await wait(700);await page.settle()
  assert.equal(page.button('重新连接')?.props.disabled,false)
  page.leave()
})
test('the conversation is there again: the press opens it at once',async()=>{
  const {page,sessions}=await lost()
  sessions.there=true;await page.press('重新连接');await page.settle()
  assert.equal(page.text,'对话');page.leave()
})
test('its looks are outside the board\'s scope, which stops at the edge of this column',()=>{
  const chat=readFileSync(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
  const css=[...chat.matchAll(/STYLES\.push\(`([\s\S]*?)`\)/g)].map(m=>m[1]).find(s=>s.includes('.cb-lost'))
  assert.ok(css&&!css.includes('@scope'));assert.match(css,/\.cb-page \.cb-lost\{[^}]*align-items:center[^}]*justify-content:center/)
})
