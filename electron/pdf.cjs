const { readFile, rename, unlink, writeFile } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib')

async function exportPdf(sheets, settings, output, decoration = {}, layout) {
  const { layoutSheets } = await import('../shared/layout.mjs')
  const { width, height, margin, contentWidth, labels, pages } = layout ?? layoutSheets(sheets, settings)
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  const bold = await document.embedFont(StandardFonts.HelveticaBold)
  const title = settings.title.trim()
  const graphics = {}
  for (const key of ['title', 'header', 'footer']) {
    const bytes = Buffer.isBuffer(decoration) ? (key === 'title' ? decoration : undefined) : decoration[key]
    if (labels[key] && bytes) graphics[key] = await document.embedPng(bytes)
  }
  const images = new Map(sheets.map((sheet) => [sheet.id, sheet]))
  const embedded = new Map()
  document.setTitle(title || 'TabSnap score')
  document.setCreator('TabSnap')
  for (const placements of pages) {
    const page = document.addPage([width, height])
    for (const key of ['title', 'header', 'footer']) {
      const label = labels[key]
      if (!label || (key === 'title' && document.getPageCount() !== 1)) continue
      if (graphics[key]) page.drawImage(graphics[key], { x: margin, y: height - label.y - label.height, width: contentWidth, height: label.height })
      else if (key === 'title' && title) {
        const size = Math.min(20, contentWidth / bold.widthOfTextAtSize(title, 1))
        page.drawText(title, { x: margin, y: height - label.y - 21, font: bold, size })
      }
    }
    for (const placement of placements) {
      const sheet = images.get(placement.id)
      if (!embedded.has(sheet.path)) {
        const bytes = await readFile(sheet.path)
        embedded.set(sheet.path, await (sheet.format === 'jpg' ? document.embedJpg(bytes) : document.embedPng(bytes)))
      }
      const picture = embedded.get(sheet.path)
      page.drawImage(picture, { x: placement.x, y: height - placement.y - placement.height, width: placement.width, height: placement.height })
    }
    if (settings.numbered) {
      const label = String(document.getPageCount())
      const size = 9
      page.drawText(label, { x: (width - font.widthOfTextAtSize(label, size)) / 2, y: height - labels.numberY, color: rgb(0.43, 0.45, 0.47), font, size })
    }
  }
  const temporary = path.join(path.dirname(output), '.tabsnap-' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, await document.save(), { flag: 'wx' })
    await rename(temporary, output)
  } finally {
    await unlink(temporary).catch(() => {})
  }
  return pages.length
}

module.exports = { exportPdf }
