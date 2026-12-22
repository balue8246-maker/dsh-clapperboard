    // Preview one take per span. Keep the original study selections intact for the director.
    function tryFromStudy(study,plan,picks){
      const duration=study?.duration,beats=plan?.beats
      if(!Number.isFinite(duration)||duration<=0||!Array.isArray(beats))return null
      const cuts=[],takes=[]
      let selected=false,partial=false
      for(const [i,beat] of beats.entries()){
        const start=beat?.start
        if(!Number.isFinite(start)||start<0||start>=duration||(i&&start<=beats[i-1].start))return null
        if(!i&&start>0){cuts.push(0);takes.push(0)}
        // flipAspect stores click order. studyChoices orders tags for the written brief instead.
        const tags=Array.isArray(picks?.[i])?picks[i].filter(tag=>studyAspects.includes(tag)):[]
        if(tags.length)selected=true
        if(tags.some(tag=>tag!==tags[0]))partial=true
        const take=tags.length?studyAspects.indexOf(tags[0]):0
        if(takes.at(-1)===take)continue
        if(takes.length===8){partial=true;continue}
        cuts.push(start/duration);takes.push(take)
      }
      if(!selected)return null
      cuts.push(1)
      // Match TryScreen's minimum after merging. Reserve space for every remaining take.
      const min=.05
      for(let i=1;i<takes.length;i++){
        const next=Math.min(1-(takes.length-i)*min,Math.max(cuts[i-1]+min,cuts[i]))
        if(Math.abs(next-cuts[i])>1e-9){cuts[i]=next;partial=true}
      }
      const result={cuts,picks:takes}
      if(partial)result.partial=true
      return result
    }
    // One button for the parts: with the playhead at a cut it takes that cut out (the part keeps the take on its left),
    // anywhere else it cuts there. null: there is no room, or there are eight parts already.
    const TRY_MIN=.05
    function tryKnife({cuts,picks},pos,running=false){
      const n=Math.max(0,cuts.findIndex((end,i)=>i>0&&(end>pos+1e-9||end===1))-1)
      const near=running?-1:cuts.findIndex((c,i)=>i>0&&i<cuts.length-1&&Math.abs(c-pos)<TRY_MIN/2)
      if(near>0)return {join:true,at:cuts[near],cuts:cuts.filter((_,i)=>i!==near),picks:picks.filter((_,i)=>i!==near)}
      const lo=cuts[n]+TRY_MIN,hi=cuts[n+1]-TRY_MIN
      if(picks.length>=8||lo>hi+1e-9)return null
      // At the very start or end of a part he has not said where: the middle.
      const at=running||pos>cuts[n]+TRY_MIN/2&&pos<cuts[n+1]-TRY_MIN/2?Math.max(lo,Math.min(pos,hi)):(lo+hi)/2
      return {join:false,at,cuts:[...cuts.slice(0,n+1),at,...cuts.slice(n+1)],picks:[...picks.slice(0,n+1),picks[n],...picks.slice(n+1)]}
    }
