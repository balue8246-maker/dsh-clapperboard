import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildCut } from '../skill/scripts/cuecut/build.mjs'

function fixture(t) {
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'cb-build-')), owned=lstatSync(dir)
  t.after(()=>{
    const current=lstatSync(dir)
    if (current.dev===owned.dev && current.ino===owned.ino && realpathSync(dir)===dir) rmSync(dir,{recursive:true})
  })
  const file=(name,bytes)=>{const path=join(dir,name);writeFileSync(path,bytes);return path}
  const shots=['first','second'].map((cue,i)=>({id:`b${i+1}`,heading:'Headline',detail:`The ${cue}`,cue,
    voice:file(`${i}.mp4`,`${cue} ${i?1.5:2.01} ${i?0.71:1.1}`),backdrop:file(`${i}.jpg`,`photo ${i}`),
    insert:i?null:file('product.png','tea'),hit:!i,layout:i?'top':'bottom'}))
  const cacheDir=join(dir,'cache'), music=file('bed.wav','quiet'), calls={asr:[],render:[],join:[]}, workDirs=new Set()
  const check=({work,out,fps})=>{
    assert.equal(fps,24);assert.equal(dirname(out),work);assert.deepEqual(readdirSync(work),[])
    assert.ok(!workDirs.has(work));workDirs.add(work)
  }
  const mock={
    asrVersion:()=> 'model-v1',
    decodeVoice:async path=>Buffer.from(readFileSync(path,'utf8').split('|')[0]),
    async transcribe(path,{language}) {
      calls.asr.push(language)
      const [text,duration,start]=String(await mock.decodeVoice(path)).split(' ')
      return {engine:'test-engine',duration:+duration,words:[{text,start:+start,end:+start+.2}]}
    },
    resolveCue({words},cue) {
      const found=words.find(w=>w.text===cue)
      if(!found) throw Object.assign(Error('wrong cue'),{code:'cue_missing'})
      return found
    },
    async renderShot(opts) {
      check(opts);calls.render.push(opts.shot.id)
      writeFileSync(opts.out,`${opts.shot.id} ${opts.frames} ${opts.window.start} ${opts.shot.heading}`)
    },
    async joinShots(opts) {
      check(opts);calls.join.push(opts.frames)
      const clips=opts.clips.map(path=>readFileSync(path,'utf8'))
      writeFileSync(opts.out,[...clips,opts.music?readFileSync(opts.music,'utf8'):'none'].join(';'))
    },
  }
  let run=0
  const cut=(extra={})=>buildCut({shots,cacheDir,music,out:join(dir,`out-${++run}.mp4`),...extra},mock)
  return {dir,shots,cacheDir,music,calls,workDirs,mock,cut,file}
}

const hits=result=>result.shots.map(s=>[s.asrHit,s.renderHit])
test('voice timeline and independent cache nodes',async t=>{
  const {dir,shots,music,calls,workDirs,mock,cut}=fixture(t)
  const first=await cut()
  assert.equal(first.fps,24);assert.equal(first.frames,85)
  assert.deepEqual(first.shots.map(s=>[s.id,s.start,s.end,s.cueFrame]),[['b1',0,49,26],['b2',49,85,17]])
  assert.deepEqual(first.shots[0].window,{text:'first',start:1.1,end:1.3})
  assert.equal(first.shots[0].engine,'test-engine')
  assert.ok(!JSON.stringify(first).includes(dir))
  assert.deepEqual(hits(first),[[false,false],[false,false]])
  await t.test('changing only a title renders only that shot',async()=>{
    shots[0].heading='New'
    const edit=await cut()
    assert.deepEqual(hits(edit),[[true,false],[true,true]])
    assert.equal(edit.shots[1].key,first.shots[1].key)
    assert.notEqual(edit.shots[0].key,first.shots[0].key)
  })
  await t.test('changing speed shifts the next shot but not its cache key',async()=>{
    writeFileSync(shots[0].voice,'first 1.2 0.25')
    const edit=await cut()
    assert.deepEqual(hits(edit),[[false,false],[true,true]])
    assert.equal(edit.shots[0].cueFrame,6);assert.equal(edit.shots[1].start,29)
    assert.equal(edit.shots[1].key,first.shots[1].key)
  })
  await t.test('a new music track only remixes',async()=>{
    writeFileSync(music,'loud')
    assert.deepEqual(hits(await cut()),[[true,true],[true,true]])
    assert.deepEqual(calls,{asr:['auto','auto','auto'],render:['b1','b2','b1','b1'],join:[85,85,65,65]})
    assert.match(readFileSync(join(dir,'out-4.mp4'),'utf8'),/;loud$/)
    for(const path of workDirs) assert.equal(existsSync(path),false)
  })
  await t.test('same audio in changed video, new language, new model',async()=>{
    writeFileSync(shots[0].voice,'first 1.2 0.25|different pixels')
    assert.equal((await cut()).shots[0].asrHit,true)
    assert.ok((await cut({language:'en'})).shots.every(s=>!s.asrHit))
    mock.asrVersion=()=> 'model-v2'
    assert.ok((await cut({language:'en'})).shots.every(s=>!s.asrHit))
  })
  await t.test('a product swap and shot reordering keep all unrelated nodes',async()=>{
    writeFileSync(shots[0].insert,'new tea')
    const swap=await cut({language:'en',music:null})
    assert.deepEqual(hits(swap),[[true,false],[true,true]])
    const reorder=await cut({language:'en',shots:[shots[1],shots[0]]})
    assert.deepEqual(hits(reorder),[[true,true],[true,true]])
    assert.deepEqual(reorder.shots.map(s=>s.start),[0,36])
  })
})

test('validate all speech before any rendering, including cache hits',async t=>{
  const {shots,calls,cut}=fixture(t)
  shots[1].cue='wrong'
  await assert.rejects(cut(),{code:'cue_missing',shot:'b2'})
  assert.deepEqual(calls.render,[]);assert.deepEqual(calls.join,[])
  shots[1].cue='second'
  await cut()
  shots[0].detail='edit';shots[1].cue='missing'
  await assert.rejects(cut(),{code:'cue_missing',shot:'b2'})
  assert.deepEqual(calls.render,['b1','b2']);assert.equal(calls.asr.length,2)
})

test('duration and cue boundaries fail closed',async t=>{
  const {shots,calls,cut}=fixture(t)
  for(const invalid of ['first 0.499 0.1','first 30.001 0.5','first 2 1.99','first NaN 1']) {
    writeFileSync(shots[0].voice,invalid)
    await assert.rejects(cut(),{code:'voice_invalid',shot:'b1'})
  }
  writeFileSync(shots[0].voice,'first 30 0.1')
  const full=Array.from({length:4},(_,i)=>({...shots[0],id:`b${i+1}`}))
  await assert.rejects(cut({shots:[...full,{...shots[1],id:'b5'}]}),{code:'voice_invalid',shot:'b5'})
  assert.deepEqual(calls.render,[])
  assert.equal((await cut({shots:full})).frames,2880)
})

test('detect damaged transcript and same-size clip corruption independently',async t=>{
  const {cacheDir,cut,shots}=fixture(t)
  const one=()=>cut({shots:[shots[0]]})
  await one()
  const entry=ext=>join(cacheDir,readdirSync(cacheDir).find(name=>name.endsWith(ext)))
  const clip=entry('.mov')
  writeFileSync(clip,Buffer.alloc(lstatSync(clip).size,0))
  assert.deepEqual(hits(await one()),[[true,false]])
  const asr=entry('.asr.json')
  writeFileSync(asr,readFileSync(asr,'utf8').replace('first','wrong'))
  assert.deepEqual(hits(await one()),[[false,true]])
  writeFileSync(asr,'null')
  assert.deepEqual(hits(await one()),[[false,true]])
  assert.deepEqual(hits(await one()),[[true,true]])
})

test('real resolver rejects duplicate and partial words, even with a warm transcript',async t=>{
  const {shots,cut,mock,calls}=fixture(t)
  delete mock.resolveCue
  mock.transcribe=async()=>({engine:'test',duration:1,words:[
    {text:'First',start:0,end:.2},{text:'FIRST',start:.4,end:.8},
  ]})
  const one=cue=>cut({shots:[{...shots[0],cue}]})
  await assert.rejects(one('first'),{code:'voice_ambiguous',shot:'b1'})
  await assert.rejects(one('first fir'),{code:'voice_unmatched',shot:'b1'})
  assert.equal(calls.render.length,0)
  const result=await one('first first')
  assert.equal(result.shots[0].asrHit,true)
  assert.deepEqual(result.shots[0].window,{start:0,end:.8,text:'first first'})
})

test('cache symlinks and a concurrent destination writer are never overwritten',async t=>{
  const {dir,cut,file,shots,mock,cacheDir}=fixture(t)
  const out=join(dir,'race.mp4'), normal=mock.joinShots
  mock.joinShots=async opts=>{await normal(opts);file('race.mp4','other writer')}
  await assert.rejects(cut({out}))
  assert.equal(readFileSync(out,'utf8'),'other writer')
  const cacheLink=join(dir,'linked-cache')
  symlinkSync(cacheDir,cacheLink)
  await assert.rejects(cut({cacheDir:cacheLink}))
  mock.joinShots=normal
  shots[0].heading='change'
  const third=await cut({cacheDir:join(dir,'additional')})
  const clip=join(cacheDir,third.shots[0].key+'.mov')
  symlinkSync(out,clip)
  await assert.rejects(cut(),{code:'voice_invalid',shot:'b1'})
  assert.ok(lstatSync(clip).isSymbolicLink())
  assert.equal(readFileSync(out,'utf8'),'other writer')
})

test('never overwrite output, traverse links, or publish a failed join',async t=>{
  const {dir,cut,file,shots,mock,workDirs}=fixture(t)
  const existing=file('mine.mp4','user'), dangling=join(dir,'symlink'), out=join(dir,'fresh.mp4')
  symlinkSync(existing,dangling)
  for(const target of [existing,dangling]) await assert.rejects(cut({out:target}))
  await assert.rejects(cut({cacheDir:dangling}))
  await assert.rejects(cut({shots:[{...shots[0],voice:dangling}]}),{code:'voice_invalid',shot:'b1'})
  assert.equal(readFileSync(existing,'utf8'),'user')
  mock.joinShots=async({out})=>{writeFileSync(out,'partial');throw Error('interrupted')}
  await assert.rejects(cut({out}),{code:'voice_failed'});assert.equal(existsSync(out),false)
  for(const path of workDirs) assert.equal(existsSync(path),false)
})

test('an input replaced during rendering cannot poison the old key',async t=>{
  const {shots,mock,cut}=fixture(t)
  const render=mock.renderShot
  mock.renderShot=async opts=>{
    await render(opts)
    writeFileSync(shots[0].insert,'something else')
  }
  await assert.rejects(cut(),{code:'voice_invalid',shot:'b1'})
  mock.renderShot=render
  writeFileSync(shots[0].insert,'tea')
  assert.deepEqual(hits(await cut()),[[true,false],[true,false]])
})
