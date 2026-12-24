    // ------------------------------------------------------------------ DSH's composer, all of it behind this one file
    // Everything the board knows about DSH's input box is here: the official input (ctx.conversation.input), the two scoped
    // events, and the few marks it leaves in the page ([data-composer-input], [data-composer-chip], [data-composer-quote]).
    // The rest of the client calls the names below and never looks for itself, so a DSH that changes is mended in one place.
    //   read    chipInputOf(sid) · composerChips(sid) · chipIn(sid,source) · composerFree(sid) · composerWatch(sid,fn)
    //   write   composerPut(sid,reference) · dropChip(sid,source) · composerFill(sid,{text,references}) · composerSource(name,codec)
    //   go to   composerFocus(sid) · turnToComposer(sid,flash) · turnChatBottom()
    //   look    chipCss(source,ref) · composerBox(el) · composerFirstChip(page) · composerHands(sid) · composerHold(sid,actions)
    // The official interface comes first everywhere; what only the page can tell (where a quote sits, where the × is) is
    // marked as such. This file is read after 30-chat.js: nothing there may use these names while it loads, only when called.
    const editors=new Map()
    // A session's own input, or null: not held yet, let go, or a DSH that has no such thing.
    function chipInputOf(sid){
      try{
        const b=host.sessions.binding(sid)
        const input=b?.ctx&&host.conversation.input.for(b.ctx)
        return typeof input?.state?.subscribe==='function'?input:null
      }catch{return null}
    }
    // Every chip in it, the host's own too.
    function composerChips(sid){
      // Read while the session is being let go: nothing is there, and the next look finds it.
      try{return sid&&chipInputOf(sid)?.state.getSnapshot().occurrences||[]}catch{return []}
    }
    // Told when the session is held or let go (a cold film's input arrives late). Returns how to stop, or null.
    function composerWatch(sid,fn){
      // Without it the board still looks again whenever the director's column reports itself (wakeChipInput).
      try{return host.sessions.retainInfo?.(sid)?.subscribe?.(fn)||null}catch{return null}
    }
    // What a chip becomes when it is sent. One source per chip, for as long as the plugin lives.
    const composerSource=(name,codec)=>host.effect(()=>host.inputTriggers.registerSource({
      name,trigger:'@',order:1000,showGroupTitle:false,candidates:async()=>[],onPick:()=>undefined,codec}),'clapperboard: '+name)
    // The slot's own actions for this session's box (its caret), while the box is on the page.
    function composerHold(sid,actions){
      editors.set(sid,actions)
      return ()=>{if(editors.get(sid)===actions)editors.delete(sid)}
    }
    // One chip in at the caret's end: true only when DSH took it.
    function composerPut(sid,reference){
      const ctx=host.sessions.binding(sid)?.ctx,input=chipInputOf(sid)
      if(!ctx||!input)return false
      if(input.canInsertReferences?.()&&input.addReferences?.([reference]))return true
      const span=editors.get(sid)?.captureInsertion()
      return !!span&&ctx.bail(ctx,'slash/input-insert-reference',{reference,span:{...span,start:span.end}})===true
    }
    // A whole draft into the box: 'applied' | 'preserved' (there is a draft, it stays) | 'blocked' (sending) | 'missing' (no
    // such box, or DSH threw). Anything but 'applied': the words did not go in and are still the caller's to keep. `more` adds
    // the text after what he has there instead of leaving it out: plain text only, DSH takes no chips that way (add them one
    // by one, insertChip).
    function composerFill(sid,prompt,more){
      let took
      try{took=host.conversation.input.requestDraftInitialization(host.sessions.binding(sid),more?{prompt:prompt.text,whenDraftExists:'append'}:{prompt})}
      catch(e){console.warn('[clapperboard] draft in',e);return 'missing'}
      return took==='preserved'||took==='blocked'?took:'applied'
    }
    // Sends what stands in the box, as his press on its arrow does. False: it did not leave, and waits there for that arrow.
    // A box DSH has blocked (no model, a session that is gone) is not pressed; it says so itself.
    function composerSend(sid){
      try{
        const input=chipInputOf(sid)
        if(typeof input?.submit!=='function'||input.canInsertReferences?.()===false)return false
        input.submit('queue','click')
        const s=input.state.getSnapshot()
        return s.phase!=='plain'||!s.draft
      }catch(e){console.warn('[clapperboard] send',e);return false}
    }
    // Nothing in the box: no words, no chips, no files.
    function composerEmpty(sid){
      const s=chipInputOf(sid)?.state.getSnapshot()
      return !!s&&!s.draft&&!s.occurrences.length&&!(s.attachmentIds||[]).length
    }
    // Has this director heard a word yet? true / false as DSH has it, undefined while DSH does not know the session.
    function composerSpoken(sid){
      try{
        const s=host.sessions.binding(sid)?.session?.getSnapshot?.()
        if(s&&(s.promptAttempted||s.running||s.awaitingFirstTurn))return true
        const blank=host.sessions.list.getSnapshot().byId[sid]?.blank??(s?.openState==='open'?s.blank:undefined)
        return blank===undefined?undefined:!blank
      }catch{return undefined}
    }
    function composerSpokenWatch(sid,fn){
      const offs=[];let held=null
      const hold=()=>{
        const session=host.sessions.binding(sid)?.session
        if(session!==held){held=session;offs[0]?.();offs[0]=session?.subscribe?.(fn)}
        fn()
      }
      try{offs[1]=composerWatch(sid,hold);offs[2]=host.sessions.list?.subscribe?.(fn);hold()}catch(e){console.warn('[clapperboard] first word',e)}
      return ()=>offs.forEach(off=>off?.())
    }
    // Is there a box here we can still put things into? Not about this moment (sending, no caret): about whether DSH has it.
    function composerThere(sid){
      const input=chipInputOf(sid)
      return !!input&&(typeof input.addReferences==='function'||editors.has(sid))
    }
    // DSH's own page for this session, where its own box is. uiWorkspace is asked for once and may come later or never.
    let openChat=null,openAsked=false
    function composerReach(){
      if(openAsked||typeof host?.inject!=='function')return
      openAsked=true
      host.inject(['uiWorkspace'],scope=>{
        openChat=sid=>scope.uiWorkspace.openSession(sid)
        scope.effect?.(()=>()=>{openChat=null},'clapperboard: open chat')
      })
    }
    // ---- What he wrote that is not in the box. It is stored next to the draft (`aside`, so what he types now cannot push it
    // out) and shown over the director's column (ComposerHelp, 33-composer.js) until it is in or he puts it away.
    //   k.aside  the draft that did not go in · k.unsaved  this browser refused to store what is in the box
    const asideWatch=new Set()
    const asideTell=()=>asideWatch.forEach(f=>f())
    // Sessions where no box has turned up for a while (ComposerHelp looks). What he wrote there is only in this browser's store.
    const boxGone=new Set()
    // What he wrote that is not in the box: put aside, or only stored. {docs, words, notes: how many chips}
    function keptOut(sid){
      const gone=boxGone.has(sid),film=roomsLive.get(sid),local=gone&&film?localDraft(film,sid):null
      const docs=(gone?[local,local?.aside]:[keepers.get(sid)?.aside]).filter(draftHas)
      return {docs,words:docs.map(draftWords).filter(Boolean).join('\n'),notes:docs.reduce((n,d)=>n+d.references.length,0)}
    }
    const draftHas=doc=>!!doc&&(!!doc.text?.trim()||doc.references?.length>0)
    const draftWords=doc=>draftWithout(doc,new Set(doc.references.map(r=>r.source))).text.trim()
    const flat=text=>String(text||'').replace(/\s+/g,'')
    // Which part of `doc` the box does not hold: his words when they are not in it, and the chips that are not there.
    function draftMissing(doc,s){
      const here=draftWithout({text:s.draft,references:s.occurrences},new Set(s.occurrences.map(o=>o.source))).text
      const left=draftWithout(doc,new Set(s.occurrences.map(o=>o.source))),words=draftWords(left)
      if(words&&!flat(here).includes(flat(words)))return left
      return left.references.length?chipsDoc(left.references,ref=>clip(blockOf(parse(ref)))):null
    }
    function setAside(sid,doc){
      const k=keepers.get(sid)
      if(!k)return
      // One pile: a second thing that could not go in joins the first.
      const old=k.aside
      k.aside=!draftHas(doc)?null:old&&doc!==old?{text:old.text+'\n'+doc.text,references:[...old.references,
        ...doc.references.map(r=>({...r,offset:r.offset+old.text.length+1}))]}:doc
      k.last='';keepDraft(sid,k.input);asideTell()
    }
    // One chip that came back from the queue and could not be put in again.
    const chipAside=(sid,c)=>setAside(sid,chipsDoc([{source:c.source||chipName(c.r),ref:JSON.stringify({...c.r,label:c.label}),label:c.label}],ref=>clip(blockOf(parse(ref)))))
    function composerFocus(sid){
      // No box to put the caret in is no loss: he clicks it himself.
      try{chipInputOf(sid).focus();return true}catch{return false}
    }
    // Take one of our chips back out of the composer (and the space after it). The composer counts every chip as one
    // character; quotes are chips it does not list, so with a quote in the draft this gives up rather than guess.
    const chipIn=(sid,source)=>{
      try{return host.conversation.input.for(host.sessions.binding(sid).ctx).state.getSnapshot().occurrences.some(o=>o.source===source)}catch{return false}
    }
    // Where the chip sits in the editor's detect coordinates (text as typed, each chip / quote / decorator one slot,
    // one newline between blocks), read off the live editor DOM. Only needed when the draft holds a host quote (`>`
    // lines in clipboard text), where dropChip's clipboard-offset arithmetic below cannot fold back on its own.
    function chipDomSpan(chipEl){
      const root=chipEl?.closest?.('[data-composer-input]')
      if(!root||!root.contains(chipEl))return null
      let pos=0,start=-1,next=''
      const take=ch=>{if(start>=0&&next===''&&ch!=='')next=ch;pos+=ch.length}
      const walk=node=>{
        if(node.nodeType===3)return take(node.nodeValue||'')
        if(node.nodeType!==1)return
        if(node===chipEl){start=pos;pos+=1;return}
        if(node.hasAttribute('data-composer-chip')||node.hasAttribute('data-composer-quote'))return take('\uFFFC')
        if(node.tagName==='BR')return take('\n')
        for(const c of node.childNodes)walk(c)
      }
      let first=true
      for(const b of root.childNodes){
        if(b.nodeType===1){if(!first)take('\n');first=false;walk(b)}
        else if(b.nodeType===3)walk(b)
      }
      return start<0?null:{start,end:start+1+(next===' '?1:0)}
    }
    // 退格一下就删我们的条。宿主在每一条后面垫一个空格：光标停在那个空格之后，第一下退格只吃掉空格，第二下才删条。
    // 宿主对自己「引用的话」是一下连空格带引用一起删（它的 deleteAdjacentQuote：光标在以空格开头的文字节点第 1 位、
    // 前一个是引用），对条没有这一步；这里给我们自己的条补上同一个判法，别的一概不管：
    //   输入法正在组字、带修饰键（按词 / 按行删）、有选区、光标不在那个位置、前一个不是我们的条 → null，宿主照旧。
    // 只认出来，不拦这一下：宿主照常删掉空格，调用方随后把条拿走。纯函数（test/chip-x.test.js 跑它）。
    function chipBeforeCaret(e,sel){
      if(!e||e.key!=='Backspace'||e.isComposing||e.keyCode===229||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.defaultPrevented)return null
      if(!sel||!sel.isCollapsed)return null
      const n=sel.anchorNode
      if(!n||n.nodeType!==3||sel.anchorOffset!==1||!/^[ \u00a0]/.test(n.data||''))return null
      // 文字节点可能直接挨着条，也可能包在宿主的一层 span 里（那一层只有这一个文字节点时才往外看）。
      let prev=n.previousSibling
      if(!prev&&n.parentNode&&n.parentNode.childNodes.length===1&&!n.parentNode.hasAttribute?.('data-composer-input'))prev=n.parentNode.previousSibling
      if(!prev||prev.nodeType!==1)return null
      const source=prev.getAttribute('data-composer-chip')
      return source&&isChipXSource(source)?prev:null
    }
    function dropChip(sid,source,chipEl){
      const ctx=host?.sessions.binding(sid)?.ctx
      if(!ctx)return true
      const input=host.conversation.input.for(ctx),s=input.state.getSnapshot()
      const o=s.occurrences.find(x=>x.source===source)
      if(!o)return true
      if(s.phase!=='plain')return false
      // 带 chipEl 的是他点了 ×（手删）；不带的是程序拿走：先登记（chipsLeft 认它是 program），再自己去输入口里找这
      // 一条的元素——有宿主的「引用」时也能照位置拿走，不再放弃。
      const byHand=!!chipEl
      if(!byHand){
        chipExpected.set(source,Date.now())
        // Not on the page is fine: without a quote in the draft its place is counted from the draft instead.
        try{chipEl=[...document.querySelectorAll('[data-composer-input] [data-composer-chip]')].find(el=>el.getAttribute('data-composer-chip')===source)||null}catch{}
      }
      const out=dropChipAt(ctx,input,s,o,source,chipEl)
      if(!out&&!byHand)chipExpected.delete(source)
      return out
    }
    function dropChipAt(ctx,input,s,o,source,chipEl){
      let span
      const root=chipEl?.closest?.('[data-composer-input]')
      if(root&&(root.querySelector('[data-composer-quote]')||chipsQuoted(s))){
        // A host quote is in the draft (or a `>` line the clipboard fold cannot trust): read this chip's exact detect
        // slot off the editor DOM (the × click hands its chip element; chips / quotes / line breaks count one, a newline
        // between blocks). Callers without the element (撤回 / replace from a board) keep giving up rather than guess.
        span=chipDomSpan(chipEl)
        if(!span)return false
      }else{
        if(!chipsMovable(s))return false
        const start=o.offset-s.occurrences.filter(x=>x.offset<o.offset).reduce((n,x)=>n+x.length-1,0)
        span={start,end:start+1+(s.draft[o.offset+o.length]===' '?1:0)}
      }
      ctx.bail(ctx,'slash/input-consume-token',{guard:{kind:'span',span:{...span,draftRev:s.draftRev}}})
      return !input.state.getSnapshot().occurrences.some(x=>x.source===source)
    }
    // The composer lets a chip out only when it is idle and holds no quote (see above).
    function chipsQuoted(s){
      let rest=s.draft
      for(const x of [...s.occurrences].sort((a,b)=>b.offset-a.offset))rest=rest.slice(0,x.offset)+rest.slice(x.offset+x.length)
      return /(^|\n)>/.test(rest)
    }
    function chipsMovable(s){return s.phase==='plain'&&!chipsQuoted(s)}
    // Could one of our chips come out now? With a quote in the draft only when the chip can be found on the page.
    function composerFree(sid){
      try{
        const s=chipInputOf(sid).state.getSnapshot()
        return chipsMovable(s)||s.phase==='plain'&&!!document.querySelector('[data-composer-input] [data-composer-chip]')
      }catch{return false}
    }
    // ---- hover ×: every chip we put in the composer gets the host quote chip's own remove look (QuotePreview: a 16×16
    // button at the left edge whose 16px mark fades into the 12px close mark on hover, 120ms; touch keeps it shown)
    // without touching host code. One [data-composer-chip] is a ReferenceChip (marker/@ + label); the × is drawn out of
    // flow over that leading cell so a long, ellipsized label never squeezes it, and the click below asks the composer
    // to consume the chip's token — the same slash/input-consume-token every board's 撤回 / replacement uses, so
    // deleting by × is deleting by Backspace as far as the draft, lamp, undos and drafts behind it are concerned.
    const CHIP_X_SOURCES=/^clapperboard-(?:note|cut|ask|story|study):/
    const CHIP_X_W=16, CHIP_X_ICON_SIZE=12
    // #dsw-icon-close-outline-regular's two strokes (16 box, 1px stroke), at 12px inside the 16px slot.
    const CHIP_X_ICON="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23000' stroke-width='1.3333'%3E%3Cpath d='M2.5 2.5L13.5 13.5'/%3E%3Cpath d='M13.5 2.5L2.5 13.5'/%3E%3C/svg%3E"
    const isChipXSource=source=>CHIP_X_SOURCES.test(String(source||''))
    const chipXHit=(rect,x,y)=>x>=rect.left&&x<rect.left+CHIP_X_W&&y>=rect.top+rect.height/2-CHIP_X_W/2&&y<rect.top+rect.height/2+CHIP_X_W/2
    function chipCss(source,r){
      const pics=(r?.see||[]).slice(0,4).map(p=>new URL('api/clapperboard.'+p,document.baseURI).href)
      const sel='[data-composer-chip="'+source+'"]',lead=sel+'>span>[aria-hidden]'
      const x=sel+'>span{position:relative}'+sel+'>span::after{content:"";position:absolute;left:0;top:50%;width:'+CHIP_X_W+'px;height:'+CHIP_X_W+'px;transform:translateY(-50%);'+
        'background:var(--dsw-alias-state-business-primary);-webkit-mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;'+
        'mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;opacity:0;pointer-events:none;transition:opacity 120ms ease}'
      const dim=pics.length?'.25':'0'
      const hover='@media (hover:hover){'+sel+':hover>span::after{opacity:1}'+sel+':hover>span>[aria-hidden]{opacity:'+dim+';transition:opacity 120ms ease}}'+
        '@media (hover:none){'+sel+'>span::after{opacity:1}'+sel+'>span>[aria-hidden]{opacity:'+dim+'}}'
      if(!pics.length)return x+hover
      const layer=(p,i)=>'url("'+p+'") '+(pics.length<2?'center/cover':(i%2*16)+'px '+(pics.length<3?4.5:Math.floor(i/2)*9)+'px/16px 9px')+' no-repeat'
      return lead+'{font-size:0;color:transparent;flex:none;width:32px;height:18px;align-self:center;'+
        'border-radius:4px;margin-right:2px;background:'+pics.map(layer).join(',')+',var(--dsw-alias-bg-presentation-stage)}'+x+hover
    }
    // The × on one of our chips: only the 16×16 box at its leading cell (where the × is drawn) counts; pointerdown
    // is held off the editor so the caret/selection does not move, and the click rides dropChip with the chip element
    // (so it can find the span even when a host quote is in the draft). What follows is the composer's own change,
    // exactly what a Backspace removal leaves behind.
    function composerHands(sessionId){
      function targetOf(e){
        const t=e.target instanceof Element?e.target:null,chip=t?.closest?.('[data-composer-chip]')
        if(!chip)return null
        const source=chip.getAttribute('data-composer-chip')
        if(!isChipXSource(source))return null
        const inner=chip.firstElementChild
        return inner instanceof Element&&chipXHit(inner.getBoundingClientRect(),e.clientX,e.clientY)?{chip,source}:null
      }
      function down(e){if(targetOf(e)){e.preventDefault();e.stopPropagation()}}
      function click(e){const hit=targetOf(e);if(!hit)return;e.preventDefault();e.stopPropagation();try{dropChip(sessionId,hit.source,hit.chip)}catch(err){console.warn('[clapperboard] chip x',err)}}
      // 退格一下就删（见 chipBeforeCaret）：宿主照常吃掉条后面那个空格，这里紧跟着把条拿走——和点 × 同一条路。
      function key(e){
        const chip=chipBeforeCaret(e,document.getSelection())
        if(!chip||!chip.closest?.('[data-composer-input]'))return
        const source=chip.getAttribute('data-composer-chip')
        setTimeout(()=>{try{if(chip.isConnected)dropChip(sessionId,source,chip)}catch(err){console.warn('[clapperboard] chip backspace',err)}},0)
      }
      document.addEventListener('pointerdown',down,true)
      document.addEventListener('click',click,true)
      document.addEventListener('keydown',key,true)
      return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true)}
    }
    // Where the box stands on the page, from anything inside it.
    function composerBox(from){
      let el=from,box=null
      while(el&&!(box=el.querySelector?.('[data-composer-input]')))el=el.parentElement
      return (box?.closest('form')||box?.parentElement||box)?.getBoundingClientRect()
    }
    const composerFirstChip=page=>page.querySelector('[data-composer-input] [data-composer-chip]')
    // The caret into his box; with `flash`, the send button blinks (never pressed for him): the last button of that block.
    function turnToComposer(sid,flash){
      if(flash)revealChat(sid)   // his column may be folded or a closed drawer
      composerFocus(sid)
      if(!flash)return
      // Only a hint: without the button in sight the caret is already where he types.
      try{
        const box=document.querySelector('.cb-page .cb-chat [data-composer-input]')
        let el=box
        for(let i=0;i<6&&el&&el.querySelectorAll('button').length<2;i++)el=el.parentElement
        const send=el&&[...el.querySelectorAll('button')].filter(b=>b.offsetWidth>0).pop()
        send?.animate?.([{boxShadow:'0 0 0 0 rgba(77,107,254,.9)'},{boxShadow:'0 0 0 9px rgba(77,107,254,0)'}],{duration:650,iterations:3,easing:'ease-out'})
      }catch{}
    }
    // The conversation down to its newest word: whichever of the host's layers scrolls.
    function turnChatBottom(){
      try{
        for(const el of document.querySelectorAll('.cb-page .cb-chat *')){
          if(el.scrollHeight>el.clientHeight+40&&/(auto|scroll)/.test(getComputedStyle(el).overflowY))el.scrollTo({top:el.scrollHeight,behavior:'smooth'})
        }
      }catch{}   // he can scroll
    }
