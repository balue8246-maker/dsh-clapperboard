    // ------------------------------------------------------------------ the shelf (task AI)
    // Shots kept to use in another film: one shelf for every film (GET shelf, newest first) at the foot of the films
    // column, not drawn while empty, growing out of the column's foot when the first shot comes in. In: 收藏 on the picked
    // shot's row (44-pick.js), or a strip cell dropped on .cb-shelf (cbShelfAdd, called by the strip). Out: a press on a
    // tile grows 用在这里 over it (after the picked shot, else the one under the playhead), or the tile is dragged onto
    // the strip (15-shelf-drag.js). The × on a tile takes it off, with 撤回 in its place for five seconds.
    let shelfItems=null,shelfGen=0,shelfSeq=0
    const shelfSubs=new Set()
    const shelfPublish=next=>{shelfItems=next;shelfSubs.forEach(fn=>fn())}
    async function shelfRefresh(){
      const token=++shelfGen
      try{
        const list=await request('shelf')
        if(token===shelfGen)shelfPublish([...(shelfItems||[]).filter(x=>x.pending),...(Array.isArray(list)?list:[])])
      }catch(e){if(token===shelfGen&&!shelfItems)shelfPublish([])}
    }
    function useShelf(){
      const [,paint]=React.useReducer(n=>n+1,0)
      useEffect(()=>{shelfSubs.add(paint);if(!shelfItems)shelfRefresh();return ()=>{shelfSubs.delete(paint)}},[])
      return shelfItems||[]
    }
    const rr=(x,y,w,h,r)=>`M${x+r} ${y}h${w-2*r}a${r} ${r} 0 0 1 ${r} ${r}v${h-2*r}a${r} ${r} 0 0 1 -${r} ${r}h${2*r-w}a${r} ${r} 0 0 1 -${r} -${r}v${2*r-h}a${r} ${r} 0 0 1 ${r} -${r}z`
    // The tray: three tiles and a plus where the fourth goes.
    paths.shelf=rr(3,5,8,5.5,1.4)+rr(13,5,8,5.5,1.4)+rr(3,13.5,8,5.5,1.4)+'M17 13.5v5.5M14.25 16.25h5.5'

    // The board in view tells the shelf what it shows: film, cut, shots, the one under the playhead, the picked one.
    // Called from usePick; gives back the 收藏 button for the picked shot's row. Which take that is (his cut may play
    // another take of it) the strip says: cbCutHere(), the one place for what is in front of him.
    const shelfHere={now:null}
    function useShelfHere(o,picked){
      shelfHere.now={film:o.id,version:o.label,fps:o.v?.fps,shots:o.shots||[],shot:o.shot,picked,sid:o.sid,setOffer:o.setOffer,fail:o.fail}
      useEffect(()=>()=>{if(shelfHere.now?.film===o.id)shelfHere.now=null},[o.id])
      return picked&&btn(group(icon('shelf'),span('cb-pick-word',t('收藏'))),e=>cbShelfAdd([cbCutHere()],{from:e.currentTarget,offer:true}),
        'cb-pick-thin cb-pick-wordy cb-shelf-keep',{key:'shelf','aria-label':t('收藏'),'data-tip':t('收藏这个镜头，别的片也能用')})
    }
    const shelfCurve='cubic-bezier(.2,1.1,.4,1)'
    const shelfStill=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    const shelfShell=()=>document.querySelector('.cb-split-root')
    const shelfTile=(key,by='k')=>document.querySelector('.cb-shelf-tray [data-'+by+'="'+key+'"]')
    const shelfShown=el=>!!el&&el.getClientRects().length>0
    function shelfCellRect(index){
      const cell=index>=0&&document.querySelectorAll('.cb-reel>.cb-cell')[index]
      const r=cell?.getBoundingClientRect()
      return r&&r.width?r:null
    }
    // A picture of the shot flying from rect a to rect b, drawn in the shell so the films column's edge does not cut it;
    // it sits at b and the flight is a transform from a. Transform and opacity only.
    function shelfFly(src,a,b,{fade=false,back=false,done}={}){
      const shell=shelfShell()
      if(!shell||!a||!b||shelfStill()){done?.();return}
      const box=shell.getBoundingClientRect(),g=document.createElement('div'),img=document.createElement('img')
      g.className='cb-shelf-ghost';img.src=src;img.alt='';g.append(img)
      Object.assign(g.style,{left:b.left-box.left+'px',top:b.top-box.top+'px',width:b.width+'px',height:b.height+'px'})
      shell.append(g)
      const from=`translate(${a.left-b.left}px,${a.top-b.top}px) scale(${a.width/b.width},${a.height/b.height})`
      const anim=g.animate([{transform:from,opacity:1},{transform:'none',opacity:fade?0:1}],{duration:back?240:260,easing:back?'cubic-bezier(.3,0,.2,1)':shelfCurve})
      anim.onfinish=anim.oncancel=()=>{g.remove();done?.()}
    }
    // With the films column folded the shots fly into its switch, which bumps and counts them for a moment.
    const shelfRailBtn=()=>[...document.querySelectorAll('.cb-split-railbtn')].find(b=>b.offsetWidth>0)
    function shelfBump(n){
      const b=shelfRailBtn()
      if(!b)return
      const total=(+b.dataset.cbShelf||0)+n
      b.dataset.cbShelf=String(total)
      clearTimeout(b.cbShelfTimer)
      b.animate?.([{transform:'scale(1)'},{transform:'scale(1.18)'},{transform:'scale(1)'}],{duration:260,easing:shelfCurve})
      b.cbShelfTimer=setTimeout(()=>{delete b.dataset.cbShelf},2400)
    }
    function shelfLand(keys,starts,srcs){
      const box=r=>{const s=r.width/56;return {left:r.left+r.width/2-28,top:r.top+r.height/2-16,width:56,height:31.5,s}}
      keys.forEach((key,i)=>{
        const tile=shelfTile(key),grid=tile?.closest('.cb-shelf-grid')
        if(shelfShown(tile)){
          if(grid)grid.scrollTop=0
          tile.classList.add('landing')
          shelfFly(srcs[i],starts[i],tile.getBoundingClientRect(),{done:()=>{tile.classList.remove('landing');tile.classList.add('pop')}})
        }else if(document.querySelector('.cb-shelf-head')?.offsetWidth){
          // The tray folded under its 收藏 head: into the head.
          shelfFly(srcs[i],starts[i],box(document.querySelector('.cb-shelf-head').getBoundingClientRect()),{fade:true})
        }else{
          const b=shelfRailBtn()
          shelfFly(srcs[i],starts[i],b&&box(b.getBoundingClientRect()),{fade:true,done:i?undefined:()=>shelfBump(keys.length)})
        }
      })
    }
    // Put cells of the strip on the shelf, each as it really plays (cells as cbCutHere() / ct.cell(i) give them: film,
    // version, shot, index; a shelf clip is on the shelf already): new tiles appear at once and the shots fly into them
    // from their cells; a shot already on the shelf is not added twice (its tile pops). A failure sends them back where
    // they came from. One take a time: cells of another version than the first wait for another call.
    function cbShelfAdd(cells,opts={}){
      const here=shelfHere.now
      const first=(cells||[]).find(c=>c?.shot&&c.version&&!c.shelf&&c.film===here?.film)
      const list=first?cells.filter(c=>c?.shot&&!c.shelf&&c.film===first.film&&c.version===first.version):[]
      const ids=[...new Set(list.map(c=>c.shot))].slice(0,24),version=first?.version
      if(!here||!ids.length)return Promise.resolve(null)
      const known=new Set((shelfItems||[]).filter(x=>!x.pending).map(x=>x.id))
      const title=(rows||[]).find(f=>f.id===here.film)?.title||''
      const temp=ids.map(shot=>({id:'new'+(++shelfSeq),pending:true,src:thumb(here.film,version,shot),from:{film:here.film,title}}))
      const starts=ids.map(id=>shelfCellRect(list.find(c=>c.shot===id).index)||opts.from?.getBoundingClientRect())
      // Newest first, as the shelf keeps them: the last of the shots on top.
      shelfPublish([...[...temp].reverse(),...(shelfItems||[])])
      requestAnimationFrame(()=>requestAnimationFrame(()=>shelfLand(temp.map(x=>x.id),starts,temp.map(x=>x.src))))
      return post('shelf.add',{film:here.film,version,shots:ids}).then(r=>{
        const items=r.items||[],fresh=items.filter(x=>!known.has(x.id))
        // The new tiles keep their place (and key) while they turn into the real ones (items come in the order of the shots).
        const swap=new Map(items.map((x,i)=>[x.id,temp[i]?.id]))
        shelfPublish([...fresh.map(x=>({...x,key:swap.get(x.id)})).reverse(),...(shelfItems||[]).filter(x=>!temp.includes(x)&&!fresh.some(y=>y.id===x.id))])
        items.filter(x=>known.has(x.id)).forEach(x=>{const el=shelfTile(x.id,'id');el?.classList.remove('pop');void el?.offsetWidth;el?.classList.add('pop')})
        if(opts.offer&&fresh.length)here.setOffer?.({id:'shelf'+performance.now(),kind:'shelf',act:()=>shelfTakeOff(fresh)})
        return items
      },e=>{
        temp.forEach((x,i)=>{const el=shelfTile(x.id);if(shelfShown(el))shelfFly(x.src,el.getBoundingClientRect(),starts[i],{back:true})})
        shelfPublish((shelfItems||[]).filter(x=>!temp.includes(x)))
        here.fail?.(e)
        return null
      })
    }
    // 撤回 of 收藏: the tiles it added go again.
    async function shelfTakeOff(list){
      for(const x of list){try{await post('shelf.remove',{id:x.id})}catch(e){if(e.code!=='no_item')throw e}}
      shelfPublish((shelfItems||[]).filter(x=>!list.some(y=>y.id===x.id)))
    }
    // 用在这里: after the cell in front of him (the picked one is the one under the playhead), as the strip has it now:
    // his cut when it is up, else the director's (cbCutIndexAfter). It goes in as one more step of his cut (cbCutInsert),
    // into the board it was asked on only. A cut of another frame rate, or a strip that cannot take it (his cut sent,
    // the director's up over his own): the picture flies at the strip, springs back, and the tile shakes.
    function shelfGap(index){
      const cells=document.querySelectorAll('.cb-reel>.cb-cell'),a=cells[index-1]?.getBoundingClientRect(),b=cells[index]?.getBoundingClientRect()
      const r=a||b
      if(!r)return null
      const x=a?a.right:b.left,w=r.height*16/9
      return {left:x-w/2,top:r.top,width:w,height:r.height}
    }
    async function shelfUse(it,tile,shake){
      const here=shelfHere.now
      if(!here||!tile)return
      const index=cbCutIndexAfter()
      const src=url('shelf.thumb',{id:it.id}),a=tile.getBoundingClientRect(),b=index<0?null:shelfGap(index)
      const bounce=()=>shelfFly(src,a,b,{done:()=>shelfFly(src,b,a,{back:true,done:shake})})
      if(index<0||it.fps&&here.fps&&Math.abs(it.fps-here.fps)>1e-3)return bounce()
      shelfFly(src,a,b,{fade:true})
      try{if(await cbCutInsert({shelf:it.id,frames:it.frames,thumb:src},index,true)===false)bounce()}catch(e){bounce()}
    }
    // ×: the tile goes from the tray at once and 撤回 stands in its place for five seconds; the shelf itself is not touched
    // until then, so 撤回 just puts it back. When the five seconds are up (or the page goes away) it is removed for real;
    // a tile a cut still uses comes back where it was with a small shake: a cut list on Host (409 in_use), or a cut of his
    // on this page, kept or not (cbCutHolds; the page going away leaves such a tile alone too).
    const shelfGone={now:null}
    function shelfSendGone(){
      const g=shelfGone.now
      if(!g)return
      shelfGone.now=null
      if(cbCutHolds(g.it.id))return
      try{fetch(url('shelf.remove'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:g.it.id}),keepalive:true})}catch{}
    }
    addEventListener('pagehide',shelfSendGone)
    async function shelfExpire(g,setGone,shake){
      if(!g)return
      if(shelfGone.now===g)shelfGone.now=null
      const at=Math.max(0,(shelfItems||[]).findIndex(x=>x.id===g.it.id))
      shelfPublish((shelfItems||[]).filter(x=>x.id!==g.it.id))
      setGone(x=>x===g?null:x)
      const back=()=>{const now=shelfItems||[];if(!now.some(x=>x.id===g.it.id))shelfPublish([...now.slice(0,at),g.it,...now.slice(at)])}
      if(cbCutHolds(g.it.id)){back();requestAnimationFrame(shake);return}
      try{await post('shelf.remove',{id:g.it.id})}
      catch(e){
        if(e.code==='no_item')return
        back()
        if(e.code==='in_use')requestAnimationFrame(shake)
      }
    }
    // A strip cell picked up (the strip puts cb-cut-lifting on the shell): the tray shows even when empty; with the films
    // column folded the films switch takes the drop instead (it carries cb-shelf while the cell is up).
    function useShelfLifting(){
      const [on,set]=useState(false)
      useEffect(()=>{
        const root=document.querySelector('.cb-split-root')
        if(!root)return
        const look=()=>{
          const lifting=root.classList.contains('cb-cut-lifting'),b=shelfRailBtn()
          set(lifting)
          b?.classList.toggle('cb-shelf',lifting&&root.classList.contains('cb-split-norail'))
          if(!lifting)b?.classList.remove('cb-shelf-over')
        }
        look()
        const mo=new MutationObserver(look);mo.observe(root,{attributes:true,attributeFilter:['class']})
        return ()=>mo.disconnect()
      },[])
      return on
    }
    // The film a tile came from, as a small round cover in its corner: that film's own cover (the 4th shot of its newest cut).
    const shelfCovers=new Map()
    function shelfCover(id){
      const f=(rows||[]).find(x=>x.id===id),label=f?.latest?.label
      if(!label)return Promise.resolve(null)
      const key=id+'/'+label
      if(!shelfCovers.has(key))shelfCovers.set(key,request('shots',{film:id,version:label}).then(d=>{
        const s=d?.shots||[];return s.length?thumb(id,label,s[Math.min(3,s.length-1)].id):null},()=>null))
      return shelfCovers.get(key)
    }
    function ShelfFrom({film}){
      const [src,set]=useState(null)
      useEffect(()=>{let live=true;shelfCover(film).then(u=>{if(live)set(u)});return ()=>{live=false}},[film,!!rows])
      return src&&span('cb-shelf-src',h('img',{src,alt:'',draggable:false}))
    }
    const shelfX=()=>h('svg',{width:12,height:12,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:3,strokeLinecap:'round'},
      h('path',{d:'M6 6l12 12M18 6L6 18'}))
    // Hovering a tile plays its shot, without sound. shelf.media is the whole film the shot came from; its headers say where
    // the shot is, so the picture loops over just that stretch.
    const shelfSpans=new Map()
    function shelfSpan(id){
      if(!shelfSpans.has(id))shelfSpans.set(id,fetch(url('shelf.media',{id}),{headers:{Range:'bytes=0-1'}}).then(r=>{
        const n=k=>+r.headers.get('x-clapperboard-'+k)
        try{r.body?.cancel()}catch{}
        return r.ok&&n('fps')>0?{start:n('start')/n('fps'),end:(n('start')+n('frames'))/n('fps'),step:1/n('fps')}:null
      }).catch(()=>null))
      return shelfSpans.get(id)
    }
    function ShelfPlay({id}){
      const [span,set]=useState(null),v=useRef()
      useEffect(()=>{let live=true;shelfSpan(id).then(s=>{if(live)set(s)});return ()=>{live=false}},[id])
      useEffect(()=>{
        const el=v.current
        if(!el||!span)return
        el.muted=true;el.play?.().catch(()=>{})
        let cb=0
        const loop=()=>{
          if(el.currentTime>=span.end-span.step||el.currentTime<span.start-.05)el.currentTime=span.start
          if(el.requestVideoFrameCallback)cb=el.requestVideoFrameCallback(loop)
        }
        if(el.requestVideoFrameCallback)cb=el.requestVideoFrameCallback(loop);else el.addEventListener('timeupdate',loop)
        return ()=>{el.cancelVideoFrameCallback?.(cb);el.removeEventListener('timeupdate',loop);el.pause()}
      },[span])
      return span&&h('video',{ref:v,src:url('shelf.media',{id})+'#t='+span.start.toFixed(3),muted:true,playsInline:true,preload:'auto',
        'aria-hidden':true,onPlaying:e=>e.currentTarget.classList.add('on')})
    }
    // One tile: the shot's picture, where it came from, × on hover / focus / when picked, 用在这里 when picked.
    // Just taken off: the picture dimmed, 撤回 over it, a line along its foot running out in five seconds.
    function ShelfTile({it,sel,gone,shake,pick,use,off,undo,expire,can,lift}){
      const [held,hold]=useState(false),[hot,setHot]=useState(false)
      useEffect(()=>{
        if(!gone||!shelfStill())return
        const timer=setTimeout(expire,5000);return ()=>clearTimeout(timer)
      },[gone])
      const pic=h('img',{src:it.pending?it.src:url('shelf.thumb',{id:it.id}),alt:'',draggable:false,onError:e=>{e.target.style.opacity=0}})
      if(gone)return h('div',{className:'cb-shelf-tile gone'+(held?' held':''),'data-k':it.key||it.id,'data-id':it.id,
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        span('cb-shelf-pic',pic),btn(span('',t('撤销')),undo,'cb-shelf-takeback'),
        h('i',{className:'cb-shelf-life',onAnimationEnd:e=>{if(e.animationName==='cb-life')expire()}}))
      return h('div',{className:'cb-shelf-tile'+(sel?' sel':'')+(it.pending?' wait':'')+(shake?' shake':''),'data-k':it.key||it.id,'data-id':it.id,
          tabIndex:it.pending?-1:0,role:'button','aria-pressed':sel,'aria-label':it.caption||it.from?.title||t('收藏'),
          onClick:e=>{if(!e.target.closest('button')&&!shelfDragClick())pick(it)},
          onPointerDown:e=>lift(e,it),
          onPointerEnter:e=>{if(e.pointerType==='mouse'&&!e.buttons&&!it.pending)setHot(true)},onPointerLeave:()=>setHot(false),
          onKeyDown:e=>{
            if(e.target!==e.currentTarget||it.pending)return
            if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(it)}
            else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();off(it)}
          },
          onAnimationEnd:e=>{if(e.animationName==='cb-shelf-pop')e.currentTarget.classList.remove('pop')}},
        span('cb-shelf-pic',pic,hot&&h(ShelfPlay,{id:it.id})),it.from?.film&&h(ShelfFrom,{film:it.from.film}),
        !it.pending&&btn(shelfX(),e=>{e.stopPropagation();off(it)},'cb-shelf-x',{'aria-label':t('删除'),tabIndex:sel?0:-1}),
        sel&&can&&btn(span('',t('用在这里')),e=>{e.stopPropagation();use(it,e.currentTarget.closest('.cb-shelf-tile'))},'cb-shelf-use'))
    }
    // The tray. Narrow column: two tiles a row (slim: one), as tall as what is kept up to about two fifths of the column.
    // Cover wall: as many columns of 112 as fit. Newest first; more than fit scroll.
    let shelfFolded=(()=>{try{return localStorage.getItem('cb-shelf-fold')==='1'}catch{return false}})()
    function Shelf({film,lib}){
      const items=useShelf(),grid=useRef(),tray=useRef(),lifting=useShelfLifting()
      const [fold,setFold]=useState(shelfFolded),[sel,setSel]=useState(null),[gone,setGone]=useState(null),[shake,setShake]=useState(null)
      const list=items
      // Leaving the page with a tile still waiting to go: it goes now.
      useEffect(()=>shelfSendGone,[])
      useLayoutEffect(()=>{
        const el=grid.current
        if(!el)return
        const measure=()=>{
          // The column is open: the switch need not count any more.
          if(el.offsetWidth){const b=shelfRailBtn();if(b?.dataset.cbShelf)delete b.dataset.cbShelf}
        }
        measure()
        const ro=new ResizeObserver(measure);ro.observe(el)
        return ()=>ro.disconnect()
      },[!!(list.length||lifting||gone),fold])
      useLayoutEffect(()=>{if(lifting&&grid.current)grid.current.scrollTop=0},[lifting])
      // A press elsewhere or Esc lets go of the picked tile.
      useEffect(()=>{
        if(!sel)return
        const down=e=>{if(!e.target.closest?.('.cb-shelf-tile.sel'))setSel(null)}
        const key=e=>{if(e.key==='Escape')setSel(null)}
        document.addEventListener('pointerdown',down,true);document.addEventListener('keydown',key,true)
        return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('keydown',key,true)}
      },[sel])
      if(!list.length&&!gone&&!lifting)return null
      const toggle=()=>{shelfFolded=!fold;setFold(!fold);try{localStorage.setItem('cb-shelf-fold',shelfFolded?'1':'0')}catch{}}
      const can=!!film&&!lib&&shelfHere.now?.film===film.id
      const jolt=id=>()=>{setShake(id);setTimeout(()=>setShake(s=>s===id?null:s),320)}
      const tiles=list.map(it=>h(ShelfTile,{key:it.key||it.id,it,sel:sel===it.id,gone:gone?.it.id===it.id,shake:shake===it.id,can,
        pick:x=>setSel(sel===x.id?null:x.id),use:(x,el)=>{setSel(null);shelfUse(x,el,jolt(x.id))},
        lift:(e,x)=>shelfDrag(e,x,e.currentTarget,jolt(x.id)),
        off:x=>{setSel(null);if(gone)shelfExpire(gone,setGone,jolt(gone.it.id));const g={it:x};shelfGone.now=g;setGone(g)},
        undo:()=>{if(shelfGone.now===gone)shelfGone.now=null;setGone(null)},expire:()=>shelfExpire(gone,setGone,jolt(gone.it.id))}))
      return h('section',{className:'cb-shelf cb-shelf-tray'+(fold?' fold':''),ref:tray},
        btn(group(span('',t('收藏')),icon('down')),toggle,'cb-shelf-head',{'aria-expanded':!fold}),
        !fold&&div('cb-shelf-well',h('div',{ref:grid,className:'cb-shelf-grid'},
          // An empty place is drawn only while a strip cell is up, first, where a new shot lands. Standing there all the
          // time, a row of them read as films with no picture and no name.
          lifting&&h('i',{key:'next',className:'cb-shelf-slot'}),tiles),h('i',{className:'cb-shelf-ring'})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* As tall as what is kept, up to a share of the column. */
 .cb-shelf-tray{flex:0 1 auto;max-height:42%;min-height:0;display:flex;flex-direction:column;margin:2px 8px 0;animation:cb-shelf-grow 240ms var(--curve)}
 .cb-split-wall .cb-shelf-tray{max-height:46%}
 /* The slim films column: one tile a row, the rest by scrolling. */
 .cb-rail-slim .cb-shelf-tray{max-height:28%;margin:2px 4px 0}
 .cb-rail-slim .cb-shelf-tray.fold{flex:none}
 .cb-rail-slim .cb-shelf-grid{grid-template-columns:minmax(0,1fr);padding:4px}
 .cb-rail-slim .cb-shelf-head{padding:0 4px;font-weight:500}
 @keyframes cb-shelf-grow{from{opacity:0;transform:translateY(24px)}}
 .cb-rail .cb-shelf-head{align-self:flex-start;flex:none;gap:6px;height:44px;padding:0 12px 0 8px;border-radius:8px;font-size:13px;font-weight:600;color:var(--sub);background:transparent}
 .cb-rail .cb-shelf-head:hover{background-color:var(--raise);color:var(--ink)}
 .cb-shelf-head svg{width:14px;height:14px;color:var(--dim);transition:transform 240ms var(--curve)}
 .cb-shelf-tray.fold .cb-shelf-head svg{transform:rotate(-90deg)}
 .cb-shelf-well{flex:1;min-height:0;position:relative;display:flex;margin-bottom:8px;border-radius:12px;background:var(--well)}
 .cb-split-wall .cb-shelf-well{flex:0 1 auto}
 .cb-shelf-grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:8px;align-content:start;
  border-radius:inherit;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
 .cb-shelf-ring{position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--accent);opacity:0;pointer-events:none;transition:opacity 140ms var(--curve)}
 .cb-cut-lifting .cb-shelf-ring{opacity:.45}
 .cb-shelf-tray.cb-shelf-over .cb-shelf-ring{opacity:1}
 .cb-split-wall .cb-shelf-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr))}
 .cb-shelf-grid::-webkit-scrollbar{display:none}
 .cb-shelf-tile{position:relative;aspect-ratio:16/9;border-radius:4px;cursor:grab;touch-action:none;outline:none;-webkit-tap-highlight-color:transparent}
 .cb-shelf-pic{position:absolute;inset:0;border-radius:inherit;overflow:hidden;background:var(--raise);transition:opacity 140ms var(--curve)}
 .cb-shelf-pic img,.cb-shelf-pic video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
 .cb-shelf-pic video{opacity:0;transition:opacity 140ms var(--curve)}
 .cb-shelf-pic video.on{opacity:1}
 .cb-shelf-pic::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--hair);pointer-events:none}
 .cb-shelf-tile:is(.sel,:focus-visible) .cb-shelf-pic::after{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-shelf-src{position:absolute;left:5px;top:5px;width:18px;height:18px;border-radius:50%;overflow:hidden;z-index:1;pointer-events:none;
  box-shadow:0 0 0 1.5px rgba(242,242,240,.92),0 0 0 3px rgba(11,11,13,.55)}
 .cb-shelf-src img{display:block;width:100%;height:100%;object-fit:cover}
 .cb-shelf-slot{aspect-ratio:16/9;border-radius:4px;box-shadow:inset 0 0 0 1.5px var(--raise-2)}
 .cb-shelf-tray.cb-shelf-over .cb-shelf-slot{background:var(--tint)}
 .cb-head .cb-split-railbtn.cb-shelf{box-shadow:inset 0 0 0 2px var(--accent);transition:transform 140ms var(--curve)}
 .cb-head .cb-split-railbtn.cb-shelf-over{transform:scale(1.15);background:var(--tint);color:var(--ink)}
 .cb-rail .cb-shelf-x{position:absolute;right:-10px;top:-10px;width:44px;height:44px;padding:0;display:grid;place-items:center;z-index:2;
  opacity:0;pointer-events:none;background:transparent;transition:opacity 140ms var(--curve)}
 .cb-shelf-x svg{width:22px;height:22px;padding:5px;border-radius:50%;background:var(--raise-2);color:var(--ink);box-shadow:0 0 0 1px var(--hair),0 2px 6px rgba(0,0,0,.4)}
 .cb-shelf-tile:is(:hover,:focus-within,.sel) .cb-shelf-x{opacity:1;pointer-events:auto}
 .cb-shelf-tile.wait{cursor:default}
 .cb-shelf-tile.landing{opacity:0}
 .cb-shelf-tile.pop{animation:cb-shelf-pop 240ms var(--curve)}
 @keyframes cb-shelf-pop{from{opacity:0;transform:scale(.82)}}
 .cb-shelf-tile.shake{animation:cb-shelf-shake 300ms linear}
 @keyframes cb-shelf-shake{20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
 .cb-rail :is(.cb-shelf-use,.cb-shelf-takeback){position:absolute;inset:0;margin:auto;width:max-content;height:44px;padding:0;z-index:3;background:transparent}
 .cb-rail .cb-shelf-use{animation:cb-shelf-use 200ms var(--curve)}
 @keyframes cb-shelf-use{from{opacity:0;transform:scale(.8)}}
 .cb-rail :is(.cb-shelf-use,.cb-shelf-takeback):hover{background-color:transparent}
 :is(.cb-shelf-use,.cb-shelf-takeback) span{display:block;height:32px;padding:0 12px;border-radius:999px;font-size:13px;line-height:32px;font-weight:600;white-space:nowrap}
 .cb-shelf-use span{background:var(--ink);color:var(--stage);box-shadow:0 4px 12px rgba(0,0,0,.4)}
 .cb-shelf-takeback span{background:var(--raise-2);color:var(--ink)}
 .cb-shelf-tile.gone{cursor:default}
 .cb-shelf-tile.gone .cb-shelf-pic{opacity:.32}
 .cb-shelf-life{position:absolute;left:6px;right:6px;bottom:3px;height:2px;border-radius:1px;background:var(--sub);opacity:.8;transform-origin:left;
  animation:cb-life 5s linear forwards;pointer-events:none}
 .cb-shelf-tile.held .cb-shelf-life{animation-play-state:paused}
 .cb-shelf-ghost{position:absolute;z-index:70;pointer-events:none;transform-origin:0 0;border-radius:4px;overflow:hidden;background:#222;
  box-shadow:0 0 0 1px rgba(255,255,255,.14),0 10px 24px rgba(0,0,0,.5)}
 .cb-shelf-ghost img{display:block;width:100%;height:100%;object-fit:cover}
 .cb-head .cb-split-railbtn{position:relative}
 .cb-split-railbtn[data-cb-shelf]::after{content:attr(data-cb-shelf);position:absolute;right:0;top:0;min-width:18px;height:18px;padding:0 4px;border-radius:8px;
  background:var(--raise-2);color:var(--ink);font-size:13px;line-height:18px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums;animation:cb-pop 200ms var(--curve)}
}
`)
