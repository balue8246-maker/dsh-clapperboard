// An edit describes roles, not paths, commands, or guessed seconds. The same
// content id can drive both the voice and picture tracks of a talking-head take.
import { createHash } from 'node:crypto'
import { lstat, realpath, readFile, mkdir, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

export const schema='clapperboard.cuecut/1'
export const maxAsset=24*1024*1024
export const contentId=b=>createHash('sha256').update(b).digest('hex')
export function check(ok,code='voice_invalid') {
  if(!ok)throw Object.assign(new Error(code),{code})
}
const id=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
const media={jpg:'image',png:'image',mp3:'audio',wav:'audio',m4a:'audio',mp4:'video',mov:'video'}
export function extension(b){
  check(Buffer.isBuffer(b) && b.length>=24 && b.length<=maxAsset)
  if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'png'
  if(b[0]===255 && b[1]===216 && b[2]===255)return 'jpg'
  const h=b.toString('latin1',0,12)
  if(h.startsWith('RIFF')&&h.endsWith('WAVE'))return 'wav'
  if(h.startsWith('ID3')||(b[0]===255 && (b[1]&0xe6)===0xe2))return 'mp3'
  if(h.slice(4,8)==='ftyp')return h.endsWith('M4A ')?'m4a':h.endsWith('qt  ')?'mov':'mp4'
  check(false)
}
export async function privateDir(parent,name){
  const dir=join(parent,name)
  await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
  check((await lstat(dir)).isDirectory() && (await realpath(dir))===join(await realpath(parent),name))
  return dir
}
export async function putAsset(root,bytes){
  const ext=extension(bytes),asset=contentId(bytes),dir=await privateDir(root,'assets')
  const path=join(dir,asset+'.'+ext)
  try {await writeFile(path,bytes,{flag:'wx',mode:0o600})}
  catch(e){
    if(e.code!=='EEXIST')throw e
    const file=await lstat(path)
    check(file.isFile() && file.size===bytes.length && contentId(await readFile(path))===asset)
  }
  return {asset,kind:media[ext]}
}
function line(s,max){
  check(typeof s==='string' && s.trim() && s.isWellFormed() && [...s].length<=max && !/[\x00-\x1f\x7f]/.test(s))
  return s.trim()
}
export function planOf({language='auto',music=null,shots}){
  check(['auto','zh','en'].includes(language) && (music===null||id(music)))
  check(Array.isArray(shots)&&shots.length>=2&&shots.length<=8)
  return {schema,language,music,shots:shots.map((s,i)=>{
    check(s && s.id===`b${i+1}` && id(s.voice) && id(s.backdrop) && (s.insert==null||id(s.insert)))
    const heading=line(s.heading,20),detail=line(s.detail,54),cue=line(s.cue,24)
    check(detail.includes(cue)&&detail.indexOf(cue)===detail.lastIndexOf(cue))
    check(['top','bottom'].includes(s.layout)&&typeof s.hit==='boolean')
    return {id:s.id,heading,detail,cue,layout:s.layout,hit:s.hit,voice:s.voice,backdrop:s.backdrop,insert:s.insert??null}
  })}
}

// Recheck bytes on every run (including cache hits). No path in a submitted
// document is ever forwarded to FFmpeg, the recognizer or the renderer.
export async function materialize(root,plan){
  const dir=await privateDir(root,'assets'), files=new Map(),verified=new Set()
  for(const f of await readdir(dir)){
    const [sha,ext,...rest]=f.split('.')
    if(!rest.length&&id(sha)&&Object.hasOwn(media,ext))files.set(sha,{path:join(dir,f),ext})
  }
  async function resolve(key,kinds){
    if(!key)return null
    const file=files.get(key)
    check(file && kinds.includes(media[file.ext]))
    if(!verified.has(key)){
      const info=await lstat(file.path)
      check(info.isFile()&&info.size<=maxAsset&&info.nlink===1)
      const buf=await readFile(file.path)
      check(extension(buf)===file.ext && contentId(buf)===key)
      verified.add(key)
    }
    return file.path
  }
  const shots=[]
  for(const s of plan.shots)shots.push({...s,voice:await resolve(s.voice,['audio','video']),
    backdrop:await resolve(s.backdrop,['image','video']),insert:await resolve(s.insert,['image','video'])})
  return {shots,music:await resolve(plan.music,['audio','video']),language:plan.language}
}

// Branches are independent diffs against A (never against the previous branch).
export function branch(plan,changes){
  check(Array.isArray(changes)&&changes.length>0&&new Set(changes.map(x=>x.id)).size===changes.length)
  for(const patch of changes)check(plan.shots.some(b=>b.id===patch.id) && Object.keys(patch).every(k=>Object.hasOwn(plan.shots[0],k)))
  return planOf({...plan,shots:plan.shots.map(s=>({...s,...changes.find(p=>p.id===s.id)}))})
}

// A copied film owns its referenced assets, not other takes or a shared cache.
export async function copyPlan(src,dst,key){
  check(typeof key==='string'&&/^[a-f0-9-]{36}$/.test(key))
  const base=await privateDir(src,'voice'), target=await privateDir(dst,'voice')
  const input=join(base,key+'.json'),info=await lstat(input)
  check(info.isFile()&&info.size<131072)
  const bytes=await readFile(input),plan=planOf(JSON.parse(bytes))
  const {music,shots}=await materialize(base,plan)
  const assets=new Set([music,...shots.flatMap(s=>[s.voice,s.backdrop,s.insert])])
  for(const file of assets)if(file)await putAsset(target,await readFile(file))
  await writeFile(join(target,key+'.json'),bytes,{flag:'wx',mode:0o600})
}
