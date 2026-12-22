    const tryWords={
      '挑着拼成一条':'Pick the best parts','用作这部片':'Use as this film','用作新一版':'Use as a new version','下载合片':'Download the cut',
      '正在放进视频…':'Adding clips…','正在拼成一条…':'Putting it together…','正在放进片子…':'Adding to the film…','正在载入三版…':'Loading three takes…','正在保存…':'Saving…','正在读取…':'Loading…',
      '按参考分段':'Cut like the reference','用过的拍法':'Saved looks','撤销':'Undo','已保存拍法':'Look saved',
      '暂时读不到拍法库，仍可选片和下载。':'Saved looks are unavailable. You can still pick and download.',
      '长短不一样，都按 A 的长度放快或放慢。':'The clips differ in length. Each is sped up or slowed to match A.',
      '声音用 A 的，A 没有声音。':'Sound comes from A, and A has none.',
      '导演刚交了新的一版。你挑的都在，再按一次就排在它后面。':'The director just delivered a new version. Your picks are kept. Press again to add yours after it.',
      '别的窗口刚改过这里，已经换成最新的。':'This was just changed in another window. You now have the latest.',
      '一次最多三段，多的没有放。':'Three clips at most. The rest were left out.','已经有三段了。点左边的字母，换掉其中一段。':'There are three clips already. Press a letter on the left to replace one.',
      '{f} 放不进来：':'Could not add {f}: ','超过 32 MB，先截短一点。':'it is over 32 MB. Trim it first.','长度要在 1 到 60 秒之间。':'it must be 1 to 60 seconds long.',
      '格式不合适，用剪辑软件重新导出成 H.264 的 MP4 就行。':'its format does not work here. Export it again as an H.264 MP4.','这个文件读不出来，请换一个 MP4 或 MOV。':'the file cannot be read. Use another MP4 or MOV.',
      '{f} 没放进去，请再放一次。':'{f} was not added. Please add it again.','比平时慢，可以先去做别的，这里会接着做。':'This is slower than usual. You can do something else; it will carry on.',
      '这台电脑上还没有处理视频的工具。':'Video tools are not available here.','没有成功，你挑的都在，再试一次。':'That did not work. Your picks are kept. Please try again.',
      '打不开，请关掉再试。':'Could not open this. Close it and try again.'
    }
    Object.assign(en,tryWords)
    Object.assign(zh,Object.fromEntries(Object.keys(tryWords).map(k=>[k,k])))
    // What this page is still doing for a film (adding clips, combining, saving a pick). It goes on if he leaves the
    // screen; coming back waits for it, so he never edits over it. And the files that are already in, by film.
    // tryTold: what went wrong after he left, to say when he is back.
    const tryJobs=new Map(),tryHeld=new WeakMap(),tryTold=new Map()
    function tryJob(id,work){
      const job=Promise.allSettled([tryJobs.get(id),work]).then(()=>{if(tryJobs.get(id)===job)tryJobs.delete(id)})
      tryJobs.set(id,job)
      return work
    }
    const TRY_BYTES=32*1024*1024
    const tryFileError={try_too_large:'超过 32 MB，先截短一点。',try_duration:'长度要在 1 到 60 秒之间。',try_codec:'格式不合适，用剪辑软件重新导出成 H.264 的 MP4 就行。',try_invalid:'这个文件读不出来，请换一个 MP4 或 MOV。'}
    // head: the film's newest version when he opened this (null: none yet). ready: the combined cut went in as the next one.
    // seed: clips he already chose in the start box; they fill A, B, C in order.
    function TryDesk({id,close,source,head=null,ready:published,seed}){
      const [base,follow]=useState(head?.label??head),seeded=useRef(false),here=useRef(true),root=useRef(),files=useRef(),swapping=useRef(null)
      const [data,set]=useState(null),[busy,wait]=useState('正在读取…'),[error,warn]=useState(''),[message,tell]=useState('')
      const [steps,remember]=useState([]),[name,rename]=useState(''),[shelf,open]=useState(false),[over,lift]=useState(false),[slow,lag]=useState(false)
      // now: the edit on screen, with the host's last revision. unsaved: it holds picks the host has not taken yet.
      const flight=useRef(false),writing=useRef(null),now=useRef(null),unsaved=useRef(false)
      const edit=data?.edit,assets=edit?.assets||[],have=assets.filter(Boolean),ready=!!assets[0]&&have.length>1
      // A saved look may name a clip that is not here: that part stays on A, as in the combined cut.
      const picks=edit?.picks.map(k=>assets[k]?k:0)
      function put(next){now.current=next;set(old=>({...old,edit:next}))}
      const load=()=>request('try',{film:id}).then(result=>{now.current=result.edit;unsaved.current=false;set(result)})
      useEffect(()=>{
        let live=here.current=true
        ;(async()=>{
          try{
            while(tryJobs.has(id))await tryJobs.get(id)
            const result=await request('try',{film:id})
            if(live){now.current=result.edit;set(result);warn(tryTold.get(id)||'');tryTold.delete(id)}
          }catch{if(live)warn('打不开，请关掉再试。')}
          finally{if(live)wait('')}
        })()
        return ()=>{live=here.current=false}
      },[id])
      useEffect(()=>{
        lag(false)
        const timer=busy&&setTimeout(()=>lag(true),12000)
        return ()=>clearTimeout(timer)
      },[busy])
      const say=text=>here.current?warn(text):tryTold.set(id,text)
      useLayoutEffect(()=>{root.current?.focus({preventScroll:true})},[])
      async function trouble(e){
        const code=e?.code
        // Only what the host found in the file is said about the file. Anything else is not its fault.
        if(e?.file)return say(tryFileError[code]?t('{f} 放不进来：').replace('{f}',e.file)+t(tryFileError[code]):
          code==='try_unavailable'?'这台电脑上还没有处理视频的工具。':t('{f} 没放进去，请再放一次。').replace('{f}',e.file))
        if(code==='stale'){await load().catch(()=>{});remember([]);return say('别的窗口刚改过这里，已经换成最新的。')}
        if(code==='newer'){
          const film=await request('film',{id}).catch(()=>null)
          if(film?.versions?.length){follow(film.versions.at(-1).label);return say('导演刚交了新的一版。你挑的都在，再按一次就排在它后面。')}
        }
        say(code==='try_unavailable'?'这台电脑上还没有处理视频的工具。':'没有成功，你挑的都在，再试一次。')
      }
      function act(label,fn){
        if(flight.current||!now.current)return
        flight.current=true;wait(label);warn('');tell('')
        tryJob(id,(async()=>{
          try{await writing.current;if(unsaved.current)await write();await fn()}catch(e){await trouble(e)}
          finally{flight.current=false;wait('')}
        })())
      }
      const call=(what,body)=>request('try.'+what,{film:id},{...body,expected:now.current.rev})
      // A pick shows at once and is written behind it, one after another; only the newest state is ever sent.
      async function write(){
        for(;;){
          const {cuts,picks}=now.current,next=await call('choose',{cuts,picks}),same=now.current.cuts===cuts&&now.current.picks===picks
          put(same?next:{...now.current,rev:next.rev})
          if(same){unsaved.current=false;return}
        }
      }
      function choose({cuts,picks},back=false){
        if(flight.current)return
        const was=now.current
        warn('');tell('')
        remember(old=>back?old.slice(0,-1):[...old.slice(-49),{cuts:was.cuts,picks:was.picks}])
        put({...was,cuts,picks,output:null});unsaved.current=true
        if(!writing.current)writing.current=tryJob(id,write().catch(trouble).finally(()=>{writing.current=null}))
      }
      // slot: the clip to replace. Without one they fill the empty places; fresh starts over with these clips alone.
      const bring=(list,{slot=null,fresh=false}={})=>act('正在放进视频…',async()=>{
        let next=now.current,wrong,first=fresh
        const room=slot!=null?1:fresh?3:next.assets.filter(a=>!a).length
        if(!room)return warn('已经有三段了。点左边的字母，换掉其中一段。')
        for(const file of list.slice(0,room)){
          try{
            if(file.size>TRY_BYTES)throw {code:'try_too_large'}
            const at=slot??(first?0:next.assets.findIndex(a=>!a))
            const res=await fetch(url('try.asset',{film:id,rev:next.rev,slot:at,...first?{fresh:'1'}:{}}),{method:'POST',headers:{'content-type':'application/octet-stream'},body:file})
            const body=await res.json()
            if(!res.ok||body.error)throw {code:body.error}
            next=body;first=false;tryHeld.set(file,id)
          }catch(e){if(e.code==='stale')throw e;wrong||={code:e.code,file:file.name}}
        }
        put(next);if(fresh)remember([])
        if(wrong)throw wrong
        if(list.length>room)tell('一次最多三段，多的没有放。')
      })
      useEffect(()=>{
        if(!edit||busy||seeded.current||!seed?.length)return
        seeded.current=true
        // The same files as last time are already in, with everything he picked from them.
        const more=seed.filter(file=>tryHeld.get(file)!==id)
        if(more.length)bring(more,{fresh:more.length===seed.length||more.length>assets.filter(a=>!a).length})
      },[!!edit,busy])
      const finished=async()=>{
        if(!now.current.output){wait('正在拼成一条…');put(await call('render'))}
        return now.current
      }
      const publish=()=>act('正在放进片子…',async()=>{
        await finished();wait('正在放进片子…')
        const {label}=await call('publish',{head:base})
        if(here.current)published(label)
      })
      const file=()=>url('try.video',{film:id,asset:now.current.output.id,download:'1'})
      const download=()=>act('正在拼成一条…',async()=>{
        await finished()
        const a=document.createElement('a');a.href=file();a.download='';a.click()
      })
      const save=title=>act('正在保存…',async()=>{
        const look=await call('look',{title})
        set(old=>({...old,looks:[look,...old.looks]}));rename('');tell('已保存拍法')
      })
      const demo=()=>act('正在载入三版…',async()=>put(await call('demo')))
      const urls=[0,1,2].map(i=>assets[i]?url('try.video',{film:id,asset:assets[i].id}):null)
      // He may leave at any time: what is under way goes on (tryJobs), and is there when he is back.
      function back(){if(shelf)open(false);else close()}
      function keys(e){
        e.stopPropagation()
        if(e.key==='Escape'&&!e.isComposing&&!e.nativeEvent?.isComposing&&e.keyCode!==229)back()
        if(e.key!=='Tab')return
        const box=e.currentTarget,items=[...box.querySelectorAll('input,button,a[href]')].filter(x=>!x.disabled&&x.getClientRects().length)
        if(e.target===box||e.target===(e.shiftKey?items[0]:items.at(-1))){e.preventDefault();(e.shiftKey?items.at(-1):items[0])?.focus()}
      }
      // Only what changes what he will see or hear, and only when it does.
      const note=ready&&(!assets[0].audio&&have.some(a=>a.audio)?'声音用 A 的，A 没有声音。':
        have.some(a=>Math.abs(a.duration/assets[0].duration-1)>.05)?'长短不一样，都按 A 的长度放快或放慢。':'')
      const like=source&&ready&&(source.cuts.join()!==edit.cuts.join()||source.picks.join()!==edit.picks.join())
      const looks=data&&(data.looksUnavailable||ready||data.looks.length>0)
      return h('section',{className:'cb-series cb-local cb-try'+(over?' over':''),ref:root,role:'dialog','aria-label':t('挑着拼成一条'),'aria-busy':!!busy,
        onKeyDown:keys,onPointerDown:e=>{e.stopPropagation();if(shelf&&!e.target.closest('.cb-try-shelf,.cb-try-shelf-open'))open(false)},tabIndex:-1,
        ...fileDrop(list=>{if(list.length)bring(list,{fresh:!have.length})},lift)},
        div('cb-line'+(source?' cb-try-from':''),source&&tool('back','返回',back),h('strong',null,t('挑着拼成一条')),span('cb-grow'),
          steps.length>0&&tool('undo','撤销',()=>choose(steps.at(-1),true),{disabled:!!busy}),
          like&&btn(t('按参考分段'),()=>choose(source),'cb-try-quiet',{disabled:!!busy}),
          looks&&btn(t('用过的拍法'),()=>open(!shelf),'cb-try-quiet cb-try-shelf-open'+(shelf?' cb-on':''),{'aria-expanded':shelf}),
          !source&&tool('close','关闭',back)),
        shelf&&div('cb-try-shelf',data.looksUnavailable?span('cb-local-warning',t('暂时读不到拍法库，仍可选片和下载。')):
          h(TryLooks,{name,rename,looks:data.looks,apply:look=>{open(false);choose(look)},save:ready&&save,busy:!!busy})),
        h('input',{ref:files,hidden:true,type:'file',accept:TRY_FILES,'aria-label':t('选视频'),
          onChange:e=>{const list=[...e.target.files];e.target.value='';if(list.length)bring(list,{slot:swapping.current})}}),
        div('cb-try-room',edit&&(ready?h(TryScreen,{urls,durations:assets.map(a=>a?.duration),cuts:edit.cuts,picks,change:choose,busy:!!busy,
            swap:i=>{swapping.current=i;files.current.click()}}):
          busy?null:h(TryStart,{urls:urls.filter(Boolean),add:list=>{if(list.length)bring(list)},busy:!!busy,demo:data.demo&&!have.length?demo:null}))),
        div('cb-local-bottom',div('cb-try-told',error?h('span',{role:'alert',className:'cb-local-warning'},t(error)):
          h('span',{role:'status',className:'cb-local-hint'},t(busy||message||note||'')+(busy&&slow?' '+t('比平时慢，可以先去做别的，这里会接着做。'):'')),
          published&&h(StartSaid,{film:id})),
          ready&&(edit.output?h('a',{className:'cb-try-quiet',href:file(),download:''},t('下载合片')):btn(t('下载合片'),download,'cb-try-quiet',{disabled:!!busy})),
          ready&&published&&btn(t(base?'用作新一版':'用作这部片'),publish,'cb-primary',{disabled:!!busy})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-try>.cb-line>strong{font-size:16px;font-weight:600;padding-left:12px}
 .cb-try>.cb-try-from>strong{padding-left:0}
 .cb-try.over{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-try-room{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;container:try-room / size}
 .cb-try .cb-local-bottom{max-width:none;min-height:60px;flex-wrap:nowrap}
 .cb-try .cb-local-bottom>:is(a,button){flex:none}
 .cb-try-told{flex:1;min-width:0}
 .cb-try-told>span{display:block}
 .cb-try-told>.cb-start-said{padding:0}
 .cb-try a.cb-try-quiet{text-decoration:none;color:var(--sub)}
 .cb-try-shelf{position:absolute;right:12px;top:60px;z-index:3;width:min(360px,calc(100% - 24px));max-height:60%;overflow:auto;padding:12px;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);animation:cb-pop 200ms var(--curve)}
}
`)
