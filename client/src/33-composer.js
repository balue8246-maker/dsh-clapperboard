    // The director column's composer in our own look (task AK). Only the look changes: the host draws the composer and
    // keeps every function (attach, access mode, model, send and stop, / and @, our chips). Every rule hangs under our
    // own wrapper on the host's data-* / aria-* / data-slot hooks and the card's fixed child order, never on its hashed
    // class names, so a host that moves its markup falls back to its own look instead of breaking. The host's own
    // conversation pages never see these rules: they match only inside .cb-composer-skin, which only ChatBody renders.
    function ChatSkin({sessionId,hero,children}){
      const film=useFilms()?.find(f=>sidOf(f)===sessionId)
      // The placeholder is ours too, but only through CSS on our own wrapper (the host's placeholder slot is global).
      const ph=hero&&!film?.latest?t('跟导演说想拍什么'):t('跟导演说')
      return h('div',{className:'cb-composer-skin',style:{'--cb-ph':JSON.stringify(ph)}},children)
    }
    // ---- What he wrote is not in the box, or there is no box: said over the director's column, in plain words, with his words
    // still in it and the way on. Nothing shows while everything is where it should be. (31-composer-port.js keeps the words.)
    const helpWords={
      '上次没发的话没能放回输入框，还留在这里。':'What you had not sent could not go back into the box. It is still here.',
      '还是没放进去。点「复制」，再粘到输入框里。':'Still not in. Copy it, then paste it into the box.',
      '这里接不上输入框，你写的话还在。点「复制并打开会话」，粘到那边的输入框里发给导演。':'The box is not working here. Your words are safe. Copy them, open the chat, and paste them into the box there.',
      '这里接不上输入框，你写的话还在。先点「复制」，再从左边的列表打开这部片的会话，粘过去发给导演。':'The box is not working here. Your words are safe. Copy them, open this film’s chat from the list on the left, and paste them there.',
      '没复制成。请选中下面的话，自己复制一下。':'That did not copy. Select the words below and copy them yourself.',
      '这里接不上输入框。点「打开会话」，在那边和导演说。':'The box is not working here. Open the chat and talk to the director there.',
      '这里接不上输入框。在左边的列表里点开这部片的会话，在那边发给导演。':'The box is not working here. Open this film’s chat from the list on the left and send it there.',
      '这段话没能存下来，关掉页面就没了。请先发给导演。':'This could not be saved and will be gone when you close the page. Send it to the director first.',
      '没放进输入框的':'Not in the box','{n} 条意见':'{n} notes',
      '放回输入框':'Put it back','打开会话':'Open the chat','复制并打开会话':'Copy and open the chat','再存一次':'Save again','复制':'Copy','已复制':'Copied','不要了':'Discard','另有 {n} 条意见':'and {n} notes'}
    Object.assign(en,helpWords)
    Object.assign(zh,Object.fromEntries(Object.keys(helpWords).map(k=>[k,k])))
    async function copyWords(text){
      try{await navigator.clipboard.writeText(text);return true}catch{}   // a plain http page has no clipboard: the old way below
      const box=document.createElement('textarea')
      box.value=text;box.style.cssText='position:fixed;left:-999px;top:0'
      document.body.append(box);box.select()
      try{return document.execCommand('copy')}catch{return false}finally{box.remove()}
    }
    function ComposerHelp({sid}){
      const [,bump]=React.useReducer(n=>n+1,0),me=useRef(),film=roomsLive.get(sid)
      const [gone,lose]=useState(false),[busy,wait]=useState(false),[copied,mark]=useState(false),[tried,again]=useState(false)
      useEffect(()=>{
        composerReach()
        // DSH fills the column a moment after the session is held. Four looks two seconds apart without a box in it, or an
        // empty column, is not a slow start any more. Found again, it goes by itself.
        let misses=0,timer=0
        const look=()=>{
          const mine=me.current,all=mine?.parentElement?.querySelectorAll('button,textarea,[contenteditable],[data-composer-input]')
          const ok=composerThere(sid)&&(!all||[...all].some(el=>!mine.contains(el)))
          misses=ok?0:misses+1
          const lost=misses>=4
          if(lost!==boxGone.has(sid)){lost?boxGone.add(sid):boxGone.delete(sid);pendingWatch.forEach(f=>f())}
          lose(lost)
          if(!ok)timer=setTimeout(look,2000)
        }
        const arm=()=>{bump();clearTimeout(timer);timer=setTimeout(look,misses?0:2000)}
        asideWatch.add(arm);arm()
        const untie=composerWatch(sid,arm)
        return ()=>{clearTimeout(timer);asideWatch.delete(arm);boxGone.delete(sid);untie?.()}
      },[sid])
      const k=keepers.get(sid),{docs,words,notes}=keptOut(sid),state=gone?'missing':docs.length?'back':k?.unsaved?'unsaved':''
      useEffect(()=>{if(!state){again(false);mark(false)}},[state])
      const put=async()=>{
        if(busy)return
        wait(true)
        try{await restoreDraft(sid,film,true)}finally{wait(false);again(true);mark(false)}
      }
      const copy=async()=>{const ok=await copyWords(docs.map(d=>d.text).join('\n'));mark(ok||'no');return ok}
      const act=(label,run,main)=>h('button',{type:'button',className:'cb-stuck-act'+(main?' main':''),disabled:busy,onClick:run},t(label))
      return h('span',{ref:me,style:{display:'contents'}},state&&h('div',{className:'cb-stuck',role:'alert'},
        h('p',null,t(copied==='no'?'没复制成。请选中下面的话，自己复制一下。':state==='unsaved'?'这段话没能存下来，关掉页面就没了。请先发给导演。':
          state==='back'?(tried?'还是没放进去。点「复制」，再粘到输入框里。':'上次没发的话没能放回输入框，还留在这里。'):
          docs.length?(openChat?'这里接不上输入框，你写的话还在。点「复制并打开会话」，粘到那边的输入框里发给导演。':'这里接不上输入框，你写的话还在。先点「复制」，再从左边的列表打开这部片的会话，粘过去发给导演。'):
          openChat?'这里接不上输入框。点「打开会话」，在那边和导演说。':'这里接不上输入框。在左边的列表里点开这部片的会话，在那边发给导演。')),
        docs.length>0&&h('blockquote',null,words,notes>0&&h('span',null,(words?' · ':'')+t('另有 {n} 条意见').replace('{n}',notes))),
        div('cb-stuck-acts',
          state==='back'&&act('放回输入框',put,true),
          // The box over there is empty: his words go along on the clipboard. Not copied: he stays here, where they are.
          state==='missing'&&openChat&&(docs.length&&copied!=='no'?act('复制并打开会话',async()=>{if(await copy())openChat(sid)},true):act('打开会话',()=>openChat(sid),true)),
          state==='unsaved'&&act('再存一次',()=>{k.last='';keepDraft(sid,k.input)},true),
          docs.length>0&&(state==='back'||!openChat)&&act(copied===true?'已复制':'复制',copy),
          state==='back'&&act('不要了',()=>setAside(sid,null)))))
    }
    // Not under @scope: the column's inside is the host's, and the board's own rules stop at its edge.
    STYLES.push(`
 :where(.cb-page .cb-chat){position:relative}
 .cb-page .cb-stuck{position:absolute;z-index:30;top:12px;left:12px;right:12px;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;
  background:var(--panel);color:var(--ink);box-shadow:var(--shadow);font-size:14px;line-height:20px}
 .cb-page .cb-stuck p{margin:0;font-weight:500}
 .cb-page .cb-stuck blockquote{margin:0;max-height:120px;overflow:auto;padding:8px 12px;border-radius:8px;background:var(--chip);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
 .cb-page .cb-stuck blockquote span{color:var(--sub)}
 .cb-page .cb-stuck-acts{display:flex;flex-wrap:wrap;gap:4px}
 .cb-page .cb-stuck-act{all:unset;box-sizing:border-box;height:44px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:500;color:var(--sub);cursor:pointer}
 .cb-page .cb-stuck-act.main{background:var(--chip);color:var(--ink);font-weight:600}
 .cb-page .cb-stuck-act:hover{color:var(--ink)}
 .cb-page .cb-stuck-act:focus-visible{outline:2px solid var(--focus,currentColor);outline-offset:-2px}
 .cb-page .cb-stuck-act:disabled{opacity:.5;cursor:default}
`)
    {
      const C='.cb-composer-skin [data-composer-card]'
      const R=C+'>[data-input-scroll]+div'
      const A=R+'>div:first-child>button[aria-haspopup="listbox"]:first-child'
      const S=R+'>div:last-child>button[aria-busy]:last-child'
      const X=R+'>div:last-child>button:not([aria-busy]):has(+button[aria-busy]:last-child)'
      const M=':is('+['permission','plan','model'].map(k=>R+' [data-slot="conversation.input.'+k+'"] button[aria-haspopup],'+
        R+' [data-slot="conversation.input.'+k+'"] button[aria-label]').join(',')+')'
      const ROOT='.cb-composer-skin :has(>[data-composer-card])'
      const PH=C+' [data-composer-input]:not([aria-disabled])+[data-composer-placeholder]:has(>[data-slot="conversation.input.placeholder"])'
      // A plain list, not :is(): each round control keeps its own specificity, so the send rules below still win.
      const round=(sfx='')=>[A,S,X].map(s=>s+sfx).join(',')
      STYLES.push(`
 .cb-composer-skin{display:contents}
 /* the question card stands as wide as the box under it: at the host's own margins this column cuts off its button */
 .cb-composer-skin [data-question-key]{padding-inline:11px}
 .cb-composer-skin [data-question-key]>section{max-width:100%}
 ${ROOT}{padding:0 10px 12px 12px}
 .cb-composer-skin [data-content-phase="active"] ${ROOT.slice(18)}>[data-composer-dock]{order:-1;padding:32px 0 8px;flex-wrap:nowrap}
 ${C}{max-width:none;padding-top:10px;gap:2px;border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1));
  box-shadow:0 0 0 1px light-dark(var(--dsw-alias-border-l2),var(--dsw-alias-border-l3));font-size:14px;line-height:1.45;
  --dsh-composer-model-text-display:none;--dsh-composer-model-icon-display:block}
 .cb-composer-skin [data-content-phase="hero"] ${C.slice(18)}{max-width:352px}
 .cb-composer-skin [data-slot-factory="conversation.chat.user.content"] [data-message-bubble]{border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1))}
 ${C}::before{content:'';position:absolute;inset:-1px;border-radius:16px;pointer-events:none;
  box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary);opacity:0;transition:opacity 140ms ease-out}
 ${C}:focus-within::before{opacity:1}
 ${C} [data-composer-input]{min-height:34px;padding:4px 8px 0 16px}
 ${C} [data-composer-placeholder]{inset:4px 8px auto 16px}
 ${PH}{font-size:0}
 ${PH}::before{content:var(--cb-ph);font-size:14px}
 @media (pointer:coarse){${C},${PH}::before{font-size:16px}}
 ${R}{padding:0 4px 4px;gap:4px}
 ${R}>div,${R}>div>div{gap:0}
 ${round()}{width:44px;height:44px;border-radius:50%;background:transparent;opacity:1;position:relative;isolation:isolate;
  color:var(--dsw-alias-label-secondary);transition:transform 90ms ease-out}
 ${round('::before')}{content:'';position:absolute;inset:6px;z-index:-1;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover);
  opacity:0;transition:opacity 140ms ease-out}
 ${round(':active:not(:disabled)')}{transform:scale(.92)}
 ${X}{color:var(--dsw-alias-label-primary)}
 ${S}{color:var(--dsw-alias-label-caption)}
 ${S}::before{background:var(--dsw-alias-state-business-primary)}
 :is(${S}:not(:disabled),${S}[data-sending]){color:var(--dsw-alias-bg-base)}
 :is(${S}:not(:disabled),${S}[data-sending])::before{opacity:1}
 ${R} [data-slot="conversation.input.permission"] button>[aria-hidden]:first-child+span:not([aria-hidden]){display:none}
 ${M}{height:44px;background:transparent;position:relative;isolation:isolate}
 ${M}::before{content:'';position:absolute;inset:8px 0;z-index:-1;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);
  opacity:0;transition:opacity 140ms ease-out}
 ${M}[aria-expanded="true"]::before{opacity:1}
 @media (hover:hover){
  :is(${A},${X},${M}):hover:not(:disabled)::before{opacity:1}
  ${S}:hover:not(:disabled)::before{opacity:.86}
 }
`)
    }
