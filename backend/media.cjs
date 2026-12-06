const { createReadStream } = require('node:fs')
const { stat } = require('node:fs/promises')
const { Readable } = require('node:stream')

async function mediaResponse(entry, method, range) {
  if (!['GET', 'HEAD'].includes(method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  const source = entry && await stat(entry.file).catch(() => null)
  if (!source?.isFile() || !source.size) return new Response(null, { status: 404 })
  const size = source.size
  const headers = new Headers({ 'Content-Type': entry.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' })
  if (entry.filename) {
    const encoded = encodeURIComponent(entry.filename.toWellFormed())
      .replace(/['()*]/g, (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase())
    headers.set('Content-Disposition', "attachment; filename=TabSnap.pdf; filename*=UTF-8''" + encoded)
  }

  let start = 0
  let end = size - 1
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) start = size
    else if (!match[1]) start = Math.max(0, size - Number(match[2]))
    else {
      start = Number(match[1])
      if (match[2]) end = Math.min(end, Number(match[2]))
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  headers.set('Content-Length', String(end - start + 1))
  const body = method === 'HEAD' ? null : Readable.toWeb(createReadStream(entry.file, { start, end }))
  return new Response(body, { status: range ? 206 : 200, headers })
}

module.exports = { mediaResponse }
