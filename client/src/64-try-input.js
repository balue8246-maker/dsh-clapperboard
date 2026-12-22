    const tryInputWords={
      '放进两三段视频':'Put in two or three clips','再放一段就能挑':'Add one more clip to start picking','选视频':'Choose clips','再放一段':'Add a clip',
      '用《纸飞机》样片试试':'Try the Paper Plane clips',
      '拍法名称':'Look name','拍法 {n}':'Look {n}',
      '保存拍法':'Save look','只保存剪点和每段的选择，不含素材。':'Save cut points and clip choices only, without media.',
      '已存满 24 种拍法':'All 24 looks are in use','查找拍法':'Find a look','没有匹配的拍法':'No matching looks',
      '套用拍法':'Apply look','套用':'Apply'
    }
    Object.assign(en,tryInputWords)
    Object.assign(zh,Object.fromEntries(Object.keys(tryInputWords).map(k=>[k,k])))
    const TRY_FILES='.mp4,.mov,video/mp4,video/quicktime'

    // Before there are two clips there is nothing to pick from: the clip he has, and the one button that adds the rest.
    function TryStart({urls,add,busy,demo}){
      const files=useRef(),have=urls.filter(Boolean)
      return div('cb-try-start',h('strong',null,t(have.length?'再放一段就能挑':'放进两三段视频')),
        have.map(src=>h('video',{key:src,src,preload:'metadata',playsInline:true,muted:true,'aria-hidden':true})),
        btn(t(have.length?'再放一段':'选视频'),()=>files.current.click(),'cb-primary',{disabled:busy}),
        h('input',{ref:files,hidden:true,type:'file',multiple:true,accept:TRY_FILES,disabled:busy,'aria-label':t('选视频'),
          onChange:e=>{const list=[...e.target.files];e.target.value='';add(list)}}),
        demo&&btn(t('用《纸飞机》样片试试'),demo,'cb-try-quiet',{disabled:busy}))
    }

    function TryLooks({looks,apply,save,busy,name,rename}){
      const [query,search]=useState('')
      // Only clear the draft when a saved look arrives. An unsuccessful save leaves it editable.
      useEffect(()=>{search('')},[looks.length])
      const full=looks.length>=24,searchable=looks.length>10
      const shown=searchable?looks.filter(look=>match(look.title,query)):looks
      let n=looks.length+1,fallback=t('拍法 {n}').replace('{n}',n)
      while(looks.some(look=>look.title===fallback))fallback=t('拍法 {n}').replace('{n}',++n)
      function store(){if(!busy&&!full)save(name.trim()||fallback)}
      function row(look){
        const letters=look.picks.map(i=>'ABC'[i])
        const label=t('套用拍法')+' · '+look.title+' · '+letters.join(' ')
        return btn(group(cut(look.title),h('span',{className:'cb-try-look-strip','aria-hidden':true},
          letters.map((letter,i)=>h('span',{key:i,style:{flexGrow:look.cuts[i+1]-look.cuts[i]}},letter))),
          span('cb-try-look-apply',t('套用'))),()=>apply(look),'cb-try-look-row',{key:look.id,title:label,'aria-label':label,disabled:busy})
      }
      const hint=t('只保存剪点和每段的选择，不含素材。')
      return div('cb-try-look',full?span('cb-local-hint',t('已存满 24 种拍法')):
        save&&div('cb-try-look-save',h('input',{type:'text',value:name,placeholder:fallback,maxLength:40,'aria-label':t('拍法名称'),disabled:busy,
          onChange:e=>rename(e.target.value.replace(/[\x00-\x1f\x7f-\x9f]/g,'')),onKeyDown:e=>{
            if(e.key==='Enter'&&!e.nativeEvent?.isComposing&&!e.repeat){e.preventDefault();store()}
          }}),btn(t('保存拍法'),store,'cb-try-quiet',{title:hint,'aria-description':hint,disabled:busy})),
        searchable&&h('input',{type:'search',value:query,disabled:busy,'aria-label':t('查找拍法'),placeholder:t('查找拍法'),onChange:e=>search(e.target.value)}),
        shown.map(row),searchable&&!shown.length&&span('cb-local-hint',t('没有匹配的拍法')))
    }

    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-try-start{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:16px}
 .cb-try-start strong{font-size:22px;line-height:28px;font-weight:600;text-align:center}
 .cb-try-start video{display:block;max-width:100%;height:min(40cqh,240px);border-radius:12px;background:var(--well);object-fit:contain}
 .cb-try .cb-try-quiet{padding:0 12px;font-size:14px;font-weight:500;color:var(--sub);white-space:nowrap}
 .cb-try .cb-try-quiet:not(:disabled):hover{color:var(--ink)}
 .cb-try-look{display:grid;gap:4px}
 .cb-try-look-save{display:flex;align-items:center;gap:8px}
 .cb-try-look-save button,.cb-try-look-apply{flex:none;white-space:nowrap}
 .cb-try-look .cb-try-look-save input{flex:1;margin:0;font-size:14px;background:var(--well)}
 .cb-try-look input::placeholder{color:var(--sub)}
 .cb-try-look button.cb-try-look-row{display:flex;width:100%;gap:8px;padding:0 8px;text-align:left;font-size:14px}
 .cb-try-look-row .cut{flex:1}
 .cb-try-look-apply{color:var(--sub);font-size:13px}
 .cb-try-look-strip{display:flex;flex:none;width:112px;gap:2px;font-size:13px;color:var(--sub)}
 .cb-try-look-strip>span{flex-basis:0;min-width:12px;line-height:20px;background:var(--raise-2);text-align:center;border-radius:4px}
}
`)
