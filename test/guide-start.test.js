import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The first screen, rendered with stand-ins for React and the models list: which button is the solid one.
const text = await readFile(new URL('../client/src/17-guide.js', import.meta.url), 'utf8')
const from = text.indexOf('    function directorLacks('), to = text.indexOf("    // An empty film's stage says", from)
assert.ok(from >= 0 && to > from)
function screen(list, props = {}) {
  const buttons = [], said = [], pressed = []
  const h = (tag, p, ...kids) => { said.push(...kids.flat().filter((k) => typeof k === 'string')); return { tag, ...p } }
  const env = { t: String, here: String, h, group: (...k) => k, div: (c, ...k) => h('div', { className: c }, ...k), span: (c, ...k) => h('span', { className: c }, ...k), icon() {}, STYLES: [],
    btn: (label, onClick, className) => { buttons.push({ label, onClick, className }) }, useRef: () => ({}), useState: (v) => [v, () => {}], useEffect() {}, useEsc() {},
    useModels: () => ({ list }), modelsNames: () => '出图、让图片动起来', modelsWord: String, modelsMark: (kind) => { said.push('mark:' + kind) }, modelsSure: () => 'ok', modelsTitle: () => '可以出片了', modelsPut() {}, modelsLoad() {},
    tipHub: { state: { seen: [] } }, firstTimeAgain() {}, guideSay() {}, guideMake() {}, guideMark() {} }
  const Guide = new Function(...Object.keys(env), text.slice(from, to) + '\nreturn Guide')(...Object.values(env))
  Guide({ close() {}, auto: true, has: false, models: () => pressed.push('models'), start: () => pressed.push('start'), ...props })
  return { buttons, said: said.join('|'), pressed, solid: buttons.filter((b) => String(b.className).split(' ').includes('cb-first-main')).map((b) => b.label) }
}

test('first screen: starting a film is the one solid button, whether or not anything is still to be set up', () => {
  for (const list of [{ ready: true }, { ready: false, lack: 2 }, { ready: false, unsupported: '这台电脑用不了' }, undefined]) assert.deepEqual(screen(list).solid, ['开第一部片'])
  assert.deepEqual(screen({ ready: false, lack: 1 }, { has: true, auto: false }).solid, ['开一部新片'])
})

test('first screen: what is missing is said for what it is needed for, without an alarm, and 去配置 still goes there', () => {
  const s = screen({ ready: false, lack: 2 })
  assert.match(s.said, /要 AI 导演出画面，还差：出图、让图片动起来/)
  assert.doesNotMatch(s.said, /mark:denied/)
  s.buttons.find((b) => b.label === '去配置').onClick()
  assert.deepEqual(s.pressed, ['models'])
  assert.match(screen({ ready: false, unsupported: '这台电脑用不了' }).said, /mark:denied/)
})

// The empty film's line, with the same stand-ins; `turn` is what the director's side has to say, if anything.
function line(list, { need, turn = {} } = {}) {
  const at = text.indexOf('    function VoidSay('), end = text.indexOf('\n    }\n', at) + 7, said = [], opened = []
  assert.ok(at >= 0 && end > at)
  const keep = (...kids) => said.push(...kids.flat().filter((k) => typeof k === 'string'))
  const env = { t: String, here: String, h: (tag, p, ...kids) => keep(...kids), group: (...k) => k, div: (c, ...k) => keep(...k), span: (c, ...k) => keep(...k), icon() {},
    btn: (label, run) => { said.push(label); if (label === '去配置') run() }, useModels: () => ({ list }), useTurn: () => turn, sidOf: () => 'sid', turnToComposer() {}, budgetActs: () => ({}),
    firstRun: { open: (x) => opened.push(x) }, modelsNames: () => list?.lack ? '出图、让图片动起来' : '', modelsTitle: () => '这台电脑用不了' }
  new Function(...Object.keys(env), text.slice(from, text.indexOf('    // One sentence, three pictures', from)) + text.slice(at, end) + '\nreturn VoidSay')(...Object.values(env))({ film: {}, need })
  return { said: said.join('|'), opened }
}

test('an empty film: what is missing is said as the first screen says it, never as if no film could be made', () => {
  const s = line({ ready: false, lack: 2 })
  assert.match(s.said, /要 AI 导演出画面，还差：出图、让图片动起来/)
  assert.doesNotMatch(s.said, /不能出片/)
  assert.deepEqual(s.opened, ['models'])
  assert.equal(line({ ready: false, lack: 2 }, { need: false }).said, '')
  assert.equal(line({ ready: true, lack: 0 }).said, '')
  assert.match(line({ ready: false, lack: 0, unsupported: '这一版只支持 Mac。' }).said, /这台电脑用不了\|看原因/)
})
