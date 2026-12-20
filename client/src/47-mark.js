    // ------------------------------------------------------------------ a dot while watching (task AD)
    // Playing, a click on the picture does not stop the film: it leaves a red dot at that frame (a `mark` note with the frame
    // as he saw it), on the strip's top edge. 撤回 takes the dot back for 5 s. Pressing a dot, playing or not, stops there,
    // opening the pen without putting anything in the composer. Only a saved circle consumes the bookmark.
    function useMarks({id,v,label,frame,sid,video,data,refresh,fail,setOffer,revisit}){
      const [fresh,setFresh]=useState([]),[gone,setGone]=useState([])
      // 红点看输入口里的条还在不在（chipIn）：条被手动删掉/加上时立刻重读。订阅在 Viewer 那一处（useChipRev），
      // useMarks 是 Viewer 渲染的一部分，Viewer 重画就会重读这里。
      // A dot he went back to has moved into the composer with its frame; it leaves the strip while its chip is there.
      const stored=(data.notes||[]).filter(n=>n.kind==='mark'&&n.version===label&&n.state==='draft'&&Number.isFinite(n.frame)&&!gone.includes(n.id)&&
        !(sid&&chipIn(sid,'clapperboard-note:'+n.id))&&!chipSentOff('clapperboard-note:'+n.id))
      const list=[...stored.map(n=>({key:n.id,frame:n.frame,note:n})),...fresh.filter(m=>m.version===label&&!stored.some(n=>n.id===m.note?.id))]
      async function takeBack(note){
        setGone(g=>[...g,note.id])
        try{
          // The host failing puts its chip back (it has one once he went back to the dot).
          await withdraw(sid,'clapperboard-note:'+note.id,()=>post('note.update',{film:id,note:note.id,delete:true}))
          await refresh()
        }catch(e){setGone(g=>g.filter(x=>x!==note.id));if(e.code!=='already_sent')fail(e)}
      }
      function leave(){
        const el=video.current
        if(!el)return false
        const at=frame,key='mark'+performance.now()
        let image
        try{image=capture(el,v,at,[],'').image}catch{}
        setFresh(l=>[...l,{key,frame:at,version:label}])
        ;(async()=>{
          try{
            const {note}=await post('note',{film:id,kind:'mark',version:label,frame:at,...(image?{image}:{})})
            setFresh(l=>l.map(m=>m.key===key?{...m,note}:m))
            setOffer({id:'mark'+note.id,kind:'mark',source:'clapperboard-note:'+note.id,rev:note.rev||0,absent:true,act:()=>takeBack(note)})
            await refresh()
          }catch(e){fail(e)}
          finally{setFresh(l=>l.filter(m=>m.key!==key))}
        })()
        return true
      }
      const pins=place=>list.map(m=>h('button',{key:'pin'+m.key,type:'button',className:'cb-mark-pin'+(m.note?'':' new'),style:{left:place(m.frame)+'px'},
        'aria-label':t('回看'),title:t('回看'),disabled:!m.note,onPointerDown:e=>e.stopPropagation(),onClick:()=>revisit(m.note)},h('i')))
      return {leave,pins}
    }
    STYLES.push(`
 .cb-mark-pin{position:absolute;z-index:4;top:0;display:grid;place-items:center;width:44px;height:44px;margin:-22px 0 0 -22px;padding:0;
  border-radius:50%;corner-shape:round;background:none!important}
 .cb-mark-pin:disabled{opacity:1}
 .cb-mark-pin i{width:11px;height:11px;border-radius:50%;corner-shape:round;background:#FF4F3A;box-shadow:0 0 0 2px var(--stage);
  transition:transform 140ms var(--curve);animation:cb-pop 200ms var(--curve)}
 .cb-mark-pin:not(:disabled):is(:hover,:focus-visible) i{transform:scale(1.3)}
`)
