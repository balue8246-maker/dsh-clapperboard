    const CSS=`
@keyframes cb-arrive{from{opacity:0;transform:translateY(5px) scale(.98)}to{opacity:1;transform:none}}
@keyframes cb-toast-nudge{0%,100%{transform:none}18%{transform:translateX(-4px)}36%{transform:translateX(4px)}54%{transform:translateX(-3px)}72%{transform:translateX(2px)}}
@keyframes cb-breathe{50%{opacity:.5;transform:scale(.75)}}
@keyframes cb-ping{from{opacity:.5;transform:scale(1)}to{opacity:0;transform:scale(2.75)}}
@keyframes cb-pass{from{opacity:0}15%{opacity:1}75%{opacity:1}to{opacity:0}}
@keyframes cb-life{to{transform:scaleX(0)}}
/* lamp */
@keyframes cb-lit{from{transform:scale(.9)}}
@keyframes cb-rays{from{opacity:0;transform:scale(.55)}}
@keyframes cb-shine{from{opacity:0}}
@keyframes cb-grow{from{opacity:0;transform:scale(.2)}}
@keyframes cb-shrink{to{opacity:0;transform:scale(.2)}}
@keyframes cb-pop{from{opacity:0;transform:scale(.92)}}
@keyframes cb-land{from{transform:scale(1.06)}}
@keyframes cb-spark{from{opacity:0;transform:translate(calc(var(--dx) * -.5),calc(var(--dy) * -.5))}18%,55%{opacity:1}to{opacity:0;transform:translate(var(--dx),var(--dy))}}
@scope (.cb-page) to (.cb-chat:not(.cb-unbound) > *){
 :scope{
  --paper:var(--dsw-alias-bg-base);--ink:var(--dsw-alias-label-primary);--edge:var(--dsw-alias-border-l1);
  --panel:var(--dsw-alias-bg-layer-1);--black:var(--dsw-alias-bg-presentation-stage);--white:var(--dsw-alias-label-on-color);
  --sub:color-mix(in oklab,var(--ink) 76%,var(--paper));--tray:color-mix(in oklab,var(--ink) 5%,var(--paper));
  --chip:color-mix(in oklab,var(--ink) 10%,var(--paper));--accent:var(--dsw-alias-state-business-primary);
  --blue:color-mix(in oklch,var(--accent) 62%,var(--white));--focus:color-mix(in oklab,var(--accent) 72%,var(--ink));
  --pink:color-mix(in oklch,color-mix(in oklch,var(--dsw-alias-state-error-secondary) 60%,var(--accent)) 76%,var(--white));
  --shadow:0 8px 30px color-mix(in oklab,var(--black) 17%,transparent),0 0 0 1px var(--edge);
  --curve:cubic-bezier(.2,1.1,.4,1);
  height:100%;min-height:0;min-width:0;position:relative;isolation:isolate;container:cb-shell / inline-size;
  color:var(--ink);background:var(--paper);font:400 15px/1.45 -apple-system,system-ui,sans-serif;
  user-select:none;-webkit-tap-highlight-color:transparent;overflow:hidden
 }
 *{box-sizing:border-box;min-width:0;scrollbar-width:thin;scrollbar-color:var(--edge) transparent}
 button,input,a{font:inherit;color:inherit;border:0;background:none;margin:0;outline:none;accent-color:var(--focus);caret-color:var(--focus)}
 input{min-height:44px;user-select:text}
 textarea{font:inherit;color:inherit;border:0;background:none;margin:0;outline:none;resize:none;user-select:text;caret-color:var(--focus)}
 input::selection{background:var(--blue);color:var(--black)}
 button,a{min-width:44px;min-height:44px;padding:0 12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  gap:6px;font-weight:500;border-radius:12px;text-decoration:none;transition:transform 140ms var(--curve),opacity 140ms var(--curve)}
 button:disabled{opacity:.5;cursor:default}
 button:not(:disabled):hover,a:hover,.cb-on{background-color:var(--chip)}
 button:active:not(:disabled),a:active{transform:scale(.95);opacity:.85;transition-duration:90ms}
 :is(button,input,a):focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
 .cb-grow{flex:1}
 svg,.cb-tool,.cb-play{flex:none}
 .cb-tool,.cb-play{padding:0;width:44px}
 .cut{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
 .cb-line,.cb-head,.cb-tools,.cb-transport,.cb-strip,.cb-tabs{display:flex;align-items:center;flex:none}
 .cb-wall{height:100%;overflow:auto;padding:clamp(16px,4cqw,64px)}
 .cb-wallhead{height:52px;gap:8px;margin-bottom:24px}
 h2,h3{margin:0;font-size:22px;font-weight:600;letter-spacing:-.02em}
 .cb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:28px 20px;align-items:start}
 .cb-tile{position:relative}
 .cb-entry{display:block;text-align:left;padding:0;width:100%;font-weight:600}
 .cb-entry:hover{background-color:transparent!important}
 .cb-name{display:flex;align-items:center;gap:8px;margin:10px 4px 0}
 .cb-live{flex:none;position:relative;width:8px;height:8px;border-radius:50%;background:var(--focus)}
 .cb-live::after{content:'';position:absolute;inset:0;border-radius:50%;background:inherit;animation:cb-ping 2s var(--curve) infinite}
 .cb-add,.cb-print,.cb-title{width:100%;aspect-ratio:16/9;border-radius:16px;display:grid;place-items:center;overflow:hidden}
 .cb-add,.cb-title{background:var(--tray);color:var(--focus)}
 .cb-add svg{width:40px;height:40px;stroke-width:1.4}
 .cb-title{position:relative;background:var(--chip);padding:12px}
 .cb-title .cb-line{position:absolute;right:4px;bottom:4px}
 .cb-title input{width:92%;text-align:center;border-bottom:2px solid var(--focus);font-size:22px;font-weight:600;color:var(--ink)}
 .cb-print{position:relative;background:var(--tray);color:var(--sub);container-type:inline-size}
 .cb-print strong,.cb-blank strong{letter-spacing:-.04em;font-weight:700;font-size:clamp(22px,10cqw,72px);line-height:1.1;
  text-align:center;overflow-wrap:anywhere;max-width:86%;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
 .cb-print img,.cb-cell img,.cb-frame video,.cb-ink,.cb-stop,.cb-split{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .cb-count,.cb-dot{border-radius:50%;background:var(--pink);color:var(--black);font:700 15px/1 system-ui;min-width:28px;height:28px;
  display:inline-grid;place-items:center;animation:cb-arrive 200ms var(--curve);font-variant-numeric:tabular-nums}
 .cb-entry :is(.cb-count,.cb-dot){position:absolute;top:12px;right:12px}
 .cb-dot{animation:cb-breathe 1.5s var(--curve) infinite;background:var(--blue);min-width:14px;height:14px;box-shadow:0 0 0 3px var(--black)}
 .cb-more{position:absolute;left:6px;top:6px;opacity:0;padding:0;background:var(--panel);border-radius:50%}
 .cb-tile:hover .cb-more,.cb-tile:focus-within .cb-more{opacity:1}
 @media(hover:none){.cb-more{opacity:1}}
 .cb-pop,.cb-bind,.cb-error{position:absolute;z-index:5;background:var(--panel);color:var(--ink);padding:6px;border-radius:16px;
  box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve)}
 .cb-actions{left:6px;top:52px;width:144px}
 .cb-actions button,.cb-bind>button{width:100%;justify-content:flex-start}
 .cb-error{top:12px;left:12px;display:flex;align-items:center;gap:8px;color:var(--dsw-alias-state-error-secondary)}
 .cb-room{display:flex;width:100%;height:100%;min-height:0}
 .cb-board,.cb-chat,.cb-view{display:flex;flex-direction:column;min-height:0;height:100%;position:relative}
 .cb-board{flex:1;container-type:inline-size;padding:12px}
 .cb-chat{width:clamp(320px,31%,440px);flex:none;border-left:1px solid var(--edge);overflow:hidden}
 /* The stage: one dark block whatever the host's theme. Its own steps (well, stage, raised, raised hover) and words. */
 /* The stage palette: the film, the cover wall and an empty new film all sit on the same dark stage. */
 :is(.cb-view,.cb-wall){
  --stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;
  --paper:var(--stage);--panel:var(--raise);--chip:var(--raise-2);--tray:var(--well);--edge:var(--hair);
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));--shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);
  /* The stage is dark under both host themes, so the director's yellow is one colour on it. */
  --lamp:#FFB71B;
  border-radius:16px;background:var(--stage);color:var(--ink);box-shadow:inset 0 0 0 1px light-dark(transparent,rgba(255,255,255,.07))
 }
 .cb-view{
  display:grid;grid-template-rows:64px minmax(0,1fr) auto;outline:0;overflow:hidden
 }
 /* The cover wall: two columns of big covers, the title and the day under each, the lamp and its count on the corner. */
 .cb-wall.cb-wall{height:calc(100% - 24px);margin:12px;padding:0 16px 16px;overflow:auto;scrollbar-width:none}
 .cb-wall .cb-wallhead{position:sticky;top:0;z-index:2;height:64px;margin:0 -16px 0;padding:0 10px 0 20px;background:var(--stage)}
 .cb-wall .cb-wallhead h2{margin:0;font-size:22px;line-height:28px;font-weight:600;letter-spacing:.02em}
 .cb-wall .cb-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:20px 16px}
 .cb-stranded{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:0 0 16px;padding:12px 16px;border-radius:12px;
  background:var(--raise);font-size:14px;line-height:20px;color:var(--ink)}
 .cb-strandednames{color:var(--dim);font-size:13px}
 .cb-takenrow{opacity:.45}
 .cb-takeninfo{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;text-align:left}
 .cb-taken{font-size:12px;color:var(--dim)}
 .cb-wall :is(.cb-add,.cb-print,.cb-title){border-radius:8px}
 .cb-wall .cb-print{background:var(--raise);color:var(--sub);transition:transform 140ms var(--curve)}
 .cb-wall .cb-entry:hover .cb-print{transform:translateY(-2px)}
 .cb-wall .cb-entry:active .cb-print{transform:scale(.98)}
 .cb-wall .cb-add{background:transparent;color:var(--sub);box-shadow:inset 0 0 0 1.5px var(--raise-2)}
 .cb-wall .cb-add:hover{background-color:var(--raise)}
 .cb-wall .cb-add svg{width:36px;height:36px}
 .cb-wall .cb-name{margin:10px 2px 0;font-size:17px;line-height:24px;font-weight:600;letter-spacing:.02em;color:var(--ink)}
 .cb-wall .cb-when{display:block;margin:0 2px;font-size:13px;line-height:20px;font-weight:400;color:var(--dim)}
 .cb-wall .cb-entry :is(.cb-count,.cb-dot){top:8px;right:8px}
 .cb-wall .cb-count{display:flex;align-items:center;gap:2px;min-width:0;height:40px;padding:0 8px 0 4px;border-radius:12px;
  background:rgba(10,10,12,.72);color:var(--ink);font:inherit}
 .cb-wall .cb-count .cb-bulb{width:26px;height:26px}
 .cb-wall .cb-count b{min-width:20px;height:20px;padding:0 5px;border-radius:6px;background:var(--lamp);color:var(--black);font:800 13px/20px system-ui;text-align:center}
 .cb-wall .cb-count.nod b{background:var(--pink)}
 .cb-wall .cb-more{background:rgba(10,10,12,.72);color:var(--ink)}
 /* A new film before the first cut: the same stage, empty: a frame with corner marks and a leader, an empty track, the
    controls there but dimmed and off. */
 .cb-void .cb-screen{container-type:size}
 .cb-empty{position:relative;align-self:center;width:min(100%,calc((100cqh - 54px) * 16 / 9));aspect-ratio:16/9;box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-empty svg{position:absolute;inset:0;width:100%;height:100%;color:var(--raise-2)}
 .cb-corner{position:absolute;width:24px;height:24px;border:0 solid var(--dim)}
 .cb-corner:nth-child(1){left:12px;top:12px;border-width:2px 0 0 2px}
 .cb-corner:nth-child(2){right:12px;top:12px;border-width:2px 2px 0 0}
 .cb-corner:nth-child(3){left:12px;bottom:12px;border-width:0 0 2px 2px}
 .cb-corner:nth-child(4){right:12px;bottom:12px;border-width:0 2px 2px 0}
 .cb-void :is(.cb-tools .cb-group,.cb-deck,.cb-util){opacity:.4}
 .cb-void .cb-clock,.cb-void .cb-total{color:var(--dim)}
 .cb-void .cb-reel{position:relative;width:100%;border-radius:4px;box-shadow:inset 0 0 0 1px var(--raise-2)}
 .cb-void .cb-head .cb-lamp{display:grid;place-items:center;color:var(--sub)}
 .cb-void .cb-start,.cb-void .cb-start:hover{position:absolute;left:50%;top:50%;translate:-50% -50%;height:48px;padding:0 24px;border-radius:999px;
  background:var(--ink);color:var(--stage);font-size:15px;font-weight:600;white-space:nowrap;transition:transform .14s ease-out}
 .cb-void .cb-start:hover{transform:scale(1.04)}
 .cb-void .cb-start:active{transform:scale(.96);transition-duration:.09s}
 .cb-view .cb-on{background-color:var(--tint);color:var(--blue)}
 .cb-view .cb-on svg{color:var(--blue)}
 /* The host draws corners as squircles; rings, dots and round buttons stay circles. */
 .cb-view :is(.cb-tick i,.cb-idea,.cb-oring,.cb-odot,.cb-play,.cb-deck .cb-tool,.cb-util .cb-tool,.cb-head>.cb-tool:first-child){corner-shape:round}
 .cb-screen{display:flex;flex-direction:column;justify-content:center;min-height:0}
 .cb-desk{display:flex;flex-direction:column;padding:0 16px 12px}
 .cb-group{display:flex;align-items:center;flex:none;padding:0 3px;border-radius:999px;background:var(--raise)}
 .cb-group:empty{display:none}
 .cb-group button{border-radius:999px;padding:0 15px 0 11px;gap:7px;font-size:14px;color:var(--ink)}
 .cb-group svg{color:var(--sub)}
 .cb-tabs,.wide .cb-chat{display:none}
 .cb-bind-btn{position:absolute;right:12px;bottom:12px;background:var(--panel)}
 /* Up in the head of the stage, left of the lamp: never over the transport. */
 .cb-board>.cb-bind-btn{z-index:3;top:22px;right:84px;bottom:auto;height:44px;padding:0 14px;border:4px solid transparent;border-radius:999px;
  background:color-mix(in srgb,var(--accent) 28%,transparent) padding-box;color:color-mix(in oklab,var(--accent) 38%,var(--white));font-weight:600}
 .cb-bind{inset:10%;overflow:auto}
 .cb-unbound{position:relative;justify-content:center}
 .cb-unbound .cb-bind{inset:12px;box-shadow:none}
 .cb-no-director{display:flex;flex-direction:column;align-items:center;gap:8px;overflow:auto;padding:16px}
 .cb-no-director>strong{font-size:16px;margin-bottom:8px}
 .cb-no-director .cb-ref-action{color:var(--sub);text-decoration:underline;text-underline-offset:4px}
 .cb-bind-empty{color:var(--sub);padding:12px}
 .cb-no-director>svg{color:var(--sub);width:32px;height:32px}
 .cb-blank{flex:1;display:grid;place-items:center;background:var(--tray);border-radius:16px;container-type:inline-size}
 .cb-blank strong{font-size:clamp(22px,7cqw,60px)}
 .cb-head{height:64px;gap:12px;padding:0 10px 0 20px;font-size:15px}
 .cb-head>.cb-tool:first-child{margin-left:-12px;border-radius:50%}
 .cb-head>.cut{flex:0 1 auto;font-size:22px;line-height:28px;font-weight:600;letter-spacing:.02em}
 /* 44 to hit, 34 to see: the transparent border is part of the button, the colour stops at it. */
 .cb-version{flex:none;gap:9px;padding:0 9px 0 5px;border:5px solid transparent;background-clip:padding-box;border-radius:15px;
  background-color:var(--raise);color:var(--sub);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-version:not(:disabled):hover,.cb-version.cb-on{background-color:var(--raise-2);color:var(--ink)}
 .cb-version .cb-print{flex:none;width:36px;height:20px;aspect-ratio:auto;border-radius:3px;background:var(--well);box-shadow:0 0 0 1px rgba(0,0,0,.5)}
 .cb-version .cb-print strong{display:none}
 .cb-version svg{width:14px;height:14px;color:var(--dim)}
 /* lamp */
 :scope{--lamp:light-dark(#FFB71B,#F6BD4C)}
 .cb-lampbox{display:contents}
 .cb-lamp{position:relative;flex:none;padding:0;width:50px;height:50px}
 .cb-view .cb-lamp.cb-on{background-color:var(--raise);color:var(--ink)}
 .cb-view .cb-lamp{color:var(--ink)}
 .cb-bulb{overflow:visible}
 .cb-view .cb-lamp .cb-bulb{width:32px;height:32px}
 .cb-bulb.lit{animation:cb-lit 180ms var(--curve)}
 .cb-bulb.lit .cb-glass{fill:var(--lamp)}
 .cb-rays{stroke:var(--lamp);transform-box:view-box;transform-origin:12px 9px;animation:cb-rays 180ms var(--curve)}
 .cb-shine{stroke:var(--white);stroke-width:1.5;animation:cb-shine 180ms var(--curve)}
 .cb-lampcount{position:absolute;left:28px;top:-1px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;
  background:var(--lamp);color:var(--black);font:700 10.5px/16px system-ui;text-align:center;font-variant-numeric:tabular-nums;
  box-shadow:0 0 0 2px var(--paper);animation:cb-arrive 200ms var(--curve)}
 .cb-view .cb-lampcount{left:30px;top:3px;min-width:20px;height:20px;padding:0 5px;border-radius:6px;font:800 13px/20px system-ui}
 .cb-lampcount.nod{background:var(--pink)}
 .cb-lamp:hover .cb-lampcount,.cb-lamp.cb-on .cb-lampcount{box-shadow:0 0 0 2px var(--chip)}
 .cb-bubble{right:0;top:62px;width:clamp(240px,calc(50cqw - 6px),320px);max-width:calc(100% - 16px);padding:8px;
  transform-origin:calc(100% - 22px) -10px;
  animation:cb-grow 200ms var(--curve)}
 .cb-bubble.out{animation:cb-shrink 160ms var(--curve) forwards;pointer-events:none}
 .cb-bubble::before{content:'';position:absolute;top:-6px;right:16px;width:12px;height:12px;rotate:45deg;background:inherit;
  border-radius:2px;box-shadow:-1px -1px 0 0 var(--edge)}
 .cb-bubble>.cb-tool{position:absolute;top:-4px;right:-4px}
 .cb-pics,.cb-picks{display:flex;gap:4px;margin-top:24px}
 .cb-picks{flex-wrap:wrap;gap:4px}
 .cb-pics figure{flex:1;margin:0}
 .cb-pics img,.cb-pick img,.cb-pics video,.cb-pick video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:8px;background:var(--black)}
 .cb-pics figcaption{margin:4px 2px 0;font-size:13.5px;line-height:1.3;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .cb-pics figure+figure figcaption{color:var(--ink);font-weight:600}
 .cb-pick{flex:1 1 40%;flex-direction:column;align-items:stretch;gap:4px;padding:3px 3px 4px}
 .cb-pick:disabled{opacity:1}
 .cb-picked{background-color:var(--chip);box-shadow:inset 0 0 0 2px var(--blue)}
 .cb-pickname{display:flex;align-items:center;gap:4px;font-size:13.5px;min-height:18px;padding:0 2px}
 .cb-star{display:flex;color:var(--lamp)}
 .cb-star svg{width:14px;height:14px;fill:currentColor}
 .cb-words{margin:6px 2px 2px;font-size:15px;line-height:1.4;text-wrap:pretty;overflow-wrap:anywhere;user-select:text}
 .cb-moves{display:flex;align-items:center;gap:4px;min-height:44px}
 .cb-moves button{flex:none}
 .cb-turn{padding:0 8px}
 .cb-dots{display:flex;align-items:center;gap:5px}
 .cb-dots i{width:6px;height:6px;border-radius:3px;background:var(--edge)}
 .cb-dots i.on{width:16px;background:var(--lamp)}
 /* On the stage the bubble is a raised layer under the lamp: the two pictures big on top, his sentence and the moves
    under them, never over the middle or the lower half of the picture. */
 .cb-view .cb-bubble{right:10px;top:58px;width:min(calc(100% - 20px),532px);max-width:none;padding:12px;border-radius:16px;
  display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;column-gap:4px;
  transform-origin:calc(100% - 25px) -6px;animation:cb-pop 240ms cubic-bezier(.34,1.56,.64,1)}
 .cb-view .cb-bubble.out{animation:cb-shrink 160ms var(--curve) forwards}
 .cb-view .cb-bubble::before{right:19px;box-shadow:-1px -1px 0 0 var(--hair)}
 .cb-bubble>:is(.cb-pics,.cb-picks){grid-column:1/-1;grid-row:1;margin:0 0 12px}
 .cb-bubble>.cb-words{grid-column:1;grid-row:2;margin:0 8px 0 4px;font-size:16px;line-height:24px;font-weight:500;word-break:keep-all;text-wrap:balance}
 .cb-bubble>.cb-moves{grid-column:2;grid-row:2}
 .cb-view .cb-bubble>.cb-tool{position:static;grid-column:3;grid-row:2;color:var(--dim);border-radius:50%;corner-shape:round}
 .cb-view .cb-pics{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
 .cb-view .cb-pics figure{position:relative}
 .cb-view .cb-pics :is(img,video){border-radius:8px;box-shadow:0 0 0 1px rgba(255,255,255,.08)}
 .cb-view [data-kind=idea] .cb-pics figure+figure :is(img,video){box-shadow:0 0 0 2px var(--lamp)}
 .cb-view .cb-pics figcaption,.cb-view .cb-pics figure+figure figcaption{position:absolute;left:8px;bottom:8px;max-width:calc(100% - 16px);margin:0;
  height:22px;padding:0 8px;border-radius:6px;background:rgba(10,10,12,.72);color:var(--ink);font-size:12px;line-height:22px;font-weight:600;letter-spacing:.06em}
 .cb-view .cb-moves{gap:4px}
 .cb-view .cb-moves button{height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 12px;
  font-size:14px;font-weight:600;color:var(--sub)}
 .cb-view .cb-moves button:not(:disabled):hover{color:var(--ink)}
 .cb-view .cb-moves .cb-primary{order:1;min-width:0;color:var(--blue)}
 .cb-view .cb-moves .cb-turn{order:-1}
 .cb-view .cb-inbox{right:10px;top:58px;width:min(calc(100% - 20px),420px);max-height:calc(100% - 70px);padding:8px;
  transform-origin:calc(100% - 25px) -6px}
 .cb-view .cb-mail{padding:2px 0}
 .cb-view .cb-mail.open{background:var(--chip);padding:4px 8px 8px}
 .cb-view .cb-mail.open .cb-pics{margin-top:4px}
 .cb-view .cb-row{gap:12px;padding:6px 8px;border-radius:12px}
 .cb-view .cb-row img{width:80px;border-radius:6px}
 .cb-view .cb-rowwords{font-size:14px;line-height:20px;font-weight:500}
 .cb-view .cb-inbox h4{margin:12px 8px 6px;font-size:13px;color:var(--dim)}
 .cb-view .cb-scroll{border-color:var(--hair)}
 /* One picture sits in the middle at the size two would have; it does not swell to the bubble's width. */
 .cb-view .cb-pics:has(>figure:only-child){grid-template-columns:minmax(0,248px);justify-content:center}
 /* From 480 to 600 wide (the board in a 1188 window) the stage keeps its whole head, and the bubble's pictures go to 200
    and stay side by side; only below 480 do the narrow rules fold them. */
 @container (480px <= width < 600px){
  .cb-view .cb-head{height:64px;gap:12px}
  .cb-view .cb-head>.cut{flex:0 1 auto;font-size:22px}
  .cb-view .cb-head .cb-version{padding:0 9px 0 5px;font-size:13px}
  .cb-view .cb-head .cb-lamp{padding:0}
  .cb-view .cb-tools .cb-group button{padding:0 15px 0 11px}
  .cb-view .cb-bubble{width:min(calc(100% - 20px),500px)}
  .cb-view .cb-pics{grid-template-columns:repeat(auto-fit,minmax(0,200px));justify-content:center}
  .cb-view .cb-pics:has(>figure:only-child){grid-template-columns:minmax(0,200px)}
 }
 @container (width < 480px){.cb-view .cb-pics{grid-template-columns:1fr}.cb-view .cb-bubble{width:min(calc(100% - 20px),300px)}}
 .cb-inbox{right:0;top:62px;width:min(calc(100% - 16px),360px);max-height:calc(100% - 76px);display:flex;flex-direction:column;
  transform-origin:calc(100% - 22px) -10px;animation:cb-grow 200ms var(--curve)}
 .cb-scroll{overflow:auto;min-height:0;padding-bottom:6px;border-bottom:1px solid var(--edge)}
 .cb-inbox h4{margin:10px 10px 4px;font-size:13.5px;font-weight:500;color:var(--sub)}
 .cb-mail.open{background:var(--tray);border-radius:12px;margin:2px 0}
 .cb-row{width:100%;justify-content:flex-start;text-align:left;gap:10px;padding:6px 10px 6px 6px;font-weight:400}
 .cb-mail.open .cb-row:hover{background-color:transparent}
 .cb-row img{flex:none;width:64px;aspect-ratio:16/9;object-fit:cover;border-radius:6px;background:var(--black)}
 .cb-rowwords{flex:1;min-width:0;font-size:14.5px;line-height:1.35;text-wrap:pretty;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 .cb-mail.open .cb-rowwords{display:block;padding-left:4px}
 .cb-mark{flex:none;display:flex;align-items:center;gap:3px;font-size:13.5px;color:var(--sub)}
 .cb-mark svg{width:14px;height:14px}
 .cb-mark.cb-mark-wait{color:var(--lamp)}
 .cb-new{flex:none;width:8px;height:8px;margin:0 4px;border-radius:50%;background:var(--lamp)}
 .cb-mail .cb-pics,.cb-mail .cb-picks{margin:0 10px}
 .cb-mail .cb-moves{padding:4px 6px 6px}
 .cb-quiet{flex:none;width:100%;justify-content:flex-start;text-align:left;font-weight:400;margin-top:6px;padding:0 10px}
 .cb-switch{flex:none;position:relative;width:38px;height:22px;border-radius:11px;background:var(--edge)}
 .cb-switch::after{content:'';position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:var(--white);
  box-shadow:0 1px 2px rgb(0 0 0/.25);transition:transform 160ms var(--curve)}
 .cb-quiet[aria-checked=true] .cb-switch{background:var(--focus)}
 .cb-quiet[aria-checked=true] .cb-switch::after{transform:translateX(16px)}
 @container (width < 600px){.cb-bubble,.cb-inbox{top:54px}}
 .cb-stack{left:12px;top:58px;max-height:calc(100% - 70px);overflow:auto;width:min(calc(100% - 24px),384px);padding:12px}
 .cb-series{position:absolute;inset:0;z-index:50;background:var(--raise);display:flex;flex-direction:column;gap:12px;padding:12px;outline:none}
 .cb-series .cb-line{flex:none;flex-wrap:wrap;gap:8px}
 .cb-series a{color:var(--ink);padding:8px;text-underline-offset:4px}
 .cb-series-image{display:block;min-height:0;object-fit:contain;flex:1;width:100%}
 .cb-view .cb-series-open,.cb-local-pick{background:var(--tint);color:var(--blue);font-weight:600;border-radius:24px;white-space:nowrap;padding:0 16px}
 .cb-view .cb-ref-open{white-space:nowrap;color:var(--blue);padding:0 12px}
 .cb-void .cb-create{position:absolute;top:50%;left:50%;translate:-50% -50%;display:flex;gap:8px}
 .cb-void .cb-create .cb-series-open{background:var(--raise);color:var(--ink)}
 .cb-void .cb-create .cb-series-open:first-child{background:var(--ink);color:var(--stage)}
 .cb-void .cb-screen>.cb-tools{justify-content:center}
 @container (width < 340px){.cb-void .cb-create .cb-series-open{padding-inline:10px;font-size:13px}}
 @container (width < 580px){
  .cb-screen>.cb-tools:has(.cb-ref-open,.cb-series-open){gap:4px;padding-inline:8px;flex-wrap:wrap}
  .cb-view .cb-screen>.cb-tools:has(.cb-ref-open,.cb-series-open) .cb-group button{padding-inline:8px;gap:4px}
  .cb-view .cb-screen>.cb-tools :is(.cb-ref-open,.cb-series-open){padding-inline:10px}
 }
 @container (width < 460px){.cb-tools:has(.cb-series-open,.cb-ref-open)>.cb-group button svg{display:none}}
 .cb-local{background:var(--stage);container:sheet / inline-size;gap:8px}
 .cb-local-scroll{overflow:auto;flex:1;min-height:0;overscroll-behavior:contain}
 .cb-local-form,.cb-local-bottom{width:100%;max-width:720px;margin:0 auto;padding:0 12px}
 .cb-local-photo,.cb-local-bottom{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
 .cb-local-photo{margin:0 0 12px}
 .cb-local-photo img{width:64px;height:64px;border-radius:12px;object-fit:cover}
 .cb-local-photo input[hidden]{display:none}
 .cb-local input[hidden]{display:none}
 .cb-ref-form{font-size:15px;line-height:1.48;overflow-wrap:anywhere;padding-bottom:16px}
 .cb-ref-form>strong{display:block;font-size:20px;line-height:1.35;margin:16px 0 12px}
 .cb-ref-form textarea{display:block;width:100%;resize:vertical;background:var(--raise);color:var(--ink);padding:12px;border-radius:12px;font:inherit;font-size:15px;margin:8px 0}
 .cb-ref-full{display:contents}
 .cb-ref-compact{align-items:center;justify-content:center;background:color-mix(in srgb,var(--well) 72%,transparent)}
 .cb-ref-window{width:min(100%,440px);max-height:100%;overflow:auto;overscroll-behavior:contain;padding:8px 20px 16px;border-radius:20px;background:var(--raise);box-shadow:var(--shadow)}
 .cb-ref-window>.cb-line{margin:0 -12px 12px;gap:0}
 .cb-ref-window>.cb-line strong{font-size:16px;line-height:22px;flex:1;text-align:center}
 .cb-ref-window>.cb-line .cb-grow{flex:0 0 44px}
 .cb-ref-window>.cb-line .cb-grow:not(:last-child){display:none}
 .cb-reference .cb-ref-window :is(input,textarea){background:var(--raise-2);border-radius:12px;margin:0}
 .cb-ref-window :is(input,textarea)::placeholder{color:var(--sub);opacity:1}
 .cb-ref-window textarea:focus{box-shadow:inset 0 0 0 2px var(--focus)}
 .cb-ref-window>.cb-local-hint,.cb-ref-notes,.cb-ref-window>.cb-local-warning{display:block;margin:8px 0 0}
 .cb-ref-window .cb-local-bottom{padding:0;border:none;margin-top:12px}
 .cb-ref-link{position:relative}
 .cb-ref-link input:not(:only-child){padding-right:44px}
 .cb-ref-link .cb-tool{position:absolute;right:0;top:0;color:var(--sub)}
 .cb-ref-file{display:flex;align-items:center;flex-wrap:wrap;gap:0 12px;margin:12px 0 -4px}
 .cb-ref-file .cb-ref-action{padding:0 8px;margin-left:-8px;gap:8px}
 .cb-ref-file .cb-local-hint,.cb-ref-file .cut{text-align:right;color:var(--sub);flex:1 1 auto;font-size:13px}
 .cb-ref-notes>span{display:block;margin:0}
 .cb-ref-submit{margin-top:16px;display:flex;justify-content:flex-end}
 .cb-ref-action,.cb-ref-change,.cb-ref-guide strong{color:var(--blue)}
 .cb-reference button.cb-ref-pair{display:flex;width:100%;height:auto;padding:0;gap:4px;overflow:hidden;border-radius:12px;background:var(--well);cursor:zoom-in}
 .cb-ref-pair>span{position:relative;flex:1;min-width:0}
 .cb-ref-pair img{display:block;object-fit:contain;width:100%;height:clamp(108px,38cqi,232px)}
 .cb-ref-pair time{position:absolute;bottom:6px;left:6px;padding:2px 6px;color:white;background:#000b;border-radius:6px;font-size:12px;font-variant-numeric:tabular-nums}
 .cb-ref-inspect{display:flex;gap:6px;min-height:0;flex:1}
 .cb-ref-large{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:12px;justify-content:center}
 .cb-ref-large img{min-height:0;width:100%;height:auto;object-fit:contain}
 .cb-local-line .cb-ref-sample{align-self:flex-start;object-fit:contain;aspect-ratio:auto;margin-top:8px}
 .cb-ref-inspect+.cb-ref-observed{overflow-wrap:anywhere;max-height:20%;overflow:auto}
 .cb-ref-test{margin-bottom:8px}
 .cb-ref-meta{padding-bottom:12px}
 .cb-ref-beat{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--hair)}
 .cb-ref-copy{min-width:0;flex:1;font-size:14px}
 .cb-ref-copy b{font-size:16px}
 .cb-ref-observed,.cb-ref-guide{color:var(--sub);margin:8px 0;font-size:14px;white-space:normal}
 .cb-ref-change,.cb-ref-guide .cb-line{margin-top:8px}
 .cb-series button.cb-ref-shot{border-radius:12px;overflow:hidden;width:min(28%,132px);height:auto;padding:0;min-width:0;flex:none;background:var(--raise)}
 .cb-ref-shot img{display:block;width:100%;max-height:220px;object-fit:contain}
 .cb-ref-guide .cb-line img{width:48px;height:48px;object-fit:contain;border-radius:8px}
 .cb-ref-form summary{cursor:pointer;padding:12px 0;margin:0}
 .cb-ref-form summary{font-size:14px;color:var(--blue);min-height:44px}
 .cb-ref-copy summary{width:fit-content;margin-bottom:-8px}
 .cb-ref-all{display:flex;gap:8px;flex-wrap:wrap}
 .cb-reference .cb-local-bottom{overflow-wrap:anywhere}
 @container sheet (max-width:430px){.cb-ref-beat{gap:8px}.cb-reference .cb-local-bottom{gap:4px}.cb-reference .cb-ref-action{padding:0 4px}}
 .cb-local-line{display:flex;align-items:center;gap:20px;border-top:1px solid var(--hair);padding:12px 0 16px}
 .cb-local-line img{width:min(28%,160px);border-radius:12px;aspect-ratio:4/5}
 .cb-local-fields{flex:1}
 .cb-local-lock{margin-left:auto;color:var(--blue)}
 .cb-local label{display:block;color:var(--sub);font-size:13px;margin:0 0 8px}
 .cb-local input{display:block;margin-top:4px;width:100%;padding:0 12px;border-radius:8px;color:var(--ink);background:var(--raise);font-size:15px}
 .cb-local input:focus{box-shadow:inset 0 0 0 2px var(--blue)}
 .cb-local input:disabled{color:var(--dim)}
 .cb-local-hint,.cb-local-warning{font-size:13px;line-height:20px;color:var(--sub);flex:1 1 140px}
 .cb-local-warning{color:#FF5266;margin-left:4px}
 .cb-series button.cb-local-make,.cb-series button.cb-local-make:not(:disabled):hover{border-radius:24px;padding:0 20px;background:#3DCBFF;color:#062430;font-weight:600}
 .cb-series .cb-local-make:disabled{background:var(--raise-2);color:var(--dim)}
 .cb-local-bottom{padding-top:8px;border-top:1px solid var(--hair)}
 @container sheet (max-width:430px){.cb-local-line{gap:8px;align-items:start}.cb-local-line img{width:64px;margin-top:12px}.cb-local-form,.cb-local-bottom{padding:0 4px}}
 .cb-versionrow{width:100%;gap:12px;padding:8px;text-align:left}
 .cb-versionrow .cb-print{flex:none;width:32%;border-radius:8px}
 .cb-copy{font-size:13.5px;flex:1;overflow-wrap:anywhere;color:var(--sub)}
 .cb-copy b{display:block;color:var(--ink)}
 .cb-stage{flex:0 1 auto;align-self:center;height:calc(100cqw / var(--ar));aspect-ratio:var(--ar);max-width:100%;min-height:0;
  container-type:size;position:relative;display:grid;grid-template:100% / 100%;place-items:center;overflow:hidden;color:var(--white)}
 .cb-frame{position:relative;grid-area:1/1;width:min(100%,100cqh * var(--ar));aspect-ratio:var(--ar);max-height:100%;overflow:hidden;
  background:var(--well)}
 .cb-frame video{object-fit:contain}
 .cb-ink{cursor:crosshair;touch-action:none}
 .cb-ink .cb-stroke{transform-box:fill-box;transform-origin:center;animation:cb-land 260ms cubic-bezier(.34,1.56,.64,1)}
 .cb-sparks line{opacity:0;animation:cb-spark 520ms cubic-bezier(.25,.7,.35,1)}
 .cb-left{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
 .cb-said{position:absolute;translate:-50% 0;max-width:min(60%,360px);background:var(--black);color:var(--white);padding:6px 12px;
  border-radius:10px;font-size:15px;overflow-wrap:anywhere;pointer-events:none;animation:cb-arrive 180ms var(--curve)}
 .cb-write{position:absolute;z-index:4;translate:-50% 0;width:min(460px,calc(100% - 16px));display:flex;flex-wrap:wrap;align-items:flex-end;
  gap:4px;padding:6px;border-radius:16px;background:var(--panel);color:var(--ink);box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve)}
 .cb-write textarea{flex:1 1 150px;min-height:44px;max-height:120px;padding:11px 12px;border-radius:12px;background:var(--tray);font-size:15px;line-height:1.45;overflow:auto}
 .cb-write .cb-phrase{flex:none;padding:0 10px;font-size:13.5px;white-space:nowrap}
 /* On the stage the card under a circle: a raised layer, a well-coloured field with the pen's caret, the check at its end,
    the phrases as chips under it. */
 .cb-view .cb-write{width:min(312px,calc(100% - 16px));display:block;padding:10px;border-radius:12px;background:var(--raise);
  box-shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);animation:cb-pop 200ms cubic-bezier(.34,1.56,.64,1)}
 .cb-view .cb-write[data-place="0"]::before{content:'';position:absolute;top:-6px;left:calc(50% - 6px);width:12px;height:12px;background:var(--raise);
  transform:rotate(45deg);border-radius:2px 0 0 0;box-shadow:-1px -1px 0 0 var(--hair)}
 .cb-view .cb-field{position:relative;display:flex;align-items:center;gap:2px;padding-right:2px;border-radius:10px;background:var(--well);
  box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-view .cb-write textarea{flex:1;min-width:0;min-height:44px;padding:12px 4px 12px 12px;background:none;border-radius:10px;color:var(--ink);
  font-size:14px;line-height:20px;font-weight:500;caret-color:#FF4F3A;resize:none}
 .cb-view .cb-keep{flex:none;width:44px;height:44px;padding:0;border:7px solid transparent;background-clip:padding-box!important;border-radius:50%;
  corner-shape:round;background-color:var(--raise-2);color:var(--dim)}
 .cb-view .cb-keep:disabled{opacity:1}
 .cb-view .cb-keep.on{background-color:var(--tint);color:var(--blue)}
 .cb-view .cb-keep svg{width:16px;height:16px}
 .cb-view .cb-phrases{display:flex;align-items:center;gap:6px;margin-top:4px}
 .cb-view .cb-write .cb-phrase{height:44px;padding:0 13px;border:7px solid transparent;margin:0 -7px;background-clip:padding-box!important;border-radius:999px;
  background-color:var(--raise-2);color:var(--ink);font-size:13px;font-weight:500}
 .cb-view .cb-write .cb-phrase:first-child{margin-left:-7px}
 .cb-view .cb-phrases>.cb-tool{color:var(--dim);margin-right:-6px}
 .cb-view .cb-said{background:rgba(10,10,12,.82);color:var(--ink);font-size:14px;line-height:20px;font-weight:500;border-radius:8px}
 .cb-view .cb-side{top:10px;left:10px;height:22px;padding:0 8px;border-radius:6px;background:rgba(10,10,12,.72);color:var(--sub);
  font-size:12px;line-height:22px;font-weight:600;letter-spacing:.06em}
 .cb-view .cb-side.after{left:auto;right:10px;color:var(--ink)}
 .cb-view .cb-divider{background:var(--ink);box-shadow:0 0 0 1px rgba(0,0,0,.3)}
 .cb-view .cb-divider svg{width:36px;height:36px;padding:9px;background:var(--ink);color:var(--stage);corner-shape:round;box-shadow:0 2px 8px rgba(0,0,0,.45)}
 .cb-view .cb-undo{background-color:var(--raise)}
 .cb-view .cb-homerow{justify-content:flex-start;gap:12px;margin-top:4px;border-top:1px solid var(--hair);border-radius:0 0 12px 12px;
  color:var(--sub);font-size:14px;font-weight:500}
 .cb-view .cb-homerow svg{width:18px;height:18px;margin:0 9px}
 .cb-pen.cb-on svg{color:#FF4F3A}
 .cb-saids{position:absolute;inset:0;pointer-events:none}
 .cb-said.then{display:flex;align-items:center;gap:8px;padding:6px 12px 6px 6px}
 .cb-said.then img{width:112px;aspect-ratio:16/9;object-fit:cover;border-radius:4px;flex:none}
 .cb-side{position:absolute;left:12px;top:12px;background:var(--black);color:var(--white);padding:6px 12px;
  border-radius:10px;font-size:13.5px;pointer-events:none}
 .cb-side.after{left:auto;right:12px}
 .cb-say{position:absolute;left:12px;bottom:12px;max-width:min(calc(100% - 24px),420px);padding:8px 14px;border-radius:16px 16px 16px 4px;
  background:var(--white);color:var(--black);box-shadow:var(--shadow);font-size:15px;line-height:1.45;overflow-wrap:anywhere;pointer-events:none;
  animation:cb-arrive 180ms var(--curve)}
 .cb-divider{position:absolute;top:0;bottom:0;width:2px;transform:translateX(-50%);background:var(--white);
  box-shadow:0 0 0 1px color-mix(in oklab,var(--black) 20%,transparent);display:flex;justify-content:center;align-items:center}
 .cb-divider svg{background:var(--white);color:var(--black);border-radius:50%;width:38px;height:38px;padding:6px;box-shadow:var(--shadow)}
 .cb-split{opacity:0;cursor:ew-resize;touch-action:none}
 .cb-veil{position:absolute;inset:0;background:var(--black);opacity:0;pointer-events:none;transition:opacity 180ms var(--curve)}
 .cb-veil.on{opacity:.3}
 .cb-stop,.cb-stop:hover{background:none!important;transform:none!important}
 .cb-tools{min-height:54px;gap:8px;padding:10px 16px 0;font-size:14px}
 .cb-tools button{flex:none}
 .cb-tools>.cut{color:var(--sub);text-align:right}
 .cb-primary,.cb-primary:hover{background:var(--blue)!important;color:var(--black);font-weight:600;min-width:90px}
 .cb-view .cb-primary{background:var(--tint)!important;color:var(--blue);border-radius:999px}
 .cb-view .cb-primary:hover{background:color-mix(in srgb,var(--accent) 38%,transparent)!important}
 .cb-options{position:absolute;inset:0;background:var(--tray);color:var(--ink);display:flex;flex-direction:column;justify-content:safe center;
  align-items:center;padding:44px 3% 16px;gap:20px;overflow:auto}
 .cb-options>.cb-tool{position:absolute;right:4px;top:4px}
 .cb-choices{display:flex;gap:12px;width:100%;justify-content:center}
 .cb-option{flex:1;position:relative;max-width:50%}
 .cb-choice{padding:0;flex-direction:column;width:100%;height:100%;overflow:hidden;background:var(--panel);gap:0}
 .cb-choice video,.cb-choice img{width:100%;aspect-ratio:16/9;object-fit:contain;background:var(--black)}
 .cb-choice-label{overflow-wrap:anywhere;display:flex;align-items:center;gap:6px;min-height:44px;font-size:15px}
 .cb-choice-label i{color:var(--focus);display:flex}
 .cb-preview{position:absolute;top:4px;left:4px;border-radius:50%;background:var(--black);color:var(--white)}
 .cb-transport{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;min-height:56px;margin-top:2px}
 .cb-clock{justify-self:start;font-size:14px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--ink)}
 .cb-total{color:var(--dim)}
 .cb-deck,.cb-util{display:flex;align-items:center;border-radius:999px;background:var(--raise)}
 .cb-deck{gap:4px;padding:2px 3px}
 .cb-util{justify-self:end}
 .cb-deck .cb-tool,.cb-util .cb-tool{border-radius:50%;color:var(--sub)}
 .cb-deck .cb-tool:not(:disabled):hover,.cb-util .cb-tool:not(:disabled):hover{color:var(--ink)}
 .cb-play,.cb-play:not(:disabled):hover{width:48px;height:48px;border-radius:50%;background-color:var(--ink);color:var(--stage);box-shadow:0 1px 3px rgba(0,0,0,.4)}
 .cb-play svg{width:22px;height:22px}
 .cb-tick{position:absolute;z-index:4;top:0;left:var(--at);width:44px;margin:-22px 0 0 -22px;padding:0;border-radius:50%;
  touch-action:none;animation:cb-arrive 200ms var(--curve)}
 .cb-tick,.cb-tick:hover{background:none!important}
 .cb-tick i{width:18px;height:18px;border:2.5px solid #FF4F3A;border-radius:50%;background:var(--stage);box-shadow:0 0 0 2px var(--stage);
  transition:transform 140ms var(--curve)}
 .cb-tick:is(:hover,:focus-visible) i{transform:scale(1.2)}
 .cb-peek{position:absolute;z-index:6;bottom:calc(100% + 16px);left:clamp(118px,var(--at),calc(100% - 118px));
  translate:-50% 0;width:236px;display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:12px;background:var(--raise);
  color:var(--ink);box-shadow:var(--shadow);pointer-events:none;animation:cb-arrive 140ms var(--curve)}
 .cb-pic{position:relative;aspect-ratio:var(--ar);border-radius:8px;overflow:hidden;background:var(--black)}
 .cb-pic>*{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .cb-peek span{font-size:14px;line-height:20px;font-weight:500;padding:0 3px 2px;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;
  -webkit-line-clamp:3;overflow:hidden}
 .cb-undo{flex:none;position:relative;overflow:hidden;padding:0 14px 0 12px;background:var(--chip);animation:cb-arrive 180ms var(--curve)}
 .cb-undo::after{content:'';position:absolute;left:12px;right:12px;bottom:7px;height:2px;border-radius:1px;background:var(--sub);opacity:.45;
  transform-origin:left;animation:cb-life 5s linear forwards}
 .cb-undo.held::after{animation-play-state:paused}
 .cb-note{gap:6px}
 .cb-note img{width:80px;border-radius:8px}
 .cb-note button{flex:none}
 .cb-choice,.cb-wait,.cb-divider svg{animation:cb-arrive 180ms var(--curve)}
 .cb-frame:has(.cb-split:focus-visible) .cb-divider svg{outline:3px solid var(--blue)}

 /* The filmstrip is the timeline. */
 .cb-strip{display:block;flex:none;position:relative;padding-top:12px}
 .cb-film{position:relative;height:clamp(76px,calc(16vh - 27px),120px);cursor:pointer;touch-action:none}
 .cb-film.off{cursor:default}
 /* A cell's body can be pulled sideways to scrub, like the grip on the playhead: the horizontal drag cursor says so
    (and the grabbing cursor takes over while a cell is up). */
 .cb-cell{cursor:ew-resize}
 .cb-film.off .cb-cell{cursor:default}
 .cb-film:has(.cb-cut-lift) .cb-cell{cursor:grabbing}
 .many .cb-film{overflow-x:clip}
 .cb-reel{position:absolute;left:0;top:0;height:100%}
 .cb-cell{position:absolute;top:0;height:100%;border-radius:4px;overflow:hidden;background:var(--raise)}
 .cb-cell img{filter:saturate(.85);pointer-events:none}
 /* Dimming is a veil, so only its opacity moves: .3 of the stage's black is brightness(.7), .1 is .9. */
 .cb-cell::before{content:'';position:absolute;inset:0;z-index:1;background:var(--black);opacity:.3;transition:opacity 240ms var(--curve);pointer-events:none}
 .cb-cell.hov::before{opacity:.1}
 .cb-cell.cur::before{opacity:0}
 .cb-cell.cur img{filter:none}
 .cb-cell.cur::after,.cb-cell.lit::after{content:'';position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-cell.lit::after{box-shadow:inset 0 0 0 2px var(--lamp)}
 .cb-idea{position:absolute;z-index:3;top:-7px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--lamp);
  box-shadow:0 0 0 2.5px var(--stage);pointer-events:none}
 .cb-playhead{position:absolute;z-index:5;top:-8px;bottom:-8px;width:3px;margin-left:-1.5px;border-radius:2px;background:var(--ink);
  box-shadow:0 0 0 1px rgba(0,0,0,.6);pointer-events:none}
 .cb-skim{position:absolute;z-index:5;top:0;bottom:0;width:1px;background:rgba(255,255,255,.75);pointer-events:none}
 .cb-cap{position:relative;height:20px;margin-top:8px}
 .cb-cap span{position:absolute;top:0;translate:-50% 0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  font-size:13px;line-height:20px;font-weight:500;color:var(--ink)}
 .glancing :is(.cb-left,.cb-saids,.cb-say){opacity:0}
 .cb-over{position:relative;height:44px;margin-bottom:12px;cursor:pointer;touch-action:none}
 .cb-seg{position:absolute;bottom:0;height:8px;background:var(--raise) center/100% 100% no-repeat;pointer-events:none}
 .cb-win{position:absolute;bottom:-3px;height:14px;box-sizing:border-box;border:2px solid var(--ink);border-radius:5px;pointer-events:none}
 .cb-oring{position:absolute;bottom:3.5px;width:9px;height:9px;margin-left:-4.5px;box-sizing:border-box;border:1.5px solid #FF4F3A;border-radius:50%;
  background:var(--stage);pointer-events:none}
 .cb-odot{position:absolute;bottom:4.5px;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;background:var(--lamp);
  box-shadow:0 0 0 1.5px var(--stage);pointer-events:none}
 @container cb-shell (width < 768px){
  .cb-room.split{flex-direction:column}
  .split .cb-tabs{display:flex;gap:4px;padding:4px 8px}
  .split:not(.talking) .cb-chat,.split.talking .cb-board,.split .cb-head>.cb-tool:first-child{display:none}
  .split.talking .cb-chat{width:100%;height:auto;flex:1;border:0}
 }
 @container (width < 600px){
  .cb-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 12px}
  .cb-title{padding:0 4px 36px}
  .cb-title input{font-size:16px}
  .cb-wallhead{margin-bottom:12px}
  .cb-head{height:52px;gap:0}
  .cb-head .cb-version{font-size:12px}
  .cb-head>.cut{flex:1;font-size:15px}
  .cb-head button,.cb-tools button{padding:0 8px}
  .cb-transport{flex-wrap:wrap}
  .cb-bar{flex-basis:100%;order:-1}
  .cb-clock{margin-right:auto}
  .cb-options{gap:12px}
  .cb-options h3{font-size:17px}
  .cb-choice-label{font-size:13.5px}
  .cb-choices{gap:6px;flex-wrap:wrap}
  .cb-option{min-width:44%}
  .cb-strip{gap:0}
 }
 @container (width < 390px){
  .cb-board{padding:8px}
  .cb-clock{font-size:12px}
  .cb-tools>.cut{font-size:12px}
  .cb-write .cb-phrase{padding:0 6px}
 }
 /* 没成功: one notice for every failed step. It is never in the head: in the viewer (and the board around it) it
    floats just above the desk, centred over the tools row / the empty band below it; on the story board and the cast
    sheet it sits in the middle of the row that speaks; in the films rail and the 找导演 sheet it is an ordinary row
    that takes its own space. The film switch, the title and every button stay clear. */
 .cb-view>.cb-desk{anchor-name:--cb-toast-desk}
 .cb-notice{position:absolute;z-index:3;left:50%;display:flex;align-items:center;gap:8px;padding:4px 4px 4px 14px;border-radius:999px;
  background:var(--panel);color:var(--dsw-alias-state-error-secondary);font-size:15px;line-height:22px;font-weight:500;
  box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve);max-width:calc(100% - 16px)}
 .cb-notice.cb-notice-again{animation:cb-toast-nudge 340ms var(--curve)}
 .cb-notice-text{white-space:nowrap}
 .cb-notice>.cb-notice-x{flex:none;width:44px;height:44px;min-width:44px;padding:0;border-radius:50%;color:var(--sub)}
 .cb-notice>.cb-notice-x:hover{color:var(--ink)}
 .cb-notice>.cb-notice-act{flex:none;height:44px;padding:0 14px;border:5px solid transparent;background-clip:padding-box!important;border-radius:999px;
  background-color:var(--tint);color:var(--blue);font-size:14px;font-weight:600}
 .cb-view>.cb-notice,.cb-board>.cb-notice{top:anchor(--cb-toast-desk top,50%);translate:-50% calc(-100% - 6px)}
 .cb-story>.cb-notice{top:2px;translate:-50% 0}
 .cb-cards-panel>.cb-notice{top:6px;translate:-50% 0}
 .cb-rail-slab>.cb-notice,.cb-bind>.cb-notice{position:static;flex:none;align-self:stretch;translate:none;margin:6px 8px 8px;max-width:none}
 .cb-bind>.cb-notice{margin:6px 0 8px}
 /* A cell shaken loose pops up: a short kick of lift, scale and shadow over the lifted look (42-cut.js) before it
    settles into it. The reduced-motion rule below turns the animation off; the cell still lifts. */
 @keyframes cb-cut-pop{0%{translate:0 0;scale:1;box-shadow:0 0 0 rgba(0,0,0,0)}
  45%{translate:0 -5px;scale:1.12;box-shadow:0 16px 32px rgba(0,0,0,.58)}
  100%{translate:0 0;scale:1;box-shadow:0 10px 24px rgba(0,0,0,.5)}}
 .cb-cell.cb-cut-lift.cb-cut-pop{animation:cb-cut-pop 200ms var(--curve)}
 /* Less motion stops animations and transitions only: a transform that places something (the strip scrolled to the far end,
    the drawer put away, a shot held while dragged) is where it is, not how it moves. */
 @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
 @media(prefers-reduced-motion:reduce){.cb-live::after,.cb-undo::after{display:none}}
 @media(prefers-reduced-motion:reduce){.cb-ink .cb-stroke{animation:none}.cb-sparks{display:none}}
}
`
