    // Before and after, one shot at a time: each side plays only its own take of the shot under the playhead. The shorter
    // take rests on its last frame, a little dimmed; while playing, this cut waits there until the old take is done.
    function Compare({film,base,video,playing,shots,v,hold,stop,close}){
      const old=useRef(),[split,move]=useState(50),[error,fail]=useState(false),[rest,setRest]=useState('')
      const {data}=useLoad('shots',{film,version:base.label})
      useEffect(()=>()=>{if(hold.current){hold.current=false;video.current?.play().catch(()=>{})}},[])
      useEffect(()=>{
        const a=video.current,b=old.current
        if(!data)return
        const fa=v.fps,fb=base.fps,half=.5/fb,next=(list,s)=>list.find(x=>x.start===s.end)?.id
        // The shot under this cut's playhead, read from the video itself, and the same shot in the old cut. Times sit inside
        // a frame, never on its edge. `flows`: same length and the same shot next on both sides, so the old one runs on.
        function take(time){
          const f=Math.floor(time*fa+1e-6),s=shots.find(x=>x.start<=f&&x.end>f),o=s&&data.shots.find(x=>x.id===s.id)
          return o&&{s,o,lastA:(s.end-1+.35)/fa,lastB:(o.end-1+.35)/fb,longer:(o.end-o.start)/fb>(s.end-s.start)/fa,
            flows:s.end-s.start===o.end-o.start&&!!next(shots,s)&&next(shots,s)===next(data.shots,o)}
        }
        const seekB=time=>{if(Math.abs(b.currentTime-time)>.001)b.currentTime=time}
        let over='',prev=null,ha,hb
        function stay(k){over=k.s.id;b.pause();seekB(k.lastB)}
        function wait(k){
          hold.current=true;a.pause()
          const at=k.o.start/fb+Math.max(0,a.currentTime-k.s.start/fa)
          if(b.currentTime<k.o.start/fb-half||b.currentTime>k.lastB+half)b.currentTime=Math.min(at,k.lastB)
          if(Math.abs(a.currentTime-k.lastA)>.001)a.currentTime=k.lastA
          setRest('a');b.play().catch(go)
        }
        function go(){if(hold.current){hold.current=false;setRest('');a.play().catch(()=>{})}}
        // Something else paused the old cut while this one waited for it (the page hid the board, say): that is a stop.
        function lost(){if(hold.current)stop()}
        // While playing: wait on the last frame of a shot whose old take is longer. A late frame callback can let this cut run
        // into its next shot first; then it goes back to that last frame and waits all the same.
        function due(k){
          const gone=prev&&k?.s.id!==prev.s.id&&prev.longer&&b.currentTime>=prev.o.start/fb&&b.currentTime<prev.lastB-half&&prev
          prev=k
          const w=gone||k?.longer&&a.currentTime>=(k.s.end-2)/fa-.001&&b.currentTime<k.lastB-half&&k
          if(w)wait(w)
          return !!w
        }
        function align(){
          if(hold.current)return
          const k=take(a.currentTime),moved=k?.s.id!==prev?.s.id
          if(!a.paused&&due(k))return
          if(!k){b.pause();return setRest('b')}
          const time=k.o.start/fb+Math.max(0,a.currentTime-k.s.start/fa)
          if(a.paused){
            over='';prev=null;b.pause()
            // Stopped while this cut was waiting: the old take stays where it got to.
            if(k.longer&&a.currentTime>=k.lastA-.5/fa&&b.currentTime>time+half&&b.currentTime<=k.lastB+.001)return setRest('a')
            seekB(Math.min(time,k.lastB));return setRest(time>k.lastB+half?'b':'')
          }
          if(over===k.s.id||!k.flows&&time>=k.lastB-half){stay(k);return setRest(time>k.lastB+half?'b':'')}
          setRest('')
          // A new shot starts on both sides together; within a shot the two may drift by a frame.
          if(Math.abs(time-b.currentTime)>(moved?half:2*half))b.currentTime=time
          if(b.paused)b.play().catch(()=>{})
        }
        // Frame by frame while playing, so neither side shows a frame of its next shot.
        function edgeA(){
          if(!a.paused)align()
          ha=a.requestVideoFrameCallback(edgeA)
        }
        function edgeB(_,meta){
          const k=!b.paused&&take(a.currentTime)
          if(k&&(hold.current||!k.flows)&&meta.mediaTime>=(k.o.end-2)/fb-.001){stay(k);go()}
          hb=b.requestVideoFrameCallback(edgeB)
        }
        align()
        ha=a.requestVideoFrameCallback(edgeA);hb=b.requestVideoFrameCallback(edgeB)
        b.addEventListener('pause',lost)
        const events=['seeked','seeking','timeupdate','play','pause']
        events.forEach(name=>a.addEventListener(name,align))
        return ()=>{
          events.forEach(name=>a.removeEventListener(name,align))
          b.removeEventListener('pause',lost)
          a.cancelVideoFrameCallback(ha);b.cancelVideoFrameCallback(hb)
        }
      },[data,shots,base.label,base.fps,v.fps,playing])
      const veil=(side,clip)=>h('i',{className:'cb-veil'+(rest===side?' on':''),style:{clipPath:clip},'aria-hidden':true})
      return group(h('video',{ref:old,src:media(film,base.label),muted:true,playsInline:true,className:'cb-before',
        onError:()=>fail(true),style:{clipPath:'inset(0 '+(100-split)+'% 0 0)'}}),
        close&&btn(icon('close'),close,'cb-tool cb-compare-x',{title:t('关闭'),'aria-label':t('关闭')}),
        error?div('cb-error',t('成片不在了')):group(
          veil('b','inset(0 '+(100-split)+'% 0 0)'),veil('a','inset(0 0 0 '+split+'%)'),
          span('cb-side',t('上一版')),span('cb-side after',t('这一版')),
          h('div',{className:'cb-divider',style:{left:split+'%'}},icon('swap')),
          h('input',{className:'cb-split',type:'range',min:0,max:100,step:.1,'aria-label':t('前后对比'),value:split,onChange:e=>move(+e.target.value)})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-view .cb-compare-x{position:absolute;z-index:3;right:8px;top:8px;border-radius:50%;background:rgba(10,10,12,.72);color:var(--ink)}
 .cb-view .cb-compare-x:hover{background:var(--raise-2)}
 .cb-view .cb-frame:has(.cb-compare-x) .cb-side{top:19px}
 .cb-view .cb-frame:has(.cb-compare-x) .cb-side.after{right:60px}
}
`)
