// One semantic beat is addressable as a shot, a page and two independent text layers.
// Only keep the reference's structure: never embed the reference itself or its sound.
import { createHash } from 'node:crypto'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const requireThat = (ok, msg) => { if (!ok) throw new Error(msg) }
const colour = s => typeof s === 'string' && /^#[a-f0-9]{6}$/i.test(s)
const span = s => [...s].reduce((a,c) => a + (c.charCodeAt(0) < 128 ? 0.58 : 1), 0)
function line(value, max, field) {
  requireThat(typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value) && span(value) <= max,
    `${field}要写成一行，最多约 ${max} 个汉字`)
  return value.trim()
}

// A reading estimate, not an audio timestamp. Keep a short hold at the end so
// that even a one-character payoff is visible before the next cut.
function readingWeight(s) {
  let units=0
  for (const c of s) {
    if (/\s/u.test(c)) units+=2
    else if (/[.!?。！？；;]/u.test(c)) units+=10
    else if (/\p{P}/u.test(c)) units+=5
    else if (!/[\p{M}\p{Cf}]/u.test(c)) units+=/[a-z]/i.test(c)?4:10
  }
  return units
}

export function cueTiming({detail,frames,cue}) {
  if (cue===undefined || cue==='') return null
  requireThat(typeof cue==='string' && cue.trim() && cue===cue.trim() && cue.isWellFormed(), '触发短语要用说明中的连续原文')
  const at=detail.indexOf(cue)
  requireThat(at>=0 && at===detail.lastIndexOf(cue), '触发短语必须在本镜说明中恰好出现一次，请重选或清空短语')
  const prefix=detail.slice(0,at)
  const frame=Math.round(frames*.84*readingWeight(prefix)/Math.max(1,readingWeight(detail)))
  // Popost span endpoints count Unicode code points, not UTF-16 offsets.
  const from=[...prefix].length
  return {frame,from,to:from+[...cue].length,estimated:true}
}

function setCue(beat,cue) {
  if (cue===undefined || cue==='') delete beat.cue
  else beat.cue=cue
  cueTiming(beat)
  return beat
}

export function structure({ source, shots, boundaries }) {
  const { fps, frames } = source
  requireThat(Number.isInteger(fps) && fps > 0 && fps <= 60 && Number.isInteger(frames) && frames <= fps*120,
    '目前只支持两分钟以内、整数帧率的短片')
  requireThat(shots.length >= 2 && shots.length <= 16, `识别出 ${shots.length} 镜，这一版需要 2–16 镜`)
  let cursor = 0
  const beats = shots.map(({start, end, background, camera}, i) => {
    requireThat(start === cursor && Number.isInteger(end) && end-start >= 8, `第 ${i+1} 镜太短或时间不连续`)
    cursor = end
    const seam = boundaries?.[i-1]
    return { id:`b${i+1}`, frames:end-start, background:colour(background) ? background : '#f6eedc',
      motion:camera?.kind === 'move' ? 'move' : 'still',
      transition:i && ['fade','dissolve','wipe','slide'].includes(seam?.kind) ? seam.kind : 'cut' }
  })
  requireThat(cursor === frames, '参考片时长与分镜不符')
  return {fps, beats}
}

export function author(grid, copy, photo) {
  const {name, language, lines} = copy
  requireThat(['zh','en'].includes(language), '要注明文案语言 zh 或 en')
  requireThat(Array.isArray(lines) && lines.length === grid.beats.length, `需要为 ${grid.beats.length} 镜各写一条标题和说明`)
  return { schema:'clapperboard.series/1', name:line(name,15,'品名'), language, photo, fps:grid.fps,
    beats:grid.beats.map((b,i) => setCue({ ...b, heading:line(lines[i]?.heading,15,`第 ${i+1} 镜标题`),
      detail:line(lines[i]?.detail,24,`第 ${i+1} 镜说明`), locked:false },lines[i].cue)) }
}

// Locks are scoped to one edition. A new product or language must supply ALL copy, not inherit old claims.
export function revise(source, edits) {
  const next = structuredClone(source)
  requireThat(Array.isArray(edits) && edits.length && new Set(edits.map(e=>e.id)).size === edits.length, '请按镜头合并修改')
  for (const edit of edits) {
    const b = next.beats.find(item => item.id === edit.id)
    requireThat(b && Object.keys(edit).length > 1 && Object.keys(edit).every(k=>['id','heading','detail','cue','locked'].includes(k)), '修改目标或字段不对')
    requireThat(!b.locked || (edit.locked === false && Object.keys(edit).length === 2), '这一镜和对应图文已锁定，先单独解锁')
    if ('heading' in edit) b.heading = line(edit.heading,15,'标题')
    if ('detail' in edit) b.detail = line(edit.detail,24,'说明')
    if ('cue' in edit) requireThat(typeof edit.cue==='string','触发短语要用说明中的连续原文')
    setCue(b,'cue' in edit ? edit.cue : b.cue)
    if ('locked' in edit) {
      requireThat(typeof edit.locked === 'boolean', '锁定状态无效')
      b.locked = edit.locked
    }
  }
  return next
}

function ink(bg) {
  const [r,g,b]=bg.slice(1).match(/../g).map(s=>parseInt(s,16))
  return r*.299+g*.587+b*.114 > 146 ? '#16372e' : '#fff5df'
}
const folio = (i,n) => [i+1,n].map(k=>String(k).padStart(2,'0')).join('  /  ')
const fit = (s,max,width) => Math.min(max, Math.floor(width / span(s)))

// Keep overrides on the edition, not on the reusable timing/layout grid. A new
// product authored from this grid cannot accidentally inherit the old photos.
function products({photo,photos={},beats}) {
  const items=[{id:'product',...photo}]
  for (const {id} of beats) if (photos[id]) items.push({id:`product-${id}`,...photos[id]})
  return items
}

// The image arrives at its largest crop on the same frame as the type accent.
// Drop empty intervals on very short shots and when the first word is cued.
function focus(window,frame,last,intro,moving) {
  const peak=window(.91,.49), moves=[]
  let from=0
  const step=(to,box,ease)=>{
    if (to<=from) return
    moves.push({from,to,box,ease})
    from=to
  }
  step(frame-intro,window(.77,.504),'in-out')
  step(frame,peak,'out')
  step(Math.min(frame+intro,last),window(.85,.494),'in-out')
  if (moving) step(last,window(.88,.493),'out')
  return {box:frame ? window(moving ? .66 : .81,.5) : peak,moves}
}

export function movie(doc) {
  const {name,beats,photos={},fps}=doc
  const tracks=[]
  const segments=beats.map(({id,frames,heading,detail,background,transition,motion,layout},i) => {
    const color=ink(background), segment={id,frames,base:{color:background}}
    if (i && transition !== 'cut') segment.in={transition,frames:Math.min(8, Math.floor(Math.min(frames,beats[i-1].frames)/3))}
    const during={segment:id}, intro=Math.max(2, Math.floor(Math.min(fps*.45, frames/3)))
    const add = (part, data) => tracks.push({id:id+'-'+part,during,...data})
    const text = (part,value,top,height,size,weight,enter) => add(part, {type:'text',text:value,
      box:[.056,top,.888,height],style:{size:size/1920,weight,color,align:'center'},z:3,...(enter?{enter}:{})})
    text('name',name,.054,.05,fit(name,50,900),600)
    const imageFirst=layout==='image-first'
    text('heading',heading,imageFirst?.65:.112,.1,fit(heading,112,900),850,{preset:'slide',direction:'up',frames:intro})
    const cue=cueTiming(beats[i])
    if (cue) {
      const {frame,from,to}=cue, box=[.056,.776,.888,.075]
      const style={size:fit(detail,60,840)/1920,weight:500,color,align:'center'}
      // Cut between two non-overlapping text items. No entrance opacity on
      // the payoff: the accented words are already legible on the cue frame.
      if (frame) add('lead',{type:'text',text:[...detail].slice(0,from).join('').trimEnd(),box,style,z:3,
        during:{...during,to:frame},...(frame>=4?{enter:{preset:'type',frames:Math.min(frame-1,intro)}}:{})})
      const accent={from,to,weight:850,color:background,background:{color,padding:.07,radius:.12}}
      add('detail',{type:'text',text:detail,box,style:{...style,spans:[accent]},z:3,during:{...during,from:frame}})
    } else text('detail',detail,.776,.075,fit(detail,56,890),500,{preset:'wipe',frames:intro})
    text('number',folio(i,beats.length),.896,.045,36,550)
    const window = (w,cy) => [(1-w)/2,cy-w*9/32-(imageFirst?.117:0),w,w*9/16]
    const box=window(.85,.494)
    const moves=motion==='move' ? [
      {from:0,to:intro,box:window(.91,.488),ease:'out'},
      {from:intro,to:2*intro,box,ease:'in-out'},
      {from:2*intro,to:frames-1,box:window(.87,.495),ease:'out'}] : undefined
    const {box:startBox,...pose}=cue ? focus(window,cue.frame,frames-1,intro,motion==='move') : {
      box:moves?window(.35,.59):box,...(moves?{moves}:{}),enter:{preset:'fade',frames:Math.min(4,intro)}}
    add('product',{type:'image',material:photos[id]?`product-${id}`:'product',box:startBox,
      ...(imageFirst && photos[id]?{}:{mask:'ellipse'}),fit:'cover',
      ...pose,z:1})
    return segment
  })
  const materials=products(doc).map(({id,file})=>({id,kind:'image',file}))
  return {version:1,canvas:{width:1080,height:1920,fps},materials,segments,tracks}
}

const esc = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function page({name, language, photo, photos={}, beats}, i) {
  const {id,heading,detail,background,layout}=beats[i]
  const layer = (k,value,css) => `<div data-layer-id="${id}.${k}" style="${css}"><span data-slot="${k}">${esc(value)}</span></div>`
  const cover = layout ? layout==='heading-first' : i === 0, x = cover ? 72 : 64
  const crop = cover ? 'left:145px;top:336px;width:790px;height:790px;border-radius:50%'
    : 'left:64px;top:154px;width:952px;height:770px;border-radius:30px'
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0} .post{position:relative;overflow:hidden;width:1080px;height:1350px;background:${background};color:${ink(background)};font:550 42px/1.14 system-ui,sans-serif}
.post>*{position:absolute;white-space:nowrap} img{object-fit:cover;object-position:50% 46%}
</style></head><body><div class="post" data-canvas-width="1080" data-canvas-height="1350">
${layer('name',name,`left:${x}px;top:60px;font-size:40px;font-weight:650`)}
${layer('folio',folio(i,beats.length),`right:${x}px;top:63px;font-size:32px;font-variant-numeric:tabular-nums`)}
<img data-layer-id="${id}.product" src="../${(photos[id]??photo).file}" alt="${esc(name)}" style="${crop}">
${layer('heading',heading,`left:${x}px;top:${cover?156:989}px;width:${1080-2*x}px;text-align:${cover?'center':'left'};font-size:${fit(heading,118,900)}px;font-weight:850;letter-spacing:-.025em`)}
${layer('detail',detail,`left:${x}px;top:${cover?1196:1182}px;width:${1080-2*x}px;text-align:${cover?'center':'left'};font-size:${fit(detail,52,890)}px`)}
</div></body></html>\n`
}

export function album(doc,projectId) {
  const {name,language,beats}=doc
  return {schema:'social-studio-project.v2',version:2,mode:'original',projectId,brief:name,language,platform:null,
    designMd:'design.md',updatedAt:null,revision:1,provider:{channel:'manual',model:null},reviews:{},
    pages:beats.map(({id,heading})=>({id,name:heading,htmlPath:`pages/${id}.html`,width:1080,height:1350})),
    assets:products(doc).map(({id,file,sha256})=>({id,path:file,sha256,kind:'image'})),
    sources:[],fonts:[],concept:{status:'manual',prompt:null,fixture:null}}
}

// Keep the board's shot id, the rendered layer and the page in the same coordinate system.
export function board(doc) {
  const {tracks}=movie(doc)
  let frames=0
  const cut={shots:[]}
  const shots=doc.beats.map(({id,heading,detail,frames:n,locked})=>{
    const start=frames
    frames+=n
    const texts=locked ? [] : ['heading','detail'].map(part=>{
      const {text,box}=tracks.find(t=>t.id===`${id}-${part}`)
      return {text,box}
    })
    cut.shots.push({id,texts,note:heading})
    return {id,start,end:frames,kind:'info',motion:'info',caption:heading+' · '+detail}
  })
  return {timeline:{size:[1080,1920],frames,fps:doc.fps,shots},cut}
}
