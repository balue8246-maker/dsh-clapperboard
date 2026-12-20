import test from 'node:test'
import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { author, board, cueTiming, movie, page, revise, sha, structure } from '../skill/scripts/series/compose.mjs'
import { openSeries, saveProject } from '../skill/scripts/series.mjs'

const bytes=Buffer.from('89504e470d0a1a0a','hex'), photo={file:'assets/product.png',sha256:sha(bytes)}
const grid=structure({source:{fps:24,frames:68},shots:[{start:0,end:60,camera:{kind:'move'}},{start:60,end:68}]})
const copy={name:'茶',language:'zh',lines:[{heading:'等一等',detail:'先闻香，再入口'},{heading:'回味',detail:'甘甜'}]}
const base=author(grid,copy,photo)
const change=(doc,edit)=>revise(doc,[{id:'b1',...edit}])
const track=(doc,id)=>movie(doc).tracks.find(t=>t.id===id)

test('cue: exact, unique, non-overlapping with no partial edits; validate against final copy',()=>{
  for (const cue of [null,42,true,' ','香入','闻香 ',['再']]) {
    assert.throws(()=>change(base,{cue}),/短语/)
    assert.throws(()=>author(grid,{...copy,lines:copy.lines.map(line=>({...line,cue}))},photo),/短语/)
  }
  const doc=change(base,{cue:'入口'})
  assert.throws(()=>change(doc,{detail:'喝一口'}),/短语/)
  assert.throws(()=>change(doc,{detail:'入口，再入口'}),/短语/)
  assert.throws(()=>change(doc,{detail:'哈哈哈',cue:'哈哈'}),/短语/)
  assert.equal(change(doc,{detail:'喝一口',cue:'喝'}).beats[0].cue,'喝')
  assert.equal(change(doc,{detail:'喝一口',cue:''}).beats[0].cue,undefined)
  assert.equal(doc.beats[0].detail,copy.lines[0].detail)
  const locked=change(doc,{locked:true})
  assert.throws(()=>change(locked,{cue:''}),/锁定/)
  assert.throws(()=>change(locked,{locked:false,cue:'闻香'}),/单独解锁/)
  assert.deepEqual(change(locked,{locked:false}),doc)
  assert.deepEqual(change(doc,{cue:''}),base)
  assert.deepEqual(author(locked,copy,photo),base)
  assert.equal(cueTiming(base.beats[0]),null)
})

test('cue: the lead ends and the highlighted line and peak crop land on the same frame',()=>{
  const doc=change(base,{cue:'再入'}), beat=doc.beats[0]
  const {frame,from,to,estimated}=cueTiming(beat)
  assert.equal(estimated,true)
  assert.equal(frame,27) // 60 frames × .84 × (3 + .5) / 6.5
  assert.equal(track(doc,'b1-lead').text,'先闻香，')
  assert.equal(track(doc,'b1-lead').during.to,frame)
  assert.equal(track(doc,'b1-detail').during.from,frame)
  const [accent]=track(doc,'b1-detail').style.spans
  assert.deepEqual([accent.from,accent.to],[from,to])
  assert.equal([...beat.detail].slice(from,to).join(''),beat.cue)
  const moves=track(doc,'b1-product').moves
  assert.equal(moves.find(m=>m.to===frame).box[2],Math.max(...moves.map(m=>m.box[2])))
  assert.deepEqual(board(doc),board(base))
  assert.equal(page(doc,0),page(base,0))
  assert.deepEqual(movie(doc).segments,movie(base).segments)
  assert.deepEqual(track(doc,'b2-product'),track(base,'b2-product'))
  assert.ok(cueTiming(change(doc,{detail:'再入口'}).beats[0]).frame<frame)
  assert.ok(cueTiming({...beat,frames:30}).frame<frame)
  const en=cueTiming({detail:'🍵 So warm',cue:'warm',frames:60})
  assert.deepEqual([en.from,en.to],[5,9])
  assert.throws(()=>cueTiming({detail:'🍵 So warm',cue:'\ud83c',frames:60}),/短语/)
})

test('cue: first, last and whole phrases, 8-frame stills, no zero-length moves',()=>{
  for (const cue of ['甘','甜','甘甜']) {
    const doc=revise(base,[{id:'b2',cue}]), {frame}=cueTiming(doc.beats[1])
    assert.equal(frame===0,cue!=='甜')
    assert.equal(Boolean(track(doc,'b2-lead')),frame>0)
    const {moves}=track(doc,'b2-product')
    assert.ok(moves.length)
    assert.ok(moves.every(m=>0<=m.from && m.from<m.to && m.to<8))
    assert.equal(track(doc,'b2-detail').during.from,frame)
  }
})

test('cue: saved project reopens and recomputes; mismatched tracks still fail closed',t=>{
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'cb-cue-')),owned=lstatSync(dir)
  t.after(()=>{
    const current=lstatSync(dir)
    if (current.dev===owned.dev && current.ino===owned.ino && realpathSync(dir)===dir) rmSync(dir,{recursive:true})
  })
  const doc=author(grid,{...copy,lines:[{...copy.lines[0],cue:'入口'},copy.lines[1]]},photo)
  saveProject(dir,doc,bytes,'test')
  assert.deepEqual(openSeries(dir).doc,doc)
  writeFileSync(join(dir,'video.json'),JSON.stringify(movie(base)))
  assert.throws(()=>openSeries(dir),/外部改过/)
})
