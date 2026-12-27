# External Binaries (`build/bin/`)

Compiled `.exe` and `.dll` binaries are intentionally excluded from Git (`*.exe`, `*.dll` in `.gitignore`).
Place the required Windows x64 binaries below before running `npm run electron:build` or `npm run electron:installer` (`electron-builder` packages `build/bin/` into `resources/bin/`).

## Required Files in `build/bin/`

| Relative Path | Purpose | Upstream Source |
| :--- | :--- | :--- |
| `build/bin/ffmpeg.exe` | Audio/video transcoding and `.bk2` pre-scaling (`mediaStudio.ts`) | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (`win64-gpl-shared`) |
| `build/bin/ffprobe.exe` | Media stream/resolution inspection (`mediaStudio.ts`) | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (`win64-gpl-shared`) |
| `build/bin/avcodec-62.dll` | FFmpeg shared codec runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/avdevice-62.dll` | FFmpeg shared device runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/avfilter-11.dll` | FFmpeg shared filtergraph runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/avformat-62.dll` | FFmpeg shared muxer/demuxer runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/avutil-60.dll` | FFmpeg shared utility runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/swresample-6.dll` | FFmpeg audio resampling runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |
| `build/bin/swscale-9.dll` | FFmpeg video scaling runtime | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) |

## Additional Helper Binaries (Packaged Separately)

| Relative Path | Purpose | Upstream Source |
| :--- | :--- | :--- |
| `reference-schemas/texconv.exe` | PNG/JPG/DDS texture conversion (`BC7_UNORM` / `BC3_UNORM`) | [microsoft/DirectXTex](https://github.com/microsoft/DirectXTex/releases) |
| `native-unlocker/build/GorillaOodleHelper.exe` | Local Oodle `.cak` extraction helper (`oodleHelper.ts`) | Built from `native-unlocker/` (`CMakeLists.txt` / `build.bat`) |
| `tools/rad/` *(downloaded on demand)* | RAD Video Tools (`binkconv`) for `.bk2` encoding | [RAD Game Tools](https://www.radgametools.com/) |

> **Note:** TypeScript checking (`tsc --noEmit`), Vite bundling (`npm run build`), and unit tests run cleanly on fresh clones without these `.exe`/`.dll` binaries.
