import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
const file=readFileSync(new URL('../client/src/54-retext.js',import.meta.url),'utf8')
const render=()=>Function(file.slice(file.indexOf('function textCaption('),file.indexOf('function RetextField('))+';return textCaption')()
const note={version:'a',kind:'text',state:'draft',shot:{id:'s'},text:{id:'t',from:'还是亮的',to:'还亮着呢'}}
const shot={id:'s',caption:'到深夜，还是亮的',texts:[{id:'t',text:'还是亮的'}]}
test('caption follows draft, undo and newer cut with accepted words, not other shots',()=>{
  const caption=render()
  assert.equal(caption(shot,'a',[note]),'到深夜，还亮着呢')
  assert.equal(caption(shot,'a',[]),shot.caption)
  assert.equal(caption(shot,'b',[note]),shot.caption)
  assert.equal(caption({...shot,id:'z'},'a',[note]),shot.caption)
  assert.equal(caption({...shot,texts:[{id:'new',text:note.text.to}]},'b',[{...note,state:'review'}]),'到深夜，还亮着呢')
})
