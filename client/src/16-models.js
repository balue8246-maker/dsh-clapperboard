    // ------------------------------------------------------------------ 模型: what the director can make with, and the keys
    // The director draws and films through other companies' models; on a new machine there is no key for any of them and
    // nothing on screen said so. GET models (CONTRACT §7) is read in one place here and shown in three: the dot on the
    // rail's 模型, the 「准备好了吗」 list of the first screen (17-guide.js) and the panel below.
    // A key's value goes from its input to the host once and is gone: the input is not a controlled one (no React
    // state holds the value), it is emptied the moment the host has answered, and nothing here logs or stores it.
    // <pure:models>
    // The tools no film can be made without (host/models.js counts the same three as missing in its summary).
    const MODELS_TOOLS_MUST=['uv','ffmpeg','text']
    // Answers of 测一下 that are not a verdict on the key (no free check, no network): said quietly, the key is not marked bad.
    const MODELS_SOFT=['这家不提供免费检查，暂时不能确认密钥能不能用。','没连上，请检查网络后再试。','对方暂时没法确认，请稍后再试。','出图：暂时无法确认。']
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
        // gaps: each route this machine was told to take, with the step it lacks (「密钥已经有了，还差网关地址」).
        return {kind:'ability',id:a.id,name:a.name,must:!!a.must,via:a.via||null,state,say:state==='missing'||state==='denied'?a.lacking||'':'',
          gaps:state==='missing'&&Array.isArray(a.gaps)?a.gaps:[],
          to:state==='missing'&&a.switchTo?.adapter?{adapter:a.switchTo.adapter,name:a.switchTo.name||'',...(a.switchTo.here&&{here:true})}:null}
      }),...local.map(l=>({kind:'tool',id:l.id,name:l.name,must:MODELS_TOOLS_MUST.includes(l.id),via:null,state:l.ok?'ok':'missing',say:l.ok?'':l.say||''}))]
      const must=rows.filter(r=>r.must),more=rows.filter(r=>!r.must)
      const lack=must.filter(r=>r.state==='missing'||r.state==='denied').length
      // unsupported: the host's one sentence when this build cannot run on this machine at all (never ready then).
      const unsupported=typeof data.unsupported==='string'?data.unsupported:''
      // doubt: a key is there, but the service a must-have goes through refused it (hard) or could not be asked. No tick then.
      const firm=(data.providers||[]).filter(p=>p.tested&&!p.tested.ok&&must.some(r=>r.kind==='ability'&&r.via===p.id))
      const no=firm.find(p=>!MODELS_SOFT.includes(p.tested.say)),doubt=firm.length?{name:(no||firm[0]).name,hard:!!no}:null
      return {blind,must,more,lack,unsupported,doubt,ready:data.ready===true&&lack===0&&!unsupported}
    }
    // The steps he takes right here, in the row of the service (an address, a key for it): those get 「去填」.
    const MODELS_FILL=['gateway','gateway_key','key_new','key_part','key_bad']
    // What still stands between him and a film, as the steps he takes: one key to fill (every ability he must have that
    // is simply missing: one key gives them), each step of its own (an address, a computer that is off: the
    // abilities that wait for the same one together), each ability that only needs sending to another service (one
    // press), each ability a key was refused for, each tool he has to install.
    // The names in these steps are exactly the rows counted in `lack`.
    function modelsNeeds(list){
      if(!list)return []
      const lacking=list.must.filter(r=>r.state==='missing'||r.state==='denied')
      const away=lacking.filter(r=>r.kind==='ability'&&r.state==='missing'),turn=away.filter(r=>r.to)
      const step=r=>!r.to&&r.gaps.length>0&&r.gaps[0].step!=='key',gone=away.filter(r=>!r.to&&!step(r))
      const stuck=[...new Set(away.filter(step).map(r=>r.say))].map(say=>away.filter(r=>step(r)&&r.say===say))
      return [...stuck.map(rs=>({kind:'step',ids:rs.map(r=>r.id),names:rs.map(r=>r.name),say:rs[0].say,via:rs[0].gaps[0].provider||null,gaps:rs[0].gaps,fill:MODELS_FILL.includes(rs[0].gaps[0].step)})),
        ...(gone.length?[{kind:'key',ids:gone.map(r=>r.id),names:gone.map(r=>r.name),say:'',via:gone.flatMap(r=>r.gaps)[0]?.provider||null}]:[]),
        ...turn.map(r=>({kind:'route',ids:[r.id],names:[r.name],say:r.say,via:null,to:r.to,gaps:r.gaps})),
        ...lacking.filter(r=>r.state==='denied').map(r=>({kind:'denied',ids:[r.id],names:[r.name],say:r.say,via:r.via})),
        ...lacking.filter(r=>r.kind==='tool').map(r=>({kind:'tool',ids:[r.id],names:[r.name],say:r.say,via:null}))]
    }
    // The one service he has to open now: the one whose key was refused; else the one that waits for its address; else the one this machine is told to use; else
    // the one a single key of which gives the most of what is missing (the host's order on a tie). null: nothing to fill
    // (all there, or what is missing is not filled here).
    function modelsFocus(data,list){
      const needs=modelsNeeds(list),all=data?.providers||[],firms=all.filter(p=>!p.blocked)
      const denied=needs.find(n=>n.kind==='denied'&&firms.some(p=>p.id===n.via))
      if(denied)return denied.via
      const step=needs.find(n=>n.fill&&all.some(p=>p.id===n.via))
      if(step)return step.via
      const key=needs.find(n=>n.kind==='key')
      if(!key)return null
      if(firms.some(p=>p.id===key.via))return key.via
      const gives=p=>key.ids.filter(id=>(p.gives||[]).includes(id)).length
      const best=firms.reduce((top,p)=>gives(p)>(top?gives(top):0)?p:top,null)
      return best?best.id:null
    }
    // What went wrong, in his words. The codes are the host's (CONTRACT §7).
    function modelsSay(code){
      return ({
        bad_value:'这不像一把密钥：要完整的一行，中间不能有换行。请重新粘贴。',
        no_key:'这一家还没有密钥，先填一把再测。',
        no_endpoint:'先填网关地址，再填密钥。',
        gateway_https:'只收 https 开头的地址。',
        gateway_path:'只填到域名为止，后面的部分去掉。',
        gateway_bad:'这不像一个网关地址，请重新粘贴。例子：https://gateway.example.com',
        gateway_private:'这个地址在内网，或者网上查不到，不能用。看看有没有打错。',
        gateway_lost:'查不到这个地址。看看有没有打错，网络通不通。',
        gateway_env:'启动应用时已经定好了地址，这里不能改。',
        gateway_moved:'网关地址刚在别处换过，这把没有存。看清上面的新地址，再填它的密钥。',
        uv_missing:'这台电脑还没装 uv，现在测不了。装法在下面「这台电脑上的工具」里。',
        bad_var:'这一项现在存不了，刷新页面后再试。',
        no_provider:'没找到这一家，刷新页面后再试。',
        route_changed:'这台电脑的配置刚变过，已经重新查了一遍。',
        bad_route:'现在改不了，刷新页面后再试。',
        bad_video_adapter:'找不到这个视频服务，请刷新后重新选择。',
        bad_video_model:'型号名限 160 个字符，只能用英文字母、数字和 . _ : @ / -。',
        video_failed:'视频模型没存好，请检查这台电脑的配置后再试。',
        route_failed:'没改成，过一会儿再试。'
      })[code]||'没成功，过一会儿再试。'
    }
    // </pure:models>
    for(const [key,value] of Object.entries({
      [modelsSay('bad_video_adapter')]:'Video service not found. Refresh and choose another one.',
      [modelsSay('bad_video_model')]:'Use up to 160 characters: letters A–Z or a–z, numbers and . _ : @ / - only.',
      [modelsSay('video_failed')]:'Could not save the video model. Check this computer’s configuration and try again.',
      '视频模型':'Video model','拍视频用哪家':'Video service','具体型号':'Model ID','需填密钥':'Key needed','去填密钥':'Add key',
      '恢复默认':'Restore default','已保存':'Saved','请在这台电脑上配置自定义服务的密钥。':'Set up the custom service key on this computer.',
      '已保存，当前仍在用 {p}。':'Saved. Still using {p}.',
      '输入型号名，如 doubao-seedance-2-6-261215、HappyWan、Bach-1.0-Pro':'Enter a model ID, e.g. doubao-seedance-2-6-261215, HappyWan or Bach-1.0-Pro',
      '切换后立即对新镜头生效，不用重启；也可以直接填新发布的型号名。':'Changes apply to new shots immediately, without restarting. You can also enter a newly released model ID.',
      [modelsSay('no_endpoint')]:'Add the gateway address first, then the key.',
      [modelsSay('gateway_https')]:'Only addresses that start with https are taken.',
      [modelsSay('gateway_path')]:'Stop at the domain: leave out what comes after it.',
      [modelsSay('gateway_bad')]:'This does not look like a gateway address. Paste it again. Example: https://gateway.example.com',
      [modelsSay('gateway_private')]:'This address is on a private network or cannot be found, so it cannot be used. Check the spelling.',
      [modelsSay('gateway_lost')]:'This address was not found. Check the spelling and the network.',
      [modelsSay('gateway_env')]:'The address was set when the app started. It cannot be changed here.',
      [modelsSay('gateway_moved')]:'The gateway address was just changed elsewhere, so this key was not saved. Check the new address above, then add its key.',
      '网关地址':'Gateway address','把网关地址粘贴到这里':'Paste the gateway address here','正在查':'Checking','换一个':'Change',
      '密钥会发到这个地址':'Your keys will be sent to this address','原来的密钥不会发过去，要另填一把。':'The keys you have will not be sent there: add a new one.',
      '确认，就用它':'Yes, use it','删掉这个地址？':'Remove this address?','网关地址不能用':'Gateway address not valid',
      '启动应用时就设好了，以它为准，这里不能换。':'Set when the app started. That one counts and cannot be changed here.',
      '启动应用时设的网关地址不能用，以它为准，所以这里填不了。改好或去掉 MOPASS_BASE_URL，再重开应用。':'The gateway address set when the app started is not valid. That one counts, so none can be added here. Correct or remove MOPASS_BASE_URL, then reopen the app.',
      '网关地址换过，原来的密钥不会自动发给新地址。在这里重新填一把。':'The gateway address has changed. The keys you had are not sent to the new one, so add a key for it here.',
      '还差网关地址':'Gateway address needed','已连接':'Connected',
      '已读取模型列表，未验证生成功能。':'Model list received. Generation access has not been verified.',
      '把密钥发给网关查一次模型列表，不生成':'Sends the key to the gateway once to read its model list; nothing is generated',
      '保存时会发给 {p} 查一次模型列表，不生成。只填它的密钥。':'Saving sends it to {p} once to read its model list; nothing is generated. Only enter a key for this gateway.',
      '保存时会发给 {p} 查一次能不能用，不生成，不花钱。':'Saving sends it to {p} once to check that it works; nothing is generated or charged.',
      '保存时只存在这台电脑上，不会发出去。':'Saving only keeps it on this computer; it is not sent anywhere.',
      '密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。点「测一下」和每次生成时，会发给这家服务商；生成可能产生费用。':'Keys are stored on this computer as they are, not encrypted. Once saved a key is never shown again and never written into what the director is told. Test and every generation send it to this service; generating may cost money.',
      '密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。每次生成时会发给这家服务商，可能产生费用。':'Keys are stored on this computer as they are, not encrypted. Once saved a key is never shown again and never written into what the director is told. Every generation sends it to this service and may cost money.',
      '存好地址，下一步填密钥，密钥只会发给这个域名。':'Save the address, then add the key. The key is only sent to this domain.',
      '每样有一家能用就够；不配，导演做不了这些，看片、圈注和拼片段照常能用。':'One service for each is enough; without it the director cannot make these, but watching, marking and combining clips still work.'
    })){zh[key]=key;en[key]=value}
    const modelsWords={'可以出片了':'Ready to make films','都填好了，还没确认能不能用':'All filled in, not confirmed to work yet','{p} 的密钥没通过，先换一把':'{p} did not accept the key. Replace it first','要 AI 导演出画面，还差 1 样':'The AI director still needs 1 thing','要 AI 导演出画面，还差 {n} 样':'The AI director still needs {n} things',
      // The services by name: the host sends them as the catalog has them (skill/scripts/capabilities.json).
      '火山方舟':'Volcengine Ark','MiniMax 官方':'MiniMax','可灵 Kling':'Kling','系统 TTS':'System voice',
      '阿里百炼':'Alibaba DashScope','火山方舟 · Seedance':'Volcengine Ark · Seedance','阿里百炼 · HappyWan':'Alibaba DashScope · HappyWan',
      // Which step is missing, and how to take it: 「gaps」 of the same file, word for word.
      '{p} 的密钥已经有了，还差网关地址':'The {p} key is there; only the gateway address is missing','在板子的「模型」里填上网关地址，填好马上能用':'Add the gateway address in Models; it works right away',
      '启动应用时给 {p} 设的网关地址不能用':'The gateway address set for {p} when the app started is not valid','改好或去掉启动环境里的 MOPASS_BASE_URL，再重开应用':'Correct or remove MOPASS_BASE_URL in the environment that starts the app, then reopen it',
      '{p} 换了网关地址，原来的密钥不会发过去，还差新地址的密钥':'{p} has a new gateway address; the old key is not sent there, so a key for the new one is needed','在板子的「模型」里填上新地址的密钥，只改密钥文件不管用':'Add the key for the new address in Models; changing the key file is not enough',
      '{h} 上的 {p} 没有及时回答':'{p} on {h} did not answer in time','过一会儿再查一次':'Check again in a moment',
      '{h} 现在连不上，不知道那边的 {p} 能不能用':'{h} cannot be reached now, so whether {p} works there is not known','让 {h} 开机并连上网，再查一次':'Turn on {h}, connect it to the network, then check again',
      '{h} 上的 {p} 没有在运行':'{p} is not running on {h}','在 {h} 上打开它，再查一次':'Open it on {h}, then check again',
      '{h} 上的 {p} 还没登录':'{p} on {h} is not signed in','在 {h} 上登录一次，再查一次':'Sign in on {h}, then check again',
      '{p} 的密钥只填了一部分，还差 {need}':'Only part of the {p} key is there; still missing: {need}','把剩下的那把也填上':'Add the other one too',
      '配置里没写怎么连 {h}，用不了那边的 {p}':'The setup does not say how to reach {h}, so {p} there cannot be used','在配置里补上 {h} 的连接方式（hosts.{h}.run）':'Add how to reach {h} to the setup (hosts.{h}.run)',
      '{p} 还缺文件 {need}':'{p} is missing a file: {need}','把缺的文件放回原处，再查一次':'Put the file back, then check again',
      '{h} 上没找到 {p}':'{p} was not found on {h}','在 {h} 上装好它，再查一次':'Install it on {h}, then check again',
      '{p} 的密钥没通过':'The {p} key was not accepted','换一把能用的密钥':'Use a key that works',
      '{p} 还没填密钥':'{p} has no key yet','在板子的「模型」里填上它的密钥':'Add its key in Models',
      '{p} 还差网关地址和密钥':'{p} still needs a gateway address and a key','在板子的「模型」里先填网关地址，再填密钥':'Add the gateway address in Models first, then the key',
      '{p} 还没接上，导演用不了':'{p} is not connected yet, so the director cannot use it','换一家能直接用的':'Choose a service that works now',
      '配置里写的 {p} 不认识，或做不了这件事':'{p} in the setup is unknown or cannot do this','在配置里换成认识的一家':'Name a known service in the setup',
      '这台电脑':'this computer','可以改用 {name}':'You can use {name} instead','这台电脑上的 {p}':'{p} on this computer','。':'. ',
      '去填':'Fill it in','现在指定的那家用不了，换一家就行。':'The service set for this cannot be used now. Another one can.','{a}还没配，不影响出片。':'{a} not set up yet. Films still work without.'}
    Object.assign(en,modelsWords)
    Object.assign(zh,Object.fromEntries(Object.keys(modelsWords).map(k=>[k,k])))
    // The host's own sentences (names, what is lacking, how to install) come in Chinese; the ones in the English table
    // are translated, any other is shown as it came.
    const modelsWord=s=>s&&Object.hasOwn(en,s)?t(s):s
    // The ones about a missing step have names in them, so they come as a bare sentence (「{p} 的密钥已经有了，还差网关地址」)
    // and the names. In Chinese this gives exactly what the host tells the director (`lacking`).
    const modelsLines=list=>list.map(s=>s+t('。')).join('').trim()
    const modelsStep=(s,g)=>modelsTidy(modelsWord(s).replaceAll('{p}',modelsWord(g.name)).replaceAll('{h}',g.host||t('这台电脑')).replaceAll('{need}',g.need||''))
    // here: the other one is the same service on this computer (the one that fails is on another).
    const modelsTo=to=>to.here?t('这台电脑上的 {p}').replace('{p}',modelsWord(to.name)):modelsWord(to.name)
    const modelsTidy=s=>s.replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g,'$1')
    function modelsWhy({say,gaps,to},fix){
      if(!gaps?.length)return modelsWord(say)
      return modelsLines([...gaps.map(g=>modelsStep(g.say,g)),...(fix?[modelsStep(gaps[0].fix,gaps[0])]:to?[modelsTidy(t('可以改用 {name}').replace('{name}',modelsTo(to)))]:[])])
    }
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
    // The one line that answers for this machine, here and on the rail's 模型. What is lacking is said in the words of
    // 怎么用 and the start box: directorLacks (17-guide.js) is the only place that sentence is written.
    function modelsTitle(list){
      if(list.ready&&list.doubt)return list.doubt.hard?t('{p} 的密钥没通过，先换一把').replace('{p}',modelsWord(list.doubt.name)):t('都填好了，还没确认能不能用')
      return list.unsupported?t('这台电脑用不了'):list.ready?t('可以出片了'):directorLacks(list)
    }
    const modelsSure=list=>!list.doubt?'ok':list.doubt.hard?'denied':'missing'
    // The panel's own title only counts: each thing has its name on a row right under it.
    function modelsHead(list){
      const n=modelsNeeds(list).flatMap(x=>x.names).length
      return list.ready||list.unsupported||!n?modelsTitle(list):n===1?t('要 AI 导演出画面，还差 1 样'):t('要 AI 导演出画面，还差 {n} 样').replace('{n}',n)
    }
    const modelsNames=list=>modelsNeeds(list).flatMap(n=>n.names).map(modelsWord).join(t('、'))
    // One row of the full list (on demand): its mark and its name. The state is the mark; a word only where the mark
    // cannot tell (partly, refused, missing and he needs it). What the lack of an optional one costs is said quietly.
    function ModelsRow({row,via}){
      const spare=row.state==='missing'&&!row.must,word=!spare&&MODELS_STATE[row.state]
      return div('cb-models-row '+row.state+(spare?' spare':''),modelsMark(row.state),h('span',{className:'cb-models-name',title:via?t('走 {p}').replace('{p}',via):undefined},modelsWord(row.name)),
        span('cb-models-state',row.state==='ok'?h('span',{className:'cb-sr'},t('有了')):word?t(word):''),
        row.say&&row.state!=='denied'&&span('cb-models-say',modelsWhy(row)))
    }
    // 「改用 Mopass」: one press sends the ability to the service that works (POST models.route, fx-route).
    function ModelsSwitch({need,first}){
      const [busy,work]=useState(false),[issue,fail]=useState('')
      async function go(){
        if(busy)return
        work(true);fail('')
        try{modelsPut(await post('models.route',{cap:need.ids[0],adapter:need.to.adapter}))}
        catch(e){if(e.code==='route_changed')await modelsLoad();fail(modelsSay(e.code))}
        work(false)
      }
      return group(btn(modelsTidy(t('改用 {name}').replace('{name}',modelsTo(need.to))),go,'cb-models-act'+(first?' cb-models-go':''),{disabled:busy}),issue&&h('span',{className:'cb-models-issue',role:'alert'},t(issue)))
    }
    // The top of the panel: the answer in one line, then each thing still lacking by its name, a few words, and the one
    // press that settles it. The first of those presses is the panel's one solid button; once a key is being typed that is
    // 保存 instead (the style below).
    function ModelsVerdict({list,focus,fill}){
      const needs=modelsNeeds(list),act=needs.find(n=>n.kind==='route'||n.fill||n.kind==='key'&&focus)
      if(list.unsupported)return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsTitle(list)),h('p',null,modelsWord(list.unsupported))))
      if(list.ready){
        const spare=list.more.filter(r=>r.kind==='ability'&&r.state==='missing').map(r=>modelsWord(r.name))
        return h('div',{className:'cb-models-verdict '+(list.doubt?.hard?'ask':'ok'),role:'status'},modelsMark(modelsSure(list)),div('cb-models-needs',h('h3',null,modelsTitle(list)),
          spare.length>0&&h('p',null,t('{a}还没配，不影响出片。').replace('{a}',spare.join(t('、'))))))
      }
      return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsHead(list)),
        // Whether one is enough and what it is like without: said only when no tool is missing (combining clips needs those).
        needs.length>0&&!needs.some(n=>n.kind==='tool')&&h('p',null,t('每样有一家能用就够；不配，导演做不了这些，看片、圈注和拼片段照常能用。')),
        needs.length?needs.map(n=>h('div',{className:'cb-models-need',key:n.ids.join()},h('p',null,h('b',null,n.names.map(modelsWord).join(t('、'))),
          n.kind==='key'?t('在下面填一把密钥，导演才做得出画面。'):n.kind==='denied'?modelsHere(modelsWord(n.say)):n.kind==='step'?modelsWhy(n,!n.fill):n.kind==='route'?n.gaps.length?modelsWhy({gaps:n.gaps}):t('现在指定的那家用不了，换一家就行。'):modelsWord(n.say),
          n.kind==='tool'&&list.blind&&span('cb-models-aside',t('装好之前查不了哪些能做；密钥可以先填。'))),
          n.kind==='route'&&h(ModelsSwitch,{need:n,first:n===act}),
          (n.fill||n.kind==='key'&&focus)&&btn(t('去填'),()=>fill(n.fill?n.via:focus),'cb-models-act'+(n===act?' cb-models-go':'')))):
          div('cb-models-need',btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act'))))
    }
    // `more`: one more quiet action on the row of a key that is there (测一下).
    // `tells`: what pressing 保存 does with the key, under the field, so he has read it before he presses.
    function ModelsKey({k,host,sole,tells,afterSave,more,removeOnly}){
      const [mode,set]=useState(''),[busy,work]=useState(false),[issue,fail]=useState(''),field=useRef()
      const fixed=k.from==='env'||k.from==='file',open=!fixed&&(!k.set||mode==='edit')
      async function send(value){
        if(busy)return
        work(true);fail('')
        try{
          modelsPut(await post('models.key',{var:k.var,value,...(host&&{host})}))
          set('')
          if(value)afterSave()
        }catch(e){fail(modelsSay(e.code));if(e.code==='gateway_moved')modelsLoad()}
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
        k.held&&open&&h('span',{className:'cb-models-held'},t('网关地址换过，原来的密钥不会自动发给新地址。在这里重新填一把。')),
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
          mode==='edit'&&btn(t('取消'),()=>{if(field.current)field.current.value='';set('');fail('')},'cb-models-act',{disabled:busy}),
          tells&&span('cb-models-tells',tells)):
        mode==='del'?group(span('cb-models-had',t('删掉这把密钥？')),span('cb-grow'),
          btn(t(busy?'正在删':'删掉'),()=>send(''),'cb-models-act cb-models-danger',{disabled:busy}),btn(t('不删'),()=>set(''),'cb-models-act',{disabled:busy})):
        group(span('cb-models-had',t('已填')+(k.at?' · '+stamp(k.at):'')),span('cb-grow'),more,
          !removeOnly&&btn(t('换一把'),()=>{fail('');set('edit')},'cb-models-act'),btn(t('删掉'),()=>{fail('');set('del')},'cb-models-act')),
        issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue)))
    }
    // The gateway's address: Mopass is the one service that has one. It decides where his keys go, so an address he gives is
    // said back by its domain, and only his 确认 saves it (the host takes none without). `after`: it stands, ask it.
    // `next`: there is no key yet, so it says where that goes: a key field he cannot use yet is not shown.
    function ModelsGateway({g,next,after}){
      const [mode,set]=useState(''),[busy,work]=useState(false),[issue,fail]=useState(''),[ask,sure]=useState(null),field=useRef(),box=useRef()
      const open=!g.from||mode==='edit'
      useEffect(()=>{if(ask)box.current?.focus()},[ask])
      async function send(value,confirm){
        if(busy)return
        work(true);fail('')
        try{
          const d=await post('models.gateway',{value,...(confirm&&{confirm})})
          if(d.ask)sure({...d.ask,value})
          else{sure(null);set('');modelsPut(d);if(value)after(d)}
        }catch(e){sure(null);fail(modelsSay(e.code));if(e.code==='gateway_env')modelsLoad()}
        work(false)
      }
      // Not taken: he is back in the field, with what he typed.
      useEffect(()=>{if(issue)field.current?.focus()},[issue])
      function save(){
        const value=field.current?.value||''
        if(!value.trim()){field.current?.focus();return}
        send(value)
      }
      const quit=()=>{sure(null);set('');fail('')}
      return h('div',{className:'cb-models-key cb-models-gate'},span('cb-models-keyname',t('网关地址')),
        g.from==='env'?h('span',{className:'cb-models-had'},g.host&&h('b',null,g.host),h('small',null,t(g.host?'启动应用时就设好了，以它为准，这里不能换。':'启动应用时设的网关地址不能用，以它为准，所以这里填不了。改好或去掉 MOPASS_BASE_URL，再重开应用。'))):
        ask?h('div',{ref:box,className:'cb-models-sure',tabIndex:-1,role:'group','aria-label':t('密钥会发到这个地址')+' '+ask.host,onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();quit()}}},
          h('p',null,t('密钥会发到这个地址'),h('b',null,ask.host),ask.holds&&h('small',null,t('原来的密钥不会发过去，要另填一把。'))),
          btn(t(busy?'正在存':'确认，就用它'),()=>send(ask.value,ask.host),'cb-models-act cb-models-yes',{disabled:busy}),btn(t('取消'),quit,'cb-models-act',{disabled:busy})):
        open?group(
          h('input',{ref:field,type:'text',inputMode:'url',className:'cb-models-input',autoComplete:'off',spellCheck:false,autoCapitalize:'off',autoCorrect:'off',autoFocus:mode==='edit',
            'aria-label':t('网关地址'),placeholder:t('把网关地址粘贴到这里'),disabled:busy,
            onKeyDown:e=>{
              if(e.key!=='Escape'){e.stopPropagation();if(e.key==='Enter')save();return}
              if(mode==='edit'){e.stopPropagation();quit()}
              else if(e.target.value){e.stopPropagation();e.target.value=''}
            }}),
          btn(t(busy?'正在查':'保存'),save,'cb-models-act cb-models-save',{disabled:busy}),
          mode==='edit'&&btn(t('取消'),quit,'cb-models-act',{disabled:busy}),
          next&&!g.from&&span('cb-models-tells',t('存好地址，下一步填密钥，密钥只会发给这个域名。'))):
        mode==='del'?group(span('cb-models-had',t('删掉这个地址？')),span('cb-grow'),
          btn(t(busy?'正在删':'删掉'),()=>send(''),'cb-models-act cb-models-danger',{disabled:busy}),btn(t('不删'),()=>set(''),'cb-models-act',{disabled:busy})):
        group(h('span',{className:'cb-models-had'},h('b',null,g.host)),span('cb-grow'),
          btn(t('换一个'),()=>{fail('');set('edit')},'cb-models-act'),btn(t('删掉'),()=>{fail('');set('del')},'cb-models-act')),
        issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue)))
    }
    // What a service is for, in a word or two: enough to tell the rows apart.
    const MODELS_KINDS=[['img.','出图'],['vid.','视频'],['aud.music','配乐'],['aud.sfx','音效'],['aud.tts','配音'],['asr','转文字']]
    const modelsKinds=gives=>MODELS_KINDS.filter(([id])=>gives.some(g=>g.startsWith(id))).map(([,word])=>t(word)).join(' · ')
    // One service: a row (its name, what it is for, its state in a word). Pressed, it opens in place: the key, and what
    // can be done with it. The one he has to act on is open already.
    function ModelsProvider({p,focus,sought,denied}){
      const row=useRef()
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
      // 「去填」 brings him to the field itself, whether or not the row was open; so does an address that still wants its key.
      const [aim,take]=useState(null)
      useEffect(()=>{if(sought){show(true);take(sought)}},[sought])
      useEffect(()=>{
        if(!aim)return
        const el=row.current?.querySelector('.cb-models-input')||row.current?.querySelector('button')
        el?.scrollIntoView({block:'center'});el?.focus()
      },[aim])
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
      // A saved key is asked about at once (afterSave). A service with no free question is not: then nothing leaves here.
      const asks=p.checks!==false,tells=!asks?t('保存时只存在这台电脑上，不会发出去。'):
        t(gateway?'保存时会发给 {p} 查一次模型列表，不生成。只填它的密钥。':'保存时会发给 {p} 查一次能不能用，不生成，不花钱。').replace('{p}',gateway&&p.gateway?.host||modelsWord(p.name))
      const keyRow=k=>h(ModelsKey,{key:k.var,k,host:p.gateway?.host,tells,afterSave:test})
      // The address stands: with a key that goes there, ask it at once; without one, the key is what comes next.
      const reach=d=>{
        if(d.providers.find(x=>x.id===p.id)?.keys.some(k=>k.set))test()
        else take({})
      }
      const [tone,word]=p.blocked?['none',t(p.blocked==='no_endpoint'?'还差网关地址':p.blocked==='bad_endpoint'?'网关地址不能用':'还查不了')]:testing?['wait',t('正在测')]:denied.length?['no',t('{a}没开通').replace('{a}',denied.map(r=>modelsWord(r.name)).join(t('、')))]:
        hard?['no',t('没通过')]:said?.ok?['ok',t(gateway?'已连接':'能用')]:has?['',t(mine?'已填':'这台机器上已经有了')]:['none',t('没填')]
      // 测一下 sits on the main key's own row (with 换一把 and 删掉) when that key is there; else under the keys.
      const onRow=!!main&&main.set,why=!!said&&!said.ok&&!denied.length
      const tryIt=!testing&&btn(t('测一下'),test,'cb-models-act cb-models-try',{title:t(gateway?'把密钥发给网关查一次模型列表，不生成':'只问一下密钥能不能用，不生成，不花钱')})
      return h('div',{ref:row,className:'cb-models-firm'+(open?' open':'')},
        btn(group(h('b',null,modelsWord(p.name)),span('cb-models-kinds',modelsKinds(p.gives)),span('cb-grow'),
          h('span',{className:'cb-models-status '+tone,role:'status'},testing&&h('i',{className:'cb-models-spin','aria-hidden':true}),word),icon(open?'down':'next')),
          ()=>show(!open),'cb-models-head',{'aria-expanded':open}),
        open&&p.blocked&&div('cb-models-body',p.gateway?h(ModelsGateway,{g:p.gateway,next:!has,after:reach}):div('cb-models-where',modelsWord(modelsSay(p.blocked))),
          p.keys.filter(k=>k.set&&k.from==='panel').map(k=>h(ModelsKey,{key:k.var,k,removeOnly:true}))),
        open&&!p.blocked&&div('cb-models-body',
          p.gateway&&h(ModelsGateway,{g:p.gateway,after:reach}),
          gateway&&said?.ok&&!testing&&div('cb-models-where',modelsWord(said.say)),
          main?h(ModelsKey,{key:main.var,k:main,host:p.gateway?.host,sole:true,tells,afterSave:test,more:onRow&&tryIt}):p.keys.map(keyRow),
          near.map(keyRow),
          !has&&p.where&&div('cb-models-where',modelsWhere(p.where)),
          h('p',{className:'cb-models-fine'},t(asks?'密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。点「测一下」和每次生成时，会发给这家服务商；生成可能产生费用。':'密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。每次生成时会发给这家服务商，可能产生费用。')),
          // The other one-use keys: not while one of them is the thing he must fill (it is right above, by name), and
          // never under a name that reads like that one.
          far.length>0&&!denied.length&&btn(group(t('按用途分开填'),icon(apart?'down':'next')),()=>spread(!apart),'cb-models-apart',{'aria-expanded':apart,title:t('拿到的是出图、视频各一把时，在这里分开填')}),
          apart&&!denied.length&&far.map(keyRow),
          // Under the keys only while there is something to say: the wait, or why it did not pass.
          // (A refusal is already said at the top and on this row's state: not a third time here.)
          testing?div('cb-models-test',span('cb-models-wait',t('正在问对方，可能要等半分钟')),span('cb-grow'),btn(t('不等了'),()=>{testing.abort();run(null)},'cb-models-act')):
            (has&&!onRow||why)&&div('cb-models-test',has&&!onRow&&tryIt,why&&h('span',{className:'cb-models-said '+(hard?'no':'soft'),role:'status'},modelsWord(said.say)))))
    }
    // The header always reports the engine in use. Trying a preset only edits
    // the draft below it; the host decides which route can run after a save.
    function ModelsVideo({video,fill}){
      const [open,show]=useState(false),[draft,set]=useState(null),[busy,work]=useState(false),[issue,fail]=useState(''),[saved,done]=useState(false)
      const opt=video.options.find(o=>o.adapter===draft?.adapter)||video.options.find(o=>o.adapter===video.adapter)
      if(!opt)return null
      const value=draft?.adapter===opt.adapter?draft.model:opt.model
      const changed=!saved&&(opt.adapter!==video.adapter||value.trim()!==opt.model)
      const current=[modelsWord(video.label),video.model].filter(Boolean).join(' · ')
      const edit=(o,model)=>{set({adapter:o.adapter,model});fail('');done(false)}
      async function save(reset=false){
        if(busy||!reset&&(!changed||!value.trim()))return
        work(true);fail('');done(false)
        try{
          const data=await post('models.video',{adapter:opt.adapter,model:reset?'':value.trim()})
          // A fallback can still be active while the new service needs a key.
          // Keep the saved choice and its key shortcut in view in that case.
          modelsPut(data);set(data.video?.adapter===opt.adapter?null:{adapter:opt.adapter,model:reset?opt.defaultModel:value.trim()});done(true)
        }catch(e){if(e.code==='route_changed')await modelsLoad();fail(modelsSay(e.code))}
        work(false)
      }
      return div('cb-models-group'+(open?' open':''),
        btn(group(h('b',null,t('视频模型')),h('span',{className:'cb-models-video-current',title:current},current),icon(open?'down':'next')),
          ()=>show(!open),'cb-models-head',{'aria-expanded':open}),
        open&&div('cb-models-body cb-models-video',
          div('cb-models-key',span('cb-models-keyname',t('拍视频用哪家')),
            video.options.map(o=>btn(group(span('',modelsWord(o.label)),o.ready?h('i',{className:'cb-models-status ok','aria-hidden':true}):span('cb-models-aside',t('需填密钥'))),
              ()=>{if(o!==opt)edit(o,o.model)},'cb-models-choice',{key:o.adapter,'aria-pressed':o===opt,disabled:busy})),
            !opt.ready&&(opt.provider.startsWith('custom:')?span('cb-models-tells',t('请在这台电脑上配置自定义服务的密钥。')):
              btn(t('去填密钥'),()=>fill(opt.provider),'cb-models-apart',{disabled:busy}))),
          div('cb-models-key',span('cb-models-keyname',t('具体型号')),
            opt.presets.map(id=>btn(id,()=>edit(opt,id),'cb-models-choice',{key:id,'aria-pressed':value.trim()===id,disabled:busy}))),
          div('cb-models-key',
            h('input',{type:'text',className:'cb-models-input',value,disabled:busy,autoComplete:'off',spellCheck:false,autoCapitalize:'off',autoCorrect:'off',
              'aria-label':t('具体型号'),placeholder:t('输入型号名，如 doubao-seedance-2-6-261215、HappyWan、Bach-1.0-Pro'),onChange:e=>edit(opt,e.target.value),
              onKeyDown:e=>{
                if(e.key!=='Escape'){e.stopPropagation();if(e.key==='Enter'&&!e.nativeEvent?.isComposing)save();return}
                if(value){e.stopPropagation();edit(opt,'')}
              }}),
            btn(t(busy?'正在存':'保存'),()=>save(),'cb-models-act cb-models-video-save',{disabled:busy||!changed||!value.trim()}),
            opt.custom&&btn(t('恢复默认'),()=>save(true),'cb-models-apart',{disabled:busy}),
            saved&&h('span',{className:'cb-models-tells',role:'status'},opt.adapter===video.adapter?t('已保存'):t('已保存，当前仍在用 {p}。').replace('{p}',current)),
            issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue))),
          h('p',{className:'cb-models-fine'},t('切换后立即对新镜头生效，不用重启；也可以直接填新发布的型号名。'))))
    }
    // The panel: a screen of its own over the films and the board (the director's column stays). Esc or × closes it.
    // Top to bottom: the answer; the services (the one to act on open, the rest a row each; what he must be told about
    // keys stands in the open one, where a key is filled); and the whole list of abilities and tools for whoever asks.
    function ModelsPanel({close,back}){
      const {data,error,list}=useModels(),root=useRef(),[all,more]=useState(false),[sought,seek]=useState(null)
      useEffect(()=>{modelsLoad();root.current?.focus()},[])
      useEsc(root,close)
      const firm=Object.fromEntries((data?.providers||[]).map(p=>[p.id,modelsWord(p.name)]))
      const abilities=list?[...list.must,...list.more].filter(r=>r.kind==='ability'):[]
      const tools=list?[...list.must,...list.more].filter(r=>r.kind==='tool'):[]
      const focus=modelsFocus(data,list)
      return h('section',{ref:root,className:'cb-first-slab cb-models',tabIndex:-1,role:'dialog','aria-label':t('模型')},
        div('cb-first-head',back&&btn(group(icon('back'),t('返回')),back,'cb-first-back'),h('h2',null,t('模型')),span('cb-grow'),
          btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          !list&&(error?div('cb-models-none',span('',t('没查到这台电脑的情况。')),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act')):
            div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}),span('',t('正在检查这台电脑')))),
          // The switch asks nothing of the check above: a computer that cannot be checked can still turn it on.
          !list&&h(Extras),
          list&&group(
            h(ModelsVerdict,{list,focus,fill:id=>seek({id})}),
            h('h3',{className:'cb-models-label'},t('模型服务')),
            div('cb-models-group',data.providers.map(p=>h(ModelsProvider,{key:p.id,p,focus:p.id===focus,sought:sought?.id===p.id?sought:null,denied:abilities.filter(r=>r.via===p.id&&r.state==='denied')}))),
            data.video&&h(ModelsVideo,{video:data.video,fill:id=>seek({id})}),
            h(Extras),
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
 .cb-models-verdict{display:flex;align-items:flex-start;gap:12px;margin:8px 0 0;padding:16px;border-radius:12px}
 .cb-models-verdict.ok{background:var(--raise)}
 .cb-models-verdict.ask{background:color-mix(in srgb,var(--pink) 16%,var(--raise))}
 .cb-models-verdict .cb-models-mark{flex:none;width:24px;height:24px;margin-top:2px;font-size:14px;font-style:normal;font-weight:700}
 .cb-models-verdict h3{margin:0;font-size:22px;line-height:28px;font-weight:600;letter-spacing:.01em}
 .cb-models-needs{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px}
 .cb-models-needs p{margin:0;color:var(--sub);font-size:14px;line-height:20px;user-select:text}
 .cb-models-need{display:flex;align-items:center;flex-wrap:wrap;gap:4px 16px;min-height:44px}
 .cb-models-need+.cb-models-need{padding-top:8px;box-shadow:0 -1px 0 var(--hair)}
 .cb-models-need p{flex:1 1 240px;padding:4px 0}
 .cb-models-need p b{display:block;color:var(--ink);font-size:16px;line-height:22px;font-weight:600}
 .cb-models-aside{display:block;color:var(--dim);font-size:13px;line-height:20px}
 /* the services, and the full list: rows in one raised block, a hair between */
 .cb-models h3.cb-models-label{margin:28px 2px 8px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-group{border-radius:12px;background:var(--raise);overflow:hidden}
 .cb-models-group+.cb-models-group{margin-top:24px}
 .cb-models-firm+.cb-models-firm{box-shadow:0 -1px 0 var(--hair)}
 .cb-models .cb-models-head{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:4px 12px 4px 16px;border-radius:0;text-align:left;font-size:14px;line-height:20px;font-weight:400}
 .cb-models .cb-models-head:hover{background-color:color-mix(in oklab,var(--raise) 92%,var(--ink))}
 .cb-models-head b{flex:none;font-weight:600}
 .cb-models-head>svg{flex:none;width:16px;height:16px;color:var(--dim)}
 .cb-models-kinds{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dim);font-size:13px}
 .cb-models-status{flex:none;display:flex;align-items:center;gap:6px;color:var(--sub);font-size:14px;white-space:nowrap}
 .cb-models-status.none{color:var(--dim)}
 .cb-models-status.ok{color:#45E08A}
 .cb-models-status.ok::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
 /* several things refused at once: their names take a second line, not the service's own */
 .cb-models-status.no{flex:0 1 auto;min-width:0;color:var(--pink);font-weight:600;white-space:normal;text-align:right}
 .cb-models-body{display:flex;flex-direction:column;gap:4px;padding:0 12px 10px 16px}
 .cb-models-key{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-height:44px}
 .cb-models-keyname{flex:1 1 100%;margin-top:6px;color:var(--sub);font-size:13px;line-height:18px;font-weight:600}
 .cb-models .cb-models-apart{align-self:flex-start;min-height:44px;margin-left:-6px;padding:0 6px;gap:2px;color:var(--sub);font-size:13px;font-weight:500}
 .cb-models .cb-models-apart:hover{background-color:transparent;color:var(--ink)}
 .cb-models-apart svg{width:15px;height:15px}
 .cb-models-video-current{flex:1;text-align:right;color:var(--sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .cb-models-video .cb-models-key{gap:8px}
 .cb-models-video .cb-models-choice{min-height:44px;max-width:100%;border-radius:999px;background:var(--raise-2);color:var(--sub);font-size:13px;overflow-wrap:anywhere;white-space:normal}
 .cb-models-video .cb-models-choice[aria-pressed=true]{box-shadow:inset 0 0 0 1.5px var(--focus);color:var(--ink)}
 .cb-models-video .cb-models-aside{white-space:nowrap}
 .cb-models-video .cb-models-act.cb-models-video-save{min-width:90px}
 .cb-models:not(:has(.cb-models-input:not(:placeholder-shown)+.cb-models-save,.cb-models-yes)) .cb-models-video-save:enabled{background:var(--ink);color:var(--stage)}
 /* the gateway's address, and the question before it is saved */
 .cb-models-held{flex:1 1 100%;color:var(--sub);font-size:13px;line-height:20px}
 .cb-models-tells{flex:1 1 100%;color:var(--sub);font-size:13px;line-height:20px;overflow-wrap:anywhere;user-select:text}
 /* two fields of one service: the same sentence once, under the first */
 .cb-models-key:has(.cb-models-tells)~.cb-models-key:not(.cb-models-gate) .cb-models-tells{display:none}
 .cb-models-gate .cb-models-had{min-width:0;overflow-wrap:anywhere}
 .cb-models-gate .cb-models-had b{font-weight:600}
 .cb-models-gate small{display:block;color:var(--sub);font-size:13px;line-height:20px}
 .cb-models-sure{flex:1 1 100%;display:flex;align-items:center;flex-wrap:wrap;gap:8px;outline:0}
 .cb-models-sure p{flex:1 1 240px;margin:0;color:var(--sub);font-size:14px;line-height:20px;user-select:text}
 .cb-models-sure p b{display:block;color:var(--ink);font-size:16px;line-height:22px;font-weight:600;overflow-wrap:anywhere}
 /* one set of controls: 44 high as seen, and the buttons round like the page's others */
 .cb-models .cb-models-input{flex:1 1 180px;min-width:0;height:44px;padding:0 12px;border:0;border-radius:12px;background:var(--well);color:var(--ink);font-size:14px;
  box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-models .cb-models-input:focus{box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-models .cb-models-input::placeholder{color:var(--dim)}
 .cb-models-had{color:var(--ink);font-size:14px;line-height:20px}
 .cb-models-had.dim{color:var(--dim)}
 .cb-models .cb-models-act{flex:none;height:44px;min-width:0;padding:0 20px;border:0;border-radius:999px;background:var(--raise-2);color:var(--ink);font-size:14px;font-weight:600;white-space:nowrap}
 .cb-models :is(.cb-models-go,.cb-models-save){min-width:90px;justify-content:center}
 .cb-models .cb-models-act:not(:disabled):hover{background:color-mix(in oklab,var(--raise-2) 82%,var(--ink))}
 /* the one main button of the panel: 保存, once there is something to save */
 .cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save,.cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save:hover{background:var(--ink);color:var(--stage)}
 .cb-models .cb-models-go,.cb-models .cb-models-go:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-models:has(.cb-models-input:not(:placeholder-shown)+.cb-models-save,.cb-models-video-save:enabled) .cb-models-go{background:var(--raise-2);color:var(--ink)}
 .cb-models .cb-models-yes,.cb-models .cb-models-yes:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-models:has(.cb-models-yes) .cb-models-go,.cb-models:has(.cb-models-yes) .cb-models-go:not(:disabled):hover{background:var(--raise-2);color:var(--ink)}
 .cb-models .cb-models-danger{color:var(--pink)}
 .cb-models-issue{flex:1 1 100%;padding-bottom:6px;color:var(--pink);font-size:14px;line-height:20px}
 .cb-models-where{padding:2px 0 6px;color:var(--sub);font-size:13px;line-height:20px;user-select:text}
 .cb-models a.cb-models-link{display:inline;min-width:0;min-height:0;padding:0;border-radius:4px;color:var(--blue);font-weight:500;text-decoration:underline;text-underline-offset:3px;user-select:text}
 .cb-models a.cb-models-link:hover{background-color:transparent;color:var(--ink)}
 .cb-models-test{display:flex;align-items:center;flex-wrap:wrap;gap:0 8px;min-height:44px}
 .cb-models-wait{color:var(--dim);font-size:14px}
 .cb-models-said{flex:1 1 200px;font-size:14px;line-height:20px;color:var(--pink)}
 .cb-models-said.soft{color:var(--sub)}
 .cb-models-spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid var(--raise-2);border-top-color:var(--ink);animation:cb-models-spin .8s linear infinite}
 .cb-models-none{display:flex;align-items:center;gap:8px;min-height:56px;color:var(--sub)}
 .cb-models-fine{margin:4px 0;color:var(--sub);font-size:13px;line-height:20px}
 /* the whole list, for whoever asks */
 .cb-models-all{padding:0 0 6px}
 .cb-models h4{margin:10px 16px 2px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-row{display:grid;grid-template-columns:20px minmax(0,auto) auto 1fr;align-items:center;column-gap:10px;min-height:40px;padding:4px 16px;font-size:14px;line-height:20px}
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
