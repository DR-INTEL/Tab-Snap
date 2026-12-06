const path = require('node:path')
const { spawn } = require('node:child_process')
const { stat, unlink } = require('node:fs/promises')

const VIDEO_TYPES = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'mpg', 'mpeg']
const localProtocols = ['-protocol_whitelist', 'file,pipe']

function binaries(resources) {
  if (resources) return {
    ffmpeg: path.join(resources, 'video-tools', 'ffmpeg.exe'),
    ffprobe: path.join(resources, 'video-tools', 'ffprobe.exe'),
  }
  return {
    ffmpeg: process.env.TABSNAP_FFMPEG || require('ffmpeg-static'),
    ffprobe: process.env.TABSNAP_FFPROBE || require('@ffprobe-installer/ffprobe').path,
  }
}

function processVideo(executable, args, { signal } = {}) {
  if (!executable) throw new Error('DECODER_MISSING')
  const child = spawn(executable, args, { signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const result = new Promise((resolve, reject) => {
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-12000) })
    child.once('error', (error) => {
      reject(error.code === 'ENOENT' ? new Error('DECODER_MISSING') : error)
    })
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(signal?.aborted ? signal.reason : new Error(stderr.trim().split(/\r?\n/).slice(-4).join(' ') || 'FFmpeg could not read this video.'))
    })
  })
  // A streaming caller may still be consuming stdout when the process exits.
  result.catch(() => {})
  return { child, result }
}

async function readOutput(executable, args, signal) {
  const { child, result } = processVideo(executable, args, { signal })
  const output = []
  for await (const chunk of child.stdout) output.push(chunk)
  await result
  return Buffer.concat(output).toString()
}

function ratio(value, delimiter = '/') {
  const [a, b = '1'] = String(value || '0').split(delimiter).map(Number)
  return b > 0 && a > 0 ? a / b : 0
}

async function probe(file, tools, signal) {
  const ext = path.extname(file).slice(1).toLowerCase()
  if (!VIDEO_TYPES.includes(ext)) throw new Error('LOCAL_VIDEO')
  const source = await stat(file)
  if (!source.isFile()) throw new Error('LOCAL_VIDEO')
  const data = JSON.parse(await readOutput(tools.ffprobe, [
    '-v', 'error', ...localProtocols, '-show_streams', '-show_format', '-of', 'json', file,
  ], signal))
  const stream = data.streams?.find((item) => item.codec_type === 'video' && !item.disposition?.attached_pic)
  const audio = data.streams?.find((item) => item.codec_type === 'audio')
  if (!stream?.width || !stream.height) throw new Error('NO_TRACK')
  const rotation = Number(stream.side_data_list?.find((item) => 'rotation' in item)?.rotation ?? stream.tags?.rotate ?? 0)
  const swapsAxes = Math.abs(Math.round(rotation / 90)) % 2 === 1
  const aspect = ratio(stream.sample_aspect_ratio, ':') || 1
  const start = Number(data.format?.start_time) || 0
  const duration = Number(data.format?.duration) || Number(stream.duration)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('VIDEO_DURATION')
  const width = swapsAxes ? stream.height : stream.width
  const height = swapsAxes ? stream.width : stream.height
  const displayAspect = width / height * (swapsAxes ? 1 / aspect : aspect)
  const fps = ratio(stream.avg_frame_rate) || ratio(stream.r_frame_rate) || 30
  const remux = rotation % 90 === 0 && stream.codec_name === 'h264' && /^(yuv420p|yuvj420p)$/.test(stream.pix_fmt) &&
    (!audio || ['aac', 'mp3'].includes(audio.codec_name))
  const browserVideo = rotation % 90 === 0 && stream.index === 0 &&
    ((['mp4', 'mov', 'm4v'].includes(ext) && remux) ||
      (ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(stream.codec_name) && (!audio || ['opus', 'vorbis'].includes(audio.codec_name))))
  return { name: path.basename(file), fileSize: source.size, width, height, displayAspect, duration, fps, rotation,
    stream: stream.index, audio: audio?.index, start, native: browserVideo, remux, extension: ext }
}

function cropRect(input, width, height) {
  const { x, y, w, h } = input || {}
  if (![x, y, w, h].every(Number.isFinite)) throw new Error('NO_REGION')
  const left = Math.max(0, Math.min(width - 2, Math.round(x * width)))
  const top = Math.max(0, Math.min(height - 2, Math.round(y * height)))
  const right = Math.min(width, Math.round((x + w) * width))
  const bottom = Math.min(height, Math.round((y + h) * height))
  if (right - left < 2 || bottom - top < 2) throw new Error('REGION_SMALL')
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function cropFilter(rect) {
  return ['crop=' + rect.width, rect.height, rect.x, rect.y, 'exact=1'].join(':')
}

function seekTime(time, duration) {
  if (!Number.isFinite(time)) throw new Error('VIDEO_TIME')
  return Math.max(0, Math.min(time, Math.max(0, duration - 0.001)))
}

async function capture(file, meta, time, rect, destination, tools, signal, options = {}) {
  const target = seekTime(time, meta.duration)
  const filter = cropFilter(rect) + (options.enhance ? ',eq=contrast=1.12:brightness=0.015' : '')
  const jpeg = options.quality === 'jpeg'
  const output = jpeg ? ['-c:v', 'mjpeg', '-q:v', '2'] : ['-c:v', 'png', '-pix_fmt', 'rgb24']
  const attempt = async (at) => {
    const { child, result } = processVideo(tools.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...localProtocols,
      '-ss', String(at), '-i', file, '-map', '0:' + meta.stream, '-filter_threads', '1',
      '-vf', filter, '-frames:v', '1', '-an', ...output, '-threads', '1', '-update', '1', destination,
    ], { signal })
    child.stdout.resume()
    await result
    return (await stat(destination).catch(() => null))?.size > 0
  }
  try {
    if (await attempt(Math.max(0, target - 0.001))) return target
    const fallback = Math.max(0, target - Math.max(0.15, 2 / meta.fps))
    if (await attempt(fallback)) return fallback
    throw new Error('NO_FRAME')
  } catch (error) {
    await unlink(destination).catch(() => {})
    throw error
  }
}

async function makeProxy(file, meta, destination, tools, signal, forceTranscode = false) {
  const map = ['-map', '0:' + meta.stream, ...(meta.audio === undefined ? ['-an'] : ['-map', '0:' + meta.audio])]
  if (meta.remux && !forceTranscode) {
    const { child, result } = processVideo(tools.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...localProtocols, '-i', file,
      ...map, '-c', 'copy', '-movflags', '+faststart', destination,
    ], { signal })
    child.stdout.resume()
    try {
      await result
      return
    } catch {
      signal?.throwIfAborted()
    }
  }
  const factor = Math.min(1, 1280 / (meta.height * meta.displayAspect), 900 / meta.height)
  const width = Math.max(2, 2 * Math.round(meta.height * meta.displayAspect * factor / 2))
  const height = Math.max(2, 2 * Math.round(meta.height * factor / 2))
  const { child, result } = processVideo(tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...localProtocols, '-i', file,
    ...map,
    '-vf', 'scale=' + width + ':' + height + ',setsar=1', '-filter_threads', '2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-threads', '4', '-fps_mode', 'vfr', '-movflags', '+faststart', destination,
  ], { signal })
  child.stdout.resume()
  await result
}

async function stepFrame(file, meta, time, direction, tools, signal) {
  const from = Math.max(0, time - 1.5) + meta.start
  const to = Math.min(meta.duration + 0.1, time + 2) + meta.start
  const output = await readOutput(tools.ffprobe, [
    '-v', 'error', ...localProtocols, '-select_streams', String(meta.stream),
    '-read_intervals', from + '%' + to, '-show_frames', '-show_entries', 'frame=best_effort_timestamp_time',
    '-of', 'csv=p=0', file,
  ], signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000))
  const times = output.split(/\r?\n/).map((line) => Number.parseFloat(line) - meta.start).filter(Number.isFinite).sort((a, b) => a - b)
  const nearest = direction > 0 ? times.find((value) => value > time + 0.001) : times.findLast((value) => value < time - 0.001)
  return seekTime(nearest ?? time + direction / meta.fps, meta.duration)
}

async function thumbnail(file, meta, output, tools, signal) {
  const { child, result } = processVideo(tools.ffmpeg, [
    '-v', 'error', '-nostdin', '-y', ...localProtocols, '-ss', String(meta.duration * 0.035), '-threads', '2', '-i', file,
    '-map', '0:' + meta.stream, '-an', '-vf', 'scale=320:-1', '-frames:v', '1', '-threads', '1',
    '-q:v', '4', '-update', '1', output,
  ], { signal })
  child.stdout.resume()
  await result
}

module.exports = { VIDEO_TYPES, localProtocols, binaries, processVideo, readOutput, probe, cropRect, cropFilter, capture, makeProxy, stepFrame, thumbnail }
