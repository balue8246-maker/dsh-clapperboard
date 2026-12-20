import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asrVersion, decodeVoice, resolveCue, transcribe } from '../skill/scripts/cuecut/align.mjs'

function workspace(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'cue-align-')), owned = lstatSync(dir)
  t.after(() => {
    const now = lstatSync(dir)
    if (now.dev === owned.dev && now.ino === owned.ino && realpathSync(dir) === dir) rmSync(dir, { recursive: true })
  })
  return dir
}
function recording(file) {
  execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','sine=duration=0.3',file])
}
const word = (text,start,end) => ({ text,start,end })
const track = (...words) => ({ duration: 7, words })

test('word anchors follow the recording, not character counts, even across pauses', () => {
  for (const [start,end] of [[0.6,1.1],[1.45,3.08]]) {
    const t = track(word('今天，',0,0.4), word('出',start,start+0.2), word('发！',end-0.1,end), word('ＧＯ',4,5))
    assert.deepEqual(resolveCue(t,'出发'), word('出发',start,end))
    assert.deepEqual(resolveCue(t,'发，go'), word('发，go',end-0.1,5))
    assert.throws(() => resolveCue(t,'天'), { code: 'voice_unmatched' })
    assert.throws(() => resolveCue(t,'出货'), { code: 'voice_unmatched' })
  }
})

test('do not invent missing timestamps or silently pick a repeated or overlapping phrase', () => {
  const repeated = track(word('哈',0,1),word('哈',1,2),word('哈',2,3))
  assert.throws(() => resolveCue(repeated,'哈哈'), { code: 'voice_ambiguous' })
  for (const t of [{ text:'开' }, track(word('开')), track(word('开',0,0)), track(word('开',0,NaN)),
    track(word('开',-1,1)), track(word('开',0,8)), track(word('开',1,2),word('门',1.5,3))]) {
    assert.throws(() => resolveCue(t,'开'), { code: 'voice_invalid' })
  }
  assert.throws(() => resolveCue(repeated,'？！'), { code:'voice_invalid' })
  assert.throws(() => resolveCue(track(),'开'), { code:'voice_silent' })
})

test('only decode supported local containers; a renamed playlist cannot open another file', async t => {
  const dir = workspace(t)
  for (const ext of ['wav','m4a','mp3','mp4','mov']) {
    const file = join(dir,`sample.${ext}`)
    recording(file)
    const wav = await decodeVoice(file)
    assert.equal(wav.toString('ascii',0,4),'RIFF')
    assert.equal(wav.readUInt16LE(22),1)
    assert.equal(wav.readUInt32LE(24),16000)
    assert.equal(wav.readUInt16LE(34),16)
  }
  const playlist = join(dir,'playlist.mp4'), link = join(dir,'link.wav')
  writeFileSync(playlist, `ffconcat version 1.0\nfile '${join(dir,'sample.wav')}'\n`)
  symlinkSync(join(dir,'sample.wav'),link)
  for (const file of [playlist,link,'https://example.invalid/a.wav','file:/a.wav','//server/share/a.wav','a.m3u8']) {
    await assert.rejects(decodeVoice(file), { code: 'voice_invalid' })
  }
})

test('run the bundled ASR offline without inherited keys or project model overrides', async t => {
  const dir = workspace(t), file = join(dir,'speech.wav'), bin = join(dir,'.local/bin')
  const initial = { HOME:process.env.HOME, CB_WHISPER_MODEL:process.env.CB_WHISPER_MODEL, TEST_CREDENTIAL:process.env.TEST_CREDENTIAL }
  t.after(() => { for (const [key,v] of Object.entries(initial)) if (v === undefined) delete process.env[key]; else process.env[key] = v })
  recording(file)
  Object.assign(process.env, { HOME:dir, CB_WHISPER_MODEL:dir, TEST_CREDENTIAL:'not-for-child' })
  mkdirSync(bin,{ recursive:true })
  const before = asrVersion()
  await assert.rejects(transcribe(file),{ code:'voice_model' })
  writeFileSync(join(dir,'config.json'),'{}')
  writeFileSync(join(dir,'weights.safetensors'),'test')
  assert.notEqual(asrVersion(),before)
  await assert.rejects(transcribe(file,{ model:'remote/model' }),{ code:'voice_model' })
  await assert.rejects(transcribe(file,{ language:'--help' }),{ code:'voice_invalid' })
  // Stub only the model process, not the safety boundary or the audio decoder.
  writeFileSync(join(bin,'uv'), `#!/bin/sh
set -eu
[ "$1 $2 $3 $4 $5 $6" = 'run --offline --no-python-downloads --no-project --no-config --script' ]
[ "$(basename "$7")" = asr.py ] && [ "$8" = "$PWD/audio.wav" ] || exit 1
[ "$HOME" = "$PWD" ] && [ "$HF_HUB_OFFLINE" = 1 ] && [ -z "\${TEST_CREDENTIAL-}" ] || exit 1
if [ "\${12}" = zh ]; then
  echo '{"speech":true,"duration":0.3,"words":[{"w":"出","start":0.02,"end":0.2},{"w":"发","start":0.2,"end":0.2}]}' > "\${14}"
else
  echo '{"speech":false,"words":[]}' > "\${14}"
fi
`, { mode:0o700 })
  assert.deepEqual(await transcribe(file,{ language:'zh' }), {
    engine:'silero-vad + mlx-whisper', duration:0.3, words:[word('出发',0.02,0.2)]
  })
  await assert.rejects(transcribe(file),{ code:'voice_silent' })
})
