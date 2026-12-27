    // ------------------------------------------------------------------ 花费: the most this film may cost
    // Three places, one number: a small button in the start box when the film begins, the same button in the head for as
    // long as the film lives, and the line under the picture when a batch did not fit (18-turn.js). The money is counted by
    // the skill (skill/scripts/budget.py) and kept with the film (host/budget.js); nothing is worked out twice here.
    const budgetWords={'花费':'Spending','花费上限':'Spending limit','不设上限':'No limit','最多 {n}':'Up to {n}','上限 {n}':'Limit {n}','没设上限':'No limit set',
      '没记到花费':'No spending on record','还没花钱':'Nothing spent yet','花了约 {n}':'About {n} spent','拍了 {a} 秒，成片用上 {b} 秒':'Shot {a}s, {b}s used in the cut','拍了 {a} 秒':'Shot {a}s',
      '最多花多少':'Most to spend','还能拍大约 {n} 秒':'About {n}s of footage left','大约能拍 {n} 秒':'About {n}s of footage','已经到上限，不会再拍新的':'At the limit. Nothing new will be shot',
      '另有 {n} 条不知道价钱，没算进来':'{n} more with no known price, not counted','自己填':'Other','别的数':'Another amount','没改成，再按一次':'Not changed. Press again',
      '按官方价估的，和账单会差一点':'Estimated from list prices; the bill may differ a little','上限加好了，导演没收到，去右边说「接着拍」':'The limit is raised but the director did not hear: tell it to go on','导演没收到，再按一次':'The director did not hear. Press again',
      '这部片最多花多少，拍到这个数就停下来问你':'The most this film may cost. It stops and asks you there','花费：点开看花了多少、改上限':'Spending: what it came to, and the limit',
      '这一批约 {n}，上限只剩 {m}':'This batch is about {n}; {m} is left','上限不够了':'Over the limit','用拍好的做完':'Finish with what we have','加到 {n}，接着拍':'Raise to {n} and go on','等你加钱':'Over the limit'}
    Object.assign(en,budgetWords)
    Object.assign(zh,Object.fromEntries(Object.keys(budgetWords).map(k=>[k,k])))
    // Footage at the list price of the model films start on is just under 1 yuan a second.
    const BUDGET_PICKS=[50,100,200,500,1000],BUDGET_SECOND=1
    const budgetMoney=n=>'¥'+(n<10?String(Math.round(n*10)/10):String(Math.round(n)))
    // The amount one press raises it to: this batch with a tenth to spare, as a round number.
    function budgetNext(ask){
      const want=(ask.spent+ask.need)*1.1,step=want<100?10:want<500?50:100
      return Math.ceil(want/step)*step
    }
    // What the line under the picture needs of a batch that did not fit, in his words.
    // `said`: the last press did not get through to the director; it stays until the director is at work again.
    const budgetSays=new Map(),budgetWatch=new Set()
    function budgetAsk(film){
      const ask=film.budget?.ask,said=budgetSays.get(film.id)
      if(ask)return {n:budgetMoney(ask.need),m:budgetMoney(ask.left),to:budgetMoney(budgetNext(ask)),...(said?{said}:{})}
      return said&&!film.work?{said}:null
    }
    function budgetSay(id,text){text?budgetSays.set(id,text):budgetSays.delete(id);budgetWatch.forEach(f=>f())}
    async function budgetPut(film,body,refresh){
      try{
        const r=await post('budget.set',{film:film.id,...body})
        budgetSay(film.id,r.told===false?t(body.go?'导演没收到，再按一次':'上限加好了，导演没收到，去右边说「接着拍」'):'')
        await Promise.all([refreshList(),refresh?.()])
        return true
      }catch(e){console.warn('[clapperboard] budget',e);budgetSay(film.id,t('没改成，再按一次'));return false}
    }
    const budgetActs=(film,refresh)=>({less:()=>budgetPut(film,{go:'less'},refresh),raise:()=>budgetPut(film,{cap:budgetNext(film.budget.ask)},refresh)})
    // Which amounts to offer: round ones above what is spent already, the one he set always among them.
    function budgetPicks(cap,spent){
      const above=BUDGET_PICKS.filter(n=>n>(spent||0)),top=(spent||0)>=1000?[Math.ceil(spent*1.5/500)*500]:[]
      const three=[...above,...top].slice(0,3)
      return cap&&!three.includes(cap)?[...three.slice(0,2),cap].sort((a,b)=>a-b):three
    }
    function BudgetRing({part,over}){
      return h('svg',{className:'cb-budget-ring'+(over?' over':''),width:20,height:20,viewBox:'0 0 20 20','aria-hidden':true,fill:'none'},
        h('circle',{cx:10,cy:10,r:8,className:'way'}),part>0&&h('circle',{cx:10,cy:10,r:8,className:'got',pathLength:100,strokeDasharray:Math.max(2,Math.min(100,part*100))+' 100',transform:'rotate(-90 10 10)'}),
        part==null&&h('path',{d:'M6.8 5.6 10 9.8l3.2-4.2M10 9.8v5M7.4 11h5.2'}))
    }
    function BudgetPanel({film,close,refresh,start}){
      const row=film.budget||{},[more,count]=useState(null),[held,hold]=useState(undefined),[busy,wait]=useState(false),[own,write]=useState(null)
      const me=useRef(),[,again]=React.useReducer(n=>n+1,0)
      useEffect(()=>{budgetWatch.add(again);return ()=>{budgetWatch.delete(again)}},[])
      useEffect(()=>{let on=true;if(!start)request('budget',{film:film.id}).then(d=>{if(on&&d?.budget)count(d.budget)},()=>{});return ()=>{on=false}},[film.id])
      // It opens under its button and stays inside the board, whatever the width.
      useLayoutEffect(()=>{
        const el=me.current,room=(el.closest('.cb-view')||el.closest('.cb-page')).getBoundingClientRect(),at=el.parentElement.getBoundingClientRect(),w=el.offsetWidth
        el.style.left=limit(0,room.left+8-at.left,Math.max(room.left+8-at.left,room.right-8-w-at.left))+'px'
        if(start&&at.bottom+el.offsetHeight+8>room.bottom){el.style.top='auto';el.style.bottom='calc(100% + 4px)'}
      },[])
      useEffect(()=>{
        const down=e=>{if(!e.target.closest?.('.cb-budget'))close()}
        document.addEventListener('pointerdown',down,true)
        return ()=>document.removeEventListener('pointerdown',down,true)
      },[])
      const cap=held!==undefined?held:row.cap??null,spent=more?.spent??row.spent,left=cap?cap-(spent||0):null
      const fill=(s,n)=>t(s).replace('{n}',n)
      async function set(n){
        if(busy||n===cap)return
        wait(true);hold(n)
        if(!await budgetPut(film,{cap:n},refresh))hold(undefined)
        wait(false)
      }
      const enter=()=>{const n=Math.round(Number(own));write(null);if(n>0&&n<=1e6)set(n)}
      const said=budgetSays.get(film.id),shot=more?.shot
      return h('div',{ref:me,className:'cb-pop cb-budget-pop',role:'dialog','aria-label':t('花费'),onKeyDown:e=>{e.stopPropagation();if(e.key==='Escape')close()}},
        !start&&h('p',{className:'cb-budget-sum',title:t('按官方价估的，和账单会差一点')},h('b',null,spent?fill('花了约 {n}',budgetMoney(spent)):t(film.latest||row.unknown>0?'没记到花费':'还没花钱')),
          shot>0&&span('',more.used!=null?t('拍了 {a} 秒，成片用上 {b} 秒').replace('{a}',Math.round(shot)).replace('{b}',Math.round(more.used)):t('拍了 {a} 秒').replace('{a}',Math.round(shot)))),
        !start&&cap>0&&h('i',{className:'cb-budget-bar'+(left<=0?' over':''),'aria-hidden':true},h('i',{style:{width:Math.min(100,(spent||0)/cap*100)+'%'}})),
        h('p',{className:'cb-budget-name'},h('b',null,t('最多花多少')),cap>0&&span('',left>=1?fill(spent?'还能拍大约 {n} 秒':'大约能拍 {n} 秒',Math.floor(left/BUDGET_SECOND)):t('已经到上限，不会再拍新的'))),
        h('div',{className:'cb-budget-picks',role:'radiogroup','aria-label':t('最多花多少')},
          [null,...budgetPicks(cap,spent)].map(n=>btn(n===null?t('不设上限'):budgetMoney(n),()=>set(n),n===cap?'cb-on':'',{key:String(n),role:'radio','aria-checked':n===cap,disabled:busy})),
          own===null?btn(t('自己填'),()=>write(''),'',{disabled:busy}):h('span',{className:'cb-budget-own'},'¥',h('input',{autoFocus:true,inputMode:'numeric',value:own,maxLength:7,'aria-label':t('别的数'),
            onChange:e=>write(e.target.value.replace(/\D/g,'')),onBlur:enter,onKeyDown:e=>{if(e.nativeEvent?.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();enter()}else if(e.key==='Escape'){e.stopPropagation();write(null)}}}))),
        !start&&row.unknown>0&&h('p',{className:'cb-budget-note'},fill('另有 {n} 条不知道价钱，没算进来',row.unknown)),
        said&&h('p',{className:'cb-budget-note',role:'alert'},said))
    }
    // start: in the box he begins in, where it says what it is; in the head it says how far it is.
    // named: an empty film's head has the room to say it in words before anything is set.
    function BudgetEntry({film,refresh,start,named}){
      const [open,show]=useState(false),row=film.budget
      useEffect(()=>{if(start)return;setAsking('budget',open);return ()=>setAsking('budget',false)},[open])
      if(!row)return null
      const {cap,spent}=row,over=!!row.ask||cap>0&&spent>=cap
      const words=start||named&&!cap&&!spent?t(cap?'最多 {n}':'花费上限').replace('{n}',budgetMoney(cap||0)):cap?budgetMoney(spent||0)+' / '+Math.round(cap):spent?budgetMoney(spent):''
      const tip=t(start?'这部片最多花多少，拍到这个数就停下来问你':'花费：点开看花了多少、改上限')
      return span('cb-budget',btn(group(h(BudgetRing,{part:cap?(spent||0)/cap:null,over}),words&&span('cb-budget-word',words)),()=>show(!open),'cb-budget-entry'+(open?' cb-on':'')+(start?' start':''),
          {'aria-expanded':open,'aria-label':(words?words+' · ':'')+tip,'data-tip':open?undefined:tip,'data-tip-at':start?undefined:'left'}),
        open&&h(BudgetPanel,{film,refresh,start,close:()=>show(false)}))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-budget{position:relative;display:inline-flex;flex:none}
 .cb-view .cb-budget-entry{display:inline-flex;align-items:center;gap:6px;height:44px;min-width:44px;padding:0 10px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;
  color:var(--sub);font-size:14px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}
 .cb-view .cb-budget-entry:hover,.cb-view .cb-budget-entry.cb-on{background-color:var(--raise-2);color:var(--ink)}
 .cb-budget-ring{flex:none}
 .cb-budget-ring circle{stroke-width:3}.cb-budget-ring .way{stroke:var(--raise-2)}.cb-budget-ring .got{stroke:var(--blue);stroke-linecap:butt}
 .cb-budget-ring:not(:has(.got)) .way{stroke:currentColor;stroke-width:1.6}
 .cb-budget-ring path{stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
 .cb-budget-ring.over .got{stroke:var(--pink)}
 .cb-budget-entry:hover .way,.cb-budget-entry.cb-on .way{stroke:color-mix(in srgb,var(--ink) 22%,transparent)}
 .cb-budget-entry:is(:hover,.cb-on) .cb-budget-ring:not(:has(.got)) .way{stroke:currentColor}
 /* The head is a layer of its own (it is a container): what opens from it has to lie over the picture. */
 .cb-view>.cb-head:has(.cb-budget-pop){position:relative;z-index:7}
 .cb-budget-pop{left:0;top:calc(100% + 4px);width:min(360px,calc(100cqw - 16px));padding:14px;display:grid;gap:10px;cursor:default;text-align:left}
 .cb-budget-pop p{margin:0;display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;font-size:13px;line-height:18px;color:var(--sub);font-weight:400;font-variant-numeric:tabular-nums}
 .cb-budget-pop b{color:var(--ink);font-weight:600}
 .cb-budget-sum b{font-size:18px;line-height:24px}
 .cb-budget-name b{font-size:14px;line-height:20px}
 .cb-budget-bar{display:block;height:6px;border-radius:3px;background:var(--well);overflow:hidden}
 .cb-budget-bar>i{display:block;height:100%;border-radius:3px;background:var(--blue);transition:width 240ms var(--curve)}
 .cb-budget-bar.over>i{background:var(--pink)}
 .cb-budget-picks{display:flex;flex-wrap:wrap;gap:0;margin:-4px -4px -6px}
 .cb-view .cb-budget-picks button,.cb-budget-own{height:44px;padding:0 10px;border:4px solid transparent;background-clip:padding-box!important;border-radius:999px;background:var(--raise-2);color:var(--ink);font-size:14px;font-weight:500;font-variant-numeric:tabular-nums}
 .cb-view .cb-budget-picks button:hover{filter:brightness(1.15)}
 .cb-view .cb-budget-picks button.cb-on{background:var(--ink);color:var(--stage)}
 .cb-budget-own{display:inline-flex;align-items:center;gap:2px;box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-view .cb-budget-own input{width:64px;height:30px;padding:0;border:0;outline:0;background:none;box-shadow:none;color:var(--ink);font:500 14px/20px system-ui}
}
`)
