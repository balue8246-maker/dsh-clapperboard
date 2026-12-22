import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const part=(file,a,b)=>{const s=readFileSync(new URL('../client/src/'+file+'.js',import.meta.url),'utf8');return s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)))}
const load=(env,code)=>Function(...Object.keys(env),code)(...Object.values(env))
test('conflict accepts text from row two in the correct cut and rebuilds chip label',async()=>{
  let added
  const n={kind:'text',id:'n',rev:2,version:'old',shot:{id:'three'},text:{from:'title',to:'replacement',id:'english'},state:'draft'}
  const env={parse:()=>({id:'n',film:'f',rev:1,retext:{line:1},label:'stale'}),chips:[{source:'n'}],sessionId:'s',knownNotes:new Map([['f',[n]]]),knownVersions:new Map([['f',[{label:'old',fps:30}]]]),
    noteRef:()=>({}),noteName:n=>n.text.to,t:s=>s,rel:()=>'',insertChip:(_,r,label)=>{added={r,label}},request:async(path,q)=>{assert.equal(q.version,'old');return {shots:[{id:'three',texts:[{id:'chinese'},{id:'english'}]}]}},chipAt:()=>({}),post:async()=>({})}
  const f=load({...env,choiceConflicts:new Map()},part('54-retext','function retextRef','function RetextField')+part('30-chat','const conflicts=chips.map','return group(chips.length')+';return conflicts[0].accept')
  await f();assert.equal(added.r.retext.line,2);assert.equal(added.label,'replacement')
})
test('lamp insertion failure cannot report success',async()=>{
  const env={insertChip(){throw Error('missing')},fail(){},setTimeout(){},sid:'s',chipStuck:()=>Error('missing')}
  const chip=load(env,part('20-lamp','async function chip(r,label)','// What a chip shows')+';return chip')
  await assert.rejects(async()=>chip({},'A'))
  const refused=load({...env,insertChip(){},chipLanded:async()=>false},part('20-lamp','async function chip(r,label)','// What a chip shows')+';return chip')
  await assert.rejects(async()=>refused({id:'n'},'A'))
})

for(const kind of ['wall','cast'])test(`${kind}: changed choice is offered instead of removing the old chip`,async()=>{
  const r={film:'f',id:'old',key:kind+':f:k'},newNote={id:'new',state:'draft'},c={r,source:'clapperboard-note:old'}
  const env={request:async()=>[{id:'k',noteId:'new',picked:[1],locked:{n:1,noteId:'new'}}],chipAt:()=>c,emitThings(){},castChip:()=>newNote,wallChip:()=>newNote}
  const {sync,changes}=load(env,part('25-cards','const choiceConflicts','function castKey')+';return {sync:syncBoardChoice,changes:choiceConflicts}')
  await sync('sid',c,[newNote]);assert.equal(changes.get(c.source),newNote)
})
