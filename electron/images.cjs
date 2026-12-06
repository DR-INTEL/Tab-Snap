const { readFile } = require('node:fs/promises')
const { PNG } = require('pngjs')
const { cropRect, cropFilter, localProtocols, processVideo } = require('./video.cjs')

const limit = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

function imageFilters(input) {
  const number = (key, min, max, fallback) => limit(input?.[key], min, max, fallback)
  const brightness = number('brightness', -35, 35, 0)
  const contrast = number('contrast', 70, 160, 100)
  const sharpness = number('sharpness', 0, 100, 0)
  const cleanup = number('cleanup', 0, 100, 0)
  const denoise = number('denoise', 0, 100, 0)
  const threshold = Math.round(number('threshold', 30, 230, 155))
  const filters = []
  if (brightness || contrast !== 100) filters.push('eq=brightness=' + brightness / 100 + ':contrast=' + contrast / 100)
  if (denoise) filters.push('hqdn3d=' + denoise / 24 + ':' + denoise / 19 + ':0:0')
  if (sharpness) filters.push('unsharp=5:5:' + sharpness / 100 + ':5:5:0')
  if (input?.grayscale || input?.monochrome) filters.push('format=gray')
  if (cleanup) {
    // Affect near-white paper only, leaving dark marks and midtone edges alone.
    const start = 248 - cleanup * 0.45
    const rule = "'if(gte(val," + start + "),clip(val+(val-" + start + ')*' + cleanup / 100 + ",0,255),val)'"
    filters.push(input?.grayscale || input?.monochrome ? 'lut=y=' + rule : 'format=rgb24,lutrgb=r=' + rule + ':g=' + rule + ':b=' + rule)
  }
  if (input?.monochrome) filters.push("lut=y='if(gte(val," + threshold + "),255,0)'")
  if (input?.invert) filters.push('negate')
  return filters
}

async function processImage(file, destination, filters, tools, signal) {
  const { child, result } = processVideo(tools.ffmpeg, [
    '-v', 'error', '-nostdin', '-y', ...localProtocols, '-threads', '1', '-i', file,
    '-filter_threads', '1', '-vf', filters.join(',') || 'null', '-frames:v', '1',
    '-threads', '1', '-c:v', 'png', '-pix_fmt', 'rgb24', '-update', '1', destination,
  ], { signal })
  child.stdout.resume()
  await result
}

function trimBlank({ data, width, height }) {
  const corner = (x, y, c) => data[(y * width + x) * 4 + c]
  const colors = [0, 1, 2].map((c) =>
    [corner(0, 0, c), corner(width - 1, 0, c), corner(0, height - 1, c), corner(width - 1, height - 1, c)])
  if (colors.some((values) => Math.max(...values) - Math.min(...values) > 18)) return { x: 0, y: 0, w: 1, h: 1 }
  const background = colors.map((values) => values.reduce((sum, value) => sum + value, 0) / values.length)
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4
      if (background.every((value, c) => Math.abs(data[index + c] - value) <= 9)) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left || bottom < top) return { x: 0, y: 0, w: 1, h: 1 }
  const pad = Math.max(4, Math.round(Math.min(width, height) * 0.018))
  left = Math.max(0, left - pad)
  top = Math.max(0, top - pad)
  right = Math.min(width, right + pad + 1)
  bottom = Math.min(height, bottom + pad + 1)
  return { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height }
}

async function imageCrop(file, destination, width, height, roi, tools, signal) {
  const rect = cropRect(roi ?? trimBlank(PNG.sync.read(await readFile(file))), width, height)
  if (rect.x === 0 && rect.y === 0 && rect.width === width && rect.height === height) return null
  await processImage(file, destination, [cropFilter(rect)], tools, signal)
  return rect
}

module.exports = { imageFilters, processImage, imageCrop, trimBlank }
