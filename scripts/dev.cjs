const { createWebBackend } = require('../backend/web.cjs')
const { spawn } = require('node:child_process')

async function isTabSnap(address) {
  try {
    const response = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(800) })
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return false
    const html = await response.text()
    return html.includes('<title>TabSnap</title>') && html.includes('src="/src/main.tsx"')
  } catch {
    return false
  }
}

function openWindowsBrowser(address) {
  if (process.env.BROWSER === 'none') return
  const launcher = spawn('cmd.exe', ['/d', '/c', 'start', '""', address], {
    windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',
  })
  launcher.once('error', () => console.error('Open ' + address + ' in your browser.'))
  launcher.unref()
}

async function start() {
  const port = Number(process.env.TABSNAP_WEB_PORT || 5173)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid TabSnap development port.')
  const address = 'http://127.0.0.1:' + port + '/'
  const open = process.argv.includes('--open')
  if (open && process.platform === 'win32' && await isTabSnap(address)) {
    console.log('TabSnap is already running at ' + address)
    openWindowsBrowser(address)
    return
  }
  const { createServer } = await import('vite')
  const backend = createWebBackend({ port })
  const server = await createServer({
    plugins: [backend.plugin],
    server: { host: '127.0.0.1', port, strictPort: true, open: open && process.platform !== 'win32' },
  })
  let closing = false
  async function close() {
    if (closing) return
    closing = true
    await backend.close()
    server.httpServer?.closeAllConnections()
    await server.close()
  }
  process.once('SIGINT', () => void close())
  process.once('SIGTERM', () => void close())
  try {
    await server.listen()
    server.printUrls()
    if (open && process.platform === 'win32') openWindowsBrowser(address)
  } catch (error) {
    await close()
    throw error
  }
}

start().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
