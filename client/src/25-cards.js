    // ------------------------------------------------------------------ cards: 设定 (the film's people, things, places, look)
    // The director lays out two to four pictures of someone or something ("主角我想了这几个样子"). They open under the
    // picture. Looking and settling are two things (UX-PLAN-1220): a press on a picture only shows it large (‹ › go through
    // them); 「就用这张」 under it settles it, and the pick rides in the composer as a chip with its picture — the panel says
    // so in place (记下了，还没发给导演). Everything settled sits by the title as 设定: open it to look again or change one.
    const cardKind={person:'人物',thing:'东西',place:'地方',look:'感觉'}
    const cardSrc=(film,card,n)=>url('card.media',{film,id:card.id,n,round:card.round||1})
    // Waiting for a pick: never picked, or the director brought a new round of it (the old pick holds until then).
    const cardDue=c=>!c.locked||c.locked.round<(c.round||1)
    // A card (and round) opens by itself once per page; after that it waits in the stack with a yellow dot.
    const cardOffered=new Set()
    function cardPicked(c){return c.locked&&!cardDue(c)?c.locked.n:null}
    // 定稿卡的回包怎么落到这一页上。`mine` 是这一页刚做、还等 Host 同意的选择（撤回后是 {locked:null}）：Host 的说法
    // 和它一样了（同一张、同一轮）就把它删掉——回包和上次逐字段相同也要做这一次和解，否则旧猜测会一直遮住 Host 的
    // 新选择（别页选了另一张，这一页还画「没认定」、黄点还在）。返回原对象=没有变化，不用 setState。
    function cardMineSettled(mine,all){
      let out=mine
      for(const c of all){
        const m=out[c.id]
        if(m&&(m.locked?.n??null)===(c.locked?.n??null)&&(m.locked?.round??null)===(c.locked?.round??null)){
          if(out===mine)out={...mine}
          delete out[c.id]
        }
      }
      return out
    }
    // 一个 cards 回包落到这一页的下一份状态：`force`（刚做过操作之后的 load）不管相同与否都收下；否则逐字段相同就
    // 保住旧 cards。mine 的和解不跟着「相同就返回」走。返回同一份对象=什么都不用 setState。
    function cardsAnswer(prev,all,force){
      const same=!force&&pollSame(prev.cards,all)
      const mine=cardMineSettled(prev.mine,all)
      return {cards:same?prev.cards:all,mine,changed:!same||mine!==prev.mine}
    }
    // A pick on a card as its chip, under the card's key (cast:<film>:<card>): the one builder for a pick just made here and
    // for one added back from 意见 (70-viewer.js), so a new pick later takes its place either way.
    const choiceConflicts=new Map(),choiceChecks=new Map()
    async function syncBoardChoice(sid,c,notes){
      const {source,r}=c,{film,key}=r,cast=key.startsWith('cast:')
      if(choiceChecks.has(source))return
      choiceChecks.set(source,true)
      try{
        const rows=await request(cast?'cards':'samples',{film})
        if(chipAt(sid,key)?.source!==source||!Array.isArray(rows))return
        const row=rows.find(x=>key===(cast?'cast:':'wall:')+film+':'+x.id)
        const id=cast?row?.locked?.noteId:row?.noteId,n=notes.find(n=>n.id===id)
        if(id&&!n)return // a newer pick between the film and board responses
        if(!id||n.state!=='draft'){
          if(notes.some(x=>x.id===r.id)&&!row)return
          choiceConflicts.delete(source);dropChip(sid,source);return
        }
        if(id===r.id){if(!choiceConflicts.delete(source))return}
        else{
          if(choiceConflicts.get(source)?.r?.id===id)return
          choiceConflicts.set(source,cast?castChip(film,row,row.locked.n,n):wallChip(film,row,row.picked,n,r.caption))
        }
        emitThings({type:'revision',sid,film})
      }catch{}finally{choiceChecks.delete(source)}
    }
    function castKey(film,card){return 'cast:'+film+':'+card}
    function castChip(film,card,n,note){
      const round=card.locked?.noteId===note.id?card.locked.round:card.round||1
      return {key:castKey(film,card.id),r:{kind:'note',film,id:note.id,rev:note.rev||0,words:words(note.comment),see:[rel('card.media',{film,id:card.id,n,round,note:note.id})]},label:card.name}
    }
    // The stack by the title and the panel under the picture. `still` is the lamp's own rule: not playing, circling or
    // deciding, so nothing opens under his hand.
    function CastEntry({id,poll,sid,still,aside}){
      const [cards,setCards]=useState(null),[open,setOpen]=useState(null) // null | 'cast' | a card id
      const [mine,setMine]=useState({}) // card id -> {locked} picked or taken back here, until the host says the same
      const [offer,setOffer]=useState(null),[busy,setBusy]=useState(false),[error,fail]=useState()
      const me=useRef(),panel=useRef(),ticket=useRef(0),cardsNow=useRef(null),mineNow=useRef({})
      // The picture he is looking at large (an option's index), and the sentence said where he pressed 就用这张.
      const [look,setLook]=useState(null),[toldAt,setToldAt]=useState(null),lookBox=useRef()
      useEffect(()=>{setLook(null);setToldAt(null)},[open])
      useEffect(()=>{if(look!=null){onceMark('card-look');lookBox.current?.focus({preventScroll:true})}},[look!=null])
      // One question on the board at a time (19-said.js): while this panel is up the lamp's bubble waits in the lamp.
      const asking=useAsking(),otherTip=useOtherTip(['cast-first'])
      useEffect(()=>{setAsking('cards',!!open);return ()=>setAsking('cards',false)},[!!open])
      // The lamp's bubble covers where a card opens: subscribe to it (20-lamp.js) so a card that waited can pop the moment
      // the bubble is gone, without waiting for a poll to redraw this part.
      const [bubbleRev,bumpBubble]=React.useReducer(n=>n+1,0)
      useEffect(()=>watchBubble(bumpBubble),[])
      // A card's chip is found in the composer by the card (cast:<film>:<card>), so after another film and back it is still
      // the one a new pick replaces. The draft of a pick he changed from waits here while 撤回 can still bring it back.
      const ckey=card=>castKey(id,card),later=useRef([])
      function settle(){
        const gone=later.current
        later.current=[]
        for(const note of gone)post('note.update',{film:id,note:note.id,rev:note.rev,delete:true}).catch(()=>{})
      }
      useEffect(()=>()=>settle(),[])
      mineNow.current=mine
      // force: 刚做过操作（选、撤回）之后的 load——回包相同也收下，并且照样做 mine 的和解。轮询/挂载时不 force：
      // 回包逐字段相同就和解完不 setState。
      async function load(force){
        const token=++ticket.current
        try{
          const list=await request('cards',{film:id})
          if(token!==ticket.current)return
          const all=Array.isArray(list)?list:[]
          const next=cardsAnswer({cards:cardsNow.current,mine:mineNow.current},all,!!force)
          if(!next.changed)return
          cardsNow.current=next.cards;mineNow.current=next.mine
          setCards(next.cards);setMine(next.mine)
        }catch{if(!cardsNow.current&&token===ticket.current)setAskNext(id,'cards',false)} // no answer: the bubble need not wait for it
      }
      useEffect(()=>{load()},[id,poll])
      // 这一页删了 / 恢复了一件事（30-chat.js forgetThings）：选的是哪张马上跟着变（先照没选显示），再以后台为准。
      const goneLocks=useRef({})
      useThings(e=>{
        if(e.film!==id||e.type==='busy')return
        const ids=(e.items||[]).filter(i=>i.type==='note').map(i=>i.id)
        if(e.type==='gone')for(const c of cardsNow.current||[])if(c.locked?.noteId&&ids.includes(c.locked.noteId)){
          goneLocks.current[c.locked.noteId]=c.id
          setMine(m=>({...m,[c.id]:{locked:null}}))
        }
        if(e.type==='back'||e.type==='purged'){
          const back=ids.map(n=>goneLocks.current[n]).filter(Boolean)
          ids.forEach(n=>{delete goneLocks.current[n]})
          if(back.length)setMine(m=>{const x={...m};back.forEach(c=>{delete x[c]});mineNow.current=x;return x})
        }
        load(true)
      })
      useFilmPoll(load)
      // One thing under the picture at a time: a shot he has just picked (its row, its wall) takes the place; the stack keeps its dot.
      useEffect(()=>{if(aside)setOpen(null)},[aside])
      const list=(cards||[]).map(c=>mine[c.id]?{...c,locked:mine[c.id].locked}:c)
      // StoryVoid supplies poll before a first cut exists. There is no 意见 list there.
      const [draft,setDraft]=useState(null),view=list.find(c=>c.id===open),lock=view?.locked
      useEffect(()=>{
        if(poll==null||!sid||!lock?.noteId||look!==lock.n||cardDue(view)){setDraft(null);return}
        let live=true
        request('film',{id}).then(data=>{
          if(!live)return
          const note=data.notes?.find(n=>n.id===lock.noteId&&(n.rev||0)===(lock.rev||0))
          setDraft(note&&!data.versions?.length&&thingState(sid,note,data.composing)==='out'?note:null)
        },()=>{if(live)setDraft(null)})
        return ()=>{live=false}
      },[id,sid,poll,open,look,lock?.noteId,lock?.rev,lock?.n,view?.round])
      const waiting=list.filter(cardDue)
      // The 现在 line says 导演出了样子给你挑 · N 项 and opens this panel (21-say.js).
      useEffect(()=>{setCastDue(id,waiting.length)},[id,waiting.length])
      useEffect(()=>{const f=()=>setOpen(o=>o||waiting[0]?.id||'cast');castDoors.set(id,f);return ()=>{if(castDoors.get(id)===f)castDoors.delete(id);setCastDue(id,0)}},[id,waiting[0]?.id])
      // One thing he opened at a time: 故事, the lamp's list, the versions or 意见 coming up folds this panel.
      useEffect(()=>{if(open&&(asking.story||asking.inbox||asking.versions||asking.notes))setOpen(null)},[asking.story,asking.inbox,asking.versions,asking.notes])
      // Esc puts it away wherever he is on the board (the press that opened it left him on the button, outside the panel):
      // the large picture first. Not from a field, nor from a screen that lies over the board.
      useEffect(()=>{
        if(!open)return
        const esc=e=>{
          if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.target.closest?.('input,textarea,[contenteditable]'))return
          const a=document.activeElement
          if(a&&a!==document.body&&!me.current?.closest('.cb-view')?.contains(e.target))return
          e.stopPropagation()
          if(look!=null)setLook(null);else setOpen(null)
        }
        document.addEventListener('keydown',esc)
        return ()=>document.removeEventListener('keydown',esc)
      },[open,look])
      // Whether it opens before or after the lamp's bubble is one rule (19-said.js askFirst).
      const c=waiting.find(c=>!cardOffered.has(id+'/'+c.id+'/'+c.round)),wants=!cards?'wait':!!c
      useEffect(()=>setAskNext(id,'cards',wants),[id,wants])
      useEffect(()=>()=>setAskNext(id,'cards',undefined),[id])
      const myTurn=askTurn(id)==='cards'
      useEffect(()=>{
        if(open||!still||!c||!myTurn)return
        // Never while the lamp's bubble is asking something: it opens when that has gone (the entry shows 「N 项待选」 meanwhile).
        if(otherTip||askingNow.bubble||sayPanel(askingNow))return
        waiting.forEach(w=>cardOffered.add(id+'/'+w.id+'/'+w.round))
        setAsking('cards',true);setOpen(c.id)
      },[cards,still,open,bubbleRev,asking.bubble,otherTip,myTurn])
      // The first time the director asks him to settle something and the panel is not open: one sentence at the entry.
      const castTip=waiting.length>0&&!open&&!asking.bubble
      useEffect(()=>castTip?firstTime('cast-first',()=>me.current||null,t('导演请你给片子定几样设定。点开挑一挑。'),{pri:1}):undefined,[castTip])
      // With a film the panel lies over the filmstrip and is as high as it: the picture keeps its size and its place, and
      // nothing covers it. Before the first cut (故事) there is no picture: it sits on the desk and the story makes room.
      useLayoutEffect(()=>{
        const view=me.current?.closest('.cb-view'),el=panel.current
        if(!view||!el)return
        const desk=view.querySelector(':scope>.cb-desk')
        const screen=view.querySelector(':scope>.cb-screen')
        const fit=()=>{
          view.style.setProperty('--cb-cards-h',el.offsetHeight+'px')
          const over=!!desk&&!!screen?.querySelector(':scope>.cb-stage')
          el.style.bottom=(desk&&!over?desk.offsetHeight:0)+'px';el.style.height=over?desk.offsetHeight+'px':''
          // The large picture lies over the stage, between the head and this panel.
          view.style.setProperty('--cb-look-top',(screen?screen.offsetTop:0)+'px')
          // …and only the picture: the tools row and the 现在 line under it stay in sight (你有 N 条还没发 must not be covered).
          const stage=screen?.querySelector(':scope>.cb-stage')
          view.style.setProperty('--cb-look-bot',(stage?Math.max(0,Math.round(view.getBoundingClientRect().bottom-stage.getBoundingClientRect().bottom)):(desk?desk.offsetHeight:0)+el.offsetHeight)+'px')
        }
        fit()
        // (next frame: fitting moves the stage, which must not come back into this same round of the observer)
        let due=0
        const watch=new ResizeObserver(()=>{cancelAnimationFrame(due);due=requestAnimationFrame(fit)})
        watch.observe(el);if(desk)watch.observe(desk);if(screen)watch.observe(screen)
        return ()=>{cancelAnimationFrame(due);watch.disconnect();view.style.removeProperty('--cb-cards-h')}
      },[!!open&&!!cards?.length])
      // 原位那句话从这件事现在真到哪了现算（19-said.js useThingLive）：发出去了就退回「现在用的就是这张」。
      const cardAt=useThingLive(sid,{key:open&&open!=='cast'?castKey(id,open):''})
      if(!list.length)return null
      const card=open&&open!=='cast'?list.find(c=>c.id===open):null
      async function choose(c,n){
        if(busy)return
        if(!sid)return fail(chipStuck())
        const prev=c.locked,expected=prev?.noteId?{id:prev.noteId,rev:prev.rev||0}:null
        if(cardPicked(c)===n)return
        setMine(m=>({...m,[c.id]:{locked:{n,round:c.round||1}}}))
        setBusy(true);fail()
        // A change before this one can no longer be taken back.
        settle()
        let old=null,note=null
        try{
          // Changing his mind before sending: the earlier pick's chip leaves (or nothing changes), so the director reads one
          // answer; its draft stays until 撤回 is over (settle), so 撤回 can put that pick back whole.
          await swapChip(sid,ckey(c.id),async was=>{
            old=was?.r?.id===expected?.id&&(was?.r?.rev||0)===expected?.rev?was:null
            note=(await post('card.pick',{film:id,id:c.id,n,round:c.round||1,expected})).note
            return note&&castChip(id,c,n,note)
          },e=>{throw e})
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+note.id))throw chipStuck()
          if(expected&&expected.id!==note?.id)later.current.push(expected)
          setMine(m=>({...m,[c.id]:{locked:{n,round:c.round||1,noteId:note.id,rev:note.rev||0}}}))
          setToldAt({id:Date.now(),card:c.id,n})
          setOffer({key:Date.now(),card:c.id,note:note.id,rev:note.rev||0,old,oldId:expected?.id})
          load(true);refreshList()
        }catch(e){
          // Host saved a lock but the composer rejected its chip. Only undo our own revision.
          if(note)try{
            const r=await post('card.pick',{film:id,id:c.id,n:null,expected:{id:note.id,rev:note.rev||0}})
            if(old&&r.card?.locked?.noteId===old.r.id&&(r.card.locked.rev||0)===(old.r.rev||0))backChip(sid,old)
          }catch(rollback){e=rollback}
          setMine(m=>{const x={...m};delete x[c.id];return x})
          load(true);refreshList()
          fail(e)
        }finally{setBusy(false)}
      }
      // 撤回: the chip leaves the composer and the host takes the pick back (the card returns to the pick before, or to
      // none) and drops its draft note; the pick before, if it was waiting in the composer, comes back with its chip and draft.
      // The host failing puts this chip back. Already sent: nothing to take back, the page catches up.
      async function takeBack(o){
        // 从无到有的那一下：整件拿掉，和垃圾桶、手删同一条路（出「已删掉 · 恢复」；恢复后这颗撤销跟着回来，见下面 noteHidden）。
        // 换掉了前一张的那种是改回上一步，照旧。
        const whole=!o.old&&!o.oldId&&o.note?undoThing(sid,id,{source:'clapperboard-note:'+o.note}):null
        if(whole){fail();return whole.catch(fail)}
        setOffer(null);setBusy(true);fail()
        try{
          const r=await withdraw(sid,o.note?'clapperboard-note:'+o.note:null,()=>post('card.pick',{film:id,id:o.card,n:null,expected:{id:o.note,rev:o.rev||0}}))
          later.current=later.current.filter(x=>x.id!==o.oldId)
          if(o.old&&r.card?.locked?.noteId===o.old.r.id&&(r.card.locked.rev||0)===(o.old.r.rev||0))backChip(sid,o.old)
          setMine(m=>({...m,[o.card]:{locked:r.card?.locked||null}}))
          load(true);refreshList()
        }catch(e){
          if(e.code==='already_sent'||e.code==='stale'){
            setMine(m=>{const x={...m};delete x[o.card];return x});load(true)
          }
          if(e.code!=='already_sent')fail(e)
        }
        finally{setBusy(false)}
      }
      async function rejoin(){
        if(!sid||busy||!draft)return
        setBusy(true);fail()
        try{
          const data=await request('film',{id})
          const latest=data.notes?.find(n=>n.id===draft.id&&(n.rev||0)===(draft.rev||0))
          if(!latest||thingState(sid,latest,data.composing)!=='out'){setDraft(null);load(true);return}
          await post('composer.check',{film:id,id:draft.id,kind:'note',rev:draft.rev||0})
          const own=castChip(id,card,look,draft)
          putChip(sid,own.key,own.r,own.label)
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+draft.id))throw chipStuck()
          setDraft(null);setToldAt({id:Date.now(),card:card.id,n:look})
        }catch(e){fail(e);load(true)}finally{setBusy(false)}
      }
      const face=c=>{const n=cardPicked(c);return cardSrc(id,c,n??0)}
      const faces=[...list.filter(c=>!cardDue(c)),...waiting].slice(0,3)
      const img=src=>h('img',{src,alt:'',draggable:false,onError:e=>{e.currentTarget.style.visibility='hidden'}})
      const set=span('cb-cards-state',icon('check'),t('已定'))
      const picked=card?cardPicked(card):null
      const see=n=>{setLook(n);setToldAt(x=>x&&x.n===n?x:null)}
      const step=d=>see((look+d+card.options.length)%card.options.length)
      const tiles=card?card.options.map((_,n)=>{
          const on=picked===n
          return btn(group(img(cardSrc(id,card,n)),on&&set),()=>see(n),'cb-cards-tile'+(on?' on':'')+(look===n?' look':''),
            {key:card.id+'/'+card.round+'/'+n,'aria-pressed':look===n,'aria-label':t('放大看第 {n} 张').replace('{n}',n+1)})
        }):
        list.map(c=>{
          const due=cardDue(c)
          return btn(group(img(face(c)),span('cb-cards-name',cut((cardKind[c.kind]?t(cardKind[c.kind])+' · ':'')+c.name)),due?span('cb-cards-state due',t('待选')):set),
            ()=>setOpen(c.id),'cb-cards-tile cb-cards-cast'+(due?' due':' on'),{key:c.id})
        })
      const say=card?words(card.say):''
      const dueWord=waiting.length>0?t('{n} 项待选').replace('{n}',waiting.length):''
      const shut=()=>setOpen(null)
      // The large picture over the stage: ‹ › go through the options, Esc or 收起大图 puts it away. Nothing is settled here.
      const large=card&&look!=null&&h('div',{ref:lookBox,className:'cb-cards-look',tabIndex:-1,onKeyDown:e=>{
          if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();step(e.key==='ArrowLeft'?-1:1)}
          else if(e.key==='Escape'){e.stopPropagation();setLook(null)}
        }},img(cardSrc(id,card,look)),
        card.options.length>1&&btn(icon('back'),()=>step(-1),'cb-cards-arrow prev',tip('上一张','right')),
        card.options.length>1&&btn(icon('next'),()=>step(1),'cb-cards-arrow next',tip('下一张','left')),
        btn(group(icon('close'),t('收起大图')),()=>setLook(null),'cb-cards-shut'))
      // Under the large picture: the one button that settles it, and what the press did.
      const act=card&&look!=null&&div('cb-cards-act',
        !sid?span('cb-cards-is',t('找导演')):
        picked===look&&draft&&draft.id===lock?.noteId&&(draft.rev||0)===(lock.rev||0)?
          btn(t('加入要发的话'),rejoin,'cb-primary cb-cards-use',{disabled:busy,'data-act':'card-rejoin'}):
        toldAt&&toldAt.card===card.id&&toldAt.n===look&&picked===look&&(cardAt==='unsent'||cardAt==='queued')?h(SaidLive,{key:toldAt.id,at:cardAt}):
          picked===look?span('cb-cards-is',icon('check'),t('现在用的就是这张')):
          btn(t(picked==null?'就用这张':'换成这张'),()=>choose(card,look),'cb-primary cb-cards-use',{disabled:busy,'data-act':'card-use'}))
      return group(
        btn(group(h('span',{className:'cb-cards-faces'},faces.map(c=>h(Fragment,{key:c.id},img(face(c))))),span('cb-cards-word',t('设定')),
            dueWord&&span('cb-cards-due',' · '+dueWord),waiting.length>0&&h('i',{className:'cb-cards-dot'})),
          ()=>setOpen(open?null:'cast'),'cb-cards-stack'+(open?' cb-on':''),{ref:me,...tipOf(t('设定')+(dueWord?' · '+dueWord:t('：这部片里人物、地方和感觉的样子'))),'aria-expanded':!!open}),
        large,
        open&&h('div',{ref:panel,className:'cb-cards-panel'+(look!=null?' looking':''),onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();shut()}}},
          div('cb-cards-say',
            card?group(list.length>1&&btn(group(icon('back'),t('全部设定')),()=>setOpen('cast'),'cb-cards-seg',{'data-act':'card-all'}),
                h('b',{className:'cb-cards-title'},t('给『{name}』选一个样子').replace('{name}',card.name))):
              group(h('b',{className:'cb-cards-title'},t('设定')),span('cb-cards-sub',t('人物、地方和感觉的样子，导演每个镜头都照这些来。'))),
            span('cb-grow'),
            // Its chip deleted by hand (已删掉 · 恢复 above the composer): there is nothing left here for 撤销 to take back.
            offer&&!noteHidden(offer.note)&&h(Undo,{key:offer.key,act:()=>takeBack(offer),gone:()=>{setOffer(x=>x===offer?null:x);settle()}}),
            tool('close','关闭',shut,{...tip('关闭','left'),'data-act':'close'})),
          // 「点一张放大看」 is said until he has once looked at one large (21-say.js onceSeen).
          card&&look==null&&(!!say||!onceSeen('card-look'))&&div('cb-cards-quote',h(LampIcon,{lit:cardDue(card)}),say&&span('cb-cards-words',t('导演：')+say),
            !onceSeen('card-look')&&span('cb-cards-hint',t('点一张放大看，看中了再定。'))),
          act,
          div('cb-cards-tiles'+(card?'':' cast'),...tiles),
          error&&h(Notice,{err:error,onClose:fail})))
    }
    STYLES.push(`
.cb-view .cb-cards-stack{position:relative;flex:none;padding:0 8px;border-radius:16px}
.cb-view .cb-cards-stack.cb-on{background-color:var(--raise-2);color:var(--ink)}
.cb-cards-faces{display:flex;align-items:center;padding-left:10px}
.cb-cards-faces img{width:30px;height:30px;margin-left:-10px;border-radius:8px;object-fit:cover;background:var(--well);box-shadow:0 0 0 2px var(--stage)}
.cb-cards-stack:hover .cb-cards-faces img{box-shadow:0 0 0 2px var(--chip)}
.cb-view .cb-cards-stack{gap:6px;font-size:14px;font-weight:600;white-space:nowrap}
.cb-cards-due{font-weight:500;color:var(--lamp);margin-left:-6px}
.cb-cards-stack .cb-cards-dot{position:absolute;right:-4px;top:-4px;corner-shape:round}
.cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:none}
.cb-cards-dot{width:14px;height:14px;border-radius:50%;background:var(--lamp);box-shadow:0 0 0 2.5px var(--stage)}
.cb-cards-panel{position:absolute;left:0;right:0;bottom:0;z-index:6;display:flex;flex-direction:column;padding:8px 16px;background:var(--stage);animation:cb-arrive 240ms var(--curve)}
.cb-cards-panel>:not(.cb-cards-tiles){flex:none}
.cb-cards-say{display:flex;align-items:center;gap:10px;min-height:44px}
.cb-cards-title{flex:none;font-size:16px;line-height:24px;font-weight:600;color:var(--ink);white-space:nowrap}
.cb-cards-sub{min-width:0;font-size:14px;line-height:20px;color:var(--sub);text-wrap:pretty}
.cb-cards-quote{display:flex;align-items:center;gap:8px;min-height:32px;margin-top:2px}
.cb-cards-quote .cb-bulb{flex:none;width:26px;height:28px;margin-left:-2px;color:var(--sub)}
.cb-cards-words{min-width:0;font-size:14px;line-height:22px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb-cards-hint{flex:none;font-size:13px;color:var(--sub);white-space:nowrap}
.cb-view .cb-cards-seg{flex:none;white-space:nowrap;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 14px 0 8px;gap:4px;background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-cards-seg svg{width:16px;height:16px}
.cb-cards-say>.cb-tool{border-radius:50%;color:var(--sub)}
.cb-cards-tiles{display:flex;justify-content:center;gap:8px;margin-top:8px;flex:1 1 auto;min-height:0}
.cb-view .cb-cards-tile{position:relative;display:block;flex:0 1 232px;min-width:0;padding:0;border-radius:12px;background:var(--raise);overflow:hidden;color:var(--ink);
 transition:transform 140ms var(--curve),opacity 140ms var(--curve);animation:cb-arrive 200ms var(--curve)}
.cb-view .cb-cards-tile:not(:disabled):hover{background-color:var(--raise-2);transform:translateY(-2px)}
.cb-view .cb-cards-tile:disabled{opacity:1}
.cb-cards-tile img{display:block;width:100%;aspect-ratio:1.2;object-fit:cover;background:var(--well);pointer-events:none}
.cb-view .cb-cards-tile.on,.cb-view .cb-cards-tile.on:hover{background-color:var(--tint);box-shadow:0 0 0 2px var(--accent);color:var(--blue)}
/* 已定 / 待选: said in words on the picture's corner. */
.cb-cards-state{position:absolute;top:7px;right:7px;display:inline-flex;align-items:center;gap:3px;height:24px;padding:0 9px 0 6px;border-radius:12px;
 background:var(--accent);color:var(--white);font-size:13px;line-height:24px;font-weight:600}
.cb-cards-state svg{width:13px;height:13px}
.cb-cards-state.due{padding:0 9px;background:var(--lamp);color:var(--black)}
.cb-cards-name{display:block;height:36px;padding:0 8px;font-size:14px;line-height:36px;font-weight:500;text-align:center}
/* Looking at one large: it lies over the stage; the options below become a row of small ones, the one shown ringed. */
.cb-cards-look{position:absolute;z-index:4;left:0;right:0;top:var(--cb-look-top,62px);bottom:var(--cb-look-bot,0px);display:grid;place-items:center;
 padding:8px 64px;background:var(--stage);outline:0;animation:cb-pick-show 160ms var(--curve)}
.cb-cards-look>img{max-width:100%;max-height:100%;min-height:0;object-fit:contain;border-radius:12px;background:var(--well)}
.cb-cards-look{grid-template-rows:minmax(0,1fr)}
.cb-view .cb-cards-arrow{position:absolute;top:50%;translate:0 -50%;width:44px;height:44px;padding:0;border-radius:50%;background:var(--raise);color:var(--ink)}
.cb-view .cb-cards-arrow.prev{left:12px}
.cb-view .cb-cards-arrow.next{right:12px}
.cb-view .cb-cards-shut{position:absolute;top:8px;right:12px;height:36px;min-height:0;padding:0 12px 0 8px;gap:4px;border-radius:16px;background:var(--raise);color:var(--sub);font-size:13px}
.cb-cards-shut svg{width:15px;height:15px}
.cb-cards-act{display:flex;align-items:center;justify-content:center;gap:12px;min-height:48px;margin-top:2px}
.cb-view .cb-cards-use{min-width:132px}
.cb-cards-is{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--blue)}
.cb-cards-is svg{width:15px;height:15px}
.cb-cards-count{font-size:13px;color:var(--dim);font-variant-numeric:tabular-nums}
.cb-cards-panel.looking .cb-cards-tiles{margin-top:4px}
.cb-view .cb-cards-panel.looking .cb-cards-tile{flex:0 1 92px}
.cb-view .cb-cards-panel.looking .cb-cards-tile.look{box-shadow:0 0 0 2px var(--ink)}
.cb-cards-panel.looking .cb-cards-state{top:4px;right:4px;height:18px;padding:0 4px;font-size:0;gap:0}
@container (width < 610px){.cb-cards-words{font-size:14px}.cb-cards-name{font-size:13px}.cb-cards-sub{white-space:normal}.cb-cards-hint{display:none}.cb-cards-title{font-size:14px}
 .cb-cards-look{padding:8px 52px}.cb-view .cb-cards-arrow.prev{left:4px}.cb-view .cb-cards-arrow.next{right:4px}}
/* On a narrow board the entry folds by 85-head.js's steps; under 640 it is one picture whatever the head says. */
@container (width < 640px){
 .cb-view .cb-cards-stack{padding:0;justify-content:center}
 .cb-view .cb-cards-due{display:none}
 .cb-view .cb-cards-faces img:nth-of-type(n+2){display:none}
 .cb-view .cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:block}
}
`)
