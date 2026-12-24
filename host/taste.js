/**
 * 口味: what the owner wants in every film. One markdown file, the only copy, read and changed by the board's 「口味」 page
 * and read by the director before it starts (clapperboard_film). It lives beside the skill's own settings, outside the
 * plugin, so an update or a removal never touches it. `taste` in config.json names the file.
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const MAX_TASTE = 200_000
const revOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

export function createTaste({ home = homedir() } = {}) {
  const dir = join(home, '.config/codetovideo')
  let last = Promise.resolve()

  async function file() {
    let name
    try { name = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))?.taste } catch { /* none, or not readable: the plain name */ }
    return join(dir, 'taste', `${typeof name === 'string' && /^[\p{L}\p{N}_-]{1,64}$/u.test(name) ? name : 'mine'}.md`)
  }

  async function read() {
    const path = await file()
    try {
      const text = await readFile(path, 'utf8')
      return { path, text, rev: revOf(text) }
    } catch (error) {
      if (error?.code === 'ENOENT') return { path, text: '', rev: revOf('') }
      throw error
    }
  }

  // `rev` is the text he was looking at. The director may have written to the file since: then nothing is saved here and the
  // page takes the new text first.
  function write({ text, rev }) {
    const next = last.then(async () => {
      const now = await read()
      if (now.rev !== rev) return { stale: true }
      await mkdir(dirname(now.path), { recursive: true })
      if (now.text) await copyFile(now.path, `${now.path}.bak`)
      await writeFile(`${now.path}.tmp`, text)
      await rename(`${now.path}.tmp`, now.path)
      return { text, rev: revOf(text) }
    })
    last = next.catch(() => {})
    return next
  }

  // For the director: where it is and what to do with it. The words themselves stay in the file.
  async function forDirector() {
    const { path, text } = await read(), n = (text.match(/^- /gm) || []).length
    const add = '他说「以后都这样」时，问过他再往里加一条：一条一行，「- 」开头，放在合适的「## 」小标题下，带他的原话和日期。他在板子的「口味」里看得到，也能改'
    return n ? `他的口味清单：${path}（${n} 条，开工前先读完。这部片他另有说法的，以他现在说的为准。${add}）` : `他的口味清单还是空的：${path}（${add}）`
  }

  return { read, write, forDirector }
}
