// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, clearStory } from './_cb.mjs';

const card = (i, frac = [0.5, 0.45]) => ({ selector: '.cb-story-cards > .cb-story-card', index: i, frac });

export default {
  ...frame,
  duration: 4.5,
  setup: enter({ film, before: [clearStory(film)] }),
  actions: [
    { at: 0.15, type: 'move', to: card(0), duration: 0.6 },
    // 按住、往右拖过第 3 张中线再放下：第 1 张落到第 3 位
    { at: 0.85, type: 'drag', from: card(0), to: card(2, [0.8, 0.45]), duration: 1.4 },
    { at: 2.3, type: 'waitFor', selector: '[data-composer-chip]', timeout: 15 },
    { at: 2.45, type: 'move', to: { selector: '[data-composer-chip]', frac: [0.5, 0.5], dy: -50 }, duration: 0.9, hover: false },
    { at: 3.5, type: 'wait', duration: 1.0 }
  ],
  reads: [
    { name: 'order', expr: "Array.from(document.querySelectorAll('.cb-story-cards > .cb-story-card')).map(c => (c.querySelector('p') || {}).innerText || c.getAttribute('aria-label') || '').map(s => s.slice(0, 8))" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 30))" }
  ]
};
