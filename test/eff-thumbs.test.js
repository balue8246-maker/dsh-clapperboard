import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { copyFile, mkdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createStore } from '../host/store.js'
import { tempDir, minimalFilm, minimalShots, minimalVersion, makeVideo } from './helpers.js'

// reactions.js imports thumbFor from ./media.js. Route only that import through a
// counting dispatcher so the test can see exactly how many thumbnails collectTaste
// asks for; every other importer (and the default implementation) stays real.
const ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const mediaUrl = pathToFileURL(join(ROOT, 'host/media.js')).href
const reactionsUrl = pathToFileURL(join(ROOT, 'host/reactions.js')).href
const shimUrl = 'data:text/javascript;base64,' + Buffer.from(
  `export * from ${JSON.stringify(mediaUrl)}\nexport const thumbFor = (...args) => globalThis.__effThumbsThumbFor(...args)\n`,
).toString('base64')
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './media.js' && context.parentURL && context.parentURL.endsWith('/host/reactions.js')) {
      return { url: shimUrl, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})
const realMedia = await import(mediaUrl)
let thumbImpl = realMedia.thumbFor
globalThis.__effThumbsThumbFor = (...args) => thumbImpl(...args)
const { collectTaste } = await import(reactionsUrl)

test('thumbnail names stay distinct on folded volumes, bounded and inside the cache', async (t) => {
  const dir = await tempDir(t)
  const video = makeVideo(join(dir, 'v.mp4'), { frames: 24 })
  const store = { thumbsDir: () => dir, mediaPath: () => video }
  const legacy = join(dir, '__.jpg')
  await writeFile(legacy, 'stale')
  const long = 'x'.repeat(500)
  const seen = new Set()
  for (const id of ['开门', '关门', 'A', 'a', long, long + '2', '../x', '.._x', '/', '..']) {
    const path = await realMedia.thumbFor(store, 'f', 'v', {}, { id, start: 0, end: 24 })
    assert.ok(path)
    assert.equal(dirname(path), dir)
    assert.match(basename(path), /^[a-z0-9_~-]{1,96}\.jpg$/i)
    assert.ok(!seen.has(path.toLowerCase()))
    seen.add(path.toLowerCase())
    assert.equal((await readFile(path))[0], 0xff)
  }
  assert.equal(await readFile(legacy, 'utf8'), 'stale')
})

// Captured from the pre-change collectTaste on the 200-reaction fixture below.
// Normal: the fake returns /generated/<film>/<version>/<safeShotId>.jpg for every call.
const EXPECTED_NORMAL_JSON = "{\"more\":[{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a28\",\"description\":\"caption a28 / note a28\",\"thumbPath\":\"/generated/alpha/v01/a28.jpg\",\"at\":\"2026-01-01T00:03:19.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b02\",\"description\":\"note b02\",\"thumbPath\":\"/generated/beta/v01/b02.jpg\",\"at\":\"2026-01-01T00:03:17.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b06\",\"description\":\"note b06\",\"thumbPath\":\"/generated/beta/v02/b06.jpg\",\"at\":\"2026-01-01T00:03:15.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g13\",\"description\":\"caption g13 / note g13\",\"thumbPath\":\"/generated/gamma/v01/g13.jpg\",\"at\":\"2026-01-01T00:03:14.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a17\",\"description\":\"note a17\",\"thumbPath\":\"/generated/alpha/v01/a17.jpg\",\"at\":\"2026-01-01T00:03:12.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a21\",\"description\":\"note a21\",\"thumbPath\":\"/generated/alpha/v02/a21.jpg\",\"at\":\"2026-01-01T00:03:10.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b18\",\"description\":\"note b18\",\"thumbPath\":\"/generated/beta/v01/b18.jpg\",\"at\":\"2026-01-01T00:03:09.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g/02\",\"description\":\"note g/02\",\"thumbPath\":\"/generated/gamma/v01/g_02.jpg\",\"at\":\"2026-01-01T00:03:07.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a06\",\"description\":\"note a06\",\"thumbPath\":\"/generated/alpha/v01/a06.jpg\",\"at\":\"2026-01-01T00:03:05.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a33\",\"description\":\"note a33\",\"thumbPath\":\"/generated/alpha/v01/a33.jpg\",\"at\":\"2026-01-01T00:03:04.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b07\",\"description\":\"caption b07 / note b07\",\"thumbPath\":\"/generated/beta/v01/b07.jpg\",\"at\":\"2026-01-01T00:03:02.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b11\",\"description\":\"note b11\",\"thumbPath\":\"/generated/beta/v02/b11.jpg\",\"at\":\"2026-01-01T00:03:00.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g18\",\"description\":\"note g18\",\"thumbPath\":\"/generated/gamma/v01/g18.jpg\",\"at\":\"2026-01-01T00:02:59.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a22\",\"description\":\"caption a22 / note a22\",\"thumbPath\":\"/generated/alpha/v01/a22.jpg\",\"at\":\"2026-01-01T00:02:57.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a26\",\"description\":\"note a26\",\"thumbPath\":\"/generated/alpha/v02/a26.jpg\",\"at\":\"2026-01-01T00:02:55.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b23\",\"description\":\"note b23\",\"thumbPath\":\"/generated/beta/v01/b23.jpg\",\"at\":\"2026-01-01T00:02:54.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g07\",\"description\":\"caption g07 / note g07\",\"thumbPath\":\"/generated/gamma/v01/g07.jpg\",\"at\":\"2026-01-01T00:02:52.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a11\",\"description\":\"note a11\",\"thumbPath\":\"/generated/alpha/v01/a11.jpg\",\"at\":\"2026-01-01T00:02:50.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a38\",\"description\":\"note a38\",\"thumbPath\":\"/generated/alpha/v01/a38.jpg\",\"at\":\"2026-01-01T00:02:49.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b12\",\"description\":\"note b12\",\"thumbPath\":\"/generated/beta/v01/b12.jpg\",\"at\":\"2026-01-01T00:02:47.000Z\"}],\"less\":[{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a05\",\"description\":\"note a05\",\"thumbPath\":\"/generated/alpha/v02/a05.jpg\",\"at\":\"2026-01-01T00:03:18.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b29\",\"description\":\"note b29\",\"thumbPath\":\"/generated/beta/v01/b29.jpg\",\"at\":\"2026-01-01T00:03:16.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g40\",\"description\":\"caption g40 / note g40\",\"thumbPath\":\"/generated/gamma/v01/g40.jpg\",\"at\":\"2026-01-01T00:03:13.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a44\",\"description\":\"note a44\",\"thumbPath\":\"/generated/alpha/v01/a44.jpg\",\"at\":\"2026-01-01T00:03:11.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b45\",\"description\":\"note b45\",\"thumbPath\":\"/generated/beta/v01/b45.jpg\",\"at\":\"2026-01-01T00:03:08.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g29\",\"description\":\"note g29\",\"thumbPath\":\"/generated/gamma/v01/g29.jpg\",\"at\":\"2026-01-01T00:03:06.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a10\",\"description\":\"caption a10 / note a10\",\"thumbPath\":\"/generated/alpha/v02/a10.jpg\",\"at\":\"2026-01-01T00:03:03.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b34\",\"description\":\"caption b34 / note b34\",\"thumbPath\":\"/generated/beta/v01/b34.jpg\",\"at\":\"2026-01-01T00:03:01.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g45\",\"description\":\"note g45\",\"thumbPath\":\"/generated/gamma/v01/g45.jpg\",\"at\":\"2026-01-01T00:02:58.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a49\",\"description\":\"caption a49 / note a49\",\"thumbPath\":\"/generated/alpha/v01/a49.jpg\",\"at\":\"2026-01-01T00:02:56.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b50\",\"description\":\"note b50\",\"thumbPath\":\"/generated/beta/v01/b50.jpg\",\"at\":\"2026-01-01T00:02:53.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g34\",\"description\":\"caption g34 / note g34\",\"thumbPath\":\"/generated/gamma/v01/g34.jpg\",\"at\":\"2026-01-01T00:02:51.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a15\",\"description\":\"note a15\",\"thumbPath\":\"/generated/alpha/v02/a15.jpg\",\"at\":\"2026-01-01T00:02:48.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b39\",\"description\":\"note b39\",\"thumbPath\":\"/generated/beta/v01/b39.jpg\",\"at\":\"2026-01-01T00:02:46.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g50\",\"description\":\"note g50\",\"thumbPath\":\"/generated/gamma/v01/g50.jpg\",\"at\":\"2026-01-01T00:02:43.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a04\",\"description\":\"caption a04 / note a04\",\"thumbPath\":\"/generated/alpha/v02/a04.jpg\",\"at\":\"2026-01-01T00:02:41.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b05\",\"description\":\"note b05\",\"thumbPath\":\"/generated/beta/v02/b05.jpg\",\"at\":\"2026-01-01T00:02:38.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g39\",\"description\":\"note g39\",\"thumbPath\":\"/generated/gamma/v01/g39.jpg\",\"at\":\"2026-01-01T00:02:36.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a20\",\"description\":\"note a20\",\"thumbPath\":\"/generated/alpha/v02/a20.jpg\",\"at\":\"2026-01-01T00:02:33.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b44\",\"description\":\"note b44\",\"thumbPath\":\"/generated/beta/v01/b44.jpg\",\"at\":\"2026-01-01T00:02:31.000Z\"}]}"
// Failure: alpha/v01/a28 and gamma/v01/g40 throw, gamma/v01/g/02 and beta/v01/b29
// return null; the four entries must keep the cache-path fallback.
const EXPECTED_FAILURE_JSON = "{\"more\":[{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a28\",\"description\":\"caption a28 / note a28\",\"thumbPath\":\"<DIR>/store/films/alpha/thumbs/v01/a28~690ed9078f3dbf01194896946bd91ee1.jpg\",\"at\":\"2026-01-01T00:03:19.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b02\",\"description\":\"note b02\",\"thumbPath\":\"/generated/beta/v01/b02.jpg\",\"at\":\"2026-01-01T00:03:17.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b06\",\"description\":\"note b06\",\"thumbPath\":\"/generated/beta/v02/b06.jpg\",\"at\":\"2026-01-01T00:03:15.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g13\",\"description\":\"caption g13 / note g13\",\"thumbPath\":\"/generated/gamma/v01/g13.jpg\",\"at\":\"2026-01-01T00:03:14.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a17\",\"description\":\"note a17\",\"thumbPath\":\"/generated/alpha/v01/a17.jpg\",\"at\":\"2026-01-01T00:03:12.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a21\",\"description\":\"note a21\",\"thumbPath\":\"/generated/alpha/v02/a21.jpg\",\"at\":\"2026-01-01T00:03:10.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b18\",\"description\":\"note b18\",\"thumbPath\":\"/generated/beta/v01/b18.jpg\",\"at\":\"2026-01-01T00:03:09.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g/02\",\"description\":\"note g/02\",\"thumbPath\":\"<DIR>/store/films/gamma/thumbs/v01/g_02~48a7e60a5ae47e913901cdd19492f748.jpg\",\"at\":\"2026-01-01T00:03:07.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a06\",\"description\":\"note a06\",\"thumbPath\":\"/generated/alpha/v01/a06.jpg\",\"at\":\"2026-01-01T00:03:05.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a33\",\"description\":\"note a33\",\"thumbPath\":\"/generated/alpha/v01/a33.jpg\",\"at\":\"2026-01-01T00:03:04.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b07\",\"description\":\"caption b07 / note b07\",\"thumbPath\":\"/generated/beta/v01/b07.jpg\",\"at\":\"2026-01-01T00:03:02.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b11\",\"description\":\"note b11\",\"thumbPath\":\"/generated/beta/v02/b11.jpg\",\"at\":\"2026-01-01T00:03:00.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g18\",\"description\":\"note g18\",\"thumbPath\":\"/generated/gamma/v01/g18.jpg\",\"at\":\"2026-01-01T00:02:59.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a22\",\"description\":\"caption a22 / note a22\",\"thumbPath\":\"/generated/alpha/v01/a22.jpg\",\"at\":\"2026-01-01T00:02:57.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a26\",\"description\":\"note a26\",\"thumbPath\":\"/generated/alpha/v02/a26.jpg\",\"at\":\"2026-01-01T00:02:55.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b23\",\"description\":\"note b23\",\"thumbPath\":\"/generated/beta/v01/b23.jpg\",\"at\":\"2026-01-01T00:02:54.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g07\",\"description\":\"caption g07 / note g07\",\"thumbPath\":\"/generated/gamma/v01/g07.jpg\",\"at\":\"2026-01-01T00:02:52.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a11\",\"description\":\"note a11\",\"thumbPath\":\"/generated/alpha/v01/a11.jpg\",\"at\":\"2026-01-01T00:02:50.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a38\",\"description\":\"note a38\",\"thumbPath\":\"/generated/alpha/v01/a38.jpg\",\"at\":\"2026-01-01T00:02:49.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b12\",\"description\":\"note b12\",\"thumbPath\":\"/generated/beta/v01/b12.jpg\",\"at\":\"2026-01-01T00:02:47.000Z\"}],\"less\":[{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a05\",\"description\":\"note a05\",\"thumbPath\":\"/generated/alpha/v02/a05.jpg\",\"at\":\"2026-01-01T00:03:18.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b29\",\"description\":\"note b29\",\"thumbPath\":\"<DIR>/store/films/beta/thumbs/v01/b29~f2fa4d6e755147e96fa35884627d46ac.jpg\",\"at\":\"2026-01-01T00:03:16.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g40\",\"description\":\"caption g40 / note g40\",\"thumbPath\":\"<DIR>/store/films/gamma/thumbs/v01/g40~be3462ffb0e7ddfabed20df9471f4a18.jpg\",\"at\":\"2026-01-01T00:03:13.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a44\",\"description\":\"note a44\",\"thumbPath\":\"/generated/alpha/v01/a44.jpg\",\"at\":\"2026-01-01T00:03:11.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b45\",\"description\":\"note b45\",\"thumbPath\":\"/generated/beta/v01/b45.jpg\",\"at\":\"2026-01-01T00:03:08.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g29\",\"description\":\"note g29\",\"thumbPath\":\"/generated/gamma/v01/g29.jpg\",\"at\":\"2026-01-01T00:03:06.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a10\",\"description\":\"caption a10 / note a10\",\"thumbPath\":\"/generated/alpha/v02/a10.jpg\",\"at\":\"2026-01-01T00:03:03.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b34\",\"description\":\"caption b34 / note b34\",\"thumbPath\":\"/generated/beta/v01/b34.jpg\",\"at\":\"2026-01-01T00:03:01.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g45\",\"description\":\"note g45\",\"thumbPath\":\"/generated/gamma/v01/g45.jpg\",\"at\":\"2026-01-01T00:02:58.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v01\",\"shot\":\"a49\",\"description\":\"caption a49 / note a49\",\"thumbPath\":\"/generated/alpha/v01/a49.jpg\",\"at\":\"2026-01-01T00:02:56.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b50\",\"description\":\"note b50\",\"thumbPath\":\"/generated/beta/v01/b50.jpg\",\"at\":\"2026-01-01T00:02:53.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g34\",\"description\":\"caption g34 / note g34\",\"thumbPath\":\"/generated/gamma/v01/g34.jpg\",\"at\":\"2026-01-01T00:02:51.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a15\",\"description\":\"note a15\",\"thumbPath\":\"/generated/alpha/v02/a15.jpg\",\"at\":\"2026-01-01T00:02:48.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b39\",\"description\":\"note b39\",\"thumbPath\":\"/generated/beta/v01/b39.jpg\",\"at\":\"2026-01-01T00:02:46.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g50\",\"description\":\"note g50\",\"thumbPath\":\"/generated/gamma/v01/g50.jpg\",\"at\":\"2026-01-01T00:02:43.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a04\",\"description\":\"caption a04 / note a04\",\"thumbPath\":\"/generated/alpha/v02/a04.jpg\",\"at\":\"2026-01-01T00:02:41.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v02\",\"shot\":\"b05\",\"description\":\"note b05\",\"thumbPath\":\"/generated/beta/v02/b05.jpg\",\"at\":\"2026-01-01T00:02:38.000Z\"},{\"filmId\":\"gamma\",\"filmTitle\":\"片丙\",\"version\":\"v01\",\"shot\":\"g39\",\"description\":\"note g39\",\"thumbPath\":\"/generated/gamma/v01/g39.jpg\",\"at\":\"2026-01-01T00:02:36.000Z\"},{\"filmId\":\"alpha\",\"filmTitle\":\"片甲\",\"version\":\"v02\",\"shot\":\"a20\",\"description\":\"note a20\",\"thumbPath\":\"/generated/alpha/v02/a20.jpg\",\"at\":\"2026-01-01T00:02:33.000Z\"},{\"filmId\":\"beta\",\"filmTitle\":\"片乙\",\"version\":\"v01\",\"shot\":\"b44\",\"description\":\"note b44\",\"thumbPath\":\"/generated/beta/v01/b44.jpg\",\"at\":\"2026-01-01T00:02:31.000Z\"}]}"
const EXPECTED_NORMAL = JSON.parse(EXPECTED_NORMAL_JSON)
const selectedKey = (entry) => `${entry.filmId}/${entry.version}/${entry.shot}`
const EXPECTED_SELECTED_KEYS = new Set([...EXPECTED_NORMAL.more, ...EXPECTED_NORMAL.less].map(selectedKey))

const safeShotId = (id) => String(id).replace(/[^a-z0-9._-]/gi, '_')
const generatedPath = (filmId, version, shotId) => `/generated/${filmId}/${version}/${safeShotId(shotId)}.jpg`
const keysOf = (list) => list.map(selectedKey)

function shotsFor(prefix, count, special = {}) {
  const shots = []
  for (let j = 0; j < count; j++) {
    const id = special[j] || `${prefix}${String(j + 1).padStart(2, '0')}`
    const shot = { id, start: j * 12, end: j * 12 + 12, kind: 'code', motion: 'info', note: `note ${id}` }
    if (j % 3 === 0) shot.caption = `caption ${id}`
    shots.push(shot)
  }
  return { fps: 24, frames: count * 12, size: [64, 36], shots }
}

/** 3 films, 5 versions, 200 valid reactions plus bad ones, a missing `at`, and a tie across the cut. */
async function buildTasteFixture(dir) {
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  const plans = [
    { film: 'alpha', title: '片甲', versions: [['v01', shotsFor('a', 50)], ['v02', shotsFor('a', 30)]] },
    { film: 'beta', title: '片乙', versions: [['v01', shotsFor('b', 50)], ['v02', shotsFor('b', 20)]] },
    { film: 'gamma', title: '片丙', versions: [['v01', shotsFor('g', 50, { 1: 'g/02' })]] },
  ]
  for (const plan of plans) {
    await store.createFilm(minimalFilm(plan.film, { title: plan.title }))
    await store.writeVersions(plan.film, plan.versions.map(([label]) => minimalVersion(label)))
    for (const [label, doc] of plan.versions) await store.writeShots(plan.film, label, doc)
  }
  const base = Date.UTC(2026, 0, 1)
  const byFilm = { alpha: [], beta: [], gamma: [] }
  let i = 0
  for (const plan of plans) {
    for (const [label, doc] of plan.versions) {
      for (const shot of doc.shots) {
        let at = new Date(base + ((i * 37) % 200) * 1000).toISOString()
        // Same timestamp as i=91: i=91 is the 20th "more", i=145 the 21st, so a
        // stable sort must keep i=91 and drop i=145.
        if (i === 145) at = new Date(base + ((91 * 37) % 200) * 1000).toISOString()
        const item = { version: label, shot: shot.id, value: i % 5 < 3 ? 'more' : 'less' }
        if (i !== 79) item.at = at // one valid reaction without `at`
        byFilm[plan.film].push(item)
        i++
      }
    }
  }
  assert.equal(i, 200)
  byFilm.alpha.push({ version: 'v99', shot: 'a01', value: 'more', at: new Date(base + 999999000).toISOString() })
  byFilm.alpha.push({ version: 'v01', shot: 'zz', value: 'more', at: new Date(base + 999998000).toISOString() })
  byFilm.alpha.push({ version: 'v01', shot: 'a01', value: 'meh', at: new Date(base + 999997000).toISOString() })
  byFilm.beta.push(null)
  for (const film of Object.keys(byFilm)) {
    await store.atomicWrite(join(store.filmDir(film), 'reactions.json'), JSON.stringify({ reactions: byFilm[film] }, null, 2))
  }
  return store
}

test('taste: 200 reactions only request thumbnails for the 40 selected entries; output is identical', async (t) => {
  const dir = await tempDir(t)
  const store = await buildTasteFixture(dir)
  const calls = []
  let active = 0
  let maxActive = 0
  const previous = thumbImpl
  t.after(() => { thumbImpl = previous })
  thumbImpl = async (storeArg, filmId, versionLabel, shotsDoc, shot) => {
    calls.push(`${filmId}/${versionLabel}/${shot.id}`)
    active++
    maxActive = Math.max(maxActive, active)
    try {
      await new Promise((resolve) => setTimeout(resolve, 2))
    } finally {
      active--
    }
    return generatedPath(filmId, versionLabel, shot.id)
  }
  const result = await collectTaste(store)
  assert.equal(calls.length, 40)
  assert.ok(calls.length <= result.more.length + result.less.length)
  assert.equal(result.more.length + result.less.length, 40)
  assert.deepEqual(new Set(calls), EXPECTED_SELECTED_KEYS)
  assert.ok(maxActive > 1, `expected thumbnail requests to run concurrently, saw ${maxActive} in flight`)
  assert.ok(maxActive <= 4, `expected at most 4 thumbnail requests in flight, saw ${maxActive}`)
  assert.equal(JSON.stringify(result), EXPECTED_NORMAL_JSON)
  assert.deepEqual(result, EXPECTED_NORMAL)
})

test('taste: failed selected thumbnails keep the fallback paths in place; unselected ones are never requested', async (t) => {
  const dir = await tempDir(t)
  const store = await buildTasteFixture(dir)
  const failKeys = new Map([
    ['alpha/v01/a28', 'throw'],
    ['gamma/v01/g40', 'throw'],
    ['gamma/v01/g/02', 'null'],
    ['beta/v01/b29', 'null'],
  ])
  const calls = []
  const previous = thumbImpl
  t.after(() => { thumbImpl = previous })
  thumbImpl = async (storeArg, filmId, versionLabel, shotsDoc, shot) => {
    const key = `${filmId}/${versionLabel}/${shot.id}`
    calls.push(key)
    assert.ok(EXPECTED_SELECTED_KEYS.has(key), `unselected reaction asked for a thumbnail: ${key}`)
    const mode = failKeys.get(key)
    if (mode === 'throw') throw new Error(`boom ${key}`)
    if (mode === 'null') return null
    return generatedPath(filmId, versionLabel, shot.id)
  }
  const result = await collectTaste(store)
  assert.equal(calls.length, 40)
  assert.ok(calls.length <= result.more.length + result.less.length)
  assert.deepEqual(new Set(calls), EXPECTED_SELECTED_KEYS)
  const actual = JSON.stringify(result).split(dir).join('<DIR>')
  assert.equal(actual, EXPECTED_FAILURE_JSON)
  assert.deepEqual(result, JSON.parse(EXPECTED_FAILURE_JSON.replaceAll('<DIR>', dir)))
  for (const [key, mode] of failKeys) {
    const [filmId, version, ...rest] = key.split('/')
    const shotId = rest.join('/')
    const entry = [...result.more, ...result.less].find((item) => selectedKey(item) === key)
    assert.ok(entry, `failed entry missing: ${key}`)
    assert.equal(entry.thumbPath, join(store.thumbsDir(filmId, version), `${realMedia.imageStem(shotId)}.jpg`), `${mode} fallback for ${key}`)
  }
  const normalByKey = new Map([...EXPECTED_NORMAL.more, ...EXPECTED_NORMAL.less].map((item) => [selectedKey(item), item]))
  for (const item of [...result.more, ...result.less]) {
    const expected = normalByKey.get(selectedKey(item))
    assert.ok(expected)
    const key = selectedKey(item)
    const want = failKeys.has(key)
      ? join(store.thumbsDir(item.filmId, item.version), `${realMedia.imageStem(item.shot)}.jpg`)
      : expected.thumbPath
    assert.equal(item.thumbPath, want, `thumbPath for ${key}`)
    assert.deepEqual({ ...item, thumbPath: '' }, { ...expected, thumbPath: '' }, `fields for ${key}`)
  }
})

test('taste: existing fresh thumbnails are kept and unselected reactions create no thumbnail files', async (t) => {
  const dir = await tempDir(t)
  const store = createStore({ root: join(dir, 'store'), filmsRoot: join(dir, 'films') })
  await store.createFilm(minimalFilm('cache', { title: '缓存片' }))
  await store.writeVersions('cache', [minimalVersion('v01', { video: 'media/v01.mp4' })])
  const shots = []
  const reactions = []
  for (let j = 1; j <= 25; j++) {
    const id = `s${String(j).padStart(2, '0')}`
    const shot = { id, start: (j - 1) * 12, end: j * 12, kind: 'code', motion: 'info', note: `note ${id}` }
    shots.push(shot)
    reactions.push({ version: 'v01', shot: id, value: 'more', at: new Date(Date.UTC(2026, 0, 1) + j * 1000).toISOString() })
  }
  await store.writeShots('cache', 'v01', minimalShots({ fps: 24, frames: 300, shots }))
  await mkdir(join(store.filmDir('cache'), 'media'), { recursive: true })
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  await copyFile(makeVideo(join(work, 'cache.mp4'), { color: 'blue', frames: 300 }), store.mediaPath('cache', 'v01'))
  await store.atomicWrite(join(store.filmDir('cache'), 'reactions.json'), JSON.stringify({ reactions }, null, 2))
  // Shots s06..s25 are the 20 newest; s01..s05 are not shown in taste.
  const selectedIds = new Set(Array.from({ length: 20 }, (_, k) => `s${String(k + 6).padStart(2, '0')}`))
  const kept = []
  const future = new Date(Date.now() + 60_000)
  for (const id of selectedIds) {
    if ((Number(id.slice(1)) % 2) !== 0) continue // even shots keep a pre-existing fresh thumb
    const out = join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem(id)}.jpg`)
    await mkdir(store.thumbsDir('cache', 'v01'), { recursive: true })
    await writeFile(out, `sentinel-${id}`)
    await utimes(out, future, future)
    kept.push(id)
  }
  assert.equal(kept.length, 10)
  const calls = []
  const previous = thumbImpl
  t.after(() => { thumbImpl = previous })
  thumbImpl = async (...args) => {
    calls.push(`${args[1]}/${args[2]}/${args[4].id}`)
    return realMedia.thumbFor(...args)
  }
  const before = new Map()
  for (const id of kept) {
    const out = join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem(id)}.jpg`)
    before.set(id, { mtimeMs: (await stat(out)).mtimeMs, bytes: await readFile(out, 'utf8') })
  }
  const result = await collectTaste(store)
  assert.deepEqual(keysOf(result.more), Array.from({ length: 20 }, (_, k) => `cache/v01/s${String(25 - k).padStart(2, '0')}`))
  assert.equal(result.less.length, 0)
  assert.equal(calls.length, 20)
  for (const id of kept) {
    const out = join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem(id)}.jpg`)
    assert.equal(await readFile(out, 'utf8'), before.get(id).bytes, `existing thumbnail ${id} was rewritten`)
    assert.equal((await stat(out)).mtimeMs, before.get(id).mtimeMs, `existing thumbnail ${id} mtime changed`)
  }
  for (const id of selectedIds) {
    if (kept.includes(id)) continue
    const out = join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem(id)}.jpg`)
    assert.ok(existsSync(out) && (await stat(out)).size > 0, `selected thumbnail ${id} was not generated`)
  }
  for (let j = 1; j <= 5; j++) {
    const out = join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem('s0' + j)}.jpg`)
    assert.equal(existsSync(out), false, `unselected thumbnail s0${j} should not be generated`)
  }
  for (const entry of result.more) assert.equal(entry.thumbPath, join(store.thumbsDir('cache', 'v01'), `${realMedia.imageStem(entry.shot)}.jpg`))
})
