const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, screen } = require('electron')
const { existsSync } = require('node:fs')
const { mkdir, readFile } = require('node:fs/promises')
const { performance } = require('node:perf_hooks')
const { pathToFileURL } = require('node:url')
const path = require('node:path')
const { VIDEO_TYPES, binaries, readOutput } = require('./video.cjs')
const { codeFor } = require('./errors.cjs')
const { readSettings, windowBounds, directoryBytes, pruneWorkspaces } = require('./desktop-state.cjs')
const { createWorkspace, pdfName } = require('../backend/workspace.cjs')
const { createProjectStore } = require('../backend/projects.cjs')
const { mediaResponse } = require('../backend/media.cjs')
const en = require('../shared/en-US.json')
const zh = require('../shared/zh-CN.json')

const root = path.resolve(__dirname, '..')
const appURL = 'tabsnap://app/'
const testProfile = process.env.TABSNAP_TEST_ROOT
const launchTime = performance.now()
const demoFile = app.isPackaged ? undefined : path.join(root, 'fixtures', 'Fingerstyle Study.mp4')
const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' tabsnap: data: blob:; media-src tabsnap: blob:; connect-src 'self' tabsnap:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
let window
let workspace
let config
let cacheRoot
let rendererReady = false
let allowQuit = false
let closing = false
let closed = false
let language = 'en-US'
let bootMilliseconds
const nativeText = (key) => (language === 'zh-CN' ? zh : en)[key] ?? en[key]

app.setName('TabSnap')
if (testProfile && path.isAbsolute(testProfile)) app.setPath('userData', path.resolve(testProfile))

protocol.registerSchemesAsPrivileged([{
  scheme: 'tabsnap', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}])

async function serve(request) {
  const url = new URL(request.url)
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
  if (url.hostname === 'media' && /^\/[0-9a-f-]{36}$/i.test(url.pathname)) {
    return mediaResponse(workspace.media(url.pathname.slice(1)), request.method, request.headers.get('range'))
  }
  if (url.hostname !== 'app') return new Response(null, { status: 404 })
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
  if (!/^(index\.html|tabsnap\.png|assets\/[\w.-]+\.(js|css|png|woff2))$/.test(name)) return new Response(null, { status: 404 })
  try {
    const response = await net.fetch(pathToFileURL(path.join(root, 'dist', name)).href, { method: request.method })
    response.headers.set('Content-Security-Policy', policy)
    response.headers.set('X-Content-Type-Options', 'nosniff')
    response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  } catch {
    return new Response(null, { status: 404 })
  }
}

function sendAction(action) {
  if (rendererReady && window && !window.isDestroyed()) window.webContents.send('tabsnap:action', action)
}

function refreshMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: nativeText('nativeFileMenu'), submenu: [
      { label: nativeText('open'), accelerator: 'CmdOrCtrl+O', click: () => sendAction('open') },
      { label: nativeText('projects'), accelerator: 'CmdOrCtrl+Shift+O', click: () => sendAction('projects') },
      { label: nativeText('saveProject'), accelerator: 'CmdOrCtrl+S', click: () => sendAction('save') },
      { label: nativeText('export'), accelerator: 'CmdOrCtrl+E', click: () => sendAction('pdf') },
      { type: 'separator' },
      { label: nativeText('exitApp'), click: () => window?.close() },
    ] },
    { label: nativeText('nativeEditMenu'), submenu: [
      { role: 'cut', label: nativeText('nativeCut') }, { role: 'copy', label: nativeText('nativeCopy') },
      { role: 'paste', label: nativeText('nativePaste') }, { role: 'selectAll', label: nativeText('selectAll') },
    ] },
    { label: nativeText('nativeHelpMenu'), submenu: [
      { label: nativeText('preferences'), accelerator: 'CmdOrCtrl+,', click: () => sendAction('preferences') },
      { label: nativeText('aboutApp'), click: () => sendAction('about') },
    ] },
  ]))
}

function localVideo(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /^[\\/]{2}/.test(file) ||
      !VIDEO_TYPES.includes(path.extname(file).slice(1).toLowerCase())) throw new Error('LOCAL_VIDEO')
  return path.normalize(file)
}

async function pickVideo(relink) {
  const result = await dialog.showOpenDialog(window, {
    title: nativeText(relink ? 'relinkVideo' : 'open'), properties: ['openFile'],
    filters: [{ name: nativeText('nativeVideo'), extensions: VIDEO_TYPES }],
  })
  return result.canceled ? null : workspace.openVideo(localVideo(result.filePaths[0]), { relink })
}

async function choosePdf(_folder, title) {
  const result = await dialog.showSaveDialog(window, {
    title: nativeText('export'), defaultPath: pdfName(title, nativeText('nativeScore')),
    filters: [{ name: nativeText('nativePdf'), extensions: ['pdf'] }],
  })
  if (result.canceled || !result.filePath) return null
  const file = /\.pdf$/i.test(result.filePath) ? result.filePath : result.filePath + '.pdf'
  if (file !== result.filePath && existsSync(file)) {
    const answer = await dialog.showMessageBox(window, { type: 'question', message: nativeText('replacePdf'),
      detail: path.basename(file), buttons: [nativeText('cancel'), nativeText('replaceFile')], defaultId: 0, cancelId: 0 })
    if (answer.response !== 1) return null
  }
  return { file }
}

function configureIpc() {
  const register = (channel, handler) => {
    ipcMain.handle('tabsnap:' + channel, async (event, payload) => {
      const frame = event.senderFrame
      if (!frame || frame.parent || frame.url !== appURL || event.sender !== window?.webContents || closing) {
        throw new Error('TABSNAP:UNAUTHORIZED')
      }
      try { return await handler(payload) }
      catch (error) {
        const fallback = { pick: 'VIDEO_FAILED', drop: 'VIDEO_FAILED', relink: 'VIDEO_FAILED', demo: 'VIDEO_FAILED',
          proxy: 'VIDEO_FAILED', export: 'PDF_FAILED' }[channel]
        throw new Error('TABSNAP:' + codeFor(error, fallback))
      }
    })
  }

  for (const command of workspace.commands) {
    if (command !== 'openProject') register(command, (payload) => workspace.call(command, payload))
  }
  register('openProject', async (payload) => {
    const restored = await workspace.call('openProject', payload)
    const source = workspace.savedSource(restored.project.id)
    if (source) {
      try {
        const linked = await workspace.openVideo(localVideo(source), { relink: true })
        Object.assign(restored.project, { videoUrl: linked.videoUrl, thumbnail: linked.thumbnail })
      } catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code) && error.message !== 'VIDEO_MISMATCH') console.error('[TabSnap] Video relink', error.message)
      }
    }
    return restored
  })
  register('language', (value) => {
    if (!['zh-CN', 'en-US'].includes(value)) throw new Error('INVALID_REQUEST')
    if (language !== value || config.settings.language !== value) {
      language = value
      config.save({ language })
      refreshMenu()
    }
  })
  register('pick', () => pickVideo(false))
  register('relink', () => pickVideo(true))
  register('drop', (file) => workspace.openVideo(localVideo(file)))
  register('system', () => ({ version: app.getVersion(), sample: Boolean(demoFile), language, bootMilliseconds }))
  register('cache', async (action) => {
    if (!['status', 'clear'].includes(action)) throw new Error('INVALID_REQUEST')
    if (action === 'clear') {
      await workspace.clearTransient()
      await pruneWorkspaces(cacheRoot, workspace.workspaceFolder)
    }
    return { bytes: await directoryBytes(cacheRoot) }
  })
  register('licenses', () => readFile(app.isPackaged ? path.join(process.resourcesPath, 'licenses', 'THIRD-PARTY-NOTICES.md') :
    path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8'))
  register('window', (action) => {
    if (action === 'minimize') window.minimize()
    else if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize()
    else if (action === 'close') window.close()
    else if (action === 'quit') { allowQuit = true; app.quit() }
    else throw new Error('INVALID_REQUEST')
  })
}

async function startup() {
  config = readSettings(app.getPath('userData'))
  language = ['en-US', 'zh-CN'].includes(config.settings.language) ? config.settings.language :
    app.getLocale().toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
  const tools = binaries(app.isPackaged ? process.resourcesPath : null)
  try {
    await Promise.all(Object.values(tools).map((binary) => readOutput(binary, ['-version'], AbortSignal.timeout(6000))))
  } catch (error) {
    console.error('[TabSnap] Video dependencies:', error.message)
    throw new Error('DECODER_MISSING')
  }
  cacheRoot = path.join(app.getPath('userData'), 'workspaces')
  await mkdir(cacheRoot, { recursive: true })
  await pruneWorkspaces(cacheRoot, null, Date.now() - 24 * 60 * 60 * 1000)
  workspace = await createWorkspace({
    temp: cacheRoot, tools, demoFile, rememberSource: true,
    projectStore: createProjectStore(path.join(app.getPath('userData'), 'projects')),
    mediaAddress: (id) => 'tabsnap://media/' + id,
    emit(event) {
      if (window && !window.isDestroyed()) window.webContents.send('tabsnap:progress', event)
    },
    choosePdf,
  })
  protocol.handle('tabsnap', serve)
  configureIpc()
  refreshMenu()
  window = new BrowserWindow({
    ...windowBounds(screen, config.settings.bounds),
    title: 'TabSnap', icon: path.join(root, 'dist', 'tabsnap.png'), autoHideMenuBar: true,
    show: false, frame: false, backgroundColor: '#101217',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  const { webContents } = window
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  webContents.on('will-attach-webview', (event) => event.preventDefault())
  webContents.session.setPermissionRequestHandler((_content, _permission, callback) => callback(false))
  webContents.session.setPermissionCheckHandler(() => false)
  webContents.on('render-process-gone', () => { rendererReady = false })
  window.on('close', (event) => {
    if (!allowQuit && rendererReady) {
      event.preventDefault()
      sendAction('close')
      return
    }
    config.save({ bounds: window.getNormalBounds(), maximized: window.isMaximized() })
  })
  // Windows shutdown can bypass a normal app quit.
  window.on('session-end', () => { allowQuit = true; void workspace.close().catch(console.error) })
  window.once('ready-to-show', () => {
    bootMilliseconds = performance.now() - launchTime
    if (config.settings.maximized) window.maximize()
    if (!testProfile) window.show()
  })
  await window.loadURL(appURL)
  rendererReady = true
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })
  app.whenReady().then(startup).catch((error) => {
    console.error(error)
    dialog.showErrorBox(nativeText('nativeStartError'), nativeText('error.' + codeFor(error)) ?? nativeText('error.UNEXPECTED'))
    allowQuit = true
    app.quit()
  })
}

app.on('window-all-closed', () => app.quit())
app.on('before-quit', (event) => {
  if (!workspace || closed) return
  event.preventDefault()
  if (!allowQuit && rendererReady && window && !window.isDestroyed()) {
    window.close()
    return
  }
  if (closing) return
  closing = true
  void workspace.close().catch(console.error).finally(() => {
    closed = true
    app.quit()
  })
})
