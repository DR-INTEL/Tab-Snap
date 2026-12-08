<img src="public/tabsnap.png" alt="" width="80" height="80">

# TabSnap

[简体中文](README.zh-CN.md)

TabSnap extracts guitar tabs and other supported scores already shown in local teaching videos. Confirm a score region, capture and edit the fragments, then lay out a practice PDF. All media processing runs locally. The Windows app and browser development workspace share the same interface and English and Simplified Chinese translations.

![TabSnap for Windows showing a synthetic guitar lesson and its selected score region](docs/media/tabsnap-windows.png)

## Features

- Suggest a score region using samples from several points in the video. Move, resize or override the suggestion.
- Detect where a score is present, including semi-transparent overlays. Track changes in notation while suppressing supported playback cursors, colored highlights and moving backgrounds.
- Capture fixed pages, overlapping views or scrolling scores. Recover cleaner images from matching frames and filter consecutive repeat captures.
- Stitch overlapping fragments, review uncertain joins, and crop or enhance score images while keeping the originals available.
- Choose the image version for each fragment or for the whole document. Editing, page preview and PDF export share the selected images and the preview's page layout. Save the project to resume later.

## Windows x64 downloads

Download the **v1.0.1-rc.1** Windows x64 pre-release. Check the ZIP against `SHA256SUMS.txt` from the same release, extract the entire archive, and double-click **TabSnap.exe**. The archive contains the desktop runtime and video tools. Windows may warn about unsigned builds or block them under device policy. [Windows portable ZIP](https://github.com/Xiaoliudao/Tab-Snap/releases/download/v1.0.1-rc.1/TabSnap-v1.0.1-rc.1-win-x64.zip) · [GitHub Release and checksums](https://github.com/Xiaoliudao/Tab-Snap/releases/tag/v1.0.1-rc.1) · [Third-party notices](THIRD-PARTY-NOTICES.md)

## Use TabSnap

1. Import or drop a local MP4, MKV, MOV, AVI, WebM, M4V, MPG or MPEG. Check the recommended box against measure numbers, fingering and rhythm markings.
2. Pick a mode or use the display-style detector. Use **Overlapping views** if the current score view moves to partly repeated measures. Try a short section before extracting the full video. Frame stepping and manual capture can add a missing view.
3. In **Edit**, select and reorder images, adjust crops or enhancements, and review the joins. Automatic image selection uses a cleaned or recovered image when available and the original crop as a fallback. Choose an image version for an individual fragment or apply it to all fragments.
4. In **PDF Layout**, check the image-source labels, paper size, margins and spacing. Select a row to resize it or insert a page break, then save the PDF. A4 portrait is the default.
5. Save the project to resume later. Projects retain score images and use a reference to the original video. Reconnect a moved source from the workspace. Stored images can still be edited and exported when a video is unavailable.

Videos and PDFs are processed locally without an account or cloud service. On Windows the app stores settings and projects under `%APPDATA%\TabSnap`. Use **Settings and help** to review temporary storage, clear expired workspace files or switch languages. The desktop build reads the selected video at its original path and uses a temporary playback preview when needed.

A video needs a reasonably legible displayed score. Check fine symbols after aggressive enhancement or manual cropping. For moving overlays, occluded sections and ambiguous joins, compare the result with the source. Complex formats outside the tested set may require a different preview or manual region correction.

[Detailed usage and controls in Chinese](README.zh-CN.md) · [Validation records](docs/VALIDATION.md)

## Develop and build

Install Node.js 22.12 or later on Windows and run `npm ci` from the project. Double-click **启动 TabSnap 网页版.bat** for the development workspace, or use the commands below. The first development launch generates the synthetic example locally.

| Command | Result |
| --- | --- |
| `npm run dev` | Opens a loopback-only Vite and Node service at [127.0.0.1:5173](http://127.0.0.1:5173/) with hot reload. |
| `npm run build` | Type-checks and builds the production React assets. |
| `npm run start:desktop` | Builds the assets and starts the development Electron app. |
| `npm test` | Runs extraction, image, layout and project storage tests. |
| `npm run package:win` | Builds the Windows x64 directory, portable and corresponding source ZIPs, and checksums. Prepare the matching inputs using the [video tools build instructions](docs/FFMPEG-BUILD.md). |
| `npm run verify:desktop` | Extracts the candidate ZIP to Windows temporary storage and checks the actual desktop workflow. The local real-video regression requires `花之舞.mkv`. |
| `node scripts/verify-desktop-formats.cjs` | Checks five containers with synthetic clips and refreshes the product screenshot. |

TabSnap uses React, TypeScript and Vite for the UI, Node.js worker threads and FFmpeg for processing, pdf-lib for export, and Electron for the desktop shell. The desktop shell serves the bundled assets over an Electron protocol and uses IPC for system actions. The browser uses the shared Node workspace through its local HTTP API.

The original TabSnap code is available under the [MIT License](LICENSE). Bundled third-party software retains its own terms. [Roadmap](docs/PLAN.md) · [Publication checklist](docs/PUBLICATION.md)
