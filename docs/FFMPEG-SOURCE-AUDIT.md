# FFmpeg binary redistribution review

## v1.0.1-rc.1

Both command-line executables are built from FFmpeg `a8029b6528` with shared libraries, GPLv3 and automatic library discovery disabled. The x264 and zlib source archives cover the two enabled optional external libraries. The Windows DLL audit identifies the FFmpeg libraries, the bundled MSYS2 winpthreads DLL and Windows system libraries. The build contains GCC and MinGW-w64 runtime code, with the corresponding versioned source links and notice files recorded. The release attaches the verified source archives, build recipe, configurations, binary hashes and DLL imports in a source ZIP. [Build instructions and source pins](FFMPEG-BUILD.md) · [Third-party notices](../THIRD-PARTY-NOTICES.md)

The separate Chromium playback library comes from the unchanged Electron 45.5.0 Windows x64 distribution. The Chromium dependency revision and Electron patches are identified in the same third-party notices.

## Historical BtbN candidate for v1.0.0-rc.1

The previous Windows x64 candidate used FFmpeg and FFprobe from `ffmpeg-n8.1.3-41-ga8029b6528-win64-gpl-shared-8.1.zip`, published in BtbN's `autobuild-2026-11-26-12-56` release. The upstream archive SHA-256 is `faed69386a7dd56f4d5d2d62f1e2a19c82a5996914b854ee709b8dd4fa15fe00`. Both programs reported `n8.1.3-41-ga8029b6528-20261126`, `--enable-gpl`, `--enable-version3` and `--enable-shared`. [Upstream assets and checksums](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/expanded_assets/autobuild-2026-11-26-12-56)

The Windows ZIP contains both tools and seven matching `av*`/`sw*` DLLs. The configure output includes x264, x265, libvpx, libaom, dav1d, Opus, libass, FreeType, HarfBuzz and other external components. The build uses static dependency discovery flags for the external components, so the shared distribution also embeds third-party code in the FFmpeg DLLs. The packaged `FFMPEG-BUILD.txt` lists the full configure line for each executable.

## Source and notice status

- The exact FFmpeg source revision and the BtbN build recipe revision are known. Snapshots and local SHA-256 values are retained separately for review. The BtbN upstream archive includes the GPLv3 text, and the candidate ships it with the binary configuration. [FFmpeg source revision](https://github.com/FFmpeg/FFmpeg/commit/a8029b6528) · [BtbN recipe revision](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/d05871a)
- The pinned release assets do not provide a verified complete corresponding-source bundle for the linked components. The recipe tree identifies many pinned revisions. A complete release requires the relevant source snapshots, required submodules, patches and scripts to be collected and checked against the shipped Windows build, with the applicable third-party notices. [BtbN maintainer on dependency pins](https://github.com/FFmpeg-Builds/FFmpeg-Builds/issues/661) · [GPLv3 sections 1 and 6](https://www.gnu.org/licenses/gpl-3.0.en.html)
- Electron/Chromium upstream notices and actual versions of the included JavaScript libraries are recorded with the candidate. TabSnap's original code uses MIT. The video executables are independent processes invoked with arguments and media streams. The MIT grant stays scoped to TabSnap's own code and documentation. [Third-party notices](../THIRD-PARTY-NOTICES.md)

The pinned BtbN assets lacked verified corresponding sources for the full DLL build. The new release uses the locally built configuration documented above and continues to provide x264 for fallback video previews. [FFmpeg legal guidance](https://ffmpeg.org/legal.html)
