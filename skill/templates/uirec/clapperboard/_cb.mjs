// 录 Clapperboard 自己：这一组镜头脚本共用的地址、取景和「进页面」准备步骤（setup，不进画面）。
// 不是镜头脚本本身；open.mjs、circle.mjs… 都从环境变量 CB_URL 读地址。录屏器在操作表和日志中遮掉地址里的令牌，不处理画面像素。
export const CB_URL = process.env.CB_URL;
// 录制会直接改写或清理演示项目的草稿。只允许隔离的本机测试实例。
export function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`请先设置 ${name}，见 references/ui-recording.md`);
  return value;
}
if (process.env.CB_DEMO_RESET !== '1') throw new Error('仅限可丢弃的演示实例，确认允许清理草稿后设置 CB_DEMO_RESET=1');
const endpoint = new URL(required('CB_URL'));
if (!['http:', 'https:'].includes(endpoint.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) throw new Error('CB_URL 只允许指向本机演示实例');
export const film = required('CB_DEMO_FILM');

// 取景：视口 1280×720、scale 1.5 → 每帧 1920×1080（成片尺寸），24fps（和成片同帧率，剪辑表 frames 直接写 rec.json.frames），界面元素够大。video 归页面管（点哪一格就跳哪一格）。
export const frame = { url: CB_URL, width: 1280, height: 720, scale: 1.5, fps: 24, cursor: true, video: 'page' };

// 看片页上：当前画面那台 video 有画了、不在定位（点开片、切镜之后用 waitFor 等它；等的那段不截帧，不出黑帧）
export const pictureReady = "(() => { const v = document.querySelector('.cb-frame video'); return !!v && v.readyState >= 2 && !v.seeking; })()";
// 同上，但空片（没有成片、没有 video）也算好了：setup 里用
const pictureOrEmpty = "(() => { const v = document.querySelector('.cb-frame video'); return !v || !v.getAttribute('src') || (v.readyState >= 2 && !v.seeking); })()";

// 录制中 waitFor 等来的那一帧，页面可能正在半截动画里（比如墙重新挂上时的淡入），下一帧就播完了，
// 录出来是一帧闪（check.py 报「孤立帧」）。在同一个 at 上紧跟一条 settle(at)：等所有有限时长的动画播完再截这一帧。
const SETTLED = "document.getAnimations().every(a => a.playState !== 'running' || !isFinite(a.effect.getComputedTiming().endTime))";
export const settle = at => ({ at, type: 'waitFor', expr: SETTLED, timeout: 5, optional: true });

// 宿主弹框上的关闭键：只有图标、没有字的那一个，或者名字就叫「关闭」的
const DIALOG_CLOSE = "[...document.querySelectorAll('[role=dialog] button, dialog button')].find(b => b.getAttribute('aria-label') === '关闭' || !b.innerText.trim())";

const r3 = v => Math.round(v * 1000) / 1000;

// 进页面（setup）：before（清数据的 eval）→ 第一次打开才弹的「预览版说明」点「继续」→ 宿主侧栏点 Clapperboard → 收起宿主侧栏
// → film：在片子栏里点开这部片（片子栏折着就先打开）→ rail:false 时再把片子栏折起 → extra（这一镜自己的准备动作）
// → 开录前收干净（tidy：关掉自己弹出来的「设定」面板和灯的气泡，见下）→ 等画面定好 → 光标停到 park（只挪画出来的光标，不发悬停）。
// park：开录时光标停在哪（CSS 像素）。别停在胶片上：指针落在哪一格，画面就预览哪一格。
// cards:false（默认）：开录前把一进片就自己打开的「设定」面板（里面是种子测试图）关掉；想演它就传 cards:true。
// bubble:false（默认）：开录前把灯的气泡（它在板头下面，把画面往下推）点收起（那个 ×）；想演它就传 bubble:true（要数据还没被收静音）。
// chat:false：把导演栏收起来（拖分栏线到最右）。默认开着（chat:true）。注意：有条进输入口时看片页会自己把导演栏再打开。
// extra：开录前这一镜自己的准备动作，**按数组顺序排，每步隔 step.gap 秒（默认 0.4）**，不是 actions 的 at ——
//   不要给 extra 里的步骤写 at，写了也会被这里排的时间盖掉。要等更久就把上一步的 gap 调大，或用 waitFor。
export function enter({ film = null, rail = false, park = [760, 400], cards = false, bubble = false, chat = true, preclean = true, firstRun = false, before = [], extra = [] } = {}) {
  const steps = [];
  let t = 0;
  const add = (step, gap = 0.25) => { steps.push({ at: r3(t), ...step }); t += gap; };
  // 新浏览器第一次打开会自己弹出「怎么用」那一屏，各处还有「第一次出现时说一句」的小提示（17-guide.js）：录屏的浏览器每次都是新的，
  // 不关掉它们会盖住板子、拦住点击。页面有一个总开关：localStorage 的 cb-quiet 是 '1' 时，第一屏不自己弹、所有提示都不出
  // （手动点「怎么用」仍然能开）。页面每次都现读这把键，不用重载；万一第一屏已经开着（板子先于这一步挂上了）才重载一次。
  // 想演第一屏或那些提示的模板：enter({ firstRun: true })，不设这把键。别的走查脚本也用这一把键。
  if (!firstRun) {
    add({ type: 'eval', expr: "(() => { localStorage.setItem('cb-quiet', '1'); if (!document.querySelector('.cb-guide')) return 'quiet'; setTimeout(() => location.reload(), 50); return 'quiet, reloading' })()" }, 0.6);
    add({ type: 'waitFor', expr: "document.readyState === 'complete' && !document.querySelector('.cb-guide')", timeout: 20 }, 0.3);
  } else add({ type: 'eval', expr: "(localStorage.removeItem('cb-quiet'), 'first run as a new machine sees it')" }, 0.1);
  for (const step of before) add(step, 0.1);
  add({ type: 'click', selector: 'button', text: '继续', optional: true, findWait: 3, move: 0 });
  add({ type: 'waitFor', selector: 'button', text: '继续', gone: true, timeout: 5 });
  // 没登录模型的机器，宿主会晚几百毫秒弹出「开始使用」登录框，遮罩盖住整页：先等它出来、关掉（不点「登录」）；没有就跳过
  add({ type: 'waitFor', expr: `!!${DIALOG_CLOSE}`, timeout: 2, optional: true }, 0.1);
  add({ type: 'eval', expr: `(() => { const b = ${DIALOG_CLOSE}; if (!b) return 'no dialog'; b.click(); return 'dialog closed'; })()` }, 0.4);
  add({ type: 'click', selector: 'button[aria-label="Clapperboard"]', move: 0 }, 0.4);
  // 页面刚打开时第一下可能点了没反应：等一会儿还没进看片页，就再点一次
  add({ type: 'waitFor', selector: '.cb-split-root', timeout: 6, optional: true });
  add({ type: 'eval', expr: `document.querySelector('.cb-split-root') ? 'in' : (document.querySelector('button[aria-label="Clapperboard"]')?.click(), 'clicked again')` }, 0.4);
  add({ type: 'waitFor', selector: '.cb-split-root', timeout: 20 });
  add({ type: 'click', selector: 'button[aria-label="收起侧边栏"]', move: 0, optional: true, findWait: 2 }, 0.8);
  if (film) {
    add({ type: 'click', selector: '.cb-head .cb-split-railbtn[aria-expanded="false"]', move: 0, optional: true, findWait: 1 }, 0.6);
    add({ type: 'click', selector: '.cb-rail-item .cb-rail-entry', text: film, move: 0 }, 0.4);
    add({ type: 'waitFor', selector: '.cb-head', text: film, timeout: 15 });
  }
  if (!rail) add({ type: 'click', selector: '.cb-head .cb-split-railbtn[aria-expanded="true"]', move: 0, optional: true, findWait: 1 }, 0.6);
  else add({ type: 'click', selector: '.cb-head .cb-split-railbtn[aria-expanded="false"]', move: 0, optional: true, findWait: 1 }, 0.6);
  if (!chat) add({ type: 'drag', from: { selector: '.cb-split-chatbar' }, to: [1279, 360], duration: 0.3 }, 0.8);
  for (const step of extra) add(step, step.gap ?? 0.4);
  // preclean:false 只给 open 用——它自己在 extra 里先把新片看一遍、收干净（见 open.mjs），这里不再重复等。
  if (preclean) for (const step of tidy({ cards: !cards, bubble: !bubble })) add(step, 0.2);
  add({ type: 'waitFor', expr: pictureOrEmpty, timeout: 15 });
  add({ type: 'move', to: park, duration: 0.1, hover: false }, 0.3);
  return steps;
}

// 开录前收干净：一进片就自己弹出来、占掉画面位置的两样东西——「设定」面板（里面的图是种子测试用的）和灯的气泡。
// 默认两样都收（enter 调它）：页面是异步把面板挂上来的，点早了它还会再弹，所以先等到它在、再点它的 ×（按 data-act 找：close / put-away，不按字找）、再等它消失。
// 页面不让设定面板和气泡同时开着（一次只问一件事）：一样收掉以后另一样才弹出来，所以最后再看一眼面板。
// 只在 setup 里跑（不进画面）。想演灯或设定：enter({ bubble: true }) / enter({ cards: true }) 跳过对应的收尾。
export function tidy({ cards = true, bubble = true } = {}) {
  const steps = [];
  if (!cards && !bubble) return steps;
  const waitOn = (sel, timeout) => ({ type: 'waitFor', expr: `!!document.querySelector(${JSON.stringify(sel)})`, timeout, optional: true });
  const waitOff = (sel, timeout) => ({ type: 'waitFor', expr: `!document.querySelector(${JSON.stringify(sel)})`, timeout, optional: true });
  const clickClose = (sel) => ({ type: 'click', selector: sel, move: 0, optional: true, findWait: 1 });
  const any = ".cb-cards-panel, .cb-ask";
  // 先等第一个自己弹出来的浮层（两样都没有就等满 2 秒走人）
  steps.push({ type: 'waitFor', expr: `!!document.querySelector(${JSON.stringify(any)})`, timeout: 2, optional: true });
  if (cards) {
    steps.push(waitOn('.cb-cards-panel', 0.7), clickClose('.cb-cards-panel [data-act="close"]'), waitOff('.cb-cards-panel', 2));
  }
  if (bubble) {
    steps.push(waitOn('.cb-ask', 0.7), clickClose('.cb-ask [data-act="put-away"]'), waitOff('.cb-ask', 2));
    if (cards) steps.push(waitOn('.cb-cards-panel', 0.9), clickClose('.cb-cards-panel [data-act="close"]'), waitOff('.cb-cards-panel', 2));
  }
  return steps;
}

// 开录前把某部片的「灯」调静音（灯的列表底下的开关「导演有话时自动弹出来」关掉）：灯的数字还亮着，但气泡不会自己弹出来。
// 只给 open 用：它要在录制中途换进一部片，setup 里没机会点掉换片后才弹的气泡；其余模板靠 enter 默认的 tidy 把它收起。
// 想演灯气泡的模板别调它（或在 setup 里传 lampQuiet:false 把灯重新打开）。
export function quietLamp(title) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    await j('/api/clapperboard.film.update', { film: film.id, lampQuiet: true });
    return 'quiet';
  })()`;
  return { type: 'eval', expr };
}

// 重录用：开录前删掉这部片里上一遍录留下的草稿意见（只删他自己的、还没发出去的；kinds 限定种类，如 ['frame']，不给就全删）。
// 只在独立演示实例使用，明确传入需要重置的草稿种类。
// 注意「换个角度」留下的意见，后台存的 kind 是 `camera`，不是界面上的名字 recam；调用方写 'recam' 时按 camera 筛（两个名字都认）。
// 走插件自己的接口（同源、带登录 cookie），是 setup 里的 eval，不进画面。
export function clearDrafts(title, kinds = null) {
  const mapped = kinds && kinds.map(k => (k === 'recam' ? 'camera' : k));
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    const { notes } = await j('/api/clapperboard.film?id=' + encodeURIComponent(film.id));
    const kinds = ${JSON.stringify(mapped)};
    let n = 0;
    for (const note of notes || []) {
      if (note.state !== 'draft' || note.by !== 'owner' || (kinds && !kinds.includes(note.kind))) continue;
      const result = await j('/api/clapperboard.note.update', { film: film.id, note: note.id, rev: note.rev || 0, delete: true });
      if (result?.error || result?.code) throw new Error('草稿已变，请重新录制');
      n++;
    }
    return n;
  })()`;
  return { type: 'eval', expr };
}

// 在胶片上把第 i 格拎起来挪位置：按下 → 原地停住约 0.46 秒（等页面认定不是拖进度，把格子拎起来）→ 拖到目标 → 松手。
// 页面判定的规矩：按下后移动超过 5px 就是拖进度（scrub），长按 400ms 定时器被取消；
// 按住不动满 400ms 才拎起来（格子歪一点、有阴影）。所以不能写成一条按下就走的 drag：要先 down，原地 move 够 11 帧，
// 再 move 到目标，最后 up。
//   from / to：元素锚点（{selector,index,frac}）或坐标。**to 别锚在格子上**：拎起来以后别的格子会挪开让位，格子自己的
//   位置一边拖一边变；锚在不动的容器（如 .cb-film 的 frac）或写坐标。from 用 cell(i, frac) 就行。
//   hold：从按下到开始移动的秒数（24fps 下 0.46s = 11 帧：按下后原地 10 帧，第 11 帧才动；页面定时器第 10 帧末尾已到点）。
//   move：拖动段时长（秒）。after：松手后到下一步的间隔（只给 gap 用）。
// 返回 4 步，每步带 at（绝对时间，照常写进 actions）和 gap（相对下一步的秒数，给 enter 的 extra 用：去掉 at 就按 gap 排）。
export function liftDrag({ at = 0, from, to, hold = 0.46, move = 0.6, after = 0.3 } = {}) {
  const fps = frame.fps;
  const f0 = Math.round(at * fps);
  const holdFrames = Math.max(2, Math.round(hold * fps));   // 0.46 → 11：第 0..11 帧是按下和静止，第 11 帧开始动
  const moveFrames = Math.max(2, Math.round(move * fps));
  const sec = f => Math.round((f / fps) * 1000) / 1000;
  const raw = [
    { f: f0, type: 'down', ...from },
    { f: f0 + 1, type: 'move', to: from, duration: (holdFrames - 1) / fps },
    { f: f0 + holdFrames, type: 'move', to, duration: moveFrames / fps },
    { f: f0 + holdFrames + moveFrames, type: 'up', ...to }
  ];
  return raw.map((s, i) => {
    const { f, ...rest } = s;
    const gap = i + 1 < raw.length ? (raw[i + 1].f - f) / fps : after;
    return { at: sec(f), ...rest, gap };
  });
}

// 重录用：把某部片里小样墙上已经挑过、还没发出去的选择清空（sample.pick picks:[]），下一遍点同一张才是「选上」不是「取消」。
export function clearPicks(title) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    const walls = await j('/api/clapperboard.samples?film=' + encodeURIComponent(film.id));
    let n = 0;
    for (const w of Array.isArray(walls) ? walls : []) {
      if (!w.picked || !w.picked.length) continue;
      const r = await j('/api/clapperboard.sample.pick', { film: film.id, id: w.id, picks: [] });
      if (!r.error && r.code !== 'already_sent') n++;
    }
    return n;
  })()`;
  return { type: 'eval', expr };
}

// 胶片上第几镜（从 0 数）那一格；frac 是格子里的位置
export const cell = (i, frac = [0.5, 0.5]) => ({ selector: '.cb-strip .cb-cell', index: i, frac });

// 重录用：清掉这部片里他上一遍「加入」的拼法草稿（cut.clear；已经发出去的不动）。
export function clearCut(title) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    const r = await j('/api/clapperboard.cut?film=' + encodeURIComponent(film.id));
    if (r && r.state === 'draft') { await j('/api/clapperboard.cut.clear', { film: film.id }); return 'cleared'; }
    return r && r.state || 'none';
  })()`;
  return { type: 'eval', expr };
}

// 重录用：把他在某部片故事卡上还没发出去的改动全撤（story.clear，和板子上「全撤」一样；已经发出去的不动）。
export function clearStory(title) {
  const expr = `(async () => {
    const j = async (u, b) => (await fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : undefined)).json();
    const film = (await j('/api/clapperboard.films')).films.find(f => f.title === ${JSON.stringify(title)});
    if (!film) return 'no film';
    const s = await j('/api/clapperboard.story?film=' + encodeURIComponent(film.id));
    const st = s && s.changes && s.changes.state;
    if (st && st !== 'sent') { await j('/api/clapperboard.story.clear', { film: film.id }); return 'cleared ' + st; }
    return st || 'none';
  })()`;
  return { type: 'eval', expr };
}
