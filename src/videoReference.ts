type VideoHandle = FileSystemFileHandle & { queryPermission(): Promise<PermissionState> }
const picker = (window as Window & { showOpenFilePicker?: (options: unknown) => Promise<VideoHandle[]> }).showOpenFilePicker
export const canRememberVideo = Boolean(picker && window.indexedDB)

export async function chooseVideoReference(description: string) {
  return (await picker?.call(window, {
    types: [{ description, accept: { 'video/*': ['.mp4', '.mkv', '.mov', '.avi', '.webm', '.m4v', '.mpg', '.mpeg'] } }],
    multiple: false,
  }))?.[0]
}

async function handles<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('tabsnap-video-references', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('files')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('files', mode)
      const request = action(transaction.objectStore('files'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  } finally { db.close() }
}

export function rememberVideo(key: string, handle: FileSystemFileHandle) {
  return handles('readwrite', (store) => store.put(handle, key))
}

export function forgetVideo(key: string) { return handles('readwrite', (store) => store.delete(key)) }

export async function existingVideoReference(key: string): Promise<VideoHandle | undefined> {
  if (!canRememberVideo) return undefined
  const handle = await handles<VideoHandle | undefined>('readonly', (store) => store.get(key))
  if (await handle?.queryPermission() === 'granted') return handle
}
