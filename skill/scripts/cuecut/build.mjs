// Only local, materialized shots enter the build. Neither file names, positions
// in a take nor the music bed are dependencies of an individual rendered shot.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { check, contentId, privateDir } from './plan.mjs'
import { asrVersion, decodeVoice, transcribe, resolveCue } from './align.mjs'
import { renderShot, joinShots } from './render.mjs'

const fps=24, hash=value=>contentId(JSON.stringify(value))
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const maybeStat=path=>lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
const flags=constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK

async function rendererVersion(){
  const files=['./render.mjs','./art.py']
  return hash(await Promise.all(files.map(async name=>contentId(await readFile(new URL(name,import.meta.url))))))
}

async function directory(path){
  const full=resolve(path), actual=await realpath(full)
  // macOS aliases its system temp directories, not project subdirectories.
  check(actual===full || (process.platform==='darwin' && /^\/(tmp|var)\//.test(full) && actual==='/private'+full))
  check((await lstat(actual)).isDirectory())
  return actual
}

async function temporary(parent,run){
  check(await directory(parent)===parent)
  const work=await mkdtemp(join(parent,'.cuecut-')), owned=await lstat(work)
  try { return await run(work) }
  finally {
    const now=await maybeStat(work)
    if(now?.isDirectory() && now.dev===owned.dev && now.ino===owned.ino && dirname(work)===parent && await realpath(work)===work)
      await rm(work,{recursive:true}).catch(()=>{})
  }
}

async function fileHash(path){
  await directory(dirname(path))
  const info=await maybeStat(path)
  check(info?.isFile() && info.size>0 && info.nlink===1)
  const file=await open(path,flags)
  try {
    const opened=await file.stat()
    check(opened.isFile() && opened.dev===info.dev && opened.ino===info.ino)
    const sum=createHash('sha256')
    for await(const chunk of file.createReadStream({autoClose:false}))sum.update(chunk)
    return sum.digest('hex')
  } finally {await file.close()}
}

// An interrupted pair of clip + receipt writes is a miss, never a partial
// hit. All replacement writes originate on the cache's own filesystem.
async function receipt(path,key){
  await directory(dirname(path))
  const stat=await maybeStat(path)
  if(!stat)return null
  check(stat.isFile() && stat.nlink===1)
  if(stat.size>1024*1024)return null
  const file=await open(path,flags)
  try {
    const {value,checksum}=JSON.parse(await file.readFile('utf8'))??{}
    return checksum===hash([key,value])?value:null
  } catch(e){if(e instanceof SyntaxError || e instanceof RangeError)return null;throw e}
  finally {await file.close()}
}

async function publish(path,key,value,clip){
  const cache=dirname(path)
  await temporary(cache,async work=>{
    if(clip){
      const dest=join(cache,key+'.mov'), old=await maybeStat(dest)
      check(!old || (old.isFile() && old.nlink===1))
      const staged=join(work,'clip.mov')
      await copyFile(clip,staged,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE)
      await rename(staged,dest)
    }
    const tmp=join(work,'receipt.json')
    await writeFile(tmp,JSON.stringify({value,checksum:hash([key,value])}),{flag:'wx',mode:0o600})
    await rename(tmp,path)
  })
}

const span=(w,duration)=>typeof w?.text==='string' && w.text.trim() && Number.isFinite(w.start) &&
  Number.isFinite(w.end) && w.start>=0 && w.end>w.start && w.end<=duration
function valid(t){
  return typeof t?.engine==='string' && /^[^/\\\x00-\x1f]{1,128}$/.test(t.engine) &&
    Number.isFinite(t.duration) && t.duration>=.5 && t.duration<=30 && Array.isArray(t.words) && t.words.length>0 &&
    t.words.every((w,i)=>span(w,t.duration) && (!i || t.words[i-1].end<=w.start))
}

async function align(shot,voice,language,version,cache,api){
  // Fast path for unchanged media; remuxed video with identical decoded
  // speech can still reuse transcription. Render keeps the full audio input.
  const media=hash(['audio-v1',api.decodeVoice===decodeVoice,voice]), index=join(cache,media+'.audio.json')
  let audio=await receipt(index,media)
  if(!digest(audio)){
    audio=contentId(await api.decodeVoice(shot.voice))
    check(await fileHash(shot.voice)===voice)
    await publish(index,media,audio)
  }
  const key=hash(['asr-v1',version,language,audio]), path=join(cache,key+'.asr.json')
  let transcript=await receipt(path,key)
  const asrHit=valid(transcript)
  if(!asrHit){
    transcript=await api.transcribe(shot.voice,{language})
    check(valid(transcript) && await fileHash(shot.voice)===voice)
    await publish(path,key,transcript)
  }
  // Always resolve again: a revised cue must match the actual speech.
  const match=await api.resolveCue(transcript,shot.cue)
  check(span(match,transcript.duration))
  const {start,end,text}=match, frames=Math.ceil(transcript.duration*fps)
  return {asrHit,engine:transcript.engine,window:{start,end,text},frames,cueFrame:Math.min(frames-1,Math.round(start*fps))}
}

async function assets({voice,backdrop,insert}){
  return [await fileHash(voice),await fileHash(backdrop),insert?await fileHash(insert):null]
}

async function render(shot,inputs,report,workRoot,cache,api){
  const {key,window,start,end}=report, clip=join(cache,key+'.mov'), path=join(cache,key+'.render.json')
  const sum=await receipt(path,key), old=await maybeStat(clip)
  check(!old || (old.isFile() && old.nlink===1))
  report.renderHit=Boolean(old?.size && digest(sum) && await fileHash(clip)===sum)
  if(!report.renderHit){
    await temporary(workRoot,async work=>{
      const out=join(work,'clip.mov')
      await api.renderShot({shot,window,frames:end-start,fps,out,work})
      check(hash(await assets(shot))===hash(inputs))
      await publish(path,key,await fileHash(out),out)
    })
  }
  return clip
}

export async function buildCut({shots,music,cacheDir,out,language='auto'},overrides={}){
  let current
  try {
    check(Array.isArray(shots) && shots.length>0)
    const parent=await directory(dirname(out)), target=join(parent,basename(out))
    check(!await maybeStat(target))
    const cache=await privateDir(await directory(dirname(cacheDir)),basename(cacheDir))
    check(await directory(cache)===cache)
    if(music)await fileHash(music)
    const api={transcribe,resolveCue,renderShot,joinShots,
      decodeVoice:overrides.transcribe?fileHash:decodeVoice,...overrides}
    const renderer=overrides.renderShot?'injected':await rendererVersion()
    current=shots[0].id
    const model=overrides.asrVersion??asrVersion
    const version=typeof model==='function'?await model():model
    const timeline=[], sources=[], clips=[]
    let frames=0
    for(const shot of shots){
      current=shot.id
      const inputs=await assets(shot)
      const {frames:length,...timing}=await align(shot,inputs[0],language,version,cache,api)
      const start=frames, end=start+length
      check(end<=120*fps)
      const {heading,detail,cue,hit,layout}=shot
      const key=hash(['render-v1',renderer,fps,length,timing.window,inputs,heading,detail,cue,hit,layout])
      timeline.push({id:shot.id,start,end,...timing,key})
      sources.push(inputs)
      frames=end
    }
    // A failed cue or overlong last shot blocks *all* rendering.
    for(const [i,shot] of shots.entries()){
      current=shot.id
      clips.push(await render(shot,sources[i],timeline[i],parent,cache,api))
    }
    current=undefined
    await temporary(parent,async work=>{
      const output=join(work,'cut.mp4')
      await api.joinShots({clips,music,out:output,fps,frames,work})
      const stat=await lstat(output)
      check(stat.isFile() && stat.size>0 && stat.nlink===1 && await directory(work)===work)
      await link(output,target) // atomic, and cannot clobber a racing writer
    })
    return {fps,frames,shots:timeline}
  } catch(e){
    const code=/^[a-z][a-z0-9_]*$/.test(e?.code??'')?e.code:'voice_failed'
    throw Object.assign(new Error(code),{code,shot:current})
  }
}
