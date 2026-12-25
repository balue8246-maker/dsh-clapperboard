import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { cameraKeys, filled, lost, nameOf, personKeys, problems, remember, sample, say, thingAt } from '../skill/scripts/clay/core.mjs'
import { expandHome, isId, isUncutCopy, noteHasSentHistory, nowIso, replaceableDraft, storageKey } from './store.js'
import { reconcileBeforeWrite, reconcileFilm } from './thread.js'

const scenePath = (store, film, version, id) => join(store.filmDir(film), 'clay', version, `${id}.json`)
const readScene = async path => JSON.parse(await readFile(path, 'utf8'))
const bad = message => ({ error: 'bad_clay', status: 400, message })
const AS_DELIVERED = '这一镜不用改了，照原来的样子'
const matches = (version, shot) => note => note?.kind === 'clay' && note.version === version && String(note.shot?.id) === shot

// The same picture, whatever each remembers of who set it.
const alike = (a, b) => same({ ...a, his: 0 }, { ...b, his: 0 })
// He can send one shot several times. What he sent last counts, in whatever order the answers come. (A follow-up he is still
// writing takes sentAt off the note; when it last went out is in its delivery.)
const sentTime = note => Date.parse(note.sentAt || note.delivery?.at || note.created) || 0
const bySent = (a, b) => sentTime(a) - sentTime(b) || (a.sentSeq ?? 0) - (b.sentSeq ?? 0)

// Shots hang together: a lamp he moved in one of them still stands in its old place in the others that show it.
function stillThere(store, film, note) {
  try {
    const read = path => JSON.parse(readFileSync(path, 'utf8')), before = scenePath(store, film, note.version, note.shot.id)
    const old = read(before), now = read(scenePath(store, film, 'edit', note.clay)), end = now.frames - 1, apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
    const others = readdirSync(dirname(before)).filter(x => x.endsWith('.json') && x !== `${note.shot.id}.json`).sort().map(x => [x.slice(0, -5), read(join(dirname(before), x))])
    return Object.keys(now.things || {}).flatMap(id => {
      const from = thingAt(old, id, end), to = thingAt(now, id, end), name = now.things[id].name
      if (from.in || to.in || apart(from.at, to.at) < 0.05) return []
      const has = others.filter(([, s]) => s.things?.[id]?.name === name && s.things[id].keys.some(k => !k.in)), held = ([, s]) => apart(thingAt(s, id, 0).at, from.at) < 0.05
      const same = has.filter(held).map(x => x[0]), else_ = has.filter(x => !held(x)).map(x => x[0])
      if (!has.length) return []
      return [`  ${name}在别的镜头里也有，还在老地方：${[same.length && `${same.join('、')}（坐标和这一镜一样，新位置 at ${JSON.stringify(to.at.map(x => +x.toFixed(3)))}）`, else_.length && `${else_.join('、')}（坐标是另量的）`].filter(Boolean).join('；')}。照 clay.md「东西挪了」那一段问他`]
    })
  } catch { return [] }
}

// Sent, then put back: what he wants is the shot as it was delivered. Unless he has asked for something since.
function putBack(store, film, note) {
  if (note.thread?.some(entry => entry?.by === 'owner')) return false
  try {
    const [was, now] = [scenePath(store, film, note.version, note.shot.id), scenePath(store, film, 'edit', note.clay)].map(path => JSON.parse(readFileSync(path, 'utf8')))
    return !now.his?.length && alike(was, now)
  } catch { return false }
}

// What he sent for this shot after this one, which then only wants an answer.
function sentSince(store, film, note) {
  if (note.state !== 'sent') return null
  try {
    const all = readFileSync(store.notesPath(film), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
    const last = all.filter(n => matches(note.version, String(note.shot.id))(n) && noteHasSentHistory(n)).sort(bySent).at(-1)
    return last && last.id !== note.id && bySent(note, last) < 0 ? last : null
  } catch { return null }
}

export function clayLines(store, film, note) {
  const since = sentSince(store, film, note)
  if (since) return [`  这一份不用做：同一镜他后来又发了一份（批注 ${since.id}），只照那一份；这条跟着那条一起答 fixed`]
  if (putBack(store, film, note)) return [
    `  不用重拍：这一镜他不改了，照他看的 ${note.version} 那一版。已经开工的停下`,
    `  答 fixed 交回即可。没有别的要改就不用出新版，直接在板子上回他一句：clapperboard_notes（action=answer，note=${note.id}，verdict=fixed，version=${note.version}，shots=["${note.shot.id}"]）`,
    `  后来的版本里已经重拍了这一镜的，换回 ${note.version} 的这一镜再交，白模用 ${scenePath(store, film, note.version, note.shot.id)}`,
  ]
  return [
    `  他摆好的白模：${scenePath(store, film, 'edit', note.clay)}`,
    `  原来的白模：${scenePath(store, film, note.version, note.shot.id)}`,
    '  照 references/clay.md 做：只重出这一镜',
    ...stillThere(store, film, note),
  ]
}

// Only the poses may change. Names, shapes and the room are part of the shot he opened.
function fixedParts({ camera, people, things, his, ...rest }) {
  const tracks = all => Object.fromEntries(Object.entries(all || {}).map(([id, { keys, ...track }]) => [id, track]))
  const { keys, ...lens } = camera
  return { ...rest, camera: lens, people: tracks(people), things: tracks(things) }
}

function checkEdit(original, scene) {
  try {
    if (problems(scene).length || !same(fixedParts(original), fixedParts(scene))) return bad('只能挪动这一镜里的人、东西和镜头。')
    // A drag names a place and a moment. Take its value from the pose, not a second copy supplied by the page.
    for (const x of scene.his || []) {
      if (original.his?.some(y => same(x, y))) continue
      if (!Number.isInteger(x.f) || x.f < 0 || x.f >= scene.frames || !same(x, remember({ ...scene, his: [] }, x.path, x.f).his[0])) {
        return bad('没看清你挪了哪里，请再拖一次。')
      }
    }
    const words = say(original, scene)
    if (!words.length) return { error: 'clay_unchanged', status: 400, message: '这一镜几乎没动，再拖远一点。' }
    return { comment: `这一镜照白模重拍：${words.join('；')}` }
  } catch { return bad('没看清你挪了哪里，请再拖一次。') }
}

async function still(scene, f, size) {
  const { drawFrame, png } = await import('../skill/scripts/clay/render.mjs')
  const [width, height] = scene.size || size || [1920, 1080]
  const scale = 960 / Math.max(width, height)
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  return png(drawFrame(scene, f, w, h), w, h)
}

export function createClayService({ store, getController = () => null, render = still }) {
  async function target({ film, version, shot }) {
    if (!isId(film) || !await store.getFilm(film)) return { error: 'no_film', status: 404 }
    if (!isId(version) || !(await store.readVersions(film)).some(v => v.label === version)) return { error: 'no_version', status: 404 }
    const doc = await store.readShots(film, version)
    const row = doc?.shots?.find(s => String(s.id) === shot)
    if (!isId(shot) || !row) return { error: 'no_shot', status: 404 }
    if (row.clay) {
      try { return { doc, scene: await readScene(scenePath(store, film, version, shot)) } } catch { /* missing white model */ }
    }
    return { error: 'no_clay', status: 404, message: '这一镜还没有白模。' }
  }

  // The pose he sent last, for as long as nobody has made it. One the director could not make stays with the shot on later
  // versions too, while that shot is still the one he moved.
  async function waiting(film, version, shot, scene) {
    const labels = (await store.readVersions(film)).map(v => v.label), here = labels.indexOf(version)
    const went = (await store.readNotes(film)).filter(n => n?.kind === 'clay' && String(n.shot?.id) === shot && noteHasSentHistory(n)
      && labels.includes(n.version) && labels.indexOf(n.version) <= here).sort(bySent).reverse()
    for (const note of went) {
      const own = note.version === version
      if (!own) {
        const was = await readScene(scenePath(store, film, note.version, shot)).catch(() => null)
        if (!was || !alike(was, scene)) continue
      }
      const open = note.answer?.verdict === 'not_fixed' || own && ['sent', 'draft'].includes(note.state)
      return open && note.state !== 'passed' ? note : null
    }
    return null
  }

  async function getClay(input) {
    const { film, version, shot } = input
    const found = await target(input)
    if (found.error) return found
    if (getController()) await reconcileFilm(store, getController(), film)
    const notes = (await store.readNotes(film)).filter(matches(version, shot)).reverse()
    const load = async note => note ? { note: store.noteWithImagePaths(film, note), scene: await readScene(scenePath(store, film, 'edit', note.clay)) } : null
    return { scene: found.scene, draft: await load(notes.find(replaceableDraft)), sent: await load(await waiting(film, version, shot, found.scene)) }
  }

  // `draft` is the unsent note the page has in hand (null: none), `sent` those it knows went out: one of them can still read as a
  // draft here while it waits behind the director's work, and is never replaced. A page that sends neither is not checked.
  async function createClay(input) {
    const { film, version, shot, scene, frame, draft } = input
    const found = await target(input)
    if (found.error) return found
    const meta = store.frameMeta(film, version, found.doc, frame)
    if (!Number.isInteger(frame) || meta.shot?.id !== shot) return { error: 'bad_frame', status: 400, message: '这里不在这一镜里。' }
    const checked = checkEdit(found.scene, scene)
    if (checked.error && checked.error !== 'clay_unchanged') return checked
    const sameShot = matches(version, shot), went = Array.isArray(input.sent) ? input.sent : null
    const open = n => sameShot(n) && replaceableDraft(n)
    const mine = n => open(n) && !went?.includes(n.id)
    const plan = (notes, held) => {
      const now = notes.findLast(mine)
      const last = notes.findLast(n => open(n) && !mine(n))
        || notes.filter(n => sameShot(n) && n.state === 'sent' || n.id === held?.id).sort(bySent).at(-1)
      const unseen = now ? now.id !== draft : went && last && last.id !== draft && !went.includes(last.id)
      if (draft !== undefined && unseen) return { error: 'clay_newer', status: 409, message: '这一镜刚在别的页面摆过。' }
      if (!checked.error) return { scene, comment: checked.comment }
      // Back as delivered: nothing to keep, unless a pose of his is still with the director. Then that has to be taken back.
      return last && last.comment !== AS_DELIVERED ? { scene: { ...found.scene, his: [] }, comment: AS_DELIVERED } : checked
    }
    const gate = async () => (await reconcileBeforeWrite(store, getController(), film, sameShot)).ok
    const retry = { error: 'try_again', status: 503, message: '上一份可能已经发出，请稍后再拖一次。' }
    if (!await gate()) return retry
    // One the director could not make is answered, but it is still what he sees on this shot.
    const first = plan(await store.readNotes(film), await waiting(film, version, shot, found.scene))
    if (first.error) return first
    let picture
    try { picture = await render(first.scene, frame - meta.shot.start, found.doc.size) }
    catch { return { error: 'render_failed', status: 502, message: '白模没画好，请再试一次。' } }
    if (!await gate()) return retry
    return store.withFilmLock(film, async () => {
      const current = await target(input)
      if (current.error) return current
      if (!same(current.scene, found.scene)) return { error: 'stale', status: 409, message: '白模变了，请重新打开这一镜。' }
      const notes = await store.readNotes(film)
      const keep = plan(notes, await waiting(film, version, shot, found.scene))
      if (keep.error) return keep
      const clay = randomUUID()
      const note = { id: await store.nextNoteId(notes), film, version, kind: 'clay', state: 'draft', ...meta,
        comment: keep.comment, clay, image: `clay/edit/${clay}.png`, by: 'owner', created: nowIso() }
      await store.atomicWrite(scenePath(store, film, 'edit', clay), JSON.stringify(keep.scene) + '\n')
      await store.atomicWrite(store.imageAbs(film, note.image), picture)
      const older = notes.filter(mine)
      await store.writeNotes(film, [...notes.filter(n => !older.includes(n)), note])
      for (const n of older) if (n.image) await store.dropImage(film, n.image)
      await store.touchFilm(film)
      return { note: store.noteWithImagePaths(film, note) }
    })
  }
  return { getClay, createClay }
}

const poseAt = (scene, path, f) => remember({ ...scene, his: [] }, path, f).his[0]

// The part of a shot he kept in his cut: frames from up to to, the last one held. A pose is written at each end, and one half way
// through a move that was cut into, so that it still runs as it did; not one a frame, since a walk is made from the way between two.
function trim(scene, from, to, hold = 0) {
  if (!from && to === scene.frames && !hold) return scene
  const end = to - 1, span = Math.max(3, Math.round(scene.frames * 0.06))
  const cut = (t, full, at) => {
    if (t.keys.length === 1) return { ...t, keys: [{ ...t.keys[0], f: 0 }] }
    const frames = new Set([from, end, ...full.map(k => k.f).filter(f => f > from && f < end)])
    for (const edge of t.ease === 'line' ? [] : [from, end]) {
      const i = full.findIndex(k => k.f > edge), a = full[i - 1], b = full[i]
      if (!a || !b || a.f === edge || a.in || b.in || same({ ...a, f: 0 }, { ...b, f: 0 })) continue
      const [x, y] = [Math.max(a.f, from), Math.min(b.f, end)]
      if (y - x >= 2 * span) frames.add(Math.round((x + y) / 2))
    }
    return { ...t, keys: [...frames].sort((a, b) => a - b).map(f => ({ ...(full.find(k => k.f === f) || at(f)), f: f - from })) }
  }
  const next = { ...scene, frames: to - from + hold, his: [] }
  const camera = cameraKeys(scene)
  next.camera = cut(scene.camera, camera, f => sample(camera, f, scene.camera.ease))
  next.people = Object.fromEntries(Object.entries(scene.people || {}).map(([id, p]) => {
    const keys = personKeys(p)
    return [id, cut(p, keys, f => sample(keys, f, p.ease))]
  }))
  next.things = Object.fromEntries(Object.entries(scene.things || {}).map(([id, t]) => {
    // In a hand it stays in that hand; anywhere else it is where it was.
    const raw = [...t.keys].sort((a, b) => a.f - b.f)
    const keys = filled(t.keys, { at: [0, 0, 0], turn: 0, off: [0.05, 0, 0] }).map(({ f, at, turn, off, in: hand }, i) =>
      raw[i].in || !raw[i].at && hand ? { f, in: hand, off, turn } : { f, at, turn })
    return [id, cut(t, keys, f => {
      const i = keys.findLastIndex(k => k.f <= f), a = keys[Math.max(i, 0)], b = keys[i + 1] || a
      if (a.in && a.in === b.in) return { in: a.in, ...sample([a, b].map(({ f, off, turn }) => ({ f, off, turn })), f, t.ease) }
      const { at, turn } = thingAt(scene, id, f)
      return { at, turn }
    })]
  }))
  // Something posed once stands there the whole shot. Of what moves, a moment he cut away is no longer asked for.
  next.his = (scene.his || []).flatMap(({ path, f }) => {
    const who = path.split('.')[0], t = who === 'camera' ? scene.camera : scene.people?.[who] || scene.things?.[who]
    if (t?.keys.length === 1) return [poseAt(next, path, 0)]
    return t && f >= from && f < to ? [poseAt(next, path, f - from)] : []
  })
  return next
}

// Keep validation read-only: a later shot (or question) can still refuse the entire delivery.
// `rows` are the timeline's own rows (where each shot was cut from), `cut` the order he sent, `latest` the version he has now.
export async function planClay(store, film, { delivery, deliveryPath, label, doc, base, baseDoc, latest = base, latestDoc = baseDoc, cut = null, rows = [], diff, processed, changed, redeliver, notes }) {
  const { clay = {}, clay_drop: drop = {} } = delivery
  const ids = doc.shots.map(s => String(s.id))
  const keys = ids.map(storageKey)
  for (const map of [clay, drop]) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return bad('请逐镜写明白模或改动的原因。')
    for (const [id, value] of Object.entries(map)) {
      if (!ids.includes(id)) return bad(`这一版没有镜头 ${id}。`)
      if (typeof value !== 'string' || !value.trim()) return bad(`镜头 ${id} 缺少${map === clay ? '白模的位置' : '改动的原因'}。`)
    }
  }
  const withClay = table => new Set((table?.shots || []).filter(s => s.clay).map(s => String(s.id)))
  const previous = withClay(baseDoc), newest = withClay(latestDoc)
  const tables = new Map([[base, baseDoc], [latest, latestDoc]])
  // Which take a row is: a clip of the cut he sent, or a whole shot of another version put back.
  const takeOf = async (i, id) => {
    const row = rows[i], clip = cut?.clips?.length === rows.length ? cut.clips[i] : null
    const length = doc.shots[i].end - doc.shots[i].start
    const ordered = clip && clip.shot === id && String(row?.id) === id && length === clip.out - clip.in + clip.hold
    const version = ordered ? clip.version : row?.from
    if (!isId(version)) return null
    if (!tables.has(version)) tables.set(version, await store.readShots(film, version))
    const shot = tables.get(version)?.shots?.find(s => String(s.id) === id)
    if (!shot) return null
    const read = () => shot.clay ? readScene(scenePath(store, film, version, id)).catch(() => null) : null
    if (!ordered) return isUncutCopy(row, shot, version) ? { version, copied: true, scene: await read() } : null
    // A cut composed again from the footage names no source; its order and lengths are his, unless a shot has a new angle.
    const copied = row.from ? row.from === version && Number(row.speed ?? 1) === 1 && Number(row.hold || 0) === clip.hold
      && row.in === shot.start + clip.in && row.out === shot.start + clip.out
      : !processed.some(({ note, answer }) => note.kind === 'camera' && answer.verdict === 'fixed' && answer.shots?.includes(id))
    // Named as that take, but not the frames he chose: not what he ordered.
    if (row.from === version && !copied) return null
    const part = scene => trim(scene, clip.in, clip.out, clip.hold), scene = await read()
    return { version, copied, ordered: true, part, scene: scene && part(scene) }
  }
  const fixed = processed.filter(item => item.note.kind === 'clay' && item.answer.verdict === 'fixed')
  const writes = []
  for (const [i, row] of doc.shots.entries()) {
    const id = String(row.id), supplied = Object.hasOwn(clay, id), allowed = Object.hasOwn(drop, id)
    const edits = new Set(fixed.filter(item => String(item.note.shot.id) === id).map(item => item.note.id))
    const take = await takeOf(i, id)
    if (!supplied && !allowed && !previous.has(id) && !newest.has(id) && !take?.scene && !edits.size) continue
    // He split it in two: both parts have the one name, and there is no telling their white models apart.
    if (take?.ordered && !supplied && ids.indexOf(id) !== ids.lastIndexOf(id)) continue
    if (!isId(id) || storageKey(label) === 'edit' || keys.indexOf(storageKey(id)) !== keys.lastIndexOf(storageKey(id))) {
      return bad(`镜头 ${id} 的白模没法单独保存，请换个镜头号或版本号。`)
    }
    if (allowed) changed.push({ shots: [id], say: drop[id].trim() })
    let before, scene, fresh = []
    const poses = new Map(), names = new Map(), keyOf = x => `${x.path}@${x.f}`
    const protect = source => {
      for (const x of source.his || []) {
        poses.set(keyOf(x), x)
        names.set(x.path, nameOf(source, x.path.split('.')[0]))
      }
    }
    // What he moved on the take he then cut is cut with it.
    const edit = async note => {
      const moved = await readScene(scenePath(store, film, 'edit', note.clay))
      return take?.part && note.version === take.version ? take.part(moved) : moved
    }
    try {
      if (previous.has(id)) before = await readScene(scenePath(store, film, base, id))
      if (take?.ordered && take.scene) protect(take.scene)
      // His cut decides about the version it was made on, not about one that came after.
      if (newest.has(id) && !(take?.ordered && cut.base === latest)) {
        const now = latest === base ? before : await readScene(scenePath(store, film, latest, id))
        fresh = latest === base ? [] : now.his || []
        protect(now)
      } else if (before && !take?.ordered) protect(before)
      const held = new Map(poses)
      const asked = notes.filter(n => n?.kind === 'clay' && String(n.shot?.id) === id && (edits.has(n.id) || noteHasSentHistory(n))).sort(bySent)
      for (const [j, note] of asked.entries()) {
        if (asked.slice(j + 1).some(n => n.version === note.version)) continue
        if (edits.has(note.id)) {
          const now = await edit(note), kept = new Set((now.his || []).map(keyOf))
          const opened = await readScene(scenePath(store, film, note.version, id)).catch(() => null)
          // What an earlier one of his asked for and this one has put back is not asked for any more.
          for (const older of asked.slice(0, j).filter(n => n.version === note.version)) {
            for (const x of (await edit(older).catch(() => null))?.his || []) {
              if (!kept.has(keyOf(x)) && same(poses.get(keyOf(x)), x) && !opened?.his?.some(y => same(x, y))) poses.delete(keyOf(x))
            }
          }
          protect(now)
        } else if (note.answer?.verdict === 'fixed') {
          // Made in an earlier version, though he sent it after the ones above: where both moved a thing, this one stands.
          for (const x of (await edit(note).catch(() => null))?.his || []) if (held.has(keyOf(x))) poses.set(keyOf(x), held.get(keyOf(x)))
        }
      }
    } catch { return bad(`镜头 ${id} 原来的白模读不到，没法核对。`) }
    if (supplied) {
      try {
        scene = await readScene(resolve(dirname(deliveryPath), expandHome(clay[id])))
        const issues = problems(scene).slice(0, 3)
        if (issues.length) return bad(`镜头 ${id} 的白模有误：${issues.join('；')}。`)
      } catch { return bad(`镜头 ${id} 的白模读不到，请检查后再交。`) }
    } else if (take?.copied) {
      if (take.scene?.fps === doc.fps && take.scene.frames === row.end - row.start) scene = take.scene
    } else if (!take && before && !diff.includes(id) && before.fps === doc.fps) scene = before
    if (scene && (scene.frames !== row.end - row.start || scene.fps !== doc.fps)) return bad(`镜头 ${id} 的白模和片子时长或速度对不上。`)
    const his = [...poses.values()]
    const missing = scene ? lost(his, scene) : his
    if (missing.length && !allowed) {
      const what = [...new Set(missing.map(x => names.get(x.path)))].join('、')
      return { error: 'clay_lost', message: missing.some(x => fresh.includes(x))
        ? `镜头 ${id} 没保留他摆好的${what}：他在最新的 ${latest} 里摆过。请以 ${latest} 为底（--base ${latest}）再做。`
        : `镜头 ${id} 没保留他摆好的${what}。请照原样保留。` }
    }
    if (!scene) continue
    const kept = new Map()
    // A shot that came back shorter has no such late moment any more: it is kept as the last one.
    for (const x of [...his.filter(x => !missing.includes(x)), ...(supplied ? [] : scene.his || []).filter(x => !poses.has(keyOf(x)))]) {
      const y = x.f < scene.frames ? x : poseAt(scene, x.path, scene.frames - 1)
      if (y === x || !kept.has(keyOf(y))) kept.set(keyOf(y), y)
    }
    const saved = { ...scene, his: [...kept.values()] }
    if (redeliver && before) {
      if (same(saved, before)) continue
      if (notes.some(matches(label, id))) return bad(`镜头 ${id} 他已经动手摆了，板子上那份白模不换。不用再交，等他发来，照他摆的做。`)
    }
    row.clay = true
    writes.push([scenePath(store, film, label, id), JSON.stringify(saved) + '\n'])
  }
  return { added: writes.length, commit: async () => {
    for (const [path, data] of writes) await store.atomicWrite(path, data)
  } }
}
