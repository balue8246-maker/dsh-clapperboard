#!/usr/bin/env node
/**
 * dev/pack.mjs — 打 Clapperboard 安装包，并核对包里的实际内容。
 *
 *   node dev/pack.mjs [--out <目录>]
 *
 * 1. 跑 `node dev/build-client.mjs --check`（client.js 必须和 client/src 对得上）。
 * 2. `npm pack` 到 dist/（dist/ 不进 git；--out 可以换成临时目录）。
 * 3. 把 tgz 解到临时目录，按「包里的实际文件」逐条检查：
 *    - 文件清单符合允许名单（该有的在，不该有的不在）；
 *    - 所有文本文件和文件名里没有本机的路径、内网地址、令牌、sk- 密钥；
 *    - 也没有名单里的机器名和用户名。名单不进仓库（写进来就等于公开了）：默认读
 *      ~/.config/clapperboard/private-names.txt，也可用环境变量 CLAPPERBOARD_PRIVATE_NAMES 指到别处；
 *      一行一个名字，# 开头是注释。没有名单照样打包，但会说清这一项没查；
 *    - 没有 rec.json / .env / __pycache__ / .DS_Store；
 *    - 三条样片和入库的一致；
 *    - 安装说明里写的包名和版本号就是这一版；
 *    - exports、dsh.bundle.patch（cordis.patch.yml）、locale 的 meta.detail 指到的文件都在包里，
 *      详情文档是「一张图 + 一句 alt」，图也在包里。
 * 4. 全部通过才打印包路径、大小、文件数、sha256；任何一条不过就退出非零并说明哪条、哪个文件。
 *
 * 检查函数单独导出，test/pack.test.js 用临时假包逐条验证它们会红。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 包里只许有的文件（精确路径）。package.json 是 npm 总会带的。 */
export const ALLOWED_EXACT = Object.freeze([
  'package.json',
  'README.md',
  'LICENSE',
  'NOTICE',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'docs/DETAIL.md',
  'docs/DETAIL.zh.md',
  'docs/INSTALL.md',
  'docs/preview.svg',
  'skill/SKILL.md',
  'skill/taste/README.md',
  'skill/taste/looks.json',
  'samples/try/a.mp4',
  'samples/try/b.mp4',
  'samples/try/c.mp4',
])

/** 《纸飞机》三条样片，打包时核对和入库的那份一致。换样片要一起改这里和 NOTICE。 */
export const SAMPLES = Object.freeze({
  'samples/try/a.mp4': 'a6e3c4c19fc5d431a27541acdb5ce51f9d38f33b8ba3e5eaaaa31d47698d21a9',
  'samples/try/b.mp4': '03d4bc24e2e83201ae6fa14c3189cdeb0cbfef7b3061816db0ca136bb71e6bf5',
  'samples/try/c.mp4': 'a089bab7e4f79d15ebab9aba8d459c3021ffeedf622a9f6eef00073d36d7c8a4',
})

/** 包里只许有的目录（整棵子树都算允许）。 */
export const ALLOWED_TREES = Object.freeze([
  'host/',
  'locale/',
  'skill/references/',
  'skill/scripts/',
  'skill/templates/',
])

/** 必须在包里的文件。 */
export const REQUIRED_EXACT = Object.freeze([
  ...ALLOWED_EXACT,
  ...runtimeFiles(REPO),
])

function runtimeFiles(repo) {
  const tracked = spawnSync('git', ['ls-files', '-z', '--', ...ALLOWED_TREES], { cwd:repo, encoding:'utf8' })
  if (tracked.status !== 0 || !tracked.stdout) throw new Error('无法读取运行文件清单，请在 Git 检出中打包。')
  return tracked.stdout.split('\0').filter(Boolean)
}

/** 必须非空的目录。 */
export const REQUIRED_TREES = Object.freeze([
  'host/',
  'locale/',
  'skill/references/',
  'skill/scripts/',
  'skill/templates/',
])

/** 本机 / 内网 / 凭据的痕迹，谁的机器都一样的那几类。内网地址只认 100.x.x.x 的 IPv4。机器名和用户名在仓库外的名单里。 */
export const LEAK_PATTERNS = Object.freeze([
  { id: 'skill-path', label: '外部技能路径', re: /\.(?:agents|dsh|codex)[/\\]skills\b/i },
  { id: 'home-path', label: '/Users/ 本机路径', re: /\/Users\// },
  { id: 'tailnet-100', label: '100.x 开头内网地址', re: /\b100(?:\.\d{1,3}){3}\b/ },
  { id: 'token', label: 'token= 后跟长串', re: /token=[A-Za-z0-9_.-]{12,}/i },
  { id: 'sk-key', label: 'sk- 开头的长串', re: /\bsk-[A-Za-z0-9_-]{16,}/ },
])

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 仓库外的名单：{ path, names }。默认位置没有文件 → names 是空的，照样能打包。
 * 指定了位置却读不到就抛错：那是写错了路径，不能当成没有名单放过去。
 */
export function readPrivateNames(env = process.env, home = homedir()) {
  const path = env.CLAPPERBOARD_PRIVATE_NAMES || join(home, '.config/clapperboard/private-names.txt')
  try {
    const names = readFileSync(path, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    return { path, names }
  } catch (error) {
    if (error.code === 'ENOENT' && !env.CLAPPERBOARD_PRIVATE_NAMES) return { path, names: [] }
    throw new Error(`机器名和用户名的名单读不到：${path}（${error.code || error.message}）`)
  }
}

/** package.json 里写的公开仓库地址（仓库和它的网页）本来就公开：只把这个地址里的账号名遮住，别处再出现照样报。 */
const OWN = /github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).repository?.url || '')
const OWN_URL = OWN && new RegExp(`(?:^|[\\s"'\`(<])(?:git\\+)?https:\\/\\/(?:github\\.com\\/${escapeRe(OWN[1])}|${escapeRe(OWN[1])}\\.github\\.io)\\/${escapeRe(OWN[2])}(?:\\.git)?(?=$|[\\s"'\`)>/#?])`, 'g')
const hideOwnAddress = (text) => OWN_URL ? text.replace(OWN_URL, (url) => url.replace(OWN[1], '_'.repeat(OWN[1].length))) : text

export const FORBIDDEN_NAMES = Object.freeze(['rec.json', '.env', '.DS_Store', '__pycache__'])
const FORBIDDEN_EXTENSIONS = Object.freeze(['.pyc', '.pyo'])

const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

/** 列出目录下所有文件的相对路径（用 `/`，排好序）。符号链接按文件算。 */
export function listFiles(root) {
  const out = []
  const walk = (dir, prefix) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
      else out.push(rel)
    }
  }
  walk(root, '')
  return out.sort()
}

function cleanRel(value) {
  return String(value).replace(/^\.\//, '').replace(/\\/g, '/')
}

function looksBinary(buffer) {
  return buffer.includes(0)
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}

/**
 * 检查文件清单：每个文件都要在允许名单里；requred 的文件和目录都要在。
 * 返回 [{check:'allowlist', message}]。
 */
export function checkFileList(files, options = {}) {
  const allowedExact = new Set(options.allowedExact ?? ALLOWED_EXACT)
  const allowedTrees = options.allowedTrees ?? ALLOWED_TREES
  const required = options.required ?? REQUIRED_EXACT
  const requiredTrees = options.requiredTrees ?? REQUIRED_TREES
  const errors = []
  const fileSet = new Set(files)
  for (const file of files) {
    const allowed = !file.split('/').some(part => ['node_modules', '.git', '..'].includes(part)) &&
      (allowedExact.has(file) || allowedTrees.some((tree) => file.startsWith(tree) && file.length > tree.length))
    if (!allowed) errors.push({ check: 'allowlist', message: `不在允许名单内：${file}` })
  }
  for (const file of required) {
    if (!fileSet.has(file)) errors.push({ check: 'allowlist', message: `允许名单要求的文件不在包里：${file}` })
  }
  for (const tree of requiredTrees) {
    if (!files.some((file) => file.startsWith(tree) && file.length > tree.length)) {
      errors.push({ check: 'allowlist', message: `允许名单要求的目录是空的或不在包里：${tree}` })
    }
  }
  return errors
}

/** 包里不许有的文件和目录：rec.json、.env、__pycache__、.DS_Store（以及 .pyc）。 */
export function checkForbiddenFiles(files) {
  const errors = []
  for (const file of files) {
    const parts = file.split('/')
    const base = parts[parts.length - 1]
    if (base === 'rec.json') {
      errors.push({ check: 'forbidden-files', message: `包里不许有录屏记录 rec.json：${file}` })
    } else if (base === '.env' || base.startsWith('.env.')) {
      errors.push({ check: 'forbidden-files', message: `包里不许有 .env 文件：${file}` })
    } else if (parts.includes('__pycache__') || FORBIDDEN_EXTENSIONS.includes(base.slice(base.lastIndexOf('.')))) {
      errors.push({ check: 'forbidden-files', message: `包里不许有 __pycache__ / .pyc：${file}` })
    } else if (base === '.DS_Store') {
      errors.push({ check: 'forbidden-files', message: `包里不许有 .DS_Store：${file}` })
    }
  }
  return errors
}

/** 扫所有文本文件和文件名：本机路径、内网地址、令牌、sk- 密钥，加上 options.names 里的机器名和用户名（不分大小写）。 */
export function scanLeaks(root, files, options = {}) {
  const names = (options.names ?? []).map((name) => ({ id: 'name', label: '名单里的名字', re: new RegExp(escapeRe(name), 'i') }))
  const patterns = [...LEAK_PATTERNS, ...names]
  const errors = []
  for (const file of files) {
    for (const pattern of patterns) {
      const hit = new RegExp(pattern.re.source, pattern.re.flags.replace('g', '')).exec(file)
      if (hit) {
        errors.push({ check: 'leaks', message: `${file}: 文件名含禁用内容「${pattern.label}」：${JSON.stringify(hit[0])}` })
      }
    }
    if (looksBinary(readFileSync(join(root, file)))) continue
    const text = readFileSync(join(root, file), 'utf8')
    for (const pattern of patterns) {
      const input = pattern.id === 'name' ? hideOwnAddress(text) : text
      const re = new RegExp(pattern.re.source, pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`)
      let match
      let reported = 0
      while ((match = re.exec(input)) !== null && reported < 5) {
        const line = lineOf(text, match.index)
        const row = text.split('\n')[line - 1] || ''
        errors.push({
          check: 'leaks',
          message: `${file}:${line}: 含禁用内容「${pattern.label}」：${JSON.stringify(match[0])}（${row.trim().slice(0, 100)}）`,
        })
        reported++
        if (match[0].length === 0) re.lastIndex++
      }
    }
  }
  return errors
}

function flattenExportTargets(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) flattenExportTargets(item, out)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) flattenExportTargets(item, out)
  return out
}

/** 样片少一条或换了内容，装好后「用三版样片」就打不开或对不上。 */
export function checkSamples(root, files, samples = SAMPLES) {
  return Object.entries(samples).filter(([file]) => files.includes(file)).flatMap(([file, sha]) =>
    sha256File(join(root, file)) === sha ? [] : [{ check: 'samples', message: `${file} 和入库的样片不一样` }])
}

/** 安装说明里的包名、下载地址和标题写的都要是这一版，照着做才不会装回旧版。 */
export function checkDocVersions(pkg, files, readFile) {
  const errors = []
  for (const file of ['README.md', 'docs/INSTALL.md'].filter((name) => files.includes(name))) {
    const text = readFile(file)
    const named = /Clapperboard-(\d[\w.-]*?)-DSH\.zip|dsh-clapperboard-(\d[\w.-]*?)\.tgz|releases\/download\/v(\d[^/\s)]*)|^# Clapperboard (\d[\w.-]*)/gm
    for (const match of text.matchAll(named)) {
      const version = match.slice(1).find(Boolean)
      if (version !== pkg.version) {
        errors.push({ check: 'doc-version', message: `${file}:${lineOf(text, match.index)}: 写的是 ${version}，这一版是 ${pkg.version}` })
      }
    }
  }
  return errors
}

/** package.json 的 exports 指到的文件（含 locale/*.json 通配）都要在包里。 */
export function checkExports(pkg, files) {
  const errors = []
  const exportsField = pkg && pkg.exports
  if (!exportsField || typeof exportsField !== 'object') {
    return [{ check: 'exports', message: 'package.json 没有 exports，页面/入口的导出没得核' }]
  }
  const fileSet = new Set(files)
  for (const [key, value] of Object.entries(exportsField)) {
    for (const raw of flattenExportTargets(value)) {
      const target = cleanRel(raw)
      if (!raw.startsWith('./') || target.startsWith('/') || target.split('/').includes('..')) {
        errors.push({ check: 'exports', message: `exports["${key}"] 指向包外或不是相对路径：${raw}` })
        continue
      }
      if (target.includes('*') || target.includes('?')) {
        const re = globToRegExp(target)
        if (!files.some((file) => re.test(file))) {
          errors.push({ check: 'exports', message: `exports["${key}"] 的 ${raw} 在包里匹配不到任何文件` })
        }
      } else if (!fileSet.has(target)) {
        errors.push({ check: 'exports', message: `exports["${key}"] 指的 ${raw} 不在包里` })
      }
    }
  }
  return errors
}

function fieldValue(block, key) {
  const match = new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, 'm').exec(block)
  if (!match) return ''
  return match[1].replace(/^['"]|['"]$/g, '').trim()
}

/**
 * cordis.patch.yml 得在包里；package.json 的 dsh.bundle.patch 指到的文件也要在；
 * patch 里 insert 的 name 要指向本包（否则装上了也不会被 DSH 加载）。
 */
export function checkBundlePatch(pkg, files, readFile) {
  const errors = []
  const fileSet = new Set(files)
  if (!fileSet.has('cordis.patch.yml')) {
    errors.push({ check: 'patch', message: 'cordis.patch.yml 不在包里' })
  }
  const declared = pkg?.dsh?.bundle?.patch
  if (typeof declared !== 'string' || !declared) {
    errors.push({ check: 'patch', message: 'package.json 没有声明 dsh.bundle.patch' })
    return errors
  }
  const rel = cleanRel(declared)
  if (!fileSet.has(rel)) {
    errors.push({ check: 'patch', message: `dsh.bundle.patch 指的 ${declared} 不在包里` })
    return errors
  }
  let text
  try {
    text = readFile(rel)
  } catch (error) {
    errors.push({ check: 'patch', message: `读不了 ${rel}：${error.message}` })
    return errors
  }
  const names = [...text.matchAll(/^\s*name:\s*(.+?)\s*$/gm)].map((m) => m[1].replace(/^['"]|['"]$/g, '').trim())
  if (!names.length) {
    errors.push({ check: 'patch', message: `${rel} 里没有 name: 行，DSH 不知道要加载哪个包` })
  } else if (pkg.name && !names.includes(pkg.name)) {
    errors.push({ check: 'patch', message: `${rel} 里的 name（${names.join('、')}）和包名 ${pkg.name} 对不上` })
  }
  return errors
}

/**
 * locale/*.json 的 meta：要有 title、description；meta.detail 指的文件得在包里，
 * 详情文档按 plugin-details.md 的规矩是「恰好一行图片，alt 有意义」，图也要在包里。
 */
export function checkMetaDetail(files, readFile) {
  const errors = []
  const fileSet = new Set(files)
  const locales = files.filter((file) => /^locale\/[^/]+\.json$/.test(file))
  if (!locales.length) {
    errors.push({ check: 'meta', message: '包里没有 locale/*.json' })
    return errors
  }
  for (const file of locales) {
    let data
    try {
      data = JSON.parse(readFile(file))
    } catch (error) {
      errors.push({ check: 'meta', message: `${file} 不是合法 JSON：${error.message}` })
      continue
    }
    const meta = data && data.meta
    if (!meta || typeof meta !== 'object') {
      errors.push({ check: 'meta', message: `${file} 没有 meta` })
      continue
    }
    if (typeof meta.title !== 'string' || !meta.title.trim()) {
      errors.push({ check: 'meta', message: `${file} 的 meta.title 是空的` })
    }
    if (typeof meta.description !== 'string' || !meta.description.trim()) {
      errors.push({ check: 'meta', message: `${file} 的 meta.description 是空的` })
    }
    if (meta.detail === undefined) continue
    if (typeof meta.detail !== 'string' || !meta.detail.trim()) {
      errors.push({ check: 'meta-detail', message: `${file} 的 meta.detail 不是非空字符串` })
      continue
    }
    const rel = cleanRel(meta.detail)
    if (meta.detail.startsWith('/') || rel.split('/').includes('..') || !/\.(md|markdown)$/i.test(rel)) {
      errors.push({ check: 'meta-detail', message: `${file} 的 meta.detail 要是包内相对路径且以 .md 结尾：${meta.detail}` })
      continue
    }
    if (!fileSet.has(rel)) {
      errors.push({ check: 'meta-detail', message: `${file} 的 meta.detail 指的文件不在包里：${meta.detail}` })
      continue
    }
    let doc
    try {
      doc = readFile(rel)
    } catch (error) {
      errors.push({ check: 'meta-detail', message: `读不了详情文档 ${rel}：${error.message}` })
      continue
    }
    const lines = doc.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (lines.length !== 1) {
      errors.push({ check: 'meta-detail', message: `${rel} 要恰好一行（plugin-details.md：详情文档只放一张图，说明写在 meta.description）：现在有 ${lines.length} 行非空内容` })
      continue
    }
    const images = [...lines[0].matchAll(IMAGE_RE)]
    const whole = new RegExp(`^${IMAGE_RE.source}$`).exec(lines[0])
    if (!whole || images.length !== 1) {
      errors.push({ check: 'meta-detail', message: `${rel} 的唯一一行要是图片 ![说明](图.svg)：${lines[0].slice(0, 80)}` })
      continue
    }
    const alt = whole[1].trim()
    const src = whole[2].trim()
    if (!alt) errors.push({ check: 'meta-detail', message: `${rel} 的图片没有 alt 文字` })
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || src.startsWith('/')) {
      errors.push({ check: 'meta-detail', message: `${rel} 的图片要放在详情文档旁边、用相对路径：${src}` })
      continue
    }
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    const imageRel = join(dir, src).replace(/\\/g, '/')
    if (!fileSet.has(imageRel)) {
      errors.push({ check: 'meta-detail', message: `${rel} 引用的图片不在包里：${imageRel}` })
    }
  }
  return errors
}

/**
 * 审一个解开的包目录。options.names 是要查的机器名和用户名；其余只给测试替换允许名单 / 必需清单用。
 * 返回 { ok, files, errors: [{check, message}] }。
 */
export function auditPackage(root, options = {}) {
  const files = options.files ?? listFiles(root)
  const readFile = (rel) => readFileSync(join(root, rel), 'utf8')
  const errors = []
  if (!files.includes('package.json')) {
    errors.push({ check: 'manifest', message: '包里没有 package.json' })
    return { ok: false, files, errors }
  }
  let pkg
  try {
    pkg = JSON.parse(readFile('package.json'))
  } catch (error) {
    errors.push({ check: 'manifest', message: `package.json 不是合法 JSON：${error.message}` })
    return { ok: false, files, errors }
  }
  errors.push(...checkFileList(files, options))
  errors.push(...checkForbiddenFiles(files))
  errors.push(...scanLeaks(root, files, options))
  errors.push(...checkExports(pkg, files))
  errors.push(...checkBundlePatch(pkg, files, readFile))
  errors.push(...checkMetaDetail(files, readFile))
  errors.push(...checkSamples(root, files, options.samples))
  errors.push(...checkDocVersions(pkg, files, readFile))
  return { ok: errors.length === 0, files, errors }
}

/** 名字这一项查没查，打包最后一行说清楚。 */
export function namesLine({ path, names }) {
  return names.length
    ? `机器名和用户名：查了名单里的 ${names.length} 个，包里都没有`
    : `注意：机器名和用户名没查，${path} 没有这个文件，或里面没有名字。要查就在那里一行写一个，再打一次包。本机路径、内网地址、令牌和密钥照常查过`
}

function humanBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options })
}

/**
 * 一条命令出包：build-client --check → npm pack 到 dist/ → 解开审实际内容 → 打印摘要。
 * 返回退出码（0 全过，1 有没过的检查）。测试导入本文件时不会执行它。
 */
export function main(repo = REPO, io = { log: console.log, error: console.error }, out = join(repo, 'dist')) {
  const { log, error } = io
  let list
  try { list = readPrivateNames() } catch (err) {
    error(`打包中止：${err.message}。改对 CLAPPERBOARD_PRIVATE_NAMES，或去掉它再打包。`)
    return 1
  }
  log('== 1/4 检查网页产物（node dev/build-client.mjs --check）')
  const check = run(process.execPath, [join(repo, 'dev', 'build-client.mjs'), '--check'], { cwd: repo, stdio: 'inherit' })
  if (check.status !== 0) {
    error('打包中止：client.js 和 client/src 对不上，先跑 node dev/build-client.mjs 再打包。')
    return 1
  }

  const distDir = resolve(out)
  log(`== 2/4 打 tar 包（npm pack）到 ${distDir}`)
  if (!existsSync(distDir)) {
    // npm pack --pack-destination 不会自己建目录
    spawnSync('mkdir', ['-p', distDir], { encoding: 'utf8' })
  }
  // npm replaces its own name/version target only; keep all other releases.
  const pack = run('npm', ['pack', '--ignore-scripts', '--pack-destination', distDir, '--json'], { cwd: repo, env: process.env })
  if (pack.status !== 0) {
    error(`打包中止：npm pack 失败。\n${pack.stderr || pack.stdout || ''}`)
    return 1
  }
  let packed = []
  try {
    const parsed = JSON.parse(pack.stdout)
    packed = Array.isArray(parsed) ? parsed : Object.values(parsed || {})
  } catch {
    packed = []
  }
  const info = packed.find((item) => item && typeof item.filename === 'string')
  const tgzPath = info ? join(distDir, info.filename) : ''
  if (!tgzPath || !existsSync(tgzPath)) {
    error(`打包中止：npm pack 说成功了，但 ${distDir} 里找不到生成的 tgz。\n${pack.stdout || ''}\n${pack.stderr || ''}`)
    return 1
  }

  log('== 3/4 解开 tar 包，检查实际内容')
  const tmp = mkdtempSync(join(tmpdir(), 'clapperboard-pack-'))
  let report
  try {
    const untar = run('tar', ['-xzf', tgzPath, '-C', tmp])
    if (untar.status !== 0) {
      error(`打包中止：解包失败（tar -xzf）。\n${untar.stderr || ''}`)
      return 1
    }
    const pkgRoot = join(tmp, 'package')
    if (!existsSync(join(pkgRoot, 'package.json'))) {
      error('打包中止：解开 tar 包后没有 package/package.json（npm pack 的输出结构变了？）。')
      return 1
    }
    report = auditPackage(pkgRoot, { required:[...ALLOWED_EXACT, ...runtimeFiles(repo)], names: list.names })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  if (!report.ok) {
    error(`包没通过检查（${report.errors.length} 条）：`)
    for (const item of report.errors) error(`  ✗ [${item.check}] ${item.message}`)
    error('打包失败：上面任何一条不过都不出包，修好再跑 node dev/pack.mjs。')
    return 1
  }

  log('== 4/4 检查通过')
  const bytes = statSync(tgzPath).size
  log(`包：${tgzPath}`)
  log(`大小：${bytes} 字节（${humanBytes(bytes)}）`)
  log(`文件数：${report.files.length}`)
  log(`sha256：${sha256File(tgzPath)}`)
  log(`检查：允许名单（${report.files.length} 个文件）、禁词/密钥、禁用文件、exports、cordis.patch.yml、meta.detail + 详情图、样片、说明里的版本号，全过`)
  log(namesLine(list))
  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const at = process.argv.indexOf('--out')
  if (at > 0 && !process.argv[at + 1]) throw new Error('--out 后面要写目录')
  process.exitCode = main(REPO, undefined, at > 0 ? process.argv[at + 1] : undefined)
}
