const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { readFile, writeFile, unlink } = require('node:fs/promises')
const { PNG } = require('pngjs')
const { capture } = require('./video.cjs')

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

function restoreCursor(original, alternatives, sensitivity) {
  const { width, height } = original
  if (height < 30 || width < 40 || alternatives.length < 2) return null
  const images = [original, ...alternatives]
  const rows = new PNG({ width, height })
  rows.data.set(original.data)
  let recovered = 0
  let ambiguous = false
  for (let x = 0; x < width; x++) {
    const paper = images.map((image) => columnPaper(image, x))
    if (!paper[0]) continue
    const rank = paper.flatMap((value, index) => {
      if (!value) return []
      const [min, max] = [Math.min(...value), Math.max(...value)]
      return [{ index, risk: 255 - max + (max - min) * 1.65, value }]
    }).sort((a, b) => a.risk - b.risk)
    const base = rank.find((item) => item.index === 0)
    const best = rank[0]
    if (best.index === 0 || base.risk - best.risk < 12 + 12 * (1 - sensitivity)) continue
    const witnesses = rank.filter((item) => item.index !== 0 && difference(item.value, best.value) < 13)
    if (witnesses.length < 2) { ambiguous = true; continue }
    const other = images[best.index]
    const witness = images[witnesses.find((item) => item.index !== best.index).index]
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
    if (evidence < 2 && difference(best.value, base.value) < 16) continue
    for (let y = 0; y < height; y++) {
      const offset = (y * width + x) * 4
      rows.data.set(other.data.subarray(offset, offset + 4), offset)
    }
    recovered++
  }
  if (recovered < 1) return ambiguous ? { review: true } : null
  return { image: rows, review: ambiguous, columns: recovered }
}

async function recoverSheet({ original, times, file, meta, rect, folder, tools, signal, sensitivity }) {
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
  const result = restoreCursor(PNG.sync.read(await readFile(original)), alternatives, sensitivity)
  if (!result?.image) return result
  const id = randomUUID()
  await writeFile(path.join(folder, id + '.png'), PNG.sync.write(result.image))
  return { id, review: result.review, columns: result.columns }
}

module.exports = { restoreCursor, recoverSheet }
