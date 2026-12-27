    // ------------------------------------------------------------------ the head: who gives way, decided here
    // The head over the picture holds, left to right: the films switch, the title, the version, 故事, the cast stack,
    // 看新版 | his cut (我的 | 导演, undo, 留下), the lamp, the director's switch (or 找导演). Each feature brought its
    // own narrow rules with its own widths; together they still pushed the lamp off the board. The order is decided here:
    //   always in the head and pressable: the films switch, the lamp, the director's switch / 找导演, 留下;
    //   the title keeps at least four characters (a longer one ends in …);
    //   the rest give way one step at a time, by the head's own width (container cb-head; the head's own gap and padding
    //   by the board's, which is the same width):
    //   1 the version shows no time (its menu has it)
    //   2 故事 keeps only its icon, 加入 / 已加入 only its word (it changes what will be sent: a lone check read as
    //     「done」, the wrong way round), the cast stack one picture and how many
    //   3 the head closes up (gaps 8, padding 14 / 6), the cast stack one picture, 我的 | 导演 tighter
    //   4 the title 22 → 16
    //   5 the version is its picture only
    //   6 in 我的 the version steps aside (he is laying out his cut; his cut is kept per version, nothing is lost, and the
    //     version is back the moment he goes to 导演); out of 我的, 故事 and the cast stack step aside instead
    //   7 故事, 花费 and the cast stack step aside in 我的 too (a batch over the limit speaks under the picture anyway). They stay while open or while the stack waits on him (yellow
    //     dot): they are those features' only way in.
    //   8 the cast stack is its picture only; gaps 6
    //   9 undo steps aside
    // Only a head with his cut in it gets past step 5 on a board 480 wide.
    // A step comes in when what the head needs with the steps before it is more than it has. What it needs is summed from
    // HEAD_W, per kind of head: with his cut or not, with the director's switch (or 找导演) at the end or not; so a light
    // head is not folded for a heavy one's sake. Widths are the Chinese ones, measured at 1440; a long title counts as four
    // characters and an ellipsis, a short one (70-viewer marks which) as four characters. Story and cast are counted only on a film that has either. Older narrow rules in 25-cards, 35-story, 42-cut,
    // 32-split and 80-css still fire at their own widths; they only ever hide more, never less, so the head fits by this
    // table alone.
    const HEAD_GAP=[12,12,12,8,8,8,8,8,6,6],HEAD_PAD=[30,30,30,20,20,20,20,20,20,20]
    // Width at steps 0–9 (a shorter list keeps its last value); 0 = not shown. rail is 44 less its −12 margin. Step 6 is
    // counted as in 我的 (the version, the smaller saving).
    // (UX-PLAN-1220) The version reads 「第 3 版 · 今天 09:52」, 设定 and 导演 carry their words: wider at step 0, so on the
    // usual three columns (a board of 772) the head stands at step 1: every entry still has its word, only the time and
    // 「N 项待选」 (its yellow dot stays) are folded. Every control keeps a tip and a name for a reader at every step.
    const HEAD_W={rail:[32],title:[112,112,112,112,92],version:[236,130,130,121,121,56,0],story:[84,84,44,44,44,44,44,0],cast:[204,90,90,90,90,90,90,90,44],budget:[124,124,44,44,44,44,44,0],
      grow:[0],lamp:[96,96,96,50]}
    const HEAD_CUT={sw:[119,119,119,95],undo:[44,44,44,44,44,44,44,44,44,0],keep:[84,84,66]}
    // A title of four characters or less (.cb-head-mid without .cb-head-long) needs only itself, not four and an ellipsis.
    const HEAD_SHORT=[92,92,92,92,76]
    const headAt=(list,k)=>list[Math.min(k,list.length-1)]
    function headNeed(k,cut,end,long,more=1){
      const parts={...HEAD_W,title:long?HEAD_W.title:HEAD_SHORT,...(cut?HEAD_CUT:{}),...(end?{end:[end]}:{})}
      if(!more){delete parts.story;delete parts.cast}
      let sum=0,n=0
      for(const [name,list] of Object.entries(parts)){const w=headAt(list,k);if(w>0||name==='grow'){sum+=w;n++}}
      return HEAD_PAD[k]+HEAD_GAP[k]*(n-1)+sum
    }
    // What each step does. `own` styles the head itself (asked of the board); `in` what is inside (asked of the head;
    // nested under the head, so & is the head itself).
    const HEAD_MINE='>.cb-cut-switch>button:first-child[aria-pressed=true]'
    const HEAD_ASIDE='.cb-story-entry:not(.cb-on),.cb-cards-stack:not(.cb-on):not(:has(.cb-cards-dot))'
    const HEAD_STEPS=[null,
      {in:`.cb-version>.cut{display:none} .cb-version{gap:4px}
        .cb-cards-due{display:none} .cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:block} .cb-cards-faces img:nth-of-type(n+2){display:none}`},
      {in:`.cb-story-entry{width:44px;padding:0;gap:0;justify-content:center} .cb-story-word{display:none}
        .cb-cut-keep{padding:0 12px} .cb-cut-keep>svg{display:none} .cb-budget-entry{width:44px;padding:0;justify-content:center} .cb-budget-word{display:none}`},
      {own:`gap:8px;padding:0 6px 0 14px`,
        in:`.cb-lamp-word{display:none} .cb-lamp{min-width:50px;width:50px;padding:0}
        .cb-cut-switch button{min-width:44px;padding:0 8px} .cb-version{padding:0 6px 0 4px}`},
      {in:`.cb-head-mid>.cut{font-size:var(--f-lead);letter-spacing:0}`},
      {in:`.cb-version>svg:last-child,.cb-version>.cb-version-n{display:none}`},
      {in:`&:has(${HEAD_MINE}) .cb-version{display:none} &:not(:has(${HEAD_MINE})) :is(${HEAD_ASIDE}){display:none}`},
      {in:`:is(${HEAD_ASIDE}),.cb-budget:not(:has(.cb-on)){display:none}`},
      {own:`gap:6px`,in:`.cb-cards-word{display:none} .cb-cards-stack{width:44px;padding:0;justify-content:center}`},
      {in:`.cb-cut-switch+.cb-tool{display:none}`}]
    // The kinds of head, lightest first: a heavier head also takes a lighter one's rule (its own comes in wider).
    // Kinds by what stands at the end: nothing, the director's switch (his column folded, or a closed drawer), 找导演
    // (no director yet; it takes the switch's place). With his cut or not.
    const headChat=':is(.cb-split-nochat:not(.cb-split-narrow),.cb-split-drawer:not(.cb-split-open)) '
    const HEAD_KINDS=[[0,0,''],[1,0,''],[0,44,headChat],[1,44,headChat],[0,81,''],[1,81,'']]
    function headRules(){
      let css=''
      // A film with neither 故事 nor 设定 is not folded for them: at 1000 wide its version keeps its word and 导演 too.
      for(const more of [0,1])for(const [cut,end,root] of HEAD_KINDS)for(const long of [0,1]){
        const head=root+'.cb-view>.cb-head'+(cut?':has(>.cb-cut-keep)':'')+(end===81?':has(>.cb-bind-btn)':'')+
          (long?':has(>.cb-head-long)':':not(:has(>.cb-head-long))')+(more?':has(.cb-story-entry,.cb-cards-stack)':'')
        for(let k=1;k<HEAD_STEPS.length;k++){
          // The board's width is the head's whole width; cb-head's is its content, inside the padding it has by then.
          const step=HEAD_STEPS[k],below=headNeed(k-1,cut,end,long,more)+1
          css+=`@container cb-head (width < ${below-HEAD_PAD[k]}px){${head}{${step.in}}}`
          if(step.own)css+=`@container (width < ${below}px){${head}{${step.own}}}`
        }
      }
      return css
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-view>.cb-head{container:cb-head / inline-size}
 .cb-head-mid{display:flex;align-items:center;gap:inherit;flex:0 1 auto;min-width:0}
 .cb-head-mid>.cut{flex:0 1 auto;min-width:0;font-size:var(--f-title);line-height:28px;font-weight:600;letter-spacing:.02em}
 .cb-head-mid>:not(.cut){flex:none}
 /* 找导演: the last thing in the head, where the director's switch would be (there is no director to open yet). */
 .cb-head>.cb-bind-btn{position:static;flex:none;height:44px;padding:0 14px;border:4px solid transparent;border-radius:var(--r-full);white-space:nowrap;
  background:var(--raise) padding-box;color:var(--ink);font-weight:600}
 ${headRules()}
 @container cb-head (width < 400px){.cb-view>.cb-head .cb-head-mid>.cut{font-size:var(--f-lead)}}
}
`)
