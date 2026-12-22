import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=name=>readFileSync(new URL('../client/src/'+name+'.js',import.meta.url),'utf8')
const section=(name,start,end)=>{const s=src(name),i=s.indexOf(start);assert.ok(i>=0);return s.slice(i,s.indexOf(end,i))}
const load=(env,s)=>Function(...Object.keys(env),s)(...Object.values(env))
for(const kind of ['film','frame'])test('obsolete '+kind+' choice cannot rejoin alongside its replacement',async()=>{
  const chips=['new'],n={kind,id:'old',comment:'A',state:'draft'},v={fps:24}
  const env={id:'f',sid:'s',versions:[v],v,size:[],shots:[],request:async path=>path==='cards'?[{locked:{noteId:'new',n:1}}]:[{noteId:'new',picked:[0,1]}],post:async()=>{throw Object.assign(Error('stale'),{code:'stale'})},refresh(){},noteRef:(_,n)=>n,insertChip:(_,n)=>chips.push(n.id),showNotes(){},showChat(){},fail:e=>{if(e.code!=='stale')throw e}}
  const add=load({...env,t:x=>x},section('70-viewer','async function boardChip','async function discard')+';return addAgain')
  await add(n);assert.deepEqual(chips,['new'])
})

test('sent sample request survives remount, keeps polling and cannot rejoin',()=>{
  let chip=null,sent=false,polled=false,puts=0
  const env={useState:init=>[typeof init==='function'?init():init,()=>{}],useEffect(){},useRef:current=>({current}),useThings(){},
    chipList:()=>chip?[{r:chip}]:[],chipSent:()=>sent,chipSentOff:()=>sent,chipAt:()=>chip,rel(){},putChip:(_,k,r)=>{chip=r;puts++},t:x=>x,
    useSamples:(_,poll)=>{polled=poll;return []}}
  const mount=load(env,section('45-wall','const wallAsk','function useSamples')+section('45-wall','function useWall','function toggle')+';return {asked,ask}};return useWall')
  const opt={id:'f',sid:'s',label:'v1',shot:{id:'a'},open:'画风',setOffer(){}}
  mount(opt).ask('画风');sent=true;chip=null
  const back=mount(opt);assert.equal(back.asked?.sent,true);assert.ok(polled);back.ask('画风');assert.equal(puts,1)
  assert.equal(mount({...opt,id:'other'}).asked,undefined)
})
