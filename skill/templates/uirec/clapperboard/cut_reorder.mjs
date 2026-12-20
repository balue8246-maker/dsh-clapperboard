// 仅在本地可重置的演示实例中使用，准备条件及清理范围见 references/ui-recording.md。
import { film, frame, enter, clearCut, clearPicks, cell, clearDrafts, liftDrag } from './_cb.mjs';

const grab = liftDrag({
  at: 0.75,
  from: cell(0, [0.5, 0.5]),
  // 落在第 3 格中线偏右（胶片容器里 45.7% 处）：放下后顺序 2 3 1 4 5 6。别锚在格子上——拎起来后别格会挪位。
  to: { selector: '.cb-film', frac: [0.457, 0.5] },
  hold: 0.46, move: 0.6, after: 0.3
});

export default {
  ...frame,
  duration: 62 / 24,
  setup: enter({ film, before: [clearCut(film), clearPicks(film), clearDrafts(film, ['frame', 'recam', 'text'])] }),
  actions: [
    { at: 0.15, type: 'move', to: cell(0, [0.5, 0.5]), duration: 0.5, hover: false },  // 不发事件：从胶片上划过会让别的格子预览进画面
    ...grab,
    { at: 1.9, type: 'waitFor', selector: '.cb-cut-keep', timeout: 10 },
    { at: 2.0, type: 'wait', duration: 0.5 }
  ],
  reads: [
    { name: 'order', expr: "Array.from(document.querySelectorAll('.cb-strip .cb-cell img')).map(i => ((/[?&]shot=([^&]+)/.exec(i.getAttribute('src') || '') || [])[1] || ''))" },
    { name: 'keep', expr: "!!document.querySelector('.cb-cut-keep')" },
    { name: 'kept', expr: "!!document.querySelector('.cb-cut-kept')" }
  ]
};
