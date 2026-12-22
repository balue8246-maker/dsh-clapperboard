import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

async function part(file, start, end) {
  const src = await readFile(new URL('../client/src/'+file+'.js', import.meta.url),'utf8')
  const i=src.indexOf(start), j=src.indexOf(end,i)
  assert.ok(i>=0 && j>i, start)
  return src.slice(i,j)
}

// Use the shipped add-again, builders and swap/withdraw code. Only the composer and HTTP are fake.
async function board(request) {
  const code = (await Promise.all([
    part('70-viewer','async function boardChip(', '// A note not sent yet'),
    part('45-wall','function wallKey(', 'function useWall('),
    part('25-cards','function castKey(', '\n    }\n    //').then(s=>s+'\n}'),
    part('30-chat','const chipKey=', '// Our chips'),
    part('30-chat','function chipAt(', '// Could the chip'),
    part('30-chat','function takeChip(', '// 输入口里的条'),
    part('30-chat','function putChip(', '// A chip went in:'),
  ])).join('\n')
  const chips=[], errors=[]
  const ctx = {request, id:'f', sid:'s', shots:[], v:{}, versions:[], size:{}, words:String, rel:String,
    post:async(path,body)=>{assert.equal(path,'composer.check');assert.equal(body.id,'n');return {ok:true}},
    showNotes(){}, showChat(){}, fail:e=>errors.push(e), noteRef:(_,n)=>n,t:String,
    chipList:()=>chips, chipName:r=>'clapperboard-note:'+r.id,
    insertChip:(_,r,label)=>chips.push({r,label,source:'clapperboard-note:'+r.id}),
    dropChip:(_,source)=>!!chips.splice(chips.findIndex(c=>c.source===source),1).length}
  const f=new Function(...Object.keys(ctx), code+';return {addAgain,swapChip,withdraw}')(...Object.values(ctx))
  return {...f, chips, errors}
}

for (const [kind,path,key,row] of [
  ['frame','samples','wall:f:w',{id:'w',picked:[0],noteId:'n',items:[{label:'A'}]}],
  ['film','cards','cast:f:c',{id:'c',name:'X',locked:{n:0,noteId:'n'}}],
]) test('restore '+path+': lookup failure leaves no chip; retry then cancel removes the same note',async()=>{
  let result
  const b=await board(async p=>{assert.equal(p,path);if(!result)throw Error('503');return result})
  const n={id:'n',kind,comment:'A'}
  await b.addAgain(n)
  assert.equal(b.chips.length,0)
  assert.equal(b.errors[0].message,'503')
  result=[row]
  await b.addAgain(n)
  assert.equal(b.chips[0].r.key,key)
  assert.equal(b.chips[0].source,'clapperboard-note:n')
  await b.swapChip('s',key,async old=>{assert.equal(old.r.id,'n');return null})
  assert.deepEqual(b.chips,[])
  await b.addAgain(n)
  await b.withdraw('s','clapperboard-note:n',async()=>{})
  assert.deepEqual(b.chips,[])
  result=[]
  await b.addAgain(n)
  assert.equal(b.chips[0].r.key,undefined)
})
