    // ------------------------------------------------------------------ 高阶功能: what needs a big program of its own
    // Named by what he gets, never by the program. Off until he turns it on; the size stands there before he presses, so
    // the press itself is the yes. The host downloads (host/extras.js); this only shows how far it is.
    const EXTRAS={blender:{name:'产品镜头不走样',what:'瓶子、包装、标签照真实的样子做，标签上的字不会变。',program:'Blender'}}
    const extrasWords={'高阶功能':'Advanced','产品镜头不走样':'True-to-life product shots','瓶子、包装、标签照真实的样子做，标签上的字不会变。':'Bottles, boxes and labels made to their real shape; the words on a label do not change.',
      '要下载 {p}，约 {a} 兆，装好占 {b} 兆':'Downloads {p}, about {a} MB; takes {b} MB once installed','用这台电脑上原有的 {p}':'Uses the {p} already on this computer','{p} 已经下好，再打开不用重下':'{p} is here already; turning it on again downloads nothing',
      '已下载 {a} / {b} 兆，可以先关掉这里':'{a} of {b} MB downloaded. You can close this','下好了，正在装':'Downloaded, installing now','能用了，导演会在合适的镜头里用':'Ready. The director uses it where it fits',
      '接着下':'Continue','再试一次':'Try again','删掉，腾出 {b} 兆':'Delete, free {b} MB','没改成，再按一次':'Not changed. Press again',
      '没下完，多半是网络断了。接着下，会从断的地方继续。':'Not finished: the network probably dropped. It goes on from where it stopped.','上次没下完。接着下，会从断的地方继续。':'It was not finished last time. It goes on from where it stopped.',
      '下回来的文件不对，没有装。再下一次。':'The downloaded file was wrong and was not installed. Download it again.','磁盘放不下，要空出约 1.6 GB。':'Not enough space on the disk: about 1.6 GB is needed.',
      '装好了，但在这台电脑上打不开。':'Installed, but it does not open on this computer.','只有 M 系列芯片的 Mac 能自动装。':'Only a Mac with an M-series chip can install it by itself.','没装成，再试一次。':'Not installed. Try again.'}
    Object.assign(en,extrasWords)
    Object.assign(zh,Object.fromEntries(Object.keys(extrasWords).map(k=>[k,k])))
    const extrasMB=n=>Math.round(n/1e7)*10
    // The line under the name: one sentence for where it stands.
    function extrasLine(x,program){
      const fill=(s,a)=>t(s).replace('{p}',program).replace('{a}',a).replace('{b}',extrasMB(x.disk))
      if(x.state==='getting')return x.step==='install'?t('下好了，正在装'):t('已下载 {a} / {b} 兆，可以先关掉这里').replace('{a}',Math.round(x.got/1e6)).replace('{b}',extrasMB(x.size))
      if(x.state==='stopped')return modelsWord(x.say)
      if(x.state==='ready')return t('能用了，导演会在合适的镜头里用')
      return x.own?fill('用这台电脑上原有的 {p}'):x.installed?fill('{p} 已经下好，再打开不用重下'):fill('要下载 {p}，约 {a} 兆，装好占 {b} 兆',extrasMB(x.size))
    }
    function Extras(){
      const [rows,put]=useState(null),[busy,work]=useState(false),[issue,fail]=useState('')
      const live=useRef(true),getting=!!rows?.some(x=>x.state==='getting')
      const take=d=>{if(live.current&&Array.isArray(d?.extras))put(d.extras)}
      useEffect(()=>{live.current=true;request('extras').then(take,()=>{});return ()=>{live.current=false}},[])
      useEffect(()=>{
        if(!getting)return
        const timer=setInterval(()=>request('extras').then(take,()=>{}),1000)
        return ()=>clearInterval(timer)
      },[getting])
      async function press(path,body){
        if(busy)return
        work(true);fail('')
        try{take(await post(path,body))}catch{if(live.current)fail(t('没改成，再按一次'))}
        if(live.current)work(false)
      }
      const known=(rows||[]).filter(x=>EXTRAS[x.id])
      if(!known.length)return null
      return group(h('h3',{className:'cb-models-label'},t('高阶功能')),
        div('cb-models-group',known.map(x=>{
          const {name,what,program}=EXTRAS[x.id]
          return h('div',{key:x.id,className:'cb-extra '+x.state},
            div('cb-extra-words',h('b',{id:'cb-extra-'+x.id},t(name)),h('p',null,t(what)),
              h('p',{className:'cb-extra-line',role:'status'},extrasLine(x,program)),
              x.state==='getting'&&h('i',{className:'cb-extra-bar'+(x.step==='install'?' on':''),'aria-hidden':true},h('i',{style:{width:Math.min(100,100*x.got/x.size)+'%'}})),
              issue&&h('p',{className:'cb-models-issue',role:'alert'},issue),
              x.state==='stopped'&&x.again!==false&&btn(t(/接着下/.test(x.say)?'接着下':'再试一次'),()=>press('extras.set',{id:x.id,on:true}),'cb-models-act',{disabled:busy}),
              x.state==='off'&&x.installed&&btn(t('删掉，腾出 {b} 兆').replace('{b}',extrasMB(x.disk)),()=>press('extras.remove',{id:x.id}),'cb-models-act',{disabled:busy})),
            h('button',{type:'button',role:'switch','aria-checked':x.on,'aria-labelledby':'cb-extra-'+x.id,className:'cb-extra-switch',disabled:busy,onClick:()=>press('extras.set',{id:x.id,on:!x.on})},h('i',{'aria-hidden':true})))
        })))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-extra{display:flex;align-items:flex-start;gap:16px;padding:14px 16px}
 .cb-extra-words{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px}
 .cb-extra b{font-size:14px;line-height:20px;font-weight:600}
 .cb-extra p{margin:0;color:var(--sub);font-size:14px;line-height:20px;user-select:text}
 .cb-extra .cb-extra-line{color:var(--dim);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-extra.ready .cb-extra-line{color:#45E08A}
 .cb-extra.stopped .cb-extra-line{color:var(--pink)}
 .cb-extra .cb-models-act{margin-top:8px}
 .cb-extra-bar{display:block;width:100%;max-width:360px;height:4px;margin-top:8px;border-radius:2px;background:var(--raise-2);overflow:hidden}
 .cb-extra-bar i{display:block;height:100%;border-radius:2px;background:var(--ink);transition:width .9s linear}
 /* the switch: 44 high to press, the track inside it */
 .cb-extra .cb-extra-switch{flex:none;display:grid;place-items:center;width:56px;min-width:56px;height:44px;margin:-12px -6px 0 0;padding:0;border:0;background:none}
 .cb-extra .cb-extra-switch:hover{background:none}
 .cb-extra-switch>i{position:relative;display:block;width:44px;height:26px;border-radius:13px;background:var(--raise-2);box-shadow:inset 0 0 0 1px var(--hair);transition:background .16s}
 .cb-extra-switch>i::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:var(--ink);transition:transform .16s}
 .cb-extra-switch[aria-checked=true]>i{background:#45E08A}
 .cb-extra-switch[aria-checked=true]>i::after{transform:translateX(18px);background:#0B0B0D}
 .cb-extra-switch:disabled{opacity:.6}
 @media(prefers-reduced-motion:reduce){.cb-extra-bar i,.cb-extra-switch>i,.cb-extra-switch>i::after{transition:none}}
}
`)
