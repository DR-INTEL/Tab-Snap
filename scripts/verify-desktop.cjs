const assert = require('node:assert/strict')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { execFileSync } = require('node:child_process')
const { mkdir, mkdtemp, readFile, readdir, copyFile, rename, writeFile } = require('node:fs/promises')
const { performance } = require('node:perf_hooks')
const { _electron: electron } = require('playwright-core')
const { PDFDocument, PDFArray, decodePDFRawStream } = require('pdf-lib')
const { runWorkflow, sha } = require('./verify-workflow.cjs')
const { version } = require('../package.json')

const root = path.join(__dirname, '..')
const evidence = path.join(root, 'output', 'phase5-validation')
const buttons = (page) => (name) => page.getByRole('button', { name, exact: true })
const appDir = path.join(root, 'release', 'desktop', 'v' + version)
const source = path.resolve(process.argv[2] || path.join(root, '花之舞.mkv'))
const output = path.resolve(process.argv[3] || path.join(root, 'output', '花之舞_Phase5.pdf'))
const windows = process.env.SystemRoot || 'C:\\Windows'
const preserved = ['output/花之舞.pdf', 'output/花之舞_Phase3.pdf', 'output/花之舞_Web.pdf',
  'output/花之舞_Phase4.pdf', 'release/win-unpacked/TabSnap.exe']

async function awaitExit(process) {
  if (process.exitCode !== null || process.signalCode) return
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Electron did not exit')), 12500)
    process.once('exit', () => { clearTimeout(timeout); resolve() })
  })
}

async function verifyPlacement(page, firstPdfPage) {
  const paper = page.locator('.pdf-stage .paper').first()
  const preview = await paper.locator('.paper-row').evaluateAll((rows) => rows.map((row) => {
    const width = parseFloat(row.parentElement.style.width)
    const height = parseFloat(row.parentElement.style.height)
    return [parseFloat(row.style.left) / width, parseFloat(row.style.top) / height,
      parseFloat(row.style.width) / width, parseFloat(row.style.height) / height]
  }))
  const { width, height } = firstPdfPage.getSize()
  const contents = firstPdfPage.node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray().map((value) => firstPdfPage.doc.context.lookup(value)) : [contents]
  const operators = streams.map((value) => Buffer.from(decodePDFRawStream(value).decode()).toString()).join('\n')
  const images = [...operators.matchAll(/q\s+1 0 0 1 ([\d.]+) ([\d.]+) cm\s+1 0 0 1 0 0 cm\s+([\d.]+) 0 0 ([\d.]+) 0 0 cm\s+1 0 0 1 0 0 cm\s*\/[^\s]+ Do/g)]
    .slice(1).map((match) => match.slice(1).map(Number))
  assert.equal(preview.length, images.length)
  for (const [index, [x, y, w, h]] of images.entries()) {
    const actual = [x / width, (height - y - h) / height, w / width, h / height]
    actual.forEach((value, indexInRow) => assert(Math.abs(value - preview[index][indexInRow]) < 0.00003))
  }
  return preview.length
}

async function installTestDialogs(app, input, destination) {
  await app.evaluate(({ dialog, BrowserWindow }, { input, destination }) => {
    globalThis.testFilePaths = { input, destination, calls: [] }
    dialog.showOpenDialog = async (_window, options) => {
      const state = globalThis.testFilePaths
      state.calls.push({ action: 'open', title: options.title, extensions: options.filters[0].extensions })
      return { canceled: false, filePaths: [state.input] }
    }
    dialog.showSaveDialog = async (_window, options) => {
      const state = globalThis.testFilePaths
      state.calls.push({ action: 'save', title: options.title, defaultPath: options.defaultPath })
      return { canceled: false, filePath: state.destination }
    }
    BrowserWindow.getAllWindows()[0].showInactive()
  }, { input, destination })
}

function setDestination(app, destination) {
  return app.evaluate((_electron, file) => { globalThis.testFilePaths.destination = file }, destination)
}

async function verifyEditing(page, { button, sheets, times, shortTimes }) {
  await button('捕捉当前帧').click()
  await page.waitForFunction((n) => document.querySelectorAll('.sheet-card').length === n, shortTimes.length + 1)
  await sheets().last().getByRole('button', { name: /片段.*的操作/ }).click()
  await button('在视频中重新裁剪').click()
  await button('应用裁剪').click()
  await page.locator('.recrop-bar').waitFor({ state: 'detached' })
  await sheets().last().getByRole('button', { name: /片段.*的操作/ }).click()
  await button('删除片段').click()
  assert.deepEqual(await times(), shortTimes)

  await button('编辑').click()
  await sheets().first().dragTo(sheets().nth(1))
  assert.equal((await times())[0], shortTimes[1])
  await button('撤销').click()
  assert.deepEqual(await times(), shortTimes)
  for (const index of [1, 2]) await sheets().nth(index).getByRole('checkbox').check()
  await button('删除选中的乐谱').click()
  assert.equal(await sheets().count(), shortTimes.length - 2)
  await button('撤销').click()
  await button('重做').click()
  assert.equal(await sheets().count(), shortTimes.length - 2)
  await button('撤销').click()
  assert.deepEqual(await times(), shortTimes)

  await sheets().first().getByRole('button', { name: /查看片段.*的原始裁剪/ }).click()
  await button('裁剪图片').click()
  await page.getByRole('spinbutton', { name: '底部' }).fill('3')
  await button('应用裁剪').click()
  await button('恢复原始片段').click()
  await button('图像增强').click()
  await page.getByRole('combobox', { name: '图像预设' }).selectOption('print')
  await page.getByRole('switch', { name: '与原图对比' }).check()
  await page.waitForFunction(() => document.querySelector('[data-enhancement="ready"]')?.naturalWidth > 0)
  await page.screenshot({ path: path.join(evidence, 'print-comparison-zh-CN.png'), scale: 'css' })
  await button('应用到此片段').click()
  await button('撤销').click()
  await button('乐谱提取').click()
}

async function main() {
  if (preserved.some((file) => path.join(root, file).toLowerCase() === output.toLowerCase())) throw new Error('Choose a new test PDF path.')
  const baselines = Object.fromEntries(await Promise.all(preserved.map(async (file) => [file, await sha(path.join(root, file)).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })])))
  const sourceHash = await sha(source)
  await mkdir(evidence, { recursive: true })
  const outside = await mkdtemp(path.join(tmpdir(), 'TabSnap RC 验收 '))
  const program = path.join(outside, '解压后的 TabSnap')
  const profile = path.join(outside, '测试用户数据')
  const media = path.join(outside, '测试媒体')
  await Promise.all([program, profile, media].map((folder) => mkdir(folder)))
  const archive = path.join(appDir, 'TabSnap-v' + version + '-win-x64.zip')
  execFileSync(path.join(windows, 'System32', 'tar.exe'), ['-xf', archive, '-C', program], { windowsHide: true })
  const executablePath = path.join(program, 'TabSnap.exe')
  assert.equal(await sha(executablePath), await sha(path.join(appDir, 'win-unpacked', 'TabSnap.exe')))
  assert(!await readdir(program).then((entries) => entries.includes('node_modules')))
  const input = path.join(media, path.basename(source))
  await copyFile(source, input)
  const explicitPath = path.join(windows, 'System32') + ';' + windows
  const env = { ...process.env, TABSNAP_TEST_ROOT: profile, PATH: explicitPath, NODE_PATH: '',
    TABSNAP_FFMPEG: path.join(outside, 'invalid-ffmpeg.exe'), TABSNAP_FFPROBE: path.join(outside, 'invalid-ffprobe.exe') }
  for (const key of Object.keys(env)) {
    if ((key.toUpperCase() === 'PATH' && key !== 'PATH') || key === 'NODE_OPTIONS' || key === 'ELECTRON_RUN_AS_NODE') delete env[key]
  }
  const start = () => electron.launch({ executablePath, cwd: program, env, timeout: 30000 })
  let app = await start()
  let processHandle = app.process()
  try {
    let page = await app.firstWindow()
    await installTestDialogs(app, input, output)
    await page.getByRole('heading', { name: /^(Extraction workspace|提取工作区)$/ }).waitFor()
    assert.equal(await page.getByRole('button', { name: /example|示例/i }).count(), 0)
    const boot = await page.evaluate(() => window.tabSnap.system())
    assert.equal(boot.version, version)
    const packageContext = await app.evaluate(({ app, BrowserWindow }) => {
      const settings = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
      return { packaged: app.isPackaged, resources: process.resourcesPath, asar: app.getAppPath(),
        architecture: process.arch, versions: { electron: process.versions.electron, node: process.versions.node },
        contextIsolation: settings.contextIsolation, nodeIntegration: settings.nodeIntegration, sandbox: settings.sandbox }
    })
    assert(packageContext.packaged && packageContext.resources.startsWith(program) && packageContext.asar.endsWith('.asar'))
    assert(packageContext.contextIsolation && packageContext.sandbox && !packageContext.nodeIntegration)
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
    let alignmentCheck
    let exportCheck
    const report = await runWorkflow(page, {
      input, output, evidence, waitForSample: false,
      chooseVideo: (button) => button('导入视频').first().click(),
      savePdf: async (button) => {
        exportCheck = performance.now()
        await button('导出 PDF').click()
        await page.getByRole('status').filter({ hasText: path.basename(output) }).waitFor()
      },
      checkVideo: async () => {
        const url = await page.locator('video').evaluate((video) => video.src)
        assert.match(url, /^tabsnap:\/\/media\//)
        const range = await app.evaluate(async ({ session }, address) => {
          const response = await session.defaultSession.fetch(address, { headers: { Range: 'bytes=0-255' } })
          return { status: response.status, bytes: (await response.arrayBuffer()).byteLength }
        }, url)
        assert.deepEqual(range, { status: 206, bytes: 256 })
        await page.getByRole('slider', { name: '视频时间轴' }).fill('18')
        await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 18) < 0.1)
      },
      checkRegion: async (button, started) => {
        await button('使用推荐选区').waitFor()
        const recommended = await page.locator('.roi-suggested').evaluate((node) => ({
          x: Math.round(parseFloat(node.style.left) * 19.2), y: Math.round(parseFloat(node.style.top) * 10.8),
          width: Math.round(parseFloat(node.style.width) * 19.2), height: Math.round(parseFloat(node.style.height) * 10.8),
        }))
        assert.deepEqual(recommended, { x: 0, y: 723, width: 1920, height: 357 })
        const seconds = (performance.now() - started) / 1000
        await page.screenshot({ path: path.join(evidence, 'auto-region-zh-CN.png'), scale: 'css' })
        await button('使用推荐选区').click()
        for (const [top, height] of [[720, 360], [723, 357]]) {
          await button('编辑选区坐标').click()
          await page.getByRole('spinbutton', { name: '顶部' }).fill(String(top))
          await page.getByRole('spinbutton', { name: '高度' }).fill(String(height))
          await button('设置选区').click()
        }
        console.log('Automatic region and manual correction:', recommended, seconds.toFixed(2) + 's')
        return { ...recommended, seconds }
      },
      checkWorkspace: async (hooks) => {
        await verifyEditing(page, hooks)
        const { button, foot } = hooks
        await button('开始提取').click()
        await button('暂停提取').click()
        await foot().getByText('已暂停', { exact: true }).waitFor()
        await button('继续提取').click()
        await button('取消提取').click()
        await foot().getByText('已取消提取', { exact: true }).waitFor()
        console.log('Fragment editing, comparison, pause and cancellation passed')
      },
      checkLayout: async (button) => {
        const paper = page.getByRole('combobox', { name: '纸张大小' })
        const direction = page.getByRole('combobox', { name: '方向' })
        const set = (label, value) => page.getByRole('spinbutton', { name: label, exact: true }).fill(String(value))
        await paper.selectOption('letter')
        await direction.selectOption('landscape')
        await set('页边距', 18)
        await set('谱行间距', 6)
        await button('适应整页').click()
        await page.locator('.pdf-stage .paper-row').nth(1).click()
        await page.getByRole('switch', { name: '在此行前分页' }).check()
        const custom = path.join(evidence, 'custom-layout.pdf')
        await setDestination(app, custom)
        await set('跳转页码', 1)
        await button('导出 PDF').click()
        await page.getByRole('status').filter({ hasText: '已导出' }).waitFor()
        const customPdf = await PDFDocument.load(await readFile(custom))
        const first = customPdf.getPages()[0]
        const { width, height } = first.getSize()
        assert(Math.abs(width - 792) < 0.001 && Math.abs(height - 612) < 0.001)
        alignmentCheck = { width, height, rowsOnFirstPage: await verifyPlacement(page, first), pages: customPdf.getPageCount() }
        await page.screenshot({ path: path.join(evidence, 'custom-layout-zh-CN.png'), scale: 'css' })
        await button('恢复自动排版').click()
        await paper.selectOption('a4')
        await direction.selectOption('portrait')
        await set('页边距', 14)
        await set('谱行间距', 4)
        await setDestination(app, output)
      },
      checkExport: async (pdf) => {
        exportCheck = { seconds: (performance.now() - exportCheck) / 1000, rowsOnFirstPage: await verifyPlacement(page, pdf.getPages()[0]) }
        await buttons(page)('保存项目').click()
        await buttons(page)('已保存').waitFor()
      },
    })
    let button = buttons(page)
    await button('PDF 排版').click()
    await page.getByRole('textbox', { name: '文档标题' }).fill('花之舞 · 项目恢复')
    await button('已保存').waitFor()
    const nativeCalls = await app.evaluate(() => globalThis.testFilePaths.calls)
    assert(nativeCalls.some(({ title, extensions }) => title === '导入视频' && extensions.includes('mkv')))
    assert(nativeCalls.some(({ title, defaultPath }) => title === '导出 PDF' && defaultPath === '花之舞.pdf'))
    const memoryMiB = await app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, info) => sum + info.memory.workingSetSize / 1024, 0))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 35, y: 45, width: 1128, height: 780 }))
    const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds())
    await button('关闭窗口').click()
    await awaitExit(processHandle)
    assert.deepEqual(await readdir(path.join(profile, 'workspaces')), [])
    console.log('Native project saved and workspace removed on exit:', outside)
    const moved = path.join(media, '移动后 花之舞.mkv')
    await rename(input, moved)

    app = await start()
    processHandle = app.process()
    page = await app.firstWindow()
    await installTestDialogs(app, moved, path.join(evidence, 'offline-project.pdf'))
    button = buttons(page)
    await page.getByRole('textbox', { name: '文档标题' }).waitFor()
    assert.equal(await page.getByRole('textbox', { name: '文档标题' }).inputValue(), '花之舞 · 项目恢复')
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN')
    const restoredBounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds())
    for (const key of ['x', 'y', 'width', 'height']) assert(Math.abs(restoredBounds[key] - bounds[key]) <= 6)
    await button('导出 PDF').click()
    await page.getByRole('status').filter({ hasText: '已导出' }).waitFor()
    await button('乐谱提取').click()
    const retained = await page.locator('.sheet-card').count()
    assert.equal(retained, report.editedWindows)
    await button('重新关联视频').click()
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
    assert.equal(await page.locator('.sheet-card').count(), retained)

    const expired = path.join(profile, 'workspaces', 'tabsnap-abc123')
    await mkdir(expired)
    await writeFile(path.join(expired, 'old.txt'), 'acceptance test cache')
    await button('设置与帮助').click()
    await page.getByText(/工作区临时文件占用/).waitFor()
    await button('清理临时文件').click()
    await page.waitForFunction(() => ![...document.querySelectorAll('button')].find((node) => node.textContent === '清理临时文件')?.disabled)
    assert(!(await readdir(path.join(profile, 'workspaces'))).includes(path.basename(expired)))
    await button('关于 TabSnap').click()
    await page.getByText('版本 ' + version, { exact: true }).waitFor()
    await button('第三方许可证').click()
    await page.getByText(/n8\.1\.3-41-ga8029b6528-20261126/).waitFor()
    await page.screenshot({ path: path.join(evidence, 'notices-zh-CN.png'), scale: 'css' })
    await button('关闭对话框').click()
    await button('关闭对话框').click()
    await button('已保存').waitFor()
    await button('项目管理').click()
    await button('新建项目').click()
    await page.getByRole('heading', { name: '提取工作区' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('.sheet-card'))
    await button('项目管理').click()
    await page.getByRole('dialog').getByText('花之舞', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
    await page.screenshot({ path: path.join(evidence, 'reopened-project-zh-CN.png'), scale: 'css' })
    await button('开始提取').click()
    await page.locator('footer').getByText('正在分析视频', { exact: true }).waitFor()
    await button('关闭窗口').click()
    await button('立即退出').click()
    await awaitExit(processHandle)
    assert.deepEqual(await readdir(path.join(profile, 'workspaces')), [])

    assert.equal(await sha(source), sourceHash)
    assert.equal(await sha(moved), sourceHash)
    for (const [file, hash] of Object.entries(baselines)) if (hash) assert.equal(await sha(path.join(root, file)), hash)
    await writeFile(path.join(evidence, 'result.json'), JSON.stringify({
      ...report, boot, packageContext, archive, outside, profile, realMediaTestPath: moved, restrictedPath: explicitPath,
      alignmentCheck, exportCheck, memoryMiB, sourceHash, baselines, retained,
      restart: { language: 'zh-CN', bounds, restoredBounds, reconnected: true, offlineExport: true, recentProjects: true, cacheCleared: true, exitClearedWorkspace: true },
    }, null, 2))
    console.log('Extracted ZIP, project restore, safe cache cleanup and quit during analysis verified.')
  } finally {
    if (processHandle.exitCode === null && !processHandle.signalCode) processHandle.kill()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
