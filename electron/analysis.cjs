const { localProtocols, processVideo, cropRect, cropFilter } = require('./video.cjs')
const { scanScrolling, detectMode } = require('./scroll.cjs')
const { describeScore, compareViews } = require('./score-content.cjs')
const { scanPages } = require('./score-track.cjs')
const { previewScore } = require('./score-preview.cjs')
const defaults = require('../shared/defaults.json').extraction

async function* sampledFrames(file, meta, rect, start, end, settings, tools, signal) {
  const scale = settings.mode === 'scroll' || settings.probing
    ? Math.min(1, 600 / rect.width, 440 / rect.height)
    : Math.min(1, 1120 / rect.width, 540 / rect.height)
  const width = Math.max(2, Math.round(scale * rect.width))
  const height = Math.max(2, Math.round(scale * rect.height))
  const size = width * height * 3
  const select = 'select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,' + (0.999 / settings.samplingRate) + ')'
  const filters = [select, cropFilter(rect), 'scale=' + width + ':' + height, 'format=rgb24', 'showinfo'].join(',')
  const { child, result } = processVideo(tools.ffmpeg, [
    '-hide_banner', '-nostats', '-loglevel', 'info', '-nostdin', ...localProtocols,
    '-ss', String(start), '-i', file, '-t', String(end - start), '-map', '0:' + meta.stream,
    '-filter_threads', '2', '-vf', filters, '-vsync', '0', '-an', '-c:v', 'rawvideo',
    '-threads', '1', '-f', 'rawvideo', 'pipe:1',
  ], { signal })
  const times = new Map()
  let stderrTail = ''
  let wake
  let exited = false
  child.stderr.on('data', (chunk) => {
    const lines = (stderrTail + chunk).split(/\r?\n/)
    stderrTail = lines.pop() || ''
    for (const line of lines) {
      const match = line.match(/showinfo.*?\bn:\s*(\d+).*?pts_time:\s*([\d.eE+-]+)/)
      if (match) times.set(Number(match[1]), start + Number(match[2]))
    }
    wake?.()
  })
  result.finally(() => { exited = true; wake?.() }).catch(() => {})
  const frame = Buffer.allocUnsafe(size)
  let position = 0
  let index = 0
  try {
    for await (const chunk of child.stdout) {
      let cursor = 0
      while (cursor < chunk.length) {
        const bytes = Math.min(size - position, chunk.length - cursor)
        chunk.copy(frame, position, cursor, cursor + bytes)
        position += bytes
        cursor += bytes
        if (position !== size) continue
        while (!times.has(index) && !exited) await new Promise((resolve) => { wake = resolve })
        wake = undefined
        const time = times.get(index)
        times.delete(index++)
        position = 0
        if (Number.isFinite(time) && time < end) yield { frame, time, width }
      }
    }
    await result
  } finally {
    if (!exited) {
      child.kill()
      await result.catch(() => {})
    }
  }
}

function detect({ file, meta, roi, settings, start, end, tools }, signal) {
  const rect = cropRect(roi, meta.width, meta.height)
  settings = { ...defaults, ...settings, probing: true }
  return detectMode({ start, end, settings }, signal,
    (from, to, options) => sampledFrames(file, meta, rect, from, to, options, tools, signal),
    describeScore, (a, b) => compareViews(a, b, settings).changed)
}

async function analyze({ file, meta, roi, settings, start, end, folder, tools }, context) {
  const rect = cropRect(roi, meta.width, meta.height)
  settings = { ...defaults, ...settings }
  const stream = sampledFrames(file, meta, rect, start, end, settings, tools, context.signal)
  const config = { file, meta, roi, rect, settings, start, end, folder, tools }
  return settings.mode === 'scroll' ? scanScrolling(config, context, stream, describeScore) : scanPages(config, context, stream)
}

function preview({ file, meta, roi, settings, time, tools }, signal) {
  const rect = cropRect(roi, meta.width, meta.height)
  settings = { ...defaults, ...settings }
  const target = Math.min(time, Math.max(0, meta.duration - 1 / meta.fps))
  const start = Math.max(0, target - Math.ceil((settings.stableDuration + 0.8) * settings.samplingRate) / settings.samplingRate)
  const end = Math.min(meta.duration, target + 1.05 / meta.fps)
  return previewScore(sampledFrames(file, meta, rect, start, end, settings, tools, signal), settings, signal)
}

module.exports = { analyze, detect, preview }
