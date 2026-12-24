    // ------------------------------------------------------------------ 口味: what he wants in every film
    // One markdown file the director reads before starting (host/taste.js): `## ` is a heading, `- ` one thing under it, and
    // what is set in under a thing belongs to it. This page changes one thing at a time and leaves the rest as written.
    const tasteWords={'口味':'Taste','每部片开工前，导演都会先读这些。某部片想不一样，直接跟导演说。':'The director reads this before every film. If one film should differ, just say so there.',
      '写一条以后都要的':'Something you always want','比如：片尾别拖':'For example: keep the ending short','记下':'Add',
      '还没有。写一条，或者跟导演说「以后都这样」。':'Nothing yet. Write one, or tell the director “always do it this way”.','新记下的':'New','{n} 条':'{n}',
      '没读到口味清单。':'Could not read the list.','没存上，你写的还在，再按一次。':'Not saved. Your words are still here; press again.','改这一条':'Edit','删掉了':'Deleted','放回去':'Put it back','存好':'Save'}
    for(const [k,v] of Object.entries(tasteWords)){en[k]??=v;zh[k]??=k}
    // <pure:taste>
    const TASTE_NEW='新记下的'
    function tasteRead(text){
      const top=[],groups=[];let g=null,item=null
      const add=line=>{item=[line];g.items.push(item)}
      for(const line of String(text||'').replace(/\r\n?/g,'\n').split('\n')){
        const head=/^##\s+(.*\S)/.exec(line)
        if(head){g={name:head[1],items:[]};groups.push(g);item=null}
        else if(/^[-*] /.test(line)){if(!g){g={name:'',items:[]};groups.push(g)}add(line)}
        else if(!g)top.push(line)
        else if(!line.trim()||/^\s/.test(line)){if(item)item.push(line)}
        else add(line)
      }
      return {top:top.join('\n').trimEnd(),groups:groups.map(x=>({name:x.name,items:x.items.map(i=>i.join('\n').trimEnd())}))}
    }
    const tasteWrite=doc=>[doc.top,...doc.groups.map(g=>[g.name&&'## '+g.name,g.items.join('\n')].filter(Boolean).join('\n\n'))].filter(Boolean).join('\n\n')+'\n'
    // One thing as he reads and types it, and back.
    const tasteText=raw=>raw.replace(/^[-*] /,'').replace(/\n {2}/g,'\n')
    const tasteRaw=text=>'- '+text.trim().replace(/^[-*] /,'').replace(/\n(?=[^\n])/g,'\n  ')
    // The first sentence is what he wants; the rest is where it came from.
    function tasteLead(raw){
      const s=tasteText(raw).replace(/\*\*|`/g,'').replace(/\n\s*(?:[-*] )?/g,' ').trim(),m=/^.*?(?:[。！？](?![」』”）])|[.!?](?= ))/.exec(s)
      return m&&m[0].length<s.length?[m[0],s.slice(m[0].length).trim()]:[s,'']
    }
    const tasteGroup=(doc,name)=>{
      let g=doc.groups.find(x=>x.name===name)
      if(!g){g={name,items:[]};name===TASTE_NEW?doc.groups.unshift(g):doc.groups.push(g)}
      return g
    }
    const tasteAdd=text=>doc=>{tasteGroup(doc,TASTE_NEW).items.push(tasteRaw(text))}
    // The thing may be gone, or changed by the director, since he opened it: then what he wrote is added, never lost.
    const tasteEdit=(name,raw,text)=>doc=>{const g=tasteGroup(doc,name),i=g.items.indexOf(raw);i<0?g.items.push(tasteRaw(text)):g.items[i]=tasteRaw(text)}
    const tasteDrop=(name,raw)=>doc=>{const g=tasteGroup(doc,name),i=g.items.indexOf(raw);if(i>=0)g.items.splice(i,1)}
    const tasteBack=({name,raw,at})=>doc=>{const g=tasteGroup(doc,name);if(!g.items.includes(raw))g.items.splice(at,0,raw)}
    // </pure:taste>
    // What he is typing here outlives the page, as in the start box.
    const TASTE_KEY='cb-taste-draft'
    const tasteKept=()=>{try{const d=JSON.parse(localStorage.getItem(TASTE_KEY));return {add:String(d?.add||''),edit:d?.edit?.raw?d.edit:null}}catch{return {add:'',edit:null}}}
    function TastePanel({close}){
      const root=useRef(),flight=useRef(false),[data,put]=useState(null),[error,fail]=useState(null),[lost,miss]=useState(false),[busy,work]=useState(false)
      const [draft,type]=useState(tasteKept),[open,show]=useState(()=>draft.edit?{[draft.edit.name]:true}:{}),[gone,drop]=useState(null)
      const load=()=>{fail(null);request('taste').then(put,fail)}
      useEffect(()=>{load();root.current?.focus()},[])
      useEsc(root,close)
      const keep=next=>{
        const d={...draft,...next};type(d)
        try{d.add||d.edit?localStorage.setItem(TASTE_KEY,JSON.stringify(d)):localStorage.removeItem(TASTE_KEY)}catch{}
      }
      async function change(step){
        if(flight.current)return false
        flight.current=true;work(true);miss(false)
        try{
          for(let now=data,i=0;;i++){
            const doc=tasteRead(now.text);step(doc)
            try{put(await post('taste',{text:tasteWrite(doc),rev:now.rev}));return true}
            catch(e){if(e.code!=='stale'||i>2)throw e;now=await request('taste')}
          }
        }catch(e){console.warn('[clapperboard] taste',e);miss(true);return false}
        finally{flight.current=false;work(false)}
      }
      const doc=data&&tasteRead(data.text),groups=doc?doc.groups.filter(g=>g.items.length||gone?.name===g.name):[]
      const few=groups.reduce((n,g)=>n+g.items.length,0)<=12
      const add=async()=>{if(draft.add.trim()&&await change(tasteAdd(draft.add))){keep({add:''});drop(null);show(o=>({...o,[TASTE_NEW]:true}))}}
      const save=async()=>{const {name,raw,text}=draft.edit;if(!text.trim())return;if(text===tasteText(raw)||await change(tasteEdit(name,raw,text)))keep({edit:null})}
      const remove=async()=>{
        const {name,raw}=draft.edit,at=doc.groups.find(g=>g.name===name)?.items.indexOf(raw)??0
        if(await change(tasteDrop(name,raw))){keep({edit:null});drop({name,raw,at:Math.max(0,at)})}
      }
      const undo=async()=>{if(await change(tasteBack(gone)))drop(null)}
      const enter=go=>e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent?.isComposing&&e.keyCode!==229){e.preventDefault();go()}}
      const failed=lost&&h('p',{className:'cb-models-issue',role:'alert'},t('没存上，你写的还在，再按一次。'))
      const back=()=>h('div',{key:'gone',className:'cb-taste-gone',role:'status'},span('',t('删掉了')),btn(t('放回去'),undo,'cb-models-act',{disabled:busy}))
      const one=(g,raw,i)=>{
        if(draft.edit?.raw===raw&&draft.edit.name===g.name)return h('div',{key:raw+i,className:'cb-taste-edit'},
          h('textarea',{value:draft.edit.text,rows:3,maxLength:4000,autoFocus:true,'aria-label':t('改这一条'),onChange:e=>keep({edit:{...draft.edit,text:e.target.value}}),onKeyDown:enter(save)}),
          failed,div('cb-taste-acts',btn(t('删掉'),remove,'cb-models-act cb-models-danger',{disabled:busy}),span('cb-grow'),
            btn(t('取消'),()=>{miss(false);keep({edit:null})},'cb-models-act',{disabled:busy}),btn(t('存好'),save,'cb-models-act cb-taste-main',{disabled:busy||!draft.edit.text.trim()})))
        const [lead,rest]=tasteLead(raw)
        return btn(group(h('b',null,lead),rest&&span('',rest)),()=>{miss(false);drop(null);keep({edit:{name:g.name,raw,text:tasteText(raw)}})},'cb-taste-item',{key:raw+i,title:t('改这一条')})
      }
      return h('section',{ref:root,className:'cb-first-slab cb-models cb-taste',tabIndex:-1,role:'dialog','aria-label':t('口味')},
        div('cb-first-head',h('h2',null,t('口味')),span('cb-grow'),btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          h('p',{className:'cb-taste-say'},t('每部片开工前，导演都会先读这些。某部片想不一样，直接跟导演说。')),
          !data?(error?div('cb-models-none',span('',t('没读到口味清单。')),btn(t('再试一次'),load,'cb-models-act')):div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}))):group(
            div('cb-taste-add',h('textarea',{value:draft.add,rows:2,maxLength:4000,'aria-label':t('写一条以后都要的'),placeholder:t('比如：片尾别拖'),onChange:e=>keep({add:e.target.value}),onKeyDown:enter(add)}),
              btn(t('记下'),add,'cb-models-act'+(draft.add.trim()?' cb-taste-main':''),{disabled:busy||!draft.add.trim()})),
            !draft.edit&&failed,
            groups.length?div('cb-models-group cb-taste-list',groups.map(g=>{
              const on=open[g.name]??(few||gone?.name===g.name),rows=g.items.map((raw,i)=>one(g,raw,i))
              if(gone?.name===g.name)rows.splice(gone.at,0,back())
              return div('cb-models-firm',
                btn(group(h('b',null,g.name===TASTE_NEW||!g.name?t(TASTE_NEW):g.name),span('cb-grow'),span('cb-taste-n',t('{n} 条').replace('{n}',g.items.length)),icon(on?'down':'next')),
                  ()=>show(o=>({...o,[g.name]:!on})),'cb-models-head',{'aria-expanded':on}),
                on&&div('cb-taste-items',rows))
            })):h('p',{className:'cb-taste-none'},t('还没有。写一条，或者跟导演说「以后都这样」。'))))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-taste .cb-taste-say{margin:8px 0 16px;color:var(--sub);font-size:14px;line-height:22px}
 .cb-taste-add{display:flex;align-items:flex-end;gap:8px;padding:8px 8px 8px 16px;border-radius:16px;background:var(--raise);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-taste-add:focus-within{box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-taste textarea{display:block;flex:1;min-width:0;width:100%;min-height:44px;max-height:320px;padding:10px 0;field-sizing:content;overflow:auto;color:var(--ink);font-size:15px;line-height:24px}
 .cb-taste textarea::placeholder{color:var(--dim)}
 .cb-models .cb-taste-main,.cb-models .cb-taste-main:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-taste-list{margin-top:24px}
 .cb-taste-n{flex:none;color:var(--dim);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-taste-items{padding:0 0 8px}
 .cb-taste .cb-taste-item{display:block;width:100%;min-height:44px;height:auto;padding:10px 16px;border-radius:0;text-align:left;white-space:normal;font-weight:400}
 .cb-taste .cb-taste-item:hover{background-color:color-mix(in oklab,var(--raise) 92%,var(--ink))}
 .cb-taste-item b{display:block;color:var(--ink);font-size:14px;line-height:22px;font-weight:500;overflow-wrap:anywhere}
 .cb-taste-item span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin-top:2px;color:var(--dim);font-size:13px;line-height:20px;overflow-wrap:anywhere}
 .cb-taste-edit{margin:4px 8px;padding:4px 8px 8px;border-radius:12px;background:var(--well);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-taste-edit textarea{padding:8px}
 .cb-taste-acts{display:flex;align-items:center;gap:8px}
 .cb-taste-gone{display:flex;align-items:center;gap:12px;min-height:52px;padding:4px 16px;color:var(--sub);font-size:14px}
 .cb-taste-none{margin:24px 2px;color:var(--sub);font-size:14px;line-height:22px}
}`)
