    // ------------------------------------------------------------------ the mark's acts
    // The acts of the little stage in 05-mark.js, as signed off (dev/mock/mark/show.js; values are the mock's). An act
    // makes its layers once in setup(st), inside the mark, and returns paused animations from build(st, L).

    // ---------------------------------------------- act 1 · the lamp
    // The director's lamp comes on at the head of the line (with a filament's stutter); then a warm light sweeps the
    // name from C to D: a soft slanted band, brightest at its core, with a faint pool in the air around it. It slows a
    // little over the board. Each letter it crosses turns gold and lifts a hair as the core passes; the stick is lit and
    // keeps the glow a beat after the light has moved on, then cools.
    // Where the light is: ease in from the left, slow over the board, ease out past D. F is the share of the way covered.
    const MARK_SWEEP=(()=>{
      const S={t0:780,len:1750,x0:-1500,x1:10000,F:[0]}
      for(let k=1;k<=48;k++){
        const u=(k-.5)/48
        S.F.push(S.F[k-1]+Math.sin(Math.PI*u)**2*(1-.62*Math.exp(-(((u-.53)/.1)**2))))
      }
      S.F=S.F.map(v=>v/S.F[48])
      return S
    })()
    function markSweepTime(x){
      const {t0,len,x0,x1,F}=MARK_SWEEP,v=(x-x0)/(x1-x0)
      let k=0
      while(k<47&&F[k+1]<v)k++
      return t0+len*(k+(v-F[k])/(F[k+1]-F[k]))/48
    }
    MARK_ACTS[1]={text:'有个好点子捂不住了？',lead:640,hold:2300,
      // The product's bulb (00-head.js), in the line's own grey until it lights.
      glyph(){
        const s=document.createElement('span'),halo=document.createElement('i')
        s.className='cb-mark-bulb';halo.className='cb-mark-halo'
        s.append(halo,markEl('svg',{viewBox:'-4 -4 32 32',width:18,height:18,fill:'none',stroke:'currentColor','stroke-width':1.8,
          'stroke-linecap':'round','stroke-linejoin':'round'},markEl('path',{class:'cb-mark-rays',d:bulb.rays}),markEl('path',{d:bulb.glass}),
        markEl('path',{d:bulb.base}),markEl('g',{class:'cb-mark-on'},markEl('path',{d:bulb.glass}),markEl('path',{d:bulb.shine}))))
        return s
      },
      // What lights the letters (the beam mask) has a long trailing side, so a letter keeps a little glow after the
      // core has passed; what you see in the air (the pool) is symmetric: a hot core, soft wide edges, leaning 18
      // degrees, a little wider than a letter, faint beyond the letters but one continuous shaft.
      setup(st){
        const stopAt=([o,a])=>markEl('stop',{offset:o,style:`stop-color:#fff;stop-opacity:${a}`})
        st.beamRect=markEl('rect',{class:'cb-mark-beamrect',x:-1500,y:-900,width:2000,height:3000,fill:`url(#${st.id('beamFall')})`})
        st.pool=markEl('ellipse',{class:'cb-mark-pool',cx:0,cy:600,rx:760,ry:1500,fill:`url(#${st.id('poolFall')})`})
        const pool=[[0,1],[.2,.75],[.45,.32],[.75,.08],[1,0]].map(([o,a])=>Object.assign(markEl('stop',{offset:o}),{a}))
        // The band is a touch stronger on a dark ground; re-read when the host's theme changes.
        const tint=()=>{for(const s of pool)s.setAttribute('style',`stop-color:var(--cb-mark-lamp);stop-opacity:${(s.a*(st.dark?.36:.3)).toFixed(3)}`)}
        tint();st.theme.push(tint)
        st.word.prepend(markEl('defs',{},
          markEl('linearGradient',{id:st.id('beamFall')},...[[0,0],[.3,.1],[.55,.32],[.7,.78],[.76,1],[.83,.7],[.92,.15],[1,0]].map(stopAt)),
          markEl('radialGradient',{id:st.id('poolFall')},...pool),
          markEl('mask',{id:st.id('beam'),maskUnits:'userSpaceOnUse',x:-3000,y:-1500,width:15000,height:4200},st.beamRect)),st.pool)
        // The same band over the board, in the board's own units (40 word units to one), so the body is swept too.
        st.beamRectB=markEl('rect',{class:'cb-mark-beamrect',x:-37.5,y:-30,width:50,height:84,fill:`url(#${st.id('beamFall')})`})
        st.board.prepend(markEl('defs',{},markEl('mask',{id:st.id('beamB'),maskUnits:'userSpaceOnUse',x:-60,y:-40,width:144,height:104},st.beamRectB)))
        st.bodyLit.setAttribute('mask',`url(#${st.id('beamB')})`)
      },
      build(st,L){
        const {play,letters}=st,lamp=L.items[0],$l=s=>lamp.querySelector(s),off=L.out-40,made=[]
        made.push(play($l('svg'),[{opacity:0,transform:'scale(.4)'},{opacity:1,transform:'none'}],{duration:260,easing:MARK_SPRING}))
        made.push(play($l('.cb-mark-on'),[{opacity:0},{opacity:.85,offset:.2},{opacity:.15,offset:.36},{opacity:1,offset:.6},
          {opacity:.6,offset:.78},{opacity:1}],{delay:240,duration:360}))
        made.push(play($l('.cb-mark-rays'),[{opacity:0,transform:'scale(.55)'},{opacity:1,transform:'none'}],{delay:500,duration:320,easing:MARK_SPRING}))
        made.push(play($l('.cb-mark-halo'),[{opacity:0},{opacity:1,offset:.45},{opacity:.75}],{delay:460,duration:800}))
        for(const s of ['.cb-mark-on','.cb-mark-rays','.cb-mark-halo'])made.push(play($l(s),[{},{opacity:0}],{delay:off,duration:180,fill:'forwards'}))
        const {t0,len,x0,x1,F}=MARK_SWEEP
        const xs=F.map(v=>x0+(x1-x0)*v),ramp=(a,b,x)=>Math.max(0,Math.min(1,(x-a)/(b-a)))
        made.push(play(st.beamRect,xs.map(x=>({transform:`translateX(${x}px) skewX(-18deg)`})),{delay:t0,duration:len}))
        made.push(play(st.beamRectB,xs.map(x=>({transform:`translateX(${(x-4257)/40}px) skewX(-18deg)`})),{delay:t0,duration:len}))
        // The pool of light in the air only shows over the name, never as a smudge beside it.
        made.push(play(st.pool,xs.map(x=>({transform:`translateX(${x}px) skewX(-18deg)`,opacity:ramp(-1000,300,x)*(1-ramp(8100,9400,x))})),{delay:t0,duration:len}))
        for(const l of letters){
          if(!l.w){const b=l.hand.getBBox();l.x=b.x;l.w=b.width}
          made.push(play(l.glint,[{opacity:1},{opacity:1}],{duration:L.dur}))
          made.push(play(l.act,[{transform:'none',easing:MARK_OUT},{transform:'translateY(-42px)',offset:.3,easing:'cubic-bezier(.45,0,.3,1)'},
            {transform:'none'}],{delay:markSweepTime(l.x+l.w/2)-120,duration:480}))
        }
        const tb=markSweepTime(4737)
        made.push(play(st.bodyLit,[{opacity:1},{opacity:1}],{duration:L.dur}))
        made.push(play(st.barLit,[{opacity:0},{opacity:1,offset:.12},{opacity:1,offset:.38},{opacity:0}],{delay:tb-200,duration:1700}))
        return made
      }}
    STYLES.push(`
 .cb-mark-stage :is(.cb-mark-beamrect,.cb-mark-pool){transform-box:fill-box;transform-origin:50% 50%}
 .cb-mark-pool{opacity:0}
 .cb-mark-bulb{position:relative;width:17px;height:20px;margin-right:4px;color:var(--cb-mark-sub)}
 .cb-mark-bulb svg{position:absolute;left:-1px;top:1px;overflow:visible}
 .cb-mark-halo{position:absolute;left:-11px;top:-11px;width:38px;height:38px;border-radius:50%;opacity:0;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--cb-mark-lamp) 42%,transparent),color-mix(in srgb,var(--cb-mark-lamp) 12%,transparent) 55%,transparent)}
 .cb-mark-bulb :is(.cb-mark-on,.cb-mark-rays){stroke:var(--cb-mark-lamp);opacity:0}
 .cb-mark-on path:first-child{fill:var(--cb-mark-lamp);fill-opacity:.25}
 .cb-mark-rays{transform-origin:12px 9px}
`)

    // ---------------------------------------------- act 2 · the red circle
    // A red marker rings the word BOARD the way a hand does: one flat loop, not quite round, counter-clockwise from the
    // top right, wobbling, spiralling out a little so it overshoots its start, and lifting off with a small flick; the
    // nib leads the line. It stays a moment and fades as the line is deleted. Its own layer is measured in pixels of
    // the mark at full size (271 x 38.4); the loop clears the board on the left and the line below.
    const MARK_RING=(()=>{
      const pts=[],cx=222.2,cy=19.4,rx=54.9,ry=18.4,tilt=-.04,a0=-1.2,turn=Math.PI*2+.55
      for(let k=0;k<=96;k++){
        const u=k/96,a=a0-turn*u
        const wob=1+.035*Math.sin(3*a+1.3)+.02*Math.sin(5*a-.4)+.05*u*u
        const x=rx*wob*Math.cos(a),y=ry*wob*Math.sin(a)
        pts.push([cx+x*Math.cos(tilt)-y*Math.sin(tilt),cy+x*Math.sin(tilt)+y*Math.cos(tilt)])
      }
      const [px,py]=pts[95],[qx,qy]=pts[96]
      pts.push([qx+(qx-px)*1.6+.8,qy+(qy-py)*1.6-1.3],[qx+(qx-px)*2.6+2,qy+(qy-py)*2.6-2.2])
      const len=[0]
      for(let k=1;k<pts.length;k++)len.push(len[k-1]+Math.hypot(pts[k][0]-pts[k-1][0],pts[k][1]-pts[k-1][1]))
      return {pts,at:len.map(v=>v/len.at(-1)),d:'M'+pts.map(p=>p.map(v=>v.toFixed(2)).join(' ')).join('L')}
    })()
    MARK_ACTS[2]={text:'你想改哪里？',lead:220,hold:2300,
      setup(st){
        st.ring=markEl('path',{class:'cb-mark-ring',d:MARK_RING.d,pathLength:1,'stroke-dasharray':'1 1'})
        st.nib=markEl('circle',{class:'cb-mark-nib',r:1.5})
        st.art.append(markEl('svg',{class:'cb-mark-inkpad',viewBox:'0 0 271 38.4','aria-hidden':'true'},st.ring,st.nib))
      },
      build(st,L){
        const {play}=st,t0=L.typed-60,draw=860,pen='cubic-bezier(.42,.05,.38,1)',fade={delay:L.out-20,duration:L.gone-L.out+260,fill:'forwards'}
        return [
          play(st.ring,[{opacity:1},{opacity:1}],{duration:1}),
          play(st.ring,[{strokeDashoffset:'1px'},{strokeDashoffset:'0px'}],{delay:t0,duration:draw,easing:pen}),
          play(st.nib,MARK_RING.pts.map((p,k)=>({transform:`translate(${p[0]}px,${p[1]}px)`,offset:MARK_RING.at[k]})),{delay:t0,duration:draw,easing:pen}),
          play(st.nib,[{opacity:0},{opacity:1,offset:.04},{opacity:1,offset:.9},{opacity:0}],{delay:t0,duration:draw+60}),
          play(st.ring,[{opacity:1},{opacity:0}],fade),
        ]
      }}

    // ---------------------------------------------- act 3 · the white model (signed off as perfect: leave it be)
    // The whole name becomes a row of white models: the mark drawn again as 12 stacked layers, each a step further back
    // (an extrusion): the front layer in the model's face colour with every edge in ink, the layers behind in a wall
    // grey that darkens with depth, the last one edged again. The camera swings round the row in real perspective,
    // overshoots, holds long enough to see the depth, and swings back; 角度 in the line leans with it. The layers are
    // only shown during this act (data-act on the stage).
    MARK_ACTS[3]={text:'这个镜头换个角度？',lead:200,hold:2500,
      setup(st){
        const slab=cls=>markEl('svg',{class:cls,viewBox:'0 0 8468 1200','aria-hidden':'true'},
          ...[...MARK_LEFT,...MARK_RIGHT].map(d=>markEl('path',{d})),
          markEl('g',{transform:MARK_PLACE},markEl('path',{d:MARK_BODY,'fill-rule':'evenodd'}),markEl('g',{transform:'rotate(-13 1.5 10)'},markEl('path',{d:MARK_BAR}))))
        const DEPTH=12
        st.rig=markDiv('cb-mark-rig');st.cam=markDiv('cb-mark-cam',st.rig)
        for(let k=DEPTH-1;k>=0;k--){
          const layer=slab('cb-mark-slab'+(k===0?' cb-mark-face':k===DEPTH-1?' cb-mark-rear':''))
          layer.style.transform=`translateZ(${(-k*.95).toFixed(2)}px)`
          layer.style.setProperty('--k',(k/(DEPTH-1)*100).toFixed(1)+'%')
          st.rig.append(layer)
        }
        st.art.append(st.cam)
      },
      build(st,L){
        const {play}=st,t0=L.typed-160,turn=t0+300,home=L.out-700,span=L.out+40-t0
        const swap=[{opacity:0,easing:'ease-out'},{opacity:1,offset:260/span},{opacity:1,offset:(home+560-t0)/span},{opacity:0}]
        const made=[play(st.cam,swap,{delay:t0,duration:span})]
        for(const n of [st.word,st.wrap])made.push(play(n,swap.map(f=>({...f,opacity:1-f.opacity})),{delay:t0,duration:span}))
        made.push(play(st.rig,[
          {transform:'rotateY(0deg) rotateX(0deg)',easing:'cubic-bezier(.5,0,.2,1)'},
          {transform:'rotateY(-36deg) rotateX(-20deg)',offset:.3,easing:'cubic-bezier(.4,0,.4,1)'},
          {transform:'rotateY(-29deg) rotateX(-16deg)',offset:.42},
          {transform:'rotateY(-29deg) rotateX(-16deg)',offset:.72,easing:'cubic-bezier(.6,0,.3,1)'},
          {transform:'rotateY(0deg) rotateX(0deg)'}],{delay:turn,duration:home+540-turn}))
        // The word that leans is 角度 in whatever language the line is in.
        const said=L.items.map(s=>s.textContent).join(''),lean=t('角度'),at=said.indexOf(lean)
        for(const s of at<0?[]:L.items.slice(at,at+[...lean].length)){
          made.push(play(s,[{transform:'none',easing:MARK_SPRING},{transform:'skewX(-15deg) rotate(-5deg) translateY(-1px)',offset:.12},
            {transform:'skewX(-15deg) rotate(-5deg) translateY(-1px)',offset:.8,easing:MARK_OUT},{transform:'none'}],{delay:turn+60,duration:home+380-turn}))
        }
        return made
      }}
    STYLES.push(`
 .cb-mark-art svg.cb-mark-inkpad{inset:0;width:100%;height:100%;pointer-events:none}
 .cb-mark-ring{stroke:var(--cb-mark-pen);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;fill:none;opacity:0;stroke-dashoffset:1px}
 .cb-mark-nib{fill:var(--cb-mark-pen);opacity:0}
 .cb-mark-stage{--cb-mark-front:light-dark(#FBFBFC,#A3A3A9);--cb-mark-top:light-dark(#DADADF,#6C6C73);--cb-mark-side:light-dark(#A9A9B1,#3C3C41)}
 .cb-mark-cam{position:absolute;inset:0;perspective:560px;opacity:0;pointer-events:none}
 .cb-mark-stage:not([data-act="3"]) .cb-mark-cam{display:none}
 .cb-mark-rig{position:absolute;inset:0;transform-style:preserve-3d}
 .cb-mark-art .cb-mark-rig svg{inset:0;width:100%;height:100%}
 .cb-mark-slab path{--wall:color-mix(in oklab,var(--cb-mark-side) var(--k),var(--cb-mark-top));fill:var(--wall);stroke:var(--wall);
  stroke-width:1px;vector-effect:non-scaling-stroke;stroke-linejoin:round}
 .cb-mark-slab.cb-mark-face path{fill:var(--cb-mark-front);stroke:var(--cb-mark-ink);stroke-width:1.15px}
 .cb-mark-slab.cb-mark-rear path{stroke:var(--cb-mark-ink);stroke-opacity:.5}
`)

    // ---------------------------------------------- act 4 · the order
    // CLAPPER and BOARD are picked up and change places round the board: one comes forward and passes over it (a touch
    // larger), the other goes back and passes under it (smaller, fainter), and both are set down with a little give; the
    // board steps aside so the name stays centred. Before the line is deleted they change back, the other one in front.
    // Lengths are word units (31.25 to a pixel); BOARD+board+CLAPPER fills the same 0..8468 as before.
    function markHop(st,node,from,to,front,delay,dur,fill){
      // Lanes far enough apart that the two words never overlap in the air: they are lifted into their lanes before
      // they start to cross (16% in, already 70% of the way up) and only come down once clear of each other.
      const mid=(from+to)/2,y=front?-780:210,s=front?1.04:.78,o=front?1:.36
      const near=k=>`translate(${from+(to-from)*k}px,${y*.7}px) scale(${1+(s-1)*.6})`
      return st.play(node,[
        {transform:`translate(${from}px,0px) scale(1)`,opacity:1,easing:'cubic-bezier(.3,0,.3,1)'},
        {transform:near(0),opacity:1+(o-1)*.6,offset:.16},
        {transform:`translate(${mid}px,${y}px) scale(${s})`,opacity:o,offset:.5},
        {transform:near(1),opacity:1+(o-1)*.6,offset:.84,easing:MARK_SPRING},
        {transform:`translate(${to}px,0px) scale(1)`,opacity:1}],{delay,duration:dur,fill})
    }
    MARK_ACTS[4]={text:'这两镜换个顺序？',lead:200,hold:2300,
      build(st,L){
        // The board steps back (smaller) while the words are in the air but stays solid: the word in the near lane
        // passes over it, the faded one in the far lane passes behind it, so the crossing reads as depth.
        const {play,sides,wrap}=st,go=L.typed+80,back=L.out-420,dur=820,slide={duration:dur,easing:'cubic-bezier(.45,0,.2,1)'}
        const away=(a,b)=>[{transform:`translateX(${a}%) scale(1)`,opacity:1},{transform:`translateX(${(a+b)/2}%) scale(.58)`,opacity:1,offset:.5},
          {transform:`translateX(${b}%) scale(1)`,opacity:1}]
        return [
          markHop(st,sides[-1],0,4331,true,go,dur,'both'),markHop(st,sides[1],0,-5337,false,go,dur,'both'),
          markHop(st,sides[-1],4331,0,false,back,dur,'forwards'),markHop(st,sides[1],-5337,0,true,back,dur,'forwards'),
          play(wrap,away(0,-104.8),{...slide,delay:go,fill:'both'}),
          play(wrap,away(-104.8,0),{...slide,delay:back,fill:'forwards'}),
        ]
      }}

    // ---------------------------------------------- act 7 · from pixels, and the clap
    // The whole mark breaks into pixels: sampled once into some 700 squares of unequal size, drawn on a canvas over the
    // mark. They come loose from the board outward, C and D last; most only shake loose and hang near home, some fly
    // far, a breeze carries the cloud a little right and up. While the line waits after 说一句， they drift; as 就开拍 is
    // typed they rush home, the last one in just as 拍 lands, the mark is solid again, the stick slams shut and the
    // clap's sound runs out through the word. Positions are a pure function of the act's time.
    const MARK_DX=40,MARK_DT=24,MARK_DB=6
    const markEaseOut=u=>1-(1-u)**3,markEaseInOut=u=>u<.5?4*u**3:1-(2-2*u)**3/2
    const markT7=L=>({t0:160,join:L.typed+50-85,clap:L.typed+50})
    function markDust(st){
      const {art,dust}=st,w=art.clientWidth,h=art.clientHeight,dpr=devicePixelRatio||1
      dust.width=Math.round((w+2*MARK_DX)*dpr);dust.height=Math.round((h+MARK_DT+MARK_DB)*dpr)
      Object.assign(dust.style,{left:-MARK_DX+'px',top:-MARK_DT+'px',width:w+2*MARK_DX+'px',height:h+MARK_DT+MARK_DB+'px'})
      const k=4,c=Object.assign(document.createElement('canvas'),{width:Math.ceil(w*k),height:Math.ceil(h*k)}),g=c.getContext('2d')
      g.scale(w/8468*k,w/8468*k)
      for(const d of [...MARK_LEFT,...MARK_RIGHT])g.fill(new Path2D(d))
      g.translate(4257,120);g.scale(40,40);g.fill(new Path2D(MARK_BODY),'evenodd')
      g.translate(1.5,10);g.rotate(-13*Math.PI/180);g.translate(-1.5,-10);g.fill(new Path2D(MARK_BAR))
      const data=g.getImageData(0,0,c.width,c.height).data,r=markRng(11),out=[],step=2.1,bx=4737/8468*w
      for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){
        const px=x+(r()-.5)*.9,py=y+(r()-.5)*.9,ix=Math.round(px*k),iy=Math.round(py*k)
        if(ix<0||iy<0||ix>=c.width||iy>=c.height||data[(iy*c.width+ix)*4+3]<128)continue
        const ang=r()<.5?r()*Math.PI*2:Math.atan2(py-h*.6,px-bx)+(r()-.5)*1.6,dist=.8+26*r()**1.8
        out.push({x:px,y:py,z:1.2+r()*r()*2,dx:Math.cos(ang)*dist*1.3+3*r(),
          dy:Math.max(4-MARK_DT-py,Math.min(h+MARK_DB-3-py,Math.sin(ang)*dist*.55-3*r())),
          ex:.5+r()*2,ey:-r()*1.6,lag:Math.abs(px-bx)*2.1+r()*90,ret:380+r()*160,early:r()**1.4*200,a:.4+r()*.6})
      }
      st.dusted={dpr,out,ink:getComputedStyle(st.root).color}
    }
    MARK_ACTS[7]={text:'说一句，就开拍',lead:300,hold:2000,
      // The line stops after the comma (说一句，) for 1100ms; 就开拍 is typed as the pixels come home.
      pause:s=>({[s.search(/[，,]/)+1]:1100}),
      setup(st){
        st.dust=Object.assign(document.createElement('canvas'),{className:'cb-mark-dust'})
        st.art.append(st.dust)
        // A new width or a new theme samples again (the squares are in the mark's colour).
        const forget=()=>{st.dusted=null}
        st.resize.push(forget);st.theme.push(forget)
      },
      paint(st,t,L){
        // A hidden column (the narrow board's 板子 tab) has no width to sample; the resize that shows it samples again.
        if(!st.art.clientWidth||!st.art.clientHeight)return
        if(!st.dusted)markDust(st)
        const {out,dpr,ink}=st.dusted,dust=st.dust,g=dust.getContext('2d'),{t0,join}=markT7(L)
        g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,dust.width,dust.height)
        dust.style.opacity=t>=t0&&t<join?Math.min(1,(t-t0)/120):0
        if(t<t0||t>=join)return
        g.setTransform(dpr,0,0,dpr,MARK_DX*dpr,MARK_DT*dpr);g.fillStyle=ink
        for(const p of out){
          const go=t0+60+p.lag,far=go+560,home=join-p.early,leave=Math.max(far+60,home-p.ret)
          let x=0,y=0,a=1
          if(t>go&&t<home){
            if(t<far){const u=markEaseOut((t-go)/560);x=p.dx*u;y=p.dy*u;a=1+(p.a-1)*u}
            else if(t<leave){const u=(t-far)/Math.max(1,leave-far);x=p.dx+p.ex*u;y=p.dy+p.ey*u;a=p.a}
            else{const u=markEaseInOut((t-leave)/(home-leave));x=(p.dx+p.ex)*(1-u);y=(p.dy+p.ey)*(1-u);a=p.a+(1-p.a)*u}
          }
          g.globalAlpha=a
          g.fillRect(p.x+x-p.z/2,p.y+y-p.z/2,p.z,p.z)
        }
        g.globalAlpha=1
      },
      build(st,L){
        const {play,letters}=st,{t0,join,clap}=markT7(L),made=[]
        const vanish=[{opacity:1},{opacity:0,offset:120/(join-t0)},{opacity:0,offset:.999},{opacity:1}]
        made.push(play(st.word,vanish,{delay:t0,duration:join-t0}),play(st.wrap,vanish,{delay:t0,duration:join-t0}))
        // The slam: the stick shuts in 85ms, the board squashes at the hit, both spring back; then the sound reaches the letters.
        made.push(play(st.barAct,[{transform:'rotate(0deg)',easing:'cubic-bezier(.5,0,1,1)'},{transform:'rotate(13deg)',offset:85/405,easing:MARK_SPRING},
          {transform:'rotate(0deg)'}],{delay:join,duration:405}))
        made.push(play(st.bodyAct,[{transform:'scale(1.04,.9)',easing:MARK_SPRING},{transform:'scale(1,1)'}],{delay:clap,duration:300,fill:'forwards'}))
        for(const l of letters){
          const a=Math.max(.4,1-.09*(l.i-1)),w=40+(l.i-1)*26,dur=85+w+330,at=ms=>ms/dur
          made.push(play(l.act,[{transform:'none',easing:'cubic-bezier(.5,0,1,1)'},{transform:`translateX(${-l.s*(8+3*l.i)}px)`,offset:at(85)},
            {transform:`translateX(${-l.s*(8+3*l.i)}px)`,offset:at(85+w),easing:'cubic-bezier(.2,.9,.3,1)'},
            {transform:`translate(0px,${-120*a}px)`,offset:at(85+w+120),easing:MARK_SPRING},{transform:'none'}],{delay:join,duration:dur}))
        }
        return made
      }}
    STYLES.push(`
 .cb-mark-dust{position:absolute;pointer-events:none;opacity:0}
`)
