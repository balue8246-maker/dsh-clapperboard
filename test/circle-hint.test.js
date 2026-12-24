import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createTools } from '../host/tools.js'
import { minimalFilm, minimalShots, minimalVersion, tempDir, TINY_JPEG_B64 } from './helpers.js'

test('notes list: circled notes send the director to the way that changes only the circle, once, and nothing else does', async (t) => {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const tool = createTools({ store, getController: () => null }).find((item) => item.name === 'clapperboard_notes')
  const list = async () => (await tool.execute({ action: 'list', film: 'demo' })).text
  const add = async (note) => (await store.addNote('demo', { version: 'v01', ...note })).note
  const send = async () => store.writeNotes('demo', (await store.readNotes('demo')).map((note) => ({ ...note, state: 'sent', sentAt: new Date().toISOString() })))

  await add({ kind: 'film', comment: '整片说一句' })
  await send()
  assert.doesNotMatch(await list(), /圈过的/)

  const circle = { kind: 'frame', frame: 4, image: TINY_JPEG_B64, strokes: [[[0.2, 0.2], [0.4, 0.2], [0.4, 0.4]]] }
  const one = await add({ ...circle, comment: '外套换成红色' }), two = await add({ ...circle, frame: 9, comment: '杯子拿掉' })
  await send()
  const text = await list()
  assert.equal(text.match(/圈过的/g).length, 1)
  const hint = text.split('\n').find((line) => line.startsWith('圈过的'))
  assert.ok(hint.includes(one.id) && hint.includes(two.id), hint)
  assert.match(hint, /只改圈里，别处不动/)
  assert.match(hint, /没配能改视频的模型.*整镜重拍/)   // and what to do when no model here can edit a video
  const path = hint.match(/\/\S+\/references\/circle\.md/)?.[0]
  assert.ok(path && existsSync(path), hint)
})
