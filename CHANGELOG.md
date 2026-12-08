# Changelog

## 1.0.1-rc.1

- Detects score presence and filters empty intervals, with support for semi-transparent scores and moving video backgrounds.
- Tracks changes in notation across frames to reduce repeat captures from playback cursors and colored measure highlights.
- Recovers clean score images from matching frames and joins overlapping views into score rows.
- Shares the selected image version across editing, PDF preview and PDF export. The cleanup is selected automatically when available. Users can switch to the original or an applied enhancement.
- Includes updated Simplified Chinese and English controls, a smaller Windows video runtime and the exact corresponding video tool sources and build recipe.

## 1.0.0-rc.1

- Integrated the shared Web workspace into the standalone Windows x64 Electron app.
- Added native video import and relinking, PDF saving, local project recovery, window placement, bilingual desktop menus, cache controls and About.
- Bundled matching FFmpeg and FFprobe executables with shared libraries and their license and build notices.
- Added a Windows icon, a portable ZIP, SHA-256 checksums and packaged-application validation.

## 0.2.0 · Development baseline

- Added playback cursor recovery, overlap alignment, scrolling score extraction and bilingual UI.
- Moved everyday development to the local browser workspace with HMR.
- Added automatic regions, editable score images and PDF layout, and project persistence in the browser.
