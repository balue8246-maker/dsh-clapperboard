import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderShot, joinShots } from '../skill/scripts/cuecut/render.mjs'

const ff = (...args)=>execFileSync('ffmpeg',['-v','error',...args],{timeout:12000,maxBuffer:4000000})
const pcm = path=>ff('-i',path,'-ac','1','-f','s16le','pipe:1')
const tools = ['ffmpeg','ffprobe'].every(cmd=>/\bfd\b/.test(spawnSync(cmd,['-hide_banner','-protocols']).stdout?.toString()))
const shot = {heading:'别急着关灯', detail:'还有一颗星星。', cue:'星星', layout:'top'}
const window = {start:.153, end:.33, text:shot.cue} // frames [4,8)

test('声画按帧对齐，连续视频与整片配乐不因单镜缓存而截断', {skip:!tools}, async t=>{
  const work = mkdtempSync(join(tmpdir(),'cue-cut-'))
  t.after(()=>rmSync(work,{recursive:true,force:true}))
  const path = name=>join(work,name)
  const backdrop=path("静 帧'%.png"), insert=path('近景.jpg'), voice=path('quiet.wav'), music=path('loop.wav')
  const movie=path('host.mp4'), a=path('a.mov'), b=path('b.mov'), out=path('film.mp4')
  ff('-f','lavfi','-i','color=blue:s=128x128','-frames:v','1',backdrop)
  ff('-f','lavfi','-i','color=red:s=128x128','-frames:v','1',insert)
  ff('-f','lavfi','-i','anullsrc=r=48000:d=0.5',voice)
  ff('-f','lavfi','-i','sine=f=440:d=0.1',music)
  ff('-f','lavfi','-i','testsrc2=size=128x224:rate=24:duration=0.55','-f','lavfi','-i','sine=f=220:d=0.55',movie)
  await renderShot({shot:{...shot,backdrop,insert,voice},window,frames:12,work,out:a})
  const sample=pcm(a)
  assert.equal(sample.length,24000*2)
  assert.ok(sample.subarray(0,4*4000).every(x=>x===0))
  assert.ok(sample.subarray(4*4000,5*4000).some(x=>x!==0))
  const rgb=ff('-i',a,'-vf','crop=4:4:358:800,format=rgb24','-f','rawvideo','pipe:1')
  for (let n=0;n<12;n++) assert.equal(rgb[n*48]>150,n>=4 && n<8,`insert at ${n}`)
  const caption=ff('-i',a,'-vf','crop=640:112:40:188,scale=160:28,format=rgb24','-f','rawvideo','pipe:1')
  for (let n=0;n<12;n++) {
    let gold=0
    for (let i=n*160*28*3;i<(n+1)*160*28*3;i+=3) if (caption[i]>190 && caption[i+2]<160) gold++
    assert.equal(gold>30,n>=4 && n<8,`caption at ${n}`)
  }
  await renderShot({shot:{...shot,layout:'bottom',backdrop:movie,voice:movie,hit:false},window,frames:14,work,out:b})
  await joinShots({clips:[a,b],music,out,work,frames:26})
  const audio=pcm(out)
  assert.ok(audio.subarray(12000,15000).some(x=>x!==0),'music loops under silent voice')
  assert.ok(audio.subarray(52000,70000).some(x=>x!==0),'voice present in second clip')
  const last=ff('-i',out,'-vf','crop=128:128:270:420,scale=16:16,format=gray','-f','rawvideo','pipe:1')
  assert.equal(last.length,26*256)
  assert.notDeepEqual(last.subarray(-512,-256),last.subarray(-256),'last shot keeps moving')
  await joinShots({clips:[b],out:path('dry.mp4'),work,frames:14})
  const tail=path('tail.mov'), cue='星'.repeat(24)
  await renderShot({shot:{heading:'夜'.repeat(20),detail:'月'.repeat(30)+cue,cue,
    layout:'bottom',backdrop,insert:movie,voice,hit:false},window:{start:.499,end:.5,text:cue},frames:12,work,out:tail})
  assert.ok(pcm(tail).every(x=>x===0),'no hit or insert audio bleeds into the voice')
  const crop=ff('-i',tail,'-vf','crop=240:240:240:240,scale=32:32,format=gray','-f','rawvideo','pipe:1')
  assert.notDeepEqual(crop.subarray(-2048,-1024),crop.subarray(-1024),'sub-frame cue still shows video on frame 11')
  const bad=path('bad.mp4')
  writeFileSync(bad,'ffconcat version 1.0\nfile host.mp4\n')
  await assert.rejects(renderShot({shot:{...shot,backdrop:bad,voice},window,frames:12,work,out:path('bad.mov')}),/ffmpeg/)
  await assert.rejects(joinShots({clips:[bad],out:path('bad-cache.mp4'),work,frames:12}),/ffmpeg/)
})
