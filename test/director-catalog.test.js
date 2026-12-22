import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {setImmediate as tick} from 'node:timers/promises'

const source=readFileSync(new URL('../client/src/30-chat.js',import.meta.url),'utf8')
const hold=vm.runInNewContext('('+source.slice(source.indexOf('function holdDirector('),source.indexOf('function Director('))+')')
test('director: an unseen film waits for a refresh and only opens its exact conversation',async()=>{
  let listed=false,handles=0,seen=0
  const sessions={retain(id){assert.equal(id,'film-only');if(!listed)throw Error('unknown session');handles++;return {release(){handles--}}},refresh(){listed=true}}
  const drop=hold(sessions,'film-only',()=>seen++,assert.fail)
  await tick();assert.equal(seen,1);assert.equal(handles,1);drop();assert.equal(handles,0)
})
test('director: a missing session is recoverable and a late refresh cannot follow a switch',async()=>{
  let failed=0, calls=0
  const sessions={retain(){calls++;throw Error('missing')},refresh:async()=>{}}
  hold(sessions,'missing',assert.fail,()=>failed++)
  await tick();assert.equal(failed,1);assert.equal(calls,2)
  const drop=hold(sessions,'last',assert.fail,assert.fail);drop();await tick();assert.equal(calls,3)
  hold({...sessions,refresh:()=>Promise.reject(Error('offline'))},'later',assert.fail,()=>failed++)
  await tick();assert.equal(failed,2)
})
