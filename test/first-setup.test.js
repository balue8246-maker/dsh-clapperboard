// What someone setting this up for the first time reads and presses (review/trial-setup.md): what is said about a key
// is what happens to it, a film's picture opens the film, Esc puts the look book away.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { mountClient } from './mount.js'

const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')
const key = (over = {}) => ({ var: 'OPENAI_API_KEY', main: true, set: false, from: null, at: null, ...over })
const openai = { id: 'openai', name: 'OpenAI', gives: ['img.gen'], where: '', tested: null, checks: true, keys: [key()] }
const ark = { ...openai, id: 'ark', name: '火山方舟', checks: false, keys: [key({ var: 'ARK_API_KEY' })] }
const mopass = (gateway, over = {}) => ({ ...openai, id: 'mopass', name: 'Mopass', gateway, keys: [key({ var: 'MOPASS_API_KEY' })], ...over })
const none = mopass({ from: null, host: null }, { blocked: 'no_endpoint' })
const board = { ready: false, abilities: [], providers: [openai], local: [] }
async function service(p, over = {}) {
  const page = mountClient({ answers: { models: board, 'models.key': board, 'models.test': { ok: false, say: '' }, ...over } })
  return page.show('ModelsProvider', { p, focus: true, sought: null, denied: [] })
}

test('a key: before he presses 保存 the page says it is sent then, and to whom; and that is what happens', async () => {
  const page = await service(openai)
  assert.match(page.text, /保存时会发给 OpenAI/)
  page.fields()[0].props.ref.current.value = 'sk-CBTEST'
  await page.press('保存')
  assert.deepEqual(page.sent.map(s => s.path), ['models.key', 'models.test'])
  assert.match((await service(mopass({ from: 'panel', host: 'gate.example' }))).text, /保存时会发给 gate\.example/)
})

test('a key for a service that cannot be asked for free stays here when it is saved, and the page says so', async () => {
  const { text } = await service(ark)
  assert.match(text, /保存时只存在这台电脑上，不会发出去/)
  assert.doesNotMatch(text, /保存时会发给|「测一下」/)
})

test('which services are asked on saving: the page is told what doctor.py does', async () => {
  const { createModels } = await import('../host/models.js')
  const catalog = JSON.parse(src('skill/scripts/capabilities.json')).providers
  const { body } = await createModels({ home: '/nonexistent', runner: { run: async () => ({ error: 'uv_missing' }) } }).get()
  assert.deepEqual([...new Set(body.providers.map(p => p.checks))].sort(), [false, true], 'both kinds are on the page')
  for (const p of body.providers) assert.equal(p.checks, !!catalog[p.id].probe, p.id)
})

test('the gateway: with only the address to fill, it says where the key goes next and who gets it; no field that cannot be used', async () => {
  const page = await service(none)
  assert.equal(page.fields().length, 1)
  assert.match(page.text, /下一步填密钥，密钥只会发给这个域名/)
  const had = await service({ ...none, keys: [key({ var: 'MOPASS_API_KEY', set: true, from: 'file' })] })
  assert.doesNotMatch(had.text, /下一步填密钥/, 'the key is there already')
})

test('nobody here has an admin: no sentence sends him to one', () => {
  const files = [...readdirSync(new URL('../client/src/', import.meta.url)).map(f => 'client/src/' + f), 'host/models.js', 'skill/scripts/providers/mopass.py', 'skill/SKILL.md']
  for (const f of files) assert.doesNotMatch(src(f), /管理员|\badmin(istrator)?\b/i, f)
})

test('what is lacking: one sentence says one service is enough and what works without; not while a tool is missing', async () => {
  const lacks = more => ({ ready: false, providers: [openai], abilities: [{ id: 'img.gen', name: '出图', must: true, state: 'missing', via: null, lacking: '' }],
    local: [{ id: 'uv', name: 'uv', ok: true }, { id: 'ffmpeg', name: 'ffmpeg', ok: true, say: '' }, { id: 'text', name: '中文字体', ok: true }].map(l => ({ ...l, ...(l.id === more && { ok: false, say: '装一下。' }) })) })
  const say = async data => { const page = mountClient(); return (await page.show('ModelsVerdict', { list: page.inside('modelsChecklist')(data), focus: 'openai', fill() {} })).text }
  assert.match(await say(lacks()), /每样有一家能用就够；不配，导演做不了这些，看片、圈注和拼片段照常能用。/)
  assert.doesNotMatch(await say(lacks('ffmpeg')), /照常能用/)
})

test('the narrow films column: the middle of a picture is the film, 「…」 is only as big as it looks', () => {
  const css = src('client/src/12-rail.js'), rule = s => { const i = css.indexOf(s + '{'); assert.ok(i >= 0, s); return css.slice(i + s.length + 1, css.indexOf('}', i)) }
  const px = (r, k) => Number(new RegExp('(?:^|;)' + k + ':(-?[\\d.]+)').exec(r)?.[1])
  const more = rule(' .cb-rail-slim .cb-rail-more'), dots = rule(' .cb-rail-slim .cb-rail-more svg')
  const pad = px(rule(' .cb-rail-slim .cb-rail-entry'), 'padding'), wide = px(rule(' .cb-rail-thumb'), 'width')
  const middle = [pad + wide / 2, pad + wide * 9 / 32]
  assert.ok(px(more, 'left') + px(more, 'width') < middle[0] - 6 && px(more, 'top') + px(more, 'height') < middle[1] + wide * 9 / 32, more)
  assert.deepEqual([px(more, 'width'), px(more, 'height')], [px(dots, 'width'), px(dots, 'height')], 'nothing around the dots takes a press')
})

test('the look book: Esc puts it away from wherever he is, the large picture first; not under what was handled already', async () => {
  const cards = [{ id: 'c1', name: '小林', kind: 'person', round: 1, options: [{}, {}], locked: { n: 0, round: 1 } }]
  const page = mountClient({ answers: { cards, film: { versions: [], notes: [] } } }), heard = new Set()
  page.env.document.addEventListener = (type, f) => { if (type === 'keydown') heard.add(f) }
  page.env.document.removeEventListener = (_, f) => heard.delete(f)
  const esc = async (over = {}) => { for (const f of [...heard]) f({ key: 'Escape', stopPropagation() {}, preventDefault() {}, target: { closest: () => null, matches: () => false }, ...over }); await page.settle() }
  const up = () => page.all(n => /cb-cards-panel/.test(n.props.className || '')).length, large = () => page.all(n => n.props.className === 'cb-cards-look').length
  await page.show('CastEntry', { id: 'f', sid: 's', poll: 0 })
  const door = () => page.all(n => n.tag === 'button' && /cb-cards-stack/.test(n.props.className || ''))[0]
  door().props.onClick(); await page.settle()
  assert.equal(up(), 1)
  await esc({ defaultPrevented: true })
  assert.equal(up(), 1)
  page.all(n => n.tag === 'button' && /cb-cards-cast/.test(n.props.className || ''))[0].props.onClick(); await page.settle()
  page.all(n => n.tag === 'button' && /cb-cards-tile/.test(n.props.className || ''))[1].props.onClick(); await page.settle()
  assert.equal(large(), 1)
  await esc()
  assert.deepEqual([large(), up()], [0, 1])
  await esc()
  assert.equal(up(), 0)
  assert.equal(heard.size, 0, 'nothing listens once it is away')
})
