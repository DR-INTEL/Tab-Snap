const { parentPort, workerData } = require('node:worker_threads')
const { analyze, detect, preview } = require('./analysis.cjs')
const { codeFor } = require('./errors.cjs')

const controller = new AbortController()
let isPaused = false
parentPort.on('message', (message) => {
  if (message === 'pause') isPaused = true
  if (message === 'resume') isPaused = false
  if (message === 'cancel') controller.abort()
})
const emit = (message) => parentPort.postMessage(message)

const run = workerData.probe
  ? detect(workerData, controller.signal).then((result) => emit({ type: 'detected', result }))
  : workerData.preview
    ? preview(workerData, controller.signal).then((result) => emit({ type: 'preview', result }))
  : analyze(workerData, { emit, paused: () => isPaused, signal: controller.signal }).then(() => emit({ type: 'done' }))
run.catch((error) => emit({ type: controller.signal.aborted ? 'cancelled' : 'error', code: codeFor(error, 'ANALYSIS_FAILED') }))
  .finally(() => parentPort.close())
