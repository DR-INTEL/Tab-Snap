function codeFor(error, fallback = 'UNEXPECTED') {
  const message = String(error?.message || error || '')
  if (/^[A-Z][A-Z_]+$/.test(message)) return message
  if (['ENOENT', 'EACCES', 'EPERM', 'ENOSPC'].includes(error?.code)) return error.code
  console.error('[TabSnap]', message)
  return fallback
}

module.exports = { codeFor }
