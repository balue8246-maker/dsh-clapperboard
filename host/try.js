// The browser only gets to change an edit decision or send bytes. Asset identities,
// durations, audio availability and export paths are always supplied by the host.
import { access, readFile } from 'node:fs/promises'
import { readBody } from './body.js'
import { isId } from './store.js'
import { emptyTry, readTry, saveTry, listTryLooks, saveTryLook, tryReady } from './try-recipes.js'
import { saveTryAsset, tryVideoResponse } from './try-assets.js'
import { renderTry } from './try-render.js'
import { publishTry } from './try-publish.js'
import { withTryWrite } from './try-clean.js'

const sampleFiles=['a','b','c'].map(slot=>new URL(`../samples/try/${slot}.mp4`,import.meta.url))
const hasSamples=()=>Promise.all(sampleFiles.map(file=>access(file))).then(()=>true,()=>false)
const MAX=32*1024*1024
const bad={error:'bad_body'}
// One edit renders at a time on this machine. The same film is already in line (withTryWrite); another film's edit waits here.
let line=Promise.resolve()

export function tryRoutes({store,get,post,json,failResult}){
  const route=fn=>async request=>{
    const q=new URL(request.url).searchParams,id=q.get('film')
    const film=isId(id)&&await store.getFilm(id)
    if(!film||film.state==='archived')return failResult({error:'no_film'})
    const value=await fn(request,id,q)
    if(value instanceof Response)return value
    return value.error?failResult(value):json(200,value)
  }
  get('/api/clapperboard.try',route(async(_,id)=>{
    const [edit,looks,demo]=await Promise.all([readTry(store,id),listTryLooks(store).catch(()=>null),hasSamples()])
    return edit.error?edit:{edit,looks:looks||[],demo,...(!looks?{looksUnavailable:true}:{})}
  }))
  get('/api/clapperboard.try.video',route(async(request,id,q)=>{
    const edit=await readTry(store,id),hash=q.get('asset')
    if(edit.error)return edit
    if(!hash||![...edit.assets,edit.output].some(a=>a?.id===hash))return {error:'no_video'}
    return tryVideoResponse(store,id,hash,request)
  }))
  // Check the active revision twice for expensive operations. Editing in another
  // window during a render must not let the old result replace the new choices.
  const mutate=(path,fn)=>post('/api/clapperboard.try.'+path,route(async(request,id,q)=>{
    const type=request.headers.get('content-type')?.split(';')[0]
    let body
    if(path==='asset'){
      if(type!=='application/octet-stream'||!['0','1','2'].includes(q.get('slot')))return bad
      body={expected:q.get('rev'),slot:Number(q.get('slot')),fresh:q.get('fresh')==='1'}
    }else{
      if(type!=='application/json')return bad
      try{body=JSON.parse((await readBody(request,4096)).toString())}catch{return bad}
    }
    if(typeof body?.expected!=='string')return bad
    return withTryWrite(store,id,async()=>{
      const edit=await readTry(store,id)
      if(edit.error)return edit
      if(edit.rev!==body.expected)return {error:'stale'}
      const save=patch=>saveTry(store,id,{...edit,output:null,...patch,expected:edit.rev})
      return fn({id,edit,body,save,request})
    })
  }))
  mutate('asset',async({id,edit,body,save,request})=>{
    const bytes=await readBody(request,MAX)
    if(!bytes)return {error:'try_too_large'}
    const asset=await saveTryAsset(store,id,bytes)
    if(asset.error)return asset
    // fresh: a new set of clips replaces the old one whole, with its cuts. Otherwise an empty place fills in order, A first.
    const {assets,cuts,picks}=body.fresh?emptyTry():{...edit,assets:edit.assets.slice()}
    assets[assets[body.slot]?body.slot:assets.findIndex(a=>!a)]=asset
    return save({assets,cuts,picks})
  })
  mutate('demo',async({id,edit,save})=>{
    if(edit.assets.some(Boolean))return {error:'stale'}
    if(!await hasSamples())return {error:'no_sample'}
    const assets=await Promise.all(sampleFiles.map(async file=>{
      try{return await saveTryAsset(store,id,await readFile(file))}catch{return {error:'no_sample'}}
    }))
    // Introduce the hoop in profile and cut back under the passing wing. A
    // saved look applied before import must win over these sample-specific cuts.
    return assets.find(a=>a.error)||save(edit.rev?{assets}:{assets,cuts:[0,94/288,135/288,1]})
  })
  mutate('choose',({body,save})=>save({cuts:body.cuts,picks:body.picks}))
  mutate('look',({body,edit})=>saveTryLook(store,{title:body.title,cuts:edit.cuts,picks:edit.picks}))
  mutate('render',async({edit,id,save})=>{
    if(!tryReady(edit))return bad
    const turn=line.then(()=>renderTry(store,id,edit))
    line=turn.catch(()=>{})
    const output=await turn
    return output.error?output:save({output})
  })
  // The combined cut becomes the film's next version. `head` is the newest version he had on screen: one that arrived
  // meanwhile stops it, as everywhere else.
  mutate('publish',({edit,id,body})=>{
    if(!edit.output||!tryReady(edit)||!(body.head===null||isId(body.head)))return bad
    return publishTry(store,id,edit,body.head)
  })
}
