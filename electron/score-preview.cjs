const { PNG } = require('pngjs')
const { describeScore, compareViews } = require('./score-content.cjs')
const { highlightBands } = require('./cursor.cjs')

function previewPng(pixels, width, height, rgb = false) {
  const data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const colorType = rgb ? 2 : 0
  return 'data:image/png;base64,' + PNG.sync.write({ data, width, height }, { colorType, inputColorType: colorType }).toString('base64')
}

async function previewScore(stream, settings, signal) {
  const minimum = Math.max(2, Math.ceil(settings.stableDuration * settings.samplingRate - 0.00001))
  let anchor
  let candidate
  let count = 0
  let current
  let original
  for await (const { frame, width, time } of stream) {
    signal.throwIfAborted()
    const description = describeScore(frame, width, { ...settings, diagnostic: true })
    const comparison = anchor && compareViews(anchor, description, settings)
    let state
    let reason
    if (description.status !== 'valid') {
      state = description.status === 'absent' ? 'noScore' : 'transition'
      reason = description.status
      anchor = candidate = undefined
      count = 0
    } else if (comparison && comparison.coverage < 0.78) {
      state = 'transition'
      reason = 'masked'
    } else if (comparison && !comparison.changed && settings.consecutive) {
      state = 'stable'
      reason = comparison.fade ? 'fade' : 'duplicate'
      candidate = undefined
      count = 0
    } else {
      const match = candidate && compareViews(candidate, description, settings)
      if (!match || match.changed) { candidate = description; count = 1 }
      else if (match.coverage >= 0.78) count++
      state = count >= minimum ? 'confirmed' : 'change'
      reason = state === 'confirmed' ? 'confirmed' : 'waiting'
      if (count >= minimum) {
        anchor = candidate
        candidate = undefined
        count = 0
      }
    }
    original = Buffer.from(frame)
    current = { description, comparison, time, state, reason }
  }
  if (!current) throw new Error('NO_FRAME')
  const { description: image, comparison, time, state, reason } = current
  const { width, height } = image
  const ranges = (items) => items.map(([from, to]) => [from / width, to / width])
  return {
    time, state, reason, status: image.status, confidence: image.staff.score, transparent: image.transparent,
    similarity: comparison?.similarity, coverage: comparison?.coverage,
    cursor: ranges(image.cursor.ranges),
    highlights: image.transparent ? [] : ranges(highlightBands(original, width, image.bounds)),
    bounds: [image.bounds.top / height, image.bounds.bottom / height],
    original: previewPng(original, width, height, true),
    normalized: previewPng(image.normalized, width, height),
    features: previewPng(image.gray, width, height),
  }
}

module.exports = { previewScore }
