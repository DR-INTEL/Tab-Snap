# Public release checklist

TabSnap's public source repository is [Xiaoliudao/Tab-Snap](https://github.com/Xiaoliudao/Tab-Snap), with `main` as its default branch. The original application code is licensed under MIT. The Windows x64 portable build uses the existing unsigned distribution approach.

1. Keep private media, test exports, build outputs, user data and credentials outside the source repository. Use only the synthetic example for public screenshots.
2. Test the actual portable ZIP in an isolated extraction directory using the packaged UI. Record the environment and scope of validation.
3. Include the corresponding source and redistribution notices for the exact FFmpeg build and its linked components alongside the binary. Record both commands' configuration in `resources/licenses`. [Release build recipe and source pins](FFMPEG-BUILD.md) · [FFmpeg licensing guidance](https://ffmpeg.org/legal.html)
4. Preserve the unsigned status notice. [Windows SmartScreen guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)
5. Build from the intended source commit and use that commit for the Git tag. Publish the portable ZIP, SHA-256 file, third-party notices and corresponding source. Re-download and verify the published release artifacts.
