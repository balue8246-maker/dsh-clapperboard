// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, clearCut, clearPicks, cell, settle, clearDrafts, liftDrag } from './_cb.mjs';

// setup 的 extra 按数组顺序排、每步隔 step.gap 秒（不是 actions 的 at）：换好顺序、等「加入」按钮、点中第 5 格、等把手出来、等动画停。
const grab = liftDrag({
  at: 0.6,
  from: cell(0, [0.5, 0.5]),
  to: { selector: '.cb-film', frac: [0.457, 0.5] },  // 落在第 3 格中线偏右：顺序 2 3 1 4 5 6
  hold: 0.46, move: 0.6, after: 0.3
}).map(({ at, ...step }) => step);                  // extra 里的时间由 enter 按 gap 重排，去掉 at
const prepare = [
  { type: 'move', to: cell(0, [0.5, 0.5]), duration: 0.5, hover: false, gap: 0.6 },
  ...grab,
  { type: 'waitFor', selector: '.cb-cut-keep', timeout: 10, gap: 0.2 },
  { type: 'click', ...cell(4, [0.5, 0.4]), move: 0.5, hold: 0.08, gap: 0.7 },
  { type: 'waitFor', selector: '.cb-cut-trim.cb-cut-end', timeout: 10, gap: 0.2 },
  { ...settle(0), gap: 0.2 }
];

export default {
  ...frame,
  duration: 74 / 24,
  setup: enter({ film, before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])], extra: prepare }),
  actions: [
    { at: 0.15, type: 'move', to: { selector: '.cb-cut-trim.cb-cut-end' }, duration: 0.4, hover: false },
    { at: 0.65, type: 'drag', from: { selector: '.cb-cut-trim.cb-cut-end' }, to: { selector: '.cb-cut-trim.cb-cut-end', dx: -45 }, duration: 0.9 },
    { at: 1.7, type: 'click', selector: '.cb-cut-keep', move: 0.5, hold: 0.1 },
    { at: 2.35, type: 'waitFor', selector: '[data-composer-chip^="clapperboard-cut:"]', timeout: 15 },
    { at: 2.5, type: 'move', to: { selector: '[data-composer-chip^="clapperboard-cut:"]', dy: -40 }, duration: 0.5, hover: false }
  ],
  reads: [
    { name: 'order', expr: "Array.from(document.querySelectorAll('.cb-strip .cb-cell img')).map(i => ((/[?&]shot=([^&]+)/.exec(i.getAttribute('src') || '') || [])[1] || ''))" },
    { name: 'keep', expr: "!!document.querySelector('.cb-cut-keep')" },
    { name: 'kept', expr: "!!document.querySelector('.cb-cut-kept')" },
    { name: 'total', expr: "(() => { const s = document.querySelector('.cb-film'); return s ? Number(s.getAttribute('aria-valuemax')) + 1 : null })()" },
    { name: 'clock', expr: "(document.querySelector('.cb-clock') || {}).innerText || null" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 30))" }
  ]
};
