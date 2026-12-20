// Executed by /usr/bin/osascript -l JavaScript, not Node. Only generated JPEGs
// arrive on stdin. No application automation, user paths, or command strings.
ObjC.import('Vision')

function recognize(base64) {
  const data = $.NSData.alloc.initWithBase64EncodedStringOptions(base64, 0)
  const request = $.VNRecognizeTextRequest.alloc.init
  request.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate
  request.recognitionLanguages = ['zh-Hans', 'en-US']
  request.usesLanguageCorrection = false
  const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, $.NSDictionary.dictionary)
  if (!handler.performRequestsError($.NSArray.arrayWithObject(request), Ref())) throw Error('vision')
  const observations = request.results, lines = []
  for (let i = 0; i < Math.min(100, Number(observations.count)); i++) {
    const observation = observations.objectAtIndex(i)
    const candidates = observation.topCandidates(1)
    if (!Number(candidates.count)) continue
    const text = ObjC.unwrap(candidates.firstObject.string).trim()
    const box = observation.boundingBox
    if (text) lines.push({ text, x: box.origin.x, y: box.origin.y + box.size.height / 2, h: box.size.height })
  }
  // Vision coordinates start at the lower left. Align boxes on the same row.
  lines.sort((a, b) => Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.45 ? a.x - b.x : b.y - a.y)
  return lines.map(line => line.text).join('\n').slice(0, 1000)
}

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const images = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)))
  return JSON.stringify(images.map(recognize))
}
