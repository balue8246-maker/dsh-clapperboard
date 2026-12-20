// Local-only Popost bridge. The director supplies the copy; this command never calls a model.
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, lstatSync, realpathSync, rmSync } from 'node:fs'
import { measurePages } from './series/pages.mjs'
import { author, structure, movie, album, page, revise, sha, board } from './series/compose.mjs'

export const version = '4.6.31'
function read(path, max=1024*1024) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > max) throw Error('文件过大或不是普通文件')
  return readFileSync(path)
}
const json = path => JSON.parse(read(path))
const write = (path, data) => writeFileSync(path, Buffer.isBuffer(data)||typeof data==='string' ? data : JSON.stringify(data,null,2)+'\n',{flag:'wx'})

function engine() {
  const pkg = process.env.CB_POPOST_ROOT ? resolve(process.env.CB_POPOST_ROOT,'package.json') : createRequire(import.meta.url).resolve('popost/package.json')
  const spec = json(pkg)
  if(spec.name !== 'popost' || spec.version !== version) throw Error(`需要 Popost ${version}`)
  const cli = join(dirname(pkg),'dist/cli.js')
  return (cwd,...args) => {
    const root=realpathSync(tmpdir()),home=mkdtempSync(join(root,'cb-local-')),owned=lstatSync(home)
    try {
      const measuring=args[1]==='measure'
      const run=spawnSync(process.execPath,[cli,...args],{cwd:measuring?home:cwd,timeout:600000,maxBuffer:8*1024*1024,encoding:'utf8',
        env:{HOME:home,PATH:process.env.PATH,LANG:'en_US.UTF-8',POPOST_NO_UPDATE_CHECK:'1',POPOST_VIDEO_WORK:home}})
      if (run.error) throw run.error
      if (run.status) throw Error(`Popost ${args.slice(0,2).join(' ')}：${(run.stdout+run.stderr).slice(0,1500)}`)
      if (measuring) return JSON.parse(read(join(home,'measure.json'),16*1024*1024))
      return JSON.parse(run.stdout)
    } finally {
      const current=lstatSync(home,{throwIfNoEntry:false})
      if (current?.isDirectory() && current.dev===owned.dev && current.ino===owned.ino && realpathSync(home)===home && dirname(home)===root) rmSync(home,{recursive:true})
    }
  }
}

const photoLimit=32*1024*1024, extraLimit=96*1024*1024
function describePhoto(bytes, name='product') {
  if(!Buffer.isBuffer(bytes) || bytes.length>photoLimit) throw Error('请用不超过 32 MB 的商品图')
  const ext=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':bytes.subarray(0,3).toString('hex')==='ffd8ff'?'jpg':null
  if(!ext) throw Error('请用 PNG 或 JPEG 商品图')
  return {file:`assets/${name}.${ext}`,sha256:sha(bytes)}
}

function asset(path) {
  if (typeof path!=='string'||/^[a-z]+:/i.test(path)) throw Error('请用本机的图片文件')
  const bytes=read(path,photoLimit)
  return {bytes,photo:describePhoto(bytes)}
}

// A complete replacement map. Never take asset paths or hashes from the caller.
export function attachPhotos(doc, photos={}) {
  if (!photos || typeof photos!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(photos))) throw Error('逐镜商品图格式不对')
  const next=structuredClone(doc)
  delete next.photos
  let remaining=extraLimit
  for (const [id,bytes] of Object.entries(photos)) {
    if (!doc.beats.some((b,i)=>b.id===id && id===`b${i+1}`)) throw Error('商品图和镜头不对应')
    const photo=describePhoto(bytes,`product-${id}`)
    if ((remaining-=bytes.length)<0) throw Error('逐镜商品图合计不能超过 96 MB')
    next.photos??={}
    next.photos[id]=photo
  }
  return next
}

function projectPhoto(dir, expected, name='product', remaining=photoLimit) {
  if (!['png','jpg'].some(ext=>expected?.file===`assets/${name}.${ext}`)) throw Error('不是可识别的系列工程')
  const bytes=read(join(dir,expected.file),Math.min(photoLimit,remaining))
  const photo=describePhoto(bytes,name)
  if (!isDeepStrictEqual(photo,expected)) throw Error('商品原图已变化，请另建商品版本')
  return {bytes,photo}
}

// Reconstruct trusted fields only. Never render imported HTML, scene scripts or paths in an untrusted project.
export function openSeries(dir) {
  const s=json(join(dir,'series.json'))
  if (s.schema!=='clapperboard.series/1') throw Error('不是可识别的系列工程')
  for (const child of ['assets','pages']) if(!lstatSync(join(dir,child)).isDirectory()) throw Error('素材和图文必须是工程内的目录')
  const {bytes,photo}=projectPhoto(dir,s.photo)
  let frames=0
  const shots=s.beats.map(b=>({start:frames,end:frames+=b.frames,background:b.background,camera:{kind:b.motion}}))
  const grid=structure({source:{fps:s.fps,frames},shots,boundaries:s.beats.slice(1).map(b=>({kind:b.transition}))})
  grid.beats.forEach((b,i)=>{
    const layout=s.beats[i].layout
    if (['heading-first','image-first'].includes(layout)) b.layout=layout
  })
  const doc=author(grid,{...s,lines:s.beats},photo), photos={}
  let remaining=extraLimit
  doc.beats.forEach((b,i)=>{
    b.locked=s.beats[i].locked===true
    if (!s.photos?.[b.id]) return
    const item=projectPhoto(dir,s.photos[b.id],`product-${b.id}`,remaining)
    remaining-=item.bytes.length
    photos[b.id]=item.bytes
    doc.photos??={}
    doc.photos[b.id]=item.photo
  })
  if (!isDeepStrictEqual(doc,s)) throw Error('系列结构已经变化，不能直接覆盖')
  const manifest=json(join(dir,'social-studio-project.json')),projectId=manifest.projectId
  if (!isDeepStrictEqual(movie(doc),json(join(dir,'video.json'))) || !isDeepStrictEqual(album(doc,projectId),manifest) ||
      read(join(dir,'design.md')).toString()!==doc.name+'\n' || doc.beats.some((b,i)=>read(join(dir,`pages/${b.id}.html`)).toString()!==page(doc,i))) {
    throw Error('视频轨道或图文页在外部改过，与系列原稿不一致。请保留改稿，先核对差异再重做。')
  }
  return {doc,bytes,projectId,photos}
}

export function saveProject(dir, doc, bytes, projectId, photos={}) {
  if (doc.beats.some((b,i)=>b.id!==`b${i+1}`) || !isDeepStrictEqual(describePhoto(bytes),doc.photo) ||
      !isDeepStrictEqual(attachPhotos(doc,photos).photos,doc.photos)) throw Error('镜头或商品原图和工程不一致')
  mkdirSync(join(dir,'assets'));mkdirSync(join(dir,'pages'))
  write(join(dir,doc.photo.file),bytes)
  const assets=[doc.photo.file]
  for (const [id,photo] of Object.entries(doc.photos??{})) {
    write(join(dir,photo.file),photos[id])
    assets.push(photo.file)
  }
  write(join(dir,'series.json'),doc)
  write(join(dir,'video.json'),movie(doc))
  write(join(dir,'social-studio-project.json'),album(doc,projectId))
  write(join(dir,'design.md'),doc.name+'\n')
  doc.beats.forEach(({id},i)=>write(join(dir,`pages/${id}.html`),page(doc,i)))
  return ['series.json','video.json','social-studio-project.json','design.md',...assets,...doc.beats.map(b=>`pages/${b.id}.html`)]
}

export function render(dir, doc, bytes, run, photos={}) {
  const projectId=randomUUID()
  saveProject(dir, doc, bytes, projectId, photos)
  const check=run(dir,'video','check','.')
  if (check.ok!==true) throw Error('视频工程检查不通过')
  const pages=run(dir,'render','--dir','.','--page',doc.beats.map(b=>b.id).join(','))
  if (!pages.ok) throw Error('图文渲染未完成')
  const video=run(dir,'video','render','.','--out','film.mp4','--cloud','off')
  if (!video.ok) throw Error('视频渲染未完成')
  const files=['series.json','film.mp4',...doc.beats.map(({id})=>`exports/${id}.png`)]
  const output={engine:`Popost ${version}`,projectId,files:Object.fromEntries(files.map(f=>[f,sha(read(join(dir,f),512*1024*1024))]))}
  write(join(dir,'ready.json'),output)
  return output
}

export function delivery(dir, {label,film,base,say,answers}) {
  const {doc,projectId}=openSeries(dir)
  const {timeline,cut}=board(doc)
  const receipt=json(join(dir,'ready.json'))
  if(receipt.projectId!==projectId || receipt.files['series.json']!==sha(read(join(dir,'series.json')))) throw Error('工程和成品不同版，请重新渲染')
  const at=name=>resolve(dir,name)
  write(at('timeline.json'),timeline)
  write(at('cut.json'),cut)
  write(at('delivery.json'),{film,label,base,answers,series:projectId,video:at('film.mp4'),timeline:at('timeline.json'),cut:at('cut.json'),
    say:say||`《${doc.name}》：${doc.beats.length} 镜短片和 ${doc.beats.length} 页图文。`,
    gates:[{name:'Popost',ok:true,line:'视频工程检查通过，图文和视频已渲染。'}]})
  return at('delivery.json')
}

export function measureReference(reference) {
  if (Array.isArray(reference)) return measurePages(reference,asset)
  if (typeof reference!=='string'||/^[a-z]+:/i.test(reference)) throw Error('请先提供有权使用的本机参考文件，不会把链接发给外部服务')
  const path=resolve(reference)
  if (!lstatSync(path).isFile() || !/\.(mov|mp4|m4v)$/i.test(path)) throw Error('请用本机的短视频作为参考')
  return structure(engine()(tmpdir(),'video','measure',path,'--out','measure.json'))
}

export function build(request, destination, run=engine()) {
  const dir=resolve(destination)
  let doc,bytes,photos={}
  if(request.base) {
    if (request.reference) throw Error('重用工程时不能同时指定新参考')
    const src=openSeries(request.base)
    bytes=src.bytes;photos=src.photos
    if (request.edits) {
      if (request.copy||request.image) throw Error('改文案和换商品请分开操作')
      doc=revise(src.doc,request.edits)
    } else if (request.image) {
      if (!request.copy) throw Error('换商品时需要全部新文案')
      const next=asset(request.image)
      bytes=next.bytes;photos={}
      doc=author(src.doc,request.copy,next.photo)
    } else doc=request.copy ? attachPhotos(author(src.doc,request.copy,src.doc.photo),photos) : src.doc
  } else {
    const src=asset(request.image)
    doc=author(measureReference(request.reference),request.copy,src.photo);bytes=src.bytes
    if(request.edits) doc=revise(doc,request.edits)
  }
  // Every run owns a new directory. A partial render never has a ready receipt.
  mkdirSync(dir,{mode:0o700})
  const result=render(dir,doc,bytes,run,photos)
  if (request.board) result.delivery=delivery(dir,request.board)
  return result
}

// A batch is a new set of independent children, never an in-place rewrite of the source edition.
export function batch({base,variants,retry},destination,make=build) {
  if (!base || !Array.isArray(variants) || variants.length<1 || variants.length>20) throw Error('需要原版工程和 1–20 份变体')
  const ids=variants.map(v=>v.id)
  if(ids.some(id=>typeof id!=='string'||!/^[a-z][a-z0-9_-]{0,39}$/.test(id)) || new Set(ids).size!==ids.length) throw Error('每份变体需要不同的英文小写代号')
  const source=sha(read(join(base,'series.json')))
  if (retry!==undefined) {
    const previous=json(join(retry,'batch.json'))
    if (previous.source!==source) throw Error('补跑必须用同一份原版工程')
    const failed=previous.results.filter(item=>item.ok===false).map(item=>item.id)
    variants=variants.filter(item=>failed.includes(item.id))
    if (!variants.length || variants.length!==failed.length) throw Error('请给出上批所有失败项的修正版，不会重跑成功项')
  }
  const dir=resolve(destination)
  mkdirSync(dir,{mode:0o700})
  const results=[]
  for (const {id,copy,image,board} of variants) {
    try {
      if (!copy) throw Error('请写全这款的文案')
      const output=make({base,copy,image,board},join(dir,id))
      results.push({id,ok:true,name:copy.name,language:copy.language,newPhoto:!!image,projectId:output.projectId,delivery:output.delivery})
    } catch (e) { results.push({id,ok:false,error:e.message}) }
  }
  const failed=results.filter(v=>!v.ok).map(v=>v.id)
  const result={ok:!failed.length,source,results,failed}
  write(join(dir,'batch.json'),result)
  return result
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const [, , request, out]=process.argv
    if (!request || !out) throw Error('series.mjs <request.json> <new-directory>')
    if(request==='--measure') console.log(JSON.stringify(measureReference(/\.json$/i.test(out)?json(out).reference:out)))
    else {
      const plan=json(request)
      const outcome=plan.variants ? batch(plan,out) : build(plan,out)
      console.log(JSON.stringify(outcome))
      if (outcome.ok===false) process.exitCode=2
    }
  } catch (e) { console.error(e.message);process.exitCode=1 }
}
