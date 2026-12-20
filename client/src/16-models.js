    // ------------------------------------------------------------------ 模型: what the director can make with, and the keys
    // The director draws and films through other companies' models; on a new machine there is no key for any of them and
    // nothing on screen said so. GET models (CONTRACT §7) is read in one place here and shown in three: the dot on the
    // rail's 模型, the 「准备好了吗」 list of the first screen (17-guide.js) and the panel below.
    // A key's value goes from its input to the host once and is gone: the input is not a controlled one (no React
    // state holds the value), it is emptied the moment the host has answered, and nothing here logs or stores it.
    // <pure:models>
    // The tools no film can be made without (host/models.js counts the same three as missing in its summary).
    const MODELS_TOOLS_MUST=['uv','ffmpeg','text']
    // The answer as rows: what he cannot do without first (abilities in the host's order, then the tools), the rest after.
    // Without uv the host cannot check anything and answers every ability as missing: those are `unknown` here, and uv
    // is the one thing lacking. `lack` counts the rows he must have that are missing; `ready` never says more than the host.
    function modelsChecklist(data){
      if(!data||!Array.isArray(data.abilities))return null
      const local=data.local||[],uv=local.find(l=>l.id==='uv')
      const blind=!!uv&&!uv.ok&&!local.some(l=>l.id!=='uv')
      const rows=[...data.abilities.map(a=>{
        const state=blind?'unknown':['ok','partial','denied'].includes(a.state)?a.state:'missing'
        // switchTo (fx-route): this machine's own config sends the ability to a service that cannot be used now, and another can.
        return {kind:'ability',id:a.id,name:a.name,must:!!a.must,via:a.via||null,state,say:state==='missing'||state==='denied'?a.lacking||'':'',
          to:state==='missing'&&a.switchTo?.adapter?{adapter:a.switchTo.adapter,name:a.switchTo.name||''}:null}
      }),...local.map(l=>({kind:'tool',id:l.id,name:l.name,must:MODELS_TOOLS_MUST.includes(l.id),via:null,state:l.ok?'ok':'missing',say:l.ok?'':l.say||''}))]
      const must=rows.filter(r=>r.must),more=rows.filter(r=>!r.must)
      const lack=must.filter(r=>r.state==='missing'||r.state==='denied').length
      // unsupported: the host's one sentence when this build cannot run on this machine at all (never ready then).
      const unsupported=typeof data.unsupported==='string'?data.unsupported:''
      return {blind,must,more,lack,unsupported,ready:data.ready===true&&lack===0&&!unsupported}
    }
    // What still stands between him and a film, as the steps he takes: one key to fill (every ability he must have that
    // is simply missing: one key gives them), each ability that only needs sending to another service (one press), each
    // ability a key was refused for, each tool he has to install.
    // The names in these steps are exactly the rows counted in `lack`.
    function modelsNeeds(list){
      if(!list)return []
      const lacking=list.must.filter(r=>r.state==='missing'||r.state==='denied')
      const gone=lacking.filter(r=>r.kind==='ability'&&r.state==='missing'&&!r.to),turn=lacking.filter(r=>r.kind==='ability'&&r.state==='missing'&&r.to)
      return [...(gone.length?[{kind:'key',ids:gone.map(r=>r.id),names:gone.map(r=>r.name),say:'',via:null}]:[]),
        ...turn.map(r=>({kind:'route',ids:[r.id],names:[r.name],say:r.say,via:null,to:r.to})),
        ...lacking.filter(r=>r.state==='denied').map(r=>({kind:'denied',ids:[r.id],names:[r.name],say:r.say,via:r.via})),
        ...lacking.filter(r=>r.kind==='tool').map(r=>({kind:'tool',ids:[r.id],names:[r.name],say:r.say,via:null}))]
    }
    // The one service he has to open now: the one whose key was refused; else the one a single key of which gives the
    // most of what is missing (the host's order on a tie). null: nothing to fill (all there, or only a tool is missing).
    function modelsFocus(data,list){
      const needs=modelsNeeds(list),firms=(data?.providers||[]).filter(p=>!p.blocked)
      const denied=needs.find(n=>n.kind==='denied'&&firms.some(p=>p.id===n.via))
      if(denied)return denied.via
      const key=needs.find(n=>n.kind==='key')
      if(!key)return null
      const gives=p=>key.ids.filter(id=>(p.gives||[]).includes(id)).length
      const best=firms.reduce((top,p)=>gives(p)>(top?gives(top):0)?p:top,null)
      return best?best.id:null
    }
    // What went wrong, in his words. The codes are the host's (CONTRACT §7).
    function modelsSay(code){
      return ({
        bad_value:'这不像一把密钥：要完整的一行，中间不能有换行。请重新粘贴。',
        no_key:'这一家还没有密钥，先填一把再测。',
        no_endpoint:'请先在启动 DSH 的环境中把 MOPASS_BASE_URL 设为可信的 HTTPS 网关地址（不带路径），再重启 DSH。',
        uv_missing:'这台电脑还没装 uv，现在测不了。装法在下面「这台电脑上的工具」里。',
        bad_var:'这一项现在存不了，刷新页面后再试。',
        no_provider:'没找到这一家，刷新页面后再试。',
        route_changed:'这台电脑的配置刚变过，已经重新查了一遍。',
        bad_route:'现在改不了，刷新页面后再试。',
        route_failed:'没改成，过一会儿再试。'
      })[code]||'没成功，过一会儿再试。'
    }
    // </pure:models>
    for(const [key,value] of Object.entries({
      [modelsSay('no_endpoint')]:'Set MOPASS_BASE_URL to a trusted HTTPS gateway origin (no path) in the environment that launches DSH, then restart DSH.',
      '未配置网关':'Gateway unavailable','已连接':'Connected',
      '已读取模型列表，未验证生成功能。':'Model list received. Generation access has not been verified.',
      '只填此网关的密钥。保存后会向网关查询模型列表。':'Only enter keys for this gateway. Saving requests its model list.'
    })){zh[key]=key;en[key]=value}
    // The host's own sentences (names, what is lacking, how to install) come in Chinese; the ones in the English table
    // are translated, any other is shown as it came.
    const modelsWord=s=>s&&Object.hasOwn(en,s)?t(s):s
    function modelsWhere(s){
      const m=/^去 (\S+) 申请密钥。$/.exec(s||'')
      if(!m)return modelsWord(s)
      const [a,b]=t('去 {u} 申请密钥。').split('{u}')
      return group(a,h('a',{href:m[1],target:'_blank',rel:'noreferrer noopener',className:'cb-models-link'},m[1].replace(/^https?:\/\//,'')),b)
    }
    const modelsHub={data:undefined,error:null,busy:null,subs:new Set()}
    function modelsPut(data,error){
      modelsHub.data=data;modelsHub.error=error||null
      modelsHub.subs.forEach(fn=>fn())
    }
    function modelsLoad(){
      if(!modelsHub.busy)modelsHub.busy=request('models').then(d=>modelsPut(d),e=>modelsPut(modelsHub.data,e)).finally(()=>{modelsHub.busy=null})
      return modelsHub.busy
    }
    function useModels(){
      const [,refresh]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        modelsHub.subs.add(refresh)
        if(modelsHub.data===undefined&&!modelsHub.error)modelsLoad()
        return ()=>{modelsHub.subs.delete(refresh)}
      },[])
      return {data:modelsHub.data,error:modelsHub.error,list:modelsChecklist(modelsHub.data)}
    }
    // 测一下 can take most of a minute (the host asks the company). It is asked with its own fetch so 「不等了」 can let go.
    async function modelsTest(provider,signal){
      const r=await fetch(url('models.test'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider}),signal})
      const data=await r.json()
      if(!r.ok||data?.error)throw Object.assign(new Error(data?.error||r.status),{code:data?.error})
      return data
    }
    const MODELS_STATE={partial:'部分',denied:'被拒',missing:'还没有',unknown:'还查不了'}
    const modelsMark=state=>h('i',{className:'cb-models-mark '+state,'aria-hidden':true},
      state==='denied'?'!':state==='ok'&&h('svg',{viewBox:'0 0 24 24',width:14,height:14,fill:'none',stroke:'currentColor',strokeWidth:3,strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:paths.check})))
    // The sentence the host gives for a refused key points at 「模型」; inside the panel that is 「下面」.
    const modelsHere=say=>say.replace('或在「模型」里另填','或在下面另填').replace(' in Models.',' below.')
    // The one line both screens and the empty film say: can he make a film on this machine, and if not how far off.
    function modelsTitle(list){
      const n=modelsNeeds(list).length
      return list.unsupported?t('这台电脑用不了'):list.ready?t('可以做片了'):n===1?t('还差一步'):n?t('还差 {n} 步').replace('{n}',n):t('还有东西没配好')
    }
    const modelsNames=list=>modelsNeeds(list).flatMap(n=>n.names).map(modelsWord).join(t('、'))
    // One row of the full list (on demand): its mark and its name. The state is the mark; a word only where the mark
    // cannot tell (partly, refused, missing and he needs it). What the lack of an optional one costs is said quietly.
    function ModelsRow({row,via}){
      const spare=row.state==='missing'&&!row.must,word=!spare&&MODELS_STATE[row.state]
      return div('cb-models-row '+row.state+(spare?' spare':''),modelsMark(row.state),h('span',{className:'cb-models-name',title:via?t('走 {p}').replace('{p}',via):undefined},modelsWord(row.name)),
        span('cb-models-state',row.state==='ok'?h('span',{className:'cb-sr'},t('有了')):word?t(word):''),
        row.say&&row.state!=='denied'&&span('cb-models-say',modelsWord(row.say)))
    }
    // 「改用 Mopass」: one press sends the ability to the service that works (POST models.route, fx-route).
    function ModelsSwitch({need}){
      const [busy,work]=useState(false),[issue,fail]=useState('')
      async function go(){
        if(busy)return
        work(true);fail('')
        try{modelsPut(await post('models.route',{cap:need.ids[0],adapter:need.to.adapter}))}
        catch(e){if(e.code==='route_changed')await modelsLoad();fail(modelsSay(e.code))}
        work(false)
      }
      return group(btn(t('改用 {name}').replace('{name}',need.to.name),go,'cb-models-act cb-models-go',{disabled:busy}),issue&&h('span',{className:'cb-models-issue',role:'alert'},t(issue)))
    }
    // The top of the panel: the answer, and for each thing still lacking its name and the one thing to do about it.
    function ModelsVerdict({list}){
      const needs=modelsNeeds(list)
      if(list.unsupported)return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsTitle(list)),h('p',null,modelsWord(list.unsupported))))
      if(list.ready)return h('div',{className:'cb-models-verdict ok',role:'status'},modelsMark('ok'),h('h3',null,modelsTitle(list)))
      return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsTitle(list)),
        needs.length?needs.map(n=>h('p',{key:n.ids.join()},h('b',null,n.names.map(modelsWord).join(t('、'))),
          n.kind==='key'?t('在下面填一把密钥，导演才做得出画面。'):n.kind==='denied'?modelsHere(modelsWord(n.say)):modelsWord(n.say),
          n.kind==='route'&&h(ModelsSwitch,{need:n}),
          n.kind==='tool'&&list.blind&&span('cb-models-aside',t('装好之前查不了哪些能做；密钥可以先填。')))):
          h('p',null,t('导演可能做不出画面。'),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act'))))
    }
    // `more`: one more quiet action on the row of a key that is there (测一下).
    function ModelsKey({k,sole,afterSave,more,removeOnly}){
      const [mode,set]=useState(''),[busy,work]=useState(false),[issue,fail]=useState(''),field=useRef()
      const fixed=k.from==='env'||k.from==='file',open=!fixed&&(!k.set||mode==='edit')
      async function send(value){
        if(busy)return
        work(true);fail('')
        try{
          modelsPut(await post('models.key',{var:k.var,value}))
          set('')
          if(value)afterSave()
        }catch(e){fail(modelsSay(e.code))}
        // Whatever the host said, the value does not stay on the page.
        if(field.current)field.current.value=''
        work(false)
      }
      function save(){
        const value=field.current?.value||''
        if(!value.trim()){field.current?.focus();return}
        send(value)
      }
      // The one key of a service needs no name of its own (the row above is its name); a key for one thing has one.
      const title=k.var==='MOPASS_IMAGE_AUTH'?t('出图专用密钥'):k.var==='MOPASS_VIDEO_AUTH'?t('视频专用密钥'):sole?'':k.var
      return h('div',{className:'cb-models-key',title:k.var},title&&span('cb-models-keyname',title),
        fixed?group(span('cb-models-had dim',t('不是在这里填的，这里不能换、不能删。')),span('cb-grow'),more):
        open&&!removeOnly?group(
          h('input',{ref:field,type:'password',className:'cb-models-input',autoComplete:'off',spellCheck:false,autoCapitalize:'off',autoCorrect:'off','data-1p-ignore':true,'data-lpignore':'true',
            autoFocus:mode==='edit','aria-label':t('密钥')+' '+k.var,placeholder:t('把密钥粘贴到这里'),disabled:busy,
            // Esc: out of 换一把; else it empties a field with something in it; on an empty field it is the panel's (closes it).
            onKeyDown:e=>{
              if(e.key!=='Escape'){e.stopPropagation();if(e.key==='Enter')save();return}
              if(mode==='edit'){e.stopPropagation();e.target.value='';set('')}
              else if(e.target.value){e.stopPropagation();e.target.value=''}
            }}),
          btn(t(busy?'正在存':'保存'),save,'cb-models-act cb-models-save',{disabled:busy}),
          mode==='edit'&&btn(t('取消'),()=>{if(field.current)field.current.value='';set('');fail('')},'cb-models-act',{disabled:busy})):
        mode==='del'?group(span('cb-models-had',t('删掉这把密钥？')),span('cb-grow'),
          btn(t(busy?'正在删':'删掉'),()=>send(''),'cb-models-act cb-models-danger',{disabled:busy}),btn(t('不删'),()=>set(''),'cb-models-act',{disabled:busy})):
        group(span('cb-models-had',t('已填')+(k.at?' · '+stamp(k.at):'')),span('cb-grow'),more,
          !removeOnly&&btn(t('换一把'),()=>{fail('');set('edit')},'cb-models-act'),btn(t('删掉'),()=>{fail('');set('del')},'cb-models-act')),
        issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue)))
    }
    // What a service is for, in a word or two: enough to tell the rows apart.
    const MODELS_KINDS=[['img.','出图'],['vid.','视频'],['aud.music','配乐'],['aud.sfx','音效'],['aud.tts','配音'],['asr','转文字']]
    const modelsKinds=gives=>MODELS_KINDS.filter(([id])=>gives.some(g=>g.startsWith(id))).map(([,word])=>t(word)).join(' · ')
    // Answers of 测一下 that are not a verdict on the key (no free check, no network): said quietly, the key is not marked bad.
    const MODELS_SOFT=['这家不提供免费检查，暂时不能确认密钥能不能用。','没连上，请检查网络后再试。','对方暂时没法确认，请稍后再试。','出图：暂时无法确认。']
    // One service: a row (its name, what it is for, its state in a word). Pressed, it opens in place: the key, and what
    // can be done with it. The one he has to act on is open already.
    function ModelsProvider({p,focus,denied}){
      const [testing,run]=useState(null),[issue,fail]=useState('')
      const has=p.keys.some(k=>k.set),mine=p.keys.some(k=>k.set&&k.from==='panel')
      // The main key is accepted by all routes, but may lack model permissions.
      const main=p.keys.find(k=>k.main),rest=main?p.keys.filter(k=>k!==main):[]
      const refused=k=>{
        const prefix=k.var==='MOPASS_IMAGE_AUTH'?'img.':k.var==='MOPASS_VIDEO_AUTH'?'vid.':null
        return !!prefix&&denied.some(r=>r.id.startsWith(prefix))
      }
      const said=issue?{ok:false,say:issue}:p.tested,hard=!!said&&!said.ok&&!MODELS_SOFT.includes(said.say)
      const [open,show]=useState(()=>focus||denied.length>0||hard)
      // The keys for one thing only: the one that answers a refusal and the ones already filled show; the others wait.
      const near=rest.filter(k=>refused(k)||k.set),far=rest.filter(k=>!near.includes(k))
      const [apart,spread]=useState(false)
      useEffect(()=>{if(denied.length||focus||hard)show(true)},[denied.length,focus,hard])
      const keyRow=k=>h(ModelsKey,{key:k.var,k,afterSave:test})
      useEffect(()=>()=>testing?.abort(),[testing])
      async function test(){
        const stop=new AbortController()
        run(stop);fail('')
        try{
          await modelsTest(p.id,stop.signal)
          if(!stop.signal.aborted)await modelsLoad()
        }catch(e){if(stop.signal.aborted)return;fail(modelsSay(e.code));if(e.code==='no_endpoint')await modelsLoad()}
        run(now=>now===stop?null:now)
      }
      const gateway=p.id==='mopass'
      const [tone,word]=p.blocked?['none',t(p.blocked==='no_endpoint'?'未配置网关':'还查不了')]:testing?['wait',t('正在测')]:denied.length?['no',t('{a}没开通').replace('{a}',denied.map(r=>modelsWord(r.name)).join(t('、')))]:
        hard?['no',t('没通过')]:said?.ok?['ok',t(gateway?'已连接':'能用')]:has?['',t(mine?'已填':'这台机器上已经有了')]:['none',t('没填')]
      // 测一下 sits on the main key's own row (with 换一把 and 删掉) when that key is there; else under the keys.
      const onRow=!!main&&main.set,why=!!said&&!said.ok&&!denied.length
      const tryIt=!testing&&btn(t('测一下'),test,'cb-models-act cb-models-try',{title:t(gateway?'只填此网关的密钥。保存后会向网关查询模型列表。':'只问一下密钥能不能用，不生成，不花钱')})
      return div('cb-models-firm'+(open?' open':''),
        btn(group(h('b',null,p.name),span('cb-models-kinds',modelsKinds(p.gives)),span('cb-grow'),
          h('span',{className:'cb-models-status '+tone,role:'status'},testing&&h('i',{className:'cb-models-spin','aria-hidden':true}),word),icon(open?'down':'next')),
          ()=>show(!open),'cb-models-head',{'aria-expanded':open}),
        open&&p.blocked&&div('cb-models-body',div('cb-models-where',modelsWord(modelsSay(p.blocked))),
          p.keys.filter(k=>k.set&&k.from==='panel').map(k=>h(ModelsKey,{key:k.var,k,removeOnly:true}))),
        open&&!p.blocked&&div('cb-models-body',
          gateway&&div('cb-models-where',t('只填此网关的密钥。保存后会向网关查询模型列表。')),
          gateway&&said?.ok&&!testing&&div('cb-models-where',modelsWord(said.say)),
          main?h(ModelsKey,{key:main.var,k:main,sole:true,afterSave:test,more:onRow&&tryIt}):p.keys.map(keyRow),
          near.map(keyRow),
          !has&&p.where&&div('cb-models-where',modelsWhere(p.where)),
          // The other one-use keys: not while one of them is the thing he must fill (it is right above, by name), and
          // never under a name that reads like that one.
          far.length>0&&!denied.length&&btn(group(t('按用途分开填'),icon(apart?'down':'next')),()=>spread(!apart),'cb-models-apart',{'aria-expanded':apart,title:t('管理员给的是出图、视频各一把时，在这里分开填')}),
          apart&&!denied.length&&far.map(keyRow),
          // Under the keys only while there is something to say: the wait, or why it did not pass.
          // (A refusal is already said at the top and on this row's state: not a third time here.)
          testing?div('cb-models-test',span('cb-models-wait',t('正在问对方，可能要等半分钟')),span('cb-grow'),btn(t('不等了'),()=>{testing.abort();run(null)},'cb-models-act')):
            (has&&!onRow||why)&&div('cb-models-test',has&&!onRow&&tryIt,why&&h('span',{className:'cb-models-said '+(hard?'no':'soft'),role:'status'},modelsWord(said.say)))))
    }
    // The panel: a screen of its own over the films and the board (the director's column stays). Esc or × closes it.
    // Top to bottom: the answer; the services (the one to act on open, the rest a row each); what he must be told about
    // keys, once, where they are filled; and the whole list of abilities and tools for whoever asks.
    function ModelsPanel({close,back}){
      const {data,error,list}=useModels(),root=useRef(),[all,more]=useState(false)
      useEffect(()=>{modelsLoad();root.current?.focus()},[])
      useEsc(root,close)
      const firm=Object.fromEntries((data?.providers||[]).map(p=>[p.id,p.name]))
      const abilities=list?[...list.must,...list.more].filter(r=>r.kind==='ability'):[]
      const tools=list?[...list.must,...list.more].filter(r=>r.kind==='tool'):[]
      const focus=modelsFocus(data,list)
      return h('section',{ref:root,className:'cb-first-slab cb-models',tabIndex:-1,role:'dialog','aria-label':t('模型')},
        div('cb-first-head',back&&btn(group(icon('back'),t('返回')),back,'cb-first-back'),h('h2',null,t('模型')),span('cb-grow'),
          btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          !list&&(error?div('cb-models-none',span('',t('没查到这台电脑的情况。')),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act')):
            div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}),span('',t('正在检查这台电脑')))),
          list&&group(
            h(ModelsVerdict,{list}),
            h('h3',{className:'cb-models-label'},t('模型服务')),
            div('cb-models-group',data.providers.map(p=>h(ModelsProvider,{key:p.id,p,focus:p.id===focus,denied:abilities.filter(r=>r.via===p.id&&r.state==='denied')}))),
            h('p',{className:'cb-models-fine'},t('密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。出图、出视频和「测一下」时会发给对应的服务商，生成可能产生费用。')),
            div('cb-models-group'+(all?' open':''),
              btn(group(h('b',null,t('全部能力和工具')),span('cb-grow'),icon(all?'down':'next')),()=>more(!all),'cb-models-head',{'aria-expanded':all}),
              all&&div('cb-models-all',
                h('h4',null,t('导演能做什么')),abilities.map(r=>h(ModelsRow,{key:r.id,row:r,via:r.state!=='missing'&&r.state!=='unknown'&&r.via?firm[r.via]:null})),
                h('h4',null,t('这台电脑上的工具')),tools.map(r=>h(ModelsRow,{key:r.id,row:r}))))))))
    }
    STYLES.push(`
@keyframes cb-models-spin{to{transform:rotate(1turn)}}
@scope (.cb-page) to (.cb-chat > *){
 .cb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
 /* the answer */
 .cb-models-verdict{display:flex;align-items:flex-start;gap:12px;margin:8px 0 0;padding:14px 16px;border-radius:12px}
 .cb-models-verdict.ok{padding-left:2px;align-items:center}
 .cb-models-verdict.ask{background:color-mix(in srgb,var(--pink) 16%,var(--raise))}
 .cb-models-verdict .cb-models-mark{flex:none;width:24px;height:24px;margin-top:2px;font-size:15px;font-style:normal;font-weight:700}
 .cb-models-verdict.ok .cb-models-mark{margin-top:0}
 .cb-models-verdict h3{margin:0;font-size:20px;line-height:28px;font-weight:700;letter-spacing:.01em}
 .cb-models-needs{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
 .cb-models-needs p{margin:0;color:var(--sub);font-size:15px;line-height:23px;user-select:text}
 .cb-models-needs p b{margin-right:10px;color:var(--ink);font-weight:600}
 .cb-models-needs p .cb-models-act{margin:-4px 0 -4px 6px;vertical-align:middle}
 .cb-models-aside{display:block;color:var(--dim);font-size:13px;line-height:20px}
 /* the services, and the full list: rows in one raised block, a hair between */
 .cb-models h3.cb-models-label{margin:28px 2px 8px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-group{border-radius:12px;background:var(--raise);overflow:hidden}
 .cb-models-fine+.cb-models-group{margin-top:28px}
 .cb-models-firm+.cb-models-firm{box-shadow:0 -1px 0 var(--hair)}
 .cb-models .cb-models-head{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:0 12px 0 16px;border-radius:0;text-align:left;font-size:15px;line-height:22px;font-weight:400}
 .cb-models .cb-models-head:hover{background-color:color-mix(in oklab,var(--raise) 92%,var(--ink))}
 .cb-models-head b{font-weight:600}
 .cb-models-head>svg{flex:none;width:16px;height:16px;color:var(--dim)}
 .cb-models-kinds{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dim);font-size:13px}
 .cb-models-status{flex:none;display:flex;align-items:center;gap:6px;color:var(--sub);font-size:14px;white-space:nowrap}
 .cb-models-status.none{color:var(--dim)}
 .cb-models-status.ok{color:#45E08A}
 .cb-models-status.ok::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
 .cb-models-status.no{color:var(--pink);font-weight:600}
 .cb-models-body{display:flex;flex-direction:column;gap:4px;padding:0 12px 10px 16px}
 .cb-models-key{display:flex;align-items:center;flex-wrap:wrap;gap:0 4px;min-height:44px}
 .cb-models-keyname{flex:1 1 100%;margin-top:6px;color:var(--sub);font-size:13px;line-height:18px;font-weight:600}
 .cb-models .cb-models-apart{align-self:flex-start;min-height:44px;margin-left:-6px;padding:0 6px;gap:2px;color:var(--sub);font-size:13px;font-weight:500}
 .cb-models .cb-models-apart:hover{background-color:transparent;color:var(--ink)}
 .cb-models-apart svg{width:15px;height:15px}
 /* one set of controls: 36 high inside a 44 row, the same corner */
 .cb-models .cb-models-input{flex:1 1 180px;min-width:0;height:44px;margin-left:-4px;padding:0 12px;border:4px solid transparent;border-radius:14px;background:var(--well) padding-box;color:var(--ink);font-size:15px;
  box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-models .cb-models-input:focus{box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-models .cb-models-input::placeholder{color:var(--dim)}
 .cb-models-had{color:var(--ink);font-size:14px;line-height:20px}
 .cb-models-had.dim{color:var(--dim)}
 .cb-models .cb-models-act{flex:none;height:44px;min-width:0;padding:0 14px;border:4px solid transparent;border-radius:14px;background:var(--raise-2) padding-box;color:var(--ink);font-size:14px;font-weight:600;white-space:nowrap}
 .cb-models .cb-models-act:not(:disabled):hover{background:color-mix(in oklab,var(--raise-2) 82%,var(--ink)) padding-box}
 .cb-models-key .cb-models-act:last-child,.cb-models-test .cb-models-act:last-child{margin-right:-4px}
 /* the one main button of the panel: 保存, once there is something to save */
 .cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save,.cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save:hover{background:var(--ink) padding-box;color:var(--stage)}
 .cb-models .cb-models-go,.cb-models .cb-models-go:not(:disabled):hover{background:var(--ink) padding-box;color:var(--stage)}
 .cb-models-needs p .cb-models-go{display:flex;margin:6px 0 0 -4px}
 .cb-models .cb-models-danger{color:var(--pink)}
 .cb-models-issue{flex:1 1 100%;padding-bottom:6px;color:var(--pink);font-size:14px;line-height:20px}
 .cb-models-where{padding:2px 0 6px;color:var(--dim);font-size:13px;line-height:20px;user-select:text}
 .cb-models a.cb-models-link{display:inline;min-width:0;min-height:0;padding:0;border-radius:4px;color:var(--blue);font-weight:500;text-decoration:underline;text-underline-offset:3px;user-select:text}
 .cb-models a.cb-models-link:hover{background-color:transparent;color:var(--ink)}
 .cb-models-test{display:flex;align-items:center;flex-wrap:wrap;gap:0 8px;min-height:44px}
 .cb-models-test .cb-models-try:first-child{margin-left:-4px}
 .cb-models-wait{color:var(--dim);font-size:14px}
 .cb-models-said{flex:1 1 200px;font-size:14px;line-height:20px;color:var(--pink)}
 .cb-models-said.soft{color:var(--sub)}
 .cb-models-spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid var(--raise-2);border-top-color:var(--ink);animation:cb-models-spin .8s linear infinite}
 .cb-models-none{display:flex;align-items:center;gap:8px;min-height:56px;color:var(--sub)}
 .cb-models-fine{margin:10px 2px 0;color:var(--dim);font-size:13px;line-height:20px}
 /* the whole list, for whoever asks */
 .cb-models-all{padding:0 0 6px}
 .cb-models h4{margin:10px 16px 2px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-row{display:grid;grid-template-columns:20px minmax(0,auto) auto 1fr;align-items:center;column-gap:10px;min-height:40px;padding:4px 16px;font-size:15px;line-height:22px}
 .cb-models-state{color:var(--sub);font-size:14px}
 .cb-models-row:is(.missing,.denied):not(.spare) .cb-models-state{color:var(--pink);font-weight:600}
 .cb-models-row.spare .cb-models-name{color:var(--sub)}
 .cb-models-say{justify-self:end;text-align:right;color:var(--dim);font-size:13px;line-height:20px;user-select:text}
 @container (width < 560px){.cb-models-say{grid-column:2 / -1;justify-self:start;text-align:left}.cb-models-kinds{display:none}}
 .cb-models-mark{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--dim);color:#0B0B0D;font-style:normal}
 .cb-models-mark.ok{background:#45E08A;box-shadow:none}
 .cb-models-mark.partial{background:linear-gradient(90deg,#45E08A 50%,transparent 50%);box-shadow:inset 0 0 0 1.5px #45E08A}
 .cb-models-mark.denied{color:var(--pink);font-weight:700;box-shadow:inset 0 0 0 2px currentColor}
 .cb-models-row:not(.spare) .cb-models-mark.missing{box-shadow:inset 0 0 0 2px var(--pink)}
 @media(prefers-reduced-motion:reduce){.cb-models-spin{animation:none;border-top-color:var(--raise-2);border-right-color:var(--ink)}}
}
`)
