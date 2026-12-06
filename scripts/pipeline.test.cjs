const assert = require('node:assert/strict')
const path = require('node:path')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { test } = require('node:test')
const { PNG } = require('pngjs')
const { PDFDocument } = require('pdf-lib')
const defaults = require('../shared/defaults.json')
const { analyze } = require('../electron/analysis.cjs')
const { exportPdf } = require('../electron/pdf.cjs')
const { binaries, capture, cropRect, probe, processVideo, stepFrame } = require('../electron/video.cjs')

const file = path.resolve('fixtures/Fingerstyle Study.mp4')
const tools = binaries()
const roi = { x: 0.035, y: 0.645, w: 0.93, h: 0.314 }

async function workspace(context) {
  await mkdir('tmp', { recursive: true })
  const folder = await mkdtemp(path.resolve('tmp', 'test-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

test('fixed score windows preserve a single note change, fast page, and repeated section', async (context) => {
  const folder = await workspace(context)
  const meta = await probe(file, tools)
  assert.deepEqual([meta.width, meta.height, meta.fps, meta.duration], [1280, 720, 30, 32])
  async function scan(options) {
    const sheets = []
    const stats = await analyze({ file, meta, roi, settings: { ...defaults.extraction, ...options }, start: 0, end: 32, folder, tools }, {
      emit: (event) => { if (event.type === 'sheet') sheets.push(event.sheet) },
      paused: () => false, signal: AbortSignal.timeout(20000),
    })
    assert(stats.duplicates > 100)
    return sheets
  }
  const captures = await scan({})
  assert.equal(captures.length, 5)
  for (const [index, begin] of [0, 8.4, 15.8, 16.4, 24].entries()) {
    assert(captures[index].time >= begin && captures[index].time <= begin + 0.59, String(captures[index].time))
  }
  assert.equal((await scan({ global: true })).length, 4)
  const rect = cropRect(roi, meta.width, meta.height)
  const image = PNG.sync.read(await readFile(path.join(folder, captures[0].id + '.png')))
  assert.deepEqual([image.width, image.height], [rect.width, rect.height])
})

test('rotated video metadata, original crop and adjacent frame times agree', async (context) => {
  const folder = await workspace(context)
  const rotated = path.join(folder, '旋转 90° 样本.mp4')
  const { child, result } = processVideo(tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-display_rotation:v:0', '90', '-i', file, '-t', '2', '-map', '0:v:0',
    '-c', 'copy', rotated,
  ])
  child.stdout.resume()
  await result
  const meta = await probe(rotated, tools)
  assert.deepEqual([meta.width, meta.height], [720, 1280])
  const rect = cropRect({ x: 0.5, y: 0.02, w: 0.5, h: 0.301 }, meta.width, meta.height)
  const destination = path.join(folder, 'rotated.png')
  await capture(rotated, meta, 0.5, rect, destination, tools, AbortSignal.timeout(5000))
  const image = PNG.sync.read(await readFile(destination))
  assert.deepEqual([image.width, image.height], [rect.width, rect.height])
  assert(Math.abs(await stepFrame(rotated, meta, 0.5, 1, tools) - (0.5 + 1 / 30)) < 0.002)
})

test('variable-rate stepping uses presented timestamps', async (context) => {
  const folder = await workspace(context)
  const video = path.join(folder, 'variable.webm')
  const { child, result } = processVideo(tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-t', '1',
    '-vf', 'select=not(mod(n\\,3))+eq(mod(n\\,7)\\,0),scale=320:180', '-vsync', 'vfr',
    '-c:v', 'libvpx-vp9', '-threads', '2', video,
  ])
  child.stdout.resume()
  await result
  const meta = await probe(video, tools)
  assert.equal(await stepFrame(video, meta, 0.2, 1, tools), 0.233)
  assert.equal(await stepFrame(video, meta, 0.3, -1, tools), 0.233)
})

test('PDF pagination preserves aspect ratio, order and whole images', async (context) => {
  const folder = await workspace(context)
  const { layoutSheets } = await import('../shared/layout.mjs')
  const image = new PNG({ width: 1920, height: 357 })
  image.data.fill(255)
  const bytes = PNG.sync.write(image)
  const target = path.join(folder, 'score.png')
  await writeFile(target, bytes)
  const images = Array.from({ length: 20 }, (_, i) => ({ path: target, format: 'png', width: 1920, height: 357, id: String(i) }))
  const settings = { ...defaults.pdf, title: 'Fingerstyle Study' }
  const layout = layoutSheets(images, settings)
  assert(layout.pages.length > 1 && layout.pages.every((page) => page.length > 1))
  assert(Math.max(...layout.pages.map((page) => page.length)) - Math.min(...layout.pages.map((page) => page.length)) <= 1)
  assert.deepEqual(layout.pages.flat().map((image) => image.id), images.map((image) => image.id))
  for (const page of layout.pages) {
    let previous = 0
    for (const row of page) {
      assert(row.y >= previous && row.y + row.height <= layout.height - layout.margin)
      assert(Math.abs(row.width / row.height - 1920 / 357) < 1e-9)
      previous = row.y + row.height
    }
  }
  const output = path.join(folder, 'score.pdf')
  assert.equal(await exportPdf(images, settings, output), layout.pages.length)
  const pdf = await PDFDocument.load(await readFile(output))
  assert.equal(pdf.getPageCount(), layout.pages.length)
})
