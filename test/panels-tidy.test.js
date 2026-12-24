import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { mountClient } from './mount.js'

const dir = new URL('../client/src/', import.meta.url)
const src = name => readFileSync(new URL(name, dir), 'utf8')
const between = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j) }

const rail = () => Function(between(src('12-rail.js'), '// <pure:rail>', '// </pure:rail>') + '\nreturn {railLetter,railBeside}')()

test('rail: a film with no picture wears the first letter of its name', () => {
  const { railLetter } = rail()
  assert.equal(railLetter('晚风'), '晚')
  assert.equal(railLetter('  test'), 'T')
  assert.equal(railLetter('🎬 片子'), '🎬', 'one whole character, not half of a pair')
  assert.equal(railLetter(''), '')
  assert.equal(railLetter(undefined), '')
})

test('rail: the box beside a row is centred on it and never leaves the column at either end', () => {
  const { railBeside } = rail(), box = { left: 280, top: 0, height: 884 }
  const at = top => railBeside({ right: 376, top, height: 80 }, box, 52)
  assert.deepEqual(at(400), { left: 106, top: 414 })
  assert.equal(at(-60).top, 8)
  assert.equal(at(870).top, 884 - 52 - 8)
})

// 模型: the first line answers 「现在能不能出片」, in the same sentence as 怎么用 and the start box (17-guide.js).
const title = () => {
  const s = src('16-models.js')
  return Function('t', between(s, '// <pure:models>', '// </pure:models>') + '\n' +
    between(s, 'function modelsTitle(list){', '    // One row of the full list') + '\n' +
    between(src('17-guide.js'), 'function directorLacks(list){', '    // One sentence, three pictures') +
    '\nconst modelsWord=x=>x\nreturn {modelsChecklist,modelsTitle,modelsHead,directorLacks}')(x => x)
}
const need = (id, name, state = 'missing') => ({ id, name, must: true, state })

test('models: the title says whether a film can be made, and names what is missing as the start box does', () => {
  const { modelsChecklist, modelsTitle, modelsHead, directorLacks } = title()
  const say = abilities => modelsTitle(modelsChecklist({ ready: abilities.every(a => a.state === 'ok'), abilities }))
  assert.equal(say([need('img.gen', '出图', 'ok'), need('vid.i2v', '让图片动起来', 'ok')]), '可以出片了')
  assert.equal(say([need('img.gen', '出图', 'ok'), need('vid.i2v', '让图片动起来')]), '要 AI 导演出画面，还差：让图片动起来')
  // One key would settle both; both are named all the same.
  const both = modelsChecklist({ ready: false, abilities: [need('img.gen', '出图'), need('vid.i2v', '让图片动起来')] })
  assert.equal(modelsTitle(both), '要 AI 导演出画面，还差：出图、让图片动起来')
  assert.equal(modelsTitle(both), directorLacks(both))
  // In the panel the names stand on the rows under the title, so the title counts them instead of saying them twice.
  assert.equal(modelsHead(both), '要 AI 导演出画面，还差 2 样')
  assert.equal(modelsHead(modelsChecklist({ ready: false, abilities: [need('img.gen', '出图')] })), '要 AI 导演出画面，还差 1 样')
  assert.equal(modelsHead(modelsChecklist({ ready: true, abilities: [need('img.gen', '出图', 'ok')] })), '可以出片了')
  // The sentence with the names is written once: 模型 borrows it.
  assert.doesNotMatch(src('16-models.js'), /还差：|还不能出片/)
})

const catalog = JSON.parse(readFileSync(new URL('../skill/scripts/capabilities.json', import.meta.url), 'utf8'))

// They are read in a list after 「still needed: 」 as well as on their own rows, so each is a noun, written one way.
test('models: what the director can do is named in English with nouns, all in the same case', () => {
  const head = src('00-head.js'), names = Object.values(catalog.capabilities).map(c => c.owner?.name).filter(Boolean)
  assert.equal(names.length, 10)
  for (const n of names) {
    const en = head.match(new RegExp(`'${n}':'([^']+)'`))?.[1]
    assert.match(en || '', /^[A-Z][a-z-]+( [a-z]+)*$/, n)
    assert.doesNotMatch(en, /^(Bring|Edit|Make|Set|Turn|Use)\b/, n)
  }
})

// The host sends a service's name as the catalog has it, cut at the bracket (shortName, host/models.js).
test('models: every service whose name is written in Chinese has an English one', () => {
  const table = between(src('16-models.js'), 'const modelsWords={', 'Object.assign(en,modelsWords)')
  const names = Object.values(catalog.providers).map(p => p.short || p.name.split('（')[0].trim()).filter(n => /\p{Script=Han}/u.test(n))
  assert.ok(names.includes('火山方舟'))
  for (const n of names) assert.match(table, new RegExp(`'${n}':'[^'\\p{Script=Han}]+'`, 'u'), n)
})

// Esc and × close every panel of this line the same way.
test('panels: story, camera and compare each carry a × of their own', () => {
  assert.match(src('35-story.js'), /close&&tool\('close','关闭',close/)
  assert.match(src('35-story.js'), /h\(StoryEsc,\{from:me,close/)
  assert.match(src('52-recam.js'), /btn\(icon\('close'\),leave,'cb-tool cb-recam-x'/)
  assert.match(src('60-compare.js'), /close&&btn\(icon\('close'\),close,'cb-tool cb-compare-x'/)
})

// 80-css.js names its style sheet CSS, which hides the browser's own CSS object from every file of the client.
test('client: nothing calls the browser\'s CSS object, which a constant of ours hides', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.js'))) assert.doesNotMatch(src(f), /(?<!window\.)\bCSS\.(escape|supports)\(/, f)
})

// A key that is filled in is not a key that works: the tick waits for the service's own answer (review/trial-again.md).
test('models: no tick while the service a film needs has refused the key or could not be asked', () => {
  const { modelsChecklist, modelsTitle } = title()
  const list = tested => modelsChecklist({ ready: true, providers: [{ id: 'mopass', name: 'Mopass', tested }],
    abilities: [{ ...need('img.gen', '出图', 'ok'), via: 'mopass' }] })
  assert.equal(modelsTitle(list({ ok: true, say: '密钥能用。' })), '可以出片了')
  assert.equal(modelsTitle(list(null)), '可以出片了')
  const no = list({ ok: false, say: '对方没接受这把密钥，请检查密钥和权限。' }), soft = list({ ok: false, say: '对方暂时没法确认，请稍后再试。' })
  assert.equal(modelsTitle(no), 'Mopass 的密钥没通过，先换一把')
  assert.equal(no.doubt.hard, true)
  assert.equal(modelsTitle(soft), '都填好了，还没确认能不能用')
  assert.equal(soft.doubt.hard, false)
  // A service nothing he needs goes through says nothing here.
  assert.equal(modelsChecklist({ ready: true, providers: [{ id: 'openai', name: 'OpenAI', tested: { ok: false, say: 'x' } }],
    abilities: [{ ...need('img.gen', '出图', 'ok'), via: 'mopass' }] }).doubt, null)
})

test('models: the panel and 怎么用 both drop the tick then', async () => {
  const board = say => ({ ready: true, local: [], abilities: [{ ...need('img.gen', '出图', 'ok'), via: 'openai' }],
    providers: [{ id: 'openai', name: 'OpenAI', gives: ['img.gen'], where: '', checks: true, tested: say ? { ok: false, say } : null, keys: [] }] })
  const { modelsChecklist } = title()
  for (const [say, words] of [['对方没接受这把密钥，请检查密钥和权限。', 'OpenAI 的密钥没通过'], ['对方暂时没法确认，请稍后再试。', '还没确认能不能用']]) {
    const page = mountClient({ answers: { models: board(say) } })
    assert.match((await page.show('ModelsVerdict', { list: modelsChecklist(board(say)), focus: null, fill() {} })).text, new RegExp(words))
    const guide = (await page.show('Guide', { close() {}, models() {}, start() {} })).text
    assert.match(guide, new RegExp(words))
    assert.doesNotMatch(guide, /可以出片了/)
  }
})
