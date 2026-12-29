import { rm } from 'node:fs/promises'
import { seriesFile } from './series.js'
import { seriesCopy, makeLocal } from './series-local.js'
import { currentStudy, importStudy, recentStudies, reuseStudy } from './study.js'
import { storeVoiceAsset, draftVoice, makeVoice, readVoice, voiceError } from './voice.js'
import {
  filmNew, filmSessionApiError, findSession, listSessions, promptToSession, provisionFilmSession,
  reserveFilmFolder, sanitizeFilmFolderName, sendDrafts, sessionTakenMessage,
} from './director.js'
import { fileURLToPath } from 'node:url'
import { decorateVersions, setAck } from './acks.js'
import { clearCut, createCut, isCutBlocking, readCut } from './cut.js'
import {
  addToShelf,
  getShelfItem,
  listShelf,
  removeFromShelf,
  shelfItemMediaPath,
  shelfMediaMime,
  shelfThumbPath,
} from './shelf.js'
import { cardMedia, listCards, pickCard, readCards } from './cards.js'
import { syncLocks } from './locks.js'
import { listSamples, pickSample, sampleMedia, samplePickReaches } from './samples.js'
import { createPythonRunner } from './python.js'
import { createRecamService, FIRST_DEPTH_SAY } from './recam.js'
import { createClayService } from './clay.js'
import { reactionFor, readReactions, setReaction } from './reactions.js'
import { arrangeStory, clearStory, getStory, storyMedia } from './story.js'
import { attachment, fileResponse, thumbFor } from './media.js'
import { draftsReplacedBy, draftsReplacedByDecision, isId, MAX_NOTE_BYTES } from './store.js'
import { takesCounts, takesList } from './takes.js'
import { filmAttachments, reconcileBeforeWrite, reconcileFilm, deliveredChips } from './thread.js'
import { buildFilmRow, buildFilmRows, decorateDecideVersions } from './views.js'
import { withWork } from './work.js'
import { carryCap, countBudget, setBudget } from './budget.js'
import { readMigrationReport } from './migrate.js'
import { markInboxIgnored, markInboxSeen, noteForOwner, readInbox } from './inbox.js'
import { resetLampIgnored } from './lamp-state.js'
import { tryRoutes } from './try.js'
import { readBody, skipBody } from './body.js'

// Every note leaves through here, so a write hands the page the same plain sentence as a read.
const json = (status, body) => new Response(JSON.stringify(body?.note ? { ...body, note: noteForOwner(body.note) } : body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})
import { atRound } from './choice.js'
import { MAX_TASTE } from './taste.js'
const fail = (status, error) => json(status, { error })

function errorStatus(code) {
  if (['no_film', 'no_version', 'no_shots', 'no_video', 'no_shot', 'no_image', 'no_text', 'no_item', 'note_not_found', 'no_question', 'no_session', 'no_sample', 'no_card', 'no_story', 'no_media'].includes(code)) return 404
  if (code === 'already_sent' || code === 'stale') return 409
  if (code === 'no_session_api') return 503
  return 400
}

async function readJson(request) {
  const bytes = await readBody(request, MAX_NOTE_BYTES * 1.4)
  if (!bytes) throw new Error('too_big')
  return JSON.parse(bytes.toString('utf8'))
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function previewMime(path) {
  const lower = String(path || '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4'
  if (lower.endsWith('.mov')) return 'video/quicktime'
  if (lower.endsWith('.webm')) return 'video/webm'
  return 'image/jpeg'
}

export function createRouteHandlers({
  store,
  getController,
  getWorkspaces = () => null,
  getWorkspaceRegistry = () => null,
  ready = Promise.resolve(),
  runner = null,
  models,
  extras,
  taste,
  hub,
  weightsDir,
  recamService = null,
  clayService = null,
}) {
  const clay = clayService || createClayService({ store, getController })
  const query = (request) => new URL(request.url, 'http://local').searchParams
  const pythonRunner = runner || createPythonRunner({
    skillDir: fileURLToPath(new URL('../skill', import.meta.url)),
  })
  const recam = recamService || createRecamService({
    store,
    runner: pythonRunner,
    getController,
    ...(weightsDir ? { weightsDir } : {}),
  })

  function failResult(result) {
    const status = result.status || errorStatus(result.error)
    const body = { error: result.error }
    if (result.message) body.message = result.message
    return json(status, body)
  }

  function recamErrorStatus(code) {
    if (['no_film', 'no_version', 'no_shots', 'no_shot', 'no_video'].includes(code)) return 404
    if (['bad_body', 'bad_frame', 'bad_camera', 'camera_unchanged'].includes(code)) return 400
    if (code === 'uv_missing') return 503
    if (code === 'script_timeout') return 504
    if (code === 'script_failed' || code === 'frame_failed') return 502
    return 500
  }

  /** 「针织小橘 第 2 版.mp4」: the page sends the cut's name in his language; without it the plain name stands. */
  const savedAs = (film, sp, ext) => sp.get('name') ? `${film.title || film.id} ${sp.get('name').slice(0, 60)}.${ext}` : ''

  async function findVersion(filmId, label) {
    if (!isId(filmId) || !isId(label)) return { film: null, version: null }
    const film = await store.getFilm(filmId)
    if (!film) return { film: null, version: null }
    const versions = await store.readVersions(filmId)
    return { film, version: versions.find((v) => v.label === label) || null, versions }
  }

  /** Withdrawals and cut/story writes re-read the bound session first; when it cannot be read, keep state untouched. */
  async function reconcileBeforeWithdraw(filmId) {
    return (await reconcileBeforeWrite(store, getController(), filmId)).ok
  }

  const handlers = []
  const get = (path, fn) => handlers.push({ path, methods: ['GET', 'HEAD'], fetch: wrap(fn) })
  const post = (path, fn) => {
    const answer = wrap(fn)
    handlers.push({ path, methods: ['POST'], fetch: async (request) => { const response = await answer(request); await skipBody(request); return response } })
  }

  function wrap(fn) {
    return async (request) => {
      await ready
      try {
        return await fn(request)
      } catch (error) {
        if (error && error.message === 'bad_json') return fail(400, 'bad_body')
        return fail(500, 'server_error')
      }
    }
  }

  tryRoutes({store,get,post,json,failResult})
  get('/api/clapperboard.reference',async request=>{
    const id=query(request).get('film')
    if(!isId(id)||!await store.getFilm(id))return fail(404,'no_film')
    const study=await currentStudy(store,id)
    if(query(request).has('rev'))return json(200,{rev:study?.rev||''})
    return json(200,{study,hub:await hub?.status()})
  })
  get('/api/clapperboard.reference.recent',async request=>{
    const result=await recentStudies(store,query(request).get('film'))
    return result.error?failResult(result):json(200,result)
  })
  post('/api/clapperboard.reference.reuse',async request=>{
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return fail(400,'bad_body')
    let body
    try{body=await readJson(request)}catch{return fail(400,'bad_body')}
    if(!body||typeof body!=='object')return fail(400,'bad_body')
    const result=await reuseStudy(store,query(request).get('film'),body)
    return result.error?failResult(result):json(200,result)
  })
  post('/api/clapperboard.reference.key',async request=>{
    if(!hub||!request.headers.get('content-type')?.startsWith('application/json'))return fail(400,'HOLD_CREDENTIALS')
    const raw=await readBody(request,4096)
    if(!raw)return fail(400,'HOLD_KEY')
    let body
    try{body=JSON.parse(raw.toString('utf8'))}catch{return fail(400,'HOLD_KEY')}
    return json(200,await hub.save(body))
  })
  post('/api/clapperboard.reference.read',async request=>{
    const q=query(request),type=request.headers.get('content-type')?.split(';')[0]
    let input
    if(type==='application/octet-stream'){
      input=await readBody(request,32*1024*1024)
      if(!input)return fail(413,'ref_too_large')
    }else if(type==='application/json'){
      try{input=await readJson(request)}catch{return fail(400,'bad_body')}
    }else return fail(400,'bad_body')
    const result=await importStudy(store,hub,q.get('film'),q.get('rev')||'',input)
    return result.error?failResult(result):json(200,result)
  })

  function sessionTaken(owner) {
    return json(409, {
      error: 'session_taken', code: 'session_taken', film: owner.title || owner.id,
      message: sessionTakenMessage(owner),
    })
  }

  /** Fast preflight only. The store rechecks ownership under the index lock. */
  async function resolveSessionBinding(sessionValue, exceptFilmId = '') {
    const sessionId = String(sessionValue || '')
    if (!isId(sessionId)) return { response: fail(400, 'bad_body') }
    const controller = getController()
    if (!controller) return { response: fail(503, 'no_session_api') }
    let found
    try {
      found = await findSession(controller, sessionId)
    } catch {
      return { response: fail(503, 'no_session_api') }
    }
    if (!found) return { response: fail(404, 'no_session') }
    const owner = await store.sessionOwner(sessionId, exceptFilmId)
    if (owner) return { response: sessionTaken(owner) }
    return { session: { id: found.id, title: found.title } }
  }

  async function modelRoute(action, request) {
    let body
    if (request) {
      try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    }
    const result = await models[action](body)
    return json(result.status, result.body)
  }
  get('/api/clapperboard.models', () => modelRoute('get'))
  post('/api/clapperboard.models.key', request => modelRoute('key', request))
  post('/api/clapperboard.models.gateway', request => modelRoute('gateway', request))
  post('/api/clapperboard.models.route', request => modelRoute('route', request))
  post('/api/clapperboard.models.video', request => modelRoute('video', request))
  post('/api/clapperboard.models.test', request => modelRoute('test', request))

  // 高阶功能: what needs a big program of its own, off until he turns it on (host/extras.js).
  if (extras) {
    const answer = async (action, request) => {
      let body
      if (request) try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
      const result = await extras[action](body)
      return json(result.status, result.body)
    }
    get('/api/clapperboard.extras', () => answer('get'))
    post('/api/clapperboard.extras.set', request => answer('set', request))
    post('/api/clapperboard.extras.remove', request => answer('remove', request))
  }

  // 花费: the film's limit and what it came to (host/budget.js).
  get('/api/clapperboard.budget', async (request) => {
    const result = await countBudget(store, pythonRunner, query(request).get('film'))
    return result.error ? fail(errorStatus(result.error), result.error) : json(200, result)
  })
  post('/api/clapperboard.budget.set', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await setBudget(store, (sid, words) => promptToSession(getController(), sid, words), body)
    return result.error ? fail(errorStatus(result.error), result.error) : json(200, result)
  })

  // 口味: his standing wishes, one file (host/taste.js). `stale`: it was written to since he read it.
  if (taste) {
    get('/api/clapperboard.taste', async () => {
      const { text, rev } = await taste.read()
      return json(200, { text, rev })
    })
    post('/api/clapperboard.taste', async (request) => {
      let body
      try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
      if (typeof body?.text !== 'string' || typeof body.rev !== 'string' || body.text.length > MAX_TASTE) return fail(400, 'bad_body')
      const saved = await taste.write(body)
      return saved.stale ? fail(409, 'stale') : json(200, saved)
    })
  }

  get('/api/clapperboard.films', async () => {
    const controller = getController()
    // `work`: what the board says while the director is at it (CONTRACT §25), the same on the list and the film.
    const rows = await Promise.all((await buildFilmRows(store, controller, await store.listFilms())).map((row) => withWork(store, row)))
    const migration = await readMigrationReport(store)
    const payload = { films: rows }
    if (migration) payload.migration = migration
    return json(200, payload)
  })

  get('/api/clapperboard.film', async (request) => {
    const id = query(request).get('id')
    if (!isId(id)) return fail(404, 'no_film')
    let film = await store.getFilm(id)
    if (!film) return fail(404, 'no_film')
    const reconciled = await reconcileFilm(store, getController(), id)
    const delivered = await deliveredChips(store, getController(), id, reconciled)
    film = await store.getFilm(id) || film
    const rawVersions = await decorateVersions(store, id, await store.readVersions(id))
    const notes = (await store.readNotes(id)).map((note) => noteForOwner(store.noteWithImagePaths(id, note)))
    const row = await withWork(store, await buildFilmRow(store, getController(), film, rawVersions, notes))
    const versions = await Promise.all(decorateDecideVersions(rawVersions, notes).map(async (version) => ({ ...version, table: await store.shotsStamp(id, version.label) })))
    // Which things sit unsent in a composer right now, and which tab wrote that: a page whose own composer does
    // not hold a draft's chip still shows it as 还没发 (never as 没加入, to be added a second time).
    const draft = await store.readComposer(id)
    const composing = { tab: draft.tab || '', sources: (draft.chips || []).map((item) => item.source) }
    return json(200, { film: row, versions, notes, composing, delivered })
  })

  get('/api/clapperboard.attachments', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const result = await filmAttachments(store, getController(), film)
    if (result.error === 'no_session_api') return fail(503, 'no_session_api')
    if (result.error === 'session_unreadable') return fail(502, 'session_unreadable')
    return json(200, result.attachments)
  })

  get('/api/clapperboard.inbox', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    await reconcileFilm(store, getController(), filmId)
    const result = await readInbox(store, getController(), filmId)
    if (result.error) return fail(errorStatus(result.error), result.error)
    // `waiting`: how many items wait on his answer — the same number FilmRow carries as counts.lamp.
    return json(200, { items: result.items, waiting: result.waiting, quiet: result.quiet })
  })

  post('/api/clapperboard.inbox.seen', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await markInboxSeen(store, body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.inbox.ignored', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await markInboxIgnored(store, body && body.film)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  get('/api/clapperboard.shots', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    const label = sp.get('version')
    const { film, version } = await findVersion(filmId, label)
    if (!film) return fail(404, 'no_film')
    if (!version) return fail(404, 'no_version')
    const shots = await store.readShots(filmId, label)
    if (!shots) return fail(404, 'no_shots')
    const takes = await takesCounts(store, filmId)
    const reactions = await readReactions(store, filmId)
    return json(200, {
      ...shots,
      shots: Array.isArray(shots.shots)
        ? shots.shots.map((shot) => {
          const shotFrames = Number(shot.end) - Number(shot.start)
          return {
            ...shot,
            caption: typeof shot.caption === 'string' ? shot.caption : '',
            texts: Array.isArray(shot.texts)
              ? shot.texts.map((item, index) => ({
                id: String((item && item.id) || `t${index + 1}`),
                text: typeof (item && item.text) === 'string' ? item.text : '',
                box: Array.isArray(item && item.box) ? item.box.slice(0, 4) : [],
                in: item && Number.isInteger(item.in) ? item.in : 0,
                out: item && Number.isInteger(item.out) ? item.out : (Number.isFinite(shotFrames) ? shotFrames : 0),
              }))
              : [],
            takes: takes.get(String(shot.id)) || 1,
            react: reactionFor(reactions, label, String(shot.id)),
          }
        })
        : [],
    })
  })

  get('/api/clapperboard.takes', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const shot = sp.get('shot') || ''
    if (!shot) return fail(404, 'no_shot')
    const result = await takesList(store, filmId, shot)
    if (result.error) return fail(404, result.error)
    return json(200, result.takes)
  })

  get('/api/clapperboard.video', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    const label = sp.get('version')
    const { film, version } = await findVersion(filmId, label)
    if (!film) return fail(404, 'no_film')
    if (!version) return fail(404, 'no_version')
    if (!version.video) return fail(404, 'no_video')
    const extra = sp.get('download') === '1'
      ? { 'content-disposition': attachment(`${filmId}-${label}.mp4`, savedAs(film, sp, 'mp4')) }
      : {}
    return fileResponse(store.mediaPath(filmId, label), 'video/mp4', request, extra)
  })

  for (const [name,handler] of Object.entries({asset:storeVoiceAsset,draft:draftVoice,make:makeVoice})) {
    post('/api/clapperboard.voice.'+name,async request=>{
      if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return fail(400,'bad_body')
      const limit=name==='asset'?32*1024*1024+512:128*1024
      let body
      try {
        const bytes=await readBody(request,limit)
        if(!bytes)return fail(413,'voice_invalid')
        body=JSON.parse(bytes.toString('utf8'))
        if(!isId(body?.film))return fail(400,'bad_body')
      }catch{return fail(400,'bad_body')}
      try{
        const result=await handler(store,body)
        return json(result.error?errorStatus(result.error):200,result)
      }catch(e){const result=voiceError(e);return json(errorStatus(result.error),result)}
    })
  }
  get('/api/clapperboard.voice',async request=>{
    const q=query(request),id=q.get('film')
    const {version}=await findVersion(id,q.get('version'))
    if(!version?.voice)return fail(404,'no_version')
    try{return json(200,await readVoice(store,id,version))}catch{return fail(400,'voice_invalid')}
  })

  post('/api/clapperboard.series.make', async request => {
    if (request.headers.get('content-type')?.split(';')[0]!=='application/json') return fail(400,'bad_body')
    let body
    try { body=await readJson(request) } catch { return fail(400,'bad_body') }
    const result=await makeLocal(store,body)
    if (result.error) return fail(result.error==='series_busy'?409:errorStatus(result.error),result.error)
    return json(200,result)
  })

  get('/api/clapperboard.series', async (request) => {
    const sp = query(request), id = sp.get('film'), label = sp.get('version'), item = sp.get('item')
    const { film, version } = await findVersion(id, label)
    if (!film || !version) return fail(404, 'no_version')
    if (item==='copy') {
      try { return json(200,seriesCopy(store,id,version)) } catch { return fail(409,'series_source') }
    }
    const data = seriesFile(store.filmDir(id), version, item)
    if (!data) return fail(404, 'no_media')
    const extra = data.type === 'application/zip' ? { 'content-disposition': attachment(`${id}-${label}-${item}.zip`, savedAs(film, sp, 'zip')) } : {}
    return fileResponse(data.path, data.type, request, { ...extra, 'x-content-type-options': 'nosniff' })
  })

  get('/api/clapperboard.thumb', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    const label = sp.get('version')
    const { film, version } = await findVersion(filmId, label)
    if (!film) return fail(404, 'no_film')
    if (!version) return fail(404, 'no_version')
    const shotsDoc = await store.readShots(filmId, label)
    if (!shotsDoc) return fail(404, 'no_shots')
    const shot = (shotsDoc.shots || []).find((item) => String(item.id) === sp.get('shot'))
    if (!shot) return fail(404, 'no_shot')
    if (!version.video) return fail(404, 'no_video')
    const out = await thumbFor(store, filmId, label, shotsDoc, shot)
    return out ? fileResponse(out, 'image/jpeg', request) : fail(500, 'thumb_failed')
  })

  get('/api/clapperboard.image', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const noteId = sp.get('note')
    if (!isId(noteId || '')) return fail(404, 'no_image')
    const notes = await store.readNotes(filmId)
    const note = notes.find((item) => item.id === noteId)
    if (!note) return fail(404, 'no_image')
    let relative
    if (sp.has('n')) {
      const raw = sp.get('n')
      if (!/^\d+$/.test(raw || '')) return fail(404, 'no_image')
      const index = Number(raw)
      const entry = Array.isArray(note.thread) ? note.thread[index] : null
      relative = entry && entry.image
    } else {
      relative = note.image
    }
    if (!relative || typeof relative !== 'string' || relative.includes('..')) return fail(404, 'no_image')
    return fileResponse(store.imageAbs(filmId, relative), previewMime(relative), request)
  })

  get('/api/clapperboard.decide.image', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    const label = sp.get('version') ?? sp.get('label')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    if (!isId(label || '')) return fail(404, 'no_version')
    const versions = await store.readVersions(filmId)
    const version = versions.find((item) => item.label === label)
    if (!version) return fail(404, 'no_version')
    const qid = sp.get('id') || ''
    const question = Array.isArray(version.decide)
      ? version.decide.find((item) => item && item.id === qid)
      : null
    if (!question) return fail(404, 'no_question')
    const rawN = sp.get('n')
    if (!/^\d+$/.test(rawN || '')) return fail(404, 'no_image')
    const option = atRound(question,Number(sp.get('round') ?? 1))?.options?.[Number(rawN)]
    const relative = option && option.hasImage ? option.image : null
    if (!relative || typeof relative !== 'string' || relative.includes('..')) return fail(404, 'no_image')
    return fileResponse(store.imageAbs(filmId, relative), previewMime(relative), request)
  })

  get('/api/clapperboard.decide.media', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    const label = sp.get('version') ?? sp.get('label')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    if (!isId(label || '')) return fail(404, 'no_version')
    const versions = await store.readVersions(filmId)
    const version = versions.find((item) => item.label === label)
    if (!version) return fail(404, 'no_version')
    const qid = sp.get('id') || ''
    const question = Array.isArray(version.decide)
      ? version.decide.find((item) => item && item.id === qid)
      : null
    if (!question) return fail(404, 'no_question')
    const rawN = sp.get('n')
    if (!/^\d+$/.test(rawN || '')) return fail(404, 'no_media')
    const option = atRound(question,Number(sp.get('round') ?? 1))?.options?.[Number(rawN)]
    let relative = null
    let mime = 'image/jpeg'
    if (option && option.hasVideo && typeof option.video === 'string') {
      relative = option.video
      mime = previewMime(relative)
    } else if (option && option.hasImage && typeof option.image === 'string') {
      relative = option.image
      mime = previewMime(relative)
    }
    if (!relative || relative.includes('..')) return fail(404, 'no_media')
    return fileResponse(store.imageAbs(filmId, relative), mime, request)
  })

  // Last check from the native reference codec. Never substitute another draft on conflict.
  post('/api/clapperboard.composer.check', async request => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!isId(body?.film) || !isId(body.id)) return fail(400, 'bad_body')
    if (body.kind === 'story') {
      const story = await getStory(store,body.film)
      if (story?.changes?.state === 'draft' && story.changes.id === body.id && story.rev === body.rev) return json(200, {ok:true})
    }
    if (body.kind === 'note') {
      const note = (await store.readNotes(body.film)).find(n => n.id === body.id)
      if (!note?.thread?.length && note?.choice?.wall && !(await listSamples(store, body.film)).some(w =>
        w.id === note.choice.wall && w.noteId === note.id && w.rev === note.rev)) return fail(409, 'stale')
      if (!note?.thread?.length && note?.choice?.card && !(await listCards(store, body.film)).some(c =>
        c.id === note.choice.card && c.locked?.noteId === note.id && c.locked.rev === note.rev)) return fail(409, 'stale')
      // A previous card choice stays on disk for Undo, not as a second sendable choice.
      if (note?.kind === 'film' && !note.thread?.length && (await readCards(store, body.film)).some(c =>
        c.locked?.noteId !== note.id && c.lockHistory?.some(lock => lock.noteId === note.id))) return fail(409, 'stale')
      if (note?.state === 'draft' && (note.rev || 0) === body.rev &&
        (body.final === undefined || note.decision?.final === body.final) &&
        (body.retext === undefined || note.text && body.retext === `『${note.text.from}』→『${note.text.to}』`)) return json(200, {ok:true})
    }
    if (body.kind === 'cut') {
      const cut = await readCut(store, body.film)
      if (cut?.state === 'draft' && cut.id === body.id && cut.base === body.version) {
        const sig = JSON.stringify(cut.clips.map(({ shelf, shot, version, in: start, out, hold }) =>
          ({ ...(shelf ? { shelf } : { shot, version }), in: start, out, ...(hold ? { hold } : {}) })))
        if (sig === body.sig) return json(200, { ok: true })
      }
    }
    return json(409, { code: 'stale' })
  })

  get('/api/clapperboard.cut', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    await reconcileFilm(store, getController(), filmId)
    const cut = await readCut(store, filmId)
    if (!cut) return json(200, null)
    const versions = await store.readVersions(filmId)
    return json(200, { ...cut, blocking: isCutBlocking(cut, versions) })
  })

  post('/api/clapperboard.cut', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await createCut(store, body && body.film, body)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.cut.clear', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await clearCut(store, body && body.film)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  get('/api/clapperboard.shelf', async () => {
    return json(200, await listShelf(store))
  })

  get('/api/clapperboard.shelf.thumb', async (request) => {
    const id = query(request).get('id') || ''
    const item = await getShelfItem(store, id)
    if (!item) return fail(404, 'no_item')
    const path = shelfThumbPath(store, id)
    if (!path) return fail(404, 'no_item')
    return fileResponse(path, 'image/jpeg', request)
  })

  get('/api/clapperboard.shelf.media', async (request) => {
    const id = query(request).get('id') || ''
    const item = await getShelfItem(store, id)
    if (!item) return fail(404, 'no_item')
    const path = shelfItemMediaPath(store, item)
    if (!path) return fail(404, 'no_item')
    const extra = {
      'x-clapperboard-start': String(item.start),
      'x-clapperboard-frames': String(item.frames),
      'x-clapperboard-fps': String(Number(item.fps) > 0 ? Number(item.fps) : 24),
    }
    return fileResponse(path, shelfMediaMime(item), request, extra)
  })

  post('/api/clapperboard.shelf.add', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await addToShelf(store, body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.shelf.remove', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await removeFromShelf(store, body && body.id)
    if (result.error === 'in_use') return json(409, { error: 'in_use', film: result.film })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  get('/api/clapperboard.samples', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    return json(200, await listSamples(store, filmId))
  })

  get('/api/clapperboard.sample.media', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const result = await sampleMedia(store, filmId, sp.get('id') || '', sp.get('n'))
    if (result.error) return fail(errorStatus(result.error), result.error)
    return fileResponse(result.path, result.mime, request)
  })

  post('/api/clapperboard.sample.pick', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (body && Array.isArray(body.picks) && body.picks.length === 0 && !(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    // A new pick deletes the previous pick's draft: if that one already went out, it must stay.
    if (body && Array.isArray(body.picks) && body.picks.length > 0
      && !(await reconcileBeforeWrite(store, getController(), body.film, await samplePickReaches(store, body.film, body.id))).ok) {
      return json(503, { code: 'try_again' })
    }
    const result = await pickSample(store, body && body.film, body && body.id, body && body.picks, body?.expected)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    await syncLocks(store, body.film).catch(() => {})
    const noteId = result.noteId || null
    return json(200, { note: result.note, noteId, id: noteId, picked: result.picked })
  })

  get('/api/clapperboard.cards', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    return json(200, await listCards(store, filmId))
  })

  get('/api/clapperboard.card.media', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const result = await cardMedia(store, filmId, sp.get('id') || '', sp.get('n'), Number(sp.get('round') ?? 1), sp.get('note'))
    if (result.error) return fail(errorStatus(result.error), result.error)
    return fileResponse(result.path, result.mime, request)
  })

  post('/api/clapperboard.card.pick', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (body && body.n === null && !(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await pickCard(store, body && body.film, body && body.id, body && body.n, body?.expected, body?.round)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    await syncLocks(store, body.film).catch(() => {})
    return json(200, { note: result.note, noteId: result.noteId, id: result.card.id, picked: result.picked, card: result.card })
  })

  post('/api/clapperboard.react', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await setReaction(store, body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  get('/api/clapperboard.story', async (request) => {
    const filmId = query(request).get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    await reconcileFilm(store, getController(), filmId)
    return json(200, await getStory(store, filmId))
  })

  get('/api/clapperboard.story.media', async (request) => {
    const sp = query(request)
    const filmId = sp.get('film')
    if (!isId(filmId)) return fail(404, 'no_film')
    const film = await store.getFilm(filmId)
    if (!film) return fail(404, 'no_film')
    const result = await storyMedia(store, filmId, sp.get('rev'), sp.get('key') || '')
    if (result.error) return fail(errorStatus(result.error), result.error)
    return fileResponse(result.path, result.mime, request)
  })

  post('/api/clapperboard.story.arrange', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await arrangeStory(store, body && body.film, body)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, { id: result.id })
  })

  post('/api/clapperboard.story.clear', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await clearStory(store, body && body.film)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, { cleared: true })
  })

  get('/api/clapperboard.sessions', async () => {
    const controller = getController()
    if (!controller) return fail(503, 'no_session_api')
    try {
      const sessions = await listSessions(controller)
      const films = await store.listFilms()
      const owners = new Map()
      for (const film of [...films].sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))) {
        if (!film || film.state === 'archived' || !film.session || !film.session.id) continue
        if (!owners.has(film.session.id)) owners.set(film.session.id, film)
      }
      return json(200, {
        sessions: sessions.map((session) => {
          const owner = owners.get(session.id)
          return owner ? { ...session, takenBy: owner.title || owner.id } : session
        }),
      })
    } catch {
      return fail(503, 'no_session_api')
    }
  })

  get('/api/clapperboard.depth', async (request) => {
    const sp = query(request)
    const result = await recam.getDepth({
      film: sp.get('film'),
      version: sp.get('version'),
      frame: sp.get('frame'),
      retry: sp.get('retry') === '1',
    })
    if (result.error) return failResult(result)
    if (result.kind === 'png') return fileResponse(result.path, 'image/png', request)
    if (result.kind === 'failed') {
      return json(200, { state: 'failed', reason: result.reason, code: result.code })
    }
    // `say`: only on the first-ever wait (the one-time download), a plain sentence for the page to show while it waits.
    return json(202, { state: 'preparing', first: Boolean(result.first), ...(result.first ? { say: FIRST_DEPTH_SAY } : {}) })
  })

  get('/api/clapperboard.depth.meta', async (request) => {
    const sp = query(request)
    const result = await recam.depthMeta({
      film: sp.get('film'),
      version: sp.get('version'),
      frame: sp.get('frame'),
    })
    if (result.error) return failResult(result)
    return json(200, result)
  })

  get('/api/clapperboard.clay', async (request) => {
    const sp = query(request)
    const result = await clay.getClay({ film: sp.get('film'), version: sp.get('version'), shot: sp.get('shot') })
    return result.error ? failResult(result) : json(200, result)
  })

  post('/api/clapperboard.clay', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await clay.createClay(body || {})
    if (result.error === 'try_again') return json(503, { code: 'try_again', message: result.message })
    return result.error ? failResult(result) : json(200, result)
  })

  post('/api/clapperboard.recam', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await recam.createRecam(body || {})
    if (result.error === 'try_again') return json(503, { code: 'try_again' })
    if (result.error) {
      const status = result.status || recamErrorStatus(result.error)
      const payload = { error: result.error }
      if (result.message) payload.message = result.message
      return json(status, payload)
    }
    return json(200, result)
  })

  get('/api/clapperboard.recam.media', async (request) => {
    const sp = query(request)
    const result = await recam.recamMedia(sp.get('film'), sp.get('id') || '', sp.get('name') || '')
    if (result.error) return fail(errorStatus(result.error), result.error)
    return fileResponse(result.path, result.mime, request)
  })

  post('/api/clapperboard.note', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    // A re-edited line replaces its draft: if that draft already went out, it must stay (reconcile first).
    const replaces = draftsReplacedBy(body)
    if (replaces && !(await reconcileBeforeWrite(store, getController(), body && body.film, replaces)).ok) {
      return json(503, { code: 'try_again' })
    }
    const result = await store.addNote(body && body.film, body)
    if (result && result.error === 'text_changed') return json(409, { code: 'text_changed' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.ack', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await setAck(store, body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.note.update', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (body && body.delete && !(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    // A follow-up joins the note's waiting round; if that round already went out it must start a new one.
    const noteId = String((body && body.note) || '')
    if (body && !body.delete && body.followup
      && !(await reconcileBeforeWrite(store, getController(), body.film, (note) => note.id === noteId)).ok) {
      return json(503, { code: 'try_again' })
    }
    // Deleting is the same one write as note.trash (the wall's tick, the card's lock, the lamp's answer and a 不行
    // record leave with the draft), kept for good at once.
    let result
    if (body && body.delete) {
      result = await store.trashNote(body.film, noteId, body.rev)
      if (result.error === 'try_again') return json(503, { code: 'try_again' })
      if (!result.error) {
        await store.purgeTrash(body.film, result.trash).catch(() => {})
        delete result.trash
      }
    } else {
      result = await store.updateNote(body && body.film, noteId, { ...body, by: 'owner' })
    }
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    if (body.delete) await syncLocks(store, body.film).catch(() => {})
    return json(200, result)
  })

  // 「这件事不要了」，可恢复的那一段（ux-core）：note.trash 先对账（已经发出去的拒删，409 already_sent；会话读不到，
  // 503 try_again，什么都没动），再把草稿和它连着的东西一笔退掉，回 {trash}；note.restore {trash} 整笔放回；
  // note.purge {trash} 才清掉图（页面在「已删掉 · 恢复」过期后调）。
  post('/api/clapperboard.note.trash', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) return json(503, { code: 'try_again' })
    const result = await store.trashNote(body && body.film, String((body && body.note) || ''), body?.rev)
    if (result.error === 'already_sent') return json(409, { code: 'already_sent' })
    if (result.error === 'try_again') return json(503, { code: 'try_again' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    await syncLocks(store, body.film).catch(() => {})
    return json(200, result)
  })

  post('/api/clapperboard.note.restore', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await store.restoreTrash(body && body.film, String((body && body.trash) || ''))
    if (result.error === 'trash_gone' || result.error === 'trash_changed') return json(409, { code: result.error })
    if (result.error === 'try_again') return json(503, { code: 'try_again' })
    if (result.error) return fail(errorStatus(result.error), result.error)
    await syncLocks(store, body.film).catch(() => {})
    return json(200, result)
  })

  post('/api/clapperboard.note.purge', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await store.purgeTrash(body && body.film, String((body && body.trash) || ''))
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  // 哪几件事在输入口里（页面存、页面取；见 store.writeComposer）。只有板子自己的条，没有他打的字。
  // text / references 两个空字段留给还没刷新的旧页面：它读到的是「没有可放回的」，不会拿半截格式去填输入口。
  get('/api/clapperboard.composer', async (request) => {
    const result = await store.readComposer(query(request).get('film'))
    if (result.error) return fail(errorStatus(result.error), result.error)
    // Not readable right now: the page must not take this for "nothing there" (it would write its own empty list over it).
    if (result.unreadable) return fail(503, 'try_again')
    return json(200, { text: '', references: [], ...result })
  })

  post('/api/clapperboard.composer', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await store.writeComposer(body && body.film, body)
    if (result.error === 'not_owner') return json(409, { code: 'not_owner' })
    if (result.error === 'try_again') return fail(503, 'try_again')
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.decide', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    // Re-answering a question or re-picking the final rewrites its draft in place: reconcile first.
    const replaces = draftsReplacedByDecision(body)
    if (replaces && !(await reconcileBeforeWrite(store, getController(), body && body.film, replaces)).ok) {
      return json(503, { code: 'try_again' })
    }
    const result = await store.decide(body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  post('/api/clapperboard.decide.clear', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!(await reconcileBeforeWithdraw(body && body.film))) {
      return json(503, { code: 'try_again' })
    }
    const result = await store.clearDecision(body && body.film, body)
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, result)
  })

  // Old imports may have cuts but no working folder or chat. Only create a
  // director on explicit selection; never prompt, copy, or replace a binding.
  post('/api/clapperboard.film.director', async request => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const id = body?.film
    if (!isId(id)) return fail(404, 'no_film')
    return store.withFilmLock(id, async () => {
      const film = await store.getFilm(id)
      if (!film || film.state === 'archived') return fail(404, 'no_film')
      if (film.session?.id) return fail(409, 'stale')
      const controller = getController(), workspaces = getWorkspaces()
      const error = filmSessionApiError(controller, workspaces)
      if (error) return fail(503, error)
      const result = await provisionFilmSession(store, controller, {
        title: film.title, baseName: sanitizeFilmFolderName(film.title) || id,
        existingDir: film.dir, workspaces, registry: getWorkspaceRegistry(),
      })
      if (result.error) return fail(503, result.error)
      const saved = await store.touchFilm(id, row => {
        row.session = result.session
        if (!row.dir) { row.dir = result.dir; row.folder = result.folder }
      }, { expectedSession: null })
      if (saved?.error === 'session_taken') return sessionTaken(saved.owner)
      if (saved?.error) return failResult(saved)
      return json(200, { film: saved })
    })
  })

  post('/api/clapperboard.film.update', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const id = body && body.film
    if (!isId(id)) return fail(404, 'no_film')
    const film = await store.getFilm(id)
    if (!film) return fail(404, 'no_film')
    const patch = {}
    if (has(body, 'title')) {
      const title = typeof body.title === 'string' ? body.title.trim() : ''
      if (!title) return fail(400, 'bad_body')
      patch.title = title
    }
    if (has(body, 'archived')) {
      if (typeof body.archived !== 'boolean') return fail(400, 'bad_body')
      patch.archived = body.archived
    }
    if (has(body, 'expectedSession')) {
      if (!has(body, 'session') || (body.expectedSession !== null && !isId(body.expectedSession))) return fail(400, 'bad_body')
      patch.expectedSession = body.expectedSession
    } else if (has(body, 'session') && film.state !== 'archived') {
      // Legacy callers cannot tell us what they saw, but a slow session lookup
      // must not undo a newer choice made while this request was in flight.
      patch.expectedSession = film.session?.id ?? null
    }
    if (has(body, 'session')) {
      if (body.session === null) {
        patch.session = null
      } else {
        const bound = await resolveSessionBinding(body.session, id)
        if (bound.response) return bound.response
        patch.session = bound.session
      }
    }
    if (has(body, 'seen')) {
      const label = String(body.seen || '')
      const versions = await store.readVersions(id)
      if (!isId(label) || !versions.some((version) => version.label === label)) return fail(404, 'no_version')
      patch.seen = label
    }
    if (has(body, 'lampQuiet')) {
      if (typeof body.lampQuiet !== 'boolean') return fail(400, 'bad_body')
      patch.lampQuiet = body.lampQuiet
    }
    async function renameSession(sessionId, title) {
      const controller = getController()
      if (!controller) return { error: 'no_session_api' }
      try {
        const renamed = await controller.rename({ sessionId, title })
        return { title: typeof renamed?.title === 'string' && renamed.title ? renamed.title : title }
      } catch {
        return { error: 'rename_failed', status: 502 }
      }
    }
    const current = Object.keys(patch).length ? await store.updateFilm(id, patch, patch.title ? renameSession : null) : film
    if (!current) return fail(404, 'no_film')
    if (current.error === 'session_taken') return sessionTaken(current.owner)
    if (current.error) return failResult(current)
    const unbound = patch.archived === false && !has(patch, 'session') && film.session?.id && !current.session?.id
    // Turning the lamp back on is him asking for bubbles again: forget that he ignored them.
    if (patch.lampQuiet === false) await resetLampIgnored(store, id)
    const versions = await store.readVersions(id)
    const notes = await store.readNotes(id)
    const row = await withWork(store, await buildFilmRow(store, getController(), current, versions, notes))
    return json(200, unbound ? { film: row, unbound: true } : { film: row })
  })

  post('/api/clapperboard.film.copy', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'bad_body')
    const id = body.film
    if (!isId(id)) return fail(404, 'no_film')
    const source = await store.getFilm(id)
    if (!source) return fail(404, 'no_film')
    let boundSession = null
    let needsNewSession = true
    if (has(body, 'session') && body.session !== null && body.session !== undefined) {
      const bound = await resolveSessionBinding(body.session, '')
      if (bound.response) return bound.response
      boundSession = bound.session
      needsNewSession = false
    }
    const controller = getController()
    let workspaces = null
    let registry = null
    if (needsNewSession) {
      workspaces = getWorkspaces()
      registry = getWorkspaceRegistry()
      const apiError = filmSessionApiError(controller, workspaces)
      if (apiError) return fail(503, apiError)
    }
    const result = await store.copyFilm(id, {
      provision: async ({ id: newId, title }) => {
        const baseName = sanitizeFilmFolderName(title) || newId
        if (!needsNewSession) {
          let reserved
          try {
            reserved = await reserveFilmFolder(store, baseName)
          } catch {
            return { error: 'session_failed' }
          }
          return {
            folder: reserved.folder,
            dir: reserved.dir,
            session: boundSession,
            rollback: async () => { await rm(reserved.dir, { recursive: true, force: true }).catch(() => {}) },
          }
        }
        const provisioned = await provisionFilmSession(store, controller, {
          title, baseName, workspaces, registry,
        })
        if (provisioned.error) return provisioned
        return {
          ...provisioned,
          rollback: async () => { await rm(provisioned.dir, { recursive: true, force: true }).catch(() => {}) },
        }
      },
    })
    if (result.error) {
      if (result.error === 'session_taken') return sessionTaken(result.owner)
      if (result.error === 'no_film') return fail(404, 'no_film')
      if (result.error === 'no_session') return fail(404, 'no_session')
      if (result.error === 'bad_body') return fail(400, 'bad_body')
      if (result.error === 'no_session_api' || result.error === 'no_workspace_api') return fail(503, result.error)
      if (result.error === 'session_failed') return fail(502, result.error)
      return fail(errorStatus(result.error), result.error)
    }
    await carryCap(store, source, result.film)
    const versions = await store.readVersions(result.film.id)
    const notes = await store.readNotes(result.film.id)
    const row = await withWork(store, await buildFilmRow(store, getController(), result.film, versions, notes))
    return json(200, { film: row })
  })

  post('/api/clapperboard.film.purge', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await store.purgeFilm(body && body.film)
    if (result.error === 'no_film') return fail(404, 'no_film')
    if (result.error === 'not_deleted') return fail(409, 'not_deleted')
    if (result.error === 'bad_path') return fail(500, 'bad_path')
    if (result.error) return fail(errorStatus(result.error), result.error)
    return json(200, { purged: true, session: result.session })
  })

  post('/api/clapperboard.send', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await sendDrafts(store, getController(), body && body.film)
    if (body?.film) await syncLocks(store, body.film).catch(() => {})
    if (result.error) {
      const status = result.error === 'no_session_api' ? 503
        : result.error === 'no_film' ? 404
          : result.error === 'send_failed' ? 502
            : 400
      return fail(status, result.error)
    }
    return json(200, result)
  })

  post('/api/clapperboard.film.new', async (request) => {
    let body
    try { body = await readJson(request) } catch { return fail(400, 'bad_body') }
    const result = await filmNew(store, getController(), body || {}, getWorkspaces(), getWorkspaceRegistry())
    if (result.error) {
      if (result.error === 'session_taken') return sessionTaken(result.owner)
      const status = result.error === 'no_session_api' || result.error === 'no_workspace_api' ? 503
        : result.error === 'bad_body' ? 400
          : result.error === 'send_failed' || result.error === 'session_failed' ? 502
            : 400
      return fail(status, result.error)
    }
    const versions = await store.readVersions(result.film.id)
    const notes = await store.readNotes(result.film.id)
    const row = await withWork(store, await buildFilmRow(store, getController(), result.film, versions, notes))
    return json(200, { film: row })
  })

  const byPath = new Map()
  const merged = []
  for (const entry of handlers) {
    let target = byPath.get(entry.path)
    if (!target) {
      target = { path: entry.path, methods: [], fns: {} }
      byPath.set(entry.path, target)
      merged.push(target)
    }
    for (const method of entry.methods) {
      if (!target.methods.includes(method)) target.methods.push(method)
      target.fns[method] = entry.fetch
    }
  }
  return merged.map((entry) => ({
    path: entry.path,
    methods: entry.methods,
    fetch: (request) => {
      const method = request.method === 'HEAD' ? 'HEAD' : request.method
      const fn = entry.fns[method] || (method === 'HEAD' ? entry.fns.GET : null)
      if (!fn) return json(405, { error: 'method_not_allowed' })
      return fn(request)
    },
  }))
}
