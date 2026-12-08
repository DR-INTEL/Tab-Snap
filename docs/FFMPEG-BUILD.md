# Windows FFmpeg build · TabSnap v1.0.1-rc.1

TabSnap uses this Windows x64 FFmpeg and FFprobe build in separate command-line processes. The source ZIP for this release includes the three unmodified source archives, `build-win-video-tools.sh`, license texts, both tools' build configurations, their SHA-256 hashes and their Windows DLL imports.

| Local archive | Upstream source revision | SHA-256 |
| --- | --- | --- |
| `FFmpeg-a8029b6528.tar.gz` | [FFmpeg a8029b6528](https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/a8029b6528) | `dd372aee4aba2c788c08657de1b4145ca7c48e03ca066236606b8743bc9d9a3a` |
| `libx264-0480cb0.tar.gz` | [x264 0480cb05fa188d37ae87e8f4fd8f1aea3711f7ee](https://codeload.github.com/mirror/x264/tar.gz/0480cb05fa188d37ae87e8f4fd8f1aea3711f7ee) | `d0967a1348c85dfde363bb52610403be898171493100561efa0dd05d5fd1ae50` |
| `zlib-99623ef.tar.gz` | [zlib 99623ef7097352da7993ba614161fd6a311e046e](https://codeload.github.com/madler/zlib/tar.gz/99623ef7097352da7993ba614161fd6a311e046e) | `f0d590dd90243a12f551ee13359bf6c634249c55b316fa2b7dbecabe7ae9a904` |

## Build from source

Use the MSYS2 **UCRT64** shell on Windows x64. Install the base build tools and the UCRT64 compiler, package-config and assembler packages. Use a build location without spaces or non-ASCII characters. [MSYS2 UCRT64 instructions](https://www.msys2.org/docs/environments/)

```bash
pacman -S --needed make diffutils mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-pkgconf mingw-w64-ucrt-x86_64-nasm
bash build-win-video-tools.sh /c/tabsnap-video/sources /c/tabsnap-video/runtime
(cd /c/tabsnap-video/runtime && sha256sum -c BINARIES.sha256)
```

Place the three archives from the table in `sources`. Use a new directory for the second argument. The script builds zlib and x264 statically, then links them into the shared FFmpeg build. Only these two optional external libraries are enabled. The video tools use Windows system libraries and the MSYS2 winpthreads DLL. `bin`, `licenses`, `BINARIES.sha256` and `DLL-IMPORTS.txt` form the package input. Use the FFmpeg configuration and compiler versions in `licenses/FFMPEG-BUILD.txt` to compare builds. MSYS2 package updates or PE timestamps can change rebuilt binary hashes.

The release recipe used GNU Make 4.4.1, GCC 16.2.0 (MSYS2 package revision 7), binutils 2.47 (revision 5), NASM 3.02 and MinGW-w64 CRT/winpthreads `14.0.0.r777.g38da246f8-2`. The runtime includes winpthreads from that signed MSYS2 package. The package source archives below provide the upstream code and MSYS2 build files for the exact releases.

- [MinGW-w64 winpthreads 14.0.0.r777.g38da246f8-2 source](https://repo.msys2.org/mingw/sources/mingw-w64-winpthreads-14.0.0.r777.g38da246f8-2.src.tar.zst) · [MSYS2 UCRT64 binary record](https://packages.msys2.org/packages/mingw-w64-ucrt-x86_64-libwinpthread)
- [MinGW-w64 CRT 14.0.0.r777.g38da246f8-2 source](https://repo.msys2.org/mingw/sources/mingw-w64-crt-14.0.0.r777.g38da246f8-2.src.tar.zst) · [MinGW-w64 source revision](https://github.com/mingw-w64/mingw-w64/tree/38da246f8b5ba7bf4a8c7f01fca63febd2de53a1)
- [GCC/libgcc 16.2.0-7 source](https://repo.msys2.org/mingw/sources/mingw-w64-gcc-16.2.0-7.src.tar.zst) · [MSYS2 UCRT64 runtime record](https://packages.msys2.org/packages/mingw-w64-ucrt-x86_64-libgcc)

To package TabSnap, set the build input paths from PowerShell, then run the package command from the TabSnap checkout.

```powershell
$env:TABSNAP_VIDEO_SOURCES = 'C:\tabsnap-video\sources'
$env:TABSNAP_VIDEO_TOOLS = 'C:\tabsnap-video\runtime'
npm run package:win
```

The default inputs are `tmp/win-video-sources` and `tmp/win-video-tools` in the checkout. Builds write to `release/desktop/v<version>`. See the sibling third-party notice in the Windows archive or the [release assets](https://github.com/Xiaoliudao/Tab-Snap/releases/tag/v1.0.1-rc.1).
