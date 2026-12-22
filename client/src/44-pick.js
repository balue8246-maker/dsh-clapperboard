    // ------------------------------------------------------------------ the picked shot (task AD)
    // A press on the strip goes there, as before, and picks that shot: a short row comes up over the film's tools with what is
    // asked of a shot most. 换一种 opens one panel with everything it could be instead (its other takes, 48-takes.js, then the
    // director's samples by look, 45-wall.js), all chosen by picture; 换个角度 (cbRecam, 52-recam.js); 更多 has the rest: split
    // it here, hold its end, 收藏, 多来点 / 少来点, take it out. The × on the row, playing, a press anywhere else or Esc go
    // back; Esc closes the panel or the menu first. The picked shot is always the one under the playhead, so 上一镜 / 下一镜
    // and the arrow keys carry the pick along; a panel that was open closes when the shot changes. Samples that came back open
    // the panel on a press of his own on that shot, once while he is on it; going there any other way only shows the dot.
    const pickWords={'换一种':'Alternatives','这个镜头的其他拍法和小样':'Other takes and samples of this shot','用这个拍法':'Use this take','最新一版':'Latest take',
      '从这里切开':'Split here','结尾多停半秒':'Hold the end half a second','拿掉这个镜头':'Take this shot out','收起':'Close','有新小样':'New samples'}
    Object.assign(en,pickWords)
    Object.assign(zh,Object.fromEntries(Object.keys(pickWords).map(k=>[k,k])))
    Object.assign(paths,{
      brush:'M14 6L19 1Q22 0 22 3L11 16L7 12Z M8 13Q3 12 2 21Q11 21 11 16',
      palette:'M12 2C-1 2 -2 21 11 22C16 22 9 15 16 15C25 15 24 2 12 2Z M6 11h.5 M9 7h.5 M14 6h.5 M18 10h.5',
      dusk:'M2 18H22 M5 21H19 M6 15A6 6 0 0 1 18 15 M12 2V5 M3 6L5 8 M21 6L19 8 M1 13H3 M21 13H23',
      wave:'M2 10v4 M6 6v12 M10 2v20 M14 7v10 M18 5v14 M22 10v4',
      cube:'M12 2L21 7V17L12 22L3 17V7Z M3 7L12 12L21 7 M12 12V22',
      thumb:'M7 10v10M7 10l4-6.5c1.2 0 2 .9 1.8 2.1L12.3 9h5.4c1.3 0 2.2 1.2 1.9 2.4l-1.6 6.6c-.2.9-1 1.5-1.9 1.5H7',
      snip:'M12 3v3M12 10.5v3M12 18v3M8 7H4v10h4M16 7h4v10h-4',takeout:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
      hear:'M7 4L20 12L7 20Z',hush:'M9 6V18 M15 6V18'
    })
    paths.thumbless=paths.thumb
    // The looks on the row, the icon each one wears, and the words the director may file a set of samples under.
    const LOOKS=[['画风','brush',/画风|风格|画法|style/i],['色调','palette',/色调|颜色|色彩|调色|colou?r|tone/i],
      ['时间','dusk',/时间|时段|时辰|天色|光线|time/i],['声音','wave',/声|音|乐|sound|music|audio/i]]
    const lookOf=kind=>LOOKS.find(([,,words])=>words.test(kind||''))?.[0]||null
    const focusSoon=sel=>requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector(sel)?.focus({preventScroll:true})))
    function usePick(o){
      const {shot,playing,blocked,label,id,frame}=o
      // open: which part of the panel is up and for which shot. want: that shot is on its way under the playhead.
      const [on,setOn]=useState(false),[open,setOpen]=useState(null),[menu,setMenu]=useState(false)
      const s=on&&!blocked&&shot?shot:null
      const off=()=>{setOn(false);setOpen(null);setMenu(false)}
      useEffect(()=>{if(playing||blocked)off()},[playing,blocked])
      useEffect(off,[label,id])
      const tab=s&&open?.shot===s.id?open.tab:null,show=next=>setOpen(next&&s?{shot:s.id,tab:next}:null)
      const takes=useTakes({...o,shot:s,open:tab===TAKES,close:off})
      const wall=useWall({...o,shot:s,open:tab===TAKES?null:tab})
      // Every shot starts closed: pick() below opens the panel for a press of his own.
      useEffect(()=>{
        setMenu(false)
        setOpen(x=>x&&x.shot===s?.id?{shot:x.shot,tab:x.tab}:x?.want?x:null)
      },[s?.id])
      // The shot whose panel has been up since he came to it: closed, it does not come up again by itself while he is there.
      const seen=useRef(null)
      useEffect(()=>{seen.current=null},[shot?.id,label,id])
      useEffect(()=>{if(tab)seen.current=s.id},[tab])
      // The row floats in the band between the picture and the tools; where the picture leaves no such band (a wide board, an
      // upright film, the film made big) it stands in line with the tools instead, never over the picture.
      const [inline,setInline]=useState(false)
      useLayoutEffect(()=>{
        const under=s&&document.querySelector('.cb-screen>.cb-under'),stage=under&&document.querySelector('.cb-screen>.cb-stage')
        if(!stage)return
        const fit=()=>setInline(under.getBoundingClientRect().top-stage.getBoundingClientRect().bottom<44)
        const seen=new ResizeObserver(fit)
        fit();seen.observe(stage);seen.observe(stage.parentElement)
        return ()=>seen.disconnect()
      },[!!s,label,id])
      const react=useReact({...o,shot:s})
      const mark=useMarks(o)
      const keep=useShelfHere(o,s)
      const up=!!tab
      useEffect(()=>{
        if(!up&&!menu)return
        const esc=e=>{
          if(e.key!=='Escape'||e.isComposing||e.target.closest?.('input,textarea,[contenteditable]'))return
          e.preventDefault();e.stopPropagation()
          if(menu)setMenu(false);else setOpen(null)
          focusSoon('.cb-pick-bar [data-act="'+(menu?'pick-more':'pick-open')+'"]')
        }
        const away=e=>{if(menu&&!e.target.closest?.('.cb-pick-more'))setMenu(false)}
        document.addEventListener('keydown',esc,true)
        document.addEventListener('pointerdown',away,true)
        return ()=>{document.removeEventListener('keydown',esc,true);document.removeEventListener('pointerdown',away,true)}
      },[up,menu])
      const reveal=()=>{cbRecamLeave();show(wall.readyFor(s.id)||(takes.any()?TAKES:LOOKS[0][0]));focusSoon('.cb-pick-tabs .cb-on')}
      // From the keyboard he goes on where he was: on the strip once the row is gone, else on 更多.
      const leave=e=>{off();if(!e?.detail)focusSoon('.cb-view .cb-film')}
      const escRow=e=>{
        if(e.key!=='Escape'||menu||e.nativeEvent.isComposing)return
        e.preventDefault();e.stopPropagation();leave()
      }
      function more(){
        const ct=cutNow.ct,here=cbCutHere(),i=ct?.editable?here.index:-1,list=i<0?[]:ct.from()
        const item=(glyph,name,act,props={})=>btn(group(icon(glyph),span('',t(name))),e=>{setMenu(false);act();if(!e.detail)focusSoon(props['data-act']==='shot-out'?'.cb-view .cb-film':'.cb-pick-bar [data-act="pick-more"]')},'cb-pick-item'+(props['aria-pressed']?' cb-on':''),{key:name,...props})
        // Left: what is done to the shot. Right: what he thinks of it. The arrow keys go through them, not through the film.
        const walk=e=>{
          const step={ArrowDown:1,ArrowUp:-1,ArrowRight:3,ArrowLeft:-3}[e.key]
          if(!step)return
          e.preventDefault();e.stopPropagation()
          const all=[...e.currentTarget.querySelectorAll('button')],n=all.length,from=all.indexOf(document.activeElement)
          for(let k=1;k<=n;k++){const x=all[(((from+step*k)%n)+n)%n];if(!x.disabled)return x.focus({preventScroll:true})}
        }
        return h('div',{className:'cb-pick-menu',onKeyDown:walk},
          item('snip','从这里切开',()=>cutSplit(ct,frame),{'data-act':'shot-split',disabled:i<0||!cutSplitAt(list,i,cutFrontFrame(ct,frame),ct.fps,'')}),
          item('hush','结尾多停半秒',()=>cutBeat(ct,i),{'data-act':'shot-hold',disabled:!cutBeatRoom(ct,i)}),
          item('takeout','拿掉这个镜头',()=>{if(cutRemove(ct))off()},{'data-act':'shot-out',disabled:list.length<2}),
          keep&&React.cloneElement(keep,{key:'shelf',className:'cb-pick-item','data-tip':undefined,onClick:e=>{keep.props.onClick(e);setMenu(false)}}),
          item('thumb','多来点',()=>react.set('more'),{'aria-pressed':react.value==='more',title:t('喜欢这个镜头：以后多来点这样的')}),
          item('thumbless','少来点',()=>react.set('less'),{'aria-pressed':react.value==='less',title:t('不喜欢这个镜头：以后少来点这样的')}))
      }
      function panel(){
        const any=takes.any(),at=tab===TAKES&&!any?null:tab,ready=wall.readyAll(s.id)
        if(!at)return null
        const {act,body}=at===TAKES?takes.part():wall.part()
        const key=(name,glyph)=>btn(group(icon(glyph),t(name),name!==at&&ready.includes(name)&&h('i',{className:'cb-pick-dot',role:'img','aria-label':t('有新小样')})),()=>show(name),at===name?'cb-on':'',{key:name,'aria-pressed':at===name,'data-look':name})
        return h('div',{className:'cb-pick-box',role:'group','aria-label':t('换一种')},
          div('cb-pick-top',div('cb-group cb-pick-tabs',any&&key(TAKES,'takes'),LOOKS.map(([name,glyph])=>key(name,glyph))),span('cb-grow'),act,
            btn(icon('close'),()=>{setOpen(null);focusSoon('.cb-pick-bar [data-act="pick-open"]')},'cb-tool cb-pick-x',{'aria-label':t('收起'),title:t('收起')})),
          body)
      }
      return {
        on:!!s,id:s?.id||null,off,
        // tab: open the panel there; keys: it came from the keyboard, which goes on in what opens; shotId: the shot he pressed,
        // which the playhead may only just be on its way to (none when he pulled the playhead along the strip instead).
        pick(tab,keys,shotId){
          if(blocked)return
          setOn(true)
          const of=shotId||shot?.id,to=tab||(keys||shotId)&&seen.current!==of&&wall.readyFor(of)
          if(to){cbRecamLeave();setOpen({shot:of,tab:to,want:of!==s?.id})}
          if(keys)focusSoon(to?'.cb-pick-tabs .cb-on':'.cb-pick-bar button')
        },
        // A click on the picture: while playing it leaves a red dot there; with a shot picked it closes the panel, then goes
        // back to the whole film.
        press(){
          if(playing)return mark.leave()
          if(tab){setOpen(null);return true}
          if(s){off();return true}
          return false
        },
        away(e){if(s&&!e.target.closest('.cb-tools,.cb-pick-box,.cb-film,.cb-over,.cb-transport,.cb-frame,.cb-head'))off()},
        row:()=>!tab&&div('cb-tools cb-pick-row'+(inline?' cb-pick-in':''),h('div',{className:'cb-pick-bar',onKeyDown:escRow},
          div('cb-group',
            btn(group(icon('takes'),t('换一种'),!!wall.readyAll(s.id).length&&h('i',{className:'cb-pick-dot',role:'img','aria-label':t('有新小样')})),reveal,'',{'data-act':'pick-open','aria-expanded':false,'data-tip':t('这个镜头的其他拍法和小样'),'data-tip-at':'right'}),
            typeof cbRecam==='function'&&cbCutHere().plain&&btn(group(icon('cube'),t('换个角度')),()=>cbRecam(s),'',{'data-act':'pick-angle','data-tip':t('拖一拖，换个机位看这个镜头')}),
            div('cb-pick-more',btn(group(icon('more'),t('更多')),e=>{setMenu(!menu);if(!menu&&!e.detail)focusSoon('.cb-pick-menu button:not(:disabled)')},menu?'cb-on':'',{'data-act':'pick-more','aria-expanded':menu}),menu&&more())),
          btn(icon('close'),leave,'cb-tool cb-pick-x',{'aria-label':t('不选这个镜头了'),'data-tip':t('不选这个镜头了')}))),
        // Read while the board is drawn, after his cut (42-cut.js) has said what is in front of him this time.
        get wall(){return tab?panel():null},
        get cover(){return s?tab===TAKES?takes.cover:wall.cover:null},
        // What a cell on the strip carries at its bottom left: his 多来点 / 少来点, a check where he chose a sample, the turning
        // ring while the director makes a set he asked for, the look's icon when a set came back he has not opened yet.
        stamp(shotId){
          const r=react.of(shotId),chosen=wall.chosenOn(shotId),busy=wall.busyOn(shotId),ready=!busy&&wall.readyOn(shotId)
          if(!r&&!chosen&&!busy&&!ready)return null
          const says=text=>({title:t(text),'aria-label':t(text),role:'img'})
          return span('cb-pick-stamps',r&&h('span',{className:'cb-pick-stamp',...says(r==='more'?'你说过：这个镜头多来点':'你说过：这个镜头少来点')},icon(r==='more'?'thumb':'thumbless')),
            chosen&&h('span',{className:'cb-pick-stamp',...says('你给这个镜头挑过小样')},icon('check')),
            busy&&h('span',{className:'cb-pick-stamp cb-pick-wait',...says('导演正在给这个镜头出小样')}),
            ready&&h('span',{className:'cb-pick-stamp cb-pick-ready',...says('导演出的小样到了，点这个镜头去挑')},icon(LOOKS.find(l=>l[0]===ready)?.[1]||'check')))
        },
        pins:mark.pins
      }
    }
    STYLES.push(`
 .cb-view .cb-icon-thumbless{transform:scaleY(-1)}
 .cb-view .cb-cell.pick::before{opacity:0}
 .cb-view .cb-cell.pick::after{content:'';position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 3px var(--accent)}
 .cb-pick-stamps{position:absolute;z-index:3;left:6px;bottom:6px;display:flex;gap:4px}
 .cb-pick-stamp{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--raise);color:var(--ink);animation:cb-pop 200ms var(--curve)}
 .cb-pick-stamp svg{width:14px;height:14px}
 .cb-pick-stamp.cb-pick-ready{color:var(--lamp)}
 .cb-pick-wait::after{content:'';width:10px;height:10px;border:2px solid var(--dim);border-top-color:var(--ink);border-radius:50%;animation:cb-pick-turn 1s linear infinite}
 @keyframes cb-pick-turn{to{transform:rotate(360deg)}}
 .cb-pick-bar{display:flex;align-items:center;gap:8px}
 /* In line: the film's own tools keep their place where there is width for both, else all but 圈一下 give way while a shot
    is picked: it is what he came for, and it stays first. 撤销 comes after the row, so nothing moves when it does. */
 .cb-under:has(>.cb-pick-in){display:flex;flex-direction:row;flex-wrap:wrap;gap:0 8px;padding-inline:16px}
 .cb-under:has(>.cb-pick-in)>.cb-tools{display:contents}
 .cb-under:has(>.cb-pick-in)>.cb-tools>.cb-grow{display:none}
 .cb-under:has(>.cb-pick-in) .cb-pick-bar{order:1;height:44px}
 .cb-under:has(>.cb-pick-in) .cb-undo{order:2}
 .cb-view .cb-under:has(>.cb-pick-in)>.cb-turn-row{order:3;flex:1 1 0;min-width:0;padding:0}
 @container (width < 1000px){
  .cb-under:has(>.cb-pick-in)>.cb-tools:not(.cb-pick-in)>:not(.cb-undo,:has(.cb-pen)){display:none}
  .cb-under:has(>.cb-pick-in)>.cb-tools:not(.cb-pick-in)>.cb-group>:not(.cb-pen){display:none}
 }
 /* 圈一下, the row, 撤销 and what is not sent stay on one line, or the picture would give up a line's height: the shot's
    own three stand closer, then go by their words alone. */
 @container (width < 800px){.cb-view .cb-pick-in .cb-pick-bar>.cb-group>button,.cb-view .cb-pick-in .cb-pick-more>button{padding:0 8px}}
 @container ((width < 590px) or (680px <= width < 800px)){.cb-pick-in .cb-pick-bar>.cb-group>button>svg,.cb-pick-in .cb-pick-more>button>svg{display:none}}
 @container (width < 480px){.cb-under:has(>.cb-pick-in) .cb-pen svg{display:none}}
 @container (width < 680px){.cb-under:has(>.cb-pick-in){row-gap:8px}.cb-view .cb-under:has(>.cb-pick-in)>.cb-turn-row{flex-basis:100%}}
 .cb-view .cb-pick-x{flex:none;border-radius:50%;background:var(--raise);color:var(--sub)}
 .cb-view .cb-pick-x:hover{background:var(--raise-2);color:var(--ink)}
 .cb-under:has(.cb-pick-menu){z-index:9}
 .cb-view:has(.cb-recam) .cb-pick-bar [data-act="pick-angle"]{background-color:var(--tint);color:var(--blue)}
 .cb-pick-bar,.cb-pick-more{position:relative}
 /* It opens down over the tools and the strip, never up over the picture. */
 .cb-pick-menu{position:absolute;z-index:1;top:calc(100% + 4px);left:0;display:grid;grid:repeat(3,44px) / auto-flow max-content;width:max-content;padding:4px;border-radius:12px;background:var(--raise-2);
  box-shadow:var(--shadow);animation:cb-arrive 160ms var(--curve)}
 .cb-view .cb-pick-menu .cb-pick-item{display:flex;justify-content:flex-start;width:100%;height:44px;padding:0 16px 0 12px;gap:8px;border-radius:8px;font-size:14px;color:var(--ink);white-space:nowrap}
 .cb-view .cb-pick-menu .cb-pick-item:not(:disabled,.cb-on):hover{background:color-mix(in oklab,var(--ink) 10%,transparent)}
 @container (width < 600px){.cb-pick-more{position:static}}
`)
