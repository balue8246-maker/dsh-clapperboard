    // Media stays local until Make. A saved slot holds a content hash, a new slot a File.
    const voiceRoles={voice:'口播',backdrop:'主画面',insert:'特写',music:'配乐'}
    const voiceAccept={voice:'.wav,.mp3,.m4a,.mp4,.mov',music:'.wav,.mp3,.m4a',backdrop:'.png,.jpg,.jpeg,.mp4,.mov',insert:'.png,.jpg,.jpeg,.mp4,.mov'}
    const voiceWords={'第 {n} 秒':'{n}s','口播里说的原话':'The exact words spoken'}
    Object.assign(en,voiceWords)
    Object.assign(zh,Object.fromEntries(Object.keys(voiceWords).map(k=>[k,k])))
    const voiceErrors={
      voice_invalid:'请检查素材格式、字幕和节拍词。',voice_silent:'没有听到人声，请换一段清晰的口播。',
      voice_unmatched:'没听到节拍词，请核对原话或换一段口播。',voice_ambiguous:'听到多次节拍词，请选一段只说一次的原话。',
      voice_model:'本地语音模型不可用，请检查安装后重试。',voice_failed:'制作没成功，请检查素材和改片机后重试。',
      voice_busy:'正在出片，等上一版做好再试。',stale:'参考或版本已更新，请重新打开。',
      voice_file:'格式不支持或文件超过 24 MiB，请重新选择。'
    }
    function voiceIssue(s){
      const fits=(value,n)=>!!value.trim()&&!/[\x00-\x1f\x7f]/.test(value)&&[...value.trim()].length<=n
      if(!fits(s.heading,20))return '标题限一行，1–20 字'
      if(!fits(s.detail,54))return '字幕限一行，1–54 字'
      if(!s.cue.trim())return '从字幕中选词'
      if(!fits(s.cue,24))return '节拍词限一行，1–24 字'
      const word=s.cue.trim(),at=s.detail.indexOf(word)
      if(at<0)return '请用字幕里的原词'
      if(at!==s.detail.lastIndexOf(word))return '节拍词出现多次，请多选几个字'
      if(!s.voice)return '请选择口播'
      if(!s.backdrop)return '请选择主画面'
      return ''
    }
    function voiceProblem(e,shots){
      const [code,id]=String(e?.code||'').split(':'),i=shots?.findIndex(s=>s.id===id)??-1
      const message=t(voiceErrors[code]||'暂时没收到结果，先看版本列表再试。')
      return i<0?message:t('第 {n} 个镜头').replace('{n}',i+1)+t('：')+message
    }
    async function voiceAsset(film,file,role,cache){
      if(!file||typeof file==='string')return file||null
      let item=cache.get(file)
      if(!item){
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onerror=reader.onabort=()=>reject({code:'voice_file'})
          reader.onload=()=>resolve(reader.result)
          reader.readAsDataURL(file)
        })
        item=await post('voice.asset',{film,data})
        if(!/^[a-f0-9]{64}$/.test(item?.asset))throw {code:'voice_invalid'}
        cache.set(file,item)
      }
      const allowed=role==='music'?['audio']:role==='voice'?['audio','video']:['image','video']
      if(!allowed.includes(item.kind))throw {code:'voice_file'}
      return item.asset
    }
    function VoiceStudio({id,version,nth,latest,reference,close,ready}){
      const root=useRef(),flight=useRef(false),assets=useRef(new WeakMap()),original=useRef()
      const [head]=useState(latest||null),[base]=useState(version?.label||null)
      const [draft,set]=useState(null),[error,warn]=useState(''),[retry,reload]=useState(0),[fileError,rejectFile]=useState('')
      const [progress,wait]=useState(''),[discard,ask]=useState(false),[result,finish]=useState(null),[selected,pick]=useState(null)
      const [recalled,recall]=useState(false)
      const busy=!!progress,fresh=!!reference,shots=draft?.shots||[],desk='voice:'+(fresh?reference.rev+':'+reference.mode:base)
      const dirty=!!draft&&!result&&(draft.language!==original.current.language||draft.music!==original.current.music||
        shots.some((shot,i)=>Object.keys(shot).some(k=>shot[k]!==original.current.shots[i][k])))
      useEffect(()=>{
        let live=true
        async function load(){
          if(!fresh&&version?.voice!==true)throw {code:'voice_invalid'}
          const project=fresh?await post('voice.draft',{film:id,rev:reference.rev,mode:reference.mode}):await request('voice',{film:id,version:base})
          if(!live)return
          if(!project?.shots?.length)throw {code:'voice_invalid'}
          original.current={...project,language:project.language||'auto',music:project.music||null,
            shots:project.shots.map(s=>({...s,heading:s.heading||'',detail:s.detail||'',cue:s.cue||'',insert:s.insert||null}))}
          // The words he had changed here before he went elsewhere. Files cannot be kept: he is told to pick them again.
          const had=formKept(id,desk),all=original.current.shots
          const same=Array.isArray(had?.shots)&&had.shots.length===all.length&&had.shots.every((s,i)=>s?.id===all[i].id)
          set(same?{...original.current,language:had.language||original.current.language,shots:all.map((s,i)=>({...s,...had.shots[i]}))}:original.current)
          recall(same&&!!had.files)
        }
        // Ignore a mount cleaned up in the same turn; do not start a second recognition job.
        Promise.resolve().then(()=>live&&load()).catch(e=>{if(live)warn(voiceProblem(e))})
        return ()=>{live=false}
      },[retry])
      useEffect(()=>{
        if(!draft||result)return
        const file=f=>!!f&&typeof f!=='string',files=recalled||file(draft.music)||shots.some(s=>file(s.voice)||file(s.backdrop)||file(s.insert))
        formKeep(id,desk,dirty||recalled?{language:draft.language,files,shots:shots.map(({id,heading,detail,cue,layout,hit})=>({id,heading,detail,cue,layout,hit}))}:null)
      },[draft])
      useLayoutEffect(()=>{root.current?.focus({preventScroll:true})},[result])
      useEffect(()=>{
        if(!busy&&!dirty)return
        const protect=e=>{e.preventDefault();e.returnValue=true}
        window.addEventListener('beforeunload',protect)
        return ()=>window.removeEventListener('beforeunload',protect)
      },[busy,dirty])
      function leave(){
        if(result)return ready(result.label)
        if(flight.current)return
        if(dirty)return ask(!discard)
        close()
      }
      function update(patch){if(!busy){ask(false);recall(false);warn('');rejectFile('');pick(null);set({...draft,...patch})}}
      const change=(s,patch)=>update({shots:shots.map(x=>s===x?{...s,...patch}:x)})
      const number=i=>t('第 {n} 个镜头').replace('{n}',i+1)
      const missing=shots.findIndex(s=>voiceIssue(s))
      async function make(){
        if(flight.current||missing>=0||!dirty||discard||fileError)return
        flight.current=true;warn('');pick(null)
        let uploading=''
        try{
          const load=(file,role,i)=>{
            uploading=(i==null?'':number(i)+' · ')+t(voiceRoles[role])
            if(file&&typeof file!=='string'&&!assets.current.has(file))wait(t('正在上传')+' · '+uploading)
            return voiceAsset(id,file,role,assets.current)
          }
          const music=await load(draft.music,'music'),items=[]
          for(const [i,s] of shots.entries()){
            items.push({id:s.id,heading:s.heading.trim(),detail:s.detail.trim(),cue:s.cue.trim(),layout:s.layout,hit:s.hit,
              voice:await load(s.voice,'voice',i),backdrop:await load(s.backdrop,'backdrop',i),insert:await load(s.insert,'insert',i)})
          }
          uploading='';wait(t('正在对齐口播并制作…'))
          const output=await post('voice.make',{film:id,head,base,...(fresh?{fresh:true}:{}),rev:reference?.rev??draft.rev,mode:reference?.mode??draft.mode,
            language:draft.language,music,shots:items})
          if(!output?.ok||!output.label)throw Error()
          formKeep(id,desk,null)
          finish(output)
        }catch(e){warn((uploading?uploading+t('：'):'')+voiceProblem(e,shots));flight.current=false}
        finally{wait('')}
      }
      function asset(s,role,i){
        const file=s[role],name=t(voiceRoles[role]),optional=role==='music'||role==='insert'
        const video=f=>f&&(typeof f==='string'?s.voiceKind==='video'||s.backdrop===s.voice:/\.(mp4|mov)$/i.test(f.name))
        const same=role==='backdrop'&&file&&file===s.voice
        function choose(file){
          if(role==='music')return update({music:file})
          const link=role==='voice'&&video(file)&&(!s.backdrop||s.backdrop===s.voice)
          change(s,{[role]:file,...(link?{backdrop:file}:{})})
        }
        const title=(i==null?'':number(i)+' · ')+name
        return div('cb-voice-asset',span('',name),
          btn(cut(same?t('口播画面'):file?file.name||t('沿用这版'):t(optional?'选填':'选择文件')),e=>e.currentTarget.nextElementSibling.click(),'cb-ref-action',{
            disabled:busy,'aria-label':title+' · '+t(file?'换素材':'选择文件'),title:voiceAccept[role]}),
          h('input',{hidden:true,type:'file',accept:voiceAccept[role],disabled:busy,'aria-label':title,onChange:e=>{
            const f=e.target.files?.[0];e.target.value='';if(!f)return
            if(!f.size||f.size>24*1024*1024||!voiceAccept[role].split(',').includes(f.name.slice(f.name.lastIndexOf('.')).toLowerCase())){
              warn('');rejectFile(title+t('：')+t(voiceErrors.voice_file)+' '+voiceAccept[role].toUpperCase().replaceAll('.','').replaceAll(',',' / '));return
            }
            choose(f)
          }}),optional&&!!file&&tool('close','移除素材',()=>choose(null),{disabled:busy,'aria-label':title+' · '+t('移除素材')}),
          role==='backdrop'&&!same&&!!video(s.voice)&&btn(t('用口播画面'),()=>choose(s.voice),'cb-ref-action',{disabled:busy}))
      }
      const select=(label,value,options,change)=>h('label',{className:'cb-voice-select'},t(label),h('select',{value,disabled:busy,onChange:e=>change(e.target.value)},
        Object.entries(options).map(([key,text])=>h('option',{key,value:key},t(text)))))
      function timing(row){
        const w=row?.window
        if(!Number.isFinite(w?.start)||!Number.isFinite(w.end))return null
        return div('cb-voice-time',h('strong',null,w.text),span('cb-clock',t('第 {n} 秒').replace('{n}',w.start.toFixed(1))))
      }
      function shot(s,i){
        const beat=reference?.plan.beats[i],frame=reference?.frames[s.source?.frame??beat?.frame]
        const last=draft.report?.shots?.find(r=>r.id===s.id),word=selected?.id===s.id&&selected.word
        const field=(name,key,props={})=>h('label',null,t(name),h(key==='detail'?'textarea':'input',{
          value:s[key],disabled:busy,onChange:e=>change(s,{[key]:e.target.value}),...props}))
        return h('section',{key:s.id,className:'cb-voice-shot','data-shot':s.id},
          div('cb-voice-guide',frame&&h('img',{src:frame.image,alt:beat?.role||number(i)}),
            div('',h('strong',null,number(i)),fresh&&s.suggestion&&div('cb-ref-observed',s.suggestion),
              !fresh&&last&&div('cb-ref-observed',base+' · '+t('口播'),timing(last)))),
          div('cb-voice-fields',field('标题','heading'),
            h('div',{className:'cb-cue-pair',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))pick(null)}},
              field('字幕','detail',{rows:2,placeholder:t('口播里说的原话'),onSelect:({currentTarget:x})=>{
                const word=x.value.slice(x.selectionStart,x.selectionEnd).trim();pick(word?{id:s.id,word}:null)
              }}),word?btn(t('设为节拍词'),()=>change(s,{cue:word}),'cb-cue-set cb-ref-action',{onMouseDown:e=>e.preventDefault(),disabled:busy}):
                field('节拍词','cue',{className:'cb-voice-cue',placeholder:t('从字幕中选词'),onFocus:()=>pick(null)})),
            div('cb-line',select('字幕位置',s.layout,{top:'上方',bottom:'下方'},layout=>change(s,{layout})),span('cb-grow'),
              btn(group(span('cb-switch'),t('提示音')),()=>change(s,{hit:!s.hit}),'cb-quiet cb-cue-toggle',{role:'switch','aria-checked':s.hit,disabled:busy})),
            asset(s,'voice',i),asset(s,'backdrop',i),asset(s,'insert',i)))
      }
      function form(){
        return div('cb-local-form',fresh&&div('cb-local-hint',t(draft.heard?'已在本机识别参考原声，成片按新口播对齐。':'参考只用了画面，成片按新口播对齐。')),
          div('cb-voice-global',select('口播语言',draft.language,{auto:'自动',zh:'中文',en:'英语'},language=>update({language})),asset(draft,'music')),
          shots.map(shot))
      }
      function receipt(){
        return div('cb-local-form',h('strong',null,t('节拍词在各段口播中的时间')),
          shots.map((s,i)=>h('section',{className:'cb-voice-result',key:s.id},number(i)+' · '+s.heading,
            timing(result.report?.shots?.find(r=>r.id===s.id))||div('cb-local-warning',t('未收到词时')))))
      }
      const title=result?'已做成新版':fresh?'跟口播拍':'改口播和画面'
      const hint=fileError||error||progress||(recalled?t('上次写的字都在，图片和文件要重新选。'):missing>=0?number(missing)+t('：')+t(voiceIssue(shots[missing])):t(dirty?'仅在制作时上传':'保留旧版'))
      return h('section',{className:'cb-series cb-local cb-voice',ref:root,role:'dialog','aria-label':t(title),'data-cb-guard':busy?'busy':dirty?'dirty':undefined,
        tabIndex:-1,...fileDrop(),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
          e.stopPropagation()
          if(e.key==='Escape'&&!e.isComposing&&!result)leave()
          if(e.key==='Tab'){
            const list=[...e.currentTarget.querySelectorAll('button,input:not([hidden]),textarea,select,summary')].filter(n=>!n.disabled&&n.getClientRects().length)
            if(e.target===e.currentTarget||e.target===(e.shiftKey?list[0]:list.at(-1))){e.preventDefault();(e.shiftKey?list.at(-1):list[0])?.focus()}
          }
        }},div('cb-line',!result&&fresh&&tool('back','返回',leave,{disabled:busy}),h('strong',null,t(title)),span('cb-grow'),
          base&&!result&&span('cb-clock',nth||base),!result&&!fresh&&tool('close','关闭',leave,{disabled:busy})),
        h('div',{className:'cb-local-scroll',key:result?'report':'form'},result?receipt():draft?form():!error&&span('cb-local-hint',t('处理中…'))),
        div('cb-local-bottom',result?group(span('cb-grow'),btn(t('查看成片'),()=>ready(result.label),'cb-primary cb-local-make')):
          discard?group(span('',t('放弃这次修改？')),btn(t('继续改'),()=>ask(false)),btn(t('放弃修改'),()=>{formKeep(id,desk,null);close()},'cb-local-warning')):
          (draft||error)&&group(h('span',{role:fileError||error?'alert':'status',className:fileError||error?'cb-local-warning':'cb-local-hint'},hint),
            fileError&&tool('close','关闭',()=>rejectFile('')),
            !draft?btn(t('重试'),()=>{warn('');reload(retry+1)},'cb-primary cb-local-make'):
              btn(t(busy?'正在制作…':error?'重试':base?'做成新版':'做第一版'),make,'cb-primary cb-local-make',{disabled:busy||!!fileError||!dirty||missing>=0}))))
    }
    STYLES.push(`
 .cb-voice{overflow-wrap:anywhere}
 .cb-voice-shot,.cb-voice-result{border-top:1px solid var(--hair);padding:16px 0}
 .cb-voice-result{margin-top:12px}
 .cb-voice-shot{display:grid;grid-template-columns:minmax(112px,24%) minmax(0,1fr);gap:16px}
 .cb-voice-guide img{display:block;width:100%;max-height:200px;object-fit:contain;border-radius:8px;margin-bottom:8px}
 .cb-voice-time{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;font-size:13px;color:var(--sub);margin-top:8px}
 .cb-voice-time strong,.cb-voice input.cb-voice-cue{color:var(--blue);font-weight:600}
 .cb-voice input::placeholder{color:var(--sub);font-weight:400}
 .cb-voice textarea,.cb-voice select{font:inherit;font-size:14px;background:var(--raise);color:var(--ink);padding:8px;border:0;border-radius:8px;min-height:44px}
 .cb-voice textarea{width:100%;display:block;padding:8px 12px;margin-top:4px}
 .cb-voice :is(select,textarea):focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
 .cb-voice .cb-quiet{width:auto;margin:0}
 .cb-voice .cb-voice-select,.cb-voice-asset,.cb-voice-global{display:flex;align-items:center;gap:8px;margin:0}
 .cb-voice-global{gap:16px;padding-bottom:12px}
 .cb-voice-asset{flex:1;font-size:13px;color:var(--sub)}
 .cb-voice-asset>span{flex:none;min-width:68px}
 .cb-voice-asset .cb-ref-action{padding:0 8px;font-size:14px;max-width:100%}
 .cb-voice-asset button:first-of-type{flex:1;justify-content:start}
 .cb-voice-asset button:not(:first-of-type){flex:none}
 @container sheet (max-width:560px){
   .cb-voice-shot{grid-template-columns:minmax(0,1fr);gap:8px}
   .cb-voice-guide{display:flex;align-items:center;gap:12px}
   .cb-voice-guide img{width:64px;max-height:96px;margin:0}
   .cb-voice-global{display:block;padding-bottom:4px}
   .cb-voice .cb-cue-pair{grid-template-columns:minmax(0,1fr) 36%;align-items:start;gap:8px}
   .cb-voice-asset>span{min-width:52px}
 }
`)
