// The archive contains no install hooks. DSH owns plugin activation and credentials.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const release = '@VERSION@', expected = '@PACKAGE_HASH@'
const upgradeFrom = new Set(['0.7.0-pre.2', '0.7.0-pre.1', '0.6.0-pre.1', '0.5.0-pre.6', '0.5.0-pre.5', '0.5.0-pre.3', '0.4.3', '0.4.2', '0.4.0-beta.2', '0.4.0-beta.3', '0.4.0-beta.3.1'])
const file = `dsh-clapperboard-${release}.tgz`
const source = join(dirname(fileURLToPath(import.meta.url)), file)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const dirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
const safePath = dirs.join(':')
const baseEnv = {PATH:safePath, HOME:homedir(), LANG:'en_US.UTF-8'}
const refuse = why => {throw new Error(why)}
const need = (test, why) => {if (!test) refuse(why)}
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const find = name => dirs.map(dir=>join(dir,name)).find(existsSync)
const enumTools = ['ffmpeg','node','uv','chrome']
const run = (bin,args,opts={}) => execFileSync(bin,args,{timeout:12000,maxBuffer:1024*1024,env:baseEnv,stdio:[opts.input?'pipe':'ignore','pipe','pipe'],...opts})
const profile = process.env.DSH_PROFILE_DIR, dsh = process.env.DSH_INSTALL_DIR
const plugin = join(profile||'','node_modules','dsh-clapperboard')

function probe() {
  need(process.platform==='darwin','只支持运行在 Mac 上的 DSH')
  need(isAbsolute(profile||'') && isAbsolute(dsh||'') && existsSync(join(profile,'package.json')), '请在目标 DSH 的本地对话中检查')
  const runtime=json(join(dsh,'package.json'))
  need(runtime.name==='@deepseek-ai/dsh' && /^(?:0\.[34]\.\d+|0\.3\.0-rc\.(?:[2-9]|[1-9]\d+)|0\.4\.0-rc\.[1-9]\d*)$/.test(runtime.version),'此版本要求 DSH ^0.3.0-rc.2 或 ^0.4.0-rc.1；不放宽版本限制')
  need(lstatSync(source).isFile() && sha(readFileSync(source))===expected,'安装源不完整，重新取得原包')
  const current=lstatSync(plugin,{throwIfNoEntry:false}) ? json(join(plugin,'package.json')) : null
  need(current===null || (current.name==='dsh-clapperboard' && typeof current.version==='string' && current.version.trim()),'已装插件信息不完整，先检查，不自动覆盖')
  const installed=current?.version ?? null
  const tools={ffmpeg:!!(find('ffmpeg') && find('ffprobe')), node:false, uv:!!find('uv'),
    chrome:existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')}
  const conflicts=[]
  if(find('node')) {
    try { tools.node = Number(/^v(\d+)\./.exec(String(run(find('node'),['--version'])))?.[1])>=22 } catch {}
    if (!tools.node) conflicts.push('node')
  }
  if(!tools.ffmpeg && (find('ffmpeg') || find('ffprobe'))) conflicts.push('ffmpeg')
  return {dsh:runtime.version, target:release, installed:installed||null, tools, conflicts,
    missing:enumTools.filter(t=>!tools[t]),brew:!!find('brew'), npm:'popost@4.6.31',
    action:installed===release?'check-enabled':upgradeFrom.has(installed)?'ask-to-upgrade':installed?'stop-existing':'ask-to-install'}
}

function privateDir() {
  const home=realpathSync(homedir()), dest=join(home,'.clapperboard-packages')
  if(!existsSync(dest))mkdirSync(dest,{mode:0o700})
  const s=lstatSync(dest)
  need(s.isDirectory() && s.uid===process.getuid() && !(s.mode&0o077) && realpathSync(dest)===dest,'安装源保留目录权限不安全')
  return dest
}

function stage() {
  const pkg=readFileSync(source)
  need(sha(pkg)===expected,'安装源已变化')
  const target=join(privateDir(),`${expected.slice(0,16)}-${file}`)
  if(!existsSync(target))writeFileSync(target,pkg,{flag:'wx',mode:0o600})
  need(lstatSync(target).isFile() && sha(readFileSync(target))===expected,'已保留的文件不匹配，未覆盖')
  return {action:'install_bundle',target}
}

function tools(state,names) {
  need(names.length && names.every(n=>enumTools.includes(n)),'只接受逐项授权的工具名')
  const selected=state.missing.filter(n=>names.includes(n))
  if(!selected.length)return state
  need(!selected.some(n=>state.conflicts.includes(n)),'有旧版本或工具不完整，请先确认冲突，不覆盖')
  need(state.brew,'缺 Homebrew，单独征得同意后再准备官方安装包')
  for(const item of selected) {
    try {
      run(find('brew'),item==='chrome'?['install','--cask','google-chrome']:['install',item],{
        cwd:homedir(),env:{...baseEnv,HOMEBREW_NO_AUTO_UPDATE:'1',HOMEBREW_NO_INSTALL_CLEANUP:'1',HOMEBREW_NO_ANALYTICS:'1',HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK:'1'},
        timeout:1200000,stdio:'ignore'})
    } catch {refuse(`${item} 未装好，重新检查缺项、网络和系统权限，不强制重试`)}
  }
  return probe()
}

// Only fetch a package for the user; never run installer, sudo, or a downloaded script.
function brewPackage(state) {
  need(!state.brew && process.arch==='arm64','仅对尚未装 Homebrew 的 Apple Silicon Mac 提供官方 pkg')
  const fetch=(url,extra=[])=>run('/usr/bin/curl',['-q','-fsSL','--proto','=https','--proto-redir','=https','--max-redirs','3',...extra,url],{timeout:300000})
  const meta=JSON.parse(fetch('https://api.github.com/repos/Homebrew/brew/releases/latest'))
  const asset=meta.assets.find(x=>x.name==='Homebrew.pkg')
  need(asset && /^https:\/\/github\.com\/Homebrew\/brew\/releases\/download\/[0-9.]+\/Homebrew\.pkg$/.test(asset.browser_download_url) && /^sha256:[a-f0-9]{64}$/.test(asset.digest) && asset.size<300000000,'找不到可校验的官方安装包')
  const pkg=join(mkdtempSync(join(privateDir(),'brew-')),'Homebrew.pkg')
  fetch(asset.browser_download_url,['--max-filesize','300000000','-o',pkg])
  need('sha256:'+sha(readFileSync(pkg))===asset.digest,'Homebrew 摘要不匹配，不要打开')
  run('/usr/sbin/pkgutil',['--check-signature',pkg])
  run('/usr/sbin/spctl',['--assess','--type','install',pkg],{timeout:60000})
  return {next:'仅交给用户确认系统安装，完成后重新检查',pkg}
}

function verify(state) {
  need(state.installed===release,'未在当前 DSH 配置找到目标版本')
  need(!state.missing.some(x=>x!=='uv'),'试拍还缺 '+state.missing.filter(x=>x!=='uv').join('、'))
  const parent=realpathSync(tmpdir()),work=mkdtempSync(join(parent,'cb-check-')),owner=lstatSync(work)
  try {
    const input=run(find('ffmpeg'),['-v','error','-f','lavfi','-i','color=0x42a298:s=480x480:d=1','-frames:v','1','-c:v','png','-f','image2pipe','pipe:1'])
    const worker=String.raw`
      import {writeFileSync,readFileSync,statSync,mkdirSync} from 'node:fs'
      import {join} from 'node:path'
      import {randomUUID} from 'node:crypto'
      import {execFileSync} from 'node:child_process'
      import {pathToFileURL} from 'node:url'
      const load=file=>import(pathToFileURL(join(process.argv[1],file)).href)
      const {prepareLocal}=await load('host/series-local.js')
      const {saveProject}=await load('skill/scripts/series.mjs')
      const {extractFrames}=await load('host/ref-frames.js')
      const copy={name:'一抹青色',language:'zh',lines:[{heading:'第一张',detail:'本地生成'},{heading:'第二张',detail:'试拍完成'}]}
      const {doc,bytes}=prepareLocal(null,{image:'data:image/png;base64,'+readFileSync(0).toString('base64'),copy})
      mkdirSync('seed');saveProject(join(process.cwd(),'seed'),doc,bytes,randomUUID())
      writeFileSync('plan.json',JSON.stringify({base:join(process.cwd(),'seed'),board:{film:'check',label:'v01'}}))
      execFileSync(process.execPath,[join(process.argv[1],'skill/scripts/series.mjs'),'plan.json','out'],{timeout:360000,stdio:'pipe'})
      const video=readFileSync('out/film.mp4'), extracted=await extractFrames(video)
      if(!extracted.frames?.length || Math.abs(extracted.duration-5)>.12 || !['b1','b2'].every(n=>statSync('out/exports/'+n+'.png').size>1000))throw Error('bad sample')
      console.log(JSON.stringify({seconds:extracted.duration,pages:2,frames:extracted.frames.length,ocr:extracted.ocr}))`
    const result=JSON.parse(run(find('node'),['--input-type=module','-e',worker,realpathSync(plugin)],{input,cwd:work,timeout:480000,env:{...baseEnv,HOME:work}}))
    return {localSample:result,uvPresent:state.tools.uv,activation:'check separately in DSH',online:'not tested'}
  } finally {
    const now=lstatSync(work,{throwIfNoEntry:false})
    if(now?.isDirectory() && now.dev===owner.dev && now.ino===owner.ino && dirname(work)===parent && realpathSync(work)===work)rmSync(work,{recursive:true})
  }
}

function main([command='plan',flag,...names]) {
  if(command==='plan' && !flag)return probe()
  if(command==='stage' && flag==='--approved-upgrade' && !names.length){
    need(probe().action==='ask-to-upgrade',`仅支持从 ${[...upgradeFrom].join('、')} 升级，不覆盖其他版本`)
    return stage()
  }
  need(flag==='--approved' && (command==='tools'||!names.length),'尚未取得此项许可，未执行')
  const state=probe()
  need(!state.installed || state.installed===release,'已有其他版本，不自动覆盖')
  if(command==='tools')return tools(state,names)
  if(command==='brew-package')return brewPackage(state)
  if(command==='verify')return verify(state)
  if(command==='stage' && !state.installed)return stage()
  refuse('无此操作或同版已安装，先查 plan')
}
try { console.log(JSON.stringify(main(process.argv.slice(2)))) }
catch(e) {
  const fail={verify:'未完成试拍：检查插件的 Popost 依赖、Chrome 和 FFmpeg（含 fd:）', 'brew-package':'未取得已验证的系统包，请交给 IT',stage:'无法安全保留安装源'}
  console.error(JSON.stringify({stop:e.message?.length<160 && /[\u4e00-\u9fff]/.test(e.message)?e.message:fail[process.argv[2]]||'本地文件或运行环境检查未通过'})); process.exitCode=1
}
