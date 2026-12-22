    // ------------------------------------------------------------------ lamp
    const lampWords={
      '去看模型':'Check models','下一件':'Next',
      '出图现在用不了，这一处还没改成。':'Pictures can’t be made right now, so this one isn’t changed yet.',
      '出视频现在用不了，这一处还没改成。':'Clips can’t be made right now, so this one isn’t changed yet.',
      '配音现在用不了，这一处还没改成。':'Voices can’t be made right now, so this one isn’t changed yet.',
      '配乐现在用不了，这一处还没改成。':'Music can’t be made right now, so this one isn’t changed yet.',
      '导演用的一个模型现在用不了，这一处还没改成。':'A model the director uses isn’t working right now, so this one isn’t changed yet.'
    }
    Object.assign(en,lampWords)
    Object.assign(zh,Object.fromEntries(Object.keys(lampWords).map(k=>[k,k])))
    // Everything the director says on his own (ideas, questions, replies) comes out of one lamp at the right end
    // of the head. Host keeps the inbox, what he has seen, his answers and the quiet switch.
    const pic=src=>/^\/api\//.test(src)?new URL(src.slice(1),document.baseURI).href:src
    // A picture that cannot load falls back to the shot it is about; with nothing to fall back to it stays a dark tile.
    const picture=(src,spare)=>h('img',{src,alt:'',onError:e=>{
      const el=e.currentTarget
      if(spare&&el.src!==spare)el.src=spare;else el.style.visibility='hidden'
    }})
    const seeOf=src=>src&&String(src).replace(/^.*?api\/clapperboard\./,'')
    const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    // 灯的气泡盖住认定卡该弹的位置（25-cards.js）：气泡一上一下，等着的卡立刻知道——它自己订阅这里，不等 10s 轮询。
    const bubbleWatch=new Set()
    function watchBubble(fn){bubbleWatch.add(fn);return ()=>bubbleWatch.delete(fn)}
    // A clip plays muted on a loop; with less motion asked for it holds its first frame. A clip that will not load
    // falls back to the shot like a picture does.
    function Media({src,kind,spare}){
      const [broken,setBroken]=useState(false)
      if(kind!=='video')return picture(src,spare)
      if(broken)return picture(spare,null)
      return h('video',{src,muted:true,loop:true,playsInline:true,autoPlay:!calm(),preload:'auto',
        ref:el=>{if(el)el.muted=true},onError:()=>setBroken(true)})
    }
    // Writing means a caret in a box that already has words: DSH parks the caret in an empty composer on its own.
    function typingNow(){
      const a=document.activeElement
      if(!a||!(a.isContentEditable||a.matches('textarea,input:not([type=range])')))return false
      return !!String(a.isContentEditable?a.textContent:a.value).trim()
    }
    // Sent once: not a draft, or the director has answered it (a follow-up he has not sent yet makes it a draft again).
    function noteWentOut(n){return !!n&&(n.state!=='draft'||!!n.answer||(n.thread||[]).some(e=>e&&e.answer))}
    // The note an inbox item's answer is kept as.
    function answerNote(item,notes){return (notes||[]).findLast(n=>n&&n.decision?.id===item.id&&n.decision?.version===item.version)}
    function expectedAnswer(item,notes){
      const n=answerNote(item,notes)
      return n?.state==='draft'&&!noteWentOut(n)?{id:n.id,rev:n.rev||0}:null
    }
    function answerPreview(film,n,item){
      const {round=1,optionId,answer}=n.decision
      const q=(item?.round||1)===round?item:item?.pastRounds?.find(r=>r.round===round)
      const idea=q?.kind==='idea'
      const option=optionId?q?.options?.find(o=>o.optionId===optionId):idea?q.options[Number(answer)]:q?.options?.find(o=>o.label===answer)
      const shot=option?.shot||q?.at?.shot
      const see=option?.kind==='video'?shot&&rel('thumb',{film,version:option?.version||n.version,shot}):seeOf(option?.src)
      return {r:{kind:'note',film,id:n.id,rev:n.rev,decisionAt:n.decisionAt||n.created,version:n.version,
        ...(idea?{shot}:{q:words(q?.q)}),words:words(n.comment),see:[see].filter(Boolean)},label:words(idea?q.q||n.comment:answer)}
    }
    async function rebuiltAnswer(film,n){
      const item=(await request('inbox',{film})).items.find(x=>x.id===n.decision.id&&x.version===n.version)
      return answerPreview(film,n,item)
    }
    // What an inbox item's mark says: used (✓ 用了), pending (待发), unused (没采纳), assumed (先这样做了) or ''.
    // 试试 on an idea and a pick on an ask both write their answer as a draft note and only put a chip in the composer;
    // until that note went out with his message (or Host says it did: stuck) the mark is 待发, exactly when 撤回 is
    // offered. changed / open / reply are recorded by Host on the press itself (ack, pass), no draft on the way.
    // `chipped` (default true) is whether that draft note's chip is still somewhere he can send it from (30-chat.js thingState
    // is not 'out'): without it the answer is not 还没发 any more — Lamp shows the item as never answered.
    function markState(item,notes,stuck,chipped=true){
      if(!item)return ''
      const s=item.state
      if(s!=='used')return s==='unused'||s==='assumed'?s:''
      if((item.kind==='idea'||item.kind==='ask')&&!stuck&&!noteWentOut(answerNote(item,notes)))return chipped?'pending':''
      return 'used'
    }
    function clearAnswer(film,version,id,noteId,decisionAt,rev){
      return post('decide.clear',{film,version,id,noteId,decisionAt,rev})
    }
    // 别处要把这部片的灯打开（「现在」那一行「导演有 N 件事等你回」的「看看」）：已经开着就不动。
    const lampDoors=new Map()
    function openLamp(filmId){lampDoors.get(filmId)?.()}
    function Lamp({data,sid,still,playing,cover,aside,refresh,again,fail,report,label,switchTo,atWork}){
      const {film,versions,notes}=data,id=film.id
      const [box,setBox]=useState(),[bubble,setBubble]=useState(null),[going,setGoing]=useState(false)
      const [held,setHeld]=useState(()=>new Set()),[stuck,setStuck]=useState(()=>new Set()),[changing,setChanging]=useState(null)
      const [typing,setTyping]=useState(typingNow),[working,setWorking]=useState(false)
      // The composer's chips are not React state here: subscribe so the mark and the 撤回 finish see a chip deleted by
      // hand (or a send taking it) without waiting for a poll. Viewer subscribes too; the extra listener is harmless.
      useChipRev(sid)
      const ticket=useRef(0),offered=useRef(new Set()),answered=useRef(false)
      const [open,setOpen]=useState(false),[unfold,setUnfold]=useState(null),me=useRef()
      const door=useRef()
      door.current=()=>{if(!open)lamp()}
      useEffect(()=>{const f=()=>door.current();lampDoors.set(id,f);return ()=>{if(lampDoors.get(id)===f)lampDoors.delete(id)}},[id])
      // The sentence said in place after a press: {id,key,where:'bubble'|'row',text,undo}. `pinned` keeps a row he has just
      // answered in the pile it was in while the list stays open (nothing moves under his eyes); 以前的 starts folded.
      const [told,setTold]=useState(null),pinned=useRef(new Map()),[pastOpen,setPastOpen]=useState(false)
      const asking=useAsking(),otherTip=useOtherTip([]),panel=sayPanel(asking)
      useSayUp('inbox',open)
      const boxNow=useRef()
      // force: 刚做过操作（标记看过、已答/忽略之后的刷新）传 true——无论回包是否和上次相同都收下；轮询/挂载不传，
      // 逐字段一样就保住旧 box（不 setState）。
      async function load(force){
        const token=++ticket.current
        try{
          const next=await request('inbox',{film:id})
          if(token!==ticket.current||(!force&&pollSame(boxNow.current,next)))return
          boxNow.current=next;setBox(next)
        }catch{}
      }
      boxNow.current=box
      useEffect(()=>{load()},[id])
      useFilmPoll(load)
      useEffect(()=>{
        // DSH's composer edits the page itself and sends no input event (only beforeinput and keys), so look again
        // after anything that can change what he is writing, once the change has landed.
        const later=()=>setTimeout(()=>setTyping(typingNow()))
        const on=['focusin','focusout','input','beforeinput','keyup','compositionend','paste','cut','drop']
        on.forEach(e=>document.addEventListener(e,later,true))
        return ()=>on.forEach(e=>document.removeEventListener(e,later,true))
      },[])
      // 这一页刚删了 / 恢复了一件事（30-chat.js forgetThings）：马上问后台；后台回话之前，回答正在「已删掉 · 恢复」里的
      // 那一条先照没答过的样子显示，不等轮询。
      useThings(e=>{if(e.film===id&&e.type!=='busy')load(true)})
      const goneAnswer=i=>i.state==='used'&&(i.kind==='idea'||i.kind==='ask')&&noteHidden(answerNote(i,knownNotes.get(id))?.id)
      // 答过、还是草稿、可它的条哪个输入口里都没有（升级前留下的、别处清掉的）：这样的回答发不出去，也没有别的地方能把它
      // 加回来。照没答过显示——「试试」是同一份草稿带着条回来（后台原地再认一次），「不用」就是不用。不标「还没发」。
      const strandedAnswer=i=>{
        if(i.state!=='used'||(i.kind!=='idea'&&i.kind!=='ask')||stuck.has(keyOf(i)))return false
        const n=answerNote(i,notes)
        return !!n&&!noteWentOut(n)&&thingState(sid,n,data.composing)==='out'
      }
      const items=(box?.items||[]).filter(i=>i.state!=='withdrawn').map(i=>goneAnswer(i)||strandedAnswer(i)?{...i,state:'new'}:i)
      // One rule for the lamp's number, the cover's number and the yellow dots: what still waits on his answer
      // (19-said.js awaitsReply; Host counts the same way). Seeing an item does not change it; answering does.
      // `unread` (not seen yet, or first seen on this visit) only decides what pops by itself and what lies under 告诉你一声的.
      const unread=i=>!i.seen||held.has(keyOf(i))
      const waiting=items.filter(awaitsReply)
      const queue=[...waiting.filter(i=>i.mustNod),...waiting.filter(i=>!i.mustNod)]
      const lit=queue.length>0,nod=queue.some(i=>i.mustNod)
      // Something he was only told and has not looked at: a quiet dot on the lamp, no number.
      const news=!lit&&items.some(i=>!awaitsReply(i)&&(i.state==='new'||i.state==='assumed')&&!i.seen)
      // The cover of this film on the rail reads this very number (cbWaiting), so the two are equal at any time.
      useEffect(()=>{if(box)setWaiting(id,queue.length,nod)},[id,!!box,queue.length,nod])
      useEffect(()=>()=>setWaiting(id,null),[id])
      let at=bubble?queue.findIndex(i=>keyOf(i)===bubble.id):-1
      if(bubble&&at<0&&queue.length)at=Math.min(bubble.at,queue.length-1)
      const shown=at>=0?queue[at]:null
      useEffect(()=>{if(bubble&&!shown)setBubble(null)},[bubble,shown])
      // Tell the cards whether the bubble is up: it may open only once the bubble has gone (25-cards.js watchBubble).
      const bubbleUp=!!shown
      useEffect(()=>{bubbleWatch.forEach(fn=>fn(bubbleUp));setAsking('bubble',bubbleUp)},[bubbleUp])
      useEffect(()=>()=>setAsking('bubble',false),[])
      // The bar never lies over the picture and never moves it: 19-said.js bubblePlace says where there is room.
      const popUp=!!shown||told?.where==='bubble',[place,setPlace]=useState(null)
      useLayoutEffect(()=>{
        const view=me.current?.closest('.cb-view')
        if(!popUp||!view)return
        const parts=[view,...['.cb-head','.cb-stage','.cb-turn-row'].map(s=>view.querySelector(s))]
        const fit=()=>{
          const next=bubblePlace(...parts.map(el=>el?.getBoundingClientRect()))
          setPlace(was=>was&&Object.keys(next).every(k=>was[k]===next[k])?was:next)
        }
        fit()
        const watch=new ResizeObserver(fit)
        parts.forEach(el=>el&&watch.observe(el))
        return ()=>watch.disconnect()
      },[popUp])
      // The same rule on the filmstrip: a yellow dot on every shot something fresh is about; the bubble's shot is outlined.
      const spots=waiting.filter(i=>i.at?.shot).map(i=>i.version+'/'+i.at.shot).join(' ')
      const pin=shown?.at?.shot&&!going?shown.version+'/'+shown.at.shot:''
      useEffect(()=>{report?.(spots,pin)},[spots,pin])
      useEffect(()=>{
        if(!shown||shown.seen||held.has(keyOf(shown)))return
        setHeld(s=>new Set(s).add(keyOf(shown)))
        post('inbox.seen',seenBody(id,shown)).then(()=>load(true),()=>{})
      },[shown&&keyOf(shown)])
      // What it would put up by itself, and whether it is its turn: 19-said.js askFirst settles it with the 设定 panel.
      const fresh=!box||box.quiet?[]:queue.filter(i=>!i.seen&&!offered.current.has(keyOf(i)))
      const wants=!box?'wait':atWork||!fresh.length?false:fresh[0].mustNod?'nod':true
      useEffect(()=>setAskNext(id,'bubble',wants),[id,wants])
      useEffect(()=>()=>setAskNext(id,'bubble',undefined),[id])
      const myTurn=askTurn(id)==='bubble'
      // It grows by itself only while he is stopped: not playing, circling, typing or in another popover.
      useEffect(()=>{
        // One question at a time: while the 设定 panel is up the bubble waits in the lamp (its number already counts it).
        // …and whether it may at all is one rule for the whole board (21-say.js): not over a sentence just said, not
        // while something he opened is up, not while the director is at work (it comes when he is done).
        if(!myTurn||askTurn(id)!=='bubble'||bubble||open||!still||typing||cover||otherTip||!sayNow({told:!!told||!!asking.told,panel,working:atWork}).pop)return
        if(!fresh.length)return
        queue.forEach(i=>offered.current.add(keyOf(i)))
        answered.current=false
        setBubble({id:keyOf(fresh[0]),at:queue.indexOf(fresh[0])})
      },[box,still,typing,cover,bubble,open,panel,told,asking.told,otherTip,atWork,myTurn])
      // (No first-time note at the lamp: the 现在 line says 导演有 N 件事等你回 · 看看 all the time, in the same words.)
      // Something he opened himself (设定, 故事, …) while the bubble is up: the bubble goes back into the lamp, still lit.
      useEffect(()=>{if(panel&&panel!=='inbox'&&bubble)close()},[panel])
      useEffect(()=>{if(cover&&bubble)close()},[cover])
      // He picked a shot: its row and wall sit where the bubble would cover them. Back into the lamp, still lit.
      useEffect(()=>{if(aside&&bubble)close()},[aside])
      // He pressed play to watch: the bubble goes back into the lamp, which stays lit. Not counted as ignoring it.
      useEffect(()=>{if(playing&&bubble)close()},[playing])
      useEffect(()=>{if((playing||cover||aside)&&told?.where==='bubble')setTold(null)},[playing,cover,aside])
      function close(){if(calm())setBubble(null);else setGoing(true)}
      function hide(){ // back into the lamp, which stays lit
        if(!answered.current)post('inbox.ignored',{film:id}).then(r=>setBox(b=>b&&{...b,quiet:!!r.quiet}),()=>{})
        close()
      }
      function turn(){const k=(at+1)%queue.length;setBubble({id:keyOf(queue[k]),at:k})}
      // `say` = what to say in place once the press has landed: {item, where, text, undo}. fn returning false says nothing.
      async function act(fn,say){
        if(working)return
        setWorking(true);answered.current=true
        try{
          if(say?.where==='row'&&!pinned.current.has(keyOf(say.item)))pinned.current.set(keyOf(say.item),pileOf(say.item))
          const r=await fn();setChanging(null)
          setTold(say&&say.text&&r!==false?{id:Date.now(),key:keyOf(say.item),where:say.where,text:say.text,undo:say.undo}:null)
          await refresh();await load(true);refreshList()
        }catch(e){setTold(null);fail(e);await refresh();await load(true)}finally{setWorking(false)}
      }
      const ask=item=>item
      const mine=item=>notes.findLast(n=>n.decision?.id===item.id&&n.decision?.version===item.version&&(n.decision.round||1)===(item.round||1))?.decision?.answer
      const decide=(item,option)=>post('decide',{film:id,version:item.version,id:item.id,round:item.round||1,optionId:option.optionId,expected:expectedAnswer(item,notes)})
      async function chip(r,label){
        try{
          if(!sid)throw chipStuck()
          insertChip(sid,r,label)
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+r.id))throw chipStuck()
        }finally{setTimeout(()=>setTyping(typingNow()))}
      }
      // What a chip shows is resolved from the recorded edition in answerPreview.
      // 要 and a pick only put the answer into the composer: the sentence says so (SAY_QUEUED, the one sentence for
      // everything that has not reached the director yet).
      const tryIt=(item,where)=>act(async()=>{
        if(!sid)throw chipStuck()
        const {note}=await decide(item,item.options[1])
        if(!note)return false
        return putBack(item,note)
      },{item,where,text:SAY_QUEUED})
      const pick=(item,option,where)=>act(async()=>{
        if(!sid)throw chipStuck()
        const answer=option.label,{note}=await decide(item,option)
        if(!note)return false
        const preview=answerPreview(id,note,item)
        return chip(preview.r,words(answer))
      },{item,where,text:SAY_QUEUED})
      // 行 is recorded by Host on the press; 撤销 beside the sentence (and on the row afterwards) takes it back.
      const passBody=(item,on)=>item.noteId?['note.update',{film:id,note:item.noteId,pass:on,rev:item.rev||0,replyAt:item.replyAt}]:
        ['ack',{film:id,version:item.version,kind:item.kind,index:+item.id.split(':').pop(),state:on?'ok':null}]
      const pass=(item,where)=>act(()=>post(...passBody(item,true)),
        item.kind==='open'?null:{item,where,text:saidKind(item)==='no'?'好，知道了':'好，这条过了',undo:()=>unpass(item,where)})
      const unpass=(item,where)=>act(async()=>{
        await post(...passBody(item,false))
        if(where==='bubble'){offered.current.add(keyOf(item));setBubble({id:keyOf(item),at:0})}
      })
      // 撤回 takes the answer's chip out of the composer first, as the board's does; a chip it cannot take out keeps the answer.
      // Already sent, nothing is undone: it stays used and its chip goes back where it was (so does it when the host fails).
      // An answer that already went out to the director cannot be taken back: no 撤回 on it, and the composer is left alone
      // (what sits there under the same note is his follow-up, not this answer).
      const answerOf=item=>answerNote(item,notes)
      // The draft answer (unsent) and the chip it rides on: `chipped` says this tab's composer holds it (or may not judge
      // it); `sentBy` is the chip a send just took along, before Host has reconciled the note as sent: already his
      // answer, never a dropped chip.
      const draftAnswer=item=>{const n=answerOf(item);return n&&!noteWentOut(n)?n:null}
      const sentBy=item=>{const n=draftAnswer(item);return !!n&&chipSentOff('clapperboard-note:'+n.id)}
      const stuckNow=item=>stuck.has(keyOf(item))||sentBy(item)
      // `chipped`: this tab's composer holds the chip, or may not judge it at all — no draft answer (old rule), or the
      // chip was never in this tab (another tab may hold it: its 试试 is not ours to take back). Only a chip this tab has
      // held and no longer has is a dropped chip.
      // 「还没发」只在条真的在输入口里时才说（这一页的，或别的页的：thingState）。草稿还在、条哪儿都不在（升级前留下的、
      // 别处清掉的）：照没答过显示，再按一次「试试」就是同一份草稿带着条回来；这里不替他删任何东西。
      const chipped=item=>{const n=draftAnswer(item);return !n||thingState(sid,n,data.composing)!=='out'}
      const wentOut=item=>noteWentOut(answerOf(item))||sentBy(item)
      const takeBack=item=>act(async()=>{
        const n=answerOf(item)
        if(wentOut(item)){setStuck(s=>new Set(s).add(keyOf(item)));return}
        const source=n&&'clapperboard-note:'+n.id,had=!!source&&!!sid&&chipIn(sid,source)
        // 条在输入口里：和手删、垃圾桶同一条路（出「已删掉 · 恢复」）。不在（别的页拿着、升级前留下的）照旧在这里退。
        const whole=had&&typeof undoThing==='function'?undoThing(sid,id,{source}):null
        if(whole)return whole
        if(source&&sid&&!dropChip(sid,source))throw Error('composer')
        let r
        try{r=await clearAnswer(id,item.version,item.id,n?.id??null,n?.decisionAt||n?.created||item.answeredAt,n?.rev)}
        catch(e){if(had)putBack(item,n);throw e}
        if(r.sent){setStuck(s=>new Set(s).add(keyOf(item)));if(!r.cleared&&had)putBack(item,n)}
      })
      // The chip an answer put in the composer, built again the way 试试 and a pick built it.
      function putBack(item,n){
        const {r,label}=answerPreview(id,n,item)
        return chip(r,label)
      }
      // 条被手删：不在这里收尾了。30-chat.js 认出手删 → forgetThings → 后台一笔退掉草稿和题上的回答 → 上面的 useThings
      // 重读。以前这里自己猜「条不见了」再去撤（刷新后条没回来也算），现在没发的条刷新后会回来，不能再猜。
      // A chip a send took along: the message is on its way (sentBy already reads 用了); pull once so Host reconciles
      // the note as sent too.
      const sentKey=items.filter(sentBy).map(keyOf).join(',')
      useEffect(()=>{if(sentKey)refresh()},[sentKey])
      // 不用 on something already sent changes nothing: it stays used, without a 撤回 that cannot work.
      const skip=(item,where)=>act(async()=>{const r=await decide(item,item.options[0]);if(r?.sent){setStuck(s=>new Set(s).add(keyOf(item)));return false}},
        {item,where,text:'好，不改这里'})
      function redo(item){if(!sid)return fail(chipStuck());answered.current=true;setTold(null);close();setOpen(false);again(item)}
      // Which cut an item is about, in his words; '' for the newest.
      const cutWord=item=>{const i=versions.findIndex(v=>v.label===item.version),n=versions.length;return i===n-1||i<0?'':i===n-2?'上一版':'更早的一版'}
      // His words beside the tag: 导演没改成 + 「没改：…」 read twice, so the label at the front of the sentence is not shown.
      const sayOf=item=>item.trouble?modelsWord(item.say):words(item.kind==='reply'||item.kind==='changed'?saidBody(item.say):item.say)
      const kindTag=item=>h('span',{className:'cb-kind','data-kind':saidKind(item)},t(SAID_TAG[saidKind(item)]))
      const markOf=item=>markState(item,notes,stuckNow(item),chipped(item))
      // The three words about an answer of his — 还没发 / 已发 / 改好了 — all come from where its note is (30-chat.js thingState):
      // 'unsent' is 还没发 (chipped above), 'fixed' is 改好了 and names the cut it was fixed in, anything else that went out is 已发.
      const fixedOf=item=>{const n=(item.kind==='idea'||item.kind==='ask')&&answerNote(item,notes);return n&&thingState(sid,n,data.composing)==='fixed'?fixedIn(item,notes):null}
      const pileOf=item=>pinned.current.get(keyOf(item))||saidPile(item,markOf(item),unread(item),!!cutWord(item))
      function seeCut(version){setOpen(false);setTold(null);close();switchTo?.(version)}
      const named=(item,i)=>item.kind==='idea'?t(i?'导演想这样':'现在'):item.kind==='reply'&&item.images.length>1?(i?t('现在'):item.comment):''
      const spare=(item,shot,version)=>(shot=shot||item.at?.shot)?thumb(id,version||item.version,shot):null
      const ACT={'要':'yes','不要':'no','行':'ok','不行，我来圈':'redo','再说一句':'redo','知道了':'noted','可以改':'change','撤销':'undo','改成要':'yes','看改好的这一版':'see-cut','去看模型':'models','选一个':'pick','下一件':'next'}
      const go=(label,fn,cls='',mark)=>btn(mark?group(icon(mark),t(label)):t(label),fn,cls,{key:label,disabled:working,'data-act':ACT[label]})
      // The moves, by kind: 导演改好了 → 行 / 不行，我来圈; 导演没改成 → 知道了 / 再说一句 (nothing was done to say 行 to;
      // 再说一句 is the same circle follow-up as in the 意见 list); 导演想这样改 → 要 / 不要; 导演问你 → the options themselves;
      // a service that turned the director away → 去看模型 / 知道了.
      function movesOf(item,where){
        const k=item.kind,ok=()=>pass(item,where)
        if(item.trouble)return [go('去看模型',()=>{setOpen(false);firstRun.open('models')},'cb-primary'),go('知道了',ok)]
        if(k==='idea')return [go('要',()=>tryIt(item,where),'cb-primary'),go('不要',()=>skip(item,where))]
        if(saidKind(item)==='no')return [go('知道了',ok,'cb-primary'),go('再说一句',()=>redo(item))]
        if(k==='reply'||k==='changed')return [go('行',ok,'cb-primary'),go('不行，我来圈',()=>redo(item))]
        return k==='open'?[go('知道了',ok,'cb-primary')]:[]
      }
      // What an opened row of the list shows under its sentence: the pictures and the moves.
      function said(item){
        const q=item.kind==='ask'&&ask(item),options=q?.options||[],where='row'
        const now=q&&(mine(item)??(item.state==='assumed'?leaning(q):null))
        const open=item.state==='new'||changing===keyOf(item)
        const pics=q?div('cb-picks',options.map((o,i)=>{
          const label=o.label
          return btn(group(o.src&&h(Media,{src:pic(o.src),kind:o.kind,spare:spare(item,o.shot,o.version)}),
              span('cb-pickname',leans(q,label,i)&&span('cb-star',icon('star')),cut(words(label)))),
            ()=>pick(item,o,where),'cb-pick'+(label!=null&&label===now?' cb-picked':''),
            {key:o.optionId,disabled:working||!o.optionId||!open,'aria-pressed':label!=null&&label===now,'aria-label':words(label)||t('选用')})
        })):div('cb-pics',item.images.map((src,i)=>h('figure',{key:src||i},h(Media,{src:pic(src),kind:item.kinds?.[i],spare:item.kind==='idea'&&i>0?null:spare(item)}),
          named(item,i)&&h('figcaption',{title:named(item,i)},named(item,i)))))
        const k=item.kind,s=item.state,fixed=fixedOf(item)
        // 导演先替你选了 → 可以改. Afterwards: 撤销 takes back an answer not sent yet, or a 行.
        const moves=s==='new'?movesOf(item,where):
          s==='assumed'&&q?[changing!==keyOf(item)&&go('可以改',()=>setChanging(keyOf(item)),'','swap')]:
          s==='used'&&(k==='idea'||k==='ask')&&!stuckNow(item)&&!wentOut(item)?[go('撤销',()=>takeBack(item),'','undo')]:
          s==='used'&&(k==='reply'||k==='changed')?[go('撤销',()=>unpass(item,where),'','undo')]:
          s==='unused'&&k==='idea'?[go('改成要',()=>tryIt(item,where),'cb-primary')]:[]
        if(fixed&&versions.some(v=>v.label===fixed))moves.push(go('看改好的这一版',()=>seeCut(fixed),'cb-primary'))
        const ask1=(s==='new'||changing===keyOf(item))&&q&&h('span',{className:'cb-pickone'},t('选一个'))
        const old=cutWord(item)&&h('p',{className:'cb-oldcut'},t(cutWord(item)==='上一版'?'画面已换到上一版':'画面已换到更早的一版'),
          btn(t('回最新这一版'),()=>switchTo?.(latest),'cb-told-undo'))
        const line=told&&told.where==='row'&&told.key===keyOf(item)&&h(Told,{key:told.id,text:told.text,stay:true})
        // The same change said another way in the delivery (Host: item.also) is part of this one, not a second thing to answer.
        const also=(item.also||[]).map((s,i)=>h('span',{key:i,className:'cb-also'},words(saidBody(s))))
        return group(old,pics,also.length>0&&h('p',{className:'cb-alsos'},also),
          div('cb-moves',ask1,...moves.filter(Boolean),span('cb-grow')),line)
      }
      // The bubble: one bar, one sentence, two moves in two places of a fixed width, so nothing moves from one thing to the
      // next. The sentence (with what the delivery said differently about the same change) opens the list at its row, where
      // the pictures and every word are. After a press the bar says what it did, 撤销 and 下一件 where the moves were: a
      // second press on the same spot can only go on, never answer the next thing unread.
      function reveal(item){
        lamp();setUnfold(keyOf(item))
        if(label&&item.version!==label&&versions.some(v=>v.label===item.version))switchTo?.(item.version)
      }
      function bar(){
        const done=told?.where==='bubble'?told:null,next=()=>setTold(null)
        const more=!done&&(shown.also||[]).filter(s=>!sameWords(s,shown.say)).map(s=>words(saidBody(s)))
        const face1=!done&&!!shown.images.length&&place?.at==='top'&&picture(face(shown),spare(shown))
        const acts=done?[done.undo&&go('撤销',done.undo),queue.length>0&&go('下一件',next,'cb-primary')]:
          shown.kind==='ask'?[go('选一个',()=>reveal(shown),'cb-primary')]:movesOf(shown,'bubble')
        return h('div',{key:'bubble',className:'cb-ask'+(going?' out':''),'data-at':place?.at,'data-kind':done?'told':shown.kind,role:'group','aria-label':t('导演对你说的话'),
          style:place?{left:place.left,right:place.right,top:place.top,height:place.height}:{visibility:'hidden'},onAnimationEnd:e=>{
            if(going&&e.target===e.currentTarget){setGoing(false);setBubble(null)}
          }},
          done?h(Told,{key:done.id,text:done.text,ms:done.undo?7000:4000,gone:()=>setTold(x=>x&&x.id===done.id?null:x)}):
            btn(group(face1,h('span',{className:'cb-ask-words'},kindTag(shown),[sayOf(shown),...more].join(' '))),()=>reveal(shown),'cb-ask-say',{'aria-label':sayOf(shown)}),
          !done&&queue.length>1&&btn(group(`${at+1}/${queue.length}`,icon('next')),turn,'cb-ask-next',{...tip('下一条','left')}),
          div('cb-moves',...acts),
          tool('close','收起',done?()=>{setTold(null);close()}:hide,{...tip('先收起，回头在「导演」里看','left'),'data-act':'put-away'}))
      }
      // The inbox: everything he was told, by cut, newest first. A row opens in place into the bubble's content.
      useEffect(()=>{
        if(!open)return
        const away=e=>{if(!me.current?.contains(e.target))setOpen(false)}
        const esc=e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false)}}
        document.addEventListener('pointerdown',away,true);document.addEventListener('keydown',esc,true)
        return ()=>{document.removeEventListener('pointerdown',away,true);document.removeEventListener('keydown',esc,true)}
      },[open])
      useEffect(()=>{if(cover)setOpen(false)},[cover])
      useEffect(()=>{
        if(!unfold)return
        const el=[...me.current?.querySelectorAll('.cb-mail.open')||[]][0]
        el?.scrollIntoView({block:'nearest',behavior:calm()?'auto':'smooth'})
      },[unfold])
      useEffect(()=>{if(open&&bubble)close()},[open])
      function lamp(){setUnfold(null);setChanging(null);setTold(null);pinned.current.clear();setPastOpen(false);setOpen(!open);if(!open)answered.current=true}
      function fold(item){
        const k=keyOf(item)
        setChanging(null);setUnfold(unfold===k?null:k)
        if(told?.where==='row'&&told.key!==k)setTold(null)
        // A row about another cut than the one on screen: the picture goes to that cut, and the row says so.
        if(unfold!==k&&label&&item.version!==label&&versions.some(v=>v.label===item.version))switchTo?.(item.version)
        if(item.seen||unfold===k)return
        setHeld(s=>new Set(s).add(k))
        post('inbox.seen',seenBody(id,item)).then(()=>load(true),()=>{})
      }
      const latest=versions.at(-1)?.label
      function face(item){
        const q=item.kind==='ask'&&ask(item),now=q&&(mine(item)??(item.state==='assumed'?leaning(q):null))
        const k=q?Math.max(0,(q.options||[]).findIndex(o=>(o.label??o)===now)):item.kind==='idea'||item.kind==='reply'?item.images.length-1:0
        const o=q&&q.options?.[k]
        if(q)return o?.kind==='video'?spare(item,o.shot,o.version):pic(o?.src)
        // The row's small picture is always a still: a clip shows the shot it is about.
        if(item.kinds?.[k]==='video')return spare(item,o?.shot,o?.version)||pic(item.images.find((_,i)=>item.kinds[i]!=='video'))
        return pic(item.images[k]||item.images[0])
      }
      // The status word (19-said.js markWord): 还没发 / 已发 / 改好了 / 没要 / 过了; a yellow dot = waits on his answer.
      const mark=item=>{const s=markOf(item),w=markWord(item,s,fixedOf(item))
        // 宿主收下了、还排在导演手头这件事后面的回答：不说「已发」（30-chat.js chipWent）。
        const an=w==='已发'&&draftAnswer(item),say=an&&chipWent('clapperboard-note:'+an.id)==='queued'?'排着':w
        return group(say&&s!=='assumed'&&span('cb-mark'+(s==='pending'?' cb-mark-wait':say==='改好了'?' cb-mark-done':''),t(say)),
          awaitsReply(item)&&h('i',{className:'cb-new','aria-label':t('等你回')}))}
      // A row opened in the list is brought whole into view: its buttons are never left under the fold of a short window.
      useEffect(()=>{
        if(!open||!unfold)return
        const el=me.current?.querySelector('.cb-inbox .cb-mail.open'),see=()=>el?.scrollIntoView({block:'nearest'})
        see()
        // Its pictures arrive a moment later and push the buttons down.
        const imgs=[...(el?.querySelectorAll('img')||[])].filter(i=>!i.complete)
        imgs.forEach(i=>i.addEventListener('load',see,{once:true}))
        return ()=>imgs.forEach(i=>i.removeEventListener('load',see))
      },[open,unfold])
      function row(item){
        const on=unfold===keyOf(item),far=cutWord(item)
        return h('div',{key:keyOf(item),className:'cb-mail'+(on?' open':''),'data-kind':item.kind},
          btn(group(!on&&!!item.images.length&&picture(face(item),spare(item)),
              span('cb-rowmain',span('cb-rowtop',kindTag(item),far&&!on&&span('cb-oldtag',t(far))),span('cb-rowwords',sayOf(item))),mark(item)),
            ()=>fold(item),'cb-row',{'aria-expanded':on}),on&&said(item))
      }
      const quiet=!!box?.quiet
      // The list: what waits on his answer first, then what he answered but has not sent, then what he was only told;
      // everything else is the past, folded, by cut (which cut and when).
      const piles={wait:[],unsent:[],tell:[],past:[]}
      if(open)for(const i of items)piles[pileOf(i)].push(i)
      const pile=(name,title,n)=>piles[name].length>0&&h(Fragment,{key:name},h('h4',null,t(title)+(n?' · '+n:'')),piles[name].map(row))
      const pastCuts=[...new Set(piles.past.map(i=>i.version))]
      const past=piles.past.length>0&&h(Fragment,{key:'past'},
        btn(group(span('cb-grow',t('以前的')+' · '+piles.past.length),icon(pastOpen?'down':'next')),()=>setPastOpen(!pastOpen),'cb-past',{'aria-expanded':pastOpen}),
        pastOpen&&pastCuts.map(c=>h(Fragment,{key:c},h('h5',null,versionTitle(c,versions,stamp,t)),piles.past.filter(i=>i.version===c).map(row))))
      const inbox=open&&div('cb-pop cb-inbox',
        div('cb-inbox-head',h('b',null,t('导演对你说的话'))),
        div('cb-scroll',!items.length&&h('p',{className:'cb-inbox-empty'},t('导演还没说话。他有话时，这盏灯会亮。')),
          pile('wait','等你回的',queue.length),pile('unsent','还没发给导演的'),pile('tell','告诉你一声的'),past),
        btn(group(span('cb-grow',t('导演有话时自动弹出来')),span('cb-switch')),()=>act(()=>post('film.update',{film:id,lampQuiet:!quiet})),'cb-quiet',
          {role:'switch','aria-checked':!quiet,disabled:working}))
      const lampName=lit?t('导演：{n} 件事等你回').replace('{n}',queue.length):t('导演对你说的话')
      return h('div',{ref:me,className:'cb-lampbox'},btn(group(h(LampIcon,{lit}),span('cb-lamp-word',t('导演')),lit&&span('cb-lampcount'+(nod?' nod':''),queue.length),
            news&&h('i',{className:'cb-lamp-news'})),
          lamp,'cb-lamp'+(open?' cb-on':''),{'aria-label':lampName,'aria-expanded':open,'data-tip':lampName,'data-tip-at':'left'}),
        popUp&&bar(),inbox)
    }
    STYLES.push(`
 /* The lamp carries its word; the number sits on the bulb. A quiet dot = something he was only told. */
 .cb-view .cb-lamp{width:auto;min-width:50px;padding:0 14px 0 9px;gap:2px;border-radius:999px;font-size:14px;font-weight:600}
 .cb-lamp-word{white-space:nowrap;margin-left:8px}
 .cb-lamp:not(:has(.cb-lampcount)) .cb-lamp-word{margin-left:0;color:var(--sub)}
 .cb-lamp-news{position:absolute;left:33px;top:10px;width:8px;height:8px;border-radius:50%;background:var(--sub);box-shadow:0 0 0 2px var(--stage)}
 /* The bubble: one bar (19-said.js bubblePlace says where), its height and the two moves' places the same for everything. */
 .cb-ask{position:absolute;z-index:5;display:flex;align-items:center;gap:4px;padding:0 0 0 4px;border-radius:999px;background:var(--raise);color:var(--ink);
   box-shadow:0 0 0 1px var(--hair);container:cb-ask / inline-size;animation:cb-ask-in 200ms var(--curve)}
 .cb-ask.out{animation:cb-ask-out 140ms ease-out forwards;pointer-events:none}
 @keyframes cb-ask-in{from{opacity:0}}
 @keyframes cb-ask-out{to{opacity:0}}
 .cb-view .cb-ask>.cb-ask-say{flex:1 1 0;min-width:0;height:100%;min-height:0;justify-content:flex-start;gap:8px;padding:0 4px 0 8px;border-radius:999px;font-weight:500;text-align:left}
 .cb-ask-say img{flex:none;width:64px;height:36px;object-fit:cover;border-radius:8px;background:var(--well)}
 .cb-ask-words{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:13px;line-height:20px;overflow-wrap:anywhere}
 .cb-ask-words .cb-kind{height:20px;margin-right:8px;line-height:20px}
 .cb-ask>.cb-told{flex:1 1 0;padding-left:12px}
 .cb-view .cb-ask>.cb-ask-next{flex:none;gap:0;padding:0 4px;font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums}
 .cb-ask-next svg{width:14px;height:14px}
 .cb-view .cb-ask>.cb-moves{flex:none;display:grid;grid-template-columns:104px 80px;gap:4px;min-height:0}
 .cb-view .cb-ask>.cb-moves>button{grid-area:1/1;min-width:0!important;padding:0!important;line-height:16px;white-space:normal;word-break:keep-all;text-wrap:balance}
 .cb-view .cb-ask>.cb-moves>.cb-primary{grid-area:1/2}
 .cb-view .cb-ask>.cb-tool{border-radius:50%;color:var(--dim)}
 /* In the 现在 row it stands in for that line, which comes back when the bar goes; 导演回话了 always waits for it (one voice at a time). Words that did not go out come first. */
 .cb-view:has(.cb-ask[data-at=row]) .cb-turn-pill:not([data-kind=failed]),.cb-view:has(.cb-ask) .cb-turn-pill[data-kind=refused]{visibility:hidden}
 .cb-view:has(.cb-turn-pill[data-kind=failed]) .cb-ask[data-at=row]{display:none}
 @container cb-ask (width < 480px){.cb-ask-words .cb-kind:not([data-kind=no]){display:none}}
 @container cb-ask (width < 420px){.cb-view .cb-ask>.cb-ask-next{display:none}.cb-view .cb-ask>.cb-moves{grid-template-columns:72px 64px}.cb-view .cb-ask>.cb-moves>button{font-size:13px!important;line-height:14px!important}}
 .cb-pickone{font-size:13px;color:var(--sub);padding:0 8px}
 /* The list */
 /* The list reaches down over the strip: it lies above the playhead (both were z-index 5, and the white line showed through). */
 .cb-view .cb-inbox{width:min(calc(100% - 20px),440px);z-index:6}
 /* The lamp's tip never lies over its own bubble. */
 .cb-view .cb-lampbox:has(>.cb-ask) .cb-lamp::after{display:none}
 .cb-view .cb-mail.open .cb-pics{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
 .cb-inbox-head{display:flex;flex-direction:column;gap:2px;padding:6px 10px 8px}
 .cb-inbox-head b{font-size:16px;line-height:22px;font-weight:600}
 .cb-inbox-head span{font-size:13px;line-height:18px;color:var(--sub)}
 .cb-inbox-empty{margin:18px 10px 22px;font-size:14px;color:var(--sub)}
 .cb-view .cb-inbox h4{margin:10px 8px 4px;font-size:13px;font-weight:600;color:var(--ink)}
 .cb-inbox h5{margin:8px 8px 2px;font-size:13px;font-weight:500;color:var(--dim)}
 .cb-view .cb-inbox .cb-past{width:100%;justify-content:flex-start;height:40px;margin-top:6px;padding:0 8px;border-radius:8px;font-size:13px;font-weight:600;color:var(--sub)}
 .cb-inbox .cb-past svg{width:15px;height:15px}
 .cb-rowmain{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
 .cb-rowtop{display:flex;align-items:center;gap:6px;max-width:100%}
 .cb-oldtag{font-size:13px;color:var(--dim);white-space:nowrap}
 .cb-rowmain .cb-rowwords{flex:none;max-width:100%}
 .cb-mark.cb-mark-done{color:var(--ink)}
 .cb-mail.open .cb-rowmain .cb-rowwords{padding-left:0}
 .cb-oldcut{margin:0 10px 6px;font-size:13px;line-height:18px;color:var(--sub)}
 .cb-mail>.cb-told{margin:0 10px 4px}
`)
