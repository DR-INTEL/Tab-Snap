const path = require('node:path')
const { readFile, writeFile } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { PNG } = require('pngjs')
const { features, registerFrames, refineTranslation } = require('./registration.cjs')
const defaults = require('../shared/defaults.json').extraction

function cleanPaperEdge(image, gray, top) {
  const { width, height, data } = image
  if (top <= 0 || top > height * 0.12) return
  const anchor = new Uint8Array(width)
  const blendEnd = Math.min(height - 1, top + Math.max(3, Math.round(height * 0.009)))
  const anchorEnd = Math.min(height, blendEnd + Math.round(height * 0.035))
  for (let x = 0; x < width; x++) {
    for (let y = blendEnd + 1; y < anchorEnd; y++) {
      if (gray[y * width + x] < 164) { anchor[x] = 1; break }
    }
  }
  const radius = Math.max(4, Math.round(height * 0.018))
  const lightAt = (y, x) => {
    const index = (y * width + Math.max(0, Math.min(width - 1, x))) * 4
    return Math.max(data[index], data[index + 1], data[index + 2])
  }
  for (let x = 0; x < width; x++) {
    const linked = anchor.subarray(Math.max(0, x - radius), Math.min(width, x + radius + 1)).includes(1)
    for (let y = 0; y <= blendEnd; y++) {
      let shade = 255
      if (linked && y >= top - height * 0.034) {
        // Keep ink near the paper edge if it continues into the score beneath it.
        const nearby = [-4, -3, -2, -1, 1, 2, 3, 4].map((distance) => lightAt(y, x + distance * radius)).sort((a, b) => a - b)
        const contrast = nearby[4] - lightAt(y, x)
        if (contrast > 8) shade = Math.max(0, 255 - (contrast - 5) * 1.43)
      }
      gray[y * width + x] = shade
    }
  }
}

function scorePixels(image) {
  const { width, height, data } = image
  const upper = new Uint8Array(width)
  const tint = new Float32Array(width)
  const gray = new Uint8Array(width * height)
  const rows = new Float32Array(height)
  const bands = 8
  const signature = new Uint16Array(width * bands)
  const paper = new Uint16Array(height)
  for (let x = 0; x < width; x++) {
    const histogram = new Uint16Array(256)
    let chroma = 0
    for (let y = 0; y < height; y++) {
      const offset = (y * width + x) * 4
      const high = Math.max(data[offset], data[offset + 1], data[offset + 2])
      const low = Math.min(data[offset], data[offset + 1], data[offset + 2])
      histogram[high]++
      if (high > 188) paper[y]++
      if (high > 165 && high - low > 14) chroma++
    }
    let above = 0
    for (let high = 255; high >= 0; high--) {
      above += histogram[high]
      if (above >= height * 0.27) {
        upper[x] = high
        break
      }
    }
    tint[x] = chroma / height
    const contrast = tint[x] > 0.36 ? 1.24 : 1
    for (let y = 0; y < height; y++) {
      const i = y * width + x
      const high = Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
      const dark = Math.max(0, upper[x] - high) * contrast
      gray[i] = Math.max(0, 255 - dark * 1.04)
      if (dark > 27) {
        rows[y] += 1
        const band = Math.min(bands - 1, Math.floor(y / height * bands))
        signature[x * bands + band] += Math.round(Math.min(190, dark) / 12)
      }
    }
  }
  const top = paper.findIndex((hits) => hits > width * 0.91)
  cleanPaperEdge(image, gray, top)
  return { width, height, gray, upper, tint, signature, rows, bands }
}

function overlapCost(a, b, dx, step = 2) {
  const left = Math.max(9, dx + 9)
  const right = Math.min(a.width - 9, dx + b.width - 9)
  let diff = 0
  let signal = 0
  for (let x = left; x < right; x += step) {
    const ai = x * a.bands
    const bi = (x - dx) * a.bands
    for (let band = 0; band < a.bands; band++) {
      const av = a.signature[ai + band]
      const bv = b.signature[bi + band]
      diff += Math.abs(av - bv)
      signal += Math.max(av, bv)
    }
  }
  return signal > (right - left) * 3 ? diff / signal : 1
}

function labelCost(a, b, dx, lines) {
  const spacing = lines[1] - lines[0]
  const left = dx + 13
  const right = a.width - 13
  let difference = 0
  let ink = 0
  for (let y = Math.max(0, Math.round(lines[0] - 1.27 * spacing)); y < lines[0] - spacing * 0.25; y++) {
    for (let x = left; x < right; x++) {
      const av = Math.max(0, 229 - a.gray[y * a.width + x])
      const bv = Math.max(0, 229 - b.gray[y * b.width + x - dx])
      difference += Math.abs(av - bv)
      ink += Math.max(av, bv)
    }
  }
  return ink > 2000 ? difference / ink : null
}

function findOverlap(a, b, stride, settings) {
  if (a.height !== b.height || a.width !== b.width) return { type: 'break' }
  const zero = overlapCost(a, b, 0)
  const minimum = Math.round(a.width * settings.overlap)
  const maximum = a.width - minimum
  if (maximum <= 12) return { type: 'break' }
  const ranked = []
  for (let dx = 12; dx <= maximum; dx++) ranked.push({ dx, cost: overlapCost(a, b, dx, 4) })
  ranked.sort((first, second) => first.cost - second.cost)
  const lines = staffLines(a)
  const refined = ranked.slice(0, 22).map(({ dx }) => {
    const cost = overlapCost(a, b, dx, 1)
    const labels = lines.length ? labelCost(a, b, dx, lines) : null
    return { dx, cost, labels, score: cost + 0.49 * (labels ?? 0.45) }
  }).sort((left, right) => left.score - right.score)
  const [best] = refined
  const alternate = refined.find((value) => Math.abs(value.dx - best.dx) > 10)
  const verified = { ...best, alternate: alternate?.cost ?? 1, zero }
  if (zero < 0.06 && zero < verified.cost) return { type: 'same', ...verified }
  const confidence = alternate ? alternate.score - best.score : 1
  if (verified.cost < 0.28 - (settings.motionConfidence - 0.7) * 0.15 &&
      confidence > 0.049 + (settings.motionConfidence - 0.7) * 0.10 && verified.cost + 0.04 < zero) {
    return { type: 'join', ...verified }
  }
  if (stride !== undefined) {
    const expected = ranked.filter(({ dx }) => Math.abs(dx - stride) <= a.width * 0.013)
      .slice(0, 10).map(({ dx }) => ({ dx, cost: overlapCost(a, b, dx, 1) })).sort((left, right) => left.cost - right.cost)[0]
    if (expected && expected.cost < 0.295 && expected.cost < verified.cost + 0.055 && expected.cost + 0.12 < zero) {
      return { ...verified, ...expected, type: 'join', supportedByStride: true }
    }
  }
  return { type: 'break', ...verified }
}

function staffLines(frame) {
  const { height, width, rows } = frame
  const peaks = []
  for (let y = Math.floor(height * 0.07); y < height * 0.9; y++) {
    if (rows[y] > width * 0.38 && rows[y] >= rows[y - 1] && rows[y] > rows[y + 1]) peaks.push(y)
  }
  let best = []
  for (const top of peaks) {
    for (const second of peaks) {
      const spacing = second - top
      if (spacing < height * 0.034 || spacing > height * 0.21) continue
      const lines = [top, second]
      for (let n = 2; n < 7; n++) {
        const next = peaks.find((value) => Math.abs(value - (top + n * spacing)) <= Math.max(2, 0.1 * spacing))
        if (next === undefined) break
        lines.push(next)
      }
      if (lines.length > best.length) best = lines
    }
  }
  return best.length >= 5 ? best : []
}

function barPositions(frame, lines) {
  const { width, height, gray } = frame
  const start = lines[0] + 2
  const end = lines.at(-1) - 2
  const below = Math.min(height, end + Math.round((end - start) * 0.34))
  const bars = []
  let inBar = false
  for (let x = 5; x < width - 5; x++) {
    let dark = 0
    let continuation = 0
    for (let y = start; y <= end; y++) if (gray[y * width + x] < 145) dark++
    for (let y = end + 10; y < below; y++) if (gray[y * width + x] < 145) continuation++
    const hit = dark > (end - start) * 0.77 && continuation < (below - end) * 0.18
    if (hit && !inBar) bars.push(x)
    inBar = hit
  }
  return bars
}

function labelInk(frame, lines, x) {
  const spacing = lines[1] - lines[0]
  let count = 0
  let left = x
  for (let y = Math.max(0, Math.round(lines[0] - 1.15 * spacing)); y < lines[0] - spacing * 0.29; y++) {
    for (let dx = -Math.round(spacing * 0.8); dx <= Math.round(spacing * 0.3); dx++) {
      if (frame.gray[y * frame.width + x + dx] < 213) {
        count++
        left = Math.min(left, x + dx)
      }
    }
  }
  return { count, left }
}

function clearWrapColumns(frame, lines) {
  const { width, height, gray, rows } = frame
  const spacing = lines[1] - lines[0]
  const noteTop = lines[0] - spacing * 0.28
  const occupied = new Uint8Array(width)
  const notes = new Uint8Array(width)
  for (let y = 1; y < height - 1; y++) {
    // A staff line is expected to continue through a wrap; other marks need space.
    if (rows[y] > width * 0.94 || lines.some((line) => Math.abs(line - y) <= 1)) continue
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] >= 181) continue
      occupied[x] = 1
      if (y >= noteTop) notes[x] = 1
    }
  }
  return { occupied, notes }
}

function wrapBeforeBar(image, lines, x, label, clear) {
  const spacing = lines[1] - lines[0]
  const halfGap = Math.max(2, Math.round(spacing * 0.24))
  const latest = Math.min(label.left - 3, x - Math.round(image.width * 0.006))
  const earliest = Math.max(halfGap, x - Math.round(spacing * 2.5))
  const beforeBar = x - Math.max(2, Math.round(spacing * 0.14))
  for (let cut = latest; cut >= earliest; cut--) {
    // Moving a wrap back to clear a chord label must keep the previous measure intact.
    if (clear.notes.subarray(cut, beforeBar).includes(1)) break
    if (!clear.occupied.subarray(cut - halfGap, cut + halfGap + 1).includes(1)) return cut
  }
  return null
}

function rightEdge(frame, lines) {
  const { gray, width } = frame
  if (!lines.length) return width
  for (let x = width - 1; x > 5; x--) {
    const hits = lines.filter((y) => Math.min(gray[(y - 1) * width + x], gray[y * width + x], gray[(y + 1) * width + x]) < 225).length
    if (hits >= lines.length - 1) return Math.min(width, x + 7)
  }
  return width
}

function renderStrip(segment, start, end, extra = 12) {
  const height = segment[0].image.height
  const width = end - start + extra * 2
  const result = new PNG({ width, height })
  result.data.fill(255)
  const used = segment.filter((frame) => frame.x < end && frame.x + frame.image.width > start)
  for (let position = start; position < end; position++) {
    let chosen
    let rank = Infinity
    for (const frame of used) {
      const x = position - frame.x
      if (x < 0 || x >= frame.image.width) continue
      const edge = Math.min(x, frame.image.width - x - 1)
      const cost = frame.image.tint[x] + Math.max(0, 20 - edge) / 10
      if (cost < rank) { chosen = frame; rank = cost }
    }
    if (!chosen) continue
    const x = position - chosen.x
    for (let y = 0; y < height; y++) {
      const value = chosen.image.gray[y * chosen.image.width + x]
      const i = (y * width + position - start + extra) * 4
      result.data[i] = value
      result.data[i + 1] = value
      result.data[i + 2] = value
    }
  }
  return result
}

function rowBoundaries(segment, endLimit) {
  const frameWidth = segment[0].image.width
  const last = segment.at(-1)
  const end = endLimit ?? last.x + rightEdge(last.image, last.lines)
  const candidates = segment.flatMap(({ image, lines, x, scale = 1 }) => {
    if (!lines.length) return []
    const spacing = lines[1] - lines[0]
    const clear = clearWrapColumns(image, lines)
    return barPositions(image, lines).flatMap((column) => {
      const label = labelInk(image, lines, column)
      const cut = wrapBeforeBar(image, lines, column, label, clear)
      if (cut === null) return []
      const labelWidth = column - label.left
      const labeled = labelWidth >= spacing * 0.11 && labelWidth < spacing * 0.76
        && label.count >= Math.max(6, spacing * 0.3) && label.count < spacing ** 2 * 0.25
      return [{ bar: Math.round(x + column * scale), cut: Math.round(x + cut * scale), labeled }]
    })
  }).sort((a, b) => a.bar - b.bar)
  const printed = candidates.filter(({ labeled }) => labeled)
  const matchingBars = printed.length >= candidates.length * 0.67 && printed.length >= 3 ? printed : candidates
  const cuts = [0]
  let lastBar = -100
  for (const { bar, cut } of matchingBars) {
    if (bar - lastBar >= Math.max(16, frameWidth * 0.019) && bar > frameWidth * 0.3 && bar < end - frameWidth * 0.3) {
      cuts.push(cut)
    }
    lastBar = bar
  }
  cuts.push(end)
  const ideal = frameWidth * 1.10
  const cumulative = new Float64Array(cuts.length).fill(Infinity)
  const previous = new Int32Array(cuts.length).fill(-1)
  cumulative[0] = 0
  for (let at = 1; at < cuts.length; at++) {
    for (let from = at - 1; from >= 0; from--) {
      const fraction = (cuts[at] - cuts[from]) / ideal
      if (fraction > 2.1 && from < at - 1) break
      const cost = (1 - fraction) ** 2 + (fraction < 0.57 || fraction > 1.37 ? 0.68 : 0) + 0.03
      if (cumulative[from] + cost < cumulative[at]) {
        cumulative[at] = cumulative[from] + cost
        previous[at] = from
      }
    }
  }
  const outline = [end]
  for (let at = cuts.length - 1; previous[at] >= 0;) {
    at = previous[at]
    outline.unshift(cuts[at])
  }
  return outline
}

function composite(segment, x0, y0, x1, y1) {
  const width = x1 - x0
  const height = y1 - y0
  if (width * height > 22000000) return null
  const result = new PNG({ width, height })
  const ranks = new Float32Array(width * height).fill(Infinity)
  result.data.fill(255)
  for (const frame of segment) {
    const { image, x, y, scale } = frame
    for (let row = Math.max(y0, Math.ceil(y)); row < Math.min(y1, y + scale * image.height); row++) {
      const sy = Math.min(image.height - 1, Math.round((row - y) / scale))
      const rowEdge = Math.min(sy, image.height - 1 - sy)
      for (let col = Math.max(x0, Math.ceil(x)); col < Math.min(x1, x + scale * image.width); col++) {
        const sx = Math.min(image.width - 1, Math.round((col - x) / scale))
        const edge = Math.min(rowEdge, sx, image.width - 1 - sx)
        const rank = (image.tint[sx] > 0.35 ? 0.5 : 0) - Math.min(100, edge) / 100
        const position = (row - y0) * width + col - x0
        if (rank >= ranks[position]) continue
        ranks[position] = rank
        const shade = image.gray[sy * image.width + sx]
        const at = position * 4
        result.data[at] = shade
        result.data[at + 1] = shade
        result.data[at + 2] = shade
      }
    }
  }
  return result
}

function verticalBreaks(image, ideal) {
  const gaps = []
  let prior = -1
  for (let y = 0; y < image.height; y++) {
    let ink = 0
    for (let x = 0; x < image.width; x += 2) if (image.data[(y * image.width + x) * 4] < 180) ink++
    if (ink <= image.width * 0.0025) {
      if (prior < 0) prior = y
    } else if (prior >= 0) {
      if (y - prior > Math.max(4, ideal * 0.028)) gaps.push(Math.floor((y + prior) / 2))
      prior = -1
    }
  }
  const cuts = [0]
  while (image.height - cuts.at(-1) > ideal * 1.32) {
    const start = cuts.at(-1)
    const choices = gaps.filter((gap) => gap > start + ideal * 0.45 && gap < start + ideal * 1.32 && gap < image.height - ideal * 0.28)
    choices.sort((a, b) => Math.abs(a - start - ideal) - Math.abs(b - start - ideal))
    if (!choices.length) return null
    cuts.push(choices[0])
  }
  return [...cuts, image.height]
}

function transformedRows(segment) {
  const originX = Math.floor(Math.min(...segment.map(({ x }) => x)))
  const bottom = Math.ceil(Math.max(...segment.map(({ y, image, scale }) => y + image.height * scale)))
  const top = Math.floor(Math.min(...segment.map(({ y }) => y)))
  const right = Math.ceil(Math.max(...segment.map(({ x, image, scale }) => x + image.width * scale)))
  const first = segment[0].image
  if ((bottom - top - first.height) / first.height > (right - originX - first.width) / first.width) {
    const image = composite(segment, originX, top, right, bottom)
    const cuts = image && verticalBreaks(image, Math.min(first.height * 1.1, (right - originX) * 1.37))
    if (!cuts) return null
    const rows = cuts.slice(1).map((end, i) => {
      const row = new PNG({ width: image.width, height: end - cuts[i] })
      PNG.bitblt(image, row, 0, cuts[i], row.width, row.height, 0, 0)
      return row
    })
    return segment[0].y > segment.at(-1).y ? rows.reverse() : rows
  }
  const normalized = segment.map((frame) => ({ ...frame, x: frame.x - originX }))
  const cuts = rowBoundaries(normalized, right - originX)
  if (cuts.some((end, i) => i > 0 && end - cuts[i - 1] > first.width * 1.82)) return null
  const rows = cuts.slice(1).map((end, i) => composite(normalized, cuts[i], top, end, bottom))
  if (rows.some((image) => !image)) return null
  return segment[0].x > segment.at(-1).x ? rows.reverse() : rows
}

function alignmentFallback(a, b, settings) {
  if (!a.image || !b.image || a.image.width !== b.image.width || a.image.height !== b.image.height) return null
  const motionA = a.sheet.motion
  const motionB = b.sheet.motion
  if (motionA && motionB && motionA.segment !== motionB.segment) return null
  const hint = motionA && motionB ? { x: motionB.x - motionA.x, y: motionB.y - motionA.y } : undefined
  a.features ??= features(a.image.gray, a.image.width)
  b.features ??= features(b.image.gray, b.image.width)
  if (hint && Math.max(Math.abs(hint.x), Math.abs(hint.y)) >= 0.012) {
    const tracked = refineTranslation(a.features, b.features, { ...hint, scale: 1 })
    const consistent = Math.abs(tracked.x - hint.x) + Math.abs(tracked.y - hint.y) < 0.055
    if (consistent && tracked.cost <= 0.25 - settings.motionConfidence * 0.13) {
      return { type: 'join', dx: tracked.dx, dy: tracked.dy, scale: 1, cost: tracked.cost, score: 1 - tracked.cost, registered: true }
    }
  }
  const coarse = registerFrames(a.features, b.features, { ...settings, confidence: settings.motionConfidence,
    zoom: !hint, direction: motionB?.direction || settings.direction, hint })
  if (!coarse || coarse.still) return null
  const refined = coarse.refined ? coarse : refineTranslation(a.features, b.features, coarse)
  if (refined.cost > (hint ? 0.28 : 0.24) || Math.max(Math.abs(refined.x), Math.abs(refined.y)) < 0.055) return null
  return { type: 'join', dx: refined.dx, dy: refined.dy, scale: refined.scale, cost: refined.cost, score: refined.score, registered: true }
}

async function prepareRows(sheets, folder, options = {}) {
  if (sheets.length < 2) throw new Error('ALIGN_NEED_TWO')
  const settings = { ...defaults, ...options }
  const frames = []
  for (const sheet of sheets) {
    if (sheet.format !== 'png') {
      frames.push({ sheet, lines: [] })
      continue
    }
    const image = scorePixels(PNG.sync.read(await readFile(sheet.path)))
    frames.push({ sheet, image, lines: staffLines(image), x: 0, y: 0, scale: 1 })
  }
  const ordered = (a, b) => b.sheet.time > a.sheet.time && !b.sheet.flags?.some((flag) => flag === 'reset' || flag === 'gap')
  const linked = (a, b) => ordered(a, b) && a.lines.length && b.lines.length && !b.sheet.motion && !['right', 'down', 'up', 'y'].includes(settings.direction)
  const assessed = frames.slice(1).map((b, index) => linked(frames[index], b) ? findOverlap(frames[index].image, b.image, undefined, settings) : { type: 'break' })
  const accepted = assessed.filter(({ type }) => type === 'join').map(({ dx }) => dx).sort((a, b) => a - b)
  const typical = accepted[Math.floor(accepted.length / 2)]
  const consistent = accepted.length >= 3 && accepted.filter((dx) => Math.abs(dx - typical) < typical * 0.04).length >= accepted.length * 0.65
  const segments = [[frames[0]]]
  const joins = []
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]
    const b = frames[i]
    let match = assessed[i - 1].type !== 'join' && consistent && linked(a, b)
      ? findOverlap(a.image, b.image, typical, settings) : assessed[i - 1]
    const override = settings.overrides?.[b.sheet.id]
    if (override?.split) match = { ...match, type: 'split' }
    else if (override && a.image && b.image) {
      const { dx, dy, scale } = override
      const coveredX = Math.min(a.image.width, dx + b.image.width * scale) - Math.max(0, dx)
      const coveredY = Math.min(a.image.height, dy + b.image.height * scale) - Math.max(0, dy)
      if (coveredX < 8 || coveredY < 8) throw new Error('ALIGN_NO_INTERSECTION')
      match = { type: 'join', dx, dy, scale, manual: true }
    } else if (match.type === 'break' && ordered(a, b)) {
      match = alignmentFallback(a, b, settings) ?? match
    }
    joins.push({ ...match, from: a.sheet.time, to: b.sheet.time, a: a.sheet.id, b: b.sheet.id,
      dy: match.dy ?? 0, scale: match.scale ?? 1 })
    if (match.type === 'join') {
      b.x = a.x + a.scale * match.dx
      b.y = a.y + a.scale * (match.dy || 0)
      b.scale = a.scale * (match.scale || 1)
      segments.at(-1).push(b)
    } else {
      segments.push([b])
    }
  }
  const rows = []
  let layoutReview = 0
  for (const segment of segments) {
    if (segment.length === 1) {
      rows.push(segment[0].sheet)
      continue
    }
    const simple = segment.every((frame, i) => frame.y === 0 && frame.scale === 1 && (i === 0 || frame.x > segment[i - 1].x)) &&
      segment.every((frame) => frame.lines.length)
    const outline = simple ? rowBoundaries(segment) : null
    const tooWide = outline?.some((end, i) => i > 0 && end - outline[i - 1] > segment[0].image.width * 1.82)
    const imageRows = tooWide ? null : outline ? outline.slice(1).map((end, i) => renderStrip(segment, outline[i], end)) : transformedRows(segment)
    if (!imageRows) {
      rows.push(...segment.map(({ sheet }) => sheet))
      layoutReview++
      continue
    }
    for (const [i, image] of imageRows.entries()) {
      const id = randomUUID()
      const source = outline ? segment.findLast(({ x }) => x <= outline[i]).sheet : segment[0].sheet
      const target = path.join(folder, id + '.png')
      await writeFile(target, PNG.sync.write(image))
      rows.push({ ...source, id, path: target, width: image.width, height: image.height, enhanced: true })
    }
  }
  return { rows, joins, uncertain: joins.filter(({ type }) => type === 'break' || type === 'same').length + layoutReview, layoutReview }
}

module.exports = { prepareRows }
