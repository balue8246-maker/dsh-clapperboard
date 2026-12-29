import { maxStudySeconds } from './ref-frames.js'

// A reading is a hypothesis tied to sampled evidence, not a popularity score.
// OCR-only cues must survive removal of the repeated title/watermark.
const cues = [
  ['ask',/为什么|怎么|哪[种个款]|能不能|有没有|[?？]|吗[呀啊呢]?($|\s)|\b(why|how|which)\b/i,'字幕提问','若结尾回应同一件事，观众可以先猜再验证。','拍出具体困扰，让人能猜结果；先别露答案。'],
  ['compare',/对比|相比|区别|左边.*右边|\bvs\.?\b|before\s*\/\s*after/i,'字幕作比较','核对两种状态是否真的同条件，光线和机位也会造成差异。','固定角度和条件，拍同一个动作的两种状态。'],
  ['step',/第[一二三四五六七八九十\d]+[步招]|先把|接着把|然后把|最后一步|\bstep\s*\d/i,'标出步骤','每次只交代一个动作，降低跟做难度。少了中间状态就看不出怎么复现。','拍手从哪里开始、做了什么、停在哪里。'],
  ['result',/结果[是为:：]|成品|做好了|完成了|答案|最终效果|揭晓|\bresult\b/i,'字幕提到结果','先给出能核对的结果，再看它是怎么来的。只说结论会少一个信任依据。','给结果一个完整画面，再让人看到它如何发生。'],
  ['test',/实测|测[试量]|计时|称重|刻度|温度计|\d+(\.\d+)?\s*(秒|分钟|小时|毫升|厘米|℃|度|克|[mk]?g\b|ml\b)/i,'字幕给出线索','时间、读数或测试动作提供了核对的机会。出现数字不等于测过。','拍清条件和实际读数；没有实测就只展示能确认的细节。'],
  ['save',/记得收藏|转发给|照着做|试试看|保存下来/,'留个用法','把看完后的下一步说具体，可能更容易记住；不能据此推断收藏量。','用一个真实场景收尾，说明下次何时能用上。'],
]
const fallback = ['look',null,'对照取样','抽帧不能区分剪辑、镜头运动和物体移动。','固定机位和光线，拍两种状态再对看。']
const byId = Object.fromEntries([...cues,fallback].map(c=>[c[0],c]))
const words = s=>String(s||'').normalize('NFKC').replace(/https?:\/\/\S+/gi,'').split(/[\s|｜]+/).filter(w=>w.length>1)
const clean = s=>s.replace(/[^\p{Letter}\p{Number}]/gu,'')
function overlap(a,b){
  const pairs=s=>{const line=[...clean(s)];return new Set(line.slice(1).map((c,i)=>line[i]+c))}
  const x=pairs(a),y=pairs(b)
  if(!x.size||!y.size)return 0
  return [...x].filter(k=>y.has(k)).length/Math.min(x.size,y.size)
}

const time=f=>`${+f.at.toFixed(2)} 秒`
const hasTone=v=>v?.share>=30
const swatch=v=>`${v.name}色块约占 ${v.share}%`
function brightness(f){
  if(f.visual)return f.visual.light
  if(!/^#[0-9a-f]{6}$/i.test(f.color))return NaN
  const [r,g,b]=f.color.slice(1).match(/../g).map(c=>parseInt(c,16))
  return Math.round((.299*r+.587*g+.114*b)*100/255)
}
// Only compare neighbours: zones and change are relative to the previous
// sample, not the first shot of a beat or an inferred cut.
function pairAt(frames,i){
  if(!i)return null
  const a=frames[i-1],b=frames[i],x=a.visual,y=b.visual,delta=b.change||0
  const zones=b.zones||[],peak=Math.max(...zones)
  const band=peak>.045&&peak>.66*zones.reduce((sum,v)=>sum+v,0)?['上部','中部','下部'][zones.indexOf(peak)]:null
  const tone=hasTone(x)&&hasTone(y)&&x.name!==y.name&&delta>=.075
  const light=brightness(b)-brightness(a)
  const shift=x?.detail&&y?.detail&&x.detail!==y.detail&&delta>=.04
  if(!band&&!tone&&!shift&&Math.abs(light||0)<12&&delta<.15)return null
  const before=i-1,after=i
  const stable=b.interval?.held>=.24 && (a.interval?.held>=.24||before>0&&a.change<.065)
  const score=delta+(band||shift ? .15 : 0)+(stable ? .3 : 0)-(b.interval?.jumps>1 ? .15 : 0)
  let caption,thesis,role,adapt,test
  if(band||shift){
    const where=band||y.detail
    caption=band?`两张取样的差异主要在画面${where}`:`色块边界先集中在${x.detail}，再集中到${y.detail}`
    thesis=band?`可以只改变画面${where}，给前后两张留一个共同的参照`:`可试着让细节从${x.detail}移到${y.detail}，把另一侧留给文字`
    role=band?`${where}变化`:`细节偏${where}`
    adapt=`让新细节出现在${where}，其余位置保持不变，方便对照。`
    test=`遮住画面${where}再对看，差别还在吗？先排除字幕或水印变化。`
  }else if(tone){
    caption=`前一张${swatch(x)}，后一张${swatch(y)}`
    thesis=`从${x.name}色转向${y.name}色，可以用这次换色分出前后两段`
    role=`转为${y.name}色调`
    adapt=`保持构图不变，换成偏${y.name}的底色，给下一段一个颜色标记。`
    test='把两段的底色统一，看看还能不能一眼分出前后。若能，重点可能在轮廓而非颜色。'
  }else if(Math.abs(light)>=12){
    caption=`平均亮度从 ${brightness(a)}% 变为 ${brightness(b)}%`
    thesis=light>0?'可以试试先压暗再提亮，把新信息放在亮起来的一刻':'可以试试由亮转暗，用明暗变化隔开两段'
    role=light>0?'画面变亮':'画面变暗'
    adapt=`保持位置不变，把背景调${light>0?'亮':'暗'}，只用亮度划出下一段。`
    test='把两张调到同样亮再对看，变化是否还明显？核对有没有黑场或闪光。'
  }else{
    caption=`两张取样的色块平均相差约 ${Math.round(delta*100)}%（按 RGB 满量程）`
    thesis=`${time(a)}和 ${time(b)} 的色块分布差别大，可先试着保留一处轮廓再换景`
    role='色块重新分布'
    adapt='保持一个相同的轮廓作参照，再换周围的颜色或位置。'
    test='对齐两帧里相同的边缘再看，差异来自局部变化，还是整幅画面都换了？'
  }
  return {before,after,caption,score,stable,thesis,role,adapt,test}
}

function visualNotes(frames){
  const style=[],colors=new Map(),bands=new Map()
  for(const {visual:v} of frames){
    if(hasTone(v))colors.set(v.name,(colors.get(v.name)||0)+1)
    if(v?.detail)bands.set(v.detail,(bands.get(v.detail)||0)+1)
  }
  const most=m=>[...m].sort((a,b)=>b[1]-a[1])[0]||[]
  const [color,n]=most(colors),[band,m]=most(bands)
  if(n>=2)style.push(`${frames.length} 张取样中，${n} 张的${color}色块占比最高且至少三成。`)
  if(m>=2)style.push(`${m} 张的色块边界集中在画面${band}，可把文字排在另一侧。`)
  const jumps=frames.reduce((sum,f)=>sum+(f.interval?.jumps||0),0)
  if(jumps)style.push(`逐帧有 ${jumps} 次明显跳变，闪光或快速移动也会造成跳变。`)
  const moving=frames.findLastIndex(f=>f.interval?.changing>=.24)
  if(moving>0)style.push(`${time(frames[moving-1])}到 ${time(frames[moving])}之间，色块连续变化约 ${frames[moving].interval.changing.toFixed(2)} 秒。`)
  if(!style.length&&frames.length&&Number.isFinite(brightness(frames[0])))style.push(`开场取样平均亮度 ${brightness(frames[0])}%，收尾 ${brightness(frames.at(-1))}%。`)
  return style
}
export function studyPlan({frames,duration}){
  const count=new Map()
  for(const f of frames)for(const w of new Set(words(f.text)))count.set(w,(count.get(w)||0)+1)
  const rows=frames.map((f,i)=>{
    const text=words(f.text).filter(w=>count.get(w)<frames.length*.85).join(' ')
    const cue=cues.find(([,re])=>re.test(text))
    return {i,at:f.at,text,kind:cue?.[0]||'look',delta:f.change||0,pair:pairAt(frames,i)}
  })
  // Pick evidence-bearing changes, not evenly spaced thirds. Stable text can span several frames.
  const groups=[]
  for(const r of rows){
    const last=groups.at(-1),named=r.kind!=='look',transition=last&&named&&last.kind!==r.kind
    const newText=r.text&&last?.text&&overlap(r.text,last.text)<.25
    const next=last&&r.at-last.start>=.6&&duration-r.at>=.55&&
      (transition||named&&newText&&r.text.length>=4||r.pair&&(!named||newText))
    if(!last||next)groups.push({...r,start:last?r.at:0,score:(named?2:0)+(r.pair?.score??r.delta)})
    else if(named&&(last.kind==='look'||last.kind===r.kind&&last.text.length<r.text.length))Object.assign(last,r)
  }
  const chosen=groups.length<=6?groups:[groups[0],...groups.slice(1,-1).sort((a,b)=>b.score-a.score).slice(0,4).sort((a,b)=>a.start-b.start),groups.at(-1)]
  const beats=chosen.map(({i,kind,text,start,pair},n)=>{
    const [, ,role,why,adapt]=byId[kind],end=chosen[n+1]?.start??duration
    const v=frames[i].visual
    const motion=frames.some(f=>f.at>start&&f.at<end&&f.interval?.changing>=.24)?'move':'still'
    const layout=v?.detail==='上部'?'image-first':v?.detail==='下部'||['ask','step'].includes(kind)?'heading-first':'image-first'
    const facts=[]
    if(text)facts.push(`画面文字「${text.slice(0,65)}」`)
    if(pair)facts.push(`与 ${time(frames[i-1])} 对看：${pair.caption}`)
    else if(hasTone(v))facts.push(swatch(v))
    if(v?.detail)facts.push(`色块边界集中在${v.detail}`)
    const beat={frame:i,start,role,why,adapt,kind,motion,layout,
      evidence:facts.join('。')||'这张取样没有足够的文字或色块线索。'}
    if(kind==='look'&&pair)Object.assign(beat,{role:pair.role,adapt:pair.adapt,why:pair.test})
    else if(kind==='look'&&!n&&hasTone(v))Object.assign(beat,{role:`以${v.name}色开场`,adapt:`把${v.name}色留作底色，先让人记住一处清晰的轮廓。`})
    return beat
  })
  const best=rows.map(r=>r.pair).filter(Boolean).sort((a,b)=>b.score-a.score)[0]
  const kinds=beats.map(b=>b.kind),named=kinds.filter(k=>k!=='look'),first=named[0]
  const laterThan=(x,y)=>kinds.indexOf(x)>=0&&kinds.lastIndexOf(y)>kinds.indexOf(x)
  const answer=['result','test','compare'].some(k=>laterThan('ask',k))
  const steps=named.filter(k=>k==='step').length
  let thesis=first?`「${byId[first][2]}」是文字线索，还需核对画面`:'还没有找到能区分前后两段的画面证据'
  let test='删掉中间的变化，是否还能一眼看懂前后差异？'
  const sequence=first==='ask'&&answer||first==='result'&&(laterThan('result','step')||laterThan('result','test'))||steps>=2
  if(first==='ask'&&answer){
    thesis='从字幕看，可能是先让人猜，再给判断依据'
    test='试把答案移到开头：如果下一镜就没必要看了，值得借的是揭晓顺序。'
    const last=beats.find((b,i)=>i>kinds.indexOf('ask')&&['test','result','compare'].includes(b.kind))
    last.why='这一步可能在回应前面的问题。核对两处谈的是不是同一件事；无关的数字不能作答。'
    last.adapt='回到开头的同一场景，让结果直接回答问题。'
  }else if(first==='result'&&sequence){
    thesis='字幕先亮结果，再倒回去讲做法'
    test='去掉第一眼的结果，后面那几个动作还值得学吗？如果不值得，就保留倒叙。'
  }else if(steps>=2){
    thesis=`字幕分 ${steps} 次提示做法，可以试着让上一步的终点接住下一步`
    test='拿掉中间一步，第一次看的人还能照着做吗？'
  }else if(best){
    thesis=best.thesis
    test=best.test
  }else if(first==='compare')test='只看其中一边，差别还明显吗？若不明显，比起配色更该保留同机位对照。'
  else if(first==='ask')test='尚未从字幕中找到明确回答。看结尾是否用画面作答，不要只学开场提问。'
  else if(!first){
    const v=frames[0]?.visual
    if(hasTone(v))thesis=`开场${swatch(v)}，可先借配色，不急着换镜头`
    test='对照开头和收尾，遮住字幕再看，哪些轮廓或配色始终没变？'
  }
  const far=frames.filter(f=>f.fromOpen>.22),back=frames.filter(f=>f.at>far.at(-1)?.at&&f.fromOpen<.055)
  const returns=beats.length>=3&&far.length>=2&&back.length>=2&&far.at(-1).at-far[0].at>=.3&&back.at(-1).at-back[0].at>=.3
  if(!sequence&&returns){
    thesis='离开开场画面，再回到相似的色块分布'
    test='把中间段拿掉，首尾还能看出差异吗？如果不能，那一段可能在解释过程；也可能只是循环转场。'
    Object.assign(beats[0],{role:'建立基准',adapt:'用固定机位拍清初始状态，留出可对照的边缘。'})
    Object.assign(beats.at(-1),{role:'回到开场',why:'相似的画面能减少重新找主体的时间，也可能只是片尾重复。',adapt:'回到开始时的机位和光线，只改变希望观众注意的地方。'})
  }
  const style=visualNotes(frames)
  for(const [n,beat] of beats.entries()){
    if(n>0&&beat.kind==='step'&&beats[n-1].kind==='step'){
      beat.why='这一段接着上一步，检查前一个动作的终点能否成为这里的起点。'
      beat.adapt='沿用上一步完成时的状态，拍下一步带来的具体变化。'
    }
  }
  if(returns&&sequence)style.push('画面中途明显改变，收尾色块又接近开头。核对是不是在用同机位对照。')
  const supported=sequence||returns||chosen.some(r=>r.pair?.stable)
  const plan={thesis,test,beats,style,weak:!supported||beats.length<2}
  if(best)plan.contrast={before:best.before,after:best.after,caption:best.caption}
  return plan
}

// Only selected structural fields reach the renderer. Never pass a reference asset or caption.
export function studyGrid(source,plan){
  // The series editor can reopen at most 120 s. Keep the original evidence
  // times in the report and scale only the trial grid, on cumulative cuts.
  const fps=24,scale=Math.min(1,120/source.duration),tick=t=>Math.round(fps*scale*t)
  if(!Array.isArray(plan.beats)||plan.beats.length<2||plan.beats.length>8||source.duration>maxStudySeconds)throw Error('bad_beats')
  const beats=plan.beats.map((b,i)=>{
    const f=source.frames[b.frame],next=plan.beats[i+1]
    const start=tick(b.start),frames=tick(next?.start??source.duration)-start
    if(!f||!Number.isInteger(frames)||frames<8||(!i&&start!==0)||f.at+1/fps<b.start||next&&f.at>=next.start)throw Error('bad_evidence')
    const color=hasTone(f.visual)?f.visual.tone:f.color
    return {id:`b${i+1}`,frames,background:/^#[0-9a-f]{6}$/i.test(color)?color:'#f6eedc',
      layout:b.layout==='image-first'?'image-first':'heading-first',motion:b.motion==='move'?'move':'still',transition:'cut'}
  })
  return {fps,beats}
}

// A transfer note bridges the reference and the new film: what to keep, what
// to change on purpose, and the feeling that change should buy. Old plans only
// had a thesis and a test, so they degrade softly and never invent a change.
const oneLine=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim():''
const transferTexts=(v,n)=>Array.isArray(v)&&v.length>=1&&v.length<=4&&v.every(s=>oneLine(s)&&[...oneLine(s)].length<=n)?v.map(oneLine):null
export function transferOf(study){
  const director=study?.director
  if(!director||typeof director!=='object'||Array.isArray(director))return null
  const t=director.transfer
  if(t&&typeof t==='object'&&!Array.isArray(t)&&Object.keys(t).every(k=>['keep','change','why'].includes(k))){
    const keep=transferTexts(t.keep,60),change=transferTexts(t.change,60),why=oneLine(t.why)
    if(keep&&change&&why&&[...why].length<=120)return {keep,change,why}
  }
  // Legacy plan: inherit only what it actually said; never pretend the thesis is a change list.
  return {keep:oneLine(director.thesis)?[oneLine(director.thesis)]:[],change:[],why:oneLine(director.test),legacy:true}
}
export function transferLines(study){
  const t=transferOf(study)
  if(!t||!t.keep.length)return []
  const lines=['参考片迁移约束：',`- 保留：${t.keep.join('；')}`]
  if(t.change.length)lines.push(`- 改掉：${t.change.join('；')}${t.why?`（理由：${t.why}）`:''}`)
  else if(t.why)lines.push(`- 改掉：老计划未写具体改法（原测试条件：${t.why}）`)
  else lines.push('- 改掉：老计划未写具体改法，先只借保留项试拍。')
  return lines
}
