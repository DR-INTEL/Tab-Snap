const assert = require('node:assert/strict')
const path = require('node:path')
const { mkdir, mkdtemp, writeFile } = require('node:fs/promises')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright-core')
const { binaries } = require('../electron/video.cjs')
const { version } = require('../package.json')

async function main() {
  const root = path.join(__dirname, '..')
  const install = path.join(root, 'release', 'desktop', 'v' + version, 'win-unpacked')
  const { ffmpeg } = binaries()
  const sample = path.join(root, 'fixtures', 'Fingerstyle Study.mp4')
  const evidence = path.join(root, 'output', 'phase5-validation')
  const staging = await mkdtemp(path.join(root, 'tmp', 'phase5-formats-'))
  const screenshot = path.join(root, 'docs', 'media', 'tabsnap-windows.png')
  const win = process.env.SystemRoot || 'C:\\Windows'
  const formats = {
    avi: ['-c:v', 'mpeg4', '-an'],
    mov: ['-c:v', 'copy', '-an'],
    webm: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-an'],
    mp4: ['-c:v', 'copy', '-an'],
    mkv: ['-c:v', 'copy', '-an'],
  }
  await Promise.all([mkdir(evidence, { recursive: true }), mkdir(path.dirname(screenshot), { recursive: true })])
  const cases = []
  for (const [extension, options] of Object.entries(formats)) {
    const file = path.join(staging, '短视频 样本.' + extension)
    execFileSync(ffmpeg, ['-v', 'error', '-i', sample, '-t', '1.6', '-map', '0:v:0', ...options, file], { windowsHide: true })
    cases.push({ extension, file })
  }
  const profile = path.join(staging, 'profile')
  const env = { ...process.env, TABSNAP_TEST_ROOT: profile, NODE_PATH: '', PATH: path.join(win, 'System32') + ';' + win }
  for (const key of Object.keys(env)) {
    if ((key.toUpperCase() === 'PATH' && key !== 'PATH') || key === 'NODE_OPTIONS' || key === 'ELECTRON_RUN_AS_NODE') delete env[key]
  }
  const app = await electron.launch({ executablePath: path.join(install, 'TabSnap.exe'), cwd: install, env })
  const child = app.process()
  try {
    const page = await app.firstWindow()
    const report = []
    const open = page.getByRole('complementary').getByRole('button', { name: /^Open video$|^导入视频$/ })
    await app.evaluate(({ BrowserWindow, dialog }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setSize(1420, 880)
      window.showInactive()
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.testFormat] })
    })
    for (const { extension, file } of cases) {
      await app.evaluate((_electron, value) => { globalThis.testFormat = value }, file)
      await open.click()
      await page.getByText(path.basename(file), { exact: true }).waitFor()
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
      const dims = await page.locator('video').evaluate((video) => [video.videoWidth, video.videoHeight])
      assert(dims.every((value) => value > 0))
      await page.locator('.play-button').click()
      await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.25)
      report.push({ format: extension.toUpperCase(), playback: dims })
      console.log(extension.toUpperCase(), dims.join('×'))
    }
    await writeFile(path.join(evidence, 'formats.json'), JSON.stringify({ report }, null, 2))
    await open.and(page.locator('button:enabled')).waitFor()
    // Chromium gives imported file inputs the same native file path used by a shell drag.
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'local-drag-fixture'
      document.body.append(input)
    })
    await page.locator('#local-drag-fixture').setInputFiles(sample)
    await page.evaluate(() => {
      const input = document.querySelector('#local-drag-fixture')
      const files = new DataTransfer()
      files.items.add(input.files[0])
      document.querySelector('.app-shell').dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
      input.remove()
    })
    await page.getByText(path.basename(sample), { exact: true }).waitFor()
    await page.getByRole('button', { name: /^Use suggested region$|^使用推荐选区$/ }).click()
    await page.getByRole('button', { name: /^Edit region coordinates$|^编辑选区坐标$/ }).click()
    for (const [label, value] of [[/^Left$|^左侧$/, 28], [/^Top$|^顶部$/, 452],
      [/^Width$|^宽度$/, 1224], [/^Height$|^高度$/, 246]]) {
      await page.getByRole('dialog').getByRole('spinbutton', { name: label }).fill(String(value))
    }
    await page.getByRole('button', { name: /^Set region$|^设置选区$/ }).click()
    await page.getByRole('button', { name: /^Start analysis$|^开始提取$/ }).click()
    await page.locator('.app-footer').getByText(/^(Analysis complete|提取完成)$/).waitFor()
    assert.equal(await page.locator('.sheet-card').count(), 5)
    await page.locator('.sheet-card').nth(1).locator('.time-link').click()
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2 && !document.querySelector('video').seeking)
    await page.screenshot({ path: screenshot, scale: 'css' })
    await writeFile(path.join(evidence, 'formats.json'), JSON.stringify({ report, nativeDragRoute: true, screenshot }, null, 2))
    console.log(report)
  } finally {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript("void window.tabSnap.window('quit')")).catch(() => {})
      await exited
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
