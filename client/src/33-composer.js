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
 ${ROOT}{padding:0 10px 12px 12px}
 .cb-composer-skin [data-content-phase="active"] ${ROOT.slice(18)}>[data-composer-dock]{order:-1;padding:32px 0 8px;flex-wrap:nowrap}
 ${C}{max-width:none;padding-top:10px;gap:2px;border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1));
  box-shadow:0 0 0 1px light-dark(var(--dsw-alias-border-l2),var(--dsw-alias-border-l3));font-size:15px;line-height:1.45;
  --dsh-composer-model-text-display:none;--dsh-composer-model-icon-display:block}
 .cb-composer-skin [data-content-phase="hero"] ${C.slice(18)}{max-width:352px}
 .cb-composer-skin [data-slot-factory="conversation.chat.user.content"] [data-message-bubble]{border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1))}
 ${C}::before{content:'';position:absolute;inset:-1px;border-radius:17px;pointer-events:none;
  box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary);opacity:0;transition:opacity 140ms ease-out}
 ${C}:focus-within::before{opacity:1}
 ${C} [data-composer-input]{min-height:34px;padding:4px 8px 0 16px}
 ${C} [data-composer-placeholder]{inset:4px 8px auto 16px}
 ${PH}{font-size:0}
 ${PH}::before{content:var(--cb-ph);font-size:15px}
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
