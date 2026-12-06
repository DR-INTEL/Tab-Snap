const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { access, copyFile, link, mkdir, readdir, readFile, rename, rm, unlink, writeFile } = require('node:fs/promises')

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const valid = (key) => typeof key === 'string' && uuid.test(key)

async function materialize(source, destination) {
  try { await link(source, destination) }
  catch (error) {
    if (error.code === 'EEXIST') return
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EACCES'].includes(error.code)) throw error
    try { await copyFile(source, destination, require('node:fs').constants.COPYFILE_EXCL) }
    catch (failure) { if (failure.code !== 'EEXIST') throw failure }
  }
}

function createProjectStore(root) {
  const pending = new Map()
  function directory(key) {
    if (!valid(key)) throw new Error('PROJECT_MISSING')
    return path.join(root, key)
  }
  async function read(key) {
    const data = await readFile(path.join(directory(key), 'project.json'), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') throw new Error('PROJECT_MISSING')
      throw error
    })
    const record = JSON.parse(data)
    if (record.version !== 1) throw new Error('PROJECT_VERSION')
    return record
  }
  function queue(key, operation) {
    const task = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(operation)
    pending.set(key, task)
    return task.finally(() => { if (pending.get(key) === task) pending.delete(key) })
  }
  async function list() {
    const items = await readdir(root).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return (await Promise.all(items.filter(valid).map((key) => read(key).then((record) => record.saved).catch(() => null))))
      .filter(Boolean).sort((a, b) => b.modified.localeCompare(a.modified))
  }
  function save(key = randomUUID(), data, meta, items, variants) {
    const folder = directory(key)
    return queue(key, async () => {
      const now = new Date().toISOString()
      const previous = await read(key).catch((error) => { if (error.message !== 'PROJECT_MISSING') throw error })
      const saved = { id: key, name: data.name, created: previous?.saved.created || now, modified: now }
      await mkdir(folder, { recursive: true })
      const keep = new Set()
      for (const item of items) {
        const filename = item.id + '.' + item.format
        keep.add(filename)
        await materialize(item.path, path.join(folder, filename))
        const variant = variants.get(item.recovered)
        if (variant) {
          const name = item.recovered + '.png'
          await materialize(variant.file, path.join(folder, name))
          keep.add(name)
        }
      }
      const temporary = path.join(folder, 'project-' + randomUUID() + '.tmp')
      const record = { version: 1, saved, data, meta,
        items: items.map(({ path: _path, url: _url, recoveredUrl: _recovered, original: _original, originalId: _id, ...item }) => item) }
      try {
        await writeFile(temporary, JSON.stringify(record), { flag: 'wx' })
        await rename(temporary, path.join(folder, 'project.json'))
      } finally { await unlink(temporary).catch(() => {}) }
      for (const file of await readdir(folder)) {
        if (/^[a-f0-9-]+\.(png|jpg)$/i.test(file) && !keep.has(file)) await unlink(path.join(folder, file)).catch(() => {})
      }
      return saved
    })
  }
  function restore(key, destination) {
    return queue(key, async () => {
      const folder = directory(key)
      const record = await read(key)
      for (const item of record.items) {
        if (!valid(item.id) || !['png', 'jpg'].includes(item.format) ||
            (item.recovered && !valid(item.recovered))) throw new Error('PROJECT_VERSION')
        const filenames = [item.id + '.' + item.format, ...(item.recovered ? [item.recovered + '.png'] : [])]
        for (const name of filenames) {
          const source = path.join(folder, name)
          await access(source)
          await materialize(source, path.join(destination, name))
        }
      }
      return record
    })
  }
  return { list, save, restore, delete: (key) => queue(key, () => rm(directory(key), { recursive: true, force: true })) }
}

module.exports = { createProjectStore, materialize }
