import assert from 'node:assert/strict'
import test from 'node:test'
import { voiceDraft } from '../host/voice-study.js'
import { studyPlan } from '../host/study-plan.js'

const timed=(text,start,end)=>({text,start,end})
const reference=()=>({duration:7,frames:[{at:.1},{at:1.2},{at:4.8}],local:{beats:[
  {frame:0,start:0,role:'先问',layout:'heading-first',adapt:'只给一个线索。'},
  {frame:1,start:1.2,role:'细节',motion:'move',adapt:'拍手的动作。'},
  {frame:2,start:4.8,role:'回到开场',layout:'image-first',adapt:'用同机位对照。'},
]},speech:{engine:'local',duration:7,words:[timed('最后',5.1,5.6),timed('按下',1.15,1.7),timed('了吗',6,6.2)]}})

test('words belong to their strongest visual overlap once; keep uncovered shots silent',()=>{
  const ref=reference(),copy=structuredClone(ref)
  const {shots,heard,hasSpeech}=voiceDraft(ref,'local')
  assert.deepEqual(ref,copy)
  assert.ok(heard&&hasSpeech)
  assert.deepEqual(shots.map(s=>[s.id,s.source.start,s.source.end,s.cue,s.hit]),[
    ['b1',0,1.2,'',false],['b2',1.2,4.8,'按下',true],['b3',4.8,7,'最后',false]])
  assert.deepEqual(shots[1].source.speech,timed('按下',1.2,1.7))
  assert.equal(shots[0].source.speech,undefined)
  assert.equal(shots[0].layout,'top');assert.equal(shots[2].layout,'bottom')
  assert.match(shots[1].suggestion,/切入/);assert.match(shots[2].suggestion,/先留 0.3 秒/)
  assert.notEqual(shots[1].detail,'按下')
  ref.speech.words[1]=timed('按下',.3,.6)
  assert.deepEqual(voiceDraft(ref,'local').shots.map(s=>s.cue),['按下','','最后'])
})

test('the same speech changes anchor when the evidence frame moves within a beat',()=>{
  const ref=reference()
  ref.frames[2]={at:6.1,change:.3,visual:{detail:'下部'}}
  const shot=voiceDraft(ref,'local').shots[2]
  assert.equal(shot.cue,'了吗');assert.equal(shot.hit,true)
  assert.match(shot.suggestion,/6.1 秒.*下部/)
  ref.frames[2].change=.01
  assert.equal(voiceDraft(ref,'local').shots[2].hit,false)
})

test('director copy takes precedence; exact unique phrases only, including overlapping repeats',()=>{
  const ref=reference()
  ref.director={beats:[{start:0,heading:'按一下',detail:'按下再等一等'}, {start:4.8,detail:'哈哈哈'}]}
  ref.speech.words=[timed('按',.8,.9),timed('下',.9,1),timed('哈哈',5,6)]
  const {shots}=voiceDraft(ref,'director')
  assert.equal(shots.length,2);assert.equal(shots[0].heading,'按一下')
  assert.equal(shots[0].cue,'按下');assert.equal(shots[1].cue,'')
  ref.director.beats[0].detail='先停一下'
  assert.equal(voiceDraft(ref,'director').shots[0].cue,'')
})

test('visual-only draft follows actual studyPlan evidence, including weak cuts, not OCR as speech',()=>{
  const ref={duration:5,frames:[{at:0,color:'#010101',text:'封面秘密'}, {at:1.75,color:'#eeeeee',change:.8}]}
  ref.local=studyPlan(ref)
  assert.equal(ref.local.weak,true)
  const {shots,weak,heard}=voiceDraft(ref,'local')
  assert.ok(weak&&!heard)
  assert.deepEqual(shots.map(s=>s.source.start),[0,1.75]);assert.match(shots[1].detail,/调亮/)
  assert.doesNotMatch(JSON.stringify(shots),/封面秘密|原音/)
  assert.ok(shots.every(s=>s.cue===''&&!s.hit&&s.suggestion.includes('待核对')))
})

test('no paths, markup, engine, stale OCR or invalid word timing escape; bound text by code point',()=>{
  const ref=reference(),unsafe='/Users/private/secret'
  ref.frames[0].image=unsafe;ref.caption=unsafe
  Object.assign(ref.local.beats[0],{role:unsafe,heading:'🍵'.repeat(21),detail:'🍵'.repeat(55),adapt:'<script>secret'})
  ref.speech={engine:unsafe,duration:7,words:[null,timed(unsafe,0,1),timed('secret',-1,.5),timed('secret',1,1),timed('secret',7,8),timed('secret','1',2)]}
  const draft=voiceDraft(ref,'local')
  assert.equal(draft.heard,false);assert.doesNotMatch(JSON.stringify(draft),/secret|private/)
  assert.equal([...draft.shots[0].heading].length,20);assert.equal([...draft.shots[0].detail].length,54)
  for(const s of draft.shots)assert.ok(s.detail&&s.heading)
})

test('admit two through eight measured beats only; no synthetic fallback or mode switch',()=>{
  for(const count of [1,2,4,8,9]){
    const ref={duration:count,local:{beats:Array.from({length:count},(_,start)=>({start}))}}
    if(count<2||count>8)assert.throws(()=>voiceDraft(ref,'local'),{code:'voice_invalid'})
    else assert.equal(voiceDraft(ref,'local').shots.length,count)
  }
  assert.throws(()=>voiceDraft(reference(),'director'),{code:'stale'})
  assert.throws(()=>voiceDraft(reference(),'__proto__'),{code:'voice_invalid'})
  const bad=reference();bad.local.beats[1].start=0
  assert.throws(()=>voiceDraft(bad,'local'),{code:'voice_invalid'})
  const stale=reference();stale.frames[0].at=2
  assert.throws(()=>voiceDraft(stale,'local'),{code:'stale'})
})
