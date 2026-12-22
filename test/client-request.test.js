import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// request() is the one door every page call goes through. Host answers a plain `null` for "nothing kept"
// (GET cut): that is an answer, not an error. It used to throw a TypeError reading `.error` of null, so taking
// back a kept cut that Host no longer had (cleared from another tab) showed 「没成功」 and could not be undone.
async function requestFrom(source, answer) {
  const text = await readFile(new URL(source, import.meta.url), 'utf8')
  const start = text.indexOf('async function request(path, params, body) {')
  assert.ok(start > 0, 'request() found')
  const end = text.indexOf('\n    }\n', start) + 6
  const fetch = async () => ({ ok: answer.ok, status: answer.status, json: async () => answer.body })
  // eslint-disable-next-line no-new-func
  return new Function('fetch', 'url', `${text.slice(start, end)}\nreturn request`)(fetch, () => 'http://local/x')
}

test('request: a null answer is returned, not thrown', async () => {
  const request = await requestFrom('../client/src/00-head.js', { ok: true, status: 200, body: null })
  assert.equal(await request('cut', { film: 'demo' }), null)
})

test('request: errors and codes still throw with their code', async () => {
  let request = await requestFrom('../client/src/00-head.js', { ok: false, status: 409, body: { code: 'already_sent' } })
  await assert.rejects(request('cut'), (e) => e.code === 'already_sent')
  request = await requestFrom('../client/src/00-head.js', { ok: false, status: 404, body: { error: 'no_film' } })
  await assert.rejects(request('cut'), (e) => e.code === 'no_film' && e.message === 'no_film')
  request = await requestFrom('../client/src/00-head.js', { ok: false, status: 500, body: null })
  await assert.rejects(request('cut'), (e) => e.message === '500')
})
