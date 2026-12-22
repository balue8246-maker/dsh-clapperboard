import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { buildFilmRow, buildFilmRows, viewCacheSize } from '../host/views.js'
import { tempDir } from './helpers.js'

const T0 = '2026-12-01T09:00:00.000Z'
const LATER = '2026-12-01T10:00:00.000Z'

function version(label, extra = {}) {
  return {
    label,
    at: LATER,
    video: null,
    source: { path: null, size: null, mtime: null, sha256: null },
    fps: 24,
    frames: 240,
    size: [64, 36],
    shotCount: 2,
    say: '',
    changed: [],
    open: [],
    decide: [],
    gates: [],
    ...extra,
  }
}

function note(id, extra = {}) {
  return {
    id,
    version: 'v01',
    kind: 'text',
    comment: `意见 ${id}`,
    shot: { id: 'a', index: 0 },
    state: 'review',
    created: T0,
    ...extra,
  }
}

function makeController() {
  return {
    states: {
      s1: { running: false, pendingInput: [{ role: 'owner', text: '等你回话' }] },
      s2: { running: true, pendingInput: [] },
    },
    stateCalls: 0,
    async state({ sessionId }) {
      this.stateCalls++
      return this.states[sessionId] || { running: false, pendingInput: [] }
    },
  }
}

const filmA = {
  id: 'film-a',
  title: '片 A',
  dir: '',
  session: { id: 's1', title: '导演一' },
  state: 'active',
  seen: 'v01',
  lampQuiet: false,
  created: T0,
  updated: T0,
}

const filmB = {
  id: 'film-b',
  title: '片 B',
  dir: '',
  session: { id: 's2', title: '导演二' },
  state: 'active',
  seen: 'v01',
  lampQuiet: true,
  created: T0,
  updated: T0,
}

const filmC = {
  id: 'film-c',
  title: '片 C',
  dir: '',
  session: null,
  state: 'archived',
  created: T0,
  updated: T0,
}

async function seed(t) {
  const dir = await tempDir(t, 'cb-eff-counts-')
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const ctl = makeController()
  for (const film of [filmA, filmB, filmC]) await store.createFilm(film)

  // film-a: one version, ack'd changed/open items, answers, seen items, live status.
  const changedA = [
    { say: '改一', shots: ['a'] },
    { say: '改二', shots: ['b'] },
    { say: '改三', shots: ['a', 'b'] },
  ]
  const openA = [
    { say: '留一', shots: ['a'] },
    { say: '留二', shots: ['b'] },
  ]
  const decideA = [
    { id: 'q1', q: '要定吗？', kind: 'ask', blocking: true, created: T0 },
    { id: 'q2', q: '可选的问题', kind: 'ask', blocking: false, created: T0 },
    { id: 'q3', q: '撤回的问题', kind: 'ask', blocking: true, withdrawn: true, created: T0 },
    { id: 'q4', q: '试试这个主意', kind: 'idea', blocking: false, assume: 0, options: [{ label: '现在这样' }, { label: '导演想这样' }], created: T0 },
    { id: 'q5', q: '这个转场保留吗？', kind: 'ask', blocking: true, created: T0 },
  ]
  await store.writeVersions('film-a', [version('v01', { changed: changedA, open: openA, decide: decideA })])
  await store.writeNotes('film-a', [
    note('n1', { state: 'draft' }),
    note('n2', { state: 'sent' }),
    note('n3', { state: 'review' }),
    note('n4', { state: 'passed' }),
    note('n5', { kind: 'decision', state: 'review', decision: { version: 'v01', id: 'q1', answer: '1' }, decisionAt: '2026-12-01T09:20:00.000Z' }),
    note('n6', { state: 'review', answer: { version: 'v01', text: '已改好', at: '2026-12-01T09:30:00.000Z', shots: ['a'] }, image: 'images/now.jpg' }),
    note('n7', { state: 'passed', answer: { version: 'v01', text: '也改好了', at: '2026-12-01T09:31:00.000Z', shots: ['a'] } }),
  ])
  await writeFile(join(store.filmDir('film-a'), 'acks.json'), JSON.stringify({
    acks: [
      { version: 'v01', kind: 'changed', index: 0, say: changedA[0].say, shots: changedA[0].shots, state: 'ok', at: T0 },
      { version: 'v01', kind: 'changed', index: 2, say: changedA[2].say, shots: changedA[2].shots, state: 'noted', at: T0 },
      { version: 'v01', kind: 'open', index: 0, say: openA[0].say, shots: openA[0].shots, state: 'ok', at: T0 },
    ],
  }, null, 2) + '\n')
  await writeFile(join(store.filmDir('film-a'), 'inbox.json'), JSON.stringify({
    seen: ['v01:changed:v01:2', 'v01:note:n6@2026-12-01T09:30:00.000Z'],
    ignored: 0,
  }, null, 2) + '\n')
  await writeFile(join(store.filmDir('film-a'), 'status.json'), JSON.stringify({
    doing: '正在改第 2 镜', since: '2099-01-01T00:00:00.000Z', eta: 60,
  }, null, 2) + '\n')

  // film-b: two versions, no acks file, no status file, ignored=1.
  await store.writeVersions('film-b', [
    version('v01', { say: '第一版' }),
    version('v02', {
      say: '第二版',
      at: '2026-12-02T00:00:00.000Z',
      changed: [{ say: 'B改一', shots: ['a'] }, { say: 'B改二', shots: ['b'] }],
      open: [{ say: 'B留一', shots: ['a'] }],
      decide: [
        { id: 'bq1', q: '要定吗', kind: 'ask', blocking: true, created: T0 },
        { id: 'bq2', q: '可选', kind: 'ask', blocking: false, created: T0 },
      ],
    }),
  ])
  await store.writeNotes('film-b', [
    note('b1', { version: 'v02', state: 'sent' }),
    note('b2', { version: 'v02', state: 'review' }),
  ])
  await writeFile(join(store.filmDir('film-b'), 'inbox.json'), JSON.stringify({ seen: [], ignored: 1 }, null, 2) + '\n')

  // film-c: archived, no versions/notes, expired status file (reads as null).
  await mkdir(store.filmDir('film-c'), { recursive: true })
  await writeFile(join(store.filmDir('film-c'), 'status.json'), JSON.stringify({
    doing: '很久以前的事', since: '2020-01-01T00:00:00.000Z', eta: 10,
  }, null, 2) + '\n')

  return { dir, store, ctl }
}

/** The original, uncached computation: explicit versions/notes take buildFilmRow's direct path. */
async function directRows(store, ctl, films) {
  const rows = []
  for (const film of films) {
    const versions = await store.readVersions(film.id)
    const notes = await store.readNotes(film.id)
    rows.push(await buildFilmRow(store, ctl, film, versions, notes))
  }
  return rows
}

async function assertMatchesDirect(store, ctl, films, rows) {
  assert.equal(rows.length, films.length)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const expected = await directRows(store, ctl, films)
  for (const row of expected) {
    assert.deepEqual(byId.get(row.id), row, `row ${row.id} equals the uncached computation`)
  }
}

async function listAndBuild(store, ctl) {
  const films = await store.listFilms()
  const rows = await buildFilmRows(store, ctl, films)
  return { films, rows }
}

test('eff-counts: cached rows equal the uncached computation field by field; repeated rounds reuse them', async (t) => {
  const { store, ctl } = await seed(t)

  const first = await listAndBuild(store, ctl)
  await assertMatchesDirect(store, ctl, first.films, first.rows)
  const a = first.rows.find((row) => row.id === 'film-a')
  assert.deepEqual(a.counts, {
    draft: 1, sent: 1, review: 3, passed: 2, decide: 1, assumed: 2,
    changed: 1, open: 1, waiting: 6, lamp: 4, mustNod: 1,
  })
  assert.equal(a.latest.label, 'v01')
  assert.equal(a.status.doing, '正在改第 2 镜')
  assert.equal(a.director.waiting, true)
  assert.equal(a.group, 'you')
  assert.equal(a.line, '等你看 3 · 要你定 1 · 你有 1 条没发 · 导演在等你回话')
  const b = first.rows.find((row) => row.id === 'film-b')
  assert.equal(b.director.running, true)
  assert.equal(b.status, null)
  assert.equal(b.group, 'you')
  assert.equal(b.line, '等你看 1 · 要你定 1 · v02 到了')
  const c = first.rows.find((row) => row.id === 'film-c')
  assert.equal(c.group, 'archived')
  assert.equal(c.latest, null)
  assert.equal(c.status, null)

  // Second round hits the cache; the direct oracle still matches.
  const second = await listAndBuild(store, ctl)
  assert.deepEqual(second.rows, first.rows)
  await assertMatchesDirect(store, ctl, second.films, second.rows)
  assert.equal(viewCacheSize(store), 3)

  // Callers cannot poison cached values through a returned row.
  const warmA = second.rows.find((row) => row.id === 'film-a')
  warmA.counts.lamp = 999
  warmA.latest.label = 'mutated'
  const third = await listAndBuild(store, ctl)
  assert.deepEqual(third.rows, first.rows)
  assert.equal(viewCacheSize(store), 3)
})

test('eff-counts: editing a note is reflected on the next round, even with the same size and mtime', async (t) => {
  const { store, ctl } = await seed(t)
  const warm = await listAndBuild(store, ctl)
  assert.equal(warm.rows.find((row) => row.id === 'film-a').counts.sent, 1)

  // Ordinary edit through the store: n2 sent -> review.
  const notes1 = await store.readNotes('film-a')
  notes1.find((item) => item.id === 'n2').state = 'review'
  await store.writeNotes('film-a', notes1)
  const afterEdit = await listAndBuild(store, ctl)
  const a1 = afterEdit.rows.find((row) => row.id === 'film-a')
  assert.equal(a1.counts.sent, 0)
  assert.equal(a1.counts.review, 4)
  await assertMatchesDirect(store, ctl, afterEdit.films, afterEdit.rows)

  // Same-size in-place rewrite with the old mtime restored (same inode): only ctime differs.
  const notesPath = store.notesPath('film-a')
  const fixed = 1760000000
  await utimes(notesPath, fixed, fixed)
  const before = await stat(notesPath, { bigint: true })
  await listAndBuild(store, ctl)

  const notes2 = await store.readNotes('film-a')
  notes2.find((item) => item.id === 'n3').state = 'passed' // 'review' and 'passed' are both 6 bytes
  await writeFile(notesPath, notes2.map((item) => JSON.stringify(item)).join('\n') + '\n')
  await utimes(notesPath, fixed, fixed)
  const after = await stat(notesPath, { bigint: true })
  assert.equal(after.size, before.size)
  assert.equal(after.ino, before.ino)
  assert.equal(after.mtimeNs, before.mtimeNs)
  assert.notEqual(after.ctimeNs, before.ctimeNs)

  const afterSameSize = await listAndBuild(store, ctl)
  const a2 = afterSameSize.rows.find((row) => row.id === 'film-a')
  assert.equal(a2.counts.review, 3)
  assert.equal(a2.counts.passed, 3)
  await assertMatchesDirect(store, ctl, afterSameSize.films, afterSameSize.rows)
})

test('eff-counts: adding a version updates latest and counts on the next round', async (t) => {
  const { store, ctl } = await seed(t)
  await listAndBuild(store, ctl)

  const versions = await store.readVersions('film-b')
  versions.push(version('v03', {
    say: '第三版',
    at: '2026-12-03T00:00:00.000Z',
    changed: [{ say: 'C改一', shots: ['a'] }, { say: 'C改二', shots: ['b'] }],
    open: [{ say: 'C留一', shots: ['b'] }],
    decide: [
      { id: 'bq3', q: '第三版要定吗', kind: 'ask', blocking: true, created: T0 },
      { id: 'bq4', q: '第三版可选', kind: 'ask', blocking: false, created: T0 },
    ],
  }))
  await store.writeVersions('film-b', versions)

  const next = await listAndBuild(store, ctl)
  const b = next.rows.find((row) => row.id === 'film-b')
  assert.equal(b.latest.label, 'v03')
  assert.equal(b.latest.say, '第三版')
  assert.equal(b.counts.changed, 2)
  assert.equal(b.counts.open, 1)
  assert.equal(b.counts.decide, 1)
  assert.equal(b.counts.mustNod, 1)
  assert.equal(b.group, 'you')
  assert.match(b.line, /v03 到了/)
  await assertMatchesDirect(store, ctl, next.films, next.rows)
})

test('eff-counts: acks and lamp inbox changes are picked up on the next round', async (t) => {
  const { store, ctl } = await seed(t)
  const warm = await listAndBuild(store, ctl)
  const before = warm.rows.find((row) => row.id === 'film-a')
  assert.equal(before.counts.changed, 1)
  assert.equal(before.counts.lamp, 4)

  // Ack the one unacknowledged changed item.
  const acksPath = join(store.filmDir('film-a'), 'acks.json')
  const doc = JSON.parse(await readFile(acksPath, 'utf8'))
  doc.acks.push({ version: 'v01', kind: 'changed', index: 1, say: '改二', shots: ['b'], state: 'ok', at: T0 })
  await writeFile(acksPath, JSON.stringify(doc, null, 2) + '\n')
  const afterAck = await listAndBuild(store, ctl)
  const a1 = afterAck.rows.find((row) => row.id === 'film-a')
  assert.equal(a1.counts.changed, 0)
  assert.equal(a1.counts.lamp, 3)
  await assertMatchesDirect(store, ctl, afterAck.films, afterAck.rows)

  // Mark an unread open item seen: the row is rebuilt, and the number does not move (seeing is not answering).
  const inboxPath = join(store.filmDir('film-a'), 'inbox.json')
  const inbox = JSON.parse(await readFile(inboxPath, 'utf8'))
  inbox.seen.push('v01:open:v01:1')
  await writeFile(inboxPath, JSON.stringify(inbox, null, 2) + '\n')
  const afterSeen = await listAndBuild(store, ctl)
  const a2 = afterSeen.rows.find((row) => row.id === 'film-a')
  assert.equal(a2.counts.open, 1)
  assert.equal(a2.counts.lamp, 3)
  await assertMatchesDirect(store, ctl, afterSeen.films, afterSeen.rows)
})

test('eff-counts: status content, status expiry and director state stay live', async (t) => {
  const { store, ctl } = await seed(t)
  const warm = await listAndBuild(store, ctl)
  assert.equal(warm.rows.find((row) => row.id === 'film-a').status.doing, '正在改第 2 镜')
  assert.equal(ctl.stateCalls, 2) // film-a (s1) and film-b (s2); cached counts still read state

  // New status file content shows up immediately.
  const statusPath = join(store.filmDir('film-a'), 'status.json')
  await writeFile(statusPath, JSON.stringify({ doing: '马上就好', since: '2099-01-01T00:00:00.000Z', eta: 60 }, null, 2) + '\n')
  const afterText = await listAndBuild(store, ctl)
  assert.equal(afterText.rows.find((row) => row.id === 'film-a').status.doing, '马上就好')
  await assertMatchesDirect(store, ctl, afterText.films, afterText.rows)

  // Expiry is re-evaluated on every call without rewriting the file.
  await writeFile(statusPath, JSON.stringify({
    doing: '十秒后过期', since: new Date(Date.now() - 590_000).toISOString(), eta: 0,
  }, null, 2) + '\n')
  const valid = await listAndBuild(store, ctl)
  assert.equal(valid.rows.find((row) => row.id === 'film-a').status.doing, '十秒后过期')

  const realNow = Date.now
  try {
    const future = realNow() + 20_000
    Date.now = () => future
    const expired = await listAndBuild(store, ctl)
    assert.equal(expired.rows.find((row) => row.id === 'film-a').status, null)
    await assertMatchesDirect(store, ctl, expired.films, expired.rows)
  } finally {
    Date.now = realNow
  }
  const validAgain = await listAndBuild(store, ctl)
  assert.equal(validAgain.rows.find((row) => row.id === 'film-a').status.doing, '十秒后过期')
  await assertMatchesDirect(store, ctl, validAgain.films, validAgain.rows)

  // Director state is read every round, not cached with the counts.
  const callsBefore = ctl.stateCalls
  ctl.states.s1 = { running: true, pendingInput: [] }
  const afterDirector = await listAndBuild(store, ctl)
  assert.equal(ctl.stateCalls - callsBefore, 2)
  const a = afterDirector.rows.find((row) => row.id === 'film-a')
  assert.equal(a.director.running, true)
  assert.equal(a.director.waiting, false)
  assert.equal(a.line, '等你看 3 · 要你定 1 · 你有 1 条没发')
  await assertMatchesDirect(store, ctl, afterDirector.films, afterDirector.rows)

  // Removing the status file reads as null on the next round.
  await rm(statusPath)
  const cleared = await listAndBuild(store, ctl)
  assert.equal(cleared.rows.find((row) => row.id === 'film-a').status, null)
  await assertMatchesDirect(store, ctl, cleared.films, cleared.rows)
})

test('eff-counts: deleting a film removes its row and its cache entry on the next list', async (t) => {
  const { store, ctl } = await seed(t)
  const warm = await listAndBuild(store, ctl)
  assert.equal(warm.rows.length, 3)
  assert.equal(viewCacheSize(store), 3)

  const doc = JSON.parse(await readFile(store.filmsFile, 'utf8'))
  doc.films = doc.films.filter((film) => film.id !== 'film-b')
  await store.atomicWrite(store.filmsFile, JSON.stringify(doc, null, 2) + '\n')
  await rm(store.filmDir('film-b'), { recursive: true, force: true })

  const next = await listAndBuild(store, ctl)
  assert.deepEqual(next.rows.map((row) => row.id).sort(), ['film-a', 'film-c'])
  assert.equal(viewCacheSize(store), 2)
  await assertMatchesDirect(store, ctl, next.films, next.rows)
})
