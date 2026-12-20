// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, cell, clearCut, clearPicks, clearDrafts } from './_cb.mjs';

export default {
  ...frame,
  gl: process.env.CB_GL || 'swiftshader',   // 白模要 WebGL；默认的 --disable-gpu 下拿不到上下文。'gpu' 用本机显卡（更快，逐帧不保证相同）
  duration: 5.5,
  setup: enter({ film, before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])] }),
  actions: [
    // 先只挪画出来的光标到那格上方（不发事件：从胶片上划过会让别的格子预览进画面），再从上方点进去
    { at: 0.15, type: 'move', to: cell(4, [0.5, -0.6]), duration: 0.35, hover: false },
    { at: 0.55, type: 'click', ...cell(4, [0.5, 0.45]), move: 0.25, hold: 0.1 },
    { at: 0.95, type: 'waitFor', selector: '.cb-tools button', text: '换个角度', timeout: 10 },
    { at: 1.0, type: 'click', selector: '.cb-tools button', text: '换个角度', move: 0.55, hold: 0.1 },
    // 深度和白模在真实时间里算；录制里虚拟时钟停着等到白模那张 canvas 出来
    { at: 1.7, type: 'waitFor', selector: '.cb-recam canvas.cb-recam-relief', timeout: 120 },
    { at: 1.75, type: 'move', to: { selector: '.cb-recam', frac: [0.45, 0.55] }, duration: 0.5 },
    { at: 2.35, type: 'drag', from: { selector: '.cb-recam', frac: [0.45, 0.55] },
      to: { selector: '.cb-recam', frac: [0.45, 0.55], dx: 150, dy: -55 }, duration: 1.5 },
    { at: 4.0, type: 'move', to: { selector: '.cb-recam', frac: [0.62, 0.42] }, duration: 0.6, hover: false },
    { at: 4.7, type: 'wait', duration: 0.8 }
  ],
  reads: [
    { name: 'phase', expr: "(document.querySelector('.cb-recam') || {}).className" },
    { name: 'gl', expr: "(() => { const c = document.querySelector('.cb-recam-relief'); return c ? c.width + 'x' + c.height : null; })()" },
    { name: 'keys', expr: "(document.querySelector('.cb-recam-keys') || {}).innerText" }
  ]
};
