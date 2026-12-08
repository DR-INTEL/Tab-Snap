const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { createReadStream } = require('node:fs')
const { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } = require('node:fs/promises')
const { build, Platform, Arch } = require('electron-builder')
const { listPackage } = require('@electron/asar')
const { Data, Resource } = require('resedit')
const { NtExecutable, NtExecutableResource } = require('pe-library')
const { version } = require('../package.json')

const root = path.join(__dirname, '..')
const out = path.join(root, 'release', 'desktop', 'v' + version)
const cache = path.join(root, 'tmp', 'win-package', 'v' + version)
const videoTools = path.resolve(process.env.TABSNAP_VIDEO_TOOLS || path.join(root, 'tmp', 'win-video-tools'))
const videoSources = path.resolve(process.env.TABSNAP_VIDEO_SOURCES || path.join(root, 'tmp', 'win-video-sources'))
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
  const recipe = path.join(__dirname, 'build-win-video-tools.sh')
  const sourceStage = path.join(cache, 'ffmpeg-source')
  const sourceDescription = path.join(root, 'docs', 'FFMPEG-BUILD.md')
  await mkdir(sourceStage, { recursive: true })
  const archives = [...(await readFile(recipe, 'utf8')).matchAll(/^([a-f0-9]{64})  ([\w.-]+\.tar\.gz)$/gm)]
  assert.equal(archives.length, 3, 'Pinned video source archives')
  for (const [, hash, name] of archives) {
    const archive = path.join(videoSources, name)
    assert.equal(await sha(archive), hash, 'Source checksum for ' + name)
    await copyFile(archive, path.join(sourceStage, name))
  }
  const metadata = ['BINARIES.sha256', 'DLL-IMPORTS.txt']
  const hashes = await readFile(path.join(videoTools, metadata[0]), 'utf8')
  const binaryHashes = new Map([...hashes.matchAll(/^([a-f0-9]{64}) [ *]bin\/([^\r\n]+)$/gm)]
    .map(([, digest, file]) => [file, digest]))
  const binaryFiles = await readdir(path.join(videoTools, 'bin'))
  assert.equal(binaryHashes.size, binaryFiles.length, 'Number of binary checksums')
  for (const required of ['ffmpeg.exe', 'ffprobe.exe', 'libwinpthread-1.dll']) assert(binaryFiles.includes(required), 'Missing ' + required)
  assert(binaryFiles.every((file) => /^(ffmpeg|ffprobe)\.exe$|^(avcodec|avdevice|avfilter|avformat|avutil|swresample|swscale|libwinpthread)-\d+\.dll$/i.test(file)))
  for (const bin of binaryFiles) {
    assert.equal(await sha(path.join(videoTools, 'bin', bin)), binaryHashes.get(bin), 'Build checksum for ' + bin)
  }
  for (const program of ['ffmpeg', 'ffprobe']) {
    const output = run(path.join(videoTools, 'bin', program + '.exe'), ['-version'], true)
    assert.match(output, /8\.1\.3.*TabSnap/)
    for (const option of ['--disable-autodetect', '--enable-gpl', '--enable-version3', '--enable-shared', '--enable-libx264', '--enable-zlib']) {
      assert(output.includes(option), 'Missing video build option ' + option)
    }
    assert(!output.includes('--enable-nonfree'))
  }
  for (const file of metadata) await copyFile(path.join(videoTools, file), path.join(sourceStage, file))
  const licenses = await readdir(path.join(videoTools, 'licenses'))
  for (const required of ['FFMPEG-BUILD.txt', 'FFMPEG-GPL-3.0.txt', 'X264-GPL-2.0.txt', 'ZLIB.txt',
    'MINGW-WINPTHREADS.txt', 'MINGW-CRT.txt', 'MINGW-CRT-RUNTIME.txt', 'MINGW-W64.txt',
    'GCC-RUNTIME-EXCEPTION.txt', 'GCC-GPL-3.0.txt']) assert(licenses.includes(required), 'Missing ' + required)
  for (const file of licenses) await copyFile(path.join(videoTools, 'licenses', file), path.join(sourceStage, file))
  await copyFile(recipe, path.join(sourceStage, path.basename(recipe)))
  await copyFile(sourceDescription, path.join(sourceStage, path.basename(sourceDescription)))
  const sourceName = 'TabSnap-v' + version + '-ffmpeg-source.zip'
  await mkdir(out, { recursive: true })
  run(tar, ['-a', '-cf', path.join(out, sourceName), '-C', sourceStage, ...archives.map((entry) => entry[2]),
    ...metadata, ...licenses, path.basename(recipe), path.basename(sourceDescription)])
  return sourceName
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
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 package on Windows x64.')
  await mkdir(cache, { recursive: true })
  const [sourceName, notices] = await Promise.all([videoRuntime(), thirdPartyNotices()])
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
        'package.json', 'electron/*.cjs', 'backend/{workspace,media,projects,score-assets}.cjs', 'shared/**', 'dist/**',
        ...dependencies,
        '!node_modules/pdf-lib/{es,dist,src}{,/**}',
        '!node_modules/pngjs/browser.js',
        '!**/*.{map,ts}', '!**/{CHANGELOG,README,README.md}',
      ],
      extraResources: [
        { from: path.join(videoTools, 'bin'), to: 'video-tools', filter: ['ffmpeg.exe', 'ffprobe.exe', '*.dll'] },
        { from: path.join(videoTools, 'licenses'), to: 'licenses', filter: ['*.txt'] },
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
  const forbidden = /(\.(mkv|mp4|mov|webm|avi|mpeg|mpg|m4v|pdf|log|map)$|node_modules\/vite|ffplay\.exe|^resources\/default_app\.asar)/i
  const archiveNames = listPackage(path.join(directory, 'resources', 'app.asar')).map((name) => name.replaceAll('\\', '/'))
  assert.deepEqual([...files.map(({ name }) => name), ...archiveNames].filter((name) => forbidden.test(name)), [])
  for (const required of ['/backend/score-assets.cjs', '/electron/score-track.cjs', '/electron/score-output.cjs']) {
    assert(archiveNames.includes(required), 'Missing desktop module ' + required)
  }
  const archivedPackages = archiveNames.flatMap((name) => {
    const packageName = /^\/node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/.exec(name)
    return packageName ? [packageName[1]] : []
  })
  assert.deepEqual(archivedPackages.sort(), [...runtimePackages].sort())
  const zipName = 'TabSnap-v' + version + '-win-x64.zip'
  const zip = path.join(out, zipName)
  await copyFile(path.join(root, 'THIRD-PARTY-NOTICES.md'), path.join(out, 'THIRD-PARTY-NOTICES.md'))
  const sourceCommit = run('git', ['rev-parse', 'HEAD'], true).trim()
  run(tar, ['-a', '-cf', zip, '-C', directory, '.'])
  const releaseStats = {
    version, sourceCommit, unpackedBytes: bytes(''), zipBytes: (await stat(zip)).size,
    ffmpegBytes: bytes('resources/video-tools/'), asarBytes: bytes('resources/app.asar'),
    electronBytes: files.filter((file) => !file.name.startsWith('resources/') &&
      !['RELEASE-NOTES.md', 'LICENSE-TabSnap.txt'].includes(file.name)).reduce((total, file) => total + file.bytes, 0),
    licenseBytes: bytes('resources/licenses/'), runtimes: runtimePackages,
    largest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 12),
  }
  await writeFile(path.join(out, 'build-metrics.json'), JSON.stringify(releaseStats, null, 2))
  await writeFile(path.join(out, 'SHA256SUMS.txt'), [
    await sha(zip) + '  ' + zipName, await sha(path.join(out, sourceName)) + '  ' + sourceName,
    await sha(path.join(out, 'THIRD-PARTY-NOTICES.md')) + '  THIRD-PARTY-NOTICES.md', '',
  ].join('\n'))
  console.log(JSON.stringify(releaseStats, null, 2))
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
