    // ------------------------------------------------------------------ 直接改字 (task AJ)
    // The lines of words the director drew into the picture come with the cut (`texts` on a shot: the words, a box as parts
    // of the frame, the frames of the shot they show on). Stopped, every such line on this frame answers the pointer: a faint
    // frame on hover (Tab reaches it too), and a press turns it into the words themselves, in place, over a patch of the
    // colour round it. Enter keeps it (not the Enter that picks a character in an input method), Esc or nothing changed
    // lets it go, pressing elsewhere keeps a change. A kept line shows its new words whenever the film stands on those
    // frames, with the red edge of his own; it goes into the composer as 改字 with the frame as it would look, and its cell
    // on the strip carries a red T. Playing, the picture is the film as it is. Words grown into the picture are not
    // registered, so nothing answers there.
    Object.assign(paths,{retext:'M5 7V4h14v3M12 4v16M8.5 20h7'})
    // What the strip reads for its cells (the view writes it while it renders, just before the strip).
    const retextSeen={film:null,label:null,shots:new Set()}
    const retextKey=(shot,line)=>shot+'/'+line
    // Words whose saving failed, by film and cut, then by line: {to, frame, at}. They wait there (70-viewer.js inkOwed).
    const retextOwed=keptBy('cb-retext-owed:',x=>!!x&&Object.values(x).length>0&&Object.values(x).every(w=>typeof w?.to==='string'&&Number.isInteger(w.frame)))
    function retextOwe(cut,line,x){
      const {[line]:was,...all}=retextOwed.get(cut)||{}
      if(x)retextOwed.set(cut,{...all,[line]:x})
      else if(was)Object.keys(all).length?retextOwed.set(cut,all):retextOwed.delete(cut)
    }
    // Which way a line grows: a centred one stays centred, one at the right edge grows left, any other grows right.
    function retextAlign([x,,w]){return Math.abs(x+w/2-.5)<.04?'center':x+w>.97?'right':'left'}
    const retextStyle=box=>({'--x':box[0],'--y':box[1],'--w':box[2],'--h':box[3]})
    // The colour round a line: just outside the four corners of its box and the middle of its sides, from the frame on
    // screen, the left side's and the right side's apart (the patch runs from one to the other). A picture that cannot be
    // read gives null, and the patch is a dark veil instead; a frame not painted yet (clear pixels) gives undefined: ask again.
    function retextCover(video,box){
      try{
        const W=video.videoWidth,H=video.videoHeight
        if(!W||!H||video.readyState<2)return undefined
        const s=Math.min(1,320/W),cw=Math.round(W*s),ch=Math.round(H*s)
        const c=retextCover.canvas||(retextCover.canvas=document.createElement('canvas'))
        if(c.width!==cw||c.height!==ch){c.width=cw;c.height=ch}
        const ctx=c.getContext('2d',{willReadFrequently:true})
        ctx.drawImage(video,0,0,cw,ch)
        const [x,y,w,hh]=box,d=3
        let blank=false
        const side=sx=>{
          let r=0,g=0,b=0,n=0
          for(const [py,dy] of [[y,-d],[y+hh/2,0],[y+hh,d]]){
            const X=Math.round(sx[0]*cw+sx[1]),Y=Math.round(py*ch+dy)
            if(X<1||Y<1||X>cw-2||Y>ch-2)continue
            const p=ctx.getImageData(X-1,Y-1,3,3).data
            for(let i=0;i<p.length;i+=4){r+=p[i];g+=p[i+1];b+=p[i+2];n++;if(p[i+3]<250)blank=true}
          }
          return n?'rgb('+[r,g,b].map(q=>Math.round(q/n)).join(' ')+')':null
        }
        const l=side([x,-d]),r=side([x+w,d])
        if(blank)return undefined
        return l||r?[l||r,r||l]:null
      }catch{return null}
    }
    // The cut supplies a rectangle and the original words, not a font or a writing mode. Test the fit in film pixels,
    // not percentages: a tall box may be one column, never treat the whole column height as the size of a character.
    // Both the stopped picture and the JPEG use this geometry. Uncertain layouts leave the photographed words intact.
    function retextLayout([W,H],{box,text,to},ctx){
      const [x,y,w,h]=box,bw=w*W,bh=h*H,short=Math.min(W,H)
      const vertical=bh>bw*1.6,across=vertical?bw:bh,along=vertical?bh:bw
      const family=vertical?'"Songti SC",serif':'system-ui,"PingFang SC",sans-serif'
      ctx.font='100px '+family
      const units=s=>vertical?[...s].length:ctx.measureText(s).width/100
      const pitch=along/units(text),px=.88*Math.min(across,pitch)
      if(!/[\r\n]/.test(text+to)&&(!vertical||/^[\p{Script=Han}]+$/u.test(text+to))&&
          across<=short*.2&&pitch>=across*.64&&pitch<=across*1.6&&px>0&&units(to)*px<=along){
        return {box,vertical,family,px,words:to,align:vertical?'center':retextAlign(box),step:Math.min(pitch,along/units(to))}
      }
      // A short, single-line note beside the box, bounded even when the submitted text is 200 characters long.
      const fs=short*.043,lh=fs*1.85,limit=W*.76
      ctx.font=fs+'px system-ui,sans-serif'
      const full=t('改成：')+to.replace(/\s+/g,' ')
      let words=full
      if(ctx.measureText(full).width>limit){
        const chars=[...full],prefix=n=>chars.slice(0,n).join('')+'…'
        let lo=0,hi=chars.length
        while(hi-lo>1){const n=(lo+hi)>>1;if(ctx.measureText(prefix(n)).width<=limit)lo=n;else hi=n}
        words=prefix(lo)
      }
      const width=(ctx.measureText(words).width+fs*1.5)/W,height=lh/H,gap=fs*.28/H
      const left=Math.max(.02,Math.min(.98-width,x+w/2-width/2))
      const top=y+h+height+gap<.99?y+h+gap:y-height-gap>.01?y-height-gap:(y>.5 ? .02 : .98-height)
      return {box:[left,top,width,height],tag:true,words,px:fs,align:'center',family:'system-ui,sans-serif'}
    }
    function retextPreviewStyle(p,H){
      return {...retextStyle(p.box),fontSize:p.px/H*100+'cqh',fontFamily:p.family,textAlign:p.align,
        ...(p.vertical?{writingMode:'vertical-rl',textOrientation:'upright',lineHeight:'calc(var(--w)*100cqw)',
          letterSpacing:(p.step-p.px)/p.px+'em'}:{})}
    }
    function retextFrame(video,v,lines){
      const [W,H]=v.size||[video.videoWidth,video.videoHeight],c=document.createElement('canvas')
      c.width=W;c.height=H
      const ctx=c.getContext('2d')
      ctx.drawImage(video,0,0,W,H)
      for(const l of lines){
        const {box,px:fs,align,family,words,vertical,step,tag}=retextLayout([W,H],l,ctx)
        const [x,y,w,hh]=box
        let fill='rgba(11,11,13,.6)'
        if(tag)fill='rgba(11,11,13,.85)'
        else if(l.cover){fill=ctx.createLinearGradient(x*W,0,(x+w)*W,0);fill.addColorStop(0,l.cover[0]);fill.addColorStop(1,l.cover[1])}
        ctx.fillStyle=fill
        ctx.beginPath();ctx.roundRect(x*W,y*H,w*W,hh*H,Math.min(8,hh*H/3));ctx.fill()
        ctx.font=fs+'px '+family
        ctx.textBaseline='middle';ctx.textAlign=align
        const ax=align==='center'?(x+w/2)*W:align==='right'?(x+w)*W:x*W
        ctx.fillStyle='#fff';ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=fs*.08
        const cy=(y+hh/2)*H
        if(vertical){
          const column=[...words]
          column.forEach((ch,i)=>ctx.fillText(ch,ax,cy+(i-(column.length-1)/2)*step))
        }else ctx.fillText(words,ax,cy,w*W)
        ctx.shadowBlur=0
      }
      return c.toDataURL('image/jpeg',.86)
    }
    // His change as a chip: where it is, which line, from what to what, and the frame as it would look. The line is found by
    // its id in the shot's lines now (Host keeps ids across a redelivery, so an id is not a place); its place there is the
    // row the director reads.
    function retextRef(film,note,shot,v){
      const r=noteRef(film,note,{caption:shot?.caption,fps:v.fps,size:v.size||[1920,1080]})
      const at=(shot?.texts||[]).findIndex(x=>String(x.id)===String(note.text.id))
      if(at<0)throw Object.assign(Error('stale'),{code:'stale'})
      return {...r,words:'『'+note.text.from+'』→『'+note.text.to+'』',retext:{line:at+1},
        see:note.image?[rel('image',{film,note:note.id,at:Date.now()})]:r.see}
    }
    // The line being written: the words themselves, on top of the patch, sized and aligned like the line.
    // Display only: leave shot metadata and the director's version untouched. In another cut,
    // require the new wording in the delivered lines, not just an old pending suggestion.
    function textCaption(shot,label,notes){
      let caption=shot.caption
      if(!caption||!shot.texts?.length)return caption
      const changes=new Map()
      for(const n of notes){
        const x=n.text
        if(n.kind!=='text'||n.shot?.id!==shot.id||!x?.from||!x.to||!caption.includes(x.from))continue
        if(n.version===label&&shot.texts.some(l=>l.id===x.id&&l.text===x.from))changes.set(x.from,x.to)
        else if(n.version!==label&&n.state!=='draft'&&!changes.has(x.from)&&shot.texts.some(l=>l.text===x.to))changes.set(x.from,x.to)
      }
      for(const [from,to] of changes)caption=caption.replace(from,()=>to)
      return caption
    }
    // `was`: the words the picture shows without this change; `start` may be words of his that failed to be saved.
    function RetextField({style,start,was,focus,keep,cancel}){
      const el=useRef(),done=useRef(false)
      useLayoutEffect(()=>{
        const f=el.current
        f.textContent=start.replace(/\s*\n\s*/g,' ')
        if(!focus||document.activeElement?.matches?.('input,textarea,[contenteditable]'))return
        f.focus({preventScroll:true})
        const r=document.createRange(),s=getSelection()
        r.selectNodeContents(f);s.removeAllRanges();s.addRange(r)
      },[])
      function finish(kept,back){
        if(done.current)return
        done.current=true
        const text=el.current.innerText.replace(/\s*\n\s*/g,' ').trim().slice(0,200)
        if(kept&&text&&text!==was.replace(/\s*\n\s*/g,' '))keep(text,back)
        else cancel(back)
      }
      return h('div',{ref:el,className:'cb-retext-field',contentEditable:'plaintext-only',role:'textbox','aria-label':t('改字'),
        spellCheck:false,style,
        onPointerDown:e=>e.stopPropagation(),
        onKeyDown:e=>{
          e.stopPropagation()
          if(e.nativeEvent.isComposing||e.keyCode===229)return
          if(e.key==='Escape'){e.preventDefault();finish(false,true)}
          else if(e.key==='Enter'){e.preventDefault();finish(true,true)}
        },
        onBlur:()=>finish(true,false)})
    }
    function Retext({id,v,label,shot,frame,playing,sid,video,notes,refresh,reload,fail,setOffer,tellAdded,off}){
      const [editing,setEditing]=useState(null),[fresh,setFresh]=useState({}),[covers,setCovers]=useState({})
      const hits=useRef({}),refocus=useRef(null),mineNow=useRef(),hot=useRef(null)
      const cutKey=id+'|'+label,owed=useKept(retextOwed,cutKey)
      const texts=shot?.texts||[]
      // His changes on this cut, one per line (the newest wins), and what a line shows now: a change on its way first, then
      // the stored one; null is the line as the film has it.
      const mine=new Map()
      for(const n of notes||[])if(n.kind==='text'&&n.version===label&&n.text&&n.shot)mine.set(retextKey(n.shot.id,n.text.id),n)
      mineNow.current=mine
      const nowOf=(s,l)=>{const f=fresh[label+'/'+retextKey(s,l)];return f?f.to:mine.get(retextKey(s,l))?.text?.to??null}
      const keys=[...mine.keys(),...Object.keys(fresh).filter(k=>k.startsWith(label+'/')).map(k=>k.slice(label.length+1))]
      Object.assign(retextSeen,{film:id,label,shots:new Set(keys.filter(k=>nowOf(...k.split('/'))!=null).map(k=>k.split('/')[0]))})
      const seen=!playing&&shot?texts.filter(x=>frame>=shot.start+x.in&&frame<shot.start+x.out):[]
      const open=x=>({shot:shot.id,line:x.id,frame,box:x.box,from:x.text,now:nowOf(shot.id,x.id),expected:expectedDraft(mine.get(retextKey(shot.id,x.id)))})
      const typing=editing&&shot&&editing.shot===shot.id&&seen.some(x=>x.id===editing.line)?editing:null
      // Nothing being written: a line whose words failed stands open with them. It takes the keys only right where it failed.
      const left=!typing&&!off&&owed&&seen.find(x=>owed[retextKey(shot.id,x.id)]),wait=left&&owed[retextKey(shot.id,left.id)]
      const edit=typing||(left?{...open(left),typed:wait.to,at:wait.at}:null)
      useEffect(()=>{hot.current=null})
      const need=seen.filter(x=>nowOf(shot.id,x.id)!=null||edit?.line===x.id).map(x=>x.id).join(' ')
      const ck=(shot?shot.id+'@'+frame:'')+'|'+need
      useEffect(()=>{if(playing)setEditing(null)},[playing])
      // The patch colour is read off the frame on screen once it has landed there.
      useEffect(()=>{
        const el=video.current
        if(!el||playing||!need||covers[ck])return
        let tries=0,timer
        const read=()=>{
          if(el.seeking)return
          clearTimeout(timer)
          const out={}
          let later=false
          for(const lid of need.split(' ')){
            const x=texts.find(item=>item.id===lid),c=x&&retextCover(el,x.box)
            if(c===undefined&&x)later=true
            else if(x)out[lid]=c
          }
          if(later&&tries++<30){timer=setTimeout(read,100);return}
          setCovers(c=>({...c,[ck]:out}))
        }
        read()
        el.addEventListener('seeked',read);el.addEventListener('loadeddata',read)
        return ()=>{clearTimeout(timer);el.removeEventListener('seeked',read);el.removeEventListener('loadeddata',read)}
      },[ck,playing])
      const coverOf=lid=>covers[ck]?.[lid]||null
      useLayoutEffect(()=>{const k=refocus.current;if(k&&!editing){refocus.current=null;hits.current[k]?.focus({preventScroll:true})}})
      if(!shot||playing||!seen.length)return null
      const show=(k,to)=>setFresh(f=>({...f,[k]:{to}})),forget=k=>setFresh(f=>{const {[k]:gone,...rest}=f;return rest})
      // The picture for the chip: this frame with every line he changed on it, this one as it is about to be.
      function picture(e,to){
        const rest=seen.filter(x=>x.id!==e.line&&nowOf(e.shot,x.id)!=null).map(x=>({box:x.box,text:x.text,to:nowOf(e.shot,x.id),cover:coverOf(x.id)}))
        try{return retextFrame(video.current,v,[...rest,{box:e.box,text:e.from,to,cover:coverOf(e.line)}])}catch{return null}
      }
      async function send(e,to,chip=true){
        // One chip per line (retext:<film>:<cut>:<shot>:<line>). One that cannot be replaced now (a quote in the draft):
        // nothing is sent, so the picture never shows words the message would not carry.
        // `was`: the line's words as this page has them (C1). Host refuses (409 text_changed) when its record of the line
        // says otherwise by now, and keeps nothing.
        const key='retext:'+id+':'+label+':'+e.shot+':'+e.line,was=mineNow.current.get(retextKey(e.shot,e.line))
        if(sid&&chip&&(!chipFree(sid,key)||was&&!chipFree(sid,'clapperboard-note:'+was.id)))throw chipStuck()
        const image=picture(e,to)
        const {note}=await post('note',{film:id,version:label,shot:e.shot,frame:e.frame,kind:'text',expected:e.expected,text:{id:e.line,to,was:e.from},...(image?{image}:{})})
        if(sid&&chip)try{putChip(sid,key,retextRef(id,note,shot,v),noteName(note,[shot],v.fps,t));tellAdded(note)}catch(err){fail(err)}
        return note
      }
      // The line changed under him (text_changed): the shot's lines are read again and the box shows them as they are now;
      // no chip, no 没成功, he presses the line again.
      const moved=err=>{if(err?.code!=='text_changed')return false;reload?.();return true}
      // 撤回: a new change goes; a change written over his earlier one (not sent yet) puts that one back. The host failing
      // puts the chip back as it was.
      async function takeBack({e,note,made,k}){
        show(k,e.now)
        try{
          await withdraw(sid,'clapperboard-note:'+note.id,had=>made?post('note.update',{film:id,note:note.id,rev:note.rev,delete:true}):send({...e,expected:{id:note.id,rev:note.rev}},e.now,!!had))
          await refresh()
        }catch(err){if(err.code!=='already_sent'&&!moved(err))fail(err);await refresh().catch(()=>{})}
        finally{forget(k)}
      }
      async function keep(e,to,back){
        const line=retextKey(e.shot,e.line)
        let saved=false
        setEditing(null);retextOwe(cutKey,line)
        if(back)refocus.current=e.line
        const k=label+'/'+retextKey(e.shot,e.line),old=mineNow.current.get(retextKey(e.shot,e.line)),draft=old?.state==='draft'?old:null
        // Written back to the film's own words: his change not sent yet goes (and can come back); a sent one stays.
        if(to===e.from){
          if(!draft||draft.thread?.at(-1)?.by==='owner')return
          show(k,null)
          try{
            await withdraw(sid,'clapperboard-note:'+draft.id,()=>post('note.update',{film:id,note:draft.id,rev:e.expected?.rev,delete:true}))
            setOffer({id:'retext'+draft.id+performance.now(),kind:'retext',act:()=>keep({...e,now:null,expected:null},e.now,false)})
            await refresh()
          }catch(err){if(err.code!=='already_sent')fail(err)}
          finally{forget(k)}
          return
        }
        show(k,to)
        try{
          const note=await send(e,to)
          saved=true
          // Host answers which note it is: the draft written over in place (撤回 writes the words back), or a new one (撤回
          // deletes it) — also over a change that went out or was answered, which Host keeps as it was.
          setOffer({id:'retext'+note.id+performance.now(),kind:'retext',source:note.id!==draft?.id?'clapperboard-note:'+note.id:'',act:()=>takeBack({e,note,made:note.id!==draft?.id,k})})
          await refresh()
        }catch(err){
          // He may be on another cut or film by now: the words wait under the one they were written on.
          if(!moved(err)){if(!saved)retextOwe(cutKey,line,{to,frame:e.frame,at:hot.current=performance.now()});fail(err)}
        }
        finally{forget(k)}
      }
      return div('cb-retext',seen.map(x=>{
        const now=nowOf(shot.id,x.id),writing=edit?.line===x.id,style=retextStyle(x.box),c=coverOf(x.id)
        const size=v.size||[video.current?.videoWidth||1,video.current?.videoHeight||1]
        const to=(writing&&edit.typed)||now||x.text
        const p=(writing||now!=null)&&retextLayout(size,{...x,to},retextLayout.ctx??=document.createElement('canvas').getContext('2d'))
        const preview=p&&retextPreviewStyle(p,size[1])
        return h(Fragment,{key:x.id},
          p&&!p.tag&&h('i',{className:'cb-retext-cover',style:c?{...style,'--c':'linear-gradient(90deg,'+c[0]+','+c[1]+')'}:style}),
          !writing&&!off&&h('button',{type:'button',className:'cb-retext-hit',style,'aria-label':now??x.text,ref:b=>{hits.current[x.id]=b},
            onKeyDown:ev=>{if(ev.key==='Enter'||ev.key===' ')ev.stopPropagation()},
            onClick:()=>setEditing(open(x))}),
          // Hovered, a changed line is framed round its new words; an untouched one round its box.
          now!=null&&!writing?h('span',{key:'n'+now,className:'cb-retext-new','data-tag':p.tag,style:preview},p.words):
            !writing&&!off&&h('i',{className:'cb-retext-box',style}),
          writing&&h(RetextField,{key:'w'+(edit.at||''),was:now??x.text,focus:!edit.at||edit.at===hot.current,style:p.tag?{...preview,background:'rgba(11,11,13,.85)'}:preview,start:to,keep:(text,back)=>keep(edit,text,back),
            cancel:back=>{setEditing(null);retextOwe(cutKey,retextKey(shot.id,x.id));if(back)refocus.current=x.id}}))
      }))
    }
    // A cell whose shot has a line he changed on this cut: a small red T at its bottom left, before the pick's stamps.
    function retextMark(film,label,shotId){
      return retextSeen.film===film&&retextSeen.label===label&&retextSeen.shots.has(shotId)&&
        h('span',{className:'cb-retext-mark',role:'img',title:t('你改过这个镜头里的字'),'aria-label':t('你改过这个镜头里的字')},icon('retext'))
    }
    STYLES.push(`
 .cb-retext{position:absolute;inset:0;container-type:size;pointer-events:none}
 .cb-retext>*{position:absolute;margin:0}
 .cb-retext-cover,.cb-retext-box{left:calc(var(--x)*100%);top:calc(var(--y)*100%);width:calc(var(--w)*100%);height:calc(var(--h)*100%)}
 .cb-retext-cover{border-radius:4px;corner-shape:round;background:var(--c,color-mix(in srgb,var(--stage) 62%,transparent));
  filter:blur(1.5px);animation:cb-retext-in 140ms var(--curve)}
 .cb-retext-box{border-radius:4px;corner-shape:round;box-shadow:0 0 0 2px var(--blue);background:color-mix(in srgb,var(--black) 18%,transparent);
  opacity:0;transition:opacity 140ms var(--curve)}
 .cb-view .cb-retext-hit{pointer-events:auto;min-height:0;padding:0;border:0;border-radius:4px;background:none!important;transform:none!important;
  cursor:text;width:max(44px,calc(var(--w)*100cqw));height:max(44px,calc(var(--h)*100cqh));
  left:clamp(0px,calc((var(--x) + var(--w)/2)*100cqw - max(22px,var(--w)*50cqw)),calc(100cqw - max(44px,var(--w)*100cqw)));
  top:clamp(0px,calc((var(--y) + var(--h)/2)*100cqh - max(22px,var(--h)*50cqh)),calc(100cqh - max(44px,var(--h)*100cqh)))}
 .cb-view .cb-retext-hit:focus-visible{outline:none}
 .cb-retext-hit:is(:hover,:focus-visible)+.cb-retext-box{opacity:1}
 .cb-retext-hit:is(:hover,:focus-visible)+.cb-retext-new{box-shadow:inset -3px 0 #FF4F3A,0 0 0 2px var(--blue)}
 .cb-retext-new,.cb-retext-field{left:calc(var(--x)*100%);top:calc(var(--y)*100%);width:calc(var(--w)*100%);height:calc(var(--h)*100%);
  box-sizing:border-box;padding:0;font-weight:400;line-height:calc(var(--h)*100cqh);overflow:hidden;
  color:var(--white);white-space:pre;text-shadow:0 0 .08em var(--black);
  border-radius:4px;corner-shape:round}
 .cb-retext [data-tag]{background:rgba(11,11,13,.85)}
 .cb-retext-new{box-shadow:inset -3px 0 #FF4F3A;transition:box-shadow 140ms var(--curve);animation:cb-retext-in 200ms var(--curve)}
 .cb-retext-field{pointer-events:auto;outline:2px solid var(--blue);caret-color:#FF4F3A;cursor:text;user-select:text;-webkit-user-select:text;
  animation:cb-retext-in 140ms var(--curve)}
 @keyframes cb-retext-in{from{opacity:0;transform:scale(1.04)}}
 .cb-retext-mark{position:absolute;z-index:3;left:6px;bottom:6px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;
  corner-shape:round;background:#FF4F3A;color:var(--white);pointer-events:none;animation:cb-pop 200ms var(--curve)}
 .cb-retext-mark svg{width:14px;height:14px}
 .cb-cell:has(>.cb-retext-mark) .cb-pick-stamps{left:31px}
`)
