const assert = require('node:assert/strict')
const path = require('node:path')
const { mkdir, mkdtemp, readFile, writeFile, rm } = require('node:fs/promises')
const { test } = require('node:test')
const { PNG } = require('pngjs')
const { analyze, detect } = require('../electron/analysis.cjs')
const { prepareRows } = require('../electron/overlap.cjs')
const { probe, processVideo, binaries } = require('../electron/video.cjs')

const tools = binaries()
const roi = { x: 0, y: 0, w: 1, h: 1 }

async function workspace(context) {
  await mkdir('tmp', { recursive: true })
  const folder = await mkdtemp(path.resolve('tmp', 'vision-'))
  if (process.env.TABSNAP_VISION_KEEP) console.log(folder)
  else context.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

function rectangle(image, x0, y0, w, h, value = 20) {
  for (let y = Math.max(0, y0); y < Math.min(image.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(image.width, x0 + w); x++) {
      const i = (y * image.width + x) * 4
      image.data[i] = value
      image.data[i + 1] = value
      image.data[i + 2] = value
    }
  }
}

function score(width, height, seed = 4) {
  const image = new PNG({ width, height })
  image.data.fill(255)
  for (let row = 0; row * 185 + 162 < height; row++) {
    const top = row * 185 + 15
    for (let i = 0; i < 6; i++) rectangle(image, 10, top + 37 + i * 14, width - 20, 2, 139)
    for (let x = 14, bar = 0; x < width - 10; x += 115, bar++) {
      rectangle(image, x, top + 37, 2, 72)
      rectangle(image, x - 2, top + 23, 7, 3)
      if (bar % 3 === 0) rectangle(image, x - 2, top + 26, 3, 6)
      for (let i = 0; i < 4; i++) {
        const note = x + 13 + i * 23
        seed = (1664525 * seed + 1013904223) >>> 0
        const line = (seed >> 16 & 255) % 6
        const y = top + 37 + line * 14
        rectangle(image, note, y - 6, 8, 12)
        rectangle(image, note + 4, y - 2, 3, 4, 255)
        rectangle(image, note + 8, y + 3, 2, top + 128 - y)
        if (i % 2 === 0) rectangle(image, note + 8, top + 128, 25, 3)
      }
    }
  }
  return image
}

async function encode(args) {
  const { child, result } = processVideo(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args.slice(0, -1),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '15', '-pix_fmt', 'yuv420p', '-threads', '2', args.at(-1)])
  child.stdout.resume()
  await result
}

async function scan(file, folder, settings) {
  const meta = await probe(file, tools)
  const sheets = []
  const revision = new Map()
  const before = performance.now()
  const stats = await analyze({ file, folder, meta, roi, tools, settings, start: 0, end: meta.duration }, {
    emit: (event) => {
      if (event.type === 'sheet') sheets.push({ ...event.sheet, path: path.join(folder, event.sheet.id + '.png') })
      if (event.type === 'revision') revision.set(event.id, event)
    }, paused: () => false, signal: AbortSignal.timeout(35000),
  })
  return { sheets, revision, meta, stats, seconds: (performance.now() - before) / 1000 }
}

test('four directions of continuous scoring join across variable speed and a pause', async (context) => {
  const folder = await workspace(context)
  for (const direction of ['left', 'right', 'up', 'down']) {
    const horizontal = ['left', 'right'].includes(direction)
    const reverse = ['right', 'down'].includes(direction)
    const width = horizontal ? 540 : 480
    const height = horizontal ? 190 : 330
    const step = horizontal ? 690 : 527
    const png = path.join(folder, direction + '.png')
    const video = path.join(folder, direction + '.mp4')
    const picture = score(width + (horizontal ? step : 0), height + (horizontal ? 0 : step), 15)
    // The source extent has an even number of pixels for 4:2:0 encoding.
    await writeFile(png, PNG.sync.write(picture))
    const position = 'min(' + step + '\\,min(t\\,2)*' + (step * 0.20) + '+max(0\\,t-2.65)*' + (step * 0.205) + ')'
    const coordinate = reverse ? step + '-(' + position + ')' : position
    await encode(['-loop', '1', '-framerate', '25', '-i', png, '-t', '6',
      '-vf', ['crop=' + width, height, horizontal ? coordinate : '0', horizontal ? '0' : coordinate, 'exact=1'].join(':'), video])
    const { sheets, seconds, stats, meta } = await scan(video, folder, {
      mode: 'scroll', direction: ['left', 'up'].includes(direction) ? 'auto' : direction, samplingRate: 6,
    })
    assert(sheets.length >= 3, direction + ' had ' + sheets.length + ' anchors')
    const axis = horizontal ? 'x' : 'y'
    const actual = sheets.at(-1).motion[axis] - sheets[0].motion[axis]
    const expected = step / (horizontal ? width : height) * (reverse ? -1 : 1)
    assert(Math.abs(actual - expected) < 0.24, direction + ': expected ' + expected + ', got ' + actual +
      ' ' + JSON.stringify(sheets.map(({ time, motion }) => [time, motion])))
    const merged = await prepareRows(sheets, folder, { direction })
    assert(merged.joins.every((link) => link.type === 'join') && !merged.layoutReview, JSON.stringify(merged.joins))
    assert(merged.rows.every((row) => !sheets.some((source) => source.id === row.id)))
    console.log({ direction, input: meta.duration, anchors: sheets.length, rows: merged.rows.length, seconds, stillFrames: stats.duplicates, displacement: actual })
    if (direction === 'left' || direction === 'up') {
      const detected = await detect({ file: video, meta, roi, tools, settings: {}, start: 0, end: meta.duration }, AbortSignal.timeout(12000))
      assert.equal(detected.mode, 'scroll', JSON.stringify(detected))
      assert.equal(detected.axis, axis)
    }
  }
})

test('offset and zoomed viewports align, while a different passage leaves a marked boundary', async (context) => {
  const folder = await workspace(context)
  const panorama = score(1430, 230, 19)
  const width = 640
  const height = 190
  function viewport(left, top, scale) {
    const image = new PNG({ width, height })
    image.data.fill(255)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const px = Math.round(left + x * scale)
        const py = Math.round(top + y * scale)
        if (py < 0 || py >= panorama.height) continue
        const at = (py * panorama.width + px) * 4
        image.data.set(panorama.data.subarray(at, at + 4), (y * width + x) * 4)
      }
    }
    return image
  }
  const inputs = [viewport(0, 0, 1), viewport(236, 8, 1.03), score(width, height, 94)]
  const sheets = []
  for (const [i, image] of inputs.entries()) {
    const file = path.join(folder, i + '.png')
    await writeFile(file, PNG.sync.write(image))
    sheets.push({ id: String(i), path: file, time: i * 3, width, height, format: 'png' })
  }
  const result = await prepareRows(sheets, folder, { direction: 'left' })
  const [first, second] = result.joins
  assert.equal(first.type, 'join', JSON.stringify(result.joins))
  assert(Math.abs(first.dx - 236) <= 8 && Math.abs(first.dy - 8) <= 4)
  assert(Math.abs(first.scale - 1.03) <= 0.01)
  assert.equal(second.type, 'break')
  assert(result.rows.some((row) => row.id === '2'))
  const split = await prepareRows(sheets, folder, { overrides: { '1': { split: true } } })
  assert.equal(split.joins[0].type, 'split')
  assert.deepEqual(split.rows.map((row) => row.id), ['0', '1', '2'])
  console.log({ zoom: first.scale, dx: first.dx, dy: first.dy, rejected: second.type })
})

test('moving green, blue and warm highlights preserve the raw crop and produce an independent recovered image', async (context) => {
  const folder = await workspace(context)
  const base = [score(480, 190, 33), score(480, 190, 42), score(480, 190, 96)]
  const hues = [[60, 228, 89], [91, 149, 255], [250, 208, 52]]
  for (let i = 0; i < 49; i++) {
    const page = i < 14 ? 0 : i < 28 ? 1 : i < 44 ? 2 : 0
    const painted = new PNG({ width: 480, height: 190 })
    painted.data.set(base[page].data)
    const x0 = (i % 14) * 29 + 10
    const [r, g, b] = hues[page]
    for (let y = 0; y < 190; y++) {
      for (let x = x0; x < Math.min(480, x0 + 33); x++) {
        const at = (y * 480 + x) * 4
        played(painted.data, at, r, g, b, x - x0 < 3 ? 0.58 : 0.29)
      }
    }
    await writeFile(path.join(folder, 'color-' + String(i).padStart(2, '0') + '.png'), PNG.sync.write(painted))
  }
  const video = path.join(folder, 'color.mp4')
  await encode(['-framerate', '5', '-i', path.join(folder, 'color-%02d.png'), video])
  const result = await scan(video, folder, { mode: 'cursor', recoverCursor: true })
  assert.equal(result.sheets.length, 4, result.sheets.map((sheet) => sheet.time).join(','))
  assert(result.sheets.at(-1).flags.includes('reset'))
  const variants = result.sheets.slice(0, 3).map((sheet) => result.revision.get(sheet.id)?.recovered)
  assert(variants.every(Boolean), JSON.stringify([...result.revision.values()]))
  for (const [index, sheet] of result.sheets.slice(0, 3).entries()) {
    const restored = await readFile(path.join(folder, variants[index] + '.png'))
    const original = await readFile(sheet.path)
    assert(!restored.equals(original))
    const restoredImage = PNG.sync.read(restored)
    const rawImage = PNG.sync.read(original)
    const colored = (image) => image.data.filter((r, i) => i % 4 === 0 &&
      Math.max(r, image.data[i + 1], image.data[i + 2]) - Math.min(r, image.data[i + 1], image.data[i + 2]) > 32).length
    assert(colored(restoredImage) < colored(rawImage) * 0.35)
  }
  const detected = await detect({ file: video, meta: result.meta, roi, tools, settings: {}, start: 0, end: result.meta.duration },
    AbortSignal.timeout(10000))
  assert.equal(detected.mode, 'cursor', JSON.stringify(detected))
  console.log({ colorPages: result.sheets.length, recoveredVariants: variants.length, reset: result.sheets.at(-1).time, seconds: result.seconds })
})

test('a blank opening and fades do not create score windows', async (context) => {
  const folder = await workspace(context)
  const pages = [score(480, 190, 3), score(480, 190, 45), score(480, 190, 71)]
  const brightness = [0, 0.22, 0.4, 0.66, 0.84, 1]
  const sequence = [
    ...Array.from({ length: 8 }, () => [0, 0]),
    ...brightness.map((level) => [0, level]),
    ...Array.from({ length: 9 }, () => [0, 1]),
    ...brightness.slice().reverse().map((level) => [0, level]),
    ...Array.from({ length: 6 }, () => [0, 0]),
    ...brightness.map((level) => [1, level]),
    ...Array.from({ length: 10 }, () => [1, 1]),
    ...Array.from({ length: 9 }, () => [2, 1]),
  ]
  for (const [index, [which, amount]] of sequence.entries()) {
    const frame = new PNG({ width: 480, height: 190 })
    frame.data.set(pages[which].data)
    for (let i = 0; i < frame.data.length; i += 4) {
      const value = Math.round(frame.data[i] * amount)
      frame.data[i] = value
      frame.data[i + 1] = value
      frame.data[i + 2] = value
    }
    await writeFile(path.join(folder, 'fade-' + String(index).padStart(2, '0') + '.png'), PNG.sync.write(frame))
  }
  const video = path.join(folder, 'transition.mp4')
  await encode(['-framerate', '5', '-i', path.join(folder, 'fade-%02d.png'), video])
  const result = await scan(video, folder, { mode: 'pages' })
  assert.equal(result.sheets.length, 3, JSON.stringify(result.sheets.map(({ time, flags }) => ({ time, flags }))))
  assert(result.sheets.every(({ time }) => time > 1.8))
  console.log({ transitions: result.sheets.map(({ time, flags }) => ({ time, flags })), seconds: result.seconds })
})

function played(data, at, r, g, b, alpha) {
  data[at] = data[at] * (1 - alpha) + r * alpha
  data[at + 1] = data[at + 1] * (1 - alpha) + g * alpha
  data[at + 2] = data[at + 2] * (1 - alpha) + b * alpha
}
