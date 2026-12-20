// Replay the same local route as the board. No API keys, imported sessions or network reads.
import { strict as assert } from 'node:assert'
import { readFile, mkdir, mkdtemp, copyFile } from 'node:fs/promises'
import { dirname,join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../../host/store.js'
import { importStudy } from '../../host/study.js'
import { makeLocal } from '../../host/series-local.js'
import { cueTiming } from '../../skill/scripts/series/compose.mjs'

const here=dirname(fileURLToPath(import.meta.url)), input=join(here,'out')
const {openings,...copy}=JSON.parse(await readFile(join(here,'copy.json'),'utf8'))
const photo=async i=>'data:image/png;base64,'+await readFile(join(input,`whale-${i}.png`),'base64')
const film='whale', stamp=new Date().toISOString()
await mkdir(join(here,'runs'),{recursive:true})
const run=await mkdtemp(join(here,'runs','local-'))
console.log('Output:',run)
const dir=join(run,film)
await mkdir(dir)
const store=await createStore({root:join(run,'store'),filmsRoot:join(run,'films')})
await store.createFilm({id:film,title:copy.name,state:'active',dir,session:null,created:stamp,updated:stamp})
const ref=await importStudy(store,null,film,'',await readFile(join(input,'reference.mp4')))
assert.ok(ref.study,ref.error)
assert.equal(ref.study.local.beats.length,3,'Expected three beats in the reference; check the rendered input.')
const result=await makeLocal(store,{film,head:null,copy,openings:openings.slice(1),
  reference:{mode:'local',rev:ref.study.rev},image:await photo(1),photos:{b2:await photo(2),b3:await photo(3)}})
assert.equal(result.openingsMade,3,result.stopped||result.error)
let tail
for(const v of await store.readVersions(film)) {
  const doc=JSON.parse(await readFile(join(store.filmDir(film),'series',v.series.key,'series.json'),'utf8'))
  if(tail){assert.deepEqual(doc.beats.slice(1),tail);assert.deepEqual(v.diff,['b1'])}
  tail=doc.beats.slice(1)
  await copyFile(store.mediaPath(film,v.label),join(run,v.label+'.mp4'))
  console.log(v.label,doc.beats[0].heading,'cue frames:',doc.beats.map(b=>cueTiming(b).frame))
}
