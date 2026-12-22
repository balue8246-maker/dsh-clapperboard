import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The first-run screen, the 模型 panel and the 「第一次出现时说一句」 notes keep their decisions in plain functions,
// between `// <pure:NAME>` and `// </pure:NAME>` in client/src/16-models.js and 17-guide.js, so they run here as the
// page runs them.
async function pure(file, name, names) {
  const text = await readFile(new URL('../client/src/' + file, import.meta.url), 'utf8')
  const a = text.indexOf('// <pure:' + name + '>'), b = text.indexOf('// </pure:' + name + '>')
  assert.ok(a >= 0 && b > a, `<pure:${name}> is in client/src/${file}`)
  // eslint-disable-next-line no-new-func
  return new Function(`${text.slice(a, b)}\nreturn {${names.join(',')}}`)()
}
const models = () => pure('16-models.js', 'models', ['modelsChecklist', 'modelsSay', 'modelsNeeds', 'modelsFocus'])
test('what is lacking, as steps: one key for everything simply missing, a refusal on its own with its remedy', async () => {
  const { modelsChecklist, modelsNeeds } = await models()
  const list = modelsChecklist({ ready: true, abilities: [
    { id: 'img.gen', name: '出图', must: true, state: 'denied', via: 'mopass', lacking: '向管理员申请开通' },
    { id: 'img.ref', name: '改图', must: true, state: 'missing' },
    { id: 'vid.i2v', name: '让图片动起来', must: true, state: 'missing' }] })
  assert.equal(list.lack, 3)
  assert.deepEqual(modelsNeeds(list).map(n => [n.kind, n.names.join('+'), n.say, n.via]),
    [['key', '改图+让图片动起来', '', null], ['denied', '出图', '向管理员申请开通', 'mopass']])
})
const guide = () => pure('17-guide.js', 'guide', ['guideAuto'])
const tips = () => pure('17-guide.js', 'tips', ['tipIdle', 'tipStep'])

// GET /api/clapperboard.models as host/models.js gives it (CONTRACT §7).
const answer = (over = {}) => ({
  ready: false,
  abilities: [
    { id: 'img.gen', name: '出图', must: true, state: 'missing', via: null, lacking: '没有它，导演做不出新画面' },
    { id: 'img.ref', name: '改图', must: false, state: 'ok', via: 'openai', lacking: '不能照着参考图改画面' },
    { id: 'vid.i2v', name: '让图片动起来', must: true, state: 'ok', via: 'mopass', lacking: '不能把选好的图拍成视频' },
    { id: 'aud.music', name: '配乐', must: false, state: 'partial', via: 'openrouter', lacking: '需要自己提供音乐' },
  ],
  providers: [
    { id: 'mopass', name: 'Mopass', gives: ['img.gen', 'vid.i2v'], where: '请向公司管理员申请密钥。', tested: null,
      keys: [{ var: 'MOPASS_API_KEY', set: false, from: null, at: null }] },
  ],
  local: [
    { id: 'uv', name: 'uv', ok: true, say: '' },
    { id: 'ffmpeg', name: 'ffmpeg', ok: false, say: '到 ffmpeg.org 下载并安装完整版。' },
    { id: 'text', name: '中文字体', ok: true, say: '' },
    { id: 'chrome', name: 'Chrome（只在录界面时需要）', ok: false, say: '到 google.com/chrome 安装 Chrome。' },
  ],
  ...over,
})

test('checklist: nothing to show before the answer is in', async () => {
  const { modelsChecklist } = await models()
  assert.equal(modelsChecklist(undefined), null)
  assert.equal(modelsChecklist(null), null)
})

test('checklist: what the director must have comes first, in the order the host gave; the rest is optional', async () => {
  const { modelsChecklist } = await models()
  const list = modelsChecklist(answer())
  assert.deepEqual(list.must.map(r => r.id), ['img.gen', 'vid.i2v', 'uv', 'ffmpeg', 'text'])
  assert.deepEqual(list.more.map(r => r.id), ['img.ref', 'aud.music', 'chrome'])
  assert.deepEqual(list.must.map(r => r.state), ['missing', 'ok', 'ok', 'missing', 'ok'])
  assert.deepEqual(list.more.map(r => r.state), ['ok', 'partial', 'missing'])
})

test('checklist: counts only the missing things he cannot do without, and says why each is needed', async () => {
  const { modelsChecklist } = await models()
  const list = modelsChecklist(answer())
  assert.equal(list.lack, 2)
  assert.equal(list.ready, false)
  assert.equal(list.must[0].say, '没有它，导演做不出新画面')
  assert.equal(list.must[1].say, '', 'nothing to say about a thing that is there')
  assert.equal(list.must[3].say, '到 ffmpeg.org 下载并安装完整版。')
  // a missing optional thing is not counted
  assert.equal(list.more[2].state, 'missing')
})

test('checklist: all there → ready, nothing lacking', async () => {
  const { modelsChecklist } = await models()
  const a = answer({ ready: true })
  a.abilities[0].state = 'ok'; a.local[1].ok = true; a.local[1].say = ''
  const list = modelsChecklist(a)
  assert.equal(list.lack, 0)
  assert.equal(list.ready, true)
})

test('checklist: the host says not ready but every row we know is there → still not ready (never 「都准备好了」)', async () => {
  const { modelsChecklist } = await models()
  const a = answer({ ready: false })
  a.abilities[0].state = 'ok'; a.local[1].ok = true
  const list = modelsChecklist(a)
  assert.equal(list.lack, 0)
  assert.equal(list.ready, false)
})

test('checklist: without uv the host cannot check anything: abilities are unknown, not 「还没有」, and only uv is lacking', async () => {
  const { modelsChecklist } = await models()
  const a = answer({ local: [{ id: 'uv', name: 'uv', ok: false, say: '到 astral.sh/uv 安装 uv，再重开应用。' }] })
  a.abilities.forEach(x => { x.state = 'missing'; x.via = null })
  const list = modelsChecklist(a)
  assert.equal(list.blind, true)
  assert.deepEqual(list.must.map(r => [r.id, r.state]), [['img.gen', 'unknown'], ['vid.i2v', 'unknown'], ['uv', 'missing']])
  assert.equal(list.lack, 1)
  assert.equal(list.ready, false)
})

test('what is lacking: a missing tool he must have is a step with how to get it; tools that are there say nothing', async () => {
  const { modelsChecklist, modelsNeeds } = await models()
  const a = answer()
  assert.deepEqual(modelsNeeds(modelsChecklist(a)).map(n => [n.kind, n.ids.join(), n.say]),
    [['key', 'img.gen', ''], ['tool', 'ffmpeg', '到 ffmpeg.org 下载并安装完整版。']])
  assert.equal(modelsNeeds(modelsChecklist(a)).flatMap(n => n.ids).length, modelsChecklist(a).lack, 'the things named are the ones counted')
  a.local[1].ok = true
  assert.deepEqual(modelsNeeds(modelsChecklist(a)).map(n => n.kind), ['key'], 'an optional tool that is missing (Chrome) is not a step')
  a.abilities[0].state = 'ok'; a.ready = true
  assert.deepEqual(modelsNeeds(modelsChecklist(a)), [], 'all there: nothing to do')
  assert.deepEqual(modelsNeeds(null), [])
})

test('without uv the one step is uv (the abilities are unknown, not steps)', async () => {
  const { modelsChecklist, modelsNeeds, modelsFocus } = await models()
  const a = answer({ local: [{ id: 'uv', name: 'uv', ok: false, say: '到 astral.sh/uv 安装 uv，再重开应用。' }] })
  assert.deepEqual(modelsNeeds(modelsChecklist(a)).map(n => [n.kind, n.ids.join()]), [['tool', 'uv']])
  assert.equal(modelsFocus(a, modelsChecklist(a)), null, 'no service is opened for him')
})

test('an ability sent to a service that cannot be used, while another can (switchTo): a step of its own with the press, not a key to fill', async () => {
  const { modelsChecklist, modelsNeeds, modelsFocus } = await models()
  const a = answer()
  a.local[1].ok = true
  Object.assign(a.abilities[0], { lacking: '这台电脑的配置把出图指给了 OpenAI，OpenAI 现在用不了；Mopass 可以用。', switchTo: { adapter: 'mopass:image', name: 'Mopass' } })
  const list = modelsChecklist(a)
  assert.equal(list.lack, 1)
  assert.deepEqual(modelsNeeds(list).map(n => [n.kind, n.ids.join(), n.to, n.say]),
    [['route', 'img.gen', { adapter: 'mopass:image', name: 'Mopass' }, '这台电脑的配置把出图指给了 OpenAI，OpenAI 现在用不了；Mopass 可以用。']])
  assert.equal(modelsFocus(a, list), null, 'no key is asked for')
  a.abilities[0].state = 'ok'
  assert.equal(modelsChecklist(a).must[0].to, null, 'an ability that is there offers no switch, whatever the host sent')
})

test('unsupported machine: the host\'s sentence, and never ready', async () => {
  const { modelsChecklist } = await models()
  const a = answer({ ready: true, unsupported: '这一版只支持 Mac。这台电脑是 Windows，暂时用不了。' })
  a.abilities[0].state = 'ok'; a.local[1].ok = true
  assert.equal(modelsChecklist(a).ready, false)
  assert.equal(modelsChecklist(a).unsupported, '这一版只支持 Mac。这台电脑是 Windows，暂时用不了。')
  assert.equal(modelsChecklist({ ...a, unsupported: undefined }).ready, true)
})

test('the one service opened for him: where the refusal was; else the one whose key gives the most of what is missing', async () => {
  const { modelsChecklist, modelsFocus } = await models()
  const firms = [
    { id: 'openai', name: 'OpenAI', gives: ['img.gen', 'img.ref'], keys: [] },
    { id: 'mopass', name: 'Mopass', gives: ['img.gen', 'img.ref', 'vid.i2v'], keys: [] },
    { id: 'ark', name: '火山方舟', gives: ['img.gen', 'img.ref', 'vid.i2v'], keys: [] },
    { id: 'openrouter', name: 'OpenRouter', gives: ['aud.music'], keys: [] }]
  const a = answer({ providers: firms })
  a.abilities[2].state = 'missing'
  assert.equal(modelsFocus(a, modelsChecklist(a)), 'mopass', 'img.gen + vid.i2v missing: the first that gives both, not the first in the list')
  a.abilities[2].state = 'ok'
  assert.equal(modelsFocus(a, modelsChecklist(a)), 'openai', 'only img.gen missing: the first that gives it')
  a.abilities[2] = { ...a.abilities[2], state: 'denied', via: 'ark' }
  assert.equal(modelsFocus(a, modelsChecklist(a)), 'ark', 'a refusal comes first')
  a.abilities[2].state = 'ok'; a.abilities[0].state = 'ok'
  assert.equal(modelsFocus(a, modelsChecklist(a)), null, 'nothing missing: none')
  a.abilities[0].state = 'missing'
  assert.equal(modelsFocus({ ...a, providers: [firms[3]] }, modelsChecklist(a)), null, 'no service gives it: none')
})

test('models: each failure the panel can get has its own plain sentence; an unknown one falls back', async () => {
  const { modelsSay } = await models()
  const said = ['bad_value', 'no_key', 'uv_missing', 'bad_var', 'no_provider', 'route_changed', 'bad_route', 'route_failed'].map(modelsSay)
  assert.equal(new Set(said).size, said.length, 'a different sentence each')
  for (const s of said) assert.ok(s && !/[a-z_]{4,}/.test(s.replace(/uv/g, '')), 'no code in: ' + s)
  assert.equal(modelsSay('whatever'), modelsSay(undefined))
  assert.ok(!said.includes(modelsSay('whatever')))
})

// ---------------------------------------------------------------- when the first screen opens by itself
test('guide: never opened on this machine → opens by itself, films or not, models known or not', async () => {
  const { guideAuto } = await guide()
  assert.equal(guideAuto({ seen: false, films: [], lack: null }), true)
  assert.equal(guideAuto({ seen: false, films: [{ id: 'a', state: 'active' }], lack: 0 }), true)
})

test('guide: before the films are in we do not know yet', async () => {
  const { guideAuto } = await guide()
  assert.equal(guideAuto({ seen: true, films: undefined, lack: 0 }), null)
  assert.equal(guideAuto({ seen: false, films: undefined, lack: 0 }), null)
})

test('guide: closed once → stays away while he has a film', async () => {
  const { guideAuto } = await guide()
  assert.equal(guideAuto({ seen: true, films: [{ id: 'a', state: 'active' }], lack: 3 }), false)
})

test('guide: closed once, the library empty (deleted films do not count) → back only while something he must have is missing', async () => {
  const { guideAuto } = await guide()
  const bin = [{ id: 'a', state: 'archived' }]
  assert.equal(guideAuto({ seen: true, films: [], lack: null }), null, 'models not in yet: wait')
  assert.equal(guideAuto({ seen: true, films: [], lack: 2 }), true)
  assert.equal(guideAuto({ seen: true, films: bin, lack: 1 }), true)
  assert.equal(guideAuto({ seen: true, films: [], lack: 0 }), false)
})

// ---------------------------------------------------------------- 「第一次出现时说一句」
test('tips: one at a time; the more important one first; the next comes when this one is done', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle([])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'offer', key: 'b', pri: 5 })
  assert.equal(s.cur, null, 'nothing shows until its thing is on screen')
  s = tipStep(s, { type: 'present', keys: ['a', 'b'] })
  assert.equal(s.cur, 'b')
  s = tipStep(s, { type: 'dismiss', key: 'b' })
  assert.equal(s.cur, 'a')
  s = tipStep(s, { type: 'dismiss', key: 'a' })
  assert.equal(s.cur, null)
  assert.deepEqual(s.seen.slice().sort(), ['a', 'b'])
})

test('tips: said once, never again (the seen list is what the machine remembers)', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle(['a'])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'present', keys: ['a'] })
  assert.equal(s.cur, null)
  assert.equal(s.offers.length, 0)
})

test('tips: a note being read is not swapped for a more important one that turns up', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle([])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'present', keys: ['a'] })
  assert.equal(s.cur, 'a')
  s = tipStep(s, { type: 'offer', key: 'b', pri: 9 })
  s = tipStep(s, { type: 'present', keys: ['a', 'b'] })
  assert.equal(s.cur, 'a')
})

test('tips: its thing leaves the screen → the note goes without being counted as read, and comes back with it', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle([])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'offer', key: 'b', pri: 0 })
  s = tipStep(s, { type: 'present', keys: ['a'] })
  assert.equal(s.cur, 'a')
  s = tipStep(s, { type: 'present', keys: ['b'] })
  assert.equal(s.cur, 'b')
  assert.deepEqual(s.seen, [])
  s = tipStep(s, { type: 'present', keys: ['a', 'b'] })
  assert.equal(s.cur, 'b', 'the one showing stays')
  s = tipStep(s, { type: 'withdraw', key: 'b' })
  assert.equal(s.cur, 'a')
  assert.deepEqual(s.seen, [])
})

test('tips: same importance → first offered first; offering twice does not queue twice', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle([])
  s = tipStep(s, { type: 'offer', key: 'x', pri: 2 })
  s = tipStep(s, { type: 'offer', key: 'y', pri: 2 })
  s = tipStep(s, { type: 'offer', key: 'x', pri: 2 })
  assert.equal(s.offers.length, 2)
  s = tipStep(s, { type: 'present', keys: ['x', 'y'] })
  assert.equal(s.cur, 'x')
})

test('tips: 「把提示再出一遍」 forgets what was seen; things still on screen can speak again', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle(['a', 'b'])
  s = tipStep(s, { type: 'reset' })
  assert.deepEqual(s.seen, [])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'present', keys: ['a'] })
  assert.equal(s.cur, 'a')
})

test('tips: a step that changes nothing returns the same state (no redraw)', async () => {
  const { tipIdle, tipStep } = await tips()
  let s = tipIdle([])
  s = tipStep(s, { type: 'offer', key: 'a', pri: 1 })
  s = tipStep(s, { type: 'present', keys: ['a'] })
  assert.equal(tipStep(s, { type: 'present', keys: ['a'] }), s)
  assert.equal(tipStep(s, { type: 'offer', key: 'a', pri: 1 }), s)
})
