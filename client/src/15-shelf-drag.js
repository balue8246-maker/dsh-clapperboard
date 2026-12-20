    // ------------------------------------------------------------------ out of the shelf by dragging (task AI)
    // A tile pressed and moved 5px is picked up: its picture follows the pointer and the tile dims where it waits. Over the
    // strip the strip says where it would go and draws the line (cbCutDropIndex); let go there and it goes in (cbCutInsert)
    // and the picture flies into the gap. Let go anywhere else, or Esc, and it flies back. A cut of another frame rate does
    // not take it: no line, and let go on the strip it flies back and the tile shakes. Both names belong to the strip's
    // reordering (another part); without them the tile can be carried and flown back, nothing more.
    let shelfDragged=false
    // The click that ends a drag is not a press on the tile.
    function shelfDragClick(){const was=shelfDragged;shelfDragged=false;return was}
    function shelfDrag(e,it,tile,shake){
      if(e.button||it.pending||!tile||e.target.closest('button'))return
      const x0=e.clientX,y0=e.clientY,pid=e.pointerId,src=url('shelf.thumb',{id:it.id})
      const fits=()=>{const here=shelfHere.now;return !it.fps||!here?.fps||Math.abs(it.fps-here.fps)<1e-3}
      const can=typeof cbCutDropIndex==='function'
      let ghost=null,shell=null,box=null,w=0,index=-1
      shelfDragged=false
      function place(x,y){ghost.style.transform=`translate(${x-box.left-w/2}px,${y-box.top-w*9/32}px) scale(1.04)`}
      function lift(x,y){
        shell=shelfShell()
        if(!shell)return false
        box=shell.getBoundingClientRect()
        w=Math.max(112,tile.getBoundingClientRect().width)
        ghost=document.createElement('div')
        ghost.className='cb-shelf-ghost cb-shelf-carry'
        const img=document.createElement('img');img.src=src;img.alt='';ghost.append(img)
        Object.assign(ghost.style,{left:'0px',top:'0px',width:w+'px',height:w*9/16+'px'})
        shell.append(ghost)
        tile.classList.add('lifted')
        shell.classList.add('cb-shelf-lifting')
        place(x,y)
        return true
      }
      function move(ev){
        if(ev.pointerId!==pid)return
        if(!ghost){
          if(Math.hypot(ev.clientX-x0,ev.clientY-y0)<=5||!lift(ev.clientX,ev.clientY))return
        }
        place(ev.clientX,ev.clientY)
        if(can&&fits()){try{index=cbCutDropIndex(ev.clientX,ev.clientY)}catch{index=-1}}
      }
      function stop(){
        tile.removeEventListener('pointermove',move);tile.removeEventListener('pointerup',up);tile.removeEventListener('pointercancel',cancel)
        document.removeEventListener('keydown',key,true)
        try{tile.releasePointerCapture(pid)}catch{}
      }
      function finish(ev,dropped){
        stop()
        if(!ghost)return
        shelfDragged=!!ev
        const from=ghost.getBoundingClientRect()
        ghost.remove();tile.classList.remove('lifted');shell.classList.remove('cb-shelf-lifting')
        // Let go: cbCutInsert first (on the strip, fitting), then cbCutDropIndex(null) to end the drag either way.
        const over=dropped&&fits()&&index>=0&&typeof cbCutInsert==='function'
        let put=null
        if(over)try{put=cbCutInsert({shelf:it.id,frames:it.frames,thumb:src},index)}catch{put=false}
        if(can)try{cbCutDropIndex(null)}catch{}
        const back=jolt=>shelfFly(src,from,tile.getBoundingClientRect(),{back:true,done:jolt?shake:undefined})
        if(!dropped)return back(false)
        if(!fits()){
          const onStrip=!!document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.cb-film')
          return back(onStrip)
        }
        if(over){
          if(put===false)return back(true)
          shelfFly(src,from,shelfGap(index)||from,{fade:true})
          Promise.resolve(put).then(ok=>{if(ok===false)shake()},()=>shake())
          return
        }
        back(false)
      }
      const up=ev=>{if(ev.pointerId===pid)finish(ev,true)}
      const cancel=ev=>{if(ev.pointerId===pid)finish(null,false)}
      const key=ev=>{if(ev.key==='Escape'&&ghost){ev.stopPropagation();finish(null,false)}}
      try{tile.setPointerCapture(pid)}catch{}
      tile.addEventListener('pointermove',move);tile.addEventListener('pointerup',up);tile.addEventListener('pointercancel',cancel)
      document.addEventListener('keydown',key,true)
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-shelf-ghost.cb-shelf-carry{z-index:80;transition:none}
 .cb-shelf-tile.lifted{opacity:.35}
 .cb-shelf-lifting,.cb-shelf-lifting *{cursor:grabbing!important;user-select:none!important}
}
`)
