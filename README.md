<img src="public/tabsnap.png" alt="" width="80" height="80">

# TabSnap

[简体中文](README.zh-CN.md)

TabSnap extracts guitar tabs and other supported scores already shown in local teaching videos. Confirm a score region, capture and edit the fragments, then lay out a practice PDF. All media processing runs locally. The Windows app and browser development workspace share the same interface and English and Simplified Chinese translations.

![TabSnap for Windows showing a synthetic guitar lesson and its selected score region](docs/media/tabsnap-windows.png)

## Features

- Suggest a score region using samples from several points in the video. Move, resize or override the suggestion.
- Detect changes in the score, suppress supported playback highlights or cursors, and capture fixed pages, overlapping views or scrolling scores.
- Stitch overlapping fragments, review uncertain joins, and crop or enhance score images while keeping the originals available.
- Preview page layout, adjust spacing and page breaks, and export a printable PDF. Save the project to resume later.

## Windows x64 downloads

See [GitHub Releases](https://github.com/Xiaoliudao/Tab-Snap/releases) for published portable builds. The **v1.0.0-rc.1** ZIP is awaiting its binary redistribution review. Once published, download the ZIP, check its SHA-256 against the release checksum, extract the entire archive, and double-click **TabSnap.exe**. The archive contains the desktop runtime and video tools. Windows may warn about unsigned builds or block them under device policy. [Release notes](docs/RELEASE-NOTES.md) · [Third-party notices](THIRD-PARTY-NOTICES.md)

## Use TabSnap

1. Import or drop a local MP4, MKV, MOV, AVI, WebM, M4V, MPG or MPEG. Check the recommended box against measure numbers, fingering and rhythm markings.
2. Pick a mode or use the display-style detector. Try a short section before extracting the full video. Use frame stepping and capture to add a missing view.
3. In **Edit**, select and reorder images, adjust crops or enhancements, and review the joins. Compare adjusted results with their original images.
4. In **PDF Layout**, set the paper size, orientation, margins and spacing. Select a row to adjust its size or insert a page break, then save the PDF. A4 portrait is the default.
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
| `npm run package:win` | Builds the Windows x64 directory, ZIP and checksums. The first build fetches a pinned video tools archive and checks its SHA-256. |
| `npm run verify:desktop` | Extracts the candidate ZIP to Windows temporary storage and checks the actual desktop workflow. The local real-video regression requires `花之舞.mkv`. |
| `node scripts/verify-desktop-formats.cjs` | Checks five containers with synthetic clips and refreshes the product screenshot. |

TabSnap uses React, TypeScript and Vite for the UI, Node.js worker threads and FFmpeg for processing, pdf-lib for export, and Electron for the desktop shell. The desktop shell serves the bundled assets over an Electron protocol and uses IPC for system actions. The browser uses the shared Node workspace through its local HTTP API.

The original TabSnap code is available under the [MIT License](LICENSE). Bundled third-party software retains its own terms. [Roadmap](docs/PLAN.md) · [Publication checklist](docs/PUBLICATION.md)
