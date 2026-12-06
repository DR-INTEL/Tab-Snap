# TabSnap 第三方许可证 / Third-party notices

TabSnap v1.0.0-rc.1 · Windows x64

## Electron and Chromium

Electron 45.5.0 supplies Chromium, Node.js and the desktop runtime. The distribution includes the runtime's upstream `LICENSE.electron.txt` and `LICENSES.chromium.html` in the application directory. The Chromium notices cover its bundled components, including its separate playback library.

Electron source: https://github.com/electron/electron/tree/v45.5.0

## FFmpeg and FFprobe

TabSnap runs FFmpeg and FFprobe as command-line child processes. The executables and their matching shared libraries come from the same BtbN Windows x64 GPL build, `n8.1.3-41-ga8029b6528-20261126`. This build reports `--enable-gpl`, `--enable-version3`, `--enable-shared` and no `--enable-nonfree`. The release includes the upstream GPL text and the full configuration from both executables in `resources/licenses`.

- Build release, binary and SHA-256: https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-26-12-56
- FFmpeg revision: https://github.com/FFmpeg/FFmpeg/commit/a8029b6528
- Build recipes: https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/d05871a
- FFmpeg licensing information: https://ffmpeg.org/legal.html

The above identifies the upstream source and build configuration. Before public redistribution, provide the full corresponding source for the shipped build, including the versions of its GPL-linked dependencies and the build scripts, alongside the binary download. This candidate is for local acceptance.

## JavaScript

React, React DOM and Scheduler (MIT) and Lucide React (ISC) are incorporated into the front-end bundle. pdf-lib and its dependencies, and pngjs, support PDF generation and PNG processing. Exact package versions and the upstream license and notice texts are in `resources/licenses/JAVASCRIPT-LICENSES.txt`. The candidate contains no separate PDF rendering library. It draws the preview from the same page dimensions and score coordinates used by the exporter.

## Assets and fonts

The TabSnap icon is generated in this repository. The interface and title rasterization use locally available system fonts. The package ships no Windows font files or test media.

The original TabSnap source is licensed under the MIT License in this repository. Electron, FFmpeg, FFprobe and the other identified components retain their respective third-party license terms. The application invokes the video tools as separate programs over command-line arguments and data streams.
