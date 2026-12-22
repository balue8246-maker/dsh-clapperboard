import test from 'node:test'
import assert from 'node:assert/strict'
import { HANG, runError, spawnLimited } from '../host/try-run.js'

const run = (script, seconds, bin = '/bin/sh') => new Promise(resolve => {
  const started = Date.now()
  spawnLimited(bin, ['-c', script], seconds, { stdio: 'ignore' })
    .on('close', (code, signal) => resolve({ error: runError(code, signal), took: Date.now() - started }))
})

test('机器忙、轮不到它的时候，等得比限额久也不会被掐断', async () => {
  // Asleep is what a starved tool looks like: time goes by, no work is done.
  const { error, took } = await run('sleep 2.5; exit 0', 1)
  assert.equal(error, null)
  assert.ok(took >= 2400)
})

test('真在空转的工具，用完限额就停', async () => {
  assert.equal((await run('while :; do :; done', 1)).error, 'try_timeout')
})

test('没有这个工具、工具自己认输、被掐断，分得清', async () => {
  assert.equal((await run('', 1, '/nowhere/ffprobe')).error, 'try_unavailable')
  assert.equal((await run('exit 1', 1)).error, 'try_failed')
  assert.equal(runError(255, null), 'try_timeout') // FFmpeg catches the limit's signal and leaves with 255
  assert.equal(runError(null, 'SIGKILL'), 'try_timeout')
  assert.ok(HANG >= 10 * 60_000)
})
