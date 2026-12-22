import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// skill/scripts/circle_edit.py on drawn pictures, no model. The cases are in circle_edit_check.py.
test('circle_edit.py changes the ring and leaves the rest alone', { skip: spawnSync('uv', ['--version']).error && 'no uv here' }, () => {
  const run = spawnSync('uv', ['run', '-q', '--script', fileURLToPath(new URL('./circle_edit_check.py', import.meta.url))], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
})
