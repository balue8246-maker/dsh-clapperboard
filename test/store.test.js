import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createStore, defaultFilmsRoot } from '../host/store.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, TINY_JPEG_B64 } from './helpers.js'

async function setupStore(t) {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  return { dir, store }
}

test('store: default filmsRoot is ~/Clapperboard', () => {
  assert.equal(defaultFilmsRoot(), join(homedir(), 'Clapperboard'))
})

test('store: film create/update/read and films.json version 2', async (t) => {
  const { store } = await setupStore(t)
  const film = minimalFilm('demo', { title: 'Demo' })
  const created = await store.createFilm(film)
  assert.equal(created.film.id, 'demo')
  assert.deepEqual((await store.listFilms()).map((f) => f.id), ['demo'])
  assert.equal((await store.getFilm('nope')), null)
  assert.equal((await store.getFilm('../demo')), null)

  const updated = await store.updateFilm('demo', { title: 'Demo 2', dir: '/tmp/demo' })
  assert.equal(updated.title, 'Demo 2')
  assert.equal(updated.dir, '/tmp/demo')
  const archived = await store.updateFilm('demo', { archived: true })
  assert.equal(archived.state, 'archived')
  const active = await store.updateFilm('demo', { archived: false })
  assert.equal(active.state, 'active')
  const final = await store.updateFilm('demo', { final: 'v01', state: 'final', seen: 'v01' })
  assert.equal(final.final, 'v01')
  assert.equal(final.state, 'final')
  assert.equal(final.seen, 'v01')
  await store.updateFilm('demo', { archived: true })
  const unarchived = await store.updateFilm('demo', { archived: false })
  assert.equal(unarchived.state, 'final')

  const raw = JSON.parse(await readFile(store.filmsFile, 'utf8'))
  assert.equal(raw.version, 2)
  assert.equal(raw.films[0].id, 'demo')
})

test('store: one active owner across registration, copy, provisioning and restore', async (t) => {
  const { store } = await setupStore(t)
  const session = { id: 's1', title: '导演' }
  await store.createFilm(minimalFilm('old', { session, state: 'archived' }))
  await store.createFilm(minimalFilm('current', { session }))
  await store.createFilm(minimalFilm('blank'))
  const registered = await store.createFilm(minimalFilm('other', { session }))
  assert.equal(registered.error, 'session_taken')
  assert.equal(registered.owner.id, 'current')
  let rolledBack = false
  const copied = await store.copyFilm('current', { id: 'copy', provision: async () => ({
    session, rollback: async () => { rolledBack = true },
  }) })
  assert.equal(copied.error, 'session_taken')
  assert.equal(rolledBack, true)
  assert.deepEqual(await readdir(join(store.root, 'films')), [])
  const bound = await store.touchFilm('blank', row => { row.session = session }, { expectedSession: null })
  assert.equal(bound.error, 'session_taken')
  assert.equal((await store.getFilm('blank')).session, null)
  assert.equal((await store.updateFilm('old', { archived: false })).session, null)
  assert.deepEqual((await store.listFilms()).filter(f => f.session).map(f => f.id), ['current'])
})

test('store: versions/shots atomic writes and no .tmp leftovers', async (t) => {
  const { store } = await setupStore(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  assert.equal((await store.readVersions('demo'))[0].label, 'v01')
  assert.equal((await store.readShots('demo', 'v01')).shots.length, 2)
  assert.equal(await store.readShots('demo', 'missing'), null)
  assert.deepEqual(await store.readVersions('../x'), [])

  const listFiles = async (dir) => {
    const out = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) out.push(...await listFiles(join(dir, entry.name)))
      else out.push(entry.name)
    }
    return out
  }
  const files = await listFiles(store.filmDir('demo'))
  assert.ok(files.every((name) => !name.endsWith('.tmp')), 'no .tmp files left: ' + files.join(','))
})

test('store: addNote frame/film, relative image path, followup image and delete', async (t) => {
  const { store } = await setupStore(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())

  const frame = await store.addNote('demo', {
    version: 'v01', kind: 'frame', frame: 14, comment: '这一镜糊', strokes: [[[1, 2], [3, 4]]], image: TINY_JPEG_B64,
  })
  assert.equal(frame.note.state, 'draft')
  assert.equal(frame.note.kind, 'frame')
  assert.equal(frame.note.shot.id, 'b')
  assert.equal(frame.note.shot.index, 2)
  assert.equal(frame.note.tc, '00:00+14')
  assert.equal(frame.note.image, `notes/${frame.note.id}.jpg`)
  assert.equal(await stat(join(store.filmDir('demo'), frame.note.image)).then((s) => s.size > 0), true)

  const filmNote = await store.addNote('demo', { version: 'v01', kind: 'film', comment: '片尾多停半秒' })
  assert.equal(filmNote.note.frame, undefined)
  assert.equal(filmNote.note.shot, undefined)
  assert.equal(filmNote.note.state, 'draft')

  assert.equal((await store.addNote('demo', { version: 'v01', kind: 'frame', frame: 99, comment: 'x' })).error, 'bad_frame')
  assert.equal((await store.addNote('demo', { version: 'v01', kind: 'film', comment: '  ' })).error, 'empty_note')

  const follow = await store.updateNote('demo', frame.note.id, {
    followup: { version: 'v01', frame: 16, comment: '接着还是糊', image: TINY_JPEG_B64 },
  })
  assert.equal(follow.note.state, 'draft')
  assert.equal(follow.note.thread.length, 1)
  assert.equal(follow.note.thread[0].by, 'owner')
  assert.equal(follow.note.thread[0].image, `notes/${frame.note.id}.0.jpg`)
  assert.equal(await stat(join(store.filmDir('demo'), follow.note.thread[0].image)).then((s) => s.size > 0), true)

  const passed = await store.updateNote('demo', frame.note.id, { pass: true })
  assert.equal(passed.error, 'stale')

  const deleted = await store.updateNote('demo', filmNote.note.id, { delete: true })
  assert.equal(deleted.deleted, filmNote.note.id)
  assert.equal((await store.readNotes('demo')).length, 1)
})

test('store: writes to one film are serialized under concurrency', async (t) => {
  const { store } = await setupStore(t)
  await store.createFilm(minimalFilm('demo'))
  await store.writeVersions('demo', [minimalVersion('v01')])
  await store.writeShots('demo', 'v01', minimalShots())
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    store.addNote('demo', { version: 'v01', kind: 'film', comment: `note ${i}` })))
  assert.equal(results.every((r) => r.note), true)
  const notes = await store.readNotes('demo')
  assert.equal(notes.length, 20)
  assert.deepEqual(new Set(notes.map((n) => n.id)).size, 20)
  assert.deepEqual(new Set(notes.map((n) => n.comment)).size, 20)
})

test('store: archivedAt is recorded on delete and cleared on restore; deleted films do not own a session', async (t) => {
  const { store } = await setupStore(t)
  await store.createFilm(minimalFilm('demo', { session: { id: 's1', title: '导演' } }))
  const archived = await store.updateFilm('demo', { archived: true })
  assert.equal(archived.state, 'archived')
  assert.equal(typeof archived.archivedAt, 'string')
  assert.ok(!Number.isNaN(Date.parse(archived.archivedAt)))
  assert.equal(await store.sessionOwner('s1', ''), null)

  const restored = await store.updateFilm('demo', { archived: false })
  assert.equal(restored.state, 'active')
  assert.equal(Object.prototype.hasOwnProperty.call(restored, 'archivedAt'), false)
  assert.equal((await store.sessionOwner('s1', '')).id, 'demo')
})

test('store: copyFilm carries latest version to a staged film dir; purgeFilm deletes only deleted films', async (t) => {
  const { store } = await setupStore(t)
  await store.createFilm(minimalFilm('src', { title: '源片' }))
  await store.writeVersions('src', [
    minimalVersion('v01'),
    minimalVersion('v02', {
      say: '留着', decide: [{ id: 'q1', q: '选哪个' }],
      changed: [{ say: '改过', shots: ['a'] }], open: [{ say: '还开着', shots: ['b'] }],
    }),
  ])
  await store.writeShots('src', 'v02', minimalShots())
  await mkdir(join(store.filmDir('src'), 'media'), { recursive: true })
  await writeFile(store.mediaPath('src', 'v02'), 'video-bytes')

  const copied = await store.copyFilm('src')
  assert.equal(copied.error, undefined)
  const film = copied.film
  assert.equal(film.title, '源片 2')
  assert.equal(film.state, 'active')
  assert.equal(film.copiedFrom.film, 'src')
  assert.equal(film.copiedFrom.version, 'v02')
  const versions = await store.readVersions(film.id)
  assert.equal(versions.length, 1)
  assert.equal(versions[0].label, 'v02')
  assert.equal(versions[0].say, '留着')
  assert.deepEqual(versions[0].decide, [])
  assert.deepEqual(versions[0].changed, [])
  assert.deepEqual(versions[0].open, [])
  assert.equal(existsSync(store.mediaPath(film.id, 'v02')), true)
  assert.deepEqual(await store.readNotes(film.id), [])

  assert.deepEqual(await store.purgeFilm(film.id), { error: 'not_deleted' })
  assert.equal(existsSync(store.filmDir(film.id)), true)
  await store.updateFilm(film.id, { archived: true })
  assert.deepEqual(await store.purgeFilm(film.id), { purged: true, session: null })
  assert.equal(await store.getFilm(film.id), null)
  assert.equal(existsSync(store.filmDir(film.id)), false)
  assert.equal(existsSync(store.filmDir('src')), true)
})
