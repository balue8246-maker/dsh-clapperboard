#!/usr/bin/env bash
# uirec 验收：bash skill/tests/uirec/verify.sh
# 全过退出 0；任何一项不过退出 1 并打印「不过：…」。
# 注意：先红阶段只有本脚本和 page.html、没有 skill/scripts/uirec.mjs，期望第一步就退出 1。
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

if [ -n "${NODE:-}" ]; then :; elif command -v node >/dev/null 2>&1; then NODE="$(command -v node)";
elif [ -x /opt/homebrew/bin/node ]; then NODE=/opt/homebrew/bin/node;
else echo "不过：找不到 node"; exit 1; fi

pass() { echo "过：$*"; }
fail() { echo "不过：$*"; exit 1; }

[ -f skill/scripts/uirec.mjs ] || fail "skill/scripts/uirec.mjs 不在（先红：录制器还没实现）"
[ -f skill/tests/uirec/page.html ] || fail "skill/tests/uirec/page.html 不在"
[ -f skill/templates/uirec/input.mjs ] || fail "skill/templates/uirec/input.mjs 不在"
[ -f skill/templates/uirec/circle.mjs ] || fail "skill/templates/uirec/circle.mjs 不在"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/uirec-verify.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
export TMP ROOT NODE

run_rec() { # name script out
  local name="$1" script="$2" out="$3"
  if ! "$NODE" skill/scripts/uirec.mjs "$script" --out "$out" >"$TMP/$name.log" 2>&1; then
    echo "--- $name 录制输出 ---"
    sed -n '1,100p' "$TMP/$name.log"
    fail "$name 录制失败（$script）"
  fi
}

# ---------- 1. 两个范例各录一遍；同一范例录两遍 ----------
run_rec input1 skill/templates/uirec/input.mjs "$TMP/input1"
run_rec input2 skill/templates/uirec/input.mjs "$TMP/input2"
run_rec circle skill/templates/uirec/circle.mjs "$TMP/circle"

"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const tmp = process.env.TMP;
for (const name of ['input1', 'input2', 'circle']) {
  const dir = path.join(tmp, name);
  const recPath = path.join(dir, 'rec.json');
  if (!fs.existsSync(recPath)) { console.error('不过：' + name + ' 没有 rec.json'); process.exit(1); }
  const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  const want = Math.round(rec.fps * rec.duration);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
  if (!(rec.frames === want && files.length === rec.frames)) {
    console.error(`不过：${name} 帧数不对：rec.frames=${rec.frames} png=${files.length} fps×duration=${want}`);
    process.exit(1);
  }
  for (let i = 0; i < files.length; i++) {
    const expected = String(i).padStart(6, '0') + '.png';
    if (files[i] !== expected) {
      console.error(`不过：${name} 帧文件名不连续：第 ${i} 个是 ${files[i]}，应为 ${expected}`);
      process.exit(1);
    }
  }
  if (rec.window.output_width !== rec.window.width * rec.window.scale ||
      rec.window.output_height !== rec.window.height * rec.window.scale) {
    console.error('不过：' + name + ' rec.json 的窗口尺寸/缩放字段自相矛盾');
    process.exit(1);
  }
  console.log(`  ${name}: ${rec.frames} 帧 = ${rec.fps}fps × ${rec.duration}s，000000.png 起连续，` +
              `${rec.window.output_width}×${rec.window.output_height}`);
}
NODE
pass "两个范例各录一遍，帧数等于帧率乘时长，帧文件名连续"

"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const a = path.join(process.env.TMP, 'input1'), b = path.join(process.env.TMP, 'input2');
const list = d => fs.readdirSync(d).filter(f => f.endsWith('.png')).sort();
const fa = list(a), fb = list(b);
if (fa.length !== fb.length || fa.length === 0) {
  console.error(`不过：两遍帧数不同：${fa.length} vs ${fb.length}`); process.exit(1);
}
for (let i = 0; i < fa.length; i++) {
  if (fa[i] !== fb[i]) { console.error(`不过：两遍文件名不同：${fa[i]} vs ${fb[i]}`); process.exit(1); }
  const ha = crypto.createHash('sha256').update(fs.readFileSync(path.join(a, fa[i]))).digest('hex');
  const hb = crypto.createHash('sha256').update(fs.readFileSync(path.join(b, fb[i]))).digest('hex');
  if (ha !== hb) {
    console.error(`不过：两遍第 ${i} 帧（${fa[i]}）哈希不同：${ha.slice(0, 16)} vs ${hb.slice(0, 16)}`);
    process.exit(1);
  }
}
console.log(`  input 两遍共 ${fa.length} 帧，逐帧 sha256 全同（首帧 ${crypto.createHash('sha256').update(fs.readFileSync(path.join(a, fa[0]))).digest('hex').slice(0, 16)}…）`);
NODE
pass "同一个范例录两遍，逐帧哈希全同"

# ---------- 2. 输入范例：最后一帧/录制结束时输入框的值 ----------
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const rec = JSON.parse(fs.readFileSync(path.join(process.env.TMP, 'input1', 'rec.json'), 'utf8'));
const expected = '这盏灯再暗一点';
if (!rec.reads || rec.reads.input !== expected) {
  console.error(`不过：输入范例回读的输入框值是 ${JSON.stringify(rec.reads && rec.reads.input)}，应为 ${JSON.stringify(expected)}`);
  process.exit(1);
}
const st = rec.reads.stats || {};
if (!(st.clicks >= 1) || !(st.enters >= 1)) {
  console.error(`不过：输入范例按钮或回车没生效：${JSON.stringify(st)}`);
  process.exit(1);
}
console.log(`  rec.json reads.input = ${JSON.stringify(rec.reads.input)}；stats.clicks=${st.clicks} enters=${st.enters}`);
NODE
pass "输入范例最后一帧输入框里的字等于脚本写的字（读页面值并存进 rec.json）"

# ---------- 3. 画圈范例：最后一帧画布笔迹是闭合的圈 ----------
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path'), zlib = require('zlib');
function decodePng(buf) {
  const sig = [137,80,78,71,13,10,26,10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('不是 PNG');
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`PNG 格式不支持 bitDepth=${bitDepth} interlace=${interlace}`);
  const ch = {0:1, 2:3, 4:2, 6:4}[colorType];
  if (!ch) throw new Error('不认识的 PNG colorType=' + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch, out = Buffer.alloc(stride * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++], base = y * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[p++];
      const a = x >= ch ? out[base + x - ch] : 0;
      const b = y > 0 ? out[base - stride + x] : 0;
      const c = (x >= ch && y > 0) ? out[base - stride + x - ch] : 0;
      let v;
      if (filter === 0) v = cur;
      else if (filter === 1) v = cur + a;
      else if (filter === 2) v = cur + b;
      else if (filter === 3) v = cur + ((a + b) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error('PNG filter ' + filter);
      out[base + x] = v & 255;
    }
  }
  return { width, height, colorType, ch, data: out };
}
function rgbAt(img, x, y) {
  const i = (y * img.width + x) * img.ch;
  if (img.colorType === 6 || img.colorType === 2) return [img.data[i], img.data[i + 1], img.data[i + 2]];
  if (img.colorType === 0) return [img.data[i], img.data[i], img.data[i]];
  return [img.data[i], img.data[i], img.data[i]];
}
const dir = path.join(process.env.TMP, 'circle');
const rec = JSON.parse(fs.readFileSync(path.join(dir, 'rec.json'), 'utf8'));
const frames = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
const img = decodePng(fs.readFileSync(path.join(dir, frames[frames.length - 1])));
if (img.width !== rec.window.output_width || img.height !== rec.window.output_height) {
  console.error(`不过：最后一帧尺寸 ${img.width}×${img.height} 与 rec.json 不符`);
  process.exit(1);
}
// 画布区域（page.html：#board left:320 top:300 width:640 height:330）
const X0 = 320, Y0 = 300, W = 640, H = 330;
const mask = new Uint8Array(W * H);
let count = 0, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
for (let y = Y0; y < Y0 + H; y++) for (let x = X0; x < X0 + W; x++) {
  const [r, g, b] = rgbAt(img, x, y);
  // #e8452c 笔迹（含抗锯齿到白底的颜色），排除黑灰和白色
  if (r > 180 && r - g > 55 && r - b > 65 && g < 205) {
    mask[(y - Y0) * W + (x - X0)] = 1;
    count++;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
}
if (count < 1200) {
  console.error(`不过：画布上的笔迹像素只有 ${count} 个，不成一圈`); process.exit(1);
}
const bw = maxX - minX + 1, bh = maxY - minY + 1;
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
// 圈画在 center=[640,465]、radius=[140,100]、线宽 6：包围盒应约 286×206，中心约 (640,465)
if (Math.abs(cx - 640) > 12 || Math.abs(cy - 465) > 12 ||
    bw < 250 || bw > 325 || bh < 170 || bh > 240) {
  console.error(`不过：笔迹包围盒 ${bw}×${bh} @(${cx.toFixed(1)},${cy.toFixed(1)})，不是预期的圈`); process.exit(1);
}
const rx = bw / 2 - 3, ry = bh / 2 - 3;
let covered = 0, maxGap = 0, gap = 0;
for (let i = 0; i < 72; i++) {
  const ang = (i / 72) * Math.PI * 2;
  const px = Math.round(cx + Math.cos(ang) * rx), py = Math.round(cy + Math.sin(ang) * ry);
  let hit = false;
  for (let dy = -8; dy <= 8 && !hit; dy++) for (let dx = -8; dx <= 8; dx++) {
    const gx = px + dx - X0, gy = py + dy - Y0;
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
    if (mask[gy * W + gx]) { hit = true; break; }
  }
  if (hit) { covered++; gap = 0; } else { gap++; if (gap > maxGap) maxGap = gap; }
}
const cov = covered / 72;
if (cov < 0.9 || maxGap > 6) {
  console.error(`不过：笔迹不像闭合的圈：周长 72 点覆盖 ${covered}/72（${(cov*100).toFixed(1)}%），最长缺口 ${maxGap} 点`);
  process.exit(1);
}
console.log(`  最后一帧 ${img.width}×${img.height}：笔迹像素 ${count}，包围盒 ${bw}×${bh} @(${cx.toFixed(1)},${cy.toFixed(1)})，周长覆盖 ${covered}/72，最长缺口 ${maxGap} 点`);
NODE
pass "画圈范例最后一帧的笔迹是闭合的圈（包围盒和周长覆盖都过）"

# ---------- 4. 拖动：300 像素拖一条路径，页面收到 >= 20 次 pointermove ----------
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');
const page = pathToFileURL(path.join(process.env.ROOT, 'skill/tests/uirec/page.html')).href;
const script = {
  url: page,
  width: 1280, height: 720, scale: 1,
  fps: 30, duration: 2.0,
  cursor: true,
  waitFor: { selector: '#app', fonts: true, images: true, animations: 'settle' },
  actions: [
    { at: 0.15, type: 'move', to: [500, 420], duration: 0.25 },
    { at: 0.45, type: 'drag', path: [[500, 420], [800, 420]], duration: 1.0 },
    { at: 1.65, type: 'wait', duration: 0.15 }
  ],
  reads: [{ name: 'stats', expr: 'window.__stats' }]
};
fs.writeFileSync(path.join(process.env.TMP, 'drag.json'), JSON.stringify(script, null, 2));
NODE
run_rec drag "$TMP/drag.json" "$TMP/drag"

"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const rec = JSON.parse(fs.readFileSync(path.join(process.env.TMP, 'drag', 'rec.json'), 'utf8'));
const st = rec.reads && rec.reads.stats;
if (!st || !(st.canvasMoves >= 20)) {
  console.error(`不过：300 像素拖动时画布收到的 pointermove 只有 ${st && st.canvasMoves} 次（要 >= 20）`);
  process.exit(1);
}
if (!(st.downs >= 1) || !(st.ups >= 1)) {
  console.error(`不过：拖动没走真按下/抬起：downs=${st.downs} ups=${st.ups}`);
  process.exit(1);
}
console.log(`  300px 拖动：画布收到 pointermove ${st.canvasMoves} 次（window ${st.windowMoves} 次），downs=${st.downs} ups=${st.ups} capture=${st.capture}`);
NODE
pass "拖动：一条 300 像素的拖动，页面收到的移动事件 >= 20 次"

# ---------- 5. 悬停浮层：脚本声明这一段不触发悬停 ----------
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');
const page = pathToFileURL(path.join(process.env.ROOT, 'skill/tests/uirec/page.html')).href;
const script = {
  url: page,
  width: 1280, height: 720, scale: 1,
  fps: 30, duration: 1.0,
  cursor: true,
  waitFor: { selector: '#app', fonts: true, images: true, animations: 'settle' },
  actions: [
    { at: 0.1, type: 'move', to: [680, 160], duration: 0.5, hover: false },
    { at: 0.75, type: 'wait', duration: 0.2 }
  ],
  reads: [{ name: 'stats', expr: 'window.__stats' }]
};
fs.writeFileSync(path.join(process.env.TMP, 'hover.json'), JSON.stringify(script, null, 2));
NODE
run_rec hover "$TMP/hover.json" "$TMP/hover"
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const rec = JSON.parse(fs.readFileSync(path.join(process.env.TMP, 'hover', 'rec.json'), 'utf8'));
const st = rec.reads && rec.reads.stats;
if (!st || st.hovers !== 0) {
  console.error(`不过：声明 hover:false 的一段仍触发了悬停浮层（hovers=${st && st.hovers}）`);
  process.exit(1);
}
console.log(`  hover:false 经过 #hoverZone：hovers=${st.hovers}`);
NODE
pass "鼠标路过引出的悬停浮层：脚本可以写这一段不触发悬停"

# ---------- 6. 对 dev/mock/board/index.html?s=watch 录 2 秒（点一下播放钮） ----------
"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');
const board = pathToFileURL(path.join(process.env.ROOT, 'dev/mock/board/index.html')).href + '?s=watch';
const script = {
  url: board,
  width: 1440, height: 920, scale: 1,
  fps: 30, duration: 2.0,
  cursor: true,
  waitFor: {
    selector: '#bPlay', fonts: true, images: true,
    expr: "!document.body.classList.contains('still')"
  },
  actions: [
    { at: 0.35, type: 'click', selector: '#bPlay', move: 0.30, hold: 0.10 }
  ],
  reads: [
    { name: 'playing', expr: "document.getElementById('playGlyph').getAttribute('d').startsWith('M7')" }
  ]
};
fs.writeFileSync(path.join(process.env.TMP, 'board.json'), JSON.stringify(script, null, 2));
NODE
run_rec board "$TMP/board.json" "$TMP/board"

"$NODE" <<'NODE' || exit 1
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const dir = path.join(process.env.TMP, 'board');
const rec = JSON.parse(fs.readFileSync(path.join(dir, 'rec.json'), 'utf8'));
const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
const want = Math.round(rec.fps * rec.duration);
if (files.length !== want || rec.frames !== want) {
  console.error(`不过：board 2 秒应有 ${want} 帧，实际 png=${files.length} rec.frames=${rec.frames}`);
  process.exit(1);
}
const hashes = new Set();
for (const f of files) hashes.add(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex'));
if (hashes.size < 2) {
  console.error('不过：board watch 录了 2 秒，所有帧完全相同（没有动）');
  process.exit(1);
}
if (!(rec.reads && rec.reads.playing === true)) {
  console.error(`不过：board watch 的播放钮没点上：${JSON.stringify(rec.reads)}`);
  process.exit(1);
}
console.log(`  board watch 2 秒：${files.length} 帧，不同哈希 ${hashes.size} 种，playing=${rec.reads.playing}`);
NODE
pass "dev/mock/board/index.html?s=watch 录 2 秒（点播放钮）：不报错、帧不全同"

# ---------- 7. 没有 Chrome 时退出码非 0 并说清 ----------
set +e
NOCHROME_OUT="$(UIREC_CHROME="/nonexistent/uirec-no-chrome-$$" "$NODE" skill/scripts/uirec.mjs skill/templates/uirec/input.mjs --out "$TMP/nochrome" 2>&1)"
NOCHROME_CODE=$?
set -e
if [ "$NOCHROME_CODE" -eq 0 ]; then
  echo "$NOCHROME_OUT"
  fail "没有 Chrome 时应退出码非 0，但退出码是 0"
fi
if ! printf '%s\n' "$NOCHROME_OUT" | grep -q "Chrome"; then
  echo "$NOCHROME_OUT"
  fail "没有 Chrome 时错误信息没提 Chrome"
fi
if ! printf '%s\n' "$NOCHROME_OUT" | grep -qE -- "--chrome|UIREC_CHROME"; then
  echo "$NOCHROME_OUT"
  fail "没有 Chrome 时错误信息没说清怎么指定 Chrome"
fi
if printf '%s\n' "$NOCHROME_OUT" | grep -q "全过"; then
  fail "没有 Chrome 时打印了通过"
fi
echo "  没有 Chrome：退出码 $NOCHROME_CODE；$(printf '%s' "$NOCHROME_OUT" | tr '\n' ' ' | cut -c1-160)"
pass "没有 Chrome 时退出码非 0 并说清怎么指定"

echo "全过"
