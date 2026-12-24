    // ------------------------------------------------------------------ three columns: films | board | director
    // Two 8-wide edges. Past a column's least width by 48 it folds (dragging back brings it out again); dragging the films
    // edge past the board's least width folds the board and the films are the whole library. Double click: default width.
    // What is open and how wide lives here and in localStorage. While an edge moves only CSS variables on the shell change;
    // React hears about it only when something folds or unfolds.
    // The films column stands slim by default (a cover and its name under it, 新片 / 模型 / 怎么用 in words): the picture gets
    // the width. 我的片子 in the head opens it to a list with dates and folds it back to slim; only a drag puts it away.
    Object.assign(en,{'这部片没打开':'This film did not open','和导演说话，还有 {n} 条没发':'Talk to the director, {n} not sent yet','这个会话没有片子':'No film in this chat','打开看片板':'Open Clapperboard'})
    Object.assign(zh,{'这部片没打开':'这部片没打开','和导演说话，还有 {n} 条没发':'和导演说话，还有 {n} 条没发','这个会话没有片子':'这个会话没有片子','打开看片板':'打开看片板'})
    const SPLIT_KEY='cb-split-layout',SPLIT_GAP=8,RAIL_SLIM=100,RAIL_MIN=200,RAIL_WIDE=248,RAIL_DEF=RAIL_SLIM,RAIL_WALL=440,BOARD_MIN=480,BOARD_LEAST=BOARD_MIN+16,CHAT_MIN=320,SPLIT_SNAP=48,SPLIT_NARROW=768
    // Tight: beside the director's column at its least there is no room for the slim films column and a picture 596 wide.
    const PICTURE_FULL=596,SPLIT_COLUMNS=SPLIT_GAP*2+CHAT_MIN,SPLIT_TIGHT=RAIL_SLIM+SPLIT_COLUMNS+PICTURE_FULL+12
    // The board's least width is its stage's: 480 inside, so the picture's own narrow rules (the lamp's bubble, the head) start
    // below it; the board's padding (4 + 12 at most) comes on top.
    const lay={railOpen:true,railW:RAIL_DEF,chatOpen:true,chatW:0,boardOpen:true,back:0,keep:false,focus:false,pin:false,drawer:false,hostByUs:false,before:null,hold:0,asked:null}
    // 248 was the default before the slim column and was saved with any other change: it is not a width he chose.
    try{const v=JSON.parse(localStorage.getItem(SPLIT_KEY)||'{}');for(const k of ['railOpen','railW','chatOpen','chatW','boardOpen','back','keep'])if(k in v)lay[k]=v[k];if(!v.slim&&lay.railW===RAIL_WIDE)lay.railW=RAIL_DEF}catch{}   // unreadable: the default widths
    const saveLay=()=>{try{localStorage.setItem(SPLIT_KEY,JSON.stringify({slim:1,railOpen:lay.railOpen,railW:lay.railW,chatOpen:lay.chatOpen,chatW:lay.chatW,boardOpen:lay.boardOpen,back:lay.back,keep:lay.keep}))}catch{}}   // not stored: only the widths start over next time
    // A width of the films column: slim, or a list no narrower than its least.
    const railFit=(w,max=Infinity)=>w<RAIL_MIN||max<RAIL_MIN?RAIL_SLIM:Math.round(Math.min(w,max))
    // Narrowing: the films give way first (down to their least width, then they fold), then the director down to its least
    // width, then it becomes a drawer over the board. A films column he has just opened is not pushed away until the window
    // changes size again. Under 768 the board and the director take turns, as before.
    // In a tight window the slim column is away while the director's column stands, so the picture keeps its width; it is back
    // the moment the director's column goes or the window widens. 我的片子 brings it out there too, slim, and then it stays out
    // in tight windows until he puts it away (`keep`); meanwhile the director is a drawer, so it is not the picture that pays
    // for it. Where the director is a drawer over the board the films are away whether
    // it is open or closed: the picture has all the width there is, and opening and closing it moves nothing.
    // One box to type in, never two. While the director of a film without a cut has not heard a word, that is the start box in
    // the middle (34-start.js) and his column is away; from the first word on it is his, and the column is out. His column also
    // comes out when he asks for it (`asked`) or when something already waits in its box.
    function startsHere(film){
      const sid=film&&sidOf(film)
      if(!film||film.latest)return false
      if(!sid)return true
      return !film.work&&!film.director?.stopped&&composerSpoken(sid)!==true&&(lay.tabs||lay.asked!==film.id)&&!pendingCount(film.id)
    }
    function useStartsHere(film){
      const [,look]=React.useReducer(n=>n+1,0),sid=film&&!film.latest?sidOf(film):null
      useEffect(()=>{
        if(!sid)return
        const off=composerSpokenWatch(sid,look),quiet=onPending(look)
        return ()=>{off();quiet()}
      },[sid])
      return startsHere(film)
    }
    function arrange(avail,film,chatHere,first){
      const narrow=avail<SPLIT_NARROW,focus=!!film&&lay.focus,lib=!film||!lay.boardOpen,chatOn=!!film&&chatHere&&!focus&&lay.chatOpen&&!first
      const chatW=Math.round(lay.chatW>=CHAT_MIN?lay.chatW:limit(avail*.28,CHAT_MIN,420))
      if(narrow)return {avail,narrow,focus,lib,chatOn,rail:lib?avail:0,chat:0,drawer:false,wall:lib}
      if(lib){const chat=chatOn?chatW:0;return {avail,narrow,focus,lib,chatOn,rail:Math.max(RAIL_MIN,avail-SPLIT_GAP-chat),chat,drawer:false,wall:true}}
      let rail=!focus&&lay.railOpen?lay.railW:0,chat=chatOn?chatW:0
      const tight=chatHere&&!focus&&avail<SPLIT_TIGHT&&(chatOn||avail<SPLIT_COLUMNS+BOARD_LEAST),mine=lay.railOpen&&(lay.keep||lay.pin)
      let drawer=tight&&mine&&chatOn
      if(tight)rail=mine?RAIL_SLIM:0
      const s1=focus?0:SPLIT_GAP,free=()=>avail-s1-(drawer||focus||!chatHere?0:SPLIT_GAP)-rail-(drawer?0:chat)
      // The films column is there until he puts it away: 新片, 模型 and 怎么用 live there, and three first-time users could not
      // find 新片 behind the folded column's wordless switch. It gives way only when the board would go under its least width:
      // first down to slim, then altogether.
      const giveWay=()=>{if(rail>RAIL_SLIM)rail=railFit(rail-(BOARD_LEAST-free()));if(free()<BOARD_LEAST)rail=0}
      if(free()<BOARD_LEAST&&rail&&!lay.pin)giveWay()
      if(free()<BOARD_LEAST&&chat)chat=Math.max(CHAT_MIN,chat-(BOARD_LEAST-free()))
      if(free()<BOARD_LEAST&&chat)drawer=true
      if(free()<BOARD_LEAST&&rail)giveWay()
      return {avail,narrow,tight,focus,lib,chatOn,rail,chat:drawer?Math.min(chatW,400):chat,drawer,wall:rail>=RAIL_WALL,alone:!chatHere,first:!!first&&chatHere}
    }
    // 我的片子 pressed: slim to list and back; in a tight window, away to slim and back (a list has no room there, and the width
    // he gave it in a wide window is left as it is).
    function flipRail(E){
      if(E.tight){const on=!E.rail;lay.keep=lay.pin=on;if(on)lay.railOpen=true}
      else if(E.rail>RAIL_SLIM&&!E.lib){lay.railW=RAIL_SLIM;lay.pin=false}
      else{lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_MIN&&lay.railW<4000))lay.railW=RAIL_WIDE}
    }
    // The films edge pulled to `raw`. E0 and `was` are the layout and what he had chosen when the pull began.
    function pullRail(raw,E0,maxRail,was,film){
      const r0=E0.rail
      // Widening, the films stop at the board's least width; only a pull well past it (three snaps on, and past
      // where the films would be a wall) folds the board into the whole library.
      if(raw<RAIL_SLIM-SPLIT_SNAP){
        // Away by his hand only if it was there: a touch on the edge of a column that had given way by itself puts nothing away.
        if(r0){lay.railOpen=lay.keep=false}else Object.assign(lay,was)
        lay.boardOpen=true;if(r0>=RAIL_SLIM&&!E0.lib&&!E0.tight)lay.railW=r0
      }
      else if(raw>Math.max(maxRail+SPLIT_SNAP*3,RAIL_WALL+SPLIT_SNAP)&&film){if(!E0.lib)lay.back=E0.tight?was.railW:railFit(r0||RAIL_DEF,maxRail);lay.railOpen=true;lay.boardOpen=false}
      // Between slim and a list there is nothing to read: half way across it snaps to the nearer one.
      else{
        lay.railOpen=true;lay.pin=true;lay.boardOpen=true
        if(E0.tight)lay.keep=true
        else lay.railW=raw<(RAIL_SLIM+RAIL_MIN)/2?RAIL_SLIM:railFit(Math.max(raw,RAIL_MIN),maxRail)
      }
    }
    // The director's edge pulled to `raw`. Folding it is not choosing a width: what he had chosen (or nothing) stays, or the
    // width of a wide window would come along into a tight one and take it from the picture.
    function pullChat(raw,maxChat,was){
      if(raw<CHAT_MIN-SPLIT_SNAP){lay.chatOpen=false;lay.asked=null;lay.chatW=was.chatW}
      else{lay.chatOpen=true;lay.chatW=Math.round(limit(raw,CHAT_MIN,Math.max(CHAT_MIN,maxChat)))}
    }
    // Columns of the wall: none narrower than 220.
    const railCols=E=>Math.max(2,Math.floor((E.rail-12-32+16)/(220+16)))
    const splitClass=(E,film)=>'cb-split-root'+(E.narrow?' cb-split-narrow':'')+(E.lib?' cb-split-lib':'')+(!film?' cb-split-none':'')+
      (E.focus?' cb-split-focus':'')+(!E.rail&&!E.lib?' cb-split-norail':'')+(!E.chatOn?' cb-split-nochat':'')+
      (E.drawer?' cb-split-drawer':'')+(E.drawer&&lay.drawer?' cb-split-open':'')+(E.wall?' cb-split-wall':'')+(E.rail===RAIL_SLIM&&!E.lib?' cb-split-slim':'')+(E.alone?' cb-split-alone':'')+(E.first?' cb-split-first':'')
    const splitVars=E=>({'--cb-rail-w':E.rail+'px','--cb-chat-w':E.chat+'px','--cb-rail-cols':railCols(E)})
    const glyph=(...paths)=>h('svg',{width:22,height:22,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round'},...paths)
    const railGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M9.5 4.5v15'}),
      h('path',{className:'cb-split-fill',d:'M3.5 7.5a3 3 0 0 1 3-3h3v15h-3a3 3 0 0 1-3-3z',fill:'currentColor',stroke:'none'}),
      h('path',{d:'M5.8 8.6h1.6M5.8 12h1.6M5.8 15.4h1.6',strokeWidth:1.6}))
    const chatGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M14.5 4.5v15'}))
    // The way to the director while his column is away: what he wrote and has not sent is in there, out of sight, so the button
    // says how many. The 现在 line says it in words, but the director's bar can lie over that line.
    function ChatSwitch({film,open}){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(bump),[])
      const n=film?pendingCount(film):0
      return btn(group(chatGlyph(),n>0&&h('b',{className:'cb-split-owed','aria-hidden':true},n)),open,'cb-tool cb-split-chatbtn',
        n>0?tipOf(t('和导演说话，还有 {n} 条没发').replace('{n}',n),'left'):tip('和导演说话','left'))
    }
    const lastFilmKey=SPLIT_KEY+'.film'
    // A film that cannot be drawn takes only its own place: the films column stands, so he can open another, and 再试一次
    // asks for this one again from the start. Key it by the film. `turned` hears that what stands here was swapped.
    class FilmGuard extends React.Component{
      constructor(props){super(props);this.state={down:false}}
      static getDerivedStateFromError(){return {down:true}}
      componentDidCatch(e){console.error('[clapperboard] film',e);this.props.turned?.()}
      render(){
        const {children,home,turned}=this.props
        return !this.state.down?children:div('cb-room',div('cb-board',home&&div('cb-head',home),
          div('cb-nofilm',h('p',{role:'alert'},t('这部片没打开')),btn(t('再试一次'),()=>this.setState({down:false},turned),'cb-nofilm-act'))))
      }
    }
    function Shell({slot}){
      const films=useFilms(),root=useRef(),sig=useRef(''),[,paint]=React.useReducer(n=>n+1,0),[turns,turned]=React.useReducer(n=>n+1,0)
      const [width,setWidth]=useState(0),[pick,setPick]=useState(()=>{try{return localStorage.getItem(lastFilmKey)}catch{return null}})
      const live=(films||[]).filter(f=>f.state!=='archived')
      // A film nobody directs has no director column: the picture gets the width, and the head's end says how to choose one.
      const film=live.find(f=>f.id===pick)||live[0]||null,chatHere=!!(slot&&film&&sidOf(film))
      lay.tabs=width<SPLIT_NARROW   // for the words that say where the director's box is (34-start.js here)
      const first=useStartsHere(film),E=arrange(width,film,chatHere,first)
      sig.current=splitClass(E,film)
      useLayoutEffect(()=>{
        const el=root.current
        setWidth(el.clientWidth)
        // A new window size: what he opened by hand may be pushed aside again (not when the size changed because we just
        // gave the host its sidebar back, leaving focus).
        const ro=new ResizeObserver(()=>{if(performance.now()>lay.hold)lay.pin=false;setWidth(el.clientWidth)})
        ro.observe(el)
        // The host's own sidebar stays folded if this fails; its own button opens it.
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
      },[film?.id,turns])
      // Folding the board: the film stops where it is.
      const pause=()=>root.current?.querySelectorAll('.cb-board video').forEach(v=>v.pause())
      // While an edge moves: write the variables straight onto the shell; re-render only when the set of folds changes.
      function apply(){
        const el=root.current
        if(!el)return
        const next=arrange(el.clientWidth,film,chatHere,first)
        for(const [k,v] of Object.entries(splitVars(next)))el.style.setProperty(k,String(v))
        // The folds go on in the same frame as the widths: left to the redraw, one frame had the director gone, the films not
        // yet back and the picture too large. The redraw writes the same class again.
        const cls=splitClass(next,film)
        if(cls!==sig.current){if(next.lib)pause();el.className=cls+(el.classList.contains('cb-split-dragging')?' cb-split-dragging':'');paint()}
      }
      function commit(){saveLay();paint()}
      function open(f){
        if(root.current?.querySelector('.cb-rail')?.inert)return
        setPick(f?.id||null)
        try{f?localStorage.setItem(lastFilmKey,f.id):localStorage.removeItem(lastFilmKey)}catch{}   // opens on the first film next time
        if(f&&!lay.boardOpen){lay.boardOpen=true;lay.railW=railFit(lay.back||RAIL_DEF,RAIL_WIDE*2);saveLay()}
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
        else flipRail(E)
        commit()
      }
      function openChat(){
        if(lay.focus)leaveFocus()
        lay.asked=film?.id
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
        else if(!E.lib){lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_SLIM&&lay.railW<4000))lay.railW=RAIL_DEF}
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
          const was={railOpen:lay.railOpen,pin:lay.pin,keep:lay.keep,railW:lay.railW,chatW:lay.chatW}
          try{bar.setPointerCapture(e.pointerId)}catch{}   // the pointer is gone already: the drag ends by itself
          bar.classList.add('on');el.classList.add('cb-split-dragging')
          function move(ev){
            const dx=ev.clientX-x0
            if(which===1){
              pullRail(r0+dx,E0,E0.avail-s-c0-BOARD_LEAST,was,film)
            }else{
              const raw=c0-dx,maxChat=E0.avail-s-(E0.lib?RAIL_MIN:(E0.rail||0)+BOARD_LEAST)
              pullChat(raw,maxChat,was)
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
        if(which===1){lay.railOpen=true;lay.boardOpen=true;lay.railW=RAIL_DEF;lay.keep=false}else{lay.chatOpen=true;lay.chatW=0}
        commit()
      }
      const edge=which=>h('div',{className:'cb-split-bar'+(which===2?' cb-split-chatbar':''),onPointerDown:drag(which),onDoubleClick:()=>reset(which),'aria-hidden':true})
      const bar={
        // The picture's own 放大 (70-viewer.js) is this: both columns away, and the same button brings them back.
        big:{on:!!E.focus,toggle:toggleFocus},
        rail:btn(railGlyph(),toggleRail,'cb-tool cb-split-railbtn',{...tip('我的片子','right'),'aria-expanded':!!(E.lib||(E.tight?E.rail:E.rail>RAIL_SLIM))}),
        chat:h(ChatSwitch,{film:film?.id,open:openChat})
      }
      // A press beside the open drawer puts it away: once the press is a click, not at its start, or the page would move back
      // under his finger and the button he is on would be gone when he lets go. Before the button's own work, which may open it.
      return h('div',{ref:root,className:sig.current,style:splitVars(E),onClickCapture:e=>{
        if(E.drawer&&lay.drawer&&!e.target.closest('.cb-chat,.cb-split-chatbtn')){lay.drawer=false;paint()}
      }},h(Rail,{films,film,open,lib:E.lib,slim:E.rail<=RAIL_SLIM&&!E.lib}),edge(1),
        film&&h(FilmGuard,{key:film.id,home:bar.rail,turned},h(Room,{key:film.id,film,slot,shell:{bar,gap:edge(2),showChat,narrow:E.narrow,first}})),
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
 .cb-split-bar.on::after{background:var(--ink);opacity:1}
 .cb-split-chatbar::before{content:'';position:absolute;top:0;bottom:0;left:3.5px;width:1px;background:var(--edge)}
 .cb-split-chatbar::after{top:0;bottom:0}
 .cb-split-nochat .cb-split-chatbar::before{display:none}
 .cb-split-first .cb-split-chatbar{display:none}
 :is(.cb-split-focus,.cb-split-narrow,.cb-split-none) .cb-split-bar,:is(.cb-split-drawer,.cb-split-lib) .cb-split-chatbar{display:none}
 .cb-split-dragging,.cb-split-dragging *{cursor:col-resize!important;user-select:none!important}
 .cb-split-dragging .cb-chat{pointer-events:none}
 .cb-split-root:not(.cb-split-narrow) .cb-board{padding:12px 8px 12px 4px}
 .cb-split-nochat:not(.cb-split-narrow) .cb-board{padding-right:4px}
 .cb-split-alone:not(.cb-split-narrow) .cb-board{padding-right:12px}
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
 .cb-view .cb-head>.cb-bind-btn.cb-bind-end{background-color:transparent;color:var(--sub);font-weight:500}
 .cb-view .cb-head>.cb-bind-btn.cb-bind-end:hover{background-color:var(--raise);color:var(--ink)}
 /* Choosing a director: a list under the button that opened it, dark like everything else on the board; the picture stays in sight. */
 .cb-split-root .cb-board>.cb-bind{--panel:light-dark(#26262B,#212125);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;--chip:light-dark(#323238,#2D2D32);
  inset:80px 20px auto auto;width:min(360px,calc(100% - 40px));max-height:min(60%,480px);padding:8px;display:flex;flex-direction:column;gap:4px;border-radius:16px;font-size:14px}
 .cb-split-root .cb-bind>*{flex:none}
 .cb-split-root .cb-bind>.cb-line{gap:8px;padding-left:12px;color:var(--sub)}
 .cb-split-root .cb-bind>.cb-line input{flex:1;min-width:0;padding:0;color:var(--ink);box-shadow:none;outline:none}
 .cb-split-root .cb-bind>button{min-height:44px;padding:0 12px;border-radius:8px;color:var(--ink)}
 .cb-split-root .cb-bind>button:not(:disabled):hover{background-color:var(--chip)}
 .cb-split-root .cb-bind>.cb-bind-new{background-color:var(--chip);font-weight:600;gap:8px}
 .cb-nofilm{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
 .cb-board>.cb-nofilm{flex:1;height:auto;min-height:0}
 .cb-nofilm p{margin:0;font-size:14px;line-height:20px;color:var(--sub)}
 .cb-nofilm .cb-nofilm-act{height:44px;padding:0 20px;border-radius:999px;background-color:var(--chip);color:var(--ink);font-size:14px;font-weight:600}
 .cb-split-railbtn .cb-split-fill{opacity:0;transition:opacity 140ms var(--curve)}
 .cb-split-railbtn[aria-expanded=true] .cb-split-fill{opacity:.45}
 .cb-split-chatbtn{display:none;position:relative}
 .cb-split-owed{position:absolute;right:0;top:0;min-width:18px;height:18px;padding:0 4px;border-radius:999px;background:var(--ink);color:var(--stage);
  font-size:13px;line-height:18px;font-weight:600;text-align:center;box-shadow:0 0 0 2px var(--stage)}
 .cb-split-nochat:not(.cb-split-narrow) .cb-split-chatbtn,.cb-split-drawer:not(.cb-split-open) .cb-split-chatbtn{display:inline-flex}
 .cb-head :is(.cb-split-railbtn,.cb-split-chatbtn){border-radius:50%;color:var(--sub)}
 .cb-head :is(.cb-split-railbtn,.cb-split-chatbtn):hover{color:var(--ink)}
}
/* The head in a narrow board column: the title never goes to nothing; under 640 the version keeps its cover and arrow; under
   520 the head closes up. */
.cb-view .cb-head>.cut{min-width:2.2em}
@container (width < 640px){.cb-view .cb-head .cb-version .cut{display:none}}
@container (width < 520px){
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head{gap:8px;padding:0 6px 0 14px}
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head .cb-version{gap:4px;padding:0 6px 0 4px}
}
`)
