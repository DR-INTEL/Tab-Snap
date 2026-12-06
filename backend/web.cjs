const path = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { createWriteStream } = require('node:fs')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { createWorkspace, pdfName } = require('./workspace.cjs')
const { createProjectStore } = require('./projects.cjs')
const { mediaResponse } = require('./media.cjs')
const { VIDEO_TYPES, binaries } = require('../electron/video.cjs')
const { codeFor } = require('../electron/errors.cjs')
const en = require('../shared/en-US.json')
const zh = require('../shared/zh-CN.json')

const maximumUpload = 32 * 1024 ** 3
const maximumJson = 3 * 1024 ** 2
const idleTime = 120_000

function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(value ?? null))
}

async function body(request) {
  if (request.headers['content-type'] !== 'application/json') throw new Error('INVALID_REQUEST')
  if (Number(request.headers['content-length']) > maximumJson) {
    request.resume()
    throw new Error('REQUEST_TOO_LARGE')
  }
  let size = 0
  const chunks = []
  // Keep control commands bounded even when Transfer-Encoding is chunked.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maximumJson) {
      request.resume()
      throw new Error('REQUEST_TOO_LARGE')
    }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }
  catch { throw new Error('INVALID_REQUEST') }
}

function uploadSource(request) {
  if (request.headers['content-type'] !== 'application/octet-stream') throw new Error('INVALID_REQUEST')
  if (Number(request.headers['content-length']) > maximumUpload) throw new Error('UPLOAD_TOO_LARGE')
  let name
  try { name = decodeURIComponent(request.headers['x-tabsnap-filename'] || '') }
  catch { throw new Error('LOCAL_VIDEO') }
  const extension = path.extname(name).slice(1).toLowerCase()
  if (!name || name.length > 255 || /[\x00-\x1f/\\]/.test(name) || !VIDEO_TYPES.includes(extension)) throw new Error('LOCAL_VIDEO')

  return async (folder, signal) => {
    // The displayed name is metadata. The incoming file becomes the project source.
    const file = path.join(folder, 'source.' + extension)
    let size = 0
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length
        if (size > maximumUpload) done(new Error('UPLOAD_TOO_LARGE'))
        else done(null, chunk)
      },
    })
    await pipeline(request, limit, createWriteStream(file, { flags: 'wx' }), { signal })
    if (!size) throw new Error('LOCAL_VIDEO')
    return { file, name }
  }
}

async function sendMedia(response, media) {
  response.writeHead(media.status, Object.fromEntries(media.headers))
  if (media.body) await pipeline(Readable.fromWeb(media.body), response)
  else response.end()
}

function createWebBackend({ port }) {
  const root = path.resolve(__dirname, '..')
  const tools = binaries()
  const projectStore = createProjectStore(path.resolve(process.env.TABSNAP_PROJECT_DIR || path.join(root, '.tabsnap-projects')))
  const sessions = new Map()
  const retired = new Set()
  let stopping = false

  function retire(token, session) {
    sessions.delete(token)
    clearTimeout(session.timer)
    for (const subscriber of session.subscribers) subscriber.end()
    const cleanup = session.workspace.then((workspace) => workspace.close()).catch(console.error)
    retired.add(cleanup)
    void cleanup.finally(() => retired.delete(cleanup))
    return cleanup
  }

  function expire(token, session) {
    clearTimeout(session.timer)
    if (!session.subscribers.size && sessions.has(token)) {
      session.timer = setTimeout(() => void retire(token, session), idleTime).unref()
    }
  }

  async function startSession(response) {
    if (sessions.size >= 8) return json(response, { code: 'TOO_MANY_SESSIONS' }, 503)
    const token = randomUUID()
    const base = '/api/session/' + token
    const session = { subscribers: new Set(), history: [], sequence: 0, language: 'en-US' }
    const workspace = createWorkspace({
      tools, temp: tmpdir(), projectStore, demoFile: path.join(root, 'fixtures', 'Fingerstyle Study.mp4'),
      mediaAddress: (id) => base + '/media/' + id,
      emit(event) {
        const sequence = ++session.sequence
        const packet = 'id: ' + sequence + '\ndata: ' + JSON.stringify(event) + '\n\n'
        session.history.push({ sequence, packet })
        if (session.history.length > 512) session.history.shift()
        for (const subscriber of session.subscribers) {
          if (subscriber.destroyed || subscriber.writableEnded) continue
          if (subscriber.writableLength > 512 * 1024) subscriber.destroy()
          else subscriber.write(packet)
        }
      },
      choosePdf(folder, title) {
        const strings = session.language === 'zh-CN' ? zh : en
        return { file: path.join(folder, randomUUID() + '.pdf'), name: pdfName(title, strings.nativeScore), download: true }
      },
    })
    session.workspace = workspace
    sessions.set(token, session)
    expire(token, session)
    try {
      await workspace
      if (!response.destroyed) json(response, { token }, 201)
      else await retire(token, session)
    } catch (error) {
      sessions.delete(token)
      clearTimeout(session.timer)
      throw error
    }
  }

  function subscribe(request, response, token, session) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform' })
    response.write(': connected\n\n')
    session.subscribers.add(response)
    expire(token, session)
    const last = Number(request.headers['last-event-id'] || 0)
    for (const { sequence, packet } of session.history) {
      if (sequence > last) response.write(packet)
    }
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 15_000).unref()
    response.once('close', () => {
      clearInterval(heartbeat)
      session.subscribers.delete(response)
      expire(token, session)
    })
  }

  async function route(request, response, origin) {
    const pathname = new URL(request.url, origin).pathname
    if (stopping) return json(response, { code: 'WORKSPACE_CLOSED' }, 503)
    const method = request.method
    const readable = method === 'GET' || method === 'HEAD'
    const site = request.headers['sec-fetch-site']
    if ((site && site !== 'same-origin' && site !== 'none') ||
        (request.headers.origin && request.headers.origin !== origin) ||
        (!readable && request.headers.origin !== origin)) {
      return json(response, { code: 'UNAUTHORIZED' }, 403)
    }

    if (pathname === '/api/session' && method === 'POST') return startSession(response)
    const match = /^\/api\/session\/([\w-]+)\/(\w+)(?:\/([\w-]+))?$/.exec(pathname)
    if (!match) return json(response, { code: 'INVALID_REQUEST' }, 404)
    const [, token, action, asset] = match
    const session = sessions.get(token)
    if (!session) return json(response, { code: 'WORKSPACE_CLOSED' }, 404)
    expire(token, session)
    const workspace = await session.workspace

    if (action === 'media' && asset) return sendMedia(response, await mediaResponse(workspace.media(asset), method, request.headers.range))
    if (asset) return json(response, { code: 'INVALID_REQUEST' }, 404)
    if (action === 'events' && method === 'GET') return subscribe(request, response, token, session)
    if (method !== 'POST') return json(response, { code: 'INVALID_REQUEST' }, 405)
    if (action === 'close') {
      request.resume()
      void retire(token, session)
      return json(response, null)
    }

    try {
      if (action === 'import' || action === 'relink') {
        const controller = new AbortController()
        const cancel = () => { if (!response.writableEnded) controller.abort() }
        response.once('close', cancel)
        try { return json(response, await workspace.openVideo(uploadSource(request), { relink: action === 'relink', signal: controller.signal })) }
        finally { response.removeListener('close', cancel); request.resume() }
      }
      const payload = await body(request)
      if (action === 'language') {
        session.language = payload === 'zh-CN' ? 'zh-CN' : 'en-US'
        return json(response, null)
      }
      if (!workspace.commands.includes(action)) return json(response, { code: 'INVALID_REQUEST' }, 404)
      return json(response, await workspace.call(action, payload))
    } catch (error) {
      const fallback = { import: 'VIDEO_FAILED', relink: 'VIDEO_FAILED', proxy: 'VIDEO_FAILED', export: 'PDF_FAILED' }[action]
      const code = codeFor(error, fallback)
      const status = ['UPLOAD_TOO_LARGE', 'REQUEST_TOO_LARGE'].includes(code) ? 413 : 400
      if (!response.destroyed && !response.headersSent) json(response, { code }, status)
    }
  }

  return {
    plugin: {
      name: 'tabsnap-local-backend',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const host = request.headers.host
          if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) {
            return json(response, { code: 'UNAUTHORIZED' }, 403)
          }
          response.setHeader('Referrer-Policy', 'no-referrer')
          response.setHeader('X-Frame-Options', 'DENY')
          if (!request.url.startsWith('/api/')) return next()
          response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
          response.setHeader('X-Content-Type-Options', 'nosniff')
          void route(request, response, 'http://' + host).catch((error) => {
            if (response.destroyed) return
            if (!response.headersSent) json(response, { code: codeFor(error) }, 500)
            else response.destroy()
          })
        })
      },
    },
    async close() {
      stopping = true
      for (const [token, session] of sessions) retire(token, session)
      await Promise.allSettled(retired)
    },
  }
}

module.exports = { createWebBackend }
