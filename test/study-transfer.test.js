import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { currentStudy, directorStudy, importStudy, studyParameters, validatePlan } from '../host/study.js'
import { studyGrid, studyPlan, transferLines, transferOf } from '../host/study-plan.js'

const frame=(at,text)=>({at,text,color:'#efe2cf',change:.12,image:'data:image/jpeg;base64,AQID'})
const ref={duration:4,frames:[frame(0,'能剥开吗？'),frame(.5,'能剥开吗？'),frame(1.5,'答案藏在每一针里')]}
const local=studyPlan(ref)
const lines=[{heading:'怎么腾出手？',detail:'出门还要拿伞。'},{heading:'提绳绕过手腕',detail:'手就能握伞了。'}]
const transfer={keep:['庄园红墙与长桌中轴的气派'],change:['人物从冷峻站姿改成放松的笑容与追逐'],why:'保留大牌质感的同时拉近亲和力，让眼霜成为视觉焦点'}
const planWith=extra=>({name:'青瓷杯',thesis:'先让人猜，再展示证据',test:'提前揭晓会丢掉悬念。',beats:local.beats.map((b,i)=>({...b,...lines[i]})),...extra})
const plan=planWith({transfer})

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'cb-transfer-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createStore({root,filmsRoot:root}),film={id:'cup',state:'active',session:{id:'s'}}
  store.getFilm=async()=>film
  const {study}=await importStudy(store,null,film.id,'',Buffer.alloc(2),async()=>ref)
  return {store,film,study}
}

test('transfer: optional in the schema, validated and persisted with the director plan',async t=>{
  const planSchema=studyParameters.properties.plan, schema=planSchema.properties.transfer
  assert.deepEqual(planSchema.required,['thesis','test','name','beats'])
  assert.ok(!planSchema.required.includes('transfer'))
  assert.equal(schema.type,'object')
  assert.deepEqual(schema.required,['keep','change','why'])
  assert.equal(schema.additionalProperties,false)
  for(const key of ['keep','change']){
    assert.equal(schema.properties[key].type,'array')
    assert.equal(schema.properties[key].minItems,1)
    assert.equal(schema.properties[key].maxItems,4)
    assert.equal(schema.properties[key].items.type,'string')
  }
  assert.equal(schema.properties.why.type,'string')

  const kept=validatePlan(ref,plan)
  assert.deepEqual(kept.transfer,transfer)
  assert.notEqual(kept.transfer,plan.transfer)
  assert.deepEqual(studyGrid(ref,kept).beats.map(b=>b.frames),[36,60])

  const {store,film,study}=await setup(t)
  const read=await directorStudy(store,film,{id:study.id,rev:study.rev})
  for(const word of ['transfer','keep','change','why','高级'])assert.ok(read.text.includes(word),`directions should mention ${word}`)
  assert.match((await directorStudy(store,film,{id:study.id,rev:study.rev,plan:kept})).text,/已把 2 段拍法/)
  const current=await currentStudy(store,'cup')
  assert.deepEqual(current.director.transfer,transfer)
  assert.equal(current.director.name,'青瓷杯')
  assert.notEqual(current.rev,study.rev)
  assert.deepEqual(studyGrid(current,current.director).beats.map(b=>b.frames),[36,60])
})

test('transfer: an old plan without it passes unchanged and gains no key',()=>{
  const oldPlan=planWith({}),kept=validatePlan(ref,oldPlan)
  assert.equal('transfer' in kept,false)
  assert.deepEqual(Object.keys(kept),['thesis','test','name','beats'])
  assert.deepEqual(kept.beats.map(b=>({frame:b.frame,start:b.start,heading:b.heading,detail:b.detail,role:b.role,layout:b.layout})),
    oldPlan.beats.map(b=>({frame:b.frame,start:b.start,heading:b.heading,detail:b.detail,role:b.role,layout:b.layout})))
  assert.deepEqual(studyGrid(ref,kept).beats.map(b=>b.frames),[36,60])
  // Old saved plans still produce a soft summary from thesis and test.
  assert.deepEqual(transferOf({director:kept}),{keep:['先让人猜，再展示证据'],change:[],why:'提前揭晓会丢掉悬念。',legacy:true})
  assert.deepEqual(transferLines({director:kept}),[
    '参考片迁移约束：',
    '- 保留：先让人猜，再展示证据',
    '- 改掉：老计划未写具体改法（原测试条件：提前揭晓会丢掉悬念。）',
  ])
  assert.equal('transfer' in kept,false)
})

test('transfer: malformed constraints are rejected and a rejected answer persists nothing',async t=>{
  const bad=[
    {keep:[],change:['x'],why:'y'},
    {keep:['x'],change:[],why:'y'},
    {keep:['x'],change:['y']},
    {keep:['x'],change:['y'],why:''},
    {keep:['x'],change:['y'],why:'   '},
    {keep:['x'],change:['y'],why:'z',extra:'no'},
    {keep:['x','x','x','x','x'],change:['y'],why:'z'},
    {keep:['x'],change:['y','y','y','y','y'],why:'z'},
    {keep:'x',change:['y'],why:'z'},
    {keep:['x'],change:['y'],why:'z'.repeat(121)},
    {keep:['长'.repeat(61)],change:['y'],why:'z'},
    {keep:['x'],change:['长'.repeat(61)],why:'z'},
  ]
  for(const transfer of bad)assert.throws(()=>validatePlan(ref,planWith({transfer})),/bad_transfer|bad_text/)
  for(const transfer of [null,[],'keep'])assert.throws(()=>validatePlan(ref,planWith({transfer})),/bad_transfer/)
  // Boundaries are inclusive: four short items and a 120-character why still pass.
  const edge=validatePlan(ref,planWith({transfer:{keep:['甲','乙','丙','丁'],change:['戊','己','庚','辛'],why:'好'.repeat(120)}}))
  assert.deepEqual(edge.transfer.keep,['甲','乙','丙','丁'])
  assert.equal([...edge.transfer.why].length,120)

  const {store,film,study}=await setup(t),before=await currentStudy(store,'cup')
  const rejected=await directorStudy(store,film,{id:study.id,rev:study.rev,plan:planWith({transfer:{keep:[],change:['y'],why:'z'}})})
  assert.match(rejected.text,/未交回/)
  const after=await currentStudy(store,'cup')
  assert.deepEqual(after,before)
  assert.equal(after.rev,study.rev)
  assert.equal(after.director,undefined)
})

test('transferOf / transferLines: new plans carry keep+change+why, legacy and empty studies degrade gently',()=>{
  const director=validatePlan(ref,plan)
  assert.deepEqual(transferOf({director}),transfer)
  assert.deepEqual(transferLines({director}),[
    '参考片迁移约束：',
    '- 保留：庄园红墙与长桌中轴的气派',
    '- 改掉：人物从冷峻站姿改成放松的笑容与追逐（理由：保留大牌质感的同时拉近亲和力，让眼霜成为视觉焦点）',
  ])
  // Several details stay on one line each so a director never has to reread the clip.
  const many={keep:['长桌中轴','红墙'],change:['站姿改追逐','冷峻改笑容'],why:'更亲和'}
  assert.deepEqual(transferOf({director:{transfer:many}}),many)
  assert.deepEqual(transferLines({director:{transfer:many}}),[
    '参考片迁移约束：','- 保留：长桌中轴；红墙','- 改掉：站姿改追逐；冷峻改笑容（理由：更亲和）',
  ])
  // Legacy: one thing kept, nothing invented for change, test kept as the reason to check.
  assert.deepEqual(transferOf({director:{thesis:'先让人猜，再展示证据',test:'提前揭晓会丢掉悬念。'}}),
    {keep:['先让人猜，再展示证据'],change:[],why:'提前揭晓会丢掉悬念。',legacy:true})
  assert.deepEqual(transferLines({director:{thesis:'先让人猜，再展示证据',test:'提前揭晓会丢掉悬念。'}}),[
    '参考片迁移约束：','- 保留：先让人猜，再展示证据','- 改掉：老计划未写具体改法（原测试条件：提前揭晓会丢掉悬念。）',
  ])
  assert.deepEqual(transferLines({director:{thesis:'先让人猜，再展示证据'}}),[
    '参考片迁移约束：','- 保留：先让人猜，再展示证据','- 改掉：老计划未写具体改法，先只借保留项试拍。',
  ])
  // A director with no thesis or test has nothing concrete to inherit.
  assert.deepEqual(transferOf({director:{name:'保留'}}),{keep:[],change:[],why:'',legacy:true})
  assert.deepEqual(transferLines({director:{name:'保留'}}),[])
  // A malformed transfer never impersonates a real constraint; it falls back to the old plan.
  const broken={director:{thesis:'保留长桌中轴',test:'删掉中轴看还成立吗',transfer:{keep:['保留长桌中轴'],change:[],why:'更亲和'}}}
  assert.deepEqual(transferOf(broken),{keep:['保留长桌中轴'],change:[],why:'删掉中轴看还成立吗',legacy:true})
  const extra={director:{thesis:'保留长桌中轴',test:'删掉中轴看还成立吗',transfer:{keep:['长桌中轴'],change:['站姿'],why:'更亲和',extra:'no'}}}
  assert.equal(transferOf(extra).legacy,true)
  // No reference plan at all: nothing to inherit.
  for(const study of [undefined,null,{},{frames:[]},{local:{thesis:'local only'}},{director:null}])assert.equal(transferOf(study),null)
  for(const study of [undefined,null,{},{director:null}])assert.deepEqual(transferLines(study),[])
})
