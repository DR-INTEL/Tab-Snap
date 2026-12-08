const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { capture } = require('./video.cjs')
const { saveScoreImages } = require('./score-output.cjs')
const { features, registerFrames } = require('./registration.cjs')

function directionOf(link) {
  if (Math.abs(link.x) >= Math.abs(link.y)) return link.x >= 0 ? 'left' : 'right'
  return link.y >= 0 ? 'up' : 'down'
}

async function scanScrolling(config, context, stream, describe) {
  const { file, meta, roi, rect, start, end, folder, tools, settings } = config
  const { emit, signal, paused } = context
  const stats = { time: start, frames: 0, extracted: 0, duplicates: 0, noScore: 0, uncertain: 0 }
  let tracked
  let anchor
  let lastDirection
  let segment = 0
  let misses = 0
  let lastSent = 0
  let moving = false
  let missingFrom
  let reviewed = 0
  let uncertain

  async function save(frame, flags = []) {
    if (anchor?.time === frame.time) return
    const id = randomUUID()
    const destination = path.join(folder, id + '.png')
    const time = await capture(file, meta, frame.time, rect, destination, tools, signal)
    const { review: _review, cleaningUnavailable, ...images } = await saveScoreImages(destination, frame.description, [], config, signal)
    emit({ type: 'sheet', sheet: { id, time, width: rect.width, height: rect.height, roi, format: 'png', enhanced: false,
      motion: { x: frame.x, y: frame.y, segment, score: frame.score, direction: lastDirection },
      flags: cleaningUnavailable ? [...flags, 'clean'] : flags, ...images } })
    stats.extracted++
    anchor = frame
  }

  function flushUncertain() {
    if (!uncertain) return
    if (settings.keepCandidates && uncertain.count >= 2 && reviewed < 24) {
      emit({ type: 'candidate', candidate: { time: uncertain.time, confidence: uncertain.confidence, reason: 'uncertain' } })
      reviewed++
    }
    uncertain = undefined
  }

  for await (const sample of stream) {
    while (paused()) await delay(60, undefined, { signal })
    signal.throwIfAborted()
    stats.frames++
    stats.time = sample.time
    const description = describe(sample.frame, sample.width, settings)
    if (description.status === 'valid' && description.detail >= 0.7) {
      flushUncertain()
      missingFrom = undefined
      const image = features(description.gray, sample.width)
      const next = { image, description, time: sample.time, x: 0, y: 0, score: 0 }
      if (!tracked) {
        tracked = next
      } else {
        const link = registerFrames(tracked.image, image, {
          direction: settings.direction, overlap: settings.overlap,
          confidence: settings.motionConfidence, hint: tracked.hint, tracking: true,
        })
        if (!link) {
          if (++misses >= 2) {
            await save(tracked, moving ? [] : ['motion'])
            segment++
            anchor = null
            moving = false
            lastDirection = undefined
            tracked = next
            misses = 0
          }
        } else if (link.still) {
          misses = 0
          stats.duplicates++
        } else {
          const direction = directionOf(link)
          if (lastDirection && lastDirection !== direction) {
            const main = lastDirection === 'left' || lastDirection === 'right' ? Math.abs(link.x) : Math.abs(link.y)
            if (main < 0.04) continue
            await save(tracked)
            segment++
            anchor = null
            moving = false
          }
          misses = 0
          lastDirection = direction
          if (!moving) await save(tracked, segment ? ['motion'] : [])
          moving = true
          next.x = tracked.x + link.x
          next.y = tracked.y + link.y
          next.hint = { x: link.x, y: link.y }
          next.score = link.score
          const displacement = Math.max(Math.abs(next.x - anchor.x), Math.abs(next.y - anchor.y))
          if (displacement >= Math.min(0.48, (1 - settings.overlap) * 0.66)) await save(next)
          tracked = next
        }
      }
    } else {
      if (description.status === 'uncertain') {
        stats.uncertain++
        uncertain ??= { time: sample.time, confidence: description.staff.score, count: 0 }
        uncertain.count++
        if (description.staff.score > uncertain.confidence) Object.assign(uncertain, { time: sample.time, confidence: description.staff.score })
      } else {
        stats.noScore++
        flushUncertain()
      }
      missingFrom ??= sample.time
      if (tracked && sample.time - missingFrom + 0.001 >= Math.max(0.4, 2 / settings.samplingRate)) {
        await save(tracked, moving ? [] : ['motion'])
        tracked = anchor = lastDirection = undefined
        segment++
        moving = false
        misses = 0
      }
    }
    if (Date.now() - lastSent >= 125) {
      emit({ type: 'progress', ...stats })
      lastSent = Date.now()
    }
  }
  flushUncertain()
  if (tracked) await save(tracked, moving ? [] : ['motion'])
  if (!stats.extracted) throw new Error('NO_SCORE')
  emit({ type: 'progress', ...stats, time: end })
  return stats
}

async function detectMode(config, signal, stream, describe, compare) {
  const { start, end, settings } = config
  const length = Math.min(10, end - start)
  const spread = (end - start - length)
  const offsets = spread > 12 ? [start, start + spread * 0.5, start + spread] : [start]
  const counts = { frames: 0, stable: 0, motion: 0, jumps: 0, cuts: 0, tint: 0 }
  let horizontal = 0
  let vertical = 0
  let texture = 0
  for (const offset of offsets) {
    let previous
    let image
    let hint
    for await (const frame of stream(offset, offset + length, { ...settings, samplingRate: Math.min(settings.samplingRate, 5) })) {
      signal.throwIfAborted()
      const sample = describe(frame.frame, frame.width, settings)
      counts.frames++
      if (sample.status !== 'valid' || sample.detail < 0.7) {
        previous = image = hint = undefined
        continue
      }
      texture++
      let next
      if (previous) {
        if (!compare(previous, sample, frame.width, settings)) {
          counts.stable++
          const last = previous.cursor.ranges[0]
          const nextCursor = sample.cursor.ranges[0]
          const playheadMoved = last && nextCursor && Math.abs(last[0] - nextCursor[0]) >= 2
          if (playheadMoved || Math.abs(previous.colorBalance[0] - sample.colorBalance[0]) > 0.035 ||
              Math.abs(previous.colorBalance[1] - sample.colorBalance[1]) > 0.035 ||
              Math.abs(previous.colorBalance[2] - sample.colorBalance[2]) > 0.035) counts.tint++
        } else {
          next = features(sample.gray, frame.width)
          const prior = image ?? features(previous.gray, frame.width)
          const motion = registerFrames(prior, next, { overlap: settings.overlap, confidence: 0.72, hint, tracking: true })
          const match = (motion && !motion.still ? motion : null)
            ?? registerFrames(prior, next, { overlap: settings.overlap, confidence: 0.57 })
          if (match && !match.still) {
            const magnitude = Math.max(Math.abs(match.x), Math.abs(match.y))
            if (magnitude < 0.22) {
              counts.motion++
              hint = { x: match.x, y: match.y }
            } else {
              counts.jumps++
              hint = undefined
            }
            if (Math.abs(match.x) >= Math.abs(match.y)) horizontal++
            else vertical++
          } else if (!match) counts.cuts++
        }
      }
      previous = sample
      image = next
    }
  }
  const changes = counts.motion + counts.jumps + counts.cuts
  const flags = []
  if (counts.tint >= 3) flags.push('cursor')
  if (counts.jumps >= 2) flags.push('viewport')
  const ratio = counts.motion / Math.max(1, texture - offsets.length)
  let mode = 'unknown'
  let confidence = 0
  if (texture >= 6 && counts.motion >= 4 && ratio >= 0.27 && counts.motion >= counts.cuts * 1.8) {
    mode = 'scroll'; confidence = Math.min(0.96, 0.61 + ratio * 0.36)
  } else if (counts.jumps >= 2 && counts.jumps >= counts.cuts * 0.35 && ratio < 0.18) {
    mode = 'viewport'; confidence = Math.min(0.94, 0.60 + counts.jumps / Math.max(1, changes) * 0.31)
  } else if (counts.tint >= 3 && ratio < 0.16 && counts.stable > 4 && counts.jumps < 2) {
    mode = 'cursor'; confidence = Math.min(0.94, 0.65 + counts.tint / counts.stable * 0.28)
  } else if (counts.cuts >= 2 && counts.stable >= changes * 1.8 && counts.jumps < 2 && ratio < 0.14) {
    mode = 'pages'; confidence = Math.min(0.9, 0.64 + counts.stable / texture * 0.25)
  } else if (texture >= 6 && counts.stable >= Math.max(4, changes * 2) && ratio < 0.14) {
    mode = 'pages'; confidence = Math.min(0.85, 0.55 + counts.stable / texture * 0.28)
  }
  if (counts.motion >= 3 && counts.cuts >= 3 && Math.max(counts.motion, counts.cuts) < Math.min(counts.motion, counts.cuts) * 2) {
    mode = 'unknown'; confidence = 0
  }
  return { mode, confidence, flags, counts, axis: horizontal > vertical * 1.8 ? 'x' : vertical > horizontal * 1.8 ? 'y' : 'unknown' }
}

module.exports = { scanScrolling, detectMode }
