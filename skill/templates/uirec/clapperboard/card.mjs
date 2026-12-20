// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, required, frame, enter } from './_cb.mjs';

// 重录用：把某一项设定定下的那张一步步撤回（card.pick n:null；没发出去的草稿一起删掉），退到 open。没锁就是幂等的。
function clearCast(title, name) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    let card = ((await j('/api/clapperboard.cards?film=' + encodeURIComponent(film.id))) || []).find(c => c.name === ${JSON.stringify(name)});
    if (!card) return 'no card';
    let n = 0;
    while (card.locked && n < 6) {
      const r = await j('/api/clapperboard.card.pick', { film: film.id, id: card.id, n: null });
      if (r.error) return r.error;
      n++;
      card = ((await j('/api/clapperboard.cards?film=' + encodeURIComponent(film.id))) || []).find(c => c.name === ${JSON.stringify(name)});
    }
    return 'open after ' + n;
  })()`;
  return { type: 'eval', expr };
}

const tile = (i, frac = [0.5, 0.42]) => ({ selector: '.cb-cards-panel .cb-cards-tile', index: i, frac });
const use = '.cb-cards-panel [data-act="card-use"]';
const all = '.cb-cards-panel [data-act="card-all"]';

export default {
  ...frame,
  duration: 6.5,
  setup: enter({ film, cards: true, bubble: false, before: [clearCast(film, required('CB_DEMO_CARD'))] }),
  actions: [

    { at: 0.25, type: 'move', to: tile(1), duration: 0.6 },
    // 点第 2 张：只是放大看，什么都没定
    { at: 0.95, type: 'click', ...tile(1), move: 0.2, hold: 0.1 },
    { at: 1.4, type: 'waitFor', selector: '.cb-cards-look img', timeout: 8 },
    { at: 1.5, type: 'waitFor', selector: use, timeout: 8 },
    { at: 1.9, type: 'move', to: { selector: use, frac: [0.5, 0.5] }, duration: 0.5 },

    { at: 2.6, type: 'click', selector: use, move: 0.2, hold: 0.1 },
    { at: 3.2, type: 'waitFor', selector: '[data-composer-chip]', timeout: 15 },
    { at: 3.4, type: 'waitFor', selector: '.cb-cards-panel .cb-cards-tile.on', timeout: 8 },
    { at: 3.9, type: 'move', to: { selector: all, frac: [0.5, 0.5] }, duration: 0.55 },

    { at: 4.7, type: 'click', selector: all, move: 0.2, hold: 0.08 },
    { at: 5.2, type: 'waitFor', selector: '.cb-cards-panel .cb-cards-tile.cb-cards-cast', timeout: 8 },
    { at: 5.35, type: 'move', to: { selector: '[data-composer-chip]', frac: [0.5, 0.5], dy: -70 }, duration: 0.6, hover: false },
    { at: 6.1, type: 'wait', duration: 0.4 }
  ],
  reads: [
    { name: 'panel', expr: "(() => { const p=document.querySelector('.cb-cards-panel'); return p ? { title: (p.querySelector('.cb-cards-title')||{}).innerText, tiles: Array.from(p.querySelectorAll('.cb-cards-tile')).map(t=>({lab:t.getAttribute('aria-label'), pressed:t.getAttribute('aria-pressed'), on:t.classList.contains('on'), cast:t.classList.contains('cb-cards-cast')})), undo: !!p.querySelector('.cb-undo') } : null })()" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.getAttribute('data-composer-chip') + ' ' + c.innerText.replace(/\\s+/g, ' ').slice(0, 40))" },
    { name: 'stack', expr: "(() => { const s=document.querySelector('.cb-cards-stack'); return s ? {expanded:s.getAttribute('aria-expanded'), faces:s.querySelectorAll('img').length, dot:!!s.querySelector('.cb-cards-dot')} : null })()" }
  ]
};
