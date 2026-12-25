/**
 * What a version was made from, kept beside it: the idea (BRIEF.md as it stood), the picture each shot was filmed after,
 * next to what is already there: its line (shots/), its white model (clay/), the film (media/).
 * The director's own folder can be moved, tidied or belong to someone else; this copy is what a later director starts from.
 * Nothing here is asked of the owner and nothing here can fail a delivery: a layer that is not known is left out and said so.
 */
import { copyFile, mkdir, readFile, realpath, rename, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, extname, join, resolve } from 'node:path'
import { expandHome, isId } from './store.js'

const PICTURES = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const MAX_PICTURE = 40e6, MAX_IDEA = 64e3
const real = path => realpath(path).catch(() => null)
const tablePath = (store, film, label) => join(store.filmDir(film), 'layers', `${label}.json`)

export async function readLayers(store, film, label) {
  if (!isId(film) || !isId(label)) return null
  try {
    const table = JSON.parse(await readFile(tablePath(store, film, label), 'utf8'))
    return table && typeof table === 'object' ? { idea: typeof table.idea === 'string' ? table.idea : '', pictures: table.pictures && typeof table.pictures === 'object' ? table.pictures : {} } : null
  } catch { return null }
}

/** Generated file → the picture it was generated after, null when it was made from words alone, from the log gen.py keeps. A later take of the same name wins. */
async function filmedAfter(dir) {
  const made = new Map()
  const log = await readFile(join(dir, 'gen', 'calls.jsonl'), 'utf8').catch(() => '')
  for (const line of log.split('\n')) {
    let call
    try { call = JSON.parse(line) } catch { continue }
    const p = call?.params || {}, picture = [p.first_frame, p.image, ...(Array.isArray(p.refs) ? p.refs : [])].find(x => typeof x === 'string' && x)
    if (call?.status !== 'ok') continue
    for (const out of [call.output, ...(Array.isArray(call.outputs) ? call.outputs : [])]) {
      const file = typeof out === 'string' && await real(resolve(dir, out))
      if (file) made.set(file, picture ? resolve(dir, picture) : null)
    }
  }
  return made
}

async function keep(store, film, path) {
  const ext = extname(path).toLowerCase(), info = await stat(path).catch(() => null)
  if (!PICTURES.has(ext) || !info?.isFile() || info.size > MAX_PICTURE) return null
  const name = createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 32) + ext
  const folder = join(store.filmDir(film), 'layers', 'pic'), to = join(folder, name)
  if (!await stat(to).catch(() => null)) {
    await mkdir(folder, { recursive: true })
    await copyFile(path, `${to}.tmp`)
    await rename(`${to}.tmp`, to)
  }
  return name
}

/**
 * dir: the director's folder. cut/cutPath: the cut this version was assembled from. rows: the timeline as delivered.
 * A shot that was not made again keeps the picture it had; one put back from another version brings that one's.
 * Returns the generated shots whose file is not the one the log knows (trimmed, composited) and whose picture nobody named.
 */
export async function saveLayers(store, film, { label, base, dir, shots, cut, cutPath, rows = [], diff = [] }) {
  const before = base ? await readLayers(store, film, base) : null
  const already = await readLayers(store, film, label)
  const brief = dir ? await readFile(join(dir, 'BRIEF.md'), 'utf8').catch(() => '') : ''
  const made = dir ? await filmedAfter(dir) : new Map()
  const entries = new Map((cut?.shots || []).filter(Boolean).map(shot => [String(shot.id), shot]))
  const from = new Map(rows.filter(row => isId(row?.from)).map(row => [String(row.id), row.from]))
  const pictures = {}, unnamed = []
  for (const { id: raw } of shots) {
    const id = String(raw), entry = entries.get(id), at = path => resolve(cutPath ? dirname(cutPath) : dir, expandHome(path))
    const src = typeof entry?.src === 'string' ? await real(at(entry.src)) : null
    // The log says what this very file was generated after; a written `picture` may have been copied along from an older cut.
    const named = src && made.get(src) || (typeof entry?.picture === 'string' && entry.picture ? at(entry.picture) : null)
    pictures[id] = named && await keep(store, film, named)
      || from.has(id) && (await readLayers(store, film, from.get(id)))?.pictures[id]
      || already?.pictures[id]
      || !diff.includes(id) && before?.pictures[id]
      || undefined
    if (!pictures[id] && made.size && src && !made.has(src) && /^gen-/.test(entry.kind || '')) unnamed.push(id)
  }
  const idea = brief.trim() && Buffer.byteLength(brief) <= MAX_IDEA ? brief : already?.idea || before?.idea || ''
  await store.atomicWrite(tablePath(store, film, label), JSON.stringify({ idea, pictures }, null, 2) + '\n')
  return unnamed
}

/** A copied film takes along the layers of the one version it starts from. */
export async function copyLayers(fromDir, toDir, label) {
  const file = join(fromDir, 'layers', `${label}.json`)
  let table
  try { table = JSON.parse(await readFile(file, 'utf8')) } catch { return }
  await mkdir(join(toDir, 'layers', 'pic'), { recursive: true })
  for (const name of new Set(Object.values(table.pictures || {}))) {
    if (/^[a-f0-9]{32}\.[a-z]+$/.test(name)) await copyFile(join(fromDir, 'layers', 'pic', name), join(toDir, 'layers', 'pic', name)).catch(() => {})
  }
  await copyFile(file, join(toDir, 'layers', `${label}.json`))
}

/** The whole version from the idea down, as the director reads it: every layer with the file it is in. */
export async function layerLines(store, film, label) {
  const table = await store.readShots(film.id, label)
  if (!Array.isArray(table?.shots)) return [`${label} 的镜头表读不到。`]
  const kept = await readLayers(store, film.id, label), root = store.filmDir(film.id)
  const lines = [`《${film.title}》${label}，从想法到成片一层一层都在下面。改哪一层，就从那一层往下只重做这一镜；上面的层、别的镜头照旧。`,
    '', '想法：', kept?.idea.trim() || '（这一版没存。看 dir 里的 BRIEF.md，没有就问他想拍什么。）', '']
  for (const shot of table.shots) {
    const id = String(shot.id), picture = kept?.pictures[id]
    lines.push(`镜头 ${id}（${shot.start}–${shot.end - 1} 帧）`, `  脚本：${[shot.caption, shot.note].filter(Boolean).join('。') || '（没写）'}`)
    const words = (shot.texts || []).map(x => x?.text).filter(Boolean)
    if (words.length) lines.push(`  画面上的字：${words.join(' / ')}`)
    lines.push(`  画面：${picture ? join(root, 'layers', 'pic', picture) : `（没记下照哪张图拍的，要看长相就从成片截第 ${Math.floor((shot.start + shot.end) / 2)} 帧）`}`,
      `  白模：${shot.clay ? join(root, 'clay', label, `${id}.json`) : '（没有）'}`)
  }
  lines.push('', `成片：${store.mediaPath(film.id, label)}`)
  return lines
}
