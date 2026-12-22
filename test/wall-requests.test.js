import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const file=readFileSync(new URL('../client/src/45-wall.js',import.meta.url),'utf8')
const code=file.slice(file.indexOf('const wallAsk'),file.indexOf('function useSamples'))+
  file.slice(file.indexOf('function useWall'),file.indexOf('function toggle'))+';return {asked,ask,w}};return useWall'
const opt={id:'f',sid:'s',label:'v1',shot:{id:'a'},open:'画风',setOffer(){}}
function tab(){
  const saved=new Map(),sessionStorage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)}
  let offer,removed
  let chip,change,receipt,tick,render,sent=false,samples=[],left=false
  const reload=()=>{
    const values=[]
    let index
    const env={sessionStorage,useState(init){const i=index++;if(!(i in values))values[i]=typeof init==='function'?init():init
      return [values[i],x=>{values[i]=typeof x==='function'?x(values[i]):x}]},useEffect:f=>f(),useRef:current=>({current}),useThings:f=>{change=f},
      onChipSent:f=>{receipt=f},chipList:()=>chip?[{r:chip}]:[],chipWent:()=>sent?'sent':left?'queued':'',chipSent:()=>sent,chipSentOff:()=>sent||left,chipAt:()=>chip,chipIn:()=>!!chip,
      removeThing:async(f,k)=>{removed=[f,k];chip=null},takeChip(){},setInterval:f=>{tick=f},rel(){},putChip:(_,k,r)=>{chip=r},t:x=>x,useSamples:()=>samples,lookOf:x=>x}
    const mount=Function(...Object.keys(env),code)(...Object.values(env))
    render=()=>{index=0;return mount({...opt,label,setOffer:x=>{offer=x}})}
    left=false;sent=false;render()
  }
  let label=opt.label
  reload()
  return {wall:rows=>{samples=rows;return render().w},undo:()=>offer.act(),removed:()=>removed,reload,read:()=>render().asked,ask:()=>render().ask(opt.open),clear:()=>{chip=null},deliver(){samples=[{shot:'a',kind:opt.open,version:'v1'}];render()},
    visit:cut=>{label=cut;return render().asked},
    send(queued=false){const source='clapperboard-ask:'+chip.id;chip=null;left=true;sent=!queued;change({type:queued?'queued':'sent',film:'f',sources:[source]});if(queued)return tick();receipt(source)},
    trash(){const r=chip;chip=null;const items=[{type:'ask',id:r.id,chip:{r}}];change({type:'gone',film:'f',items});tick();return ()=>{chip=r;change({type:'back',film:'f',items})}}}
}
test('ask: reload retains acknowledged request only until delivery',()=>{
  const t=tab();t.ask();t.read();t.send();t.reload();assert.equal(t.read()?.sent,true)
  t.deliver();t.reload();assert.equal(t.read(),undefined)
})
test('same shot after re-edit sees latest sample, not another shot; cannot request again',()=>{
  const t=tab(),old={id:'x',shot:'a',kind:'画风',version:'earlier',at:'1'}
  assert.equal(t.wall([{...old,shot:'b'}]),null)
  assert.equal(t.wall([old]),old);t.ask();assert.equal(t.read(),undefined)
  const newer={...old,id:'y',version:'v1',at:'2'}
  assert.equal(t.wall([old,newer]),newer)
})
test('undo removes the actual ask using the shared removal path',async()=>{
  const t=tab();t.ask();const ask=t.read();await t.undo();assert.deepEqual(t.removed(),['f','clapperboard-ask:'+ask.id])
})
test('ask: merely queued is never a sent receipt after reload',()=>{
  const t=tab();t.ask();t.reload();assert.equal(t.read()?.sent,false);t.clear();t.reload();assert.equal(t.read(),undefined)
})
test('pending ask follows the shot; delivery on another cut clears all receipts',()=>{
  const t=tab();t.ask();t.send();assert.equal(t.visit('v2')?.sent,true)
  t.wall([{shot:'a',version:'v3',kind:'画风'}]);assert.equal(t.visit('v1'),undefined)
  t.reload();assert.equal(t.read(),undefined)
})
test('ask: native queue accepted but message not seen yet is not sent',()=>{
  const t=tab();t.ask();t.read();t.send(true);assert.ok(!t.read()?.sent);t.reload();assert.ok(!t.read()?.sent)
})
test('ask: restore after disappearance check puts back the queued state',()=>{
  const t=tab();t.ask();const before=t.read();const restore=t.trash();assert.ok(!t.read()||t.read()?.gone)
  restore();assert.deepEqual(t.read(),before)
})
