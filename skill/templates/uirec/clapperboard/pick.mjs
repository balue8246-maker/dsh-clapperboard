// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, clearPicks, clearCut, cell, clearDrafts } from './_cb.mjs';

const sound = process.env.CB_PICK === '声音';
const shot = sound ? 4 : 3;
const tile = sound
  ? { selector: '.cb-pick-wall .cb-pick-sound .cb-pick-name', index: 1 }
  : { selector: '.cb-pick-wall .cb-pick-tile .cb-choose', index: 1 };

const use = '.cb-pick-box [data-act="wall-use"]';

export default {
  ...frame,
  duration: 6.5,
  setup: enter({ film, before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])] }),
  actions: [
    // 先只挪画出来的光标到那格上方（不发事件：从胶片上划过会让别的格子预览进画面），再从上方点进去
    { at: 0.15, type: 'move', to: cell(shot, [0.5, -0.6]), duration: 0.45, hover: false },
    { at: 0.65, type: 'click', ...cell(shot, [0.5, 0.45]), move: 0, hold: 0.1 },
    // 有还没挑过的小样，选中这一镜挑选盘就自己打开
    { at: 1.1, type: 'waitFor', selector: tile.selector, timeout: 10 },
    { at: 1.7, type: 'move', to: { selector: tile.selector, index: 0, frac: [0.5, 0.4] }, duration: 0.6 },
    // 点这一张：只是看看——画面盖上它，墙上那一行出现「用这个样子」；输入口不动
    { at: 2.5, type: 'click', ...tile, move: 0.5, hold: 0.1 },
    { at: 3.1, type: 'waitFor', selector: use, timeout: 8 },
    { at: 3.3, type: 'move', to: { selector: use, frac: [0.5, 0.5] }, duration: 0.5 },
    // 点「用这个样子」：记下，输入口多一条，那一行说「记下了，还没发给导演」
    { at: 4.0, type: 'click', selector: use, move: 0.2, hold: 0.1 },
    { at: 4.6, type: 'waitFor', selector: '[data-composer-chip]', timeout: 15 },
    { at: 4.9, type: 'move', to: { selector: '.cb-frame', frac: [0.72, 0.5] }, duration: 0.8, hover: false },
    { at: 5.8, type: 'wait', duration: 0.7 }
  ],
  reads: [
    { name: 'looking', expr: "Array.from(document.querySelectorAll('.cb-pick-wall .cb-pick-tile.up')).map(b => b.innerText.trim())" },
    { name: 'cover', expr: "!!document.querySelector('.cb-pick-cover')" },
    { name: 'used', expr: "Array.from(document.querySelectorAll('.cb-pick-wall .on')).map(b => b.innerText.replace(/\\s+/g, ' ').trim())" },
    { name: 'said', expr: "(document.querySelector('.cb-pick-peek')||{}).innerText" },
    { name: 'chips', expr: "Array.from(document.querySelectorAll('[data-composer-chip]')).map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 40))" }
  ]
};
