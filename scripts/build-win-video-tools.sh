#!/usr/bin/env bash
set -euo pipefail

if [[ ${MSYSTEM:-} != UCRT64 || $# != 2 ]]; then
  echo 'Run in MSYS2 UCRT64: bash build-win-video-tools.sh SOURCE_ARCHIVE_DIR NEW_OUTPUT_DIR' >&2
  exit 1
fi

sources="$(cd "$1" && pwd)"
mkdir "$2"
output="$(cd "$2" && pwd)"
work="$output/build"
prefix="$work/dependencies"
mkdir -p "$prefix/include" "$prefix/lib" "$output/bin" "$output/licenses"
jobs=${TABSNAP_BUILD_JOBS:-8}

(
  cd "$sources"
  sha256sum -c <<'SUMS'
dd372aee4aba2c788c08657de1b4145ca7c48e03ca066236606b8743bc9d9a3a  FFmpeg-a8029b6528.tar.gz
d0967a1348c85dfde363bb52610403be898171493100561efa0dd05d5fd1ae50  libx264-0480cb0.tar.gz
f0d590dd90243a12f551ee13359bf6c634249c55b316fa2b7dbecabe7ae9a904  zlib-99623ef.tar.gz
SUMS
)

unpack() {
  mkdir "$work/$1"
  tar -xf "$sources/$2" -C "$work/$1" --strip-components=1
}

unpack zlib zlib-99623ef.tar.gz
unpack x264 libx264-0480cb0.tar.gz
unpack ffmpeg FFmpeg-a8029b6528.tar.gz

(
  cd "$work/zlib"
  make -f win32/Makefile.gcc -j"$jobs" libz.a
  cp zlib.h zconf.h "$prefix/include/"
  cp libz.a "$prefix/lib/"
  cp LICENSE "$output/licenses/ZLIB.txt"
)

(
  cd "$work/x264"
  ./configure --host=x86_64-w64-mingw32 --prefix="$prefix" --enable-static --enable-pic \
    --disable-cli --disable-lavf --disable-swscale --disable-opencl
  make -j"$jobs"
  make install
  cp COPYING "$output/licenses/X264-GPL-2.0.txt"
)

(
  cd "$work/ffmpeg"
  export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"
  ./configure --prefix=/tabsnap/video-tools --target-os=mingw32 --arch=x86_64 --extra-version=TabSnap \
    --disable-autodetect --disable-debug --disable-doc --disable-ffplay --disable-network \
    --disable-static --enable-shared --disable-pthreads --enable-w32threads \
    --enable-gpl --enable-version3 --enable-libx264 --enable-zlib --pkg-config-flags=--static \
    --extra-cflags="-I../dependencies/include" --extra-ldflags="-L../dependencies/lib -static-libgcc"
  grep -q '^CONFIG_LIBX264=yes$' ffbuild/config.mak
  grep -q '^CONFIG_ZLIB=yes$' ffbuild/config.mak
  make -j"$jobs"
  make install DESTDIR="$work/install"
  cp "$work/install/tabsnap/video-tools/bin/"{ffmpeg.exe,ffprobe.exe,*.dll} "$output/bin/"
  cp COPYING.GPLv3 "$output/licenses/FFMPEG-GPL-3.0.txt"
  cp COPYING.LGPLv2.1 "$output/licenses/FFMPEG-LGPL-2.1.txt"
  cp COPYING.LGPLv3 "$output/licenses/FFMPEG-LGPL-3.0.txt"
)

# GCC's Windows runtime uses winpthreads through avutil. Ship the signed MSYS2
# package's DLL beside FFmpeg so the tools can start with the normal Windows PATH.
cp "$MINGW_PREFIX/bin/libwinpthread-1.dll" "$output/bin/"
licenses="$MINGW_PREFIX/share/licenses"
cp "$licenses/libwinpthread/COPYING" "$output/licenses/MINGW-WINPTHREADS.txt"
cp "$licenses/crt/COPYING" "$output/licenses/MINGW-CRT.txt"
cp "$licenses/crt/COPYING.MinGW-w64-runtime.txt" "$output/licenses/MINGW-CRT-RUNTIME.txt"
cp "$licenses/crt/COPYING.MinGW-w64.txt" "$output/licenses/MINGW-W64.txt"
cp "$licenses/libgcc/COPYING.RUNTIME" "$output/licenses/GCC-RUNTIME-EXCEPTION.txt"
cp "$licenses/libgcc/COPYING3" "$output/licenses/GCC-GPL-3.0.txt"

{
  printf '%s\n' 'FFmpeg a8029b6528' 'x264 0480cb05fa188d37ae87e8f4fd8f1aea3711f7ee' 'zlib 99623ef7097352da7993ba614161fd6a311e046e'
  gcc --version | head -n 1
  nasm -v
  pacman -Q mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-crt mingw-w64-ucrt-x86_64-binutils \
    mingw-w64-ucrt-x86_64-libwinpthread
  for program in ffmpeg ffprobe; do
    "$output/bin/$program.exe" -version
  done
} > "$output/licenses/FFMPEG-BUILD.txt"

(
  cd "$output"
  sha256sum bin/* > BINARIES.sha256
  for file in bin/*; do
    echo "$file"
    objdump -p "$file" | sed -n '/DLL Name:/s/^[[:space:]]*//p'
  done > DLL-IMPORTS.txt
)
