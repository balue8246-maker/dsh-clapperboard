import { maxStudySeconds } from './ref-frames.js'

const fail=(code='voice_invalid')=>{throw Object.assign(Error(code),{code})}
const seconds=n=>`${+n.toFixed(2)} 秒`
const limit=(s,n)=>[...s].slice(0,n).join('').trim()

// Only take short display text. Neither captions/OCR nor any media, paths,
// identifiers, recognition metadata or instructions travel with the draft.
function text(s,n){
  if(typeof s!=='string'||s.length>1024)return ''
  const value=s.replace(/\s+/gu,' ').trim()
  if(/[\p{Cc}\p{Cf}\p{Cs}<>/\\`$|]|(?:data|file|javascript|https?):|www\.|\.\./iu.test(value.normalize('NFKC')))return ''
  return limit(value,n)
}

function windows(study,beats){
  const {duration,frames}=study
  if(!Number.isFinite(duration)||duration<=0||duration>maxStudySeconds||
    !Array.isArray(beats)||beats.length<2||beats.length>8)fail()
  return Array.from(beats,(b,i)=>{
    const start=b?.start,end=i+1===beats.length?duration:beats[i+1]?.start
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>=end||end>duration||(!i&&start!==0))fail()
    const source={start,end,role:text(b.role,28)||`第 ${i+1} 镜`}
    if(b.frame!==undefined){
      if(!Number.isSafeInteger(b.frame)||b.frame<0)fail()
      source.frame=b.frame
      if(frames!==undefined){
        const sample=frames?.[b.frame],at=sample?.at
        if(!Array.isArray(frames)||!Number.isFinite(at)||at<start||at>=end)fail('stale')
        source.at=at
        if(['上部','中部','下部'].includes(sample.visual?.detail))source.band=sample.visual.detail
        if(Number.isFinite(sample.change)&&sample.change>=0&&sample.change<=1)source.change=sample.change
      }
    }
    return source
  })
}

// Assign a word spanning a cut once, to the shot with most overlap. Retain
// only the intersecting time, in original seconds (not scaled trial frames).
function wordWindows(speech,sources){
  const groups=sources.map(()=>[])
  if(!Array.isArray(speech?.words)||speech.words.length>4096||
    !Number.isFinite(speech.duration)||speech.duration<=0)return groups
  for(const word of speech.words){
    const start=word?.start,end=word?.end
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||start>=speech.duration)continue
    const phrase=text(word.text,128).replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu,'')
    if(!/[\p{L}\p{N}]/u.test(phrase))continue
    let owner,overlap=0
    for(const [i,s] of sources.entries()){
      const from=Math.max(s.start,start),to=Math.min(s.end,end,speech.duration)
      if(to-from>overlap){owner=i;overlap=to-from}
    }
    if(owner===undefined)continue
    const s=sources[owner]
    groups[owner].push({text:phrase,start:Math.max(start,s.start),end:Math.min(end,s.end,speech.duration)})
  }
  return groups
}

// Prefer a phrase already in the proposed line; otherwise follow the sample
// nearest the visual change. Join adjacent single-character ASR tokens only.
function anchor(words,at,line){
  words.sort((a,b)=>a.start-b.start)
  let best,score=-Infinity
  for(let i=0;i<words.length;i++){
    let {text:phrase,start,end}=words[i]
    if(/^\p{Script=Han}$/u.test(phrase)){
      for(const next of words.slice(i+1,i+4)){
        if(next.start-end>.22||next.start<end||!/^\p{Script=Han}$/u.test(next.text))break
        // Never re-match a suffix as a separate word (按下 ≠ 一下).
        phrase+=next.text;end=next.end;i++
      }
    }
    // The timestamp belongs to a token, never to an inferred syllable inside it.
    const excerpt=limit(phrase,/\p{Script=Han}/u.test(phrase)?8:18)
    const distance=Math.max(0,start-at,at-end)
    const rank=(line.includes(excerpt)?maxStudySeconds+1:0)+Math.min(.4,end-start)-distance
    if(rank>score){best={text:excerpt,start,end};score=rank}
  }
  return best
}

function shotDraft(beat,source,words,i,weak){
  const {start,end,role,at}=source
  const move=beat.motion==='move',short=end-start<1.5
  const layout=['heading-first','top'].includes(beat.layout)||(!beat.layout&&source.band==='下部')?'top':'bottom'
  const heading=text(beat.heading,20)||limit(role,20)
  const line=text(beat.detail,54)
  const action=text(beat.adapt,54)||(move?'让主体从画面一侧移入，停在想展示的细节上。':'固定机位，留出一处可以和前后镜比较的细节。')
  const speech=anchor(words,at??start,line||action)
  const detail=line||limit(speech&&!action.includes(speech.text)?`说到「${speech.text}」，${action}`:action,54)
  const phrase=speech?.text||''
  const cue=phrase&&detail.includes(phrase)&&detail.indexOf(phrase)===detail.lastIndexOf(phrase)?phrase:''
  const timing=short?'只留一个动作':move?'让动作停在关键处':'留出看清细节的时间'
  let suggestion=`${weak?'切点待核对。':''}参考 ${+start.toFixed(2)}–${seconds(end)}，${timing}。`
  if(source.band)suggestion+=`${seconds(at)}的取样细节集中在${source.band}。`
  else if(source.change>=.15)suggestion+=`${seconds(at)}的取样与上一张色块差异明显。`
  if(speech){
    source.speech=speech
    const delay=speech.start-start
    const position=delay<.15?'切入就给画面':`先留 ${seconds(delay)}，再${move?'把动作落到这个词上':'亮出重点'}`
    suggestion+=`原音 ${seconds(speech.start)}「${phrase}」，${position}。`
    if(!cue)suggestion+='请从新口播中另选只出现一次的短语。'
  }
  if(line&&action!==line)suggestion+=action
  const nearChange=source.change>=.15&&speech&&speech.start<=at+.25&&speech.end>=at-.25
  const hit=!!cue&&(move||short||nearChange||['result','test','compare'].includes(beat.kind))
  return {id:`b${i+1}`,heading,detail,cue,hit,layout,suggestion,source}
}

export function voiceDraft(study,mode){
  if(mode!=='local'&&mode!=='director')fail()
  const plan=study?.[mode]
  if(!plan)fail('stale')
  const sources=windows(study,plan.beats)
  const groups=wordWindows(study.speech,sources)
  const weak=mode==='local'&&(plan.weak===true||study.weak===true)
  const shots=sources.map((s,i)=>shotDraft(plan.beats[i],s,groups[i],i,weak))
  const heard=shots.some(s=>s.source.speech)
  return {shots,weak,heard,hasSpeech:heard}
}
