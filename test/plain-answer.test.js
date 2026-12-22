import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { createRouteHandlers } from '../host/routes.js'
import { minimalFilm, minimalShots, minimalVersion, tempDir } from './helpers.js'

const RAW = '去掉电线杆这一步没跑通：出图通道报「gpt-image-test 模型不支持当前 ChatGPT 账号」。'

test('every way a note reaches the page gives the plain sentence; the stored reply keeps the raw one', async (t) => {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const handlers = createRouteHandlers({ store, getController: () => null })
  const call = async (method, path, body) => {
    const handler = handlers.find((item) => item.path === path.split('?')[0] && item.methods.includes(method))
    const response = await handler.fetch(new Request('http://local' + path, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }))
    const text = await response.text()
    assert.equal(response.status, 200, text)
    return text
  }
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const { note } = await store.addNote('demo', { kind: 'film', version: 'v01', comment: '去掉电线杆' })
  await store.writeNotes('demo', [{ ...note, state: 'sent' }])
  await store.answerNote('demo', note.id, { verdict: 'not_fixed', text: RAW })
  const [answered] = await store.readNotes('demo')
  assert.equal(answered.answer.text, RAW)

  const read = await call('GET', '/api/clapperboard.film?id=demo')
  const written = await call('POST', '/api/clapperboard.note.update', { film: 'demo', note: note.id, followup: '那先这样' })
  for (const text of [read, written]) {
    assert.doesNotMatch(text, /gpt-|ChatGPT/)
    assert.match(text, /出图现在用不了，这一处还没改成。/)
  }
  assert.match(JSON.stringify(await store.readNotes('demo')), /gpt-image-test/)
})
