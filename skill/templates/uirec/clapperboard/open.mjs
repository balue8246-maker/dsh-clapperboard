// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, required, frame, enter, pictureReady, clearCut, clearPicks, clearDrafts, tidy, quietLamp } from './_cb.mjs';

export default {
  ...frame,
  duration: 3.5,
  setup: enter({ film: required('CB_DEMO_EMPTY'), rail: true, park: [700, 560], preclean: false,
    before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text']), quietLamp(film)],

    // 页面记着这次已经看过（卡片 offered / inbox 已读），开录后真正点过去时它们不会再弹——整条都是干净的。
    extra: [
      { type: 'click', selector: '.cb-rail-item .cb-rail-entry', text: film, move: 0, gap: 0.6 },
      { type: 'waitFor', selector: '.cb-head', text: film, timeout: 10, gap: 0.3 },
      { type: 'waitFor', selector: '.cb-strip', timeout: 10, gap: 0.2 },
      ...tidy(),
      { type: 'click', selector: '.cb-rail-item .cb-rail-entry', text: required('CB_DEMO_EMPTY'), move: 0, gap: 0.8 },
      { type: 'waitFor', selector: '.cb-head', text: required('CB_DEMO_EMPTY'), timeout: 10 }
    ] }),
  actions: [
    { at: 0.2, type: 'click', selector: '.cb-rail-item .cb-rail-entry', text: film, move: 0.7, hold: 0.1 },
    // 点下去之后等新片的画面真出来（虚拟时钟停着等，不录空等）
    { at: 1.05, type: 'waitFor', selector: '.cb-strip', timeout: 15 },
    { at: 1.05, type: 'waitFor', expr: pictureReady, timeout: 15 },
    // 设定面板和气泡不会再弹（setup 里已看过一遍、收干净）：直接移开光标看画面
    { at: 1.15, type: 'waitFor', expr: "!document.querySelector('.cb-cards-panel, .cb-bubble')", timeout: 3, optional: true },
    { at: 1.2, type: 'move', to: { selector: '.cb-frame', frac: [0.62, 0.58] }, duration: 0.9, hover: false },
    { at: 2.2, type: 'wait', duration: 1.25 }
  ],
  reads: [
    { name: 'head', selector: '.cb-head', prop: 'text' },
    { name: 'cells', expr: "document.querySelectorAll('.cb-strip .cb-cell, .cb-strip [class*=cell]').length" },
    { name: 'video', expr: "(() => { const v = document.querySelector('.cb-frame video'); return v && { rs: v.readyState, t: v.currentTime }; })()" }
  ]
};
