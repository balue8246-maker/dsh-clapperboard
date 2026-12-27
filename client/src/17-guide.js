    // ------------------------------------------------------------------ the first screen, 怎么用, and 「第一次出现时说一句」
    // Three people who had never seen the board opened it and did not know it makes films, where a new film starts, what
    // sending does or that the machine had no model keys. So: one screen that says what this is in a sentence, three steps,
    // what is ready on this machine, and one button that starts the first film. It opens by itself the first time on a
    // machine (and on an empty library while something he must have is missing); 怎么用 at the foot of the films opens the
    // same screen any time. It and the 模型 panel (16-models.js) are screens over the films and the board; the director's
    // column stays as it is.
    //
    // 「第一次出现时说一句」 — how to use it (ux-turn: the lamp, 设定, the 还没发 list call this):
    //   const off=firstTime(key,anchor,text,{pri,action})      // anywhere; call off() when the thing goes away for good
    //     key     one name per note, remembered per machine (localStorage cb-first-seen): said once, then never again
    //     anchor  the element it stands beside: an element, a function (root)=>element|null, or a selector inside the page.
    //             The note shows only while the anchor is on screen; when it leaves, the note goes uncounted and waits.
    //     text    one sentence, already through t()
    //     pri     the more important note first (default 0); one note at a time; one being read is never swapped out
    //     action  {label,run}: one more button before 知道了 (pressing it counts as read)
    //     up      stand above the anchor when there is room (what is right under it must stay readable)
    //   The note stands below its anchor (above when there is no room), never over it; 知道了 puts it away for good.
    //   firstTimeAgain() forgets what was read (怎么用 → 把提示再出一遍).
    // One switch for walk-throughs and recordings: localStorage cb-quiet === '1' → the first screen never opens by itself
    // and no note shows (nothing is marked read by it; 怎么用 pressed by hand still opens). It is read each time, no reload.
    const guideWords={'写在中间，按「发给导演」。也可以丢进图片、视频或链接。':'Write it in the middle and press “Send to the director”. Or drop in a picture, clips or a link.',
      '要 AI 导演出画面，还差：':'For the AI director to make pictures, still needed: '}
    Object.assign(en,guideWords)
    Object.assign(zh,Object.fromEntries(Object.keys(guideWords).map(k=>[k,k])))
    // <pure:tips>
    const tipIdle=(seen,quiet)=>({seen:[...(seen||[])],offers:[],here:[],cur:null,quiet:!!quiet})
    // The one showing stays while its thing is on screen; otherwise the most important of those on screen, first offered first.
    function tipPick(s){
      if(s.quiet)return null
      if(s.cur&&s.here.includes(s.cur))return s.cur
      let best=null
      for(const o of s.offers)if(s.here.includes(o.key)&&(!best||o.pri>best.pri))best=o
      return best?best.key:null
    }
    // offer {key,pri} | withdraw {key} | dismiss {key} (read: never again) | present {keys} (whose things are on screen) | reset
    function tipStep(s,a){
      let next
      if(a.type==='offer'){
        const pri=a.pri||0,old=s.offers.find(o=>o.key===a.key)
        if(s.seen.includes(a.key)||old&&old.pri===pri)return s
        next={...s,offers:old?s.offers.map(o=>o===old?{...o,pri}:o):[...s.offers,{key:a.key,pri}]}
      }else if(a.type==='withdraw'){
        if(!s.offers.some(o=>o.key===a.key))return s
        next={...s,offers:s.offers.filter(o=>o.key!==a.key),here:s.here.filter(k=>k!==a.key)}
      }else if(a.type==='dismiss'){
        next={...s,seen:s.seen.includes(a.key)?s.seen:[...s.seen,a.key],offers:s.offers.filter(o=>o.key!==a.key),here:s.here.filter(k=>k!==a.key)}
      }else if(a.type==='present'){
        const here=s.offers.map(o=>o.key).filter(k=>a.keys.includes(k))
        if(here.length===s.here.length&&here.every((k,i)=>k===s.here[i]))return s
        next={...s,here}
      }else if(a.type==='reset')next={...s,seen:[]}
      else if(a.type==='quiet'){
        if(!!a.on===!!s.quiet)return s
        next={...s,quiet:!!a.on}
      }
      else return s
      const cur=tipPick(next)
      return cur===next.cur?next:{...next,cur}
    }
    // </pure:tips>
    // <pure:guide>
    // Does the first screen open by itself? null: not known yet (films or models still loading).
    // Never opened on this machine: yes. Closed once: only on an empty library while something he must have is missing.
    function guideAuto({seen,films,lack,quiet}){
      if(quiet)return false
      if(!films)return null
      if(!seen)return true
      if(films.some(f=>f.state!=='archived'))return false
      if(lack==null)return null
      return lack>0
    }
    // </pure:guide>
    const TIP_KEY='cb-first-seen',GUIDE_KEY='cb-guide-seen',QUIET_KEY='cb-quiet'
    const quietAll=()=>{try{return localStorage.getItem(QUIET_KEY)==='1'}catch{return false}}
    const tipHub={state:tipIdle((()=>{try{const v=JSON.parse(localStorage.getItem(TIP_KEY)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[]}catch{return []}})(),quietAll()),
      reg:new Map(),subs:new Set()}
    function tipDo(action){
      // The switch is read on every step, so setting it takes hold at the next thing that happens.
      const was=tipHub.state,next=tipStep(tipStep(was,{type:'quiet',on:quietAll()}),action)
      if(next===was)return
      tipHub.state=next
      if(next.seen!==was.seen)try{localStorage.setItem(TIP_KEY,JSON.stringify(next.seen))}catch{}
      tipHub.subs.forEach(fn=>fn())
    }
    function firstTime(key,anchor,text,opts={}){
      const entry={anchor,text,pri:opts.pri||0,action:opts.action,up:!!opts.up}
      tipHub.reg.set(key,entry)
      tipDo({type:'offer',key,pri:entry.pri})
      return ()=>{if(tipHub.reg.get(key)===entry){tipHub.reg.delete(key);tipDo({type:'withdraw',key})}}
    }
    function firstTimeAgain(){
      tipDo({type:'reset'});onceReset()
      for(const [key,entry] of tipHub.reg)tipDo({type:'offer',key,pri:entry.pri})
    }
    // The notes of one page. `quiet`: a screen is over the page, nothing speaks.
    function TipLayer({quiet:over}){
      const [,paint]=React.useReducer(n=>n+1,0),root=useRef(),note=useRef(),at=useRef('')
      // One thing said at a time (21-say.js): no note over a sentence just said, a thing he opened, or the bubble; and
      // never one that says what the 现在 line already says. It is not counted as read; it waits.
      const who=useAsking(),may=key=>sayNow({told:who.told,panel:sayPanel(who),bubble:who.bubble,tip:key}).tip
      const quiet=over||!may('any')
      useEffect(()=>{tipHub.subs.add(paint);return ()=>{tipHub.subs.delete(paint)}},[])
      const find=key=>{
        const page=root.current?.closest('.cb-page'),a=tipHub.reg.get(key)?.anchor
        if(!page||!a)return null
        let el=null
        try{el=typeof a==='string'?page.querySelector(a):typeof a==='function'?a(page):a}catch{}
        if(!el||!el.isConnected||!page.contains(el))return null
        const r=el.getBoundingClientRect()
        return r.width>0&&r.height>0?el:null
      }
      // Whose things are on screen: asked a few times a second, and only while a note is still waiting to be said.
      const waiting=tipHub.state.offers.length>0
      useEffect(()=>{
        if(!waiting)return
        const look=()=>{if(!document.hidden)tipDo({type:'present',keys:quiet?[]:tipHub.state.offers.map(o=>o.key).filter(k=>may(k)&&find(k))})}
        look()
        const timer=setInterval(look,400)
        return ()=>clearInterval(timer)
      },[waiting,quiet])
      const cur=quiet?null:tipHub.state.cur,entry=cur&&tipHub.reg.get(cur)
      // The note follows its anchor frame by frame while it shows (one rect read; the style is written only when it moves).
      useLayoutEffect(()=>{
        if(!entry)return
        let frame
        const place=()=>{
          frame=requestAnimationFrame(place)
          const el=find(cur),box=note.current,host=root.current
          if(!el||!box||!host)return
          const a=el.getBoundingClientRect(),o=host.getBoundingClientRect(),w=box.offsetWidth,hh=box.offsetHeight
          // It stays inside its anchor's own column (the films, the board), not across the gap between two.
          const c=el.closest('.cb-view,.cb-rail,.cb-chat')?.getBoundingClientRect(),lo=c&&c.width>=w+16?c.left-o.left+8:8,hi=c&&c.width>=w+16?c.right-o.left-w-8:o.width-w-8
          const mid=a.left+a.width/2-o.left,left=Math.round(limit(mid-w/2,lo,Math.max(lo,hi)))
          const under=a.bottom-o.top+10,above=a.top-o.top-10-hh,up=above>=8&&(!!entry.up||under+hh>o.height-8),top=Math.round(up?above:under)
          const sig=left+'/'+top+'/'+up+'/'+Math.round(mid-left)
          if(sig===at.current)return
          at.current=sig
          box.style.translate=left+'px '+top+'px'
          box.style.setProperty('--cb-tip-x',Math.round(limit(mid-left,18,w-18))+'px')
          box.classList.toggle('up',up);box.classList.add('placed')
        }
        at.current='';place()
        return ()=>cancelAnimationFrame(frame)
      },[cur,entry])
      const done=()=>tipDo({type:'dismiss',key:cur})
      return h('div',{ref:root,className:'cb-tip-layer'},entry&&h('div',{ref:note,key:cur,className:'cb-tip',role:'status'},
        span('cb-tip-text',entry.text),
        entry.action&&btn(entry.action.label,()=>{done();entry.action.run()},'cb-tip-act'),
        btn(t('知道了'),done,'cb-tip-ok')))
    }
    // ------------------------------------------------------------------ the three small pictures (our own parts, drawn)
    const guideSvg=(...kids)=>h('svg',{className:'cb-guide-pic',viewBox:'0 0 160 100','aria-hidden':true,fill:'none',strokeLinecap:'round',strokeLinejoin:'round'},...kids)
    const guideSend=(cx,cy)=>group(h('circle',{cx,cy,r:9,style:{fill:'var(--accent)'}}),h('path',{d:`M${cx} ${cy+4}V${cy-4}M${cx-3.5} ${cy-.5}L${cx} ${cy-4}l3.5 3.5`,stroke:'#fff',strokeWidth:1.8}))
    const guideSay=()=>guideSvg(
      h('rect',{x:10,y:24,width:140,height:52,rx:11,style:{fill:'var(--raise-2)'}}),
      h('text',{x:21,y:45,fontSize:9.5,style:{fill:'var(--ink)'}},t('楼下新开的咖啡店，暖一点')),
      h('path',{d:'M139.5 37.5v10',style:{stroke:'var(--focus)'},strokeWidth:1.4}),
      guideSend(134,62))
    const guideMake=()=>guideSvg(
      h('path',{d:'M12 22v-8h8M140 14h8v8M12 54v8h8M140 62h8v-8',style:{stroke:'var(--dim)'},strokeWidth:1.6}),
      h('circle',{cx:57,cy:38,r:3.2,style:{fill:'var(--focus)'}}),h('circle',{className:'cb-guide-ping',cx:57,cy:38,r:3.2,style:{fill:'var(--focus)'}}),
      h('text',{x:66,y:41.5,fontSize:9.5,style:{fill:'var(--ink)'}},t('导演在做')),
      [0,1,2,3].map(i=>h('rect',{key:i,x:12+i*35,y:74,width:31,height:16,rx:3,style:{fill:i<2?'var(--raise-2)':'none',stroke:'var(--raise-2)'},strokeWidth:1.2})))
    const guideMark=()=>guideSvg(
      h('rect',{x:10,y:8,width:140,height:62,rx:6,style:{fill:'var(--raise-2)'}}),
      h('circle',{cx:44,cy:30,r:9,style:{fill:'var(--dim)'},opacity:.55}),h('path',{d:'M10 70V56l30-16 26 12 30-20 54 24v8a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6Z',style:{fill:'var(--dim)'},opacity:.4}),
      h('path',{d:'M88 22c14-7 34-3 36 9s-12 21-27 20-22-10-18-19c2-5 7-9 13-11',stroke:INK,strokeWidth:2.6}),
      h('rect',{x:10,y:78,width:66,height:16,rx:8,style:{fill:'var(--tint)'}}),h('text',{x:18,y:89.3,fontSize:8.5,style:{fill:'var(--blue)'}},t('这里再亮一点')),
      guideSend(140,86))
    // Esc closes a screen from anywhere inside it, and also when nothing has the focus (a button he pressed went away).
    function useEsc(root,close){
      const fn=useRef(close);fn.current=close
      useEffect(()=>{
        const key=e=>{
          if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return
          const a=document.activeElement
          if(root.current&&(root.current.contains(e.target)||!a||a===document.body)){e.stopPropagation();fn.current()}
        }
        document.addEventListener('keydown',key)
        return ()=>document.removeEventListener('keydown',key)
      },[])
    }
    const guideSeen=()=>{try{return localStorage.getItem(GUIDE_KEY)==='1'}catch{return true}}
    // What is still to be set up, said for what it is needed for: combining takes and a short from one photo work without it,
    // so neither the first screen nor the start box may read as if nothing here works yet.
    function directorLacks(list){
      const names=modelsNames(list)
      return names?t('要 AI 导演出画面，还差：')+names:t('还有东西没配好，导演可能做不出画面。')
    }
    // One sentence, three pictures, whether this machine is ready, one button. Everything else is a press away (模型).
    function Guide({close,auto,has,models,start}){
      const {error,list}=useModels(),root=useRef(),[again,said]=useState(false)
      useEffect(()=>{modelsLoad();root.current?.focus()},[])
      useEsc(root,close)
      const ask=!!list&&!list.ready
      // 把提示再出一遍 only once there is a note he has put away: before that there is nothing to bring back.
      const read=tipHub.state.seen.length>0||again
      const step=(n,pic,title,body)=>h('li',null,pic,div('cb-guide-step',h('b',null,span('cb-guide-n',n),title),h('p',null,body)))
      return h('section',{ref:root,className:'cb-first-slab cb-guide',tabIndex:-1,role:'dialog','aria-label':t('怎么用')},
        div('cb-first-head',h('h2',null,t('怎么用')),span('cb-grow'),btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          h('h1',null,t('说出你想拍什么，AI 导演替你做成短片。')),
          h('ol',{className:'cb-guide-steps'},
            step(1,guideSay(),t('说一句想拍什么'),t('写在中间，按「发给导演」。也可以丢进图片、视频或链接。')),
            step(2,guideMake(),t('导演做出第一版'),t('要等一阵。做好了，片子出现在中间。')),
            step(3,guideMark(),t('圈、挑、拖，再按发送'),t('想挪人、转镜头，点「白模」直接拖。都是先记下，按了发送导演才收到。'))),
          !list?(error?div('cb-models-none',span('',t('没查到这台电脑的情况。')),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act')):
              div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}),span('',t('正在检查这台电脑')))):
            h('div',{className:'cb-guide-ready'+(list.unsupported?' ask':''),role:'status'},(!ask||list.unsupported)&&modelsMark(ask?'denied':modelsSure(list)),
              list.unsupported?h('b',null,modelsWord(list.unsupported)):span('',ask?directorLacks(list):modelsTitle(list)),
              (ask||list.doubt)&&!list.unsupported&&btn(t('去配置'),models,'cb-first-text cb-guide-setup')))),
        // The way on sits right under what it follows, and stays in sight when the screen is short (the part above scrolls).
        // Starting a film is the one solid button whatever is missing: learning from a clip, combining takes and a short
        // from one photo all work on this machine as it is. Only the director's own pictures need 去配置, so that is plain words.
        div('cb-guide-foot',div('cb-guide-go',btn(t(has?'开一部新片':'开第一部片'),start,'cb-first-main cb-guide-start'),
            auto&&btn(t('稍后再说'),close,'cb-first-text'),span('cb-grow'),
            !auto&&read&&btn(t(again?'好，提示会再出现':'把提示再出一遍'),()=>{firstTimeAgain();said(true)},'cb-first-text',{'aria-disabled':again}))))
    }
    // An empty film's stage says what happens next, all the time: nothing else on the screen did. While the director is at
    // it, the same line says so (the films list row carries the same dot).
    // And while this machine lacks something the director cannot do without, it says that first, with the way to fix it.
    // need: whether what he is about to do needs the director's models at all (34-start.js).
    // put: that his words wait in the director's box has just been said under the start box (34-start.js).
    function VoidSay({film,need=true,put=false}){
      // 「现在轮到谁」（18-turn.js）：发没发出去、导演做到哪了、你有几条还没发，和有片时画面下面那一行是同一句。
      // 都没有时才是这里原来的话（缺什么、接下来会怎样）。
      const list=useModels().list,lack=list?.lack||0,sid=sidOf(film),{pick,say}=useTurn({film,sid})
      const kind=pick?.kind,working=kind==='doing'||kind==='quiet'||kind==='sent'
      const lacks=need&&(lack>0||!!list?.unsupported)&&!working&&(!say||kind==='start'||kind==='unsent'),turn=say&&kind!=='start'&&!(kind==='unsent'&&put)
      const acts={login:()=>account.open?.(),chat:()=>{revealChat(sid);setTimeout(turnChatBottom,120)},...budgetActs(film)}
      const send=()=>turnToComposer(sid,true)
      // 缺东西那一句在他按发送之前一直在（正要发的时候最该看到）；导演已经在做了才让位。
      return div('cb-void-say'+(working?' doing':''),
        turn?group(h('p',{role:'status','data-kind':kind,className:'cb-turn-void'+(say.warn?' warn':'')},say.spin&&h('i',{className:'cb-turn-spin','aria-hidden':true}),say.ok&&icon('check'),say.text,
            kind==='unsent'||kind==='failed'?btn(t('去发送'),send,'cb-void-fix'):null,
            kind==='stopped'||kind==='budget'?say.acts.filter(a=>acts[a.id]).map(a=>btn(a.label,acts[a.id],'cb-void-fix',{key:a.id})):null),
          say.more&&h('p',{className:'cb-turn-more'},say.more)):null,
        lacks&&h('p',{className:'cb-void-lack',role:'status'},span('',list.unsupported?modelsTitle(list):directorLacks(list)),btn(t(list.unsupported?'看原因':'去配置'),()=>firstRun.open('models'),'cb-void-fix')))
    }
    // What the rail's 模型, 口味 and 怎么用 press, and what 「开第一部片」 asks of the rail (12-rail.js sets newFilm).
    const firstRun={open:()=>{},newFilm:null}
    // Both screens and the notes, mounted once by the shell. E is the shell's layout: with the director's column standing
    // at the right the screens leave it alone.
    function FirstRun({films,film,E,showRail}){
      const {list}=useModels()
      const [guide,setGuide]=useState(null),[models,setModels]=useState(false),[taste,setTaste]=useState(false),decided=useRef(false)
      useEffect(()=>{
        if(decided.current)return
        const auto=guideAuto({seen:guideSeen(),films,lack:list?list.lack:null,quiet:quietAll()})
        if(auto===null)return
        decided.current=true
        if(auto&&!films?.length)setGuide('auto')
      },[films,list])
      useEffect(()=>{
        firstRun.open=which=>{decided.current=true;which==='models'?setModels(true):which==='taste'?setTaste(true):setGuide(g=>g||'asked')}
        return ()=>{firstRun.open=()=>{}}
      },[])
      // The first cut is there: say once what to do with it. Not while 白模 is open: he is already changing something, and it waits.
      useEffect(()=>firstTime('first-cut',page=>page.querySelector('.cb-view [data-act="clay"][aria-pressed="true"]')?null:[...page.querySelectorAll('.cb-view:not(.cb-void) .cb-tools .cb-pen')].find(b=>b.offsetWidth>0)||null,
        t('片子好了。先看一遍；哪里想改，暂停后点「圈一下」。'),{pri:5,up:true}),[])
      function closeGuide(){
        try{localStorage.setItem(GUIDE_KEY,'1')}catch{}
        setGuide(null)
      }
      function start(){closeGuide();setModels(false);showRail();firstRun.newFilm?.()}
      const live=(films||[]).some(f=>f.state!=='archived')
      const right=E.chatOn&&!E.drawer&&!E.narrow?E.chat+(E.lib?0:SPLIT_GAP):0
      const over=models?h(ModelsPanel,{close:()=>setModels(false),back:guide?()=>setModels(false):null}):
        taste?h(TastePanel,{close:()=>setTaste(false)}):
        guide?h(Guide,{close:closeGuide,auto:guide==='auto',has:live,models:()=>setModels(true),start}):null
      return group(h(TipLayer,{quiet:!!over}),over&&h('div',{className:'cb-first',style:{right:right+'px'}},over))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* Over every desk on the board (.cb-series is 50): 模型 pressed from inside one must come to the front. */
 .cb-first{position:absolute;inset:0;z-index:60;display:flex;padding:12px;background:var(--paper)}
 .cb-split-narrow .cb-first{padding:0}
 .cb-first-slab{--stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  flex:1;min-width:0;display:flex;flex-direction:column;border-radius:16px;background:var(--stage);color:var(--ink);overflow:hidden;outline:none;
  container-type:inline-size;animation:cb-arrive 240ms var(--curve)}
 .cb-split-narrow .cb-first-slab{border-radius:0}
 .cb-first-head{flex:none;display:flex;align-items:center;gap:8px;height:60px;padding:0 8px 0 24px}
 .cb-first-head h2{font-size:16px;line-height:24px;font-weight:600;letter-spacing:.02em;color:var(--sub)}
 .cb-first-head .cb-tool{border-radius:50%;color:var(--sub)}
 .cb-first-head .cb-tool:hover{background-color:var(--raise);color:var(--ink)}
 .cb-first .cb-first-back{margin-left:-14px;padding:0 12px 0 6px;border-radius:999px;color:var(--sub);font-size:14px}
 .cb-first .cb-first-back:hover{background-color:var(--raise);color:var(--ink)}
 .cb-first-body{flex:1;min-height:0;overflow-y:auto;padding:4px 24px 32px;scrollbar-color:var(--raise-2) transparent}
 .cb-first-col{margin:0 auto;max-width:640px}
 .cb-first h1{margin:8px 0 10px;font-size:22px;line-height:32px;font-weight:700;letter-spacing:.01em;text-wrap:balance}
 .cb-first .cb-first-main{flex:none;height:48px;padding:0 24px;border-radius:999px;font-size:14px;font-weight:600;white-space:nowrap}
 .cb-first .cb-first-main,.cb-first .cb-first-main:hover{background:var(--ink);color:var(--stage)}
 .cb-first .cb-first-main:hover{transform:scale(1.03)}
 .cb-first .cb-first-text{flex:none;padding:0 12px;border-radius:999px;color:var(--sub);font-size:14px;font-weight:500;white-space:nowrap}
 .cb-first .cb-first-text:not(:disabled):hover{background-color:var(--raise);color:var(--ink)}
 .cb-guide-steps{list-style:none;margin:28px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
 .cb-guide-steps li{display:flex;flex-direction:column;gap:10px;min-width:0}
 .cb-guide-pic{display:block;width:100%;height:auto;aspect-ratio:16/10;border-radius:12px;background:var(--well);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-guide-pic text{font-family:inherit;font-weight:500}
 .cb-guide-ping{transform-box:fill-box;transform-origin:center;animation:cb-ping 2s var(--curve) infinite}
 .cb-guide-step b{display:flex;align-items:center;gap:8px;font-size:14px;line-height:22px;font-weight:600}
 .cb-guide-n{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--raise-2);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-guide-step p{margin:4px 0 0;color:var(--sub);font-size:14px;line-height:21px}
 /* the sentence, the three steps, what is ready and the way on are one block in the middle of the screen: the way on is
    not a bar at the far bottom. On a short screen the part above the buttons scrolls and the buttons stay. */
 .cb-guide .cb-first-body{flex:0 1 auto;margin-top:auto;padding-bottom:20px}
 .cb-guide .cb-first-col{width:100%}
 .cb-guide-ready{display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;min-height:44px;margin-top:32px;padding:0 2px;color:var(--sub);font-size:14px;line-height:22px}
 .cb-guide-ready b{flex:1 1 200px;color:var(--ink);font-size:16px;line-height:24px;font-weight:600}
 .cb-guide-ready.ask{min-height:64px;padding:8px 8px 8px 16px;border-radius:12px;background:color-mix(in srgb,var(--pink) 16%,var(--raise))}
 .cb-guide .cb-models-none{margin-top:32px}
 .cb-guide-foot{flex:none;margin-bottom:auto;padding:4px 24px 60px}
 .cb-guide-go .cb-first-text{height:44px}
 .cb-guide-ready .cb-guide-setup{height:44px;color:var(--ink)}
 @media (max-height:640px){.cb-guide-foot{padding:10px 24px 12px;box-shadow:0 -1px 0 var(--hair)}}
 .cb-guide-go{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 auto;max-width:640px}
 @container (width < 560px){
  .cb-first-body{padding:0 16px 24px}
  .cb-guide-foot{padding:10px 16px 12px}
  .cb-first-head{padding-left:16px}
  .cb-guide-steps{grid-template-columns:minmax(0,1fr);gap:14px}
  .cb-guide-steps li{flex-direction:row;align-items:center;gap:12px}
  .cb-guide-pic{flex:none;width:128px}
 }
 /* the empty film's one line, under its button */
 .cb-void .cb-void-say{position:absolute;left:50%;top:calc(50% + 38px);translate:-50% 0;width:min(88%,440px);display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
 .cb-void-say p{margin:0;padding:3px 10px;border-radius:8px;background:var(--stage);display:flex;align-items:center;justify-content:center;gap:8px;
  color:var(--sub);font-size:14px;line-height:21px;text-align:center;text-wrap:balance}
 .cb-void-say.doing p{color:var(--ink);font-weight:500}
 .cb-void-say p.cb-void-lack{padding:0 0 0 12px;border-radius:12px;background:var(--stage);color:var(--sub)}
 .cb-void .cb-void-fix{flex:none;min-height:44px;margin:-4px 0;padding:0 12px 0 8px;border-radius:999px;color:var(--ink);font-size:14px;font-weight:600;white-space:nowrap;pointer-events:auto}
 .cb-void .cb-void-fix:hover{background-color:transparent;color:var(--ink)}
 @container (height < 240px){.cb-void .cb-void-say p:not(.cb-void-lack){display:none}}
 @container (height < 150px){.cb-void .cb-void-say{display:none}}
 /* 「第一次出现时说一句」 */
 .cb-tip-layer{position:absolute;inset:0;z-index:44;pointer-events:none;overflow:hidden}
 .cb-tip{position:absolute;left:0;top:0;max-width:min(320px,calc(100% - 16px));display:flex;align-items:center;gap:4px;padding:4px 4px 4px 12px;border-radius:12px;
  background:#F2F2F0;color:#161618;font-size:14px;line-height:20px;box-shadow:0 8px 24px rgba(0,0,0,.35);pointer-events:auto;visibility:hidden}
 .cb-tip.placed{visibility:visible;animation:cb-pop 240ms cubic-bezier(.34,1.56,.64,1);transform-origin:var(--cb-tip-x,50%) 0}
 .cb-tip::before{content:'';position:absolute;left:var(--cb-tip-x,50%);top:-5px;width:12px;height:12px;margin-left:-6px;border-radius:2px;background:inherit;rotate:45deg}
 .cb-tip.up::before{top:auto;bottom:-5px}
 .cb-tip-text{flex:1;min-width:0;padding:4px 0}
 .cb-tip button{flex:none;min-height:44px;min-width:0;padding:0 12px;border-radius:8px;font-size:14px;font-weight:600;white-space:nowrap;color:#161618}
 .cb-tip button:hover{background-color:rgba(0,0,0,.08)}
 .cb-tip .cb-tip-ok{background:rgba(0,0,0,.08)}
 .cb-tip .cb-tip-ok:hover{background:rgba(0,0,0,.14)}
 @media(prefers-reduced-motion:reduce){.cb-first-slab,.cb-tip.placed{animation:none}.cb-guide-ping{display:none}}
}
`)
