# TabSnap 第三方许可证 / Third-party notices

TabSnap v1.0.1-rc.1 · Windows x64

## Electron and Chromium

Electron 45.5.0 supplies Chromium 156.0.8078.109, Node.js 24.22.3 and the desktop runtime. The application directory includes the runtime's upstream `LICENSE.electron.txt` and `LICENSES.chromium.html`. Chromium's playback library `ffmpeg.dll` is distributed as a separate file from the upstream Electron artifact.

- [Electron 45.5.0 source and build configuration](https://github.com/electron/electron/tree/v45.5.0)
- [Chromium 156.0.8078.109 dependencies](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.109/DEPS)
- [Chromium media library source at 9db86ce5b5b454dfc96c435f9f0723012980c37f](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/) · [Electron 45.5.0 media patches](https://github.com/electron/electron/tree/v45.5.0/patches/ffmpeg) · [Electron build instructions](https://www.electronjs.org/docs/latest/development/build-instructions-gn)

## FFmpeg and FFprobe

TabSnap runs FFmpeg and FFprobe as command-line child processes. Both executables and their matching shared libraries are from the Windows x64 `8.1.3-TabSnap` build of FFmpeg at `a8029b6528` (GPL version 3 or later). Its statically linked optional libraries are x264 `0480cb05fa188d37ae87e8f4fd8f1aea3711f7ee` (GPL version 2 or later) and zlib `99623ef7097352da7993ba614161fd6a311e046e` (zlib license). The full build configurations and upstream license texts ship in `resources/licenses`.

- [Corresponding source ZIP with FFmpeg, x264, zlib and the build script](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/TabSnap-v1.0.1-rc.1-ffmpeg-source.zip)
- [Source revisions, checksums and rebuild instructions](https://github.com/Xiaoliudao/Tab-Snap/blob/v1.0.1-rc.1/docs/FFMPEG-BUILD.md) · [FFmpeg licensing information](https://ffmpeg.org/legal.html)

The build includes the MinGW-w64 C runtime and GCC runtime objects and ships `libwinpthread-1.dll`. Their upstream notices, including the GCC Runtime Library Exception and the winpthreads MIT and BSD notices, are in `resources/licenses`. The matching MSYS2 source packages include their build files.

- [MinGW-w64 CRT source](https://repo.msys2.org/mingw/sources/mingw-w64-crt-14.0.0.r777.g38da246f8-2.src.tar.zst)
- [MinGW-w64 winpthreads source](https://repo.msys2.org/mingw/sources/mingw-w64-winpthreads-14.0.0.r777.g38da246f8-2.src.tar.zst)
- [GCC/libgcc source](https://repo.msys2.org/mingw/sources/mingw-w64-gcc-16.2.0-7.src.tar.zst)

## JavaScript

React, React DOM and Scheduler (MIT) and Lucide React (ISC) are incorporated into the front-end bundle. pdf-lib and its dependencies, and pngjs, support PDF generation and PNG processing. Exact package versions and upstream license and notice texts are in `resources/licenses/JAVASCRIPT-LICENSES.txt`.

## Assets and fonts

The TabSnap icon is generated in this repository. The interface and title rasterization use locally available system fonts. The package ships no Windows font files or test media.

The original TabSnap source is licensed under the MIT License in this repository. Electron, FFmpeg, FFprobe and the other identified components retain their respective third-party license terms. The application invokes the video tools as separate programs over command-line arguments and data streams.
