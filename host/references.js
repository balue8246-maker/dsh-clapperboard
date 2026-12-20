/**
 * Recognized pictures (认可过的画面): locked cards, picks from sample walls,
 * and picked options of answered questions — each with what it is about and
 * the absolute path of the image. `clapperboard_film` (no args) hands these to
 * the director as standing references for every shot.
 */
import { join } from 'node:path'
import { readCards, cardKindLabel } from './cards.js'
import { thumbFor } from './media.js'
import { readSamples } from './samples.js'
import { sentSelection } from './sent.js'
import { atRound, optionIds } from './choice.js'

function absMedia(store, filmId, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('..')) return null
  return join(store.filmDir(filmId), relative)
}

function optionImagePath(store, filmId, version, question, option) {
  if (typeof option.image === 'string' && option.image) {
    return absMedia(store, filmId, option.image)
  }
  if (typeof option.video === 'string' && option.video) {
    return absMedia(store, filmId, option.video)
  }
  return null
}

function pickOption(question, answer) {
  const options = Array.isArray(question.options) ? question.options : []
  const text = String(answer ?? '')
  let found = options.find((option) => option && typeof option === 'object' && String(option.label) === text)
  if (found) return found
  if (/^\d+$/.test(text)) {
    const byIndex = options[Number(text)]
    if (byIndex && typeof byIndex === 'object') return byIndex
  }
  return null
}

export async function collectReferences(store, filmId) {
  const refs = []
  if (!filmId) return refs
  // Use the sent note as the source of truth, not the board's current selection.
  const notes = (await store.readNotes(filmId)).map(sentSelection).filter(Boolean)
  const sent = new Set(notes.map(n => n.id))
  // 1. Locked cards.
  const cards = await readCards(store, filmId)
  for (const card of cards) {
    const lock = [...(card?.lockHistory || []), card?.locked].reverse().find(l => l?.noteId && sent.has(l.noteId))
    if (!lock) continue
    const path = absMedia(store, filmId, lock.media)
    if (!path) continue
    refs.push({
      about: `认定卡「${card.name}」（${cardKindLabel(card.kind)}）`,
      path,
    })
  }
  // 2. Picked sample-wall items.
  const samples = await readSamples(store, filmId)
  for (const wall of samples) {
    if (!wall) continue
    const last = notes.findLast(n => n.samplePick?.id === wall.id)
    const picks = last?.samplePick?.picks || (sent.has(wall.noteId) && wall.picked)
    if (!Array.isArray(picks)) continue
    for (const n of picks) {
      const item = Array.isArray(wall.items) ? wall.items[n] : null
      if (!item) continue
      const path = absMedia(store, filmId, item.media)
      if (!path) continue
      refs.push({
        about: `小样：镜头 ${wall.shot}（${wall.version}）· ${wall.kind}「${item.label}」`,
        path,
      })
    }
  }
  // 3. Selected option of answered questions.
  const versions = await store.readVersions(filmId)
  const answers = new Map()
  for (const note of notes) {
    if (!note || note.kind !== 'decision' || !note.decision) continue
    if (note.decision.version === undefined || note.decision.id === undefined) continue
    answers.set(`${note.decision.version}\u0000${note.decision.id}`, note.decision)
  }
  const versionByLabel = new Map(versions.map((version) => [version.label, version]))
  for (const version of versions) {
    if (!version || !Array.isArray(version.decide)) continue
    for (const question of version.decide) {
      if (!question || typeof question !== 'object') continue
      const key = `${version.label}\u0000${question.id}`
      if (!answers.has(key)) continue
      const {answer, round, optionId} = answers.get(key)
      const original = atRound(question,round || 1)
      if (!original) continue
      const option = optionId ? original.options[optionIds(version.label,{...original,id:question.id}).indexOf(optionId)] : pickOption(original, answer)
      if (!option) continue
      let imagePath = optionImagePath(store, filmId, version, question, option)
      if (!imagePath && option.shot) {
        const label = option.version || version.label
        const target = versionByLabel.get(label)
        const shotsDoc = await store.readShots(filmId, label)
        const shot = shotsDoc && Array.isArray(shotsDoc.shots)
          ? shotsDoc.shots.find((item) => item && String(item.id) === String(option.shot))
          : null
        if (shotsDoc && shot && target) {
          imagePath = await thumbFor(store, filmId, label, shotsDoc, shot)
        }
      }
      if (!imagePath) continue
      refs.push({
        about: `你定了「${original.q}」→「${option.label}」`,
        path: imagePath,
      })
    }
  }
  return refs
}
