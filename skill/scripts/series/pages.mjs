import { spawnSync } from 'node:child_process'
import { structure } from './compose.mjs'

// For posters with a flat margin: find the longest continuous picture band.
// This measures geometric order, not the words or identities in the image.
const w=108, h=135
export function poster(rgb) {
  if (rgb.length!==w*h*3) throw Error('参考页像素不完整')
  const at=(x,y,c)=>rgb[(y*w+x)*3+c]
  const channels=[0,1,2]
  const border=channels.map(c=>{
    const sides=[]
    for(let y=0;y<h;y++) sides.push(at(1,y,c),at(w-2,y,c))
    return sides.sort((a,b)=>a-b)[h]
  })
  const delta=(x,y)=>Math.max(...channels.map(c=>Math.abs(at(x,y,c)-border[c])))
  let flat=0,start=0,top=0,height=0
  for(let y=0;y<h;y++) {
    for(const x of [1,w-2]) if(delta(x,y)<12) flat++
    let area=0
    for(let x=0;x<w;x++) if(delta(x,y)>12) area++
    if(area<w*.24) start=y+1
    if(y-start+1>height) { top=start; height=y-start+1 }
  }
  const center=(top+height/2)/h
  const reliable=flat>h*1.4 && height>h*.23 && height<h*.8 && Math.abs(center-.47)>.025
  return {background:'#'+Buffer.from(border).toString('hex'),layout:reliable?(center>.47?'heading-first':'image-first'):null}
}

export function measurePages(pages, load) {
  if (!Array.isArray(pages)||pages.length<2||pages.length>16) throw Error('请按阅读顺序给 2–16 张参考页')
  let frames=0
  const layouts=[]
  const shots=pages.map((item,i)=>{
    const ref=typeof item==='string'?{file:item}:item
    const {bytes,photo}=load(ref.file)
    const result=spawnSync('ffmpeg',['-hide_banner','-v','error','-protocol_whitelist','pipe','-f','image2pipe',
      '-c:v',photo.file.endsWith('.png')?'png':'mjpeg','-i','pipe:0','-frames:v','1','-vf',`scale=${w}:${h}:flags=area`,
      '-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{input:bytes,timeout:15000,maxBuffer:256*1024,env:{PATH:process.env.PATH}})
    if(result.status!==0) throw Error(`读不出第 ${i+1} 张参考页，检查图片和本地 ffmpeg`)
    const visual=poster(result.stdout), layout=ref.layout??visual.layout
    if(!['image-first','heading-first'].includes(layout)) throw Error(`第 ${i+1} 页看不准图文先后，请看原图指定 layout：image-first 或 heading-first`)
    layouts.push(layout)
    const hold=ref.seconds??2.5, start=frames
    if(!Number.isFinite(hold)||hold<1||hold>12) throw Error('每页停留时间为 1–12 秒')
    frames+=Math.round(hold*24)
    return {start,end:frames,background:visual.background,camera:{kind:'move'}}
  })
  const grid=structure({source:{frames,fps:24},shots})
  grid.beats.forEach((b,i)=>{b.layout=layouts[i]})
  return grid
}
