// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, required, frame, enter } from './_cb.mjs';


function clearIdea(title, id) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    const id = ${JSON.stringify(id)};
    const {notes,versions} = await j('/api/clapperboard.film?id=' + encodeURIComponent(film.id));
    const note = notes?.find(n => n.state === 'draft' && n.decision?.version === 'v1' && n.decision.id === id);
    const q = versions?.find(v => v.label === 'v1')?.decide?.find(q => q.id === id);
    const decisionAt = note?.decisionAt || note?.created || q?.answeredAt;
    if (!decisionAt) return 'nothing to clear';
    const r = await j('/api/clapperboard.decide.clear', { film: film.id, version: 'v1', id, noteId: note?.id ?? null, decisionAt, rev:note?.rev || 0 });
    if (r?.error || r?.code) throw new Error('回答已变，请重新录制');
    return r && (r.error || ('cleared ' + r.cleared));
  })()`;
  return { type: 'eval', expr };
}

export default {
  ...frame,
  duration: 5.5,
  setup: enter({ film, park: [760, 400], before: [clearIdea(film, required('CB_DEMO_IDEA'))] }),
  actions: [
    // 灯亮着数字 1；光标移到灯上（真悬停）
    { at: 0.2, type: 'move', to: { selector: '.cb-lamp', frac: [0.5, 0.5] }, duration: 0.55 },
    { at: 0.85, type: 'click', selector: '.cb-lamp', move: 0, hold: 0.08 },
    { at: 1.0, type: 'waitFor', selector: '.cb-inbox .cb-row', timeout: 8 },
    // 点开这一条：原地展开（配图「现在 / 导演想这样」、原话、要 / 不要）
    { at: 1.15, type: 'move', to: { selector: '.cb-inbox .cb-row', frac: [0.5, 0.5] }, duration: 0.55 },
    { at: 1.8, type: 'click', selector: '.cb-inbox .cb-row', move: 0.15, hold: 0.08 },
    { at: 2.15, type: 'waitFor', selector: '.cb-mail.open .cb-pics img', timeout: 8 },
    { at: 2.4, type: 'move', to: { selector: '.cb-inbox .cb-moves [data-act="yes"]', frac: [0.5, 0.5] }, duration: 0.55 },
    // 点「要」：回答记下（还没发）、输入口多一条带图的意见、这条原地说「记下了，还没发给导演」、灯上的数字没了
    { at: 3.15, type: 'click', selector: '.cb-inbox .cb-moves [data-act="yes"]', move: 0.4, hold: 0.1 },
    { at: 3.75, type: 'waitFor', selector: '[data-composer-chip]', timeout: 15 },
    { at: 3.95, type: 'move', to: { selector: '[data-composer-chip]', frac: [0.5, 0.5], dy: -70 }, duration: 0.8, hover: false },
    { at: 4.85, type: 'wait', duration: 0.65 }
  ],
  reads: [
    { name: 'lamp', expr: "(() => { const b=document.querySelector('.cb-lamp'); return b ? b.innerText.trim() : null })()" },
    { name: 'bubble', expr: "!!document.querySelector('.cb-bubble')" },
    { name: 'inbox', expr: "(() => { const i=document.querySelector('.cb-inbox'); return i ? i.innerText.replace(/\\s+/g, ' ').slice(0, 260) : null })()" },
    { name: 'row', expr: "(() => { const m=document.querySelector('.cb-mail.open'); return m ? { mark: (m.querySelector('.cb-mark')||{}).innerText, told: (m.querySelector('.cb-told')||{}).innerText, imgs: m.querySelectorAll('.cb-pics img').length, moves: Array.from(m.querySelectorAll('.cb-moves button')).map(b => b.innerText.trim()) } : null })()" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 60))" }
  ]
};
