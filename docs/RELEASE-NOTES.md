# TabSnap v1.0.0-rc.1 — Initial Public Release

**Pre-release notes.** The Windows ZIP is pending completion of its FFmpeg redistribution review. See [the binary publication checklist](PUBLICATION.md).

TabSnap extracts guitar tabs and other supported scores displayed in local videos. It suggests a score region, detects changes, handles supported playback highlights and scrolling or overlapping views, and stitches score fragments. Edit images, review joins, and lay out printable PDFs. The interface supports English and Simplified Chinese.

## Windows x64 portable setup

1. When the package is published, download `TabSnap-v1.0.0-rc.1-win-x64.zip` and `SHA256SUMS.txt` from the same release.
2. Run `Get-FileHash -Algorithm SHA256 .\TabSnap-v1.0.0-rc.1-win-x64.zip` in PowerShell and compare the result with the ZIP entry in `SHA256SUMS.txt`.
3. Extract the whole archive and double-click **TabSnap.exe**. The archive provides Electron, FFmpeg and FFprobe alongside the executable. Node.js, Python and FFmpeg do not need separate installation.

The app reads videos and generates PDFs locally. Projects retain score images and refer to the original video. If you move the video, reconnect it from the extraction workspace. Stored score images remain available for editing and export.

The candidate was tested by extracting the portable ZIP into a separate directory on a Windows x64 development machine with a restricted PATH. A clean Windows installation test remains pending. Check recommendations and joins against the original, especially for occlusions or moving overlays. The executable is unsigned. Windows SmartScreen may warn about it, and device policy may block it.

The [MIT License](../LICENSE) covers TabSnap's original code. Third-party notices ship in `resources/licenses`. The public release must include access to the complete corresponding sources and build materials for its FFmpeg distribution. See [the FFmpeg source review](FFMPEG-SOURCE-AUDIT.md).

## 简体中文

TabSnap 从本地视频提取已显示的吉他谱及其他受支持乐谱。支持选区推荐、谱面变化检测、光标与高亮过滤、滚动与重叠视窗处理、拼接、图像编辑和 PDF 排版。视频及导出均在本机处理。

便携包发布后，从同一 Release 下载 Windows x64 ZIP 与 `SHA256SUMS.txt`，用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对 ZIP。解压整个压缩包，再双击 **TabSnap.exe**。无需另装 Node.js、Python 或 FFmpeg。

候选版已在开发机的独立解压目录实测，干净 Windows 环境仍待验收。EXE 未签名，Windows 可能弹出 SmartScreen 提示或按设备策略阻止运行。请人工复核被遮挡的乐谱和不确定的拼接。TabSnap 自有源码采用 MIT，FFmpeg 的完整对应源码及构建资料随发行说明提供获取方式后，方可公开上传二进制包。
