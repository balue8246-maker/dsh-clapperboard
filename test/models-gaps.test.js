// 差哪一步: doctor.py finds it, the catalog words it, and the panel, the start box and the director's reply all say it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createModels } from '../host/models.js'

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const catalog = JSON.parse(read('skill/scripts/capabilities.json')), panel = read('client/src/16-models.js')
const between = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j) }
const table = Function('modelsSay', between(panel, 'const modelsWords={', '    Object.assign(en,modelsWords)') + '\nreturn modelsWords')(() => '')
// The panel's own code, in one language or the other.
const client = lang => {
  const t = s => lang === 'en' ? table[s] ?? s : s
  return Function('t', 'en', between(panel, '// <pure:models>', '// </pure:models>') + between(panel, 'const modelsWord=', 'function modelsWhere(') +
    '\nreturn {modelsChecklist,modelsNeeds,modelsFocus,modelsWhy}')(t, table)
}
const fill = (s, g) => s.replaceAll('{p}', g.name).replaceAll('{h}', g.host || '这台电脑').replaceAll('{need}', g.need || '').replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g, '$1')
const gap = (step, provider, name, host = null, need = null) => {
  const g = { step, provider, name, host, need }
  return { ...g, say: fill(catalog.gaps[step].say, g), fix: fill(catalog.gaps[step].fix, g) }
}
const host = (caps, over = {}) => createModels({ home: '/nonexistent-cb-home', runner: { run: async () => ({ ok: true, stdout: JSON.stringify({ exit: 2, sources: { MOPASS_API_KEY: 'file' }, mopassConfigured: false, caps, ...over }) }) } })
const works = ['local.python', 'local.ffmpeg', 'local.text'].map(cap => ({ cap, level: '必配', state: '有' }))
const address = gap('gateway', 'mopass', 'Mopass')
const real = [{ cap: 'img.gen', level: '必配', state: '有', via: 'codex-cli' },
  { cap: 'vid.i2v', level: '必配', state: '缺', limited: ['mopass:seedance'], gaps: [address] },
  { cap: 'vid.flf', level: '建议', state: '缺', limited: ['mopass:seedance'], gaps: [address] },
  { cap: 'aud.music', level: '建议', state: '缺', limited: ['acestep'], gaps: [gap('host_down', 'acestep', 'ACE-Step 1.5', 'box')] },
  { cap: 'asr', level: '可选', state: '缺' }, ...works]

test('every missing step has a sentence and a way out, in Chinese and in English', () => {
  for (const [step, w] of Object.entries(catalog.gaps)) {
    if (step === '_about') continue
    for (const s of [w.say, w.fix]) assert.match(table[s] || '', /^[^\p{Script=Han}]+$/u, `${step}: ${s}`)
    for (const hole of ['{p}', '{h}', '{need}']) assert.equal(table[w.say].includes(hole), w.say.includes(hole), `${step} ${hole}`)
  }
})

test('the panel says word for word what the director is told, and never asks for a key that is there', async () => {
  const data = (await host(real).get()).body, { modelsChecklist, modelsNeeds, modelsFocus, modelsWhy } = client('zh')
  const list = modelsChecklist(data), rows = [...list.must, ...list.more], row = id => rows.find(r => r.id === id)
  for (const id of ['vid.i2v', 'vid.flf', 'aud.music']) assert.equal(modelsWhy(row(id)), data.abilities.find(a => a.id === id).lacking, id)
  assert.equal(row('vid.i2v').say, 'Mopass 的密钥已经有了，还差网关地址。')
  assert.equal(row('aud.music').say, 'box 现在连不上，不知道那边的 ACE-Step 1.5 能不能用。')
  assert.equal(row('img.gen').state, 'ok')
  const [need, ...rest] = modelsNeeds(list)
  assert.deepEqual([need.kind, need.names, rest.length], ['step', ['让图片动起来'], 0])
  assert.equal(modelsFocus(data, list), 'mopass', 'the row that takes the address is opened, not one that takes a key')
  assert.equal(need.fill, true)
  assert.equal(modelsWhy({ gaps: need.gaps }), 'Mopass 的密钥已经有了，还差网关地址。')
  assert.doesNotMatch(JSON.stringify(data), /重开应用|环境里/, 'nothing he cannot do from here')
  const en = client('en')
  for (const id of ['vid.i2v', 'aud.music']) assert.doesNotMatch(en.modelsWhy(row(id), true), /\p{Script=Han}|[{}]/u)
})

test('a key that is missing opens the service this machine is told to use, not the one that gives the most', async () => {
  const data = (await host([{ cap: 'img.gen', level: '必配', state: '缺', limited: ['openai:image'], gaps: [gap('key', 'openai', 'OpenAI')] },
    { cap: 'vid.i2v', level: '必配', state: '有', via: 'ark' }, ...works]).get()).body
  const { modelsChecklist, modelsNeeds, modelsFocus } = client('zh'), list = modelsChecklist(data)
  assert.deepEqual(modelsNeeds(list).map(n => n.kind), ['key'])
  assert.equal(modelsFocus(data, list), 'openai')
})

test('when the same service here can stand in for the one on another machine, it says which', async () => {
  const data = (await host([{ cap: 'img.gen', level: '必配', state: '缺', limited: ['codex-cli'], alternative: 'codex-cli', gaps: [gap('host_down', 'codex-cli', 'Codex', 'box')] }, ...works]).get()).body
  const a = data.abilities.find(x => x.id === 'img.gen'), row = c => c.modelsChecklist(data).must.find(r => r.id === 'img.gen')
  assert.equal(a.lacking, 'box 现在连不上，不知道那边的 Codex 能不能用。可以改用这台电脑上的 Codex。')
  assert.equal(client('zh').modelsWhy(row(client('zh'))), a.lacking)
  assert.match(client('en').modelsWhy(row(client('en'))), /You can use Codex on this computer instead\.$/)
})

test('the reply to the director: each ability once, the step, what goes without it, what it gives, and to ask first', async () => {
  const said = await host(real).summary()
  assert.match(said, /^能力：有出图/)
  assert.match(said, /缺：让图片动起来（Mopass 的密钥已经有了，还差网关地址；在板子的「模型」里填上网关地址，填好马上能用；不补的话，不能把选好的图拍成视频；补上以后，选好的图能真的动起来/)
  assert.match(said, /配了但走不通：指定开头和结尾（.*?、配乐（box 现在连不上/)
  assert.match(said, /缺的先告诉用户差什么、补了好在哪，等他定了补还是换做法再往下做，不要自己悄悄换。/)
  assert.match(said, /没配、但不配也能做片：[^。]*把语音转成文字/)
  const listed = said.replace(/（[^（）]*(?:（[^（）]*）[^（）]*)*）/g, '')
  for (const name of ['出图', '让图片动起来', '指定开头和结尾', '配乐', '把语音转成文字']) assert.equal(listed.split(name).length, 2, `${name}: ${listed}`)
  const fine = await host([...['img.gen', 'vid.i2v'].map(cap => ({ cap, level: '必配', state: '有', via: 'ark' })), ...works], { exit: 0 }).summary()
  assert.doesNotMatch(fine, /悄悄换|走不通/)
})
