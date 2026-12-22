    // Pick by looking: the film as a table of pictures. A column is a part, a row is a clip, and the picture he keeps is
    // ringed. The large picture above always plays what he has picked, so there is nothing to combine before watching.
    for(const [key,value] of Object.entries({
      '每段留哪一段视频':'Which clip each part keeps','这段留 {v}':'Keep {v} for this part','{v} 版':'Take {v}',
      '在这里切开':'Cut here','去掉这个剪点':'Remove this cut','不能再切了':'No room for another cut','第 {n} 个剪点，左右拖':'Cut {n}: drag left or right',
      '这段视频没播出来，点一下重试':'Could not play this clip. Click to retry.','换掉 {v} 版':'Replace take {v}'
    })){zh[key]=key;en[key]=value}
    Object.assign(paths,{knife:'M12 3v18M8 7H3v10h5M16 7h5v10h-5',join:'M8 7H3v10h5M16 7h5v10h-5M8 12h8'})

    // One still of each take in the middle of each part, drawn from the clips themselves. One hidden player per take walks
    // its parts in turn; a still already drawn is kept, so moving one cut redraws only its two neighbours.
    function useTakeStills(urls,durations,cuts){
      const [stills,put]=useState({}),done=useRef(new Map())
      const mids=cuts.slice(1).map((end,i)=>Number(((cuts[i]+end)/2).toFixed(3)))
      useEffect(()=>{
        let live=true
        const players=urls.map((src,i)=>{
          const todo=mids.filter(p=>!done.current.has(i+':'+p))
          if(!src||!todo.length)return null
          const el=document.createElement('video')
          el.muted=true;el.preload='auto';el.playsInline=true
          const next=()=>{if(live&&todo.length)el.currentTime=todo[0]*durations[i]}
          el.onloadeddata=next
          el.onseeked=()=>{
            if(!live||!todo.length||!el.videoWidth)return
            const c=document.createElement('canvas'),k=Math.min(1,320/Math.max(el.videoWidth,el.videoHeight)),p=todo.shift()
            c.width=Math.round(el.videoWidth*k);c.height=Math.round(el.videoHeight*k)
            try{c.getContext('2d').drawImage(el,0,0,c.width,c.height);done.current.set(i+':'+p,c.toDataURL('image/jpeg',.8))}catch{}
            put(Object.fromEntries(done.current));next()
          }
          el.src=src
          return el
        })
        return ()=>{live=false;players.forEach(el=>{if(el){el.onseeked=el.onloadeddata=null;el.removeAttribute('src');el.load()}})}
      },[mids.join(','),urls.join(' ')])
      return (i,n)=>stills[i+':'+mids[n]]
    }
    function TryScreen(props){
      // Another clip starts a new viewing session. A pick, a cut or a saved look does not.
      return h(TryScreenPlayer,{key:JSON.stringify(props.urls),...props})
    }
    // urls and durations keep the places A, B, C; an empty place is null and never picked (66-try.js sees to it).
    function TryScreenPlayer({urls,durations,cuts,picks,change,busy,swap}){
      const videos=useRef([]),active=useRef(picks[0]),drag=useRef(null),line=useRef()
      const [take,setTake]=useState(picks[0]),[visible,show]=useState(-1),[pos,move]=useState(0),[ar,shape]=useState(16/9)
      const [playing,play]=useState(false),[part,watch]=useState(null),[muted,mute]=useState(false)
      const [failed,fail]=useState(false),[draft,preview]=useState(null)
      const points=draft||cuts,rows=[0,1,2].filter(i=>urls[i]),name=i=>t('{v} 版').replace('{v}','ABC'[i])
      const still=useTakeStills(urls,durations,cuts)
      // Like the renderer, use A's clock throughout. A cut stays at one time even if B or C is longer.
      const second=p=>Number((p*durations[0]).toFixed(1))
      const at=p=>Math.max(0,points.findIndex((end,i)=>i>0&&(end>p+1e-9||end===1))-1)
      const here=at(pos),master=()=>videos.current[0],video=()=>videos.current[active.current]
      const fraction=()=>master()?.readyState?limit(master().currentTime/durations[0],0,1):pos
      // How far a picture may run from A's clock before it is put right: 50 ms on A's timeline.
      const slack=i=>.05*durations[i]/durations[0]
      function seek(el,time,tolerance=.0001){if(Math.abs(el.currentTime-time)>tolerance)el.currentTime=time}
      function pauseAll(){videos.current.forEach(el=>el?.pause());play(false);watch(null)}
      function reveal(el){
        if(el===video()&&!el.seeking&&el.readyState>=2)show(active.current)
      }
      function problem(el){if(el===master()||el===video()){pauseAll();fail(true)}}
      function stopped(e){
        const el=e.currentTarget
        if(el!==master()||!el.paused)return
        const p=el.ended?1:fraction()
        pauseAll();move(p)
        if(video()!==el)seek(video(),p*durations[active.current])
      }
      function start(el){
        if(el.paused)el.play().catch(err=>{if(err.name!=='AbortError')problem(el)})
      }
      // A always supplies the clock and sound. A null position changes the picture without seeking A.
      function view(i,p,run=false,only=null){
        const a=master()
        if(!run)a.pause()
        if(video()!==a&&(i!==active.current||!run))video().pause()
        active.current=i
        const el=video()
        setTake(i);watch(only);play(run);fail(false)
        if(a.error||el.error)return problem(a.error?a:el)
        const moved=p!=null
        if(moved)seek(a,p*durations[0])
        else p=fraction()
        move(p)
        if(el!==a)seek(el,p*durations[i],run&&!moved?slack(i):.0001)
        reveal(el)
        if(!run)return
        start(a)
        if(el!==a){
          const rate=durations[i]/durations[0]
          // Some engines reject or clamp extreme rates. Leave that player paused and seek it from tick().
          try{el.playbackRate=rate;if(Math.abs(el.playbackRate-rate)<.00001)return start(el)}catch{}
          el.pause()
        }
      }
      function toggle(){
        if(failed){(master().error?master():video()).load();return view(take,pos,true)}
        if(playing)return view(take,null)
        const p=pos>=1?0:pos
        view(picks[at(p)],p,true)
      }
      // Pressing a picture keeps it and plays that part from its start, whether or not it was the one kept before.
      function keep(n,i){
        if(busy)return
        view(i,cuts[n],true,n)
        if(picks[n]!==i)change({cuts,picks:picks.map((v,j)=>n===j?i:v)})
      }
      // The media clock, not elapsed wall time, determines the end of a segment (including after a stall).
      useEffect(()=>{
        if(!playing)return
        const a=master(),el=video(),end=part==null?1:cuts[part+1]
        if(end==null)return view(take,fraction())
        let id,last=0
        // The next part's picture waits on its first frame, so the change of clip lands on the cut.
        if(part==null){
          const n=at(fraction())+1,next=picks[n],ahead=videos.current[next]
          if(next!=null&&next!==take&&next!==0)seek(ahead,cuts[n]*durations[next],slack(next))
        }
        function tick(now){
          if(el!==video()||a.paused)return
          const p=fraction()
          if(part==null&&picks[at(p)]!==take)return view(picks[at(p)],null,true)
          if(part!=null&&end<1&&p>=end)return view(take,Math.max(cuts[part],end-.001/durations[0]))
          // Correct drift. Do not interrupt a pending seek or a slow decoder.
          if(el!==a&&!el.seeking)seek(el,p*durations[take],el.paused?.004:slack(take))
          if(now-last>=50){move(p);last=now}
          id=requestAnimationFrame(tick)
        }
        id=requestAnimationFrame(tick)
        return ()=>cancelAnimationFrame(id)
      },[playing,take,part,cuts.join(','),picks.join(','),durations[0],durations[take]])
      // A step back or a saved look changes the picks under a paused picture: show what is kept there now.
      useEffect(()=>{if(!playing&&!drag.current&&picks[at(pos)]!==active.current)view(picks[at(pos)],pos)},[picks.join(','),cuts.join(',')])
      useLayoutEffect(()=>{
        const els=videos.current.slice()
        return ()=>els.forEach(v=>v?.pause())
      },[])

      const knife=tryKnife({cuts,picks},pos,playing)
      function slice(){
        if(busy||!knife)return
        view(knife.picks[Math.max(0,knife.cuts.findIndex((end,i)=>i>0&&(end>knife.at+1e-9||end===1))-1)],knife.at)
        change({cuts:knife.cuts,picks:knife.picks})
      }
      // During a drag only the local clock and ranges move. Letting go commits once, an arrow key at once.
      function adjust(i,p){
        const next=cuts.slice()
        next[i]=Number(limit(p,cuts[i-1]+TRY_MIN,cuts[i+1]-TRY_MIN).toFixed(4))
        view(picks[i],next[i])
        return next
      }
      function grab(i,e){
        if(busy||e.button)return
        e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId)
        const b=line.current.getBoundingClientRect()
        // Keep the offset between the pointer and the cut, so pressing a handle off its middle does not move it.
        drag.current={i,base:cuts.join(','),left:b.left+e.clientX-(b.left+cuts[i]*b.width),width:b.width}
      }
      function pull(e){
        const d=drag.current
        if(!d)return
        d.next=adjust(d.i,(e.clientX-d.left)/d.width);preview(d.next)
      }
      function finish(cancel){
        const d=drag.current
        drag.current=null;preview(null)
        if(!cancel&&!busy&&d?.next&&d.base===cuts.join(',')&&d.next.join(',')!==d.base)change({cuts:d.next,picks})
      }
      function step(i,e){
        const by={ArrowLeft:-1,ArrowRight:1}[e.key]
        if(!by||busy)return
        e.preventDefault()
        const next=adjust(i,cuts[i]+by*(e.shiftKey?1:.1)/durations[0])
        if(next[i]!==cuts[i])change({cuts:next,picks})
      }
      const action=t(failed?'重试':playing?'暂停':'播放'),knifeLabel=t(!knife?'不能再切了':knife.join?'去掉这个剪点':'在这里切开')
      return h('div',{className:'cb-try-screen'+(ar<1?' tall':''),style:{'--ar':ar,'--rows':rows.length}},
        btn(group(rows.map(i=>h('video',{key:i,ref:el=>{videos.current[i]=el},src:urls[i],preload:'auto',playsInline:true,muted:i!==0||muted,
          'aria-hidden':true,style:{opacity:visible===i?1:0},onLoadedMetadata:e=>{const v=e.currentTarget;if(i===0&&v.videoWidth)shape(v.videoWidth/v.videoHeight)},
          onLoadedData:e=>reveal(e.currentTarget),onSeeked:e=>reveal(e.currentTarget),
          onCanPlay:e=>reveal(e.currentTarget),onError:e=>problem(e.currentTarget),onPause:stopped,onEnded:stopped})),
          failed&&span('cb-try-status',t('这段视频没播出来，点一下重试'))),
          toggle,'cb-try-picture',{'aria-label':name(take)+' · '+action}),
        div('cb-try-transport',btn(h(PlayIcon,{playing}),toggle,'cb-tool',{title:action,'aria-label':action}),
          div('cb-try-seek',h('input',{type:'range',min:0,max:1,step:.0001,value:pos,'aria-label':t('进度'),'aria-valuetext':second(pos)+' / '+second(1)+t('秒'),
            onChange:e=>{const p=+e.target.value;view(picks[at(p)],p)}}),
            h('div',{className:'cb-try-cuts',ref:line},points.slice(1,-1).map((p,k)=>h('button',{key:k,type:'button',className:'cb-try-cut',role:'slider',
              style:{left:p*100+'%'},'aria-label':t('第 {n} 个剪点，左右拖').replace('{n}',k+1),title:t('第 {n} 个剪点，左右拖').replace('{n}',k+1),
              'aria-valuemin':second(points[k]),'aria-valuemax':second(points[k+2]),'aria-valuenow':second(p),
              onPointerDown:e=>grab(k+1,e),onPointerMove:pull,onPointerUp:()=>finish(false),onPointerCancel:()=>finish(true),onKeyDown:e=>step(k+1,e)})))),
          h('time',null,time(pos*durations[0])+' / '+time(durations[0])),
          btn(icon(knife?.join?'join':'knife'),slice,'cb-tool',{title:knifeLabel,'aria-label':knifeLabel,disabled:!knife}),
          tool(muted?'mute':'volume',muted?'声音':'静音',()=>mute(!muted))),
        h('div',{className:'cb-try-table',role:'group','aria-label':t('每段留哪一段视频'),style:{'--parts':picks.length}},
          h('i'),picks.map((_,n)=>h('time',{key:n,'aria-current':here===n?'time':undefined},second(points[n])+'–'+second(points[n+1])+t('秒'))),
          rows.map(i=>h(Fragment,{key:i},
            btn('ABC'[i],()=>swap(i),'cb-try-letter',{title:t('换掉 {v} 版').replace('{v}','ABC'[i]),'aria-label':t('换掉 {v} 版').replace('{v}','ABC'[i]),disabled:busy}),
            picks.map((v,n)=>{
              const src=still(i,n),title=t('这段留 {v}').replace('{v}',name(i))
              return h('button',{key:n,type:'button',className:'cb-choose',disabled:busy,'aria-pressed':i===v,title,
                'aria-label':second(points[n])+'–'+second(points[n+1])+t('秒')+' · '+title,onClick:()=>keep(n,i)},
                src&&h('img',{src,alt:'',draggable:false}),i===v&&span('cb-choose-on',icon('check')))
            }))),
          // Two clips: the third place is one press away, where its letter will be.
          rows.length<3&&btn(icon('add'),()=>swap(null),'cb-try-letter',{title:t('再放一段'),'aria-label':t('再放一段'),disabled:busy})))
    }

    // .cb-choose is the one picture he presses to choose, wherever he chooses by looking (the takes on the strip and the
    // sample wall use it too). Chosen: a blue ring and a blue check. Not chosen: exactly as it is, so colours can be judged.
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 button.cb-choose,button.cb-choose:not(:disabled):hover{position:relative;display:block;width:100%;height:auto;min-width:0;min-height:0;padding:0;
  aspect-ratio:var(--ar,16/9);border-radius:8px;background:var(--well);transform:none;opacity:1}
 .cb-choose>:is(img,video){display:block;width:100%;height:100%;object-fit:contain;border-radius:inherit}
 button.cb-choose[aria-pressed=true]{box-shadow:0 0 0 2px var(--accent)}
 .cb-choose>.cb-choose-on{position:absolute;right:4px;bottom:4px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:var(--accent);color:var(--white)}
 .cb-choose-on svg{width:12px;height:12px;stroke-width:3}

 .cb-try-screen{--row:clamp(48px,12cqh,112px);--tile:calc(var(--row) * var(--ar));display:grid;grid-template-columns:minmax(0,1fr);gap:8px;font-size:14px}
 .cb-try-screen button.cb-try-picture{position:relative;display:block;justify-self:center;overflow:hidden;padding:0;border-radius:12px;background:var(--well);transform:none;opacity:1;
  aspect-ratio:var(--ar);width:min(100%,calc((100cqh - var(--rows) * (var(--row) + 8px) - 100px) * var(--ar)))}
 .cb-try-picture video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
 .cb-try-status{position:absolute;left:50%;top:50%;translate:-50% -50%;width:max-content;max-width:calc(100% - 32px);padding:8px 12px;background:var(--raise);border-radius:8px;white-space:normal}
 .cb-try-screen time{font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--sub)}
 .cb-try-transport{display:flex;align-items:center;gap:4px}
 .cb-try-seek{position:relative;flex:1;height:44px}
 .cb-try .cb-try-seek input[type=range]{position:absolute;inset:0;padding:0;margin:0;width:100%;height:44px;min-height:0;cursor:pointer;background:none;box-shadow:none;accent-color:var(--ink)}
 .cb-try-cuts{position:absolute;inset:0 8px;pointer-events:none}
 .cb-try-cuts button.cb-try-cut,.cb-try-cuts button.cb-try-cut:hover{position:absolute;top:28px;width:44px;height:44px;min-height:0;margin-left:-22px;padding:0;background:none;border-radius:8px;
  pointer-events:auto;cursor:ew-resize;touch-action:none;transform:none;opacity:1;z-index:1}
 .cb-try-cut::before{content:'';position:absolute;left:21px;top:-14px;width:2px;height:18px;background:var(--ink);pointer-events:none}
 .cb-try-cut::after{content:'';position:absolute;left:16px;top:2px;width:12px;height:12px;border-radius:50%;background:var(--ink);transition:scale 140ms var(--curve)}
 .cb-try-cut:is(:hover,:focus-visible,:active)::after{scale:1.35}
 .cb-try-table{display:grid;grid-template-columns:44px repeat(var(--parts),minmax(max(44px,calc(var(--tile) * .6)),var(--tile)));justify-content:center;align-items:center;gap:8px;padding:0 2px 2px;overflow-x:auto;scrollbar-width:thin}
 .cb-try-table time{text-align:center;overflow:hidden;text-overflow:ellipsis}
 .cb-try-table time[aria-current]{color:var(--ink);font-weight:600}
 .cb-try-table button.cb-try-letter{position:sticky;left:0;z-index:1;width:44px;padding:0;font-size:14px;font-weight:600;color:var(--sub);background:var(--stage);border-radius:8px}
 .cb-try-letter svg{width:20px;height:20px}
 .cb-try-table button.cb-try-letter:not(:disabled):hover{color:var(--ink);background:var(--raise)}
 /* An upright film: its picture takes the height on the left and the table stands beside it. */
 .cb-try-screen.tall{grid-template-columns:auto minmax(0,1fr);gap:8px 16px;--row:calc((100cqh - 100px) / var(--rows) - 8px)}
 .tall button.cb-try-picture{width:auto;height:min(100cqh - 56px,calc(min(48cqw,100cqw - 276px) / var(--ar)))}
 .tall .cb-try-transport{grid-area:2/1/3/3}
 .tall .cb-try-table{grid-area:1/2;align-content:start;grid-template-columns:44px repeat(var(--parts),minmax(56px,var(--tile)));justify-content:start}
 @container try-room (width < 460px){.cb-try-transport>time{display:none}}
}
`)
