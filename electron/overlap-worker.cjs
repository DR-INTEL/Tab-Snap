const { parentPort, workerData } = require('node:worker_threads')
const { prepareRows } = require('./overlap.cjs')
const { codeFor } = require('./errors.cjs')

prepareRows(workerData.sheets, workerData.folder, workerData.options)
  .then((result) => parentPort.postMessage({ result }))
  .catch((error) => parentPort.postMessage({ error: codeFor(error, 'ALIGN_FAILED') }))
