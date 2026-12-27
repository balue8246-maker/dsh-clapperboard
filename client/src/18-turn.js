    // ------------------------------------------------------------------ 「现在轮到谁」：板子上常驻的一条
    // 三位第一次用的人都不知道发没发、发了之后会怎样、要等多久；真做一部片时板子空了 33 分钟。所以板子上任何时候有一行
    // 答得出「现在轮到谁」，同一时间只说最要紧的一种（turnPick 一处定先后）：
    //   没发出去 › 已发给导演（一闪）› 导演在做（已经几分钟、刚才在做什么；太久没动静就照实说）› 上一轮没做完（没登录就说
    //   没登录，别的只说没做完）› 你有几条还没发给导演
    //   › 新的一版好了 / 导演回话了：没改成 › 导演有几件事等你回 › （空片）说一句想拍什么，按发送
    // 有片、又什么都不用说时这一行是空的（位置留着：它出来、走掉，画面都不动）。
    // 它在两处出现，说的是同一句：有片时在画面下面、工具行底下（TurnLine，70-viewer.js 挂）；空片时在取景框里（VoidSay，
    // 17-guide.js）。片栏那一行的小动点（12-rail.js）问的是同一个 turnDoing。
    // 数据都是现成的：film.work（后台 host/work.js：这一轮何时开始、最后一次有动静、最近一句白话）；输入口里没发的东西
    // （30-chat.js 的 pending / pendingWords / onPending / removeThing）；后台回执（note.answer.verdict）；灯上的数
    // （19-said.js 的 cbWaiting(film).n，灯和片栏用的同一个）。
    // <pure:turn>
    const TURN_SAY_GONE=5*60000,TURN_QUIET=10*60000,TURN_FLASH=2500,TURN_HOLD=15000
    // 等了多久的写法：{k:'lt1'} 不到 1 分钟 | {k:'min',m} | {k:'hr',h,m}。只往下取整，不说「约」。
    function turnAgo(ms){
      const m=Math.floor(Math.max(0,Number(ms)||0)/60000)
      return m<1?{k:'lt1'}:m<60?{k:'min',m}:{k:'hr',h:Math.floor(m/60),m:m%60}
    }
    // 这一轮是不是太久没有新动静了（后台给的 work.at：会话走了一步、调了工具、报了一句、脚本还在它说的等候时间里）。
    function turnStale(work,now){
      const at=Date.parse(work&&work.at)
      return Number.isFinite(at)&&now-at>=TURN_QUIET
    }
    // 片栏的动点、取景框、这一行，问的都是这一个：导演现在在不在做这部片。
    function turnDoing(film){return !!(film&&film.work)}
    // 上一轮没做完（后台 director.stopped：{at, why}，why 只有 'login' 和空两种）→ 现在该怎么说：
    //   'login'  还没登录  | 'again'  那一轮之后他登录了，叫他再发一次  | ''  没做完，原因不猜  | null  没有这回事
    // login {on, at}：DSH 说他现在登没登录（不说就是 undefined）、什么时候登录的。登录着还失败，就不是登录的事。
    function stoppedWhy(stopped,login){
      if(!stopped)return null
      if(stopped.why!=='login')return ''
      if(!login?.on)return 'login'
      return login.at>Date.parse(stopped.at)?'again':''
    }
    // 导演答复「没改」的意见（后台回执 verdict==='not_fixed'，不看它说了什么话），新答复在前。答复之后他又追评了（回到
    // draft）的不算：那一轮已经是他的了。seenAt 之后答复的才算「还没看过」。
    function turnRefused(notes,seenAt){
      const since=Date.parse(typeof seenAt==='string'?seenAt:seenAt?.since)
      return (notes||[]).filter(n=>n&&n.state!=='draft'&&n.state!=='passed'&&n.answer&&n.answer.verdict==='not_fixed'&&
        !(n.answer.at&&seenAt?.seen?.[n.id]===n.answer.at)&&
        !(Number.isFinite(since)&&Date.parse(n.answer.at)<=since)).sort((a,b)=>String(b.answer.at).localeCompare(String(a.answer.at)))
    }
    // 导演的一句回话，摆在「导演没改成 / 导演改好了」的色签旁边时：开头那两个字色签已经说了，不再读第二遍。数据不动，只管显示。
    function saidBody(text){return String(text||'').replace(/^\s*(没改成|没改|改好了|改了)\s*[：:，,。.]\s*/,'').trim()||String(text||'').trim()}
    // 「意见」里一行、画面上一个记号的状态字：导演没改成（带它给的一句原因）。别的状态这里不说。
    function turnNoteNo(n){
      return n&&n.state!=='draft'&&n.answer&&n.answer.verdict==='not_fixed'?{why:String(n.answer.text||'').trim()}:null
    }
    // 输入口的一次变化 → 发送这件事走到哪了。宿主的规矩：按了发送进 sending（输入口锁住）；后台收下，输入口清空回 plain；
    // 没收下（报错、被拒），原样回 plain。所以 sending → plain 时东西还在 = 没发出去，不在了 = 已发。
    // snap {phase,draft,att}；返回 {cur（下次传回来）, event: 'sending' | 'sent' | 'failed' | 'edit' | null}
    // 宿主收下 ≠ 导演收到：导演正在做的时候，宿主把这条排进「下一轮」队列（snap.queue 是队列里现在有几条）。收下的那一刻
    // 队列变长了（或收下后 3 秒内变长——队列的消息可能晚一拍），这次发送是「排着」，不是「已发」；队列变短 = 'dequeued'
    // （投递了，或他在宿主的队列里撤下了：这里分不出，只是不再说「排着」）。带着条的发送以 30-chat.js 的 sendFate 为准（turnPick 的 open / queued）。
    function sendStep(prev,snap){
      const cur={phase:snap.phase,draft:String(snap.draft||''),att:snap.att||0,queue:snap.queue||0,at:snap.at||0}
      if(cur.phase==='sending'){
        if(prev&&prev.phase==='sending')return {cur:{...cur,held:prev.held},event:null}
        return {cur:{...cur,held:{draft:cur.draft,att:cur.att,queue:prev?prev.queue||0:cur.queue}},event:'sending'}
      }
      if(prev&&prev.phase==='sending'&&cur.phase==='plain'){
        const kept=cur.draft===prev.held.draft&&cur.att===prev.held.att&&(cur.draft.trim()!==''||cur.att>0)
        if(kept)return {cur,event:'failed'}
        return cur.queue>prev.held.queue?{cur,event:'queued'}:{cur:{...cur,sentAt:cur.at},event:'sent'}
      }
      if(prev&&prev.phase==='plain'&&cur.phase==='plain'){
        if(cur.queue>(prev.queue||0)&&prev.sentAt&&cur.at-prev.sentAt<3000)return {cur,event:'queued'}
        if(cur.queue<(prev.queue||0))return {cur,event:'dequeued'}
        const keep=prev.sentAt&&cur.at-prev.sentAt<3000?{...cur,sentAt:prev.sentAt}:cur
        return {cur:keep,event:prev.draft!==cur.draft||prev.att!==cur.att?'edit':null}
      }
      return {cur,event:null}
    }
    // 现在说哪一种。s：
    //   now      现在（ms）
    //   flash    {type:'sent'|'failed',at} 刚按过发送的结果，没有是 null
    //   open / queued  带着条发出去、后台还没记账的有几条 / 其中照「排着」说的有几条（30-chat.js sendsOpen）
    //   work     film.work，导演不在做是 null
    //   things   没发的一共几条（30-chat.js pendingCount：条、他自己打的字、没放回输入口的）
    //   fresh    没看过的新版是第几版（他眼前不是它），没有是 0
    //   refused  没看过的「没改成」[{why}]（turnRefused 的结果长度和第一条的原因）
    //   waiting  导演等他回的件数（灯上的数）
    //   cuts     这部片有几版；bound 有没有导演
    //   old      他眼前是旧的第几版（不是最新那一版），不是就 0
    //   cast     导演出了样子等他挑的设定有几项（25-cards.js）
    //   checking 他眼前这一版是导演先交上来、检查还没做完的（后台 versions[].checking）
    // 返回 null（不说）或 {kind,…}
    function turnPick(s){
      const now=s.now,flash=s.flash,age=flash?now-flash.at:0
      const unsent=s.things||0
      // 导演在做 / 刚发出 / 排着的时候又有东西没发：这一句照说，行尾带一个「还有 N 条没发」的入口（left）。
      // 他眼前是旧版：不管这一行在说什么，行尾都带「看新版」（板头不再另放一个）；没别的可说时就说他在看哪一版。
      const left={...(unsent>0?{left:unsent}:{}),...(s.old>0?{old:s.old}:{})},old=s.old>0?{old:s.old}:{}
      if(flash&&flash.type==='failed')return {kind:'failed'}
      // 宿主收下了、排在导演手头这件事后面：一直说到它离开队列，不说「已发给导演」。
      // 带着条的那次发送（s.open：30-chat.js sendsOpen，宿主收下了、后台还没记账的条数）跟着条的判定走：有一条照「排着」
      // 说（s.queued），这一行也说排着；后台记了账（flash 是 30-chat.js 的 'sent' 事件给的）才说「已发给导演」——
      // 这一行自己看见的「队列没变长」不作数。只有字、没有条的那次发送没有账可对，照旧按宿主收下算。
      if(s.queued>0||flash&&flash.type==='queued')return {kind:'queued',...left}
      const told=flash&&flash.type==='sent'&&(flash.proven||!s.open)
      if(told&&age<TURN_FLASH)return {kind:'sent',...left}
      // 一批超了上限、没提交：导演在做别的也先说这一句，等的是他。
      if(s.ask)return {kind:'budget',...left,...s.ask}
      if(s.work){
        const since=Date.parse(s.work.since),at=Date.parse(s.work.at)
        if(turnStale(s.work,now))return {kind:'quiet',ago:turnAgo(now-at),...left}
        // 导演那一句是什么时候说的（work.sayAt）：过了 1 分钟写「N 分钟前」，过了 5 分钟就不再挂着（那已经不是「刚才」）。
        const said=Date.parse(s.work.sayAt),age=Number.isFinite(said)?now-said:0
        return {kind:'doing',ago:Number.isFinite(since)?turnAgo(now-since):null,say:age>=TURN_SAY_GONE?'':s.work.say||'',
          ...(age>=60000&&age<TURN_SAY_GONE?{sayAgo:Math.floor(age/60000)}:{}),first:!s.cuts,...left}
      }
      // 上一轮没做完：一直说到导演又开工、或有一轮做完。刚又发了一次的，不拿上一次的失败说这一次。
      if(s.stopped&&!(told&&age<TURN_HOLD&&!(Date.parse(s.stopped.at)>flash.at)))
        return {kind:'stopped',why:s.stopped.why||'',...left,...(s.fresh>0?{old:s.fresh}:{})}
      // 发出去了，后台还没来得及说导演开工：先接着说「已发给导演」，别闪回「等你回」再跳成「导演在做」。
      // 这中间他又记下了新的：直接说「你有 N 条还没发」，别让「已发给导演」盖住它。
      if(told&&age<TURN_HOLD&&!unsent)return {kind:'sent',...old}
      if(unsent>0)return {kind:'unsent',n:unsent,...old}
      if(s.fresh>0)return {kind:'newcut',n:s.fresh}
      if(s.refused&&s.refused.n>0)return {kind:'refused',n:s.refused.n,why:s.refused.why||'',...old}
      if(s.old>0)return {kind:'older',n:s.old}
      if(s.cast>0)return {kind:'cast',n:s.cast}
      if(s.waiting>0)return {kind:'waiting',n:s.waiting}
      if(s.checking)return {kind:'checking'}
      if(!s.cuts)return s.bound?{kind:'start'}:null
      return null
    }
    // 一种 → 界面上的字和钮。t 是翻译函数（测试里传原样返回的）。
    // 返回 {text, short（放不下 text 时说的那句，也要是整句）, more（第二句，只在取景框里有地方时说）, acts:[{id,label}], spin, go（整行点下去做什么）}
    function turnWords(p,t){
      if(!p)return null
      const put=(s,o)=>t(s).replace(/\{(\w+)\}/g,(_,k)=>o[k])
      const ago=a=>!a?'':a.k==='lt1'?t('刚开始'):a.k==='min'?put('已经 {n} 分钟',{n:a.m}):put('已经 {h} 小时 {n} 分钟',{h:a.h,n:a.m})
      const newer=p.old?[{id:'newcut',label:t('看新版')}]:[]
      const more=[...(p.left?[{id:'list',label:put('还有 {n} 条没发',{n:p.left})}]:[]),...newer]
      if(p.kind==='failed')return {text:t('没发出去 · 你写的都还在'),acts:[{id:'send',label:t('去发送')}],warn:true}
      if(p.kind==='queued')return {text:t('排在导演手头这件事后面'),acts:more,go:'chat',tip:t('去对话里看导演在做什么')}
      if(p.kind==='sent')return {text:t('已发给导演'),acts:more.length?more:newer,ok:true}
      if(p.kind==='doing'){
        const wait=p.first?t('第一版可能要等半小时左右'):''
        return {text:[t('导演在做'),ago(p.ago),p.say?put(p.sayAgo?'{n} 分钟前：{say}':'刚才：{say}',{say:p.say,n:p.sayAgo}):wait].filter(Boolean).join(' · '),
          more:p.say&&wait?wait:'',acts:more,spin:true,go:'chat',tip:t('去对话里看导演在做什么')}
      }
      if(p.kind==='quiet')return {text:put('导演 {n} 分钟没动静',{n:p.ago.k==='hr'?p.ago.h*60+p.ago.m:p.ago.m}),
        acts:more,go:'chat',tip:t('去对话里看导演在做什么')}
      if(p.kind==='stopped'){   // short: said instead where the line has no room for the long one
        if(p.why==='login')return {text:t('导演没接上，因为 DSH 还没登录模型'),short:t('还没登录模型'),more:t(p.door?'你的话还在右边，登录后再发':'你的话还在右边。到 DSH「设置」的「模型」里填好密钥，再发一次'),
          acts:[...(p.door?[{id:'login',label:t('去登录'),main:true}]:[]),...more],warn:true}
        if(p.why==='again')return {text:t('登录好了，到右边把那句话再发一次'),short:t('登录好了，再发一次'),acts:[{id:'chat',label:t('看看'),main:true},...more],ok:true}
        return {text:t('导演这一轮没做完，原因在右边'),short:t('这一轮没做完'),more:t('你的话没丢，也在右边'),acts:[{id:'chat',label:t('看看')},...more],warn:true}
      }
      if(p.kind==='unsent')return {text:put('你有 {n} 条还没发给导演',{n:p.n}),short:put('{n} 条没发',{n:p.n}),acts:[{id:'list',label:t('看看')},{id:'send',label:t('去发送'),main:true},...newer]}
      if(p.kind==='newcut')return {text:put('新的一版好了 · 第 {n} 版',{n:p.n}),acts:[{id:'newcut',label:t('看新版'),main:true}]}
      if(p.kind==='budget'&&!p.to)return {text:p.said,acts:[{id:'chat',label:t('看看'),main:true},...more],warn:true}
      if(p.kind==='budget')return {text:p.said||put('这一批约 {n}，上限只剩 {m}',{n:p.n,m:p.m}),short:p.said||t('上限不够了'),warn:!!p.said,acts:[{id:'less',label:t('用拍好的做完')},{id:'raise',label:put('加到 {n}，接着拍',{n:p.to}),main:true}]}
      if(p.kind==='refused')return {text:p.n>1?put('导演回话了：有 {n} 条没改成',{n:p.n}):t('导演回话了：没改成'),more:p.n>1?'':saidBody(p.why),acts:[{id:'refused',label:t('看看'),main:true},...newer]}
      if(p.kind==='checking')return {text:t('导演还在检查这一版'),acts:[]}
      if(p.kind==='older')return {text:put('你在看第 {n} 版',{n:p.n}),acts:[{id:'newcut',label:t('看新版'),main:true}]}
      if(p.kind==='cast')return {text:put('导演出了样子给你挑 · {n} 项',{n:p.n}),acts:[{id:'cast',label:t('看看'),main:true}]}
      if(p.kind==='waiting')return {text:put('导演有 {n} 件事等你回',{n:p.n}),short:put('{n} 件等你回',{n:p.n}),acts:[{id:'lamp',label:t('看看')}]}
      if(p.kind==='start')return {text:t('说一句想拍什么，按发送'),acts:[]}
      return null
    }
    // </pure:turn>
    // 旧数据只存一条「读到哪一刻」；以后按意见记他看到的那一次答复。
    const TURN_READ='cb-turn-read'
    function turnRead(id){try{return JSON.parse(localStorage.getItem(TURN_READ)||'{}')[id]||''}catch{return ''}}
    function turnMarkRead(id,n){
      try{
        const all=JSON.parse(localStorage.getItem(TURN_READ)||'{}')
        const prev=all[id],at=n.answer?.at
        if(!at||String(prev?.seen?.[n.id]||'')>=at)return
        all[id]={since:typeof prev==='string'?prev:prev?.since,seen:{...prev?.seen,[n.id]:at}}
        localStorage.setItem(TURN_READ,JSON.stringify(all))
      }catch{}   // not stored: the line says it once more next time
    }
    // 他看过的最新一版（按片记在这台机器上）。后台的 film.seen 要等那一版的事都过完才记，在那之前他明明看过新版，回头看
    // 旧版时不该再说「新的一版好了」。
    const TURN_CUT='cb-turn-cut'
    function turnCutSeen(id){try{return JSON.parse(localStorage.getItem(TURN_CUT)||'{}')[id]||''}catch{return ''}}
    function turnMarkCut(id,label){
      try{
        const all=JSON.parse(localStorage.getItem(TURN_CUT)||'{}')
        if(!label||all[id]===label)return
        all[id]=label;localStorage.setItem(TURN_CUT,JSON.stringify(all))
      }catch{}   // same
    }
    // DSH 自己的登录：打开登录框（accountSignIn，DSH 留给别的插件用的入口）和他登没登录（accountUi）。两样都跟着 DSH 的
    // 账号功能来去，没有就是没有：那时只写到哪里去登录，不去点 DSH 自己的界面。
    const account={open:null,on:undefined,at:0},accountWatch=new Set()
    function accountDoor(ctx){
      const tell=()=>accountWatch.forEach(f=>f())
      ctx.inject(['accountSignIn'],scope=>{scope.effect(()=>{
        account.open=()=>scope.accountSignIn.open();tell()
        return ()=>{account.open=null;tell()}
      },'clapperboard: sign in')})
      ctx.inject(['accountUi'],scope=>{scope.effect(()=>{
        const read=()=>{
          const view=scope.accountUi.getSnapshot()?.view,on=view?view.status==='credential-stored':undefined
          if(on===account.on)return
          if(on&&account.on===false)account.at=Date.now()
          account.on=on;tell()
        }
        const off=scope.on('account-ui/change',read)
        read()
        return ()=>{off?.();account.on=undefined;tell()}
      },'clapperboard: signed in')})
    }
    // 发送那一刻：订这部片导演的输入口。冷换绑时输入口后到，跟着 chipAwake / retainInfo 重订（同 useChipRev）。
    function useSendWatch(sid,onSent){
      const [flash,setFlash]=useState(null),cb=useRef(onSent)
      cb.current=onSent
      useEffect(()=>{
        setFlash(null)
        if(!sid)return
        let input=null,stop=null,prev=null
        const read=()=>{
          let s
          try{s=input.state.getSnapshot()}catch{return}
          const r=sendStep(prev,{phase:s.phase,draft:s.draft,att:(s.attachmentIds||[]).length,queue:(s.queue||[]).length,at:Date.now()})
          prev=r.cur
          if(r.event==='sent'){setFlash({type:'sent',at:Date.now()});cb.current?.()}
          else if(r.event==='queued'){setFlash({type:'queued',at:Date.now()});cb.current?.()}
          // 离开队列了：不再说「排着」，问后台它到哪了（导演开工了行上自己会说；被撤下的回到「还没发」）。
          else if(r.event==='dequeued'){setFlash(f=>f&&f.type==='queued'&&!(s.queue||[]).length?null:f);cb.current?.()}
          else if(r.event==='failed')setFlash({type:'failed',at:Date.now()})
          else if(r.event==='sending'||r.event==='edit')setFlash(f=>f&&f.type==='failed'?null:f)
        }
        function attach(){
          const next=chipInputOf(sid)
          if(next===input)return
          stop?.();stop=null;input=next;prev=null
          if(input){stop=input.state.subscribe(read);read()}
        }
        chipAwake.add(attach);attach()
        const untie=composerWatch(sid,attach)
        return ()=>{chipAwake.delete(attach);untie?.();stop?.()}
      },[sid])
      // 后台记了账（30-chat.js settleSends 的 'sent'）：这才是「已发给导演」；条的去向变了（排着 / 撤下了）跟着重画。
      const [,tick]=React.useReducer(n=>n+1,0)
      useThings(e=>{
        if(e.sid!==sid)return
        if(e.type==='sent')setFlash({type:'sent',at:Date.now(),proven:true})
        else if(e.type==='queued'||e.type==='unsent')tick()
      })
      // 「已发给导演」到点自己让位：到点重画一次。
      useEffect(()=>{
        if(flash?.type!=='sent')return
        const a=setTimeout(tick,TURN_FLASH+30),b=setTimeout(()=>setFlash(f=>f===flash?null:f),TURN_HOLD+30)
        return ()=>{clearTimeout(a);clearTimeout(b)}
      },[flash])
      return flash
    }
    // 这部片现在该说哪一句。film 是片栏那一行或 GET film 的 film（都带 work、counts、seen）；data 是 GET film 的整包
    //（空片没有）；viewing 是他眼前那一版的名字。
    function useTurn({film,data,sid,viewing,refresh,hush}){
      const id=film.id
      useCastDue()
      // 发出去之后那几次补问跟着这部片走：换了片（或这一行卸了）就取消，不拿上一部片的 refresh 去问。
      const later=useRef([])
      useEffect(()=>()=>{later.current.forEach(clearTimeout);later.current=[]},[id])
      const flash=useSendWatch(sid,()=>{
        // 发出去了：马上、隔一下各问一次后台（导演开工要一两秒才看得出来），不等 10 秒那一轮。
        for(const ms of [600,2500,6000,11000])later.current.push(setTimeout(()=>{try{refresh?.()}catch{};refreshList()},ms))   // the ten-second round asks again
      })
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(bump),[])
      useEffect(()=>{accountWatch.add(bump);return ()=>{accountWatch.delete(bump)}},[])
      // 等你回的件数：和灯、片栏封面角标同一个数（19-said.js cbWaiting），它变了跟着重画。
      useWaiting()
      // 导演开工 / 停下的那一刻：片栏那一行跟着问一次，不等它自己那一轮（两处说的要是同一件事）。
      const doing=!!film.work,was=useRef(doing)
      useEffect(()=>{if(was.current!==doing){was.current=doing;refreshList()}},[doing])
      // 「已经 6 分钟」自己走：导演在做的时候每 15 秒重画一次。
      useEffect(()=>{
        if(!film.work)return
        const timer=setInterval(bump,15000)
        return ()=>clearInterval(timer)
      },[!!film.work])
      const versions=data?.versions||[],latest=versions.at(-1)
      const no=turnRefused(data?.notes,turnRead(id))
      useEffect(()=>{if(latest&&viewing===latest.label)turnMarkCut(id,latest.label)},[id,viewing,latest?.label])
      const sends=sendsOpen(sid)
      // 直接发出（没排队）到后台记账之间那一小会儿（通常不到一秒，最多 1.5 秒）：这一行先不换话——不抢着说「已发给导演」，
      // 也不闪一下别的再跳回来。记了账就说已发；1.5 秒还没记上就照「排着」说。
      const lastPick=useRef(null)
      const unsure=!!flash&&flash.type==='sent'&&!flash.proven&&sends.open>0&&!sends.queued&&Date.now()-flash.at<1500
      const why=stoppedWhy(film.director?.stopped,account),pick=unsure&&lastPick.current?lastPick.current:turnPick({now:Date.now(),stopped:why===null?null:{at:film.director.stopped.at,why},flash,open:sends.open,queued:sends.queued,ask:budgetAsk(film),work:film.work||null,things:pendingCount(id),
        fresh:latest&&latest.label!==film.seen&&viewing!==latest.label&&turnCutSeen(id)!==latest.label?versions.length:0,
        refused:{n:no.length,why:no[0]?.answer?.text||''},waiting:hush?.wait?0:cbWaiting(film).n,cuts:versions.length||(film.latest?1:0),bound:!!sid,
        old:latest&&viewing&&viewing!==latest.label?versions.findIndex(x=>x.label===viewing)+1:0,cast:hush?.cast?0:castDue(id),
        checking:!hush?.wait&&!!latest&&(!viewing||viewing===latest.label)&&latest.checking===true})
      if(!unsure)lastPick.current=pick
      return {pick,say:turnWords(pick?.kind==='stopped'?{...pick,door:!!account.open}:pick,s=>t(here(s))),target:no[0],readRefused:()=>{turnMarkRead(id,no[0]);bump()}}
    }
    // 「还没发」清单：每行缩图、一句话、× 删掉（走 removeThing：各处分身一起消失，原位出「已删掉 · 恢复」）。
    // 他自己打的、还没发的字算一条，只列出来（要改要删在输入口里）。
    function TurnList({film,close,send}){
      const [,bump]=React.useReducer(n=>n+1,0),[busy,lock]=useState(''),[stuck,fail]=useState(null),box=useRef()
      useEffect(()=>onPending(bump),[])
      useEffect(()=>{box.current?.focus({preventScroll:true})},[])
      const list=pending(film),own=pendingWords(film),kept=pendingKept(film),out=!!(kept.words||kept.notes)
      useEffect(()=>{if(!list.length&&!own&&!out)close()},[list.length,!!own,out])
      const off=async x=>{
        if(busy)return
        lock(x.key);fail(null)
        // Host or the box said no: nothing was deleted, the row is still here, and he is told.
        try{await removeThing(film,x.key)}catch(err){fail({err,x})}
        lock('')
      }
      return h('div',{ref:box,className:'cb-pop cb-turn-list',role:'dialog','aria-label':t('还没发给导演的'),tabIndex:-1,
          onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();close()}}},
        div('cb-line cb-turn-list-head',h('b',null,t('还没发给导演的')),span('cb-grow'),tool('close','关闭',close)),
        div('cb-turn-list-rows',list.map(x=>h('div',{className:'cb-line cb-turn-item'+(busy===x.key?' going':''),key:x.key},
          x.see?h('img',{src:x.see,alt:'',draggable:false,onError:e=>{e.target.style.visibility='hidden'}}):span('cb-turn-nopic'),
          cut(words(x.say)||t('意见')),span('cb-grow'),
          tool('close','删掉这条',()=>off(x),{disabled:!!busy}))),
          own&&h('div',{className:'cb-line cb-turn-item',key:'own'},span('cb-turn-nopic',icon('pen')),
            h('span',{className:'cb-turn-own'},h('b',null,t('你写的一段话')),cut(own))),
          // Not in the box: 去发送 brings out the director's column, where the card with these words and what to do is.
          out&&h('div',{className:'cb-line cb-turn-item',key:'kept'},span('cb-turn-nopic',icon('pen')),
            h('span',{className:'cb-turn-own'},h('b',null,t('没放进输入框的')),cut([kept.words,kept.notes&&t('{n} 条意见').replace('{n}',kept.notes)].filter(Boolean).join(' · '))))),
        stuck&&list.some(x=>x.key===stuck.x.key)&&failure(stuck.err,()=>off(stuck.x)),
        div('cb-line cb-turn-list-foot',span('cb-grow'),btn(t('去发送'),()=>{close();send()},'cb-turn-main')))
    }
    // 工具行下面的那一行。位置一直留着（空着也占这一行的高），所以它出现、换话、走掉，画面和胶片都不动。
    // over：还没有片、板子上摆着故事的时候（30-chat.js Void），这一行在板头下面，故事让出这一行的高。那时不说「说一句
    // 想拍什么」（他已经说过了），别的照说：发没发出去、导演做到哪了、你有几条还没发。
    // 放不下的时候换短句，不截断：先按长句量一次，装不下才换（.cb-turn-tight，样式在下面）；短句也装不下，「看看」先收起；
    // 收起了还装不下（刚换完角度，多出「撤销」），只留「去发送」：几条没发，输入口里看得见。
    function turnFit(pill){
      if(!pill)return
      pill.classList.remove('cb-turn-tight','cb-turn-least','cb-turn-bare')
      // 按小数量：scrollWidth 是取整的，差半个像素也会出省略号。
      const wide=s=>pill.querySelector(s)?.getBoundingClientRect().width||0
      const tight=wide('.cb-turn-long')>wide('.cb-turn-text')+.05
      pill.classList.toggle('cb-turn-tight',tight)
      const over=()=>wide('.cb-turn-short')>wide('.cb-turn-say')+.05,least=tight&&over()
      pill.classList.toggle('cb-turn-least',least)
      pill.classList.toggle('cb-turn-bare',least&&over())
    }
    function TurnFit({long,short}){
      const at=useRef(),fit=()=>turnFit(at.current?.closest('.cb-turn-pill'))
      useLayoutEffect(fit)
      useLayoutEffect(()=>{
        const seen=new ResizeObserver(fit)
        seen.observe(at.current.closest('.cb-turn-row'))
        return ()=>seen.disconnect()
      },[])
      return group(h('span',{ref:at,className:'cb-turn-long'},long),h('span',{className:'cb-turn-short'},short))
    }
    function TurnLine({film,data,sid,viewing,refresh,goLatest,openNotes,openLamp,showChat,over}){
      // 一屏只说一件事（21-say.js）：气泡弹着、灯的清单或设定开着时，这一行不再说「等你回」「给你挑」（它们正在说）；
      // 「还没发」清单开着时，行上的「看看 / 去发送」让给清单里的那一个。
      const [list,setList]=useState(false),up=useAsking()
      useSayUp('unsent',list)
      const rule=sayNow({panel:sayPanel(up),bubble:up.bubble,turn:'waiting'})
      const turn=useTurn({film,data,sid,viewing,refresh,hush:{wait:!rule.turn,cast:!!up.cards||!!up.bubble||!!sayPanel(up)}}),{readRefused}=turn
      const pick=over&&turn.pick?.kind==='start'?null:turn.pick
      const said=pick&&turn.say,say=said?.short?{...said,text:h(TurnFit,{long:said.text,short:said.short})}:said
      const kind=pick?.kind||''
      const hasList=kind==='unsent'||!!pick?.left
      useEffect(()=>{if(!hasList)setList(false)},[hasList])
      const toSend=()=>{showChat?.();setTimeout(()=>turnToComposer(sid,true),60)}
      const toChat=()=>{showChat?.();setTimeout(turnChatBottom,120)}
      // 只在目标行真正出现后读掉这一条；关掉列表或切走就撤掉观察。
      const refused=()=>{
        const n=turn.target
        if(!n)return
        let watch
        openNotes?.(n.version,{id:n.id,at:n.answer.at,ref:el=>{
          watch?.disconnect();watch=null
          if(!el)return
          el.scrollIntoView({block:'center'})
          const observer=new IntersectionObserver(([e])=>{
            if(watch!==observer||!e.isIntersecting||!e.intersectionRatio||!el.isConnected||document.hidden)return
            observer.disconnect();watch=null;readRefused()
          },{threshold:[0,.5]})
          watch=observer;watch.observe(el)
        }})
      }
      const acts={login:()=>account.open?.(),chat:toChat,list:()=>setList(x=>!x),send:toSend,newcut:goLatest,lamp:openLamp,refused,cast:()=>openCast(film.id),...budgetActs(film,refresh)}
      const shownActs=say?say.acts.filter(a=>acts[a.id]&&!(list&&kind==='unsent'&&a.id!=='newcut')):[]
      const body=say&&group(
        say.spin&&h('i',{className:'cb-turn-spin','aria-hidden':true}),
        say.ok&&icon('check'),
        h('span',{className:'cb-turn-text'},say.text),
        say.more&&(kind==='refused'||kind==='stopped')&&h('span',{className:'cb-turn-why'},kind==='refused'?'「'+say.more+'」':say.more))
      return h('div',{className:'cb-turn-row'+(over?' cb-turn-over':'')},
        list&&hasList&&h(TurnList,{film:film.id,close:()=>setList(false),send:toSend}),
        say&&h('div',{key:kind==='sent'||kind==='failed'?'send':kind,className:'cb-turn-pill'+(say.warn?' warn':'')+(say.ok?' ok':''),'data-kind':kind,role:'status'},
          say.go?btn(group(body,icon('next')),toChat,'cb-turn-go',{title:say.tip}):h('span',{className:'cb-turn-say'},body),
          shownActs.map(a=>btn(a.label,acts[a.id],'cb-turn-act'+(a.main?' cb-turn-main':''),{key:a.id,'aria-expanded':a.id==='list'?list:undefined}))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* The row under the tools row: always 44 high, so the picture never moves when the line comes, changes or goes. */
 .cb-turn-row{position:relative;flex:none;display:flex;align-items:center;min-width:0;height:44px;padding:0 16px}
 /* The director's column as an open drawer lies over the end of this row, and with it over the button he needs. */
 .cb-split-drawer .cb-under>.cb-turn-row{transition:padding-right 240ms var(--curve)}
 .cb-split-open .cb-under>.cb-turn-row{padding-right:calc(var(--cb-chat-w) + 4px)}
 .cb-turn-pill{display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;height:44px;padding:0 0 0 16px;border-radius:999px;background:var(--raise);
  color:var(--ink);font-size:14px;line-height:20px;animation:cb-turn-in 220ms var(--curve)}
 .cb-turn-pill.warn{background:color-mix(in srgb,var(--pink) 24%,var(--stage))}
 .cb-turn-pill.ok svg{flex:none;width:16px;height:16px;color:var(--blue)}
 .cb-turn-pill:not(:has(button)){padding-right:16px}
 .cb-turn-say,.cb-turn-pill .cb-turn-go{display:flex;align-items:center;gap:8px;min-width:0;flex:0 1 auto}
 .cb-turn-pill .cb-turn-go{height:44px;margin:0 0 0 -16px;padding:0 12px 0 16px;border-radius:999px;font-weight:400;text-align:left}
 .cb-turn-pill .cb-turn-go:hover{background-color:var(--raise-2)}
 .cb-turn-pill .cb-turn-go>svg:last-child{flex:none;width:14px;height:14px;color:var(--dim)}
 .cb-turn-text{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500}
 .cb-turn-pill:not(.cb-turn-tight) .cb-turn-short,.cb-turn-tight .cb-turn-long{display:none}
 .cb-turn-tight .cb-turn-text{flex:none}
 .cb-turn-pill.cb-turn-tight{gap:0;padding-left:12px}
 .cb-turn-pill.cb-turn-tight .cb-turn-act{padding:0 8px}
 .cb-turn-pill.cb-turn-least[data-kind=unsent] .cb-turn-act[aria-expanded]{display:none}
 .cb-turn-pill.cb-turn-least[data-kind=unsent] .cb-turn-main{margin-left:8px}
 .cb-turn-pill.cb-turn-bare[data-kind=unsent]{padding-left:0}
 .cb-turn-pill.cb-turn-bare[data-kind=unsent] .cb-turn-say{display:none}
 .cb-turn-pill.cb-turn-bare[data-kind=unsent] .cb-turn-main{margin-left:0}
 /* Nothing but 看看 left of it: the lamp above carries the same number. */
 .cb-turn-pill.cb-turn-least[data-kind=waiting]{display:none}
 .cb-turn-why{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--sub)}
 /* 有原因跟在后面时，让的是原因，前面那句不截 */
 .cb-turn-pill:has(.cb-turn-why) .cb-turn-text{flex:none}
 /* Whole or not at all: what does not fit beside the first sentence goes to a second row, which is not shown. */
 .cb-turn-pill[data-kind=stopped] .cb-turn-say{flex-wrap:wrap;height:22px;line-height:22px;gap:0 8px;overflow:hidden}
 .cb-turn-pill[data-kind=stopped] .cb-turn-text{flex:0 1 auto;max-width:100%}
 .cb-turn-pill.cb-turn-least[data-kind=stopped] .cb-turn-act[aria-expanded]{display:none}
 .cb-turn-pill .cb-turn-act{flex:none;height:44px;border:4px solid transparent;background-clip:padding-box;padding:0 12px;border-radius:999px;font-size:13px;font-weight:600;color:var(--ink);white-space:nowrap;background:var(--raise-2)}
 .cb-turn-pill .cb-turn-act:hover{filter:brightness(1.15)}
 .cb-turn-pill .cb-turn-act.cb-turn-main,.cb-turn-list .cb-turn-main{background-color:var(--ink);color:var(--stage)}
 .cb-turn-pill .cb-turn-act+.cb-turn-act{margin-left:2px}
 .cb-turn-pill .cb-turn-act:first-of-type{margin-left:6px}
 /* 还没有片、板子上是故事：这一行在板头下面，故事往下让 44 */
 .cb-turn-row.cb-turn-over{position:absolute;z-index:3;left:0;right:0;top:64px;padding-top:0}
 .cb-view:has(>.cb-turn-over)>.cb-story{padding-top:44px}
 .cb-turn-over .cb-turn-list{bottom:auto;top:calc(100% + 2px)}
 /* 取景框里的同一句 */
 .cb-void-say p.cb-turn-void{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}
 .cb-void-say p.cb-turn-void>svg{flex:none;width:16px;height:16px;color:var(--blue)}
 .cb-void-say p.cb-turn-void[data-kind=stopped]{color:var(--ink)}
 .cb-void-say p.cb-turn-more{color:var(--sub)}
 /* 转动的小记号：导演在做 */
 .cb-turn-spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid color-mix(in srgb,var(--focus) 28%,transparent);border-top-color:var(--focus);
  animation:cb-turn-spin 900ms linear infinite}
 @keyframes cb-turn-spin{to{rotate:360deg}}
 @keyframes cb-turn-in{from{opacity:0;translate:0 4px}}
 /* 「还没发」清单：从这一行往上开，不动别的 */
 .cb-turn-list{left:12px;bottom:calc(100% + 2px);width:min(calc(100% - 24px),384px);max-height:min(60vh,420px);display:flex;flex-direction:column;padding:12px;
  outline:none;animation:cb-turn-in 200ms var(--curve)}
 .cb-turn-list>.cb-notice{position:static;flex:none;align-self:stretch;translate:none;margin:8px 0 0;max-width:none}
 .cb-turn-list-head b{font-size:14px;font-weight:600}
 .cb-turn-list-say{margin:2px 0 8px;font-size:13px;line-height:19px;color:var(--sub)}
 .cb-turn-list-rows{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px}
 .cb-turn-item{gap:10px;min-height:52px;padding:4px 0 4px 4px;border-radius:8px;font-size:14px}
 .cb-turn-item.going{opacity:.4}
 .cb-turn-item img,.cb-turn-nopic{flex:none;width:64px;height:40px;border-radius:4px;object-fit:cover;background:var(--well)}
 .cb-turn-nopic{display:flex;align-items:center;justify-content:center;color:var(--dim)}
 .cb-turn-nopic svg{width:16px;height:16px}
 .cb-turn-own{display:flex;flex-direction:column;min-width:0}
 .cb-turn-own b{font-size:13px;font-weight:500;color:var(--sub)}
 .cb-turn-item .cb-tool{flex:none;border-radius:50%;color:var(--sub)}
 .cb-turn-item .cb-tool:hover{background-color:var(--raise-2);color:var(--ink)}
 .cb-turn-list-foot{margin-top:8px}
 .cb-turn-list .cb-turn-main{height:36px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:600}
 /* 「意见」里：导演没改成 */
 .cb-note.cb-note-no{flex-wrap:wrap;row-gap:2px}
 .cb-note-state{flex:none;padding:1px 8px;border-radius:999px;background:color-mix(in srgb,var(--pink) 24%,var(--panel));font-size:13px;line-height:18px;font-weight:600;white-space:nowrap}
 .cb-note-why{flex:1 0 100%;padding:0 4px 4px;font-size:13px;line-height:19px;color:var(--sub);user-select:text}
 /* 片栏：正在做的那部片，日期那一行换成「导演在做」 */
 .cb-rail-when.doing{color:var(--focus)}
 @media(prefers-reduced-motion:reduce){.cb-turn-pill,.cb-turn-list{animation:none}.cb-turn-spin{animation-duration:2.4s}}
}`)
