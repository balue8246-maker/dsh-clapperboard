// FFmpeg and ffprobe read files he picked, so each run is bounded. The bound is on work done, in processor seconds, not
// on the clock: on a busy computer a good clip only takes longer, it is never cut off for waiting its turn.
import childProcess from 'node:child_process'

/** The clock is only for a tool that hangs without working at all, so one stuck run cannot hold up every film for good. */
export const HANG = 30 * 60_000

export function spawnLimited(bin, args, seconds, options) {
  return childProcess.spawn('/bin/sh', ['-c', `ulimit -t ${seconds} && exec "$0" "$@"`, bin, ...args], options)
}

/** Why a run ended, or null when it went well. FFmpeg turns the limit's signal into exit code 255; the shell says 127 for no such tool. */
export function runError(code, signal) {
  if (code === 0) return null
  if (signal || code === 255) return 'try_timeout'
  return code === 126 || code === 127 ? 'try_unavailable' : 'try_failed'
}
