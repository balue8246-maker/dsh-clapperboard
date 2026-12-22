import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadSkill, parseSkillMarkdown, registerSkill } from '../host/skill.js'
import { start } from '../index.js'
import { tempDir } from './helpers.js'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('skill: parses frontmatter name/description and strips it from content', () => {
  const markdown = readFileSync(join(REPO, 'skill', 'SKILL.md'), 'utf8')
  const parsed = parseSkillMarkdown(markdown)
  assert.equal(parsed.name, 'codetovideo')
  assert.ok(parsed.description.startsWith('CodeToVideo：'))
  assert.ok(parsed.description.includes('制作宣传短片'))
  assert.equal(parsed.content.startsWith('---'), false)
  assert.ok(parsed.content.includes('# CodeToVideo'))
  assert.ok(parsed.content.includes('## 流程'))

  const loaded = loadSkill(REPO)
  assert.equal(loaded.name, 'codetovideo')
  assert.equal(loaded.description, parsed.description)
  assert.equal(loaded.source, 'runtime')
  assert.equal(loaded.path, join(REPO, 'skill', 'SKILL.md'))
  assert.deepEqual(loaded.resourceBase, { kind: 'directory', path: join(REPO, 'skill') })
  assert.equal(loaded.content, parsed.content)
})

test('skill: registerSkill injects skills and registers packaged skill', () => {
  const registered = []
  let injected = null
  const ctx = {
    inject: (deps, cb) => {
      injected = deps
      cb({
        effect: (fn) => fn(),
        skills: { register: (skill) => { registered.push(skill); return () => {} } },
      })
    },
  }
  registerSkill(ctx, REPO)
  assert.deepEqual(injected, ['skills'])
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'codetovideo')
  assert.equal(registered[0].resourceBase.kind, 'directory')
  assert.equal(registered[0].resourceBase.path, join(REPO, 'skill'))
  assert.equal(registered[0].source, 'runtime')
})

test('skill: plugin apply works with and without a skills service', async (t) => {
  const dir = await tempDir(t)
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, '.dsh')
  t.after(() => { if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome })
  const registered = []
  const ctxWithSkills = {
    get: () => null,
    inject: (deps, cb) => {
      if (deps.includes('skills')) {
        cb({
          effect: (fn) => fn(),
          skills: { register: (skill) => { registered.push(skill); return () => {} } },
        })
      }
    },
  }
  const started = start(ctxWithSkills, { filmsRoot: join(dir, 'films') })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'codetovideo')
  assert.equal(registered[0].resourceBase.path, join(REPO, 'skill'))

  const ctxWithoutSkills = {
    get: () => null,
    inject: () => {},
  }
  await assert.doesNotReject(async () => start(ctxWithoutSkills, { filmsRoot: join(dir, 'films2') }))
  await started // startup still writes the folder note into dir
})
