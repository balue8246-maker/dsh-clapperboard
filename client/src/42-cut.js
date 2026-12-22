    // ------------------------------------------------------------------ his own cut (task AG)
    // Whatever he does on the strip (drags a shot to another place, trims it, adds a beat after it, puts in another take)
    // makes his cut: clips over the director's cut. 我的 | 导演 switches between the two, the arrow takes one step back,
    // 留下 hands it to the director as a chip (POST cut). Until then it lives in sessionStorage, per film and cut.
    // A clip: {key, shot, version, start, full, in, out, hold, caption} (start / full: the shot in that cut's video), or a
    // shelf clip {key, shelf, src, start, full, in, out, hold, thumb} (start read from the shelf's media headers).
    const cutNow={ct:null,strip:null}
    const cutStore=(film,label)=>'clapperboard-cut:'+film+':'+label
    const cutSteps=20,cutFloor={floor:1}
    // What sessionStorage keeps of his cut: the cut now, what was kept of it, and at most the last cutSteps steps back.
    // Older steps are left out; a floor mark carrying how many were dropped then stands at the bottom of the stack (in
    // the saved copy only); undo from there goes to the director's cut, the bottom the whole history had as well.
    // kept.at stays the absolute step it always was: cutStep counts through the floor (or just the stack without one).
    const cutStep=s=>{const f=s.stack?.[0]?.floor?1:0;return f?(s.stack[0].skip||0)+s.stack.length-1:s.stack?.length||0}
    const cutPacked=s=>{
      const floor=s.stack?.[0]?.floor?1:0,steps=floor?s.stack.slice(1):(s.stack||[]),drop=Math.max(0,steps.length-cutSteps)
      if(!drop)return s
      return {...s,stack:[{...cutFloor,skip:(floor?s.stack[0].skip||0:0)+drop},...steps.slice(-cutSteps)]}
    }
    const cutBase=(shots,label)=>shots.map(s=>({key:s.id,shot:s.id,version:label,start:s.start,full:s.end-s.start,in:0,
      out:s.end-s.start,hold:0,caption:s.caption||''}))
    // Where the i-th clip of a cut starts, in frames of that cut: the start a landed cell or a chosen take gives the playhead.
    const cutStart=(clips,i)=>{let at=0;for(let k=0;k<i;k++)at+=clips[k].out-clips[k].in+(clips[k].hold||0);return at}
    const cutBody=c=>c.shelf?{shelf:c.shelf,in:c.in,out:c.out,...(c.hold?{hold:c.hold}:{})}:
      {shot:c.shot,version:c.version,in:c.in,out:c.out,...(c.hold?{hold:c.hold}:{})}
    // The same clips as Host would get them: what 留下 sends, and what kept.sig records of it.
    const cutSig=clips=>JSON.stringify((clips||[]).map(cutBody))
    // <pure:shots>
    // The i-th clip split at one frame of its take, or null where either part would be under half a second (the shortest a
    // trim leaves too). The beat after it stays after the second part. key: what the second part is called on the strip.
    function cutSplitAt(clips,i,frame,fps,key){
      const c=clips[i],at=c&&Math.round(frame)-c.start,least=Math.max(1,Math.round(fps/2))
      if(!c||at-c.in<least||c.out-at<least)return null
      return [...clips.slice(0,i),{...c,out:at,hold:0},{...c,key,in:at},...clips.slice(i+1)]
    }
    // The i-th clip taken out; a cut always keeps one.
    const cutWithout=(clips,i)=>clips.length>1&&clips[i]?clips.filter((_,k)=>k!==i):null
    // </pure:shots>
    // The frame on screen in the take the front clip plays: his cut says it, else it is the director's own frame.
    const cutFrontFrame=(ct,frame)=>ct.here().at??frame
    function cutSplit(ct,frame){
      const i=ct?.editable?ct.here().index:-1,next=i<0?null:cutSplitAt(ct.from(),i,cutFrontFrame(ct,frame),ct.fps,ct.from()[i].key+'~'+Date.now().toString(36))
      if(!next)return false
      cbRecamLeave()
      const at=cutStart(next,i+1)
      ct.edit(next,at);ct.setPlaying(false);ct.setPos(at);ct.setSel(next[i+1].key);ct.setGlanced(null)
      return true
    }
    function cutRemove(ct){
      const i=ct?.editable?ct.here().index:-1,next=i<0?null:cutWithout(ct.from(),i)
      if(!next)return false
      cbRecamLeave()
      const at=cutStart(next,Math.min(i,next.length-1))
      ct.edit(next,at);ct.setPlaying(false);ct.setPos(at);ct.setSel(null);ct.setGlanced(null)
      return true
    }
    const cutSecs=(n,fps)=>(Math.round(n/fps*10)/10).toFixed(1)+' '+t('秒')
    // For the director: what he changed, in plain words, shot by shot. It is also the chip's name in the sent message, so
    // no cut labels or frame numbers here: those are in the EDL the chip points to. A shelf clip is named by its words and
    // the film it came from (the shelf has them; the clip keeps only its id), and said where it goes; a sentence said
    // twice (the same clip used twice, say) is said once.
    function cutSay(clips,shots,label,fps,versions){
      const item=c=>c.shelf?(shelfItems||[]).find(x=>x.id===c.shelf):null,cap=c=>c.caption||item(c)?.caption||''
      const name=c=>cap(c)?'「'+cap(c)+'」':c.shelf?'收藏里的一镜':'这一镜'
      const said=[],secs=n=>cutSecs(n,fps)
      // The order of his own film's shots; shelf clips are said where they go, below. A shot taken out or split is said
      // as that, not as another order: the shots still there are compared, the parts of one shot side by side as one.
      const own=clips.filter(c=>!c.shelf),parts=c=>c.shelf?[]:own.filter(x=>x.shot===c.shot)
      const order=own.map(c=>c.shot).filter((x,i,l)=>x!==l[i-1]).join(' '),was=shots.map(s=>s.id).filter(x=>own.some(c=>c.shot===x)).join(' ')
      for(const s of shots)if(!own.some(c=>c.shot===s.id))said.push('拿掉'+name(s))
      if(order!==was)said.push('顺序改成 '+clips.map(name).join(' → '))
      clips.forEach((c,i)=>{
        const from=item(c)?.from?.title
        if(c.shelf)said.push('把收藏里'+(cap(c)?'「'+cap(c)+'」':'的一镜')+(from?'（来自《'+from+'》）':'')+(i?'接在'+name(clips[i-1])+'后面':'放在最前面'))
        else if(c.version!==label){const at=versions?.find(x=>x.label===c.version)?.at;said.push(name(c)+'换成'+(at?stamp(at)+' 交的那一版':'之前一版')+'的拍法')}
        const all=parts(c)
        if(all.length>1)said.push(name(c)+'切成 '+all.length+' 段：'+all.map(x=>secs(x.in)+'到 '+secs(x.out)).join('、'))
        else if(c.in>0||c.out<c.full)said.push(name(c)+'剪到 '+secs(c.out-c.in)+[c.in>0&&'，开头去掉 '+secs(c.in),c.out<c.full&&'，结尾去掉 '+secs(c.full-c.out)].filter(Boolean).join(''))
        if(c.hold)said.push(name(c)+'结尾多停 '+secs(c.hold))
      })
      const total=clips.reduce((a,c)=>a+c.out-c.in+(c.hold||0),0)
      return ([...new Set(said)].join('；')||'按导演的拼法')+'；一共 '+secs(total)
    }
    // Server records back into clips: the director's cut from its shot list, other takes from GET takes, shelf clips
    // from their media headers. Anything that cannot be found leaves the record alone (null).
    async function cutFromRecord(rec,film,shots,label){
      const out=[]
      for(const [i,c] of rec.clips.entries()){
        const hold=c.hold||0
        if(c.shelf){
          const m=await cutShelfMeta(c.shelf);if(!m)return null
          out.push({key:'shelf-'+c.shelf+'-'+i,shelf:c.shelf,src:m.src,start:m.start,full:m.frames,in:c.in??0,out:c.out??m.frames,hold,caption:''})
          continue
        }
        let s=c.version===label&&shots.find(x=>x.id===c.shot),start,full
        if(s){start=s.start;full=s.end-s.start}
        else{
          const list=await request('takes',{film,shot:c.shot}).catch(()=>null),k=list?.find(x=>x.version===c.version)
          if(!k)return null
          start=k.start;full=k.frames;s=shots.find(x=>x.id===c.shot)
        }
        out.push({key:out.some(x=>x.key===c.shot)?c.shot+'-'+i:c.shot,shot:c.shot,version:c.version,start,full,in:c.in??0,out:c.out??full,hold,caption:s?.caption||''})
      }
      return out
    }
    async function cutShelfMeta(id){
      try{
        const src=url('shelf.media',{id}),r=await fetch(src,{headers:{Range:'bytes=0-0'}})
        if(!r.ok)return null
        const start=+r.headers.get('x-clapperboard-start'),frames=+r.headers.get('x-clapperboard-frames')
        r.body?.cancel?.()
        return Number.isFinite(start)&&frames>0?{src,start,frames,fps:+r.headers.get('x-clapperboard-fps')||null}:null
      }catch{return null}
    }
    // Where his cut stands the moment it first comes up over the director's cut: the frame on screen, carried into the cut.
    // frame is the director's frame on screen (o.frame), shots its shot list, label the cut it belongs to, clips the cut
    // coming up. A clip of that very take keeps the frame where it was in its shot (trim and beat taken off: clamped into
    // what is left of that clip, so a frame cut off stays on the same cell); a clip from another take takes the same
    // place in the shot; a frame on no shot falls back to its place in time, clamped into the cut. Pure; tested by
    // test/cut-pos.test.js.
    function cbCutPos(frame,clips,shots,label){
      let at=0
      for(const c of clips||[]){
        const len=Math.max(0,(c.out||0)-(c.in||0))
        if(!c.shelf){
          const d=(shots||[]).find(s=>s.id===c.shot)
          if(d&&frame>=d.start&&frame<d.end){
            const local=frame-(c.version===label?c.start:d.start)-(c.in||0)
            return at+Math.max(0,Math.min(Math.round(local),Math.max(0,len-1)))
          }
        }
        at+=len+(c.hold||0)
      }
      return Math.max(0,Math.min(Math.round(frame),Math.max(0,at-1)))
    }
    function useCut(o){
      const {id,v,label,shots,sid,setOffer,fail,seek,data,muted,frame,blocked}=o,mark=()=>{own.current={f:frame,t:performance.now()}}
      const store=cutStore(id,label),fps=v.fps
      const read=()=>{try{const s=JSON.parse(sessionStorage.getItem(store)||'null');return s?.clips?.length?{...cutPacked(s),store}:null}catch{return null}}
      const [raw,set]=useState(read)
      const [mine,setMine]=useState(true),[pos,setPos]=useState(0),[playing,setPlaying]=useState(false)
      const [glanced,setGlanced]=useState(null),[sel,setSel]=useState(null),[busy,setBusy]=useState(false)
      // While a handle is held: the clips as they would be, shown but not yet a step.
      const [trial,setTrial]=useState(null)
      const [sent,setSent]=useState(null)
      // Locked as Host has it, never by what came in (pictures that did not load do not open it again). A sent cut that still
      // holds him (blocking: its base is the latest version, Host takes no new cut on any) locks every board of the film; the
      // board it was laid out on shows what went until the director closes it (Host refuses the same base again). A board
      // Host turned away (409 already_sent) stays locked until Host's cut changes.
      const server=useLoad('cut',{film:id}),cur=server.data||null,rec=cur?.base===label?cur:null
      const [refused,refuse]=useState(null)
      const locked=!!cur?.blocking||rec?.state==='sent'||refused===store+'|'+(cur?cur.id+'/'+cur.state:'')
      const st=raw?.store===store?raw:null,now=useRef(),storeNow=useRef(store),me=useRef(null),loaded=useRef(''),own=useRef({f:-1,t:0})
      // The director's frame he was on when the first step of this cut was taken: undo leaving no cut goes back to it.
      const origin=useRef(null),clipsNow=useRef(null),frameNow=useRef(frame)
      frameNow.current=frame
      now.current=st;storeNow.current=store
      // 每轮 film 轮询（Room 的 FilmPoll）到了，看自己的 cut 有没有变；答案一样就不 setState。上一次 cutFromRecord
      // 没成功（loaded 被置 ''）时仍走 reload()（换一个新对象），让下面那个 effect 把记录再读一次。
      function pollCut(){if(rec&&loaded.current!==rec.id+rec.state)server.reload();else server.reloadSame()}
      useFilmPoll(pollCut)
      // His cut seen going out with a message: ask Host at once, so the board locks as he sends it, not at the next poll.
      useEffect(()=>onChipSent(src=>{if(src.startsWith('clapperboard-cut:'))server.reload()}),[])
      useEffect(()=>{
        mark();setPlaying(false);setPos(0);setSel(null);setMine(true);setTrial(null);setSent(null);loaded.current='';origin.current=null
        if(raw?.store!==store)set(read())
      },[store])
      useEffect(()=>{try{if(st)sessionStorage.setItem(store,JSON.stringify(cutPacked(st)));else if(!raw||raw.store===store)sessionStorage.removeItem(store)}catch{}},[raw])
      // Gone from the page: nothing may still reach this board through cutNow (a late shelf answer, the shelf's seams).
      useEffect(()=>()=>{if(cutNow.ct?.me===me)cutNow.ct=null},[])
      // A cut he kept and has not sent comes back as his; a sent one shows as he laid it out, and cannot change. Its
      // pictures not in (the network, a shelf clip's media): tried again with Host's next answer, still locked meanwhile.
      useEffect(()=>{
        if(!rec||!shots.length||loaded.current===rec.id+rec.state)return
        loaded.current=rec.id+rec.state
        // Sent (or already made into a new cut by the director): what he kept is no longer his to change. His own copy
        // goes only while it is still exactly that one; steps he took after it stay his.
        const s=now.current
        if(rec.state!=='draft'&&s?.kept?.id===rec.id&&cutSig(s.clips)===s.kept.sig)set(null)
        if(rec.state!=='draft'&&rec.state!=='sent'){setSent(null);return}
        if(rec.state==='draft'&&s)return
        let live=true,done=false
        cutFromRecord(rec,id,shots,label).then(list=>{
          done=true
          if(!live)return
          if(!list){loaded.current='';return}
          // A cut coming back from Host with none of his up: its playhead starts where he is looking, as any other cut coming up.
          if(!clipsNow.current)starts(list)
          if(rec.state==='sent'){setSent(list);setTrial(null)}
          else set({store,clips:list,stack:[null],kept:{id:rec.id,sig:cutSig(list),at:1}})
        })
        return ()=>{live=false;if(!done)loaded.current=''}
      },[rec?.id,rec?.state,shots.length,server.data])
      // The director's cut takes the picture back when something about it starts (a circle, a comparison, a step from the
      // lamp) or when anything but this cut moves its position (the lamp, the notes, the arrow keys); 我的 brings his back.
      const clips=locked?sent:(trial||st?.clips||null)
      clipsNow.current=clips
      // His cut coming up over the director's cut: where its playhead starts is decided here and nowhere else. The frame on
      // screen is carried into the cut (cbCutPos); a gesture that knows its cell (the cell a move landed on, the take put
      // in) says so with `at`. origin is the director's frame before the first step, for undo back to no cut.
      function starts(next,at){
        let end=0
        for(const c of next)end+=Math.max(0,(c.out||0)-(c.in||0))+(c.hold||0)
        origin.current=frameNow.current
        setPos(limit(at==null?cbCutPos(frame,next,shots,label):Math.round(at),0,Math.max(0,end-1)))
      }
      useEffect(()=>{if(blocked){setPlaying(false);setGlanced(null);setMine(false)}},[blocked])
      const seen=useRef(frame)
      useEffect(()=>{
        const was=own.current,prev=seen.current
        seen.current=frame
        if(prev===frame||!mine||!clips||o.playing||(was.f===frame&&performance.now()-was.t<1500))return
        setPlaying(false);setGlanced(null);setMine(false)
      },[frame])
      let at=0
      const segs=(clips||[]).map(c=>{const len=c.out-c.in,s={...c,len,at,end:at+len+(c.hold||0)};at=s.end;return s})
      const total=Math.max(1,at),segAt=f=>segs.find(s=>s.at<=f&&s.end>f)||segs.at(-1)
      const on=!!clips&&mine
      // ---- The one place that says what is in front of him (FX-cut). A cell of the strip as it really plays:
      //   board  whose board it is (film and cut); an answer that comes back to another board is dropped
      //   key, index  the cell on the strip and its place there (his cut when it is up, else the director's)
      //   film, version, shot, from, to  the take that plays, frames in that cut's video; shelf  a shelf clip instead
      //   plain  what shows is the director's own picture at the director's frame, so what is drawn over the director's
      //          video (改字, 换个角度) fits it: not on another take or a shelf clip, not while his cut plays
      // here() is the cell under the playhead; cell(i) the i-th cell. 收藏, 改字, 换个角度 and 用在这里 ask these.
      const none={board:store,key:null,index:-1,plain:true}
      const take=(c,index)=>!c?none:{board:store,key:c.key,index,film:id,shot:c.shot||null,version:c.shelf?null:c.version,
        shelf:c.shelf||null,from:c.start+c.in,to:c.start+c.out,plain:!c.shelf&&c.version===label}
      // His cut up: the cell his picture shows (a skim on the strip, else the playhead) and `at`, the frame on screen in that
      // cell's video (its trim taken off; a beat after it holds its last frame). Playing his cut moves only his position,
      // so the director's video can stand on another shot: plain only while it stands on that very frame of his own cut.
      const shownAt=()=>{
        const p=glanced??pos,s=segAt(p)
        return s?{s,at:s.start+s.in+limit(p-s.at,0,s.len-1)}:null
      }
      function here(){
        if(on){
          const x=shownAt(),c=take(x?.s,x?segs.indexOf(x.s):-1)
          return x?{...c,at:x.at,plain:c.plain&&!playing&&!trial&&x.at===frame}:c
        }
        const i=shots.findIndex(x=>x.start<=frame&&x.end>frame)
        return i<0?none:take(cutBase([shots[i]],label)[0],i)
      }
      // Standing still on the director's own picture in his cut (stopped, dropped, stepped back, 我的 again): the director's
      // video goes to that same frame, as a press on the strip takes it, so 改字 and 换个角度 are there and on what he sees.
      const want=on&&!playing&&!trial&&glanced==null?shownAt():null
      const wantAt=want&&!want.s.shelf&&want.s.version===label?limit(want.at,0,v.frames-1):null
      useEffect(()=>{if(wantAt!=null&&wantAt!==frame){own.current={f:wantAt,t:performance.now()};seek(wantAt)}},[wantAt])
      const from=()=>st?.clips||cutBase(shots,label)
      function edit(next,at){
        const s=now.current
        if(locked)return
        if(s?.kept&&cutSig(next)===cutSig(cutBase(shots,label)))return stepBack(true)
        if(!clips)starts(next,at)
        set({store,clips:next,stack:[...(s?.stack||[]),s?.clips||null],kept:s?.kept||null})
        mark();setMine(true);setTrial(null)
        setOffer({id:'cut'+performance.now(),kind:'cut',act:undo})
      }
      // The trim preview (trial) is his cut up for the first time just as much as a finished step: it starts on the frame
      // he was on. Once a cut is up, only edit()/place()/seek move the playhead.
      function trialTo(next){
        if(next&&!clips){starts(next);setMine(true)}
        setTrial(next)
      }
      // One step back. A joined chip follows committed edits in either direction. Only the director's cut has nothing to send.
      function undo(){return stepBack(false)}
      function stepBack(toBase){
        const s=now.current
        if(!s||locked)return
        setPlaying(false);setTrial(null);setSel(null);o.unpick?.()
        setOffer(x=>x?.kind==='cut'?null:x)
        // Under the last step kept across a reload there is only the mark of the older ones: one more undo is the
        // director's cut again, as at the bottom of a whole history (he is never left on a cut he cannot get out of).
        const top=s.stack.at(-1),prev=toBase===true||top?.floor?null:top
        const next=prev&&cutSig(prev)!==cutSig(cutBase(shots,label))?{...s,clips:prev,stack:s.stack.slice(0,-1)}:null
        if(!next){
          // Back on the director's cut: the picture and the playhead return to the frame he was on before the first step.
          const back=origin.current
          origin.current=null
          setPos(0)
          if(back!=null)seek(back)
        }
        if(!next&&s.kept)forget(s.kept.id,()=>set(x=>x===next&&storeNow.current===s.store?s:x))
        set(next)
      }
      // A keep taken back: its chip comes out first, then Host's draft goes (the chip goes back if Host fails). Gone to the
      // director already: nothing is cleared, the board locks on what went.
      async function forget(cut,back){
        try{
          const joined=chipAt(sid,'cut:'+id)?.source==='clapperboard-cut:'+cut
          await withdraw(sid,'clapperboard-cut:'+cut,async()=>{
            const r=await request('cut',{film:id})
            if(r?.id!==cut)return
            if(r.state==='sent')throw Object.assign(Error('sent'),{code:'already_sent'})
            if(r.state==='draft')await post('cut.clear',{film:id})
          })
          if(joined&&storeNow.current===store&&!now.current)showUpdate('removed')
          server.reload()
        }catch(e){back?.();if(e.code==='already_sent')turnedAway();else fail(e)}
      }
      // Host turned this board away (409 already_sent: what he kept went out meanwhile). Nothing here is cleared and no error
      // shows: the board locks as Host has it now, on what went.
      async function turnedAway(){
        const at=store,r=await request('cut',{film:id}).catch(()=>undefined)
        if(r!==undefined)refuse(at+'|'+(r?r.id+'/'+r.state:''))
        server.reload()
      }
      // 留下 sends the clips as they are now. Its answer only records what went (kept: its id, its clips' sig, the step
      // it was on); he may have gone on cutting meanwhile and that stays as it is. Taken back past while on its way: it goes.
      // One chip for the film's cut (cut:<film>, as Host keeps one cut a film): a new keep takes the old chip's place, also
      // one kept on another version; one that cannot come out keeps nothing (swapChip).
      const [updated,showUpdate]=useState(null),attempted=useRef(null)
      useEffect(()=>{
        if(!updated)return
        const timer=setTimeout(()=>showUpdate(null),2200)
        return ()=>clearTimeout(timer)
      },[updated])
      // Only committed gestures change st.clips. Coalesce edits made during a write; never
      // opt a removed chip back in. Undo and a fresh drag go through the same write.
      useEffect(()=>{
        if(!st?.kept||busy||locked||attempted.current===st.clips||cutSig(st.clips)===st.kept.sig)return
        if(chipAt(sid,'cut:'+id)?.source!=='clapperboard-cut:'+st.kept.id)return
        attempted.current=st.clips
        keep(true)
      },[st?.clips,st?.kept,busy,locked])
      async function keep(auto=false){
        auto=auto===true
        const s=now.current
        if(!s||busy||locked)return
        const sig=cutSig(s.clips),key='cut:'+id,was=s.kept&&'clapperboard-cut:'+s.kept.id
        if(s.kept?.sig===sig){
          if(!sid)return
          if(chipAt(sid,key)?.source===was&&chipAt(sid,key)?.r.sig===sig)return revealChat(sid)
          // Gone out with a message (not deleted by hand): Host has it as sent; the board locks once it says so.
          if(chipSent(was))return server.reload()
        }
        setBusy(true)
        try{
          const write=async()=>{
            const r=await post('cut',{film:id,base:label,clips:s.clips.map(cutBody)})
            return {id:r.id,r:{kind:'cut',film:id,id:r.id,version:label,sig,say:cutSay(s.clips,shots,label,fps,data.versions),edl:r.edlPath,
              see:cutSee(s.clips,id)},label:t('我的拼法')}
          }
          const r=auto?await write():await swapChip(sid,key,write,fail)
          const kept={id:r.id,sig,at:auto?s.kept.at:cutStep(s)},cur=now.current
          if(auto){
            if(chipAt(sid,key)?.source!==was)return
            putChip(sid,key,r.r,r.label)
            showUpdate(r.id)
          }
          if(storeNow.current!==s.store){
            // Another film or cut up by now: the record goes where that cut is kept on this page.
            try{const x=JSON.parse(sessionStorage.getItem(s.store)||'null');if(x?.clips)sessionStorage.setItem(s.store,JSON.stringify(cutPacked({...x,kept})))}catch{}
          }else if(!cur)forget(r.id)
          else set(x=>x?.store===s.store?{...x,kept}:x)
          server.reload()
        }catch(e){if(e.code==='already_sent')turnedAway();else fail(e)}finally{setBusy(false)}
      }
      function seekMine(f){
        setPlaying(false)
        const p=limit(Math.round(f),0,total-1),s=segAt(p)
        setPos(p);setSel(s?.key||null);setGlanced(null)
        const d=s&&!s.shelf&&shots.find(x=>x.id===s.shot)
        // A clip from the shelf is in no cut of the director's: nothing on the row under the picture can act on it.
        if(s?.shelf)o.unpick?.()
        if(d){const f=limit(Math.round(s.version===label?d.start+s.in+Math.min(p-s.at,s.len-1):d.start),0,v.frames-1);own.current={f,t:performance.now()};seek(f)}
      }
      function skip(dir){
        const i=segs.indexOf(segAt(pos)),s=segs[i],to=dir<0?(s&&pos-s.at>fps/2?s:segs[i-1]):segs[i+1]
        seekMine(to?to.at:dir<0?0:total-1)
      }
      // After a drop: the playhead on the clip that moved, wherever it landed.
      function place(next,i){
        const at=cutStart(next,i)
        setPlaying(false);setPos(at);setSel(next[i].key);setGlanced(null)
      }
      function toggle(){
        if(playing)return setPlaying(false)
        if(pos>=total-1)setPos(0)
        setSel(null);setPlaying(true)
      }
      // The director's picture from frame f, playing (o.go: the viewer's own play button).
      function watch(f){seek(f);o.go?.()}
      // 「已加入」只在条真的在输入口里时才亮（Viewer 订着条的变动，会重画到这里）：他在输入口里把「我的拼法」删了，
      // 拼法还在板上，这个钮回到没加入的样子；再按就是重新加入。后台那份待发稿由 30-chat.js 在恢复过期后清。
      const kept=!!st?.kept&&st.kept.sig===cutSig(st.clips)&&(!sid||chipAt(sid,'cut:'+id)?.source==='clapperboard-cut:'+st.kept.id||chipSent('clapperboard-cut:'+st.kept.id)||chipSentOff('clapperboard-cut:'+st.kept.id))
      // A trim rebuilds the preview on each move but does not replace its committed list.
      const ct={on,any:!!clips,mine,locked,clips,revision:st?.clips||shots,segs,total,pos,playing,sel,fps,label,film:id,shots,muted,glanced,trial,busy,
        editable:!locked&&(mine||!clips),from,me,board:store,here,cell:i=>take((on?clips:cutBase(shots,label))[i],i),plain:here().plain,
        edit,undo,keep,toggle,watch,skip,place,seek:seekMine,setPos,setPlaying,setTrial:trialTo,setSel,setGlanced,segAt}
      cutNow.ct=ct
      ct.head=!clips?updated==='removed'&&h('span',{role:'status',className:'cb-cut-removed'},t('拼法和导演的一样了，已从要发的话里拿掉')):group(
        div('cb-group cb-cut-switch',btn(t('我的'),()=>{o.stop?.();mark();setMine(true)},mine?'cb-on':'',{'aria-pressed':mine}),
          btn(t('导演'),()=>{setPlaying(false);setGlanced(null);setMine(false)},mine?'':'cb-on',{'aria-pressed':!mine})),
        !locked&&tool('undo','撤销',undo,{...tip('撤销'),'data-cut-undo':''}),
        !locked&&btn(group(icon('check'),span('cb-cut-word',t(kept?'已加入':'加入')),
          kept&&updated===st.kept.id&&h('span',{className:'cb-cut-update',role:'status'},t('要发的拼法已更新'))),keep,
          'cb-cut-keep'+(kept?' cb-cut-kept':''),{disabled:busy,'aria-label':t(kept?'已加入':'加入要发的话'),title:t(kept?'已经在要发的话里，点一下去看':'加入要发的话'),'aria-pressed':kept}))
      ct.layer=on&&h(CutPlayer,{ct})
      return ct
    }
    // The strip and the deck while his cut is up: his clips are the cells (a cell's frames are its place in his cut), the
    // position and the length are his. The rings and the lamp's dots stay with the director's cut.
    function cutStrip(ct,p){
      if(!ct.on)return {...p,cut:ct}
      const shots=ct.segs.map(s=>({id:s.key,start:s.at,end:s.end,caption:s.caption,clip:s}))
      // The stamp on each cell asks for the shot behind its clip; one table for the cut (the first seg of a key, as find
      // gave it) instead of a walk over every seg for every cell.
      const shotOfKey=new Map()
      for(const s of ct.segs){const key=s.key;if(!shotOfKey.has(key))shotOfKey.set(key,s.shot)}
      return {...p,cut:ct,v:{...p.v,frames:ct.total},shots,current:shots.find(s=>s.start<=ct.pos&&s.end>ct.pos),marks:[],ideas:[],lit:null,
        frame:Math.min(ct.pos,ct.total-1),seek:ct.seek,glance:ct.setGlanced,picked:ct.sel,pins:null,
        // A press on a cell has already chosen it (seek); Enter on the strip chooses the clip under the playhead here.
        pick:(tab,keys,shot)=>{
          const s=ct.segs.find(s=>s.at<=ct.pos&&s.end>ct.pos)
          if(s?.shelf&&!tab)return
          if(keys&&!tab&&s)ct.setSel(s.key)
          p.pick?.(tab,keys,shot)
        },
        stamp:k=>p.stamp?.(shotOfKey.get(k))}
    }
    // The time under the strip, his cut's or the film's. Stopped on the last frame it says the whole length: 00:11 / 00:12
    // read as not played to the end. name: the shot in front of him, while a panel lies over the strip that would say it.
    const clockRow=({at,end,fps,still,total=time(end/fps),name})=>span('cb-clock',group(still&&at>=end-1?total:time(at/fps),span('cb-total',' / '+total),!!name&&span('cb-clock-shot',name)))
    function cutDeck(ct,deck,panel){
      if(!ct.on)return deck
      return div('cb-transport',clockRow({at:ct.glanced??ct.pos,end:ct.total,fps:ct.fps,still:!ct.playing&&ct.glanced==null,total:ct.total/ct.fps<60?cutSecs(ct.total,ct.fps):undefined,name:panel&&ct.segAt(ct.pos)?.caption}),
        div('cb-deck',tool('left','上一个镜头',()=>ct.skip(-1)),
          btn(h(PlayIcon,{playing:ct.playing}),ct.toggle,'cb-play',{'aria-label':t(ct.playing?'暂停':'播放')}),
          tool('right','下一个镜头',()=>ct.skip(1))),
        deck.props.children[2])
    }
    // The chip shows his cut as a row of four cells (the composer draws at most four pictures): the first three clips and
    // the last one, repeated when the cut is shorter.
    function cutSee(clips,film){
      const pick=clips.length>4?[...clips.slice(0,3),clips.at(-1)]:clips,pic=c=>c.shelf?rel('shelf.thumb',{id:c.shelf}):rel('thumb',{film,version:c.version,shot:c.shot})
      return [0,1,2,3].map(i=>pic(pick[Math.min(i,pick.length-1)]))
    }
    const cutThumb=(film,label,s)=>!s.clip?thumb(film,label,s.id):s.clip.shelf?s.clip.thumb||url('shelf.thumb',{id:s.clip.shelf}):thumb(film,s.clip.version,s.clip.shot)
    STYLES.push(`
 .cb-view .cb-cut-switch button{min-width:56px;padding:0 14px;justify-content:center;color:var(--sub)}
 .cb-view .cb-cut-switch button.cb-on{color:var(--blue)}
 .cb-view .cb-head>.cb-cut-switch+.cb-tool{border-radius:50%;color:var(--sub);corner-shape:round}
 /* Not in the message yet: the one thing to press next, in the look of every such button (while he is choosing a take or a
    sample, that panel has its own). Once in, it only says so. */
 .cb-view .cb-cut-keep{border-radius:999px;padding:0 16px 0 12px;background:var(--ink);color:var(--paper);font-size:14px;font-weight:600}
 .cb-view .cb-cut-keep svg{color:inherit}
 .cb-view:has(.cb-pick-box) .cb-cut-keep{background:var(--raise);color:var(--ink)}
  .cb-view .cb-cut-keep.cb-cut-kept{position:relative;overflow:visible;background:var(--raise);color:var(--ink);font-weight:500}
  .cb-view .cb-cut-update{position:absolute;top:100%;right:0;pointer-events:none;background:var(--raise);color:var(--ink);padding:6px 12px;border-radius:16px;white-space:nowrap}
  .cb-view .cb-cut-removed{position:absolute;z-index:4;top:100%;left:50%;transform:translateX(-50%);pointer-events:none;background:var(--raise);color:var(--ink);padding:6px 12px;border-radius:16px;width:max-content;max-width:96%;font-size:13px}
 .cb-view .cb-cut-keep:not(.cb-cut-kept,:disabled):hover{background:color-mix(in oklab,var(--ink) 88%,var(--paper))}
 .cb-view .cb-cut-switch button,.cb-view .cb-cut-keep{white-space:nowrap;flex:none}
 .cb-view .cb-head>.cb-cut-switch{flex:none}
 .cb-view .cb-head:has(.cb-cut-switch)>button{white-space:nowrap}
 @container (width < 720px){
  .cb-view .cb-head:has(.cb-cut-switch) .cb-version>.cut{display:none}
  .cb-view .cb-head:has(.cb-cut-switch) .cb-version{gap:4px}
  .cb-view .cb-cut-switch button{min-width:44px;padding:0 8px}
  /* 加入 changes what will be sent: it keeps its word at every width (a lone check read as 「done」); the check gives way. */
  .cb-view .cb-cut-keep{padding:0 12px}
  .cb-view .cb-cut-keep>svg{display:none}
 }
 @container (width < 600px){.cb-view .cb-head:has(.cb-cut-switch)>.cut{display:none}}
 .cb-cut-layer{position:absolute;inset:0;pointer-events:none}
 .cb-view:has(.cb-cut-layer) .cb-tools:not(.cb-pick-row) .cb-group>button{opacity:.35;pointer-events:none}
 .cb-cell.cb-cut-moving{transition:transform 140ms var(--curve)}
 .cb-cell.cb-cut-lift{transition:none;z-index:6;pointer-events:none;box-shadow:0 10px 24px rgba(0,0,0,.5)}
 .cb-cell.cb-cut-lift::before{opacity:0}
 .cb-film:has(.cb-cut-lift){cursor:grabbing}
 .cb-view .cb-cut-hold{position:absolute;z-index:3;right:0;top:0;bottom:0;height:auto;min-width:0;padding:0;border-radius:0;
  background:repeating-linear-gradient(-45deg,#1117 0 4px,#fff4 4px 6px);border-left:1px solid #fff8;cursor:pointer}
 .cb-view .cb-cut-hold:not(:disabled):hover{background:repeating-linear-gradient(-45deg,#1115 0 4px,#fff7 4px 6px)}
 .cb-view .cb-cut-trim{position:absolute;z-index:7;top:50%;display:grid;place-items:center;width:44px;height:44px;margin:-22px 0 0 -36px;padding:0;
  background:none;cursor:ew-resize;touch-action:none}
 .cb-view .cb-cut-trim::before{translate:14px 0}
 .cb-view .cb-cut-trim.cb-cut-end{margin-left:-8px}
 .cb-view .cb-cut-trim.cb-cut-end::before{translate:-14px 0}
 .cb-view .cb-cut-trim:hover{background:none}
 .cb-cut-trim::before{content:'';width:4px;height:22px;border-radius:4px;background:var(--ink);box-shadow:0 0 0 4px var(--accent);transition:transform 140ms var(--curve)}
 .cb-cut-trim:hover::before,.cb-cut-trim.cb-on::before{transform:scaleY(1.15)}
 .cb-cut-slot{position:absolute;z-index:6;top:-6px;bottom:-6px;width:3px;margin-left:-1.5px;border-radius:2px;background:var(--accent);pointer-events:none}
 .cb-cut-grip{position:absolute;left:50%;top:-22px;width:44px;height:36px;margin-left:-22px;cursor:ew-resize;pointer-events:auto}
 [data-composer-chip^="clapperboard-cut:"]>span>[aria-hidden]{width:63px!important;background-size:15px 18px!important;
  background-position:0 0,16px 0,32px 0,48px 0!important}
 .cb-cut-tag span{padding:0 8px;border-radius:4px;background:var(--raise-2);color:var(--ink)}
`)
    // What is in front of him, for the parts outside the board (the shelf, the picked row): the board in view's here(),
    // or plain with nothing when no board is up (no strip, no cut of his): the director's picture as ever.
    function cbCutHere(){return cutNow.ct?.here()||{board:null,key:null,index:-1,plain:true}}
    // A shelf clip that a cut of his on this page still has, kept or not: the shelf must not let it go (as Host's 409 in_use
    // for kept and sent ones). Every film's cut on this page is in sessionStorage.
    function cbCutHolds(shelf){
      try{
        for(let k=0;k<sessionStorage.length;k++){
          const key=sessionStorage.key(k)
          if(key?.startsWith('clapperboard-cut:')&&JSON.parse(sessionStorage.getItem(key)||'null')?.clips?.some(c=>c.shelf===shelf))return true
        }
      }catch{}
      return !!cutNow.ct?.from().some(c=>c.shelf===shelf)
    }
    // The seam with the shelf (another part): a shelf clip into his cut before the index-th cell, as one more step; and
    // where a point on the screen would land on the strip (-1 off it), drawing the line there; null wipes the line.
    // Where "after the cell in front of him" is on the strip now (his cut when it is up, else the director's): -1 when the
    // strip cannot take a clip (no strip, his cut sent, or the director's cut up over his own).
    function cbCutIndexAfter(){
      const ct=cutNow.ct
      if(!ct?.editable)return -1
      const list=ct.from(),k=list.findIndex(c=>c.key===ct.here().key)
      return k<0?list.length:k+1
    }
    // The place is taken now, as the cell it follows; the clip goes in once its media headers are read, on the same board
    // only (film and cut as when asked; another board or none: nothing goes in) and after that same cell wherever it is by
    // then. once: the same shelf clip already stands right there (用在这里 pressed again) — nothing more goes in.
    async function cbCutInsert(clip,index,once){
      const ct0=cutNow.ct
      if(!ct0?.editable||!clip?.shelf)return false
      const list=ct0.from(),i0=limit(index,0,list.length),after=i0>0?list[i0-1].key:null,board=ct0.board
      const m=await cutShelfMeta(clip.shelf),ct=cutNow.ct
      if(!m||!ct?.editable||ct.board!==board)return false
      const next=ct.from().slice(),k=after==null?0:next.findIndex(c=>c.key===after)+1,i=k>0||after==null?k:limit(i0,0,next.length)
      if(once&&next[i]?.shelf===clip.shelf)return true
      next.splice(i,0,{key:'shelf-'+clip.shelf+'-'+Date.now(),shelf:clip.shelf,src:m.src,start:m.start,full:m.frames,
        fps:m.fps||undefined,in:0,out:m.frames,hold:0,caption:'',thumb:clip.thumb||url('shelf.thumb',{id:clip.shelf})})
      ct.edit(next)
      return true
    }
    function cbCutDropIndex(x,y){
      const s=cutNow.strip,line=s?.slot.current,r=s?.view.current?.getBoundingClientRect()
      const off=()=>{if(line)line.hidden=true;return -1}
      if(x==null||!r||!cutNow.ct?.editable||!s.cells[0]?.s.id||x<r.left||x>r.right||y<r.top-24||y>r.bottom+24)return off()
      const at=x-r.left+s.off,n=s.cells.findIndex(c=>at<c.x+c.w/2),i=n<0?s.cells.length:n
      const last=s.cells.at(-1)
      if(line){line.hidden=false;line.style.left=(i<s.cells.length?s.cells[i].x-s.GAP/2:last.x+last.w+s.GAP/2)+'px'}
      return i
    }
