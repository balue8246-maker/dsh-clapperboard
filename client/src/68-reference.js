    // A private study belongs to the film, not to the selected conversation or to a product image.
    const studyError={
      HOLD_CONFIRM:'请确认只读取这一条公开视频。',HOLD_LINK:'请粘贴一条小红书或抖音的公开视频链接。',
      HOLD_CREDENTIALS:'暂时不能保存密钥。请检查本机凭证服务，或改用本地视频。',HOLD_KEY:'请填写有效的 TikHub API Key。',
      HOLD_AUTH:'TikHub 拒绝授权，请检查密钥和权限。',HOLD_QUOTA:'TikHub 额度不足。',HOLD_RATE:'TikHub 请求过于频繁，请稍后再试。',
      HOLD_NETWORK:'改片机连不上 TikHub。',HOLD_SERVICE:'TikHub 服务出错，请稍后再试。',HOLD_PARAMETER:'TikHub 不接受这个链接，请换一条。',
      HOLD_PROXY:'代理地址被拦截，未向 TikHub 发送请求。',HOLD_ADDRESS:'网络地址不可用，未向 TikHub 发送请求。',
      HOLD_TIKHUB:'没能读到 TikHub 的视频信息。',HOLD_PRIVATE:'这条内容限制读取，请换一条有权使用的公开视频。',
      HOLD_NO_VIDEO:'没读到视频。请确认是公开视频，不是图集。',HOLD_MEDIA:'没拿到可直接读取的视频，请改用本地文件。',
      HOLD_TOO_LARGE:'视频超过 32 MB，请截取关键片段。',HOLD_TIMEOUT:'读取超时，没有重试。可以改用本地视频。',
      ref_invalid:'没能解码这段视频，请用 MP4 或 MOV。',ref_too_large:'视频超过 32 MB，请截取关键片段。',
      ref_duration:'请截取 2 秒到 3 分钟的片段。',ref_busy:'另一段参考正在读取，稍后再试。',ref_unavailable:'请检查改片机上的 FFmpeg 和 ffprobe。',
      ref_timeout:'处理超时，请截取较短片段。',stale:'参考已更新，请关掉再打开。',composer:'导演还没连上，请稍后再试。',
    }
    function ReferenceDesk({id,sid,version,latest,close,ready,connect}){
      const [data,set]=useState(),[stage,go]=useState('loading'),[mode,pick]=useState('local')
      const [link,paste]=useState(''),[file,choose]=useState(),[error,warn]=useState(''),[busy,wait]=useState(false)
      const [brief,describe]=useState(''),[zoom,look]=useState(null),[keys,config]=useState(false),[confirm,clear]=useState(false)
      const [pin,fix]=useState(null),[focusPair,focus]=useState('')
      const video=useRef(),secret=useRef(),root=useRef(),flight=useRef(false)
      const study=data?.study,plan=study?.[mode],hub=data?.hub,rev=study?.rev||''
      const canMake=(!version||!!version.series)&&plan&&!plan.weak
      const canVoice=plan?.beats?.length>=2&&plan.beats.length<=8
      function view(next){go(next);warn('');config(false);clear(false);look(null);fix(null)}
      useEffect(()=>{
        let live=true
        request('reference',{film:id}).then(result=>{if(live){set(result);pick(result.study?.director?'director':'local');view(result.study?'report':'source')}},()=>{if(live){go('source');warn('请关掉再打开。')}})
        return ()=>{live=false}
      },[id])
      useLayoutEffect(()=>{
        const box=root.current
        if(!box)return
        const target=keys?secret.current:box.querySelector('textarea,input[type=text]')
        ;(target||box).focus({preventScroll:true})
      },[stage,keys,zoom])
      async function act(fn){
        if(flight.current)return
        flight.current=true;wait(true);warn('')
        try{await fn()}catch(e){warn(studyError[e.code]||'没有完成，请检查原片或重新打开。')}
        finally{flight.current=false;wait(false)}
      }
      const saveKey=remove=>act(async()=>{
        const key=remove?'':secret.current.value.trim()
        if(!remove&&!key)throw {code:'HOLD_KEY'}
        const hub=await post('reference.key',{key})
        set({...data,hub});clear(false);config(false)
      })
      const analyze=()=>act(async()=>{
        const params={film:id,rev}
        let result
        if(file){
          if(file.size>32*1024*1024)throw {code:'ref_too_large'}
          const res=await fetch(url('reference.read',params),{method:'POST',headers:{'content-type':'application/octet-stream'},body:file})
          if(res.status===413)throw {code:'ref_too_large'}
          result=await res.json()
          if(!res.ok||result.error)throw {code:result.error}
        }else result=await request('reference.read',params,{link:link.trim(),confirm:true})
        set({...data,...result});pick('local');paste('');choose(null);describe('');focus('');view('report')
      })
      function draft(){
        try{
          if(!sid)throw Error()
          insertChip(sid,{kind:'study',id:study.id,studyRev:rev,film:id,words:[focusPair,brief.trim()].filter(Boolean).join(' · ')},t('拆这条参考 · 只分析'))
          close()
          connect?.()
        }catch{warn(studyError.composer)}
      }
      function back(){
        if(busy)return
        if(zoom!==null){look(null);fix(null)}
        else if(keys){config(false);clear(false);warn('')}
        else if(stage==='brief'||stage==='source'&&study)view('report')
        else close()
      }
      if(stage==='make')return h(SeriesStudio,{id,version,latest,close:()=>view('report'),ready,reference:{rev,plan,mode,frames:study.frames,duration:study.duration}})
      if(stage==='voice')return h(VoiceStudio,{id,version,latest,close:()=>view('report'),ready,reference:{rev,plan,mode,frames:study.frames}})
      const main=(s,fn,disabled)=>btn(t(s),fn,'cb-local-make',{disabled:busy||!!disabled})
      const small=(s,fn,disabled=false)=>btn(t(s),fn,'cb-ref-action',{disabled:busy||disabled})
      const note=(s)=>span('cb-local-hint',t(s))
      const controls=(...items)=>div('cb-local-bottom',error&&h('span',{className:'cb-local-warning',role:'alert'},t(error)),...items)
      const seconds=n=>n.toFixed(2)+'s'
      function preview(frame,i){return btn(h('img',{src:frame.image,alt:seconds(frame.at)}),()=>look(i),'cb-ref-shot',{key:i,'aria-label':t('放大')+' '+seconds(frame.at)})}
      function source(){
        const configured=hub?.configured,hasLink=!!link.trim(),selected=hasLink||!!file
        const badKey=error===studyError.HOLD_AUTH||error===studyError.HOLD_KEY
        const blocked=hasLink&&(error===studyError.HOLD_PROXY||error===studyError.HOLD_ADDRESS)
        const needKey=hasLink&&(!configured||badKey)
        if(keys)return group(
          h('input',{key:'key',ref:secret,type:'password','aria-label':'TikHub API Key',autoComplete:'new-password',spellCheck:false,disabled:busy,placeholder:t(configured?'已保存，输入可更换':'输入密钥')}),
          note('此入口共用密钥和额度。'),
          controls(configured&&small(confirm?'确认移除':'移除密钥',()=>confirm?saveKey(true):clear(true)),span('cb-grow'),main(busy?'保存中…':'保存密钥',()=>saveKey(false))))
        return group(
          div('cb-ref-link',h('input',{type:'text','aria-label':t('粘贴抖音或小红书链接'),placeholder:t('粘贴抖音或小红书链接'),value:link,disabled:busy,autoComplete:'off',spellCheck:false,onChange:e=>{paste(e.target.value);choose(null);warn('')}}),
            link&&tool('close','清空链接',()=>{paste('');warn('');root.current.querySelector('input[type=text]')?.focus()},{disabled:busy})),
          h('input',{type:'file',ref:video,hidden:true,accept:'video/mp4,video/quicktime,.mov,.mp4,.m4v',disabled:busy,onChange:e=>{
            const f=e.target.files[0];e.target.value='';if(!f)return
            choose(f);paste('');warn(f.size>32*1024*1024?studyError.ref_too_large:'')
          }}),
          error&&h('div',{className:'cb-local-warning',role:'alert'},t(error)),
          div('cb-ref-file',btn(group(icon('filmFile'),t(file?'换视频':hasLink&&error?'改用本地视频':'选择本地视频')),()=>video.current.click(),'cb-ref-action',{disabled:busy}),
            file?cut(file.name):!hasLink&&note('MP4 / MOV · 2–180 秒 · ≤32 MB')),
          blocked&&small('修复网络后重新准备',()=>warn('')),
          selected&&!needKey&&!blocked&&div('cb-ref-notes',
            hasLink&&note('TikHub 可能扣费，失败也可能计费。'),note('仅限授权素材。片库只存取样和分析。'),
            study&&span('cb-local-warning',t('新分析会替换上一次。'))),
          selected&&!blocked&&div('cb-ref-submit',main(busy?'分析中…':needKey?(badKey?'检查密钥':'设置密钥'):file?'本机分析 · 免费':'读取一次',needKey?settings:analyze,!data||file?.size>32*1024*1024)))
      }
      function settings(){config(true);clear(false);warn('')}
      function compare(){
        const [first,second]=plan.beats
        const pair=study.local?.contrast||(!plan.weak&&second?{before:first.frame,after:second.frame}:null)
        if(!pair||!study.frames[pair.before]||!study.frames[pair.after])return null
        const shot=i=>h('span',null,h('img',{src:study.frames[i].image,alt:''}),h('time',null,seconds(study.frames[i].at)))
        return group(btn(group(shot(pair.before),shot(pair.after)),()=>{fix(pair.before);look(pair.after)},'cb-ref-pair',{'aria-label':t('两帧对照')}),
          pair.caption&&div('cb-ref-observed',pair.caption))
      }
      function inspectFrames(){
        const left=study.frames[pin],right=study.frames[zoom]
        const display=f=>div('cb-ref-large',h('img',{src:f.image,alt:seconds(f.at)}),span('cb-clock',seconds(f.at)))
        return group(div('cb-ref-inspect',left&&display(left),display(right)),
          right.text&&div('cb-ref-observed',right.text.slice(0,100)),
          controls(small('上一帧',()=>look(zoom-1),!zoom),small('下一帧',()=>look(zoom+1),zoom===study.frames.length-1),span('cb-grow'),
            small(left?'取消固定':'固定左帧',()=>{fix(left?null:zoom);if(!left)look(zoom===study.frames.length-1?zoom-1:zoom+1)}),
            left&&sid&&zoom!==pin&&main('用这两帧提问',()=>{focus(`${seconds(left.at)} ↔ ${seconds(right.at)}`);view('brief')})))
      }
      function report(){
        return group(div('cb-local-scroll',div('cb-local-form cb-ref-form',
          div('cb-line',note((mode==='director'?'导演判断':'本机初判')+' · '+seconds(study.duration)),
            study.director&&small(mode==='local'?'看导演判断':'看本机初判',()=>pick(mode==='local'?'director':'local'))),
          h('strong',{className:'cb-ref-thesis'},plan.thesis),
          compare(),
          h('details',null,h('summary',null,t('分析依据')),div('cb-ref-test',plan.test),
            plan.style?.length>0&&div('cb-ref-observed',plan.style.join(' ')),
            div('cb-ref-meta',note([study.ocr?'文字可能识错':'未识别字幕',study.audio?'未分析声音':'无音轨','不是流量归因'].join(' · ')))),
          plan.beats.map((b,i)=>h('section',{className:'cb-ref-beat',key:i},
            preview(study.frames[b.frame],b.frame),div('cb-ref-copy',
              div('cb-line',h('b',null,b.role),span('cb-clock',seconds(b.start)+' – '+seconds(plan.beats[i+1]?.start??study.duration))),
              div('cb-ref-observed',b.evidence),h('details',null,h('summary',null,t('拍法')),div('',b.why),div('cb-ref-change',b.adapt),
              b.heading&&div('cb-ref-observed',b.heading+' · '+b.detail))))),
          h('details',null,h('summary',null,t('全部取样')+' · '+study.frames.length),study.caption&&div('cb-ref-observed',study.caption),
            div('cb-ref-all',study.frames.map(preview))))),
          controls(sid?(canMake||canVoice?small:main)('交给导演',()=>{focus('');view('brief')}):(canMake||canVoice?small:main)('找导演',()=>{close();connect?.()},!connect),
            span('cb-grow'),canMake&&(canVoice?small:main)('无声试拍',()=>view('make')),canVoice&&main('跟口播拍',()=>view('voice'))))
      }
      function briefing(){return group(
        focusPair&&div('cb-ref-observed',focusPair),
        h('textarea',{value:brief,maxLength:560,rows:4,'aria-label':t('交给导演'),placeholder:t(focusPair?'对比这两帧的构图、光色和节奏':'想借鉴的画面、动作或节奏'),onChange:e=>describe(e.target.value)}),
        note('发送后，模型会收到取样和文字，可能计费。'),
        controls(span('cb-grow'),main('加入待发',draft,!brief.trim())))}
      const pic=study?.frames[zoom]
      const compact=!pic&&stage!=='report',prev=!!(pic||stage==='brief'||stage==='source'&&study||keys)
      const title=keys?'TikHub API Key':stage==='brief'?'交给导演':'拆参考'
      return h('section',{className:'cb-series cb-local cb-reference'+(compact?' cb-ref-compact':''),ref:root,role:'dialog','aria-label':t(title),'data-cb-guard':busy?'busy':brief.trim()?'dirty':undefined,tabIndex:-1,onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation();if(e.key==='Escape'&&!e.isComposing)back()
        if(e.key==='Tab'){
          const focusable=[...e.currentTarget.querySelectorAll('input:not([hidden]),textarea,button,summary')].filter(x=>!x.disabled&&x.getClientRects().length)
          const first=focusable[0],last=focusable.at(-1)
          if(!first||e.target===e.currentTarget||e.target===(e.shiftKey?first:last)){e.preventDefault();(e.shiftKey?last:first)?.focus()}
        }
      }},div(compact?'cb-ref-window cb-ref-form':'cb-ref-full',div('cb-line',tool(prev?'back':'close',prev?'返回':'关闭',back,{disabled:busy}),h('strong',null,t(pic&&pin!==null?'两帧对照':title)),span('cb-grow'),
          stage==='report'&&!pic&&small('换参考',()=>view('source')),
          stage==='source'&&!keys&&tool('settings','链接设置',settings,{disabled:busy||!data})),
        pic?inspectFrames():
          stage==='loading'?note('正在读取…'):stage==='source'?source():stage==='brief'?briefing():report()))
    }
