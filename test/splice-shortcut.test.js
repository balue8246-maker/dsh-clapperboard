import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('board splice routes to just the splice reference on the first screen without growing the skill', () => {
  const lines = readFileSync(new URL('../skill/SKILL.md', import.meta.url), 'utf8').trimEnd().split('\n')
  assert.ok(lines.length <= 135)
  const first = lines.slice(0, 20).join('\n')
  for (const word of ['拼接单', 'references/splice.md', 'clapperboard_notes', '不做能力自检', '重新卡点', '不要全目录 grep', '全片进度线', '重新套框', '重新合成']) {
    assert.ok(first.includes(word), `first screen missing ${word}`)
  }
})
