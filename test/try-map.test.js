import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const client=['63-try-map','67-borrow'].map(name=>readFileSync(new URL(`../client/src/${name}.js`,import.meta.url),'utf8')).join('\n')
const {tryFromStudy,flipAspect,tryKnife}=Function(client+';return {tryFromStudy,flipAspect,tryKnife}')()
const plan=(...starts)=>({beats:starts.map((start,frame)=>({start,frame}))})
const study={duration:10,local:plan(0,1.25,1.5,4,8),director:plan(0,7),frames:Array.from({length:5},(_,at)=>({at}))}

test('a measured local span uses the selected take, merging adjacent takes before enforcing the minimum',()=>{
  assert.deepEqual(tryFromStudy(study,study.local,{1:['构图'],2:['构图'],4:['光色']}),
    {cuts:[0,.125,.4,.8,1],picks:[0,1,0,2]})
  assert.deepEqual(tryFromStudy(study,study.director,{1:['光色']}),{cuts:[0,.7,1],picks:[0,2]})
})

test('explicit rhythm keeps a single A, whereas no valid selection yields no preview',()=>{
  const picks=flipAspect({},1,'节奏')
  assert.deepEqual(tryFromStudy(study,study.local,picks),{cuts:[0,1],picks:[0]})
  for(const empty of [undefined,{},flipAspect(picks,1,'节奏'),{0:['unknown'],5:['构图']}]){
    assert.equal(tryFromStudy(study,study.local,empty),null)
  }
  assert.equal(tryFromStudy(null,null,{}),null)
})

test('multiple aspects preview the first click and flag the approximation without mutating the draft',()=>{
  const picks=flipAspect(flipAspect({},0,'光色'),0,'节奏')
  assert.deepEqual(tryFromStudy(study,study.director,picks),{cuts:[0,.7,1],picks:[2,0],partial:true})
  assert.deepEqual(picks,{0:['光色','节奏']})
})

test('short spans at both ends and in the middle remain editable, even with eight parts',()=>{
  const picks=Array.from({length:8},(_,i)=>[i%2?'光色':'构图'])
  const preview=tryFromStudy(study,plan(0,.1,.2,4,4.1,8,9.8,9.9),picks)
  assert.deepEqual(preview,{cuts:[0,.05,.1,.4,.45,.8,.9,.95,1],picks:[1,2,1,2,1,2,1,2],partial:true})
  assert.deepEqual(tryFromStudy(study,plan(0,9,9.5),{1:['构图']}),{cuts:[0,.9,.95,1],picks:[0,1,0]})
})

test('invalid timing cannot produce an unusable timeline',()=>{
  const picks={0:['光色']}
  for(const beats of [plan(0,NaN),plan(0,2,1),plan(0,10)])assert.equal(tryFromStudy(study,beats,picks),null)
  assert.equal(tryFromStudy({duration:0},study.local,picks),null)
})

test('the knife cuts where the playhead is, keeps the take on both sides, and takes a cut out when it stands on one',()=>{
  const edit={cuts:[0,.4,1],picks:[1,2]}
  assert.deepEqual(tryKnife(edit,.7),{join:false,at:.7,cuts:[0,.4,.7,1],picks:[1,2,2]})
  assert.deepEqual(tryKnife(edit,.41),{join:true,at:.4,cuts:[0,1],picks:[1]})
  // While it plays the playhead passes over cuts: a press then always cuts, never joins.
  assert.deepEqual(tryKnife(edit,.41,true).join,false)
  // At the start or the end he has not said where, so it is the middle of that part.
  assert.equal(tryKnife(edit,0).at,.2)
  assert.equal(tryKnife(edit,1).at,.7)
  assert.deepEqual(edit,{cuts:[0,.4,1],picks:[1,2]})
})

test('the knife leaves every part long enough and stops at eight parts',()=>{
  const close=tryKnife({cuts:[0,.4,1],picks:[0,1]},.44)
  assert.ok(Math.abs(close.at-.45)<1e-9)
  assert.equal(tryKnife({cuts:[0,.09,1],picks:[0,1]},.045),null)
  const eight={cuts:Array.from({length:9},(_,i)=>i/8),picks:Array(8).fill(0)}
  assert.equal(tryKnife(eight,.06),null)
  assert.equal(tryKnife(eight,.125).join,true)
})
