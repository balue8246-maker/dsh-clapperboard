/**
 * One place in Host that starts Python.
 *
 * Every skill script is run through `uv run --with <deps...> python
 * <skillDir>/scripts/<script> <args...>`. Dependencies mirror the inline
 * `# /// script` metadata at the top of each script.
 *
 * - `uv` missing, a non-zero exit, or a timeout all return a plain-language
 *   error code for the page (`uv_missing` / `script_failed` / `script_timeout`)
 *   and log the raw output untouched unless the script is marked sensitive.
 * - Runs are serialized per film: only one Python script per film at a time;
 *   other films may run in parallel. Calls for the same film queue behind it.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const SCRIPT_DEFS = {
  'doctor.py': { deps: [], timeoutMs: 45_000, sensitive: true },
  'depth.py': {
    deps: ['onnxruntime', 'numpy', 'pillow'],
    // onnxruntime ships no build for 3.15 yet; uv fetches an older Python by itself when that is all a Mac has.
    python: '>=3.11,<3.15',
    timeoutMs: 600_000,
  },
  'budget.py': { deps: [], timeoutMs: 30_000 },
  'recam.py': {
    deps: ['numpy', 'opencv-python-headless'],
    timeoutMs: 180_000,
  },
}

export const PYTHON_ERROR_CODES = {
  uv_missing: 'uv_missing',
  script_failed: 'script_failed',
  script_timeout: 'script_timeout',
}

function findUv() {
  const dirs = String(process.env.PATH || '').split(':').filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, 'uv')
    if (existsSync(candidate)) return candidate
  }
  for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
    const candidate = join(dir, 'uv')
    if (existsSync(candidate)) return candidate
  }
  return 'uv'
}

function rawOutput(stdout, stderr, error) {
  const parts = []
  if (stdout) parts.push(String(stdout))
  if (stderr) parts.push(String(stderr))
  if (!parts.length && error && error.message) parts.push(String(error.message))
  return parts.join('\n')
}

const plainFailure = (script, exitCode) => {
  const suffix = exitCode === null || exitCode === undefined ? '' : `（退出码 ${exitCode}）`
  return `跑 ${script} 失败了${suffix}。具体输出已经记在日志里，可以稍后再试。`
}

/** Create the single Python runner. Tests may replace `execFileImpl` or pass a fake runner to routes. */
export function createPythonRunner({
  skillDir,
  uv = findUv(),
  timeoutMs,
  timeouts = {},
  execFileImpl = execFile,
  log = (...args) => console.error(...args),
} = {}) {
  if (!skillDir) throw new Error('createPythonRunner needs skillDir')

  const queues = new Map()

  function enqueue(film, task) {
    const key = String(film || '_')
    const previous = queues.get(key) || Promise.resolve()
    const run = previous.then(task, task)
    const tail = run.then(() => undefined, () => undefined)
    queues.set(key, tail)
    tail.finally(() => {
      if (queues.get(key) === tail) queues.delete(key)
    })
    return run
  }

  function runCommand({ film, script, args, timeout, home, keyVars }) {
    return new Promise((resolve) => {
      const def = SCRIPT_DEFS[script]
      if (!def) {
        const message = `不认识的脚本：${script}。`
        log(`[clapperboard] python runner rejected unknown script ${script} (film=${film || ''})`)
        resolve({ ok: false, error: 'script_failed', message })
        return
      }
      const scriptPath = join(skillDir, 'scripts', script)
      const commandArgs = ['run']
      let env = process.env
      if (script === 'doctor.py') {
        // The gateway origin comes from this process or the board's own record, never a project or uv dotenv file.
        commandArgs.push('--no-env-file', '--no-project')
        const allow = new Set(['HOME','PATH','USER','LOGNAME','SHELL','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE',
          'XDG_CONFIG_HOME','XDG_CACHE_HOME','SSH_AUTH_SOCK','CODEX_HOME','SSL_CERT_FILE','SSL_CERT_DIR',
          'HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','UV_CACHE_DIR','UV_PYTHON','UV_OFFLINE',
          'CODETOVIDEO_ENV_FILE','CTV_ENV_FILE','CTV_CODEX_WAIT','MOPASS_BASE_URL', ...keyVars])
        env = Object.fromEntries(Object.entries(process.env).filter(([k]) => allow.has(k)))
      }
      if (def.python) commandArgs.push('--python', def.python)
      for (const dep of def.deps) commandArgs.push('--with', dep)
      commandArgs.push('python', scriptPath, ...(Array.isArray(args) ? args.map(String) : []))
      const startedAt = Date.now()
      let settled = false
      const finish = (result) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      try {
        execFileImpl(uv, commandArgs, {
          timeout,
          maxBuffer: 16 * 1024 * 1024,
          env: home ? { ...env, HOME: home } : env,
        }, (error, stdout, stderr) => {
          const out = stdout === undefined || stdout === null ? '' : String(stdout)
          const err = stderr === undefined || stderr === null ? '' : String(stderr)
          const durationMs = Date.now() - startedAt
          const raw = def.sensitive ? '' : rawOutput(out, err, error)
          if (error && error.code === 'ENOENT') {
            const message = `这台机器上找不到 uv，跑不了 ${script}（要先用 uv 准备 Python 依赖）。请确认 uv 装好了再试。`
            log(`[clapperboard] python runner uv_missing (film=${film || ''}, script=${script}, uv=${uv}):\n${raw}`)
            finish({ ok: false, error: 'uv_missing', message, output: raw, durationMs })
            return
          }
          if (error && (error.killed || error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT')) {
            const seconds = Math.max(1, Math.round((timeout || def.timeoutMs || 0) / 1000))
            const message = `跑 ${script} 太久了（超过 ${seconds} 秒），已经停掉；可以再试一次。`
            log(`[clapperboard] python runner script_timeout (film=${film || ''}, script=${script}):\n${raw}`)
            finish({ ok: false, error: 'script_timeout', message, output: raw, durationMs })
            return
          }
          if (error) {
            const exitCode = typeof error.code === 'number' ? error.code : null
            const message = plainFailure(script, exitCode)
            log(`[clapperboard] python runner script_failed (film=${film || ''}, script=${script}, exit=${exitCode === null ? '?' : exitCode}):\n${raw}`)
            finish({ ok: false, error: 'script_failed', message, exitCode, output: raw, durationMs })
            return
          }
          finish({ ok: true, stdout: out, stderr: def.sensitive ? '' : err, output: raw, durationMs })
        })
      } catch (error) {
        const raw = def.sensitive ? '' : rawOutput('', '', error)
        log(`[clapperboard] python runner threw (film=${film || ''}, script=${script}):\n${raw}`)
        finish({ ok: false, error: 'script_failed', message: plainFailure(script, null), output: raw, durationMs: Date.now() - startedAt })
      }
    })
  }

  async function run({ film, script, args = [], timeoutMs: callTimeout, home, keyVars = [] } = {}) {
    const def = SCRIPT_DEFS[script] || {}
    const timeout = callTimeout !== undefined
      ? callTimeout
      : (timeoutMs !== undefined ? timeoutMs : (timeouts[script] !== undefined ? timeouts[script] : def.timeoutMs))
    return enqueue(film, () => runCommand({ film, script, args, timeout, home, keyVars }))
  }

  return { run }
}
