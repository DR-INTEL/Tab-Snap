# TabSnap v1.0.1-rc.1 — Improved Score Extraction & PDF Export

## English

- **Score extraction.** The extractor detects semi-transparent scores and skips sections where no score is displayed. It compares notation across frames to reduce repeat captures caused by moving backgrounds, playback cursors and colored measure highlights.
- **Cleaner PDF output.** Matching frames can recover notation under moving overlays. Overlapping views can be joined into score rows. Edit, PDF preview and export use the same selected image versions. By default, TabSnap uses the cleaned or recovered image when available. You can choose the original or an applied enhancement and check the source labels before export.
- **Windows and Web.** Both builds use the same extraction and PDF engine. Processing stays on your computer. The interface supports English and Simplified Chinese. The Windows package includes the desktop runtime and video tools.

### Windows x64 portable setup

1. Download the entire Windows ZIP and `SHA256SUMS.txt` from this pre-release. [Windows portable ZIP](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/TabSnap-v1.0.1-rc.1-win-x64.zip) · [SHA-256 checksums](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/SHA256SUMS.txt)
2. In PowerShell, run `Get-FileHash -Algorithm SHA256 .\TabSnap-v1.0.1-rc.1-win-x64.zip` and compare the hash with the ZIP entry in `SHA256SUMS.txt`.
3. Extract all files and double-click **TabSnap.exe**. A separate installation of Node.js, Python or FFmpeg is unnecessary.

The executable is unsigned. Windows SmartScreen may warn about it and managed device policy may block it. Review very faint notation, moving score regions or uncertain overlaps against the original video. The release uses a smaller FFmpeg build for local decoding, analysis and the playback preview. The latest real-video workflow checks used the shared Web workspace. Verification of this portable build covered the build itself and its contents. A fresh video-to-PDF run in the desktop app and testing on a clean Windows installation remain unverified.

## 简体中文

- **乐谱提取。** 支持半透明谱面和无谱区间过滤。根据连续画面中的音符和谱面结构判断更新，减少演奏背景、播放光标和彩色小节高亮引起的重复截图。
- **清理与 PDF。** 可用同一段乐谱的多帧恢复被移动覆盖层遮挡的内容，并把有重叠的小节拼成谱行。编辑、PDF 预览与导出共用选中的谱图。自动模式优先使用可用的清理或恢复图，也可手动选择原图或已应用的增强版，在导出前通过图像来源标签核对。
- **桌面与网页。** 共用提取与 PDF 引擎，支持中英文，视频和 PDF 在本机处理。Windows 便携包自带桌面运行环境和视频工具。

从本次预发行下载 Windows x64 ZIP 和 `SHA256SUMS.txt`。用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对 ZIP，完整解压后双击 **TabSnap.exe**。无需另装 Node.js、Python 或 FFmpeg。 [Windows 便携包](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/TabSnap-v1.0.1-rc.1-win-x64.zip) · [SHA-256 校验值](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/SHA256SUMS.txt)

EXE 未签名，Windows 可能显示 SmartScreen 提示，受管理设备可能阻止运行。请对照原视频检查很淡的音符、移动选区和不确定的拼接。随包 FFmpeg 用于本地解码、分析与预览。两段真实样本的完整流程验收来自网页版，本次桌面版验证覆盖构建和随包文件。真实视频在新桌面版的完整操作流程以及全新 Windows 环境尚无实测结果。

## Licenses / 许可证

TabSnap's original code uses MIT. The binary archive includes the third-party license texts. The separate matching FFmpeg source asset includes the build recipe and binary checksums. / TabSnap 自有代码采用 MIT 许可证。第三方许可证随包提供，FFmpeg 对应源码包含构建脚本和二进制校验值。

[MIT License](https://github.com/Xiaoliudao/Tab-Snap/blob/v1.0.1-rc.1/LICENSE) · [Third-party notices / 第三方声明](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/THIRD-PARTY-NOTICES.md) · [FFmpeg source / 对应源码](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/TabSnap-v1.0.1-rc.1-ffmpeg-source.zip)
