    // A choice always belongs to a specific plan and study revision. Never read OCR,
    // captions or the director's free-form labels into the outgoing instruction.
    const studyAspects=['节奏','构图','光色']
    const studyTime=s=>s.toFixed(2)+'s'
    const studySpan=(study,plan,i)=>studyTime(plan.beats[i].start)+' – '+studyTime(plan.beats[i+1]?.start??study.duration)
    function studyChoices(study,mode,picks){
      const plan=study?.[mode]
      if(!plan||!['local','director'].includes(mode))return []
      return plan.beats.flatMap((beat,i)=>{
        const tags=studyAspects.filter(tag=>picks[i]?.includes(tag))
        if(!tags.length||!study.frames[beat.frame])return []
        return [{i,frame:beat.frame,span:studySpan(study,plan,i),tags}]
      })
    }
    function studyBrief(choices,pair,extra){
      const lines=choices.map(c=>`${c.span}（取样 #${c.frame}）学${c.tags.join('和')}`)
      if(pair)lines.push(`请对比 ${pair}，指出能从两帧看出的变化`)
      if(extra.trim())lines.push(extra.trim())
      if(choices.length)lines.push('逐段对照我指定的取样，说清依据和换成自己素材的拍法。其余段只作上下文。取样不足的地方请标出来。')
      return lines.join('。 ')
    }
    function flipAspect(picks,i,tag){
      const current=picks[i]||[]
      return {...picks,[i]:current.includes(tag)?current.filter(x=>x!==tag):[...current,tag]}
    }
