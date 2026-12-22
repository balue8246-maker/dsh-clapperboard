import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { forgetSessions } from '../host/work.js'
import { mountClient } from './mount.js'
import { fakeComposer } from './fake-composer.js'
import { minimalFilm, tempDir } from './helpers.js'

// The director's last round did not finish: the middle of the board says so, and says 「还没登录」 only when DSH's own record
// of the round reads that. The records below are as DSH 0.3.0-rc.4 wrote them in the test window.
const MISSING = { kind: 'error', error: { message: 'llm-deepseek: no API key for provider route "deepseek-official"; …', code: 'MISSING_CREDENTIAL' } }
const T = Date.parse('2026-12-22T10:02:00Z')

async function host(t) {
  forgetSessions()
  const dir = await tempDir(t), store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const world = { running: false, cursor: 20, reason: MISSING, asked: [] }
  const controller = {
    async list() { return { items: [] } },
    async state() { return { running: world.running, cursor: world.cursor, pendingInput: [] } },
    async events(request) {
      world.asked.push(request)
      if (world.unreadable) throw Error('no log')
      const last = { type: 'turn/end', seq: world.cursor, time: T, data: { turn: 1, reason: world.reason } }
      return { cursor: world.cursor, hasMore: true, records: [{ type: 'event', event: { type: 'user/message', seq: world.cursor - 5, time: T, data: {} } },
        ...(world.reason ? [{ type: 'event', event: last }] : []), { type: 'event', event: { type: 'session/end-seed', seq: world.cursor + 1, time: T, data: {} } }] }
    },
  }
  await store.createFilm(minimalFilm('demo', { title: 'Demo', dir: join(dir, 'films', 'demo'), session: { id: 's1', title: '导演' } }))
  const handler = createRouteHandlers({ store, getController: () => controller }).find(x => x.path === '/api/clapperboard.films' && x.methods.includes('GET'))
  const read = async () => (await (await handler.fetch(new Request('http://local/api/clapperboard.films'))).json()).films[0].director.stopped
  return { world, read }
}

test('stopped: why the last round ended comes from its own record, never from the words of the error', async t => {
  const { world, read } = await host(t), next = reason => { world.reason = reason; world.cursor += 10; return read() }
  const at = new Date(T).toISOString()
  assert.deepEqual(await read(), { at, why: 'login' })
  assert.deepEqual(await next({ kind: 'error', error: { message: 'x', code: 'ACCOUNT_SIGN_IN_REQUIRED' } }), { at, why: 'login' })
  assert.deepEqual(await next({ kind: 'aborted', reason: { kind: 'hook', reason: 'deepseek-account/signed-out' } }), { at, why: 'login' })
  // A refused key, no money, no network, words that only sound like it: nothing is guessed.
  for (const error of [{ message: 'no API key', code: 'AUTH' }, { message: 'not logged in', code: 'QUOTA' }, { message: 'MISSING_CREDENTIAL' }, undefined])
    assert.deepEqual(await next({ kind: 'error', error }), { at, why: null })
  assert.deepEqual(await next({ kind: 'interrupted' }), { at, why: null })
  // It finished, or he stopped it himself.
  assert.equal(await next({ kind: 'completed' }), null)
  assert.equal(await next({ kind: 'aborted', reason: { kind: 'user' } }), null)
  assert.equal(await next(null), null)
})

test('stopped: gone while a round runs; the log is read once per change, one message deep; an unreadable log claims nothing', async t => {
  const { world, read } = await host(t)
  await read(); await read(); await read()
  assert.equal(world.asked.length, 1)
  assert.deepEqual(world.asked[0], { address: { kind: 'session', sessionId: 's1' }, maxMessages: 1 })
  world.running = true; world.cursor = 30
  assert.equal(await read(), null)
  assert.equal(world.asked.length, 1)
  world.running = false; world.cursor = 40; world.reason = { kind: 'completed' }
  assert.equal(await read(), null)
  world.cursor = 50; world.unreadable = true
  assert.equal(await read(), null)
  world.unreadable = false; world.reason = MISSING
  assert.equal((await read()).why, 'login', 'asked again after a failed read')
})

// ---- what the board says
async function pure(names) {
  const text = await readFile(new URL('../client/src/18-turn.js', import.meta.url), 'utf8')
  return new Function(`${text.slice(text.indexOf('// <pure:turn>'), text.indexOf('// </pure:turn>'))}\nreturn {${names.join(',')}}`)()
}
const same = s => s, iso = ms => new Date(ms).toISOString()

test('stopped: 还没登录 is said only while he is not signed in; after signing in he is told what to do next, once', async () => {
  const { stoppedWhy } = await pure(['stoppedWhy']), at = iso(T)
  assert.equal(stoppedWhy(null, {}), null)
  assert.equal(stoppedWhy({ at, why: 'login' }, {}), 'login', 'DSH does not say: its record of the round stands')
  assert.equal(stoppedWhy({ at, why: 'login' }, { on: false }), 'login')
  assert.equal(stoppedWhy({ at, why: 'login' }, { on: true, at: T + 5000 }), 'again')
  assert.equal(stoppedWhy({ at, why: 'login' }, { on: true, at: T - 5000 }), '', 'failed again though signed in: not the login')
  assert.equal(stoppedWhy({ at, why: 'login' }, { on: true, at: 0 }), '')
  assert.equal(stoppedWhy({ at, why: null }, { on: false }), '')
})

test('stopped: its place among the other lines', async () => {
  const { turnPick } = await pure(['turnPick'])
  const s = { now: T, flash: null, work: null, things: 0, fresh: 0, refused: { n: 0, why: '' }, waiting: 0, cuts: 0, bound: true, stopped: { at: iso(T), why: 'login' } }
  const kind = more => turnPick({ ...s, ...more }).kind
  assert.equal(kind({}), 'stopped')
  assert.equal(kind({ work: { since: iso(T), at: iso(T), say: null } }), 'doing')
  assert.equal(kind({ flash: { type: 'failed', at: T } }), 'failed')
  // He sent again: the old failure is not what happened to this one. The new failure is, as soon as it is there.
  assert.equal(kind({ now: T + 9000, flash: { type: 'sent', at: T + 1000 } }), 'sent')
  assert.equal(kind({ now: T + 9000, flash: { type: 'sent', at: T + 1000 }, stopped: { at: iso(T + 2000), why: 'login' } }), 'stopped')
  // What he has written since, and a cut he has not seen, keep their buttons.
  assert.equal(turnPick({ ...s, things: 2 }).left, 2)
  assert.equal(turnPick({ ...s, things: 2, fresh: 3, cuts: 3 }).old, 3)
})

test('stopped: the words, and nothing that sends for him', async () => {
  const { turnWords } = await pure(['turnWords']), w = p => { const s = turnWords({ kind: 'stopped', ...p }, same); return [s.text, s.more || '', s.acts.map(a => a.label).join('/')] }
  assert.deepEqual(w({ why: 'login', door: true }), ['导演没接上，因为 DSH 还没登录模型', '你的话还在右边，登录后再发', '去登录'])
  const [text, more, acts] = w({ why: 'login', door: false })
  assert.equal(text, '导演没接上，因为 DSH 还没登录模型')
  assert.match(more, /设置/); assert.match(more, /再发一次/); assert.equal(acts, '')
  assert.deepEqual(w({ why: '' }), ['导演这一轮没做完，原因在右边', '你的话没丢，也在右边', '看看'])
  assert.deepEqual(w({ why: 'again' }), ['登录好了，到右边把那句话再发一次', '', '看看'])
  const head = await readFile(new URL('../client/src/00-head.js', import.meta.url), 'utf8'), asked = new Set()
  for (const p of [{ why: 'login', door: true }, { why: 'login' }, { why: '' }, { why: 'again' }]) turnWords({ kind: 'stopped', ...p }, s => { asked.add(s); return s })
  for (const s of asked) assert.ok(head.includes(`'${s}':`), 'English for: ' + s)
})

test('stopped: each of its lines has a shorter one, a sentence by itself, for where the long one does not fit', async () => {
  const { turnWords } = await pure(['turnWords'])
  for (const why of ['login', 'again', '']) {
    const s = turnWords({ kind: 'stopped', why, door: true }, same)
    assert.ok(s.short && s.short.length <= 9 && s.short.length < s.text.length, why)
    assert.doesNotMatch(s.short, /…|右边/)
  }
})

/** The empty stage of a film whose director's last round ended like this, with DSH's account services as another plugin meets them. */
async function stage(stopped, { account = true } = {}) {
  const composer = fakeComposer({ films: 's:f' }), world = { stopped }, opened = []
  const film = () => ({ id: 'f', title: '片', latest: null, session: { id: 's' }, director: { id: 's', running: false, stopped: world.stopped }, work: world.work || null })
  const page = mountClient({ composer, answers: { film: () => ({ film: film(), versions: [], notes: [] }), films: () => ({ films: [film()] }), composer: { chips: [] }, sessions: { sessions: [] }, story: null,
    models: { ready: false, lack: 2, abilities: [], providers: [], local: [] }, try: { edit: null, looks: [] } } })
  let status = 'signed-out', heard
  const scope = { effect: f => f(), on: (name, f) => { if (name === 'account-ui/change') heard = f; return () => {} },
    accountSignIn: { open: () => opened.push(1) }, accountUi: { getSnapshot: () => ({ view: { status }, failed: false }) } }
  page.env.ctx_ = { inject: (names, run) => account && run(scope) }
  page.inside('accountDoor(window.ctx_)')
  const draw = async () => { page.show('Room', { film: film(), back() {} }); await page.settle() }
  await draw()
  return { page, world, opened, draw, signIn: async () => { status = 'credential-stored'; heard(); await page.settle() } }
}

test('stopped: the empty stage says it, with DSH\'s own sign-in one press away, and lets go of it by itself', async () => {
  const b = await stage({ at: new Date(Date.now() - 1000).toISOString(), why: 'login' })
  assert.match(b.page.text, /导演没接上，因为 DSH 还没登录模型/)
  assert.match(b.page.text, /你的话还在右边/)
  assert.doesNotMatch(b.page.text, /还差：/, 'the models for pictures are not why, and 去配置 does not lead there')
  await b.page.press('去登录')
  assert.equal(b.opened.length, 1)
  await b.signIn()
  assert.doesNotMatch(b.page.text, /还没登录/)
  assert.match(b.page.text, /登录好了，到右边把那句话再发一次/)
  b.world.stopped = null; b.world.work = { since: new Date().toISOString(), at: new Date().toISOString(), say: null }
  await b.draw()
  assert.doesNotMatch(b.page.text, /登录/)
  assert.match(b.page.text, /导演在做/)
})

test('stopped: any other end says only that it did not finish; where DSH offers no sign-in there is no button that does nothing', async () => {
  const a = await stage({ at: new Date().toISOString(), why: null })
  assert.match(a.page.text, /导演这一轮没做完，原因在右边/)
  assert.doesNotMatch(a.page.text, /登录/)
  const b = await stage({ at: new Date().toISOString(), why: 'login' }, { account: false })
  assert.match(b.page.text, /导演没接上，因为 DSH 还没登录模型/)
  assert.equal(b.page.button('去登录'), undefined)
})

test('under 768 the board and the director take turns behind two tabs: nothing is said to be on the right there', async () => {
  const b = await stage({ at: new Date(Date.now() - 1000).toISOString(), why: 'login' })
  assert.match(b.page.text, /你的话还在右边/)
  b.page.inside('lay.tabs=true')
  for (const why of ['login', null]) {
    b.world.stopped = { at: new Date().toISOString(), why }
    await b.draw(); await b.page.write(0, '一只猫')
    assert.match(b.page.text, /「对话」/)
    assert.ok(b.page.button('放进导演的框'))
    assert.doesNotMatch(b.page.text, /右边/)
  }
  const [table, en] = b.page.inside('[besideTabs,en]')
  for (const [wide, narrow] of Object.entries(table)) {
    assert.match(wide, /右边/); assert.doesNotMatch(narrow, /右边/)
    assert.ok(en[narrow] && !/right/.test(en[narrow]), 'English for: ' + narrow)
  }
})
