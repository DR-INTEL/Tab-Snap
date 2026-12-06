const path = require('node:path')
const { mkdirSync, statSync, writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { binaries } = require('../electron/video.cjs')

const root = path.join(__dirname, '..')
const work = path.join(root, 'tmp', 'fixtures')
const output = path.join(root, 'fixtures', 'Fingerstyle Study.mp4')
const ffmpeg = binaries().ffmpeg
mkdirSync(work, { recursive: true })

const sources = ['scripts/draw-demo.ps1', 'scripts/demo.cjs', 'fixtures/studio-guitar.png']
if (statSync(output, { throwIfNoEntry: false })?.mtimeMs > Math.max(...sources.map((file) => statSync(path.join(root, file)).mtimeMs))) {
  process.exit(0)
}

execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
  path.join(__dirname, 'draw-demo.ps1'), '-Output', work], { cwd: root, stdio: 'inherit', windowsHide: true })

const segments = [[0, 8.4], [1, 7.4], [2, 0.6], [3, 7.6], [0, 8]]
for (const [index, [page, duration]] of segments.entries()) {
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', 'score-' + page + '.png',
    '-t', String(duration), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '17', '-pix_fmt', 'yuv420p', '-threads', '4', 'clip-' + index + '.mp4',
  ], { cwd: work, stdio: 'inherit', windowsHide: true })
}
writeFileSync(path.join(work, 'clips.txt'), segments.map((_, index) => "file 'clip-" + index + ".mp4'").join('\n'))
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', 'clips.txt',
  '-c', 'copy', '-movflags', '+faststart', output], { cwd: work, stdio: 'inherit', windowsHide: true })
