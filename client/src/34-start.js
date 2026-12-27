    // ------------------------------------------------------------------ the start box
    // One place to start a film that has no cut: a sentence, a picture, clips or a link, all into the same box. What he
    // put in decides what the one button does, and the button says so before he presses it. The three ways in are still
    // there under the box in words, for someone who has nothing to drop yet.
    const startWords={
      '想拍什么？':'What do you want to make?','没放进右边的框，话还在这里，请再按一次。':'It did not reach the box on the right. Your words are still here; press again.','说一句话，或者丢进图片、视频、链接':'Say it in a sentence, or drop in a picture, clips or a link',
      '想拍什么？说一句话，或者丢进图片、视频、链接':'What do you want to make? Say it in a sentence, or drop in a picture, clips or a link',
      '加图片或视频':'Add a picture or clips','发给导演':'Send to the director','片子做好会出现在这里':'The film will be here when it is ready','已放进右边的框，按蓝色箭头才会发出去':'It is in the box on the right. The blue arrow sends it','开始':'Start',
      '看它怎么拍的':'See how it was shot','挑着拼成一条':'Pick the best parts','用这张图做短片':'Make a film from this photo',
      '学一条视频的拍法':'Learn from a video','从几版里挑着拼':'Pick from several takes',
      '这里收 JPG、PNG、MP4 和 MOV。':'JPG, PNG, MP4 and MOV work here.','导演那边还有没发的话，先发掉再来。':'The director’s box still has unsent words. Send those first.',
      '这张图超过 24 MB，换一张小的。':'That picture is over 24 MB. Pick a smaller one.','这段视频超过 32 MB，先截短再放进来。':'That clip is over 32 MB. Trim it first.',
      '一次最多三段视频，留了最后三段。':'Three clips at most. The last three are here.','一次用一张图，留了最后一张。':'One picture at a time. The last one is here.',
      '图片和视频要分开做，这次留了视频。':'Pictures and clips are separate. The clips are here.','图片和视频要分开做，这次留了图片。':'Pictures and clips are separate. The picture is here.',
      '拿掉':'Take it out','导演还没连上，请稍后再试。':'The director is not connected yet. Try again in a moment.','这句会放进导演的输入框：':'For the director: ','接着挑':'Keep picking','接着做':'Keep going',
      '上次写的字都在，图片和文件要重新选。':'Your words are still here. Pick the pictures and files again.'
    }
    Object.assign(en,startWords)
    Object.assign(zh,Object.fromEntries(Object.keys(startWords).map(k=>[k,k])))
    // <pure:start>
    // Only these can be read shot by shot (host/tikhub.js). Any other address is part of what he is telling the director.
    const START_LINK=/https?:\/\/(?:[\w-]+\.)*(?:douyin\.com|iesdouyin\.com|xiaohongshu\.com|xhslink\.(?:com|cn))\/[^\s<>"'，。；、（）【】]+/i
    const START_MAX={photo:24*1024*1024,clip:32*1024*1024}
    function startType(f){
      const type=f.type||'',name=(f.name||'').toLowerCase()
      if(['video/mp4','video/quicktime'].includes(type)||!type&&/\.(mp4|mov)$/.test(name))return 'clip'
      if(['image/jpeg','image/png'].includes(type)||!type&&/\.(jpe?g|png)$/.test(name))return 'photo'
      return null
    }
    // What the button will do: two or three clips are takes of one thing, one clip or a link is something to learn from,
    // a picture is the start of a short, and words alone go to the director.
    function startKind(text,files){
      const kinds=files.map(startType)
      if(kinds.filter(k=>k==='clip').length>1)return 'try'
      if(kinds.includes('clip'))return 'study'
      if(kinds.includes('photo'))return 'studio'
      if(START_LINK.test(text))return 'study'
      return text.trim()?'talk':null
    }
    // His own words out of a text with a link in it: the link goes, and so does what the app wrote around it when he pasted
    // its share text (复制打开抖音…). Whatever is left stands in the study's box, where he can still change it.
    const START_SHARE=/(?:\d+(?:\.\d+)?\s+(?:\S+\s+)?)?(?:复制打开|长按复制|复制此|复制本条|复制后打开|\S*发布了一篇小红书笔记|【[^】]*小红书[^】]*】).*$/
    function startWordsOf(text){
      const link=START_LINK.exec(text)?.[0]
      if(!link)return text.trim()
      return text.split('\n').map(line=>line.replace(START_SHARE,'').replace(link,' ').replace(/[^\S\n]+/g,' ').trim()).filter(Boolean).join('\n')
    }
    // New files join the ones of their own kind (three clips at most, one picture); the other kind makes room.
    function startAdd(had,more){
      const kind=more.map(startType).find(Boolean)
      if(!kind)return had
      const same=more.filter(f=>startType(f)===kind)
      return kind==='photo'?same.slice(-1):[...had.filter(f=>startType(f)==='clip'),...same].slice(-3)
    }
    // What he just put in → what is in the box now, and the one thing to tell him about what did not go in.
    function startTake(had,more){
      const known=more.filter(startType),fits=known.filter(f=>!(f.size>START_MAX[startType(f)])),files=startAdd(had,fits)
      const big=known.find(f=>!fits.includes(f)),kind=startType(files[0]||{}),all=[...had,...fits]
      const note=!known.length?'这里收 JPG、PNG、MP4 和 MOV。':
        big?(startType(big)==='photo'?'这张图超过 24 MB，换一张小的。':'这段视频超过 32 MB，先截短再放进来。'):
        known.length<more.length?'这里收 JPG、PNG、MP4 和 MOV。':
        all.some(f=>startType(f)!==kind)?(kind==='clip'?'图片和视频要分开做，这次留了视频。':'图片和视频要分开做，这次留了图片。'):
        kind==='clip'&&all.length>3?'一次最多三段视频，留了最后三段。':kind==='photo'&&fits.length>1?'一次用一张图，留了最后一张。':''
      return {files,note}
    }
    // A file dragged over this part of the board belongs to it, from the moment it enters until it is let go or leaves.
    // All four events stop here: DSH counts enter against leave and drop on the document to show its own full-window
    // 「拖动到此处」, so keeping only the drop from it leaves that cover over everything. A file let go where nothing
    // takes it goes nowhere, not to the browser, which would open it over the page.
    function fileDrop(take,over){
      const mine=run=>e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){e.stopPropagation();run(e)}}
      return {
        onDragEnter:mine(e=>{e.preventDefault();over?.(true)}),
        onDragOver:mine(e=>{e.preventDefault();over?.(true)}),
        onDragLeave:mine(e=>{if(!e.currentTarget.contains(e.relatedTarget))over?.(false)}),
        onDrop:mine(e=>{e.preventDefault();over?.(false);if(e.dataTransfer.files?.length)take?.([...e.dataTransfer.files])})
      }
    }
    // </pure:start>
    // Where the director's box is. Under 768 (32-split.js) the board and the director take turns behind two tabs, 板子 and 对话:
    // there is no right side there, so these are said by the tab's name.
    const besideTabs={'已放进右边的框，按蓝色箭头才会发出去':'已放进导演的框，按蓝色箭头才会发出去',
      '没放进右边的框，话还在这里，请再按一次。':'没放进导演的框，话还在这里，请再按一次。','你的话还在右边，登录后再发':'你的话还在「对话」里，登录后再发',
      '你的话还在右边。到 DSH「设置」的「模型」里填好密钥，再发一次':'你的话还在「对话」里。到 DSH「设置」的「模型」里填好密钥，再发一次',
      '登录好了，到右边把那句话再发一次':'登录好了，到「对话」里把那句话再发一次','导演这一轮没做完，原因在右边':'导演这一轮没做完，原因在「对话」里','你的话没丢，也在右边':'你的话没丢，也在「对话」里'}
    const besideWords={'已放进导演的框，按蓝色箭头才会发出去':"It is in the director's box. The blue arrow sends it",
      '没放进导演的框，话还在这里，请再按一次。':"It did not reach the director's box. Your words are still here; press again.",'你的话还在「对话」里，登录后再发':'Your words are in Chat. Sign in, then send again',
      '你的话还在「对话」里。到 DSH「设置」的「模型」里填好密钥，再发一次':'Your words are in Chat. Add a key under Models in DSH Settings, then send again',
      '登录好了，到「对话」里把那句话再发一次':'Signed in. Send your words again in Chat','导演这一轮没做完，原因在「对话」里':'The director did not finish. The reason is in Chat','你的话没丢，也在「对话」里':'Your words are there too'}
    Object.assign(en,besideWords)
    Object.assign(zh,Object.fromEntries(Object.keys(besideWords).map(k=>[k,k])))
    const here=s=>lay.tabs&&besideTabs[s]||s
    const START_DO={talk:'发给导演',study:'看它怎么拍的',try:'挑着拼成一条',studio:'用这张图做短片'}
    const START_WAYS={study:'学一条视频的拍法',try:'从几版里挑着拼',studio:'一张图做短片'}
    // ---- What he wrote on the board and nothing has used yet: this one place. Two kinds, both in this browser (localStorage,
    // text only; files stay in this page's memory), so looking at another film, DSH's own sidebar or a reload loses nothing.
    //   cb-start:<film>        the sentence in the start box. It goes when it went into the director's box, became a film's name
    //                          or a chip, or he deleted it himself; never because the start box went away.
    //   cb-form:<film>:<desk>  a half-filled form, by what it is about (a cut, a reference): a draft made on one version is
    //                          never put into another's. It goes when the film is made or he gives it up.
    const startKept=new Map(),startWatch=new Set(),startHanding=new Set(),startKey=film=>'cb-start:'+film
    // The films whose words the button has put into the director's box without DSH sending them: they wait there for the blue
    // arrow. While
    // that box cannot be read (it is being drawn again) nothing is claimed and nothing is forgotten.
    const startPut=new Set()
    function startWaits(film){
      if(!startPut.has(film)||!chipInputOf(sidOfFilm(film)))return false
      if(!pendingWords(film))startPut.delete(film)
      return startPut.has(film)
    }
    function startSaid(film){
      const mine=startKept.get(film)?.text
      if(mine)return mine
      try{return localStorage.getItem(startKey(film))||''}catch{return ''}
    }
    function startKeep(film,text,files){
      const had=startKept.get(film)
      if(text||files.length)startKept.set(film,{text,files,go:had?.go&&!files.length})
      else startKept.delete(film)
      // An empty box that was empty all along says nothing about what another window stored.
      if(text!==(had?.text||''))startStore(film,text)
    }
    function startStore(film,text){
      try{text.trim()?localStorage.setItem(startKey(film),text):localStorage.removeItem(startKey(film))}
      catch(e){console.warn('[clapperboard] start words not stored',e)}   // they stay in this page (startKept)
    }
    // These words have been used: gone from here and from the store, unless another window has put other words there since.
    function startDone(film,words=startSaid(film)){
      startKept.delete(film)
      try{if(localStorage.getItem(startKey(film))===words)localStorage.removeItem(startKey(film))}catch{}
      startWatch.forEach(f=>f(film))
    }
    // Another window used (or emptied) them. The same words leave this one too; other words here are stored again.
    function startStored(e){
      if(e?.newValue!=null||!String(e?.key||'').startsWith('cb-start:'))return
      const film=e.key.slice(9),mine=startKept.get(film)?.text
      if(!mine)return
      if(mine===e.oldValue)startDone(film,mine)
      else startStore(film,mine)
    }
    // Into the director's box, after what he has there. They are let go only once it took them. A window that did not write
    // them asks first: where he is writing, they go in there.
    async function startHand(film,sid,may){
      const words=startSaid(film).trim()
      if(!words||!sid||!may()||startHanding.has(film)||!keepers.get(sid)?.ready)return
      startHanding.add(film)
      try{
        if(!startKept.get(film)?.text&&peers){
          heldElsewhere.delete(startKey(film));peers.postMessage({words:film,tab:tabId})
          await new Promise(r=>setTimeout(r,200))
          if(heldElsewhere.has(startKey(film))||startSaid(film).trim()!==words||!may()||!keepers.get(sid)?.ready)return
        }
        const alone=composerEmpty(sid)
        if(composerFill(sid,{text:words,references:[]},true)!=='applied')return
        // His column comes out only if he pressed for it. A cut that arrives by itself keeps the picture as it is; the
        // unsent count on the button and under the picture say the words are there.
        const pressed=startKept.get(film)?.go
        // His press was on 发给导演. With something else of his in that box it is not ours to send.
        if(pressed&&!(alone&&composerSend(sid)))startPut.add(film)
        startDone(film);if(pressed)revealChat(sid)
      }finally{startHanding.delete(film)}
    }
    // `when`: the start box is not (or no longer) on this film's stage, so the words have nowhere else to be.
    function useStartHand(film,sid,when){
      const now=useRef();now.current=when
      useEffect(()=>{
        if(!sid)return
        let live=true
        const may=()=>live&&!!(now.current||startKept.get(film)?.go),go=()=>{startHand(film,sid,may)}
        const off=onPending(go),timer=setInterval(go,5000)
        go()
        return ()=>{live=false;off();clearInterval(timer)}
      },[film,sid,when])
    }
    // Where the start box is out of sight and its words are still waiting.
    function StartSaid({film}){
      const words=startSaid(film).trim()
      return words?h('p',{className:'cb-start-said'},span('',t('这句会放进导演的输入框：')),cut(words)):null
    }
    const formKey=(film,desk)=>'cb-form:'+film+':'+desk
    function formKept(film,desk){
      try{const x=JSON.parse(localStorage.getItem(formKey(film,desk))||'null');return x&&typeof x==='object'?x:null}catch{return null}
    }
    function formKeep(film,desk,value){
      try{value?localStorage.setItem(formKey(film,desk),JSON.stringify(value)):localStorage.removeItem(formKey(film,desk))}
      catch(e){console.warn('[clapperboard] form not stored',e)}
    }
    function StartFile({file,drop,off}){
      const [src,set]=useState('')
      useEffect(()=>{const s=URL.createObjectURL(file);set(s);return ()=>URL.revokeObjectURL(s)},[file])
      return div('cb-start-file',src&&(startType(file)==='clip'?h('video',{src,muted:true,playsInline:true,preload:'metadata'}):h('img',{src,alt:file.name})),
        tool('close','拿掉',drop,{disabled:off}))
    }
    // desk: one of the pages it opens is over it right now.
    function FilmStart({film,open,talk,desk}){
      const [text,write]=useState(()=>startSaid(film.id)),[files,hold]=useState(()=>startKept.get(film.id)?.files||[])
      const [over,lift]=useState(false),[busy,wait]=useState(false),[note,say]=useState(''),[error,fail]=useState()
      const picker=useRef(),words=useRef(),flight=useRef(false),kind=startKind(text,files)
      // The one box is in the director's column now (startsHere, 32-split.js): what was begun here goes there. A file stays,
      // with the box, for the page it opens.
      const hereNow=React.useContext(StartsHere),boxed=hereNow||files.length>0
      useStartHand(film.id,sidOf(film),!boxed&&!desk)
      useEffect(()=>startKeep(film.id,text,files),[text,files])
      useEffect(()=>{
        const gone=id=>{if(id===film.id){write('');hold([])}}
        startWatch.add(gone)
        return ()=>{startWatch.delete(gone)}
      },[film.id])
      const [,again]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(again),[])
      const put=startWaits(film.id),half=!!formKept(film.id,'studio:new')
      // Clips he was picking from and has not used yet are on this computer, whatever happened to this page: the way to
      // them says so, with their pictures. Asked again each time he comes back from a desk; no answer, no claim.
      const [begun,found]=useState([])
      useEffect(()=>{
        if(desk)return
        let live=true
        ;(async()=>{
          while(tryJobs.has(film.id))await tryJobs.get(film.id)
          const {edit}=await request('try',{film:film.id})
          if(live)found((edit?.assets||[]).filter(Boolean))
        })().catch(()=>{})
        return ()=>{live=false}
      },[film.id,desk])
      // The caret is where the one box is.
      useEffect(()=>{if(hereNow)words.current?.focus({preventScroll:true})},[])
      function add(list){
        const more=[...list]
        if(!more.length||busy)return
        const next=startTake(files,more)
        fail();say(next.note);hold(next.files)
      }
      // Words go to the director by way of the director's own box, and this press sends them. If DSH does not, they wait there.
      async function tell(words){
        const sid=sidOf(film)
        if(sid){
          const input=chipInputOf(sid),now=input?.state.getSnapshot()
          if(!input||now.draft||now.occurrences.length){say(input?'导演那边还有没发的话，先发掉再来。':'导演还没连上，请稍后再试。');talk?.();return}
          // Unless the director's box took the words, they stay here (composerFill, 31-composer-port.js).
          const kept=startKept.get(film.id);if(kept)kept.go=false   // this press puts them in, nothing else does
          const took=composerFill(sid,{text:words,references:[]})
          if(took!=='applied'){say(took==='preserved'?'导演那边还有没发的话，先发掉再来。':'没放进右边的框，话还在这里，请再按一次。');talk?.();return}
          if(!composerSend(sid))startPut.add(film.id)
        }else{
          // Its box is not there yet: the words stay here, in sight, until it is and has taken them (useStartHand).
          await post('film.director',{film:film.id,expectedSession:null})
          startKept.set(film.id,{...startKept.get(film.id),text:words,go:true})
          await refreshList();emitThings({type:'peer',film:film.id})
          return talk?.()
        }
        startDone(film.id);talk?.()
      }
      async function go(){
        if(!kind||flight.current)return
        say('');fail()
        if(kind==='try')return open('try',{clips:files})
        if(kind==='studio')return open('studio',{photo:files[0],text:text.trim()})
        if(kind==='study')return open('study',files.length?{file:files[0],text:text.trim()}:{link:START_LINK.exec(text)[0],text:startWordsOf(text)})
        flight.current=true;wait(true)
        try{await tell(text.trim())}catch(e){fail(e);if(e?.code==='stale'){refreshList();emitThings({type:'peer',film:film.id})}}
        finally{flight.current=false;wait(false)}
      }
      // The whole stage takes a drop: letting go a little beside the box must not lose the file.
      return h('div',{className:'cb-launch',...fileDrop(add,lift)},
        div('cb-start-list',
        // The name is wherever the one box is, and in one place only: with his column out it is over the director's box.
        hereNow?h(Wordmark,{act:()=>words.current?.focus({preventScroll:true})}):h('h2',null,t(boxed?'想拍什么？':'片子做好会出现在这里')),
        !boxed&&h(VoidSay,{film}),boxed&&div('cb-start-box'+(over?' over':''),
          files.length>0&&div('cb-start-files',files.map((f,i)=>h(StartFile,{key:f.name+f.size+f.lastModified+i,file:f,off:busy,drop:()=>{say('');hold(files.filter(x=>x!==f))}}))),
          h('textarea',{ref:words,value:text,rows:3,disabled:busy,maxLength:4000,'aria-label':t('想拍什么？'),placeholder:t(hereNow?'想拍什么？说一句话，或者丢进图片、视频、链接':'说一句话，或者丢进图片、视频、链接'),
            onChange:e=>{write(e.target.value);say('')},
            onPaste:e=>{const got=[...(e.clipboardData?.files||[])];if(got.length){e.preventDefault();add(got)}},
            onKeyDown:e=>{
              e.stopPropagation()
              if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent?.isComposing&&e.keyCode!==229){e.preventDefault();if(!e.repeat)go()}
            }}),
          div('cb-line cb-start-foot',tool('add','加图片或视频',()=>picker.current.click(),{disabled:busy}),hereNow&&h(BudgetEntry,{film,start:true}),
            // In the empty line beside the button he has just pressed: nothing moves when it comes or goes.
            put?h('p',{role:'status',className:'cb-start-put'},span('',t(here('已放进右边的框，按蓝色箭头才会发出去'))),btn(t('去发送'),()=>turnToComposer(sidOf(film),true),'cb-void-fix')):span('cb-grow'),
            btn(t(busy?'连接中…':kind==='studio'&&half?'接着做':here(START_DO[kind]||'开始')),go,'cb-primary',{disabled:!kind||busy})),
          h('input',{ref:picker,type:'file',hidden:true,multiple:true,accept:'image/jpeg,image/png,video/mp4,video/quicktime,.mp4,.mov',
            onChange:e=>{add(e.target.files);e.target.value=''}})),
        note&&h('p',{role:'alert',className:'cb-local-warning'},t(here(note))),failure(error),
        // With a file or a link in the box there is one thing to press; the other ways keep their place and step out of sight.
        // Words alone leave them: they stay in the box over a reload, and this is the way back to clips he was picking from.
        div('cb-start-ways'+(kind&&kind!=='talk'?' off':''),['study','try','studio'].map(k=>{
          const on=k==='try'?begun.length>0:k==='studio'&&half
          return btn(on&&k==='studio'?group(span('cb-start-pic',icon('picture')),t('接着做')):on?group(...begun.map((a,i)=>h('video',{key:i,src:url('try.video',{film:film.id,asset:a.id}),muted:true,playsInline:true,preload:'metadata','aria-hidden':true})),t('接着挑')):t(START_WAYS[k]),
            ()=>open(k,{text:text.trim()}),'cb-start-way'+(on?' on':''),{key:k,disabled:busy})
        })),
        // Only the director needs models of its own: a picture, clips or a link are worked on right here without them.
        boxed&&h(VoidSay,{film,put,need:kind?kind==='talk':!!sidOf(film)})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-launch{flex:1;container-type:size;min-height:0;display:flex;overflow:hidden auto;padding:16px 16px 24px}
 /* The director's column as an open drawer: this page keeps to the width that is left in sight, and moves there with it. */
 .cb-split-drawer .cb-launch{transition:padding-right 240ms var(--curve)}
 .cb-split-open .cb-launch{padding-right:calc(var(--cb-chat-w) + 4px)}
 /* All of it grows with the stage, from the size it has on a laptop (560 wide) to half as large again: --w is the box,
    --g how far it has grown, 0 to 1px. --h is about how tall it all is, and what is left of the height goes 42 above, 58
    below. It hangs from the top, not centred, so a picture put in the box pushes nothing above it. */
 .cb-start-list{--w:clamp(560px,min(42cqw,62cqh),840px);--g:calc((var(--w) - 560px)/280);--h:calc(200px + 60*var(--g));
  width:min(100%,var(--w));margin:max(0px,calc((100cqh - var(--h))*.42)) auto auto;display:grid;gap:calc(12px + 6*var(--g));min-width:0}
 .cb-start-list:has(>.cb-start-box){--h:calc(248px + 70*var(--g))}
 .cb-start-list:has(>.cb-mark-stage){--h:calc(300px + 110*var(--g))}
 /* The acts are drawn for one size of the name, so it is zoomed whole. */
 .cb-start-list>.cb-mark-stage{--cb-mark-ink:var(--ink);--cb-mark-sub:var(--sub);--cb-mark-lamp:#F6BD4C;margin-bottom:8px;zoom:calc(1 + .5*tan(atan2(var(--g),1px)))}
 /* The stage centres what is in its buttons, which folds a picture without a width of its own to nothing. */
 .cb-view .cb-start-list .cb-mark-btn,.cb-view .cb-start-list .cb-mark-btn:hover{height:48px;padding:0;border-radius:4px;background:none;justify-items:stretch;justify-content:stretch}
 @container (height < 380px){.cb-start-list>.cb-mark-stage{display:none}}
 .cb-start-list h2{margin:0 0 4px;font-size:calc(22px + 6*var(--g));line-height:calc(28px + 8*var(--g));font-weight:600;text-align:center}
 .cb-start-box{display:flex;flex-direction:column;min-width:0;padding:calc(12px + 4*var(--g));border-radius:calc(16px + 4*var(--g));background:var(--raise);box-shadow:inset 0 0 0 1px var(--hair);
  transition:box-shadow 140ms var(--curve)}
 .cb-start-box:focus-within{box-shadow:inset 0 0 0 1px var(--sub)}
 .cb-start-box.over{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-view .cb-start-box textarea{display:block;width:100%;min-height:calc(80px + 40*var(--g));padding:4px;border:0;outline:0;resize:none;background:none;box-shadow:none;
  color:var(--ink);font:400 calc(16px + 3*var(--g))/calc(26px + 4*var(--g)) system-ui;field-sizing:content;max-height:calc(240px + 80*var(--g))}
 .cb-start-box textarea::placeholder{color:var(--dim)}
 .cb-start-foot{gap:8px}
 .cb-view .cb-start-foot .cb-tool{border-radius:50%;corner-shape:round;color:var(--sub);margin-left:-4px}
 .cb-start-files{display:flex;gap:8px;padding:0 0 8px}
 .cb-start-file{position:relative;flex:none;height:88px;border-radius:8px;overflow:hidden;background:var(--well)}
 .cb-start-file :is(img,video){display:block;height:100%;width:auto;min-width:64px;max-width:160px;object-fit:cover}
 .cb-view .cb-start-file .cb-tool{position:absolute;right:0;top:0;width:44px;height:44px;padding:0;background:none}
 .cb-view .cb-start-file .cb-tool svg{width:24px;height:24px;padding:5px;border-radius:50%;background:rgba(10,10,12,.72);color:var(--white)}
 .cb-start-ways{display:flex;justify-content:center;flex-wrap:wrap;gap:4px}
 .cb-start-ways.off{visibility:hidden}
 .cb-view .cb-start-ways .cb-start-way{height:44px;padding:0 calc(12px + 4*var(--g));border-radius:999px;font-size:calc(14px + 2*var(--g));font-weight:500;color:var(--sub)}
 .cb-view .cb-start-ways .cb-start-way.on{display:inline-flex;align-items:center;gap:4px;background-color:var(--raise);color:var(--ink)}
 .cb-start-way.on video{width:28px;height:21px;border-radius:4px;object-fit:cover;background:var(--well);pointer-events:none}
 .cb-start-way.on video:last-of-type,.cb-start-pic{margin-right:4px}
 .cb-start-pic{display:grid;place-items:center;width:28px;height:21px;border-radius:4px;background:var(--well);color:var(--sub);pointer-events:none}
 .cb-start-pic svg{width:14px;height:14px}
 .cb-start-put{flex:1;min-width:0;margin:0;display:flex;align-items:center;gap:0 4px;font-size:14px;line-height:20px;color:var(--ink)}
 .cb-view .cb-start-ways .cb-start-way:not(:disabled):hover{background-color:var(--raise);color:var(--ink)}
 .cb-start-list>.cb-local-warning{margin:0;text-align:center}
 .cb-start-said{display:flex;gap:4px;min-width:0;margin:0;padding:8px 12px;font-size:14px;line-height:20px;color:var(--sub)}
 .cb-start-said>span:first-child{flex:none}
 .cb-start-said>.cut{color:var(--ink)}
 .cb-void .cb-launch .cb-void-say{position:static;translate:none;width:100%;margin-top:4px}
}
`)
