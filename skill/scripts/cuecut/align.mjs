import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, readFileSync, statSync } from 'node:fs'
import { lstat, mkdtemp, open, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../asr.py', import.meta.url))
const formats = new Map([['.mp4','mov'], ['.mov','mov'], ['.m4a','mov'], ['.mp3','mp3'], ['.wav','wav']])
const invalid = () => failure('voice_invalid', '请提供本地音视频和有效、顺序正确的词时标。')
const unavailable = () => failure('voice_model', '请检查本机 Whisper 权重、uv 离线依赖和语言设置。')
const silent = () => failure('voice_silent', '没有识别到可靠的人声，请检查录音。')
function failure(code, message) { return Object.assign(new Error(message), { code }) }
function local(path) {
  return typeof path === 'string' && path.length > 0 && !/^(?:\/\/|[a-z][\w+.-]*:)|[\\\0]/i.test(path)
}

// A project may not supply a model/repository. Keep its directory out of saved results.
function weights() {
  const path = process.env.CB_WHISPER_MODEL || join(homedir(), 'models/whisper-large-v3-turbo')
  if (!local(path) || !isAbsolute(path)) throw unavailable()
  return path
}
function modelFiles(path) {
  return ['config.json','weights.safetensors','weights.npz'].map(name => {
    try {
      const s = statSync(join(path, name))
      if (s.isFile() && s.size) return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs]
    } catch { /* not installed */ }
    return null
  })
}
export function asrVersion() {
  const path = weights()
  return createHash('sha256').update(readFileSync(script)).update(readFileSync(new URL(import.meta.url)))
    .update(JSON.stringify([path, modelFiles(path)])).digest('hex')
}

async function temporary(fn) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'cue-audio-'))
  const owner = await lstat(dir)
  try { return await fn(dir) }
  finally {
    const now = await lstat(dir)
    if (owner.dev === now.dev && owner.ino === now.ino && await realpath(dir) === dir) await rm(dir, { recursive: true })
  }
}

function run(dir, bin, args, fd = 'ignore') {
  const home = homedir(), asr = bin === 'uv'
  const env = { HOME: dir, TMPDIR: dir, LANG: 'en_US.UTF-8',
    PATH: [join(home,'.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':') }
  if (asr) Object.assign(env, {
    UV_CACHE_DIR: join(home, '.cache/uv'), UV_PYTHON_INSTALL_DIR: join(home, '.local/share/uv/python'),
    HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1'
  })
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: dir, env, stdio: [fd, 'ignore', 'ignore'],
      timeout: asr ? 180000 : 20000, killSignal: 'SIGKILL' })
    child.on('error', () => reject(asr ? unavailable() : failure('voice_invalid', '需要支持 fd 协议的 ffmpeg。')))
    child.on('close', code => code === 0 ? resolve() : reject(asr ? unavailable() : invalid()))
  })
}

// Supply only a seekable file descriptor. No format probing, playlist demuxers,
// external MOV references or protocol other than fd: are available to the input.
async function decode(file, dir) {
  const format = local(file) && formats.get(extname(file).toLowerCase())
  if (!format) throw invalid()
  const input = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => { throw invalid() })
  const wav = join(dir, 'audio.wav')
  try {
    if (!(await input.stat()).isFile()) throw invalid()
    await run(dir, 'ffmpeg', ['-nostdin', '-v','error', '-xerror', '-max_alloc','67108864', '-max_streams','16',
      '-threads','2', '-protocol_whitelist','fd', '-f',format,
      ...(format === 'mov' ? ['-enable_drefs','0','-use_absolute_path','0'] : []), '-i','fd:',
      '-map','0:a:0', '-map_metadata','-1', '-bitexact', '-t','182', '-ac','1', '-ar','16000',
      '-af','aresample=16000:async=1:first_pts=0', '-c:a','pcm_s16le', '-f','wav', wav], input.fd)
  } finally { await input.close() }
  const size = (await lstat(wav)).size
  if (size <= 44 || size > 44 + 181 * 32000) throw invalid()
  return wav
}
export async function decodeVoice(file) {
  return temporary(async dir => readFile(await decode(file, dir)))
}

const norm = s => typeof s === 'string' ? s.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, '') : ''
function validate({ words, duration } = {}) {
  if (!Array.isArray(words) || !(Number.isFinite(duration) && duration > 0)) throw invalid()
  if (!words.length) throw silent()
  let last = 0
  for (const w of words) {
    if (!w || typeof w.text !== 'string' || !w.text.trim() || !Number.isFinite(w.start) || !Number.isFinite(w.end) ||
        w.start < last || w.end <= w.start || w.end > duration) throw invalid()
    last = w.end
  }
}

function transcript(data) {
  if (data?.speech === false) throw silent()
  if (data?.speech !== true || !Array.isArray(data.words)) throw invalid()
  const words = []
  let prefix = '', boundary
  for (const { w, start, end } of data.words) {
    if (typeof w !== 'string' || !w.trim()) throw invalid()
    // Whisper sometimes emits a zero-width token at the boundary of a word.
    // Keep the group indivisible; never assign the token an invented duration.
    if (start === end) {
      if (words.at(-1)?.end === start) words.at(-1).text += w
      else {
        if (prefix && boundary !== start) throw invalid()
        prefix += w
        boundary = start
      }
    } else {
      if (prefix && boundary !== start) throw invalid()
      words.push({ text: prefix + w, start, end })
      prefix = ''
    }
  }
  if (prefix) throw invalid()
  const result = { engine: 'silero-vad + mlx-whisper', duration: data.duration, words }
  validate(result)
  return result
}

export async function transcribe(file, { language = 'auto', model } = {}) {
  if (typeof language !== 'string' || !/^[a-z]{2,3}$|^auto$/.test(language)) throw invalid()
  const path = weights()
  if (model !== undefined && model !== path) throw unavailable()
  return temporary(async dir => {
    const wav = await decode(file, dir)
    const [config, safe, npz] = modelFiles(path)
    if (!config || !(safe || npz)) throw unavailable()
    const out = join(dir, 'speech.json')
    await run(dir, 'uv', ['run','--offline','--no-python-downloads','--no-project','--no-config','--script',script,
      wav,'--model',path,'--language',language,'-o',out])
    try { return transcript(JSON.parse(await readFile(out, 'utf8'))) }
    catch (e) { if (e.code === 'voice_silent') throw e; throw invalid() }
  })
}

export function resolveCue(transcript, cue) {
  const text = norm(cue)
  if (!text || !/[\p{L}\p{N}]/u.test(text) || !transcript) throw invalid()
  validate(transcript)
  let body = ''
  const starts = new Map(), ends = new Map()
  for (const word of transcript.words) {
    const token = norm(word.text)
    if (!token) continue
    starts.set(body.length, word.start)
    body += token
    ends.set(body.length, word.end)
  }
  const at = body.indexOf(text)
  if (at >= 0 && body.indexOf(text, at + 1) >= 0) throw failure('voice_ambiguous', '这段口播出现多次，请选更长的短语。')
  if (!starts.has(at) || !ends.has(at + text.length)) throw failure('voice_unmatched', '未匹配到完整、带时标的词，请按识别结果选词。')
  return { start: starts.get(at), end: ends.get(at + text.length), text: cue.trim() }
}
