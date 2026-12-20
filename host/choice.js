import { createHash } from 'node:crypto'

// Stable within one edition, including when two options share the same label.
export function optionIds(version, question) {
  return (question.options || []).map((option, i) => createHash('sha256')
    .update(JSON.stringify([version,question.id,question.round || 1,i,option])).digest('hex').slice(0,24))
}

// New pick ids change on replacement. A missing guard is for a legacy client and
// cannot replace a choice made with the guarded protocol.
export function acceptsChoice(current, expected) {
  if (expected === undefined) return !current?.rev
  if (!current?.noteId) return expected === null
  return expected?.id === current.noteId && expected.rev === (current.rev || 0)
}

// An unversioned page can only have seen the first set of options.
export function sameRound(current, seen = 1) {
  return (current.round || 1) === seen
}

export function atRound(current, round) {
  if (sameRound(current, round)) return current
  return current.pastRounds?.find(r => r.round === round)
}
