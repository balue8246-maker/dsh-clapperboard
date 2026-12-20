    // ------------------------------------------------------------------ other takes of a shot (task AG)
    // A cell whose shot was shot more than one way across the cuts carries the stacked mark at its bottom right (blue once
    // he put in another take). Pressing it grows that shot's takes out of the cell, each its own picture from the cut it is
    // in, newest first; one press puts it in his cut and plays from there. A press anywhere else folds them.
    function useTakes({cut,cells,film}){
      const [open,setOpen]=useState(null),box=useRef()
      useEffect(()=>{
        if(!open)return
        const away=e=>{if(!e.target.closest('.cb-cut-takes,.cb-cut-pile'))setOpen(null)}
        document.addEventListener('pointerdown',away,true)
        return ()=>document.removeEventListener('pointerdown',away,true)
      },[!!open])
      useEffect(()=>{setOpen(null)},[cut?.label,cut?.film])
      // How many takes each shot of the director's cut has: one table for the strip, built again only when that list changes.
      // A cell asks the table (not a walk over every shot); the first shot of an id is the one count() read before as well.
      const takes=React.useMemo(()=>{
        const m=new Map()
        for(const s of cut?.shots||[]){const id=s.id;if(!m.has(id))m.set(id,s.takes||1)}
        return m
      },[cut?.shots])
      if(!cut)return {badge:()=>null,panel:null}
      const shotOf=c=>c.s.clip?c.s.clip.shot:c.s.id
      const count=c=>takes.get(shotOf(c))||1
      async function show(i){
        const c=cells[i],shot=shotOf(c)
        if(open?.i===i)return setOpen(null)
        setOpen({i,shot,list:null})
        try{
          const list=await request('takes',{film,shot})
          setOpen(o=>o&&o.i===i?{...o,list}:o)
        }catch(e){setOpen(null)}
      }
      function choose(k){
        const i=open.i,b=cut.from(),c=b[i]
        setOpen(null)
        if(!c||c.shelf)return
        let next=b
        if(c.version!==k.version||c.in||c.out!==k.frames){
          next=b.map((x,j)=>j===i?{...x,version:k.version,start:k.start,full:k.frames,in:0,out:k.frames}:x)
          // A take starts his cut (if none was up) on that take: it plays from the clip's start, as it always has.
          cut.edit(next,cutStart(next,i))
        }
        // The take that is already there and no cut of his up: nothing goes in, the director's picture plays from that shot.
        if(next===b&&!cut.on)return cut.watch(c.start)
        const at=cutStart(next,i)
        cut.setPos(at);cut.setSel(c.key);cut.setGlanced(null);cut.setPlaying(true)
      }
      const using=open&&(cut.on?cut.segs[open.i]?.version:cut.label)
      const c=open&&cells[open.i]
      return {
        badge(c,i){
          if(!c.s.id||count(c)<2)return null
          const changed=!!c.s.clip&&!c.s.clip.shelf&&c.s.clip.version!==cut.label
          return h('button',{type:'button',className:'cb-cut-ui cb-cut-pile'+(changed||open?.i===i?' cb-on':''),'aria-label':t('这个镜头拍过几种，点开换一种'),title:t('这个镜头拍过几种，点开换一种'),
            'aria-expanded':open?.i===i,disabled:cut.locked||(!cut.editable&&!!cut.any),onClick:()=>show(i)},icon('takes'))
        },
        panel:!!c&&h('div',{ref:box,className:'cb-cut-takes',style:{'--at':c.x+c.w/2-(cutNow.strip?.off||0)+'px'}},
          (open.list||[1,2]).map((k,n)=>typeof k!=='object'?h('i',{key:n,className:'cb-cut-take cb-cut-wait'}):
            btn(group(h('img',{alt:'',draggable:false,src:thumb(film,k.version,open.shot)}),span('cb-cut-when',k.version===using?t('现在用的'):open.list.length===2?t('之前一版'):stamp(k.at)),
              k.version===using&&span('cb-cut-check',icon('check'))),()=>choose(k),'cb-cut-take'+(k.version===using?' cb-on':''),{key:k.version})))
      }
    }
