const path = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const { performance } = require('node:perf_hooks')
const { probe, binaries } = require('../electron/video.cjs')
const { analyze } = require('../electron/analysis.cjs')
const settings = require('../shared/defaults.json').extraction

async function main() {
  const file = path.resolve(process.argv[2] || 'fixtures/Fingerstyle Study.mp4')
  const folder = path.resolve(process.argv[4] || 'tmp/analysis')
  await mkdir(folder, { recursive: true })
  const tools = binaries()
  const meta = await probe(file, tools)
  const sheets = []
  const roi = process.argv[5] ? JSON.parse(process.argv[5]) : { x: 0.035, y: 0.645, w: 0.93, h: 0.314 }
  const end = Number(process.argv[3]) || meta.duration
  const before = performance.now()
  const result = await analyze({ file, meta, folder, tools, settings, roi, start: 0, end }, {
    signal: AbortSignal.timeout(150000), paused: () => false,
    emit(event) { if (event.type === 'sheet') sheets.push(event.sheet) },
  })
  const report = { duration: meta.duration, width: meta.width, height: meta.height, seconds: (performance.now() - before) / 1000, ...result, times: sheets.map((sheet) => sheet.time) }
  await writeFile(path.join(folder, 'result.json'), JSON.stringify(sheets, null, 2))
  await writeFile(path.join(folder, 'stats.json'), JSON.stringify(report, null, 2))
  console.log(report)
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
