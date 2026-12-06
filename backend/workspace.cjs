const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { mkdtemp, open, rm, unlink } = require('node:fs/promises')
const { createHash, randomUUID } = require('node:crypto')
const { probe, cropRect, capture, makeProxy, stepFrame, thumbnail } = require('../electron/video.cjs')
const { recommend } = require('../electron/region.cjs')
const { imageFilters, imageCrop, processImage } = require('../electron/images.cjs')
const { materialize } = require('./projects.cjs')
const { exportPdf } = require('../electron/pdf.cjs')
const { codeFor } = require('../electron/errors.cjs')
const defaults = require('../shared/defaults.json')
const workerFolder = path.resolve(__dirname, '../electron')

function numeric(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('INVALID_NUMBER')
  return Math.min(max, Math.max(min, value))
}

function extractionOptions(input = defaults.extraction) {
  input = { ...defaults.extraction, ...input }
  return {
    mode: ['pages', 'cursor', 'viewport', 'scroll'].includes(input.mode) ? input.mode : 'pages',
    samplingRate: numeric(input.samplingRate, 1, 15),
    similarity: numeric(input.similarity, 0.85, 1),
    localChange: numeric(input.localChange, 0.01, 0.4),
    stableDuration: numeric(input.stableDuration, 0.15, 3),
    minimumInterval: numeric(input.minimumInterval, 0, 8),
    ignoreCursor: Boolean(input.ignoreCursor),
    consecutive: Boolean(input.consecutive),
    global: Boolean(input.global),
    enhance: Boolean(input.enhance),
    quality: input.quality === 'jpeg' ? 'jpeg' : 'lossless',
    recoverCursor: Boolean(input.recoverCursor),
    cursorSensitivity: numeric(input.cursorSensitivity, 0, 1),
    overlap: numeric(input.overlap, 0.12, 0.8),
    motionConfidence: numeric(input.motionConfidence, 0.3, 0.97),
    direction: ['left', 'right', 'up', 'down', 'x', 'y', 'auto'].includes(input.direction) ? input.direction : 'auto',
    filterTransitions: Boolean(input.filterTransitions),
    flagReset: Boolean(input.flagReset),
  }
}

async function sourceFingerprint(file, size) {
  const handle = await open(file, 'r')
  try {
    const length = Math.min(size, 65536)
    const buffer = Buffer.alloc(length)
    const hash = createHash('sha256').update(String(size))
    for (const position of new Set([0, size - length])) {
      const { bytesRead } = await handle.read(buffer, 0, length, position)
      hash.update(buffer.subarray(0, bytesRead))
    }
    return hash.digest('hex')
  } finally { await handle.close() }
}

async function createWorkspace({ temp, tools, mediaAddress, emit, choosePdf, demoFile, projectStore, rememberSource = false }) {
  const folder = await mkdtemp(path.join(temp, 'tabsnap-'))
  const media = new Map()
  const operations = new Map()
  const commands = new Map()
  let project
  let job
  let opening = false
  let closing

  function mediaUrl(session, id, file, type, filename) {
    session.assets.add(id)
    media.set(id, { file, type, filename })
    return mediaAddress(id)
  }

  function removeAssets(session) {
    for (const id of session.assets) media.delete(id)
    return rm(session.folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }).catch(console.error)
  }

  function current(id, video = false) {
    if (!project || id !== project.id || opening) throw new Error('OPEN_FIRST')
    if (video && !project.file) throw new Error('VIDEO_RELINK')
    return project
  }

  async function stage() {
    return { id: randomUUID(), folder: await mkdtemp(path.join(folder, 'video-')), sheets: new Map(), assets: new Set(),
      edits: new Map(), exports: [], fullFrames: new Map() }
  }

  function metadata(session) {
    const { width, height, displayAspect, duration, fps, rotation, fileSize, name } = session.meta
    return { id: session.id, width, height, displayAspect, duration, fps, rotation, fileSize, name,
      videoUrl: session.videoUrl || '', thumbnail: session.thumbnail, demo: false, roi: null, sheets: [], time: 0 }
  }

  function descriptor(item) {
    const { path: _file, originalId: _original, original: _url, ...fields } = item
    return { ...fields, url: mediaAddress(item.id), ...(item.recovered ? { recoveredUrl: mediaAddress(item.recovered) } : {}) }
  }

  function publish(session, item) {
    const file = path.join(session.folder, item.id + '.' + item.format)
    mediaUrl(session, item.id, file, item.format === 'jpg' ? 'image/jpeg' : 'image/png')
    session.sheets.set(item.id, { ...item, path: file })
    return descriptor(item)
  }

  async function makeSheet(session, { time, roi, options }, source, signal) {
    const id = randomUUID()
    const { meta, file } = session
    const rect = cropRect(roi, meta.width, meta.height)
    const settings = extractionOptions(options)
    const format = settings.quality === 'jpeg' ? 'jpg' : 'png'
    const actualTime = await capture(file, meta, time, rect, path.join(session.folder, id + '.' + format), tools, signal, settings)
    return publish(session, { id, time: actualTime, roi, width: rect.width, height: rect.height, format, source, enhanced: settings.enhance })
  }

  function runOperation(compute, callerSignal) {
    if (closing) throw new Error('WORKSPACE_CLOSED')
    const controller = new AbortController()
    const signal = callerSignal ? AbortSignal.any([controller.signal, callerSignal]) : controller.signal
    const operation = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return compute(signal)
    }).finally(() => operations.delete(controller))
    operations.set(controller, operation)
    return operation
  }

  async function openVideo(source, { demo = false, relink = false, signal: callerSignal } = {}) {
    if (opening || operations.size || job) throw new Error('BUSY')
    if (relink && (!project || project.file)) throw new Error('OPEN_FIRST')
    opening = true
    try {
      return await runOperation(async (signal) => {
        const staged = await stage()
        try {
          const { file, name: displayName } = typeof source === 'function' ? await source(staged.folder, signal) : { file: source }
          const meta = await probe(file, tools, signal)
          if (relink && ['width', 'height', 'duration', 'fileSize', 'fps'].some((key) => meta[key] !== project.meta[key])) throw new Error('VIDEO_MISMATCH')
          const fingerprint = !demo ? await sourceFingerprint(file, meta.fileSize) : undefined
          if (relink && project.meta.fingerprint && fingerprint !== project.meta.fingerprint) throw new Error('VIDEO_MISMATCH')
          const sourcePath = rememberSource && typeof source === 'string' && !demo ? file : undefined
          Object.assign(meta, { fingerprint, sourcePath })
          Object.assign(staged, { meta: { ...meta, name: displayName || meta.name }, file })
          const preview = meta.native ? file : path.join(staged.folder, 'preview.mp4')
          if (!meta.native) {
            emit({ type: 'opening', code: 'previewPreparing' })
            await makeProxy(file, meta, preview, tools, signal)
          }
          staged.videoUrl = mediaUrl(staged, randomUUID(), preview, meta.native && meta.extension === 'webm' ? 'video/webm' : 'video/mp4')
          const poster = path.join(staged.folder, 'poster.jpg')
          try {
            await thumbnail(file, meta, poster, tools, signal)
            staged.thumbnail = mediaUrl(staged, randomUUID(), poster, 'image/jpeg')
          } catch { signal.throwIfAborted() }
          const roi = demo ? { x: 0.035, y: 0.645, w: 0.93, h: 0.314 } : null
          const sheets = []
          if (demo) {
            for (const time of [1, 8.8, 16.2, 25.5]) sheets.push(await makeSheet(staged, { time, roi }, 'auto', signal))
          }
          signal.throwIfAborted()
          if (relink) {
            for (const key of staged.assets) project.assets.add(key)
            Object.assign(project, { file, videoUrl: staged.videoUrl, thumbnail: staged.thumbnail, linkedFolder: staged.folder })
            Object.assign(project.meta, { sourcePath, fingerprint })
            return metadata(project)
          }
          const previous = project
          project = staged
          if (previous) {
            await removeAssets(previous)
            if (previous.linkedFolder) await rm(previous.linkedFolder, { recursive: true, force: true }).catch(console.error)
          }
          return { ...metadata(staged), roi, demo, sheets, time: demo ? 8.8 : 0 }
        } catch (error) {
          await removeAssets(staged)
          throw error
        }
      }, callerSignal)
    } finally { opening = false }
  }

  const register = (name, action) => commands.set(name, action)
  if (demoFile) register('demo', () => openVideo(demoFile, { demo: true }))
  register('proxy', async ({ id }) => {
    const session = current(id, true)
    if (session.fallback) return session.fallback
    const destination = path.join(session.folder, 'fallback.mp4')
    const fallback = runOperation(async (signal) => {
      await makeProxy(session.file, session.meta, destination, tools, signal, true)
      return mediaUrl(session, randomUUID(), destination, 'video/mp4')
    })
    session.fallback = fallback
    void fallback.catch(() => { session.fallback = undefined })
    return fallback
  })
  register('step', ({ id, time, direction }) => {
    const session = current(id, true)
    return runOperation((signal) => stepFrame(session.file, session.meta, numeric(time, 0, session.meta.duration), direction === -1 ? -1 : 1, tools, signal))
  })
  register('capture', (payload) => {
    const session = current(payload.id, true)
    return runOperation((signal) => makeSheet(session, payload, 'manual', signal))
  })
  register('recrop', async (payload) => {
    const session = current(payload.id, true)
    const item = session.sheets.get(payload.sheet)
    if (!item) throw new Error('SHEET_MISSING')
    return runOperation(async (signal) => {
      const sheet = await makeSheet(session, {
        ...payload, time: item.time, options: { ...defaults.extraction, enhance: item.enhanced, quality: item.format === 'jpg' ? 'jpeg' : 'lossless' },
      }, item.source, signal)
      const fields = { rootId: item.rootId || item.id }
      Object.assign(session.sheets.get(sheet.id), fields)
      return { ...sheet, ...fields }
    })
  })
  register('duplicate', ({ id, sheet }) => {
    const session = current(id)
    const item = session.sheets.get(sheet)
    if (!item) throw new Error('SHEET_MISSING')
    return runOperation(async () => {
      const key = randomUUID()
      await materialize(item.path, path.join(session.folder, key + '.' + item.format))
      const { path: _path, recovered: _variant, recoveredUrl: _url, original: _original, originalId: _originalId, ...fields } = item
      let recovered
      if (item.recovered && media.has(item.recovered)) {
        recovered = randomUUID()
        const file = path.join(session.folder, recovered + '.png')
        await materialize(media.get(item.recovered).file, file)
        mediaUrl(session, recovered, file, 'image/png')
      }
      return publish(session, { ...fields, id: key, source: 'manual', rootId: item.rootId, recovered })
    })
  })
  register('imageCrop', ({ id, sheet, roi }) => {
    const session = current(id)
    const item = session.sheets.get(sheet)
    if (!item) throw new Error('SHEET_MISSING')
    return runOperation(async (signal) => {
      const key = randomUUID()
      const file = path.join(session.folder, key + '.png')
      const decoded = !roi && item.format === 'jpg' ? path.join(session.folder, key + '-decoded.png') : item.path
      let rect
      try {
        if (decoded !== item.path) await processImage(item.path, decoded, [], tools, signal)
        rect = await imageCrop(decoded, file, item.width, item.height, roi, tools, signal)
      } finally { if (decoded !== item.path) await unlink(decoded).catch(() => {}) }
      if (!rect) return descriptor(item)
      const { path: _path, recovered: _variant, recoveredUrl: _url, original: _original, originalId: _originalId, ...fields } = item
      const crop = { x: rect.x / item.width, y: rect.y / item.height, w: rect.width / item.width, h: rect.height / item.height }
      const videoRoi = { x: item.roi.x + crop.x * item.roi.w, y: item.roi.y + crop.y * item.roi.h,
        w: item.roi.w * crop.w, h: item.roi.h * crop.h }
      return publish(session, { ...fields, id: key, format: 'png', rootId: item.rootId || item.id,
        width: rect.width, height: rect.height, roi: videoRoi, imageCrop: crop })
    })
  })

  function inputImage(session, item, variant) {
    if (variant && item.recovered && media.has(item.recovered)) return { path: media.get(item.recovered).file, format: 'png' }
    return item
  }

  async function enhanced(session, item, variant, options, signal) {
    const source = inputImage(session, item, variant)
    const filters = imageFilters(options)
    if (!filters.length) return source
    const hash = source.path + ';' + filters.join(',')
    if (session.edits.has(hash)) return session.edits.get(hash)
    const key = randomUUID()
    const file = path.join(session.folder, key + '.png')
    const output = processImage(source.path, file, filters, tools, signal).then(() => ({
      key, path: file, format: 'png', url: mediaUrl(session, key, file, 'image/png'),
    }))
    session.edits.set(hash, output)
    try { return await output }
    catch (error) { session.edits.delete(hash); await unlink(file).catch(() => {}); throw error }
  }

  async function prune(session, entries, keep) {
    while (entries.length > keep) {
      const key = entries.shift()
      const asset = media.get(key)
      media.delete(key)
      session.assets.delete(key)
      if (asset) await unlink(asset.file).catch(() => {})
    }
  }

  register('enhance', ({ id, sheet, variant, options }) => {
    const session = current(id)
    const item = session.sheets.get(sheet)
    if (!item) throw new Error('SHEET_MISSING')
    return runOperation(async (signal) => {
      const result = await enhanced(session, item, variant, options, signal)
      while (session.edits.size > 12) {
        const oldest = session.edits.keys().next().value
        const unused = await session.edits.get(oldest).catch(() => null)
        session.edits.delete(oldest)
        if (unused && unused !== result) await prune(session, [unused.key], 0)
      }
      return result.url || (variant && item.recovered ? mediaAddress(item.recovered) : mediaAddress(item.id))
    })
  })
  register('original', async ({ id, sheet }) => {
    const session = current(id, true)
    const item = session.sheets.get(sheet)
    if (!item) throw new Error('SHEET_MISSING')
    if (item.original) return item.original
    return runOperation(async (signal) => {
      const key = randomUUID()
      const file = path.join(session.folder, key + '.png')
      const { width, height } = session.meta
      await capture(session.file, session.meta, item.time, { x: 0, y: 0, width, height }, file, tools, signal)
      item.originalId = key
      item.original = mediaUrl(session, key, file, 'image/png')
      session.fullFrames.set(item.id, key)
      if (session.fullFrames.size > 8) {
        const [first, asset] = session.fullFrames.entries().next().value
        session.fullFrames.delete(first)
        const older = session.sheets.get(first)
        if (older) { delete older.original; delete older.originalId }
        await prune(session, [asset], 0)
      }
      return item.original
    })
  })

  async function discard(session, ids) {
    for (const key of ids) {
      const item = session.sheets.get(key)
      if (!item) continue
      session.sheets.delete(key)
      session.fullFrames.delete(key)
      await prune(session, [key, item.recovered, item.originalId].filter(Boolean), 0)
    }
  }

  register('discard', ({ id, ids }) => {
    const session = current(id)
    if (!Array.isArray(ids)) throw new Error('INVALID_REQUEST')
    return runOperation(() => discard(session, ids))
  })
  register('retain', ({ id, ids }) => {
    const session = current(id)
    if (job || operations.size || !Array.isArray(ids) || ids.length > 30000) return
    const keep = new Set(ids)
    for (const key of keep) {
      const root = session.sheets.get(key)?.rootId
      if (root) keep.add(root)
    }
    const unused = [...session.sheets.keys()].filter((key) => !keep.has(key))
    // Give readers a short window to complete requests issued by the previous render.
    if (unused.length > 32) return runOperation(() => discard(session, unused))
  })
  register('analyze', ({ id, roi, options, range }) => {
    const session = current(id, true)
    if (job) throw new Error('ANALYSIS_BUSY')
    cropRect(roi, session.meta.width, session.meta.height)
    const settings = extractionOptions(options)
    const start = numeric(range?.start ?? 0, 0, session.meta.duration)
    const end = numeric(range?.end ?? session.meta.duration, start, session.meta.duration)
    if (end - start < 0.14) throw new Error('RANGE_SHORT')
    const worker = new Worker(path.join(workerFolder, 'analysis-worker.cjs'), { workerData: {
      file: session.file, meta: session.meta, folder: session.folder, roi, tools, settings, start, end,
    } })
    const token = randomUUID()
    let terminal = false
    worker.on('message', (event) => {
      if (event.type === 'sheet') event.sheet = publish(session, { ...event.sheet, source: 'auto' })
      if (event.type === 'revision') {
        const item = session.sheets.get(event.id)
        if (item) {
          item.flags = event.flags
          item.recovered = event.recovered
          if (event.recovered) {
            event.recoveredUrl = mediaUrl(session, event.recovered, path.join(session.folder, event.recovered + '.png'), 'image/png')
            item.recoveredUrl = event.recoveredUrl
          }
        }
      }
      if (['done', 'cancelled', 'error'].includes(event.type)) {
        terminal = true
        job = undefined
      }
      emit({ ...event, token })
    })
    worker.on('error', (error) => {
      terminal = true
      job = undefined
      emit({ type: 'error', token, code: codeFor(error, 'ANALYSIS_FAILED') })
    })
    const finished = new Promise((resolve) => worker.once('exit', (code) => {
      if (!terminal) {
        job = undefined
        console.error('[TabSnap] Analysis worker exit', code)
        emit({ type: 'error', token, code: 'ANALYSIS_FAILED' })
      }
      resolve()
    }))
    job = { worker, token, finished }
    return token
  })
  register('job', ({ token, action }) => {
    if (job && job.token === token && ['pause', 'resume', 'cancel'].includes(action)) job.worker.postMessage(action)
  })
  function computeWorker(name, data, success, failure) {
    return runOperation(async (signal) => {
      const worker = new Worker(path.join(workerFolder, name), { workerData: data })
      const stop = () => name === 'analysis-worker.cjs' ? worker.postMessage('cancel') : void worker.terminate()
      signal.addEventListener('abort', stop, { once: true })
      try {
        return await new Promise((resolve, reject) => {
          worker.once('message', (message) => {
            if (success(message)) resolve(message.result)
            else reject(new Error(message.code || message.error || failure))
          })
          worker.once('error', reject)
          worker.once('exit', () => reject(new Error(failure)))
        })
      } finally { signal.removeEventListener('abort', stop) }
    })
  }
  register('detect', ({ id, roi, options, range }) => {
    const session = current(id, true)
    const start = numeric(range?.start ?? 0, 0, session.meta.duration)
    const end = numeric(range?.end ?? session.meta.duration, start, session.meta.duration)
    if (end - start < 0.14) throw new Error('RANGE_SHORT')
    return computeWorker('analysis-worker.cjs', { probe: true, file: session.file, meta: session.meta, roi, tools, start, end,
      settings: extractionOptions(options) }, (message) => message.type === 'detected', 'ANALYSIS_FAILED')
  })
  register('region', ({ id }) => {
    const session = current(id, true)
    return runOperation((signal) => recommend(session.file, session.meta, tools, signal))
  })
  register('prepare', async ({ id, ids, options, overrides = {}, useRestored = true }) => {
    const session = current(id)
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 800) throw new Error('ALIGN_NEED_TWO')
    if (ids.some((id) => !session.sheets.has(id))) throw new Error('SHEET_MISSING')
    const edited = Object.fromEntries(ids.flatMap((id) => {
      if (!Object.hasOwn(overrides, id)) return []
      const override = overrides[id]
      const { width, height } = session.sheets.get(id)
      return [[id, override.split ? { split: true } : {
        dx: numeric(override.dx, -width, width), dy: numeric(override.dy, -height, height), scale: numeric(override.scale, 0.8, 1.2),
      }]]
    }))
    const sheets = ids.map((id) => {
      const sheet = session.sheets.get(id)
      return useRestored && sheet.recovered ? { ...sheet, path: media.get(sheet.recovered).file } : sheet
    })
    const result = await computeWorker('overlap-worker.cjs', { sheets, folder: session.folder,
      options: { ...extractionOptions(options), overrides: edited } }, (message) => message.result, 'ALIGN_FAILED')
    return { ...result, rows: result.rows.map((row) => {
      const existing = session.sheets.get(row.id)
      if (existing) return descriptor(existing)
      const { path: _file, recovered: _recovered, recoveredUrl: _variant, original: _original, ...item } = row
      return publish(session, item)
    }) }
  })
  register('projects', () => projectStore?.list() ?? [])
  register('saveProject', ({ id, key, data }) => {
    const session = current(id)
    if (!projectStore) throw new Error('PROJECT_UNAVAILABLE')
    if (!Array.isArray(data?.sheetIds) || (data.prepared && !Array.isArray(data.prepared.rows))) throw new Error('INVALID_REQUEST')
    const ids = [...new Set([...(data?.sheetIds ?? []), ...(data?.prepared?.rows ?? []).map((row) => row.id)])]
    const items = ids.map((sheet) => session.sheets.get(sheet))
    for (const item of [...items]) {
      const original = session.sheets.get(item?.rootId)
      if (original && !items.includes(original)) items.push(original)
    }
    if (!Array.isArray(data?.sheetIds) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 150 ||
        items.length > 1600 || items.some((item) => !item)) throw new Error('INVALID_REQUEST')
    const clean = {
      ...data, prepared: data.prepared ? { ...data.prepared, rows: data.prepared.rows.map(({ id }) => ({ id })) } : undefined,
    }
    return runOperation(() => projectStore.save(key, clean, session.meta, items, media))
  })
  register('openProject', ({ key }) => {
    if (!projectStore) throw new Error('PROJECT_UNAVAILABLE')
    if (opening || operations.size || job) throw new Error('BUSY')
    opening = true
    return runOperation(async (signal) => {
      const staged = await stage()
      try {
        const record = await projectStore.restore(key, staged.folder)
        staged.meta = record.meta
        const sheets = new Map()
        for (const item of record.items) {
          if (item.recovered) mediaUrl(staged, item.recovered, path.join(staged.folder, item.recovered + '.png'), 'image/png')
          sheets.set(item.id, publish(staged, item))
        }
        const data = record.data
        if (data.prepared) data.prepared.rows = data.prepared.rows.map(({ id }) => sheets.get(id))
        const result = { project: { ...metadata(staged), sheets: data.sheetIds.map((id) => sheets.get(id)),
          roi: data.roi, time: data.time, originals: [...sheets.values()] }, data, saved: record.saved }
        signal.throwIfAborted()
        const previous = project
        project = staged
        if (previous) {
          await removeAssets(previous)
          if (previous.linkedFolder) await rm(previous.linkedFolder, { recursive: true, force: true }).catch(console.error)
        }
        return result
      } catch (error) {
        await removeAssets(staged)
        throw error
      }
    }).finally(() => { opening = false })
  })
  register('deleteProject', ({ key }) => projectStore?.delete(key))
  register('reset', async () => {
    if (opening || operations.size || job) throw new Error('BUSY')
    const previous = project
    project = undefined
    if (previous) {
      await removeAssets(previous)
      if (previous.linkedFolder) await rm(previous.linkedFolder, { recursive: true, force: true }).catch(console.error)
    }
  })
  register('export', async ({ id, ids, options, titleGraphic, graphics, enhancements, useRestored }) => {
    const session = current(id)
    if (!Array.isArray(ids) || !ids.length) throw new Error('PDF_NEED_SCORE')
    const sheets = ids.map((key) => session.sheets.get(key))
    if (sheets.some((item) => !item)) throw new Error('SHEET_MISSING')
    const settings = {
      paper: ['letter', 'custom'].includes(options.paper) ? options.paper : 'a4',
      orientation: options.orientation === 'landscape' ? 'landscape' : 'portrait',
      margin: numeric(options.margin, 5, 35), spacing: numeric(options.spacing, 0, 24), scale: numeric(options.scale, 25, 100),
      title: String(options.title || '').trim().slice(0, 150), numbered: Boolean(options.numbered),
      author: String(options.author || '').trim().slice(0, 150),
      header: String(options.header || '').trim().slice(0, 120),
      footer: String(options.footer || '').trim().slice(0, 120),
      paperWidth: options.paperWidth, paperHeight: options.paperHeight, margins: options.margins, rows: options.rows,
    }
    return runOperation(async (signal) => {
      const destination = await choosePdf(session.folder, settings.title)
      if (!destination) return null
      signal.throwIfAborted()
      const decode = (value) => typeof value === 'string' && value.length < 950000 && value.startsWith('data:image/png;base64,')
        ? Buffer.from(value.slice(22), 'base64') : undefined
      const decoration = { title: decode(graphics?.title || titleGraphic), header: decode(graphics?.header), footer: decode(graphics?.footer) }
      const temp = await mkdtemp(path.join(session.folder, 'render-'))
      try {
        const rendered = []
        const cached = new Map()
        for (const item of sheets) {
          signal.throwIfAborted()
          const source = inputImage(session, item, useRestored)
          const filters = imageFilters(Object.hasOwn(enhancements ?? {}, item.id) ? enhancements[item.id] : undefined)
          const key = source.path + ';' + filters.join(',')
          if (filters.length && !cached.has(key)) {
            const file = path.join(temp, randomUUID() + '.png')
            await processImage(source.path, file, filters, tools, signal)
            cached.set(key, { path: file, format: 'png' })
          }
          rendered.push({ ...item, ...(cached.get(key) ?? source) })
        }
        const pages = await exportPdf(rendered, settings, destination.file, decoration)
        const name = destination.name || path.basename(destination.file)
        if (!destination.download) return { name, pages }
        const key = randomUUID()
        session.exports.push(key)
        await prune(session, session.exports, 3)
        return { name, pages, downloadUrl: mediaUrl(session, key, destination.file, 'application/pdf', name) }
      } finally { await rm(temp, { recursive: true, force: true }).catch(console.error) }
    })
  })

  function close() {
    if (closing) return closing
    for (const controller of operations.keys()) controller.abort()
    job?.worker.postMessage('cancel')
    closing = Promise.allSettled([...operations.values(), job?.finished]).then(async () => {
      media.clear()
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    })
    return closing
  }

  return {
    openVideo, close, media: (id) => media.get(id), commands: [...commands.keys()],
    workspaceFolder: folder,
    savedSource: (id) => rememberSource ? current(id).meta.sourcePath : undefined,
    clearTransient() {
      if (closing || job || operations.size || opening || !project) return Promise.resolve()
      const session = project
      return runOperation(async () => {
        const derivatives = []
        for (const render of session.edits.values()) {
          const item = await render.catch(() => null)
          if (item?.key) derivatives.push(item.key)
        }
        session.edits.clear()
        for (const [id, key] of session.fullFrames) {
          const sheet = session.sheets.get(id)
          if (sheet) { delete sheet.original; delete sheet.originalId }
          derivatives.push(key)
        }
        session.fullFrames.clear()
        await prune(session, derivatives, 0)
      })
    },
    call(name, payload) {
      if (closing) throw new Error('WORKSPACE_CLOSED')
      const action = commands.get(name)
      if (!action) throw new Error('UNAUTHORIZED')
      return action(payload)
    },
  }
}

function pdfName(title, fallback) {
  const safe = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim()
  return (safe || fallback) + '.pdf'
}

module.exports = { createWorkspace, pdfName }
