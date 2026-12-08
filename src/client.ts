import type { Progress, Project, TabSnapClient } from './types'

export const desktop = window.tabSnap

function browserClient(): TabSnapClient {
  let session: Promise<string> | undefined
  let address: string | undefined
  let stream: EventSource | undefined
  let ending = false
  const listeners = new Set<(event: Progress) => void>()

  async function read<T>(url: string, options?: RequestInit): Promise<T> {
    let response: Response
    try { response = await fetch(url, options) }
    catch { throw new Error('TABSNAP:LOCAL_API_OFFLINE') }
    const data = await response.json().catch(() => null)
    if (!response.ok || (data === null && response.headers.get('content-type')?.includes('application/json') !== true)) {
      throw new Error('TABSNAP:' + (data?.code || 'LOCAL_API_OFFLINE'))
    }
    return data as T
  }

  const dispatch = (event: Progress) => { for (const listener of listeners) listener(event) }

  function connect() {
    if (!session) {
      session = read<{ token: string }>('/api/session', { method: 'POST' }).then(({ token }) => {
        address = '/api/session/' + token
        if (ending) {
          navigator.sendBeacon(address + '/close')
          throw new Error('TABSNAP:WORKSPACE_CLOSED')
        }
        stream = new EventSource(address + '/events')
        stream.onmessage = (event) => dispatch(JSON.parse(event.data) as Progress)
        return address
      }).catch((error) => {
        session = undefined
        throw error
      })
    }
    return session
  }

  async function command<T>(action: string, payload: unknown = {}): Promise<T> {
    const base = await connect()
    return read<T>(base + '/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    })
  }

  function pickFile() {
    return new Promise<File | null>((resolve) => {
      const field = document.createElement('input')
      field.type = 'file'
      field.accept = '.mp4,.mkv,.mov,.avi,.webm,.m4v,.mpg,.mpeg,video/*'
      field.hidden = true
      document.body.append(field)
      function finish(file: File | null) { field.remove(); resolve(file) }
      field.addEventListener('change', () => finish(field.files?.[0] ?? null), { once: true })
      field.addEventListener('cancel', () => finish(null), { once: true })
      field.click()
    })
  }

  async function upload(file: File, action = 'import') {
    const base = await connect()
    dispatch({ type: 'opening', code: 'browserImporting' })
    return new Promise<Project>((resolve, reject) => {
      const request = new XMLHttpRequest()
      request.open('POST', base + '/' + action)
      request.setRequestHeader('Content-Type', 'application/octet-stream')
      request.setRequestHeader('X-TabSnap-Filename', encodeURIComponent(file.name))
      request.responseType = 'json'
      request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
        if (lengthComputable && total) dispatch({ type: 'opening', code: 'browserImporting', percent: Math.min(100, Math.round(100 * loaded / total)) })
      }
      request.onload = () => responseOk()
      request.onerror = () => reject(new Error('TABSNAP:LOCAL_API_OFFLINE'))
      function responseOk() {
        if (request.status >= 200 && request.status < 300 && request.response) resolve(request.response)
        else reject(new Error('TABSNAP:' + (request.response?.code || 'VIDEO_FAILED')))
      }
      request.send(file)
    })
  }

  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return
    ending = true
    stream?.close()
    if (address) navigator.sendBeacon(address + '/close')
  })

  return {
    async pick() { const file = await pickFile(); return file ? upload(file) : null },
    drop: (file) => upload(file),
    relink: (file) => file ? upload(file, 'relink') : Promise.resolve(null),
    demo: () => command('demo'),
    proxy: (payload) => command('proxy', payload),
    step: (payload) => command('step', payload),
    capture: (payload) => command('capture', payload),
    recrop: (payload) => command('recrop', payload),
    original: (payload) => command('original', payload),
    discard: (payload) => command('discard', payload),
    retain: (payload) => command('retain', payload),
    analyze: (payload) => command('analyze', payload),
    detect: (payload) => command('detect', payload),
    scorePreview: (payload) => command('scorePreview', payload),
    region: (payload) => command('region', payload),
    duplicate: (payload) => command('duplicate', payload),
    imageCrop: (payload) => command('imageCrop', payload),
    enhance: (payload) => command('enhance', payload),
    applyEnhancement: (payload) => command('applyEnhancement', payload),
    saveProject: (payload) => command('saveProject', payload),
    projects: () => command('projects'),
    openProject: (payload) => command('openProject', payload),
    deleteProject: (payload) => command('deleteProject', payload),
    reset: () => command('reset'),
    job: (payload) => command('job', payload),
    prepare: (payload) => command('prepare', payload),
    language: (payload) => command('language', payload),
    async exportPdf(payload) {
      const result = await command<{ name: string; pages: number; downloadUrl: string }>('export', payload)
      const link = document.createElement('a')
      link.href = result.downloadUrl
      link.download = result.name
      document.body.append(link)
      link.click()
      link.remove()
      return result
    },
    onProgress(callback) {
      listeners.add(callback)
      // A user action creates the workspace. The server replays events sent before SSE connects.
      return () => { listeners.delete(callback) }
    },
  }
}

export const client: TabSnapClient = desktop ?? browserClient()
