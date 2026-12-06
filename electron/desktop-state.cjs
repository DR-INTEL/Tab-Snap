const path = require('node:path')
const { mkdirSync, readFileSync, writeFileSync, renameSync } = require('node:fs')
const { readdir, rm, stat } = require('node:fs/promises')

function readSettings(root) {
  mkdirSync(root, { recursive: true })
  const file = path.join(root, 'desktop.json')
  let settings = {}
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) settings = value
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[TabSnap] Could not load desktop settings', error.message)
  }
  return {
    settings,
    save(changes) {
      Object.assign(settings, changes)
      const pending = file + '.tmp'
      try {
        writeFileSync(pending, JSON.stringify(settings, null, 2))
        renameSync(pending, file)
      } catch (error) { console.error('[TabSnap] Could not save desktop settings', error.message) }
    },
  }
}

function windowBounds(screen, previous) {
  const valid = previous && ['x', 'y', 'width', 'height'].every((key) => Number.isInteger(previous[key])) &&
    previous.width > 0 && previous.height > 0
  const { workArea } = valid ? screen.getDisplayMatching(previous) : screen.getPrimaryDisplay()
  const minWidth = Math.min(920, workArea.width)
  const minHeight = Math.min(620, workArea.height)
  const width = Math.max(minWidth, Math.min(workArea.width, valid ? previous.width : 1512))
  const height = Math.max(minHeight, Math.min(workArea.height, valid ? previous.height : 960))
  const x = valid ? Math.max(workArea.x, Math.min(previous.x, workArea.x + workArea.width - width)) : workArea.x + Math.round((workArea.width - width) / 2)
  const y = valid ? Math.max(workArea.y, Math.min(previous.y, workArea.y + workArea.height - height)) : workArea.y + Math.round((workArea.height - height) / 2)
  return { x, y, width, height, minWidth, minHeight }
}

async function directoryBytes(directory) {
  let bytes = 0
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const item = path.join(directory, entry.name)
    if (entry.isDirectory()) bytes += await directoryBytes(item)
    else if (entry.isFile()) bytes += (await stat(item).catch(() => null))?.size ?? 0
  }
  return bytes
}

async function pruneWorkspaces(root, active, olderThan = Infinity) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^tabsnap-[a-z0-9]{6}$/i.test(entry.name)) continue
    const directory = path.join(root, entry.name)
    if (directory === active) continue
    const info = await stat(directory).catch(() => null)
    if (info && info.mtimeMs < olderThan) {
      await rm(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 80 }).catch(console.error)
    }
  }
}

module.exports = { readSettings, windowBounds, directoryBytes, pruneWorkspaces }
