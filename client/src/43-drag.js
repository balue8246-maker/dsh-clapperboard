    // ------------------------------------------------------------------ hands on the strip (task AG)
    // A cell's body: a press goes there as before. Pulled smoothly (past 5px) the playhead follows the pointer and the
    // picture shows that frame, as dragging the grip on the playhead does; let go and it stays there. Held still for
    // 0.4s (moving no more than 5px) or shaken quickly left and right, the cell lifts: it pops up, the others make room,
    // and it lands where it is let go. Once pulled past 5px a rest no longer lifts it (that is a scrub resting on a
    // frame); a quick shake still does, and puts the playhead back where the press was. A shake is 3 direction reversals
    // inside 450ms, each swing 6px to about half a cell wide (a narrow cell takes up to one), the whole shake inside about one
    // cell (cbShake below).
    // Where the cells do not fit, the strip scrolls itself near either edge. Let go over the shelf, it goes there instead (cbShelfAdd)
    // and the order stays. The picked cell has a blue handle either side (trim within the shot; the picture shows the
    // frame at the edge; ← → on a handle move it a tenth of a second). 结尾多停半秒 is under 更多 on its row (44-pick.js: a
    // beat, half a second holding the last frame, up to two seconds); the striped beat goes again when pressed. Taking hold
    // of the strip (a cell lifted to move, a trim handle) or putting a beat in is leaving the picture's 换个角度 (52-recam.js), as Esc does: cbRecamLeave() closes the white model and keeps nothing.
    Object.assign(paths,{takes:'M8 8V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3M4 9a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z'})
    // A cell still under the hand this long, with no more than 5px of movement, lifts (touch has no easy shake).
    const holdMs=400
    // A quick left-right shake of a cell: at least 3 direction reversals inside 450ms, every swing (one turning point to
    // the next, the press being the first extreme) from 6px to about half a cell wide — but never wider than one cell,
    // because the hand does not shrink with a small cell; a 44px cell takes up to 44px a swing, a 121px cell half +8px.
    // The whole shake stays inside about one cell. Samples are {t,x}: ms and page px, from the press to now, in order.
    // A slow back-and-forth (finding a frame; a swing 300ms or more), a large sweep, a one-way pull or a 1-2px hand
    // tremor is not a shake. Pure; tested by test/strip-shake.test.js.
    function cbShake(samples,cellW){
      if(!Array.isArray(samples)||samples.length<4||!(cellW>0))return false
      const windowMs=450,minSwing=6,maxSwing=Math.min(cellW,Math.max(cellW/2,48)+8),maxSpan=cellW+16
      // Confirmed turning points: a reversal counts only once the pointer has come 6px back from the extreme, so a
      // 1-2px tremor never turns anything. `start` is the extreme the first leg set out from.
      const turns=[]
      let start=null,dir=0,lo={x:samples[0].x,t:samples[0].t},hi={x:lo.x,t:lo.t}
      for(let i=1;i<samples.length;i++){
        const s=samples[i]
        if(!dir){
          if(s.x<lo.x)lo={x:s.x,t:s.t}
          if(s.x>hi.x)hi={x:s.x,t:s.t}
          if(hi.x-lo.x>=minSwing){
            dir=s.x===hi.x?1:s.x===lo.x?-1:s.x-lo.x>=hi.x-s.x?1:-1
            start=dir>0?lo:hi
          }
        }else if(dir>0){
          if(s.x>hi.x)hi={x:s.x,t:s.t}
          if(hi.x-s.x>=minSwing){turns.push({x:hi.x,t:hi.t});dir=-1;lo={x:s.x,t:s.t}}
        }else{
          if(s.x<lo.x)lo={x:s.x,t:s.t}
          if(s.x-lo.x>=minSwing){turns.push({x:lo.x,t:lo.t});dir=1;hi={x:s.x,t:s.t}}
        }
      }
      // Three reversals in a row, inside 450ms; each of their three swings between 6px and about half a cell, and the
      // four extremes they run between inside about one cell.
      for(let k=0;k+2<turns.length;k++){
        if(turns[k+2].t-turns[k].t>windowMs)continue
        const seq=[k?turns[k-1]:start,turns[k],turns[k+1],turns[k+2]]
        if(!seq[0])continue
        let ok=true,xs=[]
        for(let j=0;j<seq.length;j++){
          xs.push(seq[j].x)
          if(j){const a=Math.abs(seq[j].x-seq[j-1].x);if(a<minSwing||a>maxSwing){ok=false;break}}
        }
        if(!ok)continue
        if(Math.max(...xs)-Math.min(...xs)>maxSpan)continue
        return true
      }
      return false
    }
    // A beat after the i-th clip of the cut on the strip: false once it holds two seconds already (or cannot be changed).
    const cutBeatRoom=(cut,i)=>!!cut?.editable&&!!cut.from()[i]&&(cut.from()[i].hold||0)<Math.max(1,Math.round(cut.fps/2))*4
    function cutBeat(cut,i){
      if(!cutBeatRoom(cut,i))return
      cbRecamLeave()
      const one=Math.max(1,Math.round(cut.fps/2)),b=cut.from(),c=b[i],n=Math.min((c.hold||0)+one,one*4)
      cut.edit(b.map((x,k)=>k===i?{...x,hold:n}:x))
      cut.setSel(c.key)
    }
    function useCutDrag({cut,cells,W,many,GAP,view,off,full,picked,seek,held,setPull}){
      const [lifted,setD]=useState(null),[handle,setTrim]=useState(null),[tag,setTag]=useState(null)
      const press=useRef(null),shelf=useRef(null)
      // The middle of each cell, left to right, for where a lifted cell lands. The cells only move when the layout does.
      const mids=React.useMemo(()=>cells.map(c=>c.x+c.w/2),[cells])
      const editable=!!cut?.editable&&cells.length>1&&!!cells[0].s.id
      const identity=i=>({i,key:cells[i].s.id,board:cut.board,revision:cut.revision})
      const stale=[press.current,lifted,handle].some(g=>g&&(!editable||cut.locked||g.board!==cut.board||
        g.revision!==cut.revision||cells[g.i]?.s.id!==g.key))
      // Never compute a landing or a transform from a previous list, even for one render.
      const d=stale?null:lifted,trim=stale?null:handle
      useLayoutEffect(()=>{if(stale)cancel()},[stale])
      const one=Math.max(1,Math.round((cut?.fps||24)/2))
      function lift(p,pop){
        if(press.current!==p)return
        clearTimeout(p.timer);press.current=null
        cut.setPlaying(false)
        cbRecamLeave()
        setD({...identity(p.i),x0:p.x0,x:p.x,off0:off.current,off:off.current,over:false,pop:!!pop})
      }
      function down(e,f0){
        const el=editable&&e.target.closest('.cb-cell')
        if(!el)return false
        const i=+el.dataset.i
        if(!cells[i])return false
        const p={...identity(i),x0:e.clientX,y0:e.clientY,x:e.clientX,f0,w:cells[i].w,samples:[{t:performance.now(),x:e.clientX}],moved:false}
        p.timer=setTimeout(()=>lift(p),holdMs)
        press.current=p
        return true
      }
      function move(e){
        const p=press.current
        if(p){
          p.x=e.clientX
          p.samples.push({t:performance.now(),x:e.clientX})
          // Under 5px the press is still deciding: hold on. Past 5px it is a pull (the strip turns the playhead), and
          // resting after that never lifts; but the sample trail may still turn out to be a shake.
          if(!p.moved){
            if(Math.hypot(e.clientX-p.x0,e.clientY-p.y0)>5){p.moved=true;clearTimeout(p.timer);return 'scrub'}
            return true
          }
          // The cell comes out: the playhead has followed the shake like a pull, so put it back where the press was.
          if(cbShake(p.samples,p.w)){seek(p.f0);lift(p,true);return 'lift'}
          return false
        }
        if(!d)return false
        const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('.cb-shelf')||null
        if(over!==shelf.current){shelf.current?.classList.remove('cb-shelf-over');over?.classList.add('cb-shelf-over');shelf.current=over}
        setD(s=>s&&{...s,x:e.clientX,over:!!over})
        return true
      }
      // Where the lifted cell would land: among the others, after every one whose middle is left of it. The middles are in
      // order, so that count is the first middle not left of the dragged one's, less the dragged cell when it is before it.
      const to=(()=>{
        if(!d)return -1
        if(d.over)return d.i
        const at=d.x-d.x0+d.off-d.off0+cells[d.i].x+cells[d.i].w/2
        let lo=0,hi=mids.length
        while(lo<hi){const mid=(lo+hi)>>1;if(mids[mid]<at)lo=mid+1;else hi=mid}
        return lo-(d.i<lo?1:0)
      })()
      function up(){
        const p=press.current
        if(p){clearTimeout(p.timer);press.current=null;return p.moved?'scrub':'click'}
        if(!d)return false
        shelf.current?.classList.remove('cb-shelf-over');shelf.current=null
        const base=cut.from()
        // Onto the shelf: the cell as it plays (its take, not the director's of that shot), as the strip says (cut.cell).
        if(d.over)cbShelfAdd([cut.cell(d.i)])
        // A move starts his cut (if none was up) on the cell that moved, where it landed: the frame he pressed on is
        // left behind as the frame before this step (undo comes back to it); the drop's cell start is the explicit target.
        else if(to!==d.i){const next=base.slice(),[c]=next.splice(d.i,1);next.splice(to,0,c);cut.edit(next,cutStart(next,to));cut.place(next,to)}
        setD(null)
        return 'drag'
      }
      useLayoutEffect(()=>{
        if(!d||!many)return
        let raf
        const tick=()=>{
          const r=view.current.getBoundingClientRect()
          setD(s=>{
            if(!s)return s
            const v=s.x<r.left+48?-(r.left+48-s.x)/3:s.x>r.right-48?(s.x-r.right+48)/3:0
            return v?{...s,off:limit(s.off+v,0,Math.max(0,full-W))}:s
          })
          raf=requestAnimationFrame(tick)
        }
        raf=requestAnimationFrame(tick)
        return ()=>cancelAnimationFrame(raf)
      },[!!d,many,full,W])
      // While a cell is up: the split root says so (cb-cut-lifting, for the shelf to show itself as a place to drop);
      // Esc puts it back where it was. Landing, cancelling or the strip going away all take the class off.
      useLayoutEffect(()=>{
        if(!d)return
        const root=view.current?.closest('.cb-split-root')
        root?.classList.add('cb-cut-lifting')
        const esc=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel()}}
        window.addEventListener('keydown',esc,true)
        return ()=>{root?.classList.remove('cb-cut-lifting');window.removeEventListener('keydown',esc,true)}
      },[!!d])
      function cancel(){
        const p=press.current
        if(p){clearTimeout(p.timer);press.current=null}
        held.current=false
        shelf.current?.classList.remove('cb-shelf-over');shelf.current=null
        if(handle){setTrim(null);setPull(null);setTag(null);cut.setTrial(null);cut.setGlanced(null)}
        setD(null)
      }
      useEffect(()=>()=>{clearTimeout(press.current?.timer);shelf.current?.classList.remove('cb-shelf-over')},[])
      function shift(i){
        if(!d)return undefined
        if(i===d.i)return 'translateX('+(d.x-d.x0+d.off-d.off0)+'px) scale(1.05) rotate(-4deg)'
        const w=cells[d.i].w+GAP,j=i<d.i?i:i-1
        const dx=(i>d.i?-w:0)+(j>=to?w:0)
        return dx?'translateX('+dx+'px)':undefined
      }
      function trimDown(e,i,side){
        if(e.button)return
        e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId)
        const c=cells[i]
        cut.setPlaying(false);cut.setSel(c.s.id)
        cbRecamLeave()
        const ppf=c.w/Math.max(1,c.s.end-c.s.start)
        setTrim({...identity(i),side,x0:e.clientX,ppf,base:cut.from()});setPull({key:c.s.id,ppf})
      }
      function trimmed(b,i,side,df){
        const clip=b[i],min=Math.min(clip.full,one)
        let a=clip.in,z=clip.out
        if(side<0)a=limit(clip.in+df,0,clip.out-min);else z=limit(clip.out+df,clip.in+min,clip.full)
        return {a,z,next:b.map((c,k)=>k===i?{...c,in:a,out:z}:c)}
      }
      // The same handle from the keyboard: each press is a tenth of a second, and one step he can take back.
      function trimKey(e,i,side){
        const dir=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0
        if(!dir)return
        e.preventDefault();e.stopPropagation()
        const b=cut.from(),{a,z,next}=trimmed(b,i,side,dir*Math.max(1,Math.round(one/5)))
        if(a===b[i].in&&z===b[i].out)return
        cbRecamLeave();cut.edit(next);cut.setSel(b[i].key)
      }
      function trimMove(e){
        if(!trim)return
        const {next,a,z}=trimmed(trim.base,trim.i,trim.side,Math.round((e.clientX-trim.x0)/trim.ppf))
        let at=0
        for(let k=0;k<trim.i;k++)at+=next[k].out-next[k].in+(next[k].hold||0)
        cut.setTrial(next);cut.setGlanced(trim.side<0?at:at+z-a-1);setTag(cutSecs(z-a,cut.fps))
      }
      // Let go: the trim is a step. Taken away (pointer cancelled, Esc): the clip goes back as it was.
      function trimUp(e){
        if(!trim)return
        const changed=e?.type==='pointercancel'||e?.type==='keydown'?null:cut.trial
        setTrim(null);setPull(null);setTag(null);cut.setGlanced(null)
        if(changed&&JSON.stringify(changed)!==JSON.stringify(trim.base))cut.edit(changed);else cut.setTrial(null)
      }
      useEffect(()=>{
        if(!trim)return
        const esc=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();trimUp(e)}}
        window.addEventListener('keydown',esc,true)
        return ()=>window.removeEventListener('keydown',esc,true)
      },[trim])
      const unbeat=i=>{const b=cut.from();cut.edit(b.map((x,k)=>k===i?{...x,hold:0}:x))}
      const holdOf=c=>c.s.clip?.hold||0
      return {d,tag:trim?tag:null,down,move,up,cancel,shift,editable,
        cell(c,i){
          const hold=holdOf(c)
          return hold>0&&h('button',{type:'button',className:'cb-cut-ui cb-cut-hold',disabled:!editable,'aria-label':t('停顿'),
            style:{width:c.w*hold/Math.max(1,c.s.end-c.s.start)+'px'},onClick:()=>unbeat(i)})
        },
        reel(){
          const i=cells.findIndex(c=>c.s.id&&c.s.id===picked)
          if(!editable||i<0||d)return null
          const c=cells[i],right=c.x+c.w-c.w*holdOf(c)/Math.max(1,c.s.end-c.s.start)
          const handle=(side,x)=>h('button',{key:'trim'+side,type:'button',className:'cb-cut-ui cb-cut-trim'+(side>0?' cb-cut-end':'')+(trim?.side===side?' cb-on':''),
            style:{left:x+'px'},'aria-label':t(side<0?'开头':'结尾'),onKeyDown:e=>trimKey(e,i,side),onPointerDown:e=>trimDown(e,i,side),onPointerMove:trimMove,onPointerUp:trimUp,onPointerCancel:trimUp})
          return group(handle(-1,c.x),handle(1,right))
        }
      }
    }
