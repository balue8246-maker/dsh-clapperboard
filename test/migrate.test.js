import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { spawnSync } from 'node:child_process'
import { createRouteHandlers } from '../host/routes.js'
import { createTools } from '../host/tools.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../host/store.js'
import { migrateV1, parseProjectId, titleOfFilm } from '../host/migrate.js'
import { tempDir, minimalFilm } from './helpers.js'

const FIXTURE = fileURLToPath(new URL('../dev/fixtures/store-v1', import.meta.url))

async function fixtureStore(t) {
  const dir = await tempDir(t)
  const root = join(dir, 'store')
  await cp(FIXTURE, root, { recursive: true })
  const v04 = join(dir, 'v04.mp4')
  const alt = join(dir, 'alt.mp4')
  await writeFile(v04, 'video v04')
  await writeFile(alt, 'video v04 alt')
  const projectsFile = join(root, 'projects.json')
  const data = JSON.parse(await readFile(projectsFile, 'utf8'))
  for (const project of data.projects) {
    if (project.id === 'kite-v12') project.video = join(dir, 'missing.mp4')
    if (project.id === '60s-v04') project.video = v04
    if (project.id === '60s-v04-alt') project.video = alt
  }
  await writeFile(projectsFile, JSON.stringify(data))
  const store = createStore({ root })
  return { dir, root, store, v04, alt }
}

async function get(store, endpoint = 'films') {
  const url = new URL(`http://local/api/clapperboard.${endpoint}`)
  const routes = createRouteHandlers({ store, getController: () => null })
  const response = await routes.find((r) => r.path === url.pathname).fetch(new Request(url))
  assert.equal(response.status, 200)
  return response.json()
}

function tool(store, name) {
  return createTools({ store, getController: () => null }).find((t) => t.name === `clapperboard_${name}`)
}

function killAfterRename(root, point) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    import { dirname, join } from 'node:path'
    import { createStore } from './host/store.js'
    import { migrateV1 } from './host/migrate.js'
    const [root, point] = process.argv.slice(1)
    const rename = fs.rename
    fs.rename = async (src, dst) => {
      await rename(src, dst)
      const hit = point === 'archive' ? dirname(dst) === join(root, 'legacy-v1')
        : point === 'directory' ? dirname(dst) === join(root, 'films') : dst === join(root, 'films.json')
      if (hit) {
        process.kill(process.pid, 'SIGKILL')
      }
    }
    syncBuiltinESMExports()
    await migrateV1(createStore({ root }))
  `, root, point], { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 15000 })
  assert.equal(child.signal, 'SIGKILL', child.stderr)
}

test('R11: real index write failure leaves recoverable films even if failure report cannot be written', async (t) => {
  const { root, store, dir } = await fixtureStore(t)
  for (const name of ['films.json.tmp', 'migrate-failed.json.tmp']) await mkdir(join(root, name))
  const first = await migrateV1(store).catch((error) => ({ error }))
  assert.ok(existsSync(store.notesPath('60s')) && existsSync(store.notesPath('kite')))
  assert.deepEqual(await store.listFilms(), [])
  const initial = await get(store)
  for (const name of ['films.json.tmp', 'migrate-failed.json.tmp']) await rename(join(root, name), join(dir, name))
  const restart = createStore({ root })
  const second = await migrateV1(restart)
  assert.equal(second.migrated, true, JSON.stringify(second))
  assert.equal((await get(restart)).films.length, 2)
  assert.equal((await get(restart)).migration, undefined)
  assert.deepEqual(initial.migration.failed, first.failed)
  assert.deepEqual(first.failed.map((f) => f.name).sort(), ['60% Sunlight', 'Paper Town · The Kite'])
  assert.ok(first.failed.every((f) => f.reason === 'EISDIR'))
})

test('R11: SIGKILL after partial index before report; repaired film returns without duplicate notes', async (t) => {
  const { root, dir, store } = await fixtureStore(t)
  const path = join(root, 'kite-v12/timeline.json')
  await rename(path, join(dir, 'later'))
  killAfterRename(root, 'index')
  assert.equal(existsSync(join(root, 'migrate-failed.json')), false)
  assert.deepEqual((await store.listFilms()).map((f) => f.id), ['60s'])
  await rename(join(dir, 'later'), path)
  await migrateV1(store)
  assert.equal((await get(store)).films.length, 2)
  assert.equal((await get(store)).migration, undefined)
  assert.equal((await store.readNotes('60s')).length, 1)
})

test('R11: failed id is reserved in register; an existing same-id film is a reported conflict, never archived', async (t) => {
  const { root, dir, store } = await fixtureStore(t)
  const path = join(root, '60s-v04/timeline.json')
  await rename(path, join(dir, 'later'))
  const first = await migrateV1(store)
  assert.deepEqual((await get(store)).migration.failed, first.failed)
  const reply = await tool(store, 'film').execute({ action: 'register', id: '60s', title: 'Other' }, {})
  if (!await store.getFilm('60s')) await store.createFilm(minimalFilm('60s', { title: 'Other' }))
  await rename(join(dir, 'later'), path)
  const second = await migrateV1(store)
  assert.deepEqual(second.failed, [{ name: '60% Sunlight', reason: 'film_id_conflict' }])
  assert.deepEqual((await get(store)).migration.failed, second.failed)
  assert.equal((await store.getFilm('60s')).title, 'Other')
  assert.ok(existsSync(join(root, '60s-v04-alt/annotations.jsonl')))
  assert.equal(existsSync(join(root, 'legacy-v1')), false)
  assert.match(reply.text, /迁移/)
})

test('R11: clean and interrupted runs give identical library, images and archive; unrelated files stay put', async (t) => {
  const { root, dir, store } = await fixtureStore(t)
  await writeFile(join(root, 'unrelated'), 'keep')
  const copy = join(dir, 'copy')
  await cp(root, copy, { recursive: true })
  await migrateV1(store)
  killAfterRename(copy, 'archive')
  const restart = createStore({ root: copy })
  await migrateV1(restart)
  await migrateV1(restart)
  const snapshot = async (s) => {
    const library = []
    for (const film of await s.listFilms()) {
      library.push({ film, versions: await s.readVersions(film.id), notes: await s.readNotes(film.id) })
    }
    return JSON.stringify(library, (key, value) => ['created', 'updated', 'at'].includes(key) ? null : value)
  }
  assert.equal(await snapshot(restart), await snapshot(store))
  for (const path of ['legacy-v1/projects.json', 'legacy-v1/kite-v12/timeline.json', 'legacy-v1/60s-v04/timeline.json',
    'legacy-v1/60s-v04-alt/annotations.jsonl', 'films/60s/notes/nsample00001.jpg', 'unrelated']) {
    assert.ok((await readFile(join(copy, path))).equals(await readFile(join(root, path))))
  }
})

test('R11: retry verifies previously indexed images before archiving old data', async (t) => {
  const { root, dir, store } = await fixtureStore(t)
  const path = join(root, 'kite-v12/timeline.json')
  await rename(path, join(dir, 'later'))
  await migrateV1(store)
  await rename(join(dir, 'later'), path)
  await writeFile(join(store.filmDir('60s'), 'notes/nsample00001.jpg'), 'broken')
  const result = await migrateV1(store)
  assert.deepEqual(result.failed, [{ name: '60% Sunlight', reason: 'image_mismatch' }])
  assert.ok(existsSync(join(root, '60s-v04-alt/notes/nsample00001.jpg')))
})

test('Z12: same-name overwrite marks only mismatched renders in storage, GET film and director list', async (t) => {
  const { root, store, alt } = await fixtureStore(t)
  const path = join(root, '60s-v04-alt/annotations.jsonl')
  const original = JSON.parse(await readFile(path, 'utf8'))
  const render = async () => {
    const info = await stat(alt)
    return { bytes: info.size, mtime: info.mtime.toISOString() }
  }
  original.render = await render()
  await writeFile(path, JSON.stringify(original) + '\n')
  await writeFile(alt, 'other v04 alt') // Same size, only mtime distinguishes the replacement.
  await utimes(alt, 1700000000, 1700000000)
  const current = { ...original, id: 'current', image: null, render: await render() }
  assert.equal(original.render.bytes, current.render.bytes)
  const resized = { ...current, id: 'resized', render: { ...current.render, bytes: 1 } }
  await writeFile(path, [original, current, resized].map((n) => JSON.stringify(n)).join('\n') + '\n')
  assert.equal((await migrateV1(store)).migrated, true)
  for (const notes of [await store.readNotes('60s'), (await get(store, 'film?id=60s')).notes]) {
    assert.equal(notes[0].renderMismatch, true)
    assert.deepEqual(notes[0].render, original.render)
    assert.deepEqual(notes[1].render, current.render)
    assert.equal('renderMismatch' in notes[1], false)
    assert.equal(notes[2].renderMismatch, true)
  }
  const { text } = await tool(store, 'notes').execute({ action: 'list', film: '60s' })
  assert.ok(text.includes(store.imageAbs('60s', 'notes/nsample00001.jpg')))
  assert.match(text, /帧号可能已经对不上，先看原来的带圈图/)
  assert.equal(text.match(/帧号可能已经对不上/g).length, 2)
})

test('migrate: v0.1 fixture → 2 films, 3 versions, note+image, missing video null, legacy moved', async (t) => {
  const { root, store, v04 } = await fixtureStore(t)
  const result = await migrateV1(store)
  assert.equal(result.migrated, true)
  assert.equal(result.films, 2)
  assert.equal(result.versions, 3)
  assert.equal(result.notes, 1)
  assert.equal(result.images, 1)

  const films = await store.listFilms()
  assert.deepEqual(films.map((f) => f.id).sort(), ['60s', 'kite'])
  assert.equal(films.find((f) => f.id === 'kite').title, 'Paper Town · The Kite')
  assert.equal(films.find((f) => f.id === '60s').title, '60% Sunlight')
  assert.equal(films.find((f) => f.id === '60s').seen, 'v04-alt')
  assert.equal(films.find((f) => f.id === 'kite').seen, 'v12')

  const versions60 = await store.readVersions('60s')
  assert.deepEqual(versions60.map((v) => v.label), ['v04', 'v04-alt'])
  assert.equal(versions60[0].base, undefined)
  assert.equal(versions60[1].base, 'v04')
  assert.deepEqual(versions60[1].diff, ['m2'])
  assert.equal(versions60[0].video, 'media/v04.mp4')
  assert.equal(versions60[1].video, 'media/v04-alt.mp4')
  assert.equal(await stat(join(store.filmDir('60s'), 'media/v04.mp4')).then((s) => s.size), (await stat(v04)).size)
  assert.equal(versions60[0].shotCount, 12)
  assert.equal(versions60[0].frames, 1440)
  assert.equal(versions60[0].source.sha256.length, 64)

  const versionsKite = await store.readVersions('kite')
  assert.equal(versionsKite.length, 1)
  assert.equal(versionsKite[0].label, 'v12')
  assert.equal(versionsKite[0].video, null)
  assert.equal(versionsKite[0].shotCount, 8)
  assert.equal(versionsKite[0].frames, 960)

  const shotsAlt = await store.readShots('60s', 'v04-alt')
  assert.equal(shotsAlt.shots.find((s) => s.id === 'm2').note, '云影扫过「六十」两个字 (alt)')

  const notes = await store.readNotes('60s')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, 'nsample00001')
  assert.equal(notes[0].film, '60s')
  assert.equal(notes[0].version, 'v04-alt')
  assert.equal(notes[0].state, 'sent')
  assert.equal(notes[0].kind, 'frame')
  assert.equal(notes[0].shot.index, 1)
  assert.equal(notes[0].image, 'notes/nsample00001.jpg')
  assert.equal(notes[0].project, undefined)
  assert.equal(notes[0].video, undefined)
  assert.equal(notes[0].status, undefined)
  assert.equal(notes[0].image, 'notes/nsample00001.jpg')
  const imagePath = join(store.filmDir('60s'), notes[0].image)
  assert.ok((await readFile(imagePath)).equals(await readFile(join(FIXTURE, '60s-v04-alt/notes/nsample00001.jpg'))))

  assert.equal(existsSync(join(root, 'projects.json')), false)
  assert.equal(existsSync(join(root, 'legacy-v1', 'projects.json')), true)
  assert.equal(existsSync(join(root, 'legacy-v1', 'kite-v12', 'timeline.json')), true)
  assert.equal(existsSync(join(root, 'kite-v12')), false)

  const filmsJsonBefore = await readFile(join(root, 'films.json'), 'utf8')
  const notesBefore = await readFile(store.notesPath('60s'), 'utf8')
  const again = await migrateV1(store)
  assert.equal(again.migrated, false)
  assert.equal(await readFile(join(root, 'films.json'), 'utf8'), filmsJsonBefore)
  assert.equal(await readFile(store.notesPath('60s'), 'utf8'), notesBefore)
  assert.equal((await store.readNotes('60s')).length, 1)
  assert.equal((await store.listFilms()).length, 2)
})

test('migrate: one failed film does not block the other film; failure recorded and old data kept', async (t) => {
  const { root, store } = await fixtureStore(t)
  await rm(join(root, '60s-v04-alt', 'notes', 'nsample00001.jpg'))
  const result = await migrateV1(store)
  assert.equal(result.migrated, false)
  assert.equal(result.reason, 'partial')
  assert.deepEqual(result.failed, [{ name: '60% Sunlight', reason: 'image_missing' }])
  assert.deepEqual((await store.listFilms()).map((film) => film.id), ['kite'])
  assert.equal((await store.readVersions('kite')).length, 1)
  assert.equal(existsSync(join(root, 'films', '60s')), false)
  assert.equal(existsSync(join(root, 'films.json')), true)

  const failed = JSON.parse(await readFile(join(root, 'migrate-failed.json'), 'utf8')).failed
  assert.equal(failed.length, 1)
  assert.equal(failed[0].name, '60% Sunlight')
  assert.equal(failed[0].reason, 'image_missing')
  assert.ok(failed[0].path.includes('60s-v04-alt'))

  assert.equal(existsSync(join(root, 'projects.json')), true)
  assert.equal(existsSync(join(root, '60s-v04-alt', 'annotations.jsonl')), true)
  assert.equal(existsSync(join(root, 'legacy-v1')), false)
})

test('migrate: a failed film retries next startup after the file is fixed, keeping new and previous films with no duplicates', async (t) => {
  const { root, store } = await fixtureStore(t)
  const timelinePath = join(root, 'kite-v12', 'timeline.json')
  const savedTimeline = await readFile(timelinePath, 'utf8')
  await rm(timelinePath)

  const first = await migrateV1(store)
  assert.equal(first.migrated, false)
  assert.deepEqual((await store.listFilms()).map((film) => film.id), ['60s'])
  const failed = JSON.parse(await readFile(join(root, 'migrate-failed.json'), 'utf8')).failed
  assert.equal(failed.length, 1)
  assert.equal(failed[0].name, 'Paper Town · The Kite')
  assert.equal(failed[0].reason, 'timeline_missing')
  assert.ok(failed[0].path.includes('kite-v12'))

  await store.createFilm(minimalFilm('fresh', { title: 'Fresh' }))
  await writeFile(timelinePath, savedTimeline)
  const second = await migrateV1(store)
  assert.equal(second.migrated, true)

  const films = await store.listFilms()
  assert.deepEqual(films.filter((film) => film.id !== 'fresh').map((film) => film.id), ['kite', '60s'])
  assert.deepEqual(films.map((film) => film.id).sort(), ['60s', 'fresh', 'kite'])
  assert.equal((await store.readVersions('60s')).length, 2)
  assert.equal((await store.readNotes('60s')).length, 1)
  assert.equal((await store.readVersions('kite')).length, 1)
  assert.equal((await store.readVersions('fresh')).length, 0)

  const cleared = JSON.parse(await readFile(join(root, 'migrate-failed.json'), 'utf8')).failed
  assert.deepEqual(cleared, [])
  assert.equal(existsSync(join(root, 'kite-v12')), false)
  assert.equal(existsSync(join(root, 'legacy-v1', 'kite-v12', 'timeline.json')), true)
  assert.equal(existsSync(join(root, 'legacy-v1', 'projects.json')), true)

  const third = await migrateV1(store)
  assert.equal(third.migrated, false)
  assert.deepEqual((await store.listFilms()).map((film) => film.id).sort(), ['60s', 'fresh', 'kite'])
})

test('migrate: generic id rules (not hard-coded to fixture)', async (t) => {
  const dir = await tempDir(t)
  const root = join(dir, 'store')
  await mkdir(join(root, 'demo-v03'), { recursive: true })
  await mkdir(join(root, 'demo-v03-b'), { recursive: true })
  await mkdir(join(root, 'scratchpad'), { recursive: true })
  const timeline = {
    fps: 24, frames: 24, size: [64, 36],
    shots: [{ id: 's1', start: 0, end: 24, kind: 'code', motion: 'info' }],
  }
  for (const folder of ['demo-v03', 'demo-v03-b', 'scratchpad']) {
    await writeFile(join(root, folder, 'timeline.json'), JSON.stringify(timeline))
  }
  await writeFile(join(root, 'projects.json'), JSON.stringify({
    projects: [
      { id: 'demo-v03', title: 'Demo Film v03', video: '/no/such/v.mp4', timeline: 'demo-v03/timeline.json', cut: null },
      { id: 'demo-v03-b', title: 'Demo Film · v03 (alt)', video: '/no/such/b.mp4', timeline: 'demo-v03-b/timeline.json', cut: null },
      { id: 'scratchpad', title: 'Scratchpad', video: '/no/such/s.mp4', timeline: 'scratchpad/timeline.json', cut: null },
    ],
  }))
  const store = createStore({ root })
  const result = await migrateV1(store)
  assert.equal(result.migrated, true)
  assert.equal(result.films, 2)
  const films = await store.listFilms()
  const demo = films.find((f) => f.id === 'demo')
  const scratch = films.find((f) => f.id === 'scratchpad')
  assert.equal(demo.title, 'Demo Film')
  assert.equal(scratch.title, 'Scratchpad')
  const demoVersions = await store.readVersions('demo')
  assert.deepEqual(demoVersions.map((v) => v.label), ['v03', 'v03-b'])
  assert.equal(demoVersions[1].base, 'v03')
  assert.equal(demoVersions[1].video, null)
  const scratchVersions = await store.readVersions('scratchpad')
  assert.equal(scratchVersions[0].label, 'v1')
  assert.equal(scratchVersions[0].video, null)
})

test('migrate: id/title helper rules', () => {
  assert.deepEqual(parseProjectId('60s-v04-alt'), { filmId: '60s', label: 'v04-alt', base: 'v04' })
  assert.deepEqual(parseProjectId('kite-v12'), { filmId: 'kite', label: 'v12', base: null })
  assert.deepEqual(parseProjectId('plain'), { filmId: 'plain', label: 'v1', base: null })
  assert.equal(titleOfFilm('Paper Town · The Kite v12', 'x'), 'Paper Town · The Kite')
  assert.equal(titleOfFilm('60% Sunlight · v04 (alt)', 'x'), '60% Sunlight')
  assert.equal(titleOfFilm('', 'fallback'), 'fallback')
})

async function miniV1(t, ids = ['Demo-v1']) {
  const dir = await tempDir(t)
  const root = join(dir, 'store')
  const projects = ids.map((id, i) => ({ id, title: parseProjectId(id).filmId, timeline: `${id}/timeline.json`, video: join(dir, `clip${i}.mp4`) }))
  const timeline = JSON.stringify({ fps: 24, frames: 24, shots: [{ id: 'a', start: 0, end: 24 }] })
  for (const [i, project] of projects.entries()) {
    await mkdir(join(root, project.id, 'notes'), { recursive: true })
    await writeFile(join(root, project.timeline), timeline)
    await writeFile(project.video, `video-${i}`)
    if (!i) {
      await writeFile(join(root, project.id, 'annotations.jsonl'), JSON.stringify({ id: 'old', image: 'old.jpg', frame: 0, status: 'open' }))
      await writeFile(join(root, project.id, 'notes/old.jpg'), 'old picture')
    }
  }
  await writeFile(join(root, 'projects.json'), JSON.stringify({ projects }))
  return { root, store: createStore({ root }), projects, timeline }
}

test('P1-1: registration avoids failed and indexed ids regardless of case, with separate notes', async (t) => {
  const { root, store, timeline } = await miniV1(t)
  const file = join(root, 'Demo-v1/timeline.json')
  await writeFile(file, '{')
  assert.equal((await migrateV1(store)).failed[0].reason, 'timeline_unreadable')
  const register = (id) => tool(store, 'film').execute({ action: 'register', title: 'Demo', id }, {})
  await register()
  await writeFile(file, timeline)
  await migrateV1(store)
  assert.deepEqual((await store.listFilms()).map((f) => f.id), ['Demo', 'demo-2'])
  assert.equal((await get(store, 'film?id=demo-2')).notes.length, 0)
  assert.equal((await get(store, 'film?id=Demo')).notes.length, 1)
  assert.match((await register('demo')).text, /换一个/)
  await register()
  assert.ok(await store.getFilm('demo-3'))
  assert.equal((await store.createFilm(minimalFilm('DEMO'))).error, 'film_exists')
  assert.equal((await store.copyFilm('Demo', { id: 'DEMO' })).error, 'film_exists')
  await mkdir(store.filmDir('Orphan'))
  assert.match((await register('orphan')).text, /换一个/)
})

test('P1-3: SIGKILL after first directory then transient index EIO reports both pending ids and protects both', async (t) => {
  const { root, store } = await miniV1(t, ['demo-v1', 'other-v1'])
  killAfterRename(root, 'directory')
  assert.ok(existsSync(store.notesPath('demo')))
  const list = store.listFilms
  store.listFilms = async () => {
    store.listFilms = list
    throw Object.assign(new Error('index unavailable'), { code: 'EIO' })
  }
  const result = await migrateV1(store).catch(() => ({}))
  const view = await get(store)
  assert.deepEqual(view.films, [])
  assert.deepEqual(view.migration?.failed, [{ name: 'demo', reason: 'EIO' }, { name: 'other', reason: 'EIO' }])
  assert.deepEqual(view.migration.failed, result.failed)
  for (const id of ['demo', 'other']) {
    const reply = await tool(store, 'film').execute({ action: 'register', id, title: 'Alien' }, {})
    assert.match(reply.text, /换一个/)
    assert.equal(await store.getFilm(id), null)
  }
  assert.ok((await migrateV1(store)).migrated)
  assert.equal((await get(store)).migration, undefined)
  assert.equal((await get(store, 'film?id=demo')).notes.length, 1)
})

test('P1-3: unreadable project list and archive conflict are visible without hiding readable films', async (t) => {
  const { root, store } = await miniV1(t)
  const file = join(root, 'projects.json')
  const original = await readFile(file)
  await writeFile(file, '{')
  await migrateV1(store)
  assert.equal((await get(store)).migration?.failed[0].reason, 'bad_projects_json')
  await writeFile(file, original)
  await mkdir(join(root, 'legacy-v1/Demo-v1'), { recursive: true })
  const result = await migrateV1(store)
  const payload = await get(store)
  assert.equal(payload.films.length, 1)
  assert.equal(payload.migration.warnings[0].reason, 'archive_conflict')
  assert.deepEqual(payload.migration.warnings, result.warnings)
  assert.ok(existsSync(file))
})

test('P2: clean only dead owned stages; leave active and unverifiable directories with warnings', async (t) => {
  const { root, store } = await miniV1(t, ['first-v1', 'second-v1'])
  killAfterRename(root, 'directory')
  const dead = (await readdir(root)).find((name) => name.startsWith('.migrate-v1-'))
  assert.ok(existsSync(join(root, dead, 'films/second/media/v1.mp4')))
  const unknown = '.migrate-v1-123-123-abcd'
  const active = `.migrate-v1-${process.pid}-abcdef`
  for (const name of [unknown, active]) await mkdir(join(root, name))
  await writeFile(join(root, active, 'owner.json'), JSON.stringify({ name: active, pid: process.pid, host: hostname() }))
  await migrateV1(store)
  assert.equal(existsSync(join(root, dead)), false)
  assert.ok(existsSync(join(root, active)))
  assert.ok(existsSync(join(root, unknown)))
  const warnings = (await get(store)).migration.warnings
  assert.equal(warnings.find((w) => w.name === unknown).reason, 'stage_unverified')
  assert.equal(warnings.find((w) => w.name === active).reason, 'stage_active')
})

test('SHA: equal-size replacement between planning and copy fails before commit, retries cleanly', async (t) => {
  const { root, store, projects } = await miniV1(t)
  const write = store.atomicWrite
  store.atomicWrite = async (path, data) => {
    await write(path, data)
    if (path.endsWith('/versions.json')) await writeFile(projects[0].video, 'video-1')
  }
  const result = await migrateV1(store)
  assert.equal(result.failed?.[0].reason, 'media_mismatch')
  assert.equal(existsSync(store.filmDir('Demo')), false)
  assert.ok(existsSync(join(root, 'projects.json')))
  assert.equal((await migrateV1(createStore({ root }))).migrated, true)
})

test('SHA: recovery rejects a damaged live copy of equal size, keeps the originals', async (t) => {
  const { root, store } = await miniV1(t)
  killAfterRename(root, 'directory')
  const clip = join(store.filmDir('Demo'), 'media/v1.mp4')
  await writeFile(clip, 'video-X')
  assert.equal((await migrateV1(store)).failed?.[0].reason, 'media_mismatch')
  assert.ok(existsSync(join(root, 'Demo-v1/annotations.jsonl')))
  assert.equal((await store.listFilms()).length, 0)
  await writeFile(clip, 'video-0')
  assert.ok((await migrateV1(store)).migrated)
})

test('P1-2: plain and numbered or case-alias labels never share a video target', async (t) => {
  for (const ids of [['demo', 'demo-v1'], ['demo-v1-A', 'demo-v1-a']]) {
    const { root, store, projects } = await miniV1(t, ids)
    const result = await migrateV1(store)
    assert.equal(result.failed?.[0].reason, 'version_label_conflict', JSON.stringify(result))
    assert.deepEqual((await get(store)).migration.failed, result.failed)
    assert.equal(existsSync(store.filmDir('demo')), false)
    assert.ok(existsSync(join(root, ids[0], 'notes/old.jpg')))
    for (const [i, project] of projects.entries()) assert.equal(await readFile(project.video, 'utf8'), `video-${i}`)
  }
})

test('P1-1: candidate aliases and existing lowercase index block migration before either directory is committed', async (t) => {
  for (const ids of [['Demo-v1', 'demo-v2'], ['Demo-v1']]) {
    const { store } = await miniV1(t, ids)
    if (ids.length === 1) await store.createFilm(minimalFilm('demo'))
    const result = await migrateV1(store)
    assert.deepEqual(result.failed?.map((item) => item.reason), ids.map(() => 'film_id_conflict'))
    assert.equal(existsSync(store.filmDir('Demo')), false)
  }
})
