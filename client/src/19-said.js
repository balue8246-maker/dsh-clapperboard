    // ------------------------------------------------------------------ what the director says, in the owner's words
    // (UX-PLAN-1220) One thing the director said is one of four kinds, and each kind says what it wants of him:
    //   done  导演改好了      already in the film: 行 / 不行，我来圈
    //   no    导演没改成      his note came back not done (the receipt says not_fixed): 知道了 / 再说一句
    //   plan  导演想这样改    not done yet: 要 / 不要
    //   ask   导演问你        pick one
    //   chose 导演先替你选了  he did not wait; it can be changed
    //   tell  导演说一声      nothing to press but 知道了
    // The lamp's number, the cover's number and the yellow dots count one thing only: what still waits on his answer.
    // Looking at something never changes the number; answering it does. Host counts with the same rule
    // (host/inbox.js awaitsReply; test/said.test.js holds the two together item by item).
    // Pure rules first: test/said.test.js reads them out of this file.
    function saidKind(item){
      const k=item?.kind
      if(k==='idea')return 'plan'
      // 没改成 only by the receipt on his note (Host: item.verdict), never by what the reply says; any other receipt is done.
      if(k==='reply'&&item.verdict==='not_fixed')return 'no'
      if(k==='reply'||k==='changed')return 'done'
      if(k==='ask')return item.state==='assumed'?'chose':'ask'
      return 'tell'
    }
    const SAID_TAG={done:'导演改好了',no:'导演没改成',plan:'导演想这样改',ask:'导演问你',chose:'导演先替你选了',tell:'导演说一声'}
    // Two sentences about one thing, worded a little differently: most of the shorter one's pairs of letters are in the other.
    function sameWords(a,b){
      const pairs=x=>{const c=[...String(x||'').replace(/[\s\p{P}\p{S}]/gu,'')];return new Set(c.slice(1).map((v,i)=>c[i]+v))}
      const [x,y]=[pairs(a),pairs(b)].sort((m,n)=>m.size-n.size)
      return x.size>0&&[...x].filter(v=>y.has(v)).length/x.size>=.6
    }
    // Still waits on his answer: 要 / 不要, 行 / 不行, or a pick. A telling (open) and a choice made for him do not, nor does
    // a change on a cut that a newer one has replaced (Host: item.passedBy), nor a service that turned the director away
    // (Host: item.trouble): the models panel solves that, not an answer of his.
    function awaitsReply(item){return !!item&&item.state==='new'&&item.kind!=='open'&&!item.passedBy&&!item.trouble}
    // Where it lies in the list. `mark` is 20-lamp.js markState; `unread` = not seen yet, or first seen on this visit.
    // `old`: it is about a cut before the newest. What he was only told about an old cut goes with the past, folded (a film
    // on its ninth cut had 55 rows open); what still waits on his answer never does, whichever cut it is about.
    function saidPile(item,mark,unread,old){
      if(mark==='pending')return 'unsent'
      if(awaitsReply(item))return 'wait'
      if(item.trouble&&item.state==='new')return 'tell' // whichever cut it is about: it is still broken
      if((item.state==='new'||item.state==='assumed')&&unread)return old?'past':'tell'
      return 'past'
    }
    // The status word. `fixed` = the cut the director answered his sent answer in (fixedIn), if any.
    function markWord(item,mark,fixed){
      const k=item?.kind
      if(mark==='pending')return '还没发'
      if(mark==='assumed')return '导演先替你选了'
      if(mark==='used')return k==='idea'||k==='ask'?(fixed?'改好了':'已发'):k==='open'||saidKind(item)==='no'?'知道了':'你说行'
      if(mark==='unused')return k==='idea'?'没要':k==='reply'||k==='changed'?'你说不行':''
      return ''
    }
    // 改好了: his answer to an idea / a question went out as a note, and the director answered that note in a cut.
    function fixedIn(item,notes){
      if(!item||(item.kind!=='idea'&&item.kind!=='ask'))return null
      const n=(notes||[]).find(n=>n&&n.decision?.id===item.id&&n.decision?.version===item.version)
      if(!n)return null
      const last=[...(n.thread||[])].reverse().find(e=>e&&e.answer&&e.answer.version)
      return last?.answer.version||n.answer?.version||null
    }
    // A group of the list: which cut it is, and when.
    function versionTitle(label,versions,stamp,t){
      const i=versions.findIndex(v=>v.label===label),n=versions.length
      const which=i===n-1?'最新这一版':i===n-2?'上一版':'更早'
      return t(which)+(i>=0&&versions[i].at?' · '+stamp(versions[i].at):'')
    }
    // 「第 3 版」: a cut by its place among the film's cuts (the label v7 is the director's), 最新 and 定稿 said in words.
    function versionName(label,versions,final,t){
      const i=versions.findIndex(v=>v.label===label)
      if(i<0)return t('这一版')
      return t('第 {n} 版').replace('{n}',i+1)+(i===versions.length-1?t('（最新）'):'')+(final===label?t('（定稿）'):'')
    }
    // A reply from the director does not displace the owner's last circle. Do not carry
    // the original kind (e.g. changed text), picture or coordinates across cuts.
    function noteRound(n){
      const index=n.thread?.findLastIndex(m=>m?.by==='owner')??-1
      if(index<0)return n
      const m=n.thread[index],version=m.version||n.version,same=version===n.version
      return {kind:'frame',version,index,comment:m.text??m.comment,image:m.image,
        frame:m.frame??(same?n.frame:undefined),shot:m.shot||(same?n.shot:undefined)}
    }
    // The name one thing of his carries, on its chip in the composer and on its row under 意见: what it is and what is in
    // it, so two of them never read the same. His own sentence first; a changed line says old → new; a look-back point and
    // a wordless circle say which shot and when.
    function noteName(n,shots,fps,t){
      n=noteRound(n)
      const short=(s,max)=>{const a=[...String(s??'').replace(/\s+/g,' ').trim()];return a.length>max?a.slice(0,max-1).join('')+'…':a.join('')}
      if(n.decision?.final!=null)return t('定稿')
      if(n.kind==='text'&&n.text){
        // Both too long to show whole: start where they part (two characters of lead-in), so the name shows what changed.
        const a=[...String(n.text.from??n.text.was??'').trim()],b=[...String(n.text.to??'').trim()]
        let same=0
        while(same<a.length&&same<b.length&&a[same]===b[same])same++
        const from=a.length>8&&b.length>8?Math.max(0,Math.min(same-2,Math.min(a.length,b.length)-4)):0
        const part=x=>(from>0?'…':'')+short(x.slice(from).join(''),8)
        return t('改字：')+'「'+part(a)+' → '+(b.length?part(b):t('（删掉）'))+'」'
      }
      // A 设定 he settled: the host writes this sentence for the director (认定「名」：就是第 N 张); on the board the word is 设定.
      const set=/^认定「(.+)」：就是第 (\d+) 张$/.exec(String(n.comment||'').trim())
      if(set)return t('设定「{name}」：用第 {n} 张').replace('{name}',short(set[1],12)).replace('{n}',set[2])
      const said=short(n.comment,40)
      if(said)return said
      const pad=x=>String(x).padStart(2,'0'),sec=Number.isFinite(n.frame)&&fps?Math.floor(n.frame/fps):null
      const clock=sec==null?'':pad(Math.floor(sec/60))+':'+pad(sec%60)
      const i=Number.isInteger(n.shot?.index)?n.shot.index-1:Number.isFinite(n.frame)?(shots||[]).findIndex(s=>s.start<=n.frame&&s.end>n.frame):-1
      const where=[i>=0?t('第 {n} 个镜头').replace('{n}',i+1):'',clock].filter(Boolean).join(' ')
      if(n.kind==='mark')return t('回看点：')+where+t(' 这里')
      if(where&&(n.kind==='frame'||n.image))return t('圈了一处：')+where
      return t('意见')
    }
    // The bubble is one bar of a fixed height, and it never touches the picture: it lies in the empty strip over the
    // picture when that is high enough, else in the 现在 row under it, whose room is always kept (18-turn.js).
    // Rects in, the bar's place in the view out.
    const ASK_TOP=48,ASK_ROW=44
    function bubblePlace(view,head,film,row){
      const gap=film?film.top-head.bottom:0
      if(gap>=ASK_TOP+8||!row)return {at:'top',left:10,right:10,top:Math.round(head.bottom-view.top+Math.max(0,gap-ASK_TOP)/2),height:ASK_TOP}
      return {at:'row',left:Math.round(Math.max(16,row.left-view.left)),right:Math.round(view.right-row.right+16),top:Math.round(row.bottom-view.top-ASK_ROW),height:ASK_ROW}
    }
    // What comes up by itself first, when both the bubble and the 设定 panel have something new. Each says what it would
    // put up: 'wait' (still asking Host), false, true, and for the bubble 'nod' (a question the director is stopped at).
    // One left out is not on this screen. Nobody goes before both are known, so the order never hangs on which answer came
    // back sooner: a question he must answer, then a 设定 to pick, then the rest of what the director said.
    function askFirst({cards,bubble}){
      if(cards==='wait'||bubble==='wait')return null
      return bubble==='nod'?'bubble':cards?'cards':bubble?'bubble':null
    }
    // ---- end of the pure rules

    // The one sentence for everything that only went into the composer: nothing has reached the director yet.
    const SAY_QUEUED='记下了，还没发给导演'
    // A sentence said in place right after a press (and an optional 撤销 beside it). It takes its own line and fades by
    // itself; the pointer resting on it holds it. `gone` is called when it has faded.
    function Told({text,undo,gone,stay,ms}){
      const [held,hold]=useState(false)
      // While it is up (the few seconds of it; not one that stays for as long as the thing is unsent) nothing else on the
      // board speaks over it: the bubble does not pop, no first-time note (21-say.js).
      useSayUp('told',!stay)
      useEffect(()=>{
        if(stay||held||!gone)return
        const timer=setTimeout(gone,ms||(undo?7000:4000))
        return ()=>clearTimeout(timer)
      },[held,stay,text])
      return h('span',{className:'cb-told',role:'status',onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        icon('check'),span('cb-told-words',t(text)),undo&&btn(t('撤销'),undo,'cb-told-undo'))
    }
    // For any part whose press only put something into the composer: h(SaidQueued,{gone}) where the press happened.
    function SaidQueued(props){return h(Told,{text:SAY_QUEUED,...props})}
    // 原位那句话跟着这件事现在真到哪了走（30-chat.js thingLive），不记在各处自己的状态里：
    //   条在输入口里 →「记下了，还没发给导演」；宿主收下了、还排着 →「排在导演手头这件事后面」；到了 →「已发给导演」；
    //   条被手删了 / 从队列里撤下了 → ''：调用方画回原来的问句和按钮（恢复后条回来，这句话也就回来）。
    // 用法：const at=useThingLive(sid,{key}|{source})；at==='unsent'||at==='queued' ? h(SaidLive,{at}) : …原来的…
    // 只要一句字的地方（菜单里的小字）：saidLive(at)。
    function saidLive(at){return at==='unsent'?SAY_QUEUED:at==='queued'?'排在导演手头这件事后面':at==='sent'?'已发给导演':''}
    function useThingLive(sid,what){
      const last=useRef({key:'',source:''})
      useChipRev(sid);useThings(null)
      // 记住这一处的条叫什么：它离开输入口之后（发出、排队）还要认得它。换了一处（key 变了）就忘掉。
      const key=what?.key||'',c=sid&&key?chipAt(sid,key):null
      if(last.current.key!==key)last.current={key,source:''}
      if(c)last.current.source=c.source
      return thingLive(sid,{key,source:what?.source||last.current.source})
    }
    function SaidLive({at,...props}){const text=saidLive(at);return text?h(Told,{text,stay:true,...props}):null}
    // The props of a control that carries no words: a tip the moment the pointer rests on it, and its name for a reader.
    // at: 'left' | 'right' (the tip keeps to that edge of the control, for controls at the board's ends) | 'up'.
    // A first-time note (17-guide.js) of somebody else's is on the page: nothing of ours pops up next to it. `mine`: our own keys.
    // The notes are offered by the shell a moment after the board mounts, so for the first half second nothing of ours pops either
    // (else the 设定 panel was already up when 「片子好了…」 came to stand beside it).
    function useOtherTip(mine){
      const [,paint]=React.useReducer(n=>n+1,0),[settled,setSettled]=useState(false)
      useEffect(()=>{
        tipHub.subs.add(paint)
        const id=setTimeout(()=>setSettled(true),500)
        return ()=>{tipHub.subs.delete(paint);clearTimeout(id)}
      },[])
      const cur=tipHub.state.cur
      return !settled||!!cur&&!mine.includes(cur)
    }
    const tipOf=(text,at)=>({title:null,'data-tip':text,'aria-label':text,...(at?{'data-tip-at':at}:{})})
    const tip=(label,at)=>tipOf(t(label),at)
    // One question on the board at a time. The lamp's bubble and the 设定 panel each say when they are up; the other
    // waits (it stays counted in the lamp's number / on the 设定 entry) and comes when the first has gone.
    const askingNow={bubble:false,cards:false},askingWatch=new Set()
    function setAsking(who,on){
      if(askingNow[who]===!!on)return
      askingNow[who]=!!on
      askingWatch.forEach(fn=>fn())
    }
    const askNext=new Map()
    function setAskNext(film,who,what){
      const was=askNext.get(film)||{}
      if(was[who]===what)return
      askNext.set(film,{...was,[who]:what})
      askingWatch.forEach(fn=>fn())
    }
    const askTurn=film=>askFirst(askNext.get(film)||{})
    function useAsking(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{askingWatch.add(bump);return ()=>{askingWatch.delete(bump)}},[])
      return askingNow
    }
    // How many things wait on his answer in a film: the open film's lamp says it the moment it knows (so the cover and the
    // lamp are the same number at any time); every other film reads what the list brought (Host, same rule).
    // For 「现在轮到谁」 and the rail: cbWaiting(film) → {n, nod}; useWaiting() redraws when the open film's number changes.
    const waitingNow=new Map(),waitingWatch=new Set()
    function setWaiting(filmId,n,nod){
      const was=waitingNow.get(filmId)
      if(n==null){if(!was)return;waitingNow.delete(filmId)}
      else{if(was&&was.n===n&&was.nod===!!nod)return;waitingNow.set(filmId,{n,nod:!!nod})}
      waitingWatch.forEach(fn=>fn())
    }
    function cbWaiting(film){
      const live=film&&waitingNow.get(film.id)
      if(live)return live
      const nod=film?.counts?.mustNod||0
      return {n:film?.counts?.lamp||nod,nod:nod>0}
    }
    function useWaiting(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{waitingWatch.add(bump);return ()=>{waitingWatch.delete(bump)}},[])
    }
    STYLES.push(`
 .cb-told{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 4px;font-size:14px;line-height:20px;color:var(--sub);
  animation:cb-told-in 200ms var(--curve)}
 .cb-told>svg{flex:none;width:15px;height:15px;color:var(--ink)}
 .cb-told-words{min-width:0}
 .cb-view .cb-told .cb-told-undo,.cb-told .cb-told-undo{flex:none;height:28px;min-height:0;padding:0 8px;border:0;border-radius:999px;background:transparent;
  color:var(--ink);font-size:14px;font-weight:500}
 .cb-view .cb-told .cb-told-undo:hover,.cb-told .cb-told-undo:hover{background:var(--raise-2)}
 @keyframes cb-told-in{from{opacity:0;transform:translateY(3px)}}
 /* A word tag: which of the four kinds this is. */
 .cb-kind{flex:none;display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;background:var(--raise-2);color:var(--sub);
  font-size:13px;line-height:22px;font-weight:600;white-space:nowrap}
 .cb-kind[data-kind=no]{background:color-mix(in srgb,var(--pink) 24%,transparent);color:var(--ink)}
 .cb-kind[data-kind=done]{background:var(--raise-2);color:var(--ink)}
 .cb-kind[data-kind=plan],.cb-kind[data-kind=ask]{background:color-mix(in srgb,var(--lamp) 22%,transparent);color:var(--lamp)}
 /* A hover tip that comes at once (the browser's own title waits a second and a half). */
 :where(.cb-view [data-tip]){position:relative}
 .cb-view [data-tip]::after{content:attr(data-tip);position:absolute;z-index:9;left:50%;top:calc(100% + 6px);translate:-50% 0;padding:6px 10px;border-radius:8px;
  background:var(--chip,#2D2D32);color:var(--ink);font:500 13px/18px system-ui;white-space:nowrap;pointer-events:none;opacity:0;
  box-shadow:0 0 0 1px var(--hair),0 6px 16px rgba(0,0,0,.4);transition:opacity 120ms 80ms}
 .cb-view [data-tip]:is(:hover,:focus-visible)::after{opacity:1}
 .cb-view [data-tip][aria-expanded=true]:not(.cb-split-railbtn)::after{display:none}
 .cb-view .cb-version .cb-version-n{font-weight:600;white-space:nowrap}
 .cb-view .cb-version>.cut::before{content:'· ';color:var(--dim)}
 /* the cuts scroll; 下载 / 设为定稿 stay in sight under them however many cuts there are */
 .cb-view .cb-stack.cb-versions{display:flex;flex-direction:column;overflow:hidden}
 .cb-versions>.cb-line,.cb-versions-acts{flex:none}
 .cb-versions-list{flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-color:var(--raise-2) transparent}
 .cb-final-tag{display:inline-block;margin-left:8px;padding:0 7px;border-radius:999px;background:color-mix(in srgb,#45E08A 26%,var(--raise));color:var(--ink);font-size:13px;line-height:18px;font-weight:600;white-space:nowrap;vertical-align:1px}
 .cb-final-tag.unsent{background:var(--raise-2);color:var(--sub)}
 .cb-version-cover{position:relative;flex:none;display:flex}
 .cb-version-cover>.cb-final-tag{position:absolute;left:50%;bottom:-7px;translate:-50% 0;margin:0;padding:0 4px;font-size:13px;line-height:16px;background:#2E9D62;color:#fff}
 .cb-versions-acts{display:flex;flex-direction:column;gap:4px;margin-top:8px;padding-top:8px;border-top:1px solid var(--hair)}
 .cb-view .cb-versions-act{display:flex;align-items:center;justify-content:flex-start;gap:10px;width:100%;height:auto;min-height:52px;padding:6px 10px;border-radius:12px;text-align:left;color:var(--ink);text-decoration:none}
 .cb-view .cb-versions-act:not(:disabled):hover{background:var(--raise-2)}
 .cb-versions-act>svg{flex:none;width:20px;height:20px;color:var(--sub)}
 .cb-versions-act .cb-copy{font-size:13px;line-height:18px;color:var(--sub);font-weight:400}
 .cb-versions-act .cb-copy b{display:block;font-size:14px;line-height:20px;font-weight:600;color:var(--ink)}
 .cb-view .cb-tools [data-tip]::after{top:auto;bottom:calc(100% + 6px)}
 /* An empty film: a greyed control still says why. Its whole group is dimmed (80-css), which would dim the tip with it, so
    while the pointer rests on one the dimming moves from the group onto its parts and the tip reads at full strength. */
 .cb-void :is(.cb-tools .cb-group,.cb-deck):has(>[data-tip]:hover){opacity:1}
 .cb-void .cb-tools .cb-group:has(>[data-tip]:hover){background-color:color-mix(in srgb,var(--raise) 40%,transparent)}
 .cb-void :is(.cb-tools .cb-group,.cb-deck):has(>[data-tip]:hover)>:not(:hover){opacity:.2}
 .cb-void :is(.cb-tools .cb-group,.cb-deck)>[data-tip]:disabled:hover{opacity:1;color:color-mix(in srgb,var(--ink) 20%,transparent)}
 .cb-void .cb-deck>.cb-play[data-tip]:disabled:hover{background-color:color-mix(in srgb,var(--ink) 20%,transparent);color:color-mix(in srgb,var(--stage) 50%,transparent);box-shadow:none}
 .cb-view .cb-say-redo{pointer-events:none;border-radius:16px;background:var(--lamp);color:var(--black);font-weight:600}
 .cb-view [data-tip][data-tip-at=left]::after{left:auto;right:0;translate:0 0}
 .cb-view [data-tip][data-tip-at=right]::after{left:0;translate:0 0}
 .cb-view [data-tip][data-tip-at=up]::after{top:auto;bottom:calc(100% + 6px)}
`)
