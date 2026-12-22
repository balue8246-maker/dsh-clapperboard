    // ------------------------------------------------------------------ other takes of a shot (task AG)
    // A shot filmed more than one way across the cuts: its takes are the first tab of 换一种 (44-pick.js), beside the samples
    // the director makes, and are chosen the same way. A press on one plays it over the picture and changes nothing; 用这个
    // puts it in his cut and plays from there, one step he can take back. On the strip the stacked mark at a cell's bottom
    // right opens the same tab: it shows under the pointer and on the picked cell (blue, and always there, once he put in
    // another take). On a cell so narrow that a 44 button would lie over its middle there is no button: a press anywhere on
    // it picks the shot, and 换一种 on the row has its takes, as for every cell; the blue mark there only tells.
    const TAKES='拍法'
    function useTakes({id,v,label,shot,open,close,fail,data}){
      const [list,setList]=useState(null),[peek,setPeek]=useState(null),of=open&&shot?shot.id:null
      useEffect(()=>{
        setList(null);setPeek(null)
        if(!of)return
        let live=true
        request('takes',{film:id,shot:of}).then(x=>{if(live)setList(Array.isArray(x)?x:[])},e=>{if(live){close();fail(e)}})
        return ()=>{live=false}
      },[id,label,of])
      // The clip in front of him in the cut on the strip, or nothing where a take cannot go in (his cut sent, the
      // director's picture up over his own cut, a shelf clip).
      const front=()=>{
        const ct=cutNow.ct,i=ct?.editable?ct.here().index:-1,c=i<0?null:ct.from()[i]
        return c&&!c.shelf&&c.shot===shot?.id?{ct,c,i}:null
      }
      function put(k){
        const at=front()
        close()
        if(!at)return
        const {ct:cut,c,i}=at,next=cut.from().map((x,j)=>j===i?{...x,version:k.version,start:k.start,full:k.frames,in:0,out:k.frames}:x)
        // A take starts his cut (if none was up) on that take: it plays from the clip's start, as it always has.
        cut.edit(next,cutStart(next,i))
        cut.setPos(cutStart(next,i));cut.setSel(c.key);cut.setGlanced(null);cut.setPlaying(true)
      }
      const name=(k,n,using)=>k.version===using?t('现在用的'):list.length===2?t(n?'之前一版':'最新一版'):stamp(k.at)
      return {
        any:()=>(shot?.takes||1)>1&&!!front(),
        cover:peek&&group(h('div',{className:'cb-pick-cover','aria-hidden':true,key:'take'+peek.version},
          h(TakePeek,{film:id,shot:shot?.id,k:peek,fps:data.versions.find(x=>x.label===peek.version)?.fps||v.fps})),
          peek.version!==front()?.c.version&&pickNote(t('只是看看，还没算数'))),
        part(){
          const c=front()?.c,using=c?.version
          // The take in use, cut shorter by him: using it again gives it its whole length back.
          const fresh=peek&&c&&(peek.version!==using||c.in>0||c.out!==peek.frames)
          return {act:fresh&&btn(t('用这个拍法'),e=>{put(peek);if(!e.detail)focusSoon('.cb-view .cb-film')},'cb-primary cb-pick-use',{'data-act':'take-use'}),
            body:pickWall((list||[1,2]).map((k,n)=>typeof k!=='object'?h('i',{key:n,className:'cb-pick-tile cb-pick-wait-tile'}):
              h(PickTile,{key:k.version,on:k.version===using,up:peek===k,name:name(k,n,using),pick:()=>setPeek(peek===k?null:k)},
                h('img',{alt:'',draggable:false,src:thumb(id,k.version,shot.id)}))))}
        }
      }
    }
    // One take over the picture, round and round without sound. Its thumbnail stands there until its own first frame is up,
    // so nothing of the shots around it ever shows.
    function TakePeek({film,shot,k,fps}){
      const el=useRef(),[up,setUp]=useState(false)
      useEffect(()=>{
        const video=el.current,from=k.start/fps,to=(k.start+Math.max(1,k.frames-1))/fps
        let handle
        const again=()=>{video.currentTime=from+.001;video.play().catch(()=>{})}
        const step=(_,m)=>{
          if(m.mediaTime>=to-.001)again()
          else if(m.mediaTime>=from-.02)setUp(true)
          handle=video.requestVideoFrameCallback(step)
        }
        handle=video.requestVideoFrameCallback(step)
        video.addEventListener('loadedmetadata',again);video.addEventListener('ended',again)
        if(video.readyState)again()
        return ()=>{video.cancelVideoFrameCallback(handle);video.removeEventListener('loadedmetadata',again);video.removeEventListener('ended',again);video.pause()}
      },[])
      return group(h('img',{alt:'',src:thumb(film,k.version,shot)}),h('video',{ref:el,src:media(film,k.version),muted:true,playsInline:true,preload:'auto',style:{opacity:up?1:0}}))
    }
    // The mark on a cell. How many takes each shot has comes from one table, built again only when the director's list changes.
    function useTakeMark({cut,current,picked,seek,pick,disabled}){
      const takes=React.useMemo(()=>{
        const m=new Map()
        for(const s of cut?.shots||[])if(!m.has(s.id))m.set(s.id,s.takes||1)
        return m
      },[cut?.shots])
      return c=>{
        const clip=c.s.clip
        if(!cut||disabled||cut.locked||!cut.editable||!c.s.id||(takes.get(clip?clip.shot:c.s.id)||1)<2)return null
        const changed=!!clip&&!clip.shelf&&clip.version!==cut.label
        if(c.w<96)return changed&&c.w>=64?span('cb-cut-pile cb-on cb-cut-tell',icon('takes')):null
        return h('button',{type:'button',className:'cb-cut-ui cb-cut-pile'+(changed?' cb-on':''),tabIndex:c.s.id===picked?0:-1,
          'aria-label':t('这个镜头拍过几种，点开换一种'),title:t('这个镜头拍过几种，点开换一种'),
          onClick:e=>{if(c.s.id!==current?.id)seek(c.s.start);pick?.(TAKES,!e.detail,clip?clip.shot:c.s.id)}},icon('takes'))
      }
    }
    STYLES.push(`
 .cb-view .cb-cut-pile{position:absolute;z-index:3;right:0;bottom:0;display:grid;place-items:end;width:44px;height:44px;padding:0;background:none;opacity:0;pointer-events:none;
  transition:opacity 140ms var(--curve)}
 .cb-view :is(.cb-cell:is(:hover,.hov,.pick)>.cb-cut-pile,.cb-cut-pile.cb-on,.cb-cut-pile:focus-visible){opacity:1;background:none;pointer-events:auto}
 .cb-view .cb-cut-pile.cb-cut-tell{pointer-events:none}
 .cb-view .cb-cut-pile:not(:disabled):hover{background:none}
 .cb-cut-pile svg{width:24px;height:24px;margin:4px;padding:4px;border-radius:4px;background:#161618dd;color:var(--ink)}
 .cb-view .cb-cut-pile:hover svg{background:var(--raise-2)}
 .cb-view .cb-cut-pile.cb-on svg{background:var(--accent);color:var(--white)}
`)
