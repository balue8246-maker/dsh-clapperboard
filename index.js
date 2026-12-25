/**
 * Clapperboard v0.2 — Host assembly.
 *
 * Logic lives in host/*.js:
 *   host/store.js      storage (§1)
 *   host/migrate.js    v0.1 migration (§6)
 *   host/director.js   send / sessions / new director session (§2)
 *   host/tools.js      director tools (clapperboard_film / publish / notes) (§3)
 *   host/skill.js      packaged codetovideo skill registration (§5)
 */
import { createStore, defaultFilmsRoot } from './host/store.js'
import { migrateV1 } from './host/migrate.js'
import { createRouteHandlers } from './host/routes.js'
import { sessionControllerFrom, ensureRootAgents } from './host/director.js'
import { createTools } from './host/tools.js'
import { registerSkill } from './host/skill.js'
import { createPythonRunner } from './host/python.js'
import { createModels } from './host/models.js'
import { createExtras } from './host/extras.js'
import { createTaste } from './host/taste.js'
import { createTikHub } from './host/tikhub.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'clapperboard'
export const inject = []

export function apply(ctx, config) { void start(ctx, config) }

/** apply, plus a promise that settles once nothing it began on its own is still touching the disk (DSH does not need it). */
export function start(ctx, config) {
  const store = createStore({ filmsRoot: (config && config.filmsRoot) || defaultFilmsRoot() })
  const pluginRoot = dirname(fileURLToPath(import.meta.url))
  const pythonRunner = createPythonRunner({ skillDir: join(pluginRoot, 'skill') })
  const models = createModels({ runner: pythonRunner, store })
  const extras = createExtras()
  const taste = createTaste()
  const hub = createTikHub(ctx)
  const ready = migrateV1(store).catch((error) => {
    console.error('[clapperboard] migration failed:', error)
    return { migrated: false, error: String(error) }
  })
  // Directors in folders made by an earlier version read the current folder note too.
  const settled = ready.then(() => ensureRootAgents(store, { present: true })).catch((error) => {
    console.error('[clapperboard] folder note not refreshed:', error)
  })
  const getController = () => sessionControllerFrom(ctx)
  const getWorkspaces = () => { try { return ctx.get('workspaceController') || null } catch { return null } }
  const getWorkspaceRegistry = () => { try { return ctx.get('workspaceRegistry') || null } catch { return null } }

  ctx.inject(['connection'], (web) => {
    const connection = web.connection
    web.effect(() => {
      const handlers = createRouteHandlers({
        store,
        getController,
        getWorkspaces,
        getWorkspaceRegistry,
        ready,
        runner: pythonRunner,
        models,
        extras,
        taste,
        hub,
      })
      const offs = handlers.map((handler) => connection.fetch.register({
        path: handler.path,
        methods: handler.methods,
        // 'buffered' would have DSH hold the whole body (up to 300 MB) before a route can apply its own limit (host/body.js).
        requestBody: 'streaming',
        fetch: handler.fetch,
      }))
      return () => {
        for (const off of offs) {
          if (typeof off === 'function') void off()
        }
      }
    }, 'clapperboard: routes')
  })

  ctx.inject(['tools'], (c) => {
    c.effect(() => {
      const tools = createTools({ store, getController, ready, models, extras, taste })
      const offs = tools.map((tool) => c.tools.register(tool))
      return () => {
        for (const off of offs) {
          if (typeof off === 'function') void off()
        }
      }
    }, 'clapperboard: director tools')
  })

  registerSkill(ctx, dirname(fileURLToPath(import.meta.url)))
  return settled
}
