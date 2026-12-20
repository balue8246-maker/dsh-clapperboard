    function Choice({film,v,option,index,q,choose,disabled}){
      const {label,shot,version=v.label,hasImage}=typeof option==='string'?{label:option}:option
      const {data}=useLoad('shots',{film,version},!!shot)
      const s=data?.shots.find(s=>s.id===shot)
      const video=useRef(),[playing,set]=useState(false)
      function preview(){
        const el=video.current
        if(!el.paused)return el.pause()
        for(const other of el.closest('.cb-choices').querySelectorAll('video'))if(other!==el)other.pause()
        el.currentTime=s.start/data.fps
        el.play().catch(()=>set(false))
      }
      const suggested=leans(q,label,index)
      const image=hasImage?url('decide.image',{film,label:v.label,id:q.id,n:index,round:q.round||1}):null
      return div('cb-option',btn(group(
        shot?h('video',{ref:video,muted:true,playsInline:true,preload:'none',poster:thumb(film,version,shot),src:media(film,version),
          onPlay:()=>set(true),onPause:()=>set(false),onTimeUpdate:e=>{if(s&&e.target.currentTime>=s.end/data.fps)e.target.pause()}}):
          image&&h('img',{alt:'',src:image}),
        span('cb-choice-label',suggested&&h('i',{title:t('导演推荐'),'aria-label':t('导演推荐')},icon('star')),words(label)||t('选用'))),
        ()=>choose(option,index),'cb-choice',{disabled:disabled||!q.optionIds?.[index]}),
        shot&&btn(h(PlayIcon,{playing}),preview,'cb-preview',{disabled:!s,'aria-label':t(playing?'暂停':'播放')}))
    }
    // A shot he circled something in carries the same red ring as the bar under the picture, and nothing else.
    // The filmstrip is the timeline: a cell per shot, as wide as the shot is long (never under 44), and one playhead. Press
    // to go there, hold and drag to scrub, move across without pressing to skim (the position stays; leaving puts it back).
    // Past 14 shots the cells keep 40px a second and the strip follows the playhead.
    // His hands on it (43-drag.js): press a cell and pull smoothly to scrub (the same playhead path as the grip on top of
    // it, the overview and the strip's own body); shake it quickly or hold it still to lift it to a new place. The
    // picked cell's handles, the + on its seam, beats, other takes (48-takes.js).
    function Strip({film,v,shots,captionOf,current,marks,ideas,lit,frame,size,seek,glance,disabled,picked,stamp,pins,pick,cut}){
      const view=useRef(),reel=useRef(),tag=useRef(),off=useRef(0),held=useRef(false),slot=useRef()
      const [W,setW]=useState(0),[skim,setSkim]=useState(null)
      useLayoutEffect(()=>{
        const el=view.current,fit=()=>setW(el.clientWidth)
        fit()
        const seen=new ResizeObserver(fit)
        seen.observe(el)
        return ()=>seen.disconnect()
      },[])
      // The cells and the overview's segments depend on the shots and the width only. A drag update (state further down)
      // reads them again as they are, instead of laying the strip out and building its overview for every pointer move.
      const GAP=3,layout=React.useMemo(()=>{
        const list=shots.length?shots:[{id:'',start:0,end:v.frames}],many=list.length>14
        const secs=s=>(s.end-s.start)/v.fps,total=list.reduce((a,s)=>a+secs(s),0)
        let raw=list.map(s=>Math.max(44,secs(s)*(many?40:(W-GAP*(list.length-1))/Math.max(total,1e-6))))
        if(!many){const room=W-GAP*(list.length-1),sum=raw.reduce((a,b)=>a+b,0);raw=raw.map(x=>x*room/Math.max(1,sum))}
        let x=0
        const cells=list.map((s,i)=>{const c={s,x,w:Math.max(1,raw[i])};x+=c.w+GAP;return c}),full=Math.max(0,x-GAP)
        let segs=null
        if(many){
          const base=list[0].start,T=Math.max(1,list.at(-1).end-base),room=Math.max(1,W-(list.length-1))
          segs=list.map((s,i)=>({s,x:(s.start-base)/T*room+i,w:Math.max(1,(s.end-s.start)/T*room)}))
        }
        return {list,many,cells,full,segs}
      },[shots,v.fps,v.frames,W])
      const {list,many,cells,full,segs}=layout
      const ideaSet=new Set(ideas)
      const cellOf=f=>cells.find(c=>c.s.start<=f&&c.s.end>f)||cells[f<list[0].start?0:cells.length-1]
      const xOf=f=>{const c=cellOf(f);return c.x+limit((f-c.s.start)/Math.max(1,c.s.end-c.s.start),0,1)*c.w}
      const dg=useCutDrag({cut,cells,W,many,GAP,view,off,full,picked,seek,held})
      const tk=useTakes({cut,cells,film})
      const framePx=px=>{
        const c=cells.find(c=>px<c.x+c.w+GAP/2)||cells.at(-1),n=c.s.end-c.s.start
        return c.s.start+limit(Math.floor((px-c.x)/c.w*n),0,Math.max(0,n-1))
      }
      const frameAt=clientX=>framePx(clientX-reel.current.getBoundingClientRect().left)
      if(many&&dg.d)off.current=limit(dg.d.off,0,Math.max(0,full-W))
      else if(many){
        const px=xOf(frame)
        if(px<off.current+W*.15||px>off.current+W*.85)off.current=px-W*.45
        off.current=limit(off.current,0,Math.max(0,full-W))
      }else off.current=0
      cutNow.strip={view,cells,off:off.current,slot,GAP}
      // Past 14 shots, the whole film in one thin line above the strip: a segment per shot, a frame round the part the strip
      // shows, his rings and the lamp's dots on its top edge. Pressing it goes there.
      let over=null
      if(many){
        const ovX=f=>{const g=segs.find(g=>g.s.start<=f&&g.s.end>f)||segs[f<list[0].start?0:segs.length-1];return g.x+limit((f-g.s.start)/Math.max(1,g.s.end-g.s.start),0,1)*g.w}
        const ovFrame=px=>{const g=segs.find(g=>px<g.x+g.w+.5)||segs.at(-1),n=g.s.end-g.s.start;return g.s.start+limit(Math.floor((px-g.x)/g.w*n),0,Math.max(0,n-1))}
        const jump=e=>{if(!disabled)seek(ovFrame(e.clientX-e.currentTarget.getBoundingClientRect().left))}
        const lo=ovX(framePx(off.current)),hi=ovX(framePx(Math.min(full,off.current+W)-1))
        over=h('div',{className:'cb-over','aria-hidden':true,onPointerDown:e=>{if(e.button)return;e.currentTarget.setPointerCapture(e.pointerId);jump(e)},
            onPointerMove:e=>{if(e.buttons&1)jump(e)}},
          segs.map(g=>h('i',{key:g.s.id,className:'cb-seg',style:{left:g.x+'px',width:g.w+'px',backgroundImage:'url("'+thumb(film,v.label,g.s.id)+'")'}})),
          h('i',{className:'cb-win',style:{left:lo-3+'px',width:Math.max(6,hi-lo+6)+'px'}}),
          marks.map(m=>h('i',{key:'r'+m.key,className:'cb-oring',style:{left:ovX(m.frame)+'px'}})),
          segs.filter(g=>ideaSet.has(g.s.id)).map(g=>h('i',{key:'d'+g.s.id,className:'cb-odot',style:{left:g.x+g.w/2+'px'}})))
      }
      const show=f=>{setSkim(f);glance(f)}
      // The preview ends when the pointer is no longer on the strip: a move over anything else on the page, or leaving the
      // window. Not `pointerleave` on the strip itself: a redraw of the cells under a still pointer can make Chrome send
      // one before the next move, and treating it as leaving put the playhead back in the picture for a frame mid-skim
      // and on the press. What is cleared is the strip's skim and the picture's glance (the cut's when his cut is up).
      const skimNow=useRef(skim),glanceNow=useRef(glance)
      skimNow.current=skim;glanceNow.current=glance
      useEffect(()=>{
        const out=e=>{
          if(skimNow.current==null||view.current?.contains(e.target))return
          setSkim(null);glanceNow.current(null)
        }
        const gone=e=>{if(e.relatedTarget||skimNow.current==null)return;setSkim(null);glanceNow.current(null)}
        window.addEventListener('pointermove',out,true)
        window.addEventListener('pointerout',gone,true)
        return ()=>{window.removeEventListener('pointermove',out,true);window.removeEventListener('pointerout',gone,true)}
      },[])
      function down(e){
        if(e.button||disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        e.currentTarget.setPointerCapture(e.pointerId)
        const f=frameAt(e.clientX);setSkim(null);seek(f)
        if(!e.target.closest('.cb-cut-grip')&&dg.down(e,f))return
        held.current=true
      }
      function move(e){
        if(disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        const how=dg.move(e)
        if(how==='lift'){held.current=false;return}
        if(how==='scrub')held.current=true
        else if(how)return
        const f=frameAt(e.clientX)
        if(held.current){if(f!==frame)seek(f)}
        else if(f!==skim)show(f)
      }
      const named=skim!=null?cellOf(skim):cellOf(frame),words=dg.tag||shots.length&&(captionOf?.(named.s)??named.s.caption)
      useLayoutEffect(()=>{
        const el=tag.current
        if(el)el.style.left=limit(named.x+named.w/2-off.current,el.offsetWidth/2,W-el.offsetWidth/2)+'px'
      })
      return div('cb-strip'+(many?' many':''),over,
        h('div',{ref:view,className:'cb-film'+(disabled?' off':''),role:'slider','aria-label':t('进度'),'aria-valuemin':0,'aria-valuemax':v.frames-1,
          'aria-valuenow':frame,'aria-valuetext':time(frame/v.fps),onPointerDown:down,onPointerMove:move,
          onPointerUp:e=>{const was=dg.up(e);if(held.current||was==='click')pick?.();held.current=false},
          onPointerCancel:()=>{dg.cancel();held.current=false},onLostPointerCapture:()=>{dg.cancel();held.current=false}},
          h('div',{ref:reel,className:'cb-reel',style:{width:full+'px',transform:off.current?'translateX('+(-off.current)+'px)':undefined}},
            cells.map((c,i)=>h('div',{key:c.s.id||'all','data-i':i,className:'cb-cell'+(c.s.id&&c.s.id===current?.id?' cur':'')+
              (skim!=null&&named===c?' hov':'')+(c.s.id&&c.s.id===lit?' lit':'')+(c.s.id&&c.s.id===picked?' pick':'')+
              (dg.d?' cb-cut-moving':'')+(dg.d?.i===i?' cb-cut-lift'+(dg.d.pop?' cb-cut-pop':''):''),'aria-current':!!c.s.id&&c.s.id===current?.id,
              style:{left:c.x+'px',width:c.w+'px',transform:dg.shift(i)}},
              c.s.id&&h('img',{loading:'lazy',alt:'',draggable:false,onDragStart:e=>e.preventDefault(),src:cutThumb(film,v.label,c.s)}),
              c.s.id&&stamp?.(c.s.id),c.s.id&&retextMark(film,v.label,c.s.id),
              c.s.id&&h(RecamMark,{film,version:v.label,shot:c.s.id}),dg.cell(c,i),tk.badge(c,i))),
            cells.filter(c=>c.s.id&&ideaSet.has(c.s.id)).map(c=>h('i',{key:'idea'+c.s.id,className:'cb-idea',role:'img',title:t('导演对这个镜头有话，在右上角的灯里'),'aria-label':t('导演对这个镜头有话，在右上角的灯里'),style:{left:c.x+c.w/2+'px'}})),
            pins?.(xOf),
            skim!=null&&h('i',{className:'cb-skim',style:{left:xOf(skim)+'px'}}),
            h('i',{className:'cb-playhead',style:{left:xOf(frame)+'px'}},dg.editable&&h('b',{className:'cb-cut-grip'})),
            dg.reel(),h('i',{key:'slot',ref:slot,className:'cb-cut-slot',hidden:true}),
            h(Ticks,{marks,frames:v.frames,size,seek,disabled,place:xOf,frameAt}))),
        tk.panel,div('cb-cap'+(dg.tag?' cb-cut-tag':''),!!words&&h('span',{ref:tag},words)))
    }
