    // ------------------------------------------------------------------ 换个角度 (task AH)
    // 44-pick's row calls cbRecam(shot). The picture keeps the frame under the playhead and stands it up as clay (53-relief):
    // he drags it round the middle of the picture, wheels or pinches it nearer. Only when he presses 用这个角度 does
    // Host render the same turn and keep it as a draft note; it goes to the composer as a chip, the
    // picture shows the frame and the new angle side by side, the cell on the strip carries a cube, 撤回 stays five seconds.
    // The row's arrow, Esc, another shot, playing, 换个角度 again, taking hold of the strip (a cell lifted to move, a trim
    // handle, the + on its seam), a pick on an open sample wall, or a line of words under the picture leave and keep nothing.
    Object.assign(paths,{minus:'M5 12h14'})
    // failed: frames whose depth failed; the next try asks Host once with retry=1 to start it again.
    // seq: every opening gets its own number, never reused, so an answer for an earlier opening is never taken for this one.
    const recamBus={open:null,marks:new Set(),seen:new Set(),failed:new Set(),seq:0}
    // Asking Host about one shot's angle (its key, recam:<film>:<cut>:<shot>) goes one request after another: Host keeps one
    // draft a shot and puts every new turn in its place, so each answer is dealt with before the next question goes.
    recamBus.queue=new Map()
    function recamQueue(key,fn){
      const run=(recamBus.queue.get(key)||Promise.resolve()).then(fn),tail=run.catch(()=>{})
      recamBus.queue.set(key,tail)
      tail.then(()=>{if(recamBus.queue.get(key)===tail)recamBus.queue.delete(key)})
      return run
    }
    function cbRecam(shot){if(shot){clayBus.close?.();recamBus.open?.(shot)}}
    // Leaving from elsewhere on the board (43-drag.js: a cell lifted to move, a trim handle, the + on its seam): recamBus.leave
    // is the one leave() below, so the white model closes the same way as Esc and a turn not kept leaves nothing.
    function cbRecamLeave(){recamBus.leave?.()}
    // A cell whose shot has a new angle asked for in this cut.
    function RecamMark({film,version,shot}){
      const [,tick]=useState(0)
      useEffect(()=>{const f=()=>tick(n=>n+1);recamBus.seen.add(f);return ()=>{recamBus.seen.delete(f)}},[])
      return recamBus.marks.has(film+'|'+version+'|'+shot)?h('span',{className:'cb-recam-mark',role:'img',title:t('你给这个镜头换过角度'),'aria-label':t('你给这个镜头换过角度')},icon('cube')):null
    }
    // Near an end of the range a drag moves less and stops at the end (the mock's 2° of give, 0.03 for distance).
    const recamDamp=(x,{min,max},s)=>x>max-s?max-s+Math.min(s,(x-max+s)*.42):x<min+s?min+s-Math.min(s,(min+s-x)*.42):x
    const RECAM_HOME={right:0,up:0,back:1}
    const recamMoved=c=>Math.abs(c.right)>=.05||Math.abs(c.up)>=.05||Math.abs(c.back-1)>=.005
    // A camera note as its chip: his words from Host, and under them what the director needs (as clapperboard_notes lists a
    // camera note). The one builder: a turn just kept and a note added back from the list read the same.
    function recamRef(film,label,n,{shot=n.shot?.id,caption,frame=n.frame,fps,recam=n.recam}){
      const p=n.cameraPaths||{}
      const img=[n.imagePath||'','机位：'+JSON.stringify(n.camera),'产物目录：'+(p.dir||''),'补全提示词：'+(p.prompt||''),'原画面：'+(p.frame||'')].join('\n')
      return {kind:'note',film,id:n.id,version:label,shot,caption:caption||'',at:Number.isFinite(frame)?time(frame/fps):'',words:n.comment,img,
        see:[rel('thumb',{film,version:label,shot}),rel('recam.media',{film,id:recam,name:'reproj'})]}
    }
    function Recam({film,v,shot,frame,pk,playing,video,sid,notes,setOffer,refresh,fail}){
      const label=v.label
      // The cube on the strip: every camera note of this film not yet passed.
      const marks=new Set((notes||[]).filter(n=>n.kind==='camera'&&n.state!=='passed'&&n.shot?.id).map(n=>film+'|'+n.version+'|'+n.shot.id))
      useEffect(()=>{
        if(marks.size===recamBus.marks.size&&[...marks].every(k=>recamBus.marks.has(k)))return
        recamBus.marks=marks;recamBus.seen.forEach(f=>f())
      })
      const [on,setOn]=useState(null),[cam,setCam]=useState(RECAM_HOME)
      const live=useRef({}),canvas=useRef(),layer=useRef(),still=useRef(),now=useRef(on)
      now.current=on
      // The one way out: on goes empty and the effects below drop the timers and the GL; a turn never kept leaves nothing.
      const leave=()=>setOn(null)
      recamBus.leave=leave
      recamBus.open=s=>{const n=++recamBus.seq;setOn(o=>o&&o.shot===s.id?null:{shot:s.id,frame,phase:'wait',since:performance.now(),n})}
      useEffect(()=>()=>{recamBus.open=null;recamBus.leave=null},[])
      // Gone from the page (another film, the board folded): the timers and the GL go with it, so nothing is kept for the
      // film he left, and an answer still on its way finds no opening to land in (keep deletes it).
      useEffect(()=>()=>{
        const L=live.current
        clearTimeout(L.reveal);cancelAnimationFrame(L.raf);L.gl?.drop()
        live.current={};now.current=null
      },[])
      useEffect(()=>{if(on&&(playing||pk.id!==on.shot||frame!==on.frame))leave()},[on,playing,pk.id,frame])
      // A hand on something that would change the board under the white model — a pick on a sample wall already open, a line
      // of words (its hit sits under the relief for the mouse; Tab still reaches it) — is leaving too: the picture closes
      // and keeps nothing, as Esc does. 43-drag.js calls recamBus.leave for a lifted cell, a trim handle and the + on a seam.
      useEffect(()=>{
        if(!on)return
        const away=e=>{if(e.target?.closest?.('.cb-pick-wall,.cb-retext-hit,.cb-retext-field'))leave()}
        document.addEventListener('pointerdown',away,true)
        document.addEventListener('focusin',away,true)
        return ()=>{document.removeEventListener('pointerdown',away,true);document.removeEventListener('focusin',away,true)}
      },[!!on])
      // Leaving drops the timers and the GL context; a turn that was never kept leaves nothing behind.
      useEffect(()=>{
        if(on)return
        const L=live.current
        clearTimeout(L.reveal);cancelAnimationFrame(L.raf);L.gl?.drop()
        live.current={};setCam(RECAM_HOME)
      },[on])
      // The frame as it stands, once: the waiting picture greys from it and the pair shows it on the left.
      useLayoutEffect(()=>{
        const el=video.current,c=still.current
        if(!on||!el||!c||c.dataset.n===String(on.n))return
        c.dataset.n=on.n;c.width=el.videoWidth||1280;c.height=el.videoHeight||720
        try{c.getContext('2d').drawImage(el,0,0,c.width,c.height)}catch{}
      })
      // The depth of this frame: Host answers 202 while it prepares (first: the model is still coming), polled; failed
      // puts the button back as it was, and one line says so: a view that only closes looks like a broken button.
      const key=on&&on.n
      useEffect(()=>{
        if(!on)return
        let alive=true,timer
        const params={film,version:label,frame:on.frame},fk=film+'|'+label+'|'+on.frame
        let retry=recamBus.failed.has(fk),first=false
        const gone=code=>{setOn(null);fail({code:code==='uv_missing'?'angle_tool':first?'angle_first':'angle'})}
        ;(async()=>{
          try{
            const meta=await request('depth.meta',params)
            for(;;){
              const r=await fetch(url('depth',retry?{...params,retry:1}:params),{cache:'no-store'})
              retry=false
              if(!alive)return
              if(r.ok&&/image\/png/.test(r.headers.get('content-type')||'')){
                recamBus.failed.delete(fk)
                const png=await reliefPng(await r.arrayBuffer())
                if(!alive)return
                const model=reliefModel(png,meta),wide=png.w>=png.h
                const cols=wide?240:Math.round(240*png.w/png.h),rows=wide?Math.round(240*png.h/png.w):240
                Object.assign(live.current,{meta,model,mesh:reliefMesh(model,cols,rows),P:model.pivot(meta.defaults?.pivot||[.5,.5]),
                  range:meta.range||meta.dragRange,cam:{...RECAM_HOME},raw:1})
                setOn(o=>o&&o.n===on.n?{...o,phase:'turn',ready:performance.now()}:o)
                return
              }
              const s=await r.json().catch(()=>({}))
              if(!alive)return
              if(s.state!=='preparing'){if(s.state==='failed')recamBus.failed.add(fk);gone(s.code);return}
              // The first time, Host is fetching the model (20–35 s): it says so in one sentence (say), shown on the picture.
              first=!!s.first
              if(s.first)setOn(o=>o&&o.n===on.n&&(!o.first||o.say!==(s.say||''))?{...o,first:true,say:s.say||''}:o)
              await new Promise(go=>{timer=setTimeout(go,1500)})
              if(!alive)return
            }
          }catch{if(alive)gone()}
        })()
        return ()=>{alive=false;clearTimeout(timer)}
      },[key])
      // One draw per animation frame while something moves: the camera, clay ⇄ picture, the shrink on the way in.
      function draw(){
        const L=live.current
        L.raf=0
        if(!L.gl)return
        const t=performance.now(),k=1-Math.exp(-(t-(L.last||t))/60)
        L.last=t
        let busy=L.dirty
        for(const [a,b] of [['mix','mixTo'],['scale','scaleTo'],['out','outTo']]){L[a]+=(L[b]-L[a])*k;if(Math.abs(L[b]-L[a])>.002)busy=true;else L[a]=L[b]}
        if(L.camTo){
          for(const a of ['right','up','back'])L.cam[a]+=(L.camTo[a]-L.cam[a])*k
          if(['right','up','back'].every(a=>Math.abs(L.camTo[a]-L.cam[a])<.01)){L.cam={...L.camTo};L.camTo=null}
          busy=true;setCam({...L.cam})
        }
        L.dirty=false
        L.gl.draw(reliefPose(L.P,L.cam),L.model,{mix:L.mix,out:L.out,scale:L.scale})
        L.count=(L.count||0)+1
        if(busy)L.raf=requestAnimationFrame(draw)
      }
      const kick=()=>{const L=live.current;if(!L.raf)L.raf=requestAnimationFrame(draw)}
      // The GL relief, once the depth is in; it starts as the picture at full size and settles into clay at 0.74.
      // No WebGL: the frame itself turns in CSS 3D (on.flat), as the mock did.
      useLayoutEffect(()=>{
        const L=live.current,c=canvas.current
        if(!on||on.phase==='wait'||!c||!L.mesh)return
        const fit=()=>{const d=Math.min(2,devicePixelRatio||1);c.width=Math.round(c.clientWidth*d);c.height=Math.round(c.clientHeight*d);L.dirty=true;kick()}
        fit()
        L.gl=reliefGL(c,still.current,L.mesh)
        if(!L.gl){setOn(o=>o&&{...o,flat:true});return}
        Object.assign(L,{mix:on.ready-on.since>400?.25:1,mixTo:0,scale:1,scaleTo:.74,out:0,outTo:0})
        kick()
        // For measuring: n frames turning, back comes the frame rate.
        // For measuring, not for him: cbBench gives frames a second turning on animation frames and the cost of one draw;
        // cbShot draws one camera at the picture's own size and returns it, to lay beside Host's reproj.png.
        c.cbBench=async(n=120)=>{
          const was=L.cam,turn=i=>reliefPose(L.P,{...was,right:Math.sin(i/9)*12}),o={mix:L.mix,out:L.out,scale:L.scale}
          let t=performance.now()
          for(let i=0;i<20;i++){L.gl.draw(turn(i),L.model,o);L.gl.wait()}
          const drawMs=+((performance.now()-t)/20).toFixed(2)
          const fps=await new Promise(done=>{let i=0;t=performance.now();const step=()=>{L.gl.draw(turn(i),L.model,o);if(++i<n)requestAnimationFrame(step);else done(Math.round(n*1000/(performance.now()-t)))};step()})
          L.dirty=true;kick()
          return {fps,drawMs,cells:L.mesh.idx.length/3}
        }
        c.cbCount=()=>L.count||0
        c.cbShot=cam=>{L.gl.draw(reliefPose(L.P,{...RECAM_HOME,...cam}),L.model,{mix:1,out:0,scale:1});const u=c.toDataURL('image/png');L.dirty=true;kick();return u}
        const seen=new ResizeObserver(fit)
        seen.observe(c)
        return ()=>seen.disconnect()
      },[on?.n,on&&on.phase!=='wait'])
      const range=()=>live.current.range||{right:{min:-15,max:15},up:{min:-5,max:15},back:{min:.8,max:1.1}}
      // Turning: clay with a little of the picture. Still for 300ms: preview only.
      function touch(){
        const L=live.current
        clearTimeout(L.reveal)
        L.mixTo=.15;L.outTo=0;L.dirty=true;kick()
        if(now.current?.phase==='pair')setOn(o=>o&&{...o,phase:'turn'})
      }
      function rest(){
        const L=live.current
        L.reveal=setTimeout(()=>{L.mixTo=1;L.outTo=.65;kick()},300)
      }
      function down(e){
        const L=live.current
        if(e.button||!L.mesh||L.posting||e.target.closest('.cb-recam-keys,.cb-recam-x'))return
        e.currentTarget.setPointerCapture(e.pointerId)
        L.drag={x:e.clientX,y:e.clientY,from:{...L.cam},w:e.currentTarget.clientWidth||800};L.camTo=null
        touch()
      }
      // Across the picture the mock's 0.084° a pixel at its 776: the frame follows the hand (the camera goes the other way).
      function move(e){
        const L=live.current,g=L.drag
        if(!g)return
        const k=65/g.w,r=range()
        L.cam={...L.cam,right:recamDamp(g.from.right-(e.clientX-g.x)*k,r.right,2),up:recamDamp(g.from.up-(e.clientY-g.y)*k,r.up,2)}
        L.dirty=true;kick();setCam({...L.cam})
      }
      function lift(){const L=live.current;if(!L.drag)return;L.drag=null;setCam({...L.cam});rest()}
      useEffect(()=>{
        const el=layer.current
        if(!el)return
        const wheel=e=>{
          const L=live.current
          if(!L.mesh||L.posting)return
          e.preventDefault()
          const r=range().back
          L.raw=limit((L.raw??L.cam.back)+e.deltaY*(e.ctrlKey?.006:.0006),r.min-.1,r.max+.1)
          L.camTo=null;L.cam={...L.cam,back:recamDamp(L.raw,r,.03)};setCam({...L.cam})
          touch();rest()
        }
        el.addEventListener('wheel',wheel,{passive:false})
        return ()=>el.removeEventListener('wheel',wheel)
      },[!!on])
      function nudge(to){
        const L=live.current
        if(!L.mesh||L.posting)return
        const r=range().back
        L.camTo={...L.cam,...to,back:limit(to.back??L.cam.back,r.min,r.max)};L.raw=L.camTo.back
        touch();rest()
      }
      const chipRef=(n,recam,o)=>recamRef(film,label,n,{shot:o.shot,caption:shot?.caption,frame:o.frame,fps:v.fps,recam})
      const notesNow=useRef(notes)
      notesNow.current=notes
      async function keep(){
        const L=live.current,o=now.current
        if(!o||!L.mesh||L.drag||L.posting)return
        const c={...(L.camTo||L.cam)}
        if(!recamMoved(c))return
        // One chip per shot on this cut (recam:<film>:<cut>:<shot>): a new turn replaces it, also after leaving and coming
        // back. One that cannot be replaced now (a quote in the draft) keeps nothing and says so.
        const key='recam:'+film+':'+label+':'+o.shot
        if(sid&&!chipFree(sid,key))return fail(chipStuck())
        L.posting=true
        setOn(x=>x&&x.n===o.n?{...x,phase:'keep'}:x)
        try{
          await recamQueue(key,async()=>{
            // A draft of this shot's angle there before this turn (its chip, or the note itself): Host puts this one in its
            // place, whether he is still here or not.
            const had=!!(sid&&chipAt(sid,key))||(notesNow.current||[]).some(x=>x.kind==='camera'&&x.state==='draft'&&x.version===label&&x.shot?.id===o.shot)
            const r=await post('recam',{film,version:label,shot:o.shot,frame:o.frame,
              camera:{right:+c.right.toFixed(2),up:+c.up.toFixed(2),back:+c.back.toFixed(3),pivot:[.5,.5]}})
            const n=r.note,here=now.current?.n===o.n
            // He left while Host rendered it, with nothing kept for this shot before: nothing stays.
            if(!here&&!had){await post('note.update',{film,note:n.id,delete:true}).then(refresh,()=>{});return}
            // Still here, or the turn took the place of an earlier one: the chip under the shot's key becomes this one, so the
            // composer never carries a turn Host no longer has.
            if(sid)putChip(sid,key,chipRef(n,r.recam.id,o),t('换个角度'))
            if(!here)return refresh()
            setOffer({id:'recam'+n.id,source:'clapperboard-note:'+n.id,act:()=>takeBack(n.id,key)})
            setOn(x=>x&&x.n===o.n?{...x,phase:'pair',pair:{note:n.id,recam:r.recam.id}}:x)
            refresh()
          })
        }catch(e){
          if(e.code!=='camera_unchanged')fail(e)
          setOn(x=>x&&x.n===o.n&&x.phase==='keep'?{...x,phase:'turn'}:x)
        }finally{L.posting=false}
      }
      // 条被手删（30-chat.js forgetThings）：和撤回一样，画面回到他转到的那一下（前后对照收起）；点了恢复，对照回来。
      const gonePair=useRef(null)
      useThings(e=>{
        if(e.film!==film)return
        const ids=(e.items||[]).filter(i=>i.type==='note').map(i=>i.id),cur=now.current
        if(e.type==='gone'&&cur?.pair&&ids.includes(cur.pair.note)){
          gonePair.current={n:cur.n,pair:cur.pair}
          setOn(x=>x&&x.pair?.note===cur.pair.note?{...x,phase:'turn',pair:null}:x)
        }
        const g=gonePair.current
        if(g&&ids.includes(g.pair.note)&&(e.type==='back'||e.type==='purged')){
          gonePair.current=null
          if(e.type==='back')setOn(x=>x&&x.n===g.n&&!x.pair&&x.phase==='turn'?{...x,phase:'pair',pair:g.pair}:x)
        }
      })
      // 撤回: the chip and the draft go, the picture goes back to the turn he had. The host failing puts the chip back.
      async function takeBack(id,key){
        try{
          await recamQueue(key,()=>withdraw(sid,'clapperboard-note:'+id,()=>post('note.update',{film,note:id,delete:true})))
          setOn(x=>x&&x.pair?.note===id?{...x,phase:'turn',pair:null}:x)
          await refresh()
        }catch(e){fail(e)}
      }
      if(!on)return null
      const r=range(),x=-cam.right,y=cam.up,z=1.9-cam.back,end=(a,{min,max})=>Math.abs(a-min)<.01||Math.abs(a-max)<.01
      const phase=on.phase,turning=phase==='turn'||phase==='keep'
      const flat=on.flat&&phase!=='wait'?{transform:'perspective(850px) rotateY('+x+'deg) rotateX('+y+'deg) scale('+(.74*z)+')'}:undefined
      return h('div',{ref:layer,className:'cb-recam '+phase+(on.first?' first':'')+(on.flat?' flat':''),
          onPointerDown:down,onPointerMove:move,onPointerUp:lift,onPointerCancel:lift},
        h('canvas',{ref:still,className:'cb-recam-still','aria-hidden':true,style:flat}),
        phase!=='wait'&&!on.flat&&h('canvas',{ref:canvas,className:'cb-recam-relief','aria-hidden':true}),
        phase==='wait'&&on.first&&!!on.say&&h('p',{className:'cb-recam-say',role:'status'},t(on.say)),
        phase==='pair'&&h('img',{className:'cb-recam-new',key:on.pair.recam,src:url('recam.media',{film,id:on.pair.recam,name:'reproj'}),alt:'',draggable:false}),
        turning&&h('svg',{className:'cb-recam-orbit',viewBox:'0 0 800 450','aria-hidden':true},
          h('path',{d:'M120 406Q400 460 680 406'}),h('path',{d:'M60 86Q24 225 60 364'}),
          h('path',{className:end(cam.right,r.right)?'limit':'',d:'M120 398l-3 16 M680 398l3 16'}),
          h('path',{className:end(cam.up,r.up)?'limit':'',d:'M52 84l16 4 M52 366l16 -4'}),
          h('circle',{r:7,cx:400+x*18.66,cy:433-27*(x/15)**2}),h('circle',{r:7,cy:364-(y+5)*13.9,cx:42+18*((y-5)/10)**2}),
          h('path',{className:end(cam.back,r.back)?'limit':'',d:'M740 160v130'}),h('circle',{r:6,cx:740,cy:290-(z-.8)*433})),
        btn(icon('close'),leave,'cb-tool cb-recam-x',{title:t('关闭'),'aria-label':t('关闭')}),
        phase!=='wait'&&div('cb-recam-keys',
          div('cb-group',btn(icon('minus'),()=>nudge({back:cam.back+.1}),'',{'aria-label':t('远一点')}),
            btn(t('回正'),()=>nudge(RECAM_HOME),'',{disabled:!recamMoved(cam)}),
            btn(icon('add'),()=>nudge({back:cam.back-.1}),'',{'aria-label':t('近一点')})),
          phase==='turn'&&!live.current.drag&&recamMoved(cam)&&btn(group(icon('check'),t('用这个角度')),keep,'cb-primary cb-recam-keep'),
          phase==='pair'&&sid&&chipIn(sid,'clapperboard-note:'+on.pair.note)&&h(SaidQueued,{stay:true})))
    }
    STYLES.push(`
 .cb-view .cb-recam{position:absolute;inset:0;z-index:4;cursor:grab;touch-action:none;overflow:hidden}
 .cb-view .cb-recam:active{cursor:grabbing}
 .cb-view .cb-recam::before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse,var(--raise-2),transparent 72%),var(--stage);
  opacity:1;transition:opacity 240ms var(--curve)}
 .cb-view .cb-recam.wait{cursor:default}
 .cb-view .cb-recam.wait::before{opacity:0}
 .cb-view .cb-recam canvas{position:absolute;inset:0;width:100%;height:100%}
 .cb-view .cb-recam-still{opacity:0;transition:opacity 200ms var(--curve)}
 .cb-view .cb-recam.wait .cb-recam-still{filter:grayscale(1) contrast(.62) brightness(1.18);animation:cb-recam-grey 6s cubic-bezier(.3,.7,.4,1) forwards,
  cb-recam-breathe 2.4s 6s ease-in-out infinite alternate}
 .cb-view .cb-recam.wait.first .cb-recam-still{animation:cb-recam-grey 40s cubic-bezier(.3,.7,.4,1) forwards,cb-recam-breathe 2.4s 40s ease-in-out infinite alternate}
 @keyframes cb-recam-grey{from{opacity:0}to{opacity:.9}}
 .cb-view .cb-recam-say{position:absolute;left:16px;right:16px;bottom:16px;width:fit-content;margin:0 auto;padding:8px 16px;border-radius:16px;background:var(--raise);color:var(--ink);
  font-size:13px;line-height:18px;text-align:center;text-wrap:pretty;pointer-events:none;animation:cb-arrive 240ms var(--curve)}
 @keyframes cb-recam-breathe{from{opacity:.9}to{opacity:.7}}
 .cb-view .cb-recam.flat .cb-recam-still{opacity:1;filter:grayscale(1) contrast(.7) brightness(1.15);transition:transform 140ms var(--curve)}
 .cb-view .cb-recam.keep .cb-recam-relief{animation:cb-recam-breathe 1.2s ease-in-out infinite alternate}
 .cb-view .cb-recam.pair .cb-recam-relief{opacity:0}
 .cb-view .cb-recam.pair .cb-recam-still,.cb-view .cb-recam-new{position:absolute;inset:auto;top:50%;width:calc(50% - 4px);height:auto;aspect-ratio:var(--ar);
  opacity:1;transform:translateY(-50%);animation:cb-recam-in 240ms var(--curve)}
 .cb-view .cb-recam.pair .cb-recam-still{left:0}
 .cb-view .cb-recam-new{right:0;outline:2px solid var(--accent);outline-offset:-2px}
 @keyframes cb-recam-in{from{opacity:0}}
 .cb-view .cb-recam-orbit{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
 .cb-view .cb-recam-orbit path,.cb-view .cb-recam-orbit circle{stroke:var(--sub);stroke-width:1.5;fill:none;vector-effect:non-scaling-stroke}
 .cb-view .cb-recam-orbit circle{fill:var(--accent);stroke:var(--white)}
 .cb-view .cb-recam-orbit .limit{stroke:var(--accent);stroke-width:4}
 .cb-view .cb-recam-x{position:absolute;z-index:1;right:8px;top:8px;border-radius:50%;background:var(--raise);color:var(--ink);cursor:pointer}
 .cb-view .cb-recam-x:hover{background:var(--raise-2)}
 .cb-view .cb-recam-keys{position:absolute;left:8px;top:8px;max-width:calc(100% - 68px);display:flex;align-items:center;flex-wrap:wrap;gap:8px;cursor:default;animation:cb-recam-in 240ms var(--curve)}
 .cb-view .cb-recam-keys .cb-told{background:var(--stage);border-radius:16px;padding:4px 12px}
 .cb-view .cb-recam-keys button{min-width:44px;height:44px;padding:0 12px;justify-content:center;font-size:14px}
 .cb-view .cb-recam-keys .cb-group button{padding:0 12px}
 .cb-view .cb-recam-keys .cb-recam-keep{padding:0 20px}
 .cb-view:has(.cb-recam) .cb-saids{opacity:0;transition:opacity 200ms var(--curve)}
 .cb-recam-mark{position:absolute;z-index:3;left:6px;bottom:6px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;
  background:var(--accent);color:var(--white);pointer-events:none;animation:cb-pop 200ms var(--curve)}
 .cb-recam-mark svg{width:14px;height:14px}
 .cb-cell:has(.cb-recam-mark) .cb-pick-stamps{left:31px}
 .cb-cell:has(>.cb-retext-mark) .cb-recam-mark{left:31px}
 .cb-cell:has(>.cb-retext-mark):has(.cb-recam-mark) .cb-pick-stamps{left:56px}
`)
