/**
 * A backstop for the one rule in skill/references/speak.md: what the director puts in front of the owner is plain
 * words. The owner never made a film; a gate name, a loudness unit or a file name means nothing to him.
 *
 * This only notices and reminds. It never refuses: a director that cannot find another word must not get stuck.
 * The list is small on purpose — words that are certainly ours, not words that might be his.
 */

// [how it is shown in the reminder, what finds it]
const INSIDE_WORDS = [
  ['刀长', /刀长/],
  ['盲看', /盲看/],
  ['对账', /对账/],
  ['门禁', /门禁|检查门/],
  ['预设', /预设/],
  ['形式锁', /形式锁/],
  ['剪辑表', /剪辑表|拼接单|镜头表|交片单|交片文件/],
  ['LUFS', /LUFS|dBTP|真峰值/i],
  ['EDL', /(^|[^a-z])edl([^a-z]|$)/i],
  ['seed', /(^|[^a-z])seed([^a-z]|$)/i],
  ['token', /(^|[^a-z])tokens?([^a-z]|$)/i],
  ['PASS / FAIL', /(^|[^a-z])(pass|fail)(ed)?([^a-z]|$)/i],
  ['CFR', /(^|[^a-z])(cfr|i2v|t2v|fps)([^a-z]|$)/i],
  ['脚本名', /[a-z0-9_]+\.(py|mjs|js|sh)([^a-z]|$)/i],
  ['文件名', /[A-Za-z0-9_.-]+\.(json|md|mp4|mov|wav|png|jpg|txt)([^a-z]|$)/i],
  ['文件路径', /(^|[\s"'「（(：:])(~|\.{1,2})?\/[A-Za-z0-9_.~-]+\/[^\s]*/],
  ['版本号', /(^|[^a-z0-9])v\d{1,3}[a-z]?([^a-z0-9]|$)/i],
  ['检查脚本的名字', /(^|[^a-z])(halfcut|bridges|seams|assemble|splice|uiframe|qc_clip|doctor)([^a-z]|$)/i],
  ['模型名', /(^|[^a-z])(seedance|mopass|whisper|ffmpeg|gpt-image[\w.-]*|depth[- ]anything)([^a-z]|$)/i],
]

/** Which inside words these sentences contain, as they would be named to the director (at most 6, in list order). */
export function insideWords(texts) {
  const all = (Array.isArray(texts) ? texts : [texts]).filter((text) => typeof text === 'string' && text.trim())
  if (!all.length) return []
  const found = []
  for (const [name, pattern] of INSIDE_WORDS) {
    if (all.some((text) => pattern.test(text))) found.push(name)
    if (found.length >= 6) break
  }
  return found
}

/**
 * What a tool call puts in front of the owner, by tool. Only the director's own sentences: the owner's words
 * (a spoken note recorded verbatim) and anything only the director reads are left out.
 */
export function ownerWords(toolName, args) {
  const a = args && typeof args === 'object' ? args : {}
  const list = (value, pick) => (Array.isArray(value) ? value.map(pick) : [])
  switch (toolName) {
    case 'clapperboard_status': return [a.doing]
    case 'clapperboard_idea': return [a.say]
    case 'clapperboard_samples': return [a.say, a.kind, ...list(a.items, (item) => item && item.label)]
    case 'clapperboard_cards': return [a.say, a.name]
    // A story card's line is the film's own content (it may well name a file or a model on purpose): not checked.
    case 'clapperboard_story': return [a.say]
    case 'clapperboard_notes': return a.action === 'answer' ? [a.text] : []
    default: return []
  }
}

/** The same for a delivered version: its one line, what changed, what is still open, and each question with its choices. */
export function versionWords(version) {
  const v = version && typeof version === 'object' ? version : {}
  const says = (items) => (Array.isArray(items) ? items.map((item) => (typeof item === 'string' ? item : item && item.say)) : [])
  const decide = Array.isArray(v.decide) ? v.decide : []
  return [
    v.say,
    ...says(v.changed),
    ...says(v.open),
    ...decide.flatMap((question) => [question && question.q, ...(Array.isArray(question && question.options) ? question.options.map((option) => option && option.label) : [])]),
  ]
}

/** One reminder line for the tool reply, or '' when the words are plain. `doc`: absolute path of speak.md. */
export function plainReminder(texts, doc) {
  const found = insideWords(texts)
  if (!found.length) return ''
  return `提醒（没拦，已经照收）：刚才放到板子上给负责人看的话里有他看不懂的内部词（${found.map((word) => `「${word}」`).join('')}）。`
    + `他没做过视频。照 ${doc} 的对照表换成白话再交一次（交片：同一个版本号、同一个成片文件，改好话重交即可；状态、回话、主意：改好再调一次）；`
    + '不需要他做决定、也没改变他看到的东西的检查结果，不用告诉他。'
}
