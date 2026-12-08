const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { readFile, writeFile, unlink } = require('node:fs/promises')
const { PNG } = require('pngjs')
const { paperEnvelope } = require('./score-content.cjs')
const { recoverSheet } = require('./cursor.cjs')
const { processImage } = require('./images.cjs')

function normalizeCrop(source, description, settings) {
  const { width, height, data } = source
  const { bounds, staff, transparent } = description
  const margin = Math.max(2, Math.round(height / description.height))
  const top = Math.max(0, Math.floor(bounds.top * height / description.height) - margin)
  const bottom = Math.min(height, Math.ceil(bounds.bottom * height / description.height) + margin)
  const image = new PNG({ width, height })
  const luma = new Uint8Array(width * height)
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    const value = Math.max(data[i], data[i + 1], data[i + 2])
    luma[p] = staff.inverted ? 255 - value : value
  }
  const paper = paperEnvelope(luma, width, height, Math.max(3, Math.min(38, Math.round(width * 0.007))))
  const floor = transparent ? 4 + settings.backgroundSuppression * 13 : 3
  for (let y = 0, p = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++, i += 4) {
      const contrast = Math.max(0, paper[p] - luma[p]) * 255 / Math.max(102, paper[p])
      const darkness = Math.max(0, contrast - floor) * (transparent ? 1.47 : 1.18) * settings.localContrast
      const value = y >= top && y < bottom ? Math.max(0, 255 - darkness) : 255
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value
      image.data[i + 3] = 255
    }
  }
  return image
}

function canRecoverCursor(settings, image) {
  return settings.recoverCursor === true || (settings.recoverCursor === 'auto' && !image.transparent)
}

async function saveScoreImages(original, selected, witnesses, config, signal) {
  const { settings, folder, tools } = config
  const id = randomUUID()
  const analysisImage = { id, width: selected.width, height: selected.height }
  const gray = Buffer.from(selected.gray.buffer, selected.gray.byteOffset, selected.gray.byteLength)
  await writeFile(path.join(folder, id + '.png'), PNG.sync.write({ ...analysisImage, data: gray }, { colorType: 0, inputColorType: 0 }))
  const result = { analysisImage }
  const usable = selected.staff.score >= settings.presenceThreshold
  if (!usable && settings.cleanOutput) result.cleaningUnavailable = true
  let recovered
  try {
    if (usable && witnesses.length >= 2 && canRecoverCursor(settings, selected)) {
      const masks = [selected, ...witnesses.map(({ image }) => image)].map(({ cursor }) => cursor.mask)
      recovered = await recoverSheet({ ...config, original, times: witnesses.map(({ time }) => time), masks,
        signal, sensitivity: settings.cursorSensitivity })
      result.review = recovered?.review
      if (recovered?.id) result.cleanedImage = { id: recovered.id }
    }
    if (usable && settings.cleanOutput) {
      signal.throwIfAborted()
      const source = PNG.sync.read(await readFile(recovered?.id ? path.join(folder, recovered.id + '.png') : original))
      const key = randomUUID()
      const destination = path.join(folder, key + '.png')
      await writeFile(destination, PNG.sync.write(normalizeCrop(source, selected, settings), { colorType: 0 }))
      result.cleanedImage = { id: key }
    }
  } catch (error) {
    signal.throwIfAborted()
    console.error('[TabSnap] Could not clean a score image', error)
    result.cleaningUnavailable = !result.cleanedImage
  } finally {
    if (recovered?.id && recovered.id !== result.cleanedImage?.id) await unlink(path.join(folder, recovered.id + '.png')).catch(() => {})
  }
  if (settings.enhance) {
    const input = result.cleanedImage ? path.join(folder, result.cleanedImage.id + '.png') : original
    const key = randomUUID()
    await processImage(input, path.join(folder, key + '.png'), ['eq=contrast=1.12:brightness=0.015'], tools, signal)
    result.enhancedImage = { id: key }
  }
  return result
}

module.exports = { canRecoverCursor, saveScoreImages }
