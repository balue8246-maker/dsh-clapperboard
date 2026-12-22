import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The circle's way from the mouse to the film's own pixels: what is stored must be the spot he put the pen on, whatever the
// window's size, and the kept picture must show the same thing under the ring as the screen did.
const ink = readFileSync(new URL('../client/src/50-ink.js', import.meta.url), 'utf8')

function pen(size, rect) {
  const code = ink.slice(ink.indexOf('function Ink('), ink.indexOf('// Writing on the picture'))
  let kept
  const svg = new Function('useState', 'useRef', 'h', 'limit', 'inked', 'Sparks', code + ';return Ink')(
    (x) => [x, () => {}], () => ({}), (tag, props) => ({ tag, props }), (n, a, b) => Math.min(b, Math.max(a, n)), () => null, null,
  )({ size, lines: [], stroke: (points) => { kept = points } })
  assert.equal(svg.props.viewBox, `0 0 ${size[0]} ${size[1]}`)
  const at = ([clientX, clientY]) => ({ button: 0, pointerId: 1, clientX, clientY, currentTarget: { setPointerCapture() {}, getBoundingClientRect: () => rect } })
  return (points) => {
    svg.props.onPointerDown(at(points[0]))
    points.slice(1).forEach((p) => svg.props.onPointerMove(at(p)))
    svg.props.onPointerUp()
    return kept
  }
}

function kept(size, [videoWidth, videoHeight], lines = []) {
  const drawn = [], canvas = {
    getContext: () => ({ drawImage: (_, ...box) => drawn.push(box), stroke() {} }),
    toDataURL: () => 'data:image/jpeg;base64,',
  }
  const old = [globalThis.document, globalThis.Path2D]
  globalThis.document = { createElement: () => canvas }
  globalThis.Path2D = class {}
  try {
    const capture = new Function('INK_W', 'INK', 'pathOf', ink.slice(0, ink.indexOf('// Centre')) + ';return capture')(6, 'red', () => '')
    const note = capture({ readyState: 4, videoWidth, videoHeight }, { label: 'v1', size }, 7, lines, '亮一点')
    return { note, canvas: [canvas.width, canvas.height], box: drawn[0] }
  } finally {
    [globalThis.document, globalThis.Path2D] = old
  }
}

// [film size, the picture's box on the page]
const windows = {
  '横屏': [[1280, 720], { left: 392, top: 135.9, width: 707, height: 397.7 }],
  '竖屏': [[720, 1280], { left: 599.9, top: 76, width: 291.1, height: 517.5 }],
  '小窗口': [[1920, 1080], { left: 168, top: 121.2, width: 496, height: 279 }],
}
for (const [name, [size, rect]] of Object.entries(windows)) {
  test(`${name}：圈在哪里，存下的就是画面上的哪里`, () => {
    const [w, h] = size, spot = [w * 0.7, h * 0.3]
    const page = ([x, y]) => [rect.left + x / w * rect.width, rect.top + y / h * rect.height]
    const line = pen(size, rect)([[0, 0], [40, 0], [40, 40], [0, 40]].map(([x, y]) => page([spot[0] + x, spot[1] + y])))
    const { note, canvas } = kept(size, size, [line])
    assert.deepEqual(canvas, size)
    note.strokes[0].forEach(([x, y], i) => {
      const [dx, dy] = [[0, 0], [40, 0], [40, 40], [0, 40]][i]
      assert.ok(Math.abs(x - spot[0] - dx) <= 1 && Math.abs(y - spot[1] - dy) <= 1, `${x},${y}`)
    })
  })
}

test('画出画面边的笔停在边上', () => {
  const [size, rect] = windows['横屏']
  assert.deepEqual(pen(size, rect)([[rect.left + 10, rect.top + 10], [0, 0], [5000, 5000]]).slice(1), [[0, 0], [1280, 720]])
})

test('存下的图和屏幕上看到的一样：形状不同的片子两边留黑，不拉伸', () => {
  assert.deepEqual(kept([1280, 720], [1280, 720]).box, [0, 0, 1280, 720])
  assert.deepEqual(kept([1920, 1080], [1280, 720]).box, [0, 0, 1920, 1080]) // a smaller share cut of the same shape
  assert.deepEqual(kept([1920, 1080], [1280, 718]).box, [0, 1.5, 1920, 1077])
  const [x, y, w, h] = kept([1920, 1080], [720, 1280]).box
  assert.deepEqual([x, y, w, h], [656.25, 0, 607.5, 1080])
  assert.deepEqual(kept(undefined, [720, 1280]).canvas, [1920, 1080]) // the viewer's own fallback: rings and picture share one space
})
