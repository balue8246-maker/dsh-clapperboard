// 范例 2：在画面上画一个圈（真实按下、小步拖、抬起；圈闭合）。
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 默认配着开发仓库里的演示页（../../tests/uirec/page.html）录；插件包里不带这个演示页。
// 用你自己的页面：设 UIREC_URL=<页面地址>，或把下面的 url 和选择器、动作改成你页面上的。
const demoPage = new URL('../../tests/uirec/page.html', import.meta.url)
const url = process.env.UIREC_URL || (existsSync(fileURLToPath(demoPage)) ? demoPage.href : '')
if (!url) {
  throw new Error('这是范例模板：它默认录的演示页不在（插件包里不带演示页）。请设 UIREC_URL 为你要录的页面地址再跑，或照这个文件改成你自己的页面、选择器和动作。')
}

export default {
  url,

  width: 1280,
  height: 720,
  scale: 1,
  fps: 24,          // 和成片同帧率：接进 24fps 成片时剪辑表 frames 照抄 rec.json.frames（72）
  duration: 3.0,
  cursor: true,
  waitFor: { selector: '#app', fonts: true, images: true, animations: 'settle' },
  actions: [
    { at: 0.15, type: 'move', to: [500, 465], duration: 0.45 },
    {
      at: 0.65,
      type: 'circle',
      center: [640, 465],
      radius: [140, 100],
      startAngle: 180,
      sweep: 360,
      duration: 1.35
    },
    { at: 2.15, type: 'move', to: [1060, 650], duration: 0.35 }
  ],
  reads: [
    { name: 'stats', expr: 'window.__stats' }
  ]
};
