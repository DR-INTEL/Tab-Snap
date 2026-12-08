const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const { inflateSync, deflateSync } = require('node:zlib')
const { capture } = require('./video.cjs')
const { canRecoverCursor, saveScoreImages } = require('./score-output.cjs')
const { describeScore, compareScore, compareViews } = require('./score-content.cjs')
const { features, registerFrames, refineTranslation } = require('./registration.cjs')

function resemblesOpening(first, last, settings) {
  if (!compareViews(first, last, settings).changed) return true
  const a = features(first.gray, first.width)
  const b = features(last.gray, last.width)
  const match = registerFrames(a, b, { overlap: 0.65, confidence: 0.43, hint: { x: 0, y: 0 } })
  if (!match) return false
  const aligned = refineTranslation(a, b, match.still ? { ...match, x: 0, y: 0 } : match)
  return Math.abs(aligned.x) < 0.048 && Math.abs(aligned.y) < 0.045 && aligned.cost < 0.16
}

function beginRun(image, time, gap) {
  return { reference: image, best: image, from: time, until: time, time, count: 1, gap, witnesses: [{ time, image }], confirming: [] }
}

function confirmedReference({ reference, confirming }) {
  const { width, bounds, cursor } = reference
  if (confirming.length < 2 || !cursor.ranges.length) return reference
  const gray = reference.gray.slice()
  const mask = cursor.mask.slice()
  for (const [left, right] of cursor.ranges) {
    for (let x = left; x < right; x++) {
      const visible = confirming.filter((image) => !image.cursor.mask[x]
        && image.bounds.top <= bounds.top && image.bounds.bottom >= bounds.bottom)
      if (visible.length < 2) continue
      const [a, b] = visible
      let different = 0
      for (let y = bounds.top; y < bounds.bottom; y++) {
        if (Math.abs(a.gray[y * width + x] - b.gray[y * width + x]) >= 37) different++
      }
      if (different > Math.max(1, (bounds.bottom - bounds.top) * 0.018)) continue
      for (let y = bounds.top; y < bounds.bottom; y++) gray[y * width + x] = a.gray[y * width + x]
      mask[x] = 0
    }
  }
  return { ...reference, gray, cursor: { ...cursor, mask } }
}

function extendRun(run, image, time, settings) {
  run.until = time
  run.count++
  if (image.quality > run.best.quality + 0.012) {
    run.best = image
    run.time = time
  }
  if (canRecoverCursor(settings, image) && time - run.witnesses.at(-1).time >= 0.22) {
    // Bound both state and FFmpeg seeks. Preserve the opening and distributed later observations.
    if (run.witnesses.length === 12) run.witnesses = run.witnesses.filter((_sample, index) => index % 2 === 0)
    run.witnesses.push({ time, image })
  }
}

async function scanPages(config, { emit, paused, signal }, stream) {
  const { file, meta, rect, roi, start, end, settings, folder, tools } = config
  const stats = { time: start, frames: 0, extracted: 0, duplicates: 0, noScore: 0, uncertain: 0, reviewed: 0 }
  const history = []
  const spans = []
  const confirmation = Math.max(2, Math.ceil(settings.stableDuration * settings.samplingRate - 0.00001))
  const gapLength = Math.max(0.40, 2 / settings.samplingRate)
  let active
  let pending
  let first
  let missingFrom
  let afterGap = false
  let review
  let lastSent = 0
  let lastOutput = -Infinity

  function queue(time, confidence, reason) {
    if (!settings.keepCandidates || stats.reviewed >= 24) return
    emit({ type: 'candidate', candidate: { time, confidence, reason } })
    stats.reviewed++
  }

  function leavePending() {
    if (pending?.count >= 2) queue(pending.time, pending.best.staff.score, 'short')
    pending = undefined
  }

  function flushReview() {
    if (!review) return
    if (review.count >= 2) queue(review.time, review.confidence, 'uncertain')
    review = undefined
  }

  async function finish() {
    if (!active) return
    const run = active
    active = undefined
    if (run.from - lastOutput + 0.001 < settings.minimumInterval) return
    if (settings.global && history.some(({ gray, ...fields }) =>
      !compareViews({ ...fields, gray: inflateSync(gray) }, run.reference, settings).changed)) return
    signal.throwIfAborted()
    const reset = settings.flagReset && first && start <= 1.5 && end >= meta.duration - 0.12 && run.from >= meta.duration - 2.25
      && run.from - start >= 7 && stats.extracted >= 3 && resemblesOpening(first, run.reference, settings)
    first ??= run.reference
    const flags = [...(reset ? ['reset'] : []), ...(run.gap ? ['gap'] : [])]
    const format = settings.quality === 'jpeg' && !settings.cleanOutput && !settings.enhance && !canRecoverCursor(settings, run.best) ? 'jpg' : 'png'
    const id = randomUUID()
    const destination = path.join(folder, id + '.' + format)
    const time = await capture(file, meta, run.time, rect, destination, tools, signal, {
      quality: format === 'jpg' ? 'jpeg' : 'lossless',
    })
    const sheet = { id, time, from: run.from, until: run.until, width: rect.width, height: rect.height,
      roi, format, flags, enhanced: false }
    lastOutput = run.from
    stats.extracted++
    if (settings.global) {
      const { gray, bounds, cursor, transparent, width, height } = run.reference
      history.push({ gray: deflateSync(gray), bounds, cursor, transparent, width, height })
    }
    const distinct = canRecoverCursor(settings, run.best) ? run.witnesses.filter((witness) => {
        if (Math.abs(witness.time - time) <= 0.06) return false
        const evidence = compareScore(run.best, witness.image, settings)
        return evidence.coverage >= 0.9 && evidence.similarity >= 0.98 && !evidence.changed
    }) : []
    const witnesses = [...new Set([0, 0.33, 0.67, 1].map((fraction) =>
      distinct[Math.round((distinct.length - 1) * fraction)]))].filter(Boolean)
    const { review, cleaningUnavailable, ...images } = await saveScoreImages(destination, run.best, witnesses, config, signal)
    const imageFlags = [...flags, ...(review ? ['cursor'] : []), ...(cleaningUnavailable ? ['clean'] : [])]
    emit({ type: 'sheet', sheet: { ...sheet, ...images, flags: imageFlags } })
  }

  for await (const { frame, time, width } of stream) {
    while (paused()) await delay(60, undefined, { signal })
    signal.throwIfAborted()
    stats.time = time
    stats.frames++
    const image = describeScore(frame, width, settings)
    const status = settings.filterTransitions && image.detail < 0.7 ? 'absent' : image.status
    const span = spans.at(-1)
    if (span?.status === status) span.until = time
    else spans.push({ status, from: time, until: time })
    if (status !== 'valid') {
      if (status === 'absent') {
        stats.noScore++
        flushReview()
      }
      if (status === 'uncertain') {
        stats.uncertain++
        review ??= { time, confidence: image.staff.score, count: 0 }
        review.count++
        if (image.staff.score > review.confidence) Object.assign(review, { time, confidence: image.staff.score })
      }
      missingFrom ??= time
      if (time - missingFrom + 0.001 >= gapLength) {
        leavePending()
        const hadScore = Boolean(active)
        await finish()
        afterGap ||= hadScore
      }
    } else {
      flushReview()
      missingFrom = undefined
      const comparison = active && compareViews(active.reference, image, settings)
      if (settings.consecutive && comparison?.coverage < 0.78) {
        // A masked view provides no evidence to confirm or discard the pending change.
      } else if (settings.consecutive && comparison && !comparison.changed) {
        leavePending()
        extendRun(active, image, time, settings)
        stats.duplicates++
      } else {
        const candidate = pending && compareViews(pending.reference, image, settings)
        if (!candidate || candidate.changed) {
          leavePending()
          pending = beginRun(image, time, afterGap)
        } else if (candidate.coverage >= 0.78) {
          if (!candidate.fade && candidate.similarity >= 0.98 && pending.confirming.length < 3) pending.confirming.push(image)
          extendRun(pending, image, time, settings)
        }
        if (pending.count >= confirmation) {
          await finish()
          active = pending
          active.reference = confirmedReference(active)
          active.confirming = []
          pending = undefined
          afterGap = false
        }
      }
    }
    if (Date.now() - lastSent >= 110) {
      emit({ type: 'progress', ...stats })
      lastSent = Date.now()
    }
  }
  if (!stats.frames) throw new Error('NO_FRAME')
  leavePending()
  flushReview()
  await finish()
  emit({ type: 'progress', ...stats, time: end })
  if (!stats.extracted) throw new Error('NO_SCORE')
  return { ...stats, spans }
}

module.exports = { scanPages }
