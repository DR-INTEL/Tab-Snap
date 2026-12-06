const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { createReadStream, existsSync } = require('node:fs')
const { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } = require('node:fs/promises')
const { build, Platform, Arch } = require('electron-builder')
const { listPackage } = require('@electron/asar')
const { Data, Resource } = require('resedit')
const { NtExecutable, NtExecutableResource } = require('pe-library')
const { version } = require('../package.json')

const root = path.join(__dirname, '..')
const release = 'autobuild-2026-11-26-12-56'
const ffmpegBuild = 'ffmpeg-n8.1.3-41-ga8029b6528-win64-gpl-shared-8.1'
const ffmpegHash = 'faed69386a7dd56f4d5d2d62f1e2a19c82a5996914b854ee709b8dd4fa15fe00'
const out = path.join(root, 'release', 'desktop')
const cache = path.join(root, 'tmp', 'phase5-deps')
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
const runtimePackages = ['pdf-lib', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'tslib', 'pngjs']
const bundledPackages = ['react', 'react-dom', 'scheduler', 'lucide-react', ...runtimePackages]
const dependencies = Object.keys(require('../package-lock.json').packages)
  .filter((name) => /^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(name) && !runtimePackages.includes(name.slice(13)))
  .map((name) => '!' + name + '{,/**}')

function run(file, args, capture = false) {
  return execFileSync(file, args, { cwd: root, stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8', windowsHide: true })
}

async function sha(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function videoRuntime() {
  await mkdir(cache, { recursive: true })
  const archive = path.join(cache, ffmpegBuild + '.zip')
  if (!existsSync(archive)) {
    const pending = archive + '.download'
    const url = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/' + release + '/' + ffmpegBuild + '.zip'
    run(path.join(path.dirname(tar), 'curl.exe'), ['--fail', '--location', '--show-error', '--max-time', '240', '--output', pending, url])
    assert.equal(await sha(pending), ffmpegHash, 'FFmpeg download checksum')
    await rename(pending, archive)
  }
  assert.equal(await sha(archive), ffmpegHash, 'Cached FFmpeg archive checksum')
  const extracted = path.join(cache, 'verified')
  await mkdir(extracted, { recursive: true })
  run(tar, ['-xf', archive, '-C', extracted, ffmpegBuild + '/bin', ffmpegBuild + '/LICENSE.txt'])
  const ffmpeg = path.join(extracted, ffmpegBuild)
  const programs = ['ffmpeg', 'ffprobe']
  const details = programs.map((program) => {
    const output = run(path.join(ffmpeg, 'bin', program + '.exe'), ['-version'], true)
    assert.match(output, /n8\.1\.3-41-ga8029b6528-20261126/)
    assert.match(output, /--enable-gpl .*--enable-version3 .*--enable-shared/)
    assert(!output.includes('--enable-nonfree'), 'FFmpeg build enables non-redistributable components')
    return output
  })
  return { ffmpeg, details: details.join('\n') }
}

async function thirdPartyNotices() {
  const sections = []
  for (const name of bundledPackages) {
    const folder = path.join(root, 'node_modules', name)
    const metadata = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'))
    const files = (await readdir(folder)).filter((file) => /^(licen[cs]e|notice|copying)(\.|$)/i.test(file))
    assert(files.length, 'Missing upstream license text for ' + name)
    sections.push(name + ' ' + metadata.version + ' · ' + metadata.license)
    for (const file of files) sections.push(file + '\n' + await readFile(path.join(folder, file), 'utf8'))
  }
  const target = path.join(cache, 'JAVASCRIPT-LICENSES.txt')
  await writeFile(target, sections.join('\n\n'), 'utf8')
  return target
}

async function setWindowsResources(directory, icon) {
  const file = path.join(directory, 'TabSnap.exe')
  const exe = NtExecutable.from(await readFile(file), { ignoreCert: true })
  const resources = NtExecutableResource.from(exe)
  const images = Data.IconFile.from(await readFile(icon)).icons.map((item) => item.data)
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
  assert(groups.length, 'Electron executable has no icon resource group')
  for (const group of groups) Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, images)
  const number = version.split('-')[0].split('.').map(Number)
  for (const versionInfo of Resource.VersionInfo.fromEntries(resources.entries)) {
    const locale = { lang: 1033, codepage: 1200 }
    versionInfo.setFileVersion(...number, 0, locale.lang)
    versionInfo.setProductVersion(...number, 0, locale.lang)
    versionInfo.setStringValues(locale, { CompanyName: '', FileDescription: 'TabSnap', ProductName: 'TabSnap',
      InternalName: 'TabSnap', OriginalFilename: 'TabSnap.exe', FileVersion: version, ProductVersion: version })
    versionInfo.outputToResourceEntries(resources.entries)
  }
  resources.outputResource(exe)
  const temporary = file + '.metadata'
  await writeFile(temporary, Buffer.from(exe.generate()))
  await rename(temporary, file)
}

async function tree(directory, base = directory) {
  const results = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = path.join(directory, entry.name)
    if (entry.isDirectory()) results.push(...await tree(child, base))
    else if (entry.isFile()) results.push({ name: path.relative(base, child).replaceAll('\\', '/'), bytes: (await stat(child)).size })
  }
  return results
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 candidate on Windows x64.')
  await mkdir(cache, { recursive: true })
  const [runtime, notices] = await Promise.all([videoRuntime(), thirdPartyNotices()])
  const details = path.join(cache, 'FFMPEG-BUILD.txt')
  await writeFile(details, 'Archive ' + ffmpegBuild + '.zip\nSHA-256 ' + ffmpegHash + '\n\n' + runtime.details)
  run(process.execPath, [path.join(__dirname, 'make-icon.cjs')])
  run(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit'])
  run(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'])
  const icon = path.join(root, 'assets', 'tabsnap.ico')
  await build({
    targets: Platform.WINDOWS.createTarget('dir', Arch.x64),
    publish: 'never',
    config: {
      appId: 'local.tabsnap.desktop',
      electronDist: path.dirname(require('electron')),
      asar: true,
      electronLanguages: ['en-US', 'zh-CN'],
      directories: { output: out },
      files: [
        'package.json', 'electron/*.cjs', 'backend/{workspace,media,projects}.cjs', 'shared/**', 'dist/**',
        ...dependencies,
        '!node_modules/pdf-lib/{es,dist,src}{,/**}',
        '!node_modules/pngjs/browser.js',
        '!**/*.{map,ts}', '!**/{CHANGELOG,README,README.md}',
      ],
      extraResources: [
        { from: path.join(runtime.ffmpeg, 'bin'), to: 'video-tools', filter: ['ffmpeg.exe', 'ffprobe.exe', '*.dll'] },
        { from: path.join(runtime.ffmpeg, 'LICENSE.txt'), to: 'licenses/FFMPEG-GPL-3.0.txt' },
        { from: details, to: 'licenses/FFMPEG-BUILD.txt' },
        { from: notices, to: 'licenses/JAVASCRIPT-LICENSES.txt' },
        { from: 'THIRD-PARTY-NOTICES.md', to: 'licenses/THIRD-PARTY-NOTICES.md' },
      ],
      win: { signAndEditExecutable: false },
    },
  })
  const directory = path.join(out, 'win-unpacked')
  await unlink(path.join(out, 'builder-debug.yml')).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  await unlink(path.join(directory, 'resources', 'default_app.asar')).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  await setWindowsResources(directory, icon)
  await copyFile(path.join(root, 'LICENSE'), path.join(directory, 'LICENSE-TabSnap.txt'))
  await copyFile(path.join(root, 'docs', 'RELEASE-NOTES.md'), path.join(directory, 'RELEASE-NOTES.md'))
  const files = await tree(directory)
  const bytes = (prefix) => files.filter((value) => value.name.startsWith(prefix)).reduce((total, file) => total + file.bytes, 0)
  assert(files.some((file) => file.name === 'resources/app.asar'))
  const forbidden = /(\.(mkv|mp4|pdf|log)$|node_modules\/vite|ffplay\.exe|^resources\/default_app\.asar)/i
  const archiveNames = listPackage(path.join(directory, 'resources', 'app.asar')).map((name) => name.replaceAll('\\', '/'))
  assert.deepEqual([...files.map(({ name }) => name), ...archiveNames].filter((name) => forbidden.test(name)), [])
  const archivedPackages = archiveNames.flatMap((name) => {
    const packageName = /^\/node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/.exec(name)
    return packageName ? [packageName[1]] : []
  })
  assert.deepEqual(archivedPackages.sort(), [...runtimePackages].sort())
  const zipName = 'TabSnap-v' + version + '-win-x64.zip'
  const zip = path.join(out, zipName)
  run(tar, ['-a', '-cf', zip, '-C', directory, '.'])
  const releaseStats = {
    version, unpackedBytes: bytes(''), zipBytes: (await stat(zip)).size,
    ffmpegBytes: bytes('resources/video-tools/'), asarBytes: bytes('resources/app.asar'),
    electronBytes: files.filter((file) => !file.name.startsWith('resources/') &&
      !['RELEASE-NOTES.md', 'LICENSE-TabSnap.txt'].includes(file.name)).reduce((total, file) => total + file.bytes, 0),
    licenseBytes: bytes('resources/licenses/'), runtimes: runtimePackages,
    largest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 12),
  }
  await writeFile(path.join(out, 'build-metrics.json'), JSON.stringify(releaseStats, null, 2))
  await writeFile(path.join(out, 'SHA256SUMS.txt'), [
    await sha(zip) + '  ' + zipName, await sha(path.join(directory, 'TabSnap.exe')) + '  win-unpacked/TabSnap.exe', '',
  ].join('\n'))
  console.log(JSON.stringify(releaseStats, null, 2))
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
