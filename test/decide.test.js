import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { publishDelivery } from '../host/publish.js'
import { createRouteHandlers } from '../host/routes.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo, TINY_JPEG_B64 } from './helpers.js'

function call(handlers, path, { method = 'GET', body, query } = {}) {
  const search = query ? '?' + new URLSearchParams(query).toString() : ''
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const handler = handlers.find((item) => item.path === path && item.methods.includes(method))
  assert.ok(handler, `route ${method} ${path}`)
  return handler.fetch(new Request(`http://local${path}${search}`, init))
}

async function fixture(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const video = makeVideo(join(work, 'video.mp4'), { color: 'red', frames: 24 })
  const timeline = join(work, 'timeline.json')
  await writeFile(timeline, JSON.stringify({ fps: 24, frames: 24, size: [64, 36], shots: minimalShots().shots }))
  const preview = join(work, 'preview.jpg')
  await writeFile(preview, Buffer.from(TINY_JPEG_B64, 'base64'))
  await store.createFilm(minimalFilm('demo', { title: 'Demo', session: { id: 's1', title: '导演' } }))
  const handlers = createRouteHandlers({ store, getController: () => null })
  let seq = 0
  async function delivery(overrides = {}) {
    const path = join(work, `delivery-${++seq}.json`)
    await writeFile(path, JSON.stringify({
      film: 'demo', label: 'v01', video, timeline, say: '', changed: [], open: [],
      decide: [], gates: [], answers: [], ...overrides,
    }))
    return path
  }
  return { dir, store, work, video, timeline, preview, handlers, delivery }
}

const q = (preview, extra = {}) => ({
  id: 'd1',
  q: '这一镜该选哪张',
  options: [
    { label: 'A', image: preview },
    { label: 'B', image: preview },
  ],
  assume: 0,
  ...extra,
})

test('decide publish: rejects 1 option, option without visual, assume out of range; errors name the question and how to fix', async (t) => {
  const { store, preview, delivery } = await fixture(t)

  const oneOption = await publishDelivery(store, 'demo', await delivery({
    decide: [{ id: 'd1', q: '只有一张的选项', options: [{ label: 'A', image: preview }], assume: 0 }],
  }))
  assert.equal(oneOption.error, 'bad_decide')
  assert.ok(oneOption.message.includes('只有一张的选项'))
  assert.ok(oneOption.message.includes('2 到 4 个选项'))
  assert.ok(oneOption.message.includes('补到 2 个'))

  const noVisual = await publishDelivery(store, 'demo', await delivery({
    decide: [{
      id: 'd1', q: '哪一张没有画面', assume: 0,
      options: [{ label: 'A', image: preview }, { label: 'B' }],
    }],
  }))
  assert.equal(noVisual.error, 'bad_decide')
  assert.ok(noVisual.message.includes('哪一张没有画面'))
  assert.ok(noVisual.message.includes('没有画面'))
  assert.ok(noVisual.message.includes('image'))

  const badAssume = await publishDelivery(store, 'demo', await delivery({
    decide: [q(preview, { q: '建议下标越界的问题', assume: 2 })],
  }))
  assert.equal(badAssume.error, 'bad_decide')
  assert.ok(badAssume.message.includes('建议下标越界的问题'))
  assert.ok(badAssume.message.includes('assume=2'))
  assert.ok(badAssume.message.includes('0 到 1'))

  const missingAssume = await publishDelivery(store, 'demo', await delivery({
    decide: [{ id: 'd1', q: '没写建议的问题', options: [{ label: 'A', image: preview }, { label: 'B', image: preview }] }],
  }))
  assert.equal(missingAssume.error, 'bad_decide')
  assert.ok(missingAssume.message.includes('没写建议的问题'))
  assert.ok(missingAssume.message.includes('没写 assume'))

  assert.equal((await store.readVersions('demo')).length, 0)
})

test('decide publish: accepts 2-4 options with images, videos or shot refs; stores assume and blocking (default false)', async (t) => {
  const { store, video, preview, delivery, handlers } = await fixture(t)
  const ok = await publishDelivery(store, 'demo', await delivery({
    label: 'v01',
    decide: [
      q(preview, {
        id: 'd1', q: '四张图选一张', assume: 3, blocking: true,
        options: [
          { label: '图 A', image: preview },
          { label: '图 B', image: preview },
          { label: '视频 C', video },
          { label: '镜头 D', shot: 'b' },
        ],
      }),
      q(preview, { id: 'd2', q: '两张图', assume: 1 }),
    ],
  }))
  assert.equal(ok.error, undefined)
  const version = (await store.readVersions('demo')).find((v) => v.label === 'v01')
  assert.equal(version.decide[0].assume, 3)
  assert.equal(version.decide[0].blocking, true)
  assert.deepEqual(version.decide[0].options.map((o) => o.label), ['图 A', '图 B', '视频 C', '镜头 D'])
  assert.equal(version.decide[0].options[2].hasVideo, true)
  assert.ok(version.decide[0].options[2].video.startsWith('decide/v01/'))
  assert.equal(version.decide[0].options[3].hasImage, false)
  assert.equal(version.decide[0].options[3].shot, 'b')
  assert.equal(version.decide[0].options[3].version, 'v01')
  assert.equal(version.decide[1].assume, 1)
  assert.equal(version.decide[1].blocking, false)

  const media = await call(handlers, '/api/clapperboard.decide.media', {
    query: { film: 'demo', label: 'v01', id: 'd1', n: '2' },
  })
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'video/mp4')
})

test('decide film route: each question carries assume/blocking/assumed; old data defaults to assume null blocking true', async (t) => {
  const { store, handlers } = await fixture(t)
  await store.writeVersions('demo', [
    minimalVersion('v01', {
      decide: [
        { id: 'old', q: '旧问题', options: ['a', 'b'] },
      ],
    }),
    minimalVersion('v02', {
      decide: [
        { id: 'nb', q: '不挡的建议题', options: [{ label: 'A', hasImage: false }, { label: 'B', hasImage: false }], assume: 1, blocking: false },
        { id: 'blk', q: '挡流程的题', options: [{ label: 'A', hasImage: false }, { label: 'B', hasImage: false }], assume: 0, blocking: true },
      ],
    }),
  ])
  const res = await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })
  assert.equal(res.status, 200)
  const body = await res.json()
  const [{optionIds,...oldQ}] = body.versions[0].decide
  assert.equal(new Set(optionIds).size,2)
  assert.deepEqual(oldQ, { id: 'old', q: '旧问题', options: ['a', 'b'], assume: null, blocking: true, assumed: false, kind: 'ask', at: null })
  const [nbQ, blkQ] = body.versions[1].decide
  assert.equal(nbQ.assume, 1)
  assert.equal(nbQ.blocking, false)
  assert.equal(nbQ.assumed, true)
  assert.equal(blkQ.assume, 0)
  assert.equal(blkQ.blocking, true)
  assert.equal(blkQ.assumed, false)
  assert.equal(body.film.counts.decide, 1)
  assert.equal(body.film.counts.assumed, 1)

  // Answering an assumed question through the existing decide route creates a decision note and clears assumed.
  const answered = await call(handlers, '/api/clapperboard.decide', {
    method: 'POST', body: { film: 'demo', version: 'v02', id: 'nb', answer: 'A' },
  })
  assert.equal(answered.status, 200)
  const note = (await answered.json()).note
  assert.equal(note.kind, 'decision')
  assert.equal(note.state, 'draft')
  assert.deepEqual(note.decision, { version: 'v02', id: 'nb', answer: 'A' })
  const after = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  const nbAfter = after.versions[1].decide.find((item) => item.id === 'nb')
  assert.equal(nbAfter.assumed, false)
  assert.equal(after.film.counts.assumed, 0)
  assert.equal(after.film.counts.decide, 1)
})

test('decide counts: answered/unanswered x blocking/non-blocking four cases; waiting follows', async (t) => {
  const { store, handlers } = await fixture(t)
  await store.writeVersions('demo', [minimalVersion('v01', {
    decide: [
      { id: 'd1', q: 'blocking unanswered', options: [], assume: 0, blocking: true },
      { id: 'd2', q: 'blocking answered', options: [], assume: 0, blocking: true },
      { id: 'd3', q: 'assumed unanswered', options: [], assume: 0, blocking: false },
      { id: 'd4', q: 'assumed answered', options: [], assume: 0, blocking: false },
    ],
  })])
  await store.writeNotes('demo', [
    { id: 'n2', film: 'demo', version: 'v01', kind: 'decision', state: 'draft', comment: 'a', decision: { version: 'v01', id: 'd2', answer: 'a' } },
    { id: 'n4', film: 'demo', version: 'v01', kind: 'decision', state: 'draft', comment: 'b', decision: { version: 'v01', id: 'd4', answer: 'b' } },
  ])
  const body = await (await call(handlers, '/api/clapperboard.film', { query: { id: 'demo' } })).json()
  assert.equal(body.film.counts.decide, 1)
  assert.equal(body.film.counts.assumed, 1)
  assert.equal(body.film.counts.waiting, 1)
  const byId = Object.fromEntries(body.versions[0].decide.map((item) => [item.id, item]))
  assert.equal(byId.d1.assumed, false)
  assert.equal(byId.d2.assumed, false)
  assert.equal(byId.d3.assumed, true)
  assert.equal(byId.d4.assumed, false)

  const films = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(films.films[0].counts.decide, 1)
  assert.equal(films.films[0].counts.assumed, 1)
  assert.equal(films.films[0].counts.waiting, 1)

  // An old version without assume/blocking keeps blocking semantics.
  await store.writeVersions('demo', [minimalVersion('v02', {
    decide: [{ id: 'old', q: '旧问题', options: ['a', 'b'] }],
  })])
  const oldBody = await (await call(handlers, '/api/clapperboard.films')).json()
  assert.equal(oldBody.films[0].counts.decide, 1)
  assert.equal(oldBody.films[0].counts.assumed, 0)
  assert.equal(oldBody.films[0].counts.waiting, 1)
})
