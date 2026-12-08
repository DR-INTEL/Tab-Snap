const points = 72 / 25.4
const bounded = (value, low, high, fallback) => Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback

export function normalizePdfOptions(options) {
  const text = (key, limit) => String(options[key] ?? '').trim().slice(0, limit)
  return {
    ...options,
    paper: ['letter', 'custom'].includes(options.paper) ? options.paper : 'a4',
    orientation: options.orientation === 'landscape' ? 'landscape' : 'portrait',
    margin: bounded(options.margin, 5, 35, 14),
    spacing: bounded(options.spacing, 0, 24, 4),
    scale: bounded(options.scale, 25, 100, 100),
    title: text('title', 150), author: text('author', 150),
    header: text('header', 120), footer: text('footer', 120),
    numbered: Boolean(options.numbered),
  }
}

export function layoutSheets(sheets, settings) {
  const sizes = {
    a4: [210, 297], letter: [215.9, 279.4],
    custom: [bounded(settings.paperWidth, 90, 600, 210), bounded(settings.paperHeight, 90, 600, 297)],
  }
  const dimensions = [...(sizes[settings.paper] ?? sizes.a4)].sort((a, b) => a - b)
  if (settings.orientation === 'landscape') dimensions.reverse()
  const [width, height] = dimensions.map((value) => value * points)
  const side = (key, limit) => bounded(settings.margins?.[key], 5, limit,
    bounded(settings.margin, 5, limit, 14)) * points
  const left = side('left', Math.min(45, dimensions[0] / 4))
  const right = side('right', Math.min(45, dimensions[0] / 4))
  const top = side('top', Math.min(45, dimensions[1] / 5))
  const bottom = side('bottom', Math.min(45, dimensions[1] / 5))
  const contentWidth = width - left - right
  const labels = {
    header: settings.header?.trim() ? { y: top, height: 14 } : undefined,
    title: settings.title?.trim() || settings.author?.trim() ?
      { y: top + (settings.header?.trim() ? 19 : 0), height: settings.author?.trim() ? 40 : 26 } : undefined,
    footer: settings.footer?.trim() ? { y: height - bottom - (settings.numbered ? 25 : 12), height: 12 } : undefined,
    numberY: height - bottom - 8,
  }
  const margin = left
  const headerEnd = top + (labels.header ? 19 : 0)
  const titleEnd = headerEnd + (labels.title ? labels.title.height + 11 : 0)
  const availableBottom = height - bottom - (settings.numbered ? 19 : 0) - (labels.footer ? 15 : 0)
  const capacityAt = (index) => availableBottom - (index ? headerEnd : titleEnd)
  const defaultGap = bounded(settings.spacing, 0, 24, 4)
  const rowFor = (sheet) => Object.hasOwn(settings.rows ?? {}, sheet.id) ? settings.rows[sheet.id] ?? {} : {}
  const gap = (index) => bounded(rowFor(sheets[index]).spacing, 0, 24, defaultGap) * points
  const ratios = sheets.map((sheet) => contentWidth * bounded(settings.scale, 25, 100, 100) *
    bounded(rowFor(sheet).scale, 25, 100, 100) / (10000 * sheet.width))
  const imageHeight = (index, limit) => Math.min(sheets[index].height * ratios[index], limit)
  const scores = Array.from({ length: sheets.length + 1 }, () => ({ count: 0, space: 0, next: sheets.length }))
  for (let from = sheets.length - 1; from >= 0; from--) {
    const capacity = capacityAt(from)
    let used = 0
    let best = { count: Infinity, space: Infinity, next: from + 1 }
    for (let to = from; to < sheets.length; to++) {
      if (to > from && rowFor(sheets[to]).breakBefore) break
      used += imageHeight(to, capacity) + (to === from ? 0 : gap(to))
      if (used > capacity + 0.001) break
      const rest = scores[to + 1]
      const count = rest.count + 1
      const space = rest.space + (capacity - used) ** 2
      if (count < best.count || (count === best.count && space < best.space)) best = { count, space, next: to + 1 }
    }
    scores[from] = best
  }
  const pages = []
  for (let from = 0; from < sheets.length; from = scores[from].next) {
    const page = []
    let y = from ? headerEnd : titleEnd
    const capacity = capacityAt(from)
    for (let index = from; index < scores[from].next; index++) {
      if (index > from) y += gap(index)
      const sheet = sheets[index]
      const h = imageHeight(index, capacity)
      const w = h * sheet.width / sheet.height
      page.push({ id: sheet.id, x: left + (contentWidth - w) / 2, y, width: w, height: h })
      y += h
    }
    pages.push(page)
  }
  return { width, height, margin, contentWidth, labels, pages }
}
