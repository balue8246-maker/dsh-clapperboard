# 录真实界面：`skill/scripts/uirec.mjs`

把一段真实网页操作在**无界面 Chrome**里按虚拟时钟逐帧录成 PNG 序列，再把帧目录交给
`assemble.py` 当一镜的源。界面是真网页、真鼠标事件（`Input.dispatchMouseEvent` / `insertText`），
不是贴静图推拉，也不是模型画的界面。Chrome DevTools Protocol 直连，只用 Node 自带模块，不装 npm 包。

## 什么时候用

- 镜头里要拍「在真实界面上移动、点一下、输入一句话、圈一处、拖一下、滚动」这种操作画面。
- 需要重录：同一份镜头脚本再录一遍，帧应逐帧相同（下面「确定性」写了例外）。
- 不用于：想给一张静图加运镜/推拉（那是 `assemble.py` 的 push 或贴图工具）；网页本身是模型生成的画面。

## 一条命令跑一镜

```bash
node skill/scripts/uirec.mjs <镜头脚本.json|.mjs> --out <帧目录>
```

- 镜头脚本可以是 `.json`，也可以是 `.mjs`（`export default {…}`，或导出一个返回对象的函数）。
- 帧保存在 `<帧目录>/000000.png`、`000001.png`…（6 位连续编号），同时写 `<帧目录>/rec.json`；
  重录到同一个目录：先录到旁边的暂存目录，整套成功才换进去，失败时上一版原样不动。换入时旧的 6 位编号 PNG
  和 `rec.json` 都会被换掉（别的文件不动），所以别把自己的 6 位编号图混放在帧目录里。
- 不占图形会话：每次启动一个临时 profile 的 `--headless=new` Chrome，跑完关掉并删临时目录。
- Chrome 位置自动找（macOS 常见路径、Linux/Windows 常见路径、`PATH` 上的 google-chrome/chromium）；
  也可以 `--chrome /path/to/Chrome` 或环境变量 `UIREC_CHROME=/path/to/Chrome`（`CHROME_PATH` 也认）。
  找不到时报错退出码非 0，并写明怎么用 `--chrome` / `UIREC_CHROME` 指定。
- 需要 Node ≥ 22（全局 `WebSocket` / `fetch`）。

两个范例：`templates/uirec/input.mjs` 和 `templates/uirec/circle.mjs`。准备自己的本地演示页，设置 `UIREC_URL` 并匹配选择器和动作：

```bash
UIREC_URL="file:///abs/path/to/your-page.html" node skill/scripts/uirec.mjs skill/templates/uirec/input.mjs  --out frames/input
UIREC_URL="file:///abs/path/to/your-page.html" node skill/scripts/uirec.mjs skill/templates/uirec/circle.mjs --out frames/circle
```

- `input.mjs`：点一下按钮「留下」、点输入框、逐字输入「这盏灯再暗一点」、回车（页面要有 `#bSend`、`#noteIn` 这些选择器，照你的页面改）。
- `circle.mjs`：把光标移到画布上，画一个闭合的圈，再把光标移开。

两份范例都是 24fps × 3 秒 = 72 帧（和成片同帧率，接进成片时 `frames` 照抄 `rec.json.frames`）。
录 Clapperboard 自己的看片页，用 `templates/uirec/clapperboard/` 里的模板，见「录 Clapperboard 自己」。

完整字段的例子（JSON 版；`.mjs` 版见上面两个范例）：

```json
{
  "url": "file:///abs/path/to/your-page.html",
  "width": 1280,
  "height": 720,
  "scale": 1,
  "fps": 24,
  "duration": 3.0,
  "cursor": true,
  "preRoll": 0,
  "waitFor": {
    "selector": "#app",
    "fonts": true,
    "images": true,
    "animations": "settle",
    "timeout": 10
  },
  "actions": [
    { "at": 0.15, "type": "click", "selector": "#bSend", "move": 0.35, "hold": 0.1 },
    { "at": 0.75, "type": "click", "selector": "#noteIn", "move": 0.3, "hold": 0.08 },
    { "at": 1.35, "type": "type", "selector": "#noteIn", "text": "这盏灯再暗一点", "interval": 0.11 },
    { "at": 2.35, "type": "key", "key": "Enter" },
    { "at": 2.55, "type": "wait", "duration": 0.3 }
  ],
  "reads": [
    { "name": "input", "selector": "#noteIn", "prop": "value" },
    { "name": "stats", "expr": "window.__stats" }
  ]
}
```

## 镜头脚本字段

### 顶层

| 字段 | 必填 | 说明 |
|---|---|---|
| `url` | 是 | `file://…`、`http://…` 或 `https://…`。`file://` 用绝对路径；模板 `.mjs` 用 `import.meta.url` 解析相对位置。 |
| `width` / `height` | 是 | 视口 CSS 像素宽高（整数）。 |
| `scale` | 否 | 设备像素比，默认 1；输出 PNG 像素是 `width*scale × height*scale`（会校验实际截图尺寸）。 |
| `fps` | 是 | 帧率（>0，≤120）。每帧虚拟时间步进 `1000/fps` ms。**要进成片就录成片的帧率（24）**：剪辑表 `frames` 照抄 `rec.json.frames`，贴屏 `ui_speed` 就是 1；录了别的帧率，照「接进成片」换算。 |
| `duration` | 是 | 秒；总帧数 `frames = round(fps * duration)`。 |
| `cursor` | 否 | 是否把画出来的光标合进画面，默认 `true`。真鼠标系统光标截图里本来就没有，所以用页面里注入的一层 SVG 光标（箭头/手/十字/左右拉/文本条，按 `getComputedStyle(...).cursor` 切换），不会接收鼠标事件。 |
| `preRoll` | 否 | 秒；开录前再空走这么多虚拟时间（不截帧），默认 0。 |
| `waitFor` | 否 | 开录前等什么，见下。 |
| `motion` | 否 | `{ "pixel_delta": 8, "min_pixels": 16 }`，算 `rec.json` 里「画面在动的帧区间」的阈值。 |
| `actions` | 否 | 按时间排的操作列表，见下。`at` 都从第 0 帧起算秒。 |
| `reads` | 否 | 录完后从页面读回的值，写进 `rec.json`，见下。 |
| `setup` | 否 | 开录前先做的动作列表（格式同 `actions`，另多一种 `eval`）。发真事件、虚拟时钟照走，但**不截帧、不占时长**；`at` 从 setup 自己的 0 起算，帧数不限。用来走到要录的那一屏：关弹窗、点进插件、选片、清掉上一遍录留下的数据。光标停在 setup 结束的位置，第 0 帧从那里起。顺序：页面 `load` → 顶层 `waitFor` → `setup` → `preRoll` → 开录。 |
| `video` | 否 | `"clock"`（默认）：每帧把页面里所有 `<video>` 暂停，设到「开录时的位置 + 虚拟秒数」，页面自己的播放、暂停、跳转都会被拉回。`"page"`：视频归页面管。`play()` / `pause()` / `paused` / `requestVideoFrameCallback` 换成按虚拟时钟走的版本，在播的那台每帧往前推 `1000/fps` ms，截图前等它定位完。录播放器、剪辑器这类自己控制视频的页面用 `"page"`。 |
| `gl` | 否 | `"none"`（默认）：`--disable-gpu`，页面拿不到 WebGL 上下文。`"swiftshader"`：软件 WebGL2，每帧多约 0.5 秒。`"gpu"`：用本机显卡。页面要画 WebGL（如「换个角度」的白模）时改成 `"swiftshader"` 或 `"gpu"`，代价见「做不到逐帧相同」。 |
| `findWait` | 否 | 秒，默认 5。动作要找的元素还没出现时，在真实时间里最多等这么久（虚拟时钟不走），还找不到就报错（`optional` 的动作跳过）。 |

### `waitFor`：开录前等什么

```json
"waitFor": { "selector": "#bPlay", "expr": "!document.body.classList.contains('still')",
             "fonts": true, "images": true, "animations": "settle", "timeout": 10 }
```

- 先等页面 `load`（真实时间，最多 30s）、网络空闲（约 120ms 无请求，最长 2.5s）、
  `fonts`/`images` 真要加载完（真实时间轮询，最多 20s，默认都等）。`http://` 页的慢接口建议提前把数据落到本地。
- 再在**虚拟时间**里轮询 `selector` 出现、`expr` 为真、`animations` 为非空：
  - `animations: "settle"` 等所有**有限时长**的 CSS 动画/过渡/WAAPI 播完（无限循环的动画不等，它们会从虚拟 t=0 起被时钟带着走）。
  - 超时 `timeout`（虚拟秒，默认 10）就报错，并列出哪一项没等到。
- 等待期间只推进虚拟时钟，不截图；所以页面里 `setTimeout`/CSS 过渡驱动的界面也能等到，且等待帧数确定。
- 注意：如果页面有一个 5 秒的入场动画而你想**录**它，就不要写 `animations: "settle"`（或在它开始前录）。

### `actions`：按时间排的操作

`at` 是秒（从录制第 0 帧起）；动作落在第 `round(at * fps)` 帧。除 `wait` 外，同一时刻只能有一条指针轨迹
（`move`/`click`/`drag`/`circle` 互相重叠会直接报错，报错里会写出两个动作的帧区间；`click` 占 `move+hold`，
`drag`/`circle` 占 `duration`，下一个动作的 `at` 放到前一个结束之后）。

| `type` | 字段 | 说明 |
|---|---|---|
| `move` | `at`, `to:[x,y]`, `duration`（默认 0.4）, `ease`（`"inout"` 默认 / `"linear"`）, `curve`（默认 0，路径垂直方向拱起像素，像手）, `hover`（默认 true） | 光标从当前位置缓动到 `to`。`hover:false` 时只移动画出来的光标，**不发任何鼠标事件给页面**（路过会触发 hover 浮层的一段用这个）。 |
| `down` / `up` | `at`, 可选 `to:[x,y]` / `x,y` / `selector`+`index` | 真实按下 / 抬起；不写坐标用当前光标位置。可拆开写：`down` → `move`（按住时移动，自动按小步补点）→ `up`。 |
| `drag` | `at`, `path:[[x,y],…]`（或 `from`+`to`）, `duration`（默认 0.8）, `step`（≤6，默认 6） | 真实按下，沿路径按 ≤`step` 像素采样拖动，最后真实抬起。 |
| `circle` | `at`, `center:[x,y]`（或 `selector` 取元素中心）, `radius:[rx,ry]` 或 `r`, `startAngle`（默认 -90 度）, `sweep`（默认 360 度）, `duration`（默认 0.8）, `step`（≤6） | 画圈 = 沿椭圆采样成 `drag` 路径；`sweep:360` 首尾闭合。`selector` 且不写 radius 时用元素宽高的 0.35 当半径。 |
| `click` | `at`, `selector`+`index`（可加 `text`/`frac`/`dx`/`dy`，或 `to`/`x,y`）, `move`（默认 0.3s，0 = 直接落点）, `hold`（默认 0.08s）, `optional`（找不到就跳过，记 `skipped:true`） | 先缓动到目标，真实按下、按住、真实抬起。元素锚点在移动途中每帧重量一次，版面在途中挪了也点得准。 |
| `type` | `at`, `text`, `selector`（可选，先把该元素 `focus()` 并把光标放到末尾）, `interval`（每字秒，默认 0.08） | 逐字 `Input.insertText`（按 Unicode 字符拆，不是 UTF-16 码元）。最小有效间隔 1 帧：`round(interval*fps)` 至少 1 帧。这里的 `text` 是要打的字，`selector` 不按文字挑元素。 |
| `key` | `at`, `key` | 真实键盘事件：`Enter` / `Tab` / `Escape` / `Backspace` / `Delete` / 方向键 / `Home` / `End` / `PageUp` / `PageDown` / `Space`，或单个字符。可加 `text` 明确要插入的字符。 |
| `scroll` | `at`, `dx` / `dy`（至少一个非 0）, `duration`（默认 0.3）, 可选 `x`,`y` / `selector`, `hover` | 用 `Input.dispatchMouseEvent` 的 `mouseWheel` 分帧滚；坐标不写就用光标当前位置。 |
| `wait` | `at`, `duration` | 只占时间线并记进 `rec.json`，不发事件。 |
| `waitFor` | `at`, `selector`（可加 `text`/`index`）/ `expr`，`gone:true`（等它消失），`timeout`（真实秒，默认 10），`optional` | 等元素出现、消失或 `expr` 为真再往下走。真实时间轮询，**边等边走虚拟时钟**（页面的轮询、过渡照常走），但等的这段**不截帧、不占时长**：等来的结果在下一帧直接出现，画面上是一个跳切。录制里元素一进 DOM 就算出现，入场动画留给后面的帧。等后台回包、算深度这类时长不定的事用它，不要用 `wait` 估时间。超时报错（`optional` 时记 `timed_out` 往下走）。 |
| `eval` | `at`, `expr` | **只能写在 `setup` 里**：在页面里执行一段 JS，结果记进 `rec.json.setup`。它和 `reads.expr` 可以返回 Promise，但等待时页面虚拟时间不走，不能等页面定时器或下一帧；改用 `waitFor` 轮询同步条件。每次 Chrome 请求默认限真实时间 60 秒，可用 `UIREC_TIMEOUT_MS` 调整毫秒数。用来开录前摆好数据，比如调页面自己的接口删掉上一遍录留下的草稿。录进画面的只能是真操作。 |

**元素锚点。** 这些地方的点都可以写成元素：`click` / `down` / `up` / `scroll` 的 `selector`，`move` 的 `to`，`drag` 的
`from` / `to` / `path` 里的点，`circle` 的 `center`。写法是
`{ "selector": ".cb-strip .cb-cell", "index": 3, "text": "画风", "frac": [0.5, 0.4], "dx": 0, "dy": -40 }`，各项含义：

- `text`：按 innerText、aria-label、title 挑元素，先找全等的再找包含的，只算看得见的元素；
- `index`：挑出来的第几个；
- `frac`：元素框里的相对位置，默认中心；
- `dx` / `dy`：再偏多少 CSS 像素。

锚点在动作开始那一帧量；`click` 和 `move` 在途中每帧重量一次。

时间线细节：每帧先执行落在该帧的操作（输入事件、移动光标层），再推进虚拟时钟一步 `1000/fps` ms，
然后截图。所以第 0 帧是动作（若有 at=0）已经作用后、时钟走了 1 帧的样子；操作的 `frame`
（以及 `click` 的 `press_frame`/`release_frame`、`drag`/`circle` 的 `end_frame`）都写在 `rec.json` 的 `operations` 里。

### `reads`：把页面状态写进 `rec.json`

```json
"reads": [
  { "name": "input", "selector": "#noteIn", "prop": "value" },
  { "name": "stats", "expr": "window.__stats" }
]
```

- `selector` + 可选 `index`（默认 0）、`prop`（默认 `auto`：有 `value` 读 `value`，否则读 `text`；
  还认 `value` / `text` / `html` / `checked` / `attr`（配 `attr`）/ `rect` 或其他属性名）。
- `expr`：任意 JS 表达式，`returnByValue` 求值。
- 在最后一帧后求值，存进 `rec.json` 的 `reads.<name>`。验收和重录对账靠它：
  例如输入范例读 `#noteIn` 的 `value` 应等于脚本里写的字；拖动示例读页面里数到的 pointermove 次数。

## 输出：`<帧目录>/`

- `000000.png` … `0000NN.png`：连续 PNG，数量等于 `frames`。
- `rec.json`：
  - `url`、`window`（`width/height/scale/output_width/output_height`）、`fps`、`duration`、`frames`、`frame_pattern`；
  - `script: { path, sha256 }`（脚本原始字节的 sha256）；`chrome: { product, revision }`；
  - `cursor`、`operations`（每个动作的类型、`at`、落点 `frame`，以及 `press_frame`/`release_frame`/`end_frame`、目标坐标等）；
  - `reads`：`reads` 块读回的值；
  - `video`、`gl`；`setup`（setup 里每个动作的记录，`eval` 带 `result`）、`setup_seconds`（setup 花的真实秒数）、
    `video_wait_timeouts`（`video:"page"` 下截图前等视频定位超时的次数，正常是 0）；
  - `motion`：`pixel_delta`、`min_changed_pixels`、`changed_pixels`（第 i 帧相对第 i-1 帧变化超过阈值的像素数，第 0 帧为 0）、
    `moving_frames`、`ranges:[{start,end,start_s,end_s}]`。帧号闭区间，供导演剪（哪几段画面真在动）。
    默认阈值：任一 RGB 通道差 > 8 计变化像素，变化像素 ≥ 16 算这一帧在动。

## 确定性：页面时间由录制器推进

同一脚本在同一台机器同一 Chrome 上录两遍，逐帧 PNG 的 sha256 相同（验收里 72 帧全同；只对默认的 `video:"clock"`、`gl:"none"` 比）。
录制器在页面脚本执行前注入虚拟时钟：

- `requestAnimationFrame` 的队列由录制器每帧按虚拟时间戳执行；`setTimeout` / `setInterval` 在推进每一步时按到期时间触发；
  `performance.now()`、`Date.now()`、`new Date()` 跟着虚拟时钟走，`Date` 基准固定为 `1700000000000`
  （2023-11-14T22:13:20Z）；`Math.random()` 用固定种子；`requestIdleCallback` 映射成 `setTimeout(0)`。
- CSS 动画、CSS 过渡、WAAPI 动画（`document.getAnimations()`）在加载期间就被钉在虚拟 t=0；
  每帧把它们的 `currentTime` 设成虚拟时间并暂停。有限动画用 `animations:"settle"` 等到停稳；
  无限动画不会等到结束，而是从 t=0 起逐帧走。
- `<video>` 暂停并把 `currentTime` 设成虚拟时间（声音静音）。
- 页面里的原生拖图片（`dragstart`）被拦掉；原生文字输入光标（caret 闪烁，由真实时间驱动）用
  `caret-color: transparent` 藏掉——需要光标就画在页面里（CSS 动画/元素随虚拟时钟走），指针由 `cursor` 层合成。
- 所有 CDP 调用（截图、输入、求值）走一条串行队列，截图和输入事件不会并发。
- 每帧取两次截图，**第一次丢弃**（把主线程样式和合成器里最新动画状态提交上来），只保存第二次；
  否则合成器里的 transform 偶尔会慢半帧，边缘抗锯齿色阶在两次录制间对不上。

### 做不到逐帧相同的情况，和办法

- **页面里有真 `<video>` 解码**：上面只是按虚拟时间设置 `currentTime`，浏览器解码/定位是异步的，某一帧可能拿到旧画面或延迟的解码帧，两次录制不一定逐像素相同（还可能因机器负载丢帧）。
  `video:"page"` 截图前会等每台在播或在定位的 video 定好（`readyState ≥ 2`、不在 seeking，最多 5 秒，超时计进
  `rec.json.video_wait_timeouts`），同机重录一般一样，但解码帧不保证逐字节相同。办法：
  1. 最稳：把视频先解成图片序列，在页面里用 `<img>`/canvas 按虚拟时钟切帧（自己写一个 `setTimeout`/rAF 驱动的帧号）。
  2. 把视频换成静帧/封面，运动交给页面 CSS/JS 动画（虚拟时钟能逐帧确定）。
  3. 一定要真 `<video>` 就接受它不保证逐帧哈希相同，只当素材用，别在验收里比它的帧哈希。
- **真实网络内容 / 实时数据**：页面 `fetch` 的结果、广告、在线字体、实时时间服务等随真实时间变，虚拟时钟管不到。
  把页面和素材（图片、字体、数据）落到本地 `file://`，或提供固定数据桩；`http://` 页至少要保证请求结果固定。
- **WebGL / WebGPU / GPU 合成、跨机器**：GPU 路径和不同 Skia/系统版本可能差抗锯齿色阶或渲染结果；默认 `gl:"none"`
  用 `--disable-gpu` 等无头标志走软件路径，同机同 Chrome 上哈希相同，但不承诺跨机器逐字节相同。
  `gl:"swiftshader"`（软件 WebGL）同机一般可复现但不保证；`gl:"gpu"` 跟显卡和驱动走，逐帧哈希不保证相同。
  页面要 WebGL 才改 `gl`，验收里别比这种镜头的帧哈希。
  要跨机器一致，把复杂 3D/滤镜先在目标环境渲染成图片再进页面，并用相同的 Chrome 版本与字体。
- **真实事件 / 多线程**：Worker/ServiceWorker 里的定时器、摄像头/麦克风、传感器、`IntersectionObserver` 等
  没有走这套虚拟时钟，或依赖异步调度；把这些逻辑换到主线程的 rAF/定时器/显式状态机，或用固定数据。
- **滚动**：默认滚动是瞬时的、按 wheel 事件推进，逐帧确定；页面若设置 `scroll-behavior: smooth`，平滑滚动由浏览器合成器异步完成，可能跨帧不齐，建议关掉平滑滚动。

## 踩过的坑，工具里已经处理

- **截图和输入并发会点偏**：所有 CDP 命令串行。
- **拖动一步太大 / 事件被合并**：`drag` / `circle` 按 ≤6px 采样成小步；按下后每帧先用页面里的
  `PointerEvent('pointermove')` 把该帧的中间采样点补发给按下（或 `setPointerCapture`）的目标，
  再发一次真实 `Input.dispatchMouseEvent mouseMoved`；**按下和抬起始终是真实 CDP 鼠标事件**。
  所以页面用 `pointermove` / `pointerdown` / `pointerup` 都能收到连续点，300px 拖动页面能收到几十次（验收要求 ≥20）。
- **`setPointerCapture` 在 CDP 下不生效**：脚本拦截 `Element.prototype.setPointerCapture` /
  `releasePointerCapture` 记下捕获目标；补发的 `PointerEvent` 直接派发给捕获目标（没有捕获就派给 pointerdown 目标），
  事件冒泡照常到 window/document。画的线跨出画布也不丢。
- **真鼠标在图片上拖会触发浏览器原生的「拖图片」并 pointercancel**：全局 capture 拦截 `dragstart` 的默认行为。
- **鼠标路过引出的悬停浮层**：`move`/`scroll` 支持 `"hover": false`，只移画出来的光标，面板不收到鼠标事件，浮层不出；
  平时移动仍是真鼠标事件。
- **光标截不到**：页面注入 `__uirec_cursor` 的 SVG 光标，默认开（`cursor: true`），固定在视口层、不接收事件、位置跟着每帧光标更新；
  `cursor: false` 不创建。
- **原生 caret 闪烁**：由真实时间驱动，已藏掉（见上）。
- **合成器慢半帧**：每帧截两次丢第一张（见上）。
- **页面在加载期间就播掉初始动画**：加载时用真实计时器把新出现的动画/过渡持续钉在虚拟 t=0，开录前才停掉这个真实计时器，改由每帧虚拟时钟同步。

## 接进成片：`assemble.py`

帧目录直接当一镜的 `src`：图片目录就是序列源，文件按名字排序，从 `000000.png` 起；`rec.json` 不是图片，不碍事。

**同帧率（推荐：录 24fps，成片 24fps）**：`frames` 照抄 `rec.json.frames`，不写 `seq_fps`。

```json
{ "fps": 24, "size": [1920, 1080], "kind": "ui",
  "shots": [
    { "id": "s01", "src": "frames/open",   "frames": 84,  "ui": true, "motion": "info", "note": "真实界面：换一部片" },
    { "id": "s02", "src": "frames/circle", "frames": 120, "ui": true, "motion": "info", "note": "真实界面：圈一下" }
  ] }
```

**帧率统一 24fps**：模板和范例都是 24fps，别自己改帧率再照抄帧数去合。录 24fps、成片 24fps 时 `frames` 照抄 `rec.json.frames`，不写 `seq_fps`。

**万一录的帧率和成片不同**：`seq_fps` 写录的帧率。`frames` 写的是**成片**帧数，等于录的秒数 × 成片 fps
（`rec.json.duration × 24`），不是 `rec.json.frames`；照抄 `rec.json.frames` 会报「取帧越界」——序列按时间重采样成 24fps 后帧数变了。

- `src` 从**剪辑表所在的目录**算起，不是从当前目录。剪辑表在 `film/cut.json`、帧在 `film/frames/open/`，就写 `frames/open`。
- 界面镜写 `"ui": true`，剪辑表顶层写 `"kind": "ui"`。`check.py` 只对 `ui:true` 的镜按局部变化面积量「不动」（见 `ui-film.md`）。
- `motion` 写 `info`：真实界面操作是变化的镜，不是 `plate` 静图推拉（`plate` 超过 24 帧会报错）。
- 成片尺寸由剪辑表的 `size` 决定；帧尺寸（`rec.json.window.output_width/height`）和它不同时用 `fit`（`cover`/`contain`）。
- **贴屏**：把录的界面贴进模型镜头里的手机或屏幕（`phone_paste.py`，或方案里的 `screen.media`）。它要 `f` 开头的连续 PNG，先转一份：

  ```bash
  mkdir -p plates/screen/circle && for p in frames/circle/[0-9]*.png; do cp "$p" "plates/screen/circle/f$(basename "$p")"; done
  ```

  贴屏是每个成片帧往前取 `ui_speed` 张界面帧：录成 24fps 时 `ui_speed` 写 1（模板和范例都录 24fps；用了别的帧率才要按 `seq_fps/24` 换算，不建议）。

## 录 Clapperboard 自己

模板在 `templates/uirec/clapperboard/`，公用部分在 `_cb.mjs`。**只用于独立、可丢弃的本地测试实例。** 不包含演示素材。脚本会修改灯的设置、重置草稿意见、小样选择、拼法、故事改动、设定卡或问题回答。不能对正式项目使用。录制与 `reads` 会保留可见信息，请只用虚构数据。

1. 在隔离实例中准备片名唯一的样片。用环境变量 `CB_URL` 指定本机实例地址（localhost 或回环地址），凭据不进脚本、日志或仓库。
2. `CB_DEMO_FILM` 指定当前示范片名。确认允许清除测试数据后才设置 `CB_DEMO_RESET=1`。
3. `node skill/scripts/uirec.mjs skill/templates/uirec/clapperboard/<名>.mjs --out frames/<名>`。按样片调整胶片位置、动作和时间，检查实际录制结果。

| 模板 | 演示与准备 | 帧数（24fps） |
|---|---|---|
| `open` | 从空片 `CB_DEMO_EMPTY` 切到有成片的目标片 | 84 |
| `circle` | 在首镜下方圈出补光区域并写意见 | 120 |
| `pick` | 最新版第 4 格挂至少两张画风小样；`CB_PICK=声音` 用第 5 格的声音小样 | 156 |
| `cut_reorder` / `cut_trim` | 建议六格等长；长按 0.46 秒拎起首格再拖动，后者再收短第 5 格 | 62 / 74 |
| `recam` | 第 5 格选轮廓简单的主体，需 WebGL 和深度模型，首次可能下载权重 | 132 |
| `retext` | 第 2 格有可编辑字幕，示例替换末尾九个字符 | 132 |
| `story` | 无成片，至少三张故事卡 | 108 |
| `lamp` | 版本 `v1` 仅有一项带图建议，`CB_DEMO_IDEA` 指定其 id | 132 |
| `card` | `CB_DEMO_CARD` 指定入片即打开的设定名，至少两张候选 | 156 |
| `compare` | 有两个可对比的版本，第 3 格内容不同 | 144 |

`_cb.mjs` 里有什么：

- `frame`：视口 1280×720、`scale 1.5`（每帧 1920×1080）、24fps、光标开、`video:"page"`。
- `enter({ film, rail, park, cards, bubble, chat, preclean, firstRun, before, extra })` 生成 `setup`，依次是：
  0. 先把 `localStorage['cb-quiet']` 设成 `'1'`：这是页面的总开关，开着时「怎么用」第一屏不自己弹、各处「第一次出现时说一句」的提示都不出（录屏的浏览器每次都是新的，不设它们会盖住板子、拦住点击）。想演第一屏或提示传 `firstRun:true`，不设这把键。自己写的走查脚本也用这一把键；
  1. 点掉「预览版说明」；
  2. 宿主侧栏点 Clapperboard，再收起宿主侧栏；
  3. 在片子栏点 `film`，然后按 `rail` 开或关片子栏；
  4. `chat:false` 收起导演栏（默认开着），再跑 `extra`；
  5. **开录前收干净**（`tidy`）：等一进片就自己弹出来的「设定」面板（种子测试图）和灯的气泡，点它们的 ×（按 `data-act` 找：`close` / `put-away`），等它们消失——默认两样都收，**第 0 帧干净**。想演它们：`cards:true`（设定面板）/ `bubble:true`（灯气泡）；`preclean:false` 跳过（只给 `open` 用，见下）；
  6. 等画面定好（空片不等）；
  7. 光标停到 `park`（只在画面里挪画出来的光标，不发悬停）。

  `before` 排在最前面跑，用来清数据。
  `extra` **按数组顺序排、每步隔 `step.gap` 秒（默认 0.4）**——它不是 `actions` 的 `at`，步骤里写 `at` 会被这里排的时间盖掉；要等更久就把上一步的 `gap` 调大，或写 `waitFor`。
- `tidy({cards,bubble})`：上面那组「开录前收干净」的 setup 步，也可以自己铺进 `extra`。等浮层出现再点，是因为页面异步挂面板，点早了它还会再弹。
- `quietLamp` 调静音，`clearDrafts`、`clearPicks`、`clearCut` 会清除对应演示数据。
- `cell(i, frac)`：胶片第 i 格（从 0 数）；`pictureReady`：画面那台 video 已经能看（给 `waitFor` 的 `expr` 用）。

写新模板时注意：

- 开录前收干净是 `enter` 默认做的（`tidy`），新模板只要用 `enter()` 就有干净的第 0 帧；想演灯或设定面板就传 `bubble:true` / `cards:true`（气泡被 `收起` 两次或 `quietLamp` 调静音后不会再自己弹，要演就得用没收过的数据）。
- 等后台的事用 `waitFor`，比如回包、算深度、导演交东西。等的那段不进画面。
- `waitFor` 等来的那一帧，页面可能正停在半截动画里（比如墙重新挂上时的淡入），下一帧就播完了，录出来是一帧闪，`check.py` 会报「孤立帧」。
  在同一个 `at` 上紧跟一条 `settle(at)`（`_cb.mjs`），等有限时长的动画播完再截这一帧。
- 光标别停在胶片上，也别带着真事件从胶片上划过。指针落在哪一格，画面就预览哪一格，录出来是一两帧的闪，`check.py` 会报「孤立帧」。
  开录时光标停在画面里（`enter` 默认 `park:[760,400]`）；要去胶片，先用 `hover:false` 挪到那格上方，再从上方点进去。
- 点中一镜后，有小样墙的那一镜，墙会自己打开；这时再按「画风」反而会把墙关上。墙上点一张只是看看（盖在画面上，不进输入口），要再点 `[data-act="wall-use"]`（用这个样子）才记下。没有小样的那一种，按下去只出一句「这个镜头还没有…小样」和按钮 `[data-act="wall-ask"]`（让导演出小样），点了才往输入口放一条。
- 换角度用 `gl:"swiftshader"`，用 `waitFor` 等待白模。新版本要重新挂小样，录制前核对。

## 和检查门的关系

- **`motion.py` 的错位重剪**：同一条录像里如果硬换取景（推近一点、挪一点再硬切），会被判错位重剪 FAIL。
  要换景/换机位就**分两镜各录一遍**，或者让取景连续推拉（不要硬切）。
- **`check.py` 的「不动」**：现有 64 宽模糊灰度差口径对界面镜头偏严——只有一行字逐字出现、只有光标或一条线在动也会算静帧，
  容易逼导演加无意义推拉；口径和界面产品片的说明见 `references/ui-film.md`。录之前先看那一份。
  不要为了过旧口径在 `uirec` 里造假运动；`rec.json.motion.ranges` 给的是像素真变化的帧区间，可用于剪接和说明。

## 局限

- 单页视口录制；不支持系统级录屏、多标签、原生弹窗/权限框、浏览器地址栏；`<select>` 下拉等原生控件截图可能不在 surface 里。
- 页面自己开的 `alert`/`confirm` 会卡住页面（CDP 没自动处理），不要录这种交互。
- 真视频解码、WebGL、实时网络不保证逐帧相同（见上）。
- 录制耗时取决于分辨率、页面复杂度和渲染环境。
