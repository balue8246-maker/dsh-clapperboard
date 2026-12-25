    // ------------------------------------------------------------------ 白模: under the film
    // 白模 by the pen pulls the film open along a line: on its left the white model of the same frame, on its right the film.
    // Both go together when it plays. He takes hold of whatever he sees, on either side: a person, a hand, a head, a thing;
    // empty space is the camera. The line gives way as soon as something moves. Where the film stands is the moment he
    // changes. Letting go keeps it: one draft for the shot on this cut, one chip, always the latest. Nothing is asked.
    Object.assign(paths,{doll:'M15 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 8v7M5 12l7-2 7 2M8 22l4-7 4 7'})
    const clayBus={close:null,marks:new Set(),seen:new Set()}
    const CLAY_ASK='给这一镜搭一个白模，我想自己摆'
    const clayKey=(film,label,shot)=>'clay:'+film+':'+label+':'+shot
    // What did not go through goes again after 1, 3 and 8 seconds, then waits for him. The composer (busy sending) is only looked at.
    const CLAY_AGAIN=[1000,3000,8000],CLAY_LOOK=500,CLAY_LOOKS=240,CLAY_LATE=24,CLAY_LOOSE=[800]
    // Two poses that show the same, whatever each remembers of who set it.
    const clayAlike=(a,b)=>pollSame(JSON.parse(JSON.stringify({...a,his:0})),{...b,his:0})
    // Host's answer about a shot. A pose that only says 「as delivered」 is the delivered one.
    function clayHas(r){
      const mine=r.draft||r.sent
      return {base:r.scene,scene:mine&&!clayAlike(mine.scene,r.scene)?mine.scene:r.scene,note:r.draft?.note||null,had:[r.sent?.note.id,r.draft?.note.id].filter(Boolean)}
    }
    // What he moved between two poses, put on top of a third. Null when that cannot be: a step taken back leaves nothing to
    // put there, and what he held may be gone.
    function clayOver(was,now,top){
      const old=was.his||[],his=now.his||[],find=(all,x)=>all.find(y=>y.path===x.path&&y.f===x.f)
      const fresh=his.filter(x=>!pollSame(find(old,x)?.v,x.v))
      if(!fresh.length||old.some(x=>!find(his,x)&&!fresh.some(y=>y.path===x.path)))return null
      for(const x of fresh){
        const [who,part='']=x.path.split('.'),had=find(old,x)?.v
        if(who!=='camera'&&!top.people?.[who]&&!top.things?.[who])return null
        // The camera is one look: taken whole. Of anything else only what this drag changed.
        const v=had&&who!=='camera'?Object.fromEntries(Object.entries(x.v).filter(([n,y])=>!pollSame(had[n],y))):{...x.v}
        // A hand that reached further took her back along.
        if(/^[lr]h$/.test(part)){
          const [a,b]=[was,now].map(z=>Clay.sample(Clay.personKeys(z.people[who]),x.f,z.people[who].ease).lean)
          if(a!==b)v.lean=b
        }
        const r=Clay.change(top,who,x.f,v)
        top=Clay.remember(r.scene,x.path,r.f)
      }
      return top
    }
    // A cell whose shot he has moved in the white model on this cut.
    function ClayMark({film,version,shot}){
      const [,tick]=useState(0)
      useEffect(()=>{const f=()=>tick(n=>n+1);clayBus.seen.add(f);return ()=>{clayBus.seen.delete(f)}},[])
      return clayBus.marks.has(film+'|'+version+'|'+shot)?h('span',{className:'cb-recam-mark',role:'img',title:t('你摆过这个镜头的白模'),'aria-label':t('你摆过这个镜头的白模')},icon('doll')):null
    }
    // The seconds of a pose, for the row: 开头, 1.6 秒, 结尾. More than five poses: only the two ends.
    function clayTimes(scene){
      const all=Clay.moments(scene),last=scene.frames-1,few=all.length>5?[0,last]:all
      return few.map(f=>({f,name:f===0?t('开头'):f===last?t('结尾'):t('{n} 秒').replace('{n}',(f/scene.fps).toFixed(1))}))
    }
    function useClay({film,v,shot,frame,playing,sid,notes,refresh,fail,seek,stop,play,blocked,enter,size}){
      const label=v.label,key=shot?film+'|'+label+'|'+shot.id:''
      const [on,setOn]=useState(false),[line,setLine]=useState(0),[hot,setHot]=useState(null),[who,setWho]=useState(null)
      const [,tick]=React.useReducer(n=>n+1,0)
      // One entry a shot and cut: base (as delivered), scene (as it stands), pose (as he last let go of it), saved (the pose Host has),
      // steps (to go back), note (his draft at Host), had (every note of his here this page has held).
      const book=useRef(new Map()).current,live=useRef({}),canvas=useRef(),layer=useRef(),solo=useRef(null)
      const e=book.get(key),scene=on&&shot?.clay?e?.scene:null,f=shot?limit(frame-shot.start,0,(scene?.frames||1)-1):0,aspect=size[0]/size[1]
      const close=()=>{setOn(false);setLine(0);setHot(null);live.current.held=null}
      clayBus.close=on?close:null
      const open=()=>{if(on)return close();cbRecamLeave();enter();setOn(true)}
      useEffect(()=>()=>{clayBus.close=null},[])
      useEffect(()=>{if(on&&blocked)close()},[on,blocked])
      const marks=new Set((notes||[]).filter(n=>n.kind==='clay'&&n.state!=='passed'&&n.shot?.id).map(n=>film+'|'+n.version+'|'+n.shot.id))
      useEffect(()=>{
        if(marks.size===clayBus.marks.size&&[...marks].every(k=>clayBus.marks.has(k)))return
        clayBus.marks=marks;clayBus.seen.forEach(x=>x())
      })
      useEffect(()=>{
        const had=book.get(key)
        if(!on||!shot?.clay||live.current.held||had&&(had.busy||had.table===v.table))return
        // Handed in again under the same version: what he sees stays up until the new one is here, and is left alone when it is the same.
        if(had)had.table=v.table
        else book.set(key,{table:v.table})
        request('clay',{film,version:label,shot:shot.id}).then(r=>{
          if(had?.base&&pollSame(had.base,r.scene))return
          if(had&&(had.busy||holding())){had.table=null;return}
          // Something of his is still on its way: it goes on top of the new one instead of under it.
          if(had?.at&&had.pose!==had.saved){renew(had,r);return save(had)}
          const now=clayHas(r)
          book.set(key,{...now,pose:now.scene,saved:now.scene,steps:[],tried:[],table:v.table})
        },error=>{if(!had?.scene)book.set(key,{error,table:v.table})}).finally(tick)
      },[on,key,shot?.clay,e,v.table,!!live.current.held,!!e?.busy])
      // The line comes in to the middle (or beside whoever stands there), so the first thing he sees is one picture in its two layers; a shot he has already
      // moved no longer agrees with the film and opens whole.
      useEffect(()=>{
        if(!scene)return
        const id=requestAnimationFrame(()=>setLine(x=>{
          if(x)return x
          live.current.put=e.scene===e.base?Clay.clearOf(scene,f,aspect):0
          return live.current.put||1
        }))
        return ()=>cancelAnimationFrame(id)
      },[!!scene,key])
      // Until he moves the line himself it steps aside for whoever stands there at the moment he stops on.
      useEffect(()=>{
        if(!scene||playing)return
        const id=setTimeout(()=>setLine(x=>x&&x===live.current.put?live.current.put=Clay.clearOf(scene,f,aspect):x),120)
        return ()=>clearTimeout(id)
      },[f,playing,!!scene])
      // The drawing. The canvas is made once; its size follows the picture's.
      useLayoutEffect(()=>{
        const c=canvas.current,L=live.current
        if(!c)return
        L.gl=clayGL(c);L.none=!L.gl
        const fit=()=>{const d=Math.min(2,devicePixelRatio||1);c.width=Math.max(2,Math.round(c.clientWidth*d));c.height=Math.max(2,Math.round(c.clientHeight*d));L.paint?.()}
        fit()
        const watch=new ResizeObserver(fit);watch.observe(c)
        if(L.none)tick()
        return ()=>{watch.disconnect();L.gl?.drop();L.gl=null}
      },[!!scene])
      useLayoutEffect(()=>{const L=live.current;L.paint=()=>{if(L.gl&&scene)L.gl.draw(scene,f)};L.paint()},[scene,f,!!canvas.current])
      // 放一遍: this shot alone, then it stands on its last frame.
      useEffect(()=>{
        if(!playing){if(solo.current?.went)solo.current=null;return}
        const s=solo.current
        if(!s)return
        s.went=true
        if(frame>=s.end-1){solo.current=null;stop();seek(s.end-1)}
      },[playing,frame])
      function again(){solo.current={end:shot.end};seek(shot.start);requestAnimationFrame(()=>requestAnimationFrame(play))}
      // ---- keeping: one question at a time for a shot, always with the pose as he last let go of it. 记下了 is said only once Host
      // has that very pose. What fails goes again by itself; when that does not help either, the picture says so and waits for him.
      const holding=()=>!!(live.current.held||live.current.near)
      async function forget(x,k){
        if(!x.note)return
        await withdraw(sid,k,()=>post('note.update',{film:x.at.film,note:x.note.id,delete:true}).catch(err=>{
          // It went out in the meantime: asked again, there is now something to take back.
          if(err.code==='already_sent')x.more=true
          else if(err.code!=='note_not_found')throw err
        }))
        x.note=null
      }
      // Another page of his has kept a newer pose: that one is taken, with what he moved here since on top.
      function renew(x,r){
        const now=clayHas(r),base=pollSame(x.base,now.base)?x.base:now.base,top=now.scene===now.base?base:now.scene
        // Or it is this page's own, and only the answer got lost.
        const own=x.tried.find(z=>clayAlike(z,top))
        if(own)x.saved=own
        else{
          const mine=x.pose===x.saved?top:x.pose===x.base?null:clayOver(x.saved,x.pose,top)
          Object.assign(x,{saved:top,pose:mine||top,scene:mine||top,steps:mine&&mine!==top?[top]:[],theirs:!mine})
        }
        Object.assign(x,{base,note:now.note,put:now.note,had:[...x.had,...now.had],tried:[],newer:false})
      }
      async function hand(x){
        const {k,film,label,shot,frame,fps}=x.at
        if(sid&&!chipFree(sid,k)||x.newer&&holding())throw chipStuck()
        if(x.newer){
          const r=await request('clay',{film,version:label,shot:shot.id})
          if(holding())throw chipStuck()
          renew(x,r)
        }
        const pose=x.pose
        if(pose!==x.saved||x.tried.length)try{
          x.tried.push(pose)
          const {note}=await post('clay',{film,version:label,shot:shot.id,frame,scene:pose,draft:x.note?.id||null,
            sent:x.had.filter(n=>n!==x.note?.id||chipSentOff('clapperboard-note:'+n))})
          Object.assign(x,{note,put:note,saved:pose,tried:[]});x.had.push(note.id)
        }catch(err){
          // Without a code nobody knows whether Host kept it.
          if(err.code)x.tried.pop()
          if(['clay_newer','stale'].includes(err.code)){
            x.newer=true
            if(x.tries++<CLAY_AGAIN.length){x.more=true;return}
          }
          if(err.code!=='clay_unchanged')throw err
          await forget(x,k)
          x.put=null
          if(!x.more)Object.assign(x,{saved:pose,tried:[]})
        }
        if(sid&&x.put)putChip(sid,k,{...noteRef(film,x.put,{caption:shot.caption,fps,size}),key:k},t('白模'))
        x.put=null
      }
      live.current.save=save
      async function save(x){
        clearTimeout(x.timer)
        if(x.busy){x.more=true;return}
        x.busy=true;tick()
        let err=null
        try{do{x.more=false;await hand(x)}while(x.more)}catch(e){err=e}
        x.busy=false
        if(err&&x.more)return save(x)
        if(err){
          const waits=err.message==='composer',ms=waits?x.looks++<CLAY_LOOKS&&CLAY_LOOK:CLAY_AGAIN[x.tries++]
          if(ms)x.timer=setTimeout(()=>live.current.save(x),ms)
          if((!ms||waits&&x.looks>CLAY_LATE)&&!x.stuck){
            x.stuck=true
            if(live.current.up!==x)fail(err)
          }
        }else x.stuck=false
        tick()
        if(!err)try{await refresh()}catch(e){fail(e)}
      }
      function keep(x){
        Object.assign(x,{pose:x.scene,theirs:false,tries:0,looks:0,at:{k:clayKey(film,label,shot.id),film,label,shot,frame,fps:v.fps}})
        tick();save(x)
      }
      function put(next,path,at){
        const x=book.get(key)
        x.steps=[...x.steps,x.scene].slice(-60);x.scene=path?Clay.remember(next,path,at):next
        keep(x)
      }
      function back(){const x=book.get(key);if(!x?.steps.length)return;x.scene=x.steps.at(-1);x.steps=x.steps.slice(0,-1);keep(x)}
      // What he sees is what goes out with his next message: a pose of his that is still unsent is in this page's box too, also when
      // he moved it before the film had a director, or on another page. One he took out by hand stays out.
      const out=useRef(new Set()).current
      useEffect(()=>{
        if(!sid)return
        let n=0,off=false,id=0
        const loose=()=>(notes||[]).filter(x=>x.kind==='clay'&&x.state==='draft'&&x.version===label&&x.shot?.id&&!out.has(x.id)
          &&!chipIn(sid,'clapperboard-note:'+x.id)&&!chipSentOff('clapperboard-note:'+x.id))
        async function look(){
          const left=loose()
          if(!left.length)return
          if(left.some(x=>!chipFree(sid,clayKey(film,label,x.shot.id))||book.get(film+'|'+label+'|'+x.shot.id)?.busy)){if(++n<20)id=setTimeout(look,500);return}
          for(const x of left){
            // The list may be old: it went out, or was moved again, on the other page.
            const now=await request('clay',{film,version:label,shot:x.shot.id}).catch(()=>null)
            const k=clayKey(film,label,x.shot.id)
            if(off)return
            if(now?.draft?.note.id!==x.id||!loose().includes(x)||!chipFree(sid,k))continue
            try{putChip(sid,k,{...noteRef(film,x,{caption:x.shot.id===shot?.id?shot.caption:'',fps:v.fps,size}),key:k},t('白模'))}catch(err){console.warn('[clapperboard] clay chip',err)}
          }
          tick()
        }
        id=setTimeout(look,CLAY_LOOSE[0])
        return ()=>{off=true;clearTimeout(id)}
      },[sid,film,label,notes])
      // Moved on another page while this one stands open: the picture follows, unless he has something in his hand here.
      useEffect(()=>{
        const x=book.get(key),idle=()=>book.get(key)===x&&!x.busy&&!holding()&&x.pose===x.saved
        if(!on||!x?.scene||!idle())return
        const theirs=(notes||[]).find(n=>n.kind==='clay'&&n.state==='draft'&&n.version===label&&n.shot?.id===shot.id)
        if(!theirs||x.had.includes(theirs.id))return
        request('clay',{film,version:label,shot:shot.id}).then(r=>{if(idle()){renew(x,r);tick()}},()=>{})
      },[on,key,notes,!!e?.busy])
      // The chip taken out by hand is the same as going back to what was delivered; brought back, the pose is there again.
      useThings(ev=>{
        if(ev.film!==film||!['gone','back','purged'].includes(ev.type))return
        const ids=(ev.items||[]).filter(i=>i.type==='note').map(i=>i.id)
        ids.forEach(i=>ev.type==='back'?out.delete(i):out.add(i))
        for(const [k,x] of book)if(ids.includes(x.note?.id)||ids.includes(x.was)){
          if(ev.type==='gone'&&!x.busy){clearTimeout(x.timer);Object.assign(x,{was:x.note?.id,note:null,kept:{scene:x.saved,pose:x.saved,saved:x.saved,steps:x.steps},scene:x.base,pose:x.base,saved:x.base,steps:[],tried:[],put:null,stuck:false})}
          if(ev.type==='back'&&x.kept){Object.assign(x,x.kept,{note:{id:x.was},kept:null})}
          tick()
        }
      })
      useEffect(()=>{
        if(!on)return
        const undo=ev=>{
          if(ev.key.toLowerCase()!=='z'||!(ev.metaKey||ev.ctrlKey)||ev.shiftKey||ev.altKey||ev.target.closest?.('input,textarea,[contenteditable]')||!book.get(key)?.steps?.length)return
          ev.preventDefault();ev.stopPropagation();back()
        }
        document.addEventListener('keydown',undo,true)
        return ()=>document.removeEventListener('keydown',undo,true)
      })
      // ---- his hand
      const inHand=live.current.held?.path,dots=scene?(inHand?Clay.handles(scene,f).filter(x=>x.path===inHand):Clay.inSight(scene,f,aspect,book.get(key)?.last)).map(x=>({...x,...Clay.project(Clay.cameraAt(scene,f),aspect,x.at)})).filter(x=>x.z>.1&&x.u>0&&x.u<1&&x.v>0&&x.v<1):[]
      const people=Object.keys(scene?.people||{}),lead=who&&people.includes(who)?who:people[0]
      const spot=ev=>{const r=layer.current.getBoundingClientRect();return {u:(ev.clientX-r.left)/r.width,v:(ev.clientY-r.top)/r.height,w:r.width,h:r.height}}
      function find(ev){
        // In a wide shot she is small: her dots reach less far, or there would be no body left to take hold of.
        const p=spot(ev),me=scene.people?.[lead],cam=me&&Clay.cameraAt(scene,f),foot=me&&Clay.personAt(me,f).at,tall=me?Math.abs(Clay.project(cam,aspect,[...foot,0]).v-Clay.project(cam,aspect,[...foot,1.65]).v)*p.h:1e3
        const near=Math.min(ev.pointerType==='touch'?28:17,Math.max(7,tall*.08))
        let best=null,d=near
        for(const x of dots)if(x.path.split('.')[0]===lead){const q=Math.hypot((x.u-p.u)*p.w,(x.v-p.v)*p.h);if(q<d){d=q;best=x}}
        if(best)return {path:best.path}
        return Clay.pick(scene,f,aspect,p.u,p.v)||{path:'camera'}
      }
      function down(ev){
        if(!scene||ev.defaultPrevented||ev.target.closest('button'))return
        if(playing)stop()
        ev.preventDefault()
        layer.current.closest('.cb-view')?.focus({preventScroll:true})
        ev.currentTarget.setPointerCapture?.(ev.pointerId)
        const got=find(ev),p=spot(ev),pan=ev.button===2||ev.button===1||ev.shiftKey
        live.current.held={...got,path:pan?'camera':got.path,pan,x:ev.clientX,y:ev.clientY,p,scene,f,grab:pan?null:Clay.grab(scene,f,aspect,got.path,p.u,p.v,got.at||null)}
        setHot(pan?null:got.path)
      }
      function move(ev){
        const g=live.current.held
        if(!scene)return
        if(!g){if(ev.pointerType!=='touch'){const x=playing||ev.target.closest('.cb-clay-line svg')||spot(ev).u>line?null:find(ev).path;if(x!==hot){setHot(x);const one=x?.split('.')[0];if(people.includes(one))setWho(one)}}return}
        if(!g.moved&&Math.hypot(ev.clientX-g.x,ev.clientY-g.y)<4)return
        const p=spot(ev),r=g.pan?Clay.slide(g.scene,g.f,aspect,p.u-g.p.u,p.v-g.p.v):Clay.pull(g.grab,p.u,p.v)
        if(!r)return
        g.moved=true;g.at=r.f;g.next=r.scene
        if(line!==1)setLine(1)
        book.get(key).scene=r.scene;tick()
      }
      function up(ev){
        const g=live.current.held
        live.current.held=null
        if(!g||!scene)return
        // The name says what he is about to take: once let go it steps aside until his hand moves again.
        if(g.moved)setHot(null)
        const one=g.path.split('.')[0]
        if(people.includes(one))setWho(one)
        if(!g.moved)return tick()
        book.get(key).scene=g.scene
        if(ev.type==='pointercancel')return tick()
        book.get(key).last=g.path
        put(g.next,g.path,g.at)
      }
      // The wheel and a pinch bring the camera nearer; it counts as one step once the hand rests.
      useEffect(()=>{
        const el=layer.current,L=live.current
        if(!el||!scene)return
        const wheel=ev=>{
          ev.preventDefault()
          if(L.held)return
          if(playing)stop()
          const x=book.get(key)
          L.near??={from:x.scene,k:1}
          L.near.k=limit(L.near.k*Math.exp(ev.deltaY*(ev.ctrlKey?.01:.0015)),.15,6)
          const r=Clay.nearer(L.near.from,f,L.near.k)
          x.scene=r.scene;setLine(1);tick()
          clearTimeout(L.rest)
          L.rest=setTimeout(()=>{const from=L.near.from;L.near=null;x.scene=from;put(r.scene,'camera',r.f)},420)
        }
        el.addEventListener('wheel',wheel,{passive:false})
        return ()=>el.removeEventListener('wheel',wheel)
      })
      // ---- a shot with no white model: one press asks the director for it.
      const asked=on&&shot&&!shot.clay&&(notes||[]).find(n=>n.version===label&&n.shot?.id===shot.id&&n.comment===CLAY_ASK&&n.state!=='passed')
      async function ask(){
        try{
          const {note}=await post('note',{film,kind:'frame',version:label,frame,comment:CLAY_ASK})
          if(sid)insertChip(sid,noteRef(film,note,{caption:shot.caption,fps:v.fps,size}),t('搭白模'))
          await refresh()
        }catch(err){fail(err)}
      }
      const button=btn(group(icon('doll'),t('白模')),open,on?'cb-on':'',{'data-act':'clay','aria-pressed':on,'data-tip':t('把画面揭开，下面是白模，人和镜头都能拖'),'data-tip-at':'right'})
      live.current.up=on&&e||null
      if(!on||!shot)return {on,button,close,row:null,layer:null}
      const changed=!!e?.scene&&e.scene!==e.base,held=live.current.held,moving=!!held?.moved,at=held?.path||hot,part=at&&dots.find(x=>x.path===at),times=scene&&clayTimes(scene)
      const nearest=times&&times.reduce((a,b)=>Math.abs(b.f-f)<Math.abs(a.f-f)?b:a)
      const tag=part||(at&&at!=='camera'&&scene&&!at.includes('.')&&(()=>{const x=scene.people?.[at]?dots.find(d=>d.path===at+'.head'):Clay.project(Clay.cameraAt(scene,f),aspect,Clay.thingAt(scene,at,f).at);return x&&{...x,path:at}})())
      const split=ev=>{
        // A dot or a person on the line is his before the line is; the round handle is always the line.
        if(!ev.target.closest('svg')&&people.includes(find(ev).path.split('.')[0]))return
        ev.preventDefault();ev.stopPropagation();setHot(null)
        const el=ev.currentTarget
        el.setPointerCapture?.(ev.pointerId);el.focus?.({preventScroll:true})
        const go=m=>{live.current.pulling=true;setLine(limit(spot(m).u,0,1))},end=()=>{live.current.pulling=false;el.removeEventListener('pointermove',go);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end);tick()}
        el.addEventListener('pointermove',go);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end)
      }
      const view=scene&&h('div',{ref:layer,className:'cb-clay'+(live.current.pulling?' pulling':'')+(at&&at!=='camera'?' on-thing':'')+(at&&people.includes(at.split('.')[0])?' on-one':'')+(held?' held':''),
          onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up,onPointerLeave:()=>{if(!live.current.held)setHot(null)},onContextMenu:ev=>ev.preventDefault()},
        h('div',{className:'cb-clay-under','aria-hidden':true,style:{clipPath:'inset(0 '+(100-line*100)+'% 0 0)'}},
          h('canvas',{ref:canvas,style:{background:claySky}})),
        // Over the line, not under it: on the film's side there is nothing to see but the film.
        !playing&&dots.filter(x=>x.path.split('.')[0]===lead&&x.u<=line+.004).map(x=>h('i',{key:x.path,className:'cb-clay-dot'+(x.path.endsWith('.turn')?' turn':'')+(x.path===at?' at':''),style:{left:x.u*100+'%',top:x.v*100+'%'}},x.path.endsWith('.turn')&&icon('undo'))),
        !playing&&tag&&h('span',{className:'cb-clay-tag','aria-hidden':true,style:{left:limit(tag.u*100,6,94)+'%',top:limit(tag.v*100,12,96)+'%'}},tag.path.endsWith('.turn')?t('转身'):Clay.called(scene,tag.path)),
        h('div',{className:'cb-clay-line'+(line>.97?' end':line<.03?' start':''),style:{left:line*100+'%'},role:'slider',tabIndex:0,'aria-label':t('白模和成片的分界'),'aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':Math.round(line*100),
          onPointerDown:split,onKeyDown:ev=>{const d={ArrowLeft:-.05,ArrowRight:.05}[ev.key];if(d){ev.preventDefault();ev.stopPropagation();setLine(x=>limit(x+d,0,1))}}},icon('swap'),
          line>.14&&line<.97&&span('cb-clay-side l',t('白模')),line>.03&&line<.86&&span('cb-clay-side r',t('成片'))),
        // One sentence at a time: what to do before his first drag, what comes of it after the first on this shot.
        !moving&&!playing&&(live.current.none?h('p',{className:'cb-clay-say',role:'status'},t('这台电脑画不出白模')):
          e.stuck?h('div',{className:'cb-clay-say ask',role:'status'},span('',t('还没存上，先别刷新')),btn(t('再存一次'),()=>{e.tries=CLAY_AGAIN.length-1;e.looks=0;save(e)},'',{disabled:e.busy})):
          e.theirs?h('p',{className:'cb-clay-say',role:'status'},t('另一页刚摆过，这是最新的样子')):
          changed&&e.steps.length===1&&e.note&&!e.put&&e.saved===e.scene?h('p',{className:'cb-clay-say',role:'status'},t('记下了。发给导演以后，只重拍这一镜')):
          !changed&&![...book.values()].some(x=>x.steps?.length||x.note)&&h('p',{className:'cb-clay-say'},t('拖人、拖手、拖东西都行，拖空的地方是转镜头'))))
      // His tools stay under the picture, where the picked shot's are: nothing lies over what he drags.
      const row=div('cb-tools cb-pick-row cb-pick-in cb-clay-row',h('div',{className:'cb-pick-bar'},
        scene&&div('cb-group',times.map(x=>btn(x.name,()=>seek(shot.start+x.f),x===nearest&&Math.abs(x.f-f)<=Math.max(3,scene.frames*.06)?'cb-on':'',{key:x.f,'aria-pressed':x===nearest&&x.f===f,'data-tip':t('停在哪一刻，拖的就是哪一刻')}))),
        scene&&div('cb-group',btn(group(icon('filmFile'),span('cb-clay-word',t('放一遍'))),again,'',{'aria-label':t('放一遍'),'data-tip':t('只放这一镜')})),
        scene&&(changed||!!e.steps.length)&&div('cb-group',btn(group(icon('undo'),span('cb-clay-word',t('撤一步'))),back,'',{disabled:!e.steps.length,'aria-label':t('撤一步')}),btn(t('还原'),()=>put(e.base),'',{disabled:!changed,'data-tip':t('回到导演原来摆的样子')})),
        btn(icon('close'),close,'cb-tool cb-pick-x',{'aria-label':t('盖回去'),'data-tip':t('把画面盖回去')})))
      const none=!shot.clay&&!playing&&h('div',{className:'cb-clay-none'},
        asked?group(span('',t('这一镜还没有白模')),sid&&chipIn(sid,'clapperboard-note:'+asked.id)?h(SaidQueued,{stay:true}):span('',t('已经让导演搭了'))):
        group(span('',t('这一镜还没有白模')),btn(t('让导演搭一个'),ask,'cb-primary')))
      const failed=shot.clay&&e?.error&&h('div',{className:'cb-clay-none'},span('',t('白模没打开')),btn(t('重试'),()=>{book.delete(key);tick()}))
      return {on,button,close,row,layer:view||none||failed||null}
    }
    STYLES.push(`
 .cb-view .cb-clay{position:absolute;inset:0;z-index:4;cursor:grab;touch-action:none;overflow:hidden}
 .cb-view .cb-clay.on-thing{cursor:pointer}
 .cb-view .cb-clay.held{cursor:grabbing}
 .cb-view .cb-clay-under{position:absolute;inset:0;transition:clip-path 460ms cubic-bezier(.3,.8,.3,1);pointer-events:none}
 .cb-view .cb-clay-under canvas{position:absolute;inset:0;width:100%;height:100%}
 .cb-view .cb-clay-line{position:absolute;top:0;bottom:0;width:16px;margin-left:-8px;z-index:2;display:grid;place-items:center;cursor:ew-resize;touch-action:none;outline:none;transition:left 460ms cubic-bezier(.3,.8,.3,1)}
 .cb-view .cb-clay.pulling .cb-clay-under,.cb-view .cb-clay.pulling .cb-clay-line{transition:none}
 .cb-view .cb-clay.on-one .cb-clay-line{cursor:inherit}
 .cb-view .cb-clay.on-one .cb-clay-line svg{cursor:ew-resize}
 .cb-view .cb-clay-line::before{content:'';position:absolute;top:0;bottom:0;left:7px;width:2px;background:var(--ink);box-shadow:0 0 0 1px rgba(0,0,0,.3)}
 .cb-view .cb-clay-line svg{position:relative;flex:none;width:44px;height:44px;margin:0 -14px;padding:13px;border-radius:50%;background:var(--ink);color:var(--stage);box-shadow:0 2px 8px rgba(0,0,0,.45);transition:translate 240ms var(--curve)}
 .cb-view .cb-clay-line:focus-visible svg{outline:3px solid var(--blue)}
 .cb-view .cb-clay-line.end svg{translate:-24px 0}
 .cb-view .cb-clay-line.start svg{translate:24px 0}
 .cb-view .cb-clay-side{position:absolute;top:calc(50% + 28px);padding:0 10px;border-radius:999px;background:var(--stage);color:var(--ink);font-size:13px;line-height:24px;white-space:nowrap;pointer-events:none;animation:cb-recam-in 240ms 300ms both}
 .cb-view .cb-clay-side.l{right:14px}
 .cb-view .cb-clay-side.r{left:14px}
 .cb-view .cb-clay-dot{position:absolute;z-index:3;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:var(--accent);border:2px solid var(--white);box-shadow:0 1px 4px rgba(0,0,0,.4);transition:scale 140ms var(--curve)}
 .cb-view .cb-clay-dot.at{scale:1.5}
 .cb-view .cb-clay-dot.turn{display:grid;place-items:center;width:24px;height:24px;margin:-12px 0 0 -12px;background:var(--white);border:0;color:var(--accent)}
 .cb-view .cb-clay-dot.turn svg{width:15px;height:15px}
 .cb-view .cb-clay-dot.turn.at{scale:1.25}
 .cb-view .cb-clay-tag{position:absolute;z-index:1;translate:-50% calc(-100% - 16px);padding:0 10px;border-radius:999px;background:var(--stage);color:var(--ink);font-size:13px;line-height:24px;white-space:nowrap;pointer-events:none}
 .cb-view .cb-clay-say,.cb-view .cb-clay-none{position:absolute;z-index:3;left:16px;right:16px;bottom:44px;width:fit-content;margin:0 auto;padding:8px 16px;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 12px;
  border-radius:16px;background:var(--raise);color:var(--ink);font-size:14px;line-height:20px;text-align:center;text-wrap:pretty;animation:cb-arrive 240ms var(--curve)}
 .cb-view .cb-clay-say{pointer-events:none}
 .cb-view .cb-clay-say.ask{padding:8px 8px 8px 16px;pointer-events:auto;cursor:default}
 .cb-view .cb-clay-none{z-index:4;padding:8px 8px 8px 16px}
 .cb-view:has(.cb-clay) .cb-saids{opacity:0}
 @container (width < 1000px){
  .cb-view .cb-under:has(>.cb-clay-row)>.cb-tools:not(.cb-pick-in)>.cb-group>[data-act="clay"]{display:flex}
  .cb-view .cb-clay-word{display:none}
  .cb-view .cb-clay-row .cb-pick-bar>.cb-group>button>svg{display:block}
 }
 @media (prefers-reduced-motion:reduce){.cb-view .cb-clay-under,.cb-view .cb-clay-line{transition:none}}
`)
