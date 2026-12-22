// DSH hands a request over as it arrives. Two rules follow: never keep more than a route allows, and never answer while
// the rest is still on its way, because DSH then drops the connection and the page sees a network error, not the answer.

/** Read a body of at most `max` bytes. Returns null as soon as it is known to be larger; what is left stays unread. */
export async function readBody(request, max) {
  if (Number(request.headers.get('content-length')) > max) return null
  const reader = request.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.byteLength
      if (size > max) return null
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
}

/** Let the rest of a body go by without keeping it. Gives up past what DSH itself would have taken in (300 MB). */
export async function skipBody(request, max = 300 * 1024 * 1024) {
  if (!request.body || request.body.locked) return
  const reader = request.body.getReader()
  try {
    for (let size = 0; size <= max;) {
      const { done, value } = await reader.read()
      if (done) return
      size += value.byteLength
    }
  } catch { /* the page went away, or the route already gave the body up */ } finally { reader.releaseLock() }
}
