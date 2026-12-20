import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import { dirname, join, resolve, sep } from 'node:path'
import { mkdir, readFile, realpath, stat, writeFile, lstat } from 'node:fs/promises'
import { openSeries, saveProject } from '../skill/scripts/series.mjs'
import { board, sha } from '../skill/scripts/series/compose.mjs'
import { sentView } from './sent.js'

const exec = promisify(execFile)
const uuid = str => typeof str==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(str)
const need = condition => { if (!condition) throw Error('系列工程和交片不一致。请从同一版工程重新交片。') }

// Only take files from the registered work area. Never send a user-supplied zip, HTML or path to the browser.
export async function snapshotSeries(film, storage, delivery, videoSha, shots) {
  const src=await realpath(dirname(resolve(delivery.video)))
  const root=await realpath(film.dir)
  need(uuid(delivery.series) && src.startsWith(root+sep) && (await realpath(delivery.video))===join(src,'film.mp4'))
  const checked=async (file,limit)=>{
    const p=join(src,file), info=await stat(p)
    need(await realpath(p)===p && info.isFile() && info.size<=limit)
    return p
  }
  const receipt=JSON.parse(await readFile(await checked('ready.json',65536),'utf8'))
  need(receipt.projectId===delivery.series && receipt.files['film.mp4']===videoSha)
  await checked('film.mp4',512*1024*1024)
  const draft=await readFile(await checked('series.json',1024*1024))
  need(receipt.files['series.json']===sha(draft))
  // The receipt binds series.json, and openSeries verifies every declared photo
  // against its canonical local filename and digest before we repackage it.
  const {doc,bytes,photos,projectId}=openSeries(src)
  need(projectId===receipt.projectId && isDeepStrictEqual(JSON.parse(draft),doc))
  const {timeline,cut}=board(doc)
  need(isDeepStrictEqual(shots.size,timeline.size) && shots.fps===timeline.fps && shots.frames===timeline.frames && shots.shots.length===timeline.shots.length)
  const pages=[]
  for (const [i,b] of doc.beats.entries()) {
    const shot=shots.shots[i],line=timeline.shots[i]
    need(shot.id===b.id && shot.start===line.start && shot.end===line.end && shot.texts.length===cut.shots[i].texts.length)
    need(shot.caption===line.caption && shot.note===b.heading)
    need(shot.texts.every(({text,box,in:start,out},j)=>start===0 && out===b.frames && text===cut.shots[i].texts[j].text && isDeepStrictEqual(box,cut.shots[i].texts[j].box)))
    const path=`exports/${b.id}.png`, png=await readFile(await checked(path,12*1024*1024))
    need(sha(png)===receipt.files[path] && png.subarray(0,8).toString('hex')==='89504e470d0a1a0a' && png.readUInt32BE(16)===1080 && png.readUInt32BE(20)===1350)
    pages.push({id:b.id,heading:b.heading,locked:b.locked,png})
  }
  const key=randomUUID(), dir=join(storage,'series',key)
  await mkdir(dirname(dir),{recursive:true})
  need((await lstat(dirname(dir))).isDirectory())
  await mkdir(dir,{mode:0o700})
  const list=saveProject(dir,doc,bytes,receipt.projectId,photos)
  for (const {id,png} of pages) await writeFile(join(dir,id+'.png'),png,{flag:'wx'})
  await exec('/usr/bin/zip',['-q','-X','project.zip',...list],{cwd:dir,env:{PATH:'/usr/bin:/bin'}})
  await exec('/usr/bin/zip',['-q','-X','pages.zip',...pages.map(p=>p.id+'.png')],{cwd:dir,env:{PATH:'/usr/bin:/bin'}})
  return {key,projectId:receipt.projectId,pages:pages.map(({id,heading,locked})=>({id,heading,locked}))}
}

// A plan is not an action. It only describes delivered text edits for this exact edition.
export function directorPlan(storage,film,version,notes,table,label) {
  if (!uuid(version?.series?.key)) return null
  const base=join(storage,'series',version.series.key)
  const groups=new Map(),answers=[]
  for (const note of notes) {
    if (note.state!=='sent'||note.kind!=='text'||note.version!==version.label||!sentView(note)) continue
    const id=note.shot?.id, page=version.series.pages.find(p=>p.id===id)
    const field=note.text?.id==='t1'?'heading':note.text?.id==='t2'?'detail':null
    const line=table?.shots?.find(s=>s.id===id)?.texts?.find(t=>t.id===note.text?.id)
    if (!page||page.locked||!field||!line||line.text!==note.text.from||!note.text.to?.trim()||groups.get(id)?.[field]!==undefined) {
      return {base,conflict:true}
    }
    groups.set(id,{...groups.get(id),id,[field]:note.text.to})
    answers.push({note:note.id,verdict:'fixed',shots:[id],text:`已同步更新第 ${version.series.pages.indexOf(page)+1} 镜和对应图文。`})
  }
  if (!answers.length) return {base}
  return {base,edits:[...groups.values()],board:{film,label,base:version.label,answers}}
}

export function seriesFile(storage, version, item) {
  const series=version?.series
  if (!uuid(series?.key)) return null
  const dir=join(storage,'series',series.key)
  if (item==='project'||item==='pages') return {path:join(dir,item+'.zip'),type:'application/zip'}
  if (/^b\d+$/.test(item) && series.pages.some(p=>p.id===item)) return {path:join(dir,item+'.png'),type:'image/png'}
  return null
}
