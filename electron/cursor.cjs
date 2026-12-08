const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { readFile, writeFile, unlink } = require('node:fs/promises')
const { PNG } = require('pngjs')
const { capture } = require('./video.cjs')

function playbackMarks(rgb, width, sensitivity) {
  const height = rgb.length / (3 * width)
  const mask = new Uint8Array(width)
  const strength = new Uint8Array(width)
  const ranges = []
  const inset = Math.ceil(width * 0.014)
  const stride = Math.max(2, Math.floor(height / 54))
  const threshold = 11 - 5 * sensitivity
  for (let x = inset; x < width - inset; x++) {
    let r = 0
    let b = 0
    let light = 0
    let count = 0
    for (let y = stride; y < height - stride; y += stride) {
      const i = (y * width + x) * 3
      const l = i - inset * 3
      const h = i + inset * 3
      const red = rgb[i] - rgb[i + 1]
      const blue = rgb[i + 2] - rgb[i + 1]
      const rl = red - (rgb[l] - rgb[l + 1])
      const rh = red - (rgb[h] - rgb[h + 1])
      const bl = blue - (rgb[l + 2] - rgb[l + 1])
      const bh = blue - (rgb[h + 2] - rgb[h + 1])
      if (rl >= threshold && rh >= threshold) r++
      else if (rl <= -threshold && rh <= -threshold) r--
      if (bl >= threshold && bh >= threshold) b++
      else if (bl <= -threshold && bh <= -threshold) b--
      // A bar line is dark ink. A bright, narrow translucent stripe is a possible playhead.
      if (rgb[i + 1] - Math.max(rgb[l + 1], rgb[h + 1]) > 13) light++
      count++
    }
    if (count) strength[x] = Math.round(100 * Math.max(Math.abs(r), Math.abs(b), light * 0.75) / count)
  }
  for (let left = inset; left < width - inset; left++) {
    if (strength[left] < 44) continue
    let right = left + 1
    while (strength[right] >= 33 && right < width - inset) right++
    if (right - left <= width * 0.033) {
      const pad = Math.max(1, Math.round(width / 640))
      const from = Math.max(0, left - pad)
      const to = Math.min(width, right + pad)
      mask.fill(1, from, to)
      ranges.push([from, to])
    }
    left = right
  }
  return { mask, ranges }
}

function highlightBands(rgb, width, { top, bottom }) {
  const red = new Float32Array(width)
  const blue = new Float32Array(width)
  const step = Math.max(1, Math.round((bottom - top) / 48))
  for (let x = 0; x < width; x++) {
    let count = 0
    for (let y = top; y < bottom; y += step) {
      const i = (y * width + x) * 3
      if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) < 140) continue
      red[x] += rgb[i] - rgb[i + 1]
      blue[x] += rgb[i + 2] - rgb[i + 1]
      count++
    }
    if (count) { red[x] /= count; blue[x] /= count }
  }
  const middle = Math.floor(width / 2)
  const baseRed = red.slice().sort()[middle]
  const baseBlue = blue.slice().sort()[middle]
  const tinted = (x) => Math.max(Math.abs(red[x] - baseRed), Math.abs(blue[x] - baseBlue)) >= 9
  const ranges = []
  for (let left = 0; left < width; left++) {
    if (!tinted(left)) continue
    let right = left + 1
    while (right < width && tinted(right)) right++
    if (right - left >= Math.max(4, width * 0.025)) ranges.push([left, right])
    left = right
  }
  return ranges
}

function columnPaper(image, x) {
  let r = 0
  let g = 0
  let b = 0
  let count = 0
  for (let y = 4; y < image.height - 3; y += 7) {
    const p = (y * image.width + x) * 4
    if (Math.max(image.data[p], image.data[p + 1], image.data[p + 2]) < 132) continue
    r += image.data[p]
    g += image.data[p + 1]
    b += image.data[p + 2]
    count++
  }
  return count > Math.max(1, image.height / 32) ? [r / count, g / count, b / count] : null
}

function difference(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

function restoreCursor(original, alternatives, sensitivity, masks = []) {
  const { width, height } = original
  if (height < 30 || width < 40 || alternatives.length < 2) return null
  const images = [original, ...alternatives]
  const rows = new PNG({ width, height })
  rows.data.set(original.data)
  let recovered = 0
  let ambiguous = false
  for (let x = 0; x < width; x++) {
    const masked = (index) => {
      const mask = masks[index]
      return mask && mask[Math.floor(x * mask.length / width)] > 0
    }
    const paper = images.map((image) => columnPaper(image, x))
    if (!paper[0]) continue
    const rank = paper.flatMap((value, index) => {
      if (!value || (index !== 0 && masked(index))) return []
      const [min, max] = [Math.min(...value), Math.max(...value)]
      return [{ index, risk: 255 - max + (max - min) * 1.65, value }]
    }).sort((a, b) => a.risk - b.risk)
    const base = rank.find((item) => item.index === 0)
    const best = rank[0]
    const knownCursor = masked(0)
    const available = knownCursor ? rank.filter(({ index }) => index !== 0) : rank
    const bestAvailable = available[0]
    if (!bestAvailable || bestAvailable.index === 0 || (!knownCursor && base.risk - best.risk < 12 + 12 * (1 - sensitivity))) continue
    const witnesses = rank.filter((item) => item.index !== 0 && difference(item.value, bestAvailable.value) < 13)
    if (witnesses.length < 2) { ambiguous = true; continue }
    const other = images[bestAvailable.index]
    const witness = images[witnesses.find((item) => item.index !== bestAvailable.index).index]
    let conflict = 0
    let evidence = 0
    for (let y = 3; y < height - 3; y++) {
      const p = (y * width + x) * 4
      const clean = Math.max(other.data[p], other.data[p + 1], other.data[p + 2])
      const confirm = Math.max(witness.data[p], witness.data[p + 1], witness.data[p + 2])
      const prior = Math.max(original.data[p], original.data[p + 1], original.data[p + 2])
      if ((clean < 125) !== (confirm < 125) && Math.abs(clean - confirm) > 43) conflict++
      if (prior + 33 < clean || clean + 33 < prior) evidence++
    }
    if (conflict > height * 0.025) { ambiguous = true; continue }
    if (evidence < 2 && difference(bestAvailable.value, base.value) < (knownCursor ? 4 : 16)) continue
    for (let y = 0; y < height; y++) {
      const offset = (y * width + x) * 4
      rows.data.set(other.data.subarray(offset, offset + 4), offset)
    }
    recovered++
  }
  if (recovered < 1) return ambiguous ? { review: true } : null
  return { image: rows, review: ambiguous, columns: recovered }
}

async function recoverSheet({ original, times, masks, file, meta, rect, folder, tools, signal, sensitivity }) {
  if (times.length < 2) return null
  const alternatives = []
  for (const time of times) {
    const temporary = path.join(folder, randomUUID() + '.png')
    try {
      await capture(file, meta, time, rect, temporary, tools, signal)
      alternatives.push(PNG.sync.read(await readFile(temporary)))
    } finally {
      await unlink(temporary).catch(() => {})
    }
  }
  const result = restoreCursor(PNG.sync.read(await readFile(original)), alternatives, sensitivity, masks)
  if (!result?.image) return result
  const id = randomUUID()
  await writeFile(path.join(folder, id + '.png'), PNG.sync.write(result.image))
  return { id, review: result.review, columns: result.columns }
}

module.exports = { playbackMarks, highlightBands, restoreCursor, recoverSheet }
