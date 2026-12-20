    // 轮询回来的答案和上一轮逐字段一样，就不 setState、不重画。任何一个字段变了（多一个、少一个、数组顺序变了）都是新答案。
    // 纯函数、不看 key 的顺序：test/eff-poll.test.js 直接从这里的源码取它来跑。
    function pollSame(a,b){
      if(a===b)return true
      if(typeof a!=='object'||a===null||typeof b!=='object'||b===null)return false
      if(Array.isArray(a)!==Array.isArray(b))return false
      if(Array.isArray(a))return a.length===b.length&&a.every((x,i)=>pollSame(x,b[i]))
      const ka=Object.keys(a),kb=Object.keys(b)
      if(ka.length!==kb.length)return false
      return ka.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&pollSame(a[k],b[k]))
    }
    // One poll for the sidebar and library. A visit pins each film's slot until we leave.
    let rows, listError, timer, generation=0, stranded=[]
    const subscribers = new Set()
    function publishList(next,error) {
      rows=next; listError=error
      subscribers.forEach(fn=>fn())
    }
    async function refreshList(quiet) {
      const token=++generation
      try {
        const data=await request('films')
        if(token!==generation)return
        const failed=data.migration?.failed||[]
        // A quiet (timer) poll that brought back exactly what is on screen is not published: nothing redraws.
        if(quiet===true&&!listError&&pollSame(rows,data.films)&&pollSame(stranded,failed))return
        stranded=failed;publishList(data.films)
      } catch(e) { if(token===generation) publishList(rows,e) }
    }
    function useFilms() {
      const [,refresh]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        subscribers.add(refresh)
        if(subscribers.size===1) {
          refreshList()
          timer=setInterval(()=>{if(!document.hidden) refreshList(true)},15000)
        } else refresh()
        return ()=>{subscribers.delete(refresh); if(!subscribers.size) clearInterval(timer)}
      },[])
      return rows
    }
    const group=(...children)=>h(Fragment,null,...children)
    const tool=(name,label,click,props={})=>btn(icon(name),click,'cb-tool',{title:t(label),'aria-label':t(label),...props})
    const sidOf=f=>f?.director?.id||f?.session?.id
    const time=s=>pad(Math.floor(s/60))+':'+pad(Math.floor(s%60))
    const media=(film,version)=>url('video',{film,version})
    const thumb=(film,version,shot)=>url('thumb',{film,version,shot})
    const failure=(err,retry)=>err&&h(Notice,{err,retry})
    function useLoad(path,params,enabled=true){
      const key=enabled?url(path,params):''
      const [value,set]=useState({})
      const [rev,reload]=React.useReducer(n=>n+1,0)
      const now=useRef(value);now.current=value
      const ticket=useRef(0)
      useEffect(()=>{
        if(!key)return
        const token=++ticket.current
        request(path,params).then(data=>{if(token===ticket.current)set({key,data})},error=>{if(token===ticket.current)set({key,error})})
        return ()=>{if(token===ticket.current)ticket.current++}
      },[key,rev])
      // 轮询：答案和手上的逐字段一样就不 setState（不重画）；变了才 set。reload() 仍然强制换一份。
      async function reloadSame(){
        if(!key)return
        const token=++ticket.current
        try{
          const data=await request(path,params)
          if(token!==ticket.current)return
          const cur=now.current
          if(cur.key===key&&pollSame(cur.data,data))return
          now.current={key,data};set({key,data})
        }catch(error){
          if(token!==ticket.current)return
          const cur=now.current
          if(cur.key===key&&cur.error&&String(cur.error)===String(error))return
          now.current={key,error};set({key,error})
        }
      }
      return {...(value.key===key?value:{}),reload,reloadSame}
    }
    function Cover({film,label=film.latest?.label}){
      const {data}=useLoad('shots',{film:film.id,version:label},!!label)
      const shot=data?.shots[Math.min(3,data.shots.length-1)]
      return div('cb-print',h('strong',null,film.title),shot&&h('img',{src:thumb(film.id,label,shot.id),alt:'',loading:'lazy',
        onLoad:e=>{e.target.hidden=false},onError:e=>{e.target.hidden=true}}))
    }
    function Finder({q,set,label}){
      return div('cb-line',icon('search'),h('input',{autoFocus:true,value:q,'aria-label':t(label),onChange:e=>set(e.target.value),
        onKeyDown:e=>{if(e.key==='Escape')set(null)}}),tool('close','关闭',()=>set(null)))
    }
    // The films themselves (their covers, rename, copy, delete, the bin) live in the films rail: 12-rail.js.

    // Old deliveries sometimes contain production codes in prose. Never use shot.note as a caption.
    const words=text=>String(text||'').replace(/\b(?:[vtcsfbde]\d+[a-z0-9_-]*|f_\w+|fsum\d+|\d+:\d+\+\d+)\b/gi,'').trim()
    function changes(v,kind){
      return (v[kind]||[]).flatMap((item,i)=>{
        const ids=item.shots?.length?item.shots:[null]
        return ids.map(shot=>({key:kind+i+'/'+shot,kind,index:i,ack:item.ack||null,shot,say:words(item.say??item)}))
      })
    }
    function tasksFor({film,versions,notes}){
      const v=versions.at(-1)
      if(!v)return []
      const unseen=film.seen!==v.label
      const tasks=unseen?changes(v,'changed').filter(x=>x.shot&&!x.ack):[]
      for(const n of notes.filter(n=>n.answer?.version===v.label||n.state==='review')){
        const shot=n.answer?.shots?.[0]||n.shot?.id
        const item=tasks.find(x=>x.shot===shot&&!x.note)
        if(item)item.note=n
        else if(n.state==='review')tasks.push({kind:'changed',key:n.id,note:n,shot,say:words(n.answer?.text)})
      }
      for(const q of v.decide||[]){
        if(!notes.some(n=>n.decision?.version===v.label&&n.decision.id===q.id))
          tasks.push({key:'q/'+q.id,kind:'question',q,shot:q.options.find(o=>o.shot)?.shot})
      }
      if(unseen)tasks.push(...changes(v,'open').filter(x=>!x.ack))
      return tasks.filter(item=>!item.note||item.note.state==='review')
    }

