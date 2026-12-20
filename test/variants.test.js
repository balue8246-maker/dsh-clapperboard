import assert from 'node:assert/strict'
import {test} from 'node:test'
import {openingCuts,renderCuts,prepareLocal} from '../host/series-local.js'

const line={heading:'一盏小灯',detail:'拉一下星星',cue:'星星'}
const openings=[{heading:'往哪拉？',detail:'找找鲸鱼尾巴',cue:'尾巴'},{heading:'晚安',detail:'灯亮了'}]
const material={doc:{beats:[{id:'b1',...line,frames:48},{id:'b2',locked:true,frames:48}]},bytes:Buffer.from('a')}
test('preflight: invalid second choice, locked opening and whitespace duplicates cannot start a batch',()=>{
  for(const b of [line,{...line,heading:'  一盏小灯'},{...line,detail:'changed'},{...line,id:'b2'}])assert.throws(()=>openingCuts(material,[openings[0],b]))
  assert.throws(()=>openingCuts({doc:{beats:[{...line,locked:true}]}},openings))
  assert.throws(()=>openingCuts(material,[]))
})
test('cuts share immutable assets; a stale third cut leaves A and B intact',async()=>{
  const cuts=openingCuts(material,openings),requests=[]
  assert.equal(cuts[2].doc.beats[0].cue,undefined)
  assert.ok(cuts.every(c=>c.bytes===material.bytes));assert.deepEqual(cuts[2].doc.beats[1],material.doc.beats[1])
  const result=await renderCuts({cuts,versions:[],head:null},async(c,b)=>{
    requests.push([b.head,b.label,b.base]);return requests.length===3?{error:'stale'}:{ok:true,label:b.label}
  })
  assert.deepEqual(requests,[[null,'v01',undefined],['v01','v02','v01'],['v02','v03','v01']])
  assert.deepEqual(result.openingLabels,['v01','v02']);assert.equal(result.partial,true);assert.equal(result.stopped,'stale')
})
test('reuse A without rendering; B and C branch from A, not one another',async()=>{
  const src=prepareLocal(material,{edits:[],openings});assert.equal(src,material)
  const base={label:'v02'}, args=[]
  const result=await renderCuts({cuts:openingCuts(src,openings),versions:[base],base,head:'v02',reuse:true},async(c,b)=>{args.push(b.base);return {ok:true,label:b.label}})
  assert.deepEqual(args,['v02','v02']);assert.deepEqual(result.openingLabels,['v02','v03','v04'])
})
