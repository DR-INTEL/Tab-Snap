const assert = require('node:assert/strict')
const path = require('node:path')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { chromium } = require('playwright-core')
const { PDFDocument, PDFArray, decodePDFRawStream } = require('pdf-lib')
const { performance } = require('node:perf_hooks')
const { runWorkflow, sha } = require('./verify-workflow.cjs')

async function main() {
  const root = path.join(__dirname, '..')
  const base = process.env.TABSNAP_WEB_URL || 'http://127.0.0.1:5173/'
  const phase4 = process.env.TABSNAP_VERIFY_PHASE4 === '1'
  const input = path.resolve(process.argv[2] || path.join(root, '花之舞.mkv'))
  const output = path.resolve(process.argv[3] || path.join(root, 'output', phase4 ? '花之舞_Phase4.pdf' : '花之舞_Web.pdf'))
  const evidence = path.join(root, 'output', phase4 ? 'phase4-validation' : 'web-validation')
  const baselines = ['output/花之舞.pdf', 'output/花之舞_Phase3.pdf', 'release/win-unpacked/TabSnap.exe',
    ...(phase4 ? ['output/花之舞_Web.pdf'] : [])]
  if (baselines.some((file) => path.join(root, file).toLowerCase() === output.toLowerCase())) throw new Error('Choose a new Web export path.')
  const preserved = {}
  const missingBaselines = []
  for (const file of baselines) {
    try { preserved[file] = await sha(path.join(root, file)) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      missingBaselines.push(file)
    }
  }
  const sourceHash = await sha(input)
  await mkdir(evidence, { recursive: true })
  await mkdir(path.dirname(output), { recursive: true })

  const browser = await chromium.launch(process.env.TABSNAP_BROWSER_PATH ?
    { executablePath: process.env.TABSNAP_BROWSER_PATH } : { channel: 'msedge' })
  try {
    const context = await browser.newContext({ viewport: { width: 1512, height: 912 }, acceptDownloads: true })
    const page = await context.newPage()
    await page.goto(base)
    assert.equal(await page.evaluate(() => Boolean(window.tabSnap)), false)
    assert.equal(await page.locator('.window-controls').count(), 0)
    let hmrVerified = false
    let layoutVerification
    let enhancementVerification
    let autosaveVerification

    async function verifyLayout(button) {
      const firstPage = page.locator('.pdf-stage .paper').first()
      await button('适应宽度').click()
      await page.getByRole('switch', { name: '连续预览' }).check()
      assert.equal(await page.locator('.pdf-stage .paper').count(), 5)
      await page.getByRole('switch', { name: '连续预览' }).uncheck()
      await page.getByRole('combobox', { name: '排版预设' }).selectOption('comfortable')
      const paperSize = page.getByRole('combobox', { name: '纸张大小' })
      await paperSize.selectOption('custom')
      await page.getByRole('spinbutton', { name: '宽度', exact: true }).fill('220')
      await page.getByRole('spinbutton', { name: '高度', exact: true }).fill('300')
      await page.getByRole('textbox', { name: '作曲者或演奏者' }).fill('演奏示例')
      await page.getByText('独立页边距、页眉与页脚', { exact: true }).click()
      await page.getByRole('spinbutton', { name: '左侧', exact: true }).fill('18')
      await page.getByRole('textbox', { name: '页眉', exact: true }).fill('练习用')
      await page.getByRole('textbox', { name: '页脚', exact: true }).fill('TabSnap')
      const selected = firstPage.locator('.paper-row').nth(1)
      await selected.click()
      await page.getByRole('switch', { name: '在此行前分页' }).check()
      await page.getByRole('spinbutton', { name: '本行宽度' }).fill('83')
      await page.getByRole('spinbutton', { name: '本行上方间距' }).fill('7')
      await button('移到上一页').click()
      await button('移到下一页').click()
      await button('适应整页').click()
      await page.getByRole('spinbutton', { name: '跳转页码' }).fill('1')
      const preview = await firstPage.locator('.paper-row').evaluateAll((items) => items.map((row) => ({
        x: parseFloat(row.style.left) / parseFloat(row.parentElement.style.width),
        y: parseFloat(row.style.top) / parseFloat(row.parentElement.style.height),
        w: parseFloat(row.style.width) / parseFloat(row.parentElement.style.width),
        h: parseFloat(row.style.height) / parseFloat(row.parentElement.style.height),
      })))
      await page.screenshot({ path: path.join(evidence, 'custom-layout-zh-CN.png'), scale: 'css' })
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 35000 }), button('导出 PDF').click()])
      const custom = path.join(evidence, 'phase4-layout-check.pdf')
      await download.saveAs(custom)
      const pdf = await PDFDocument.load(await readFile(custom))
      const first = pdf.getPages()[0]
      const { width, height } = first.getSize()
      assert(Math.abs(width - 220 * 72 / 25.4) < 1e-7 && Math.abs(height - 300 * 72 / 25.4) < 1e-7)
      const contents = first.node.Contents()
      const streams = contents instanceof PDFArray ? contents.asArray().map((value) => pdf.context.lookup(value)) : [contents]
      const operators = streams.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString()).join('\n')
      const positions = [...operators.matchAll(/q\s+1 0 0 1 ([\d.]+) ([\d.]+) cm\s+1 0 0 1 0 0 cm\s+([\d.]+) 0 0 ([\d.]+) 0 0 cm\s+1 0 0 1 0 0 cm\s*\/[^\s]+ Do/g)]
        .map((match) => match.slice(1).map(Number)).slice(3, 3 + preview.length)
      assert.equal(positions.length, preview.length)
      for (const [index, [x, y, w, h]] of positions.entries()) {
        const target = preview[index]
        assert(Math.abs(w / width - target.w) < 1e-5 && Math.abs(h / height - target.h) < 1e-5, JSON.stringify({ position: [x, y, w, h], target }))
        assert(Math.abs(x / width - target.x) < 1e-5 && Math.abs((height - y - h) / height - target.y) < 1e-5)
      }
      layoutVerification = { pages: pdf.getPageCount(), width, height, firstPageRows: preview.length, previewMatchesExport: true }
      await button('保存项目').click()
      await button('已保存').waitFor()
      await page.reload()
      await page.getByRole('textbox', { name: '文档标题' }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: '作曲者或演奏者' }).inputValue(), '演奏示例')
      assert.equal(await paperSize.inputValue(), 'custom')
      assert.equal(await page.locator('.pdf-pages .count').innerText(), String(pdf.getPageCount()))
      await button('乐谱提取').click()
      await page.locator('input[type=file]').setInputFiles(input)
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 40000 })
      await button('PDF 排版').click()
      await button('恢复自动排版').click()
      await page.getByText('独立页边距、页眉与页脚', { exact: true }).click()
      await page.getByRole('textbox', { name: '作曲者或演奏者' }).fill('')
      await page.getByRole('textbox', { name: '页眉', exact: true }).fill('')
      await page.getByRole('textbox', { name: '页脚', exact: true }).fill('')
      await paperSize.selectOption('a4')
      await page.getByRole('combobox', { name: '排版预设' }).selectOption('balanced')
      await button('适应宽度').click()
    }

    const report = await runWorkflow(page, {
      input, output, evidence,
      checkRegion: phase4 ? async (button, start) => {
        await button('使用推荐选区').waitFor()
        const suggested = await page.locator('.roi-suggested').evaluate((node) => ({
          x: parseFloat(node.style.left) * 19.2, y: parseFloat(node.style.top) * 10.8,
          w: parseFloat(node.style.width) * 19.2, h: parseFloat(node.style.height) * 10.8,
        }))
        const report = { ...suggested, importAndSuggestSeconds: (performance.now() - start) / 1000 }
        assert.equal(Math.round(report.w), 1920)
        assert(Math.abs(report.y - 723) <= 9)
        assert(Math.abs(report.y + report.h - 1080) <= 4)
        await page.screenshot({ path: path.join(evidence, 'recommended-region-zh-CN.png'), scale: 'css' })
        await button('使用推荐选区').click()
        console.log('Automatic ROI:', report)
        return report
      } : undefined,
      async chooseVideo(button) {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('导入视频').click()])
        await chooser.setFiles(input)
      },
      async checkVideo() {
        const source = await page.locator('video').evaluate((node) => node.src)
        assert.match(source, /\/api\/session\/[^/]+\/media\//)
        const media = await context.request.get(source, { headers: { Range: 'bytes=0-255' } })
        assert.equal(media.status(), 206)
        assert.equal((await media.body()).length, 256)
        assert.match(media.headers()['content-range'], /^bytes 0-255\/\d+$/)
        assert.equal(media.headers()['content-type'], 'video/mp4')
        const invalid = await context.request.get(source, { headers: { Range: 'bytes=-0' } })
        assert.equal(invalid.status(), 416)
        const httpOrigin = new URL(base).origin
        const foreign = await context.request.post(httpOrigin + '/api/session', { headers: { Origin: 'http://example.invalid' } })
        assert.equal(foreign.status(), 403)
        const injectedHost = await context.request.get(httpOrigin, { headers: { Host: 'example.invalid' } })
        assert.equal(injectedHost.status(), 403)
        const raw = await context.request.get(new URL(encodeURIComponent('花之舞.mkv'), base).href)
        assert([403, 404].includes(raw.status()), 'Local source must not be disclosed by Vite')
        const other = await context.request.post(httpOrigin + '/api/session', { headers: { Origin: httpOrigin } })
        assert.equal(other.status(), 201)
        const { token } = await other.json()
        const asset = new URL(source).pathname.split('/').at(-1)
        assert.equal((await context.request.head(httpOrigin + '/api/session/' + token + '/media/' + asset)).status(), 404)
        await context.request.post(httpOrigin + '/api/session/' + token + '/close', { headers: { Origin: httpOrigin } })
        console.log('Range playback, trusted origin, host restriction, private source and isolated session verified.')
      },
      async checkWorkspace({ button, foot, sheets, times, shortTimes }) {
        if (process.env.TABSNAP_VERIFY_HMR === '1') {
          const component = path.join(root, 'src', 'ProjectPanel.tsx')
          const before = await readFile(component, 'utf8')
          await page.evaluate(() => { window.__tabsnapPreview = true })
          try {
            const changed = before.replace('<aside className="panel project-panel"', '<aside data-hmr-verified="yes" className="panel project-panel"')
            assert.notEqual(changed, before)
            await writeFile(component, changed)
            await page.locator('[data-hmr-verified="yes"]').waitFor({ timeout: 15000 })
            assert(await page.evaluate(() => window.__tabsnapPreview))
            assert.deepEqual(await times(), shortTimes)
            hmrVerified = true
          } finally {
            await writeFile(component, before)
          }
          await page.locator('[data-hmr-verified="yes"]').waitFor({ state: 'detached' })
        }
        await button('捕捉当前帧').click()
        await page.waitForFunction((count) => document.querySelectorAll('.sheet-card').length === count, shortTimes.length + 1)
        const manual = sheets().last()
        await manual.getByRole('button', { name: /片段.*的操作/ }).click()
        await button('上移').click()
        await sheets().nth(shortTimes.length - 1).getByRole('button', { name: /片段.*的操作/ }).click()
        await button('在视频中重新裁剪').click()
        await button('应用裁剪').click()
        await page.locator('.recrop-bar').waitFor({ state: 'detached' })
        await sheets().nth(shortTimes.length - 1).getByRole('button', { name: /片段.*的操作/ }).click()
        await button('删除片段').click()
        await page.waitForFunction((count) => document.querySelectorAll('.sheet-card').length === count, shortTimes.length)
        assert.deepEqual(await times(), shortTimes)
        await button('开始提取').click()
        await button('暂停提取').click()
        await foot().getByText('已暂停', { exact: true }).waitFor()
        await button('继续提取').click()
        await foot().getByText('正在分析视频', { exact: true }).waitFor()
        await button('取消提取').click()
        await foot().getByText('已取消提取', { exact: true }).waitFor()
        console.log('Manual capture, reorder, recrop, deletion, pause, resume and cancellation verified.')
        if (phase4) {
          await button('编辑').click()
          const count = await sheets().count()
          await sheets().first().getByRole('button', { name: /片段.*的操作/ }).click()
          await button('复制片段').click()
          await page.waitForFunction((n) => document.querySelectorAll('.sheet-card').length === n, count + 1)
          await button('撤销').click()
          assert.equal(await sheets().count(), count)
          await button('重做').click()
          assert.equal(await sheets().count(), count + 1)
          await button('撤销').click()
          await sheets().first().getByRole('button', { name: /查看片段.*的原始裁剪/ }).click()
          await button('裁剪图片').click()
          await page.getByRole('spinbutton', { name: '底部' }).fill('4')
          await button('应用裁剪').click()
          await button('恢复原始片段').waitFor()
          await button('恢复原始片段').click()
          await button('图像增强').click()
          await page.getByRole('combobox', { name: '图像预设' }).selectOption('print')
          await page.getByRole('switch', { name: '与原图对比' }).check()
          const adjusted = page.locator('img[alt="增强谱面"][data-enhancement="ready"]')
          await adjusted.waitFor()
          await page.waitForFunction(() => document.querySelector('img[data-enhancement="ready"]')?.naturalWidth > 0)
          const raw = page.locator('.enhancement-images img[alt="原始裁剪"]')
          const original = await context.request.get(await raw.evaluate((image) => image.src))
          const enhanced = await context.request.get(await adjusted.evaluate((image) => image.src))
          const { PNG } = require('pngjs')
          const originalPng = PNG.sync.read(await original.body())
          const enhancedPng = PNG.sync.read(await enhanced.body())
          assert.deepEqual([enhancedPng.width, enhancedPng.height], [originalPng.width, originalPng.height])
          let ink = 0
          let lost = 0
          for (let offset = 0; offset < originalPng.data.length; offset += 4) {
            if (Math.max(...originalPng.data.subarray(offset, offset + 3)) < 115) {
              ink++
              if (enhancedPng.data[offset] >= 145) lost++
            }
          }
          assert(ink > 0 && lost === 0)
          enhancementVerification = { darkPixelsChecked: ink, strongInkPixelsLightened: lost, size: [enhancedPng.width, enhancedPng.height] }
          await page.screenshot({ path: path.join(evidence, 'enhance-print-zh-CN.png'), scale: 'css' })
          await button('应用到此片段').click()
          await button('撤销').click()
          await button('乐谱提取').click()
        }
      },
      checkLayout: phase4 ? verifyLayout : undefined,
      async savePdf(button) {
        const [download] = await Promise.all([page.waitForEvent('download', { timeout: 35000 }), button('导出 PDF').click()])
        assert.equal(download.suggestedFilename(), '花之舞.pdf')
        await download.saveAs(output)
      },
    })
    if (phase4) {
      const button = (name) => page.getByRole('button', { name, exact: true })
      await button('已保存').waitFor()
      const expected = await page.locator('.sheet-card').count()
      await button('PDF 排版').click()
      await page.getByRole('textbox', { name: '文档标题' }).fill('Tabsnap 项目自动保存')
      await button('已保存').waitFor()
      await page.reload()
      await page.getByRole('textbox', { name: '文档标题' }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: '文档标题' }).inputValue(), 'Tabsnap 项目自动保存')
      const [offline] = await Promise.all([page.waitForEvent('download'), button('导出 PDF').click()])
      assert.equal(offline.suggestedFilename(), 'Tabsnap 项目自动保存.pdf')
      await button('乐谱提取').click()
      await page.getByText('可以继续编辑和导出已保存的乐谱。重新关联视频后可播放和提取。').waitFor()
      assert.equal(await page.locator('.sheet-card').count(), expected)
      await page.locator('input[type=file]').setInputFiles(input)
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 40000 })
      assert.equal(await page.locator('.sheet-card').count(), expected)
      await button('已保存').waitFor()
      await button('项目管理').click()
      const recent = page.getByRole('dialog').getByRole('button', { name: /花之舞/ }).filter({ hasText: '花之舞' })
      await recent.click()
      await page.locator('.sheet-card').first().waitFor()
      autosaveVerification = { recoveredFragments: expected, reconnectedVideo: true, reopenedFromRecent: true, exportedOffline: true }
    }
    await page.reload()
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN')
    await page.getByRole('heading', { name: '提取工作区' }).waitFor()
    for (const [file, hash] of Object.entries(preserved)) assert.equal(await sha(path.join(root, file)), hash)
    assert.equal(await sha(input), sourceHash)
    await writeFile(path.join(evidence, 'result.json'), JSON.stringify({
      ...report, layoutVerification, enhancementVerification, autosaveVerification, hmrVerified, persisted: 'zh-CN',
      preserved, sourceHash, missingBaselines,
    }, null, 2))
    console.log('Browser preference persisted. Input and desktop regression deliverables kept their original SHA-256.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
