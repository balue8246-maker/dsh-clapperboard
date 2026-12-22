import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { FFMPEG } from '../host/media.js'
import { extractFrames } from '../host/ref-frames.js'
import { studyPlan, studyGrid } from '../host/study-plan.js'

const env = { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' }
function video(args, input, format = 'mp4') {
  return execFileSync(FFMPEG, ['-v', 'error', ...args, '-threads', '1', '-movflags', 'frag_keyframe+empty_moov',
    '-f', format, 'pipe:1'], { input, env, timeout: 60000 }) // only makes the sample clip: a busy computer is not a failure
}
const solid = duration => video(['-f', 'lavfi', '-i', `color=red:s=96x64:r=2:d=${duration}`, '-c:v', 'mpeg4'])

test('cream paper and a saturated orange are not counted as one orange background', async () => {
  const paper = video(['-f','lavfi','-i','color=0xfcefd8:s=160x160:r=2:d=2,drawbox=x=40:y=40:w=80:h=80:color=0xf58210:t=fill','-c:v','mpeg4'])
  const frame = (await extractFrames(paper)).frames[0]
  assert.equal(frame.visual.name,'米白')
  // A one-cell antialiasing fringe expands the orange 8×8 block to 10×10.
  // The paper still wins, but the block must not join its bin.
  assert.ok(frame.visual.share > 50 && frame.visual.share <= 81)
})

test('reference: rejects bad bytes, disguised playlists, excess length and simultaneous work', async () => {
  assert.deepEqual(await extractFrames('file:video.mp4'), { error: 'ref_invalid' })
  assert.deepEqual(await extractFrames(Buffer.alloc(32 * 1024 * 1024 + 1)), { error: 'ref_too_large' })
  const bad = Buffer.from('ffconcat version 1.0\nfile file:not-a-local-input\n')
  const pending = extractFrames(bad)
  assert.deepEqual(await extractFrames(bad), { error: 'ref_busy' })
  assert.deepEqual(await pending, { error: 'ref_invalid' })
  for (const duration of [1.5, 180.5]) assert.deepEqual(await extractFrames(solid(duration)), { error: 'ref_duration' })
})

test('reference: MOV rotation and audio, exact hard cut, bounded JPEG and ordered samples', async () => {
  const clip = video(['-f', 'lavfi', '-i',
    'color=red:s=960x480:r=8:d=1.125[a];color=blue:s=960x480:r=8:d=2.875[b];[a][b]concat=n=2:v=1:a=0',
    '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono:d=4', '-c:a', 'pcm_s16le', '-c:v', 'mpeg4'], undefined, 'mov')
  const rotated = video(['-display_rotation', '90', '-i', 'pipe:0', '-c', 'copy'], clip, 'mov')
  const result = await extractFrames(rotated)
  assert.equal(result.duration, 4)
  assert.equal(result.audio, true)
  assert.equal(typeof result.ocr, 'boolean')
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 4 * 1024 * 1024)
  const { frames } = result
  assert.equal(frames[0].at, 0)
  assert.equal(frames[0].change, 0)
  assert.match(frames[0].color, /^#f[0-9a-f]0.0.$/)
  assert.equal(frames.at(-1).at, 3.875)
  assert.deepEqual(frames.filter(f => f.change > 0.5).map(f => f.at), [1.125])
  const plan=studyPlan(result)
  assert.ok(!plan.weak)
  assert.match(plan.contrast.caption,/红.*蓝/)
  assert.equal(frames[plan.contrast.after].at,1.125)
  assert.equal(frames[plan.contrast.after].interval.jumps,1)
  assert.deepEqual(studyGrid(result,plan).beats.map(b=>[b.frames,b.motion]),[[27,'still'],[69,'still']])
  for (const [i, frame] of frames.entries()) {
    if (i) assert.ok(frame.at > frames[i - 1].at)
    assert.ok(frame.change >= 0 && frame.change <= 1)
    assert.match(frame.image, /^data:image\/jpeg;base64,\/9j/)
    const jpg = Buffer.from(frame.image.split(',')[1], 'base64')
    const sof = jpg.indexOf(Buffer.from('ffc0', 'hex'))
    assert.ok(sof > 0)
    assert.deepEqual([jpg.readUInt16BE(sof + 7), jpg.readUInt16BE(sof + 5)], [360, 720])
  }
})

test('reference: VFR samples use presentation timestamps rather than frame index / rate', async () => {
  const clip = video(['-f', 'lavfi', '-i',
    'color=red:s=160x96:r=4:d=1[a];color=blue:s=160x96:r=4:d=1[b];[a][b]concat=n=2:v=1:a=0',
    '-vf', "setpts='PTS+gte(N,4)*0.75/TB'", '-fps_mode', 'vfr', '-c:v', 'mpeg4'])
  const { duration, frames } = await extractFrames(clip)
  assert.equal(duration, 2.75)
  assert.deepEqual(frames.map(f => f.at), [0, 0.25, 0.5, 0.75, 1.75, 2, 2.25, 2.5])
  assert.deepEqual(frames.filter(f => f.change > 0.5).map(f => f.at), [1.75])
})

test('reference: up to 180 seconds with dense opening, tail and no invented text or sound', async () => {
  for (const seconds of [120,120.5,126,180]) {
    // Exercise the 10,800-frame scan/pipe limit with only 16×16 pixels.
    const clip=seconds===180?video(['-f','lavfi','-i','color=red:s=16x16:r=60:d=180','-c:v','mpeg4']):solid(seconds)
    const { frames, duration, audio } = await extractFrames(clip)
    assert.equal(duration, seconds)
    assert.equal(audio, false)
    assert.ok(frames.length >= 12 && frames.length <= 20)
    assert.ok(frames.filter(f => f.at < 3).length >= 5)
    assert.equal(frames.at(-1).at, seconds===180?179.983333:seconds-.5)
    assert.ok(frames.every(f => f.text === '' && f.change === 0))
  }
})

test('reference: offline Vision reads two Chinese lines in order at the 2-second boundary',
  { skip: process.platform !== 'darwin' }, async () => {
    // Draw entirely in memory, without relying on FFmpeg drawtext or a developer toolchain.
    const title = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `
      ObjC.import('AppKit')
      const img = $.NSImage.alloc.initWithSize($.NSMakeSize(480, 240))
      img.lockFocus
      $.NSColor.whiteColor.set
      $.NSRectFill($.NSMakeRect(0,0,480,240))
      const attrs = $.NSDictionary.dictionaryWithObjectForKey($.NSFont.systemFontOfSize(46), $.NSFontAttributeName)
      $('春天到了').drawAtPointWithAttributes($.NSMakePoint(70,140), attrs)
      $('欢迎光临').drawAtPointWithAttributes($.NSMakePoint(70,40), attrs)
      img.unlockFocus
      const bitmap = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation)
      const jpg = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG,$.NSDictionary.dictionary)
      ObjC.unwrap(jpg.base64EncodedStringWithOptions(0))
    `], { env, encoding: 'utf8', timeout: 5000 })
    const jpeg = Buffer.from(title, 'base64')
    const clip = video(['-framerate', '1', '-f', 'mjpeg', '-i', 'pipe:0', '-c:v', 'copy'], Buffer.concat([jpeg, jpeg]))
    const result = await extractFrames(clip)
    assert.equal(result.duration, 2)
    assert.equal(result.ocr, true)
    for (const frame of result.frames) assert.match(frame.text, /春天到了\s+欢迎光临/)
  })
