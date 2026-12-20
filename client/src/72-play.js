    // ------------------------------------------------------------------ playing his cut (task AG)
    // Two videos take turns. The one showing plays its clip; the other already sits on the first frame of the next clip.
    // At a clip's last frame the showing one stops there (a beat holds that frame), the other starts and is shown once its
    // first frame is up, so nothing goes black between clips. data-switch on the layer keeps the last switches, in ms.
    function CutPlayer({ct}){
      const a=useRef(),b=useRef(),box=useRef(),run=useRef({show:0}),live=useRef(ct)
      live.current=ct
      const els=()=>[a.current,b.current]
      const fpsOf=s=>s.fps||live.current.fps
      const srcOf=s=>s.shelf?s.src:media(live.current.film,s.version)
      function put(el,s,local){
        const src=srcOf(s)
        if(el.dataset.src!==src){el.dataset.src=src;el.src=src}
        const time=(s.start+s.in+local+.35)/fpsOf(s)
        if(Math.abs(el.currentTime-time)>.001)el.currentTime=time
      }
      function showEl(i){
        run.current.show=i
        els().forEach((el,k)=>{el.style.opacity=k===i?1:0})
      }
      useLayoutEffect(()=>showEl(0),[])
      const sig=ct.segs.map(s=>[s.key,s.version,s.in,s.out,s.hold].join(':')).join(' ')
      const shown=ct.glanced??ct.pos
      useEffect(()=>{
        if(ct.playing||!ct.segs.length)return
        const s=ct.segAt(shown)
        put(els()[run.current.show],s,limit(shown-s.at,0,s.len-1))
      },[shown,ct.playing,sig])
      useEffect(()=>{
        if(!ct.playing||!ct.segs.length)return
        // The two videos as they are now: leaving (另一部片, 导演) takes the refs away before this cleans up, so the
        // cleanup stops these same two, never whatever the refs hold by then.
        const pair=els(),r=run.current,segs=live.current.segs,calls=[]
        if(!pair[0]||!pair[1])return
        let stopped=false,raf=0,el,i
        const call=(e,fn)=>calls.push([e,e.requestVideoFrameCallback(fn)])
        const setPos=f=>live.current.setPos(f)
        // Something else stopping the picture (the drawer or the chat pause every video on the board) stops his cut as
        // well, so the button says so and one press plays it again. Pauses of our own are marked; a file's end is none.
        const ours=new Set()
        const rest=e=>{if(!e.paused)ours.add(e);e.pause()}
        const go=e=>{ours.delete(e);e.play().catch(()=>{})}
        const halt=ev=>{const e=ev.target;if(ours.delete(e)||stopped||e.ended||e!==el)return;live.current.setPlaying(false)}
        pair.forEach(e=>e.addEventListener('pause',halt))
        function ready(k){if(segs[k])put(pair[1-r.show],segs[k],0)}
        function start(k,local){
          i=k;el=pair[r.show]
          const s=segs[k]
          if(local>=s.len){put(el,s,s.len-1);r.t=performance.now();return hold(k,local-s.len)}
          put(el,s,local);ready(k+1)
          go(el)
          call(el,watch)
        }
        function watch(now,meta){
          if(stopped)return
          const s=segs[i],local=Math.round(meta.mediaTime*fpsOf(s))-(s.start+s.in)
          setPos(s.at+limit(local,0,s.len-1))
          if(local>=s.len-1){rest(el);r.t=performance.now();return hold(i,0)}
          call(el,watch)
        }
        function hold(k,done){
          const s=segs[k]
          if(!(s.hold>done))return next(k)
          const t0=performance.now()
          const tick=()=>{
            if(stopped)return
            const f=done+(performance.now()-t0)/1000*fpsOf(s)
            if(f>=s.hold){r.t=performance.now();return next(k)}
            setPos(s.at+s.len+Math.floor(f));raf=requestAnimationFrame(tick)
          }
          raf=requestAnimationFrame(tick)
        }
        function next(k){
          const n=k+1
          if(n>=segs.length){stopped=true;setPos(segs.at(-1).end-1);return live.current.setPlaying(false)}
          const other=pair[1-r.show],t0=r.t
          i=n;el=other
          put(other,segs[n],0)
          go(other)
          call(other,(now,meta)=>{
            if(stopped)return
            const old=pair[r.show]
            showEl(1-r.show);rest(old)
            const ms=Math.round(performance.now()-t0),box_=box.current
            if(box_)box_.dataset.switch=[...(box_.dataset.switch||'').split(' ').filter(Boolean).slice(-11),ms].join(' ')
            ready(n+1)
            watch(now,meta)
          })
        }
        const k=segs.indexOf(live.current.segAt(live.current.pos))
        start(Math.max(0,k),live.current.pos-segs[Math.max(0,k)].at)
        return ()=>{
          stopped=true;cancelAnimationFrame(raf)
          for(const [e,id] of calls)e.cancelVideoFrameCallback(id)
          pair.forEach(e=>e.removeEventListener('pause',halt))
          pair.forEach(e=>e.pause())
        }
      },[ct.playing,sig])
      return h('div',{ref:box,className:'cb-cut-layer'},
        h('video',{ref:a,playsInline:true,muted:ct.muted,preload:'auto'}),
        h('video',{ref:b,playsInline:true,muted:ct.muted,preload:'auto'}))
    }
