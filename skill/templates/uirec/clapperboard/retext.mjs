// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, cell, clearDrafts } from './_cb.mjs';

export default {
  ...frame,
  duration: 5.5,
  setup: enter({ film, before: [clearDrafts(film, ['text'])],
    extra: [{ type: 'click', ...cell(1, [0.5, 0.45]), move: 0 }] }),
  actions: [
    { at: 0.15, type: 'move', to: { selector: '.cb-retext-hit', frac: [0.5, 0.5] }, duration: 0.6 },
    { at: 1.0, type: 'click', selector: '.cb-retext-hit', move: 0.15, hold: 0.08 },
    { at: 1.4, type: 'waitFor', selector: '.cb-retext-field', timeout: 10 },
    { at: 1.5, type: 'key', key: 'End' },
    { at: 1.62, type: 'key', key: 'Backspace' },
    { at: 1.69, type: 'key', key: 'Backspace' },
    { at: 1.76, type: 'key', key: 'Backspace' },
    { at: 1.83, type: 'key', key: 'Backspace' },
    { at: 1.9, type: 'key', key: 'Backspace' },
    { at: 1.97, type: 'key', key: 'Backspace' },
    { at: 2.04, type: 'key', key: 'Backspace' },
    { at: 2.11, type: 'key', key: 'Backspace' },
    { at: 2.18, type: 'key', key: 'Backspace' },
    { at: 2.4, type: 'type', selector: '.cb-retext-field', text: '纸船顺流而下。', interval: 0.12 },
    { at: 3.45, type: 'key', key: 'Enter' },
    { at: 3.5, type: 'waitFor', selector: '[data-composer-chip]', timeout: 8, optional: true },
    { at: 3.8, type: 'move', to: { selector: '.cb-frame', frac: [0.5, 0.45] }, duration: 0.8, hover: false },
    { at: 4.7, type: 'wait', duration: 0.8 }
  ],
  reads: [
    { name: 'now', expr: "Array.from(document.querySelectorAll('.cb-retext-new')).map(e => e.innerText)" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 40))" }
  ]
};
