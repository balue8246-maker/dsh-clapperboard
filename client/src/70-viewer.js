    // 画着还没交的圈（笔迹、字、帧），按片和版本记着：切到别的版本、别的片再回来，它还在（不算删）。
    const inkFallback=new Map()
    const inkKept={
      get(key){
        if(inkFallback.has(key))return inkFallback.get(key)
        try{
          const x=JSON.parse(localStorage.getItem('cb-ink:'+key))
          if(Number.isInteger(x?.frame)&&x.frame>=0&&typeof x.text==='string'&&Array.isArray(x.lines)&&x.lines.length&&
            x.lines.every(l=>Array.isArray(l)&&l.length&&l.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))))return x
        }catch{}
      },
      set(key,x){
        try{localStorage.setItem('cb-ink:'+key,JSON.stringify(x));inkFallback.delete(key)}catch{inkFallback.set(key,x)}
      },
      delete(key){
        try{localStorage.removeItem('cb-ink:'+key);inkFallback.delete(key)}catch{inkFallback.set(key,undefined)}
      }
    }
    function SeriesPages({id,v,index,go,close,edit,studio}){
      const pages=v.series.pages,item=pages[index], [failed,broke]=useState(false)
      const ref=useRef(null)
      useLayoutEffect(()=>{ref.current?.focus({preventScroll:true})},[])
      const link=(key,title)=>h('a',{href:url('series',{film:id,version:v.label,item:key}),download:true},t(title))
      return h('div',{className:'cb-series',tabIndex:-1,ref,role:'dialog','aria-label':t('看图文'),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation()
        if(e.key==='Escape')close()
        if(e.key==='ArrowLeft'&&index)go(index-1)
        if(e.key==='ArrowRight'&&index+1<pages.length)go(index+1)
      }},div('cb-line',tool('close','关闭',close),span('cb-clock',v.label),span('cb-grow'),h('a',{href:url('video',{film:id,version:v.label,download:1}),download:true},t('下载视频')),link('pages','下载图文'),link('project','可编辑工程')),
        failed?div('cb-series-image',t('图文没加载出来')):h('img',{className:'cb-series-image',src:url('series',{film:id,version:v.label,item:item.id}),alt:item.heading,onError:()=>broke(true)}),
        div('cb-line',tool('left','上一页图文',()=>go(index-1),{disabled:index===0}),span('cb-clock',`${index+1} / ${pages.length}`),tool('right','下一页图文',()=>go(index+1),{disabled:index+1===pages.length}),span('cb-grow'),
          item.locked?span('cb-copy',t('这页已锁定')):edit&&btn(t('回到这镜改字'),()=>edit(item.id)),btn(t('直接改'),studio,'cb-local-make')))
    }
    function Viewer({data:all,refresh,sid,back,bar,wide,expand,showChat}){
      // 正在「已删掉 · 恢复」里的意见，这里一处当它没有：圈和字、胶片上的环 / 点 / T / 方块、刻度、「意见」里的行同时消失；
      // 恢复就同时回来（30-chat.js forgetThings）。
      // 手删掉的那件事，它身后那颗 5 秒「撤回」也一起收走（那件事已经不在了；要拿回来点「恢复」）。
      const thingRev=useThings(e=>{if(e.type==='gone'&&e.film===all.film.id)setOffer(x=>x&&x.kind!=='drop'?null:x)})
      const data=React.useMemo(()=>({...all,notes:all.notes.filter(n=>!noteHidden(n.id))}),[all,thingRev])
      const {film,versions,notes}=data,id=film.id,latest=versions.at(-1)
      // 意见里的「加入」钮、胶片上的红点（47-mark.js）看的是输入口里的条（chipIn）；这里订阅一次，Viewer 重画时
      // 两处都会重读。冷换绑时 binding 后到，useChipRev 自己会跟着 retain 重订。
      useChipRev(sid)
      // 「今天」「昨天」：过本地午夜时 Viewer 重画一次（版本钮、版本列表、拍法面板里的 stamp 都跟着重算）。
      useMidnight()
      const [label,select]=useState(latest.label),[menu,setMenu]=useState(false),[error,fail]=useState()
      const [busy,lock]=useState(false),[done,finish]=useState([]),[task,review]=useState(),[noted,setNoted]=useState(null)
      const [history,showNotes]=useState(false),[finalTold,setFinalTold]=useState(false)
      const [album,showAlbum]=useState(null)
      const [studying,inspectRef]=useState(false)
      const [output,delivered]=useState(null)
      useEffect(()=>{
        if(!output)return
        const next=versions.find(x=>x.label===output.label)
        if(!next)return
        switchTo(next.label);delivered(null)
        if(next.series?.pages?.length)showAlbum({label:next.label,index:Math.max(0,next.series.pages.findIndex(p=>p.id===output.page))})
      },[versions,output])
      const [receipt,setReceipt]=useState(null)
      const tellAdded=n=>setReceipt({source:'clapperboard-note:'+n.id,stamp:performance.now(),label})
      const receiptAt=useThingLive(sid,receipt)
      useEffect(()=>{
        if(!receipt)return
        const timer=setTimeout(()=>setReceipt(null),4000)
        return ()=>clearTimeout(timer)
      },[receipt])
      useEffect(()=>{if(!menu)setFinalTold(false)},[menu])
      const [initialInk]=useState(()=>inkKept.get(id+'|'+label))
      const [frame,setFrame]=useState(initialInk?.frame??0),[playing,play]=useState(false),[muted,mute]=useState(false)
      const [compare,split]=useState(false),[lines,draw]=useState(initialInk?.lines||[]),[drawing,pen]=useState(!!initialInk)
      const [missing,lost]=useState(false),[text,write]=useState(initialInk?.text||''),[saving,keep]=useState([]),[aim,setAim]=useState(initialInk?.aim||null)
      // Where 还不对 is still on its way to: a shot on a cut whose shot list has not come in yet.
      const [goTo,setGoTo]=useState(null)
      // The change that can still be taken back: a note just left, an answer just picked, or a circle just thrown away.
      const [offer,setOffer]=useState(null)
      // 这件事被拿掉时把它的「撤销」收着，恢复后再给一次（30-chat.js useOfferKept）。要在 offer 声明之后。
      useOfferKept(sid,all.film.id,offer,setOffer)
      // What the lamp has on the strip: shots it has something fresh about, and the shot of the bubble that is up.
      const [spots,setSpots]=useState(['','']),[glanced,setGlanced]=useState(null)
      const v=versions.find(item=>item.label===label)
      const base=versions.find(item=>item.label===v.base)||versions[versions.indexOf(v)-1]
      const {data:timeline,error:shotError,reload}=useLoad('shots',{film:id,version:label})
      const shots=timeline?.shots||[],shot=shots.find(s=>s.start<=frame&&s.end>frame)
      const video=useRef(),root=useRef(),pad=useRef()
      const [landed,setLanded]=useState(null)
      // Set while comparing: this cut waits on the last frame of a shot until the old take of it is done. It counts as playing.
      const hold=useRef(false)
      // The frame playing started from: a note already up there stays up instead of fading in again.
      const begin=useRef(-1)
      const pending=tasksFor(data).filter(x=>!done.includes(latest.label+'/'+x.key))
      const question=task?.kind==='question'
      const issue=task?.say||(!drawing&&!task&&changes(v,'open').find(x=>x.shot&&x.shot===shot?.id)?.say)
      const [w,height]=v.size||[1920,1080],size=[w,height]
      const current=label===latest.label
      useEffect(()=>{
        // An ordinary first delivery has no review steps. Count it as seen only when visible.
        if(current&&film.seen!==label&&!pending.length&&!missing&&v.video&&root.current.offsetWidth){
          post('film.update',{film:id,seen:label}).then(refreshList,fail)
        }
      },[label,current])
      const canCompare=!!base?.video&&!!v.video
      const compareOn=canCompare&&compare&&!drawing
      const here=notes.filter(n=>n.version===label||n.thread?.some(m=>m.version===label&&m.by==='owner'))
      const marks=[...here.flatMap(n=>[n.kind==='frame'&&n.version===label&&Number.isFinite(n.frame)&&
        {key:n.id,frame:n.frame,strokes:n.strokes||[],text:turnNoteNo(n)?[n.comment,t('导演没改成')].filter(Boolean).join(' · '):n.comment,img:n.image&&url('image',{film:id,note:n.id}),stale:n.renderMismatch===true},
        ...(n.thread||[]).map((m,i)=>m.by==='owner'&&m.version===label&&Number.isFinite(m.frame)&&
          {key:n.id+'.'+i,frame:m.frame,strokes:m.strokes||[],text:m.text,img:m.image&&url('image',{film:id,note:n.id,n:i})})]),
        ...saving.filter(s=>s.version===label)].filter(m=>m&&m.strokes.length)
      // The picked shot and what hangs on it: its row of looks, the sample wall, 多来点 / 少来点, dots left while watching (44–47).
      const pk=usePick({id,v,label,shots,shot,frame,playing,sid,video,data,refresh,fail,setOffer,seek,annotate,revisit,
        blocked:!!task||compareOn||drawing||!!lines.length})
      const writing=useRef(false)
      writing.current=!!(lines.length||text)
      const ct=useCut({id,v,label,shots,sid,setOffer,fail,seek:seekWhenFree,data,muted,showChat,frame,playing,stop,go:()=>toggle(),unpick:pk.off,blocked:!!task||compareOn||drawing||!!lines.length})
      // Who is up on this board, for 「一屏只说一件事」 (21-say.js): the versions, 意见, a picked shot's row or the cut.
      const who=useAsking()
      useSayUp('versions',menu);useSayUp('notes',history);useSayUp('wall',pk.on||ct.on)
      // Playing, a note shows for a second and a half from its frame, never past the end of its shot. Started inside that
      // stretch, it fades out by the same end.
      const until=m=>Math.min(m.frame+Math.round(v.fps*1.5),shots.find(s=>s.start<=m.frame&&s.end>m.frame)?.end??v.frames)
      const shown=playing?marks.filter(m=>frame>=m.frame&&frame<until(m)).map(m=>{
        const from=begin.current>m.frame&&begin.current<until(m)?begin.current:m.frame
        return {...m,pass:(until(m)-from)/v.fps,held:begin.current===m.frame}
      }):marks.filter(m=>m.frame===frame)
      function stop(){
        if(hold.current){hold.current=false;play(false)}
        video.current?.pause()
      }
      function undo(){draw([]);write('')}
      // Throwing a circle away can be taken back.
      function drop(){
        if(lines.length)setOffer({id:'drop'+performance.now(),kind:'drop',lines,text,frame,aim})
        undo()
      }
      function quit(){drop();pen(false);setAim(null)}
      // A cut undo pill can predate the circle. Check the live draft, not the one in its closure.
      function seekWhenFree(f){if(!writing.current)seek(f)}
      function seek(f){
        stop()
        const value=limit(Math.round(f),0,v.frames-1)
        setGlanced(null)
        setFrame(value);undo()
      }
      function reset(){
        stop();review();setNoted(null);split(false);quit();setMenu(false);showNotes(false)
      }
      // 每次落笔和改字就存，不能等到卸载：刷新或关页未必会跑 React 的清理。只清自己刚编辑的版本。
      const inkKey=useRef(null)
      useLayoutEffect(()=>{
        const key=id+'|'+label
        if(lines.length)inkKept.set(key,{frame,lines,text,aim})
        else if(inkKey.current===key)inkKept.delete(key)
        inkKey.current=lines.length?key:null
      },[id,label,frame,lines,text,aim])
      function switchTo(next){
        showAlbum(null)
        if(next===label&&lines.length){setMenu(false);return}
        reset()
        if(next!==label){
          select(next);lost(false);setGlanced(null);setFrame(0);setOffer(null)
          const kept=inkKept.get(id+'|'+next)
          if(kept){setFrame(kept.frame);pen(true);draw(kept.lines);write(kept.text);setAim(kept.aim||null)}
        }
      }
      function start(item){
        switchTo(latest.label)
        setOffer(x=>x?.kind==='drop'?null:x)
        review(item);split(item?.kind==='changed')
      }
      useLayoutEffect(()=>{
        if(!task||!shots.length)return
        const target=shots.find(s=>s.id===task.shot)
        if(target)seekWhenFree((target.start+target.end-1)/2)
      },[task,timeline])
      useLayoutEffect(()=>{
        if(!goTo||goTo.version!==label||!timeline)return
        setGoTo(null)
        const s=shots.find(x=>x.id===goTo.shot)
        if(s)seekWhenFree((s.start+s.end-1)/2)
      },[goTo,timeline])
      function toggle(){
        if(ct.on)return ct.toggle()
        const el=video.current
        if(!el.paused||hold.current)return stop()
        if(question||lines.length)return
        quit();el.play().catch(e=>{if(e.name!=='AbortError')fail(e)})
      }
      useEffect(()=>{
        const el=video.current
        if(!playing)return
        let handle
        function update(_,meta){
          setFrame(Math.min(v.frames-1,Math.round(meta.mediaTime*v.fps)))
          handle=el.requestVideoFrameCallback(update)
        }
        handle=el.requestVideoFrameCallback(update)
        return ()=>el.cancelVideoFrameCallback(handle)
      },[playing,label])
      function keys(e){
        if(e.altKey||e.metaKey||e.ctrlKey||e.nativeEvent.isComposing||e.target.matches('input,textarea,[contenteditable]'))return
        if(e.key==='Escape'){
          if(history)showNotes(false)
          else if(menu)setMenu(false)
          else if(lines.length)drop()
          else if(drawing)quit()
          else if(task||compare)reset()
          else if(pk.on)pk.off()
          else if(wide)expand(false)
          else return
        }else if(e.key===' '&&!e.target.closest('button'))toggle()
        else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){if(!lines.length)seek(frame+(e.key==='ArrowLeft'?-1:1))}
        else return
        e.preventDefault();e.stopPropagation()
      }
      async function run(fn){
        if(busy)return
        lock(true);fail()
        try{await fn();await refresh();refreshList()}catch(e){fail(e)}finally{lock(false)}
      }
      async function advance(){
        const idx=pending.findIndex(x=>x.key===task.key)
        const remaining=pending.filter(x=>x.key!==task.key)
        if(!remaining.length)await post('film.update',{film:id,seen:label})
        finish(prev=>[...prev,label+'/'+task.key])
        start(remaining[idx]||remaining[0])
      }
      function approve(){
        run(async()=>{
          if(task.note)await post('note.update',{film:id,note:task.note.id,pass:true,rev:task.note.rev||0,replyAt:task.note.answer?.at??null})
          if(task.index!=null&&!pending.some(x=>x.key!==task.key&&x.kind===task.kind&&x.index===task.index))
            await post('ack',{film:id,version:latest.label,kind:task.kind,index:task.index,state:'ok'})
          await advance()
        })
      }
      function choose(option,index){
        run(async()=>{
          const {note}=await post('decide',{film:id,version:label,id:task.q.id,round:task.q.round||1,optionId:task.q.optionIds[index],expected:expectedAnswer({id:task.q.id,version:label},notes)})
          const answer=note.decision.answer
          const r={kind:'note',film:id,id:note.id,rev:note.rev,decisionAt:note.decisionAt,version:label,q:words(task.q.q),words:words(answer),
            see:[option?.shot?rel('thumb',{film:id,version:option.version||label,shot:option.shot}):
              option?.hasImage&&rel('decide.image',{film:id,label,id:task.q.id,n:index,round:task.q.round||1})].filter(Boolean)}
          try{insertChip(sid,r,words(answer))}catch(e){fail(e)}
          await advance()
          setOffer({id:'pick'+note.id,kind:'pick',note:note.id,ref:r,label:words(answer),version:label,q:task.q.id,task,done:label+'/'+task.key})
        })
      }
      function revisit(n){
        if(lines.length||!n)return
        seek(n.frame);pen(true);setAim({fromMark:n.id,frame:n.frame,version:n.version})
        root.current.focus({preventScroll:true})
      }
      function stroke(points){
        // A new circle on its way: the one thrown away before can no longer come back over it.
        if(points){setOffer(x=>x?.kind==='drop'?null:x);return draw(list=>[...list,points.map(p=>p.map(n=>Math.round(n*10)/10))])}
        if(lines.length||text.trim())return pad.current?.focus({preventScroll:true})
        quit()
      }
      function leave(comment){
        const el=video.current
        if(!sid||!lines.length||!atPicture(el,frame))return
        const fromMark=aim?.fromMark&&aim.version===label&&aim.frame===frame&&notes.find(n=>n.id===aim.fromMark&&n.kind==='mark'&&n.state==='draft'&&n.version===label&&n.frame===frame)
        const strokes=lines,owner=task||(aim?.fromMark?null:aim),at=frame,caption=shot?.caption,key='new'+performance.now()
        setAim(null)
        const payload=capture(el,v,at,strokes,comment)
        keep(list=>[...list,{key,version:label,frame:at,strokes,text:comment}])
        undo();root.current.focus({preventScroll:true})
        ;(async()=>{
          try{
            const {note}=owner?.note?await post('note.update',{film:id,note:owner.note.id,rev:owner.note.rev||0,followup:payload}):
              await post('note',{film:id,kind:'frame',...payload})
            const ref=noteRef(id,note,{caption,fps:v.fps,size})
            if(fromMark){
              ref.fromMark=fromMark.id
              // Keep the bookmark until the real circle is safe. A failed cleanup is not a failed save.
              await post('note.update',{film:id,note:fromMark.id,delete:true}).catch(e=>{if(e.code!=='note_not_found')fail(e)})
            }
            try{insertChip(sid,ref,comment);tellAdded(note)}catch(e){fail(e)}
            if(owner&&owner.kind!=='question'){
              if(task)setNoted(note.id)
              if(owner.index!=null)await post('ack',{film:id,version:owner.version||latest.label,kind:owner.kind,index:owner.index,state:'noted',note:note.id})
            }else setOffer({id:'note'+note.id,kind:'note',note:note.id,ref,label:comment,frame:at,lines:strokes,text:comment})
            await refresh();refreshList()
          }catch(e){fail(e);draw(strokes);write(comment);setAim(aim)}
          finally{keep(list=>list.filter(x=>x.key!==key))}
        })()
      }
      function annotate(){
        if(drawing)return quit()
        stop();pen(true);root.current.focus({preventScroll:true})
      }
      // 撤回: a note goes back into the box under its circle, an answer goes back to its question, a circle comes back.
      // Only while nothing has been sent; the chip leaves the composer with it.
      async function takeBack(o){
        if(o.kind!=='drop'&&busy)return
        setOffer(null)
        // A circle comes back aimed only if it was thrown away aimed; a note that comes back is a plain circle again.
        const again=()=>{setAim(o.kind==='drop'&&o.aim||null);if(o.frame!==frame)seek(o.frame);pen(true);draw(o.lines);write(o.text)}
        if(o.kind==='drop')return again()
        lock(true);fail()
        const source='clapperboard-note:'+o.note
        let had=false
        try{
          if(o.kind==='note'&&(await request('film',{id})).notes.find(n=>n.id===o.note)?.state!=='draft')throw Object.assign(Error('sent'),{code:'already_sent'})
          had=chipIn(sid,source)
          if(!dropChip(sid,source))throw Error('composer')
          let r
          try{r=o.kind==='note'?await post('note.update',{film:id,note:o.note,rev:o.ref.rev||0,delete:true}):await clearAnswer(id,o.version,o.q,o.note,o.ref.decisionAt,o.ref.rev)}
          catch(e){if(had)try{insertChip(sid,o.ref,o.label)}catch{};throw e}
          // A note that went out before only loses the words not sent yet; it stays his note, nothing comes back to write.
          if(o.kind==='note'){if(r.trimmed!=null)await refresh();else try{await refresh()}finally{again()}}
          else{
            // An answer already sent is not undone: it stays used and its chip goes back where it was.
            if(r.sent&&!r.cleared){if(had)try{insertChip(sid,o.ref,o.label)}catch{}}
            else if(!r.sent&&!r.changed){finish(prev=>prev.filter(k=>k!==o.done));start(o.task)}
            await refresh()
          }
          refreshList()
        }catch(e){
          // Already sent: there is nothing to take back. The circle stays a note, the page catches up, the pill is gone.
          // The host busy for a moment: the pill comes back so he can press it again.
          if(e.code==='already_sent')try{await refresh();refreshList()}catch(e2){fail(e2)}
          else{if(e.code==='try_again')setOffer(o);fail(e)}
        }finally{lock(false)}
      }
      // 「撤销」刚加入的这件事 = 和垃圾桶、手删同一条路（undoThing：出「已删掉 · 恢复」，恢复后这颗撤销也回来）。
      // 不是整件拿掉的（拿回扔掉的圈、改回上一步、没有条的）照旧走它自己的 act / takeBack。
      const undoPill=offer&&h(Undo,{key:offer.id,act:()=>{
        const going=offer.kind!=='drop'&&undoThing(sid,id,offer)
        if(going){fail();return going.catch(fail)}
        return offer.act?(setOffer(null),offer.act()):takeBack(offer)
      },gone:()=>setOffer(x=>x===offer?null:x)})
      // 还不对 from the lamp: circle on the shot it is about; the circle follows up his note or answers the change, on the
      // cut it was about. A reply about another cut names only the shot: go to that cut, then (goTo, above) to the middle
      // of the shot once that cut's shot list is in, unless he has started circling by then.
      function again(item){
        const s=item.version===label&&shots.find(x=>x.id===item.at?.shot),f=item.at?.frame??(s?(s.start+s.end-1)/2:null)
        setGoTo(null)
        if(item.version!==label){switchTo(item.version);if(Number.isFinite(f))setFrame(Math.round(f));else if(item.at?.shot)setGoTo({version:item.version,shot:item.at.shot})}
        else{reset();if(Number.isFinite(f))seek(f)}
        setAim({...(item.noteId?{note:{id:item.noteId,rev:notes.find(n=>n.id===item.noteId)?.rev||0}}:{kind:item.kind,index:+item.id.split(':').pop()}),version:item.version})
        pen(true);root.current.focus({preventScroll:true})
      }
      // A choice on a sample wall or a pick on a card, as Host has it now: the chip that choice makes (the same builder,
      // under its wall's / card's key), or null. Only a successful lookup can establish that a note is ordinary.
      async function boardChip(n){
        const list=async path=>{
          const x=await request(path,{film:id})
          if(!Array.isArray(x))throw Error('bad response')
          return x
        }
        if(n.kind==='frame'&&!n.strokes?.length){
          const w=(await list('samples')).find(x=>x?.noteId!=null&&x.noteId===n.id)
          if(w?.picked?.length)return wallChip(id,w,w.picked,n,shots.find(s=>s.id===w.shot)?.caption)
        }
        if(n.kind==='film'){
          const c=(await list('cards')).find(x=>x?.locked?.noteId!=null&&x.locked.noteId===n.id)
          if(c&&Number.isInteger(c.locked.n))return castChip(id,c,c.locked.n,n)
        }
        return null
      }
      async function addAgain(n){
        const added=()=>{tellAdded(n);showNotes(false)}
        try{
          const latest=n.thread?.at(-1)
          if(n.state==='draft'&&latest?.by==='owner'){
            const shot=shots.find(s=>s.id===(latest.shot||n.shot)?.id)
            const ref=noteRef(id,n,{caption:shot?.caption,fps:v.fps,size})
            insertChip(sid,ref,ref.words||t('意见'))
            return added()
          }
          if(n.decision?.id){
            const fresh=await rebuiltAnswer(id,n)
            insertChip(sid,fresh.r,fresh.label)
            return added()
          }
          // A line he changed and a new angle come back as the chips they were (改字 / 换个角度, under their keys).
          const at=shots.find(s=>s.id===n.shot?.id),nv=versions.find(x=>x.label===n.version)||v
          if(n.kind==='text'&&n.text&&n.shot){
            putChip(sid,'retext:'+id+':'+nv.label+':'+n.shot.id+':'+n.text.id,retextRef(id,n,at,nv),noteName(n,shots,nv.fps,t))
            return added()
          }
          if(n.kind==='camera'&&n.recam&&n.shot){
            putChip(sid,'recam:'+id+':'+nv.label+':'+n.shot.id,recamRef(id,nv.label,n,{caption:at?.caption,fps:nv.fps}),t('换个角度'))
            return added()
          }
          // Explicitly adding a bare bookmark from the list is different from jumping to it on the strip.
          if(n.kind==='mark'&&!n.comment&&Number.isFinite(n.frame)){
            const s=shots.find(x=>x.start<=n.frame&&x.end>n.frame)
            insertChip(sid,{...noteRef(id,n,{caption:s?.caption,fps:v.fps,size}),words:'看的时候在这里点了一下'},s?.caption||time(n.frame/v.fps))
            return added()
          }
          // A choice on a wall or a card comes back under its key, so clearing the wall or picking again takes it out.
          const own=await boardChip(n)
          // The list can still show a replaced sample or a setting kept temporarily for Undo.
          if(n.kind==='film'||n.kind==='frame'&&!n.strokes?.length)
            await post('composer.check',{film:id,kind:'note',id:n.id,rev:n.rev||0})
          if(own){putChip(sid,own.key,own.r,own.label);added();showChat?.();return}
          const r=n.decision?.final?{kind:'note',film:id,id:n.id,rev:n.rev,version:n.decision.final,final:stamp(versions.find(x=>x.label===n.decision.final)?.at||v.at)}:
            noteRef(id,n,{caption:shots.find(s=>s.id===n.shot?.id)?.caption,fps:v.fps,size})
          insertChip(sid,r,r.final?t('定稿'):r.words||t('意见'))
          added();showChat?.()
        }catch(e){fail(e)}
      }
      // A note not sent yet can be thrown away here at any time; its chip leaves the composer with it.
      async function discard(n){
        if(busy)return
        lock(true);fail()
        try{
          // 同一条路（30-chat.js forgetThings）：分身马上没，后台答应了条才走，拒删条不动；出「已删掉 · 恢复」。
          const source='clapperboard-note:'+n.id
          await forgetThings(sid,[sid&&chipAt(sid,source)||{source,r:{kind:'note',film:id,id:n.id,rev:n.rev},label:'',absent:true}],{inComposer:true})
        }catch(e){if(e.code!=='already_sent')fail(e)}
        finally{lock(false)}
      }
      // 意见 with nothing left in it (the last one deleted, another cut) closes by itself: an empty list has nothing to say.
      useEffect(()=>{if(history&&!here.length)showNotes(false)},[!!history,here.length])
      // 一条没发的意见现在在哪（30-chat.js thingState）：没加入的才给「加入」；刚发出去、后台还没对上账的两个钮都不给。
      const noteAt=n=>n.state==='draft'?thingState(sid,n,all.composing):''
      const noteList=history&&div('cb-pop cb-stack',div('cb-line',t('意见'),span('cb-grow'),tool('close','关闭',()=>showNotes(false))),
        // 导演答复「没改」的那条（后台回执，18-turn.js turnNoteNo）：这一行写明「导演没改成」和它给的一句原因，
        // 「再说一句」直接进圈注追评（和灯里「不行，我来圈」同一条路 again）。
        here.map(n=>{
          const row=noteRound(n),same=row.version===label,cutVersion=same?v:versions.find(x=>x.label===row.version)
          function viewRound(){
            if(same){reset();if(Number.isFinite(row.frame))seek(row.frame)}
            else if(cutVersion){switchTo(row.version);if(Number.isFinite(row.frame))setFrame(row.frame)}
          }
          return h('div',{className:'cb-line cb-note'+(turnNoteNo(n)?' cb-note-no':''),key:n.id,
          ref:history.id===n.id&&history.at===n.answer?.at&&turnNoteNo(n)?history.ref:null},
          row.image&&btn(h('img',{src:url('image',{film:id,note:n.id,...(row!==n?{n:row.index}:{})}),alt:''}),viewRound,'',{'aria-label':t('查看'),disabled:!!lines.length||!cutVersion}),
          cut(noteName(row,same?shots:[],cutVersion?.fps,t)),turnNoteNo(n)&&span('cb-note-state',t('导演没改成')),span('cb-grow'),
          turnNoteNo(n)&&sid&&btn(t('再说一句'),()=>{showNotes(false);again({version:row.version,at:{frame:row.frame,shot:row.shot?.id},noteId:n.id})},'',{disabled:busy}),
          noteAt(n)==='out'&&sid&&btn(t('加入'),()=>addAgain(n),'',{disabled:busy,title:t('加入要发的话')}),
          (noteAt(n)==='out'||noteAt(n)==='unsent')&&tool('trash','不要这条',()=>discard(n),{disabled:busy}),
          turnNoteNo(n)?.why&&h('p',{className:'cb-note-why'},t('导演说：')+words(saidBody(turnNoteNo(n).why))))
        }))
      // Skimming the strip shows that frame in the picture while stopped; the position stays and leaving puts it back.
      // The picture while stopped is always the one frame state says: a hovered frame, else the playhead. One effect
      // seeks it, so a hover, a press (seek) and leaving in the same move only ever seek to what is on screen last.
      // A skim asks for many frames in a row: one seek at a time, and when it lands the last frame asked for is shown.
      function glance(f){
        const el=video.current,still=el&&!playing&&!compareOn&&!drawing&&!lines.length&&!question&&!missing
        setGlanced(still?f:null)
      }
      const shownFrame=glanced??frame
      // No second queue: React dispatches seeked to the latest committed listener, even when a
      // press merely promotes a hover and shownFrame never changes. currentTime alone reports
      // the destination before the decoder has a picture for it.
      function atPicture(el,f){
        return !!el&&el.paused&&!el.seeking&&el.readyState>=2&&Math.abs(el.currentTime-(f+.35)/v.fps)<=.001
      }
      function syncPicture(){
        const el=video.current
        if(!el||playing||!el.paused)return
        const time=(shownFrame+.35)/v.fps
        if(el.readyState>=1&&!el.seeking&&Math.abs(el.currentTime-time)>.001)el.currentTime=time
        setLanded(atPicture(el,shownFrame)?shownFrame:null)
      }
      useLayoutEffect(syncPicture,[shownFrame,playing,v.fps,label,v.video])
      const ready=!playing&&landed===shownFrame&&atPicture(video.current,shownFrame)
      const onStrip=k=>k.startsWith(label+'/')?k.slice(label.length+1):null
      const ideas=spots[0].split(' ').map(onStrip).filter(Boolean),lit=onStrip(spots[1])
      // The buttons either side of play: the start of this shot (or the one before, when already there), the next shot.
      function skip(dir){
        const i=shots.indexOf(shot),to=dir<0?(shot&&frame-shot.start>v.fps/2?shot:shots[i-1]):shots[i+1]
        if(to)seek(to.start)
        else seek(dir<0?0:v.frames-1)
      }
      // 「第 3 版 · 今天 09:52」: which cut he is looking at, in words (the time alone read as a date picker).
      const nth=item=>t('第 {n} 版').replace('{n}',versions.indexOf(item)+1),nthFull=item=>versionName(item.label,versions,null,t)
      // 定稿: which cut is the final one shows on its row and on the head's button. Until the 定稿 chip has gone to the
      // director it says so (还没发): he has only noted it. Where the chip is comes from thingLive, like everywhere.
      const finalNote=film.final?notes.findLast(n=>n.decision?.final===film.final):null
      const finalLive=finalNote?thingLive(sid,{key:'final:'+id,source:'clapperboard-note:'+finalNote.id}):''
      const finalSent=!!film.final&&finalLive!=='unsent'&&finalLive!=='queued'&&finalNote?.state!=='draft'
      const finalTag=item=>film.final===item.label&&span('cb-final-tag'+(finalSent?'':' unsent'),t(finalSent?'定稿':'定稿 · 还没发'))
      const versionButton=btn(group(span('cb-version-cover',h(Cover,{film,label}),film.final===label&&finalSent&&span('cb-final-tag',t('定稿'))),span('cb-version-n',nth(v)),cut(stamp(v.at)),icon('down')),
        ()=>{showNotes(false);setMenu(!menu)},'cb-version',{'aria-expanded':menu,...tipOf(nth(v)+(film.final===label?' · '+t(finalSent?'定稿':'定稿 · 还没发'):'')+' · '+stamp(v.at)+t('。点开：换一版看、拆参考、下载、设为定稿'),'right')})
      const cover=shots[Math.min(3,shots.length-1)]
      // 「设为定稿」下面那句：跟着定稿那条现在真到哪了走（30-chat.js thingLive），条被删了就回到原来那句。
      const finalChip=sid?chipAt(sid,'final:'+id):null,finalAt=thingLive(sid,{source:finalChip?.r?.version===label?finalChip.source:finalTold&&finalTold.label===label?finalTold.source:''})
      const openStudy=()=>{stop();showNotes(false);setMenu(false);inspectRef(true)}
      const editVoice=()=>{stop();showNotes(false);setMenu(false);inspectRef('voice')}
      const made=(label,page)=>{inspectRef(false);delivered({label,page});refresh();refreshList()}
      const studyBlocked=!!lines.length||drawing||!!task||ct.on
      const stack=menu&&div('cb-pop cb-stack cb-versions',div('cb-line',h('b',null,t('这部片的每一版')),span('cb-grow'),tool('close','关闭',()=>setMenu(false))),
        div('cb-versions-list',versions.slice().reverse().map(item=>btn(group(h(Cover,{film,label:item.label}),
          div('cb-copy',h('b',null,nthFull(item)+' · '+stamp(item.at),finalTag(item)),words(item.say)),item.label===label&&icon('check')),
          ()=>switchTo(item.label),'cb-versionrow',{key:item.label}))),
        div('cb-versions-acts',
          v.voice===true&&btn(group(icon('volume'),div('cb-copy',h('b',null,t('改口播和画面')))),editVoice,'cb-versions-act',{disabled:studyBlocked}),
          btn(group(icon('filmFile'),div('cb-copy',h('b',null,t('拆参考')))),openStudy,'cb-versions-act',{disabled:studyBlocked}),
          v.series?.pages?.length>0&&btn(group(icon('right'),div('cb-copy',h('b',null,t('看图文')+' · '+v.series.pages.length))),()=>{
            stop();setMenu(false);showAlbum({label,index:Math.max(0,v.series.pages.findIndex(p=>p.id===shot?.id))})
          },'cb-versions-act',{disabled:!!lines.length||drawing||!!task||ct.on}),
          v.video&&h('a',{className:'cb-versions-act',href:url('video',{film:id,version:label,download:1}),download:true,title:t('把正在看的这一版存到电脑上')},icon('download'),
            div('cb-copy',h('b',null,t('下载')))),
          // Already the final cut and the director knows: nothing left to press here (Host has no way to take it back).
          sid&&!(film.final===label&&finalSent)&&btn(group(icon('check'),div('cb-copy',h('b',null,t('设为定稿')),
              t(finalAt==='unsent'||finalAt==='queued'?saidLive(finalAt):film.final===label?'这一版已经是定稿':saidLive(finalAt)||'告诉导演：这一版就是最后一版'))),()=>run(async()=>{
            // One 定稿 chip in the composer (final:<film>), the note Host answers with: its draft rewritten, or a new note after
            // one that went out. Any other 定稿 chip still there (put back from the list) leaves too; one that cannot come
            // out stops it before Host is asked, so the old one never goes out instead.
            const key='final:'+id,others=notes.filter(n=>n.decision?.final!=null).map(n=>'clapperboard-note:'+n.id).filter(s=>chipAt(sid,s))
            if(![key,...others].every(k=>chipFree(sid,k)))throw chipStuck()
            const expected=expectedDraft(notes.findLast(n=>n.decision?.final&&n.state==='draft'))
            const {note}=await post('decide',{film:id,final:label,expected})
            for(const s of others)if(s!=='clapperboard-note:'+note.id&&chipAt(sid,s)?.r?.key!==key)takeChip(sid,s)
            putChip(sid,key,{kind:'note',film:id,id:note.id,rev:note.rev,version:label,final:stamp(v.at),see:cover?[rel('thumb',{film:id,version:label,shot:cover.id})]:[]},t('定稿'))
            setFinalTold({source:'clapperboard-note:'+note.id,label});showChat?.()
          }),'cb-versions-act',{disabled:busy||film.final===label})),
        )
      // In the page: the films rail's switch first, the lamp and the director's column (when folded) last. In between, what
      // tells the film (title, version, story, cast, 看新版), then his cut and focus. Who gives way when the head is short of
      // room, and in what order, is decided in one place: 85-head.js.
      const head=div('cb-head',bar?bar.rail:back&&tool('back','片库',back),
        div('cb-head-mid'+([...film.title].reduce((w,c)=>w+(c.codePointAt(0)>0x2e7f?1:.62),0)>4.2?' cb-head-long':''),cut(film.title),versionButton,
          h(StoryEntry,{id,sid,talk:showChat}),h(CastEntry,{id,sid,still:!playing&&!compareOn&&!drawing&&!lines.length&&!task&&!pk.on&&!ct.on,aside:pk.on||ct.on})),
        span('cb-grow'),ct.head,bar?.focus,
        h(Lamp,{data,sid,playing,label,switchTo,atWork:turnDoing(film),still:!playing&&!compareOn&&!drawing&&!lines.length&&!task&&!pk.on&&!ct.on,cover:menu||history,aside:pk.on||ct.on,refresh,again,fail,
          report:(list,pin)=>setSpots([list,pin])}),bar?.chat)
      // The film's own tools stay where they are when a shot is picked (圈一下 does not turn into 画风 under his hand, 意见
      // is still there, 撤销 keeps its place); the shot's tools come as a row of their own right under them.
      const actions=question?div('cb-tools',span('cb-grow'),undoPill):group(
        div('cb-tools',div('cb-group',
          sid&&btn(group(icon('pen'),t('圈一下')),()=>{if(pk.on)pk.off();if(tipHub.state.cur==='first-cut')tipDo({type:'dismiss',key:'first-cut'});annotate()},drawing?'cb-on cb-pen':'cb-pen',{'aria-pressed':drawing,'data-tip':t(drawing?'在画面上圈出要改的地方，再写一句':'在画面上圈出要改的地方，写一句给导演'),'data-tip-at':'right'}),
          canCompare&&btn(group(icon('compare'),t('和上一版比')),()=>{if(pk.on)pk.off();quit();split(!compareOn)},compareOn?'cb-on':'',{'data-tip':t('这一版和上一版并排着看'),disabled:!!lines.length}),
          !!here.length&&btn(group(icon('chat'),t('意见')),()=>{stop();setMenu(false);showNotes(!history)},history?'cb-on':'',{'aria-expanded':history,'data-tip':t('你在这一版上圈过、说过的')})),
          span('cb-grow'),!studyBlocked&&!pk.on&&!offer&&btn(t('拆参考'),openStudy,'cb-ref-open'),
          v.voice===true&&!studyBlocked&&!pk.on&&!offer&&btn(t('改口播和画面'),editVoice,'cb-series-open'),
          v.series?.pages?.length>0&&!drawing&&!lines.length&&!task&&!ct.on&&btn(t('视频和图文'),()=>{
            stop();showNotes(false);setMenu(false);showAlbum({label,index:Math.max(0,v.series.pages.findIndex(p=>p.id===shot?.id))})
          },'cb-series-open'),undoPill),
        pk.on&&pk.row())
      const spot=spotOf(lines,size)
      const phrases=spot?[spot.y>70||spot.x<12||spot.x>88?'被切掉了':/字幕|标题|字样/.test(shot?.caption)?'字太小':'挡住了',
        shot&&shot.end-shot.start<=48?'太快':'太暗','不要这个']:[]
      const inking=!!sid&&drawing&&!question&&!missing&&!!v.video
      const stage=div('cb-stage',h('div',{className:'cb-frame'},
        h('video',{ref:video,playsInline:true,src:v.video?media(id,label):undefined,muted,
          onPlay:()=>{begin.current=frame;play(true)},onPause:()=>hold.current||play(false),onError:()=>lost(true),
          onSeeked:syncPicture,
          onLoadedMetadata:syncPicture,onLoadedData:syncPicture}),
        ct.layer,
        (missing||!v.video)?div('cb-error',t('成片不在了')):
        compareOn?h(Compare,{film:id,base,video,playing,shots,v,hold,stop}):
        group(pk.cover,ct.plain&&h(Recam,{film:id,v,shot,frame,pk,playing,video:ready&&shownFrame===frame?video:{current:null},sid,notes,setOffer,refresh,fail}),!!shown.length&&h(Said,{marks:shown,size}),
          inking?ready&&shownFrame===frame&&h(Ink,{size,lines,stroke}):!question&&h('button',{className:'cb-stop','aria-label':t(playing?'暂停':'播放'),onClick:()=>pk.press()||toggle()}),
          inking&&!!lines.length&&h(Write,{key:lines.length,strokes:lines,size,area:pad,phrases,text,edit:write,leave,
            undo:()=>{drop();root.current.focus({preventScroll:true})}}),
          !pk.cover&&ct.plain&&h(Retext,{id,v,label,shot,frame:ready?shownFrame:-1,playing,sid,video,notes,refresh,reload,fail,setOffer,tellAdded,off:inking||!!lines.length||question})),
          issue&&!lines.length&&!drawing&&div('cb-say',issue),
          // 「不行，我来圈」 just pressed: the pen is on, the picture says what to do with it.
          inking&&!!aim&&!aim.fromMark&&!lines.length&&div('cb-say cb-say-redo',t('圈出哪里不行，写一句'))),
        question&&div('cb-options',h('h3',null,words(task.q.q)),
          div('cb-choices',task.q.options.map((option,index)=>h(Choice,{key:task.q.optionIds?.[index]||task.key+index,film:id,v,option,index,q:task.q,choose,disabled:busy}))),
          tool('close','关闭',reset)))
      const reviewBar=div('cb-tools cb-review',tool('close','关闭',reset),span('cb-grow'),undoPill,
        noted?btn(t(pending.length>1?'下一个':'好了'),()=>run(advance),'cb-primary',{disabled:busy}):group(
          task?.kind==='changed'&&btn(t('不行，我来圈'),annotate,drawing?'cb-on cb-pen':'cb-pen',{disabled:busy,'aria-pressed':drawing}),
          btn(t(task?.kind==='open'?'知道了':'行'),approve,'cb-primary',{disabled:busy||missing||!!lines.length})))
      const transport=div('cb-transport',
        span('cb-clock',time((glanced??frame)/v.fps),span('cb-total',' / '+time(v.frames/v.fps))),
        div('cb-deck',tool('left','上一个镜头',()=>skip(-1),{disabled:!!lines.length}),
          btn(h(PlayIcon,{playing}),toggle,'cb-play',{'aria-label':t(playing?'暂停':'播放'),disabled:!!lines.length||question||missing}),
          tool('right','下一个镜头',()=>skip(1),{disabled:!!lines.length})),
        div('cb-util',tool(muted?'mute':'volume',muted?'声音':'静音',()=>mute(!muted)),tool(wide?'fold':'expand',wide?'缩小':'放大',()=>expand(!wide))))
      return h('section',{ref:root,className:'cb-view'+(glanced!=null?' glancing':'')+(sayNow({panel:sayPanel(who),bubble:who.bubble,turn:'waiting'}).turn?'':' cb-say-nowait'),style:{'--ar':w/height},tabIndex:0,
        onKeyDown:e=>{if(glanced!=null)glance(null);keys(e)},onPointerDown:e=>{
        if(!e.target.closest('input,textarea,button,a'))root.current.focus({preventScroll:true})
        if(menu&&!e.target.closest('.cb-stack,.cb-version'))setMenu(false)
        if(history&&!e.target.closest('.cb-stack,.cb-tools'))showNotes(false)
        if(drawing&&!lines.length&&!text.trim()&&!e.target.closest('.cb-frame,.cb-pen,.cb-undo,[data-cut-undo]'))quit()
        pk.away(e)
      }},head,div('cb-screen',stage,
          receipt?.label===label&&receiptAt&&!inking&&!playing&&h('div',{style:{position:'relative',height:0,pointerEvents:'none',zIndex:2}},
            h('div',{style:{position:'absolute',right:16,bottom:4,padding:'2px 8px',background:'var(--raise)',borderRadius:16}},h(SaidLive,{key:receipt.stamp,at:receiptAt}))),
          task&&!question?reviewBar:actions,
          // 「现在轮到谁」那一行（18-turn.js）：工具行下面，一直占着这一行的高（它出来、走掉，画面不动）。
          h(TurnLine,{film,data:all,sid,viewing:label,refresh,goLatest:()=>switchTo(latest.label),showChat,
            openNotes:(version,target)=>{
              if(!versions.some(x=>x.label===version))return
              if(version!==label)switchTo(version)
              stop();setMenu(false);showNotes(target)
            },
            openLamp:()=>openLamp(id)}),
          pk.wall),
        div('cb-desk',h(Strip,cutStrip(ct,{film:id,v,shots,captionOf:s=>textCaption(s,label,notes),current:shot,marks,ideas,lit,frame,size,seek,glance,disabled:!!lines.length,
          picked:pk.id,stamp:pk.stamp,pins:pk.pins,pick:pk.pick})),cutDeck(ct,transport)),stack,noteList,
        studying==='voice'&&v.voice===true&&h(VoiceStudio,{id,version:v,latest:latest.label,close:()=>inspectRef(false),ready:made}),
        studying===true&&h(ReferenceDesk,{id,sid,connect:showChat,version:v,latest:latest.label,close:()=>inspectRef(false),ready:made}),
        album?.label===label&&album.studio&&h(SeriesStudio,{id,version:v,latest:latest.label,index:album.index,close:()=>showAlbum({...album,studio:false}),ready:(label,page)=>{delivered({label,page});refresh();refreshList()}}),
        album?.label===label&&!album.studio&&v.series?.pages?.[album.index]&&h(SeriesPages,{key:label+album.index,id,v,index:album.index,go:index=>showAlbum({label,index}),close:()=>showAlbum(null),studio:()=>showAlbum({...album,studio:true}),
          edit:sid&&shots.length?target=>{const s=shots.find(x=>x.id===target);if(!s)return;showAlbum(null);if(pk.on)pk.off();split(false);seek(Math.floor((s.start+s.end)/2))}:null}),
        failure(shotError,reload),error&&h(Notice,{err:error,onClose:fail}))
    }
