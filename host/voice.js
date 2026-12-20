import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, lstat, realpath, readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isId } from './store.js'
import { currentStudy, studyBytes } from './study.js'
import { voiceDraft } from './voice-study.js'
import { publishDelivery } from './publish.js'
import { planOf, privateDir, check, putAsset, maxAsset } from '../skill/scripts/cuecut/plan.mjs'
import { execute } from '../skill/scripts/cuecut/run.mjs'
import { transcribe } from '../skill/scripts/cuecut/align.mjs'

const running=new Set()
const errors=new Set(['voice_silent','voice_model','voice_invalid','voice_unmatched','voice_ambiguous','voice_busy','stale','no_film'])
export function voiceError(e){
  const code=errors.has(e?.code)?e.code:'voice_failed'
  return {error:code+(/^b[1-8]$/.test(e?.shot)?':'+e.shot:'')}
}
async function active(store,film){
  check(isId(film))
  const row=await store.getFilm(film)
  check(row && row.state!=='archived','no_film')
}
async function workspace(store,film){
  await active(store,film)
  const parent=store.filmDir(film)
  await mkdir(parent,{recursive:true,mode:0o700})
  check((await lstat(parent)).isDirectory())
  return privateDir(parent,'voice')
}
async function isolated(film,task){
  check(isId(film))
  check(!running.has(film)&&running.size<2,'voice_busy')
  running.add(film)
  try{
    const root=await mkdtemp(join(await realpath(tmpdir()),'cb-voice-')),owner=await lstat(root)
    try{return await task(root)}finally{
      const now=await lstat(root).catch(()=>null)
      if(now?.isDirectory() && now.ino===owner.ino && now.dev===owner.dev && await realpath(root)===root)
        await rm(root,{recursive:true}).catch(()=>{})
    }
  }finally{running.delete(film)}
}
export async function storeVoiceAsset(store,{film,data}){
  check(isId(film))
  check(typeof data==='string' && data.length<=Math.ceil(maxAsset/3)*4+128)
  const match=/^data:[\w.+\-/]{0,80};base64,/.exec(data)
  check(match)
  const bytes=Buffer.from(data.slice(match[0].length),'base64')
  check(bytes.toString('base64')===data.slice(match[0].length))
  return store.withFilmLock(film,async()=>putAsset(await workspace(store,film),bytes))
}

export async function draftVoice(store,{film,rev,mode},asr=transcribe){
  return isolated(film,async tmp=>{
    await active(store,film)
    const ref=await currentStudy(store,film)
    check(ref && ref.rev===rev,'stale')
    check(['director','local'].includes(mode)&&ref[mode])
    const bytes=studyBytes(ref)
    let speech
    if(bytes){
      const input=join(tmp,'reference.mp4')
      await writeFile(input,bytes,{flag:'wx',mode:0o600})
      try {speech=await asr(input,{language:'auto'})}
      catch(e){if(e.code==='voice_model')throw e} // silent references retain the visual edit
    }
    check((await currentStudy(store,film))?.rev===rev,'stale')
    const draft=voiceDraft({...ref,speech},mode)
    return {...draft,heard:!!(draft.heard||draft.hasSpeech)}
  })
}

async function saved(root,v){
  check(v?.voice && typeof v.voiceKey==='string' && /^[0-9a-f-]{36}$/.test(v.voiceKey))
  const path=join(root,v.voiceKey+'.json'),st=await lstat(path)
  check(st.isFile()&&st.size<=131072)
  const data=JSON.parse(await readFile(path,'utf8'))
  const plan=planOf(data)
  return {...plan,rev:data.rev,mode:data.mode,report:data.report}
}
export async function readVoice(store,film,version){
  const root=await workspace(store,film)
  const plan=await saved(root,version)
  const entries=new Set(await readdir(await privateDir(root,'assets')))
  for(const s of plan.shots)s.voiceKind=entries.has(s.voice+'.mp4')||entries.has(s.voice+'.mov')?'video':'audio'
  return plan
}
export async function makeVoice(store,body,run=execute){
  const {film,head,base,rev,mode}=body
  return isolated(film,async tmp=>{
    const root=await workspace(store,film),versions=await store.readVersions(film)
    const parent=versions.find(v=>v.label===base)
    check(head===(versions.at(-1)?.label??null) && (versions.length?!!parent:base==null),'stale')
    check(typeof rev==='string' && ['director','local'].includes(mode))
    const plan=planOf(body)
    const previous=parent?.voice && body.fresh!==true?await saved(root,parent):null
    if(previous){
      check(previous.rev===rev && previous.mode===mode && previous.shots.length===plan.shots.length,'stale')
    }else{
      const ref=await currentStudy(store,film)
      check(ref && ref.rev===rev && voiceDraft(ref,mode).shots.length===plan.shots.length,'stale')
    }
    const out=join(tmp,'film.mp4')
    const result=await run(root,plan,out)
    const {fps,frames}=result
    const shots=result.shots.map(({id,start,end,window,cueFrame,renderHit,asrHit,key,engine})=>({
      id,start,end,window:{start:window.start,end:window.end,text:window.text},cueFrame,renderHit,asrHit,key,engine
    }))
    const report={fps,frames,shots}
    const voicePlan=randomUUID()
    const json=JSON.stringify({...plan,rev,mode,report})
    check(Buffer.byteLength(json)<131072)
    await writeFile(join(root,voicePlan+'.json'),json,{flag:'wx',mode:0o600})
    const timeline={fps,frames,size:[720,1280],shots:shots.map(({id,start,end},i)=>({
      id,start,end,kind:'voice',motion:'voice',note:plan.shots[i].heading,caption:plan.shots[i].detail
    }))}
    const changed=shots.filter((r,i)=>!previous||previous.music!==plan.music||r.key!==previous.report.shots[i]?.key).map(r=>r.id)
    const reused=shots.filter(s=>s.renderHit).length
    const labels=new Set(versions.map(v=>v.label.toLowerCase()))
    let n=versions.length,label
    do{label='v'+String(++n).padStart(2,'0')}while(labels.has(label))
    const delivery={film,label,base,video:out,timeline:join(tmp,'timeline.json'),
      say:`按口播对齐 ${shots.length} 镜，复用 ${reused} 镜。`,gates:[{name:'Voice',ok:true,line:'已按本地口播时间标记合成。'}]}
    const path=join(tmp,'delivery.json')
    await writeFile(delivery.timeline,JSON.stringify(timeline),{flag:'wx'})
    await writeFile(path,JSON.stringify(delivery),{flag:'wx'})
    const published=await publishDelivery(store,film,path,null,{head,voicePlan,visualChanges:changed,studyRev:previous?null:rev,root:tmp})
    if(!published.ok)return {error:published.error==='stale'?'stale':'voice_failed'}
    return {ok:true,label,report}
  })
}
