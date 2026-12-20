/**
 * Clapperboard v0.1 → v0.2 migration (contract §6).
 *
 * While projects.json exists, reconcile every project with the receipt moved
 * atomically with its film. Neither the index nor the failure report is a journal.
 * Generic rules, no hard-coded film names:
 *   - project id `<film>-v<num>[-suffix]` → film `<film>`, label `v<num>[-suffix]`;
 *     a suffixed one is an alternate (`base`) of `v<num>`.
 *   - any other project id becomes its own film with label `v1`.
 *   - title = first project's title minus the trailing version segment.
 *   - annotations: open → sent, done → passed, replies → thread, image → notes/<id>.jpg.
 *   - media copied when the source still exists, otherwise video: null.
 *   - each film is staged and verified on its own: a film whose files are
 *     missing/unreadable is recorded in `migrate-failed.json` (name, reason,
 *     old data path) and retried on a later startup when the old tree still
 *     exists; other films still migrate.
 *   - when every film has migrated, old `projects.json` and project dirs are
 *     moved verbatim into `legacy-v1/` (never deleted); already migrated films
 *     are not migrated again.
 */
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { hostname } from 'node:os'
import { diffShots, fileSource, filmNames, hashFile, isId, nowIso, storageKey, tc } from './store.js'

export function parseProjectId(id) {
  const match = /^(.*)-v(\d+)(?:-(.+))?$/i.exec(id)
  if (!match || !match[1]) return { filmId: id, label: 'v1', base: null }
  const num = match[2]
  const suffix = match[3]
  return {
    filmId: match[1],
    label: suffix ? `v${num}-${suffix}` : `v${num}`,
    base: suffix ? `v${num}` : null,
  }
}

export function titleOfFilm(title, fallback) {
  const stripped = String(title || '').replace(/\s*·?\s*v\d+.*$/i, '').trim()
  return stripped || fallback
}

function absRoot(root, path) {
  return isAbsolute(path) ? path : join(root, path)
}

function migrationFailure(reason, message) {
  const error = new Error(message || reason)
  error.migrationReason = reason
  return error
}

function withOldPath(error, path) {
  if (error && typeof error === 'object' && !error.migrationPath) error.migrationPath = path
  return error
}

async function readTimelineShots(root, project) {
  if (typeof project.timeline !== 'string' || !project.timeline) {
    throw migrationFailure('timeline_missing', 'timeline path is missing')
  }
  let raw
  try {
    raw = await readFile(absRoot(root, project.timeline), 'utf8')
  } catch (error) {
    throw migrationFailure(error && error.code === 'ENOENT' ? 'timeline_missing' : 'timeline_unreadable', String(error))
  }
  let tl
  try {
    tl = JSON.parse(raw)
  } catch (error) {
    throw migrationFailure('timeline_unreadable', String(error))
  }
  const cutNotes = {}
  if (project.cut) {
    try {
      const cut = JSON.parse(await readFile(absRoot(root, project.cut), 'utf8'))
      for (const shot of cut.shots || []) if (shot && shot.id) cutNotes[String(shot.id)] = shot.note || ''
    } catch { /* cut is optional */ }
  }
  const shots = (tl.shots || []).map((shot) => ({
    id: String(shot.id),
    start: shot.start,
    end: shot.end,
    kind: shot.kind || '',
    motion: shot.motion || '',
    note: cutNotes[String(shot.id)] || '',
    caption: typeof shot.caption === 'string' ? shot.caption : '',
  }))
  const fps = Number(tl.fps) > 0 ? Number(tl.fps) : 24
  const frames = Number(tl.frames) || (shots.length ? shots[shots.length - 1].end : 0)
  return {
    fps,
    frames,
    size: Array.isArray(tl.size) ? tl.size : [1920, 1080],
    shots,
  }
}

async function readOldAnnotations(root, projectId) {
  let raw
  try {
    raw = await readFile(join(root, projectId, 'annotations.jsonl'), 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw migrationFailure('annotations_unreadable', String(error))
  }
  try {
    return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  } catch (error) {
    throw migrationFailure('annotations_unreadable', String(error))
  }
}

function migrateNote(old, filmId, versionLabel, shotsDoc, time, source) {
  // Compare to the source, not the copy (copyFile changes mtime).
  const render = Number.isFinite(old.render?.bytes) && typeof old.render.mtime === 'string'
    ? { bytes: old.render.bytes, mtime: old.render.mtime } : null
  const mismatch = render && source.size !== null && (render.bytes !== source.size || render.mtime !== source.mtime)
  const state = old.status === 'done' ? 'passed' : old.status === 'open' ? 'sent' : 'draft'
  const hasFrame = old.frame !== undefined && old.frame !== null
  const kind = hasFrame ? 'frame' : 'film'
  let frame
  let shot
  let tcValue = old.tc
  let tS = old.t_s
  if (hasFrame) {
    frame = Math.round(Number(old.frame))
    let index = shotsDoc.shots.findIndex((item) => old.shot && String(item.id) === String(old.shot.id))
    if (index < 0) index = shotsDoc.shots.findIndex((item) => frame >= item.start && frame < item.end)
    if (index >= 0) {
      const item = shotsDoc.shots[index]
      shot = { id: String(item.id), index: index + 1, start: item.start, end: item.end, note: item.note || '' }
    } else if (old.shot) {
      shot = { id: String(old.shot.id), index: 0, start: old.shot.start, end: old.shot.end, note: old.shot.note || '' }
    }
    if (!tcValue) tcValue = tc(frame, shotsDoc.fps)
    if (tS === undefined) tS = +(frame / shotsDoc.fps).toFixed(3)
  }
  const image = old.image ? `notes/${old.id}.jpg` : undefined
  const replies = Array.isArray(old.replies) ? old.replies : []
  const thread = replies.map((reply) => ({
    by: reply.by || 'director',
    text: reply.text || '',
    at: reply.at || old.created || time,
  }))
  const note = {
    id: old.id,
    film: filmId,
    version: versionLabel,
    kind,
    state,
    comment: typeof old.comment === 'string' ? old.comment : '',
    ...(hasFrame ? { frame, tc: tcValue, t_s: tS } : {}),
    ...(shot ? { shot } : {}),
    ...(Array.isArray(old.strokes) ? { strokes: old.strokes } : {}),
    ...(image ? { image } : {}),
    ...(render ? { render } : {}),
    ...(mismatch ? { renderMismatch: true } : {}),
    by: old.by || 'owner',
    created: old.created || time,
    ...(state === 'sent' ? { sentAt: old.created || time } : {}),
    ...(state === 'passed' ? { passedAt: old.resolved_at || old.created || time } : {}),
    ...(thread.length ? { thread } : {}),
  }
  return note
}

// A full disk can also prevent updating the report. Keep this startup's result
// available to both GET films and register even in that case.
const startupReports = new WeakMap()

async function failureList(store) {
  if (startupReports.has(store)) return startupReports.get(store).failed
  const failedFile = join(store.root, 'migrate-failed.json')
  let raw
  try {
    raw = JSON.parse(await readFile(failedFile, 'utf8'))
  } catch {
    return []
  }
  return Array.isArray(raw) ? raw : (raw && Array.isArray(raw.failed) ? raw.failed : [])
}

export async function failedFilmIds(store) {
  return (await failureList(store)).map((item) => item?.id).filter(isId)
}

export async function readMigrationFailed(store) {
  return (await failureList(store))
    .filter((item) => item && typeof item === 'object' && typeof item.name === 'string')
    .map((item) => ({ name: item.name, reason: typeof item.reason === 'string' ? item.reason : 'unknown' }))
}

export async function readMigrationReport(store) {
  const failed = await readMigrationFailed(store)
  const warnings = startupReports.get(store)?.warnings || []
  return failed.length || warnings.length ? { failed, ...(warnings.length ? { warnings } : {}) } : null
}

function failureRecord(filmId, title, oldDirs, root, error) {
  const reason = error && error.migrationReason
    ? error.migrationReason
    : (error && error.code ? String(error.code) : 'migration_failed')
  const path = (error && error.migrationPath) || oldDirs[0] || root
  return {
    id: filmId,
    name: title || filmId,
    reason,
    path,
    paths: oldDirs,
  }
}

async function buildFilmPlan(store, root, filmId, title, items, time) {
  const film = {
    id: filmId,
    title,
    dir: '',
    session: null,
    state: 'active',
    created: time,
    updated: time,
  }
  const labels = new Set(items.map((item) => item.parsed.label))
  const shotsByLabel = new Map()
  const metaByLabel = new Map()
  const versions = []
  const notes = []
  const entries = []
  let expectedImages = 0

  for (const { project, parsed } of items) {
    const oldDir = join(root, project.id)
    let shotsDoc
    let oldNotes
    try {
      shotsDoc = await readTimelineShots(root, project)
      oldNotes = await readOldAnnotations(root, project.id)
    } catch (error) {
      throw withOldPath(error, oldDir)
    }
    entries.push({ project, parsed, shotsDoc, oldNotes })
    shotsByLabel.set(parsed.label, shotsDoc.shots)
    metaByLabel.set(parsed.label, { fps: shotsDoc.fps, frames: shotsDoc.frames, size: shotsDoc.size })
    const oldVideoPath = typeof project.video === 'string' ? absRoot(root, project.video) : ''
    let hasVideo = false
    if (oldVideoPath && existsSync(oldVideoPath)) hasVideo = true
    let source = { path: oldVideoPath || null, size: null, mtime: null, sha256: null }
    if (hasVideo) {
      try {
        source = await fileSource(oldVideoPath)
      } catch (error) {
        throw withOldPath(migrationFailure('video_unreadable', String(error)), oldDir)
      }
    }
    const version = {
      label: parsed.label,
      ...(parsed.base && labels.has(parsed.base) ? { base: parsed.base } : {}),
      at: time,
      video: hasVideo ? `media/${parsed.label}.mp4` : null,
      source,
      fps: shotsDoc.fps,
      frames: shotsDoc.frames,
      size: shotsDoc.size,
      shotCount: shotsDoc.shots.length,
      say: '',
      changed: [],
      open: [],
      decide: [],
      gates: [],
    }
    versions.push(version)

    for (const old of oldNotes) {
      if (!old || !isId(old.id)) {
        throw withOldPath(migrationFailure('bad_note_id', 'bad note id'), oldDir)
      }
      const note = migrateNote(old, filmId, parsed.label, shotsDoc, time, source)
      notes.push(note)
      if (note.image) {
        expectedImages++
        const imageSource = join(oldDir, 'notes', `${old.id}.jpg`)
        if (!existsSync(imageSource)) {
          throw withOldPath(migrationFailure('image_missing', `missing ${old.id}.jpg`), oldDir)
        }
      }
    }
  }

  for (const version of versions) {
    if (!version.base) continue
    const own = shotsByLabel.get(version.label) || []
    const base = shotsByLabel.get(version.base)
    if (base) version.diff = diffShots(own, base)
  }

  // v0.1 里这些版本负责人都看过了：不让片库在迁移后报「到了」。
  if (versions.length) film.seen = versions[versions.length - 1].label
  return {
    film,
    versions,
    notes,
    entries,
    shotsByLabel,
    metaByLabel,
    expectedNotes: notes.length,
    expectedImages,
    oldDirs: items.map((item) => join(root, item.project.id)),
  }
}

// The receipt is written last inside staging. A live receipt without an index
// entry needs only an index write. An unrelated registration has no receipt
// or a different creation stamp; never attach old data to it.
const receiptFile = '.migrated-v1.json'

async function verifyVideo(dir, version) {
  if (!version.video) return
  const path = join(dir, 'media', `${version.label}.mp4`)
  if ((await stat(path)).size !== version.source.size || await hashFile(path) !== version.source.sha256) {
    throw migrationFailure('media_mismatch')
  }
}

async function recoverFilm(store, filmId, items, indexed, justStaged = false) {
  const dir = store.filmDir(filmId)
  const path = join(dir, receiptFile)
  if (!existsSync(path)) throw migrationFailure(indexed ? 'film_id_conflict' : 'film_dir_exists')
  const { film, projects, noteCount } = JSON.parse(await readFile(path, 'utf8'))
  if (film.id !== filmId || (indexed && film.created !== indexed.created)
    || JSON.stringify(projects) !== JSON.stringify(items.map(({ project }) => project.id))) {
    throw migrationFailure('film_id_conflict')
  }
  const versions = await store.readVersions(filmId)
  const notes = await store.readNotes(filmId)
  const byId = new Map(notes.map((note) => [note.id, note]))
  let expectedImages = 0
  let checked = 0
  for (const { project, parsed: { label } } of items) {
    const version = versions.find((v) => v.label === label)
    if (!version || !await store.readShots(filmId, label)) throw migrationFailure('version_missing')
    if (!justStaged) await verifyVideo(dir, version)
    const root = existsSync(join(store.root, project.id)) ? store.root : join(store.root, 'legacy-v1')
    for (const old of await readOldAnnotations(root, project.id)) {
      const note = byId.get(old.id)
      if (!note || note.version !== label || note.film !== filmId) throw migrationFailure('note_missing')
      checked++
      if (old.image) {
        const image = `notes/${old.id}.jpg`
        if (!isId(old.id) || note.image !== image
          || await hashFile(join(root, project.id, image)) !== await hashFile(join(dir, image))) {
          throw migrationFailure('image_mismatch')
        }
        expectedImages++
      }
    }
  }
  if (checked !== noteCount) throw migrationFailure('count_mismatch')
  return { film, versions, notes, expectedImages, oldDirs: projects.map((id) => join(store.root, id)) }
}

// Private mkdtemp directories only. An old-style name alone is not proof of
// ownership. PID reuse, permissions, or another host all mean leave it alone.
async function cleanStages(root, warnings) {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error.code !== 'ENOENT') warnings.push({ name: '迁移暂存', reason: 'stage_scan_failed' })
    return
  }
  for (const entry of entries) {
    const name = entry.name
    if (!name.startsWith('.migrate-v1-')) continue
    const dir = join(root, name)
    let reason = 'stage_unverified'
    try {
      const match = /^\.migrate-v1-([1-9]\d*)-[a-zA-Z0-9]{6}$/.exec(name)
      const marker = join(dir, 'owner.json')
      if (entry.isDirectory() && match && (await lstat(marker)).isFile()) {
        const owner = JSON.parse(await readFile(marker, 'utf8'))
        if (owner.name === name && owner.pid === Number(match[1]) && owner.host === hostname()) {
          try {
            process.kill(owner.pid, 0)
            reason = 'stage_active'
          } catch (error) {
            if (error.code === 'ESRCH') {
              reason = 'stage_cleanup_failed'
              await rm(dir, { recursive: true })
              continue
            }
          }
        }
      }
    } catch { /* Keep unverifiable directories; cleanup must not block migration. */ }
    warnings.push({ name, reason })
  }
}

export async function migrateV1(store) {
  const report = { failed: [], warnings: [] }
  const groups = new Map()
  let result
  try {
    await cleanStages(store.root, report.warnings)
    result = await runMigration(store, groups, report)
  } catch (error) {
    const reason = error.migrationReason || error.code || 'migration_failed'
    result = { migrated: false, reason, error: String(error) }
    for (const { filmId, items } of groups.values()) {
      const first = items[0].project
      report.failed.push({ id: filmId, name: titleOfFilm(first.title || first.id, filmId), reason })
    }
    if (!report.failed.length) report.failed.push({ name: '旧片单', reason })
  }
  startupReports.set(store, report)
  if (report.failed.length) result.failed = report.failed.map(({ name, reason }) => ({ name, reason }))
  if (report.warnings.length) result.warnings = report.warnings
  return result
}

async function runMigration(store, groups, report) {
  const root = store.root
  const projectsFile = join(root, 'projects.json')
  const filmsFile = join(root, 'films.json')
  const filmsDir = join(root, 'films')
  const legacyDir = join(root, 'legacy-v1')
  const failedFile = join(root, 'migrate-failed.json')

  let raw
  try {
    raw = JSON.parse(await readFile(projectsFile, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return { migrated: false, reason: 'no projects.json' }
    throw migrationFailure('bad_projects_json', String(error))
  }
  const projects = Array.isArray(raw) ? raw : raw?.projects
  if (!Array.isArray(projects)) throw migrationFailure('bad_projects_json')

  let invalid = false
  for (const project of projects) {
    if (!isId(project?.id)) { invalid = true; continue }
    const parsed = parseProjectId(project.id)
    if (!isId(parsed.filmId) || !isId(parsed.label)) { invalid = true; continue }
    if (!groups.has(parsed.filmId)) groups.set(parsed.filmId, { filmId: parsed.filmId, items: [] })
    groups.get(parsed.filmId).items.push({ project, parsed })
  }
  if (invalid) throw migrationFailure('bad_project_id')

  const existingFilms = await store.listFilms()
  const indexed = new Map(existingFilms.map((film) => [film.id, film]))
  const names = [...await filmNames(root, existingFilms), ...groups.keys()]
  const spellings = new Map()
  for (const id of names) {
    const key = storageKey(id)
    if (!spellings.has(key)) spellings.set(key, new Set())
    spellings.get(key).add(id)
  }
  const verified = new Map()

  const time = nowIso()
  const stageRoot = await mkdtemp(join(root, `.migrate-v1-${process.pid}-`))
  const stageFilms = join(stageRoot, 'films')
  const failures = []
  const committed = []

  try {
    await writeFile(join(stageRoot, 'owner.json'), JSON.stringify({ name: basename(stageRoot), pid: process.pid, host: hostname() }), { flag: 'wx' })
    const candidates = []
    for (const { filmId, items } of groups.values()) {
      const first = items[0].project
      const title = titleOfFilm(first.title || first.id, filmId)
      const oldDirs = items.map((item) => join(root, item.project.id))
      try {
        if (spellings.get(storageKey(filmId)).size > 1) throw migrationFailure('film_id_conflict')
        const targets = new Set(items.map(({ parsed }) => storageKey(parsed.label)))
        if (targets.size !== items.length) throw migrationFailure('version_label_conflict')
        if (items.some(({ project }) => /^(films|legacy-v1|films\.json|workspace\.json|migrate-failed\.json|projects\.json)$/i.test(project.id))) {
          throw migrationFailure('reserved_project_path')
        }
        if (indexed.has(filmId) || existsSync(store.filmDir(filmId))) {
          const recovered = await recoverFilm(store, filmId, items, indexed.get(filmId))
          if (indexed.has(filmId)) verified.set(filmId, indexed.get(filmId))
          else committed.push(recovered)
          continue
        }
        candidates.push(await buildFilmPlan(store, root, filmId, title, items, time))
      } catch (error) {
        failures.push(failureRecord(filmId, title, oldDirs, root, error))
      }
    }

    const staged = []
    for (const plan of candidates) {
      const filmStage = join(stageFilms, plan.film.id)
      try {
        await mkdir(join(filmStage, 'shots'), { recursive: true })
        await mkdir(join(filmStage, 'notes'), { recursive: true })
        await mkdir(join(filmStage, 'media'), { recursive: true })
        await store.atomicWrite(join(filmStage, 'versions.json'), JSON.stringify({ versions: plan.versions }, null, 2) + '\n')
        for (const [label, shots] of plan.shotsByLabel) {
          const meta = plan.metaByLabel.get(label)
          await store.atomicWrite(join(filmStage, 'shots', `${label}.json`), JSON.stringify({
            fps: meta.fps,
            frames: meta.frames,
            size: meta.size,
            shots,
          }, null, 2) + '\n')
        }
        await store.atomicWrite(join(filmStage, 'notes.jsonl'), plan.notes.map((note) => JSON.stringify(note)).join('\n') + (plan.notes.length ? '\n' : ''))

        let actualImages = 0
        for (const entry of plan.entries) {
          const oldDir = join(root, entry.project.id)
          for (const old of entry.oldNotes) {
            if (!old || !old.image) continue
            const source = join(oldDir, 'notes', `${old.id}.jpg`)
            const dest = join(filmStage, 'notes', `${old.id}.jpg`)
            try {
              await copyFile(source, `${dest}.tmp`)
              await rename(`${dest}.tmp`, dest)
            } catch (error) {
              const reason = error && error.code === 'ENOENT' ? 'image_missing' : 'image_copy_failed'
              throw withOldPath(migrationFailure(reason, String(error)), oldDir)
            }
            actualImages++
          }
          const oldVideoPath = typeof entry.project.video === 'string' ? absRoot(root, entry.project.video) : ''
          if (oldVideoPath && existsSync(oldVideoPath)) {
            const dest = join(filmStage, 'media', `${entry.parsed.label}.mp4`)
            try {
              await copyFile(oldVideoPath, `${dest}.tmp`)
              await rename(`${dest}.tmp`, dest)
            } catch (error) {
              throw withOldPath(migrationFailure('media_copy_failed', String(error)), oldDir)
            }
          }
        }

        const rawNotes = await readFile(join(filmStage, 'notes.jsonl'), 'utf8')
        const parsedNotes = rawNotes.split('\n').filter(Boolean).map((line) => JSON.parse(line))
        if (parsedNotes.length !== plan.expectedNotes) {
          throw migrationFailure('count_mismatch', 'note count mismatch')
        }
        let checkImages = 0
        for (const note of parsedNotes) {
          if (!note.image) continue
          if (!existsSync(join(filmStage, note.image))) {
            throw migrationFailure('count_mismatch', 'image count mismatch')
          }
          checkImages++
        }
        if (checkImages !== plan.expectedImages || actualImages !== plan.expectedImages) {
          throw migrationFailure('count_mismatch', 'image count mismatch')
        }
        // Verify before rename so a changed source leaves no unclaimable live directory.
        for (const version of plan.versions) await verifyVideo(filmStage, version)
        await store.atomicWrite(join(filmStage, receiptFile), JSON.stringify({
          film: plan.film, projects: plan.entries.map(({ project }) => project.id), noteCount: plan.notes.length,
        }))
        staged.push(plan)
      } catch (error) {
        failures.push(failureRecord(plan.film.id, plan.film.title, plan.oldDirs, root, error))
        await rm(filmStage, { recursive: true, force: true }).catch(() => {})
      }
    }

    if (staged.length) {
      for (const plan of staged) {
        const src = join(stageFilms, plan.film.id)
        const dest = join(filmsDir, plan.film.id)
        try {
          await mkdir(filmsDir, { recursive: true })
          if (existsSync(dest)) throw migrationFailure('film_dir_exists', dest)
          await rename(src, dest)
          await recoverFilm(store, plan.film.id, plan.entries, null, true)
          committed.push(plan)
        } catch (error) {
          failures.push(failureRecord(plan.film.id, plan.film.title, plan.oldDirs, root, error))
          await rm(src, { recursive: true, force: true }).catch(() => {})
        }
      }
    }
    if (committed.length) {
      // Restore v1 order across retries, keeping edits to indexed films and all unrelated films.
      for (const { film } of committed) verified.set(film.id, film)
      const nextFilms = [
        ...[...groups.keys()].filter((id) => verified.has(id)).map((id) => verified.get(id)),
        ...existingFilms.filter((film) => !verified.has(film.id)),
      ]
      try {
        await store.atomicWrite(filmsFile, JSON.stringify({ version: 2, films: nextFilms }, null, 2) + '\n')
      } catch (error) {
        for (const { film, oldDirs } of committed.splice(0)) {
          failures.push(failureRecord(film.id, film.title, oldDirs, root, error))
        }
      }
    }
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => {
      report.warnings.push({ name: basename(stageRoot), reason: 'stage_cleanup_failed' })
    })
  }

  const failed = failures
  report.failed = failed
  try {
    if (failed.length || existsSync(failedFile)) {
      await store.atomicWrite(failedFile, JSON.stringify({ failed }, null, 2) + '\n')
    }
  } catch {
    report.warnings.push({ name: '迁移清单', reason: 'report_write_failed' })
    if (!failed.length) return { migrated: false, reason: 'report_write_failed' }
  }

  if (failed.length === 0) {
    try {
      await mkdir(legacyDir, { recursive: true })
      // projects.json is the restart trigger: move it only after the last project.
      for (const entry of [...projects.map((project) => project.id), 'projects.json']) {
        if (!existsSync(join(root, entry))) continue
        if (existsSync(join(legacyDir, entry))) throw migrationFailure('archive_conflict')
        await rename(join(root, entry), join(legacyDir, entry))
      }
    } catch (error) {
      report.warnings.push({ name: '旧资料归档', reason: error.migrationReason || 'archive_failed' })
    }
  }

  const summary = {
    films: committed.length,
    versions: committed.reduce((sum, plan) => sum + plan.versions.length, 0),
    notes: committed.reduce((sum, plan) => sum + plan.notes.length, 0),
    images: committed.reduce((sum, plan) => sum + plan.expectedImages, 0),
  }
  if (failed.length) {
    return {
      migrated: false,
      reason: 'partial',
      ...summary,
    }
  }
  if (!committed.length) return { migrated: false, reason: 'nothing_migrated' }
  return { migrated: true, ...summary }
}
