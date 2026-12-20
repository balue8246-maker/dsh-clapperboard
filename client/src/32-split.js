    // ------------------------------------------------------------------ three columns: films | board | director
    // Two 8-wide edges. Past a column's least width by 48 it folds (dragging back brings it out again); dragging the films
    // edge past the board's least width folds the board and the films are the whole library. Double click: default width.
    // What is open and how wide lives here and in localStorage. While an edge moves only CSS variables on the shell change;
    // React hears about it only when something folds or unfolds.
    const SPLIT_KEY='cb-split-layout',SPLIT_GAP=8,RAIL_MIN=200,RAIL_DEF=248,RAIL_WALL=440,BOARD_MIN=480,BOARD_LEAST=BOARD_MIN+16,CHAT_MIN=320,SPLIT_SNAP=48,SPLIT_NARROW=768
    // The board's least width is its stage's: 480 inside, so the picture's own narrow rules (the lamp's bubble, the head) start
    // below it; the board's padding (4 + 12 at most) comes on top.
    const lay={railOpen:true,railW:RAIL_DEF,chatOpen:true,chatW:0,boardOpen:true,back:0,focus:false,pin:false,drawer:false,hostByUs:false,before:null,hold:0}
    try{const v=JSON.parse(localStorage.getItem(SPLIT_KEY)||'{}');for(const k of ['railOpen','railW','chatOpen','chatW','boardOpen','back'])if(k in v)lay[k]=v[k]}catch{}
    const saveLay=()=>{try{localStorage.setItem(SPLIT_KEY,JSON.stringify({railOpen:lay.railOpen,railW:lay.railW,chatOpen:lay.chatOpen,chatW:lay.chatW,boardOpen:lay.boardOpen,back:lay.back}))}catch{}}
    // Narrowing: the films give way first (down to their least width, then they fold), then the director down to its least
    // width, then it becomes a drawer over the board. A films column he has just opened is not pushed away until the window
    // changes size again. Under 768 the board and the director take turns, as before.
    function arrange(avail,film,chatHere){
      const narrow=avail<SPLIT_NARROW,focus=!!film&&lay.focus,lib=!film||!lay.boardOpen,chatOn=!!film&&chatHere&&!focus&&lay.chatOpen
      const chatW=Math.round(lay.chatW>=CHAT_MIN?lay.chatW:limit(avail*.31,CHAT_MIN,440))
      if(narrow)return {avail,narrow,focus,lib,chatOn,rail:lib?avail:0,chat:0,drawer:false,wall:lib}
      if(lib){const chat=chatOn?chatW:0;return {avail,narrow,focus,lib,chatOn,rail:Math.max(RAIL_MIN,avail-SPLIT_GAP-chat),chat,drawer:false,wall:true}}
      let rail=!focus&&lay.railOpen?lay.railW:0,chat=chatOn?chatW:0,drawer=false
      const s1=focus?0:SPLIT_GAP,free=()=>avail-s1-(drawer||focus||!chatHere?0:SPLIT_GAP)-rail-(drawer?0:chat)
      // The films column is open until he folds it: 新片, 模型 and 怎么用 live there, and three first-time users could not find
      // 新片 behind the folded column's wordless switch. It gives way only when the board would go under its least width.
      if(free()<BOARD_LEAST&&rail&&!lay.pin){rail=Math.max(RAIL_MIN,rail-(BOARD_LEAST-free()));if(free()<BOARD_LEAST)rail=0}
      if(free()<BOARD_LEAST&&chat)chat=Math.max(CHAT_MIN,chat-(BOARD_LEAST-free()))
      if(free()<BOARD_LEAST&&chat)drawer=true
      if(free()<BOARD_LEAST&&rail){rail=Math.max(RAIL_MIN,rail-(BOARD_LEAST-free()));if(free()<BOARD_LEAST)rail=0}
      return {avail,narrow,focus,lib,chatOn,rail,chat:drawer?Math.min(chatW,400):chat,drawer,wall:rail>=RAIL_WALL}
    }
    // Columns of the wall: none narrower than 220.
    const railCols=E=>Math.max(2,Math.floor((E.rail-12-32+16)/(220+16)))
    const splitClass=(E,film)=>'cb-split-root'+(E.narrow?' cb-split-narrow':'')+(E.lib?' cb-split-lib':'')+(!film?' cb-split-none':'')+
      (E.focus?' cb-split-focus':'')+(!E.rail&&!E.lib?' cb-split-norail':'')+(!E.chatOn?' cb-split-nochat':'')+
      (E.drawer?' cb-split-drawer':'')+(E.drawer&&lay.drawer?' cb-split-open':'')+(E.wall?' cb-split-wall':'')
    const splitVars=E=>({'--cb-rail-w':E.rail+'px','--cb-chat-w':E.chat+'px','--cb-rail-cols':railCols(E)})
    const glyph=(...paths)=>h('svg',{width:22,height:22,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round'},...paths)
    const railGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M9.5 4.5v15'}),
      h('path',{className:'cb-split-fill',d:'M3.5 7.5a3 3 0 0 1 3-3h3v15h-3a3 3 0 0 1-3-3z',fill:'currentColor',stroke:'none'}),
      h('path',{d:'M5.8 8.6h1.6M5.8 12h1.6M5.8 15.4h1.6',strokeWidth:1.6}))
    const chatGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M14.5 4.5v15'}))
    const focusGlyph=on=>glyph(h('path',{d:on?'M3.5 5v14M20.5 5v14M6.5 12h3.6M7.9 9.6l2.4 2.4-2.4 2.4M17.5 12h-3.6M16.1 9.6l-2.4 2.4 2.4 2.4':
      'M3.5 5v14M20.5 5v14M10.4 12H6.6M8.9 9.6L6.5 12l2.4 2.4M13.6 12h3.8M15.1 9.6l2.4 2.4-2.4 2.4'}))
    const lastFilmKey=SPLIT_KEY+'.film'
    function Shell({slot}){
      const films=useFilms(),root=useRef(),sig=useRef(''),[,paint]=React.useReducer(n=>n+1,0)
      const [width,setWidth]=useState(0),[pick,setPick]=useState(()=>{try{return localStorage.getItem(lastFilmKey)}catch{return null}})
      const live=(films||[]).filter(f=>f.state!=='archived')
      // The director column also owns its empty state. Switching to a migrated
      // film must not make the whole board jump or silently create a session.
      const film=live.find(f=>f.id===pick)||live[0]||null,chatHere=!!(film&&slot)
      const E=arrange(width,film,chatHere)
      sig.current=splitClass(E,film)
      useLayoutEffect(()=>{
        const el=root.current
        setWidth(el.clientWidth)
        // A new window size: what he opened by hand may be pushed aside again (not when the size changed because we just
        // gave the host its sidebar back, leaving focus).
        const ro=new ResizeObserver(()=>{if(performance.now()>lay.hold)lay.pin=false;setWidth(el.clientWidth)})
        ro.observe(el)
        return ()=>{ro.disconnect();if(lay.focus){lay.focus=false;if(lay.hostByUs){lay.hostByUs=false;try{host.layout.toggleSidebar()}catch{}}}}
      },[])
      // Only the editor may discard its draft. Also lock the edge and the narrow switch:
      // folding the board into an inert library would hide the only way back.
      useLayoutEffect(()=>{
        const el=root.current,board=el.querySelector('.cb-board'),rail=el.querySelector('.cb-rail')
        if(!board)return
        function lock(on){
          if(rail.inert===on)return
          if(on)setPick(film.id) // Pin a fallback selection before a pending 新片 can reorder the list.
          el.querySelectorAll(':scope>.cb-rail,:scope>.cb-split-bar,.cb-split-railbtn').forEach(n=>{n.inert=on})
        }
        const sync=()=>lock(!!board.querySelector('.cb-local[data-cb-guard]'))
        const watch=new MutationObserver(sync)
        watch.observe(board,{subtree:true,childList:true,attributeFilter:['data-cb-guard']})
        sync()
        return ()=>{watch.disconnect();lock(false)}
      },[film?.id])
      // Folding the board: the film stops where it is.
      const pause=()=>root.current?.querySelectorAll('.cb-board video').forEach(v=>v.pause())
      // While an edge moves: write the variables straight onto the shell; re-render only when the set of folds changes.
      function apply(){
        const el=root.current
        if(!el)return
        const next=arrange(el.clientWidth,film,chatHere)
        for(const [k,v] of Object.entries(splitVars(next)))el.style.setProperty(k,String(v))
        if(splitClass(next,film)!==sig.current){if(next.lib)pause();paint()}
      }
      function commit(){saveLay();paint()}
      function open(f){
        if(root.current?.querySelector('.cb-rail')?.inert)return
        setPick(f?.id||null)
        try{f?localStorage.setItem(lastFilmKey,f.id):localStorage.removeItem(lastFilmKey)}catch{}
        if(f&&!lay.boardOpen){lay.boardOpen=true;lay.railW=limit(lay.back||RAIL_DEF,RAIL_MIN,RAIL_DEF*2);saveLay()}
        paint()
      }
      function hostSide(close){
        // The host's own sidebar can only be toggled, not read: fold it only when it is open, unfold it only if we folded it.
        if(close){
          const page=root.current?.closest('.cb-page')
          if(page&&page.getBoundingClientRect().left>120){try{host.layout.toggleSidebar();lay.hostByUs=true}catch(e){console.warn('[clapperboard] sidebar',e)}}
        }else if(lay.hostByUs){lay.hostByUs=false;try{host.layout.toggleSidebar()}catch(e){console.warn('[clapperboard] sidebar',e)}}
      }
      // Leaving focus puts the columns back as they were before it: a films column that showed shows again, even where the
      // board would rather have it folded (he had it open).
      function leaveFocus(){
        lay.focus=false;hostSide(false)
        const was=lay.before||{}
        if('railOpen' in was){lay.railOpen=was.railOpen;lay.pin=was.pin;lay.hold=performance.now()+1500}
      }
      function toggleFocus(){
        if(lay.focus)leaveFocus()
        else{lay.before={railOpen:lay.railOpen,pin:!!E.rail&&!E.lib};lay.focus=true;hostSide(true)}
        lay.drawer=false
        paint()
      }
      function toggleRail(){
        if(lay.focus){leaveFocus();lay.railOpen=true;lay.pin=true}
        else if(E.narrow){if(E.lib){if(film)lay.boardOpen=true}else{pause();lay.back=lay.railW;lay.boardOpen=false}}
        else if(E.rail&&!E.lib){lay.railOpen=false;lay.pin=false}
        else{lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_MIN&&lay.railW<4000))lay.railW=RAIL_DEF}
        commit()
      }
      function openChat(){
        if(lay.focus)leaveFocus()
        if(E.drawer&&lay.chatOpen)lay.drawer=!lay.drawer
        // Unfolded: a column where there is room, else an open drawer, by the layout it unfolds into (not the one before,
        // which had no director in it). A column stays a column; the window narrowing later turns it into a closed drawer.
        else{lay.chatOpen=true;lay.drawer=arrange(root.current?.clientWidth??width,film,chatHere).drawer}
        commit()
      }
      // 「开第一部片」 on the first screen: the films column (where 新片 is) comes out, whatever was folded.
      function showRail(){
        if(lay.focus)leaveFocus()
        if(E.narrow){if(!E.lib){pause();lay.back=lay.railW;lay.boardOpen=false}}
        else if(!E.lib){lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_MIN&&lay.railW<4000))lay.railW=RAIL_DEF}
        commit()
      }
      // The board asks for the director (a chip just went in): show it if it is folded or a closed drawer.
      function showChat(){if(lay.focus||!E.chatOn||E.drawer&&!lay.drawer)openChat()}
      function drag(which){
        return e=>{
          if(e.button!==0)return
          e.preventDefault()
          const el=root.current,bar=e.currentTarget,x0=e.clientX,E0=arrange(el.clientWidth,film,chatHere)
          const r0=E0.rail,c0=E0.chatOn&&!E0.drawer?E0.chat:0,s=SPLIT_GAP*(chatHere&&!E0.lib?2:1)
          try{bar.setPointerCapture(e.pointerId)}catch{}
          bar.classList.add('on');el.classList.add('cb-split-dragging')
          function move(ev){
            const dx=ev.clientX-x0
            if(which===1){
              // Widening, the films stop at the board's least width; only a pull well past it (three snaps on, and past
              // where the films would be a wall) folds the board into the whole library.
              const raw=r0+dx,maxRail=E0.avail-s-c0-BOARD_LEAST
              if(raw<RAIL_MIN-SPLIT_SNAP){lay.railOpen=false;lay.boardOpen=true;if(r0>=RAIL_MIN&&!E0.lib)lay.railW=r0}
              else if(raw>Math.max(maxRail+SPLIT_SNAP*3,RAIL_WALL+SPLIT_SNAP)&&film){if(!E0.lib)lay.back=Math.max(RAIL_MIN,Math.min(maxRail,r0||RAIL_DEF));lay.railOpen=true;lay.boardOpen=false}
              else{lay.railOpen=true;lay.pin=true;lay.boardOpen=true;lay.railW=Math.round(limit(raw,RAIL_MIN,Math.max(RAIL_MIN,maxRail)))}
            }else{
              const raw=c0-dx,maxChat=E0.avail-s-(E0.lib?RAIL_MIN:(E0.rail||0)+BOARD_LEAST)
              if(raw<CHAT_MIN-SPLIT_SNAP){lay.chatOpen=false;if(c0>=CHAT_MIN)lay.chatW=c0}
              else{lay.chatOpen=true;lay.chatW=Math.round(limit(raw,CHAT_MIN,Math.max(CHAT_MIN,maxChat)))}
            }
            apply()
          }
          function up(){
            bar.classList.remove('on');el.classList.remove('cb-split-dragging')
            bar.removeEventListener('pointermove',move);bar.removeEventListener('pointerup',up);bar.removeEventListener('pointercancel',up)
            commit()
          }
          bar.addEventListener('pointermove',move);bar.addEventListener('pointerup',up);bar.addEventListener('pointercancel',up)
        }
      }
      function reset(which){
        if(which===1){lay.railOpen=true;lay.boardOpen=true;lay.railW=RAIL_DEF}else{lay.chatOpen=true;lay.chatW=0}
        commit()
      }
      const edge=which=>h('div',{className:'cb-split-bar'+(which===2?' cb-split-chatbar':''),onPointerDown:drag(which),onDoubleClick:()=>reset(which),'aria-hidden':true})
      const bar={
        rail:btn(railGlyph(),toggleRail,'cb-tool cb-split-railbtn',{...tip('我的片子','right'),'aria-expanded':!!(E.rail||E.lib)}),
        focus:btn(E.focus?group(focusGlyph(true),span('cb-split-focusword',t('退出专注'))):focusGlyph(false),toggleFocus,'cb-tool cb-split-focusbtn',{...tip(E.focus?'回到平常的样子':'只看片子，收起两边','left'),'aria-label':t(E.focus?'退出专注':'专注：只看片子，收起两边'),'aria-pressed':E.focus}),
        chat:btn(chatGlyph(),openChat,'cb-tool cb-split-chatbtn',tip('和导演说话','left'))
      }
      return h('div',{ref:root,className:sig.current,style:splitVars(E),onPointerDown:e=>{
        if(E.drawer&&lay.drawer&&!e.target.closest('.cb-chat,.cb-split-chatbtn')){lay.drawer=false;paint()}
      }},h(Rail,{films,film,open,lib:E.lib}),edge(1),
        film&&h(Room,{key:film.id,film,slot,shell:{bar,gap:edge(2),showChat,narrow:E.narrow}}),
        h(FirstRun,{films,film,E,showRail}))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-split-root{--cb-split-line:color-mix(in oklab,var(--dsw-alias-label-primary) 40%,var(--dsw-alias-bg-base));
  display:flex;width:100%;height:100%;min-height:0;position:relative}
 .cb-split-root>.cb-room{flex:1 1 0;width:auto;position:relative}
 .cb-split-bar{flex:none;width:8px;min-width:8px;position:relative;cursor:col-resize;touch-action:none;z-index:6}
 .cb-split-bar::after{content:'';position:absolute;top:12px;bottom:12px;left:3px;width:2px;border-radius:1px;background:var(--cb-split-line);
  opacity:0;transition:opacity 140ms var(--curve)}
 .cb-split-bar:hover::after{opacity:1}
 .cb-split-bar.on::after{background:var(--accent);opacity:1}
 .cb-split-chatbar::before{content:'';position:absolute;top:0;bottom:0;left:3.5px;width:1px;background:var(--edge)}
 .cb-split-chatbar::after{top:0;bottom:0}
 .cb-split-nochat .cb-split-chatbar::before{display:none}
 :is(.cb-split-focus,.cb-split-narrow,.cb-split-none) .cb-split-bar,:is(.cb-split-drawer,.cb-split-lib) .cb-split-chatbar{display:none}
 .cb-split-dragging,.cb-split-dragging *{cursor:col-resize!important;user-select:none!important}
 .cb-split-dragging .cb-chat{pointer-events:none}
 .cb-split-root:not(.cb-split-narrow) .cb-board{padding:12px 8px 12px 4px}
 .cb-split-nochat:not(.cb-split-narrow) .cb-board{padding-right:4px}
 :is(.cb-split-drawer,.cb-split-focus) .cb-board{padding-right:12px!important}
 .cb-split-focus .cb-board{padding-left:12px}
 .cb-split-root:not(.cb-split-narrow) .cb-chat{width:var(--cb-chat-w);border-left:0}
 .cb-split-nochat:not(.cb-split-narrow,.cb-split-drawer) .cb-chat{display:none}
 .cb-split-drawer .cb-chat{position:absolute;top:0;right:0;bottom:0;z-index:40;background:var(--paper);border-left:1px solid var(--edge);
  box-shadow:var(--shadow);transform:translateX(102%);transition:transform 240ms var(--curve)}
 .cb-split-open .cb-chat{transform:none}
 .cb-split-lib>.cb-room{flex:none}
 .cb-split-lib>.cb-room>:is(.cb-board,.cb-tabs){display:none}
 .cb-split-narrow:not(.cb-split-lib) .cb-rail,.cb-split-narrow.cb-split-lib>.cb-room{display:none}
 .cb-split-norail .cb-rail{display:none}
 .cb-rail[inert],.cb-split-railbtn[inert]{opacity:.4}
 .cb-split-railbtn .cb-split-fill{opacity:0;transition:opacity 140ms var(--curve)}
 .cb-split-railbtn[aria-expanded=true] .cb-split-fill{opacity:.45}
 .cb-split-chatbtn{display:none}
 .cb-split-nochat:not(.cb-split-narrow) .cb-split-chatbtn,.cb-split-drawer:not(.cb-split-open) .cb-split-chatbtn{display:inline-flex}
 .cb-split-narrow .cb-split-focusbtn{display:none}
 .cb-head :is(.cb-split-railbtn,.cb-split-focusbtn,.cb-split-chatbtn){border-radius:50%;corner-shape:round;color:var(--sub)}
 .cb-head :is(.cb-split-railbtn,.cb-split-focusbtn,.cb-split-chatbtn):hover{color:var(--ink)}
 .cb-split-focusbtn[aria-pressed=true]{color:var(--blue)}
}
/* The head in a narrow board column: the title never goes to nothing; under 640 the version keeps its cover and arrow; under
   520 the head closes up, and with the director folded focus steps aside (folding the films column does the same there). */
.cb-view .cb-head>.cut{min-width:2.2em}
@container (width < 640px){.cb-view .cb-head .cb-version .cut{display:none}}
@container (width < 520px){
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head{gap:8px;padding:0 6px 0 14px}
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head .cb-version{gap:4px;padding:0 6px 0 4px}
 .cb-split-nochat:not(.cb-split-narrow) .cb-view .cb-head .cb-split-focusbtn{display:none}
}
`)
