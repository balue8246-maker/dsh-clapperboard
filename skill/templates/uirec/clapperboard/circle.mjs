// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, clearCut, clearPicks, clearDrafts } from './_cb.mjs';

export default {
  ...frame,
  duration: 5.0,
  setup: enter({ film, before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])] }),
  actions: [
    { at: 0.2, type: 'click', selector: 'button.cb-pen', move: 0.6, hold: 0.1 },
    { at: 1.05, type: 'move', to: { selector: '.cb-frame', frac: [0.62, 0.8] }, duration: 0.35 },
    { at: 1.45, type: 'circle', center: { selector: '.cb-frame', frac: [0.45, 0.79] }, radius: [66, 30], startAngle: 0, sweep: 380, duration: 1.0 },
    { at: 2.6, type: 'type', selector: '.cb-write textarea', text: '标记处加点亮度', interval: 0.1 },
    { at: 3.4, type: 'key', key: 'Enter' },
    // 等这条意见进了导演栏的输入口（后台回包是真实时间；虚拟时钟停着等）
    { at: 3.45, type: 'waitFor', selector: '[data-composer-chip]', timeout: 15 },
    { at: 3.6, type: 'move', to: { selector: '.cb-strip .cb-cell', index: 0, frac: [0.5, 0.3] }, duration: 0.8, hover: false },
    { at: 4.5, type: 'wait', duration: 0.5 }
  ],
  reads: [
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => (c.getAttribute('data-composer-chip') || '').split(':')[0] + ' ' + c.innerText.replace(/\\s+/g, ' ').slice(0, 40))" },
    { name: 'ticks', expr: "document.querySelectorAll('.cb-tick').length" },
    { name: 'write', expr: "!!document.querySelector('.cb-write')" }
  ]
};
