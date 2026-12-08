const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdir, mkdtemp, readFile, rm, stat, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { test } = require('node:test')
const { PNG } = require('pngjs')
const { PDFDocument, PDFName, decodePDFRawStream } = require('pdf-lib')
const { staffRegions } = require('../electron/region.cjs')
const { trimBlank, imageFilters, processImage } = require('../electron/images.cjs')
const { binaries } = require('../electron/video.cjs')
const { createProjectStore } = require('../backend/projects.cjs')
const { createWorkspace } = require('../backend/workspace.cjs')
const defaults = require('../shared/defaults.json')

test('staff recognition handles upper, side-by-side and full-frame panels in both polarities', () => {
  const width = 640
  const height = 360
  function panel({ left, top, w, h, dark, lines, systems }) {
    const frame = Buffer.alloc(width * height, 111)
    function stripe(x, y, length, value) { frame.fill(value, y * width + x, y * width + x + length) }
    for (let y = top; y < top + h; y++) stripe(left, y, w, dark ? 30 : 235)
    for (let row = 0; row < systems; row++) {
      for (let line = 0; line < lines; line++) {
        const y = top + 23 + row * 82 + line * 8
        stripe(left + 10, y, w - 20, dark ? 220 : 24)
      }
    }
    return frame
  }
  for (const sample of [
    { left: 0, top: 0, w: 640, h: 120, dark: false, lines: 5, systems: 1 },
    { left: 360, top: 30, w: 270, h: 275, dark: true, lines: 6, systems: 3 },
    { left: 0, top: 0, w: 640, h: 360, dark: false, lines: 6, systems: 4 },
  ]) {
    const [first] = staffRegions(panel(sample), width, height)
    assert(first, JSON.stringify(sample))
    assert(Math.abs(first.x * width - sample.left) <= 35, JSON.stringify(first))
    assert(first.y * height <= sample.top + 20 && (first.y + first.h) * height >= sample.top + sample.h - 38, JSON.stringify(first))
  }
  assert.deepEqual(staffRegions(Buffer.alloc(width * height, 40), width, height), [])
})

test('automatic trimming protects a small mark and printing preserves original pixels on disk', async (context) => {
  await mkdir('tmp', { recursive: true })
  const folder = await mkdtemp(path.resolve('tmp', 'phase4-images-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const image = new PNG({ width: 96, height: 64 })
  image.data.fill(255)
  for (const [x, y] of [[13, 15], [78, 48]]) {
    image.data.fill(0, (y * image.width + x) * 4, (y * image.width + x) * 4 + 3)
  }
  const crop = trimBlank(image)
  assert(crop.x * image.width < 13 && (crop.x + crop.w) * image.width > 78)
  assert(crop.y * image.height < 15 && (crop.y + crop.h) * image.height > 48)
  const raw = PNG.sync.write(image)
  const file = path.join(folder, 'input.png')
  const adjusted = path.join(folder, 'adjusted.png')
  await writeFile(file, raw)
  assert.deepEqual(imageFilters({}), [])
  await processImage(file, adjusted, imageFilters({ grayscale: true, cleanup: 45 }), binaries())
  const png = PNG.sync.read(await readFile(adjusted))
  assert.equal(png.data[(15 * image.width + 13) * 4], 0)
  assert.deepEqual(await readFile(file), raw)
})

test('project autosave is compact, restores its registered assets and deletes only the project', async (context) => {
  await mkdir('tmp', { recursive: true })
  const folder = await mkdtemp(path.resolve('tmp', 'phase4-project-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const store = createProjectStore(path.join(folder, 'projects'))
  const id = randomUUID()
  const file = path.join(folder, id + '.png')
  await writeFile(file, Buffer.from('immutable score bytes'))
  const saved = await store.save(undefined, { name: 'Practice', sheetIds: [id] },
    { name: 'source.mkv' }, [{ id, path: file, format: 'png' }], new Map())
  const filepath = path.join(folder, 'projects', saved.id, id + '.png')
  const before = await stat(filepath)
  await store.save(saved.id, { name: 'Practice 2', sheetIds: [id] },
    { name: 'source.mkv' }, [{ id, path: file, format: 'png' }], new Map())
  assert.equal((await stat(filepath)).mtimeMs, before.mtimeMs)
  const destination = path.join(folder, 'restored')
  await mkdir(destination)
  const restored = await store.restore(saved.id, destination)
  assert.equal(restored.data.name, 'Practice 2')
  assert(restored.items.every((item) => !item.path))
  assert.equal(String(await readFile(path.join(destination, id + '.png'))), 'immutable score bytes')
  await store.delete(saved.id)
  assert.deepEqual(await store.list(), [])
  assert.equal(String(await readFile(file)), 'immutable score bytes')
})

test('a reopened project exports exactly the requested full-resolution image and preview layout', async (context) => {
  await mkdir('tmp', { recursive: true })
  const folder = await mkdtemp(path.resolve('tmp', 'export-images-'))
  const store = createProjectStore(path.join(folder, 'projects'))
  const file = path.join(folder, 'score.pdf')
  const workspace = await createWorkspace({ temp: folder, projectStore: store, mediaAddress: (key) => '/asset/' + key,
    choosePdf: async () => ({ file }), tools: binaries(), emit: () => {} })
  context.after(async () => {
    await workspace.close()
    await rm(folder, { recursive: true, force: true })
  })
  const variants = new Map()
  async function asset(shade, width = 20, height = 8) {
    const id = randomUUID()
    const filename = path.join(folder, id + '.png')
    const png = new PNG({ width, height })
    for (let i = 0; i < png.data.length; i += 4) {
      png.data.fill(shade, i, i + 3)
      png.data[i + 3] = 255
    }
    await writeFile(filename, PNG.sync.write(png))
    variants.set(id, { file: filename })
    return { id, width, height }
  }
  const base = await asset(101)
  const cleaned = await asset(220)
  const enhanced = await asset(180)
  const analysis = await asset(40, 10, 4)
  const imageSelection = { preference: 'cleaned', choices: {} }
  const saved = await store.save(undefined, { name: 'Image selection', sheetIds: [base.id], imageSelection }, {
    name: 'sample.mkv', width: 640, height: 360, duration: 10, fps: 30,
  }, [{ ...base, path: variants.get(base.id).file, format: 'png', cleanedImage: cleaned, enhancedImage: enhanced, analysisImage: analysis }], variants)
  const { project, data } = await workspace.call('openProject', { key: saved.id })
  assert.deepEqual(data.imageSelection, imageSelection)
  const [sheet] = project.sheets
  assert.equal(sheet.cleanedImage.id, cleaned.id)
  assert.equal(sheet.selectedExportImage.id, cleaned.id)
  assert.equal(sheet.enhancedImage.id, enhanced.id)
  assert.equal(sheet.analysisImage.id, analysis.id)
  const { layoutSheets, normalizePdfOptions } = await import('../shared/layout.mjs')
  const options = normalizePdfOptions(defaults.pdf)
  const layout = layoutSheets([base], options)
  const payload = (image) => ({ id: project.id, images: [{ sheet: base.id, image: image.id }], options, layout })
  for (const [image, expected] of [[cleaned, 220], [base, 101], [enhanced, 180]]) {
    assert.equal((await workspace.call('export', payload(image))).pages, 1)
    const pdf = await PDFDocument.load(await readFile(file))
    const objects = pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'))
    const [score] = objects.keys()
    assert.equal(decodePDFRawStream(objects.lookup(score)).decode()[0], expected)
  }
  await assert.rejects(workspace.call('export', payload(analysis)), /IMAGE_MISSING/)
  await assert.rejects(workspace.call('export', { ...payload(cleaned), layout: { ...layout, pages: [] } }), /PDF_LAYOUT_CHANGED/)
})
