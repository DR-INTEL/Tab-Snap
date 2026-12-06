function features(gray, width, maximum = 176) {
  const height = gray.length / width
  const factor = Math.min(1, maximum / Math.max(width, height))
  const w = Math.max(2, Math.round(width * factor))
  const h = Math.max(2, Math.round(height * factor))
  const cells = new Float32Array(w * h)
  const ink = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * height / h)
    const y1 = Math.floor((y + 1) * height / h)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * width / w)
      const x1 = Math.floor((x + 1) * width / w)
      let sum = 0
      for (let row = y0; row < y1; row++) {
        for (let col = x0; col < x1; col++) sum += gray[row * width + col]
      }
      cells[y * w + x] = sum / ((y1 - y0) * (x1 - x0))
    }
  }
  const xs = new Float32Array(w * 4)
  const ys = new Float32Array(h * 4)
  for (let y = 1; y + 1 < h; y++) {
    for (let x = 1; x + 1 < w; x++) {
      const pos = y * w + x
      const gx = Math.max(0, Math.abs(cells[pos + 1] - cells[pos - 1]) - 3)
      const gy = Math.max(0, Math.abs(cells[pos + w] - cells[pos - w]) - 3)
      ink[pos] = Math.min(82, gx + gy)
      xs[x * 4 + Math.floor(y * 4 / h)] += gx
      ys[y * 4 + Math.floor(x * 4 / w)] += gy
    }
  }
  return { w, h, ink, xs, ys, gray, width, height }
}

function profile(a, b, offset, scale) {
  const size = a.length / 4
  const end = Math.min(size - 2, Math.floor(offset + (size - 2) * scale))
  let difference = 0
  let weight = 0
  for (let x = Math.max(2, Math.ceil(offset + 2 * scale)); x < end; x++) {
    const target = Math.round((x - offset) / scale)
    for (let band = 0; band < 4; band++) {
      const left = a[x * 4 + band]
      const right = b[target * 4 + band]
      difference += Math.abs(left - right)
      weight += Math.max(left, right)
    }
  }
  return weight > 120 ? difference / weight : 1
}

function patch(a, b, dx, dy, scale) {
  const startX = Math.max(2, Math.ceil(dx + 2 * scale))
  const startY = Math.max(2, Math.ceil(dy + 2 * scale))
  const endX = Math.min(a.w - 2, Math.floor(dx + (b.w - 2) * scale))
  const endY = Math.min(a.h - 2, Math.floor(dy + (b.h - 2) * scale))
  const texture = new Float32Array(6)
  const error = new Float32Array(6)
  for (let y = startY; y < endY; y += 2) {
    const ry = (y - dy) / scale
    const row = Math.floor(ry)
    const yf = ry - row
    for (let x = startX; x < endX; x += 2) {
      const rx = (x - dx) / scale
      const col = Math.floor(rx)
      const xf = rx - col
      const first = a.ink[y * a.w + x]
      const p = row * b.w + col
      const second = (b.ink[p] * (1 - xf) + b.ink[p + 1] * xf) * (1 - yf)
        + (b.ink[p + b.w] * (1 - xf) + b.ink[p + b.w + 1] * xf) * yf
      const band = Math.min(2, Math.floor((x - startX) / Math.max(1, endX - startX) * 3))
        + (y < (startY + endY) / 2 ? 0 : 3)
      texture[band] += Math.max(first, second)
      error[band] += Math.abs(first - second)
    }
  }
  let bands = 0
  let total = 0
  for (let i = 0; i < texture.length; i++) {
    if (texture[i] < 46) continue
    bands++
    total += error[i] / texture[i]
  }
  return bands >= 3 ? total / bands : 1
}

function registerFrames(a, b, { direction = 'auto', overlap = 0.22, confidence = 0.7, zoom = false, hint, tracking = false } = {}) {
  if (a.w !== b.w || a.h !== b.h) return null
  const axes = direction === 'auto' ? ['x', 'y'] : ['left', 'right', 'x'].includes(direction) ? ['x'] : ['y']
  const variants = zoom ? [0.94, 0.97, 1, 1.03, 1.06] : [1]
  const candidates = [{ axis: 'x', dx: 0, dy: 0, scale: 1, cost: patch(a, b, 0, 0, 1) }]
  for (const axis of axes) {
    const horizontal = axis === 'x'
    const size = horizontal ? a.w : a.h
    const main = horizontal ? 'xs' : 'ys'
    const end = Math.floor(size * Math.min(1 - overlap, tracking ? 0.32 : 1))
    const sign = ['left', 'up'].includes(direction) ? 1 : ['right', 'down'].includes(direction) ? -1 : 0
    for (const scale of variants) {
      const ranked = []
      for (let offset = -end; offset <= end; offset++) {
        if (sign && sign * offset < -2) continue
        ranked.push({ offset, cost: profile(a[main], b[main], offset, scale) })
      }
      ranked.sort((one, two) => one.cost - two.cost)
      const expected = hint?.[axis] * size
      if (Number.isFinite(expected) && Math.abs(expected) <= end) {
        ranked.unshift({ offset: Math.round(expected), cost: 0 })
      }
      for (const { offset } of ranked.slice(0, zoom ? 8 : 7)) {
        const span = horizontal ? a.h : a.w
        const cross = Math.round((1 - scale) * span / 2)
        const radius = zoom ? Math.max(3, Math.round(span * 0.045)) : 1
        for (let other = cross - radius; other <= cross + radius; other++) {
          const dx = horizontal ? offset : other
          const dy = horizontal ? other : offset
          candidates.push({ axis, dx, dy, scale, cost: patch(a, b, dx, dy, scale) })
        }
      }
    }
  }
  candidates.sort((one, two) => one.cost - two.cost)
  if (tracking) {
    const proposals = []
    for (const item of candidates) {
      if (proposals.some((prior) => Math.abs(prior.dx - item.dx) < 4 && Math.abs(prior.dy - item.dy) < 3)) continue
      proposals.push(item)
      if (proposals.length === 3) break
    }
    if (hint && !proposals.some((item) => Math.abs(item.dx - hint.x * a.w) < 4 && Math.abs(item.dy - hint.y * a.h) < 3)) {
      proposals.push({ axis: Math.abs(hint.x) > Math.abs(hint.y) ? 'x' : 'y', dx: hint.x * a.w, dy: hint.y * a.h, scale: 1 })
    }
    const compared = proposals.map((item) => refineTranslation(a, b, { ...item, x: item.dx / a.w, y: item.dy / a.h }))
      .sort((one, two) => one.cost - two.cost)
    const best = compared[0]
    const alternative = compared.find((item) => Math.abs(item.x - best.x) + Math.abs(item.y - best.y) > 0.034)
    const stableDirection = !hint || Math.abs(best.x - hint.x) + Math.abs(best.y - hint.y) < 0.055
    if (best.cost > 0.32 - confidence * 0.16 || (alternative && alternative.cost - best.cost < 0.054 && !stableDirection)) return null
    const still = Math.abs(best.dx) <= 1 && Math.abs(best.dy) <= 1
    return { ...best, still, score: 1 - best.cost }
  }
  const best = candidates[0]
  const alternative = candidates.find((item) =>
    Math.abs(item.dx - best.dx) > Math.max(4, a.w * 0.035) ||
    Math.abs(item.dy - best.dy) > Math.max(4, a.h * 0.045))
  const separation = (alternative?.cost ?? 1) - best.cost
  if (zoom && best.cost < 0.5) {
    const choices = []
    for (const item of candidates) {
      if (choices.some((prior) => Math.abs(prior.dx - item.dx) < 4 && Math.abs(prior.dy - item.dy) < 3 &&
          Math.abs(prior.scale - item.scale) < 0.015)) continue
      choices.push(item)
      if (choices.length === 6) break
    }
    const checked = choices.map((item) => refineTranslation(a, b, { ...item, x: item.dx / a.w, y: item.dy / a.h, adjustScale: true }))
      .sort((one, two) => one.cost - two.cost)
    const winner = checked[0]
    const runner = checked.find((item) => Math.abs(item.x - winner.x) + Math.abs(item.y - winner.y) > 0.045)
    if (winner.cost < 0.26 - confidence * 0.13 && (!runner || runner.cost - winner.cost > 0.032 + confidence * 0.045)) {
      return { ...winner, still: Math.abs(winner.x) + Math.abs(winner.y) < 0.012 && Math.abs(winner.scale - 1) < 0.012,
        refined: true, score: 1 - winner.cost }
    }
    return null
  }
  const known = hint && Math.abs(best.dx / a.w - hint.x) + Math.abs(best.dy / a.h - hint.y) < 0.045
  const still = Math.abs(best.dx) < 1.5 && Math.abs(best.dy) < 1.5 && Math.abs(best.scale - 1) < 0.01
  if (still && best.cost < 0.3) return { ...best, still: true, score: 1 - best.cost }
  if (best.cost > 0.54 - confidence * 0.18 || separation < (known ? 0.02 : 0.045 + confidence * 0.035)) return null
  return { ...best, x: best.dx / a.w, y: best.dy / a.h, score: Math.min(1 - best.cost, 0.45 + separation * 2) }
}

function refineTranslation(a, b, link) {
  const expectedX = link.x * a.width
  const expectedY = link.y * a.height
  const radiusX = Math.ceil(a.width / a.w * 1.2)
  const radiusY = Math.ceil(a.height / a.h * 1.2)
  const compare = (dx, dy, scale) => {
    let signal = 0
    let error = 0
    const left = Math.max(4, Math.ceil(dx + scale * 4))
    const top = Math.max(4, Math.ceil(dy + scale * 4))
    const right = Math.min(a.width - 4, dx + scale * (b.width - 4))
    const bottom = Math.min(a.height - 4, dy + scale * (b.height - 4))
    const stride = Math.max(3, Math.floor(Math.sqrt((right - left) * (bottom - top) / 2200)))
    for (let y = top; y < bottom; y += stride) {
      const row = Math.round((y - dy) / scale) * b.width
      for (let x = left; x < right; x += stride) {
        const one = Math.max(0, 219 - a.gray[y * a.width + x])
        const two = Math.max(0, 219 - b.gray[row + Math.round((x - dx) / scale)])
        signal += Math.max(one, two)
        error += Math.abs(one - two)
      }
    }
    return signal > 1000 ? error / signal : 1
  }
  let best = { dx: Math.round(expectedX), dy: Math.round(expectedY), scale: link.scale, cost: 1 }
  const scan = (centerX, centerY, sx, sy, step, scale) => {
    for (let dy = centerY - sy; dy <= centerY + sy; dy += step) {
      for (let dx = centerX - sx; dx <= centerX + sx; dx += step) {
        const cost = compare(dx, dy, scale)
        if (cost < best.cost) best = { dx, dy, scale, cost }
      }
    }
  }
  scan(best.dx, best.dy, radiusX, radiusY, 2, link.scale)
  scan(best.dx, best.dy, 2, 2, 1, link.scale)
  if (link.adjustScale) {
    for (const delta of [-0.009, -0.004, 0.004, 0.009]) {
      scan(best.dx, best.dy, 3, 3, 1, link.scale + delta)
    }
  }
  return { ...link, ...best, x: best.dx / a.width, y: best.dy / a.height }
}

module.exports = { features, registerFrames, refineTranslation }
