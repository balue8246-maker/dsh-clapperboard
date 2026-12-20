// A runnable local project: plan.json + assets/<sha256>.<type>. Never fetch
// providers or run project-defined code. Every export has its own directory.
import { readFile, writeFile, mkdtemp, realpath, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planOf, materialize, privateDir, schema, check, branch } from './plan.mjs'
import { buildCut } from './build.mjs'

export async function execute(root,plan,out,build=buildCut){
  const {shots,music,language}=await materialize(root,planOf(plan))
  const cacheDir=await privateDir(root,'cache')
  const report=await build({shots,music,language,cacheDir,out})
  check(report.fps===24 && report.shots.length===shots.length && report.frames<=24*120)
  let pos=0
  for(const [i,r] of report.shots.entries()){
    check(r.id===shots[i].id && r.start===pos && Number.isInteger(r.end) && r.end>pos &&
      Number.isInteger(r.cueFrame) && r.cueFrame>=0 && r.cueFrame<r.end-r.start &&
      Math.abs(r.window.start*24-r.cueFrame)<=1.001 && r.window.end>r.window.start)
    pos=r.end
  }
  check(report.frames===pos)
  return report
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try {
    check(process.argv.length===3)
    const root=await realpath(resolve(process.argv[2])),input=join(root,'plan.json')
    const info=await lstat(input);check(info.isFile()&&info.size<131072)
    const doc=JSON.parse(await readFile(input,'utf8'));check(doc.schema===schema)
    const first=planOf(doc),variants=doc.variants??[]
    check(Array.isArray(variants)&&variants.length<=5)
    const plans=[first,...variants.map(changes=>branch(first,changes))]
    const run=await mkdtemp(join(root,'take-'))
    console.log(run)
    for(const [i,plan] of plans.entries()){
      const label=String.fromCharCode(65+i)
      const report=await execute(root,plan,join(run,label+'.mp4'))
      await writeFile(join(run,label+'.json'),JSON.stringify({...plan,report},null,2),{flag:'wx',mode:0o600})
      console.log(label,report.shots.map(r=>`${r.id}: ${r.cueFrame}f ${r.renderHit?'reused':'built'}`).join(', '))
    }
  } catch(e){console.error(e.shot??'',String(e.code||'voice_failed'));process.exitCode=1}
}
