    // Keep the file on the device until the owner asks for an export. Resampling strips camera metadata.
    async function seriesPhoto(file){
      if(!file||file.size>24*1024*1024||!['image/jpeg','image/png'].includes(file.type))throw Error()
      const bitmap=await createImageBitmap(file)
      try{
        const c=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
        c.width=Math.max(1,Math.round(scale*bitmap.width));c.height=Math.max(1,Math.round(scale*bitmap.height))
        c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height)
        const data=c.toDataURL(file.type,.94)
        if(!data.startsWith('data:image/')||data.length>8*1024*1024)throw Error()
        return data
      }finally{bitmap.close()}
    }
    function seriesCueIssue({detail,cue=''}){
      if(!cue)return ''
      const text=detail.trim(),at=text.indexOf(cue)
      if(cue!==cue.trim()||at<0)return '节拍词要和说明中的原文一致'
      return at===text.lastIndexOf(cue)?'':'节拍词出现多次，请多选几个字'
    }
    function SeriesStudio({id,version,latest,index=0,close,ready,reference}){
      const ref=useRef(),picker=useRef(),run=useRef(false),[head]=useState(latest||null)
      const [orig,setOrig]=useState(null),[image,setPhoto]=useState(''),[reading,setReading]=useState(false)
      const [busy,setBusy]=useState(false),[error,setError]=useState(''),[copy,write]=useState(null),[discard,ask]=useState(false)
      const [photos,setPhotos]=useState({}),initial=useRef(null)
      const [trio,toggle]=useState(false),[openings,writeOpenings]=useState(()=>Array.from({length:2},()=>({heading:'',detail:'',cue:''})))
      const [picked,pick]=useState(null),[partial,keep]=useState(null)
      const fresh=!version||!!image||!!reference
      const blank=()=>({name:'',language:'zh',lines:Array.from({length:version?.series.pages.length||2},()=>({heading:'',detail:''}))})
      useLayoutEffect(()=>{ref.current?.focus({preventScroll:true})},[])
      useEffect(()=>{
        let live=true
        if(reference||!version){
          initial.current=reference?{name:reference.plan.name||'',language:'zh',lines:reference.plan.beats.map(b=>({heading:b.heading||'',detail:b.detail||'',...(b.cue?{cue:b.cue}:{})}))}:blank()
          write(initial.current)
        }
        else request('series',{film:id,version:version.label,item:'copy'}).then(x=>{
          if(live){setOrig(x);write(x)}
        },()=>{if(live)setError('这版的工程没读出来，请关掉再打开。')})
        return ()=>{live=false}
      },[])
      useLayoutEffect(()=>{
        if(copy&&!fresh){const row=ref.current?.querySelector(`[data-line="${index}"]`);row?.querySelector('input:not(:disabled)')?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'})}
      },[orig])
      const edits=orig&&copy&&!fresh?copy.lines.flatMap((line,i)=>{
        const delta={id:'b'+(i+1)}
        for(const key of ['heading','detail','locked'])if(line[key]!==orig.lines[i][key])delta[key]=line[key]
        if((line.cue||'')!==(orig.lines[i].cue||''))delta.cue=line.cue||''
        return Object.keys(delta).length>1?[delta]:[]
      }):[]
      const extraDraft=openings.some(l=>l.heading||l.detail||l.cue)
      const dirty=!!image||!!edits.length||extraDraft||!!Object.keys(photos).length||!!(initial.current&&copy&&JSON.stringify(copy)!==JSON.stringify(initial.current))
      const canMake=trio||!!image||!!edits.length
      const firstLocked=!!(copy?.lines[0].locked||!fresh&&orig?.lines[0].locked)
      const touch=()=>{ask(false);setError('');pick(null)}
      const change=(i,patch)=>{touch();write({...copy,lines:copy.lines.map((l,j)=>i===j?{...l,...patch}:l)})}
      function leave(){if(partial)return ready(partial.label,'b1');if(!busy&&!reading){if(dirty&&!discard)ask(true);else if(discard)ask(false);else close()}}
      async function choose(e){
        const f=e.target.files?.[0];e.target.value='';if(!f)return
        setReading(true);touch()
        try{const data=await seriesPhoto(f);if(version&&!image&&!reference)write(blank());setPhoto(data)}
        catch{setError('请选一张较小的 JPG 或 PNG。')}
        finally{setReading(false)}
      }
      async function chooseShot(e,i){
        const f=e.target.files?.[0];e.target.value='';if(!f)return
        setReading(true);touch()
        try{const data=await seriesPhoto(f);setPhotos({...photos,['b'+(i+1)]:data})}
        catch{setError('请选一张较小的 JPG 或 PNG。')}
        finally{setReading(false)}
      }
      const fits=(s,n)=>!!s.trim()&&[...s].reduce((w,c)=>w+(c.charCodeAt(0)<128?.58:1),0)<=n
      function missing(){
        if(!copy)return ''
        if(fresh&&!image)return t('还缺商品图')
        if(fresh&&!copy.name.trim())return t('还缺商品名')
        if(fresh&&!fits(copy.name,15))return t('请缩短标出的文字')
        for(const [i,line] of copy.lines.entries()){
          if(!line.heading.trim()||!line.detail.trim())return t(!line.heading.trim()?'第 {n} 镜还缺标题':'第 {n} 镜还缺说明').replace('{n}',i+1)
          if(!fits(line.heading,15)||!fits(line.detail,24))return t('请缩短标出的文字')
          if(seriesCueIssue(line))return t('第 {n} 镜：请检查节拍词').replace('{n}',i+1)
        }
        if(trio){
          if(firstLocked)return t('请先解锁第 1 镜')
          const key=l=>JSON.stringify([l.heading.trim(),l.detail.trim()]),seen=new Set([key(copy.lines[0])])
          for(const [i,line] of openings.entries()){
            const n=i+2
            if(!line.heading.trim()||!line.detail.trim())return t('请补全开场 {n} 的标题和说明').replace('{n}',n)
            if(!fits(line.heading,15)||!fits(line.detail,24))return t('请缩短标出的文字')
            if(seriesCueIssue(line))return t('开场 {n}：请检查节拍词').replace('{n}',n)
            if(seen.has(key(line)))return t('开场 {n} 重复了，请换个说法').replace('{n}',n)
            seen.add(key(line))
          }
        }
        return ''
      }
      const todo=missing(),valid=copy&&!todo
      const lock=busy||reading||!!partial
      async function make(){
        if(!valid||lock||run.current||!canMake)return
        run.current=true;setBusy(true);touch()
        try{
          if(image.length+Object.values(photos).reduce((sum,s)=>sum+s.length,0)>16*1024*1024)throw {code:'photos_size'}
          const result=await post('series.make',{film:id,base:version?.label,head,
            ...(trio?{openings}:{}),
            ...(reference?{photos,reference:{rev:reference.rev,mode:reference.mode}}:{}),
            ...(fresh?{image,copy:{...copy,language:/[\u3400-\u9fff]/.test(JSON.stringify(copy))?'zh':'en'}}:{edits})})
          if(trio&&result.partial){keep(result);setBusy(false);return}
          ready(result.label,trio?'b1':edits[0]?.id||'b1')
        }catch(e){
          setError(({photos_size:'图片总大小超限，请换小图。',stale:'已有新版。请先回去看，原稿还在。',series_busy:'正在出片，等上一版做好再试。',series_photo:'请换一张不同的商品图。',bad_series:'请检查每行字数和锁定状态。',series_source:'这版的工程没读出来，请关掉再打开。',series_failed:'没有做完，请检查 Chrome、FFmpeg 和空间后重试。'})[e.code]||'暂时没收到结果，先看版本列表再试。')
          run.current=false;setBusy(false)
        }
      }
      const title=reference?'照这个拍法做小样':version?'改视频和图文':'一张图做短片'
      const field=(label,value,n,update,off=false,props={})=>h('label',null,span('',t(label),value&&!fits(value,n)&&span('cb-local-warning',t('请缩短'))),
        h('input',{value,disabled:!!off||busy||reading,readOnly:!!partial,'aria-invalid':!!value&&!fits(value,n),onChange:e=>update(e.target.value),placeholder:t(n===24?'一句说明，约 24 字以内':'约 15 字以内'),...props}))
      function fields(l,key,update,off=false){
        const issue=seriesCueIssue(l),selected=!off&&!lock&&picked?.key===key&&picked.word
        function select({currentTarget:input}){
          const word=input.value.slice(input.selectionStart,input.selectionEnd).trim()
          pick(word?{key,word}:null)
        }
        return group(field('标题',l.heading,15,heading=>update({heading}),off),
          h('div',{className:'cb-cue-pair',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))pick(null)}},
            field('说明',l.detail,24,detail=>update({detail}),off,{onSelect:select}),
            selected?btn(t('设为节拍词'),()=>update({cue:selected}),'cb-cue-set cb-ref-action',{onMouseDown:e=>e.preventDefault()}):
              h('label',null,t('节拍词'),h('input',{value:l.cue||'',disabled:!!off||busy||reading,readOnly:!!partial,'aria-invalid':!!issue,
                placeholder:t('选填 · 从说明中选词'),onFocus:()=>pick(null),onChange:e=>update({cue:e.target.value})}))),
          issue&&div('cb-local-warning',t(issue)))
      }
      function variants(){
        return group(btn(group(span('cb-switch'),t('试三个开场')),()=>{touch();toggle(!trio)},'cb-quiet cb-cue-toggle',{
          role:'switch','aria-checked':trio,disabled:lock||firstLocked}),
          trio&&group(div('cb-local-hint',t('开场 1 用上面的文案，后面的镜头不变。')),
            openings.map((l,i)=>h('section',{key:i,className:'cb-cue-extra'},h('strong',null,t('开场 {n}').replace('{n}',i+2)),
              fields(l,'extra'+i,patch=>{touch();writeOpenings(openings.map((old,j)=>i===j?{...old,...patch}:old))})))))
      }
      return h('section',{className:'cb-series cb-local',ref,role:'dialog','aria-label':t(title),'data-cb-guard':lock?'busy':dirty?'dirty':undefined,tabIndex:-1,onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation();if(e.key==='Escape'&&!e.isComposing)leave()
        if(e.key==='Tab'){
          const inputs=[...e.currentTarget.querySelectorAll('input:not([hidden]),button')].filter(x=>!x.disabled&&x.getClientRects().length)
          if(e.target===e.currentTarget||e.target===(e.shiftKey?inputs[0]:inputs.at(-1))){e.preventDefault();(e.shiftKey?inputs.at(-1):inputs[0])?.focus()}
        }
      }},div('cb-line',tool('close','关闭',leave,{disabled:busy||reading}),h('strong',null,t(title)),span('cb-grow'),version&&span('cb-clock',version.label)),
        div('cb-local-scroll',copy&&div('cb-local-form',
          div('cb-local-photo',image&&h('img',{src:image,alt:copy.name}),
            h('input',{ref:picker,type:'file',accept:'image/jpeg,image/png',hidden:true,onChange:choose}),
            btn(t((!version||reference)&&!image?'选商品图':image?'重新选图':'换商品'),()=>picker.current.click(),'cb-local-pick',{disabled:lock||!!edits.length||!fresh&&extraDraft}),
            image&&version&&!reference?btn(t('用回原商品'),()=>{setPhoto('');write(orig);toggle(false);touch()},'',{disabled:lock||extraDraft||copy.name!==''||copy.lines.some(l=>l.heading||l.detail||l.cue)}):null,
            span('cb-local-hint',t(fresh?'仅在制作时上传':edits.length?'保留旧版':'换图后重填文案'))),
          reference?.duration>120&&span('cb-local-hint',t('试拍将等比缩短至 120 秒。')),
          fresh&&field('商品名',copy.name,15,name=>{touch();write({...copy,name})}),
          copy.lines.map((l,i)=>h('section',{key:i,'data-line':i,className:'cb-local-line'},
            reference&&h('img',{className:'cb-ref-sample',src:reference.frames[reference.plan.beats[i].frame].image,alt:reference.plan.beats[i].role}),
            !fresh&&h('img',{src:url('series',{film:id,version:version.label,item:'b'+(i+1)}),alt:orig.lines[i].heading}),
            div('cb-local-fields',div('cb-line',h('strong',null,t('第 {n} 镜 · 第 {n} 页').replaceAll('{n}',i+1)),span('cb-grow'),
              !fresh&&btn(t(orig.lines[i].locked?(l.locked?'解锁':'取消解锁'):l.locked?'已锁定':'锁定'),()=>change(i,{locked:!l.locked}),'cb-local-lock',{disabled:lock||!i&&trio,'aria-pressed':l.locked})),
              !fresh&&orig.lines[i].locked?span('cb-local-hint',t(l.locked?'已锁定，不会改动。':'先做解锁版，再改这页。')):null,
              reference&&div('cb-ref-guide',h('strong',null,reference.plan.beats[i].role+' · '+reference.plan.beats[i].start.toFixed(2)+'s'),div('',reference.plan.beats[i].adapt),
                i>0&&div('cb-line',photos['b'+(i+1)]&&h('img',{src:photos['b'+(i+1)],alt:''}),
                  btn(t('为这镜另选图'),e=>e.currentTarget.nextElementSibling.click(),'cb-ref-action',{disabled:lock}),
                  h('input',{hidden:true,type:'file',accept:'image/jpeg,image/png',disabled:lock,onChange:e=>chooseShot(e,i)}),
                  photos['b'+(i+1)]&&btn(t('用主图'),()=>{const next={...photos};delete next['b'+(i+1)];setPhotos(next)},'',{disabled:lock}))),
              fields(l,i,patch=>change(i,patch),l.locked||!fresh&&orig.lines[i].locked),
              i===0&&group(div('cb-local-hint',t('按字数估算节拍词出现的时间，不识别语音。')),variants())))))),
        div('cb-local-bottom',partial?group(
          h('span',{role:'alert',className:'cb-local-hint'},t('已保留前 {n} 版。其余未完成，可先复制文案。').replace('{n}',partial.openingsMade)),
          btn(t('查看成片'),leave,'cb-local-make')):discard?group(span('',t('放弃这次修改？')),btn(t('继续改'),()=>ask(false)),btn(t('放弃修改'),close,'cb-local-warning')):group(
          h('span',{role:'status',className:error?'cb-local-warning':'cb-local-hint'},!error&&!lock&&(dirty||trio)&&todo?todo:t(error||(reading?'正在读图…':busy?'正在做视频和图文，请稍候…':trio?'三版分别保存':extraDraft?'这次不做另两个开场':reference?'无声分镜和图文':version?'保留旧版':'5 秒无声短片 · 2 页图文'))),
          btn(t(busy?'正在制作…':trio?'做三版':version?'做成新版':'做第一版'),make,'cb-local-make',{disabled:!!lock||!valid||!canMake}))))
    }
    STYLES.push(`
 .cb-cue-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(156px,32%);align-items:end;gap:12px}
 .cb-local .cb-cue-set{margin-bottom:8px;background:var(--tint);border-radius:8px}
 .cb-local .cb-cue-toggle{padding:0;gap:8px}
 .cb-cue-extra{padding-top:12px;margin-top:8px;border-top:1px solid var(--hair)}
 .cb-cue-extra strong{display:block;margin-bottom:8px}
 .cb-local-line:has(.cb-cue-extra)>img{align-self:flex-start;margin-top:12px}
 @container sheet (max-width:560px){.cb-cue-pair{grid-template-columns:minmax(0,1fr);gap:0}.cb-local .cb-cue-set{margin-top:23px}}
`)
