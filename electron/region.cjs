const { localProtocols, processVideo } = require('./video.cjs')

function staffRegions(frame, width, height) {
  const columns = 32
  const lines = []
  for (const polarity of [-1, 1]) {
    const profiles = Array.from({ length: height }, () => new Uint8Array(columns))
    for (let y = 2; y < height - 2; y++) {
      const row = y * width
      for (let column = 0; column < columns; column++) {
        const start = Math.floor(column * width / columns)
        const end = Math.floor((column + 1) * width / columns)
        let hits = 0
        for (let x = start; x < end; x++) {
          const pixel = row + x
          const edge = polarity * ((frame[pixel - 2 * width] + frame[pixel + 2 * width]) / 2 - frame[pixel])
          if (edge >= 14) hits++
        }
        profiles[y][column] = Math.round(hits * 100 / (end - start))
      }
    }
    const strength = profiles.map((row) => row.reduce((total, value) => total + (value >= 36 ? value : 0), 0))
    const peaks = strength.flatMap((value, y) => value >= 300 && value >= strength[y - 1] && value > strength[y + 1] ? [y] : [])
    for (const top of peaks) {
      for (const second of peaks) {
        const spacing = second - top
        if (spacing < 3 || spacing > Math.min(32, height / 17)) continue
        const rows = [top, second]
        for (let n = 2; n < 6; n++) {
          const expected = top + n * spacing
          const best = peaks.filter((y) => Math.abs(y - expected) <= Math.max(1, spacing * 0.19))
            .sort((a, b) => strength[b] - strength[a])[0]
          if (best === undefined) break
          rows.push(best)
        }
        if (rows.length < 5) continue
        const spans = []
        for (let x = 0; x < columns; x++) {
          const aligned = rows.filter((y) => profiles[y][x] >= 36).length >= rows.length - 1
          if (aligned) spans.push(x)
        }
        if (spans.length < 6) continue
        const runs = [[spans[0], spans[0], 1]]
        for (const x of spans.slice(1)) {
          const last = runs.at(-1)
          if (x - last[1] > 3) runs.push([x, x, 1])
          else { last[1] = x; last[2]++ }
        }
        for (const [first, last, support] of runs) {
          if (support < 6 || support / (last - first + 1) < 0.56) continue
          lines.push({ top, bottom: rows.at(-1), first, last, spacing, polarity, score: support * rows.length })
        }
      }
    }
  }
  const systems = []
  for (const staff of lines.sort((a, b) => b.score - a.score)) {
    if (!systems.some((other) => staff.top <= other.bottom && other.top <= staff.bottom &&
        staff.first <= other.last && other.first <= staff.last)) systems.push(staff)
  }
  const stacks = []
  for (const system of systems.sort((a, b) => a.top - b.top)) {
    const stack = stacks.find((current) => current.polarity === system.polarity &&
      system.top - current.bottom < 19 * Math.max(current.spacing, system.spacing) &&
      system.top >= current.top &&
      Math.min(current.last, system.last) - Math.max(current.first, system.first) >=
        0.6 * Math.min(current.last - current.first, system.last - system.first))
    if (stack) {
      stack.bottom = Math.max(stack.bottom, system.bottom)
      stack.first = Math.min(stack.first, system.first)
      stack.last = Math.max(stack.last, system.last)
      stack.spacing = Math.max(stack.spacing, system.spacing)
      stack.score += system.score
    } else stacks.push({ ...system })
  }
  return stacks.map((stack) => {
    const left = Math.max(0, Math.floor((stack.first - 1) * width / columns))
    const right = Math.min(width, Math.ceil((stack.last + 2) * width / columns))
    // Detect the edge of the paper/panel using the dominant tone across its interior.
    const across = Array.from({ length: 48 }, (_, index) => Math.floor(left + (right - left) * (index + 0.5) / 48))
    const samples = []
    for (let y = stack.top; y <= stack.bottom; y += 2) {
      for (const x of across) samples.push(frame[y * width + x])
    }
    samples.sort((a, b) => a - b)
    const reference = samples[Math.floor(samples.length / 2)]
    const tone = (y) => across.filter((x) => Math.abs(frame[y * width + x] - reference) <= 38).length / across.length
    const border = (line, direction, minimum, limit) => {
      let last = line
      let misses = 0
      for (let offset = 1; offset <= limit; offset++) {
        const y = line + direction * offset
        if (y < 0 || y >= height) break
        if (tone(y) >= 0.54 || offset <= minimum) { last = y; misses = 0 }
        else if (++misses >= Math.max(5, Math.ceil(stack.spacing * 0.4))) break
      }
      return last
    }
    const unit = stack.spacing
    const top = Math.max(0, border(stack.top, -1, Math.ceil(unit * 1.4), Math.ceil(unit * 14)) - Math.ceil(unit * 0.22))
    const bottom = Math.min(height, border(stack.bottom, 1, Math.ceil(unit * 1.4), Math.ceil(unit * 10)) + 1 + Math.ceil(unit * 0.22))
    return { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height, score: stack.score }
  }).sort((a, b) => b.score - a.score).slice(0, 5)
}

function similarity(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return w * h / (a.w * a.h + b.w * b.h - w * h)
}

async function grayAt(file, meta, time, width, height, tools, signal) {
  const { child, result } = processVideo(tools.ffmpeg, [
    '-v', 'error', '-nostdin', ...localProtocols, '-ss', String(time), '-threads', '2', '-i', file,
    '-map', '0:' + meta.stream, '-an', '-vf', 'scale=' + width + ':' + height + ':flags=area',
    '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ], { signal })
  const chunks = []
  for await (const chunk of child.stdout) chunks.push(chunk)
  await result
  return Buffer.concat(chunks)
}

function refinePaperEdge(frame, width, height, roi) {
  const left = Math.round(roi.x * width)
  const right = Math.round((roi.x + roi.w) * width)
  const radius = Math.max(4, Math.min(12, Math.round(height * 0.009)))
  const columns = Array.from({ length: 72 }, (_, index) => Math.floor(left + (right - left) * (index + 0.5) / 72))
  function edge(at) {
    if (at < 2 || at >= height - 1) return at
    let winner = at
    let strongest = 9
    for (let y = Math.max(2, at - radius); y < Math.min(height - 1, at + radius + 1); y++) {
      const changes = columns.map((x) => frame[y * width + x] - frame[(y - 1) * width + x]).sort((a, b) => a - b)
      const magnitude = Math.abs(changes[36])
      if (magnitude > strongest) { strongest = magnitude; winner = y }
    }
    return winner
  }
  const top = edge(Math.round(roi.y * height))
  const bottom = edge(Math.round((roi.y + roi.h) * height))
  return { ...roi, y: top / height, h: (bottom - top) / height }
}

async function recommend(file, meta, tools, signal) {
  const factor = Math.min(1, 960 / meta.width, 720 / meta.height)
  const width = Math.round(meta.width * factor)
  const height = Math.round(meta.height * factor)
  if (width < 100 || height < 65) return { candidates: [], sampled: 0 }
  const times = [0.035, 0.16, 0.33, 0.51, 0.72, 0.89].map((part) => meta.duration * part)
  const groups = []
  for (const time of times) {
    const frame = await grayAt(file, meta, time, width, height, tools, signal)
    if (frame.length !== width * height) continue
    for (const region of staffRegions(frame, width, height)) {
      const group = groups.find((current) => similarity(current[0], region) >= 0.63)
      if (!group) groups.push([{ ...region, time }])
      else if (group.at(-1).time !== time) group.push({ ...region, time })
    }
  }
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const candidates = groups.filter((group) => group.length >= 2).map((group) => {
    const best = group.reduce((a, b) => a.score >= b.score ? a : b)
    const x = median(group.map((r) => r.x))
    const y = median(group.map((r) => r.y))
    const right = median(group.map((r) => r.x + r.w))
    const bottom = median(group.map((r) => r.y + r.h))
    return { roi: { x, y, w: right - x, h: bottom - y }, time: best.time, support: group.length,
      score: group.length * Math.sqrt(best.score) }
  }).sort((a, b) => b.score - a.score).filter((item, index, all) =>
    !all.slice(0, index).some((other) => similarity(item.roi, other.roi) > 0.47)).slice(0, 3)
  if (candidates.length && meta.width * meta.height <= 3840 * 2160) {
    const best = candidates[0]
    const frame = await grayAt(file, meta, best.time, meta.width, meta.height, tools, signal)
    if (frame.length === meta.width * meta.height) best.roi = refinePaperEdge(frame, meta.width, meta.height, best.roi)
  }
  return { candidates, sampled: times.length }
}

module.exports = { recommend, staffRegions }
