    // ------------------------------------------------------------------ the sample wall (task AD)
    // 画风, 色调, 时间 or 声音 on a picked shot. Looking and settling are two things (UX-PLAN-1220).
    // No set for it yet: the place under the row says so and offers 「让导演出小样」; only that press puts the ask into the
    // composer (the director answers with clapperboard_samples), and the place says 记下了，还没发给导演. Once it went out
    // with his message the shot shows it is being made and he can go on with anything else.
    // A set back: its samples lie in the panel 换一种 opens (44-pick.js), beside the shot's other takes (48-takes.js), and all
    // of them are chosen one way: a press only shows it over the picture (his eyes check it), the one solid button settles
    // it. Here that is 「用这个样子」: its note goes into the composer and the picture says so. Two at most: the director
    // takes the middle of the two.
    // A draft note thrown away elsewhere on the page (意见) may have been a wall's choice: Host has cleared that wall by
    // then. The wall that note belonged to shows nothing chosen at once (so the next press is that one sample, not
    // "between" it and the one thrown away), and the walls are read again. Nothing is cleared when the answer comes:
    // a choice he made meanwhile stays.
    const wallAsk=new Set()
    // Only delivered asks survive reload. Queued asks and drafts are never delivery receipts.
    const wallRequests=new Map(),wallReceiptKey='cb-wall-sent'
    try{
      for(const a of JSON.parse(sessionStorage.getItem(wallReceiptKey)||'[]'))if(a?.sent&&a.film&&a.key&&a.id)wallRequests.set(a.film+'|'+a.key,a)
    }catch{}
    function saveWallReceipts(){
      try{sessionStorage.setItem(wallReceiptKey,JSON.stringify([...wallRequests.values()].filter(a=>a.sent)))}catch{}
    }
    function askWent(source){
      return typeof chipWent==='function'?chipWent(source):chipSent(source)?'sent':''
    }
    function askSent(a){
      if(!a.sent){a.sent=true;saveWallReceipts()}
      return {id:a.id,sent:true}
    }
    function rememberAsk(r){
      const key=r.shot+'|'+r.what+'|'+r.version
      const k=r.film+'|'+key
      if(!wallRequests.get(k)?.sent)wallRequests.set(k,{film:r.film,key,id:r.id})
      return key
    }
    function wallNoteGone(note){wallAsk.forEach(fn=>fn(note))}
    function useSamples(film,polling,patch,root){
      const [list,set]=useState([]),ticket=useRef(0)
      patch.current=(id,picked,note)=>{
        ++ticket.current // Don't let an earlier GET undo the pick receipt.
        set(rows=>rows.map(w=>w.id!==id?w:{...w,picked,noteId:note?.id||null,rev:note?.rev||0}))
      }
      useEffect(()=>{
        let live=true
        const load=()=>{
          const t=++ticket.current
          return request('samples',{film}).then(x=>{if(live&&t===ticket.current&&Array.isArray(x))set(prev=>JSON.stringify(prev)===JSON.stringify(x)?prev:x)},()=>{})
        }
        load()
        const timer=setInterval(()=>{if(!document.hidden&&root.current?.offsetWidth)load()},polling?4000:10000)
        const again=()=>{load()}
        wallAsk.add(again)
        return ()=>{live=false;clearInterval(timer);wallAsk.delete(again)}
      },[film,polling])
      return list
    }
    // A choice on a wall as its chip, under the wall's key (wall:<film>:<set>): the one builder for a choice just made here
    // and for one added back from 意见 (70-viewer.js), so clearing the wall or choosing again later finds it either way.
    function wallKey(film,wall){return 'wall:'+film+':'+wall}
    function wallChip(film,wall,picks,note,caption){
      const see=picks.map(n=>wall.items[n]?.type==='image'?rel('sample.media',{film,id:wall.id,n}):rel('thumb',{film,version:wall.version,shot:wall.shot}))
      return {key:wallKey(film,wall.id),r:{kind:'note',film,id:note.id,rev:note.rev??wall.rev??0,version:wall.version,shot:wall.shot,caption:caption||'',words:note.comment,see},
        label:picks.map(n=>wall.items[n]?.label).join(' + ')}
    }
    function useWall({id,label,shot,open,setOpen,sid,root,fail,setOffer}){
      // Asks he made here: `shot|look|cut` → {id, sent, gone}. Sent = its chip went out with a message (seen in the
      // conversation, 30-chat); gone = it left the composer any other way, by his hand: as if never asked. Asks still in the
      // composer are found there again when the film comes back.
      const [asks,setAsks]=useState(()=>{
        const out={}
        for(const c of chipList(sid))if(c.r?.kind==='ask'&&c.r.film===id)out[rememberAsk(c.r)]={id:c.r.id,sent:false}
        for(const a of wallRequests.values())if(a.film===id){
          const source='clapperboard-ask:'+a.id
          const state=askWent(source)
          if(a.sent||state==='sent')out[a.key]=askSent(a)
          else if(state==='queued')out[a.key]={id:a.id,sent:false,queued:true}
        }
        return out
      }),[local,setLocal]=useState({})
      const chain=useRef(Promise.resolve()),patch=useRef(),queued=useRef(new Map())
      const pending=Object.values(asks).some(a=>!a.sent&&!a.gone),waiting=Object.values(asks).some(a=>a.sent)
      const list=useSamples(id,pending||waiting||!!open,patch,root)
      // Hidden notes lose their tick immediately. Read again after deletion or restore settles.
      useThings(e=>{
        if(e.film!==id||e.type==='busy')return
        if(e.type==='back'||e.type==='chips'){
          // Restore (or cold draft hydration) may happen after the disappearance check.
          for(const {r} of chipList(sid))if(r?.kind==='ask'&&r.film===id){
            const k=rememberAsk(r)
            setAsks(all=>all[k]?.sent||all[k]?.id===r.id&&!all[k].gone&&!all[k].queued?all:{...all,[k]:{id:r.id,sent:false}})
          }
        }
        if(e.type==='sent'||e.type==='unsent'||e.type==='queued'){
          for(const a of wallRequests.values())if(a.film===id&&e.sources?.includes('clapperboard-ask:'+a.id)){
            // Old hosts used 'sent' for native queue acceptance. Wait for the message there.
            if(e.type==='sent'&&typeof chipWent!=='function'&&!chipSent('clapperboard-ask:'+a.id))continue
            const state=e.type==='sent'?askSent(a):{id:a.id,queued:e.type==='queued',gone:e.type==='unsent'}
            setAsks(all=>({...all,[a.key]:state}))
            setOffer(x=>x?.id==='ask'+a.id?null:x)
          }
        }
        if(e.type==='chips')return
        if(e.type!=='gone')wallNoteGone('')
      },true)
      const keyOf=(s,look)=>s+'|'+look+'|'+label
      const askKey=(s,look)=>'ask:'+id+':'+label+':'+s+':'+look
      // Like takeFrom, sample ownership follows the stable shot id, never its position in a cut.
      const mine=shotId=>list.filter(x=>x.shot===shotId).sort((a,b)=>String(b.at).localeCompare(String(a.at)))
      const find=(s,look)=>mine(s).find(w=>lookOf(w.kind)===look)||null
      const picksOf=w=>local[w.id]??(w.noteId&&noteHidden(w.noteId)?[]:w.picked??[])
      useEffect(()=>{
        if(!pending)return
        const timer=setInterval(()=>setAsks(all=>{
          let next=null
          for(const [k,a] of Object.entries(all))if(!a.sent&&!a.gone&&!chipIn(sid,'clapperboard-ask:'+a.id)){
            const state=askWent('clapperboard-ask:'+a.id),record=wallRequests.get(id+'|'+k)
            if(state==='queued'&&a.queued)continue
            (next||={...all})[k]=state==='sent'&&record?.id===a.id?askSent(record):{id:a.id,queued:state==='queued',gone:!state}
            // Out of the composer: nothing left to take back.
            setOffer(x=>x?.id==='ask'+a.id?null:x)
          }
          return next||all
        }),700)
        return ()=>clearInterval(timer)
      },[pending,sid])
      // His message showing up after the chip left still makes it sent.
      useEffect(()=>onChipSent(source=>setAsks(all=>{
        let next=null
        for(const [k,a] of Object.entries(all))if(!a.sent&&source==='clapperboard-ask:'+a.id&&askWent(source)==='sent'){
          const record=wallRequests.get(id+'|'+k)
          if(record?.id===a.id)(next||={...all})[k]=askSent(record)
        }
        return next||all
      })),[])
      useEffect(()=>{
        setAsks(all=>{
          let next=null
          for(const k of Object.keys(all)){const [s,look]=k.split('|');if(find(s,look)){
            if(wallRequests.get(id+'|'+k)?.id===all[k].id){wallRequests.delete(id+'|'+k);saveWallReceipts()}
            delete (next||={...all})[k]
          }}
          return next||all
        })
      },[list,asks,id])
      const requestFor=(s,look)=>Object.entries(asks).find(([k,a])=>!a.gone&&k.startsWith(s+'|'+look+'|'))?.[1]||asks[keyOf(s,look)]
      const s=shot,w=s&&open?find(s.id,open):null,asked=s&&open?requestFor(s.id,open):null,chosen=w?picksOf(w):[]
      function ask(look){
        const k=keyOf(s.id,look),old=requestFor(s.id,look),key=askKey(s.id,look)
        if(find(s.id,look)||old&&!old.gone||chipAt(sid,key))return
        const r={kind:'ask',id:'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),film:id,version:label,shot:s.id,
          caption:s.caption||'',what:look,see:[rel('thumb',{film:id,version:label,shot:s.id})]}
        try{putChip(sid,key,r,t(look))}catch(e){return fail(e)}
        rememberAsk(r)
        setAsks(all=>({...all,[k]:{id:r.id,sent:false}}))
        setOffer({id:'ask'+r.id,kind:'ask',source:'clapperboard-ask:'+r.id,act:()=>unask(r.id,k)})
      }
      async function unask(askId,k){
        try{await removeThing(id,'clapperboard-ask:'+askId)}catch(e){return fail(e)}
        setAsks(all=>{const next={...all};if(!next[k]?.sent)delete next[k];return next})
      }
      // A press on a sample: over the picture, or away again.
      function toggle(n){setPeek(peek===n?null:n)}
      // The sample he is looking at over the picture (not settled), and where 用这个样子 was last pressed.
      const [peek,setPeek]=useState(null),[toldAt,setToldAt]=useState(null)
      useEffect(()=>{setPeek(null);setToldAt(null)},[s?.id,open,label])
      // One change at a time, in the order he made them. A new choice replaces the last one (the host swaps its unsent
      // note); its chip takes the old chip's place in the composer, found there by the set (wall:<film>:<set>), so after
      // another film and back too. Nothing chosen any more is `picks: []`: the host drops the unsent note and its chip
      // goes; once it went out with a message (409 already_sent) the choice stays as it was. Anything failing puts the wall
      // and the composer back to what the host has.
      const run=fn=>{chain.current=chain.current.then(fn).catch(e=>fail(e))}
      function apply(wall,caption,picks,expected,done){
        // A rapid second click follows our own receipt, never a newer poll from someone else's page.
        const prev=queued.current.get(wall.id),op={picks}
        queued.current.set(wall.id,op)
        setLocal(m=>({...m,[wall.id]:picks}))
        run(async()=>{
          try{
            if(prev&&prev.receipt===undefined)return
            await swapChip(sid,wallKey(id,wall.id),async()=>{
              const {note}=await post('sample.pick',{film:id,id:wall.id,picks,expected:prev?prev.receipt:expected})
              op.receipt=note?{id:note.id,rev:note.rev||0}:null
              patch.current(wall.id,picks,note)
              return note?wallChip(id,wall,picks,note,caption):null
            },fail)
            if(queued.current.get(wall.id)===op)done?.(op.receipt)
          }catch(e){wallNoteGone('');if(e.code!=='already_sent')throw e}
          finally{
            if(queued.current.get(wall.id)===op){
              queued.current.delete(wall.id)
              setLocal(m=>{const next={...m};delete next[wall.id];return next})
            }
          }
        })
      }
      function choose(n){
        const wall=w,caption=s.caption||'',before=queued.current.get(w.id)?.picks??chosen,after=before.includes(n)?before.filter(x=>x!==n):[...before.slice(-1),n]
        const expected=wall.noteId&&!noteHidden(wall.noteId)?{id:wall.noteId,rev:wall.rev||0}:null
        setOffer(x=>x?.kind==='wall'?null:x)
        apply(wall,caption,after,expected,receipt=>{
          if(after.includes(n))setToldAt({id:Date.now(),wall:wall.id,n})
          setOffer({id:'wall'+performance.now(),kind:'wall',source:receipt&&!before.length?'clapperboard-note:'+receipt.id:'',act:()=>apply(wall,caption,before,receipt)})
        })
      }
      const media=(wall,n)=>url('sample.media',{film:id,id:wall.id,n})
      const visual=(wall,n,className)=>wall.items[n]?.type==='video'?
        h('video',{key:n,className,src:media(wall,n),muted:true,loop:true,autoPlay:true,playsInline:true}):
        h('img',{key:n,className,src:media(wall,n),alt:'',draggable:false})
      const one=w&&peek!=null&&w.items[peek]?peek:null
      // 原位那句话从这件事现在真到哪了现算（19-said.js useThingLive）：发出去了就退，删了再恢复就回来。
      const wallAt=useThingLive(sid,{key:w?wallKey(id,w.id):''}),askAt=useThingLive(sid,{source:asked&&!asked.sent?'clapperboard-ask:'+asked.id:''})
      const used=one!=null&&chosen.includes(one),fresh=used&&toldAt&&toldAt.wall===w.id&&toldAt.n===one
      // What the panel shows for this look: the samples and the button that settles the one he is looking at, or where the
      // set he asked for has got to, or the offer to ask for one.
      function part(){
        if(w){
          const origin=w.version!==label&&w.versionNumber?t('在第 {n} 版时出的').replace('{n}',w.versionNumber):''
          return {act:group(origin&&span('cb-pick-origin',origin),one!=null&&(used?btn(t('不用这个了'),()=>choose(one),'cb-pick-drop',{'data-act':'wall-unuse'}):
              btn(t(chosen.length?'也用这个样子':'用这个样子'),()=>choose(one),'cb-primary cb-pick-use',{'data-act':'wall-use',...(chosen.length?{title:t('最多选两张，导演会取中间')}:{})}))),
            body:pickWall(w.items.map((item,n)=>{
              const on=chosen.includes(n),up=one===n,look=()=>toggle(n)
              return item.type==='audio'?h(SoundTile,{key:n,src:media(w,n),name:item.label,on,up,seed:n,pick:look}):
                h(PickTile,{key:n,on,up,name:item.label,pick:look},visual(w,n))
            }))}
        }
        if(asked?.sent)return {body:div('cb-pick-none',span('cb-pick-spin'),span('cb-pick-ask',t('已发，等导演出小样')))}
        // No set yet: nothing goes anywhere until he asks for it.
        const told=asked&&(askAt==='unsent'||askAt==='queued'||!asked.gone&&askAt==='sent')
        return {body:div('cb-pick-none',told?group(h(SaidLive,{at:askAt}),askAt==='unsent'&&btn(t('撤销'),()=>unask(asked.id,keyOf(s.id,open)),'cb-pick-drop',{'data-act':'wall-unask'})):group(
          span('cb-pick-ask',t('这个镜头还没有{look}小样。让导演出几个给你挑？').replace('{look}',t(open))),
          btn(t('让导演出小样'),()=>ask(open),'cb-primary cb-pick-use',{'data-act':'wall-ask'})))}
      }
      // Over the picture: the sample he is looking at, and that it does not count yet (or that it was noted, once it does);
      // else what he settled (one as it is, two as the first with the second laid over at half).
      const say=one==null?null:used?fresh&&(wallAt==='unsent'||wallAt==='queued')?h(SaidLive,{key:toldAt.id,at:wallAt}):t('已经用了「{name}」').replace('{name}',w.items[one].label):
        w.items[one].type==='audio'?t('正在听「{name}」，还没算数。').replace('{name}',w.items[one].label):t('只是看看，还没算数')
      const over=one!=null?w.items[one].type!=='audio'&&h('div',{className:'cb-pick-cover','aria-hidden':true,key:w.id+':peek'+one},visual(w,one,'')):
        w&&chosen.length>0&&w.items[chosen[0]]?.type!=='audio'&&
        h('div',{className:'cb-pick-cover','aria-hidden':true,key:w.id+':'+chosen.join('+')},chosen.slice(0,2).map((n,i)=>visual(w,n,i?'cb-pick-blend':'')))
      const cover=over||say?group(over,say&&pickNote(say)):null
      // Per look only the newest set on the shot counts: a set the director made again after his choice is new again.
      const latest=shotId=>{
        const seen=new Set()
        return mine(shotId).filter(x=>{const k=lookOf(x.kind);if(!k||seen.has(k))return false;seen.add(k);return true})
      }
      const readyFor=shotId=>{const x=latest(shotId).find(x=>!picksOf(x).length);return x?lookOf(x.kind):null}
      return {part,cover,readyFor,readyAll:shotId=>latest(shotId).filter(x=>!picksOf(x).length).map(x=>lookOf(x.kind)),
        chosenOn:shotId=>latest(shotId).some(x=>picksOf(x).length>0),
        busyOn:shotId=>Object.entries(asks).some(([k,a])=>a.sent&&k.startsWith(shotId+'|')),
        readyOn:shotId=>{const x=latest(shotId).find(x=>!picksOf(x).length&&!(s?.id===shotId&&open===lookOf(x.kind)));return x?lookOf(x.kind):null}}
    }
    // One thing to choose by its picture, a take or a sample alike: the picture with its name under it. White ring: he is
    // looking at it, nothing is set; blue ring and tick: in use. The picture's own look is .cb-choose (65-try-screen.js).
    function PickTile({on,up,name,pick,children}){
      return h('div',{className:'cb-pick-tile'+(on?' on':'')+(up?' up':''),onClick:pick},
        h('button',{type:'button',className:'cb-choose','aria-pressed':!!on,'aria-current':up||undefined,'aria-label':name},children,on&&span('cb-choose-on',icon('check'))),
        span('cb-pick-name',name))
    }
    const pickWall=tiles=>h('div',{className:'cb-pick-wall',style:{'--n':tiles.length}},tiles)
    const pickNote=say=>h('div',{className:'cb-pick-peek',key:'note'},say)
    // A sound sample: a play button and its waveform to hear it, its name to choose it.
    function SoundTile({src,name,on,up,seed,pick}){
      const audio=useRef(),[playing,set]=useState(false)
      function hear(){
        const el=audio.current
        if(!el.paused)return el.pause()
        for(const other of el.closest('.cb-pick-wall').querySelectorAll('audio'))if(other!==el)other.pause()
        el.currentTime=0
        el.play().catch(()=>set(false))
      }
      useEffect(()=>()=>audio.current?.pause(),[])
      const bars=Array.from({length:28},(_,j)=>h('i',{key:j,style:{height:10+Math.abs(Math.sin(j*.38+seed)*Math.cos(j*2+seed))*88+'%',animationDelay:-j*.08+'s'}}))
      return div('cb-pick-tile cb-pick-sound'+(on?' on':'')+(up?' up':'')+(playing?' sounding':''),
        div('cb-pick-hear',btn(icon(playing?'hush':'hear'),hear,'cb-pick-play',{'aria-label':t(playing?'暂停':'播放')}),span('cb-pick-wave',bars)),
        btn(group(on&&icon('check'),span('',name)),pick,'cb-pick-name',{'aria-pressed':!!up}),
        h('audio',{ref:audio,src,preload:'none',onPlay:()=>set(true),onPause:()=>set(false),onEnded:()=>set(false)}))
    }
    STYLES.push(`
 .cb-screen:has(>.cb-pick-box)>.cb-under{anchor-name:--cb-pick-head}
 .cb-screen:has(>.cb-pick-box)>.cb-stage{anchor-name:--cb-pick-stage}
 .cb-view:has(.cb-pick-box) .cb-strip{anchor-name:--cb-pick-foot}
 /* The panel lies over the tools and the strip, from the picked shot's row to the strip's foot: the same place and size
    whatever is in it, never over the picture, and nothing under it moves. Where the picture comes down to the tools (an
    upright film, the film made big) it starts at the picture's foot and takes the transport's row too. */
 .cb-view .cb-pick-box{position:absolute;z-index:4;left:16px;right:16px;top:max(anchor(--cb-pick-head top) - 44px,anchor(--cb-pick-stage bottom) + 8px);bottom:anchor(--cb-pick-foot bottom);
  /* No taller than three pictures across make it (96 is all that is not picture, 68 what is beside them), on the strip's foot. */
  max-height:calc(96px + (100cqw - 68px) / 3 / var(--ar,1.7778));margin-top:auto;
  display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:16px;background:var(--raise);animation:cb-pick-show 160ms var(--curve)}
 .cb-view:is(.cb-tall,.cb-big) .cb-pick-box{bottom:8px}
 .cb-view:has(.cb-pick-box) :is(.cb-under,.cb-strip),.cb-view:is(.cb-tall,.cb-big):has(.cb-pick-box) .cb-transport{visibility:hidden}
 .cb-pick-top{display:flex;align-items:center;gap:8px;flex:none;height:44px}
 .cb-view .cb-pick-tabs{padding:0;background:none;flex:0 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}
 .cb-view .cb-pick-tabs button{flex:none;padding:0 12px;color:var(--sub)}
 .cb-view .cb-pick-tabs button.cb-on{color:var(--blue)}
 .cb-pick-dot{width:8px;height:8px;border-radius:50%;background:var(--lamp)}
 .cb-pick-origin{flex:none;font-size:13px;color:var(--sub);white-space:nowrap}
 .cb-view .cb-pick-use{flex:none;white-space:nowrap}
 .cb-view .cb-pick-drop{flex:none;height:44px;padding:0 12px;border-radius:999px;font-size:14px;color:var(--sub);white-space:nowrap}
 .cb-view .cb-pick-none{flex:1;min-height:0;display:flex;flex-wrap:wrap;align-items:center;align-content:center;justify-content:center;gap:8px 16px}
 .cb-pick-ask{font-size:14px;line-height:20px;color:var(--ink);text-wrap:pretty}
 .cb-pick-wall{flex:1;min-height:0;container-type:size;display:flex;gap:8px;padding:2px;overflow:auto hidden}
 /* As big as fits, the film's shape: all of them side by side, or the full height of the panel; past that they scroll. */
 .cb-pick-tile{flex:none;display:flex;flex-direction:column;gap:4px;cursor:pointer;
  width:max(min(96px,(100cqh - 24px) * var(--ar)),min((100cqw - (var(--n) - 1) * 8px) / var(--n),(100cqh - 24px) * var(--ar)))}
 .cb-view .cb-pick-tile>.cb-choose{flex:none;width:100%;min-height:0;aspect-ratio:var(--ar,16/9)}
 .cb-view .cb-pick-tile.up>.cb-choose{box-shadow:0 0 0 2px var(--ink)}
 .cb-pick-name{display:block;height:20px;font-size:13px;line-height:20px;text-align:center;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .cb-pick-tile:is(.on,.up)>.cb-pick-name{color:var(--ink)}
 .cb-pick-wait-tile{border-radius:8px;background:var(--raise-2);height:calc(100% - 24px)}
 .cb-pick-sound{width:max(120px,min((100cqw - (var(--n) - 1) * 8px) / var(--n),240px));border-radius:8px;background:var(--well);cursor:default}
 .cb-pick-sound.up{box-shadow:0 0 0 2px var(--ink)}
 .cb-pick-sound.on{box-shadow:0 0 0 2px var(--accent)}
 .cb-view .cb-pick-sound .cb-pick-name{display:flex;align-items:center;justify-content:center;gap:4px;height:44px;width:100%;border-radius:0 0 8px 8px;font-size:14px;font-weight:500;color:var(--ink)}
 .cb-view .cb-pick-sound .cb-pick-name svg{width:16px;height:16px;color:var(--blue)}
 .cb-pick-hear{flex:1;min-height:0;display:flex;align-items:center;gap:8px;padding:0 8px}
 .cb-view .cb-pick-play{flex:none;width:44px;padding:0;border-radius:50%;background:var(--raise-2)}
 .cb-view .cb-pick-play svg{width:16px;height:16px}
 .cb-pick-wave{flex:1;min-width:0;height:min(48px,100%);display:flex;align-items:center;gap:2px;overflow:hidden}
 .cb-pick-wave i{flex:1;min-width:1px;border-radius:4px;background:currentColor;opacity:.72;transform-origin:center}
 .sounding .cb-pick-wave i{animation:cb-pick-wave .6s infinite alternate}
 .cb-pick-spin{width:16px;height:16px;border:2px solid var(--dim);border-top-color:var(--ink);border-radius:50%;animation:cb-pick-turn 1s linear infinite}
 .cb-pick-cover{position:absolute;inset:0;pointer-events:none}
 .cb-pick-cover>*{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;animation:cb-pick-show 200ms var(--curve)}
 .cb-pick-cover>.cb-pick-blend{opacity:.5;animation:none}
 .cb-pick-peek{position:absolute;z-index:2;left:12px;top:12px;max-width:calc(100% - 24px);padding:4px 12px;border-radius:8px;background:rgb(0 0 0/.72);color:#fff;
  font-size:13px;line-height:20px;font-weight:600;pointer-events:none}
 .cb-pick-peek .cb-told{min-height:20px;padding:0;color:inherit;font-size:13px}
 @keyframes cb-pick-show{from{opacity:0}}
 @keyframes cb-pick-wave{to{transform:scaleY(.45)}}
 @container (width < 600px){.cb-view .cb-pick-tabs button{padding:0 8px}.cb-view .cb-pick-tabs svg,.cb-pick-origin{display:none}}
`)
