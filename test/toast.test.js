import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The 「没成功」 notice's clock lives in 00-head.js as plain functions (noticeStep/noticeIdle/NOTICE_MS) so it can be
// run here without a DOM. It used to have no clock at all: the pill stayed until × was pressed; a second failure
// changed nothing. The clock now: six seconds, held while the pointer or focus rests on the notice, started over (and
// counted, so the nudge replays) on every fresh failure.
async function toastClock() {
  const text = await readFile(new URL('../client/src/00-head.js', import.meta.url), 'utf8')
  const start = text.indexOf('const NOTICE_MS=6000')
  const end = text.indexOf('\n    function Notice(', start)
  assert.ok(start > 0, 'NOTICE_MS found in 00-head.js')
  assert.ok(end > start, 'noticeStep found before Notice()')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn {NOTICE_MS,noticeIdle,noticeStep,noticeSay}`)()
}

test('toast: a one-shot failure goes by itself after six seconds', async () => {
  const { NOTICE_MS, noticeIdle, noticeStep } = await toastClock()
  assert.equal(NOTICE_MS, 6000)
  let s = noticeStep(noticeIdle(), { type: 'fail' }, 1000)
  assert.equal(s.shown, true)
  assert.equal(s.gen, 1)
  assert.equal(s.deadline, 7000)
  assert.equal(noticeStep(s, { type: 'expire' }, 6999).shown, true)
  s = noticeStep(s, { type: 'expire' }, 7000)
  assert.equal(s.shown, false)
})

test('toast: the pointer resting on it holds the clock; leaving resumes what was left', async () => {
  const { noticeIdle, noticeStep } = await toastClock()
  let s = noticeStep(noticeIdle(), { type: 'fail' }, 0)
  s = noticeStep(s, { type: 'hold', held: true }, 4000)
  assert.equal(s.held, true)
  assert.equal(s.left, 2000)
  // far past the original deadline it is still there, and the timer firing while held is a no-op
  assert.equal(noticeStep(s, { type: 'expire' }, 6000).shown, true)
  assert.equal(noticeStep(s, { type: 'expire' }, 9000).shown, true)
  s = noticeStep(s, { type: 'hold', held: false }, 9000)
  assert.equal(s.held, false)
  assert.equal(s.deadline, 11000)
  assert.equal(noticeStep(s, { type: 'expire' }, 10999).shown, true)
  assert.equal(noticeStep(s, { type: 'expire' }, 11000).shown, false)
})

test('toast: a second failure starts the six seconds over and bumps gen so the nudge replays', async () => {
  const { noticeIdle, noticeStep } = await toastClock()
  let s = noticeStep(noticeIdle(), { type: 'fail' }, 0)
  assert.equal(s.gen, 1)
  s = noticeStep(s, { type: 'fail' }, 5000) // failed again while the first one is still up
  assert.equal(s.shown, true)
  assert.equal(s.gen, 2)
  assert.equal(s.deadline, 11000)
  assert.equal(noticeStep(s, { type: 'expire' }, 6000).shown, true, 'the old deadline would have expired it')
  assert.equal(noticeStep(s, { type: 'expire' }, 11000).shown, false)
  // failed again after it had already gone: it comes back, and it is a new generation again
  s = noticeStep(noticeStep(s, { type: 'expire' }, 11000), { type: 'fail' }, 20000)
  assert.equal(s.shown, true)
  assert.equal(s.gen, 3)
  assert.equal(s.deadline, 26000)
})

test('toast: holds on a hidden notice and holds already in effect change nothing', async () => {
  const { noticeIdle, noticeStep } = await toastClock()
  const idle = noticeIdle()
  assert.equal(noticeStep(idle, { type: 'hold', held: true }, 100), idle)
  assert.equal(noticeStep(idle, { type: 'expire' }, 100), idle)
  let s = noticeStep(idle, { type: 'fail' }, 0)
  s = noticeStep(s, { type: 'hold', held: true }, 1000)
  assert.equal(noticeStep(s, { type: 'hold', held: true }, 2000), s)
})

test('toast: says why when there is no director, and stays short for anything unknown', async () => {
  const { noticeSay } = await toastClock()
  assert.match(noticeSay({ code: 'no_session' }), /还没有导演/)
  assert.match(noticeSay({ code: 'no_session_api' }), /DSH 还没准备好/)
  for (const err of [undefined, null, {}, { code: 'weird_code' }, Error('raw model text')]) assert.equal(noticeSay(err), '没成功')
})
