// A short, user-initiated export on the board. No prompts, arbitrary paths or remote fetches.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { realpath, mkdtemp, mkdir, lstat, readFile, writeFile, rm } from 'node:fs/promises'
import { isId } from './store.js'
import { publishDelivery } from './publish.js'
import { seriesFile } from './series.js'
import { openSeries, saveProject, attachPhotos, version as engineVersion } from '../skill/scripts/series.mjs'
import { currentStudy } from './study.js'
import { studyGrid } from './study-plan.js'
import { author, revise, sha, structure } from '../skill/scripts/series/compose.mjs'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('../skill/scripts/series.mjs', import.meta.url))
const working = new Set()
const bad = (error='bad_series') => ({error})
const starter = () => structure({source:{fps:24,frames:120},shots:[
  {start:0,end:60,background:'#f6eedc',camera:{kind:'move'}},
  {start:60,end:120,background:'#133c32'}]})

function getSource(store, film, version) {
  const file = seriesFile(store.filmDir(film), version, 'project')
  if (!file) throw Error('not_series')
  const src = openSeries(dirname(file.path))
  if (src.projectId !== version.series.projectId) throw Error('mismatch')
  return src
}

export function seriesCopy(store, film, version) {
  const {doc} = getSource(store,film,version)
  return {name:doc.name,language:doc.language,lines:doc.beats.map(({heading,detail,locked,cue})=>({heading,detail,locked,...(cue?{cue}:{})}))}
}

function photoData(s) {
  if (typeof s!=='string' || s.length>8*1024*1024 || !/^data:image\/(jpeg|png);base64,/.test(s)) return null
  const bytes=Buffer.from(s.slice(s.indexOf(',')+1),'base64')
  if (bytes.length<24) return null
  const ext=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':bytes.subarray(0,3).toString('hex')==='ffd8ff'?'jpg':null
  if (!ext) return null
  return {bytes,photo:{file:`assets/product.${ext}`,sha256:sha(bytes)}}
}

export function prepareLocal(src, body, ref=null) {
  if (body.edits!==undefined) {
    if (!src || body.copy!==undefined || body.image!==undefined || body.reference || body.photos) throw Error('bad_edit')
    const branching=Array.isArray(body.openings) && body.openings.length===2
    const doc=branching && Array.isArray(body.edits) && !body.edits.length ? src.doc : revise(src.doc,body.edits)
    if (JSON.stringify(doc)===JSON.stringify(src.doc)) {
      if(!branching)throw Error('unchanged')
      return src
    }
    return {doc,bytes:src.bytes,photos:src.photos}
  }
  // New product, not an implicit way to bypass locks on the current item.
  const asset=photoData(body.image)
  if (!asset || (!body.reference && src && asset.photo.sha256===src.doc.photo.sha256)) throw Error('bad_photo')
  let grid=src?.doc || starter()
  if(body.reference){
    const {rev,mode}=body.reference
    if(!ref||ref.rev!==rev||!['local','director'].includes(mode)||!ref[mode])throw Error('stale')
    const plan=ref[mode]
    if(mode==='local'&&plan.weak)throw Error('bad_evidence')
    grid=studyGrid(ref,plan)
  }
  const doc=author(grid,body.copy,asset.photo)
  const photos={}
  for(const [id,data] of Object.entries(body.photos||{})){
    if(!doc.beats.some(b=>b.id===id)||id==='b1')throw Error('bad_target')
    const next=photoData(data)
    if(!next)throw Error('bad_photo')
    photos[id]=next.bytes
  }
  return {doc:Object.keys(photos).length?attachPhotos(doc,photos):doc,bytes:asset.bytes,photos}
}

/** Popost comes from npm when the plugin is installed. A copy put in place some other way may not have it. */
export async function hasEngine(from=script) {
  try { return JSON.parse(await readFile(createRequire(from).resolve('popost/package.json'),'utf8')).version===engineVersion }
  catch { return false }
}
// What is missing decides what he has to do, so it must not all read as 「check Chrome and FFmpeg」.
const lacks = code => Object.assign(Error(code),{lacks:code})
export const makeError = e => bad(e?.lacks || (e?.code==='ENOENT' && String(e.syscall).startsWith('spawn') ? 'series_node' : 'series_failed'))

async function runLocal(root) {
  if (!await hasEngine()) throw lacks('series_engine')
  // Never block the Host on Chromium/FFmpeg. No session credentials or caller-supplied flags.
  const env={HOME:root,PATH:[process.env.PATH,'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].filter(Boolean).join(':'),LANG:'en_US.UTF-8'}
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE='1'
  await exec(process.versions.electron?'node':process.execPath,[script,join(root,'plan.json'),join(root,'out')],
    {env,cwd:root,timeout:600000,maxBuffer:1024*1024})
}

// Preflight all three cuts before committing any. Only the first beat varies;
// the reference, the product, later photos and locked beats are the same.
export function openingCuts(material, openings) {
  if(openings===undefined)return [material]
  if(!Array.isArray(openings) || openings.length!==2)throw Error('bad_openings')
  const first=material.doc.beats[0]
  if(first.locked)throw Error('locked')
  const seen=new Set([JSON.stringify([first.heading,first.detail])])
  return [material,...openings.map(line=>{
    if(!line || typeof line!=='object' || Object.keys(line).some(k=>!['heading','detail','cue'].includes(k)) ||
      typeof line.heading!=='string' || typeof line.detail!=='string' || ('cue' in line && typeof line.cue!=='string'))throw Error('bad_opening')
    const change={id:first.id,heading:line.heading,detail:line.detail}
    if(first.cue || line.cue)change.cue=line.cue||''
    const doc=revise(material.doc,[change]), head=doc.beats[0]
    const key=JSON.stringify([head.heading,head.detail])
    if(seen.has(key))throw Error('duplicate_opening')
    seen.add(key)
    return {...material,doc}
  })]
}

// A changed film head cancels the remaining renders. Keep already committed cuts
// available, never retry them implicitly. A saved A can be reused without rendering.
export async function renderCuts({cuts,versions,base,reuse,head}, render) {
  let n=versions.length+1, last
  const labels=[]
  const used=new Set(versions.map(v=>v.label.toLowerCase()))
  const partial=error=>labels.length ? {...last,openingsMade:labels.length,openingLabels:labels,partial:true,stopped:error.error} : error
  for(const [index,cut] of cuts.entries()){
    if(index===0 && reuse){
      labels.push(base.label);last={ok:true,label:base.label};continue
    }
    let label
    do {label='v'+String(n++).padStart(2,'0')} while(used.has(label))
    let result
    try{ result=await render(cut,{head,label,variant:index>0,base:index===0?base?.label:labels[0]}) }
    catch{return partial(bad('series_failed'))}
    if(!result?.ok)return partial(result?.error?result:bad('series_failed'))
    labels.push(label);used.add(label);head=label;last=result
  }
  return cuts.length===1?last:{...last,openingsMade:labels.length,openingLabels:labels}
}

export async function makeLocal(store, body, run=runLocal) {
  const film=body?.film
  if (!isId(film) || !('head' in body) || (body.base!=null && !isId(body.base))) return bad()
  if (working.has(film) || working.size>=2) return bad('series_busy')
  working.add(film)
  try {
    const row=await store.getFilm(film)
    if (!row || row.state==='archived') return bad('no_film')
    const versions=await store.readVersions(film), last=versions.at(-1)
    const base=versions.find(v=>v.label===body.base)
    if ((last?.label??null)!==body.head || (last && !base?.series) || (!last && body.base!=null)) return bad('stale')
    let src,material,cuts
    try { if (base) src=getSource(store,film,base) } catch { return bad('series_source') }
    const ref=body.reference?await currentStudy(store,film):null
    try {
      material=prepareLocal(src,body,ref)
      if(body.openings && body.edits && src?.doc.beats[0].locked)throw Error('locked')
      cuts=openingCuts(material,body.openings)
    } catch (e) { return bad(e.message==='stale'?'stale':e.message==='bad_photo'?'series_photo':'bad_series') }
    return await renderCuts({cuts,versions,base,reuse:src===material,head:body.head},async(cut,opts)=>{
      const parent=opts.base && (opts.base===base?.label?base:(await store.readVersions(film)).find(v=>v.label===opts.base))
      if(opts.base&&!parent?.series?.key)return bad('stale')
      const visualChanges=opts.variant?['b1']:body.image?null:body.edits?.filter(e=>'cue' in e).map(e=>e.id)||[]
      return renderOne(store,body,cut,run,{film,label:opts.label,base:opts.base},opts.head,parent?.series?.key,visualChanges)
    })
  } catch {return bad('series_failed')}
  finally {working.delete(film)}
}

async function renderOne(store,body,material,run,board,head,baseKey,visualChanges){
  let temp,root,owned
  try {
    temp=await realpath(tmpdir())
    root=await mkdtemp(join(temp,'cb-export-'));owned=await lstat(root)
    const seed=join(root,'source')
    await mkdir(seed,{mode:0o700})
    saveProject(seed,material.doc,material.bytes,randomUUID(),material.photos)
    await writeFile(join(root,'plan.json'),JSON.stringify({base:seed,board}),{flag:'wx',mode:0o600})
    await run(root)
    return await publishDelivery(store,board.film,join(root,'out/delivery.json'),null,{head,baseKey,root,
      newVisuals:visualChanges===null,visualChanges,studyRev:body.reference?.rev})
  } catch (e) { return makeError(e) }
  finally {
    if (root && owned) {
      const current=await lstat(root).catch(()=>null)
      if (current?.isDirectory() && owned.dev===current.dev && owned.ino===current.ino && dirname(root)===temp && await realpath(root)===root)
        await rm(root,{recursive:true}).catch(()=>{})
    }
  }
}
