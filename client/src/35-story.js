    // ------------------------------------------------------------------ story (故事卡)
    // Before the first cut the director can lay the story out as a row of cards, a line and a sketch each. He drags them
    // into his order, throws one out, or asks for one more beat between two; each change rides in the composer as one
    // chip ending in clapperboard-story:<id>. Once there is a film the same row waits behind 故事 in the head.
    const storySrc=(film,rev,key)=>url('story.media',{film,rev,key})
    const storyIcon=()=>h('svg',{width:19,height:19,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:'M8 3h12v14H8zM4 7v14h12'}))
    const beatIcon=()=>h('svg',{width:22,height:22,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round'},h('path',{d:'M9 6v12M15 6v12'}))
    let beatSeq=0
    // The row as the page holds it: cards by key, and the beats he added between them.
    function storyItems(story){
      const keys=new Set(story.cards.map(c=>c.key)),ch=story.changes
      if(!ch||ch.rev!==story.rev)return story.cards.map(c=>({key:c.key}))
      const out=[],beats=after=>(ch.gaps||[]).forEach(g=>{if((g.after??null)===after)out.push({beat:++beatSeq})})
      beats(null)
      for(const k of ch.order||[])if(keys.has(k)){out.push({key:k});beats(k)}
      return out
    }
    // Never two beats in a row.
    const storyTidy=items=>items.filter((x,i)=>!(x.beat&&items[i-1]?.beat))
    function storyBody(items){
      const order=[],gaps=[]
      let last=null
      for(const x of items)if(x.beat)gaps.push({after:last});else{order.push(x.key);last=x.key}
      return {order,gaps}
    }
    const storySame=(a,b)=>a.length===b.length&&a.every((x,i)=>x.beat?!!b[i].beat:x.key===b[i].key)
    // What the director reads: the cards by the place he gave them, what went, where a beat goes.
    function storyRef(film,story,items,id){
      const n=new Map(story.cards.map((c,i)=>[c.key,i+1])),line=new Map(story.cards.map(c=>[c.key,c.line]))
      const {order,gaps}=storyBody(items),kept=new Set(order)
      const gone=story.cards.filter(c=>!kept.has(c.key))
      const moved=order.some((k,i)=>k!==story.cards.filter(c=>kept.has(c.key))[i]?.key)
      const said=[moved&&'换了顺序',gone.length&&(gone.length>1?'删了 '+gone.length+' 张':'删了一张'),gaps.length&&(gaps.length>1?'加了 '+gaps.length+' 拍':'加了一拍')].filter(Boolean)
      const snip=k=>n.get(k)+'「'+one(line.get(k)).slice(0,14)+'」'
      const seq=items.map(x=>x.beat?'（加一拍）':snip(x.key)).join(' → ')
      return {kind:'story',film,id,rev:story.rev,words:said.join('，')||'就这样',
        order:'现在的顺序：'+seq+(gone.length?'；删了：'+gone.map(c=>snip(c.key)).join('、'):''),
        see:order.filter(k=>story.cards.find(c=>c.key===k)?.hasImage).slice(0,4).map(k=>rel('story.media',{film,rev:story.rev,key:k}))}
    }
    function storyBlock(r){
      return '故事卡（第 '+r.rev+' 排）：'+(r.words||'就这样')+(r.order?'\n'+one(r.order):'')+'\nclapperboard-story:'+r.id
    }
    const storyReduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    // How the cards stand. `big` (a board with the width for it): one line or two, whichever gives the larger card that is
    // still wholly in sight; `tall(w,lines)` is how high that many lines stand with cards w wide. Two lines have to be worth
    // it. Cards that would come out under 160 that way, and a narrow board, keep to the plain rule: as many to a line as fit
    // at 120 or more, the lines balanced, the rest by scrolling.
    // <pure:story-grid>
    function storyGrid({n,width,height,gap,big,tall}){
      const fit=cols=>Math.floor((width-(cols-1)*gap)/cols)
      let pick=null
      for(let lines=1;big&&lines<=Math.min(2,n);lines++){
        const cols=Math.ceil(n/lines)
        let w=Math.min(320,fit(cols)),over=1
        for(let i=0;i<8&&w>=160;i++){
          over=tall(w,lines)+(lines-1)*gap-height
          if(over<=0)break
          w-=Math.ceil(over/lines)
        }
        if(over<=0&&w>=160&&(!pick||w>pick.w*1.1))pick={cols,w,gap}
      }
      if(pick)return pick
      const most=Math.max(1,Math.floor((width+gap)/(120+gap))),cols=Math.ceil(n/Math.ceil(n/most))
      return {cols,w:Math.min(240,fit(cols)),gap}
    }
    // </pure:story-grid>
    // A row is drawn by its own board: a new rev is a new board (the parents key it so), its drag, chip and 撤回 with it.
    // Its chip is found in the composer by the film (story:<film>), so there is only ever one, whatever the board remembers.
    function StoryBoard({id,sid,story,talk,over,close,saved}){
      const base=story.cards.map(c=>({key:c.key}))
      const [items,setItems]=useState(()=>storyItems(story))
      const [offer,setOffer]=useState(null),[busy,setBusy]=useState(false),[error,fail]=useState()
      const [drag,setDrag]=useState(null),[grid,setGrid]=useState({cols:1,w:240})
      const scroller=useRef(),row=useRef(),frame=useRef(),ghost=useRef(),g=useRef(null),rects=useRef(new Map()),unhook=useRef()
      // A board that goes (a new row, another film) lets go of a card in flight.
      useEffect(()=>()=>unhook.current?.(),[])
      const byKey=new Map(story.cards.map(c=>[c.key,c]))
      const skey='story:'+id
      // Sent with a message: the row is the director's to answer (Host refuses story.arrange / story.clear with 409 until he
      // lays out a new row or delivers, and then GET story stops saying sent). It shows as it went: no 全撤 or 留下, no
      // dragging, deleting or adding a beat. went: the change Host turned away as sent, until the next poll says so too.
      const [went,setWent]=useState(null)
      // A revision identifies the director's cards, not the owner's arrangement. A fresh GET may
      // already say null again (delivery between polls), or name another tab's draft on the same row.
      const previous=useRef(story)
      useLayoutEffect(()=>{
        if(busy||previous.current===story)return
        previous.current=story
        const next=storyItems(story),changed=!storySame(items,next)
        if(changed)setItems(next)
        if(changed||story.changes?.state==='sent'||offer?.after!==story.changes?.id){
          unhook.current?.();setOffer(null)
        }
        setWent(null)
      },[story,busy])
      // This row's chip in the composer, if there is one.
      const mine=()=>{const c=chipAt(sid,skey);return c&&c.r?.rev===story.rev?c:null}
      const joined=mine()?.r.id,current=joined||offer?.after||story.changes?.id
      const at=useThingLive(sid,{key:skey,source:current?'clapperboard-story:'+current:''})
      const delivered=story.changes?.state==='sent'||went!=null&&went===story.changes?.id||!!current&&at==='sent'
      const queued=!delivered&&at==='queued'&&!!current
      const sent=queued||delivered
      const [seen,setSeen]=useState(null)
      const telling=queued||!sent&&at==='unsent'&&joined&&joined!==seen
      const shown=drag?drag.items:items
      useLayoutEffect(()=>{
        const el=scroller.current
        if(!el)return
        const fit=()=>{
          // Room at each side for the + after the last card of a line, all 44 of it. The height is the board's own, less the
          // line above and the padding (12 under the board, 36 in the scroller): 设定 opening over its foot leaves the cards
          // the size they are.
          const gap=el.clientWidth<610?16:24,r=row.current,was=r.style.gridTemplateColumns
          // Whatever order he puts them in, two lines are never taller than the two tallest cards.
          const tall=(w,lines)=>{
            r.style.gridTemplateColumns='repeat('+Math.ceil(r.children.length/lines)+','+w+'px)'
            return [...r.children].map(c=>c.classList.contains('cb-story-beat')?120:c.classList.contains('bare')?Math.max(120,c.querySelector('p').offsetHeight+24):c.offsetHeight)
              .sort((a,b)=>b-a).slice(0,lines).reduce((a,b)=>a+b,0)
          }
          const next=storyGrid({n:Math.max(1,shown.length),width:el.clientWidth-44-gap,height:frame.current.clientHeight-el.offsetTop-48,gap,big:gap===24,tall})
          r.style.gridTemplateColumns=was
          setGrid(x=>x.cols===next.cols&&x.w===next.w&&x.gap===gap?x:next)
        }
        fit()
        const watch=new ResizeObserver(fit)
        watch.observe(el)
        return ()=>watch.disconnect()
      },[shown.length])
      // Neighbours make way in 140 ms; positions are taken inside the row, so scrolling never animates.
      // The first drawing, before the cards know their size, is not a place to move from.
      useLayoutEffect(()=>{
        if(!grid.gap)return
        const next=new Map()
        row.current?.querySelectorAll(':scope>[data-k]').forEach(el=>{
          const k=el.dataset.k,x=el.offsetLeft,y=el.offsetTop,old=rects.current.get(k)
          next.set(k,{x,y})
          if(old&&(old.x!==x||old.y!==y)&&!storyReduced())
            el.animate([{transform:'translate('+(old.x-x)+'px,'+(old.y-y)+'px)'},{transform:'none'}],{duration:140,easing:'cubic-bezier(.22,1,.36,1)'})
        })
        rects.current=next
      })
      // Kept at the host, then its chip takes the old one's place; the parent hears the row it now holds.
      async function arrange(next,join=true){
        let made
        await swapChip(sid,skey,async()=>{
          made=await post('story.arrange',{film:id,rev:story.rev,...storyBody(next)})
          return join?{r:storyRef(id,story,next,made.id),label:t('故事')}:null
        },fail)
        saved?.({rev:story.rev,...storyBody(next),id:made.id,state:'draft'})
        refreshList()
        return made.id
      }
      async function wipe(){
        await swapChip(sid,skey,async()=>{await post('story.clear',{film:id});return null})
        saved?.(null)
      }
      async function run(fn){
        if(busy)return
        setBusy(true);fail()
        try{await fn()}catch(e){if(e.code==='already_sent')await turnedAway();else fail(e)}finally{setBusy(false)}
      }
      // Host says the row went out already (409): the cards go back to the order that went and the board shows it as sent,
      // no error.
      async function turnedAway(){
        setOffer(null)
        const now=await request('story',{film:id}).catch(()=>null),ch=now?.rev===story.rev&&now.changes?.state==='sent'?now.changes:null
        if(ch){setItems(storyItems({...story,changes:ch}));setWent(ch.id)}
      }
      // Every change is kept at once and the chip follows it; 撤回 puts the row back as it was.
      const change=next=>run(async()=>{
        const prev=items,had=!!mine()
        next=storyTidy(next)
        setItems(next)
        try{
          const after=await arrange(next)
          setOffer({key:Date.now(),items:prev,had,after})
        }catch(e){setItems(prev);throw e}
      })
      const takeBack=o=>{setOffer(null);run(async()=>{
        if(!o.had&&storySame(o.items,base))await wipe()
        else await arrange(o.items,o.had)
        setItems(o.items)
      })}
      const clear=()=>run(async()=>{
        const prev=items,had=!!mine()
        await wipe()
        setItems(base);refreshList()
        setOffer({key:Date.now(),items:prev,had})
      })
      // 留下 works unchanged too: his yes to the row as it is.
      const keep=()=>run(async()=>{
        if(!mine())await arrange(items)
        talk?.()
      })
      // Dragging: our own pointer events (the pictures' native drag is off). The card lifts at 1.05 and -4°, follows the
      // pointer, its place stays as a blue dashed slot, and it lands where it is let go. Near the top or bottom of the
      // board the row scrolls under it.
      function down(e,key){
        if(e.button!==0||busy||sent||e.target.closest('button'))return
        const el=e.currentTarget,s=scroller.current,f=frame.current.getBoundingClientRect(),r=el.getBoundingClientRect()
        const from=items.findIndex(x=>x.key===key),top=s.getBoundingClientRect().top-s.scrollTop
        const cells=[...row.current.querySelectorAll(':scope>[data-k]')].map(n=>({x:n.offsetLeft+n.offsetWidth/2,y:n.offsetTop+n.offsetHeight/2}))
        g.current={key,from,dest:from,x:e.clientX,y:e.clientY,px:e.clientX,py:e.clientY,moved:false,cells,top,
          rowLeft:row.current.getBoundingClientRect().left,box:{left:r.left-f.left,top:r.top-f.top,width:r.width,height:r.height}}
        const move=ev=>{
          const d=g.current
          if(!d)return
          d.px=ev.clientX;d.py=ev.clientY
          if(!d.moved&&Math.hypot(ev.clientX-d.x,ev.clientY-d.y)<4)return
          if(!d.moved){d.moved=true;setDrag({key,box:d.box,items});roll()}
          place()
        }
        const up=()=>{
          removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',cancel)
          const d=g.current
          g.current=null
          if(!d?.moved)return
          setDrag(null)
          const next=[...items];next.splice(d.dest,0,...next.splice(d.from,1))
          if(d.dest!==d.from)change(next)
        }
        const cancel=()=>{
          removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',cancel)
          g.current=null;unhook.current=null;setDrag(null)
        }
        unhook.current=cancel
        addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',cancel)
      }
      function place(){
        const d=g.current,s=scroller.current
        if(!d||!s)return
        if(ghost.current)ghost.current.style.translate=(d.px-d.x)+'px '+(d.py-d.y)+'px'
        const rowTop=row.current.getBoundingClientRect().top,x=d.px-row.current.getBoundingClientRect().left,y=d.py-rowTop
        const dest=d.cells.reduce((a,c,i)=>Math.hypot(c.x-x,c.y-y)<Math.hypot(d.cells[a].x-x,d.cells[a].y-y)?i:a,0)
        if(dest!==d.dest){
          d.dest=dest
          const next=[...items];next.splice(dest,0,...next.splice(d.from,1))
          setDrag(v=>v&&{...v,items:next})
        }
      }
      function roll(){
        const d=g.current,s=scroller.current
        if(!d||!s)return
        const r=s.getBoundingClientRect(),edge=56
        const v=d.py<r.top+edge?-(r.top+edge-d.py)/4:d.py>r.bottom-edge?(d.py-(r.bottom-edge))/4:0
        if(v){s.scrollTop+=v;place()}
        requestAnimationFrame(roll)
      }
      const real=items.filter(x=>!x.beat).length
      const keyOf=x=>x.beat?'b'+x.beat:x.key
      function face(x,live){
        live=live&&!sent
        if(x.beat)return group(span('cb-story-beaticon',beatIcon()),
          live&&tool('trash','删除',()=>change(items.filter(y=>y!==x)),{className:'cb-tool cb-story-del',disabled:busy}))
        const c=byKey.get(x.key)
        return group(c.hasImage&&div('cb-story-pic',h('img',{src:storySrc(id,story.rev,c.key),alt:'',draggable:false,
            onError:e=>{e.currentTarget.style.visibility='hidden'}})),
          h('p',null,c.line),
          live&&real>1&&tool('trash','删除',()=>change(items.filter(y=>y!==x)),{className:'cb-tool cb-story-del',disabled:busy}))
      }
      const cards=shown.map((x,i)=>{
        const next=shown[i+1],lifted=drag&&!x.beat&&x.key===drag.key
        return h('div',{key:keyOf(x),'data-k':keyOf(x),className:'cb-story-card'+(x.beat?' cb-story-beat':byKey.get(x.key).hasImage?'':' bare')+(lifted?' cb-story-slot':''),
            role:x.beat?'img':undefined,'aria-label':x.beat?t('停顿'):undefined,
            onPointerDown:x.beat?undefined:e=>down(e,x.key),onDragStart:e=>e.preventDefault()},
          face(x,!drag),
          !drag&&!sent&&!x.beat&&next&&!next.beat&&tool('add','加一拍',()=>change([...items.slice(0,i+1),{beat:++beatSeq},...items.slice(i+1)]),
            {className:'cb-tool cb-story-add',disabled:busy}))
      })
      const dragged=drag&&items.find(x=>x.key===drag.key)
      const dirty=!storySame(items,base)
      return h('section',{ref:frame,className:'cb-story'+(over?' over':'')+(sent?' sent':'')},
        div('cb-story-row',
          div('cb-story-say',telling?h(SaidLive,{key:joined||at,at,stay:queued,gone:()=>setSeen(joined)}):
            !!words(story.say)&&group(h(LampIcon,{lit:false}),span('cb-story-words',words(story.say)))),
          offer&&!sent&&h(Undo,{key:offer.key,act:()=>takeBack(offer),gone:()=>setOffer(x=>x===offer?null:x)}),
          dirty&&!offer&&!sent&&btn(t('全撤'),clear,'cb-story-reset',{disabled:busy}),
          !sent&&btn(group(icon('check'),t(mine()?'已加入':'加入')),keep,'cb-story-keep'+(mine()?' cb-story-kept':' cb-primary'),{disabled:busy,'aria-pressed':!!mine(),title:t(mine()?'已经在要发的话里，点一下去看':'加入要发的话')}),
          close&&tool('close','关闭',close,{className:'cb-tool cb-story-x'})),
        h('div',{ref:scroller,className:'cb-story-scroll'},
          h('div',{ref:row,className:'cb-story-cards',style:{gridTemplateColumns:'repeat('+grid.cols+','+grid.w+'px)',gap:(grid.gap||24)+'px','--gap':(grid.gap||24)+'px'}},...cards)),
        dragged&&h('div',{ref:ghost,className:'cb-story-card cb-story-ghost',style:{left:drag.box.left+'px',top:drag.box.top+'px',width:drag.box.width+'px',height:drag.box.height+'px'}},
          face(dragged,false)),
        error&&h(Notice,{err:error,onClose:fail}))
    }
    // A new film: the empty stage, or the director's row of cards where the stage will be.
    function StoryVoid({film,home,talk,end,desk,setDesk}){
      const id=film.id,sid=sidOf(film)
      const [poll,tick]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        const timer=setInterval(()=>{if(!document.hidden)tick()},6000)
        return ()=>clearInterval(timer)
      },[])
      const {data:story,reload,reloadSame}=useLoad('story',{film:id})
      useEffect(()=>{if(poll)reloadSame()},[poll])
      useStoryRow(sid,id,story)
      // Keyed by the row: the director's next row (cards gone, keys changed) is drawn by a board of its own, never through the
      // last row's order.
      const board=story?.cards?.length?h(StoryBoard,{key:id+'/'+story.rev,id,sid,story,talk,saved:()=>reload()}):null
      return h(Void,{film,home,talk,end,desk,setDesk,board,more:h(CastEntry,{id,poll,sid,still:true})})
    }
    // A superseded arrangement is not sendable. Don't join the replacement on another tab's behalf.
    function useStoryRow(sid,id,story){
      useLayoutEffect(()=>{
        const c=story?.rev!=null&&chipAt(sid,'story:'+id)
        if(c&&c.r?.rev!=null&&(c.r.rev!==story.rev||c.r.id!==story.changes?.id||story.changes?.state==='sent'))
          try{takeChip(sid,'story:'+id)}catch{}
      },[sid,id,story])
    }
    // With a film: 故事 by the title opens the same row over the picture and the strip; 看片 goes back.
    // Closing only folds it: the row the board last kept opens again, not the one of the last poll.
    // Esc closes it from anywhere on the board: after the press that opened it the focus is still on 故事 in the head.
    function StoryEsc({from,close}){
      const root=useRef()
      root.current=from.current?.closest('.cb-view')
      useEsc(root,close)
      return null
    }
    function StoryEntry({id,sid,talk}){
      const {data:story,reload,reloadSame}=useLoad('story',{film:id})
      const [open,setOpen]=useState(false),me=useRef(),last=useRef(null)
      // 故事 is a thing he opened: nothing else speaks over it (21-say.js).
      useEffect(()=>{setAsking('story',!!open);return ()=>setAsking('story',false)},[open])
      useFilmPoll(reloadSame)
      // Opening the story stops every picture on the board: the director's and his cut over it (which then says so, 72-play.js).
      useEffect(()=>{if(open)(me.current?.closest('.cb-board')||me.current?.closest('.cb-view'))?.querySelectorAll('video').forEach(v=>v.pause())},[open])
      useStoryRow(sid,id,story)
      if(!story?.cards?.length)return null
      // Until a poll brings what the board kept (or once a new row comes), the board's own last word counts.
      if(last.current?.from!==story)last.current=null
      const held=last.current?.held||story
      return group(btn(group(storyIcon(),span('cb-story-word',t(open?'看片':'故事'))),()=>setOpen(!open),'cb-story-entry'+(open?' cb-on':''),
        {ref:me,'aria-pressed':open,'aria-label':t(open?'看片':'故事'),'data-tip':t(open?'回去看片子':'故事：这部片讲什么')}),
        open&&h(StoryEsc,{from:me,close:()=>setOpen(false)}),
        open&&h(StoryBoard,{key:story.rev,id,sid,story:held,talk,over:true,close:()=>setOpen(false),
          saved:changes=>{last.current={from:story,held:{...story,changes}};reload()}}))
    }
    STYLES.push(`
.cb-void:has(>.cb-story)>.cb-screen{display:none}
.cb-void .cb-tools{flex-wrap:wrap}
.cb-void>.cb-desk>.cb-tools{padding:0}
.cb-story{grid-row:2;position:relative;display:flex;flex-direction:column;min-height:0;padding:0 16px 12px}
.cb-view:has(.cb-cards-panel) .cb-story{padding-bottom:calc(var(--cb-cards-h,0px) + 12px)}
.cb-story.over{position:absolute;inset:0;z-index:6;background:var(--stage);border-radius:0 0 16px 16px;animation:cb-arrive 240ms var(--curve)}
.cb-view:has(.cb-story.over) .cb-cards-panel{bottom:0!important;z-index:7}
/* 故事 is over the picture and its tools; what waits for him is still counted on the lamp above it */
.cb-view:has(.cb-story.over) .cb-turn-row{visibility:hidden}
/* the strip under the story is not in play: its +, handles and piles do not show through */
.cb-view:has(.cb-story.over) .cb-desk :is(.cb-cut-ui,.cb-cut-slot){visibility:hidden}
.cb-story-row{display:flex;align-items:center;gap:8px;min-height:56px;flex:none}
.cb-story-say{flex:1;display:flex;align-items:center;gap:10px;min-width:0;margin-right:auto;font-size:16px;line-height:24px;font-weight:500;color:var(--ink)}
.cb-story-say .cb-bulb{flex:none;width:30px;height:32px;color:var(--sub)}
.cb-story-words{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb-view .cb-story-reset{flex:none;white-space:nowrap;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 12px;background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-view .cb-story-keep{flex:none;white-space:nowrap;gap:6px;font-size:14px}
.cb-story-keep svg{width:16px;height:16px}
.cb-view .cb-story-x{border-radius:50%;color:var(--sub);margin-right:-8px}
.cb-view .cb-story-keep.cb-story-kept{height:44px;padding:0 16px;border-radius:999px;background:var(--raise);color:var(--ink);font-weight:500}
.cb-story-scroll{flex:1;min-height:0;overflow:auto;scrollbar-width:none;display:grid;align-content:safe center;padding:12px 0 24px}
.cb-story-cards{position:relative;display:grid;justify-content:center;align-items:start}
.cb-story-card{position:relative;border-radius:12px;background:var(--raise);color:var(--ink);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;
 transition:background-color 140ms var(--curve)}
.cb-story-card:hover{background-color:var(--raise-2)}
.cb-story-card:active{cursor:grabbing}
.cb-story.sent .cb-story-card,.cb-story.sent .cb-story-card:active{cursor:default}
.cb-story.sent .cb-story-card:hover{background-color:var(--raise)}
.cb-story-pic{margin:4px 4px 0;aspect-ratio:1.08;border-radius:8px;overflow:hidden;background:var(--well)}
/* no sketch: the line is the card */
.cb-story-card.bare{display:grid;align-content:center;align-self:stretch;min-height:120px}
.cb-story-pic img{display:block;width:100%;height:100%;object-fit:cover;pointer-events:none}
.cb-story-card p{margin:12px;font-size:16px;line-height:1.5;text-wrap:balance;overflow-wrap:anywhere}
.cb-view .cb-story-del{position:absolute;top:0;right:0;width:44px;height:44px;padding:0;color:var(--ink);background:none}
.cb-story-del svg,.cb-story-add svg{box-sizing:border-box;width:28px;height:28px;padding:5px;border-radius:8px;background:rgba(22,22,24,.86);color:var(--ink)}
.cb-view .cb-story-del:not(:disabled):hover{background:none}
.cb-story-del:hover svg,.cb-story-add:hover svg{background:var(--ink);color:var(--stage)}
/* 删除 and 加一拍 come with the pointer (or the keyboard): at rest the row is the story */
@media(hover:hover){.cb-story-card:not(:hover,:focus-within)>:is(.cb-story-del,.cb-story-add){opacity:0}}
.cb-view .cb-story-add{position:absolute;z-index:1;top:calc(50% - 22px);right:calc(-22px - var(--gap,24px) / 2);width:44px;height:44px;padding:0;background:none}
.cb-story-add svg{border-radius:50%;background:var(--raise-2);box-shadow:0 0 0 2px var(--stage)}
.cb-story-beat{display:grid;place-items:center;align-self:stretch;min-height:120px;cursor:default;
 background:repeating-linear-gradient(-45deg,var(--raise),var(--raise) 6px,var(--raise-2) 6px,var(--raise-2) 8px)}
.cb-story-beat:hover{background:repeating-linear-gradient(-45deg,var(--raise),var(--raise) 6px,var(--raise-2) 6px,var(--raise-2) 8px)}
.cb-story-beaticon{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--stage);color:var(--sub)}
.cb-story-slot,.cb-story-slot:hover{background:var(--tint);outline:2px dashed var(--blue);outline-offset:-2px}
.cb-story-slot>*{visibility:hidden}
.cb-story-ghost{position:absolute;z-index:10;margin:0;pointer-events:none;cursor:grabbing;background:var(--raise-2);
 box-shadow:0 12px 26px rgba(0,0,0,.6);transform:rotate(-4deg) scale(1.05);transition:none}
.cb-view .cb-story-entry{flex:none;gap:7px;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 12px 0 9px;
 background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-story-entry svg{color:var(--sub)}
.cb-view .cb-story-entry.cb-on svg{color:var(--blue)}
@container (width < 610px){.cb-story-card p{margin:8px;font-size:14px}.cb-story{padding:0 8px 8px}}
/* On a board under 720 the entry keeps only its icon (44 to hit; the word stays its name). */
@container (width < 720px){.cb-view .cb-story-entry{width:44px;padding:0;gap:0;justify-content:center}.cb-view .cb-story-word{display:none}}
`)
