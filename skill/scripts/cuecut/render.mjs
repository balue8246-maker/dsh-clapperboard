import { spawn } from 'node:child_process'
import { constants, open, mkdtemp, rm } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const art = fileURLToPath(new URL('./art.py', import.meta.url))
const base = ['-nostdin','-v','error','-xerror','-n','-max_alloc','134217728','-filter_complex_threads','2']
const pcm = 'aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=N/SR/TB'
const limit = 'alimiter=limit=0.91:level=0:latency=1'
const timescale = ['-video_track_timescale','24000','-movie_timescale','24000']

// Give ffmpeg only seekable descriptors for these files. No shell, file:,
// network protocols, playlist auto-probing or filenames in the filter language.
async function run(cmd, args, { files=[], cwd, input='', timeout=15000 }={}) {
  const handles = []
  try {
    for (const file of files) {
      if (!isAbsolute(file)) throw Error('媒体需要本地绝对路径')
      const h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      handles.push(h)
      if (!(await h.stat()).isFile()) throw Error('媒体需要普通文件')
    }
    const { PATH, HOME, TMPDIR, UV_CACHE_DIR } = process.env
    return await new Promise((resolve,reject)=>{
      const p = spawn(cmd,args,{ cwd, env:{ PATH, HOME, TMPDIR, UV_CACHE_DIR, PYTHONUTF8:'1' },
        timeout,killSignal:'SIGKILL',stdio:['pipe','pipe','pipe',...handles.map(h=>h.fd)] })
      let result='', err=''
      p.on('error',reject)
      p.stdout.on('data',b=>{ if (result.length<65536) result+=b })
      p.stderr.on('data',b=>{ err=(err+b).slice(-1600) })
      p.stdin.on('error',()=>{}) // early exit (missing dependency, invalid media)
      p.stdin.end(input)
      p.on('close',(code,signal)=>code===0 ? resolve(result) : reject(Error(`${cmd}：${err.trim() || signal || code}`)))
    })
  } finally { await Promise.all(handles.map(h=>h.close())) }
}

async function plates({heading, detail, cue, layout}, cwd) {
  if (![heading,detail,cue].every(s=>typeof s==='string' && s.length<=128) || !cue || !detail.includes(cue))
    throw Error('请在字幕中写出口播重点词')
  const input = JSON.stringify({heading,detail,cue,layout})
  try {
    await run('python3',['-B','-c','from PIL import ImageFont, Image; assert int(Image.__version__.split(".")[0])>=10'],{cwd})
  } catch {
    return run('uv',['run','--offline','--no-project','--no-config','--no-python-downloads','--with','pillow>=10',
      'python','-B',art],{cwd,input})
  }
  return run('python3',['-B',art],{cwd,input})
}

const ext = file=>extname(file).toLowerCase()
const still = file=>['.jpg','.png'].includes(ext(file))
function source(file,index,visual,duration) {
  const suffix = ext(file)
  const movie = ['.mp4','.mov'].includes(suffix)
  const opts = ['-protocol_whitelist','fd','-fd',String(3+index),'-threads','2','-max_pixels','25000000',
    '-max_streams','16','-probesize','5000000','-analyzeduration','5000000']
  if (duration && !still(file)) opts.push('-stream_loop','-1','-t',String(duration))
  if (movie || (!visual && suffix==='.m4a')) opts.push('-f','mov','-enable_drefs','0','-use_absolute_path','0')
  else if (visual && still(file)) opts.push('-f','image2pipe','-framerate','24','-c:v',suffix==='.jpg'?'mjpeg':'png')
  else if (!visual && ['.wav','.mp3'].includes(suffix)) opts.push('-f',suffix.slice(1))
  else throw Error('不支持的媒体类型')
  return [...opts,'-i','fd:']
}

function picture(shot,frames,first,end,centre) {
  const photo = still(shot.backdrop), top = shot.layout==='top'
  const when = `between(t,${(first-.5)/24},${(end-.5)/24})`
  // A full bleed extension for square/wide art, keeping the original edges in
  // frame. Portrait clips continue playing behind the cue, never a freeze.
  const graph = [
    `[0:V:0]setpts=PTS-STARTPTS,${photo?'trim=end_frame=1':`fps=24,trim=end_frame=${frames}`},split[fill][src]`,
    "[fill]crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=180:320,setsar=1,gblur=sigma=9,scale=720:1280[bleed]",
    '[src]scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[main]',
    `[bleed][main]overlay=(W-w)/2:(H-h)*${top ? .70 : .30}:shortest=1[page]`,
    photo ? `[page]scale=1440:2560,format=yuv444p,zoompan=z='1+0.045*on/${frames}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=${frames}:s=720x1280:fps=24[base]` : '[page]null[base]'
  ]
  if (shot.insert) {
    // Insert frame zero, not the frame at the corresponding host timestamp.
    const len=end-first
    graph.push(`[4:V:0]setpts=PTS-STARTPTS,${still(shot.insert)?'trim=end_frame=1':'fps=24'},`+
      `trim=end_frame=${len},scale=558:564:force_original_aspect_ratio=decrease:force_divisible_by=2,`+
      `setsar=1,format=rgba,pad=iw+12:ih+12:6:6:color=0xfff9e9,settb=1/24,setpts=N+${first}[product]`,
      `[base][product]overlay=x=(W-w)/2:y='${centre}-h/2+16*exp(-14*(t-${first/24}))':enable='${when}'[cut]`)
  }
  graph.push(`[${shot.insert?'cut':'base'}][2:v]overlay=enable='not(${when})'[regular]`,
    `[regular][3:v]overlay=enable='${when}',scale=out_range=tv,format=yuv420p,setparams=range=tv[video]`)
  return graph
}

function dialogue(hit, samples, delay) {
  // Soften both *real* ends of speech before padding the final partial frame.
  const graph = [`[1:a:0]${pcm},atrim=end_sample=${samples},afade=ns=144,areverse,afade=ns=192,areverse,`+
    `apad=whole_len=${samples}[voice]`]
  if (hit) graph.push(
    `aevalsrc='(0.16*sin(2*PI*880*t)+0.08*sin(2*PI*1320*t))*exp(-23*t)':s=48000:d=0.22,`+
    `afade=ns=48,adelay=${delay}S:all=1[tone]`,
    '[voice][tone]amix=inputs=2:duration=first:normalize=0[mix]')
  graph.push(`[${hit?'mix':'voice'}]${limit},apad=whole_len=${samples},atrim=end_sample=${samples},`+
    `afade=t=out:ss=${samples-144}:ns=144[audio]`)
  return graph
}

async function verify(file,frames,final) {
  const {streams} = JSON.parse(await run('ffprobe',['-v','error','-protocol_whitelist','fd','-fd','3','-f','mov',
    '-enable_drefs','0','-show_entries','stream=codec_name,width,height,pix_fmt,nb_frames,avg_frame_rate,channels,sample_rate,duration_ts,time_base',
    '-of','json','fd:'],{files:[file]}))
  const [v,a]=streams
  if (streams.length!==2 || v.codec_name!=='h264' || v.width!==720 || v.height!==1280 || v.pix_fmt!=='yuv420p' ||
      Number(v.nb_frames)!==frames || v.avg_frame_rate!=='24/1' || a.codec_name!==(final?'aac':'pcm_s16le') ||
      a.channels!==2 || a.sample_rate!=='48000' || a.time_base!=='1/48000' ||
      !Number.isInteger(a.duration_ts) || Math.abs(a.duration_ts-frames*2000)>(final?1024:0))
    throw Error('导出的帧数、音轨或时长不符')
}

export async function renderShot({shot,window,frames,fps=24,out,work}) {
  if (fps!==24 || !Number.isInteger(frames) || frames<1 || frames>720 || !isAbsolute(out) ||
      !Number.isFinite(window.start) || !Number.isFinite(window.end) || window.start<0 || window.end<=window.start)
    throw Error('镜头帧率、时长或重点词时间不正确')
  const first = Math.min(frames-1,Math.round(window.start*fps))
  const end = Math.min(frames,Math.max(first+1,Math.round(window.end*fps)))
  const dir = await mkdtemp(join(work,'plates-'))
  try {
    const centre=Number(await plates(shot,dir))
    if (!Number.isInteger(centre) || centre<340 || centre>900) throw Error('无法自动避让字幕')
    const files=[shot.backdrop,shot.voice,join(dir,'quiet.png'),join(dir,'stress.png')]
    if (shot.insert) files.push(shot.insert)
    const inputs=files.flatMap((file,i)=>source(file,i,i!==1,i===0||i===4?(frames+2)/fps:null))
    const graph=[...picture(shot,frames,first,end,centre),...dialogue(shot.hit!==false,frames*2000,first*2000)]
    await run('ffmpeg',[...base,...inputs,'-filter_complex',graph.join(';'),'-map','[video]','-map','[audio]',
      '-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-threads','3','-bf','0','-preset','veryfast','-crf','17',
      '-c:a','pcm_s16le',...timescale,'-f','mov',out],{files,timeout:120000})
    await verify(out,frames,false)
  } finally { await rm(dir,{recursive:true,force:true}) }
}

export async function joinShots({clips,music,out,fps=24,frames,work}) {
  if (!clips.length || clips.length>240 || fps!==24 || !Number.isInteger(frames) || frames<1 || frames>2880 || !isAbsolute(out))
    throw Error('合片帧率或长度不正确')
  // Trusted manifest is generated exclusively from descriptor numbers. Restrict
  // each nested demuxer to MOV, including when the cache contains bad bytes.
  const input='ffconcat version 1.0\n'+clips.map((_,i)=>`file fd:\noption fd ${3+i}\noption format_whitelist mov\n`).join('')
  const files=[...clips]
  const args=[...base,'-protocol_whitelist','pipe,fd','-safe','0','-f','concat','-i','pipe:0']
  const samples=frames*2000, fade=Math.min(43200,Math.floor(samples/3))
  const graph=[`[0:a:0]${pcm}[voice]`]
  if (music) {
    args.push(...source(music,files.length,false,(frames+2)/fps))
    files.push(music)
    graph.push(`[1:a:0]${pcm},atrim=end_sample=${samples},volume=0.105,afade=ns=${Math.min(fade,7200)},`+
      `afade=t=out:ss=${samples-fade}:ns=${fade}[bed]`,
      '[voice][bed]amix=inputs=2:duration=first:normalize=0[mix]')
  }
  graph.push(`[${music?'mix':'voice'}]${limit},atrim=end_sample=${samples}[audio]`)
  await run('ffmpeg',[...args,'-filter_complex',graph.join(';'),'-map','0:v:0','-map','[audio]',
    '-map_metadata','-1','-map_chapters','-1','-c:v','copy','-c:a','aac','-b:a','192k',...timescale,
    '-movflags','+faststart','-f','mp4',out],{files,input,cwd:work,timeout:90000})
  await verify(out,frames,true)
}
