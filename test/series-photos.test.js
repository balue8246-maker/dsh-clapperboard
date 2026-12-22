import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachPhotos, build, openSeries, saveProject } from '../skill/scripts/series.mjs'
import { album, author, board, movie, page, revise, sha, structure } from '../skill/scripts/series/compose.mjs'
import { snapshotSeries } from '../host/series.js'

const bytes=Buffer.from('89504e470d0a1a0a01','hex')
const photos={b2:Buffer.from('ffd8ff02','hex'),b3:Buffer.from('89504e470d0a1a0a03','hex')}
const copy={name:'针织水果',language:'zh',lines:['橘子','苹果','西瓜'].map(heading=>({heading,detail:'毛线编织'}))}
const grid=structure({source:{fps:24,frames:72},shots:[0,24,48].map(start=>({start,end:start+24}))})
grid.beats[1].layout='image-first'
const single=author(grid,copy,{file:'assets/product.png',sha256:sha(bytes)})
const doc=attachPhotos(single,photos)
const images=doc=>movie(doc).tracks.filter(t=>t.type==='image')

function fixture(t) {
  const root=mkdtempSync(join(realpathSync(tmpdir()),'series-photos-')),owned=lstatSync(root)
  t.after(()=>{
    const now=lstatSync(root)
    if (now.isDirectory() && now.dev===owned.dev && now.ino===owned.ino && realpathSync(root)===root) rmSync(root,{recursive:true})
  })
  return root
}

// Stub only the three engine calls; exercise the real project, receipt, delivery and zip paths.
function run(dir,cmd,action) {
  if (cmd==='render') {
    mkdirSync(join(dir,'exports'))
    const png=Buffer.alloc(24)
    bytes.copy(png);png.writeUInt32BE(1080,16);png.writeUInt32BE(1350,20)
    for (const {id} of doc.beats) writeFileSync(join(dir,'exports',id+'.png'),png)
  } else if (action==='render') writeFileSync(join(dir,'film.mp4'),'film')
  return {ok:true}
}

test('series photos: video and pages share optional overrides, never change a single-image layout',()=>{
  assert.equal(single.photos,undefined)
  assert.deepEqual(attachPhotos(doc,{}),single)
  assert.deepEqual(images(single).map(t=>[t.material,t.mask]),Array(3).fill(['product','ellipse']))
  assert.deepEqual(images(doc).map(t=>[t.material,t.mask]),[['product','ellipse'],['product-b2',undefined],['product-b3','ellipse']])
  const files=['assets/product.png','assets/product-b2.jpg','assets/product-b3.png']
  assert.deepEqual(movie(doc).materials.map(m=>m.file),files)
  assert.deepEqual(album(doc,'id').assets.map(a=>a.path),files)
  files.forEach((file,i)=>assert.ok(page(doc,i).includes(`src="../${file}"`)))
  assert.equal(page(doc,0),page(single,0))
  assert.deepEqual(board(doc),board(single))
})

test('series photos: reject missing, extra, swapped or noncanonical assets',t=>{
  const dir=fixture(t), id=randomUUID()
  for (const bad of [null,[],{b4:bytes},{'../b1':bytes},{b1:'asset.jpg'},{b1:Buffer.from('bad')}])
    assert.throws(()=>attachPhotos(single,bad))
  assert.throws(()=>saveProject(dir,doc,bytes,id))
  assert.throws(()=>saveProject(dir,single,bytes,id,photos))
  assert.throws(()=>saveProject(dir,doc,bytes,id,{...photos,b3:bytes}))
  assert.deepEqual(readdirSync(dir),[])
  saveProject(dir,doc,bytes,id,photos)
  const changed=structuredClone(doc)
  changed.photos.b2.file='assets/../reference.jpg'
  writeFileSync(join(dir,'series.json'),JSON.stringify(changed))
  assert.throws(()=>openSeries(dir),/系列工程/)
  writeFileSync(join(dir,'series.json'),JSON.stringify(doc))
  writeFileSync(join(dir,doc.photos.b3.file),bytes)
  assert.throws(()=>openSeries(dir),/商品原图/)
})

test('series photos: seed → snapshot → whitelisted project zip → text edit keeps each original',async t=>{
  const root=fixture(t), out=join(root,'out'), storage=join(root,'store'), base=join(root,'unzipped')
  const list=saveProject(root,doc,bytes,randomUUID(),photos)
  const receipt=build({base:root,board:{film:'fruit',label:'v01'}},out,run)
  const delivery=JSON.parse(readFileSync(receipt.delivery))
  const {timeline,cut}=board(doc)
  const shots={...timeline,shots:timeline.shots.map((shot,i)=>({...shot,...cut.shots[i],
    texts:cut.shots[i].texts.map(text=>({...text,in:0,out:doc.beats[i].frames}))}))}
  writeFileSync(join(out,'assets/reference.jpg'),photos.b2)
  writeFileSync(join(out,'assets/old-product.png'),bytes)
  const snapshot=()=>snapshotSeries({dir:root},storage,delivery,sha('film'),shots)
  const {key}=await snapshot()
  const zip=join(storage,'series',key,'project.zip')
  assert.deepEqual(execFileSync('/usr/bin/unzip',['-Z1',zip],{encoding:'utf8'}).trim().split('\n').sort(),list.sort())
  execFileSync('/usr/bin/unzip',['-q',zip,'-d',base])
  assert.deepEqual(openSeries(base),{doc,bytes,photos,projectId:receipt.projectId})
  const edits=[{id:'b2',heading:'红苹果'}], next=join(root,'edit')
  build({base,edits},next,run)
  assert.deepEqual(openSeries(next).doc,revise(doc,edits))
  assert.deepEqual(openSeries(next).photos,photos)
  writeFileSync(join(out,doc.photos.b3.file),bytes)
  await assert.rejects(snapshot(),/商品原图/)
})

test('series photos: translation preserves photos, a new product inherits only the grid',t=>{
  const root=fixture(t), en=join(root,'en'), next=join(root,'next'), image=join(root,'new.png')
  saveProject(root,doc,bytes,randomUUID(),photos)
  build({base:root,copy:{...copy,name:'Fruit',language:'en'}},en,run)
  assert.deepEqual(openSeries(en).photos,photos)
  const replacement=Buffer.concat([bytes,bytes])
  writeFileSync(image,replacement)
  build({base:en,image,copy:{...copy,name:'新商品'}},next,run)
  const fresh=openSeries(next)
  assert.deepEqual(fresh.photos,{})
  assert.equal(fresh.doc.photos,undefined)
  assert.deepEqual(fresh.bytes,replacement)
  assert.deepEqual(readdirSync(join(next,'assets')),['product.png'])
  assert.deepEqual(images(fresh.doc),images(single))
  assert.deepEqual(openSeries(root).photos,photos)
})
