    // ------------------------------------------------------------------ the films rail
    // A column of small covers (title, day, the lamp's count) that turns into a cover wall when dragged wide and into the
    // whole library when the board folds. The first row makes a new film. ⋯ or a right click: rename in place, copy,
    // delete. A deleted film can be taken back for five seconds where it was; then it waits under 最近删除, the last row.
    // Slim, a name takes two lines at most; resting on a row says the whole name and the day beside it, and a name is
    // written in a box beside its row, so the column and the picture stay where they are.
    // The order is the order films were first seen in (new ones on top, a copy right under its film): a refresh never
    // reshuffles what he is looking at.
    const railOrder=new Map()
    let railSeq=0
    // A film with no picture yet wears the first letter of its name.
    // <pure:rail>
    const railLetter=title=>([...String(title||'').trim()][0]||'').toUpperCase()
    // Beside a row, inside the shell: `room` is what is left under the top edge for a box this tall.
    const railBeside=(row,box,tall)=>({left:Math.round(row.right-box.left+10),
      top:Math.round(Math.max(8,Math.min(row.top-box.top+row.height/2-tall/2,box.height-tall-8)))})
    // </pure:rail>
    const railDay=f=>f.latest?.at||f.created
    function railRank(films){
      for(const f of films)if(!railOrder.has(f.id))railOrder.set(f.id,++railSeq)
      return films.slice().sort((a,b)=>railOrder.get(a.id)-railOrder.get(b.id))
    }
    const railIcon=(d,props={})=>h('svg',{width:18,height:18,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round',...props},h('path',{d}))
    const RAIL_PEN='M14.5 5.5l4 4M4.5 19.5l1-4.2L15.8 5a1.4 1.4 0 0 1 2 0l1.2 1.2a1.4 1.4 0 0 1 0 2L8.7 18.5z'
    const RAIL_COPY='M10.5 8h7A2.5 2.5 0 0 1 20 10.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 8 17.5v-7A2.5 2.5 0 0 1 10.5 8ZM16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8'
    const RAIL_BIN='M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.5 7l.8 11.3c.1 1 .9 1.7 1.9 1.7h5.6c1 0 1.8-.7 1.9-1.7L17.5 7'
    const RAIL_MODELS='M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4'
    const RAIL_TASTE='M12 19.6S4.6 15.3 4.6 10a3.9 3.9 0 0 1 7.4-1.8A3.9 3.9 0 0 1 19.4 10c0 5.3-7.4 9.6-7.4 9.6Z'
    const RAIL_HELP='M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8M12 16.6v.1'
    const railDots=()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24','aria-hidden':true,fill:'currentColor'},
      h('circle',{cx:6,cy:12,r:1.7}),h('circle',{cx:12,cy:12,r:1.7}),h('circle',{cx:18,cy:12,r:1.7}))
    // In place of the title while renaming or naming a new film: Enter or a click elsewhere keeps it, Esc lets it go.
    function RailName({value='',save,cancel,hint}){
      const [text,set]=useState(value),done=useRef(false)
      function finish(keep){
        if(done.current)return
        done.current=true
        const v=text.trim()
        if(keep&&v&&v!==value)save(v);else cancel()
      }
      return h('input',{className:'cb-rail-input',autoFocus:true,'aria-label':t('片名'),placeholder:hint,value:text,onChange:e=>set(e.target.value),
        onFocus:e=>e.target.select(),onBlur:()=>finish(true),onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),
        onKeyDown:e=>{e.stopPropagation();if(e.nativeEvent.isComposing)return;if(e.key==='Enter')finish(true);else if(e.key==='Escape')finish(false)}})
    }
    // The small cover: a shot of the newest cut. Moving across it shows the shot under the pointer, a line along the foot
    // says where; leaving puts the cover back.
    function RailThumb({film,skim=true}){
      const label=film.latest?.label,{data,error}=useLoad('shots',{film:film.id,version:label},!!label),[bad,broke]=useState(null)
      const shots=data?.shots||[],img=useRef(),at=useRef(-1)
      const cover=shots.length?thumb(film.id,label,shots[Math.min(3,shots.length-1)].id):null
      // The letter only once it is known there is no picture: a cover on its way is not a letter first.
      const blank=cover?bad===cover:!label||!!data||!!error
      function move(e){
        if(!skim||!shots.length||e.pointerType==='touch'||e.buttons)return
        const r=e.currentTarget.getBoundingClientRect(),fr=limit((e.clientX-r.left)/r.width,0,.999),i=Math.floor(fr*shots.length)
        e.currentTarget.style.setProperty('--sk',fr.toFixed(3))
        e.currentTarget.classList.add('cb-rail-skimming')
        if(i!==at.current&&img.current){at.current=i;img.current.src=thumb(film.id,label,shots[i].id)}
      }
      function leave(e){
        e.currentTarget.classList.remove('cb-rail-skimming')
        if(at.current>=0&&img.current&&cover){img.current.src=cover}
        at.current=-1
      }
      // The open film's lamp and this corner are one number at any time (19-said.js cbWaiting); other films: the list's.
      const {n:count,nod}=(useWaiting(),cbWaiting(film))
      return span('cb-rail-thumb',
        h('span',{className:'cb-rail-pic',onPointerMove:move,onPointerLeave:leave},
          blank?h('span',{className:'cb-rail-letter','aria-hidden':true},railLetter(film.title)):
            cover&&h('img',{ref:img,src:cover,alt:'',draggable:false,onError:e=>{e.target.style.opacity=0;if(at.current<0)broke(cover)},onLoad:e=>{e.target.style.opacity=''}}),
          h('i',{className:'cb-rail-skim'})),
        count>0&&span('cb-rail-corner'+(nod?' nod':''),h(LampIcon,{lit:true}),h('b',null,count)))
    }
    function RailItem({film,current,open,editing,rename,stopEdit,menu,more,leaving,fresh,point}){
      // 导演在不在做这部片：和板子上「现在」那一行同一个来源（18-turn.js turnDoing）。在做时这一行写出来，不用停上去才知道。
      // …and the same wording when it has gone quiet (ten minutes without a sign): not 导演在做 here and 没动静 there.
      const doing=turnDoing(film),stale=doing&&turnStale(film.work,Date.now())
      const meta=span('cb-rail-meta',editing?h(RailName,{value:film.title,save:rename,cancel:stopEdit}):
          h('b',null,doing&&h('i',{className:'cb-live'+(stale?' stale':''),title:film.work.say||undefined,'aria-hidden':true}),span('cb-rail-name',film.title)),
        film.budget?.ask?span('cb-rail-when asks',t('等你加钱')):doing?span('cb-rail-when doing'+(stale?' stale':''),t(stale?'导演没动静':'导演在做')):railDay(film)&&span('cb-rail-when',stamp(railDay(film))))
      const body=group(h(RailThumb,{film}),meta)
      return h('div',{className:'cb-rail-item'+(current?' cur':'')+(menu?' menu-open':'')+(leaving?' leaving':'')+(fresh?' appear':''),'data-rail':film.id,
        onPointerEnter:e=>{if(e.pointerType==='mouse'&&!e.buttons)point(film,e.currentTarget)},onPointerLeave:()=>point(null),
        onFocus:e=>{if(e.target.matches(':focus-visible'))point(film,e.currentTarget)},onBlur:()=>point(null),
        onContextMenu:e=>{if(editing)return;e.preventDefault();more(film,null,e.clientX,e.clientY)}},
        editing?div('cb-rail-entry',body):btn(body,()=>open(film),'cb-rail-entry',{'aria-current':current?'true':undefined}),
        !editing&&btn(railDots(),e=>more(film,e.currentTarget),'cb-rail-more',{'aria-label':t('更多'),'aria-expanded':!!menu}))
    }
    // Just deleted: the cover dimmed, 撤回 over it, the title greyed, a line along the foot running out in five seconds.
    // Like the board's 撤回 it goes when its cb-life line has run out, and the pointer resting on it holds the line.
    // Without `expire` it is a film under 最近删除: the same look, and nothing runs out.
    function RailGone({film,undo,expire}){
      const [held,hold]=useState(false)
      // Without motion there is no line to run out: five seconds by the clock instead.
      useEffect(()=>{
        if(!expire||!matchMedia('(prefers-reduced-motion: reduce)').matches)return
        const timer=setTimeout(expire,5000);return ()=>clearTimeout(timer)
      },[film.id])
      return h('div',{className:'cb-rail-item cb-rail-undo'+(held?' held':'')+(expire?'':' binned'),onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        div('cb-rail-entry',h(RailThumb,{film,skim:false}),span('cb-rail-meta',h('b',null,span('cb-rail-name',film.title)))),
        btn(span('',t('恢复')),undo,'cb-rail-takeback',{'aria-label':t('恢复')+' '+film.title}),
        expire&&h('i',{className:'cb-rail-life',onAnimationEnd:e=>{if(e.animationName==='cb-life')expire()}}))
    }
    function Rail({films,film,open,lib,slim}){
      useMidnight() // 「今天」→「昨天」：跨过本地午夜时重画一次（片子栏的月份/日期）
      const [menu,setMenu]=useState(null),[editing,edit]=useState(null),[gone,setGone]=useState(null)
      const [leaving,setLeaving]=useState(null),[fresh,setFresh]=useState(null),[bin,showBin]=useState(false),[error,fail]=useState()
      const root=useRef(),list=useRef(),busy=useRef(false)
      const [hint,setHint]=useState(null),[desk,setDesk]=useState(null),wait=useRef()
      // Resting on a row: its whole name and its day beside it. Slim says it for every film (the day is nowhere else);
      // a list only for a name it had to cut.
      function point(f,el){
        clearTimeout(wait.current)
        if(!f||menu||editing||lib)return setHint(null)
        const name=el.querySelector('.cb-rail-name')
        if(!slim&&!(name&&name.scrollHeight>name.clientHeight+1))return setHint(null)
        const show=()=>root.current&&el.isConnected&&setHint({id:f.id,...railBeside(el.getBoundingClientRect(),root.current.getBoundingClientRect(),52)})
        if(hint)show();else wait.current=setTimeout(show,280)
      }
      useEffect(()=>()=>clearTimeout(wait.current),[])
      useEffect(()=>{clearTimeout(wait.current);setHint(null)},[menu,editing,slim,film?.id])
      // Slim: where the box for a name stands, beside its row.
      useLayoutEffect(()=>{
        const row=slim&&editing&&[...root.current.querySelectorAll('[data-rail]')].find(x=>x.dataset.rail===editing)
        if(row)row.scrollIntoView({block:'nearest'})
        setDesk(row?railBeside(row.getBoundingClientRect(),root.current.getBoundingClientRect(),60):null)
      },[slim,editing])
      // The foot fades the list only while there is more under it.
      useLayoutEffect(()=>{const el=list.current;el.toggleAttribute('data-more',el.scrollHeight-el.clientHeight-el.scrollTop>4)})
      useEffect(()=>{
        const el=list.current,look=()=>el.toggleAttribute('data-more',el.scrollHeight-el.clientHeight-el.scrollTop>4)
        const roll=()=>{look();clearTimeout(wait.current);setHint(null)}
        const watch=new ResizeObserver(look)
        watch.observe(el);el.addEventListener('scroll',roll,{passive:true})
        return ()=>{watch.disconnect();el.removeEventListener('scroll',roll)}
      },[])
      // The first screen's 「开第一部片」 is this row's 新片 (17-guide.js); 模型 carries a dot while something he must have is missing.
      const models=useModels().list,lack=models?.lack||0
      useEffect(()=>{firstRun.newFilm=()=>{setMenu(null);edit('new')};return ()=>{firstRun.newFilm=null}},[])
      const all=railRank(films||[])
      const live=all.filter(f=>f.state!=='archived'||gone?.id===f.id)
      const deleted=all.filter(f=>f.state==='archived'&&gone?.id!==f.id).sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')))
      // A click anywhere else, or Esc, closes the menu.
      useEffect(()=>{
        if(!menu)return
        const down=e=>{if(!e.target.closest?.('.cb-rail-menu,.cb-rail-more'))setMenu(null)}
        const key=e=>{if(e.key==='Escape')setMenu(null)}
        document.addEventListener('pointerdown',down,true);document.addEventListener('keydown',key,true)
        return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('keydown',key,true)}
      },[menu])
      useEffect(()=>{if(!deleted.length)showBin(false)},[deleted.length])
      // Opened at the foot of a full column, as many of its films as fit come into sight, 最近删除 itself staying on top.
      useEffect(()=>{if(bin)for(const el of [[...list.current.querySelectorAll('.binned')].pop(),list.current.querySelector('.cb-rail-binbtn')])el?.scrollIntoView({block:'nearest'})},[bin])
      function place(rows){++generation;publishList(rows)}
      async function update(f,patch){
        const r=await post('film.update',{film:f.id,...patch})
        if(r?.film)place((rows||[]).map(x=>x.id===r.film.id?r.film:x))
        refreshList()
        return r
      }
      function more(f,button,x,y){
        if(menu?.id===f.id&&button){setMenu(null);return}
        const box=root.current.getBoundingClientRect(),shell=root.current.parentElement.getBoundingClientRect()
        let left,top,from='top left'
        if(button){const r=button.getBoundingClientRect();left=r.right-box.left-160;top=r.bottom-box.top-4;from='top right';if(left<8){left=r.left-box.left+2;from='top left'}}
        else{left=x-box.left;top=y-box.top}
        left=limit(left,8-(box.left-shell.left),shell.right-box.left-168);top=limit(top,8,box.height-160)
        setMenu({id:f.id,left,top,from})
      }
      async function rename(f,title){
        edit(null)
        place((rows||[]).map(x=>x.id===f.id?{...x,title}:x))
        try{await update(f,{title})}catch(e){fail(e);refreshList()}
      }
      async function create(title){
        edit(null)
        try{
          const {film:made}=await post('film.new',{title})
          railOrder.set(made.id,-(++railSeq))
          place([made,...(rows||[]).filter(x=>x.id!==made.id)])
          setFresh(made.id);open(made)
        }catch(e){fail(e)}
      }
      // Copy: the film's conversation is forked first so the copy's director remembers it; a film nobody has talked to
      // yet (nothing to fork) gets a new conversation from the host instead.
      async function copy(f){
        setMenu(null)
        if(busy.current)return
        busy.current=true;fail()
        try{
          let session=null
          const sid=sidOf(f)
          if(sid&&host?.sessions?.fork)try{session=await host.sessions.fork({sessionId:sid,increaseTitle:true})}catch(e){console.warn('[clapperboard] fork',e)}
          const {film:made}=await post('film.copy',session?{film:f.id,session}:{film:f.id})
          const at=railOrder.get(f.id)??0
          for(const [k,v] of railOrder)if(v>at)railOrder.set(k,v+1)
          railOrder.set(made.id,at+1);railSeq++
          place([...(rows||[]).filter(x=>x.id!==made.id),made])
          setFresh(made.id)
          refreshList()
        }catch(e){fail(e)}finally{busy.current=false}
      }
      function del(f){
        setMenu(null)
        if(gone)expire()
        setLeaving(f.id)
        // The film on the board goes: the board moves to the next one down (or up, at the end).
        const rest=live.filter(x=>x.state!=='archived'),i=rest.findIndex(x=>x.id===f.id),next=rest[i+1]||rest[i-1]||null
        setTimeout(async()=>{
          try{
            if(film?.id===f.id)open(next)
            await update(f,{archived:true})
            setLeaving(null);setGone({id:f.id,current:film?.id===f.id})
          }catch(e){setLeaving(null);fail(e)}
        },200)
      }
      function expire(){setGone(null)}
      // 撤回 puts the film back where it was, and back on the board if it was there.
      async function restore(f,back){
        setGone(x=>x?.id===f.id?null:x)
        place((rows||[]).map(x=>x.id===f.id?{...x,state:'active',archivedAt:null}:x))
        if(back)open(f)
        try{await update(f,{archived:false});setFresh(f.id)}catch(e){fail(e)}
      }
      const menuFilm=menu&&all.find(f=>f.id===menu.id),hintFilm=hint&&live.find(f=>f.id===hint.id),inline=!slim&&editing
      const hintDoing=hintFilm&&turnDoing(hintFilm)
      return h('div',{className:'cb-rail'+(slim?' cb-rail-slim':''),ref:root},div('cb-rail-slab',
          lib&&stranded.length>0&&div('cb-stranded',span('',t('有 {n} 部旧片没搬过来').replace('{n}',stranded.length)),
            span('cb-strandednames',stranded.map(f=>f.name).join('、'))),
          h('div',{className:'cb-rail-list',ref:list},
            inline==='new'?div('cb-rail-item cb-rail-add cb-rail-naming',div('cb-rail-entry',span('cb-rail-thumb',railIcon('M12 6v12M6 12h12')),
              span('cb-rail-meta',h(RailName,{save:create,cancel:()=>edit(null),hint:t('给片子取个名字，按回车')})))):
              h('div',{className:'cb-rail-item cb-rail-add'+(editing==='new'?' menu-open':''),'data-rail':'new'},btn(group(span('cb-rail-thumb',railIcon('M12 6v12M6 12h12')),
                span('cb-rail-meta',h('b',null,t('新片')))),()=>edit('new'),'cb-rail-entry')),
            live.map(f=>f.id===gone?.id?h(RailGone,{key:f.id,film:f,undo:()=>restore(f,gone.current),expire}):
              h(RailItem,{key:f.id,film:f,current:film?.id===f.id,open,editing:inline===f.id,rename:title=>rename(f,title),stopEdit:()=>edit(null),
                menu:menu?.id===f.id||editing===f.id,more,leaving:leaving===f.id,fresh:fresh===f.id,point})),
            // 最近删除 is the last row, not a third thing at the foot: it opens in place, each film with 恢复 on it.
            deleted.length>0&&btn(h('span',null,t('最近删除'),' ',span('cb-rail-bincount',deleted.length)),()=>{setMenu(null);showBin(!bin)},
              'cb-rail-binbtn'+(bin?' on':''),{'aria-expanded':bin}),
            bin&&deleted.map(f=>h(RailGone,{key:f.id,film:f,undo:()=>restore(f)}))),
          h(Shelf,{film,lib}),
          failure(error||listError,refreshList),
          // The foot: 模型, 口味 and 怎么用, always there and in words.
          div('cb-rail-foot',
            btn(group(railIcon(RAIL_MODELS,{className:'cb-rail-footicon'}),span('',t('模型')),lack>0&&h('i',{className:'cb-rail-dot'})),()=>firstRun.open('models'),'cb-rail-footbtn',
              {title:lack>0?modelsTitle(models):undefined}),
            btn(group(railIcon(RAIL_TASTE,{className:'cb-rail-footicon'}),span('',t('口味'))),()=>firstRun.open('taste'),'cb-rail-footbtn'),
            btn(group(railIcon(RAIL_HELP,{className:'cb-rail-footicon'}),span('',t('怎么用'))),()=>firstRun.open('guide'),'cb-rail-footbtn'))),
        menuFilm&&div('cb-rail-menu',h('div',{style:{left:menu.left+'px',top:menu.top+'px',transformOrigin:menu.from},role:'menu'},
          btn(group(railIcon(RAIL_PEN),t('改名')),()=>{setMenu(null);edit(menuFilm.id)},'',{role:'menuitem'}),
          btn(group(railIcon(RAIL_COPY),t('复制')),()=>copy(menuFilm),'',{role:'menuitem'}),
          h('hr'),
          btn(group(railIcon(RAIL_BIN),t('删除')),()=>del(menuFilm),'',{role:'menuitem'}))),
        slim&&editing&&desk&&h('div',{className:'cb-rail-desk',key:editing,style:{left:desk.left+'px',top:desk.top+'px'}},
          editing==='new'?h(RailName,{save:create,cancel:()=>edit(null),hint:t('给片子取个名字，按回车')}):
            h(RailName,{value:all.find(f=>f.id===editing)?.title||'',save:title=>rename(all.find(f=>f.id===editing),title),cancel:()=>edit(null)})),
        hintFilm&&h('div',{className:'cb-rail-hint','aria-hidden':true,style:{left:hint.left+'px',top:hint.top+'px'}},h('b',null,hintFilm.title),
          slim&&(hintFilm.budget?.ask||hintDoing||railDay(hintFilm))&&span('',hintFilm.budget?.ask?t('等你加钱'):hintDoing?t(turnStale(hintFilm.work,Date.now())?'导演没动静':'导演在做'):stamp(railDay(hintFilm)))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-rail{--stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;--lamp:#FFB71B;
  --paper:var(--stage);--panel:var(--raise);--chip:var(--raise-2);--tray:var(--well);--edge:var(--hair);
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  --shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);
  flex:none;width:var(--cb-rail-w,248px);padding:12px 0 12px 12px;display:flex;position:relative;color:var(--ink)}
 .cb-split-lib .cb-rail{flex:1;width:auto}
 .cb-split-narrow .cb-rail{padding:12px}
 .cb-rail-slab{flex:1;min-width:0;display:flex;flex-direction:column;border-radius:16px;background:var(--stage);overflow:hidden;
  box-shadow:inset 0 0 0 1px light-dark(transparent,rgba(255,255,255,.07))}
 .cb-rail .cb-stranded{margin:12px 12px 0}
 .cb-rail-list{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:8px;scrollbar-width:none}
 .cb-rail-list[data-more]{-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent)}
 .cb-rail-list::-webkit-scrollbar{display:none}
 .cb-rail-item{position:relative;isolation:isolate;border-radius:8px;transition:transform 240ms var(--curve),opacity 240ms var(--curve)}
 .cb-rail-item+.cb-rail-item{margin-top:2px}
 .cb-rail-item::before{content:'';position:absolute;inset:0;border-radius:inherit;background:var(--raise);opacity:0;transition:opacity 140ms var(--curve);z-index:-1;pointer-events:none}
 .cb-rail-item:hover::before,.cb-rail-item.menu-open::before{opacity:1}
 .cb-rail .cb-rail-entry{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;height:auto;min-height:60px;padding:4px 8px;border-radius:8px;
  text-align:left;font-weight:400;color:var(--ink)}
 .cb-rail button.cb-rail-entry:hover{background-color:transparent}
 .cb-rail-thumb{position:relative;flex:none;width:72px;aspect-ratio:16/9;border-radius:8px;background:var(--raise)}
 .cb-rail-pic{position:absolute;inset:0;border-radius:inherit;overflow:hidden;display:block}
 .cb-rail-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
 .cb-rail-letter{position:absolute;inset:0;display:grid;place-items:center;color:var(--sub);font-size:22px;line-height:1;font-weight:600}
 .cb-rail-item.cur .cb-rail-letter{color:var(--ink)}
 .cb-rail-thumb::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--hair);pointer-events:none}
 .cb-rail-item.cur .cb-rail-thumb::after{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-rail-skim{position:absolute;left:0;right:0;bottom:0;height:3px;opacity:0;pointer-events:none;transition:opacity 140ms var(--curve)}
 .cb-rail-skim::before,.cb-rail-skim::after{content:'';position:absolute;inset:0}
 .cb-rail-skim::before{background:var(--hair)}
 .cb-rail-skim::after{background:var(--ink);transform-origin:left;transform:scaleX(var(--sk,0))}
 .cb-rail-skimming .cb-rail-skim{opacity:1}
 .cb-rail-meta{flex:1;min-width:0;padding-right:24px;display:flex;flex-direction:column}
 .cb-rail-meta b{display:flex;align-items:center;gap:6px;min-width:0;font-size:14px;line-height:18px;font-weight:600;letter-spacing:.02em}
 /* a name is read to its end: two lines, then the box beside the row has the rest */
 .cb-rail-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;text-wrap:balance}
 /* no word from the director for ten minutes: the row goes quiet with the 现在 line (no pulse, no blue) */
 .cb-rail-when.doing.stale{color:var(--dim)}
 .cb-rail-when.asks{color:var(--ink)}
 .cb-rail .cb-live.stale{background:var(--dim)}
 .cb-rail .cb-live.stale::after{display:none}
 .cb-rail-when{margin-top:1px;font-size:13px;line-height:18px;color:var(--dim);white-space:nowrap;font-variant-numeric:tabular-nums}
 .cb-rail .cb-rail-input{display:block;width:calc(100% + 30px);height:28px;min-height:0;margin:-4px 0 -4px -6px;padding:0 8px;border-radius:4px;
  background:var(--well);color:var(--ink);font-size:14px;font-weight:600;letter-spacing:.02em;box-shadow:inset 0 0 0 1.5px var(--accent)}
 .cb-rail .cb-rail-more{position:absolute;right:0;top:50%;margin-top:-22px;width:44px;height:44px;padding:0;opacity:0;z-index:2;color:var(--sub);border-radius:50%}
 .cb-rail .cb-rail-more:hover{background-color:transparent;color:var(--ink)}
 .cb-rail-more svg{width:30px;height:30px;padding:6px;border-radius:50%}
 .cb-rail-more:hover svg{background:var(--raise-2)}
 .cb-rail-item:is(:hover,:focus-within,.menu-open) .cb-rail-more{opacity:1}
 @media(hover:none){.cb-rail .cb-rail-more{opacity:1}}
 .cb-rail-corner{position:absolute;top:4px;right:4px;z-index:1;display:flex;align-items:center}
 .cb-rail-corner .cb-bulb{display:none}
 .cb-rail-corner b{display:block;min-width:17px;height:17px;padding:0 4px;border-radius:4px;background:var(--lamp);color:var(--black);
  font:800 13px/17px system-ui;text-align:center;box-shadow:0 0 0 2px var(--stage)}
 .cb-rail-corner.nod b{background:var(--pink)}
 /* 新片 is a button, not a film without a picture */
 .cb-rail-add .cb-rail-entry{min-height:44px;padding:0 12px;gap:8px;background-color:var(--raise)}
 .cb-rail .cb-rail-add button.cb-rail-entry:hover{background-color:var(--raise-2)}
 .cb-rail-add .cb-rail-thumb{display:grid;place-items:center;width:18px;aspect-ratio:auto;background:transparent;color:var(--ink)}
 .cb-rail-add .cb-rail-thumb::after{display:none}
 .cb-rail-add .cb-rail-meta{padding:0}
 .cb-rail-item.cb-rail-add+.cb-rail-item{margin-top:8px}
 .cb-rail-item.appear{animation:cb-rail-in 240ms var(--curve)}
 @keyframes cb-rail-in{from{opacity:0;transform:translateY(-10px) scale(.97)}}
 .cb-rail-item.leaving{opacity:0;transform:translateX(-28px);pointer-events:none}
 .cb-rail-undo::before{display:none}
 .cb-rail-undo .cb-rail-pic{opacity:.32}
 .cb-rail-undo .cb-rail-corner{display:none}
 .cb-rail-undo .cb-rail-meta b{color:var(--dim);font-weight:500}
 .cb-rail .cb-rail-takeback{position:absolute;left:8px;top:50%;width:72px;height:44px;margin-top:-22px;padding:0;z-index:2}
 .cb-rail .cb-rail-takeback:hover{background-color:transparent}
 .cb-rail-takeback span{display:block;height:32px;padding:0 12px;border-radius:999px;background:var(--raise-2);color:var(--ink);
  font-size:13px;line-height:32px;font-weight:600}
 .cb-rail-life{position:absolute;left:8px;right:8px;bottom:2px;height:2px;border-radius:1px;background:var(--sub);opacity:.8;transform-origin:left;
  animation:cb-life 5s linear forwards;pointer-events:none}
 .cb-rail-undo.held .cb-rail-life{animation-play-state:paused}
 .cb-rail-foot{flex:none;display:flex;align-items:center;height:56px;padding:0 8px;box-shadow:0 -1px 0 var(--hair);container-type:inline-size}
 .cb-rail .cb-rail-footbtn{position:relative;flex:none;height:44px;padding:0 12px;gap:8px;border-radius:8px;color:var(--sub);font-size:13px;font-weight:600;white-space:nowrap}
 .cb-rail .cb-rail-footbtn:hover{background-color:var(--raise);color:var(--ink)}
 .cb-rail-dot{align-self:flex-start;flex:none;width:8px;height:8px;margin:11px -4px 0 -3px;border-radius:50%;background:var(--pink)}
 @container (width < 272px){.cb-rail-footicon{display:none}}
 /* naming a new film in the column: the whole row is the box, so its hint is read to the end */
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-thumb{display:none}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-meta{padding-right:0}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-input{width:100%;height:44px;margin:0;padding:0 12px;border-radius:8px}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-entry{padding:0;background:none}
 .cb-rail .cb-rail-input::placeholder{color:var(--dim);font-weight:400;letter-spacing:0}
 .cb-rail .cb-rail-binbtn{width:100%;height:44px;margin-top:8px;padding:0 8px;gap:8px;justify-content:flex-start;border-radius:8px;color:var(--dim);font-size:13px;font-weight:500;white-space:nowrap}
 .cb-rail .cb-rail-binbtn:is(.on,:hover){color:var(--ink);background-color:var(--raise)}
 .cb-rail-bincount{margin-left:4px;font-variant-numeric:tabular-nums}
 /* beside a row: the whole name with its day, and the box a name is written in */
 .cb-rail-hint,.cb-rail-desk{position:absolute;z-index:30;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);color:var(--ink);transform-origin:0 50%;animation:cb-pop 140ms var(--curve)}
 .cb-rail-hint{display:flex;flex-direction:column;width:max-content;max-width:280px;padding:8px 12px;pointer-events:none}
 .cb-rail-hint b{font-size:14px;line-height:18px;font-weight:600;overflow-wrap:anywhere}
 .cb-rail-hint span{font-size:13px;line-height:18px;color:var(--sub);font-variant-numeric:tabular-nums}
 .cb-rail-desk{width:280px;padding:8px}
 .cb-rail .cb-rail-desk .cb-rail-input{width:100%;height:44px;margin:0;padding:0 12px;border-radius:8px}
 .cb-rail-menu>div{position:absolute;z-index:30;padding:6px;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);color:var(--ink);
  animation:cb-pop 240ms cubic-bezier(.34,1.56,.64,1)}
 .cb-rail-menu>div{min-width:160px}
 .cb-rail-menu button{width:100%;justify-content:flex-start;gap:12px;padding:0 16px 0 12px;border-radius:8px;font-size:14px;white-space:nowrap}
 .cb-rail-menu button:hover{background-color:var(--raise-2)}
 .cb-rail-menu svg{color:var(--sub)}
 .cb-rail-menu hr{border:0;height:1px;background:var(--hair);margin:4px 6px}
 .cb-split-wall .cb-rail-list{display:grid;grid-template-columns:repeat(var(--cb-rail-cols,2),minmax(0,1fr));gap:18px 16px;align-content:start;padding:16px 16px 8px}
 .cb-split-wall .cb-rail-item{margin:0}
 .cb-split-wall .cb-rail-item::before{display:none}
 .cb-split-wall .cb-rail-entry{display:block;height:auto;padding:0;border-radius:0}
 .cb-split-wall .cb-rail-thumb{display:block;width:100%;transition:transform 240ms var(--curve)}
 .cb-split-wall .cb-rail-add .cb-rail-entry{padding:0;background:none}
 .cb-split-wall .cb-rail-add .cb-rail-thumb{display:grid;width:100%;aspect-ratio:16/9;background:var(--raise)}
 .cb-split-wall .cb-rail-item.cb-rail-add+.cb-rail-item{margin:0}
 .cb-split-wall .cb-rail-binbtn{grid-column:1/-1;justify-self:start;width:auto;margin:0}
 .cb-split-wall button.cb-rail-entry:hover .cb-rail-thumb{transform:translateY(-2px)}
 .cb-split-wall .cb-rail-meta{padding:9px 40px 0 2px}
 .cb-split-wall .cb-rail-meta b{font-size:16px;line-height:24px}
 .cb-split-wall .cb-rail-input{font-size:16px;height:32px;width:calc(100% + 38px)}
 .cb-split-wall .cb-rail-more{top:auto;bottom:4px;margin:0;right:-6px}
 .cb-split-wall .cb-rail-corner{top:8px;right:8px;height:40px;padding:0 8px 0 4px;gap:2px;border-radius:12px;background:rgba(10,10,12,.72);color:var(--ink)}
 .cb-split-wall .cb-rail-corner .cb-bulb{display:block;width:26px;height:26px}
 .cb-split-wall .cb-rail-corner b{min-width:20px;height:20px;padding:0 5px;border-radius:4px;font-size:13px;line-height:20px;box-shadow:none}
 .cb-split-wall .cb-rail-add svg{width:34px;height:34px}
 .cb-split-wall .cb-rail-takeback{left:0;right:0;top:0;width:auto;margin:0;height:auto;aspect-ratio:16/9}
 .cb-split-wall .cb-rail-life{left:0;right:0;bottom:auto;top:calc(100% - 2px)}
 /* slim: the cover and its name under it. The day is in the box beside the row; the words 新片 / 模型 / 怎么用 stay. */
 .cb-rail-slim .cb-rail-list{padding:8px 4px}
 .cb-rail-slim .cb-rail-item+.cb-rail-item{margin-top:4px}
 .cb-rail-slim .cb-rail-entry{flex-direction:column;justify-content:center;gap:4px;min-height:0;padding:4px}
 .cb-rail-slim .cb-rail-thumb{border-radius:4px}
 .cb-rail-slim .cb-rail-meta{flex:none;width:100%;padding:0;align-items:center}
 .cb-rail-slim .cb-rail-meta b{max-width:100%;gap:4px;font-size:13px;font-weight:500;letter-spacing:0;color:var(--sub);text-align:center}
 .cb-rail-slim .cb-rail-item.cur .cb-rail-meta b{color:var(--ink);font-weight:600}
 .cb-rail-slim .cb-rail-when:not(.asks){display:none}
 .cb-rail-slim .cb-rail-when.asks{white-space:normal;text-align:center}
 .cb-rail-slim .cb-rail-add .cb-rail-entry{flex-direction:row;min-height:44px;gap:4px;padding:0}
 .cb-rail-slim .cb-rail-add .cb-rail-thumb{width:14px}
 .cb-rail-slim .cb-rail-add .cb-rail-thumb svg{width:14px;height:14px}
 .cb-rail-slim .cb-rail-add .cb-rail-meta{width:auto}
 .cb-rail-slim .cb-rail-add .cb-rail-meta b{color:var(--ink)}
 /* the picture is 72 by 40: a 44 square over it would take the presses meant for the film, so this one is as big as it looks */
 .cb-rail-slim .cb-rail-more{left:6px;right:auto;top:6px;margin:0;width:26px;min-width:0;height:26px;min-height:0}
 .cb-rail-slim .cb-rail-more svg{width:26px;height:26px;padding:5px;background:rgba(10,10,12,.72)}
 .cb-rail-slim .cb-rail-takeback{left:50%;top:2px;width:72px;margin:0 0 0 -36px}
 .cb-rail-slim .cb-rail-binbtn{justify-content:center;padding:0}
 .cb-rail-slim .cb-rail-bincount{margin-left:0}
 /* English is longer than the column: a second line, still inside the 44 */
 .cb-rail-slim :is(.cb-rail-binbtn,.cb-rail-footbtn){white-space:normal;text-align:center;line-height:16px}
 .cb-rail-slim .cb-rail-foot{flex-direction:column;align-items:stretch;height:auto;padding:4px;gap:0}
 .cb-rail-slim .cb-rail-footbtn{width:100%;padding:0 4px;font-weight:500}
 .cb-rail-slim .cb-rail-footicon{display:none}
}
`)
