const path = require('node:path')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { prepareRows } = require('../electron/overlap.cjs')

async function main() {
  const source = path.resolve(process.argv[2])
  const folder = path.resolve(process.argv[3])
  const exclude = new Set(process.argv.slice(4).map(Number))
  await mkdir(folder, { recursive: true })
  const input = JSON.parse(await readFile(path.join(source, 'result.json')))
    .filter((sheet) => !exclude.has(sheet.time))
    .map((sheet) => ({ ...sheet, path: path.join(source, sheet.id + '.' + sheet.format) }))
  const result = await prepareRows(input, folder)
  await writeFile(path.join(folder, 'result.json'), JSON.stringify(result.rows, null, 2))
  await writeFile(path.join(folder, 'join-report.json'), JSON.stringify(result.joins, null, 2))
  console.log({ input: input.length, rows: result.rows.length, uncertain: result.uncertain,
    breaks: result.joins.filter(({ type }) => type !== 'join') })
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
