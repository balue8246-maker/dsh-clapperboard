    function capture(video,v,frame,lines,comment) {
      // A playing mark can be left just as playback starts. Its picture is optional, never attach the old one.
      if(video.seeking||video.readyState<2)return {}
      const [w,height]=v.size||[1920,1080],canvas=document.createElement('canvas')
      canvas.width=w;canvas.height=height
      const ctx=canvas.getContext('2d')
      // As he saw it: a film of another shape than its version says stands between black bars, and he circled over that.
      const k=Math.min(w/video.videoWidth,height/video.videoHeight),fit=(n,full)=>Math.abs(n*k-full)<2?full:n*k
      const vw=fit(video.videoWidth,w),vh=fit(video.videoHeight,height)
      ctx.drawImage(video,(w-vw)/2,(height-vh)/2,vw,vh)
      ctx.lineWidth=INK_W;ctx.lineJoin=ctx.lineCap='round';ctx.strokeStyle=INK
      const strokes=lines.map(line=>line.map(pt=>pt.map(Math.round)))
      strokes.forEach(line=>ctx.stroke(new Path2D(pathOf(line))))
      return {version:v.label,frame,strokes,comment,image:canvas.toDataURL('image/jpeg',.86)}
    }
    // Centre and vertical extent of some strokes, as percentages of the frame.
    function spotOf(strokes,[w,height]){
      let l=w,top=height,r=0,b=0,any=false
      for(const line of strokes)for(const [x,y] of line){any=true;l=Math.min(l,x);r=Math.max(r,x);top=Math.min(top,y);b=Math.max(b,y)}
      return any?{x:(l+r)/2/w*100,y:(top+b)/2/height*100,top:top/height*100,bottom:b/height*100}:null
    }
    function near(strokes,size){
      const s=spotOf(strokes,size)
      if(!s)return ''
      const row=s.y<100/3?'上方':s.y>200/3?'下方':'中间',side=s.x<100/3?'偏左':s.x>200/3?'偏右':''
      return row==='中间'&&!side?'画面正中':'画面'+row+side
    }
    const across=(x,half)=>'clamp(min(50%,'+half+'px),'+x+'%,max(50%,100% - '+half+'px))'
    const inked=(lines,key,className)=>lines.map((l,i)=>h('path',{key:key+i,className,d:pathOf(l),fill:'none',stroke:INK,strokeWidth:INK_W,strokeLinecap:'round',strokeLinejoin:'round'}))
    // A circle let go of lands: it settles from a touch bigger, and three short red lines spring off its top right.
    function Sparks({line,w}){
      const xs=line.map(p=>p[0]),ys=line.map(p=>p[1]),x1=Math.min(...xs),x2=Math.max(...xs),y1=Math.min(...ys),y2=Math.max(...ys)
      const x=(x1+x2)/2+(x2-x1)/2*.72,y=(y1+y2)/2-(y2-y1)/2*.72,gap=w*.012,long=w*.016
      return h('g',{className:'cb-sparks'},[-80,-42,-4].map(a=>{
        const c=Math.cos(a*Math.PI/180),s=Math.sin(a*Math.PI/180)
        return h('line',{key:a,x1:x+c*gap,y1:y+s*gap,x2:x+c*(gap+long),y2:y+s*(gap+long),stroke:INK,strokeWidth:INK_W*.8,strokeLinecap:'round',
          style:{'--dx':c*long*.7+'px','--dy':s*long*.7+'px'}})
      }))
    }
    // The circle tool is on: a drag draws, a tap without a drag counts as clicking somewhere else.
    function Ink({size,lines,stroke}){
      const [w,height]=size,[live,setLive]=useState(null),held=useRef()
      function point(e){
        const r=e.currentTarget.getBoundingClientRect()
        return [limit((e.clientX-r.left)/r.width,0,1)*w,limit((e.clientY-r.top)/r.height,0,1)*height]
      }
      function down(e){
        if(e.button)return
        e.currentTarget.setPointerCapture(e.pointerId)
        held.current={x:e.clientX,y:e.clientY,points:[point(e)],moved:false}
      }
      function move(e){
        const g=held.current
        if(!g||!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<4)return
        g.moved=true;g.points.push(point(e));setLive(g.points.slice())
      }
      function up(){
        const g=held.current
        held.current=null;setLive(null)
        if(g)stroke(g.moved?g.points:null)
      }
      return h('svg',{className:'cb-ink',viewBox:'0 0 '+w+' '+height,onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up},
        inked(lines,'i','cb-stroke'),live&&inked([live],'live'),
        lines.length>0&&!live&&h(Sparks,{key:'spark'+lines.length,line:lines[lines.length-1],w}))
    }
    // Writing on the picture: right under the circle (over it near the bottom edge), quick words beside the box.
    function Write({strokes,size,area,phrases,text,edit,leave,undo}){
      const box=useRef(),[place,setPlace]=useState(0),spot=spotOf(strokes,size)||{x:50,top:50,bottom:50}
      useLayoutEffect(()=>{area.current?.focus({preventScroll:true})},[])
      // 先把字框按文字调高（最多 120），再量它会不会顶出画面——顺序反过来时，粘贴多行那一帧量到的是旧高度，只能等
      // 下一次重画（以前是 10s 轮询）才补量，快捷词和撤销钮会被画框裁掉。字框自己变大变小（换行、宽度变）也再量。
      useLayoutEffect(()=>{
        const el=area.current
        if(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight,120)+'px'}
      },[text])
      useLayoutEffect(()=>{
        const el=box.current,frame=el?.parentElement
        if(!el||!frame)return
        const fit=()=>{
          if(place>1)return
          const b=el.getBoundingClientRect(),f=frame.getBoundingClientRect()
          if(b.bottom>f.bottom-4||b.top<f.top+4)setPlace(place+1)
        }
        fit()
        const watch=new ResizeObserver(fit)
        watch.observe(el)
        return ()=>watch.disconnect()
      })
      function key(e){
        e.stopPropagation()
        if(e.nativeEvent.isComposing||e.keyCode===229)return
        if(e.key==='Escape'){e.preventDefault();undo()}
        else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(text.trim())leave(text.trim())}
      }
      const left=across(spot.x,230)
      const style=place===0?{left,top:'calc('+spot.bottom+'% + 12px)'}:place===1?{left,bottom:'calc('+(100-spot.top)+'% + 12px)'}:{left,bottom:'8px'}
      // The check at the end of the field keeps the line exactly as Enter does; grey and off while the field is empty.
      return h('div',{ref:box,className:'cb-write','data-place':place,style,onPointerDown:e=>e.stopPropagation()},
        div('cb-field',h('textarea',{ref:area,rows:1,value:text,'aria-label':t('意见'),enterKeyHint:'done',onChange:e=>edit(e.target.value),onKeyDown:key}),
          btn(icon('check'),()=>{if(text.trim())leave(text.trim())},'cb-keep'+(text.trim()?' on':''),{'aria-label':t('加入要发的话'),title:t('加入要发的话'),disabled:!text.trim()})),
        div('cb-phrases',phrases.map(p=>btn(t(p),()=>leave((text.trim()?text.trim()+'，':'')+t(p)),'cb-phrase',{key:p})),
          span('cb-grow'),tool('undo','撤销',undo)))
    }
    // Notes already left on this frame: the circle and his words stay on the picture. While playing they come and go as the
    // film passes them (`pass` = seconds on screen; `held` = it was already up when the film started, so it does not fade in).
    // His words never sit on the director's line in the corner: under the ring, else over it, else just above the director.
    // A note brought over from the old version whose film was rendered again since (`stale`): the picture under it is no
    // longer the one he circled, so the ring is not drawn on it. The picture he circled then is shown with his words instead.
    const markSpot=(m,size)=>m.stale?null:spotOf(m.strokes,size)
    // Where his words go by their ring. The film's own caption sits along the foot of the picture (SAID_BAND of its height):
    // his words do not lie on it. Under the ring when that stays clear of the caption band, else over the ring; a ring that
    // is itself at the foot has them over it. Never on the director's line (`say`, a box, or null). Still by the ring when
    // nothing is clear of the band (a ring as tall as the picture); a number = px from the foot, above the director's line.
    // <pure:said-place>
    const SAID_BAND=.24
    // o: H (layer height) · high (the label's height) · left/right (its sides) · top/bottom (the ring, % of H) · say (box|null)
    function saidPlace(o){
      const gap=8,a=o.say,band=o.H*(1-SAID_BAND)
      const top={b:o.H*o.bottom/100+10,a:o.H*o.top/100-10-o.high}
      const fits=k=>top[k]>=4&&top[k]+o.high<=o.H-4
      const offSay=k=>!a||o.right<a.left-gap||o.left>a.right+gap||top[k]+o.high<a.top-gap||top[k]>a.bottom+gap
      const offBand=k=>top[k]+o.high<=band
      const order=o.bottom>82?['a','b']:['b','a']
      return order.find(k=>fits(k)&&offSay(k)&&offBand(k))||order.find(k=>fits(k)&&offSay(k))||(a?Math.round(o.H-a.top+gap):order[0])
    }
    // </pure:said-place>
    function Said({marks,size}){
      const [w,height]=size
      const layer=useRef(),[place,setPlace]=useState({}),[,redo]=useState(0)
      const fade=m=>m.pass?{animation:'cb-pass '+m.pass+'s var(--curve) '+(m.held?-.15*m.pass:0)+'s both'}:null
      useLayoutEffect(()=>{
        const seen=new ResizeObserver(()=>redo(n=>n+1))
        seen.observe(layer.current)
        return ()=>seen.disconnect()
      },[])
      useLayoutEffect(()=>{
        // Layout boxes, not screen boxes: both lines may still be sliding in.
        const next={},el0=layer.current,say=el0.parentNode.querySelector(':scope>.cb-say'),H=el0.offsetHeight
        const a=say?{left:say.offsetLeft,top:say.offsetTop,right:say.offsetLeft+say.offsetWidth,bottom:say.offsetTop+say.offsetHeight}:null
        for(const el of el0.children){
          const m=marks.find(m=>m.key===el.dataset.key),s=m&&markSpot(m,size)
          if(!s)continue
          const left=el.offsetLeft-el.offsetWidth/2,p=saidPlace({H,high:el.offsetHeight,left,right:left+el.offsetWidth,top:s.top,bottom:s.bottom,say:a})
          if(p!==(s.bottom>82?'a':'b'))next[m.key]=p
        }
        if(JSON.stringify(next)!==JSON.stringify(place))setPlace(next)
      })
      return group(h('svg',{className:'cb-left',viewBox:'0 0 '+w+' '+height,'aria-hidden':true},
        marks.map(m=>!m.stale&&h('g',{key:m.key,style:fade(m)},inked(m.strokes,m.key)))),
        h('div',{ref:layer,className:'cb-saids'},marks.map((m,i)=>{
          const s=markSpot(m,size),p=place[m.key]??(s&&s.bottom>82?'a':'b'),then=m.stale&&m.img
          return (!!m.text||!!then)&&h('div',{key:m.key,'data-key':m.key,className:'cb-said'+(then?' then':''),style:{...(!s?{left:'50%',top:12+i*44+'px'}:
            typeof p==='number'?{left:across(s.x,180),bottom:p+'px'}:
            p==='a'?{left:across(s.x,180),bottom:'calc('+(100-s.top)+'% + 10px)'}:{left:across(s.x,180),top:'calc('+s.bottom+'% + 10px)'}),...fade(m)}},
            then&&h('img',{src:m.img,alt:''}),m.text)
        })))
    }
    // His notes on the progress bar. Hover or focus shows the circled frame and his words; a click goes to that frame. A drag
    // that starts on a ring scrubs, as it would on the bar under it.
    function Ticks({marks,frames,size,seek,disabled,place,frameAt}){
      const [peek,setPeek]=useState(null),held=useRef(null)
      // Positions and drags go through the filmstrip's own scale (cells are as wide as their shots, not even).
      const at=f=>place(f)+'px',open=marks.find(m=>m.key===peek)
      const off=key=>setPeek(p=>p===key?null:p)
      function down(e){
        if(e.button)return
        e.currentTarget.setPointerCapture(e.pointerId)
        held.current={x:e.clientX,moved:false}
      }
      function move(e){
        const g=held.current
        if(!g||!g.moved&&Math.abs(e.clientX-g.x)<4)return
        g.moved=true;setPeek(null)
        seek(frameAt(e.clientX))
      }
      function go(m){
        const g=held.current
        held.current=null;setPeek(null)
        if(!g?.moved)seek(m.frame)
      }
      return group(marks.map(m=>h('button',{key:m.key,type:'button',className:'cb-tick',style:{'--at':at(m.frame)},disabled,
          'aria-label':m.text||t('意见'),onPointerDown:down,onPointerMove:move,onPointerCancel:()=>{held.current=null},onClick:()=>go(m),
          onPointerEnter:()=>held.current||setPeek(m.key),onPointerLeave:()=>off(m.key),onFocus:()=>setPeek(m.key),onBlur:()=>off(m.key)},h('i'))),
        open&&h('div',{className:'cb-peek',style:{'--at':at(open.frame)},'aria-hidden':true},
          // The circle is in the picture already; drawn again on top it stays readable this small.
          open.img&&div('cb-pic',h('img',{src:open.img,alt:''}),h('svg',{viewBox:'0 0 '+size[0]+' '+size[1]},open.strokes.map((l,i)=>
            h('path',{key:i,d:pathOf(l),fill:'none',stroke:INK,strokeWidth:2,vectorEffect:'non-scaling-stroke',strokeLinecap:'round',strokeLinejoin:'round'})))),
          !!open.text&&span('',open.text)))
    }
    // The last change can be taken back for a few seconds, always from the same place: the right end of the row under the
    // picture. It never takes the focus; hovering or focusing it holds it there.
    function Undo({act,gone}){
      const [held,hold]=useState(false)
      useEffect(()=>{
        if(held||!matchMedia('(prefers-reduced-motion: reduce)').matches)return
        const timer=setTimeout(gone,5000)
        return ()=>clearTimeout(timer)
      },[held])
      return btn(group(icon('undo'),t('撤销')),act,'cb-undo'+(held?' held':''),{onAnimationEnd:e=>{if(e.animationName==='cb-life')gone()},
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false),onFocus:()=>hold(true),onBlur:()=>hold(false)})
    }
