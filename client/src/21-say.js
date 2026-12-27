    // ------------------------------------------------------------------ one thing said at a time
    // Five things on the board can speak: the sentence said in place after a press, a thing he opened himself (the lamp's
    // list, 还没发 list, 设定, 故事, the versions, 意见, a wall of samples), the director's bubble, the 现在 line, and a
    // first-time note. Each used to decide alone, so two said the same thing on one screen, or one lay over another.
    // Now each asks sayNow. The higher one stays; the lower ones keep quiet meanwhile (they do not queue, they wait):
    //   1  the sentence after a press    the bubble does not pop, no note
    //   2  a thing he opened             the bubble does not pop (one already up goes back into the lamp), no note,
    //                                    and the 现在 line does not repeat what that thing is saying right there
    //   3  the bubble                    the 现在 line does not say 导演有 N 件事等你回 (the bubble is one of them), no note
    //   4  the 现在 line                 a note that would say the same sentence is never shown at all
    //   5  a first-time note
    // And the bubble does not pop while the director is at work: the lamp stays lit, it comes when he is done.
    // Who is up is kept with setAsking / useAsking (19-said.js): told, inbox, unsent, cards, story, versions, notes, wall, budget, bubble.
    // <pure:say>
    const SAY_PANELS=['inbox','unsent','cards','story','versions','notes','wall','drawing','budget']
    // What the 现在 line says all the time in the same words: the note of that name is not said as well.
    const SAY_TWICE={'lamp-first':'waiting','first-pending':'unsent'}
    function sayPanel(up){
      for(const k of SAY_PANELS)if(up&&up[k])return k
      return null
    }
    // s: told (a sentence after a press is up) · panel (sayPanel) · bubble (it is up) · working (the director is at it)
    //    turn (the kind the 现在 line wants to say, 18-turn.js turnPick) · tip (the note that wants to show)
    // → pop   may the bubble come up by itself
    //   turn  the kind the 现在 line says (null: nothing);  acts  may it carry its buttons
    //   tip   may that note show
    function sayNow(s){
      const told=!!s.told,panel=s.panel||null,bubble=!!s.bubble
      let turn=s.turn||null,acts=true
      if(turn==='waiting'&&(bubble||panel==='inbox'))turn=null
      if(turn==='unsent'&&panel==='unsent')acts=false
      return {pop:!told&&!panel&&!s.working,turn,acts,tip:!!s.tip&&!told&&!panel&&!bubble&&!SAY_TWICE[s.tip]}
    }
    // </pure:say>
    // 设定 that wait on him, per film (25-cards.js says how many and how to open them): the 现在 line reads it.
    const castNow=new Map(),castWatch=new Set(),castDoors=new Map()
    function setCastDue(id,n){if((castNow.get(id)||0)===n)return;castNow.set(id,n);castWatch.forEach(fn=>fn())}
    const castDue=id=>castNow.get(id)||0
    function useCastDue(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{castWatch.add(bump);return ()=>{castWatch.delete(bump)}},[])
    }
    const openCast=id=>castDoors.get(id)?.()
    // A component says it is up for as long as `on` (and takes it back when it goes).
    // A sentence that explains a press is said until he has made that press once (then the thing itself has shown him).
    const ONCE_KEY='cb-once-seen'
    const onceRead=()=>{try{return JSON.parse(localStorage.getItem(ONCE_KEY)||'[]')}catch{return []}}
    const onceSeen=key=>onceRead().includes(key)
    function onceMark(key){const seen=onceRead();if(!seen.includes(key))try{localStorage.setItem(ONCE_KEY,JSON.stringify([...seen,key]))}catch{}}
    function onceReset(){try{localStorage.removeItem(ONCE_KEY)}catch{}}
    // Counted: several sentences can be up at once (told), the name is up until the last has gone.
    const sayUps=new Map()
    function sayUp(name,by){const n=Math.max(0,(sayUps.get(name)||0)+by);sayUps.set(name,n);setAsking(name,n>0)}
    function useSayUp(name,on){
      useEffect(()=>{if(!on)return;sayUp(name,1);return ()=>sayUp(name,-1)},[name,!!on])
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* the bubble or the lamp's list is up: the 现在 line does not say 等你回 as well (its room stays, nothing jumps) */
 .cb-view.cb-say-nowait .cb-turn-pill[data-kind=waiting]{display:none}
}
`)
