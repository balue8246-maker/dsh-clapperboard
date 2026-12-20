    // ------------------------------------------------------------------ the mark
    // CLAPPER [board] BOARD: the board is the plugin's icon and sits in the name as a letter would. Drawn by Astra
    // (dev/mock/mark, version 01, the owner's pick 12-19); letters are Space Grotesk Bold (OFL) turned into outlines.
    const MARK_BODY="M1.5 10H22.5V19Q22.5 22.5 19 22.5H5Q1.5 22.5 1.5 19ZM5 13.5V19H19V13.5Z"
    const MARK_BAR="M1.5 10V7Q1.5 6 2.5 6H7L4.5 10ZM7.5 10L10 6H15L12.5 10ZM15.5 10L18 6H21.5Q22.5 6 22.5 7V10Z"
    const MARK_LEFT=["M282 964Q152 964 76.0 891.5Q0 819 0 684V516Q0 381 76.0 308.5Q152 236 282 236Q411 236 481.5 306.5Q552 377 552 500V506H422V496Q422 434 387.5 394.0Q353 354 282 354Q212 354 172.0 397.0Q132 440 132 514V686Q132 759 172.0 802.5Q212 846 282 846Q353 846 387.5 805.5Q422 765 422 704V686H552V700Q552 823 481.5 893.5Q411 964 282 964Z", "M658 950V250H790V830H1110V950Z", "M1162 950 1346 250H1576L1760 950H1624L1586 796H1336L1298 950ZM1367 674H1555L1470 333H1452Z", "M1838 950V250H2126Q2192 250 2242.5 276.5Q2293 303 2321.5 351.0Q2350 399 2350 465V479Q2350 544 2320.5 592.5Q2291 641 2240.5 667.5Q2190 694 2126 694H1970V950ZM1970 574H2113Q2160 574 2189.0 548.0Q2218 522 2218 477V467Q2218 422 2189.0 396.0Q2160 370 2113 370H1970Z", "M2448 950V250H2736Q2802 250 2852.5 276.5Q2903 303 2931.5 351.0Q2960 399 2960 465V479Q2960 544 2930.5 592.5Q2901 641 2850.5 667.5Q2800 694 2736 694H2580V950ZM2580 574H2723Q2770 574 2799.0 548.0Q2828 522 2828 477V467Q2828 422 2799.0 396.0Q2770 370 2723 370H2580Z", "M3054 950V250H3504V370H3186V537H3476V657H3186V830H3510V950Z", "M3615 950V250H3919Q3985 250 4034.0 273.0Q4083 296 4110.0 338.0Q4137 380 4137 437V449Q4137 512 4107.0 551.0Q4077 590 4033 608V626Q4073 628 4095.0 653.5Q4117 679 4117 721V950H3985V740Q3985 716 3972.5 701.0Q3960 686 3931 686H3747V950ZM3747 566H3905Q3952 566 3978.5 540.5Q4005 515 4005 473V463Q4005 421 3979.0 395.5Q3953 370 3905 370H3747Z"]
    const MARK_PLACE="translate(4257 120) scale(40)"
    const MARK_RIGHT=["M5337 950V834H5429V366H5337V250H5697Q5761 250 5808.5 271.5Q5856 293 5882.5 332.5Q5909 372 5909 427V437Q5909 485 5891.0 515.5Q5873 546 5848.5 562.5Q5824 579 5802 586V604Q5824 610 5850.0 626.5Q5876 643 5894.5 674.0Q5913 705 5913 755V765Q5913 823 5886.0 864.5Q5859 906 5811.5 928.0Q5764 950 5701 950ZM5561 830H5685Q5728 830 5754.5 809.0Q5781 788 5781 749V739Q5781 700 5755.0 679.0Q5729 658 5685 658H5561ZM5561 538H5683Q5724 538 5750.5 517.0Q5777 496 5777 459V449Q5777 411 5751.0 390.5Q5725 370 5683 370H5561Z", "M6287 964Q6155 964 6077.0 891.5Q5999 819 5999 684V516Q5999 381 6077.0 308.5Q6155 236 6287 236Q6419 236 6497.0 308.5Q6575 381 6575 516V684Q6575 819 6497.0 891.5Q6419 964 6287 964ZM6287 846Q6361 846 6402.0 803.0Q6443 760 6443 688V512Q6443 440 6402.0 397.0Q6361 354 6287 354Q6214 354 6172.5 397.0Q6131 440 6131 512V688Q6131 760 6172.5 803.0Q6214 846 6287 846Z", "M6601 950 6785 250H7015L7199 950H7063L7025 796H6775L6737 950ZM6806 674H6994L6909 333H6891Z", "M7277 950V250H7581Q7647 250 7696.0 273.0Q7745 296 7772.0 338.0Q7799 380 7799 437V449Q7799 512 7769.0 551.0Q7739 590 7695 608V626Q7735 628 7757.0 653.5Q7779 679 7779 721V950H7647V740Q7647 716 7634.5 701.0Q7622 686 7593 686H7409V950ZM7409 566H7567Q7614 566 7640.5 540.5Q7667 515 7667 473V463Q7667 421 7641.0 395.5Q7615 370 7567 370H7409Z", "M7892 950V834H7984V366H7892V250H8180Q8321 250 8394.5 321.5Q8468 393 8468 534V666Q8468 807 8394.5 878.5Q8321 950 8180 950ZM8116 830H8182Q8262 830 8299.0 788.0Q8336 746 8336 670V530Q8336 453 8299.0 411.5Q8262 370 8182 370H8116Z"]
    // The stick rests lifted 13 degrees. Under the pointer it lifts further; a press shuts it.
    const markIcon=()=>group(h('path',{className:'cb-mark-body',d:MARK_BODY,fillRule:'evenodd'}),
      h('g',{transform:'rotate(-13 1.5 10)'},h('path',{className:'cb-mark-bar',d:MARK_BAR})))
    function Logo({ size }) {
      const s = size || 20
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true }, markIcon())
    }
    // In the host's sidebar the neighbours are line icons, so the board there is drawn in line too (dev/mock/mark/
    // icon-1-line.svg: the 24 grid, 1.5 line, round ends and corners, two stripes on the stick).
    function PanelIcon({ size }) {
      const s = size || 18
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M3 10.5H21V18.5A2.5 2.5 0 0 1 18.5 21H5.5A2.5 2.5 0 0 1 3 18.5Z' }),
        h('g', { transform: 'rotate(-13 3 10.5)' }, h('path', { d: 'M3 10.5V6.8A1 1 0 0 1 4 5.8H20A1 1 0 0 1 21 6.8V10.5Z' }), h('path', { d: 'M10.6 5.8 8 10.5M16.6 5.8 14 10.5' })))
    }
    // The little stage (dev/mock/mark/show.*, signed off by the owner 12-19; NOTES-show.md says what each part is):
    // the line under the name types a sentence, the whole name acts it out, the line is deleted, the next one comes.
    // One clock drives it: an act is a set of paused Web Animations whose currentTime is the act's own time, so a
    // hover holds a moment, a click hurries the act out, and the dev freeze (localStorage 'cb-mark-freeze' = 'act' or
    // 'act:ms') can stop any moment. Everything is built inside the component and taken down with it.
    const MARK_NS='http://www.w3.org/2000/svg'
    const MARK_SPRING='cubic-bezier(.34,1.56,.64,1)',MARK_OUT='cubic-bezier(.2,.8,.2,1)'
    const MARK_TYPE=45,MARK_DEL=18
    // The loop the owner signed off: still, lamp, red circle, white model, swap, pixels and the clap.
    const MARK_ROTATION=[0,1,2,3,4,7]
    // An act: text (a t() key), lead, pause, hold, gap, glyph(st), setup(st), build(st,L), paint(st,t,L); 06-mark-acts.js adds 1–4 and 7.
    const MARK_ACTS=[{text:'业余导演工作台',hold:3600}]
    function markEl(tag,attrs,...kids){const e=document.createElementNS(MARK_NS,tag);for(const k in attrs||{})e.setAttribute(k,attrs[k]);e.append(...kids);return e}
    function markDiv(cls,...kids){const e=document.createElement('div');e.className=cls;e.append(...kids);return e}
    function markRng(seed){
      let a=seed>>>0
      return ()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
    }
    // Any CSS colour as [r,g,b,a] 0–255, read back through a one-pixel canvas (the host's colours can be oklch or mixes).
    let markPixel
    function markRGBA(css){
      markPixel??=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      markPixel.clearRect(0,0,1,1);markPixel.fillStyle='#000';markPixel.fillStyle=css;markPixel.fillRect(0,0,1,1)
      return [...markPixel.getImageData(0,0,1,1).data]
    }
    let markUid=0
    function markStage(root,act){
      const uid=++markUid,id=s=>'cb-mark-'+s+'-'+uid
      const art=root.querySelector('.cb-mark-art'),btn=root.querySelector('.cb-mark-btn')
      const cap=root.querySelector('.cb-mark-cap'),line=root.querySelector('.cb-mark-line'),caret=root.querySelector('.cb-mark-caret')
      const reduce=matchMedia('(prefers-reduced-motion: reduce)'),offs=[]
      const on=(target,type,fn,opt)=>{target.addEventListener(type,fn,opt);offs.push(()=>target.removeEventListener(type,fn,opt))}
      // Three layers, outermost first: word act (.wa) > letter act (.la) > letter hand (.l). Acts move the outer two,
      // the pointer the inner one, so a hover in the middle of an act adds to it. The board alike: .b3 / .ba / .bara
      // belong to the acts, .body / .bar to the hand. Lengths in the word are its own units (31.25 to a pixel).
      const word=markEl('svg',{class:'cb-mark-word',viewBox:'0 0 8468 1200',fill:'currentColor','aria-hidden':'true'})
      const sides={'-1':markEl('g',{class:'cb-mark-wa'}),1:markEl('g',{class:'cb-mark-wa'})}
      const letters=[...MARK_LEFT.map((d,k)=>({d,i:MARK_LEFT.length-k,s:-1})),...MARK_RIGHT.map((d,k)=>({d,i:k+1,s:1}))].map(p=>{
        // .glint is the letter again in lamp gold, shown only where act 1's light falls (the beam mask).
        const glint=markEl('path',{class:'cb-mark-glint',d:p.d,mask:'url(#'+id('beam')+')'})
        const hand=markEl('g',{class:'cb-mark-l'},markEl('path',{d:p.d}),glint),a=markEl('g',{class:'cb-mark-la'},hand)
        sides[p.s].append(a)
        return {act:a,hand,glint,i:p.i,s:p.s,d:p.d}
      })
      word.append(sides[-1],sides[1])
      const bodyLit=markEl('path',{class:'cb-mark-lit',d:MARK_BODY,'fill-rule':'evenodd'})
      const body=markEl('g',{class:'cb-mark-body'},markEl('path',{d:MARK_BODY,'fill-rule':'evenodd'}),bodyLit)
      const barLit=markEl('path',{class:'cb-mark-lit',d:MARK_BAR})
      const bar=markEl('g',{class:'cb-mark-bar'},markEl('path',{d:MARK_BAR}),barLit)
      const bodyAct=markEl('g',{class:'cb-mark-ba'},body),barAct=markEl('g',{class:'cb-mark-bara'},bar)
      const board=markEl('svg',{class:'cb-mark-board',viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':'true'},
        bodyAct,markEl('g',{transform:'rotate(-13 1.5 10)'},barAct))
      const over=markEl('svg',{class:'cb-mark-over',viewBox:'0 0 24 24',fill:'none','aria-hidden':'true'})
      const b3=markDiv('cb-mark-b3',board),wrap=markDiv('cb-mark-boardwrap',b3,over)
      art.append(word,wrap)
      const S={k:0,t:0,L:null,anims:[],rate:1,hover:false,quiet:false}
      // An act's animations are made paused; draw() sets their currentTime, so `delay` places them on the act's timeline.
      const play=(node,frames,opt)=>{const a=node.animate(frames,{fill:'both',...opt});a.pause();return a}
      const st={root,art,word,sides,letters,body,bodyLit,bar,barLit,bodyAct,barAct,board,over,b3,wrap,cap,line,caret,
        id,play,calm:reduce.matches,dark:false,ink:'',theme:[],resize:[]}
      // The host's theme, read from the colour the mark is drawn in; acts that hold colours re-read on a change.
      function readTheme(){
        const ink=getComputedStyle(root).color
        if(ink===st.ink)return
        const [r,g,b]=markRGBA(ink)
        st.ink=ink;st.dark=.2126*r+.7152*g+.0722*b>128
        for(const f of st.theme)f(st)
      }
      readTheme()
      for(const a of MARK_ACTS)a?.setup?.(st)

      // ------------------------------------------------ the line
      // A sentence is laid out once, every character in its box but hidden until typed, so the start is measured and
      // centred up front and the line never sways. Typing is uneven like a hand; deleting is a held key, back to front.
      const plans=[]
      function plan(n){
        if(plans[n])return plans[n]
        const a=MARK_ACTS[n],text=t(a.text),r=markRng(n*7919+3),at=a.glyph?[0]:[],pause=typeof a.pause==='function'?a.pause(text):a.pause
        let ms=a.lead??200
        ;[...text].forEach((ch,k)=>{
          ms+=pause?.[k]||0
          at.push(Math.round(ms));ms+=MARK_TYPE*(.5+r())+(r()<.1?60:0)+(/[，、,]/.test(ch)?150:0)
        })
        const N=at.length,typed=at[N-1],out=typed+(a.hold??2200),gone=out+(N-1)*MARK_DEL
        return plans[n]={N,at,typed,out,gone,dur:gone+(a.gap??340)}
      }
      function center(L){
        const ls=parseFloat(getComputedStyle(cap).letterSpacing)||0
        const left=Math.round(cap.clientWidth-line.offsetWidth+ls)/2
        line.style.left=left+'px'
        L.xs=[left-.5,...L.items.map(s=>left+s.offsetLeft+s.offsetWidth-ls*.6)]
      }
      function lay(n){
        const a=MARK_ACTS[n]
        line.textContent=''
        const items=[...t(a.text)].map(ch=>{const s=document.createElement('span');s.textContent=ch;return s})
        if(a.glyph)items.unshift(a.glyph(st))
        line.append(...items)
        const L={...plan(n),items,n:-1}
        center(L)
        return L
      }
      const shown=(L,ms)=>{
        if(ms<L.out){let n=0;while(n<L.N&&L.at[n]<=ms)n++;return n}
        return Math.max(0,L.N-1-Math.floor((ms-L.out)/MARK_DEL))
      }
      // Solid while keys move; after a sentence it blinks twice and leaves, so the rest is quiet; it comes back to delete.
      const caretAlpha=(L,ms)=>{
        if(ms<0||ms>L.gone+40)return 0
        if(ms<=L.typed+80||ms>=L.out-420)return 1
        const k=ms-L.typed
        return k<1590&&Math.floor(k/530)%2===0?1:0
      }

      // ------------------------------------------------ the clock
      let only=null,frozen=null
      try{const f=localStorage.getItem('cb-mark-freeze')?.match(/^(\d+)(?::(\d+))?$/);if(f&&MARK_ACTS[+f[1]]){only=+f[1];frozen=f[2]!=null?+f[2]:null}}catch{}
      const order=()=>only!=null?[only]:MARK_ROTATION.filter(n=>MARK_ACTS[n])
      function enter(n){
        for(const a of S.anims)a.cancel()
        readTheme()
        S.k=n;S.t=0;S.rate=1;S.L=lay(n);root.dataset.act=n
        S.anims=st.calm||!MARK_ACTS[n].build?[]:MARK_ACTS[n].build(st,S.L).flat()
      }
      function step(dt){
        if(frozen!=null)return
        // Under the pointer the act plays out its show and holds before the line is deleted; while he types, act 0
        // holds once it is typed. The change to the next act below must always be reachable.
        const resting=S.quiet&&S.k===0
        if((S.hover||resting)&&S.t<=S.L.out-460){
          const stop=resting?Math.min(S.L.typed+1700,S.L.out-460):S.L.out-460
          if(S.t<stop)S.t=Math.min(S.t+dt*S.rate,stop)
          return
        }
        S.t+=dt*S.rate
        while(S.t>=S.L.dur){
          const spill=S.t-S.L.dur,seq=order()
          enter(S.quiet?0:seq[(seq.indexOf(S.k)+1)%seq.length])
          S.t=spill
        }
      }
      function draw(){
        const L=S.L,ms=S.t,A=MARK_ACTS[S.k]
        for(const a of S.anims)a.currentTime=Math.max(0,ms)
        // Acts drawn on a canvas paint themselves from the act's time; any other act leaves the canvas clear.
        if(!st.calm&&A.paint)A.paint(st,ms,L)
        else if(st.dust&&+st.dust.style.opacity)st.dust.style.opacity=0
        if(st.calm){
          line.style.opacity=Math.max(0,Math.min(1,ms/260,(L.out+260-ms)/260))
          if(L.n!==L.N){for(const s of L.items)s.classList.remove('cb-mark-off');L.n=L.N}
        }else{
          const n=shown(L,ms)
          if(n!==L.n){L.items.forEach((s,k)=>s.classList.toggle('cb-mark-off',k>=n));L.n=n}
          caret.style.transform=`translateX(${L.xs[n]}px)`
          caret.style.opacity=caretAlpha(L,ms)*.75
        }
      }
      let last=0,raf=0,live=true
      // Real time, frame rate or not (a slow or throttled page still keeps time); only a long stall is not made up.
      function tick(now){step(last?Math.min(250,now-last):0);last=now;draw();raf=requestAnimationFrame(tick)}
      on(document,'visibilitychange',()=>{last=0})

      // ------------------------------------------------ the hand
      // Hover: the act plays to the end of its show and holds there, the stick lifts, the word draws breath. Press:
      // answered on the first frame, the stick shuts, the board squashes, the word draws in. Every move starts from
      // where things are now (the computed transform), so a press out of a hover, or a click while letters are still
      // in the air, never jumps. Release claps in turns: the stick springs back at once, then the sound reaches the
      // letters, nearest first, and each hops once, its way home folded into the hop.
      let pressed=false
      const parts=[...letters.map(l=>({node:l.hand,l})),{node:bar},{node:body}]
      const target=(p,state)=>{
        if(p.l)return `translateX(${state==='hover'?p.l.s*p.l.i*12:state==='press'?-p.l.s*(8+3.5*p.l.i):0}px)`
        if(p.node===bar)return `rotate(${state==='hover'?-13:state==='press'?13:0}deg)`
        return state==='press'?'scale(1.03,.93)':'scale(1,1)'
      }
      const current=node=>{const m=getComputedStyle(node).transform;return m==='none'?'matrix(1,0,0,1,0,0)':m}
      const shiftOf=m=>+(m.match(/matrix\(([^)]+)\)/)?.[1].split(',')[4]||0)
      function handTo(state,quick){
        for(const p of parts){
          const from=current(p.node),to=target(p,state)
          p.node.getAnimations().forEach(a=>a.cancel())
          if(st.calm){p.node.animate([{opacity:state==='press'?.48:state==='hover'?.75:1}],{duration:100,fill:'forwards'});continue}
          const press=state==='press',d=quick?0:press?(p.l?110:50):p.l?220:170
          const a=p.node.animate([{transform:from},{transform:to}],{duration:d,delay:!quick&&p.l&&!press?(p.l.i-1)*10:0,
            easing:press?'cubic-bezier(.25,.8,.3,1)':MARK_OUT,fill:'forwards'})
          // A new animation paints its first frame at its start; a press is put one frame in, so the frame after the
          // press already shows the stick closing.
          if(press&&d)a.currentTime=16
        }
      }
      function clapHand(){
        const rest=S.hover?'hover':'rest'
        for(const p of parts){
          const from=current(p.node),to=target(p,rest)
          p.node.getAnimations().forEach(a=>a.cancel())
          if(st.calm){p.node.animate([{opacity:.48},{opacity:1}],{duration:140,fill:'forwards'});continue}
          if(!p.l){p.node.animate([{transform:from},{transform:to}],{duration:p.node===bar?300:240,easing:MARK_SPRING,fill:'forwards'});continue}
          const {i}=p.l,a=Math.max(.4,1-.09*(i-1)),wait=70+(i-1)*26,dur=wait+330
          const mid=(shiftOf(from)+shiftOf(to.replace(/translateX\(([-\d.]+)px\)/,'matrix(1,0,0,1,$1,0)')))/2
          p.node.animate([{transform:from,offset:0},{transform:from,offset:wait/dur,easing:'cubic-bezier(.2,.9,.3,1)'},
            {transform:`translate(${mid}px,${-115*a}px)`,offset:(wait+120)/dur,easing:MARK_SPRING},{transform:to}],{duration:dur,fill:'forwards'})
        }
      }
      on(btn,'pointerenter',()=>{S.hover=true;if(!pressed)handTo('hover')})
      on(btn,'pointerleave',()=>{S.hover=false;if(!pressed)handTo('rest')})
      on(btn,'pointerdown',e=>{if(e.button===0){pressed=true;handTo('press')}})
      on(window,'pointerup',e=>{if(pressed&&!btn.contains(e.target)){pressed=false;handTo(S.hover?'hover':'rest')}})
      on(btn,'keydown',e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat)handTo('press')})
      // A click claps, hurries the act out (its show is cut at its exit, under the clap) and puts the caret in the input.
      on(btn,'click',()=>{pressed=false;clapHand();if(S.L&&S.t<S.L.out)S.t=S.L.out;S.rate=2;act()})
      // While he types in the director's input the stage steps aside: the act is hurried out and the mark rests at
      // act 0 until the input is empty and has been left for 3 seconds. The input is the host's, found through the
      // column (.cb-chat); without one the show just runs. The host's editor writes its own text (no input event),
      // so the field it focuses is also watched for changes; a chip in it counts as something said.
      const chat=root.closest('.cb-chat')
      const field=n=>n?.closest?.('textarea,[contenteditable]:not([contenteditable="false"])')
      const said=f=>!!(f&&((f.tagName==='TEXTAREA'?f.value:f.textContent).trim()||f.querySelector?.('[data-composer-chip]')))
      let wake=0,watched=null
      function hush(){if(S.quiet)return;S.quiet=true;if(S.L&&S.k!==0){if(S.t<S.L.out)S.t=S.L.out;S.rate=2}}
      function maybeWake(f,leaving){clearTimeout(wake);if(!said(f)&&(leaving||!f.contains(document.activeElement)))wake=setTimeout(()=>{S.quiet=false},3000)}
      const mo=new MutationObserver(()=>{if(watched)said(watched)?hush():maybeWake(watched)})
      const watch=f=>{if(!f||f===watched)return;watched=f;mo.disconnect();mo.observe(f,{childList:true,characterData:true,subtree:true})}
      offs.push(()=>mo.disconnect())
      if(chat){
        const theirs=e=>{const f=field(e.target);return f&&!root.contains(f)?f:null}
        on(chat,'input',e=>{const f=theirs(e);if(f)said(f)?hush():maybeWake(f)})
        on(chat,'compositionstart',e=>{if(theirs(e))hush()})
        on(chat,'focusin',e=>{const f=theirs(e);if(f){clearTimeout(wake);watch(f)}})
        on(chat,'focusout',e=>{const f=theirs(e);if(f)maybeWake(f,true)})
        watch(field(chat.querySelector('textarea,[contenteditable]:not([contenteditable="false"])')))
        if(said(watched))S.quiet=true
      }
      on(reduce,'change',()=>{
        st.calm=reduce.matches;line.style.opacity='';caret.style.opacity=0
        for(const p of parts)p.node.getAnimations().forEach(a=>a.cancel())
        const ms=S.t;enter(S.k);S.t=ms;draw()
      })
      const ro=new ResizeObserver(()=>{if(!S.L)return;center(S.L);S.L.n=-1;for(const f of st.resize)f(st);draw()})
      ro.observe(root)
      // The loop opens on the still mark (act 0 typed, caret gone) and comes back to it.
      document.fonts.ready.then(()=>{
        if(!live)return
        enter(order()[0])
        if(S.k===0)S.t=S.L.typed+1700
        if(frozen!=null){S.t=frozen;draw()}else raf=requestAnimationFrame(tick)
      })
      return ()=>{
        live=false;cancelAnimationFrame(raf);clearTimeout(wake);ro.disconnect()
        for(const off of offs)off()
        for(const a of root.getAnimations({subtree:true}))a.cancel()
        art.textContent='';line.textContent=''
      }
    }
    // The name as a button over the line: a press claps the board, a click also moves on to the next act and puts the
    // caret in the director's input (`act`).
    function Wordmark({act}){
      const ref=useRef(),said=useRef(act)
      said.current=act
      useEffect(()=>markStage(ref.current,()=>said.current?.()),[])
      return h('div',{ref,className:'cb-mark-stage'},
        h('button',{type:'button',className:'cb-mark-btn','aria-label':'Clapperboard'},h('div',{className:'cb-mark-art'})),
        h('div',{className:'cb-mark-cap','aria-hidden':true},h('span',{className:'cb-mark-line'}),h('i',{className:'cb-mark-caret'})))
    }
    STYLES.push(`
 .cb-welcome{display:grid;place-items:center;align-content:center;min-height:132px;padding:24px 16px 28px}
 .cb-mark-stage{--cb-mark-ink:var(--dsw-alias-label-primary);--cb-mark-sub:var(--dsw-alias-label-secondary,color-mix(in oklab,currentColor 62%,transparent));
  --cb-mark-lamp:light-dark(#FFB71B,#F6BD4C);--cb-mark-pen:#FF4F3A;
  position:relative;width:100%;text-align:center;color:var(--cb-mark-ink)}
 .cb-mark-btn{display:grid;place-items:center;width:min(271px,100%);height:48px;padding:0;margin:auto;color:inherit;
  background:none;border:0;border-radius:4px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
 .cb-mark-btn:hover,.cb-mark-btn:active{background:none}
 .cb-mark-btn:focus-visible{outline:2px solid currentColor;outline-offset:4px}
 .cb-mark-art{position:relative;width:100%;aspect-ratio:8468/1200}
 .cb-mark-art svg{position:absolute;display:block;overflow:visible}
 .cb-mark-word{inset:0;width:100%;height:100%}
 .cb-mark-boardwrap{position:absolute;left:50.2716%;top:10%;width:11.3368%;height:80%;perspective:120px}
 .cb-mark-boardwrap>*{position:absolute;inset:0;width:100%;height:100%}
 .cb-mark-b3{transform-style:preserve-3d}
 .cb-mark-b3>svg{inset:0;width:100%;height:100%}
 .cb-mark-word :is(.cb-mark-wa,.cb-mark-la,.cb-mark-l),.cb-mark-board :is(.cb-mark-ba,.cb-mark-body,.cb-mark-bara,.cb-mark-bar){transform-box:fill-box}
 .cb-mark-stage .cb-mark-wa{transform-origin:50% 50%}
 .cb-mark-stage :is(.cb-mark-la,.cb-mark-l,.cb-mark-ba,.cb-mark-body){transform-origin:50% 100%}
 .cb-mark-stage :is(.cb-mark-bara,.cb-mark-bar){transform-origin:0 100%}
 .cb-mark-stage :is(.cb-mark-lit,.cb-mark-glint){fill:var(--cb-mark-lamp);opacity:0}
 .cb-mark-cap{position:relative;height:20px;margin-top:4px;font-size:14px;line-height:20px;letter-spacing:.12em;color:var(--cb-mark-sub);white-space:nowrap}
 .cb-mark-line{position:absolute;top:0;left:0}
 .cb-mark-line>*{display:inline-block;vertical-align:top}
 .cb-mark-line>.cb-mark-off{visibility:hidden}
 .cb-mark-caret{position:absolute;left:0;top:3px;width:1.5px;height:14px;border-radius:1px;background:var(--cb-mark-ink);opacity:0}
`)
