    // <pure:strip>
    // A cell is its shot's picture, whole, at the strip's height and as wide as that makes it, never under 44 (enough to see
    // and to press). What a shot lasts is said in seconds under the strip, not by its cell.
    const stripGap=3,stripLeast=44
    const stripWidths=(list,ar,tall)=>list.map(()=>Math.max(stripLeast,tall*ar))
    const stripFull=widths=>widths.reduce((a,w)=>a+w,stripGap*(widths.length-1))
    // How tall the strip would be for its cells to end where it ends (the stylesheet keeps it between its least and its
    // most). It follows the director's shots and the board's width only: his own cutting never changes it.
    function stripTall(list,W,ar){
      if(!list?.length||!(W>0)||!(ar>0))return null
      return Math.max(1,Math.floor((W-stripGap*(list.length-1))/list.length/ar))
    }
    // How far the strip is scrolled. Cells that leave room stand in the middle, under the picture and over play: less than
    // nothing, so whatever is placed by this number (the words, a drop from the shelf) is placed right either way. While he
    // has hold of the end of a shot the strip stays put, or the end would slide away from under his hand.
    const stripStand=(full,W,off,held)=>held&&off<0?off:full>W+1||held?Math.min(Math.max(off,0),Math.max(0,full-W)):-Math.round(Math.max(0,W-full)/2)
    // </pure:strip>
    // A shot he circled something in carries the same red ring as the bar under the picture, and nothing else.
    // The filmstrip is the timeline: a cell per shot, each the shot's whole picture, and one playhead. Press to go there,
    // hold and drag to scrub, move across without pressing to skim (the position stays; leaving puts it back). Where the
    // cells do not fit, the strip follows the playhead. The words under it end with the shot's seconds.
    // His hands on it (43-drag.js): press a cell and pull smoothly to scrub (the same playhead path as the grip on top of
    // it, the overview and the strip's own body); shake it quickly or hold it still to lift it to a new place. The
    // picked cell's handles, beats, the mark for other takes (48-takes.js). With the keyboard: Enter picks the shot.
    function Strip({film,v,shots,captionOf,current,marks,ideas,lit,frame,size,seek,glance,disabled,picked,stamp,pins,pick,cut}){
      const view=useRef(),reel=useRef(),tag=useRef(),off=useRef(0),held=useRef(false),slot=useRef(),pressed=useRef({})
      const [W,setW]=useState(0),[H,setH]=useState(0),[skim,setSkim]=useState(null),[pull,setPull]=useState(null)
      const fit=()=>{const el=view.current;setW(el.clientWidth);setH(el.getBoundingClientRect().height)}
      useLayoutEffect(()=>{
        const el=view.current
        // Told from a ResizeObserver React redraws after the paint, and one frame has the picture too large over a strip of the
        // old height. Told inside a `change` event it redraws before it.
        el.addEventListener('change',fit)
        const seen=new ResizeObserver(()=>el.dispatchEvent(new Event('change')))
        seen.observe(el)
        return ()=>{seen.disconnect();el.removeEventListener('change',fit)}
      },[])
      // The cells and the overview's segments depend on the shots and the width only. A drag update (state further down)
      // reads them again as they are, instead of laying the strip out and building its overview for every pointer move.
      const ar=v.size?.[0]>0&&v.size[1]>0?v.size[0]/v.size[1]:16/9,base=cut?.shots?.length?cut.shots:shots
      const tall=React.useMemo(()=>stripTall(base,W,ar),[base,W,ar])
      // The cells are as wide as the strip's own height makes their pictures: measured again before the paint whenever the
      // height asked for changes, so a new width never stands with the old height (the line above would come up for a frame).
      useLayoutEffect(fit,[tall,W])
      // The thin line of the whole film stands over the strip when the director's own shots do not fit: a cut of his that
      // grows past the strip scrolls, but brings nothing up that would press on the picture.
      const line=React.useMemo(()=>base.length>1&&W>0&&stripFull(stripWidths(base,ar,H))>W+1,[base,W,H,ar])
      const GAP=stripGap,layout=React.useMemo(()=>{
        const list=shots.length?shots:[{id:'',start:0,end:v.frames}]
        const raw=shots.length?stripWidths(list,ar,H):[W]
        let x=0
        // The shot whose end he has hold of is as long as his hand makes it; let go, it is its picture again.
        const cells=list.map((s,i)=>{const c={s,x,w:pull&&pull.key===s.id?Math.max(16,(s.end-s.start)*pull.ppf):Math.max(1,raw[i])};x+=c.w+GAP;return c}),full=Math.max(0,x-GAP)
        let segs=null
        if(line){
          const from=list[0].start,T=Math.max(1,list.at(-1).end-from),room=Math.max(1,W-(list.length-1))
          segs=list.map((s,i)=>({s,x:(s.start-from)/T*room+i,w:Math.max(1,(s.end-s.start)/T*room)}))
        }
        return {list,many:full>W+1,cells,full,segs}
      },[shots,v.frames,W,H,ar,line,pull])
      const {list,many,cells,full,segs}=layout
      const ideaSet=new Set(ideas)
      const cellOf=f=>cells.find(c=>c.s.start<=f&&c.s.end>f)||cells[f<list[0].start?0:cells.length-1]
      const xOf=f=>{const c=cellOf(f);return c.x+limit((f-c.s.start)/Math.max(1,c.s.end-c.s.start),0,1)*c.w}
      const dg=useCutDrag({cut,cells,W,many,GAP,view,off,full,picked,seek,held,setPull})
      const takeMark=useTakeMark({cut,current,picked,seek,pick,disabled})
      const framePx=px=>{
        const c=cells.find(c=>px<c.x+c.w+GAP/2)||cells.at(-1),n=c.s.end-c.s.start
        return c.s.start+limit(Math.floor((px-c.x)/c.w*n),0,Math.max(0,n-1))
      }
      const frameAt=clientX=>framePx(clientX-reel.current.getBoundingClientRect().left)
      if(pull||!many)off.current=stripStand(full,W,off.current,!!pull)
      else if(dg.d)off.current=stripStand(full,W,dg.d.off)
      else{
        const px=xOf(frame)
        if(px<off.current+W*.15||px>off.current+W*.85)off.current=px-W*.45
        off.current=stripStand(full,W,off.current)
      }
      cutNow.strip={view,cells,off:off.current,slot,GAP}
      // The whole film in one thin line above the strip: a segment per shot, a frame round the part the strip
      // shows, his rings and the lamp's dots on its top edge. Pressing it goes there.
      let over=null
      if(line){
        const ovX=f=>{const g=segs.find(g=>g.s.start<=f&&g.s.end>f)||segs[f<list[0].start?0:segs.length-1];return g.x+limit((f-g.s.start)/Math.max(1,g.s.end-g.s.start),0,1)*g.w}
        const ovFrame=px=>{const g=segs.find(g=>px<g.x+g.w+.5)||segs.at(-1),n=g.s.end-g.s.start;return g.s.start+limit(Math.floor((px-g.x)/g.w*n),0,Math.max(0,n-1))}
        const jump=e=>{if(!disabled)seek(ovFrame(e.clientX-e.currentTarget.getBoundingClientRect().left))}
        const lo=ovX(framePx(off.current)),hi=ovX(framePx(Math.min(full,off.current+W)-1))
        over=h('div',{className:'cb-over','aria-hidden':true,onPointerDown:e=>{if(e.button)return;e.currentTarget.setPointerCapture(e.pointerId);jump(e)},
            onPointerMove:e=>{if(e.buttons&1)jump(e)}},
          segs.map(g=>h('i',{key:g.s.id,className:'cb-seg',style:{left:g.x+'px',width:g.w+'px',backgroundImage:'url("'+thumb(film,v.label,g.s.id)+'")'}})),
          h('i',{className:'cb-win',style:{left:lo-3+'px',width:Math.max(6,hi-lo+6)+'px'}}),
          marks.map(m=>h('i',{key:'r'+m.key,className:'cb-oring',style:{left:ovX(m.frame)+'px'}})),
          segs.filter(g=>ideaSet.has(g.s.id)).map(g=>h('i',{key:'d'+g.s.id,className:'cb-odot',style:{left:g.x+g.w/2+'px'}})))
      }
      const show=f=>{setSkim(f);glance(f)}
      // The preview ends when the pointer is no longer on the strip: a move over anything else on the page, or leaving the
      // window. Not `pointerleave` on the strip itself: a redraw of the cells under a still pointer can make Chrome send
      // one before the next move, and treating it as leaving put the playhead back in the picture for a frame mid-skim
      // and on the press. What is cleared is the strip's skim and the picture's glance (the cut's when his cut is up).
      const skimNow=useRef(skim),glanceNow=useRef(glance)
      skimNow.current=skim;glanceNow.current=glance
      useEffect(()=>{
        const out=e=>{
          if(skimNow.current==null||view.current?.contains(e.target))return
          setSkim(null);glanceNow.current(null)
        }
        const gone=e=>{if(e.relatedTarget||skimNow.current==null)return;setSkim(null);glanceNow.current(null)}
        window.addEventListener('pointermove',out,true)
        window.addEventListener('pointerout',gone,true)
        return ()=>{window.removeEventListener('pointermove',out,true);window.removeEventListener('pointerout',gone,true)}
      },[])
      // Beside the cells there is no film: nothing to press or to skim, though a scrub may run out there. The grip on the
      // playhead reaches a little past the first and the last cell, and is his to take there too.
      const past=e=>{const x=e.clientX-reel.current.getBoundingClientRect().left;return (x<-GAP||x>full+GAP)&&!e.target.closest('.cb-cut-grip')}
      function down(e){
        if(e.button||disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        if(past(e))return
        e.currentTarget.setPointerCapture(e.pointerId)
        const f=frameAt(e.clientX);pressed.current={x:e.clientX,s:cellOf(f).s};setSkim(null);seek(f)
        if(!e.target.closest('.cb-cut-grip')&&dg.down(e,f))return
        held.current=true
      }
      function move(e){
        if(disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        const how=dg.move(e)
        if(how==='lift'){held.current=false;return}
        if(how==='scrub')held.current=true
        else if(how)return
        if(!held.current&&past(e)){if(skim!=null){setSkim(null);glance(null)}return}
        const f=frameAt(e.clientX)
        if(held.current){if(f!==frame)seek(f)}
        else if(f!==skim)show(f)
      }
      const named=skim!=null?cellOf(skim):cellOf(frame),words=dg.tag||shots.length&&(captionOf?.(named.s)??named.s.caption)
      const secs=!dg.tag&&!!shots.length&&cutSecs(named.s.end-named.s.start,v.fps)
      useLayoutEffect(()=>{
        const el=tag.current
        if(el)el.style.left=limit(named.x+named.w/2-off.current,el.offsetWidth/2,W-el.offsetWidth/2)+'px'
      })
      return div('cb-strip'+(many||full-off.current>W+1?' many':''),over,
        h('div',{ref:view,className:'cb-film'+(disabled?' off':''),role:'slider',tabIndex:0,style:tall?{'--cell-tall':tall+'px'}:undefined,
          onKeyDown:e=>{if(e.key==='Enter'&&e.target===e.currentTarget&&!disabled&&current?.id){e.preventDefault();e.stopPropagation();pick?.(null,true)}},'aria-label':t('进度'),'aria-valuemin':0,'aria-valuemax':v.frames-1,
          'aria-valuenow':frame,'aria-valuetext':time(frame/v.fps),onPointerDown:down,onPointerMove:move,
          onPointerUp:e=>{const was=dg.up(e),{x,s}=pressed.current;if(held.current||was==='click')pick?.(null,false,was!=='scrub'&&Math.abs(e.clientX-x)<=5?s.clip?s.clip.shot:s.id:null);held.current=false},
          onPointerCancel:()=>{dg.cancel();held.current=false},onLostPointerCapture:()=>{dg.cancel();held.current=false}},
          h('div',{ref:reel,className:'cb-reel',style:{width:full+'px',transform:off.current?'translateX('+(-off.current)+'px)':undefined}},
            cells.map((c,i)=>h('div',{key:c.s.id||'all','data-i':i,className:'cb-cell'+(c.s.id&&c.s.id===current?.id?' cur':'')+
              (skim!=null&&named===c?' hov':'')+(c.s.id&&c.s.id===lit?' lit':'')+(c.s.id&&c.s.id===picked?' pick':'')+
              (dg.d?' cb-cut-moving':'')+(dg.d?.i===i?' cb-cut-lift'+(dg.d.pop?' cb-cut-pop':''):''),'aria-current':!!c.s.id&&c.s.id===current?.id,
              style:{left:c.x+'px',width:c.w+'px',transform:dg.shift(i)}},
              c.s.id&&h('img',{loading:'lazy',alt:'',draggable:false,onDragStart:e=>e.preventDefault(),src:cutThumb(film,v.label,c.s)}),
              c.s.id&&stamp?.(c.s.id),c.s.id&&retextMark(film,v.label,c.s.id),
              c.s.id&&h(RecamMark,{film,version:v.label,shot:c.s.id}),c.s.id&&h(ClayMark,{film,version:v.label,shot:c.s.id}),dg.cell(c,i),takeMark(c))),
            cells.filter(c=>c.s.id&&ideaSet.has(c.s.id)).map(c=>h('i',{key:'idea'+c.s.id,className:'cb-idea',role:'img',title:t('导演对这个镜头有话，在右上角的灯里'),'aria-label':t('导演对这个镜头有话，在右上角的灯里'),style:{left:c.x+c.w/2+'px'}})),
            pins?.(xOf),
            skim!=null&&h('i',{className:'cb-skim',style:{left:xOf(skim)+'px'}}),
            h('i',{className:'cb-playhead',style:{left:xOf(frame)+'px'}},dg.editable&&h('b',{className:'cb-cut-grip'})),
            dg.reel(),h('i',{key:'slot',ref:slot,className:'cb-cut-slot',hidden:true}),
            h(Ticks,{marks,frames:v.frames,size,seek,disabled,place:xOf,frameAt}))),
        div('cb-cap'+(dg.tag?' cb-cut-tag':''),!!(words||secs)&&h('span',{ref:tag},words,secs&&h('i',{className:'cb-cap-secs'},secs))))
    }
    STYLES.push(`
 .cb-view .cb-film{height:clamp(56px,var(--cell-tall,1000px),clamp(76px,calc(16vh - 27px),120px));outline:0}
 .cb-view:is(.cb-tall,.cb-big) .cb-film{height:clamp(56px,var(--cell-tall,1000px),clamp(56px,8vh,72px))}
 .cb-film:focus-visible{outline:2px solid var(--focus);outline-offset:4px;border-radius:4px}
 /* The whole picture, the strip's height tall. An upright one can be narrower than the least cell: the well is beside it. */
 .cb-view .cb-cell>img{object-fit:contain;background:var(--well)}
 .cb-cap-secs{margin-left:8px;font-style:normal;font-weight:400;font-variant-numeric:tabular-nums;color:var(--sub)}
`)
