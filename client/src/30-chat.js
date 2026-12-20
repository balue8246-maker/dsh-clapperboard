    // Native composer. Reference insertion pattern from dsh-design-studio 2.10.0.
    /*
MIT License

Copyright (c) 2026 OrderG-X

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
    */
    // Composer chips. DSH sends text only: each chip spells itself out for the director and ends with
    // clapperboard-note:<id> / clapperboard-cut:<id>, which Host reconciles. One source per chip so the
    // chip can show its own picture; the history rule below turns the same block back into a chip.
    const legacy='clapperboard-note', editors=new Map(), sources=new Map()
    const old=ref=>'\n'+ref+'\n'
    const clip=text=>'\n\n'+text+'\n\n'
    const rel=(path,params)=>path+'?'+new URLSearchParams(params)
    const parse=ref=>{try{const r=JSON.parse(ref);return r&&typeof r==='object'?r:null}catch{return null}}
    const chipName=r=>'clapperboard-'+(['cut','ask','story','study'].includes(r.kind)?r.kind:'note')+':'+r.id
    const one=s=>String(s||'').replace(/\s*\n\s*/g,' ').trim()
    function blockOf(ref){
      if(!ref)return ''
      const r={...ref,words:one(ref.words),say:one(ref.say),q:one(ref.q),caption:one(ref.caption)}
      const ids=[r.shot&&'镜头 '+r.shot,r.version&&'版本 '+r.version].filter(Boolean).join('，')
      const place=[[r.caption&&'「'+r.caption+'」那一镜',r.at,r.where].filter(Boolean).join('，'),ids].filter(Boolean).join('；')
      if(r.kind==='ask')return r.what+'（'+place+'）：给这一镜出几种'+r.what+'的样子，用 clapperboard_samples 交回。\nclapperboard-ask:'+r.id
      // The line before the marker tells the director where to start (C3): its list gives the exact commands for this cut.
      if(r.kind==='cut')return '拼接（'+place+'）：'+r.say+(r.edl?'\n拼接单 '+r.edl:'')+'\n做法：先调 clapperboard_notes（action=list），照它给的命令合成、交片。\nclapperboard-cut:'+r.id
      if(r.kind==='story')return storyBlock(r)
      if(r.kind==='study')return `请先调 clapperboard_reference（id=${r.studyId||r.id}，rev=${r.studyRev}），看关键帧后分析这条参考好在哪里，哪些只是巧合；用同一工具把有证据的分段拍法交回板子。只分析，不生成、不发布。可以只学画风，不必提供商品，不编卖点。这次想学：${r.words}\n${chipName(r)}`
      if(r.retext)return '改字（'+place+'，第 '+r.retext.line+' 行）：'+r.words+(r.img?'\n改后的画面 '+r.img:'')+'\nclapperboard-note:'+r.id
      const head=r.final?'定稿（'+[r.final+' 那一版',ids].filter(Boolean).join('；')+'）':
        (r.q?'选择（'+r.q+'）':'意见'+(place?'（'+place+'）':''))+'：'+r.words
      return head+(r.img?'\n带圈图 '+r.img:'')+'\nclapperboard-note:'+r.id
    }
    // ---- hover ×: every chip we put in the composer gets the host quote chip's own remove look (QuotePreview: a 16×16
    // button at the left edge whose 16px mark fades into the 12px close mark on hover, 120ms; touch keeps it shown)
    // without touching host code. One [data-composer-chip] is a ReferenceChip (marker/@ + label); the × is drawn out of
    // flow over that leading cell so a long, ellipsized label never squeezes it, and the click below asks the composer
    // to consume the chip's token — the same slash/input-consume-token every board's 撤回 / replacement uses, so
    // deleting by × is deleting by Backspace as far as the draft, lamp, undos and drafts behind it are concerned.
    const CHIP_X_SOURCES=/^clapperboard-(?:note|cut|ask|story|study):/
    const CHIP_X_W=16, CHIP_X_ICON_SIZE=12
    // #dsw-icon-close-outline-regular's two strokes (16 box, 1px stroke), at 12px inside the 16px slot.
    const CHIP_X_ICON="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23000' stroke-width='1.3333'%3E%3Cpath d='M2.5 2.5L13.5 13.5'/%3E%3Cpath d='M13.5 2.5L2.5 13.5'/%3E%3C/svg%3E"
    const isChipXSource=source=>CHIP_X_SOURCES.test(String(source||''))
    const chipXHit=(rect,x,y)=>x>=rect.left&&x<rect.left+CHIP_X_W&&y>=rect.top+rect.height/2-CHIP_X_W/2&&y<rect.top+rect.height/2+CHIP_X_W/2
    function chipCss(source,r){
      const pics=(r?.see||[]).slice(0,4).map(p=>new URL('api/clapperboard.'+p,document.baseURI).href)
      const sel='[data-composer-chip="'+source+'"]',lead=sel+'>span>[aria-hidden]'
      const x=sel+'>span{position:relative}'+sel+'>span::after{content:"";position:absolute;left:0;top:50%;width:'+CHIP_X_W+'px;height:'+CHIP_X_W+'px;transform:translateY(-50%);'+
        'background:var(--dsw-alias-state-business-primary);-webkit-mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;'+
        'mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;opacity:0;pointer-events:none;transition:opacity 120ms ease}'
      const dim=pics.length?'.25':'0'
      const hover='@media (hover:hover){'+sel+':hover>span::after{opacity:1}'+sel+':hover>span>[aria-hidden]{opacity:'+dim+';transition:opacity 120ms ease}}'+
        '@media (hover:none){'+sel+'>span::after{opacity:1}'+sel+'>span>[aria-hidden]{opacity:'+dim+'}}'
      if(!pics.length)return x+hover
      const layer=(p,i)=>'url("'+p+'") '+(pics.length<2?'center/cover':(i%2*16)+'px '+(pics.length<3?4.5:Math.floor(i/2)*9)+'px/16px 9px')+' no-repeat'
      return lead+'{font-size:0;color:transparent;flex:none;width:32px;height:18px;align-self:center;'+
        'border-radius:4px;margin-right:2px;background:'+pics.map(layer).join(',')+',var(--dsw-alias-bg-presentation-stage)}'+x+hover
    }
    const expectedDraft=n=>n?.state==='draft'&&n.thread?.at(-1)?.by!=='owner'?{id:n.id,rev:n.rev||0}:null
    async function serializeChip(ref){
      const r=parse(ref)
      if(r?.kind==='study'){
        const check=await request('reference',{film:r.film,rev:1})
        if(check.rev!==r.studyRev)throw Error(t('参考已更新，请重新加入'))
      }
      if(r?.kind==='ask'||r?.kind==='study'){
        // 两页同时恢复可能各拿到同一条。不能等下一次轮询清掉副本：发送前对账，
        // 再读别页刚写的排队记录。只认这一次请求的 id，不按镜头或画风拦下一次。
        const source=chipName(r),{delivered,film}=await request('film',{id:r.film})
        const sid=film?.director?.id||film?.session?.id||sidOfFilm(r.film) // 在原生对话里发时，板子可能没打开
        if(r.kind==='study'&&r.sid&&r.sid!==sid)throw Error(t('会话已变更，请重新加入'))
        if(delivered?.sources?.includes(source)||sentLocal(r.film).includes(source)||
          heldRows(r.film,sid,Date.now()).some(([key])=>key===source))throw Error(t(r.kind==='study'?'这次参考已发或排着，不用再发':'这次小样已发或排着，不用再发'))
        if(!delivered?.ok)throw Error(t('核对没成功，请稍后再发'))
      }
      if(r?.kind==='cut'){
        const check=()=>{
          const ct=cutNow.ct
          if(!r.sig||ct?.board===cutStore(r.film,r.version)&&(!ct.clips||ct.busy||cutSig(ct.clips)!==r.sig))throw Error('stale')
        }
        try{
          check()
          await post('composer.check',{film:r.film,id:r.id,kind:r.kind,version:r.version,sig:r.sig})
          check()
        }catch{throw Error(t('拼法还没对上，请重新加入再发'))}
      }
      if(r&&(r.kind==='story'||chipName(r).startsWith('clapperboard-note:'))){
        try{await post('composer.check',{film:r.film,id:r.id,kind:r.kind==='story'?'story':'note',rev:r.rev||0,
          ...(r.final?{final:r.version}:{}),...(r.retext?{retext:r.words}:{})})}
        catch{throw Error(t('这条在别处改过了，核对后再发'))}
      }
      return clip(blockOf(r)+(r?.rev&&r.kind==='note'?'@'+r.rev:''))
    }
    function ensureSource(name){
      if(sources.has(name)||!host)return
      try{
        sources.set(name,host.effect(()=>host.inputTriggers.registerSource({
          name,trigger:'@',order:1000,showGroupTitle:false,candidates:async()=>[],onPick:()=>undefined,
          codec:{clipboardText:ref=>clip(blockOf(parse(ref))),serialize:serializeChip}
        }),'clapperboard: '+name))
      }catch(e){console.warn('[clapperboard] chip source',name,e)}
    }
    function insertChip(sid,r,label){
      // 一条参考可以多次提问。首次加入才分配请求号；恢复、队列编辑沿用原号，工具仍拿参考本身的 id。
      if(r.kind==='study'&&!r.studyId&&!r.label){
        const same=chipList(sid).find(c=>c.r?.kind==='study'&&c.r.film===r.film&&c.r.studyRev===r.studyRev&&c.r.words===r.words)
        if(same)return
        r={...r,sid,studyId:r.id,id:'s'+Date.now().toString(36)+Math.random().toString(36).slice(2,10)}
      }
      const source=chipName(r)
      ensureSource(source)
      const ctx=host.sessions.binding(sid)?.ctx
      if(!ctx)throw Error('composer')
      const input=host.conversation.input.for(ctx)
      // The label rides in the ref too, so a chip taken out can be put back exactly as it was (backChip below).
      const ref=JSON.stringify({...r,label})
      // The same chip again changes nothing. The same note with new words replaces the old chip, or says it could not:
      // never the new picture with the old words left to go out.
      const there=input.state.getSnapshot().occurrences.find(o=>o.source===source)
      if(there){if(there.ref===ref)return;if(!dropChip(sid,source))throw Error('composer')}
      const reference={source,ref,label,clipboardText:clip(blockOf(r))}
      if(input.canInsertReferences?.()&&input.addReferences?.([reference]))return revealChat(sid)
      const span=editors.get(sid)?.captureInsertion()
      if(span&&ctx.bail(ctx,'slash/input-insert-reference',{reference,span:{...span,start:span.end}})===true)return revealChat(sid)
      throw Error('composer')
    }
    // Take one of our chips back out of the composer (and the space after it). The composer counts every chip as one
    // character; quotes are chips it does not list, so with a quote in the draft this gives up rather than guess.
    const chipIn=(sid,source)=>{
      try{return host.conversation.input.for(host.sessions.binding(sid).ctx).state.getSnapshot().occurrences.some(o=>o.source===source)}catch{return false}
    }
    // Where the chip sits in the editor's detect coordinates (text as typed, each chip / quote / decorator one slot,
    // one newline between blocks), read off the live editor DOM. Only needed when the draft holds a host quote (`>`
    // lines in clipboard text), where dropChip's clipboard-offset arithmetic below cannot fold back on its own.
    function chipDomSpan(chipEl){
      const root=chipEl?.closest?.('[data-composer-input]')
      if(!root||!root.contains(chipEl))return null
      let pos=0,start=-1,next=''
      const take=ch=>{if(start>=0&&next===''&&ch!=='')next=ch;pos+=ch.length}
      const walk=node=>{
        if(node.nodeType===3)return take(node.nodeValue||'')
        if(node.nodeType!==1)return
        if(node===chipEl){start=pos;pos+=1;return}
        if(node.hasAttribute('data-composer-chip')||node.hasAttribute('data-composer-quote'))return take('\uFFFC')
        if(node.tagName==='BR')return take('\n')
        for(const c of node.childNodes)walk(c)
      }
      let first=true
      for(const b of root.childNodes){
        if(b.nodeType===1){if(!first)take('\n');first=false;walk(b)}
        else if(b.nodeType===3)walk(b)
      }
      return start<0?null:{start,end:start+1+(next===' '?1:0)}
    }
    // 退格一下就删我们的条。宿主在每一条后面垫一个空格：光标停在那个空格之后，第一下退格只吃掉空格，第二下才删条。
    // 宿主对自己「引用的话」是一下连空格带引用一起删（它的 deleteAdjacentQuote：光标在以空格开头的文字节点第 1 位、
    // 前一个是引用），对条没有这一步；这里给我们自己的条补上同一个判法，别的一概不管：
    //   输入法正在组字、带修饰键（按词 / 按行删）、有选区、光标不在那个位置、前一个不是我们的条 → null，宿主照旧。
    // 只认出来，不拦这一下：宿主照常删掉空格，调用方随后把条拿走。纯函数（test/chip-x.test.js 跑它）。
    function chipBeforeCaret(e,sel){
      if(!e||e.key!=='Backspace'||e.isComposing||e.keyCode===229||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.defaultPrevented)return null
      if(!sel||!sel.isCollapsed)return null
      const n=sel.anchorNode
      if(!n||n.nodeType!==3||sel.anchorOffset!==1||!/^[ \u00a0]/.test(n.data||''))return null
      // 文字节点可能直接挨着条，也可能包在宿主的一层 span 里（那一层只有这一个文字节点时才往外看）。
      let prev=n.previousSibling
      if(!prev&&n.parentNode&&n.parentNode.childNodes.length===1&&!n.parentNode.hasAttribute?.('data-composer-input'))prev=n.parentNode.previousSibling
      if(!prev||prev.nodeType!==1)return null
      const source=prev.getAttribute('data-composer-chip')
      return source&&isChipXSource(source)?prev:null
    }
    function dropChip(sid,source,chipEl){
      const ctx=host?.sessions.binding(sid)?.ctx
      if(!ctx)return true
      const input=host.conversation.input.for(ctx),s=input.state.getSnapshot()
      const o=s.occurrences.find(x=>x.source===source)
      if(!o)return true
      if(s.phase!=='plain')return false
      // 带 chipEl 的是他点了 ×（手删）；不带的是程序拿走：先登记（chipsLeft 认它是 program），再自己去输入口里找这
      // 一条的元素——有宿主的「引用」时也能照位置拿走，不再放弃。
      const byHand=!!chipEl
      if(!byHand){
        chipExpected.set(source,Date.now())
        try{chipEl=[...document.querySelectorAll('[data-composer-input] [data-composer-chip]')].find(el=>el.getAttribute('data-composer-chip')===source)||null}catch{}
      }
      const out=dropChipAt(ctx,input,s,o,source,chipEl)
      if(!out&&!byHand)chipExpected.delete(source)
      return out
    }
    function dropChipAt(ctx,input,s,o,source,chipEl){
      let span
      const root=chipEl?.closest?.('[data-composer-input]')
      if(root&&(root.querySelector('[data-composer-quote]')||chipsQuoted(s))){
        // A host quote is in the draft (or a `>` line the clipboard fold cannot trust): read this chip's exact detect
        // slot off the editor DOM (the × click hands its chip element; chips / quotes / line breaks count one, a newline
        // between blocks). Callers without the element (撤回 / replace from a board) keep giving up rather than guess.
        span=chipDomSpan(chipEl)
        if(!span)return false
      }else{
        if(!chipsMovable(s))return false
        const start=o.offset-s.occurrences.filter(x=>x.offset<o.offset).reduce((n,x)=>n+x.length-1,0)
        span={start,end:start+1+(s.draft[o.offset+o.length]===' '?1:0)}
      }
      ctx.bail(ctx,'slash/input-consume-token',{guard:{kind:'span',span:{...span,draftRev:s.draftRev}}})
      return !input.state.getSnapshot().occurrences.some(x=>x.source===source)
    }
    // The composer lets a chip out only when it is idle and holds no quote (see above).
    function chipsQuoted(s){
      let rest=s.draft
      for(const x of [...s.occurrences].sort((a,b)=>b.offset-a.offset))rest=rest.slice(0,x.offset)+rest.slice(x.offset+x.length)
      return /(^|\n)>/.test(rest)
    }
    function chipsMovable(s){return s.phase==='plain'&&!chipsQuoted(s)}
    // ---- Which chip stands for what: this one place. A chip a board puts in carries what it is about in its own ref, its
    // key (story:<film>, cast:<film>:<card>, ask:<film>:<version>:<shot>:<look>, wall:<film>:<set>, recam:<film>:<version>:<shot>,
    // retext:<film>:<version>:<shot>:<line>), so a board that comes back after a remount or another film finds its chip in the
    // composer, never in its own memory. A chip's source (clapperboard-note:<id>) works as a key too. Putting a chip under a
    // key that is there replaces it; a chip that cannot come out stops the change before anything has moved.
    const chipKey=r=>r?.key||(r?.kind==='story'&&r.film?'story:'+r.film:'')
    // Our chips in his composer now: {source, r (the ref), label}.
    function chipList(sid){
      let list=[]
      try{if(sid)list=host.conversation.input.for(host.sessions.binding(sid).ctx).state.getSnapshot().occurrences}catch{}
      return list.filter(o=>o.source.startsWith('clapperboard-')&&o.source!==legacy).map(o=>{const r=parse(o.ref);return {source:o.source,r,label:o.label??r?.label??''}})
    }
    function chipAt(sid,key){
      if(!sid||!key)return null
      return chipList(sid).find(c=>c.source===key||chipKey(c.r)===key)||null
    }
    // Could the chip for this key come out now (true when there is none)?
    function chipFree(sid,key){
      if(!chipAt(sid,key))return true
      try{
        const s=host.conversation.input.for(host.sessions.binding(sid).ctx).state.getSnapshot()
        return chipsMovable(s)||s.phase==='plain'&&!!document.querySelector('[data-composer-input] [data-composer-chip]')
      }catch{return false}
    }
    const chipStuck=()=>Object.assign(Error('composer'),{code:'composer'})
    // Out of the composer: what was there (to put back), or null. One that cannot come out throws and nothing changed.
    function takeChip(sid,key){
      const c=chipAt(sid,key)
      if(!c)return null
      if(!dropChip(sid,c.source))throw chipStuck()
      return c
    }
    // 放回一条，并读回来确认它真在输入口里（宿主的编辑器是异步落定的：最多等约半秒）。resolve true 才算放回了；
    // 插不进（发送途中、换片了、输入口不在）resolve false——调用方照实说，不许当成放回了。
    function chipLanded(sid,source){
      return new Promise(done=>{
        let n=0
        const look=()=>chipIn(sid,source)?done(true):++n>10?done(false):setTimeout(look,50)
        look()
      })
    }
    function backChip(sid,c){
      if(!sid||!c)return Promise.resolve(false)
      try{insertChip(sid,c.r,c.label)}catch(e){console.warn('[clapperboard] chip back',e);return Promise.resolve(false)}
      return chipLanded(sid,c.source||chipName(c.r))
    }
    // 输入口里的条是宿主的 composer 状态，不是 React 状态：在输入口里删掉一条（或加一条）不会重画我们。渲染时读它现状
    // 的地方（47-mark.js 的红点、70-viewer.js 的「加入」）由 Viewer 一处订阅：条真变了（只看 source）才 setState；
    // 打字不算（signature 不变），不打字时不动。
    // 冷换绑时 binding 还没有：Viewer 的 effect 先跑，Director 的 retain 后跑。那时订不上，就跟着 retainInfo（会话被
    // 驻留/放开时宿主会发）和 Director 的上报重试；拿到输入对象后先按当前快照核一次（这中间条可能已经变了）再订它。
    // 卸载退订；换 sid 重订；binding 被放开也退订，重新驻留再订。
    const chipAwake=new Set()
    function wakeChipInput(){chipAwake.forEach(fn=>{try{fn()}catch{}})}
    // Chips that left the composer with a message he sent (accepted by the host): the composer goes from its sending
    // phase back to plain and the chip is gone. Such a chip went out with his words — never a chip he deleted by hand, so
    // the lamp keeps counting it as his answer (✓ 用了) and never takes it back. Only a real message (sending, not a slash
    // command's submitting) counts; the tracked source holds until Host reconciles the note as sent.
    const chipSentOut=new Map(),chipPhase=new WeakMap()
    function chipSentOff(source){return chipSentOut.has(source)}
    const chipAccepted=new Map()
    // 一条跟着话离开输入口之后：'' 没发 | 'queued' 宿主收下了、还没证实到导演手里（排着）| 'sent' 到了。
    function chipWent(source){return chipAccepted.has(source)?'queued':chipSentOut.has(source)?'sent':''}
    // 每次输入口变动、每次后台回话都来这里走一遍。heard 是后台这一次回话（syncChips 给的）：{notes, asked 这次请求发出的时刻,
    // delivered, working 导演此刻在不在做}；只是输入口变了的时候没有 heard。判定只在 sendFate 那张表里（见下）。
    // chipSettled：哪一条的哪一轮已经说过「已发」——同一条同一轮只说一次。
    const chipSettled=new Map()
    function settleSends(sid,heard){
      const input=chipInputOf(sid),film=roomsLive.get(sid)
      let qt='',draft=''
      try{const snap=input.state.getSnapshot();qt=queueText(snap);draft=snap.draft||''}catch{}
      const now=Date.now(),out={queued:[],sent:[],unsent:[]}
      if(film)heldLoad(film,sid,now)
      // 刷新之后：队列里躺着的我们的条照样认出来（不然它会被当成「没加入」，能再加一遍、发两遍）。带上它是第几轮。
      for(const m of qt.matchAll(/(clapperboard-(?:note|cut|ask|story|study):[A-Za-z0-9._-]+)(?:@(\d+))?/g))if(!chipAccepted.has(m[1])&&film){
        // 另页发的条可能在本页打开后才入队；沿用它的那一次收据。
        heldLoad(film,sid,now,m[1])
        if(!chipAccepted.has(m[1]))chipAccepted.set(m[1],{at:now,sid,film,rev:Number(m[2])||0,observer:true})
        chipSentOut.set(m[1],now)
      }
      for(const [source,e] of chipAccepted){
        if(e.sid!==sid||e.film!==film)continue
        let changed=false
        const held=queueHolds(qt,source),here=chipIn(sid,source)
        // 旧页手里的小样副本并不是「编辑」退回的。只有本次发送页亲眼见过条在队列、
        // 不在输入口，之后又回来了才算；恢复的条照常等回执或两次安静复查。
        if(held&&!here&&!e.observer)e.canEdit=true
        if(held&&!e.queuedAt){e.queuedAt=now;changed=true}
        if(!held&&e.queuedAt&&!e.leftAt){
          // 离开队列了。队列条画它的时候留下的记号作废（连同那段文字的缓存）。
          e.leftAt=now;changed=true;chipsSent.delete(source);blockMemo.text=null
          // 让后台对一次账（Room 听到就拉 film），隔一下再问；之后跟着 10 秒那一轮，直到分得清。
          for(const ms of [150,2600,5600,8600])setTimeout(()=>{if(chipAccepted.get(source)===e)emitThings({type:'check',sid,film:e.film})},ms)
        }
        const account=heard?roundAccount(source,e.rev||0,heard.notes,heard.delivered):''
        const step=sendFate(e,{held,here:here&&(!/^clapperboard-(ask|study):/.test(source)||e.canEdit),now,
          heard:heard?{asked:heard.asked,read:heard.delivered?.ok===true,working:!!heard.working,account}:null})
        e.quietAt=step.quietAt
        const fate=step.fate
        if((changed||fate!==e.fate)&&film&&!heldSave(film,sid,source,e,fate)){
          // 别页已结清或已重发。这份旧回话不能再回填，也不能把新的一次记成已发。
          chipAccepted.delete(source);chipSentOut.delete(source);continue
        }
        if(fate===e.fate)continue
        e.fate=fate
        if(fate==='queued')out.queued.push(source)
        else if(fate==='sent'){
          chipAccepted.delete(source)
          // 同一条同一轮只说一次「已发」。
          if(chipSettled.get(source)===(e.rev||0))continue
          chipSettled.set(source,e.rev||0);out.sent.push(source)
          if(!chipsSent.has(source)){chipsSent.add(source);setTimeout(()=>sentWatch.forEach(f=>f(source)))}
        }
        else if(fate==='unsent'){
          chipAccepted.delete(source);chipSentOut.delete(source);out.unsent.push(source)
          // 确实没到导演手里（表里第 4 行）：这件事回到「还没发」，条放回输入口。已经在输入口里的（他在队列条上点了
          // 「编辑」、那段话回来了）不再放；后台已经没有这条意见的也不放。
          if(e.chip&&account==='draft'&&!draft.includes(source)&&!chipIn(sid,source))backChip(sid,e.chip)
        }
      }
      if(out.sent.length){draftSent(sid,out.sent);emitThings({type:'sent',sid,film,sources:out.sent})}
      if(out.queued.length)emitThings({type:'queued',sid,film,sources:out.queued})
      if(out.unsent.length)emitThings({type:'unsent',sid,film,sources:out.unsent})
    }
    // sendsOpen(sid) → {open 宿主收下了、还没分清去向的有几条, queued 其中已经照「排着」说的有几条}。「现在」那一行用：
    // 有 open 的时候它不拿自己看见的（队列变没变长）说「已发给导演」，有 queued 就说「排在导演手头这件事后面」——和
    // 「意见」那一行、板上原位那句话是同一个判定。
    function sendsOpen(sid){
      let open=0,queued=0
      for(const e of chipAccepted.values())if(e.sid===sid){open++;if(e.fate==='queued')queued++}
      return {open,queued}
    }
    // 宿主收下、还没分清去向的条记在浏览器本地（按片）：刷新之后还认得它。不然它既不在输入口、也不在队列里（点了「插话
    // 发送」之后就是这样），后台又还是草稿——「意见」里会变成「没加入」，能再加、再发一遍。一天以前的不要。
    const heldSeen=new Set()
    function heldRows(film,sid,now){
      try{return JSON.parse(localStorage.getItem('cb-held:'+film)||'[]').filter(([,e])=>e&&e.sid===sid&&now-e.at<86400000)}catch{return []}
    }
    function heldLoad(film,sid,now,only){
      const key=JSON.stringify([film,sid])
      if(!only&&heldSeen.has(key))return
      heldSeen.add(key)
      for(const [source,e] of heldRows(film,sid,now))
        if((!only||source===only)&&!chipAccepted.has(source)){chipAccepted.set(source,{...e,film,saved:true,observer:true,fate:'',quietAt:0});chipSentOut.set(source,now)}
    }
    // 只结这一条的这一次。重读最新账，保留别的会话、别的条；已加载的旧账只准改原行，
    // 不准添回已删的行。旧版没有 attempt，仍按时间和轮次核对。
    function heldSave(film,sid,source,e,fate){
      try{
        const key='cb-held:'+film,now=Date.now()
        const list=JSON.parse(localStorage.getItem(key)||'[]').filter(([,v])=>v&&now-v.at<86400000)
        const i=list.findIndex(([k,v])=>k===source&&v.sid===sid),old=list[i]?.[1]
        if(e.saved&&(!old||old.attempt!==e.attempt||old.at!==e.at||(old.rev||0)!==(e.rev||0)))return false
        if(fate==='sent'||fate==='unsent'){
          if(old)list.splice(i,1)
        }else{
          if(!e.saved)e.attempt=Math.random().toString(36).slice(2)
          const row={at:e.at,sid,attempt:e.attempt,rev:e.rev||0,queuedAt:e.queuedAt||0,leftAt:e.leftAt||0,
            chip:e.chip?{source:e.chip.source,r:e.chip.r,label:e.chip.label}:null}
          if(e.saved){row.queuedAt=old.queuedAt||row.queuedAt;row.leftAt=old.leftAt||row.leftAt}
          list[i<0?list.length:i]=[source,row]
        }
        if(list.length)localStorage.setItem(key,JSON.stringify(list));else localStorage.removeItem(key)
        e.saved=true
      }catch{}
      return true
    }
    // Which chips a send took along: the composer was sending (`prev.phase`) and has settled to plain, and chips that
    // were there while sending are no longer in its occurrences. A manual delete happens in plain; a slash command
    // settles from submitting. Pure so test/chip-send.test.js can run it.
    function chipSendLeft(prev,snapshot,sources){
      if(!prev||prev.phase!=='sending'||snapshot.phase!=='plain')return []
      const here=new Set(sources)
      return prev.sources.filter(source=>!here.has(source))
    }
    function trackChipSend(sid,input){
      const snapshot=input.state.getSnapshot(),chips=chipList(sid),sources=chips.map(c=>c.source),prev=chipPhase.get(input)
      for(const source of chipSendLeft(prev,snapshot,sources)){
        chipSentOut.set(source,Date.now())
      }
      // 为什么离开：只在 chipsLeft 判（见上）。发送途中不见的挂在 prev 里，落定再判。
      const live=!pageLeaving&&roomsLive.has(sid)&&chipInputOf(sid)===input
      const {left,carry}=chipsLeft(prev,{phase:snapshot.phase,sources,live},chipExpected)
      const was=new Map((prev?.chips||[]).map(c=>[c.source,c])),hand=[],sent=[]
      chipPhase.set(input,{phase:snapshot.phase,sent:snapshot.phase!=='plain'&&(snapshot.phase==='sending'||!!prev?.sent),
        sources:[...sources,...carry],chips:[...chips,...carry.map(x=>was.get(x)).filter(Boolean)]})
      for(const {source,why} of left){
        chipExpected.delete(source);chipBorn.delete(source)
        if(why==='sent'){chipSentOut.set(source,Date.now());chipAccepted.set(source,{at:Date.now(),chip:was.get(source),sid,film:roomsLive.get(sid),rev:was.get(source)?.r?.rev||0});sent.push(source)}
        else if(why==='hand'&&was.get(source))hand.push(was.get(source))
      }
      const now=Date.now()
      for(const source of sources)if(!chipBorn.has(source))chipBorn.set(source,now)
      for(const [source,at] of chipExpected)if(now-at>2000)chipExpected.delete(source)
      // 宿主收下了：到没到导演手里由 settleSends 判（'sent' / 'queued' / 'unsent' 事件从那里发），凭据是后台的对账——
      // 隔一下让 Room 去问一次（'check'），直到分清；之后跟着 10 秒那一轮。
      if(sent.length)for(const ms of [500,1700,4000,8000])setTimeout(()=>{if(sent.some(x=>chipAccepted.has(x)))emitThings({type:'check',sid,film:roomsLive.get(sid)})},ms)
      settleSends(sid)
      if(hand.length)handGone(sid,input,hand)
      if(left.length||!prev||prev.sources.length!==sources.length+carry.length){emitThings({type:'chips',sid,film:roomsLive.get(sid)});pendingWatch.forEach(f=>{try{f()}catch{}})}
      keepDraft(sid,input)
      return JSON.stringify(sources)
    }
    function chipInputOf(sid){
      try{
        const b=host.sessions.binding(sid)
        const input=b?.ctx&&host.conversation.input.for(b.ctx)
        return typeof input?.state?.subscribe==='function'?input:null
      }catch{return null}
    }
    // 输入口的订阅按会话只挂一份：板子、灯、Room 都要跟着条的进出重画，各登记一个重画函数（useChipRev）；最后一个走了才退订。
    // 以前三处各订各的，同一次变动 trackChipSend 走三遍。冷换绑时输入口后到：跟着 retainInfo / chipAwake 重订。
    const chipHubs=new Map()
    function chipHub(sid){
      let hub=chipHubs.get(sid)
      if(hub)return hub
      hub={subs:new Set(),input:null,stop:null,untie:null,seen:''}
      const tell=()=>hub.subs.forEach(f=>{try{f()}catch{}})
      hub.attach=()=>{
        const next=chipInputOf(sid)
        if(!next){if(hub.input){hub.stop?.();hub.stop=null;hub.input=null}return}
        if(next===hub.input)return
        hub.stop?.();hub.input=next
        hub.stop=next.state.subscribe(()=>{const now=trackChipSend(sid,next);if(now!==hub.seen){hub.seen=now;tell()}})
        // 订上时先核一次：从上次渲染到订上之间，输入口里的条可能已经变了。
        hub.seen=trackChipSend(sid,next);tell()
      }
      hub.close=()=>{hub.untie?.();chipAwake.delete(hub.attach);hub.stop?.();hub.stop=null;hub.input=null;if(chipHubs.get(sid)===hub)chipHubs.delete(sid)}
      chipHubs.set(sid,hub)
      hub.attach()
      try{hub.untie=host.sessions.retainInfo?.(sid)?.subscribe?.(hub.attach)||null}catch{}
      chipAwake.add(hub.attach)
      return hub
    }
    function useChipRev(sid){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        if(!sid)return
        const hub=chipHub(sid)
        hub.subs.add(bump);bump()
        return ()=>{hub.subs.delete(bump);if(!hub.subs.size)hub.close()}
      },[sid])
    }
    // ================================================================== 一件事，和它在输入口里的那一条（ux-core）
    // 一条离开输入口只有五种原因，只在 chipsLeft 这一处判断（trackChipSend 每次输入口变动调它一次）：
    //   hand    他手删的（退格、悬停 ×、全选清空）                    → 这件事不要了：forgetThings
    //   program 程序拿走的（板上撤销 / 换内容：dropChip 不带 chipEl）  → 谁拿的谁收尾，别人不动
    //   sent    跟着他的话发出去了（sending → plain）                 → chipSentOut 记着，直到后台对上账
    //   command 一条 / 指令把这一行收走了（adjudicating / claimed / submitting → plain，中间没经过 sending）
    //                                                                  → 不是他删的，也没发出去：这件事留在板上，还是「没发」，
    //                                                                    「意见」里能再加回来
    //   unload  输入口不是原来那个了（换片、换绑、页面卸载）           → 什么都不做；没发的东西按片存着（keepDraft）
    // 输入口没落定（phase 不是 plain：宿主这时不让他改字）之前不见的先挂着（carry），落定了再判；途中经过 sending 的由调用方
    // 记在 prev.sent 里。一次不见好几条算一次（一组一起删、一起恢复）。纯函数，test/things.test.js 跑它。
    // ---- 宿主收下了 ≠ 导演收到了（fx-restore 4，r12 复核后重写成一张表）。
    // 他按了发送、宿主收下了这一条。它可能：直接进了导演这一轮；排进宿主的「下一轮」队列（导演正在做；队列条上能删、能改、
    // 能「插话发送」）；被插进当前这一轮（从队列里出去了，要到导演手头这一步做完才写进会话）；被他从队列里删掉。
    // 页面看得见的只有「在不在队列里」，所以板上的说法只有三种，按保守的规矩来：
    //   ┌────┬──────────────────────────────────────────────────────────────────────┬─────────────────────────┐
    //   │ 1  │ 还在宿主的队列里                                                       │ 排着                    │
    //   │ 2  │ 后台对这一轮记了账：已发（意见这一轮不是草稿了；要小样 / 拼法 / 故事在   │ 已发                    │
    //   │    │ delivered 里）                                                         │                         │
    //   │ 3  │ 这一条又在输入口里了（他在队列条上点了「编辑」，或发送没成、宿主把稿还回来）│ 还没发（不用放回）       │
    //   │ 4  │ 不在队列里、导演不在做了、之后读成了的对账仍说没到——而且隔 8 秒以上再读    │ 还没发，条放回输入口     │
    //   │    │ 一次还是这样（中间只要有一次「在做」或「没读成」就从头算）                │                         │
    //   │ 5  │ 其余一切（导演还在做、这次没读成会话、后台没答、刚离开队列不到 2 秒、     │ 排着                    │
    //   │    │ 说不清是第几轮）                                                       │                         │
    //   └────┴──────────────────────────────────────────────────────────────────────┴─────────────────────────┘
    // 说「已发」只认后台的记账；页面自己看见的（队列条的字、对话里画出来的那段、按名字记的 chipsSent）一律不作数——一条
    // 追评和它上一轮同名，队列条画的和对话里画的也分不出。说「撤下了」要 4 那一整行；宁可多说一会儿排着，也不说错已发、
    // 不把已经交给导演的条放回输入口让他再发一遍。纯函数，test/things.test.js 穷举这张表。
    function queueText(snapshot){try{return snapshot?.queue?.length?JSON.stringify(snapshot.queue):''}catch{return ''}}
    function queueHolds(text,source){
      if(!text||!source)return false
      for(let i=text.indexOf(source);i>=0;i=text.indexOf(source,i+1)){const c=text[i+source.length];if(c===undefined||!/[A-Za-z0-9._-]/.test(c))return true}
      return false
    }
    // 这一条在对话区里被画出来，不是「到了」的凭据（宿主的队列条也这么画它）。42-cut.js 还拿 chipsSent 当「该重读拼法了」的
    // 信号，所以刚被宿主收下、还没离开队列的不记。
    function sentUnproven(e){return !!e&&!e.leftAt}
    // 后台对这一条的这一轮怎么记的：'sent' 到了 | 'draft' 还没到 | 'none' 后台已经没有这条意见了 | '' 说不清（修订号对不上）。
    //   意见按 (id, 修订号) 认轮次：追评是同一个 id 的下一轮，上一轮「已发」不算这一轮的。
    function roundAccount(source,rev,notes,delivered){
      const m=/^clapperboard-note:(.+)$/.exec(source)
      if(!m)return (delivered?.sources||[]).includes(source)?'sent':'draft'
      const n=(notes||[]).find(x=>x.id===m[1])
      if(!n)return 'none'
      if((n.rev||0)!==rev)return ''
      return n.state!=='draft'?'sent':'draft'
    }
    // sendFate(e,o) → {fate, quietAt}
    //   e {at 宿主收下的时刻, queuedAt 第一次见它在队列里, leftAt 第一次见它离开队列, quietAt 第 4 行那段「安静」从哪次对账算起}
    //   o {held 在队列里, here 在输入口里, now, heard: null（这一次没有后台回话）| {asked 这次请求发出的时刻, read 这次读成了
    //      导演的会话, working 导演在做, account roundAccount 的结果}}
    //   fate 'wait' 刚收下不到 1.5 秒、队列还没说话（对外也是排着，只是先不发事件）| 'queued' | 'sent' | 'unsent'
    function sendFate(e,o){
      if(o.held)return {fate:'queued',quietAt:0}
      const h=o.heard
      if(h&&h.account==='sent')return {fate:'sent',quietAt:0}
      if(o.here)return {fate:'unsent',quietAt:0}
      const waiting=!e.queuedAt&&o.now-e.at<1500?'wait':'queued'
      if(!h)return {fate:waiting,quietAt:e.quietAt||0}
      const quiet=h.read&&!h.working&&h.asked>=(e.leftAt||e.at)+2000&&(h.account==='draft'||h.account==='none')
      if(!quiet)return {fate:waiting,quietAt:0}
      if(!e.quietAt)return {fate:waiting,quietAt:h.asked}
      return h.asked-e.quietAt>=8000?{fate:'unsent',quietAt:0}:{fate:waiting,quietAt:e.quietAt}
    }
    function chipsLeft(prev,now,expected){
      if(!prev)return {left:[],carry:[]}
      const here=new Set(now.sources),gone=prev.sources.filter(s=>!here.has(s))
      if(!gone.length)return {left:[],carry:[]}
      if(!now.live)return {left:gone.map(source=>({source,why:'unload'})),carry:[]}
      if(now.phase!=='plain')return {left:[],carry:gone}
      if(prev.phase==='sending'||prev.sent)return {left:gone.map(source=>({source,why:'sent'})),carry:[]}
      if(prev.phase!=='plain')return {left:gone.map(source=>({source,why:'command'})),carry:[]}
      return {left:gone.map(source=>({source,why:expected.has(source)?'program':'hand'})),carry:[]}
    }
    // 存下来的草稿里，哪几条已经不作数了（发掉了、删掉了）：连同它后面那个空格从字里拿掉，其余的条位置跟着挪。纯函数。
    function draftWithout(saved,dead){
      let text=String(saved?.text||''),shift=0
      const out=[]
      for(const r of [...(saved?.references||[])].sort((a,b)=>a.offset-b.offset)){
        const at=r.offset-shift
        if(!dead.has(r.source)){out.push({...r,offset:at});continue}
        const end=at+r.length+(text[at+r.length]===' '?1:0)
        text=text.slice(0,at)+text.slice(end);shift+=end-at
      }
      return {text,references:out}
    }
    // 一条是什么事（pending 的 kind）：note 圈注 | mark 回看点 | retext 改字 | recam 换个角度 | sample 小样 | card 设定 |
    // answer 灯里的回答 | final 定稿 | cut 我的拼法 | story 故事 | ask 要小样。纯函数。
    function thingOf(c){
      const m=/^clapperboard-(note|cut|ask|story|study):(.*)$/.exec(c.source)||[],r=c.r||{},key=String(r.key||''),type=m[1]||'note'
      const kind=type!=='note'?type:r.final?'final':r.retext?'retext':key.startsWith('recam:')?'recam':key.startsWith('wall:')?'sample':
        key.startsWith('cast:')?'card':r.decisionAt||r.q?'answer':r.words==='看的时候在这里点了一下'?'mark':'note'
      return {source:c.source,type,id:m[2]||r.id,kind,film:r.film,chip:c}
    }
    const chipExpected=new Map(),chipBorn=new Map(),roomsLive=new Map(),tabId=Math.random().toString(36).slice(2,10)
    let pageLeaving=false
    // 页面级的监听（离开 / 回来、同一浏览器里别的页的广播）跟着插件走：90-register.js 的 apply 里挂（ctx.effect），插件卸下
    // 或重载时一起摘掉——不然旧的那份还在替已经不在的板子回话。
    function pageListeners(){
      const hide=()=>{pageLeaving=true;for(const sid of keepers.keys())flushDraft(sid,true)},show=()=>{pageLeaving=false}
      try{window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);window.addEventListener('storage',draftCleared)}catch{}
      openPeers()
      return ()=>{
        try{window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);window.removeEventListener('storage',draftCleared)}catch{}
        try{peers?.close()}catch{}
        peers=null
      }
    }
    // ---- 这件事不要了 / 恢复。hiddenNotes：正在「已删掉 · 恢复」里的意见，各处读 notes 的地方（Viewer 一处过滤）当它没有，
    // 所以画面上的圈和字、胶片上的环 / 点 / T / 方块、刻度、「意见」里的行在他眼前同时消失，不等后台、不等轮询。
    const hiddenNotes=new Set(),thingWatch=new Set(),trashNow=new Map(),knownNotes=new Map()
    const noteHidden=id=>hiddenNotes.has(id)
    function emitThings(e){thingWatch.forEach(f=>{try{f(e)}catch(err){console.warn('[clapperboard] things',err)}})}
    // e.type: gone（刚删，分身先藏）| settled（后台答应了）| back（恢复了，或没删成补回来了）| purged（过期，真的清了）| sent（条跟着话发出去了）| chips（输入口里的条变了）| peer（同一浏览器里别的页动了这部片）
    function onThings(f){thingWatch.add(f);return ()=>{thingWatch.delete(f)}}
    function useThings(fn,all){
      const [rev,bump]=React.useReducer(n=>n+1,0),ref=useRef(fn)
      ref.current=fn
      useEffect(()=>onThings(e=>{if(e.type==='chips'&&!all)return;bump();ref.current?.(e)}),[])
      return rev
    }
    // 「删掉这件事」，唯一的一条路。手删走到这里时条已经不在了；板上的删（「意见」里的垃圾桶、「还没发」清单）传
    // inComposer：条还在，后台答应了才拿走，后台拒删条不动、分身补回。chips 是 chipList 的项；不在输入口里的意见传
    // {source,r:{kind:'note',film,id},absent:true}。一次传几条是一组：一起消失，一条「已删掉 · 恢复」，一起回来。
    // 例外在这里，不在各功能里：我的拼法、故事只是「不发了」，他的编辑和后台那份待发稿都不动（板上的钮看条在不在，
    // 再按就是重新加入）。发过又追评的意见只退没发的那一轮。后台有一步没成：整组原样补回，条上说一句。
    function forgetThings(sid,chips,{inComposer=false}={}){
      const film=roomsLive.get(sid)||chips[0]?.r?.film
      if(!film||!chips.length)return Promise.resolve()
      if(inComposer)for(const c of chips)if(!c.absent&&!chipFree(sid,c.source))return Promise.reject(chipStuck())
      const items=chips.map(c=>({...thingOf(c),state:'going'})),notes=knownNotes.get(film)||[]
      for(const it of items)if(it.type==='note'){const n=notes.find(x=>x.id===it.id);if(!(n&&noteWentOut(n))){it.hid=true;hiddenNotes.add(it.id)}}
      let batch=trashNow.get(sid)
      if(!batch||batch.busy){batch={sid,film,items:[],work:Promise.resolve(),rev:0};trashNow.set(sid,batch)}
      batch.items.push(...items);batch.rev++;batch.error=null
      emitThings({type:'gone',sid,film,items})
      const mine=batch
      const work=mine.work.then(async()=>{
        try{
          for(const it of items){
            if(it.type!=='note'){it.state='gone';continue}
            try{it.trash=(await post('note.trash',{film,note:it.id,rev:it.chip.r.rev||0})).trash;it.state='gone'}
            catch(e){
              // 其实已经发出去了：不是删得掉的东西，它照「已发」算，别的照常。
              if(e.code==='already_sent'){it.state='sent';if(it.hid)hiddenNotes.delete(it.id);chipSentOut.set(it.source,Date.now())}
              else if(e.code==='stale'){
                // Only this stale chip is his to discard. Never trash or restore the newer draft.
                if(it.hid)hiddenNotes.delete(it.id)
                it.state='stale'
                if(inComposer)mine.error=e
              }
              else if(e.code==='note_not_found')it.state='gone'
              else throw e
            }
          }
          if(inComposer)for(const it of items)if(it.state==='gone'&&!it.chip.absent)dropChip(sid,it.source)
          mine.items=mine.items.filter(it=>it.state!=='sent'&&it.state!=='stale')
          if(mine.items.length)mine.error=null
          if(!mine.items.length&&!mine.error&&trashNow.get(sid)===mine)trashNow.delete(sid)
          emitThings({type:'settled',sid,film,items})
        }catch(e){
          // 没删成：把这一组补回原样，一项一项核。后台放回了、条也读得回来才算补回；有一项没补回（后台没答应，或条插不进）
          // 就留在小条里可再试，话照实说——不说「已放回」。
          const stuck=[]
          for(const it of items){
            let ok=true
            if(it.trash)try{await post('note.restore',{film,trash:it.trash});it.trash=null}catch(err){ok=false}
            if(ok&&it.hid){hiddenNotes.delete(it.id);it.hid=false}
            if(ok&&!inComposer&&!it.chip.absent&&!(await backChip(sid,it.chip))){ok=false;it.state='unplaced'}
            if(!ok)stuck.push(it)
          }
          mine.items=mine.items.filter(it=>!items.includes(it)||stuck.includes(it));mine.rev++
          // 板上删的：条没动过，谁删的谁说一句（它自己的「没成功」），这里不再说第二句。
          if(stuck.length)mine.error=Object.assign(Error('half'),{code:'half'})
          else if(!inComposer)mine.error=e
          else if(!mine.items.length&&trashNow.get(sid)===mine)trashNow.delete(sid)
          emitThings({type:'back',sid,film,items,failed:true})
          if(inComposer)throw e
        }
      })
      mine.work=work.catch(()=>{})
      return work
    }
    // 「恢复」：整件事原样回来（后台的草稿、墙上的勾、设定的锁、灯里的回答、条）。公共的一处，逐项给结果：
    //   ok       回来了，条读回来确认在输入口里（不在输入口里删的那种没有条，也算 ok）
    //   changed  这件事的位置上已经有新的了（同一面墙 / 同一项设定 / 同一道题 / 同一条拼法 / 故事又改过）：整件不恢复，什么都没写
    //   gone     没有可恢复的了（别的页已经删了它，或回收记录过期）：不补条
    //   retry    后台这次没答应（断网、读不到会话）：留在小条里，可再点
    //   unplaced 后台放回了，条没进输入口（发送途中、换了片）：留在小条里，可再放一次；板上它是「没加入」
    // 先看输入口：同一个业务键（chipKey：wall:… / cast:… / recam:… / story:…）上已经有另一条，就是他改选了。再问后台
    // （note.restore 写之前核，冲突回 trash_changed）。我的拼法 / 故事没有后台回收：放回之前用发送前那同一个检查
    // （composer.check）核它还是不是当前这一份。返回 [{source,result}]。
    async function restoreOne(sid,film,it){
      const c=it.chip,key=chipKey(c.r),there=!c.absent&&key&&chipAt(sid,key)
      if(there&&(there.source!==c.source||JSON.stringify({...there.r,label:undefined})!==JSON.stringify({...c.r,label:undefined})))return 'changed'
      if(it.state!=='unplaced'){
        if(it.type==='note'){
          if(!it.trash)return 'gone'
          try{await post('note.restore',{film,trash:it.trash});it.trash=null}
          catch(e){return e.code==='trash_changed'?'changed':e.code==='trash_gone'||e.code==='note_not_found'||e.code==='no_film'?'gone':'retry'}
        }else if(it.type==='cut'||it.type==='story'){
          const r=c.r||{}
          try{await post('composer.check',{film:r.film,id:r.id,kind:it.type,rev:r.rev||0,version:r.version,sig:r.sig})}
          catch(e){return e.code==='stale'?'changed':'retry'}
        }
      }
      if(it.hid){hiddenNotes.delete(it.id);it.hid=false}
      if(c.absent)return 'ok'
      if(await backChip(sid,c))return 'ok'
      it.state='unplaced'
      return 'unplaced'
    }
    async function restoreThings(sid){
      const batch=trashNow.get(sid)
      if(!batch||batch.busy)return []
      batch.busy=true;emitThings({type:'busy',sid,film:batch.film})
      await batch.work
      const {film,items}=batch,out=[]
      for(const it of items){
        let result
        try{result=await restoreOne(sid,film,it)}catch(e){console.warn('[clapperboard] restore',e);result='retry'}
        if((result==='changed'||result==='gone')&&it.hid){hiddenNotes.delete(it.id);it.hid=false}
        // 改选了的那一份回收记录用不上了：图现在就清（新的那条用着的图后台不会删）。
        if(result==='changed'&&it.trash)post('note.purge',{film,trash:it.trash}).catch(()=>{})
        out.push({source:it.source,result,it})
      }
      const left=out.filter(o=>o.result==='retry'||o.result==='unplaced').map(o=>o.it)
      const count=r=>out.filter(o=>o.result===r).length
      const code=count('retry')?'retry':count('unplaced')?'unplaced':count('changed')?'changed':count('gone')?'restore':''
      if(code)trashNow.set(sid,{sid,film,items:left,work:Promise.resolve(),rev:(batch.rev||0)+1,
        error:Object.assign(Error(code),{code,changed:count('changed'),back:count('ok')})})
      else if(trashNow.get(sid)===batch)trashNow.delete(sid)
      emitThings({type:'back',sid,film,items,results:out.map(({source,result})=>({source,result}))})
      return out.map(({source,result})=>({source,result}))
    }
    // 恢复过期：后台才真的清掉图。拼法和故事在后台的那份待发稿不动（他的编辑，换页、刷新都还在；没有条就不会发）。
    async function settleTrash(sid,batch){
      if(trashNow.get(sid)!==batch||batch.busy)return
      trashNow.delete(sid)
      emitThings({type:'purged',sid,film:batch.film,items:batch.items})
      await batch.work
      for(const it of batch.items)if(it.trash)post('note.purge',{film:batch.film,trash:it.trash}).catch(()=>{})
    }
    // 手删刚被认出来：先等一小下再动手——这一下里输入口换了（换片、换绑）、页面在走、或者条又回来了，都不算删。
    function handGone(sid,input,chips){
      setTimeout(()=>{
        if(pageLeaving||!roomsLive.has(sid)||chipInputOf(sid)!==input)return
        const gone=chips.filter(c=>!chipIn(sid,c.source)&&!chipSentOff(c.source))
        if(gone.length)forgetThings(sid,gone).catch(e=>console.warn('[clapperboard] forget',e))
      },80)
    }
    // 小条上的那句话，照实说（纯函数，test/things.test.js 跑它）。code 是这一组现在的状况：
    //   ''（刚删）| changed 已经改选了 | restore 没有可恢复的了 | retry 后台没答应 | unplaced 回来了但条没进输入口 |
    //   half 没删成、也没能全放回 | 其他 没删成，已放回
    function trashWords(code,n,e,t){
      const back=e?.back||0
      if(!code)return n>1?t('已删掉 {n} 条').replace('{n}',n):t('已删掉')
      if(code==='changed')return back?t('恢复了 {n} 条；另有 {m} 条这里已经改选了，没恢复').replace('{n}',back).replace('{m}',e.changed):t('这里已经改选了，没恢复')
      if(code==='restore')return t(back?'其余的恢复了；有的已经不在了':'恢复不了了')
      if(code==='retry')return t('没恢复成')
      if(code==='unplaced')return t('已恢复，但没放进输入口')
      if(code==='half')return t('没删成，也没能放回去')
      return t('没删成，已放回输入口')
    }
    // 「已删掉 · 恢复」：出在输入口正上方（条原来在的地方），约 6 秒，鼠标停着不消失。
    function Trashed({sid,conflict}){
      useThings()
      const batch=trashNow.get(sid),[held,hold]=useState(false),me=useRef(),[at,place]=useState(null)
      const code=batch?.error?.code,retry=code==='retry'||code==='unplaced'||code==='half'
      const key=batch?batch.rev+'/'+batch.items.length+'/'+!!batch.error+'/'+!!batch.busy:''
      // 上一条小条是在鼠标底下没的（点了恢复），收不到离开事件：新的一条从没按住算起；到点时鼠标正停在上面就不收。
      useEffect(()=>{hold(false)},[batch])
      useEffect(()=>{
        if(!batch||held||batch.busy)return
        const timer=setTimeout(()=>{
          if(me.current?.querySelector('.cb-trashed:hover'))return hold(true)
          // 没恢复成 / 没放回的那几项留着可再试：小条不自己收（收了就没有入口了），也不去清后台的回收记录。
          if(retry)return
          if(batch.items.length)settleTrash(sid,batch)
          else if(trashNow.get(sid)===batch){trashNow.delete(sid);emitThings({type:'purged',sid,film:batch.film,items:[]})}
        },batch.items.length?6000:4000)
        return ()=>clearTimeout(timer)
      },[batch,key,held])
      // 贴在输入口正上方、左边对齐。量自己现在落在哪、差多少就挪多少：外面哪一层带 transform（fixed 就不再按窗口算）也对得上。
      useLayoutEffect(()=>{
        const bar=me.current?.firstElementChild
        if(!bar)return
        let el=me.current,box=null
        while(el&&!(box=el.querySelector?.('[data-composer-input]')))el=el.parentElement
        const r=(box?.closest('form')||box?.parentElement||box)?.getBoundingClientRect(),b=bar.getBoundingClientRect()
        if(!r)return
        const dx=Math.round(r.left-b.left),dy=Math.round(r.top-8-b.height-b.top)
        if(dx||dy||!at?.ok)place(p=>({left:(p?.left||0)+dx,top:(p?.top||0)+dy,ok:true}))
      })
      if(!batch&&!conflict)return null
      const n=batch?.items.length||0,changed=code==='stale'||!batch&&conflict
      const say=changed?t('这条在别处改过了'):trashWords(code,n,batch?.error,t)
      const action=(label,onClick)=>h('button',{type:'button',disabled:!!batch?.busy,onClick,onFocus:()=>hold(true),onBlur:()=>hold(false),
        style:{all:'unset',cursor:'pointer',height:'24px',padding:'0 10px',borderRadius:'12px',background:'rgba(255,255,255,.16)',fontWeight:600}},t(label))
      return h('span',{ref:me,style:{display:'contents'}},h('span',{className:'cb-trashed',role:'status','data-cb-trashed':n,
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false),
        style:{position:'fixed',zIndex:40,left:(at?.left||0)+'px',top:(at?.top||0)+'px',display:'inline-flex',alignItems:'center',gap:'10px',
          height:'32px',padding:'0 6px 0 12px',borderRadius:'16px',font:'13px/1 inherit',whiteSpace:'nowrap',color:'#fff',background:'#26262a',
          border:'1px solid rgba(255,255,255,.14)',boxSizing:'border-box',boxShadow:'0 4px 16px rgba(0,0,0,.24)',visibility:at?.ok?'visible':'hidden'}},
        say,changed&&conflict?group(action('用新的',conflict.accept),action('删掉',conflict.remove)):(!batch?.error||retry)&&n>0&&action(code==='unplaced'?'放回输入口':code?'再试一次':'恢复',()=>restoreThings(sid))))
    }
    // ---- 没发的东西按片保存：输入口里没发的字和条，每次变动存到后台（POST composer，后写盖前写），换片、切版本、刷新、
    // 重开地址回来时放回输入口（输入口空着才放；已经发掉、删掉的条不放）。放回之前不存（空的输入口不是「他清空了」）。
    const keepers=new Map()
    // 同一部片开了两页：没发的东西只在一页的输入口里（先有的那页）。后开的那页先问一声（BroadcastChannel），有别的页正拿着
    // 就不往自己的输入口里放——不然同一条会躺在两个输入口里、能被发两遍；它从 GET film 的 composing 知道那些事「还没发」。
    const heldElsewhere=new Set()
    let peers=null
    function openPeers(){try{
      if(peers)return
      peers=new BroadcastChannel('clapperboard-composer')
      peers.onmessage=e=>{
        const m=e.data||{}
        if(m.have&&m.to===tabId)heldElsewhere.add(m.have)
        // 别的页刚删了 / 恢复了 / 发了这部片的东西：这一页马上重读，不等 10 秒那一轮。
        if(m.changed&&m.tab!==tabId)emitThings({type:'peer',film:m.changed})
        if(!m.ask||m.tab===tabId)return
        const input=chipInputOf(sidOfFilm(m.ask))
        if(!input)return
        const x=input.state.getSnapshot()
        if(x.draft||x.occurrences.length)peers?.postMessage({have:m.ask,to:m.tab})
      }
    }catch{}}
    // ---- 没发的东西放在哪（fx-restore 3）
    // · 他在输入口里自己打的字：不进后台。宿主按会话留着自己的那份本地稿；宿主留不住的时候（见 NOTES-ux-core.md 的实测）
    //   由这一页存在浏览器本地（localStorage，键 = 片 + 会话 id：换绑到别的会话就读不到上一个会话的话），每次变动当场写，
    //   发送成功当场清。
    // · 哪几件事在输入口里：后台 composer.json（只有板子自己的条：source / ref / label），别的页靠它知道「还没发」。
    //   写入一次一个、带序号、失败就重试，直到后台答应；跟着话发出去的「要小样 / 拼法 / 故事」条同时报一笔 sent，
    //   后台和本地都记着，之后不管哪份旧稿都不许把它带回输入口。
    const draftBody=s=>({text:s.draft,references:s.occurrences.map(o=>({source:o.source,ref:o.ref,offset:o.offset,length:o.length,label:o.label,clipboardText:o.clipboardText}))})
    const ownChip=isChipXSource
    const ownChips=body=>body.references.filter(r=>ownChip(r.source)).map(r=>({source:r.source,ref:r.ref,...(typeof r.label==='string'?{label:r.label}:{})}))
    const draftKey=(film,sid)=>'cb-draft:'+film+':'+sid
    function localDraft(film,sid){
      try{const d=JSON.parse(localStorage.getItem(draftKey(film,sid))||'null');return d&&typeof d.text==='string'&&Array.isArray(d.references)?d:null}catch{return null}
    }
    // 本地那份稿接下来该是什么（纯函数，test/things.test.js 跑它）。had 现存的那份，tab 这一页：
    //   有内容 → 写，记上是这一页写的；写空（清空了 / 发出去了）→ 只清这一页自己写的那份——同一部片开着两页时，
    //   这一页清空不许把另一页还没发的字从本地抹掉。返回 had 本身 = 不动。
    function localNext(had,body,tab,sending,now){
      if(body&&(body.text||body.references.length))return {...body,tab,...(sending?{sending:now}:{})}
      return had&&had.tab&&had.tab!==tab?had:null
    }
    function keepLocal(film,sid,body,sending){
      try{
        const had=localDraft(film,sid),next=localNext(had,body,tabId,sending,Date.now())
        if(next===had)return
        if(next)localStorage.setItem(draftKey(film,sid),JSON.stringify(next))
        else localStorage.removeItem(draftKey(film,sid))
      }catch{}
    }
    // 刷新、重开之后这一页的记号是新的，存着的那份还记着上一页：没有别的页拿着它（restoreDraft 问过了）时它归这一页，
    // 之后这一页清空 / 发掉才清得掉它（不认领的话，发出去的话会留在本地、下次重开又回到输入口——真窗口实测过）。
    function adoptLocal(film,sid){
      try{const had=localDraft(film,sid);if(had&&had.tab!==tabId)localStorage.setItem(draftKey(film,sid),JSON.stringify({...had,tab:tabId}))}catch{}
    }
    // 别的页把这份稿清掉了（它先写过、又清空或发掉了），而这一页的输入口里还有没发的东西：把这一页的再写回去——
    // 不然这一页不再改字就关掉，重开时字就没了。只在「被清掉」时写，两页都有内容时不抢。
    function draftCleared(e){
      if(!e||e.newValue!=null||!String(e.key||'').startsWith('cb-draft:'))return
      for(const [sid,k] of keepers)if(k.ready&&e.key===draftKey(k.film,sid))try{
        const body=draftBody(k.input.state.getSnapshot())
        if(body.text||body.references.length)keepLocal(k.film,sid,body)
      }catch{}
    }
    // 后台对一次清单写入的回话算什么（纯函数）：'written' 记下了 | 'stale' 没写：同一页更晚的一次已经写了 |
    //   'foreign' 没写：片绑到别的会话了（不重试）| 'retry' 没成，过会儿再来。没写的那两种，这次带去的「已发」不许当成记下了。
    function composerAnswer(ok,status,doc){return ok?(doc&&doc.stale?'stale':'written'):status===409?'foreign':'retry'}
    // 发出去了的、没有意见可对账的条（要小样 / 拼法 / 故事）：本地也记一笔（后台那一笔万一没送到）。
    function sentLocal(film,add){
      try{
        const key='cb-sent:'+film,had=JSON.parse(localStorage.getItem(key)||'[]'),list=Array.isArray(had)?had:[]
        if(!add)return list
        localStorage.setItem(key,JSON.stringify([...new Set([...list,...add])].slice(-100)))
      }catch{}
      return []
    }
    // 后台只有条、没有字的时候（别的浏览器、本地清过）：照条的清单拼一份能放回输入口的稿。纯函数。
    function chipsDoc(chips,block){
      let text=''
      const references=[]
      for(const c of chips||[]){
        const clipboardText=block(c.ref)
        references.push({source:c.source,ref:c.ref,offset:text.length,length:clipboardText.length,label:c.label,clipboardText})
        text+=clipboardText+' '
      }
      return {text,references}
    }
    // 上次离开时存着的那份稿，现在哪些还能回输入口。纯函数（test/things.test.js 跑它）。
    //   doc.sending：离开的时候它正在发送。发没发出去只有意见能对账——里面有意见条、而且每一条在后台都还是草稿，才证明
    //   没发出去、可以放回；否则（已经有意见发掉了，或一条能对账的都没有）整份不放回，免得发过的原话再发一遍。
    //   dead：已经发掉 / 删掉 / 不是当前这一份的条，从稿里摘掉，字和别的条位置跟着挪。
    function draftToRestore(doc,dead,noteDraft){
      if(!doc)return null
      if(doc.sending){
        const notes=doc.references.filter(r=>r.source.startsWith('clapperboard-note:'))
        if(!notes.length||!notes.every(r=>noteDraft(r.source)))return null
      }
      const live=draftWithout(doc,dead)
      return live.text.trim()||live.references.length?live:null
    }
    let draftSeq=0
    function pushChips(sid,chips,leaving){
      const k=keepers.get(sid)
      if(!k)return
      if(chips)k.want={chips,seq:++draftSeq}
      if(!k.want||(k.flying&&!leaving))return
      const want=k.want,tomb=[...(k.tomb||[])]
      k.flying=true
      clearTimeout(k.retry)
      fetch(url('composer'),{method:'POST',headers:{'content-type':'application/json'},keepalive:!!leaving,
        body:JSON.stringify({film:k.film,sid,tab:tabId,seq:want.seq,chips:want.chips,sent:tomb,...(k.moved?{moved:true}:{})})})
        .then(async r=>{
          const answer=composerAnswer(r.ok,r.status,r.ok?await r.json().catch(()=>null):null)
          if(answer==='retry')throw Error('composer '+r.status)
          k.tries=0;if(k.want===want)k.want=null
          // 记下了，这次带去的「已发」才算交到了后台。没写的（stale）换个新序号再送一次；片绑到别的会话了（foreign）不再送，
          // 那几笔留在这一页（浏览器本地 cb-sent 里也有）。
          if(answer==='written')k.tomb=(k.tomb||[]).filter(x=>!tomb.includes(x))
          else if(answer==='stale'&&tomb.length&&!k.want)k.want={chips:want.chips,seq:++draftSeq}
        })
        .catch(()=>{k.tries=(k.tries||0)+1;if(keepers.get(sid)===k)k.retry=setTimeout(()=>pushChips(sid),Math.min(30000,500*2**k.tries))})
        .finally(()=>{k.flying=false;if(k.want&&k.want!==want&&keepers.get(sid)===k)pushChips(sid)})
    }
    function keepDraft(sid,input){
      const k=keepers.get(sid)
      if(!k||!k.ready||k.input!==input||pageLeaving||chipInputOf(sid)!==input)return
      const s=input.state.getSnapshot(),body=draftBody(s)
      // 正在发送：这份稿先标上「在发」。发成了输入口会空（下面清掉）；没发成它原样回来（下面改回普通的一份）；
      // 途中页面走了，回来时照 draftToRestore 判，不直接塞回去。
      if(s.phase==='sending'){if(!k.marked){k.marked=true;keepLocal(k.film,sid,body,true)}return}
      const sig=JSON.stringify(body)
      if(sig===k.last&&!k.marked)return
      k.last=sig;k.marked=false
      keepLocal(k.film,sid,body)
      const chips=ownChips(body),csig=JSON.stringify(chips)
      if(csig!==k.chips||k.tomb?.length){k.chips=csig;pushChips(sid,chips)}
      pendingWatch.forEach(f=>{try{f()}catch{}})
    }
    // 这几条确实发出去了（trackChipSend 判的）：没有意见可对账的那几种记一笔，本地当场、后台跟着下一次写入。
    function draftSent(sid,sources){
      const k=keepers.get(sid),gone=sources.filter(x=>ownChip(x)&&!x.startsWith('clapperboard-note:'))
      if(!gone.length)return
      sentLocal(roomsLive.get(sid)||k?.film,gone)
      if(k){k.tomb=[...(k.tomb||[]),...gone];k.chips=null}
    }
    function flushDraft(sid,leaving){const k=keepers.get(sid);if(k?.want)pushChips(sid,null,leaving)}
    async function restoreDraft(sid,film){
      const input=chipInputOf(sid)
      if(!input||keepers.get(sid)?.input===input)return
      const k={film,input,ready:false,last:'',chips:'[]'}
      keepers.set(sid,k)
      const mine=()=>keepers.get(sid)===k&&chipInputOf(sid)===input
      let free=true,saved=null
      try{
        saved=await request('composer',{film})
        if(!mine())return
        let local=localDraft(film,sid)
        // 升级：旧 composer.json 里的字搬到本地一次。
        // 读回来确认真存进了本地，才告诉后台可以把文件里的字抹掉（moved）；存不进（存储满了 / 被禁用）就留在后台，下次再搬。
        if(!local&&saved.legacy){
          local={text:String(saved.legacy.text||''),references:(saved.legacy.references||[]).filter(r=>ownChip(r.source))}
          keepLocal(film,sid,local)
          k.moved=localDraft(film,sid)?.text===local.text
        }
        // 后台那份清单是别的会话的输入口写的：不拿来填这个会话的输入口。
        const doc=local||(saved.chips?.length&&(!saved.sid||saved.sid===sid)?chipsDoc(saved.chips,ref=>clip(blockOf(parse(ref)))):null)
        if(doc&&peers&&saved.tab!==tabId){
          heldElsewhere.delete(film)
          peers.postMessage({ask:film,tab:tabId})
          await new Promise(r=>setTimeout(r,200))
          if(!mine())return
          free=!heldElsewhere.has(film)
        }
        if(free&&local)adoptLocal(film,sid)
        if(free&&doc){
          const refs=doc.references,dead=new Set([...(saved.sent||[]),...sentLocal(film)].filter(x=>!x.startsWith('clapperboard-note:')))
          let notes=[]
          const studies=refs.filter(r=>r.source.startsWith('clapperboard-study:'))
          if(doc.sending||studies.length||refs.some(r=>r.source.startsWith('clapperboard-note:'))){
            const data=await request('film',{id:film})
            notes=data.notes||[]
            if(studies.length){
              const held=new Set(heldRows(film,sid,Date.now()).map(([key])=>key)),queue=queueText(input.state.getSnapshot())
              for(const r of studies){
                const ref=parse(r.ref)
                if(ref?.film!==film||ref.sid&&ref.sid!==sid||held.has(r.source)||queueHolds(queue,r.source)||data.delivered?.sources?.includes(r.source))dead.add(r.source)
              }
            }
            for(const r of refs){const m=/^clapperboard-note:(.+)$/.exec(r.source);if(m&&notes.find(n=>n.id===m[1])?.state!=='draft')dead.add(r.source)}
          }
          if(refs.some(r=>r.source.startsWith('clapperboard-cut:'))){
            const cut=await request('cut',{film}).catch(()=>null)
            for(const r of refs)if(r.source.startsWith('clapperboard-cut:')&&!(cut?.state==='draft'&&r.source==='clapperboard-cut:'+cut.id))dead.add(r.source)
          }
          if(refs.some(r=>r.source.startsWith('clapperboard-story:'))){
            const story=await request('story',{film}).catch(()=>null)
            for(const r of refs)if(r.source.startsWith('clapperboard-story:')&&!(story?.changes?.state==='draft'&&r.source==='clapperboard-story:'+story.changes.id))dead.add(r.source)
          }
          const live=draftToRestore(doc,dead,source=>notes.find(n=>'clapperboard-note:'+n.id===source)?.state==='draft')
          if(!mine())return
          const now=input.state.getSnapshot()
          if(!live){if(!now.draft&&!now.occurrences.length)keepLocal(film,sid,null)}
          else if(!now.draft&&!now.occurrences.length){
            live.references.forEach(r=>ensureSource(r.source))
            host.conversation.input.requestDraftInitialization(host.sessions.binding(sid),{prompt:live})
          }else if(!now.occurrences.some(o=>ownChip(o.source))){
            // 宿主已经把他打的字放回来了，条没回来：只把条补上，字不动。
            for(const r of live.references)if(ownChip(r.source))try{insertChip(sid,parse(r.ref),r.label)}catch(e){console.warn('[clapperboard] chip back',e)}
          }
        }
      }catch(e){console.warn('[clapperboard] draft back',e)}
      finally{
        // 从这一刻的样子算起。别的页拿着草稿时，这一页空着的输入口不许把它存成「空」；读后台没读成（saved 是 null）
        // 也不许拿这一页的空清单去盖。除此之外把后台的清单对成这一页现在的样子（旧文件里的字也就此抹掉）。
        if(keepers.get(sid)===k){
          try{
            const body=draftBody(input.state.getSnapshot()),chips=ownChips(body)
            k.last=JSON.stringify(body);k.chips=JSON.stringify(chips)
            if(saved&&free&&(saved.legacy&&k.moved||saved.tab!==tabId&&(saved.chips?.length||chips.length)))pushChips(sid,chips)
          }catch{}
          k.ready=true;trackChipSend(sid,input)
        }
      }
    }
    // Room 用：这部片的板子在（roomsLive），输入口一到就把存着的放回去，走的时候把最后一笔存掉。
    function useDraftKeep(sid,film){
      useEffect(()=>{
        if(!sid)return
        roomsLive.set(sid,film)
        const go=()=>{restoreDraft(sid,film)}
        let untie=null
        chipAwake.add(go);go()
        try{untie=host.sessions.retainInfo?.(sid)?.subscribe?.(go)||null}catch{}
        return ()=>{chipAwake.delete(go);untie?.();flushDraft(sid,true);keepers.delete(sid);if(roomsLive.get(sid)===film)roomsLive.delete(sid)}
      },[sid,film])
    }
    // 后台的新回话到了（Room 每次拉 film）：输入口里指着「已经没有 / 已经发掉」的意见的条跟着走（别的页删了、发了）。
    // 只动这次请求发出之前就在输入口里的条（后来才加的，这份回话还不认识它）。对上账的不用再记「刚发出」。
    const knownVersions=new Map()
    // 输入口里哪几条「要小样 / 拼法 / 故事」导演其实已经收到了（后台在他的会话里读到了：GET film 的 delivered）。纯函数。
    // 同一个会话开着两页时，宿主会把整份草稿连条一起带进第二页；一页发了，另一页那条还在，再按发送就是同一个要求发两遍
    //（导演白出一轮小样）。意见条有后台的状态可对（下面），这三种只有这份凭据。只判这次请求发出之前就在的条。
    function deliveredHere(sources,delivered,born,asked){
      const went=new Set(delivered?.sources||[])
      return sources.filter(x=>/^clapperboard-(ask|cut|story|study):/.test(x)&&went.has(x)&&born(x)<asked)
    }
    function syncChips(sid,film,data,asked){
      knownVersions.set(film,data.versions||[])
      const notes=data?.notes||[]
      const before=knownNotes.get(film)
      knownNotes.set(film,notes)
      if(sid)settleSends(sid,{notes,asked,delivered:data.delivered,working:!!data.film?.work})
      for(const [source] of chipSentOut){const m=/^clapperboard-note:(.+)$/.exec(source),n=m&&notes.find(x=>x.id===m[1]);if(n&&n.state!=='draft')chipSentOut.delete(source)}
      if(!sid)return
      for(const c of chipList(sid)){
        const m=/^clapperboard-note:(.+)$/.exec(c.source)
        if(!m||c.r?.film!==film||!(chipBorn.get(c.source)<asked)||hiddenNotes.has(m[1]))continue
        const n=notes.find(x=>x.id===m[1])
        if(/^(cast|wall):/.test(c.r?.key||'')&&(!n||n.state==='draft')&&typeof syncBoardChoice==='function'){syncBoardChoice(sid,c,notes);continue}
        if(n?.rev!==before?.find(x=>x.id===m[1])?.rev)emitThings({type:'revision',sid,film})
        if(!n||n.state!=='draft')try{dropChip(sid,c.source)}catch{}
      }
      // 已经到导演手里的条：从这一页的输入口拿走（程序拿走，不是手删：不进「已删掉」），各处照「已发」显示，
      // 也记一笔，之后哪份旧稿都不再把它带回来。发送途中拿不动的（dropChip 回 false）下一次回话再来。
      const went=deliveredHere(chipList(sid).map(c=>c.source),data.delivered,x=>chipBorn.get(x),asked).filter(x=>{try{return dropChip(sid,x)}catch{return false}})
      if(went.length){
        for(const x of went)chipSentOut.set(x,Date.now())
        draftSent(sid,went);emitThings({type:'sent',sid,film,sources:went})
      }
    }
    // ---- 公共口子（下一批 ux-turn 的「你有 N 条还没发给导演」清单用；别的功能想知道一件事的状态也只问这里）
    // pending(filmId) → [{key,kind,say,see,remove}]：这部片现在在输入口里、还没发的每件事。key 是条的 source（稳定）；
    //   kind 见 thingOf；say 一句话（条上的字）；see 缩图地址（没有是 ''）；remove() 删掉这件事——和手删同一条路
    //   （各处分身同时消失，出「已删掉 · 恢复」，返回 Promise，后台拒删会 reject、什么都没动）。片子的板子不在这一页上时返回 []。
    // pendingWords(filmId) → 输入口里他自己打的、还没发的字（去掉条之后；没有是 ''）。
    // onPending(fn) → 退订函数：清单或那段字可能变了（条进出、发出、删、恢复、打字）就叫 fn()，不带参数，自己再调 pending。
    // removeThing(filmId,key) → 同 remove()。
    // undoThing / useOfferKept → 板上原位的「撤销」（见下）。
    // thingLive(sid,{source} | {key}) → 板上某一处刚「记下」的那件事，现在真到哪了（原位那句话、能不能撤，都从这里现算，
    // 不记在各处自己的状态里）：'unsent' 条在输入口里 | 'queued' 宿主收下了、排在导演手头这件事后面 | 'sent' 到了 |
    // '' 不在了（手删了、撤下了、从没加过）。key 是条的业务键（wall:… / cast:… / final:…），source 是条的名字。
    // 纯读；要跟着变就用 19-said.js 的 useThingLive。
    function thingLive(sid,what){
      const c=sid&&what?.key?chipAt(sid,what.key):null,source=c?.source||what?.source||''
      if(c||sid&&source&&chipIn(sid,source))return 'unsent'
      return source?chipWent(source):''
    }
    // thingState(sid,note,composing) → 一条意见现在是 'out' 没加入 | 'unsent' 还没发 | 'queued' 宿主收下了、排在导演手头这件事后面 |
    //   'sent' 已发 | 'fixed' 改好了。
    //   composing 是 GET film 回包里的 composing（别的页的输入口里有它也算「还没发」，不许当成没加入再加一遍）；
    //   刚跟着话发出去、后台还没对上账的也是 'sent'。
    const pendingWatch=new Set()
    const sidOfFilm=filmId=>{for(const [sid,film] of roomsLive)if(film===filmId)return sid;return null}
    function pending(filmId){
      const sid=sidOfFilm(filmId)
      if(!sid)return []
      return chipList(sid).filter(c=>!c.r?.film||c.r.film===filmId).map(c=>{
        const x=thingOf(c),see=c.r?.see?.[0]
        return {key:c.source,kind:x.kind,say:String((c.r?.retext&&c.r.label)||c.label||c.r?.words||c.r?.say||''),see:see?new URL('api/clapperboard.'+see,document.baseURI).href:'',
          remove:()=>forgetThings(sid,[c],{inComposer:true})}
      })
    }
    function pendingWords(filmId){
      const input=chipInputOf(sidOfFilm(filmId))
      if(!input)return ''
      const s=input.state.getSnapshot()
      return draftWithout({text:s.draft,references:s.occurrences},new Set(s.occurrences.map(o=>o.source))).text.trim()
    }
    function onPending(fn){pendingWatch.add(fn);return ()=>{pendingWatch.delete(fn)}}
    function removeThing(filmId,key){
      const sid=sidOfFilm(filmId),c=sid&&chipAt(sid,key)
      return c?forgetThings(sid,[c],{inComposer:true}):Promise.resolve()
    }
    // ---- 板上原位的「撤销」（刚加入的那件事旁边那颗，约 5 秒）。offer 是各功能交给板子的那个对象；它放进输入口的那一条
    // 记在 offer.source（条的名字）；圈和灯里的回答从 offer.note 认。不带 source 的撤销不是「把这件事整件拿掉」
    // （改回上一步、拿回扔掉的圈、收起的片），照旧走它自己的 act。
    function offerSource(o){return o?.source||(o?.note&&(o.kind==='note'||o.kind==='pick')?'clapperboard-note:'+o.note:'')}
    // undoThing(sid,film,offer) → 按「撤销」= 和「意见」里的垃圾桶、输入口手删同一件事、同一条路（forgetThings）：各处分身
    // 同时消失，出「已删掉 · 恢复」。返回 Promise；返回 null = 这颗撤销不归这里（调用方走自己的 act）。
    // offer.absent：这件事不带条（回看点），照样进回收（要 offer.rev）。
    function undoThing(sid,film,o){
      const source=offerSource(o)
      if(!sid||!source)return null
      const c=chipList(sid).find(x=>x.source===source)
      if(c)return forgetThings(sid,[c],{inComposer:true})
      const m=/^clapperboard-note:(.+)$/.exec(source)
      return o.absent&&m?forgetThings(sid,[{source,r:{kind:'note',film,id:m[1],rev:o.rev||0},absent:true}]):null
    }
    // offerKept(kept,offer,e,chipThere) → 恢复之后「撤销」也回来，和刚加入时一样。纯函数（test/things.test.js 跑它）：
    //   这件事被拿掉（gone，不管从哪儿拿的）→ 把它的撤销收着、从板上撤下；它原样回来（back，逐项结果是 ok；没有逐项结果的是
    //   没删成补回来的，看条在不在）→ 再给一次（新的 id：它的 5 秒从头算）；过期清掉了（purged）→ 不留。
    //   kept 是收着的 {offer,source} 或 null；返回 {kept, drop 要不要把现在这颗撤下, give 要再给出的 offer 或 null}。
    function offerKept(kept,offer,e,chipThere,now){
      const has=source=>!!source&&(e.items||[]).some(it=>it.source===source)
      if(e.type==='gone'){const source=offerSource(offer);return has(source)?{kept:{offer,source},drop:true,give:null}:{kept,drop:false,give:null}}
      if(!kept||!has(kept.source))return {kept,drop:false,give:null}
      if(e.type==='purged')return {kept:null,drop:false,give:null}
      if(e.type!=='back')return {kept,drop:false,give:null}
      const r=e.results?e.results.find(x=>x.source===kept.source)?.result:kept.offer.absent||chipThere(kept.source)?'ok':''
      // 没恢复成 / 没放回输入口的还留在小条里可再试：撤销接着收着。
      if(r==='retry'||r==='unplaced')return {kept,drop:false,give:null}
      return {kept:null,drop:false,give:r==='ok'?{...kept.offer,id:String(kept.offer.id).split('~')[0]+'~'+now}:null}
    }
    function useOfferKept(sid,film,offer,setOffer){
      const kept=useRef(null),cur=useRef(offer)
      cur.current=offer
      useThings(e=>{
        if(e.film!==film)return
        const o=cur.current,next=offerKept(kept.current,o,e,source=>chipIn(sid,source),Date.now())
        kept.current=next.kept
        if(next.drop)setOffer(x=>x===o?null:x)
        if(next.give)setOffer(x=>x||next.give)
      })
    }
    function thingState(sid,n,composing){
      if(!n)return 'out'
      const source='clapperboard-note:'+n.id
      if(n.state!=='draft')return n.answer?.verdict==='fixed'?'fixed':'sent'
      if(chipSentOff(source))return chipWent(source)||'sent'
      if(sid&&chipIn(sid,source))return 'unsent'
      if(composing&&composing.tab!==tabId&&(composing.sources||[]).includes(source))return 'unsent'
      return 'out'
    }
    // In under its key, in place of the one there.
    function putChip(sid,key,r,label){
      if(!sid)throw chipStuck()
      const c=chipAt(sid,key)
      if(c&&c.source!==chipName(r)&&!dropChip(sid,c.source))throw chipStuck()
      insertChip(sid,{...r,key},label)
    }
    // 撤回 everywhere: the chip comes out first (or nothing starts), then the host; the host failing puts the chip back, so the
    // picture and the composer never tell two stories. `fn` gets what came out; its answer is returned.
    async function withdraw(sid,key,fn){
      const c=sid?takeChip(sid,key):null
      try{return await fn(c)}catch(e){backChip(sid,c);throw e}
    }
    // A change to the thing behind a chip, the same way: the old chip out, the host, then the new chip (what `fn` returns,
    // {r,label}, or none) in its place. Kept by the host but not let into the composer: the board stays as the host has it
    // and `fail` tells him the chip is missing.
    async function swapChip(sid,key,fn,fail){
      const next=await withdraw(sid,key,fn)
      if(next&&sid)try{putChip(sid,key,next.r,next.label)}catch(e){if(fail)fail(e);else throw e}
      return next
    }
    // A chip went in: the board brings the director's column out if it is folded, a closed drawer or behind 放大, so he
    // sees where it went. Each board registers how (Room); no feature has to remember to.
    const revealers=new Map()
    function revealChat(sid){revealers.get(sid)?.forEach(f=>{try{f()}catch(e){console.warn('[clapperboard] reveal',e)}})}
    // Chips seen going out: a message he sent shows our block again (textRule below). Only that counts as sent; a chip he
    // deleted by hand was never asked.
    const chipsSent=new Set(),sentWatch=new Set()
    const chipSent=source=>chipsSent.has(source)
    function onChipSent(f){sentWatch.add(f);return ()=>{sentWatch.delete(f)}}
    // A stored note as a chip: where it is in plain words, his words, and the picture he circled. A follow-up is where he
    // circled it this time: its own shot (Host keeps one per follow-up), the note's only when it has none.
    function noteRef(film,n,{caption,fps,size}){
      const last=n.thread?.findLastIndex(m=>m.by==='owner')??-1
      const m=last<0?n:n.thread[last],f=m.frame??n.frame,version=m.version||n.version
      const shot=(m.shot?.id!=null&&m.shot.id!==''?m.shot:n.shot)?.id
      return {kind:'note',film,id:n.id,rev:n.rev||0,version,shot,caption:caption||'',at:Number.isFinite(f)?time(f/fps):'',
        where:near(m.strokes||[],size),words:String(m.comment??m.text??'').trim(),img:m.imagePath||'',
        see:[m.image?rel('image',{film,note:n.id,...(last<0?{}:{n:last})}):shot!=null&&rel('thumb',{film,version,shot})].filter(Boolean)}
    }
    function Composer({sessionId,inputActions}){
      const [chips,set]=useState([])
      // 第一次有东西进了输入口还没发：说一次（17-guide.js，键 first-pending，指着输入口里那一条）。
      // 「已删掉 · 恢复」在的时候不说（两样都贴在输入口上方，会盖住）。
      useThings()
      const anyChip=chips.length>0&&!trashNow.has(sessionId)
      useEffect(()=>anyChip?firstTime('first-pending',page=>page.querySelector('[data-composer-input] [data-composer-chip]'),
        t('记下了，还没发给导演。想好了按右下角的发送。')):undefined,[anyChip])
      useLayoutEffect(()=>{
        editors.set(sessionId,inputActions)
        return ()=>{if(editors.get(sessionId)===inputActions)editors.delete(sessionId)}
      },[sessionId,inputActions])
      useLayoutEffect(()=>{
        let input
        try{input=host.conversation.input.for(host.sessions.binding(sessionId).ctx)}catch{return}
        function read(){
          const list=input.state.getSnapshot().occurrences.filter(o=>o.source.startsWith('clapperboard-')&&o.source!==legacy)
          list.forEach(o=>ensureSource(o.source))
          set(prev=>prev.length===list.length&&prev.every((o,i)=>o.source===list[i].source&&o.ref===list[i].ref)?prev:list)
        }
        read()
        return input.state.subscribe(read)
      },[sessionId])
      // The × on one of our chips: only the 16×16 box at its leading cell (where the × is drawn) counts; pointerdown
      // is held off the editor so the caret/selection does not move, and the click rides dropChip with the chip element
      // (so it can find the span even when a host quote is in the draft). What follows is the composer's own change,
      // exactly what a Backspace removal leaves behind.
      useEffect(()=>{
        function targetOf(e){
          const t=e.target instanceof Element?e.target:null,chip=t?.closest?.('[data-composer-chip]')
          if(!chip)return null
          const source=chip.getAttribute('data-composer-chip')
          if(!isChipXSource(source))return null
          const inner=chip.firstElementChild
          return inner instanceof Element&&chipXHit(inner.getBoundingClientRect(),e.clientX,e.clientY)?{chip,source}:null
        }
        function down(e){if(targetOf(e)){e.preventDefault();e.stopPropagation()}}
        function click(e){const hit=targetOf(e);if(!hit)return;e.preventDefault();e.stopPropagation();try{dropChip(sessionId,hit.source,hit.chip)}catch(err){console.warn('[clapperboard] chip x',err)}}
        // 退格一下就删（见 chipBeforeCaret）：宿主照常吃掉条后面那个空格，这里紧跟着把条拿走——和点 × 同一条路。
        function key(e){
          const chip=chipBeforeCaret(e,document.getSelection())
          if(!chip||!chip.closest?.('[data-composer-input]'))return
          const source=chip.getAttribute('data-composer-chip')
          setTimeout(()=>{try{if(chip.isConnected)dropChip(sessionId,source,chip)}catch(err){console.warn('[clapperboard] chip backspace',err)}},0)
        }
        document.addEventListener('pointerdown',down,true)
        document.addEventListener('click',click,true)
        document.addEventListener('keydown',key,true)
        return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true)}
      },[sessionId])
      const conflicts=chips.map(o=>{
        const r=parse(o.ref),n=knownNotes.get(r?.film)?.find(n=>n.id===r.id)
        const board=choiceConflicts.get(o.source)
        if(board)return {accept:async()=>{
          await post('composer.check',{film:r.film,kind:'note',id:board.r.id,rev:board.r.rev||0})
          if(chipAt(sessionId,r.key)?.source!==o.source)return
          putChip(sessionId,board.key,board.r,board.label);choiceConflicts.delete(o.source)
        },remove:()=>dropChip(sessionId,o.source)}
        if(n?.state!=='draft'||(n.rev||0)<(r.rev||0))return null
        if((n.rev||0)===(r.rev||0)&&(!r.final||n.decision?.final===r.version)&&
            (!r.retext||r.words==='『'+n.text?.from+'』→『'+n.text?.to+'』'))return null
        async function accept(){
          const follow=n.thread?.at(-1)?.by==='owner'
          const v=knownVersions.get(r.film)?.find(v=>v.label===(n.thread?.at(-1)?.version||n.version))
          if(!v)return
          if(!follow&&n.decision?.id){
            const fresh=await rebuiltAnswer(r.film,n,v)
            return insertChip(sessionId,fresh.r,fresh.label)
          }
          if(!follow&&n.kind==='text'){
            const {shots}=await request('shots',{film:r.film,version:n.version})
            const shot=shots.find(s=>s.id===n.shot.id)
            const next=retextRef(r.film,n,shot,v)
            if(!chipAt(sessionId,o.source))return
            return insertChip(sessionId,{...next,key:r.key},noteName(n,[shot],v.fps,t))
          }
          const next=follow?noteRef(r.film,n,{caption:'',fps:v.fps,size:v.size}):
            {kind:'note',id:n.id,film:r.film,rev:n.rev,version:n.version,final:stamp(v.at)}
          insertChip(sessionId,{...next,key:r.key},follow?next.words:r.label)
        }
        return {accept,remove:()=>dropChip(sessionId,o.source)}
      })
      return group(chips.length?h('style',null,chips.map(o=>chipCss(o.source,parse(o.ref))).join('\n')):null,h(Trashed,{sid:sessionId,conflict:conflicts.find(Boolean)}))
    }
    // Sent messages: our blocks read as the same chips again, the ids never show.
    let blockMemo={text:null,out:[]}
    function blocks(text){
      if(blockMemo.text===text)return blockMemo.out
      const out=[],gap=/\n{2,}/g
      let start=0,m
      function take(s,e){
        const body=text.slice(s,e),end=body.match(/\nclapperboard-(note|cut|ask|story|study):([A-Za-z0-9._-]+)(?:@\d+)?[ \t]*$/)
        if(!end)return
        // Sent messages keep the filename for their own round (notes/<id>.<n>.jpg).
        // Only pass the index to the image route, never the filesystem path.
        const image=body.match(/\n(?:带圈图|改后的画面) ([^\n]+)/)?.[1]
        const round=image?.split(/[/\\]/).pop().match(/^(.+)\.(\d+)\.jpg$/)
        out.push({start:s,end:e,kind:end[1],id:end[2],head:body.slice(0,body.indexOf('\n')),
          image:!!image,index:round?.[1]===end[2]?Number(round[2]):undefined})
        const source='clapperboard-'+end[1]+':'+end[2]
        // 「对话里出现过这条」是它到了导演手里的凭据——但宿主的队列条也用这条规则画排着的那段话。刚被宿主收下、还没离开
        // 队列的（chipAccepted 里没有 leftAt 的）不算；它离开队列之后对话里再画出来才算（真窗口实测过这个误认）。
        if(!chipsSent.has(source)&&!sentUnproven(chipAccepted.get(source))){chipsSent.add(source);setTimeout(()=>sentWatch.forEach(f=>f(source)))}
      }
      while((m=gap.exec(text))){take(start,m.index);start=m.index+m[0].length}
      take(start,text.length)
      blockMemo={text,out}
      return out
    }
    const textRule={id:'clapperboard',order:-15,match(text,from){
      for(const b of blocks(text)){
        const pre=text.slice(0,b.start).match(/\n+$/),post=text.slice(b.end).match(/^\n+/)
        const options=[pre&&b.start-pre[0].length>0?{id:'text',start:b.start-pre[0].length,end:b.start,data:{text:pre[0],display:' '}}:null,
          {id:'clapperboard',start:b.start,end:b.end,data:{kind:b.kind,id:b.id,head:b.head,image:b.image,index:b.index}},
          post&&b.end+post[0].length<text.length?{id:'text',start:b.end,end:b.end+post[0].length,data:{text:post[0],display:' '}}:null]
        for(const c of options)if(c&&c.start>=from)return c
      }
      return undefined
    }}
    function SentChip({node,sessionId}){
      const films=useFilms(),[bad,broken]=useState(false)
      const {kind,id,head='',image,index}=node.data||{}
      const i=head.indexOf('）：'),j=head.indexOf('：')
      const label=head.startsWith('改字（')?t('改字'):kind==='ask'?head.split('（')[0]:i>=0?head.slice(i+2):j>=0?head.slice(j+1):head.split('（')[0]
      const film=films?.find(f=>sidOf(f)===sessionId),ask=kind==='ask'&&/镜头 ([^，；）]+)，版本 ([^，；）]+)/.exec(head)
      const src=!film||bad?null:kind==='note'&&image!==false?url('image',{film:film.id,note:id,...(index!=null?{n:index}:{})}):ask?thumb(film.id,ask[2],ask[1]):null
      return h('span',{title:label,style:{display:'inline-flex',alignItems:'center',gap:4,maxWidth:'min(280px,100%)',minWidth:0,boxSizing:'border-box',padding:'0 4px',verticalAlign:'bottom',
        color:'var(--dsw-alias-state-business-primary)'}},
        src?h('img',{src,alt:'',onError:()=>broken(true),style:{width:32,height:18,objectFit:'cover',borderRadius:4,flex:'none',
          background:'var(--dsw-alias-bg-presentation-stage)'}}):h('span',{'aria-hidden':true},'@'),
        h('span',{style:{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0}},label))
    }
    function FixedChat(props){return props.renderSlot('conversation.session',{view:'chat'})}
    let welcomeSid
    function Welcome(){
      return div('cb-welcome',h(Wordmark,{act:()=>{try{host.conversation.input.for(host.sessions.binding(welcomeSid).ctx).focus()}catch{}}}))
    }
    function ChatBody({sessionId,useSession,useConversation,useSessions,renderFactorySlot}){
      const session=useSession(s=>s)
      const active=useConversation(s=>s.activeTargets.size>0)||(!session.blank&&!session.awaitingFirstTurn)||session.running
      const blank=useSessions(s=>s.byId[sessionId]?.blank)
      const settling=!active&&!session.promptAttempted&&session.openState==='loading'&&blank!==true
      const hero=!active&&!session.promptAttempted&&(session.openState==='open'||blank===true)
      // Before the first word the column is ours: the host's own greeting (its mark, headline, badge and workspace
      // picker) stays off, and the name stands over the input instead.
      welcomeSid=sessionId
      return h(ChatSkin,{sessionId,hero},renderFactorySlot('conversation.content',{variant:'embedded',phase:settling?'settling':hero?'hero':'active',hero:false,
        onWorkspaceSelected:async()=>{}},{slots:{views:hero?Welcome:FixedChat}}))
    }
    // A film can reach the shelf before its exact conversation reaches the host catalog.
    // Re-read the catalog once, never substitute the selected chat or create another one.
    function holdDirector(sessions,sid,show,failed){
      let disposed=false,ref
      function connect(retry){
        if(disposed)return
        try{ref=sessions.retain(sid,{source:'clapperboard',facets:{conversation:true}})}
        catch{
          if(!retry){failed();return}
          Promise.resolve().then(()=>!disposed&&sessions.refresh()).then(()=>connect(false),()=>{if(!disposed)failed()})
          return
        }
        show(ref)
      }
      connect(true)
      return ()=>{disposed=true;ref?.release()}
    }
    function Director({sid,SessionProvider,renderSlot,focus}){
      const [session,set]=useState(),[attempt,retry]=useState(0)
      useEffect(()=>{
        const drop=holdDirector(host.sessions,sid,ref=>{set(ref);wakeChipInput()},()=>set(null))
        return ()=>{drop();wakeChipInput()}
      },[sid,attempt])
      useEffect(()=>{
        if(session&&focus){
          const frame=requestAnimationFrame(()=>{try{host.conversation.input.for(host.sessions.binding(sid).ctx).focus()}catch{}})
          return ()=>cancelAnimationFrame(frame)
        }
      },[session,focus])
      if(session===null)return div('cb-blank',span('',t('没连上这部片的导演，仍可看片和直接改。')),btn(t('重新连接'),()=>{set(undefined);retry(n=>n+1)},'cb-primary'))
      return session&&h(SessionProvider,{session},renderSlot('clapperboard.chat',{}))
    }
    function Bind({film,done,inline=false}){
      const {data,error,reload}=useLoad('sessions',{})
      const [q,query]=useState(''),[issue,fail]=useState(),[busy,wait]=useState(false),[list,show]=useState(!inline)
      async function select(session){
        if(busy)return
        wait(true);fail()
        try{
          await post(session?'film.update':'film.director',{film:film.id,session,expectedSession:null})
          await refreshList();done(true)
        }catch(e){
          if(e.code==='stale'){await refreshList();done(true)}else{wait(false);fail(e)}
        }
      }
      const create=btn(group(icon('add'),t(busy?'连接中…':'新建导演会话')),()=>select(),'cb-primary',{disabled:busy})
      if(!list)return div('cb-no-director',chatGlyph(),h('strong',null,t('还没有导演会话')),create,
        btn(t('选择已有会话'),()=>{fail();show(true)},'cb-ref-action',{disabled:busy}),failure(issue))
      const matches=data?.sessions.filter(s=>match(nameOf(s),q)),empty=matches&&!matches.some(s=>!s.takenBy)
      return div('cb-bind',h(Finder,{label:'找会话',q,set:x=>x!==null?query(x):!busy&&(inline?show(false):done())}),
        empty&&div('cb-bind-empty',t(q&&!matches.length?'没有匹配的会话':'没有可用的会话')),
        (!inline||empty)&&create,failure(issue||error,issue?null:reload),matches?.map(s=>s.takenBy?
          // A conversation already directing another film stays in the list, greyed, with that film's name.
          btn(span('cb-takeninfo',cut(nameOf(s)),span('cb-taken',t('《{f}》的导演').replace('{f}',s.takenBy))),null,'cb-takenrow',{key:s.id,disabled:true}):
          btn(cut(nameOf(s)),()=>select(s.id),'',{key:s.id,disabled:busy})))
    }
    // A film before its first cut: the stage it will play on, empty; its controls are there but dimmed and off.
    function Void({film,home,talk,end,more,board,desk,setDesk}){
      const close=()=>setDesk(null),ready=()=>{close();refreshList();emitThings({type:'peer',film:film.id})}
      const tools=div(board?'cb-tools':'cb-create',btn(t('拆参考试拍'),()=>setDesk('study'),'cb-series-open',{'data-tip':t('选视频，再用自己的图片试拍')}),btn(t('一张图做短片'),()=>setDesk('studio'),'cb-series-open'))
      const off={disabled:true},why=s=>({disabled:true,'data-tip':t(s)})
      return h('section',{className:'cb-view cb-void'},
        div('cb-head',home,cut(film.title),more,span('cb-grow'),h('span',{className:'cb-lamp','data-tip':t('导演有话时，这盏灯会亮'),'data-tip-at':'left'},h(LampIcon,{lit:false})),end),
        board,board&&h(TurnLine,{film,sid:sidOf(film),over:true,showChat:talk}),div('cb-screen',div('cb-empty',h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),
            h('svg',{viewBox:'0 0 776 436','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.2},
              h('circle',{cx:388,cy:218,r:130}),h('circle',{cx:388,cy:218,r:102}),h('path',{d:'M213 218H563M388 60V376'})),
            !board&&tools,h(VoidSay,{film})),
          !board&&talk&&div('cb-tools',btn(t('跟导演说想拍什么'),talk,'cb-ref-open'))),
        div('cb-desk',board&&tools,!board&&div('cb-strip',div('cb-film off',div('cb-reel',h('i',{className:'cb-playhead',style:{left:'0px'}}))),div('cb-cap')),
          !board&&div('cb-transport',span('cb-clock',time(0),span('cb-total',' / '+time(0))),
            div('cb-deck',tool('left','上一个镜头',null,off),btn(h(PlayIcon,{playing:false}),null,'cb-play',{...why('等第一版片子出来就能放'),'data-tip-at':'up','aria-label':t('播放')}),tool('right','下一个镜头',null,off)),
            div('cb-util',tool('volume','静音',null,off),tool('expand','放大',null,off)))),
        desk==='study'&&h(ReferenceDesk,{id:film.id,sid:sidOf(film),connect:talk,close,ready}),
        desk==='studio'&&h(SeriesStudio,{id:film.id,close,ready}))
    }
    // A film poll that comes back the same keeps the value it had (no redraw). What hangs under the board still asks
    // Host whether it changed: each Room tells the parts under its own Viewer, through this. The empty stage has no
    // provider and polls its own row every 6 s.
    const FilmPoll=React.createContext(null)
    function useFilmPoll(fn){
      const hub=React.useContext(FilmPoll),ref=useRef(fn)
      ref.current=fn
      useEffect(()=>{
        if(!hub)return
        const tick=()=>ref.current()
        hub.fns.add(tick)
        return ()=>hub.fns.delete(tick)
      },[hub])
    }
    function Room({film,back,slot,shell}){
      const [data,set]=useState(),[error,fail]=useState(),[chat,talk]=useState(false),[binding,bind]=useState(false)
      const [wide,expand]=useState(false),[focus,aim]=useState(film.latest||shell?.narrow?0:1)
      // If the director delivers a first cut while a local desk is open, keep the editor mounted until it closes.
      const [desk,setDesk]=useState(null)
      const room=useRef(),ticket=useRef(0),id=film.id,sid=sidOf(data?.film||film)
      const shown=useRef(null),hub=useRef(null)
      if(!hub.current)hub.current={fns:new Set()}
      // 条的去留在这里订一次（没有版本的空片也订得上）；没发的字和条按片存、回来放回（useDraftKeep）。
      useChipRev(sid)
      useDraftKeep(sid,id)
      async function pull(quiet){
        const token=++ticket.current,asked=Date.now()
        try{
          const next=await request('film',{id})
          if(token!==ticket.current)return
          syncChips(sidOf(next.film)||sid,id,next,asked)
          const same=!!quiet&&shown.current&&shown.current.id===id&&pollSame(shown.current.data,next)
          fail()
          if(!same){shown.current={id,data:next};set(next)}
          // Every answer (changed or not) sends the parts under the Viewer to ask after their own piece of the film:
          // inbox, cards, story and cut each keep what they show when their answer is the same, so only a real change
          // redraws. This replaces the old `useEffect(..., [data])` loads that needed a new data object every poll.
          hub.current.fns.forEach(fn=>fn())
        }catch(e){if(token===ticket.current)fail(e)}
      }
      function refresh(){return pull(false)}
      // 他自己这一页删了、恢复了、发了：马上问后台，不等 10 秒那一轮（发出的那条要后台对账，隔一下再问一次）。
      useThings(e=>{
        if(e.film!==id||e.type==='gone'||e.type==='busy')return
        pull(false);refreshList()
        if(e.type!=='peer'&&e.type!=='chips')try{peers?.postMessage({changed:id,tab:tabId})}catch{}
        if(e.type==='sent')setTimeout(()=>{if(roomsLive.get(sid)===id)pull(false)},1500)
      })
      useEffect(()=>{
        shown.current=null
        pull(false)
        const timer=setInterval(()=>{if(!document.hidden&&room.current?.offsetWidth)pull(true)},10000)
        return ()=>clearInterval(timer)
      },[id])
      function showChat(){
        if((room.current.closest('.cb-page')||room.current).clientWidth<768)room.current.querySelectorAll('.cb-board video').forEach(v=>v.pause())
        talk(true);aim(n=>n+1);expand(false);shell?.showChat()
      }
      // A chip went in from this board (any feature): the director's column comes out if it is folded, a closed drawer or
      // behind 放大. Where the board and the director take turns (under 768) the board stays: he is in the middle of it.
      const reveal=useRef()
      reveal.current=()=>{expand(false);shell?.showChat()}
      useEffect(()=>{
        if(!sid)return
        const f=()=>reveal.current?.(),set=revealers.get(sid)||new Set()
        set.add(f);revealers.set(sid,set)
        return ()=>{set.delete(f);if(!set.size&&revealers.get(sid)===set)revealers.delete(sid)}
      },[sid])
      const embedded=!!slot&&!!(sid||shell)
      // In the page the films rail's switch stands where the way back used to be.
      const home=shell?shell.bar.rail:back&&tool('back','片库',back)
      return h('div',{ref:room,className:'cb-room'+(embedded?' split':'')+(chat?' talking':'')+(wide?' wide':'')},
        embedded&&div('cb-tabs',home,btn(t('板子'),()=>talk(false),chat?'':'cb-on'),btn(t('对话'),showChat,chat?'cb-on':'')),
        div('cb-board',failure(error,refresh),
          !desk&&data?.versions.length?h(FilmPoll.Provider,{value:hub.current},h(Viewer,{data,refresh,sid,back,bar:shell?.bar,wide,expand,showChat:embedded?showChat:null})):
            desk||!film.latest?h(StoryVoid,{desk,setDesk,film,home,end:embedded&&shell?.bar.chat,talk:embedded?showChat:sid?()=>{try{host.conversation.input.for(host.sessions.binding(sid).ctx).focus()}catch{}}:()=>bind(true)}):group(div('cb-head',home),div('cb-blank')),
          !sid&&!shell&&btn(t('找导演'),()=>bind(true),'cb-bind-btn'),
          binding&&h(Bind,{film,done:()=>{bind(false);refresh()}})),
        embedded&&shell?.gap,embedded&&(sid?div('cb-chat',h(Director,{...slot,key:sid,sid,focus})):
          div('cb-chat cb-unbound',h(Bind,{film,inline:true,done:()=>{refresh();aim(n=>n+1)}}))))
    }
    function Page(props){
      return div('cb-page',h('style',null,CSS+STYLES.join('')),h(Shell,{slot:props}))
    }
    function Board({sessionId}){
      const films=useFilms(),film=films?.find(f=>sidOf(f)===sessionId)
      return div('cb-page',h('style',null,CSS+STYLES.join('')),film?h(Room,{key:film.id,film}):films&&div('cb-blank',h(Logo,{size:44})))
    }
