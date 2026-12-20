    // ------------------------------------------------------------------ the picked shot (task AD)
    // A press on the strip goes there, as before, and picks that shot: the row under the picture turns from the whole film
    // (圈一下, 和上一版比) to this shot: the looks he can ask for and choose from (画风, 色调, 时间, 声音), another angle once
    // that exists (cbRecam, defined by another part), and 多来点 / 少来点 apart on the right. The arrow at its left, playing,
    // a press anywhere else or Esc go back. The picked shot is always the one under the playhead, so 上一镜 / 下一镜 and the
    // arrow keys carry the pick along; the wall that was open closes when the shot changes.
    Object.assign(paths,{
      brush:'M14 6L19 1Q22 0 22 3L11 16L7 12Z M8 13Q3 12 2 21Q11 21 11 16',
      palette:'M12 2C-1 2 -2 21 11 22C16 22 9 15 16 15C25 15 24 2 12 2Z M6 11h.5 M9 7h.5 M14 6h.5 M18 10h.5',
      dusk:'M2 18H22 M5 21H19 M6 15A6 6 0 0 1 18 15 M12 2V5 M3 6L5 8 M21 6L19 8 M1 13H3 M21 13H23',
      wave:'M2 10v4 M6 6v12 M10 2v20 M14 7v10 M18 5v14 M22 10v4',
      cube:'M12 2L21 7V17L12 22L3 17V7Z M3 7L12 12L21 7 M12 12V22',
      thumb:'M7 10v10M7 10l4-6.5c1.2 0 2 .9 1.8 2.1L12.3 9h5.4c1.3 0 2.2 1.2 1.9 2.4l-1.6 6.6c-.2.9-1 1.5-1.9 1.5H7',
      hear:'M7 4L20 12L7 20Z',hush:'M9 6V18 M15 6V18'
    })
    paths.thumbless=paths.thumb
    // The looks on the row, the icon each one wears, and the words the director may file a set of samples under.
    const LOOKS=[['画风','brush',/画风|风格|画法|style/i],['色调','palette',/色调|颜色|色彩|调色|colou?r|tone/i],
      ['时间','dusk',/时间|时段|时辰|天色|光线|time/i],['声音','wave',/声|音|乐|sound|music|audio/i]]
    const lookOf=kind=>LOOKS.find(([,,words])=>words.test(kind||''))?.[0]||null
    function usePick(o){
      const {shot,playing,blocked,label,id}=o
      const [on,setOn]=useState(false),[open,setOpen]=useState(null)
      const s=on&&!blocked&&shot?shot:null
      const off=()=>{setOn(false);setOpen(null)}
      useEffect(()=>{if(playing||blocked)off()},[playing,blocked])
      useEffect(off,[label,id])
      // A shot picked with a set back that he has not chosen from opens on that set; any other shot starts closed.
      useEffect(()=>{setOpen(s?wall.readyFor(s.id):null)},[s?.id])
      const wall=useWall({...o,shot:s,open,setOpen})
      const react=useReact({...o,shot:s})
      const mark=useMarks(o)
      const keep=useShelfHere(o,s)
      // On a narrow board 多来点 / 少来点 and 换个角度 keep only their icons (cb-pick-thin) so the row stays on the board.
      const word=name=>span('cb-pick-word',t(name))
      // Each control on the row says what it does the moment the pointer rests on it.
      const LOOK_TIP={'画风':'给这个镜头换个画风：看导演出的小样','色调':'给这个镜头换个色调：看导演出的小样','时间':'换成一天里的另一个时间：看导演出的小样','声音':'给这个镜头换个声音：听导演出的小样'}
      const look=([name,glyph])=>btn(group(icon(glyph),word(name)),()=>wall.toggle(name),open===name?'cb-on':'',{key:name,'aria-pressed':open===name,'data-tip':t(LOOK_TIP[name]),...(name==='画风'||name==='色调'?{'data-tip-at':'right'}:{})})
      const thumb=(value,name,glyph,say)=>btn(group(icon(glyph),word(name)),()=>react.set(value),'cb-pick-thin'+(react.value===value?' cb-on':''),
        {'aria-pressed':react.value===value,'aria-label':t(name),'data-tip':t(say),'data-tip-at':'left'})
      return {
        on:!!s,id:s?.id||null,off,
        pick(){if(!blocked)setOn(true)},
        // A click on the picture: while playing it leaves a red dot there; with a shot picked it goes back to the whole film.
        press(){
          if(playing)return mark.leave()
          if(s){off();return true}
          return false
        },
        away(e){if(s&&!e.target.closest('.cb-tools,.cb-pick-box,.cb-pick-wall,.cb-film,.cb-over,.cb-transport,.cb-frame,.cb-head'))off()},
        row:undoPill=>div('cb-tools cb-pick-row',
          btn(group(icon('back'),span('cb-pick-backword',t('返回整片'))),off,'cb-pick-back',{key:'back','aria-label':t('返回整片'),'data-tip':t('不选这个镜头了'),'data-tip-at':'right'}),
          div('cb-group',span('cb-pick-this',t('这个镜头：')),LOOKS.map(look),
            typeof cbRecam==='function'&&cbCutHere().plain&&btn(group(icon('cube'),word('换个角度')),()=>cbRecam(s),'cb-pick-thin cb-pick-wordy',{key:'recam','aria-label':t('换个角度'),'data-tip':t('拖一拖，换个机位看这个镜头')})),
          span('cb-grow'),undoPill,
          div('cb-group',keep,thumb('more','多来点','thumb','喜欢这个镜头：以后多来点这样的'),thumb('less','少来点','thumbless','不喜欢这个镜头：以后少来点这样的'))),
        wall:s&&wall.el,cover:s&&wall.cover,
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
 .cb-view .cb-pick-row .cb-group>.cb-tool{width:44px;padding:0;color:var(--sub)}
 .cb-view .cb-pick-row .cb-group>.cb-tool:not(:disabled):hover{color:var(--ink)}
 .cb-view .cb-icon-thumbless{transform:scaleY(-1)}
 .cb-view .cb-cell.pick::before{opacity:0}
 .cb-view .cb-cell.pick::after{content:'';position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 3px var(--accent)}
 .cb-pick-stamps{position:absolute;z-index:3;left:6px;bottom:6px;display:flex;gap:3px}
 .cb-view .cb-pick-row>.cb-pick-back{flex:none;height:44px;padding:0 14px 0 8px;gap:4px;border-radius:999px;background:var(--raise);color:var(--ink);font-size:14px;font-weight:500;white-space:nowrap}
 .cb-pick-back svg{width:16px;height:16px}
 .cb-pick-this{flex:none;padding:0 2px 0 12px;font-size:13.5px;font-weight:600;color:var(--sub);white-space:nowrap}
 /* 「← 返回整片」 keeps its word on the usual three columns (a board of 772); it and 「这个镜头：」 step aside for the 撤销 pill. */
 @container (width < 760px){.cb-view .cb-pick-row>.cb-pick-back{width:44px;padding:0;justify-content:center}.cb-pick-backword{display:none}.cb-pick-this{padding-left:8px}}
 /* The shot's row stands under the film's tools (70-viewer.js): 撤销 is up there, so the looks never give up their words for it. */
 .cb-view .cb-tools+.cb-pick-row{min-height:48px;padding-top:4px}
 @container (width < 600px){.cb-pick-this{display:none}}
 .cb-pick-stamp{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--accent);color:var(--white);
  corner-shape:round;animation:cb-pop 200ms var(--curve)}
 .cb-pick-stamp svg{width:14px;height:14px}
 .cb-pick-stamp.cb-pick-ready{background:var(--raise);color:var(--blue)}
 .cb-pick-stamp.cb-pick-wait{background:var(--raise)}
 .cb-pick-wait::after{content:'';width:10px;height:10px;border:2px solid var(--dim);border-top-color:var(--ink);border-radius:50%;
  corner-shape:round;animation:cb-pick-turn 1s linear infinite}
 @keyframes cb-pick-turn{to{transform:rotate(360deg)}}
 /* With 收藏 on the row the words need about 824 of board; the default three columns leave 772. Below 840 the row closes up and
    多来点 / 少来点 keep only their icons; 换个角度 and 收藏 (cb-pick-wordy) keep their words until 760. */
 @container (width < 840px){
  .cb-view .cb-pick-row{gap:6px}
  .cb-view .cb-pick-row .cb-group button:not(.cb-tool){padding:0 8px 0 6px;gap:4px;font-size:13px}
  .cb-view .cb-pick-row .cb-group button.cb-pick-thin:not(.cb-pick-wordy){width:44px;padding:0;justify-content:center}
  .cb-view .cb-pick-row .cb-pick-thin:not(.cb-pick-wordy) .cb-pick-word{display:none}
 }
 @container (width < 760px){
  .cb-view .cb-pick-row .cb-group button.cb-pick-thin{width:44px;padding:0;justify-content:center}
  .cb-view .cb-pick-row .cb-pick-thin .cb-pick-word{display:none}
 }
 /* The three columns can leave the board 484 inside: with 撤回 in the row the four looks close up so 少来点 stays on it. */
 @container (width < 520px){
  .cb-view .cb-pick-row{gap:4px}
  .cb-view .cb-pick-row .cb-group button:not(.cb-tool,.cb-pick-thin){padding:0 5px 0 3px;gap:3px}
 }
`)
