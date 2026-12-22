import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { readBody, skipBody } from '../host/body.js'
import { start } from '../index.js'
import { tempDir } from './helpers.js'

/** A body that never ends by itself: it counts what was pulled out of it and notices being cancelled, which would cut the connection. */
function endless(headers = {}) {
  const seen = { bytes: 0, cancelled: false }
  const body = new ReadableStream({
    pull(controller) {
      seen.bytes += 65536
      controller.enqueue(new Uint8Array(65536).fill(0x20))
    },
    cancel() { seen.cancelled = true },
  }, { highWaterMark: 0 })
  return { seen, request: new Request('http://local/api/clapperboard.note', { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'application/json', ...headers } }) }
}

test('body: stops at the limit when the size was not announced, and does not read on', async () => {
  const { seen, request } = endless()
  assert.equal(await readBody(request, 200000), null)
  assert.ok(seen.bytes <= 200000 + 65536, `read ${seen.bytes}`)
  assert.equal(seen.cancelled, false)
  assert.equal(request.body.locked, false)
})

test('body: an announced size over the limit is refused before anything is read', async () => {
  const { seen, request } = endless({ 'content-length': '200001' })
  assert.equal(await readBody(request, 200000), null)
  assert.equal(seen.bytes, 0)
})

test('body: exactly the limit passes, characters split between chunks survive, and no body is empty', async () => {
  const text = '把水面压暗', bytes = Buffer.from(text)
  const body = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close() } })
  const read = await readBody(new Request('http://local', { method: 'POST', body, duplex: 'half' }), bytes.length)
  assert.equal(read.toString('utf8'), text)
  assert.equal(await readBody(new Request('http://local', { method: 'POST', body: bytes }), bytes.length - 1), null)
  assert.equal((await readBody(new Request('http://local', { method: 'POST' }), 10)).length, 0)
})

test('body: what is left is let go up to a bound, and a body already read or given up is no problem', async () => {
  const { seen, request } = endless()
  await skipBody(request, 500000)
  assert.ok(seen.bytes > 500000 && seen.bytes <= 500000 + 2 * 65536, `read ${seen.bytes}`)
  const read = new Request('http://local', { method: 'POST', body: 'abc' })
  await read.text()
  await skipBody(read)
  const dropped = endless().request
  await dropped.body.cancel()
  await skipBody(dropped)
  await skipBody(new Request('http://local'))
})

test('body: the plugin asks DSH for the body as it arrives, so its own limit is the one that counts', async (t) => {
  const dir = await tempDir(t), oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, '.dsh')
  t.after(() => { if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome })
  const routes = []
  const child = { get: () => undefined, effect: (fn) => fn(), connection: { fetch: { register: (route) => { routes.push(route); return () => {} } } } }
  const ctx = { get: () => undefined, inject: (deps, cb) => { if (deps.includes('connection')) cb(child) } }
  const started = start(ctx, { filmsRoot: join(dir, 'films') })
  assert.ok(routes.length > 50 && routes.every((route) => route.requestBody === 'streaming'))
  await started

  // The same hand-over as DSH's bridge for a streaming route (dsh-client-connection, http-bridge.ts), which drops the
  // connection right after the answer when the body was not read to its end.
  const server = createServer(async (req, res) => {
    const route = routes.find((item) => item.path === req.url && item.methods.includes('POST'))
    const response = await route.fetch(new Request('http://local' + req.url, { method: 'POST', headers: req.headers, body: Readable.toWeb(req), duplex: 'half' }))
    const unread = !req.readableEnded
    res.writeHead(response.status, unread ? { connection: 'close' } : {})
    res.end(await response.text())
    if (unread) req.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const post = (path, bytes, headers) => new Promise((resolve, reject) => {
    const req = httpRequest({ port: server.address().port, path, method: 'POST', headers }, async (res) => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode, connection: res.headers.connection, text })
    })
    req.on('error', reject)
    Readable.from((function* () { for (let left = bytes; left > 0; left -= 1048576) yield Buffer.alloc(Math.min(left, 1048576), 0x20) })()).pipe(req)
  })
  const json = { 'content-type': 'application/json' }, big = 40 * 1024 * 1024
  for (const [name, path, bytes, headers] of [
    ['too large, size not announced', '/api/clapperboard.note', big, json],
    ['too large, size announced', '/api/clapperboard.note', big, { ...json, 'content-length': String(big) }],
    ['refused before the body is looked at', '/api/clapperboard.series.make', big, { 'content-type': 'text/plain' }],
    ['no body', '/api/clapperboard.note', 0, json],
  ]) {
    const answer = await post(path, bytes, headers)
    assert.equal(answer.status, 400, name)
    assert.deepEqual(JSON.parse(answer.text), { error: 'bad_body' }, name)
    assert.notEqual(answer.connection, 'close', name)
  }
})
