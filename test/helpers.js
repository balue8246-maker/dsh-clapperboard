import { mkdtemp, rm } from 'node:fs/promises'
import { mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function tempDir(t, prefix = 'cb-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

export const TINY_JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString('base64')

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((path) => existsSync(path)) || 'ffmpeg'

export function makeVideo(path, { frames = 24, color = 'black', fps = 24 } = {}) {
  mkdirSync(dirname(path), { recursive: true })
  execFileSync(FFMPEG, [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=64x36:r=${fps}`,
    '-frames:v', String(frames), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', path,
  ])
  return path
}

export function minimalShots(overrides = {}) {
  return {
    fps: 24,
    frames: 24,
    size: [64, 36],
    shots: [
      { id: 'a', start: 0, end: 12, kind: 'code', motion: 'info', note: 'shot a' },
      { id: 'b', start: 12, end: 24, kind: 'model', motion: 'model', note: 'shot b' },
    ],
    ...overrides,
  }
}

export function minimalVersion(label, extra = {}) {
  return {
    label,
    at: new Date().toISOString(),
    video: null,
    source: { path: null, size: null, mtime: null, sha256: null },
    fps: 24,
    frames: 24,
    size: [64, 36],
    shotCount: 2,
    say: '',
    changed: [],
    open: [],
    decide: [],
    gates: [],
    ...extra,
  }
}

export function minimalFilm(id, extra = {}) {
  const at = new Date().toISOString()
  return {
    id,
    title: id,
    dir: '',
    session: null,
    state: 'active',
    created: at,
    updated: at,
    ...extra,
  }
}
