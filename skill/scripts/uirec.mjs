#!/usr/bin/env node
// uirec.mjs — 用无界面 Chrome + CDP 把一段真实网页操作逐帧录成 PNG，页面时间由虚拟时钟推进。
//
// 用法：
//   node skill/scripts/uirec.mjs <镜头脚本.json|.mjs> --out <帧目录> [--chrome <Chrome 可执行文件>]
//
// 也可以不传 --chrome，自动找本机 Chrome；可用环境变量 UIREC_CHROME / CHROME_PATH 指定。
// 详细字段和用法见 skill/references/ui-recording.md。
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const MAX_STEP_PX = 6;
const SHIM = String.raw`
(() => {
  if (window.__vt) return;
  const EPOCH = 1700000000000;
  // 录制器在本脚本之前注入的选项（video:'page' 等）
  const OPTS = window.__uirecOpts || {};
  const VIDEO_PAGE = OPTS.video === 'page';
  const realSetInterval = window.setInterval ? window.setInterval.bind(window) : null;
  const realClearInterval = window.clearInterval ? window.clearInterval.bind(window) : null;
  let now = 0;
  let rafId = 1;
  const rafQ = new Map();
  let tid = 1;
  const timers = new Map();

  let seed = 0x9e3779b9 >>> 0;
  Math.random = function() {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const OrigDate = Date;
  function VDate(...args) {
    if (!(this instanceof VDate)) return new OrigDate(EPOCH + now).toString();
    if (args.length === 0) return new OrigDate(EPOCH + now);
    return new OrigDate(...args);
  }
  VDate.prototype = OrigDate.prototype;
  VDate.now = () => EPOCH + now;
  VDate.parse = OrigDate.parse;
  VDate.UTC = OrigDate.UTC;
  try { Object.defineProperty(VDate, 'name', { value: 'Date', configurable: true }); } catch (_) {}
  window.Date = VDate;

  try { Object.defineProperty(performance, 'now', { value: () => now, configurable: true }); }
  catch (_) { try { performance.now = () => now; } catch (_) {} }

  window.requestAnimationFrame = function(cb) { const id = rafId++; rafQ.set(id, cb); return id; };
  window.cancelAnimationFrame = function(id) { rafQ.delete(id); };

  window.setTimeout = function(fn, ms, ...args) {
    const id = tid++;
    const delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { at: now + delay, fn: fn, args: args, every: 0 });
    return id;
  };
  window.clearTimeout = function(id) { timers.delete(id); };

  window.setInterval = function(fn, ms, ...args) {
    const id = tid++;
    const every = Math.max(1, Number(ms) || 1);
    timers.set(id, { at: now + every, fn: fn, args: args, every: every });
    return id;
  };
  window.clearInterval = function(id) { timers.delete(id); };

  window.requestIdleCallback = function(cb) {
    return window.setTimeout(function() { cb({ didTimeout: false, timeRemaining: function() { return 50; } }); }, 0);
  };
  window.cancelIdleCallback = function(id) { window.clearTimeout(id); };

  // 真鼠标在图片上按住拖会发起浏览器原生「拖图片」并 pointercancel，统一拦掉
  window.addEventListener('dragstart', function(e) { e.preventDefault(); }, true);
  // 原生文字光标闪烁由真实时间驱动，会和逐帧确定性打架；注入透明 caret（画出来的光标由录制器合成）
  function injectHiddenCaret() {
    try {
      if (!document || !document.documentElement || document.getElementById('__uirec_style')) return;
      const st = document.createElement('style');
      st.id = '__uirec_style';
      st.textContent = '*{caret-color:transparent!important}';
      (document.head || document.documentElement).appendChild(st);
    } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectHiddenCaret, { once: true });
  else injectHiddenCaret();

  const seenAnim = new WeakMap();
  function syncAnimations() {
    if (!document || !document.getAnimations) return;
    let list;
    try { list = document.getAnimations(); } catch (_) { return; }
    for (const an of list) {
      let r = seenAnim.get(an);
      if (!r) {
        let paused = false;
        try { paused = an.playState === 'paused'; } catch (_) {}
        let c0 = 0;
        try { if (paused && typeof an.currentTime === 'number' && isFinite(an.currentTime)) c0 = an.currentTime; } catch (_) {}
        let rate = 1;
        try { if (typeof an.playbackRate === 'number' && isFinite(an.playbackRate)) rate = an.playbackRate; } catch (_) {}
        r = { t0: now, c0: c0, frozen: paused, rate: rate };
        seenAnim.set(an, r);
        if (!paused) { try { an.pause(); } catch (_) {} }
      }
      if (!r.frozen) {
        try { if (an.playState === 'running') an.pause(); } catch (_) {}
        try { an.currentTime = r.c0 + (now - r.t0) * r.rate; } catch (_) {}
      }
    }
  }

  const seenVideo = new WeakMap();
  function syncVideos() {
    if (!document || !document.querySelectorAll) return;
    let list;
    try { list = document.querySelectorAll('video'); } catch (_) { return; }
    for (const v of list) {
      let r = seenVideo.get(v);
      if (!r) {
        let c0 = 0;
        try { if (typeof v.currentTime === 'number' && isFinite(v.currentTime)) c0 = v.currentTime; } catch (_) {}
        r = { t0: now, c0: c0 };
        seenVideo.set(v, r);
      }
      try { if (!v.paused) v.pause(); } catch (_) {}
      let t = r.c0 + (now - r.t0) / 1000;
      try {
        const d = v.duration;
        if (typeof d === 'number' && isFinite(d) && d > 0) t = Math.min(t, d);
        if (isFinite(t) && t >= 0 && Math.abs((v.currentTime || 0) - t) > 0.0005) v.currentTime = t;
      } catch (_) {}
    }
  }

  // video:'page'：播放 / 暂停 / 定位归页面管；录制器只让「在播」的 video 每帧跟着虚拟时钟往前走 dt，
  // 并在截图前等它定位完。真元素始终是暂停的（解码只为定位），页面看到的 play()/pause()/paused/
  // 事件 / requestVideoFrameCallback 都是虚拟的，按虚拟时钟发生。
  const vids = new WeakMap();
  const vlist = new Set();
  let vcbId = 1;
  const MP = window.HTMLMediaElement && HTMLMediaElement.prototype;
  const realPause = MP && MP.pause;
  const pausedDesc = MP && Object.getOwnPropertyDescriptor(MP, 'paused');
  function realPaused(el) { try { return pausedDesc ? pausedDesc.get.call(el) : el.paused; } catch (_) { return true; } }
  function settled(el) { try { return !el.seeking && el.readyState >= 2; } catch (_) { return false; } }
  function vst(el) {
    let s = vids.get(el);
    if (!s) {
      s = { playing: false, cbs: new Map(), shown: null, presented: 0, hush: 0 };
      if (settled(el)) s.shown = Number(el.currentTime) || 0;
      vids.set(el, s);
      vlist.add(el);
    }
    return s;
  }
  function vqueue(el, names) {
    window.setTimeout(function() { for (const n of names) { try { el.dispatchEvent(new Event(n)); } catch (_) {} } }, 0);
  }
  if (VIDEO_PAGE && MP) {
    MP.play = function() {
      const s = vst(this);
      try { if (!realPaused(this)) { s.hush++; realPause.call(this); } } catch (_) {}
      if (!s.playing) {
        s.playing = true;
        try { if (this.ended) this.currentTime = 0; } catch (_) {}
        vqueue(this, ['play', 'playing']);
      }
      return Promise.resolve();
    };
    MP.pause = function() {
      const s = vst(this);
      try { if (!realPaused(this)) { s.hush++; realPause.call(this); } } catch (_) {}
      if (s.playing) { s.playing = false; vqueue(this, ['pause']); }
    };
    try {
      Object.defineProperty(MP, 'paused', { configurable: true, get: function() {
        const s = vids.get(this);
        return s ? !s.playing : realPaused(this);
      } });
    } catch (_) {}
    // 真元素自己暂停发的 pause（autoplay 被收编时）不给页面看
    window.addEventListener('pause', function(e) {
      const s = e.isTrusted && vids.get(e.target);
      if (s && s.hush > 0) { s.hush--; e.stopImmediatePropagation(); }
    }, true);
    const VP = window.HTMLVideoElement && HTMLVideoElement.prototype;
    if (VP && VP.requestVideoFrameCallback) {
      VP.requestVideoFrameCallback = function(cb) { const s = vst(this); const id = vcbId++; s.cbs.set(id, cb); return id; };
      VP.cancelVideoFrameCallback = function(id) { const s = vids.get(this); if (s) s.cbs.delete(id); };
    }
  }
  function advanceVideos(dt) {
    if (!(dt > 0)) return;
    for (const el of vlist) {
      const s = vids.get(el);
      if (!s || !s.playing) continue;
      let t = (Number(el.currentTime) || 0) + dt / 1000 * (Number(el.playbackRate) || 1);
      const d = el.duration;
      if (typeof d === 'number' && isFinite(d) && d > 0 && t >= d) {
        if (el.loop) t = t % d;
        else { t = d; s.playing = false; vqueue(el, ['pause', 'ended']); }
      }
      try { el.currentTime = t; } catch (_) {}
    }
  }
  function adoptVideos() {
    // 页面自己（autoplay）真播起来的 video 收编成虚拟在播
    let list;
    try { list = document.querySelectorAll('video'); } catch (_) { return; }
    for (const el of list) {
      if (realPaused(el)) continue;
      const s = vst(el);
      s.hush++;
      try { realPause.call(el); } catch (_) {}
      s.playing = true;
    }
  }

  function syncAll() { syncAnimations(); if (!VIDEO_PAGE) syncVideos(); }

  const VT = {
    get now() { return now; },
    epoch: EPOCH,
    sync: syncAll,
    videoMode: VIDEO_PAGE ? 'page' : 'clock',
    // 还在定位 / 在播却还没数据的 video 个数（录制器截图前等到 0）
    videoPending: function() {
      if (!VIDEO_PAGE) return 0;
      adoptVideos();
      let n = 0;
      for (const el of vlist) {
        const s = vids.get(el);
        try {
          if (el.seeking) n++;
          else if (s && s.playing && el.readyState < 2 && !el.error && el.currentSrc) n++;
        } catch (_) {}
      }
      return n;
    },
    // 新画面已经出来的 video：把页面登记的 requestVideoFrameCallback 按虚拟时间调一遍
    videoFrames: function() {
      if (!VIDEO_PAGE) return 0;
      let n = 0;
      for (const el of vlist) {
        const s = vids.get(el);
        if (!s || !settled(el)) continue;
        const t = Number(el.currentTime) || 0;
        if (s.shown !== null && Math.abs(t - s.shown) < 1e-6) continue;
        s.shown = t;
        s.presented++;
        if (!s.cbs.size) continue;
        const cbs = s.cbs;
        s.cbs = new Map();
        const meta = {
          presentationTime: now, expectedDisplayTime: now, width: el.videoWidth, height: el.videoHeight,
          mediaTime: t, presentedFrames: s.presented, processingDuration: 0
        };
        for (const cb of cbs.values()) {
          try { cb(now, meta); n++; } catch (err) { try { console.error(err); } catch (_) {} }
        }
      }
      return n;
    },
    // selector + 可选文字（innerText / aria-label / title，先全等再包含，只看可见的）+ 第几个
    // visible：只在看得见的元素里数（指针动作用；不写 text 时默认不筛，和旧行为一样）
    find: function(sel, text, index, visible) {
      let list = Array.from(document.querySelectorAll(sel));
      const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      if (visible && (text === null || text === undefined)) list = list.filter(shown);
      if (text !== null && text !== undefined) {
        const norm = v => String(v || '').replace(/\s+/g, ' ').trim();
        const want = norm(text);
        const vis = list.filter(shown);
        const names = el => [norm(el.innerText !== undefined ? el.innerText : el.textContent),
          norm(el.getAttribute && el.getAttribute('aria-label')), norm(el.getAttribute && el.getAttribute('title'))];
        let hit = vis.filter(el => names(el).some(s => s === want));
        if (!hit.length) hit = vis.filter(el => names(el).some(s => s && s.includes(want)));
        list = hit;
      }
      return list[index || 0] || null;
    },
    // 元素里的一点：frac 是盒子里的比例（默认中心），dx/dy 再挪几像素
    rect: function(sel, text, index, frac, dx, dy) {
      const el = VT.find(sel, text, index, true);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const fx = frac ? frac[0] : 0.5, fy = frac ? frac[1] : 0.5;
      return { x: r.x, y: r.y, w: r.width, h: r.height,
        cx: r.x + r.width * fx + (dx || 0), cy: r.y + r.height * fy + (dy || 0) };
    },
    stopWatch: function() {
      if (VT._watch && realClearInterval) { try { realClearInterval(VT._watch); } catch (_) {} }
      VT._watch = null;
    },
    step: function(dt) {
      // 在推进 now 之前先把当前时刻新出现的动画/过渡钉到当前虚拟时间，
      // 否则它们会被记到下一帧，且会和真实计时器竞争、造成两次录制相位不同。
      syncAll();
      const target = now + dt;
      let guard = 0;
      for (;;) {
        let bestId = null;
        let best = null;
        for (const entry of timers) {
          const t = entry[1];
          if (t.at <= target && (best === null || t.at < best.at)) { best = t; bestId = entry[0]; }
        }
        if (best === null) break;
        if (++guard > 200000) throw new Error('virtual clock: timer loop exceeded 200000');
        if (best.at > now) now = best.at;
        if (best.every > 0) best.at += best.every;
        else timers.delete(bestId);
        try {
          if (typeof best.fn === 'function') best.fn.apply(window, best.args);
          else (0, eval)(String(best.fn));
        } catch (err) { try { console.error(err); } catch (_) {} }
      }
      now = target;
      if (VIDEO_PAGE) advanceVideos(dt);
      const q = [];
      for (const entry of rafQ) q.push(entry[1]);
      rafQ.clear();
      for (const cb of q) {
        try { if (typeof cb === 'function') cb(now); } catch (err) { try { console.error(err); } catch (_) {} }
      }
      syncAll();
      return now;
    },
    animationsSettled: function() {
      syncAnimations();
      let list;
      try { list = document.getAnimations(); } catch (_) { return true; }
      for (const an of list) {
        const r = seenAnim.get(an);
        if (r && r.frozen) continue;
        let timing = null;
        try { timing = an.effect && an.effect.getComputedTiming ? an.effect.getComputedTiming() : null; } catch (_) {}
        if (!timing) continue;
        const end = timing.endTime;
        if (typeof end !== 'number' || !isFinite(end) || end <= 0) continue;
        let ct = 0;
        try { if (typeof an.currentTime === 'number' && isFinite(an.currentTime)) ct = an.currentTime; } catch (_) {}
        if (ct < end) {
          try { if (an.playState === 'finished') continue; } catch (_) {}
          return false;
        }
      }
      return true;
    },
    _captureTarget: null,
    _downTarget: null,
    _pointerId: 1,
    synthMoves: function(pts, buttons) {
      buttons = (buttons === undefined || buttons === null) ? 1 : buttons;
      if (!pts || !pts.length) return 0;
      let target = VT._captureTarget || VT._downTarget;
      if (!target) {
        const p = pts[0];
        target = document.elementFromPoint(p[0], p[1]) || document.body || document.documentElement;
      }
      let n = 0;
      for (let i = 0; i < pts.length; i++) {
        const x = pts[i][0], y = pts[i][1];
        const ev = new PointerEvent('pointermove', {
          bubbles: true, cancelable: true, composed: true,
          clientX: x, clientY: y, screenX: x, screenY: y,
          button: 0, buttons: buttons,
          pointerId: VT._pointerId || 1, pointerType: 'mouse', isPrimary: true,
          pressure: buttons ? 0.5 : 0, width: 1, height: 1
        });
        target.dispatchEvent(ev);
        n++;
      }
      return n;
    },
    cursorSVG: {
      arrow: '<svg width="26" height="34" viewBox="0 0 26 34"><path d="M2 2 L2 27 L8.2 21.4 L12.4 31 L16.6 29.2 L12.5 19.8 L21 19.6 Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>',
      hand: '<svg width="30" height="34" viewBox="0 0 30 34"><path d="M10.5 3.2c1.4 0 2.4 1 2.4 2.4v8.2l.4-.1c.4-1.1 1.4-1.8 2.5-1.6 1 .1 1.7.8 2 1.7 .5-.6 1.3-1 2.2-.9 1.1.1 1.9 1 2.1 2 .5-.4 1.2-.6 1.9-.5 1.3.2 2.2 1.3 2.2 2.6v6.4c0 5-3.6 8.4-8.6 8.4h-2.4c-2.8 0-4.8-1.1-6.4-3.4L3.4 21c-.8-1.1-.6-2.6.5-3.4 1-.7 2.4-.6 3.2.3l1 1.1V5.6c0-1.4 1-2.4 2.4-2.4z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg>',
      cross: '<svg width="34" height="34" viewBox="0 0 34 34"><path d="M17 3v28M3 17h28" stroke="#fff" stroke-width="4.2" stroke-linecap="round"/><path d="M17 3v28M3 17h28" stroke="#111" stroke-width="1.8" stroke-linecap="round"/></svg>',
      ew: '<svg width="40" height="24" viewBox="0 0 40 24"><path d="M3 12h34M9 6l-6 6 6 6M31 6l6 6-6 6" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 12h34M9 6l-6 6 6 6M31 6l6 6-6 6" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      text: '<svg width="16" height="30" viewBox="0 0 16 30"><path d="M8 3v24M4 3h8M4 27h8" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M8 3v24M4 3h8M4 27h8" stroke="#111" stroke-width="1.6" stroke-linecap="round"/></svg>'
    },
    cursorHot: { arrow: [2, 2], hand: [10.5, 3.5], cross: [17, 17], ew: [20, 12], text: [8, 3] },
    cursor: function(x, y, show, down) {
      let el = document.getElementById('__uirec_cursor');
      if (!show) { if (el) el.style.display = 'none'; return 'hidden'; }
      if (!el) {
        el = document.createElement('div');
        el.id = '__uirec_cursor';
        el.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))';
        (document.body || document.documentElement).appendChild(el);
      }
      let kind = 'arrow';
      try {
        const target = document.elementFromPoint(x, y);
        if (target) {
          const cs = getComputedStyle(target).cursor;
          if (cs === 'pointer') kind = 'hand';
          else if (cs === 'crosshair') kind = 'cross';
          else if (cs === 'ew-resize' || cs === 'col-resize') kind = 'ew';
          else if (cs === 'text' || cs === 'vertical-text') kind = 'text';
        }
      } catch (_) {}
      if (el.dataset.k !== kind) { el.innerHTML = VT.cursorSVG[kind]; el.dataset.k = kind; }
      const hot = VT.cursorHot[kind];
      el.style.display = 'block';
      el.style.transformOrigin = hot[0] + 'px ' + hot[1] + 'px';
      el.style.transform = 'translate(' + (x - hot[0]) + 'px,' + (y - hot[1]) + 'px) scale(' + (down ? 0.92 : 1) + ')';
      return kind;
    }
  };
  window.__vt = VT;

  window.addEventListener('pointerdown', function(e) {
    VT._downTarget = e.target;
    VT._pointerId = e.pointerId;
    VT._captureTarget = null;
  }, true);

  try {
    const proto = Element.prototype;
    const origSet = proto.setPointerCapture;
    const origRelease = proto.releasePointerCapture;
    if (origSet) {
      proto.setPointerCapture = function(id) {
        VT._captureTarget = this;
        try { return origSet.call(this, id); } catch (_) { return undefined; }
      };
    }
    if (origRelease) {
      proto.releasePointerCapture = function(id) {
        if (VT._captureTarget === this) VT._captureTarget = null;
        try { return origRelease.call(this, id); } catch (_) { return undefined; }
      };
    }
  } catch (_) {}

  // 真实加载期间也把新出现的 CSS/WAAPI 动画钉在虚拟 t=0，别让它们先跑掉
  if (realSetInterval) {
    VT._watch = realSetInterval(function() { try { syncAll(); } catch (_) {} }, 4);
  }
})();
`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 页面可能把地址夹在返回值或异常中。先按完整地址替换（包括浏览器规范化后的写法），
// 再处理跳转、相对地址等；片段可能直接就是凭据，不猜它的格式。
const pageAddresses = new Map();
function publicAddress(url) {
  return url.replace(/(https?:\/\/)[^/?#\s]*@/gi, '$1***@')
    .replace(/#.+/s, '#***')
    .replace(/([?&])([^?&#=]*)=([^&#]*)/g, (all, sep, key) => {
      const name = new URLSearchParams(`${key}=`).keys().next().value;
      return /token|key|secret|auth|sig|password/i.test(name) ? `${sep}${key}=***` : all;
    });
}
function publicText(text) {
  for (const [url, safe] of pageAddresses) text = text.replaceAll(url, () => safe);
  return text.replace(/(?:https?:\/\/|file:\/\/|\?)[^\s"'<>]+/gi, publicAddress);
}
function publicRecord(value) {
  if (typeof value === 'string') return publicText(value);
  if (Array.isArray(value)) return value.map(publicRecord);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [publicText(k), publicRecord(v)]));
}

const round3 = v => Math.round(v * 1000) / 1000;
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const requestMs = Number(process.env.UIREC_TIMEOUT_MS ?? 60000);

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.chain = Promise.resolve();
    this.inflight = new Set();
    this.lastNetActivity = Date.now();
    this.step = '连接 Chrome';
    this.timeout = null;
  }
  // Node 的计时器独立于页面虚拟时钟。超时即废弃连接，不让可选操作吞掉超时。
  async bounded(method, request) {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const hint = method === 'Runtime.evaluate'
          ? '；可能在等页面计时器，录制时页面时间是虚拟的，请改用 waitFor 轮询条件' : '';
        this.timeout = new Error(`${this.step}（${method}）超过真实时间 ${requestMs}ms${hint}`);
        reject(this.timeout);
        this.close();
      }, requestMs);
    });
    try { return await Promise.race([request, deadline]); }
    finally { clearTimeout(timer); }
  }
  connect() {
    return this.bounded('WebSocket', new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(this.wsUrl); }
      catch (err) { reject(err); return; }
      this.ws = ws;
      const onError = ev => { reject(new Error('连 Chrome DevTools WebSocket 失败：' + (ev && ev.message || 'error'))); };
      ws.addEventListener('open', () => {
        ws.removeEventListener('error', onError);
        resolve();
      }, { once: true });
      ws.addEventListener('error', onError, { once: true });
      ws.addEventListener('message', ev => {
        let txt = ev.data;
        if (typeof txt !== 'string') {
          try { txt = Buffer.from(txt).toString('utf8'); } catch (_) { txt = String(txt); }
        }
        let msg;
        try { msg = JSON.parse(txt); } catch (_) { return; }
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`${p.method}: ${JSON.stringify(msg.error)}`));
          else p.resolve(msg.result || {});
          return;
        }
        if (msg.method) {
          if (msg.method === 'Network.requestWillBeSent') {
            this.inflight.add(msg.params.requestId);
            this.lastNetActivity = Date.now();
          } else if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') {
            this.inflight.delete(msg.params.requestId);
            this.lastNetActivity = Date.now();
          }
        }
      });
      ws.addEventListener('close', () => {
        for (const [, p] of this.pending) p.reject(new Error(`Chrome 连接断开（${p.method}）`));
        this.pending.clear();
      });
    }));
  }
  serial(fn) {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(() => {}, () => {});
    return next;
  }
  cmd(method, params = {}) {
    return this.serial(() => this.bounded(method, new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) { reject(new Error(`Chrome WebSocket 已关闭（${method}）`)); return; }
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject, method });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (err) { this.pending.delete(id); reject(err); }
    })));
  }
  async ev(expression) {
    const r = await this.cmd('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || '页面脚本异常';
      throw new Error(`页面里出错：${publicText(String(text)).split('\n')[0]}（表达式：${publicText(expression).slice(0, 100)}）`);
    }
    return r.result ? r.result.value : undefined;
  }
  close() { try { if (this.ws) this.ws.close(); } catch (_) {} }
}

function isExecutable(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch (_) { return false; }
}

function chromeCandidates() {
  const home = os.homedir();
  const cands = [];
  if (process.platform === 'darwin') {
    cands.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    );
  } else if (process.platform === 'linux') {
    cands.push(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
      '/usr/bin/chromium-browser', '/snap/bin/chromium', '/opt/google/chrome/chrome'
    );
  } else if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      cands.push(path.join(root, 'Google/Chrome/Application/chrome.exe'));
      cands.push(path.join(root, 'Chromium/Application/chrome.exe'));
      cands.push(path.join(root, 'Microsoft/Edge/Application/msedge.exe'));
    }
  }
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) cands.push(path.join(dir, name));
  }
  return cands;
}

function findChrome(explicit) {
  const envPath = process.env.UIREC_CHROME || process.env.CHROME_PATH || process.env.CHROME_BIN;
  const want = explicit || envPath;
  if (want) {
    const expanded = want.startsWith('~') ? path.join(os.homedir(), want.slice(1)) : want;
    const abs = path.resolve(expanded);
    if (isExecutable(abs)) return abs;
    throw new Error(
      `找不到 Chrome：指定的路径不可用（${want}）。\n` +
      `请用 --chrome /path/to/Chrome 指定 Chrome 可执行文件，或设置环境变量 UIREC_CHROME=/path/to/Chrome。\n` +
      `macOS 通常是 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"。`
    );
  }
  for (const c of chromeCandidates()) {
    if (isExecutable(c)) return c;
  }
  throw new Error(
    '找不到可用的 Chrome。请用 --chrome /path/to/Chrome 指定 Chrome 可执行文件，' +
    '或设置环境变量 UIREC_CHROME=/path/to/Chrome（CHROME_PATH 也认）。\n' +
    'macOS 通常是 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"。'
  );
}

// gl：'none'（默认，--disable-gpu，逐帧确定）/ 'swiftshader'（软件 WebGL：ANGLE + SwiftShader）/ 'gpu'（用本机 GPU）
const GL_FLAGS = {
  none: ['--disable-gpu'],
  swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  gpu: ['--ignore-gpu-blocklist']
};

async function launchChrome(chromePath, width, height, gl = 'none') {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uirec-chrome-'));
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    '--force-device-scale-factor=1',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    '--disable-default-apps',
    '--mute-audio',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-ipc-flooding-protection',
    '--disable-threaded-animation',
    '--disable-threaded-scrolling',
    '--disable-checker-imaging',
    '--run-all-compositor-stages-before-draw',
    '--disable-new-content-rendering-timeout',
    ...(GL_FLAGS[gl] || GL_FLAGS.none),
    `--window-size=${width},${height}`,
    'about:blank'
  ];
  let stderr = '';
  let spawnErr = null;
  const child = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  if (child.stderr) child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-3000); });
  child.on('error', err => { spawnErr = err; });
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnErr || child.exitCode !== null) break;
    try {
      if (fs.existsSync(portFile)) {
        const lines = fs.readFileSync(portFile, 'utf8').split('\n').map(s => s.trim());
        if (lines[0] && /^\d+$/.test(lines[0])) { port = Number(lines[0]); break; }
      }
    } catch (_) {}
    await sleep(40);
  }
  if (!port) {
    try { child.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
    const why = spawnErr ? spawnErr.message : (stderr.trim().split('\n').slice(-3).join(' | ') || 'Chrome 没写出 DevToolsActivePort');
    throw new Error(`Chrome 启动失败（${chromePath}）：${why}`);
  }
  let target = null;
  const deadline2 = Date.now() + 10000;
  while (Date.now() < deadline2) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(requestMs) });
      const list = await res.json();
      target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) break;
    } catch (err) {
      if (err.name === 'TimeoutError') {
        await cleanupChrome({ child, profile });
        throw new Error(`获取 Chrome 页面列表超过真实时间 ${requestMs}ms`);
      }
    }
    await sleep(40);
  }
  if (!target) {
    try { child.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
    throw new Error('Chrome 启动了但找不到可连的页面 target');
  }
  return { child, profile, port, wsUrl: target.webSocketDebuggerUrl };
}

async function cleanupChrome(launched, cdp) {
  if (cdp) {
    cdp.step = '关闭 Chrome';
    if (!cdp.timeout) {
      try { await cdp.cmd('Browser.close'); } catch (_) {}
    }
    cdp.close();
  }
  if (!launched) return;
  const child = launched.child;
  if (cdp?.timeout) child.kill('SIGKILL');
  const exited = waitChild(child, 1500);
  if (!(await exited)) {
    try { child.kill('SIGKILL'); } catch (_) {}
    await waitChild(child, 800);
  }
  if (child.stderr) { try { child.stderr.destroy(); } catch (_) {} }
  try { child.unref(); } catch (_) {}
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(launched.profile, { recursive: true, force: true }); break; }
    catch (_) {
      if (i === 4) console.error(publicText(`uirec: Chrome 临时目录未清理 ${launched.profile}`));
      else await sleep(80);
    }
  }
}

function waitChild(child, ms) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.removeListener('exit', onExit);
      resolve(false);
    }, ms);
    const onExit = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function parseArgs(argv) {
  let script = null, out = null, chrome = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      console.log('用法：node skill/scripts/uirec.mjs <镜头脚本.json|.mjs> --out <帧目录> [--chrome <Chrome 路径>]');
      process.exit(0);
    } else if (a === '--out') {
      if (i + 1 >= argv.length) throw new Error('--out 后面要跟帧目录');
      out = argv[++i];
    } else if (a.startsWith('--out=')) {
      out = a.slice('--out='.length);
    } else if (a === '--chrome') {
      if (i + 1 >= argv.length) throw new Error('--chrome 后面要跟 Chrome 可执行文件路径');
      chrome = argv[++i];
    } else if (a.startsWith('--chrome=')) {
      chrome = a.slice('--chrome='.length);
    } else if (a.startsWith('-')) {
      throw new Error(`不认识的参数：${a}`);
    } else if (!script) {
      script = a;
    } else {
      throw new Error(`多余的参数：${a}`);
    }
  }
  if (!script) throw new Error('缺少镜头脚本（用法：node skill/scripts/uirec.mjs <脚本.json|.mjs> --out <帧目录>）');
  if (!out) throw new Error('缺少 --out <帧目录>');
  return { script, out, chrome };
}

async function loadScript(file) {
  const raw = fs.readFileSync(file);
  const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
  let data;
  if (file.endsWith('.json')) {
    try { data = JSON.parse(raw.toString('utf8')); }
    catch (err) { throw new Error(`镜头脚本 JSON 解析失败（${file}）：${err.message}`); }
  } else if (file.endsWith('.mjs') || file.endsWith('.js')) {
    let mod;
    try { mod = await import(pathToFileURL(file).href + '?t=' + Date.now()); }
    catch (err) { throw new Error(`镜头脚本加载失败（${file}）：${err.message}`); }
    data = mod.default;
    if (typeof data === 'function') data = await data();
    if (!data || typeof data !== 'object') throw new Error(`镜头脚本 ${file} 要 export default 一个对象（或返回对象的函数）`);
  } else {
    try { data = JSON.parse(raw.toString('utf8')); }
    catch (_) {
      let mod;
      try { mod = await import(pathToFileURL(file).href + '?t=' + Date.now()); }
      catch (err) { throw new Error(`镜头脚本既不是 JSON 也加载不了（${file}）：${err.message}`); }
      data = mod.default;
      if (typeof data === 'function') data = await data();
    }
  }
  return { data, sha256 };
}

function normMotion(script) {
  const m = script.motion && typeof script.motion === 'object' ? script.motion : {};
  const pixelDelta = m.pixel_delta ?? m.pixelDelta ?? 8;
  const minPixels = m.min_pixels ?? m.minPixels ?? 16;
  if (!(Number.isFinite(pixelDelta) && pixelDelta >= 0)) throw new Error('motion.pixel_delta 要 >= 0');
  if (!(Number.isFinite(minPixels) && minPixels >= 1)) throw new Error('motion.min_pixels 要 >= 1');
  return { pixelDelta, minPixels };
}

function resolvePointInput(a, what) {
  if (a.to && typeof a.to === 'object' && !Array.isArray(a.to) && typeof a.to.selector === 'string') return anchorOf(a.to);
  if (Array.isArray(a.to) && a.to.length >= 2) return { x: Number(a.to[0]), y: Number(a.to[1]) };
  if (Array.isArray(a.pos) && a.pos.length >= 2) return { x: Number(a.pos[0]), y: Number(a.pos[1]) };
  if (Number.isFinite(a.x) && Number.isFinite(a.y)) return { x: Number(a.x), y: Number(a.y) };
  if (typeof a.selector === 'string' && a.selector) return anchorOf(a);
  if (what) throw new Error(`${what} 需要 to:[x,y] / x,y 或 selector`);
  return null;
}

// 元素锚点：{ selector, text?, index?, frac?:[fx,fy], dx?, dy? }，在动作开始那一帧量
function anchorOf(a) {
  const frac = Array.isArray(a.frac) ? [Number(a.frac[0]), Number(a.frac[1])] : null;
  if (frac && !frac.every(Number.isFinite)) throw new Error(`锚点 ${a.selector} 的 frac 要是 [0..1, 0..1]`);
  return {
    selector: a.selector, index: a.index ?? 0, text: a.text === undefined ? null : String(a.text),
    frac, dx: Number(a.dx) || 0, dy: Number(a.dy) || 0
  };
}

// [x,y] 或元素锚点对象
function parsePointSpec(p, msg) {
  if (Array.isArray(p) && p.length >= 2) {
    const x = Number(p[0]), y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(msg);
    return { x, y };
  }
  if (p && typeof p === 'object' && typeof p.selector === 'string' && p.selector) return anchorOf(p);
  throw new Error(msg);
}

function anchorLog(p) {
  if (!p.selector) return [round3(p.x), round3(p.y)];
  const o = { selector: p.selector };
  if (p.text !== null) o.text = p.text;
  if (p.index) o.index = p.index;
  if (p.frac) o.frac = p.frac;
  if (p.dx || p.dy) { o.dx = p.dx; o.dy = p.dy; }
  return o;
}

function checkPoint(p, msg) {
  if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) throw new Error(msg || '坐标要是数字');
  return [p.x, p.y];
}

function ellipsePath(center, rx, ry, startDeg, sweepDeg, maxStep) {
  const cx = center[0], cy = center[1];
  if (!(rx > 0 && ry > 0)) throw new Error('circle 的 radius 要大于 0');
  if (!(Number.isFinite(sweepDeg) && sweepDeg !== 0)) throw new Error('circle 的 sweep 不能是 0');
  const start = startDeg * Math.PI / 180;
  const sweep = sweepDeg * Math.PI / 180;
  // 先按 360 点估椭圆周长，再按步长取点
  let perimeter = 0, px = cx + Math.cos(start) * rx, py = cy + Math.sin(start) * ry;
  const probe = 360;
  for (let i = 1; i <= probe; i++) {
    const a = start + sweep * i / probe;
    const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    perimeter += Math.hypot(x - px, y - py);
    px = x; py = y;
  }
  const n = Math.max(48, Math.ceil(perimeter / maxStep - 1e-9));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = start + sweep * i / n;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

function resamplePath(points, maxStep, minCount) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    cum.push(total);
  }
  if (!(total > 1e-9)) throw new Error('拖动路径长度为 0');
  const n = Math.max(minCount || 1, Math.ceil(total / maxStep - 1e-9), 1);
  const samples = [];
  for (let k = 1; k <= n; k++) {
    const d = total * k / n;
    let seg = 1;
    while (seg < cum.length - 1 && cum[seg] < d - 1e-9) seg++;
    const a = points[seg - 1], b = points[seg];
    const segLen = cum[seg] - cum[seg - 1];
    const t = segLen > 1e-12 ? Math.max(0, Math.min(1, (d - cum[seg - 1]) / segLen)) : 1;
    samples.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  }
  return { samples, total, n };
}

const KEYMAP = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, raw: true },
  Tab: { key: 'Tab', code: 'Tab', vk: 9, raw: true },
  Escape: { key: 'Escape', code: 'Escape', vk: 27, raw: true },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8, raw: true },
  Delete: { key: 'Delete', code: 'Delete', vk: 46, raw: true },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38, raw: true },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40, raw: true },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37, raw: true },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39, raw: true },
  Home: { key: 'Home', code: 'Home', vk: 36, raw: true },
  End: { key: 'End', code: 'End', vk: 35, raw: true },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33, raw: true },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34, raw: true },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' }
};

function normalizeActions(script, fps, frames, listName = 'actions') {
  const L = listName;
  if (script[L] !== undefined && !Array.isArray(script[L])) throw new Error(`${L} 要是数组`);
  const actions = script[L] || [];
  const ops = [];
  for (let idx = 0; idx < actions.length; idx++) {
    const a = actions[idx];
    if (!a || typeof a !== 'object') throw new Error(`${L}[${idx}] 要是对象`);
    const type = a.type;
    if (typeof type !== 'string') throw new Error(`${L}[${idx}] 缺 type`);
    const at = a.at === undefined ? 0 : Number(a.at);
    if (!(Number.isFinite(at) && at >= 0)) throw new Error(`${L}[${idx}] 的 at 要 >= 0 的数字`);
    const startFrame = Math.round(at * fps);
    if (startFrame < 0 || startFrame >= frames) {
      throw new Error(`${L}[${idx}]（${type}）at=${at}s 落在第 ${startFrame} 帧，超出时长 ${script.duration}s（0..${frames - 1} 帧）`);
    }
    const maxStep = a.step === undefined ? MAX_STEP_PX : Number(a.step);
    if (!(Number.isFinite(maxStep) && maxStep > 0)) throw new Error(`${L}[${idx}] 的 step 要 > 0`);
    const stepPx = Math.min(MAX_STEP_PX, maxStep);

    if (type === 'move') {
      const p = resolvePointInput(a, `${L}[${idx}]（move）`);
      const to = p.selector ? null : checkPoint(p, `${L}[${idx}]（move）坐标不对`);
      const duration = a.duration === undefined ? 0.4 : Number(a.duration);
      if (!(Number.isFinite(duration) && duration >= 0)) throw new Error(`${L}[${idx}] 的 duration 要 >= 0`);
      const n = Math.max(1, Math.round(duration * fps));
      const endFrame = startFrame + n - 1;
      if (endFrame >= frames) throw new Error(`${L}[${idx}]（move）到第 ${endFrame} 帧，超出时长（共 ${frames} 帧）`);
      const op = {
        index: idx, type, displayType: 'move', at, startFrame, endFrame, n, to, toSpec: p.selector ? p : null,
        ease: a.ease === 'linear' ? 'linear' : 'inout', curve: Number(a.curve) || 0,
        hover: a.hover !== false,
        log: { index: idx, type: 'move', at, frame: startFrame, end_frame: endFrame, to: anchorLog(p), duration_s: round3(duration) }
      };
      ops.push(op);
    } else if (type === 'down' || type === 'up') {
      const p = resolvePointInput(a, null);
      const op = {
        index: idx, type, displayType: type, at, startFrame, endFrame: startFrame,
        pointInput: p, hover: a.hover !== false,
        log: { index: idx, type, at, frame: startFrame }
      };
      if (p && p.selector) op.log.selector = p.selector;
      else if (p) op.log.to = [round3(p.x), round3(p.y)];
      ops.push(op);
    } else if (type === 'click') {
      const p = resolvePointInput(a, `${L}[${idx}]（click）`);
      if (!p.selector) {
        const pt = checkPoint(p, `${L}[${idx}]（click）坐标不对`);
        p.x = pt[0]; p.y = pt[1];
      }
      const move = a.move === undefined ? 0.3 : Number(a.move);
      const hold = a.hold === undefined ? 0.08 : Number(a.hold);
      if (!(Number.isFinite(move) && move >= 0)) throw new Error(`${L}[${idx}] 的 move 要 >= 0`);
      if (!(Number.isFinite(hold) && hold >= 0)) throw new Error(`${L}[${idx}] 的 hold 要 >= 0`);
      const nMove = Math.max(0, Math.round(move * fps));
      const nHold = Math.max(1, Math.round(hold * fps));
      const pressFrame = startFrame + nMove;
      const releaseFrame = pressFrame + nHold;
      if (releaseFrame >= frames) {
        throw new Error(`${L}[${idx}]（click）到第 ${releaseFrame} 帧才抬起，超出时长（共 ${frames} 帧）；提前 at 或减小 move/hold`);
      }
      const op = {
        index: idx, type, displayType: 'click', at, startFrame, pressFrame, releaseFrame,
        endFrame: releaseFrame, nMove, nHold, pointInput: p,
        optional: a.optional === true, findWaitMs: a.findWait === undefined ? null : Number(a.findWait) * 1000,
        log: {
          index: idx, type: 'click', at, frame: startFrame, press_frame: pressFrame,
          release_frame: releaseFrame, move_s: round3(move), hold_s: round3(hold)
        }
      };
      if (p.selector) { op.log.selector = p.selector; if (p.text !== null) op.log.text = p.text; }
      else op.log.to = [round3(p.x), round3(p.y)];
      ops.push(op);
    } else if (type === 'eval') {
      // 只在 setup 里：开录前把页面数据摆好（比如删掉上一遍录留下的草稿）。录制里的画面只认真操作。
      if (L !== 'setup') throw new Error(`${L}[${idx}]（eval）只能写在 setup 里：录进画面的只能是真操作`);
      if (typeof a.expr !== 'string' || !a.expr) throw new Error(`${L}[${idx}]（eval）要写 expr（JS 表达式，可以是 Promise）`);
      ops.push({
        index: idx, type, displayType: 'eval', at, startFrame, endFrame: startFrame, expr: a.expr,
        log: { index: idx, type: 'eval', at, frame: startFrame }
      });
    } else if (type === 'waitFor') {
      // 等到某个元素出现 / 消失、或表达式为真再往下走（真实时间轮询，timeout 秒），边等边走虚拟时钟。
      // 录制里这段不截帧、不占时长：等来的结果在下一帧直接出现（等的那几秒画面上被跳过）。
      if (typeof a.selector !== 'string' && typeof a.expr !== 'string') throw new Error(`${L}[${idx}]（waitFor）要写 selector（可加 text）或 expr`);
      const timeout = a.timeout === undefined ? 10 : Number(a.timeout);
      if (!(Number.isFinite(timeout) && timeout > 0)) throw new Error(`${L}[${idx}]（waitFor）的 timeout 要 > 0（秒）`);
      const op = {
        index: idx, type, displayType: 'waitFor', at, startFrame, endFrame: startFrame,
        selector: typeof a.selector === 'string' ? a.selector : null, text: a.text === undefined ? null : String(a.text),
        selectorIndex: a.index ?? 0, expr: typeof a.expr === 'string' ? a.expr : null, gone: a.gone === true, timeout,
        optional: a.optional === true,
        log: { index: idx, type: 'waitFor', at, frame: startFrame }
      };
      if (op.selector) op.log.selector = op.selector;
      if (op.text !== null) op.log.text = op.text;
      if (op.expr) op.log.expr = op.expr;
      if (op.gone) op.log.gone = true;
      ops.push(op);
    } else if (type === 'type') {
      if (typeof a.text !== 'string' || a.text.length === 0) throw new Error(`${L}[${idx}]（type）的 text 要是非空字符串`);
      const interval = a.interval === undefined ? 0.08 : Number(a.interval);
      if (!(Number.isFinite(interval) && interval > 0)) throw new Error(`${L}[${idx}] 的 interval 要 > 0`);
      const chars = Array.from(a.text);
      const charFrames = Math.max(1, Math.round(interval * fps));
      const endFrame = startFrame + (chars.length - 1) * charFrames;
      if (endFrame >= frames) {
        throw new Error(`${L}[${idx}]（type）打到第 ${endFrame} 帧，超出时长（共 ${frames} 帧）；提前 at、减小 interval 或加长 duration`);
      }
      const op = {
        index: idx, type, displayType: 'type', at, startFrame, endFrame, chars, charFrames,
        selector: typeof a.selector === 'string' ? a.selector : null,
        selectorIndex: a.index ?? 0, selectorText: null, // type 的 text 是要打的字，selector 不按文字找
        log: {
          index: idx, type: 'type', at, frame: startFrame, end_frame: endFrame,
          text: a.text, chars: chars.length, interval_s: round3(interval)
        }
      };
      if (op.selector) op.log.selector = op.selector;
      ops.push(op);
    } else if (type === 'key') {
      if (typeof a.key !== 'string' || !a.key) throw new Error(`${L}[${idx}]（key）缺 key`);
      let info = KEYMAP[a.key];
      if (!info && a.key.length === 1) {
        const ch = a.key;
        info = { key: ch, code: /[a-zA-Z]/.test(ch) ? 'Key' + ch.toUpperCase() : '', vk: 0, text: ch };
      }
      if (!info) throw new Error(`${L}[${idx}]（key）不认识的键：${a.key}（支持 Enter/Tab/Escape/Backspace/Delete/方向键/Home/End/PageUp/PageDown/Space 或单个字符）`);
      if (a.text !== undefined) info = { ...info, text: String(a.text), raw: false };
      const op = {
        index: idx, type, displayType: 'key', at, startFrame, endFrame: startFrame, keyInfo: info, key: a.key,
        log: { index: idx, type: 'key', at, frame: startFrame, key: a.key }
      };
      ops.push(op);
    } else if (type === 'scroll') {
      const dx = a.dx === undefined ? 0 : Number(a.dx);
      const dy = a.dy === undefined ? 0 : Number(a.dy);
      if (!(Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0))) {
        throw new Error(`${L}[${idx}]（scroll）的 dx/dy 不能都为 0`);
      }
      const p = resolvePointInput(a, null);
      if (p && !p.selector) { p.x = Number(p.x); p.y = Number(p.y); }
      const duration = a.duration === undefined ? 0.3 : Number(a.duration);
      if (!(Number.isFinite(duration) && duration >= 0)) throw new Error(`${L}[${idx}] 的 duration 要 >= 0`);
      const n = Math.max(1, Math.round(duration * fps));
      const endFrame = startFrame + n - 1;
      if (endFrame >= frames) throw new Error(`${L}[${idx}]（scroll）到第 ${endFrame} 帧，超出时长（共 ${frames} 帧）`);
      const op = {
        index: idx, type, displayType: 'scroll', at, startFrame, endFrame, n, dx, dy,
        pointInput: p, hover: a.hover !== false,
        log: { index: idx, type: 'scroll', at, frame: startFrame, end_frame: endFrame, dx, dy }
      };
      ops.push(op);
    } else if (type === 'drag' || type === 'circle') {
      let points = null, circleInfo = null;
      if (type === 'drag') {
        if (Array.isArray(a.path) && a.path.length >= 2) {
          points = a.path.map((p, j) => parsePointSpec(p, `${L}[${idx}]（drag）path[${j}] 要是 [x,y] 数字或 {selector,…} 锚点`));
        } else if (a.from && a.to) {
          points = [parsePointSpec(a.from, `${L}[${idx}]（drag）from 要是 [x,y] 数字或锚点`),
            parsePointSpec(a.to, `${L}[${idx}]（drag）to 要是 [x,y] 数字或锚点`)];
        } else {
          throw new Error(`${L}[${idx}]（drag）要写 path:[[x,y],...] 或 from/to`);
        }
      } else {
        let center = null;
        let rx = null, ry = null;
        let anchor = null;
        if (Array.isArray(a.center)) center = checkPoint({ x: Number(a.center[0]), y: Number(a.center[1]) }, `${L}[${idx}]（circle）center 不对`);
        else if (a.center && typeof a.center === 'object') anchor = parsePointSpec(a.center, `${L}[${idx}]（circle）center 不对`);
        const rad = a.radius !== undefined ? a.radius : (a.r !== undefined ? a.r : null);
        if (Array.isArray(rad)) { rx = Number(rad[0]); ry = Number(rad[1]); }
        else if (typeof rad === 'number') { rx = ry = Number(rad); }
        else if (Number.isFinite(Number(a.rx)) && Number.isFinite(Number(a.ry))) { rx = Number(a.rx); ry = Number(a.ry); }
        let selector = null, selIndex = a.index ?? 0;
        if (!center && !anchor && typeof a.selector === 'string' && a.selector) anchor = anchorOf(a);
        if (anchor) { selector = anchor.selector; selIndex = anchor.index; }
        if (!center && !selector) throw new Error(`${L}[${idx}]（circle）要写 center:[x,y]（或 selector）`);
        if (center && !(rx > 0 && ry > 0)) throw new Error(`${L}[${idx}]（circle）要写 radius:[rx,ry] 或 r`);
        const startAngle = a.startAngle === undefined ? -90 : Number(a.startAngle);
        const sweep = a.sweep === undefined ? 360 : Number(a.sweep);
        circleInfo = { center, rx, ry, selector, selectorIndex: selIndex, anchor, startAngle, sweep };
        if (center) points = ellipsePath(center, rx, ry, startAngle, sweep, stepPx);
      }
      const duration = a.duration === undefined ? 0.8 : Number(a.duration);
      if (!(Number.isFinite(duration) && duration > 0)) throw new Error(`${L}[${idx}] 的 duration 要 > 0`);
      const nFrames = Math.max(2, Math.round(duration * fps));
      const endFrame = startFrame + nFrames - 1;
      if (endFrame >= frames) {
        throw new Error(`${L}[${idx}]（${type}）到第 ${endFrame} 帧，超出时长（共 ${frames} 帧）；提前 at 或缩短 duration`);
      }
      const hasAnchor = type === 'drag' && points.some(p => p.selector);
      const op = {
        index: idx, type, displayType: type, at, startFrame, endFrame, nFrames, duration, stepPx,
        circleInfo, path: type === 'drag' ? (hasAnchor ? null : points.map(p => [p.x, p.y])) : points,
        pathSpec: hasAnchor ? points : null, hover: true,
        log: {
          index: idx, type, at, frame: startFrame, end_frame: endFrame,
          duration_s: round3(duration), step_px: round3(stepPx)
        }
      };
      if (type === 'circle') {
        if (circleInfo.center) op.log.center = [round3(circleInfo.center[0]), round3(circleInfo.center[1])];
        if (circleInfo.selector) op.log.selector = circleInfo.selector;
        if (circleInfo.rx > 0) op.log.radius = [round3(circleInfo.rx), round3(circleInfo.ry)];
        op.log.start_angle = circleInfo.startAngle;
        op.log.sweep = circleInfo.sweep;
      } else {
        op.log.points = points.length;
        if (hasAnchor) op.log.path = points.map(anchorLog);
      }
      ops.push(op);
    } else if (type === 'wait') {
      const duration = a.duration === undefined ? 0.5 : Number(a.duration);
      if (!(Number.isFinite(duration) && duration >= 0)) throw new Error(`${L}[${idx}] 的 duration 要 >= 0`);
      const endFrame = Math.min(frames - 1, startFrame + Math.max(0, Math.round(duration * fps)) - 1);
      ops.push({
        index: idx, type, displayType: 'wait', at, startFrame, endFrame: Math.max(startFrame, endFrame),
        log: { index: idx, type: 'wait', at, frame: startFrame, duration_s: round3(duration) }
      });
    } else {
      throw new Error(`${L}[${idx}] 不认识的 type：${type}（支持 move/down/up/drag/circle/click/type/key/scroll/wait/waitFor）`);
    }
  }
  // 同一时间只能有一条指针轨迹（move/click/drag/circle），重叠就报错，避免不确定
  const pointerOps = ops.filter(o => ['move', 'click', 'drag', 'circle'].includes(o.displayType))
    .sort((a, b) => a.startFrame - b.startFrame || a.index - b.index);
  for (let i = 1; i < pointerOps.length; i++) {
    const a = pointerOps[i - 1], b = pointerOps[i];
    if (b.startFrame <= a.endFrame) {
      throw new Error(
        `指针操作重叠：${L}[${a.index}]（${a.displayType}，第 ${a.startFrame}..${a.endFrame} 帧）和 ` +
        `${L}[${b.index}]（${b.displayType}，第 ${b.startFrame}..${b.endFrame} 帧）。` +
        `click 占 move+hold，drag/circle 占 duration；把下一个操作的 at 往后放，让前一个结束。`
      );
    }
  }
  ops.sort((a, b) => a.startFrame - b.startFrame || a.index - b.index);
  return ops;
}

function validateScript(script, file) {
  if (!script || typeof script !== 'object') throw new Error(`镜头脚本 ${file} 顶层要是对象`);
  if (typeof script.url !== 'string' || !/^(file|https?):\/\//.test(script.url)) {
    throw new Error('镜头脚本要写 url，且以 file:// 或 http://（https://）开头');
  }
  const width = Number(script.width), height = Number(script.height);
  if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) {
    throw new Error('镜头脚本要写整数 width 和 height');
  }
  const scale = script.scale === undefined ? 1 : Number(script.scale);
  if (!(Number.isFinite(scale) && scale > 0 && scale <= 4)) throw new Error('scale 要 > 0 且 <= 4');
  const fps = Number(script.fps), duration = Number(script.duration);
  if (!(Number.isFinite(fps) && fps > 0 && fps <= 120)) throw new Error('镜头脚本要写 fps（>0 且 <=120）');
  if (!(Number.isFinite(duration) && duration > 0)) throw new Error('镜头脚本要写 duration（秒，>0）');
  const frames = Math.round(fps * duration);
  if (frames < 1) throw new Error('duration × fps 至少要有 1 帧');
  if (script.cursor !== undefined && typeof script.cursor !== 'boolean') throw new Error('cursor 要是 true/false');
  const preRoll = script.preRoll === undefined ? 0 : Number(script.preRoll);
  if (!(Number.isFinite(preRoll) && preRoll >= 0)) throw new Error('preRoll 要 >= 0（秒）');
  const wf = script.waitFor === undefined ? {} : script.waitFor;
  if (!wf || typeof wf !== 'object' || Array.isArray(wf)) throw new Error('waitFor 要是对象');
  if (wf.selector !== undefined && typeof wf.selector !== 'string') throw new Error('waitFor.selector 要是 CSS 选择器字符串');
  if (wf.expr !== undefined && typeof wf.expr !== 'string') throw new Error('waitFor.expr 要是 JS 表达式字符串');
  if (wf.animations !== undefined && wf.animations !== false && wf.animations !== null && wf.animations !== 'settle') {
    throw new Error("waitFor.animations 只能是 'settle' 或 false");
  }
  const timeout = wf.timeout === undefined ? 10 : Number(wf.timeout);
  if (!(Number.isFinite(timeout) && timeout > 0)) throw new Error('waitFor.timeout 要 > 0（秒）');
  if (wf.fonts !== undefined && typeof wf.fonts !== 'boolean') throw new Error('waitFor.fonts 要是 true/false');
  if (wf.images !== undefined && typeof wf.images !== 'boolean') throw new Error('waitFor.images 要是 true/false');
  const reads = script.reads === undefined ? [] : script.reads;
  if (!Array.isArray(reads)) throw new Error('reads 要是数组');
  for (let i = 0; i < reads.length; i++) {
    const r = reads[i];
    if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !r.name) throw new Error(`reads[${i}] 要写 name`);
    if (typeof r.expr !== 'string' && typeof r.selector !== 'string') throw new Error(`reads[${i}]（${r.name}）要写 expr 或 selector`);
  }
  const motion = normMotion(script);
  const ops = normalizeActions(script, fps, frames);
  // setup：开录前的准备动作（登录后点进页面、关弹窗、选中一项…），照常发真事件、走虚拟时钟，但不截帧
  const setupOps = normalizeActions(script, fps, 1e9, 'setup');
  const video = script.video === undefined ? 'clock' : script.video;
  if (video !== 'clock' && video !== 'page') throw new Error("video 只能是 'clock'（默认，录制器按虚拟时间钉住）或 'page'（页面自己播停定位）");
  const gl = script.gl === undefined ? 'none' : script.gl;
  if (!Object.prototype.hasOwnProperty.call(GL_FLAGS, gl)) throw new Error("gl 只能是 'none'（默认）、'swiftshader' 或 'gpu'");
  const findWait = script.findWait === undefined ? 5 : Number(script.findWait);
  if (!(Number.isFinite(findWait) && findWait >= 0)) throw new Error('findWait 要 >= 0（秒）');
  return {
    url: script.url, width, height, scale, fps, duration, frames,
    cursor: script.cursor !== false, preRoll, video, gl, findWait, setupOps,
    waitFor: {
      selector: wf.selector || null,
      expr: wf.expr || null,
      animations: wf.animations === 'settle' ? 'settle' : null,
      fonts: wf.fonts !== false,
      images: wf.images !== false,
      timeout
    },
    reads, motion, ops
  };
}

function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('Chrome 返回的不是 PNG');
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`PNG 格式不支持 bitDepth=${bitDepth} interlace=${interlace}`);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!ch) throw new Error('不支持的 PNG colorType=' + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const out = Buffer.alloc(stride * height);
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
      } else throw new Error('PNG filter 不支持：' + filter);
      out[base + x] = v & 255;
    }
  }
  return { width, height, colorType, ch, data: out };
}

function diffPixels(prev, cur, pixelDelta) {
  if (prev.width !== cur.width || prev.height !== cur.height) throw new Error('相邻两帧尺寸不一样');
  if (prev.colorType !== cur.colorType) return cur.width * cur.height;
  const n = cur.width * cur.height;
  const a = prev.data, b = cur.data;
  let changed = 0;
  if (cur.colorType === 6) {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      if (Math.abs(b[p] - a[p]) > pixelDelta || Math.abs(b[p + 1] - a[p + 1]) > pixelDelta || Math.abs(b[p + 2] - a[p + 2]) > pixelDelta) changed++;
    }
  } else if (cur.colorType === 2) {
    for (let i = 0, p = 0; i < n; i++, p += 3) {
      if (Math.abs(b[p] - a[p]) > pixelDelta || Math.abs(b[p + 1] - a[p + 1]) > pixelDelta || Math.abs(b[p + 2] - a[p + 2]) > pixelDelta) changed++;
    }
  } else if (cur.colorType === 0) {
    for (let i = 0; i < n; i++) if (Math.abs(b[i] - a[i]) > pixelDelta) changed++;
  } else if (cur.colorType === 4) {
    for (let i = 0, p = 0; i < n; i++, p += 2) if (Math.abs(b[p] - a[p]) > pixelDelta) changed++;
  }
  return changed;
}

function fmtExprWait(wf) {
  const parts = [];
  if (wf.selector) parts.push(`selector ${wf.selector}`);
  if (wf.expr) parts.push(`expr ${wf.expr}`);
  if (wf.animations === 'settle') parts.push('animations settle');
  return parts.length ? parts.join(' + ') : '（无虚拟条件）';
}

async function waitForLoad(cdp) {
  const start = Date.now();
  while (Date.now() - start < 30000) {
    try {
      const state = await cdp.ev('({ready: document.readyState, url: location.href})');
      if (state && state.ready === 'complete') return;
    } catch (err) { if (cdp.timeout) throw err; }
    await sleep(25);
  }
  throw new Error('等待页面加载超时（30 秒）');
}

async function waitNetworkIdle(cdp, idleMs = 120, timeoutMs = 2500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (cdp.inflight.size === 0 && Date.now() - cdp.lastNetActivity >= idleMs) return true;
    await sleep(20);
  }
  return false;
}

async function waitRealAssets(cdp, wf) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const st = await cdp.ev(`(() => {
      const imgs = ${wf.images ? 'Array.from(document.images)' : '[]'};
      const bad = imgs.filter(im => !im.complete);
      const fontsOk = ${wf.fonts ? "(!document.fonts || document.fonts.status === 'loaded')" : 'true'};
      return { imgs: imgs.length, pending: bad.length, fontsOk: fontsOk, fontStatus: document.fonts ? document.fonts.status : 'n/a' };
    })()`);
    if (st.pending === 0 && st.fontsOk) return st;
    await sleep(25);
  }
  throw new Error(`等待图片/字体加载超时（20 秒）：${fmtExprWait(wf)}`);
}

async function runWaitFor(cdp, wf, fps, ctx = null) {
  const dt = 1000 / fps;
  const timeoutMs = wf.timeout * 1000;
  let waited = 0;
  for (;;) {
    const js = `(() => {
      __vt.sync();
      let selOk = true, exprOk = true, aniOk = true, err = null;
      ${wf.selector ? `try { selOk = !!document.querySelector(${JSON.stringify(wf.selector)}); } catch (e) { err = 'waitFor.selector 无效：' + e.message; }` : ''}
      ${wf.expr ? `try { exprOk = !!(${wf.expr}); } catch (e) { err = 'waitFor.expr 出错：' + e.message; }` : ''}
      ${wf.animations === 'settle' ? `try { aniOk = __vt.animationsSettled(); } catch (e) { err = 'waitFor.animations 出错：' + e.message; }` : ''}
      return { selOk: selOk, exprOk: exprOk, aniOk: aniOk, err: err };
    })()`;
    const st = await cdp.ev(js);
    if (st.err) throw new Error(st.err);
    if (st.selOk && st.exprOk && st.aniOk) return waited;
    if (waited >= timeoutMs) {
      const missing = [];
      if (!st.selOk) missing.push(`selector ${wf.selector} 没出现`);
      if (!st.exprOk) missing.push(`expr 仍为假`);
      if (!st.aniOk) missing.push('有限动画还没停稳');
      throw new Error(`开录前等待超时（虚拟时间 ${wf.timeout}s）：${missing.join('，')}`);
    }
    if (ctx) await advanceClock(cdp, ctx, dt);
    else await cdp.ev(`__vt.step(${JSON.stringify(dt)})`);
    waited += dt;
  }
}

// 虚拟时钟走一步；video:'page' 时再等定位完、把新画面的 requestVideoFrameCallback 调掉（它们可能又触发定位）
async function advanceClock(cdp, ctx, dt) {
  await cdp.ev(`__vt.step(${JSON.stringify(dt)})`);
  if (ctx && ctx.videoPage) await settleVideos(cdp, ctx);
}

async function settleVideos(cdp, ctx) {
  for (let pass = 0; pass < 4; pass++) {
    const t0 = Date.now();
    for (;;) {
      const pending = await cdp.ev('__vt.videoPending()');
      if (!pending) break;
      if (Date.now() - t0 > ctx.videoWaitMs) { ctx.videoTimeouts++; break; }
      await sleep(6);
    }
    const n = await cdp.ev('__vt.videoFrames()');
    if (!n) break;
  }
}

// 找元素（selector + 可选 text / index / frac / dx / dy）；还没出现就在真实时间里等 waitMs（虚拟时钟不走，只把到期的定时器跑掉）
async function getSelectorRect(cdp, selector, index, opts = {}) {
  const text = opts.text === undefined ? null : opts.text;
  const deadline = Date.now() + (Number(opts.waitMs) || 0);
  for (;;) {
    const val = await cdp.ev(`(() => {
      try { return __vt.rect(${JSON.stringify(selector)}, ${JSON.stringify(text)}, ${Number(index) || 0}, ${JSON.stringify(opts.frac || null)}, ${Number(opts.dx) || 0}, ${Number(opts.dy) || 0}); }
      catch (e) { return { error: e.message }; }
    })()`);
    if (val && val.error) throw new Error(`selector 无效：${selector}：${val.error}`);
    if (val) return val;
    if (Date.now() >= deadline) break;
    await cdp.ev('__vt.step(0)');
    await sleep(30);
  }
  throw new Error(`找不到元素：${selector}${text !== null ? `（文字「${text}」）` : ''}（index ${index || 0}）`);
}

async function resolvePoint(cdp, p, ctx, waitMs = null) {
  if (!p.selector) return [p.x, p.y];
  const r = await getSelectorRect(cdp, p.selector, p.index, { text: p.text, frac: p.frac, dx: p.dx, dy: p.dy, waitMs: waitMs ?? ctx.findWaitMs });
  return [r.cx, r.cy];
}

async function sendMouse(cdp, type, x, y, opts = {}) {
  const params = {
    type,
    x: round3(x),
    y: round3(y),
    button: opts.button || 'none',
    buttons: opts.buttons || 0,
    clickCount: opts.clickCount || 0,
    pointerType: 'mouse'
  };
  await cdp.cmd('Input.dispatchMouseEvent', params);
}

async function synthMoves(cdp, pts, buttons = 1) {
  if (!pts.length) return;
  await cdp.ev(`__vt.synthMoves(${JSON.stringify(pts.map(p => [round3(p[0]), round3(p[1])]))}, ${buttons})`);
}

async function pointerMoveHover(cdp, ctx, x, y, op) {
  if (op.hover !== false) {
    await sendMouse(cdp, 'mouseMoved', x, y, { button: 'none', buttons: 0 });
  }
  ctx.ptr.x = x; ctx.ptr.y = y;
}

async function pointerMovePressed(cdp, ctx, x, y) {
  // 独立 move 动作在按住状态下也按小步补 PointerEvent
  const x0 = ctx.ptr.x, y0 = ctx.ptr.y;
  const dist = Math.hypot(x - x0, y - y0);
  if (dist > 1e-6) {
    const n = Math.max(1, Math.ceil(dist / MAX_STEP_PX));
    const pts = [];
    for (let i = 1; i <= n; i++) pts.push([lerp(x0, x, i / n), lerp(y0, y, i / n)]);
    await synthMoves(cdp, pts, 1);
  }
  await sendMouse(cdp, 'mouseMoved', x, y, { button: 'left', buttons: 1 });
  ctx.ptr.x = x; ctx.ptr.y = y;
}

function initDragPlan(op, pathPts) {
  const nFrames = op.endFrame - op.startFrame + 1;
  const motionFrames = nFrames - 1;
  const resampled = resamplePath(pathPts, op.stepPx, motionFrames);
  const frameSamples = Array.from({ length: motionFrames }, () => []);
  for (let k = 1; k <= resampled.n; k++) {
    const s = resampled.samples[k - 1];
    const m = Math.max(1, Math.min(motionFrames, Math.ceil(k * motionFrames / resampled.n - 1e-9)));
    frameSamples[m - 1].push(s);
  }
  op.pathPoints = pathPts;
  op.samples = resampled.samples;
  op.frameSamples = frameSamples;
  op.totalLen = resampled.total;
  op.sampleCount = resampled.n;
  op.log.samples = resampled.n;
  op.log.path_px = round3(resampled.total);
  op.log.from = [round3(pathPts[0][0]), round3(pathPts[0][1])];
  op.log.to = [round3(pathPts[pathPts.length - 1][0]), round3(pathPts[pathPts.length - 1][1])];
}

async function prepareOp(op, ctx, cdp) {
  if (op._prepared) return;
  op._prepared = true;
  if (op.displayType === 'move') {
    op.from = [ctx.ptr.x, ctx.ptr.y];
    if (op.toSpec) {
      op.to = await resolvePoint(cdp, op.toSpec, ctx);
      op.log.target = [round3(op.to[0]), round3(op.to[1])];
    }
  } else if (op.displayType === 'click') {
    let target;
    if (op.pointInput.selector) {
      try { target = await resolvePoint(cdp, op.pointInput, ctx, op.findWaitMs); }
      catch (err) {
        // optional：找不到就跳过（比如只有第一次打开才弹的说明框）
        if (cdp.timeout || !op.optional) throw err;
        op.skip = true;
        op.log.skipped = true;
        return;
      }
      op.log.target = [round3(target[0]), round3(target[1])];
    } else {
      target = [op.pointInput.x, op.pointInput.y];
    }
    op.target = target;
    op.from = [ctx.ptr.x, ctx.ptr.y];
  } else if (op.displayType === 'down' || op.displayType === 'up') {
    if (op.pointInput && op.pointInput.selector) {
      op.point = await resolvePoint(cdp, op.pointInput, ctx);
      op.log.target = [round3(op.point[0]), round3(op.point[1])];
    } else if (op.pointInput) {
      op.point = [op.pointInput.x, op.pointInput.y];
    } else {
      op.point = null;
    }
  } else if (op.displayType === 'type') {
    if (op.selector) {
      if (op.selectorText !== null) await getSelectorRect(cdp, op.selector, op.selectorIndex, { text: op.selectorText, waitMs: ctx.findWaitMs });
      const ok = await cdp.ev(`(() => {
        let el;
        try { el = __vt.find(${JSON.stringify(op.selector)}, ${JSON.stringify(op.selectorText)}, ${Number(op.selectorIndex) || 0}); } catch (e) { return 'bad selector: ' + e.message; }
        if (!el) return 'missing';
        try { el.focus(); } catch (_) {}
        try {
          if ('value' in el) {
            const len = String(el.value || '').length;
            if (typeof el.setSelectionRange === 'function') el.setSelectionRange(len, len);
          }
        } catch (_) {}
        return 'ok';
      })()`);
      if (ok !== 'ok') throw new Error(`type 的 selector 不可用：${op.selector}（${ok}）`);
    }
  } else if (op.displayType === 'scroll') {
    if (op.pointInput && op.pointInput.selector) {
      op.point = await resolvePoint(cdp, op.pointInput, ctx);
      op.log.target = [round3(op.point[0]), round3(op.point[1])];
    } else if (op.pointInput) {
      op.point = [Number(op.pointInput.x), Number(op.pointInput.y)];
      op.log.target = [round3(op.point[0]), round3(op.point[1])];
    } else {
      op.point = [ctx.ptr.x, ctx.ptr.y];
    }
    if (op.pointInput && op.hover !== false) {
      const moved = Math.hypot(op.point[0] - ctx.ptr.x, op.point[1] - ctx.ptr.y) > 0.5;
      if (moved) await pointerMoveHover(cdp, ctx, op.point[0], op.point[1], op);
    }
  } else if (op.displayType === 'drag' || op.displayType === 'circle') {
    if (!op.path && op.pathSpec) {
      op.path = [];
      for (const p of op.pathSpec) op.path.push(await resolvePoint(cdp, p, ctx));
    }
    if (!op.path && op.circleInfo) {
      const ci = op.circleInfo;
      let center = ci.center, rx = ci.rx, ry = ci.ry;
      if (!center) {
        const an = ci.anchor || { selector: ci.selector, index: ci.selectorIndex };
        const r = await getSelectorRect(cdp, an.selector, an.index, { text: an.text, frac: an.frac, dx: an.dx, dy: an.dy, waitMs: ctx.findWaitMs });
        center = [r.cx, r.cy];
        if (!(rx > 0 && ry > 0)) { rx = r.w * 0.35; ry = r.h * 0.35; }
        op.log.center = [round3(center[0]), round3(center[1])];
        op.log.radius = [round3(rx), round3(ry)];
      }
      op.path = ellipsePath(center, rx, ry, ci.startAngle, ci.sweep, op.stepPx);
    }
    initDragPlan(op, op.path);
  }
}

async function tickOp(op, f, ctx, cdp) {
  const t = op.displayType;
  if (t === 'move') {
    const k = f - op.startFrame;
    if (op.toSpec) {
      const p = op.toSpec;
      const r = await cdp.ev(`(() => { try { return __vt.rect(${JSON.stringify(p.selector)}, ${JSON.stringify(p.text)}, ${Number(p.index) || 0}, ${JSON.stringify(p.frac || null)}, ${Number(p.dx) || 0}, ${Number(p.dy) || 0}); } catch (_) { return null; } })()`);
      if (r && Number.isFinite(r.cx) && Number.isFinite(r.cy)) { op.to = [r.cx, r.cy]; op.log.target = [round3(r.cx), round3(r.cy)]; }
    }
    const prog = (k + 1) / op.n;
    const e = op.ease === 'linear' ? prog : easeInOut(prog);
    let x = lerp(op.from[0], op.to[0], e);
    let y = lerp(op.from[1], op.to[1], e);
    if (op.curve) {
      const dx = op.to[0] - op.from[0], dy = op.to[1] - op.from[1];
      const len = Math.hypot(dx, dy) || 1;
      const bow = Math.sin(Math.PI * e) * op.curve;
      x += (-dy / len) * bow;
      y += (dx / len) * bow;
    }
    if (op.hover === false && !ctx.ptr.down) {
      ctx.ptr.x = x; ctx.ptr.y = y;
      return;
    }
    if (ctx.ptr.down) await pointerMovePressed(cdp, ctx, x, y);
    else await pointerMoveHover(cdp, ctx, x, y, op);
  } else if (t === 'click') {
    if (op.skip) return;
    // 元素锚点：每帧重新量一次（边移边跟着走），版面在移动途中挪了位置也点得准
    if (op.pointInput.selector && f <= op.pressFrame) {
      const p = op.pointInput;
      const r = await cdp.ev(`(() => { try { return __vt.rect(${JSON.stringify(p.selector)}, ${JSON.stringify(p.text)}, ${Number(p.index) || 0}, ${JSON.stringify(p.frac || null)}, ${Number(p.dx) || 0}, ${Number(p.dy) || 0}); } catch (_) { return null; } })()`);
      if (r && Number.isFinite(r.cx) && Number.isFinite(r.cy)) {
        op.target = [r.cx, r.cy];
        op.log.target = [round3(r.cx), round3(r.cy)];
      }
    }
    if (f < op.pressFrame) {
      const prog = (f - op.startFrame + 1) / op.nMove;
      const e = easeInOut(prog);
      const x = lerp(op.from[0], op.target[0], e);
      const y = lerp(op.from[1], op.target[1], e);
      await sendMouse(cdp, 'mouseMoved', x, y, { button: 'none', buttons: 0 });
      ctx.ptr.x = x; ctx.ptr.y = y;
    } else if (f === op.pressFrame) {
      if (op.nMove === 0) {
        await sendMouse(cdp, 'mouseMoved', op.target[0], op.target[1], { button: 'none', buttons: 0 });
        ctx.ptr.x = op.target[0]; ctx.ptr.y = op.target[1];
      }
      await sendMouse(cdp, 'mousePressed', op.target[0], op.target[1], { button: 'left', buttons: 1, clickCount: 1 });
      ctx.ptr.x = op.target[0]; ctx.ptr.y = op.target[1]; ctx.ptr.down = true;
    } else if (f === op.releaseFrame) {
      await sendMouse(cdp, 'mouseReleased', op.target[0], op.target[1], { button: 'left', buttons: 0, clickCount: 1 });
      ctx.ptr.x = op.target[0]; ctx.ptr.y = op.target[1]; ctx.ptr.down = false;
    }
  } else if (t === 'down' || t === 'up') {
    if (f !== op.startFrame) return;
    let x = ctx.ptr.x, y = ctx.ptr.y;
    if (op.point) {
      x = op.point[0]; y = op.point[1];
      const moved = Math.hypot(x - ctx.ptr.x, y - ctx.ptr.y) > 0.5;
      if (moved) {
        if (ctx.ptr.down) await sendMouse(cdp, 'mouseMoved', x, y, { button: 'left', buttons: 1 });
        else await sendMouse(cdp, 'mouseMoved', x, y, { button: 'none', buttons: 0 });
      }
      ctx.ptr.x = x; ctx.ptr.y = y;
    }
    if (t === 'down') {
      await sendMouse(cdp, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
      ctx.ptr.down = true;
      op.log.target = [round3(x), round3(y)];
    } else {
      await sendMouse(cdp, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
      ctx.ptr.down = false;
      op.log.target = [round3(x), round3(y)];
    }
  } else if (t === 'type') {
    const off = f - op.startFrame;
    if (off % op.charFrames !== 0) return;
    const i = off / op.charFrames;
    if (i < 0 || i >= op.chars.length) return;
    await cdp.cmd('Input.insertText', { text: op.chars[i] });
  } else if (t === 'key') {
    if (f !== op.startFrame) return;
    const info = op.keyInfo;
    const base = {
      key: info.key,
      code: info.code || '',
      windowsVirtualKeyCode: info.vk || 0,
      nativeVirtualKeyCode: info.vk || 0
    };
    if (info.raw) {
      await cdp.cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      await cdp.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    } else {
      await cdp.cmd('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: info.text, unmodifiedText: info.text });
      await cdp.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    }
  } else if (t === 'scroll') {
    const k = f - op.startFrame;
    const c0 = Math.round(op.dx * k / op.n), c1 = Math.round(op.dx * (k + 1) / op.n);
    const d0 = Math.round(op.dy * k / op.n), d1 = Math.round(op.dy * (k + 1) / op.n);
    await cdp.cmd('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: round3(op.point[0]),
      y: round3(op.point[1]),
      deltaX: c1 - c0,
      deltaY: d1 - d0,
      button: 'none',
      buttons: 0,
      pointerType: 'mouse'
    });
  } else if (t === 'drag' || t === 'circle') {
    if (f === op.startFrame) {
      const start = op.pathPoints[0];
      await sendMouse(cdp, 'mouseMoved', start[0], start[1], { button: 'none', buttons: 0 });
      await sendMouse(cdp, 'mousePressed', start[0], start[1], { button: 'left', buttons: 1, clickCount: 1 });
      ctx.ptr.x = start[0]; ctx.ptr.y = start[1]; ctx.ptr.down = true;
      return;
    }
    const m = f - op.startFrame - 1; // 0..motionFrames-1
    const pts = op.frameSamples[m] || [];
    if (pts.length) {
      await synthMoves(cdp, pts, 1);
      const last = pts[pts.length - 1];
      await sendMouse(cdp, 'mouseMoved', last[0], last[1], { button: 'left', buttons: 1 });
      ctx.ptr.x = last[0]; ctx.ptr.y = last[1];
    }
    if (f === op.endFrame) {
      const end = op.pathPoints[op.pathPoints.length - 1];
      await sendMouse(cdp, 'mouseReleased', end[0], end[1], { button: 'left', buttons: 0, clickCount: 1 });
      ctx.ptr.x = end[0]; ctx.ptr.y = end[1]; ctx.ptr.down = false;
      op.log.release_frame = f;
    }
  } else if (t === 'wait') {
    // 只用于记时间线
  } else if (t === 'eval') {
    if (f !== op.startFrame) return;
    let v;
    try { v = await cdp.ev(op.expr); }
    catch (err) { throw new Error(`setup[${op.index}]（eval）出错：${err.message}`); }
    try { op.log.result = v === undefined ? null : JSON.parse(JSON.stringify(v)); } catch (_) { op.log.result = String(v); }
    if (typeof op.log.result === 'string') op.log.result = publicText(op.log.result);
    if (typeof op.log.result === 'string' && op.log.result.length > 300) op.log.result = op.log.result.slice(0, 300) + '…';
  } else if (t === 'waitFor') {
    if (f !== op.startFrame) return;
    const cond = `(() => {
      let ok = true;
      ${op.selector ? `const vis = !!__vt.find(${JSON.stringify(op.selector)}, ${JSON.stringify(op.text)}, ${Number(op.selectorIndex) || 0}, true);
      ${ctx.mode === 'setup' || op.text !== null || op.gone ? '' : `// 录制里：一进 DOM 就算出现（入场动画留给后面的帧去演，不在等的时候演掉）
      const there = !!document.querySelectorAll(${JSON.stringify(op.selector)})[${Number(op.selectorIndex) || 0}];`}
      ok = ok && ${op.gone ? '!vis' : (ctx.mode === 'setup' || op.text !== null ? 'vis' : 'there')};` : ''}
      ${op.expr ? `ok = ok && !!(${op.expr});` : ''}
      return ok;
    })()`;
    const t0 = Date.now();
    let polls = 0, ok = false;
    for (;;) {
      try { ok = await cdp.ev(cond); }
      catch (err) { throw new Error(`${ctx.mode === 'setup' ? 'setup' : 'actions'}[${op.index}]（waitFor）出错：${err.message}`); }
      if (ok) break;
      if (Date.now() - t0 > op.timeout * 1000) break;
      polls++;
      // 边等边走虚拟时钟（页面用 setTimeout 轮询后台、过渡照常往前）；录制里这段不截帧，等来的结果在下一帧直接出现
      await advanceClock(cdp, ctx, ctx.dt);
      await sleep(25);
    }
    op.log.waited_ms = Date.now() - t0;
    op.log.polls = polls;
    if (!ok && op.optional) op.log.timed_out = true;
    else if (!ok) {
      const what = [op.selector && `${op.selector}${op.text !== null ? `「${op.text}」` : ''}${op.gone ? ' 消失' : ' 出现'}`, op.expr && `expr ${op.expr}`].filter(Boolean).join(' + ');
      throw new Error(`${ctx.mode === 'setup' ? 'setup' : 'actions'}[${op.index}]（waitFor）${op.timeout}s 内没等到：${what}`);
    }
  }
}

async function readPageValue(cdp, item) {
  if (typeof item.expr === 'string') {
    const v = await cdp.ev(item.expr);
    return v === undefined ? null : v;
  }
  const sel = JSON.stringify(item.selector);
  const idx = Number(item.index) || 0;
  const prop = item.prop || 'auto';
  const attr = JSON.stringify(item.attr || '');
  const expr = `(() => {
    let list;
    try { list = document.querySelectorAll(${sel}); } catch (e) { throw new Error('reads.selector 无效：' + e.message); }
    const el = list[${idx}];
    if (!el) return null;
    const prop = ${JSON.stringify(prop)};
    if (prop === 'auto') return ('value' in el) ? el.value : (el.textContent || '').trim();
    if (prop === 'value') return ('value' in el) ? el.value : null;
    if (prop === 'text' || prop === 'textContent') return (el.textContent || '').trim();
    if (prop === 'html' || prop === 'innerHTML') return el.innerHTML;
    if (prop === 'checked') return !!el.checked;
    if (prop === 'attr') return el.getAttribute(${attr});
    if (prop === 'rect') { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }
    return el[prop] !== undefined ? el[prop] : null;
  })()`;
  const v = await cdp.ev(expr);
  return v === undefined ? null : v;
}

const frameName = f => String(f).padStart(6, '0') + '.png';

// 新目录整套改名。已有目录可能混放别的图，只搬自己的文件，最后放操作表。
function publishRecording(stage, outDir, frames) {
  const fresh = path.join(stage, 'new');
  const old = path.join(stage, 'old');
  const names = Array.from({ length: frames }, (_, i) => frameName(i));
  names.push('rec.json');
  const files = new Set(fs.readdirSync(fresh));
  if (files.size !== names.length || !names.every(name => files.has(name))) {
    throw new Error('录制结果不完整，未替换旧帧');
  }
  if (!fs.existsSync(outDir)) return fs.renameSync(fresh, outDir);

  fs.mkdirSync(old);
  const moves = [];
  function move(from, to, name) {
    const src = path.join(from, name), dst = path.join(to, name);
    if (fs.lstatSync(dst, { throwIfNoEntry: false })) throw new Error(`不覆盖已有文件：${dst}`);
    fs.renameSync(src, dst);
    moves.push([src, dst]);
  }
  try {
    for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
      if (entry.isFile() && /^(?:rec\.json|(?:\d{6}|[1-9]\d{6,})\.png)$/.test(entry.name)) {
        move(outDir, old, entry.name);
      }
    }
    for (const name of names) move(fresh, outDir, name);
  } catch (err) {
    for (const [src, dst] of moves.reverse()) {
      try { fs.renameSync(dst, src); }
      catch (rollback) {
        err.keepStage = true;
        err.message += `；回滚失败：${rollback.message}，请从 ${stage} 恢复`;
      }
    }
    throw err;
  }
}

async function recordAll(scriptArg, script, sha256, outArg, chromePath) {
  const outDir = path.resolve(outArg);
  const parent = path.dirname(outDir);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.uirec-'));
  let keepStage = false;
  const started = Date.now();
  try {
    const fresh = path.join(stage, 'new');
    fs.mkdirSync(fresh);
    await capture(scriptArg, script, sha256, fresh, chromePath);
    publishRecording(stage, outDir, script.frames);
  } catch (err) {
    keepStage = err.keepStage;
    throw err;
  } finally {
    if (!keepStage) {
      try { fs.rmSync(stage, { recursive: true, force: true }); }
      catch (err) { console.error(publicText(`uirec: 暂存目录未清理 ${stage}：${err.message}`)); }
    }
  }
  const elapsed = (Date.now() - started) / 1000;
  console.log(publicText(`uirec: ${script.frames} 帧 ${script.width}×${script.height}@${script.fps}fps → ${path.join(outDir, 'rec.json')}（${elapsed.toFixed(2)}s）`));
}

async function capture(scriptArg, script, sha256, outDir, chromePath) {
  const frames = script.frames;
  const dt = 1000 / script.fps;
  const launched = await launchChrome(chromePath, script.width, script.height, script.gl);
  let cdp = null;
  try {
    cdp = new CDP(launched.wsUrl);
    await cdp.connect();
    cdp.step = '初始化 Chrome';
    await cdp.cmd('Page.enable');
    await cdp.cmd('Runtime.enable');
    await cdp.cmd('Network.enable');
    await cdp.cmd('Emulation.setDeviceMetricsOverride', {
      width: script.width,
      height: script.height,
      deviceScaleFactor: script.scale,
      mobile: false
    });
    await cdp.cmd('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__uirecOpts = ${JSON.stringify({ video: script.video })};`
    });
    await cdp.cmd('Page.addScriptToEvaluateOnNewDocument', { source: SHIM });
    cdp.step = '打开页面';
    const nav = await cdp.cmd('Page.navigate', { url: script.url });
    if (nav && nav.errorText) throw new Error(`打不开页面：${nav.errorText} ${publicAddress(script.url)}`);
    await waitForLoad(cdp);
    await waitNetworkIdle(cdp);
    await waitRealAssets(cdp, script.waitFor);
    await waitNetworkIdle(cdp, 80, 800);
    await cdp.ev('__vt.stopWatch(); __vt.sync();');

    const ctx = {
      ptr: { x: script.width / 2, y: script.height / 2, down: false },
      cursor: script.cursor,
      mode: 'setup',
      dt,
      videoPage: script.video === 'page',
      videoWaitMs: 5000,
      videoTimeouts: 0,
      findWaitMs: script.findWait * 1000
    };
    // setup：按同一套时间线执行，但不截图；结束时的页面状态、光标位置就是第 0 帧的起点
    const setupOps = script.setupOps || [];
    const setupStarted = Date.now();
    if (setupOps.length) {
      const setupFrames = Math.max(...setupOps.map(o => o.endFrame)) + 1;
      for (let f = 0; f < setupFrames; f++) {
        for (const op of setupOps) {
          if (f < op.startFrame || f > op.endFrame) continue;
          cdp.step = `setup[${op.index}] ${op.displayType}`;
          if (!op._prepared) await prepareOp(op, ctx, cdp);
          await tickOp(op, f, ctx, cdp);
        }
        cdp.step = `setup 第 ${f} 帧`;
        if (script.cursor) {
          await cdp.ev(`__vt.cursor(${round3(ctx.ptr.x)}, ${round3(ctx.ptr.y)}, true, ${ctx.ptr.down ? 'true' : 'false'})`);
        }
        await advanceClock(cdp, ctx, dt);
      }
    }
    const setupSeconds = (Date.now() - setupStarted) / 1000;
    cdp.step = 'waitFor / preRoll';
    await runWaitFor(cdp, script.waitFor, script.fps, ctx);
    const preRollFrames = Math.max(0, Math.round(script.preRoll * script.fps));
    for (let i = 0; i < preRollFrames; i++) await advanceClock(cdp, ctx, dt);
    ctx.mode = 'record';

    let version;
    cdp.step = '获取 Chrome 版本';
    try {
      const v = await cdp.cmd('Browser.getVersion');
      version = { product: v.product || '', revision: v.revision || '' };
    } catch (err) {
      if (cdp.timeout) throw err;
      try {
        const res = await fetch(`http://127.0.0.1:${launched.port}/json/version`, { signal: AbortSignal.timeout(requestMs) });
        const j = await res.json();
        version = { product: j.Browser || '', revision: '' };
      } catch (err) {
        if (err.name === 'TimeoutError') throw new Error(`获取 Chrome 版本超过真实时间 ${requestMs}ms`);
        version = { product: '', revision: '' };
      }
    }

    const ops = script.ops;
    if (!script.cursor) {
      // 页面里不显示画出来的光标；不创建 overlay
    }
    const changedPixels = [];
    let prevImg = null;

    for (let f = 0; f < frames; f++) {
      for (const op of ops) {
        if (f < op.startFrame || f > op.endFrame) continue;
        cdp.step = `actions[${op.index}] ${op.displayType}`;
        if (!op._prepared) await prepareOp(op, ctx, cdp);
        await tickOp(op, f, ctx, cdp);
      }
      cdp.step = `录制第 ${f} 帧`;
      if (script.cursor) {
        await cdp.ev(`__vt.cursor(${round3(ctx.ptr.x)}, ${round3(ctx.ptr.y)}, true, ${ctx.ptr.down ? 'true' : 'false'})`);
      }
      await advanceClock(cdp, ctx, dt);
      const shotParams = {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false
      };
      // 第一张丢弃：先把主线程/合成器里最新的动画与样式提交上来，第二张才是稳定的一帧。
      // 只截一张时，合成器里的 transform 偶尔会慢半帧（边缘抗锯齿会随运气差一两个色阶）。
      await cdp.cmd('Page.captureScreenshot', shotParams);
      const shot = await cdp.cmd('Page.captureScreenshot', shotParams);
      const buf = Buffer.from(shot.data, 'base64');
      const img = decodePng(buf);
      const expW = Math.round(script.width * script.scale);
      const expH = Math.round(script.height * script.scale);
      if (img.width !== expW || img.height !== expH) {
        throw new Error(`截图尺寸 ${img.width}×${img.height} 与预期 ${expW}×${expH} 不符（window ${script.width}×${script.height} scale ${script.scale}）`);
      }
      fs.writeFileSync(path.join(outDir, frameName(f)), buf);
      changedPixels.push(prevImg ? diffPixels(prevImg, img, script.motion.pixelDelta) : 0);
      prevImg = img;
    }

    const reads = {};
    for (const [i, r] of script.reads.entries()) {
      cdp.step = `reads[${i}] ${r.name}`;
      reads[r.name] = await readPageValue(cdp, r);
    }

    const movingFrames = [];
    for (let i = 1; i < changedPixels.length; i++) {
      if (changedPixels[i] >= script.motion.minPixels) movingFrames.push(i);
    }
    const ranges = [];
    for (const f of movingFrames) {
      const last = ranges[ranges.length - 1];
      if (last && f === last.end + 1) last.end = f;
      else ranges.push({ start: f, end: f });
    }
    for (const r of ranges) {
      r.start_s = round3(r.start / script.fps);
      r.end_s = round3(r.end / script.fps);
    }

    const rec = {
      format: 'uirec/1',
      url: publicAddress(script.url),
      script: { path: scriptArg, sha256 },
      chrome: version,
      window: {
        width: script.width,
        height: script.height,
        scale: script.scale,
        output_width: Math.round(script.width * script.scale),
        output_height: Math.round(script.height * script.scale)
      },
      fps: script.fps,
      duration: script.duration,
      frames,
      frame_pattern: '%06d.png',
      cursor: script.cursor,
      video: script.video,
      gl: script.gl,
      setup: setupOps.map(o => o.log),
      setup_seconds: round3(setupSeconds),
      video_wait_timeouts: ctx.videoTimeouts,
      operations: ops.map(o => o.log),
      reads,
      motion: {
        pixel_delta: script.motion.pixelDelta,
        min_changed_pixels: script.motion.minPixels,
        changed_pixels: changedPixels,
        moving_frames: movingFrames,
        ranges
      }
    };
    fs.writeFileSync(path.join(outDir, 'rec.json'), JSON.stringify(publicRecord(rec), null, 2) + '\n');
  } finally {
    await cleanupChrome(launched, cdp);
  }
  if (cdp.timeout) throw cdp.timeout; // Browser.close 自身也可能超时
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isInteger(requestMs) || requestMs < 1 || requestMs > 2147483647) {
    throw new Error('UIREC_TIMEOUT_MS 要填 1 到 2147483647 之间的整数毫秒');
  }
  const scriptAbs = path.resolve(args.script);
  if (!fs.existsSync(scriptAbs)) throw new Error(`镜头脚本不在：${args.script}`);
  const chromePath = findChrome(args.chrome);
  const { data, sha256 } = await loadScript(scriptAbs);
  if (typeof data?.url === 'string' && data.url) {
    pageAddresses.set(data.url, publicAddress(data.url));
    const normalized = URL.parse(data.url)?.href;
    if (normalized) pageAddresses.set(normalized, publicAddress(normalized));
  }
  const script = validateScript(data, args.script);
  await recordAll(args.script, { ...script, sha256 }, sha256, args.out, chromePath);
}

main().catch(err => {
  console.error('uirec: ' + publicText(String(err?.message || err)));
  process.exit(1);
});
