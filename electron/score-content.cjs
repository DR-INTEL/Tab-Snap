const { playbackMarks } = require('./cursor.cjs')

const clamp = (value) => Math.min(1, Math.max(0, value))

// A closing estimates the neighboring paper level across narrow ink strokes.
// Each line uses a sliding extrema queue, so the cost is independent of radius.
function extrema(input, output, width, height, radius, vertical, maximum) {
  const length = vertical ? height : width
  const lines = vertical ? width : height
  const step = vertical ? width : 1
  const queue = new Int32Array(length)
  for (let line = 0; line < lines; line++) {
    const offset = vertical ? line : line * width
    let first = 0
    let last = 0
    let added = -1
    for (let at = 0; at < length; at++) {
      while (first < last && queue[first] < at - radius) first++
      const end = Math.min(length - 1, at + radius)
      while (added < end) {
        const value = input[offset + ++added * step]
        while (first < last && (maximum ? input[offset + queue[last - 1] * step] <= value
          : input[offset + queue[last - 1] * step] >= value)) last--
        queue[last++] = added
      }
      output[offset + at * step] = input[offset + queue[first] * step]
    }
  }
}

function paperEnvelope(luma, width, height, radius) {
  const a = new Uint8Array(luma.length)
  const b = new Uint8Array(luma.length)
  extrema(luma, a, width, height, radius, false, true)
  extrema(a, b, width, height, radius, true, true)
  extrema(b, a, width, height, radius, true, false)
  extrema(a, b, width, height, radius, false, false)
  return b
}

function staffEvidence(luma, width, height) {
  const columns = 20
  const stride = width >= 500 ? 2 : 1
  const bins = new Float32Array(height * columns)
  const rowStrength = new Float32Array(height)
  const offset = width < 300 ? 1 : 2
  let best = { score: 0, rows: [], spacing: 0, inverted: false }
  for (const polarity of [1, -1]) {
    for (let y = offset; y < height - offset; y++) {
      let spread = 0
      const row = y * width
      const ribbon = y * columns
      for (let column = 0; column < columns; column++) {
        const start = Math.floor(column * width / columns)
        const end = Math.floor((column + 1) * width / columns)
        let hits = 0
        for (let x = start; x < end; x += stride) {
          const i = row + x
          const a = polarity * (luma[i - offset * width] - luma[i])
          const b = polarity * (luma[i + offset * width] - luma[i])
          if (Math.min(a, b) >= 3 && a + b >= 11) hits++
        }
        const density = hits / Math.max(1, Math.ceil((end - start) / stride))
        bins[ribbon + column] = density
        if (density > 0.22) spread += density
      }
      rowStrength[y] = spread / columns
    }
    const peaks = []
    for (let y = offset; y < height - offset; y++) {
      if (rowStrength[y] >= 0.11 && rowStrength[y] >= rowStrength[y - 1] && rowStrength[y] > rowStrength[y + 1]) peaks.push(y)
    }
    for (const top of peaks) {
      for (const next of peaks) {
        const distance = next - top
        if (distance < 2 || distance > Math.min(33, height / 5)) continue
        const rows = [top, next]
        for (let n = 2; n < 6; n++) {
          const expected = top + n * distance
          const radius = distance >= 3 ? Math.min(2, Math.round(distance * 0.14)) : 0
          let strongest = -1
          for (let y = expected - radius; y <= Math.min(expected + radius, height - 2); y++) {
            if (rowStrength[y] >= 0.11 && rowStrength[y] >= rowStrength[y - 1] && rowStrength[y] > rowStrength[y + 1]
              && (strongest < 0 || rowStrength[y] > rowStrength[strongest])) strongest = y
          }
          if (strongest >= 0 && strongest > rows.at(-1)) rows.push(strongest)
        }
        if (rows.length < 3) continue
        let aligned = 0
        for (let column = 0; column < columns; column++) {
          let supporting = 0
          for (const y of rows) if (bins[y * columns + column] > 0.25) supporting++
          if (supporting >= Math.max(3, Math.ceil(rows.length * 0.63))) aligned++
        }
        const density = rows.reduce((sum, y) => sum + rowStrength[y], 0) / rows.length
        const confidence = clamp((0.64 * aligned / columns + 0.54 * density) * (0.44 + 0.12 * rows.length))
        if (confidence > best.score) best = { score: confidence, rows, spacing: distance, inverted: polarity < 0 }
      }
    }
  }
  return best
}

function quantile(histogram, size, fraction) {
  let remaining = Math.ceil(size * fraction)
  for (let value = 0; value < histogram.length; value++) {
    remaining -= histogram[value]
    if (remaining <= 0) return value
  }
  return 255
}

function paperBounds(luma, width, height, staff) {
  const inset = Math.max(3, Math.round(height * 0.014))
  if (!staff.rows.length || height < 28) return { top: 0, bottom: height }
  const step = Math.max(1, Math.floor(width / 96))
  const stopTop = Math.min(height * 0.30, staff.rows[0] - staff.spacing * 2)
  const startBottom = Math.max(height * 0.76, staff.rows.at(-1) + staff.spacing * 2)
  let top = 0
  let bottom = height
  let topRank = 0
  let bottomRank = 0
  for (let y = inset; y < height - inset; y++) {
    const leading = y < stopTop
    if (!leading && y < startBottom) continue
    let edge = 0
    let support = 0
    let total = 0
    for (let x = step; x < width - step; x += step) {
      const side = leading ? 1 : -1
      const inside = luma[(y + side * inset) * width + x]
      const outside = luma[(y - side * inset) * width + x]
      const lift = inside - outside
      if (lift >= 16) support++
      edge += Math.max(-70, Math.min(70, lift))
      total++
    }
    const rank = edge / Math.max(1, total)
    if (support / Math.max(1, total) < 0.69 || rank < 24) continue
    if (leading && rank > topRank) {
      topRank = rank
      top = y
    } else if (!leading && rank > bottomRank) {
      bottomRank = rank
      bottom = y + 1
    }
  }
  return { top, bottom }
}

function describeScore(rgb, width, settings) {
  const luma = new Uint8Array(rgb.length / 3)
  const height = luma.length / width
  const colors = [0, 0, 0]
  for (let i = 0, p = 0; i < luma.length; i++, p += 3) {
    const r = rgb[p], g = rgb[p + 1], b = rgb[p + 2]
    const high = Math.max(r, g, b)
    luma[i] = settings.normalizeHighlight ? high : (77 * r + 150 * g + 29 * b) >> 8
    if (high > 140 && high - Math.min(r, g, b) >= 14) colors[Math.min(2, Math.floor((i % width) * 3 / width))]++
  }
  const staff = staffEvidence(luma, width, height)
  const status = !settings.presence || staff.score >= settings.presenceThreshold ? 'valid'
    : staff.score >= settings.presenceThreshold * 0.56 ? 'uncertain' : 'absent'
  if (status === 'absent' && !settings.diagnostic) return { staff, status, width, height }
  if (staff.inverted) {
    for (let i = 0; i < luma.length; i++) luma[i] = 255 - luma[i]
  }
  const paper = paperEnvelope(luma, width, height, Math.max(3, Math.min(12, Math.round(width * 0.007))))
  const histogram = new Uint32Array(256)
  for (const value of paper) histogram[value]++
  const exposure = quantile(histogram, paper.length, 0.60)
  const variation = quantile(histogram, paper.length, 0.90) - quantile(histogram, paper.length, 0.10)
  const transparent = settings.surface === 'transparent' || (settings.surface !== 'ordinary' && variation > 31)
  const bounds = settings.mode !== 'scroll' && variation >= 18
    ? paperBounds(luma, width, height, staff) : { top: 0, bottom: height }
  const cursor = settings.ignoreCursor ? playbackMarks(rgb, width, settings.cursorSensitivity) : { mask: new Uint8Array(width), ranges: [] }
  const gray = new Uint8Array(luma.length)
  const normalized = settings.diagnostic ? new Uint8Array(luma.length) : null
  let detail = 0
  let ink = 0
  let midtones = 0
  const noise = transparent ? 11 + settings.backgroundSuppression * 16 : 7
  for (let i = 0; i < luma.length; i++) {
    const level = settings.normalizeHighlight || transparent ? paper[i] : exposure
    const difference = Math.max(0, level - luma[i])
    const tone = Math.min(255, difference * 255 / Math.max(108, level))
    const darkness = Math.max(0, Math.min(255, (tone - noise) * 1.65 * settings.localContrast))
    const row = Math.floor(i / width)
    gray[i] = row >= bounds.top && row < bounds.bottom ? 255 - darkness : 255
    if (normalized) normalized[i] = 255 - tone
    if (row >= bounds.top && row < bounds.bottom) {
      if (darkness > 50) ink++
      if (tone > 12 && tone < 36) midtones++
    }
    if (i >= width) detail += Math.abs(gray[i] - gray[i - width])
  }
  const masked = cursor.ranges.reduce((sum, [from, to]) => sum + to - from, 0) / width
  const quality = staff.score + exposure * 0.0026 - 1.5 * masked
    - (transparent ? variation * 0.00165 + 1.7 * midtones / gray.length : 0)
  return {
    gray, normalized, staff, status, width, height, transparent, variation, exposure, bounds,
    detail: detail / gray.length, ink: ink / gray.length, quality, cursor,
    colorBalance: colors.map((value) => value * 3 / gray.length),
  }
}

function compareScore(a, b, settings) {
  const { width, height } = b
  const size = Math.max(12, Math.round(width / 46))
  const columns = Math.ceil(width / size)
  const tiles = new Uint16Array(columns * Math.ceil(height / size))
  let usable = 0
  let different = 0
  let peak = 0
  let peakIndex = -1
  let foreground = 0
  const transparent = a.transparent || b.transparent
  const strong = transparent ? 67 : 48
  const weak = transparent ? 31 : 24
  const top = Math.max(1, a.bounds.top, b.bounds.top)
  const bottom = Math.min(height - 1, a.bounds.bottom, b.bounds.bottom)
  // The union is excluded. Ink underneath a playhead is unknown for this pair.
  for (let x = 1; x < width - 1; x++) {
    if (a.cursor.mask[x] || b.cursor.mask[x]) continue
    usable += bottom - top
  }
  for (let y = top; y < bottom; y++) {
    const row = y * width
    const tileRow = Math.floor(y / size) * columns
    for (let x = 1; x < width - 1; x++) {
      if (a.cursor.mask[x] || b.cursor.mask[x]) continue
      const i = row + x
      const av = 255 - a.gray[i]
      const bv = 255 - b.gray[i]
      if (Math.max(av, bv) < strong) continue
      foreground++
      if (Math.min(av, bv) > weak || Math.abs(av - bv) < strong - weak / 2) continue
      const other = av > bv ? b.gray : a.gray
      if (Math.min(other[i - 1], other[i + 1], other[i - width], other[i + width]) < 255 - (weak + 5)) continue
      const tile = tileRow + Math.floor(x / size)
      different++
      if (++tiles[tile] > peak) { peak = tiles[tile]; peakIndex = tile }
    }
  }
  const coverage = usable / Math.max(1, (width - 2) * (bottom - top))
  const similarity = 1 - different / Math.max(1, foreground)
  const local = Math.max(3, Math.ceil(size ** 2 * settings.localChange * (transparent ? 0.68 : 0.23)))
  const threshold = settings.similarity - (transparent ? 0.085 : 0.009)
  return {
    coverage, similarity, different, ratio: different / Math.max(1, usable), peak, hotspot: peakIndex,
    changed: coverage >= 0.78 && (peak >= local || (similarity < threshold && peak >= 3)),
  }
}

function compareViews(a, b, settings) {
  const result = compareScore(a, b, settings)
  const staff = a.staff?.rows[0]
  const sameStaffPosition = staff !== undefined && Math.abs(staff - b.staff?.rows[0]) <= 2
  const exposureChange = settings.filterTransitions && sameStaffPosition && result.similarity >= 0.88
    && Math.abs(a.exposure - b.exposure) >= 18
  return { ...result, fade: exposureChange, changed: result.changed && !exposureChange }
}

module.exports = { describeScore, compareScore, compareViews, paperEnvelope }
