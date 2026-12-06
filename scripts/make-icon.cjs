const path = require('node:path')
const { mkdirSync, writeFileSync } = require('node:fs')
const { PNG } = require('pngjs')

const sizes = [16, 24, 32, 48, 64, 128, 256]
const outer = [13, 19, 27]
const field = [32, 42, 36]
const ink = [193, 234, 117]
const staff = [149, 181, 106]

function pixel(x, y) {
  const radius = 20
  const dx = Math.max(0, Math.abs(x - 50) - (46 - radius))
  const dy = Math.max(0, Math.abs(y - 50) - (46 - radius))
  if (Math.hypot(dx, dy) > radius) return [0, 0, 0, 0]
  const background = Math.abs(x - 50) < 40 && Math.abs(y - 50) < 40 ? field : outer
  const nearX = Math.min(Math.abs(x - 24), Math.abs(x - 76))
  const nearY = Math.min(Math.abs(y - 24), Math.abs(y - 76))
  if ((nearX < 2.9 && nearY < 14) || (nearY < 2.9 && nearX < 14)) return [...ink, 255]
  if (x > 31 && x < 69 && Array.from({ length: 6 }, (_, i) => 33 + i * 6.7).some((line) => Math.abs(y - line) < 1.05)) {
    return [...staff, 255]
  }
  if (Math.abs(x - 53) < 1.9 && y > 31 && y < 69) return [...ink, 255]
  return [...background, 255]
}

function icon(size) {
  const image = new PNG({ width: size, height: size })
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const colors = [0, 0, 0, 0]
    for (const sy of [0.125, 0.375, 0.625, 0.875]) for (const sx of [0.125, 0.375, 0.625, 0.875]) {
      const sample = pixel((x + sx) * 100 / size, (y + sy) * 100 / size)
      for (let channel = 0; channel < 4; channel++) colors[channel] += sample[channel]
    }
    image.data.set(colors.map((value) => Math.round(value / 16)), (y * size + x) * 4)
  }
  return PNG.sync.write(image)
}

const images = sizes.map(icon)
const directory = Buffer.alloc(6 + sizes.length * 16)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
for (const [index, size] of sizes.entries()) {
  const at = 6 + index * 16
  directory[at] = directory[at + 1] = size % 256
  directory.writeUInt16LE(1, at + 4)
  directory.writeUInt16LE(32, at + 6)
  directory.writeUInt32LE(images[index].length, at + 8)
  directory.writeUInt32LE(offset, at + 12)
  offset += images[index].length
}
const root = path.resolve(__dirname, '..')
mkdirSync(path.join(root, 'assets'), { recursive: true })
mkdirSync(path.join(root, 'public'), { recursive: true })
writeFileSync(path.join(root, 'assets', 'tabsnap.ico'), Buffer.concat([directory, ...images]))
writeFileSync(path.join(root, 'public', 'tabsnap.png'), images.at(-1))
