import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import https from 'node:https'
import dns from 'node:dns'
import { createTikHub } from '../host/tikhub.js'

const key = 'test-only-placeholder'
const share = { link: '复制 https://v.douyin.com/Abcd-123/?src=tracking 打开', confirm: true }
const xhs = { link: '分享 http://xhslink.com/o/abCDe123，复制到小红书', confirm: true }
const note = 'abcdef0100000000abcdef01'
const aweme = '7000000000000000001'
const dyMedia = 'https://v3-dy-a.douyinvod.com/clip/?signed=value'
const xhsMedia = 'http://sns-video-bd.xhscdn.com/stream/fixture'
const mp4 = Buffer.from('000000146674797069736f6d0000000069736f6d000000096d64617401', 'hex')
const file = { type: 'video/mp4', chunks: [mp4.subarray(0, 3), mp4.subarray(3)] }
function dy(urls = [dyMedia], fields = {}) {
  return { data: { aweme_detail: { aweme_id: aweme, desc: '片名', status: { private_status: 0 }, video: { play_addr: { url_list: urls } }, ...fields } } }
}
function red(fields = {}) {
  const video_info_v2 = { media: { stream: { h264: [{ master_url: xhsMedia }] } } }
  return { data: { success: true, code: 0, data: [{ id: note, type: 'video', title: '标题', desc: '内容', video_info_v2, ...fields }] } }
}

// Stub the transport before constructing a reader; no credential, DNS or HTTP service.
function fixture(t) {
  let stored = { kind: 'api-key', key }
  const addresses = []
  const credentials = {
    async describeRecord(id) { addresses.push(id); return { configured: !!stored, kind: stored?.kind, writable: true } },
    async readRecord(id) { addresses.push(id); return stored },
    async modifyRecord(id, mutate) { addresses.push(id); stored = await mutate(stored) ?? stored; return stored },
    async deleteRecord(id) { addresses.push(id); stored = undefined },
  }
  const calls = [], replies = []
  t.mock.method(https, 'get', (url, options, onResponse) => {
    calls.push({ url, options })
    const next = replies.shift()
    const req = new EventEmitter()
    queueMicrotask(() => {
      if (!next || next instanceof Error) return req.emit('error', next || new Error('Unexpected request'))
      const res = Readable.from(next.chunks || [Buffer.from(JSON.stringify({ code: next.code ?? 200, data: next.data }))])
      res.headers = { 'content-type': next.type || 'application/json; charset=utf-8', ...next.headers }
      res.statusCode = next.status ?? 200
      onResponse(res)
    })
    return req
  })
  const reader = createTikHub({ get(name) { assert.equal(name, 'credentials'); return credentials } })
  return { reader, credentials, addresses, calls, replies, stored: () => stored }
}

test('plugin record: describe without secret reads, rotate on next use, delete instead of writing empty', async t => {
  const { reader, credentials, calls, replies, addresses, stored } = fixture(t)
  const read = t.mock.method(credentials, 'readRecord')
  assert.deepEqual(await reader.status(), { configured: true, available: true })
  assert.equal(read.mock.callCount(), 0)
  for (const invalid of [undefined, 42, ' ', 'multi\r\nline', 'x'.repeat(2049)]) {
    assert.deepEqual(await reader.save({ key: invalid }), { error: 'HOLD_KEY' })
  }
  assert.equal(stored().key, key)
  assert.deepEqual(await reader.save({ key: 'test-only-new' }), { configured: true, available: true })
  assert.deepEqual(stored(), { kind: 'api-key', key: 'test-only-new' })
  replies.push({ status: 403 })
  assert.deepEqual(await reader.read(share), { error: 'HOLD_AUTH' })
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-only-new')
  assert.deepEqual(await reader.save({ key: '' }), { configured: false, available: true })
  assert.equal(stored(), undefined)
  assert.deepEqual(await reader.status(), { configured: false, available: true })
  assert.deepEqual(await reader.read(share), { error: 'HOLD_KEY' })
  assert.equal(calls.length, 1)
  assert.deepEqual([...new Set(addresses)], ['clapperboard/tikhub'])
})

test('missing or broken credentials never expose error details or call out', async t => {
  const { calls } = fixture(t)
  for (const get of [() => undefined, () => { throw new Error(key) }]) {
    const reader = createTikHub({ get })
    assert.deepEqual(await reader.status(), { configured: false, available: false })
    assert.deepEqual(await reader.save({ key }), { error: 'HOLD_CREDENTIALS' })
    assert.deepEqual(await reader.read(share), { error: 'HOLD_CREDENTIALS' })
  }
  assert.equal(calls.length, 0)
})

test('confirmation and single known post required before reading a credential or billing', async t => {
  const { reader, calls, addresses } = fixture(t)
  for (const confirm of [false, undefined, 'true', 1]) assert.deepEqual(await reader.read({ ...share, confirm }), { error: 'HOLD_CONFIRM' })
  for (const link of [null, '', 'https://xhslink.com.evil.invalid/a/abcd', 'https://www.douyin.com/user/abcd',
    'https://evil@v.douyin.com/abcd/', 'https://v.douyin.com:8080/abcd', 'https://v.douyin.com/a/../abcd',
    'https://v.douyin.com/abcd%2Fmore', 'https://v.douyin.com/abcd\\other', 'https://localhost/', share.link + xhs.link]) {
    assert.deepEqual(await reader.read({ link, confirm: true }), { error: 'HOLD_LINK' })
  }
  assert.equal(calls.length, 0)
  assert.equal(addresses.length, 0)
})

test('Douyin share: one API call, one credential-free CDN read; no links or key returned', async t => {
  const { reader, calls, replies } = fixture(t)
  replies.push(dy(['https://www.douyin.com/page', dyMedia], { desc: `片名 ${key} ${dyMedia}` }), file)
  assert.deepEqual(await reader.read(share), { platform: 'douyin', title: '片名', description: '片名', bytes: mp4 })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url.origin, 'https://api.tikhub.io')
  assert.equal(calls[0].url.pathname, '/api/v1/douyin/app/v3/fetch_one_video_by_share_url')
  assert.deepEqual([...calls[0].url.searchParams], [['share_url', 'https://v.douyin.com/Abcd-123/']])
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${key}`)
  assert.equal(calls[1].url.href, dyMedia)
  assert.deepEqual(Object.keys(calls[1].options.headers), ['Accept'])
  for (const { options } of calls) {
    assert.equal(options.agent, false)
    assert.equal(options.rejectUnauthorized, true)
    assert.ok(options.signal instanceof AbortSignal)
  }
})

test('Xiaohongshu video-only app endpoint: both short domains and long links without tokens', async t => {
  const { reader, calls, replies } = fixture(t)
  for (const [link, param, value] of [[xhs.link, 'share_text', 'https://xhslink.com/o/abCDe123'],
    ['https://xhslink.cn/a/ABCDEFG', 'share_text', 'https://xhslink.cn/a/ABCDEFG'],
    [`https://www.xiaohongshu.com/explore/${note}?xsec_token=discard`, 'note_id', note]]) {
    replies.push(red(), file)
    assert.deepEqual(await reader.read({ link, confirm: true }), { platform: 'xiaohongshu', title: '标题', description: '内容', bytes: mp4 })
    assert.equal(calls.at(-2).url.pathname, '/api/v1/xiaohongshu/app_v2/get_video_note_detail')
    assert.deepEqual([...calls.at(-2).url.searchParams], [[param, value]])
    assert.equal(calls.at(-1).url.href, xhsMedia.replace('http:', 'https:'))
    assert.equal(calls.at(-1).options.headers.Authorization, undefined)
  }
  assert.equal(calls.length, 6)
})

test('explicit privacy, filtered, unavailable, non-video or mismatched posts never issue a media request', async t => {
  const { reader, calls, replies } = fixture(t)
  for (const [input, reply, error] of [
    [share, dy(undefined, { status: { private_status: 1 } }), 'HOLD_PRIVATE'],
    [share, dy(undefined, { video_control: { allow_download: false } }), 'HOLD_PRIVATE'],
    [share, dy(undefined, { author: { secret: 1 } }), 'HOLD_PRIVATE'],
    [share, { data: { filter_list: [{ reason: 10 }] } }, 'HOLD_PRIVATE'],
    [share, { data: { filter_list: [{ reason: 8 }] } }, 'HOLD_NO_VIDEO'],
    [xhs, { data: { data: [...red().data.data, ...red().data.data] } }, 'HOLD_NO_VIDEO'],
    [xhs, red({ is_private: true }), 'HOLD_PRIVATE'], [xhs, red({ type: 'normal' }), 'HOLD_NO_VIDEO'],
    [share, dy([]), 'HOLD_NO_VIDEO'], [xhs, { data: { success: false, code: 123 } }, 'HOLD_NO_VIDEO'],
    [{ link: `https://www.douyin.com/video/${aweme}`, confirm: true }, dy(undefined, { aweme_id: 'different' }), 'HOLD_NO_VIDEO'],
  ]) {
    const before = calls.length
    replies.push(reply)
    assert.deepEqual(await reader.read(input), { error })
    assert.equal(calls.length, before + 1)
  }
})

test('no provider retry or credential disclosure on redirects, API errors, malformed payloads or timeouts', async t => {
  const { reader, calls, replies } = fixture(t)
  for (const [reply, error] of [[{ status: 302, headers: { location: dyMedia } }, 'HOLD_TIKHUB'], [{ code: 401 }, 'HOLD_AUTH'],
    [{ status: 429 }, 'HOLD_RATE'], [{ code: 402 }, 'HOLD_QUOTA'], [{ chunks: [Buffer.from(key)] }, 'HOLD_TIKHUB'],
    [new Error(key), 'HOLD_TIKHUB'], [Object.assign(new Error(key), { code: 'ETIMEDOUT' }), 'HOLD_TIMEOUT']]) {
    const before = calls.length
    replies.push(reply)
    assert.deepEqual(await reader.read(share), { error })
    assert.equal(calls.length, before + 1)
  }
})

test('CDN allowlist rejects hostile hosts, userinfo, nonstandard ports, echo and cross-platform addresses', async t => {
  const { reader, calls, replies } = fixture(t)
  replies.push(dy(['https://v3.douyinvod.com.evil.invalid/path', 'https://v3.douyinvod.com@127.0.0.1/path',
    'https://v3.douyinvod.com:8888/path', 'https://169.254.169.254/path', 'file:///tmp/test',
    'https://[::1]/path', 'https://api.tikhub.io/path', `${dyMedia}&echo=${key}`, xhsMedia]), red({
    video_info_v2: { media: { stream: { h264: [{ master_url: dyMedia }] } } },
  }))
  for (const input of [share, xhs]) assert.deepEqual(await reader.read(input), { error: 'HOLD_MEDIA' })
  assert.equal(calls.length, 2)
})

test('connection lookup pins a public IPv4 or fails closed, including internal and mapped addresses', async t => {
  const { reader, calls, replies } = fixture(t)
  replies.push(dy(), file)
  await reader.read(share)
  let ip
  t.mock.method(dns, 'lookup', (name, options, done) => done(null, ip, 4))
  for (const { url, options } of calls) {
    for (ip of ['127.0.0.1', '10.0.0.9', '100.64.0.1', '172.16.0.1', '169.254.169.254', '192.168.0.1', '::ffff:127.0.0.1', '224.0.0.1', '8.8.8.8']) {
      const [error, result] = await new Promise(resolve => options.lookup(url.hostname, {}, (...args) => resolve(args)))
      if (ip === '8.8.8.8') assert.equal(result, ip)
      else assert.ok(error && !result)
    }
  }
})

test('Fake-IP DNS is opt-in, limited to known HTTPS destinations, never private targets', async t => {
  const { reader, calls, replies } = fixture(t)
  const env = { ...process.env, CB_TIKHUB_FAKE_IP: '0' }
  t.mock.property(process, 'env', env)
  let ip = '198.18.2.129'
  t.mock.method(dns, 'lookup', (_, __, done) => done(null, ip, 4))
  replies.push(dy(), file, red(), file)
  for (const input of [share, xhs]) await reader.read(input)
  const lookup = (call, hostname = call.url.hostname) => new Promise(resolve =>
    call.options.lookup(hostname, {}, (err, address) => resolve(err?.code || address)))
  for (const c of calls) assert.equal(await lookup(c), 'CB_PROXY_DNS')
  env.CB_TIKHUB_FAKE_IP = '1'
  for (const c of calls) {
    ip = '198.18.2.129'
    assert.equal(await lookup(c), ip)
    assert.equal(await lookup(c, 'api.tikhub.io.example.org'), 'CB_BLOCKED_DNS')
    for (ip of ['127.0.0.1', '169.254.169.254', '100.64.0.1', '10.0.0.1', '192.168.0.22']) {
      assert.equal(await lookup(c), 'CB_BLOCKED_DNS')
    }
  }
})

test('network, provider and payment failures are distinct, including the video download stage', async t => {
  const { reader, calls, replies } = fixture(t)
  const error = code => Object.assign(new Error(key), { code })
  for (const [reply, code] of [[error('CB_PROXY_DNS'), 'HOLD_PROXY'], [error('ENOTFOUND'), 'HOLD_NETWORK'],
    [error('ECONNRESET'), 'HOLD_NETWORK'], [{ status: 503 }, 'HOLD_SERVICE'], [{ status: 429 }, 'HOLD_RATE'],
    [{ code: 402 }, 'HOLD_QUOTA'], [{ status: 422 }, 'HOLD_PARAMETER']]) {
    const n = calls.length
    replies.push(reply)
    assert.deepEqual(await reader.read(share), { error: code })
    assert.equal(calls.length, n + 1)
  }
  replies.push(dy(), error('CB_PROXY_DNS'))
  assert.deepEqual(await reader.read(share), { error: 'HOLD_MEDIA' })
})

test('stop at redirects, spoofed containers, truncated bodies, and 32 MiB even without content-length', async t => {
  const { reader, calls, replies } = fixture(t)
  const repeated = Array(33).fill(Buffer.alloc(1024 * 1024))
  for (const [reply, error] of [[{ ...file, status: 302, headers: { location: dyMedia } }, 'HOLD_MEDIA'],
    [{ ...file, type: 'text/html' }, 'HOLD_MEDIA'], [{ ...file, chunks: [Buffer.alloc(25)] }, 'HOLD_MEDIA'],
    [{ ...file, chunks: [mp4.subarray(0, 20)] }, 'HOLD_MEDIA'],
    [{ ...file, headers: { 'content-length': '100' } }, 'HOLD_MEDIA'], [{ ...file, headers: { 'content-length': '33554433' } }, 'HOLD_TOO_LARGE'],
    [{ ...file, chunks: repeated }, 'HOLD_TOO_LARGE']]) {
    const before = calls.length
    replies.push(dy([dyMedia, dyMedia]), reply)
    assert.deepEqual(await reader.read(share), { error })
    assert.equal(calls.length, before + 2)
  }
})
