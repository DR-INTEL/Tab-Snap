const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { readFile, stat } = require('node:fs/promises')
const { performance } = require('node:perf_hooks')
const { PDFDocument, PDFName } = require('pdf-lib')

async function sha(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function runWorkflow(page, { input, output, evidence, chooseVideo, savePdf, checkVideo, checkWorkspace, checkRegion,
  checkLayout, checkExport, waitForSample = true }) {
  page.setDefaultTimeout(20000)
  const javascriptErrors = []
  page.on('pageerror', (error) => javascriptErrors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const foot = () => page.locator('.app-footer')
  const sheets = () => page.locator('.sheet-card')
  const times = () => page.locator('.time-link').allTextContents()
  const awaitFinished = () => foot().getByText('提取完成', { exact: true }).waitFor({ timeout: 120000 })
  async function language(locale) {
    await page.getByRole('button', { name: /Settings and help|设置与帮助/, exact: true }).click()
    const prefs = page.locator('dialog[open]')
    await prefs.getByRole('combobox').selectOption(locale)
    await page.waitForFunction((language) => document.documentElement.lang === language, locale)
    await prefs.getByRole('button', { name: /Close dialog|关闭对话框/, exact: true }).click()
  }
  if (waitForSample) await page.locator('.source-file small').filter({ hasText: /^(Sample video|示例视频)/ }).waitFor()
  await language('zh-CN')
  await button('设置与帮助').click()
  await page.screenshot({ path: path.join(evidence, 'language-settings-zh-CN.png'), scale: 'css' })
  await button('关闭对话框').click()
  const importStarted = performance.now()
  await chooseVideo(button)
  await page.getByText(path.basename(input), { exact: true }).waitFor({ timeout: 90000 })
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 30000 })
  assert.equal(await page.locator('video').evaluate((node) => node.videoWidth), 1920)
  await checkVideo?.()
  await button('播放（空格）').click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.25)
  await button('暂停（空格）').click()
  const beforeStep = await page.locator('video').evaluate((node) => node.currentTime)
  await button('下一帧（→）').click()
  await page.waitForFunction((before) => document.querySelector('video').currentTime > before + 0.0002, beforeStep)
  const reversed = await page.locator('video').evaluate((node) => node.currentTime)
  await button('上一帧（←）').click()
  await page.waitForFunction((before) => document.querySelector('video').currentTime < before - 0.0002, reversed)

  const result = await checkRegion?.(button, importStarted)
  if (!result) {
    const bounds = await page.locator('.video-frame').boundingBox()
    assert(bounds && bounds.width > 200)
    await page.mouse.move(bounds.x + 2, bounds.y + bounds.height * 0.67)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width - 2, bounds.y + bounds.height - 1, { steps: 12 })
    await page.mouse.up()
    await page.getByLabel('选中的乐谱区域').waitFor()
    await button('编辑选区坐标').click()
    const coordinates = page.getByRole('dialog', { name: '乐谱选区坐标' })
    for (const [label, value] of [['左侧', 0], ['顶部', 723], ['宽度', 1920], ['高度', 357]]) {
      await coordinates.getByRole('spinbutton', { name: label }).fill(String(value))
    }
    await button('设置选区').click()
    assert.equal(await page.locator('.region-size').innerText(), '1920 × 357 像素')
  }
  const selectedSize = (await page.locator('.region-size').innerText()).replace(' 像素', '')
  await button('高级设置').click()
  await page.getByRole('spinbutton', { name: '采样频率' }).fill('6')
  await page.getByRole('spinbutton', { name: '采样频率' }).fill('5')
  await button('高级设置').click()
  await page.getByRole('combobox', { name: '提取模式' }).selectOption('auto')
  const detecting = performance.now()
  await button('识别显示方式').click()
  const detected = page.getByText(/识别结果为重叠视窗/)
  await detected.waitFor({ timeout: 45000 })
  assert.match(await page.locator('.mode-detection').innerText(), /检测到移动高亮或光标/)
  const detection = await detected.innerText()
  const detectionSeconds = (performance.now() - detecting) / 1000
  console.log('Real-video mode probe:', detection, detectionSeconds.toFixed(2) + 's')
  await button('测试提取…').click()
  await page.getByRole('spinbutton', { name: '起始时间' }).fill('0')
  await page.getByRole('spinbutton', { name: '结束时间' }).fill('55')
  const shortStart = performance.now()
  await button('运行测试').click()
  await awaitFinished()
  const shortSeconds = (performance.now() - shortStart) / 1000
  const shortTimes = await times()
  const shortFooter = (await foot().innerText()).split('\n').join(' | ')
  assert.equal(shortTimes.length, 10, shortTimes.join(', '))
  console.log('55-second UI trial:', shortSeconds.toFixed(2) + 's', shortFooter)

  await sheets().nth(7).locator('.time-link').click()
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video.currentTime >= 39.5 && !video.seeking && video.readyState >= 2
  })
  await page.screenshot({ path: path.join(evidence, 'workspace-zh-CN.png'), scale: 'css' })
  await language('en-US')
  assert.deepEqual(await times(), shortTimes)
  assert.equal(await page.locator('.region-size').innerText(), selectedSize + ' px')
  await page.screenshot({ path: path.join(evidence, 'workspace-en-US.png'), scale: 'css' })
  await language('zh-CN')
  assert.deepEqual(await times(), shortTimes)

  await checkWorkspace?.({ button, foot, sheets, times, shortTimes })
  const started = performance.now()
  await button('开始提取').click()
  await awaitFinished()
  const seconds = (performance.now() - started) / 1000
  const fullTimes = await times()
  const fullFooter = (await foot().innerText()).split('\n').join(' | ')
  console.log('Full UI extraction:', seconds.toFixed(2) + 's', fullFooter)
  const final = sheets().last()
  await final.getByLabel('需要检查').waitFor()
  await final.getByRole('button', { name: /查看片段.*的原始裁剪/ }).click()
  const detail = page.getByRole('dialog', { name: /^(查看谱面版本|乐谱原始裁剪)$/ })
  assert.match(await detail.innerText(), /确认演奏是否已结束并回跳/)
  await button('完整视频帧').click()
  await detail.getByAltText('完整视频帧', { exact: true }).waitFor()
  await page.screenshot({ path: path.join(evidence, 'reset-review-zh-CN.png'), scale: 'css' })
  await button('关闭对话框').click()
  await final.getByRole('button', { name: /片段.*的操作/ }).click()
  await button('删除片段').click()
  await page.waitForFunction((count) => document.querySelectorAll('.sheet-card').length === count, fullTimes.length - 1)
  const edited = await times()

  await button('PDF 排版').click()
  await page.getByRole('textbox', { name: '文档标题' }).fill('花之舞')
  const alignmentStart = performance.now()
  await button('合并重叠谱面').click()
  const rowCount = page.getByText(/已整理 \d+ 行/)
  await rowCount.waitFor({ timeout: 60000 })
  const alignmentSeconds = (performance.now() - alignmentStart) / 1000
  const rows = Number((await rowCount.innerText()).match(/\d+/)?.[0])
  async function inspectAlignment() {
    await button('检查拼接').click()
    return page.getByRole('dialog', { name: '检查拼接' })
  }
  const stitch = await inspectAlignment()
  await stitch.getByText('已对齐', { exact: false }).waitFor()
  await page.screenshot({ path: path.join(evidence, 'stitch-review-zh-CN.png'), scale: 'css' })
  await button('在此拆分').click()
  await stitch.getByText('已拆分', { exact: false }).waitFor({ timeout: 60000 })
  const horizontal = stitch.getByRole('spinbutton', { name: '水平偏移' })
  const value = Number(await horizontal.inputValue())
  await horizontal.fill(String(value + 1))
  await button('应用并重新拼接').click()
  await stitch.getByText('已手动调整', { exact: false }).waitFor({ timeout: 60000 })
  await button('恢复自动匹配').click()
  await stitch.getByText('已对齐', { exact: false }).waitFor({ timeout: 60000 })
  await button('关闭对话框').click()
  await checkLayout?.(button)
  await page.screenshot({ path: path.join(evidence, 'pdf-zh-CN.png'), scale: 'css' })
  await savePdf(button)
  await page.getByRole('status').filter({ hasText: '已导出' }).waitFor({ timeout: 35000 })
  const pdf = await PDFDocument.load(await readFile(output))
  assert.equal(pdf.getTitle(), '花之舞')
  assert(pdf.getPageCount() > 1)
  const rowsPerPage = pdf.getPages().map((page, index) => page.node.Resources().lookup(PDFName.of('XObject')).keys().length - (index === 0 ? 1 : 0))
  assert.equal(rowsPerPage.reduce((sum, count) => sum + count, 0), rows)
  await checkExport?.(pdf)
  console.log('Exported', output, { rows, pages: pdf.getPageCount(), rowsPerPage, alignmentSeconds })

  await button('乐谱提取').click()
  await page.getByRole('combobox', { name: '提取模式' }).selectOption('cursor')
  await button('测试提取…').click()
  await page.getByRole('spinbutton', { name: '起始时间' }).fill('0')
  await page.getByRole('spinbutton', { name: '结束时间' }).fill('8')
  const startedCursor = performance.now()
  await button('运行测试').click()
  await awaitFinished()
  const cursorSeconds = (performance.now() - startedCursor) / 1000
  let recovered = 0
  for (const card of await sheets().all()) {
    const at = await card.locator('.time-link').innerText()
    if (Number(at.split(':').at(-1)) >= 8) break
    await card.getByRole('button', { name: /查看片段.*的原始裁剪/ }).click()
    if (await button('对照').count()) {
      recovered++
      await button('对照').click()
      await page.screenshot({ path: path.join(evidence, 'cursor-comparison-zh-CN.png'), scale: 'css' })
    }
    await button('关闭对话框').click()
  }
  assert(recovered > 0, 'Expected an original and a recovered crop in the real playback-cursor trial.')
  console.log('Cursor comparison trial:', { recovered, cursorSeconds })
  assert.deepEqual(javascriptErrors, [])
  return { region: result, detection, detectionSeconds, shortSeconds, shortTimes, shortFooter, seconds, fullTimes, fullFooter,
    editedWindows: edited.length, removal: fullTimes.at(-1), rows, pages: pdf.getPageCount(), rowsPerPage, alignmentSeconds,
    recovered, cursorSeconds, output, bytes: (await stat(output)).size }
}

module.exports = { runWorkflow, sha }
