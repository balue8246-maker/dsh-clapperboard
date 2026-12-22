import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// A chip can leave the composer two ways: he deletes it by hand (× / backspace), or he sends his message and the
// composer commits the draft. The lamp must treat only the first as "answer never given"; a sent chip already went out
// with his words and stays his answer (✓ 用了). The composer tells them apart by its phase: a real message goes
// sending → plain while the chip disappears; a manual delete happens while plain; a slash command settles from
// submitting. This is that one judgment, taken from 30-chat.js as shipped.
async function chipSend() {
  const text = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const start = text.indexOf('function chipSendLeft(')
  const end = text.indexOf('\n    function trackChipSend(', start)
  assert.ok(start > 0, 'chipSendLeft found in 30-chat.js')
  assert.ok(end > start, 'trackChipSend found after chipSendLeft')
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(start, end)}\nreturn { chipSendLeft }`)()
}

test('chip send: a chip deleted by hand (plain throughout) did not go out', async () => {
  const { chipSendLeft } = await chipSend()
  const prev = { phase: 'plain', sources: ['clapperboard-note:n1'] }
  assert.deepEqual(chipSendLeft(prev, { phase: 'plain' }, []), [])
  // deleted while typing a command draft (claimed) is still his hand, not a send
  assert.deepEqual(chipSendLeft({ phase: 'claimed', sources: ['clapperboard-note:n1'] }, { phase: 'plain' }, []), [])
})

test('chip send: the chip a message carried went out (sending → plain, gone)', async () => {
  const { chipSendLeft } = await chipSend()
  const prev = { phase: 'sending', sources: ['clapperboard-note:n1', 'clapperboard-cut:c1'] }
  assert.deepEqual(chipSendLeft(prev, { phase: 'plain' }, []).sort(), ['clapperboard-cut:c1', 'clapperboard-note:n1'])
  // a chip still in the composer when the send settles was not taken along
  assert.deepEqual(chipSendLeft(prev, { phase: 'plain' }, ['clapperboard-note:n1']), ['clapperboard-cut:c1'])
  // while the send is still in flight nothing counts as gone yet
  assert.deepEqual(chipSendLeft(prev, { phase: 'sending' }, []), [])
  // a failed send returns to plain with its chips still there
  assert.deepEqual(chipSendLeft(prev, { phase: 'plain' }, prev.sources), [])
  // a slash command (submitting) settling is not a message to the director
  assert.deepEqual(chipSendLeft({ phase: 'submitting', sources: ['clapperboard-note:n1'] }, { phase: 'plain' }, []), [])
})

test('chip send: the lamp treats only a chip that did not go out as dropped', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const lamp = await readFile(new URL('../client/src/20-lamp.js', import.meta.url), 'utf8')
  assert.match(chat, /chipSentOut\.set\(source,Date\.now\(\)\)/)
  assert.match(chat, /function chipSentOff\(source\)\{return chipSentOut\.has\(source\)\}/)
  // the lamp consults it before calling a draft answer dropped, and the 撤回/用了 tests count it as sent
  assert.match(lamp, /const sentBy=item=>\{const n=draftAnswer\(item\);return !!n&&chipSentOff\('clapperboard-note:'\+n\.id\)\}/)
  assert.match(lamp, /const stuckNow=item=>stuck\.has\(keyOf\(item\)\)\|\|sentBy\(item\)/)
  assert.match(lamp, /const wentOut=item=>noteWentOut\(answerOf\(item\)\)\|\|sentBy\(item\)/)
  // a chip deleted by hand is no longer finished by the lamp guessing: 30-chat.js forgetThings does it (test/things.test.js)
  assert.doesNotMatch(lamp, /triedDrop|missingAnswerChip/)
  assert.match(lamp, /useThings\(e=>\{if\(e\.film===id&&e\.type!=='busy'\)load\(true\)\}\)/)
})

test('leftovers are gone: the reload hand-over table, three subscriptions per composer, listeners nobody removes', async () => {
  const chat = await readFile(new URL('../client/src/30-chat.js', import.meta.url), 'utf8')
  const turn = await readFile(new URL('../client/src/18-turn.js', import.meta.url), 'utf8')
  const register = await readFile(new URL('../client/src/90-register.js', import.meta.url), 'utf8')
  // nothing has read the hand-over table since forgetThings took over hand deletes
  assert.doesNotMatch(chat, /missingAnswerChip|answerChips|reloadKey|handOver|clapperboard-answer-reload/)
  // one subscription per session, shared by the board, the lamp and the room; the last one leaving closes it
  assert.equal(chat.match(/\.state\.subscribe\(\(\)=>\{const now=trackChipSend/g).length, 1)
  assert.match(chat, /hub\.subs\.delete\(bump\);if\(!hub\.subs\.size\)hub\.close\(\)/)
  const a = chat.indexOf('const chipHubs=new Map()'), b = chat.indexOf('function useChipRev(', a)
  let subscribed = 0, stopped = 0, tracked = 0, change = null
  const input = { state: { subscribe: (f) => { subscribed++; change = f; return () => { stopped++ } } } }
  // eslint-disable-next-line no-new-func
  const chipHub = new Function('chipInputOf', 'trackChipSend', 'composerWatch', 'chipAwake', `${chat.slice(a, b)}\nreturn chipHub`)(
    () => input, () => String(++tracked), () => null, new Set())
  const hub = chipHub('s1'), calls = []
  assert.equal(chipHub('s1'), hub)
  const one = () => calls.push(1), two = () => calls.push(2)
  hub.subs.add(one); hub.subs.add(two)
  assert.equal(subscribed, 1)
  change()
  assert.deepEqual(calls, [1, 2])
  assert.equal(tracked, 2, 'once when attached, once for the change — not once per listener')
  hub.subs.delete(one); hub.subs.delete(two); hub.close()
  assert.equal(stopped, 1)
  assert.notEqual(chipHub('s1'), hub, 'closed: the next one starts a fresh subscription')
  // page-level listeners come and go with the plugin
  assert.match(register, /ctx\.effect\(\(\)=>pageListeners\(\),'clapperboard: page listeners'\)/)
  assert.match(chat, /window\.removeEventListener\('pagehide',hide\);window\.removeEventListener\('pageshow',show\)/)
  assert.match(chat, /try\{peers\?\.close\(\)\}catch\{\}/)
  assert.doesNotMatch(chat.replace(/function pageListeners\(\)\{[\s\S]*?\n    \}\n/, ''), /window\.addEventListener\('pagehide'/)
  // the follow-up refreshes after a send are cancelled when the film changes
  assert.match(turn, /useEffect\(\(\)=>\(\)=>\{later\.current\.forEach\(clearTimeout\);later\.current=\[\]\},\[id\]\)/)
  assert.match(turn, /later\.current\.push\(setTimeout\(/)
})
