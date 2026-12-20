/**
 * Register the codetovideo skill packaged in this plugin (contract §5).
 * Reads name / description from skill/SKILL.md frontmatter and registers the
 * body (without frontmatter) as a runtime skill whose resourceBase points to
 * the packaged skill/ directory.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export function parseSkillMarkdown(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown)
  const frontmatter = match ? match[1] : ''
  const content = match ? markdown.slice(match[0].length) : markdown
  const field = (key) => {
    const line = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(frontmatter)
    if (!line) return ''
    let value = line[1].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return value
  }
  return {
    name: field('name'),
    description: field('description'),
    content,
  }
}

export function loadSkill(packageDir) {
  const skillDir = join(packageDir, 'skill')
  const path = join(skillDir, 'SKILL.md')
  const parsed = parseSkillMarkdown(readFileSync(path, 'utf8'))
  if (!parsed.name) throw new Error('clapperboard skill: missing frontmatter name in skill/SKILL.md')
  return {
    name: parsed.name,
    description: parsed.description,
    source: 'runtime',
    path,
    resourceBase: { kind: 'directory', path: skillDir },
    content: parsed.content,
  }
}

export function registerSkill(ctx, packageDir) {
  const dir = resolve(packageDir)
  ctx.inject(['skills'], (c) => {
    c.effect(() => c.skills.register(loadSkill(dir)), 'clapperboard: skill')
  })
}
