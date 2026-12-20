// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, cell, clearCut, clearPicks, clearDrafts } from './_cb.mjs';

export default {
  ...frame,
  duration: 6.0,
  setup: enter({ film, park: [760, 400],
    before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])] }),
  actions: [
    { at: 0.2, type: 'move', to: { selector: '.cb-tools button', text: '和上一版比', frac: [0.5, 0.5] }, duration: 0.5 },
    { at: 0.85, type: 'click', selector: '.cb-tools button', text: '和上一版比', move: 0.2, hold: 0.08 },
    { at: 1.15, type: 'waitFor', selector: '.cb-frame .cb-before', timeout: 10 },
    { at: 1.25, type: 'waitFor', expr: "(() => { const a=document.querySelector('.cb-frame video:not(.cb-before)'); const b=document.querySelector('.cb-frame video.cb-before'); return !!a && !!b && a.readyState>=2 && b.readyState>=2; })()", timeout: 15 },

    { at: 1.45, type: 'move', to: cell(2, [0.5, -0.6]), duration: 0.3, hover: false },
    { at: 1.85, type: 'click', ...cell(2, [0.5, 0.45]), move: 0.25, hold: 0.08 },
    { at: 2.35, type: 'waitFor', expr: "(() => { const a=document.querySelector('.cb-frame video:not(.cb-before)'); const b=document.querySelector('.cb-frame video.cb-before'); return !!a && !!b && a.readyState>=2 && b.readyState>=2 && !a.seeking && !b.seeking; })()", timeout: 10 },
    // 分隔线往左拖 150px：新版多露出来（左旧右新）
    { at: 2.6, type: 'drag', from: { selector: '.cb-divider', frac: [0.5, 0.5] }, to: { selector: '.cb-divider', frac: [0.5, 0.5], dx: -150 }, duration: 0.8 },
    // 再往右拖 330px：回到左旧右新、旧版多露出来
    { at: 3.65, type: 'drag', from: { selector: '.cb-divider', frac: [0.5, 0.5] }, to: { selector: '.cb-divider', frac: [0.5, 0.5], dx: 330 }, duration: 0.9 },
    // 再点「和上一版比」退出：回单画面
    { at: 4.9, type: 'click', selector: '.cb-tools button', text: '和上一版比', move: 0.45, hold: 0.08 },
    { at: 5.45, type: 'waitFor', selector: '.cb-frame .cb-before', gone: true, timeout: 5 },
    { at: 5.55, type: 'wait', duration: 0.45 }
  ],
  reads: [
    { name: 'cmp', expr: "(() => { const f=document.querySelector('.cb-frame'); return f ? { before:!!f.querySelector('video.cb-before'), videos:f.querySelectorAll('video').length, sides:Array.from(f.querySelectorAll('.cb-side')).map(s=>s.innerText), left:(f.querySelector('.cb-divider')||{style:{}}).style.left } : null })()" },
    { name: 'times', expr: "Array.from(document.querySelectorAll('.cb-frame video')).map(v=>({cls:v.className, t:Math.round(v.currentTime*100)/100, rs:v.readyState}))" },
    { name: 'clock', expr: "document.querySelector('.cb-clock')?.innerText" }
  ]
};
