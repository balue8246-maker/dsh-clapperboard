// Only actual sends can extend the director's view. A pass, answer or restore
// may change the board state but is not proof that an owner entry went out.
export function recordSend(note, at) {
  note.state = 'sent'
  note.sentAt = at
  note.delivery = { at, comment:note.comment, image:note.image, decision:note.decision, samplePick:note.samplePick }
  for (const entry of note.thread || []) if (entry.by === 'owner') entry.sentAt ??= at
}

export function sentView(note) {
  if (!note) return null
  // Legacy records have timestamps or a reconciled event id. Do not infer
  // delivery from an answer or pass. A legacy sentChoice proves only the pick.
  const snapshot = note.delivery
  if (!snapshot && !note.sentAt && !Number.isInteger(note.sentSeq)) return null
  const thread = (note.thread || []).filter(entry => entry?.by === 'director' || entry?.sentAt ||
    (!snapshot && note.sentAt && entry?.at && Date.parse(entry.at) <= Date.parse(note.sentAt)))
  return { ...note, thread, ...(snapshot && {
    comment:snapshot.comment, image:snapshot.image, decision:snapshot.decision, samplePick:snapshot.samplePick,
  }) }
}

export function sentSelection(note) {
  return sentView(note) || (note?.sentChoice && {id:note.id, kind:note.kind, ...note.sentChoice})
}
