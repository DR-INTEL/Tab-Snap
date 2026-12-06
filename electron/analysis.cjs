const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const { inflateSync, deflateSync } = require('node:zlib')
const { localProtocols, processVideo, cropRect, cropFilter, capture } = require('./video.cjs')
const { scanScrolling, detectMode } = require('./scroll.cjs')
const { recoverSheet } = require('./cursor.cjs')
const { features, registerFrames, refineTranslation } = require('./registration.cjs')
const defaults = require('../shared/defaults.json').extraction

function describe(rgb, width, settings) {
  const gray = new Uint8Array(rgb.length / 3)
  const height = gray.length / width
  const light = new Uint16Array(width * 16)
  const tinted = new Uint16Array(width)
  const paperRows = new Uint16Array(height)
  let luma = 0
  let sharpness = 0
  let chroma = 0
  const colors = [0, 0, 0]
  const cursor = settings.ignoreCursor
  const probing = settings.probing
  for (let row = 0, i = 0, pixel = 0; row < height; row++) {
    let white = 0
    for (let x = 0; x < width; x++, i += 3, pixel++) {
      const r = rgb[i]
      const g = rgb[i + 1]
      const b = rgb[i + 2]
      const high = Math.max(r, g, b)
      if (high > 150 && high - Math.min(r, g, b) > 17) {
        chroma++
        tinted[x]++
        if (probing) colors[x * 3 < width ? 0 : x * 3 < 2 * width ? 1 : 2]++
      }
      if (high > 190) white++
      gray[pixel] = cursor ? high : (77 * r + 150 * g + 29 * b) >> 8
      light[x * 16 + (high >> 4)]++
    }
    paperRows[row] = white
  }
  const paper = new Uint8Array(width)
  let lightColumns = 0
  let paperLevel = 0
  for (let x = 0; x < width; x++) {
    let brighter = 0
    for (let bucket = 15; bucket >= 0; bucket--) {
      brighter += light[x * 16 + bucket]
      if (brighter < height * 0.3) continue
      paper[x] = bucket * 16 + 10
      paperLevel += paper[x]
      if (paper[x] >= 162) lightColumns++
      break
    }
  }
  const correct = cursor && lightColumns > width * 0.7
  const contrast = Float64Array.from(tinted, (value, x) => correct && paper[x] >= 145 ? (value > height * 0.36 ? 1.24 : 1) : 0)
  const firstPaper = paperRows.findIndex((value) => value > width * 0.87)
  const lastPaper = paperRows.findLastIndex((value) => value > width * 0.87)
  const trimTop = correct && firstPaper > 0 && firstPaper < height * 0.1 ? firstPaper : 0
  const trimBottom = correct && lastPaper >= height * 0.9 ? lastPaper : height - 1
  for (let row = 0, pixel = 0; row < height; row++) {
    const outside = correct && (row < trimTop || row > trimBottom)
    for (let x = 0; x < width; x++, pixel++) {
      if (outside) gray[pixel] = 255
      else if (contrast[x]) {
        // Normalize column-wide paper shifts for comparison without altering the crop.
        gray[pixel] = Math.max(0, 255 - Math.max(0, paper[x] - gray[pixel]) * contrast[x])
      }
      const value = gray[pixel]
      luma += value
      if (row && x) sharpness += Math.abs(value * 2 - gray[pixel - 1] - gray[pixel - width])
    }
  }
  return { gray, luma: luma / gray.length, detail: sharpness / gray.length, score: (sharpness - 22 * chroma) / gray.length,
    exposure: paperLevel / width, colorBalance: colors.map((value) => value * 3 / gray.length) }
}

function measures(a, b, width) {
  const count = a.gray.length
  const columns = Math.ceil(width / 24)
  const tiles = new Uint16Array(columns * Math.ceil(count / width / 24))
  const inkTiles = new Uint16Array(tiles.length)
  let total = 0
  let ink = 0
  let offset = 0
  let peak = 0
  let inkPeak = 0
  let aMean = 0
  let bMean = 0
  let ab = 0
  let aa = 0
  let bb = 0
  for (let y = 0; offset < count; y++) {
    const row = Math.floor(y / 24) * columns
    for (let x = 0; x < width; x++, offset++) {
      const av = a.gray[offset]
      const bv = b.gray[offset]
      aMean += av
      bMean += bv
      aa += av * av
      bb += bv * bv
      ab += av * bv
      if (Math.abs(av - bv) >= 37) {
        total++
        const tile = row + Math.floor(x / 24)
        peak = Math.max(peak, ++tiles[tile])
        if (Math.min(av, bv) < 137 && Math.max(av, bv) > 168) {
          ink++
          inkPeak = Math.max(inkPeak, ++inkTiles[tile])
        }
      }
    }
  }
  aMean /= count
  bMean /= count
  const structure = (2 * (ab / count - aMean * bMean) + 58.5) /
    (aa / count - aMean * aMean + bb / count - bMean * bMean + 58.5)
  const similarity = structure * (2 * aMean * bMean + 6.5) / (aMean ** 2 + bMean ** 2 + 6.5)
  return { peak, inkPeak, ink, total, count, similarity }
}

function changed(a, b, width, settings) {
  const { peak, inkPeak, ink, total, count, similarity } = measures(a, b, width)
  const local = Math.max(4, Math.ceil(576 * settings.localChange))
  return settings.ignoreCursor
    ? (peak >= local && inkPeak >= Math.max(4, local * 0.37)) ||
      (similarity < settings.similarity && ink / count > 0.0012 && inkPeak >= 7)
    : peak >= local || (similarity < settings.similarity && total / count > 0.0015)
}

function sameInkUnderFade(a, b) {
  if (!a || Math.abs(a.exposure - b.exposure) < 17) return false
  let aa = 0
  let bb = 0
  let ab = 0
  let sa = 0
  let sb = 0
  let n = 0
  for (let i = 0; i < a.gray.length; i += 7) {
    const av = a.gray[i]
    const bv = b.gray[i]
    aa += av * av
    bb += bv * bv
    ab += av * bv
    sa += av
    sb += bv
    n++
  }
  const variance = (aa - sa * sa / n) * (bb - sb * sb / n)
  return variance > 0 && (ab - sa * sb / n) / Math.sqrt(variance) >= 0.92
}

async function* sampledFrames(file, meta, rect, start, end, settings, tools, signal) {
  const scale = settings.mode === 'scroll' || settings.probing
    ? Math.min(1, 600 / rect.width, 440 / rect.height)
    : Math.min(1, 1120 / rect.width, 540 / rect.height)
  const width = Math.max(2, Math.round(scale * rect.width))
  const height = Math.max(2, Math.round(scale * rect.height))
  const size = width * height * 3
  const select = 'select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,' + (0.999 / settings.samplingRate) + ')'
  const filters = [select, cropFilter(rect), 'scale=' + width + ':' + height, 'format=rgb24', 'showinfo'].join(',')
  const { child, result } = processVideo(tools.ffmpeg, [
    '-hide_banner', '-nostats', '-loglevel', 'info', '-nostdin', ...localProtocols,
    '-ss', String(start), '-i', file, '-t', String(end - start), '-map', '0:' + meta.stream,
    '-filter_threads', '2', '-vf', filters, '-vsync', '0', '-an', '-c:v', 'rawvideo',
    '-threads', '1', '-f', 'rawvideo', 'pipe:1',
  ], { signal })
  const times = new Map()
  let stderrTail = ''
  let wake
  let exited = false
  child.stderr.on('data', (chunk) => {
    const lines = (stderrTail + chunk).split(/\r?\n/)
    stderrTail = lines.pop() || ''
    for (const line of lines) {
      const match = line.match(/showinfo.*?\bn:\s*(\d+).*?pts_time:\s*([\d.eE+-]+)/)
      if (match) times.set(Number(match[1]), start + Number(match[2]))
    }
    wake?.()
  })
  result.finally(() => { exited = true; wake?.() }).catch(() => {})
  const frame = Buffer.allocUnsafe(size)
  let position = 0
  let index = 0
  try {
    for await (const chunk of child.stdout) {
      let cursor = 0
      while (cursor < chunk.length) {
        const bytes = Math.min(size - position, chunk.length - cursor)
        chunk.copy(frame, position, cursor, cursor + bytes)
        position += bytes
        cursor += bytes
        if (position !== size) continue
        while (!times.has(index) && !exited) await new Promise((resolve) => { wake = resolve })
        wake = undefined
        const time = times.get(index)
        times.delete(index++)
        position = 0
        if (Number.isFinite(time) && time < end) yield { frame, time, width }
      }
    }
    await result
  } finally {
    if (!exited) {
      child.kill()
      await result.catch(() => {})
    }
  }
}

function detect({ file, meta, roi, settings, start, end, tools }, signal) {
  const rect = cropRect(roi, meta.width, meta.height)
  settings = { ...defaults, ...settings, probing: true }
  return detectMode({ start, end, settings }, signal,
    (from, to, options) => sampledFrames(file, meta, rect, from, to, { ...options, probing: true }, tools, signal),
    describe, changed)
}

function resemblesOpening(first, last, width, settings) {
  if (!changed(first, last, width, settings)) return true
  const a = features(first.gray, width)
  const b = features(last.gray, width)
  const match = registerFrames(a, b, { overlap: 0.65, confidence: 0.43, hint: { x: 0, y: 0 } })
  if (!match) return false
  const aligned = refineTranslation(a, b, match.still ? { ...match, x: 0, y: 0 } : match)
  return Math.abs(aligned.x) < 0.048 && Math.abs(aligned.y) < 0.045 && aligned.cost < 0.16
}

async function analyze({ file, meta, roi, settings, start, end, folder, tools }, { emit, paused, signal }) {
  const rect = cropRect(roi, meta.width, meta.height)
  settings = { ...defaults, ...settings }
  const stream = sampledFrames(file, meta, rect, start, end, settings, tools, signal)
  if (settings.mode === 'scroll') {
    return scanScrolling({ file, meta, roi, rect, settings, start, end, folder, tools }, { emit, paused, signal }, stream, describe)
  }
  const stats = { time: start, frames: 0, extracted: 0, duplicates: 0 }
  let baseline
  let pending
  let lastSent = 0
  let lastOutput = -Infinity
  let first
  let recovery
  let missing = 0
  const history = []

  async function flushRecovery() {
    if (!recovery) return
    const { sheet, destination, witnesses } = recovery
    recovery = undefined
    const distinct = witnesses.filter((time) => Math.abs(time - sheet.time) > 0.06)
    const positions = [...new Set([0, 0.33, 0.67, 1].map((fraction) => distinct[Math.round((distinct.length - 1) * fraction)]))].filter(Number.isFinite)
    const result = await recoverSheet({ original: destination, times: positions, file, meta, rect, folder, tools, signal,
      sensitivity: settings.cursorSensitivity })
    if (result) emit({ type: 'revision', id: sheet.id, recovered: result.id, flags: result.review ? [...sheet.flags, 'cursor'] : sheet.flags })
  }

  async function save(sample, width) {
    baseline = sample.best
    if (sample.started - lastOutput + 0.001 < settings.minimumInterval) return
    if (settings.global && history.some((value) =>
      !changed({ gray: inflateSync(value) }, sample.best, width, settings))) {
      stats.duplicates++
      return
    }
    await flushRecovery()
    const reset = settings.flagReset && first && start <= 1.5 && end >= meta.duration - 0.12 && sample.started >= meta.duration - 2.25
      && sample.started - start >= 7 && stats.extracted >= 3 && resemblesOpening(first, sample.best, width, settings)
    first ??= sample.best
    const flags = [...(reset ? ['reset'] : []), ...(sample.missing ? ['gap'] : [])]
    const id = randomUUID()
    const format = !settings.recoverCursor && settings.quality === 'jpeg' ? 'jpg' : 'png'
    const destination = path.join(folder, id + '.' + format)
    const output = settings.recoverCursor ? { enhance: false, quality: 'lossless' } : settings
    const time = await capture(file, meta, sample.bestTime, rect, destination, tools, signal, output)
    if (settings.global) history.push(deflateSync(sample.best.gray))
    lastOutput = sample.started
    stats.extracted++
    const sheet = { id, time, width: rect.width, height: rect.height, roi, format, flags, enhanced: output.enhance }
    emit({ type: 'sheet', sheet })
    if (settings.recoverCursor) recovery = { sheet, destination, witnesses: sample.witnesses }
  }

  function setPending(image, time) {
    pending = { reference: image, best: image, started: time, bestTime: time, count: 1, last: time, missing: Boolean(baseline && missing >= 4), witnesses: [time] }
    missing = 0
  }

  let sampleWidth = 0
  for await (const { frame, time, width } of stream) {
    while (paused()) await delay(60, undefined, { signal })
    signal.throwIfAborted()
    sampleWidth = width
    stats.time = time
    stats.frames++
    const image = describe(frame, width, settings)
    if (settings.filterTransitions && (image.detail < 1.0 || (baseline && image.detail < baseline.detail * 0.36))) {
      missing++
      continue
    }
    if (settings.filterTransitions && sameInkUnderFade(pending?.reference, image)) {
      if (image.exposure > pending.reference.exposure) {
        const interrupted = pending.missing
        setPending(image, time)
        pending.missing ||= interrupted
      }
      continue
    }
    if (settings.filterTransitions && settings.consecutive && sameInkUnderFade(baseline, image)) {
      stats.duplicates++
      continue
    }
    if (settings.consecutive && baseline && !changed(baseline, image, width, settings)) {
      if (pending?.count >= 2 && pending.best.detail >= baseline.detail * 0.72) {
        await save(pending, width)
        setPending(image, time)
        continue
      }
      pending = undefined
      stats.duplicates++
      if (recovery && recovery.witnesses.length < 720) recovery.witnesses.push(time)
      missing = 0
    } else if (!pending) {
      setPending(image, time)
    } else if (!changed(pending.reference, image, width, settings)) {
      pending.count++
      pending.last = time
      if (settings.recoverCursor) pending.witnesses.push(time)
      if (image.score > pending.best.score) {
        pending.best = image
        pending.bestTime = time
      }
    } else {
      // Keep coherent short pages on a hard cut. Single unstable observations are transition candidates.
      if (pending.count >= 2 && (!settings.filterTransitions || pending.best.detail >= Math.max(1, (baseline?.detail || 0) * 0.55))) await save(pending, width)
      setPending(image, time)
    }
    if (pending && pending.count >= 2 && time - pending.started + (0.5 / settings.samplingRate) >= settings.stableDuration) {
      await save(pending, width)
      pending = undefined
    }
    if (Date.now() - lastSent >= 110) {
      emit({ type: 'progress', ...stats })
      lastSent = Date.now()
    }
  }
  if (!stats.frames) throw new Error('NO_FRAME')
  if (pending && (pending.count >= 2 || !baseline)) await save(pending, sampleWidth)
  if (!stats.extracted) throw new Error('NO_SCORE')
  await flushRecovery()
  emit({ type: 'progress', ...stats, time: end })
  return stats
}

module.exports = { analyze, detect, changed, describe, measures }
