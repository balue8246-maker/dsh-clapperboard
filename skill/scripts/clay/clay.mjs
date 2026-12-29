#!/usr/bin/env node
// 白模的命令：check 查写法，render 出视频，still 出一张，over 叠在画面上看对没对准，points 报人手脚和东西在画面上的位置，
// grid 给画面画上坐标格好读点，
// aim 从几个点反算镜头，where 把画面上的点换成房间里的位置，who 从头和手在画面上的点算出一个人怎么站，
// previs 在开拍前逐帧复核：左机位右顶拍，挡脸/遮挡/出画/太小，还能给不挡脸的挪机位建议。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { problems, lost, nameOf, called, stands, handles, project, cameraAt, thingAt, personAt, skeleton } from './core.mjs'
import { drawFrame, png, sizeOf } from './render.mjs'
import { aim, between, where, who } from './aim.mjs'
import { fitPeople, marks, rightSize, standBack } from './fit.mjs'
import { analyzeFrame, compareShifts, defaultFrames, defaultShifts, dualLayout, renderDualSheet } from './previs.mjs'

const HELP = `用法：
  node clay.mjs check  <白模.json> [--his <他摆过的那份.json>]
  node clay.mjs render <白模.json> -o clay.mp4 [--width 1280]
  node clay.mjs still  <白模.json> -f <镜内帧> -o x.png [--width 1280]
  node clay.mjs over   <白模.json> -f <镜内帧> --photo <那一帧的画面，或整条片子> -o over.png [--width 1280]
  node clay.mjs points <白模.json> -f <镜内帧>
  node clay.mjs set    <白模.json>（他亲手摆过的头和手脚，各在哪，由 clay_shot.py 来叫）
  node clay.mjs grid   <片子或图> [-f <帧>] [--crop 横,竖,宽,高] [--light 2] [--size 1920x1080] -o grid.png
  node clay.mjs aim    <点.json> [--into <白模.json>]
  node clay.mjs where  <白模.json> -f <镜内帧> --px "620,815 679,860" [--z 0.75 | --y 2 | --x 1 | --long 0.18（给一样东西的两头和它的真实长度，算中间那点）]
  node clay.mjs who    <白模.json> -f <镜内帧> --head "头顶横,竖 下巴横,竖" [--to "面朝哪一点的x,y" | --turn 度] [--lean 度] [--height 1.7] [--lh "横,竖[,离地几米]"] [--rh "横,竖[,离地几米]"]
  node clay.mjs previs <白模.json> [-f 0,24,48] [--focus id1,id2] [--width 640] [-o previs.png] [--json report.json] [--suggest] [--strict]
    previs 拍前复核：左机位、右顶拍（--width 是整张拼图宽）；--json 写完整报告，--suggest 附候选机位得分，--strict 严重挡脸/遮挡/出画返回 3`
const ffmpeg = process.env.FFMPEG || 'ffmpeg'
const die = (text, code = 1) => { console.error(text); process.exit(code) }
// While it is being built the camera and the room come first: nobody in it yet is no reason to refuse a look.
const wrong = (s, early) => problems(s).filter((x) => !(early && x === '至少要有一个人或一样能拖的东西'))
const load = (path, early) => {
  let s
  try { s = JSON.parse(readFileSync(resolve(path), 'utf8')) } catch (e) { die(`${path} 读不了：${e.message}`) }
  const bad = wrong(s, early)
  if (bad.length) die(`${path} 有 ${bad.length} 处不对：\n- ${bad.join('\n- ')}`)
  return s
}
const out = (path, data) => { const p = resolve(path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); console.log(p) }

async function render(scene, path, width) {
  const [w, h] = sizeOf(scene, width), p = resolve(path)
  mkdirSync(dirname(p), { recursive: true })
  const ff = spawn(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', String(scene.fps), '-i', 'pipe:0',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', p], { stdio: ['pipe', 'inherit', 'inherit'] })
  const ended = new Promise((go, no) => { ff.on('error', () => no(Error('找不到 ffmpeg，先跑 doctor.py'))); ff.on('close', (c) => (c ? no(Error('ffmpeg 没写成')) : go())) })
  ff.stdin.on('error', () => {})
  // Frames are drawn side by side and written in order; no more than a few wait in memory.
  const hands = Math.max(1, Math.min(8, availableParallelism() - 2, scene.frames)), done = new Map(), all = []
  let next = 0, wrote = 0, wake = () => {}
  const give = (k) => { if (next < scene.frames && next < wrote + hands * 3) k.postMessage(next++); else k.idle = true }
  for (let i = 0; i < hands; i++) {
    const k = new Worker(fileURLToPath(import.meta.url), { workerData: { scene, w, h } })
    k.on('message', ({ f, rgb }) => { done.set(f, rgb); give(k); wake() })
    k.on('error', (e) => { ff.kill(); die(e.stack || String(e)) })
    all.push(k); give(k)
  }
  try {
    while (wrote < scene.frames) {
      const rgb = done.get(wrote)
      if (!rgb) { await Promise.race([new Promise((go) => { wake = go }), ended]); if (ff.exitCode) break; continue }
      done.delete(wrote++)
      if (!ff.stdin.write(Buffer.from(rgb.buffer))) await Promise.race([once(ff.stdin, 'drain'), ended])
      for (const k of all) if (k.idle) { k.idle = false; give(k) }
    }
    ff.stdin.end()
    await ended
  } finally { for (const k of all) k.terminate() }
  console.log(`${p} ${w}x${h} ${scene.frames} 帧`)
}
// One frame as pixels. From a film it is that very frame, counted from 0; a still is itself.
function look(path, f, w, h, more = '') {
  const film = /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(path), vf = `${film ? `select=eq(n\\,${f}),` : ''}${more}scale=${w}:${h}`
  const r = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-i', resolve(path), '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: w * h * 3 + 1024 })
  if (r.status !== 0 || r.stdout.length !== w * h * 3) die(`${path} ${film ? `第 ${f} 帧` : ''}读不成画面：${String(r.stderr || r.error?.message || '').trim() || '没有这一帧'}`)
  return new Uint8Array(r.stdout)
}
const DIGIT = [[7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 1, 1, 1], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7]] // 0 to 9, three dots across and five down
// The picture with its own pixel numbers on it, so a corner can be read off instead of guessed.
function grid(path, f, opt) {
  const probe = spawnSync(process.env.FFPROBE || ffmpeg.replace(/ffmpeg([^/]*)$/, 'ffprobe$1'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', resolve(path)], { encoding: 'utf8' })
  const own = String(probe.stdout || '').trim().split(',').map(Number), [W, H] = opt.size ? opt.size.split('x').map(Number) : own
  if (!(W > 0 && H > 0 && own[0] > 0)) die(opt.size ? '--size 写成 1920x1080' : `${path} 读不出宽高`, 2)
  const [cx, cy, cw, ch] = opt.crop ? opt.crop.split(',').map(Number) : [0, 0, W, H]
  if (![cx, cy, cw, ch].every(Number.isFinite) || cx < 0 || cy < 0 || cw < 20 || ch < 20 || cx + cw > W || cy + ch > H) die(`--crop 写 横,竖,宽,高，要落在 ${W}x${H} 里`, 2)
  const k = 1600 / cw, w = 1600, h = Math.round(ch * k / 2) * 2, light = Math.min(4, Math.max(1, +(opt.light || 1)))
  const pic = look(path, f, w, h, `scale=${W}:${H},crop=${cw}:${ch}:${cx}:${cy},${light > 1 ? `eq=gamma=${light},` : ''}`)
  const step = [5, 10, 20, 50, 100, 200].find((s) => s * k >= 60) || 200, bold = step * 5
  const dot = (x, y, c, a) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 3; for (let j = 0; j < 3; j++) pic[i + j] = pic[i + j] * (1 - a) + c[j] * a }
  const label = (n, x, y) => { const s = String(n), z = 3, wide = s.length * 4 * z + z; for (let j = 0; j < 7 * z; j++) for (let i = 0; i < wide; i++) dot(x + i, y + j, [0, 0, 0], 0.72); [...s].forEach((d, q) => DIGIT[d].forEach((row, r) => { for (let b = 0; b < 3; b++) if (row >> (2 - b) & 1) for (let j = 0; j < z; j++) for (let i = 0; i < z; i++) dot(x + z + (q * 4 + b) * z + i, y + z + r * z + j, [255, 235, 80], 1) })) }
  const xs = [], ys = []
  for (let v = Math.ceil(cx / step) * step; v < cx + cw; v += step) xs.push(v)
  for (let v = Math.ceil(cy / step) * step; v < cy + ch; v += step) ys.push(v)
  for (const v of xs) for (let y = 0; y < h; y++) dot(Math.round((v - cx) * k), y, v % bold ? [90, 220, 255] : [255, 90, 90], v % bold ? 0.38 : 0.75)
  for (const v of ys) for (let x = 0; x < w; x++) dot(x, Math.round((v - cy) * k), v % bold ? [90, 220, 255] : [255, 90, 90], v % bold ? 0.38 : 0.75)
  for (const v of xs) { label(v, Math.round((v - cx) * k) + 2, 2); if (h > 500) label(v, Math.round((v - cx) * k) + 2, h - 24) }
  for (const v of ys) if ((v - cy) * k > 26) { label(v, 2, Math.round((v - cy) * k) + 2); label(v, w - 64, Math.round((v - cy) * k) + 2) }
  console.log(`格子每 ${step} 一条，数字就是 ${W}x${H} 画面上的像素${cw < W || ch < H ? `，这是 ${cx},${cy} 起 ${cw}x${ch} 的一块` : ''}`)
  return png(pic, w, h)
}
function over(scene, f, photo, width) {
  const [w, h] = sizeOf(scene, width), shown = look(photo, f, w, h)
  const ids = new Uint8Array(w * h), clay = drawFrame(scene, f, w, h, { ids }), pic = shown, edge = (k) => ids[k] !== ids[k + 1] || ids[k] !== ids[k + w]
  const ink = [[255, 64, 90], [0, 190, 255], [255, 190, 0], [60, 220, 120], [220, 90, 255], [255, 130, 40]]
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x, line = edge(k) || edge(k - 1) || edge(k - w), c = line && ink[(Math.max(ids[k], ids[k + 1], ids[k + w], ids[k - 1], ids[k - w]) - 1) % ink.length]
    for (let i = 0; i < 3; i++) pic[k * 3 + i] = c ? c[i] : pic[k * 3 + i] * 0.62 + clay[k * 3 + i] * 0.38
  }
  return png(pic, w, h)
}
function points(scene, f) {
  const [W, H] = scene.size || [1920, 1080], c = cameraAt(scene, f), at = (p) => { const q = project(c, W / H, p); return q.z > 0 ? [Math.round(q.u * W), Math.round(q.v * H)] : null }, o = {}
  for (const h of handles(scene, f)) if (!h.path.endsWith('.turn')) o[h.path] = at(h.at)
  for (const id of Object.keys(scene.things || {})) o[id] = at(thingAt(scene, id, f).at)
  return o
}

// What he set by hand on people: in words for the video model, and where the body then is in the picture, for clay_shot.py to
// hold the new take against.
function set(scene) {
  const [W, H] = scene.size || [1920, 1080]
  return (scene.his || []).filter((x) => scene.people?.[x.path.split('.')[0]]).map(({ path, f }) => {
    const p = scene.people[path.split('.')[0]], c = cameraAt(scene, f), at = marks(skeleton(p, personAt(p, f)))
    return { path, f, all: (p.keys || []).length === 1, name: called(scene, path), says: stands(scene, path, f), at: Object.fromEntries(Object.entries(at).map(([i, q]) => [i, project(c, W / H, q)]).filter(([, q]) => q.z > 0).map(([i, q]) => [i, [q.u, q.v]])) }
  })
}

function doAim(file, into) {
  let ask
  try { ask = JSON.parse(readFileSync(resolve(file), 'utf8')) } catch (e) { die(`${file} 读不了：${e.message}`) }
  const r = aim(ask)
  if (r.bad) die(`${file} 有 ${r.bad.length} 处不对：\n- ${r.bad.join('\n- ')}`)
  console.log(`每个点差多少像素：${r.off.map((x) => `${x.name}${r.keys.length > 1 ? `@${x.f}` : ''} ${x.off}`).join('，')}\n平均 ${r.mean} 像素`)
  if (Object.keys(r.sizes).length) console.log(`算出来的尺寸（米）：${Object.entries(r.sizes).map(([k, v]) => `${k} ${v}`).join('，')}`)
  if (r.left) console.log(`${r.odd[0].name} 对不上，没用它：照别的点算，它该在 ${r.odd[0].near.join(',')}。看看是读错了还是尺寸写错了。平均数不含它`)
  else if (r.odd.length) console.log(`这几个对不上，多半是读错了点或尺寸写错了：${r.odd.map((x) => x.name).join('、')}`)
  if (r.shaky > 0.06) console.log(`镜头还不稳：读点差 5 像素，镜头就会跑开 ${Math.round(r.shaky * 100)}%。这些点太挤在一条线或一个面上，再加两三个别处的：桌子近处的角、桌上东西的底、地上的点。`)
  const wild = r.keys.find((k) => k.at[2] < 0.2 || k.lens > 80 || k.lens < 16)
  if (wild) console.log(`这个镜头不像真的（高 ${wild.at[2]} 米，焦距 ${wild.lens}）。多半有样东西的位置或方向写错了，比如桌子和窗其实不平行。`)
  if (r.twoWays) console.log('有两种镜头位置都说得通。再加一两个不在同一个平面上的点，或给个 lens。')
  console.log(JSON.stringify({ camera: { keys: r.keys } }))
  if (into) { const s = JSON.parse(readFileSync(resolve(into), 'utf8')); s.camera = { ...s.camera, keys: r.keys }; const bad = wrong(s, true); if (bad.length) die(`写进去以后 ${into} 有 ${bad.length} 处不对，没存：\n- ${bad.join('\n- ')}`); out(into, JSON.stringify(s, null, 1) + '\n') }
}
function doWhere(scene, f, opt) {
  const [w, h] = scene.size || [1920, 1080], axis = opt.x != null ? 0 : opt.y != null ? 1 : 2, value = +(opt.x ?? opt.y ?? opt.z ?? 0), px = String(opt.px || '').trim().split(/\s+/).map((p) => p.split(',').map(Number))
  if (!px.every((p) => p.length === 2 && p.every(Number.isFinite)) || !Number.isFinite(value)) die('--px 写 "横,竖"，几个点用空格隔开；--z、--y、--x 给一个，单位米', 2)
  if (opt.long != null) {
    if (px.length !== 2 || !(+opt.long > 0)) die('--long 写真实长度（米），--px 写它的两头', 2)
    const r = between(cameraAt(scene, f), w / h, ...px.map((p) => [p[0] / w, p[1] / h]), +opt.long)
    return console.log(`中间在 ${JSON.stringify(r.at.map((x) => +x.toFixed(3)))}，离镜头 ${r.far.toFixed(2)} 米`)
  }
  for (const p of px) { const q = where(cameraAt(scene, f), w / h, p[0] / w, p[1] / h, axis, value); console.log(`${p.join(',')} → ${q ? JSON.stringify(q) : '这个点够不到那个面'}`) }
}
// Reads the picture, prints a key ready to be put into the scene.
function doWho(scene, f, opt) {
  const [w, h] = scene.size || [1920, 1080], nums = (t) => String(t).trim().split(',').map(Number), bad = (p, n) => p.length < n || !p.every(Number.isFinite), px = (p) => [p[0] / w, p[1] / h, ...p.slice(2)]
  const two = String(opt.head || '').trim().split(/\s+/).map(nums), hand = (t) => { if (t == null) return; const p = nums(t); if (bad(p, 2)) die('手写 "横,竖"，知道离地多高就再加一个米数', 2); return px(p) }
  if (two.length !== 2 || two.some((p) => bad(p, 2))) die('--head 写头顶和下巴两个点，"横,竖 横,竖"', 2)
  const to = opt.to == null ? undefined : nums(opt.to), n = (x, d) => (x == null ? d : +x), height = n(opt.height, 1.68), turn = n(opt.turn, 0), lean = n(opt.lean, 0)
  if ((to && bad(to, 2)) || ![height, turn, lean].every(Number.isFinite)) die('--to 写房间里的 "x,y"，--turn、--lean、--height 写数', 2)
  const r = who(cameraAt(scene, f), w / h, { height, top: px(two[0]), chin: px(two[1]), turn, to, lean, lh: hand(opt.lh), rh: hand(opt.rh) })
  console.log(JSON.stringify({ f, ...r.key }))
  console.log(`头离镜头 ${r.far.toFixed(2)} 米，离地 ${r.head[2].toFixed(2)} 米，${r.key.hip < 0.45 * height ? '坐着或蹲着' : '站着'}`)
  if (r.over > 0.08) console.log(`这个头比 ${height} 米的人站直了还高 ${r.over.toFixed(2)} 米。头顶下巴多半读近了（帽子、头发、低着头都会变短），或者镜头高度不对`)
  if (r.key.hip < 0.15 * height) console.log('这个头低得坐不下。头顶下巴多半读远了，或者镜头高度不对')
  for (const x of r.short) console.log(`${x.name === 'lh' ? '左手' : '右手'}够不着，还差 ${Math.max(0, x.gap).toFixed(2)} 米。先看朝向和 --lean 对不对，手放在东西上的话加上离地几米`)
}

// What clay_people.py recognised in the picture, put into the scene as people.
function doPeople(scene, path, opt) {
  const seen = JSON.parse(readFileSync(resolve(opt.seen), 'utf8')), { scene: room, k } = rightSize(scene, seen), all = fitPeople(room, seen), people = Object.fromEntries(all.map((x) => [x.id, x.person])), next = standBack({ ...room, people }), bad = wrong(next, true)
  if (bad.length) die(`摆出来的人有 ${bad.length} 处不对，没存：\n- ${bad.join('\n- ')}`)
  out(path, JSON.stringify(next, null, 1) + '\n')
  if (room.camera !== scene.camera) console.log(`镜头离地原先假定是 1.5 米，照人的身高改成了 ${room.camera.keys[0].at[2].toFixed(2)} 米，房间大小跟着变，桌子高度没动。这是正常的，画面上压得一样准`)
  const px = (x) => (x == null ? '看不清，是猜的' : `差 ${Math.round(x)}`)
  for (const x of all) console.log(`${x.id} ${x.person.name}：${x.sits ? '坐着' : '站着'}${x.legs ? '' : '（看不见腿，照头的高低猜的）'}${x.moves ? '，会走动' : ''}，${x.person.keys.length} 个时刻，第 ${x.seen.join(' 到 ')} 帧认得出。画面上头${px(x.off.head)} 像素，左手${px(x.off.lh)}，右手${px(x.off.rh)}`)
  console.log('名字先照左右写的，换成片子里的叫法（老板、客人）。手里拿的东西还没放')
}

// ---------------------------------------------------------------- previs: will this shot read before anything is filmed?
const pct = (x) => { const v = Math.max(0, Math.min(1, x)), p = v * 100; return p > 0 && p < 10 ? p.toFixed(1) + '%' : Math.round(p) + '%' }
function previsFrames(scene, opt) {
  if (opt.f == null) return defaultFrames(scene)
  const fs = String(opt.f).split(',').map((x) => x.trim()).filter((x) => x !== '').map(Number)
  if (!fs.length || fs.some((x) => !Number.isInteger(x) || x < 0 || x >= scene.frames)) die(`-f 写镜内帧，用逗号隔开，每帧在 0 到 ${scene.frames - 1} 之间`, 2)
  return [...new Set(fs)]
}
function previsFocus(scene, opt) {
  if (opt.focus == null) return null
  const known = [...Object.keys(scene.people || {}), ...Object.keys(scene.things || {})], ids = [...new Set(String(opt.focus).split(',').map((x) => x.trim()).filter(Boolean))]
  const bad = ids.filter((id) => !known.includes(id))
  if (!ids.length || bad.length) die(`--focus 写人或东西的 id，用逗号隔开${bad.length ? `；没有：${bad.join('、')}` : ''}（可用的：${known.join('、') || '这个白模里还没有'}）`, 2)
  return ids
}
// Prints the plain-Chinese review, writes the two-view PNG and the structured report, and returns the exit code:
// 3 with --strict when a face is badly blocked (>= 40%), a focus object is badly hidden (>= 50%) or anything asked for
// is out of the picture at all; 0 otherwise. Bad arguments and unreadable scenes have already exited 2 / 1.
function doPrevis(scene, file, opt, width) {
  const frames = previsFrames(scene, opt), focus = previsFocus(scene, opt)
  const aw = Math.max(160, Math.min(400, Math.round(width / 2))), cw = Math.max(160, Math.min(240, Math.round(width / 2)))
  const analyses = frames.map((f) => analyzeFrame(scene, f, { width: aw, focus }))
  const suggest = opt.suggest ? frames.map((f) => compareShifts(scene, f, defaultShifts(), { focus, width: cw })) : null
  const focusIds = analyses[0]?.focus || [], nameOf = (id) => scene.people?.[id]?.name || scene.things?.[id]?.name || id
  const L = dualLayout(scene, frames.length, width)
  const report = {
    tool: 'clay-previs', version: 1,
    scene: { file: resolve(file), frames: scene.frames, fps: scene.fps, size: scene.size || [1920, 1080] },
    settings: { sheetWidth: L.width, analysisWidth: aw, suggestWidth: opt.suggest ? cw : null },
    sheet: {
      width: L.width, height: L.height, panelWidth: L.panelW, panelHeight: L.panelH, gap: L.gap,
      frames: frames.map((f, i) => ({ f, left: { x: 0, y: i * (L.panelH + L.gap), width: L.panelW, height: L.panelH }, right: { x: L.panelW + L.gap, y: i * (L.panelH + L.gap), width: L.panelW, height: L.panelH } })),
    },
    focus: focusIds, focusExplicit: !!focus,
    frames: analyses.map((a, i) => (suggest ? { ...a, suggest: suggest[i] } : a)),
    ...(suggest ? { suggest } : {}),
    warnings: analyses.flatMap((a) => a.warnings),
    strict: { fail: analyses.some((a) => a.strict.fail), issues: analyses.flatMap((a) => a.strict.issues.map((x) => ({ f: a.f, ...x }))) },
  }
  const lines = []
  lines.push(`拍前复核：${resolve(file)} · ${frames.length} 帧（${frames.join('、')}）· 焦点：${focusIds.length ? focusIds.map(nameOf).join('、') : '无'}${focus ? '' : '（没指定，按全部物品看）'}`)
  for (const a of analyses) {
    const show = focusIds.length ? focusIds.map((id) => a.objects[id]).filter(Boolean) : Object.values(a.objects).filter((o) => o.kind === 'person')
    const parts = show.map((o) => o.kind === 'person'
      ? `${o.name}：画面占比 ${pct(o.frameShare)}，遮挡 ${pct(o.occluded)}，脸遮挡 ${pct(o.headOccluded)}${o.headBlockedBy.length ? `（${o.headBlockedBy.map((b) => b.name).join('、')}）` : ''}`
      : `${o.name}：画面占比 ${pct(o.frameShare)}，遮挡 ${pct(o.occluded)}${o.blockedBy.length ? `（${o.blockedBy.slice(0, 2).map((b) => b.name).join('、')}）` : ''}`)
    lines.push(`第 ${a.f} 帧：${parts.join('；') || '没有可看的对象'}`)
    if (a.warnings.length) for (const w of a.warnings) lines.push(`  ！${w}`)
    else lines.push('  没有挡脸、遮挡、出画或太小告警')
  }
  const pairs0 = analyses[0]?.pairs || []
  if (pairs0.length) {
    lines.push('人-物距离（胸口到物品中心，米）：')
    for (const p of pairs0) {
      const ds = analyses.map((a) => a.pairs.find((x) => x.person === p.person && x.thing === p.thing)?.distance).filter((x) => x != null)
      const delta = ds.length > 1 ? ds[ds.length - 1] - ds[0] : 0
      const tail = ds.length > 1 ? `（${delta < -0.005 ? '缩短 ' + Math.abs(delta).toFixed(2) : delta > 0.005 ? '拉长 ' + delta.toFixed(2) : '基本没变'}）` : ''
      lines.push(`  ${p.personName} ↔ ${p.thingName}：${ds.map((x) => x.toFixed(2)).join(' → ')}${tail}`)
    }
  }
  if (suggest) {
    lines.push('挪机位建议（得分越低越好）：')
    for (const sg of suggest) {
      if (!sg.ranked.length) continue
      const orig = sg.original || sg.ranked[0], best = sg.best || sg.ranked[0], share = (x) => (x == null ? '—' : pct(x))
      const face = (x) => `${pct(x.faceOccluded)}${x.faceOut > 0 ? `、出画 ${pct(x.faceOut)}` : ''}`
      lines.push(`  第 ${sg.frame} 帧候选：${sg.ranked.map((x) => `${x.label} ${x.score.toFixed(1)}`).join(' ＜ ')}`)
      if (sg.improved) lines.push(`    推荐「${best.label}」：脸遮挡 ${face(orig)} → ${face(best)}，最重遮挡 ${pct(orig.focusOccluded)} → ${pct(best.focusOccluded)}，最小画面占比 ${share(orig.minFocusShare)} → ${share(best.minFocusShare)}`)
      else lines.push(`    原机位已经够好，不值得为这点差别挪（脸遮挡 ${face(orig)}，最重遮挡 ${pct(orig.focusOccluded)}）`)
    }
  }
  if (opt.strict) {
    if (report.strict.fail) {
      lines.push(`严格检查没通过：${report.strict.issues.length} 处严重问题（脸部遮挡 ≥ 40%、焦点遮挡 ≥ 50% 或完全出画）`)
      for (const x of report.strict.issues) lines.push(`  × 第 ${x.f} 帧：${x.name}${x.reason === 'headOccluded' ? `的脸被挡住 ${pct(x.value)}` : x.reason === 'occluded' ? `被挡住 ${pct(x.value)}` : '完全出了画面'}`)
    } else lines.push('严格检查通过：没有严重挡脸、严重遮挡或完全出画')
  }
  console.log(lines.join('\n'))
  if (opt.o || opt.out) out(opt.o || opt.out, renderDualSheet(scene, frames, { width }))
  if (opt.json) out(opt.json, JSON.stringify(report, null, 1) + '\n')
  return opt.strict && report.strict.fail ? 3 : 0
}

if (!isMainThread) {
  const { scene, w, h } = workerData
  parentPort.on('message', (f) => { const rgb = drawFrame(scene, f, w, h); parentPort.postMessage({ f, rgb }, [rgb.buffer]) })
} else {
  const [cmd, file, ...rest] = process.argv.slice(2), opt = {}, BOOL = new Set(['suggest', 'strict'])
  for (let i = 0; i < rest.length;) {
    const key = rest[i].replace(/^-+/, '')
    if (BOOL.has(key)) { opt[key] = true; i++ } else { opt[key] = rest[i + 1]; i += 2 }
  }
  if (!file || !['check', 'render', 'still', 'over', 'points', 'set', 'grid', 'aim', 'where', 'who', 'people', 'previs'].includes(cmd)) die(HELP, 2)
  if (cmd === 'grid') {
    const n = +(opt.f ?? 0)
    if (!Number.isInteger(n) || n < 0) die('-f 写第几帧，从 0 数', 2)
    if (!(opt.o || opt.out)) die('要写 -o 存到哪', 2)
    out(opt.o || opt.out, grid(file, n, opt)); process.exit(0)
  }
  if (cmd === 'aim') { doAim(file, opt.into); process.exit(0) }
  const scene = load(file, ['still', 'over', 'points', 'where', 'who', 'people', 'previs'].includes(cmd)), width = +(opt.width || (cmd === 'previs' ? 640 : 1280))
  if (!(width >= 64)) die('--width 要是 64 以上的数', 2)
  if (cmd === 'previs') { if (width > 2048) die('--width 太大了，整张拼图最多 2048 宽', 2); process.exit(doPrevis(scene, file, opt, width)) }
  const f = +(opt.f ?? 0)
  if (!Number.isInteger(f) || f < 0 || f >= scene.frames) die(`-f 要在 0 到 ${scene.frames - 1} 之间`, 2)
  if ((cmd === 'render' || cmd === 'still' || cmd === 'over') && !(opt.o || opt.out)) die('要写 -o 存到哪', 2)
  if (cmd === 'check') {
    if (opt.his) {
      const gone = lost(load(opt.his).his, scene)
      if (gone.length) die(`他亲手摆过的有 ${gone.length} 处没了：\n- ${gone.map((x) => `${nameOf(scene, x.path.split('.')[0])}（${x.path}，第 ${x.f} 帧）该是 ${JSON.stringify(x.v)}`).join('\n- ')}`, 3)
    }
    console.log(`写法没问题：${scene.frames} 帧，${Object.values(scene.people || {}).map((x) => x.name).concat(Object.values(scene.things || {}).map((x) => x.name)).join('、')}`)
  } else if (cmd === 'render') await render(scene, opt.o || opt.out, width)
  else if (cmd === 'points') console.log(JSON.stringify(points(scene, f)))
  else if (cmd === 'set') console.log(JSON.stringify(set(scene)))
  else if (cmd === 'where') doWhere(scene, f, opt)
  else if (cmd === 'who') doWho(scene, f, opt)
  else if (cmd === 'people') { if (!opt.seen) die('这条由 clay_people.py 来叫，它先认出人', 2); doPeople(scene, file, opt) }
  else if (cmd === 'over') { if (!opt.photo) die('要写 --photo 那一帧的画面', 2); out(opt.o || opt.out, over(scene, f, opt.photo, width)) }
  else { const [w, h] = sizeOf(scene, width); out(opt.o || opt.out, png(drawFrame(scene, f, w, h), w, h)) }
}
