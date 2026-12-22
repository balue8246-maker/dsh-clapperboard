// 三版选片 → the film. The combined cut goes through the same door as every other delivery (publishDelivery), so it gets
// a version, a shot table, thumbnails and the lamp like any cut; nothing here writes the film's own files.
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishDelivery } from './publish.js'
import { tryCut } from './try-render.js'

export async function publishTry(store, film, edit, head) {
  const cut = await tryCut(store, film, edit)
  if (cut.error) return cut
  const versions = await store.readVersions(film), last = versions.at(-1)
  // Pressed twice, or pressed again after opening this screen later: the film already ends on this very cut.
  if (last?.source?.sha256 === edit.output.id) return { ok: true, label: last.label }
  const labels = new Set(versions.map(v => String(v.label).toLowerCase()))
  let n = labels.size, label
  do { label = 'v' + String(++n).padStart(2, '0') } while (labels.has(label))
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'cb-try-'))
  try {
    const timeline = join(dir, 'timeline.json'), path = join(dir, 'delivery.json')
    await writeFile(timeline, JSON.stringify({ fps: cut.fps, frames: cut.frames, size: cut.size,
      shots: cut.shots.map(({ pick, start, end }, i) => ({ id: 's' + (i+1), start, end, kind: 'try',
        note: 'ABC'[pick] + ' 版', caption: `第 ${i+1} 段 · ${'ABC'[pick]} 版` })) }))
    await writeFile(path, JSON.stringify({ film, label, video: cut.path, timeline,
      say: `你从${edit.assets.every(Boolean) ? '三' : '两'}段视频里挑着拼的，一共 ${cut.shots.length} 个镜头。` }))
    const done = await publishDelivery(store, film, path, null, { head, tryCut: true })
    // `newer`: the film moved on, not his choices. The screen keeps them and lets him put the cut after the new version.
    return done.ok ? { ok: true, label } : done.error === 'stale' ? { error: 'newer', status: 409 } : { error: 'try_render_failed' }
  } finally { await rm(dir, { recursive: true, force: true }) }
}
