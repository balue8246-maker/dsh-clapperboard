    // ------------------------------------------------------------------ 多来点 / 少来点 (task AD)
    // One press says it about the picked shot, the same press again takes it back. Nothing goes into the composer: the
    // director reads his reactions himself. The strip shows them at once; the shot list catches up on its next load.
    function useReact({id,label,shots,shot,fail,setOffer}){
      const [mine,setMine]=useState({})
      useEffect(()=>setMine({}),[id,label])
      const of=shotId=>shotId in mine?mine[shotId]:shots.find(x=>x.id===shotId)?.react??null
      async function send(shotId,value,was){
        setMine(m=>({...m,[shotId]:value}))
        try{await post('react',{film:id,version:label,shot:shotId,value});return true}
        catch(e){setMine(m=>({...m,[shotId]:was}));fail(e);return false}
      }
      async function set(value){
        if(!shot)return
        const shotId=shot.id,was=of(shotId),next=was===value?null:value
        if(await send(shotId,next,was))setOffer({id:'react'+performance.now(),kind:'react',act:()=>send(shotId,was,next)})
      }
      return {of,set,value:shot?of(shot.id):null}
    }
