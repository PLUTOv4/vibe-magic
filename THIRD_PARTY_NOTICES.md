# Third-party notices

Vibe Magic's own code is under the PolyForm Noncommercial License 1.0.0 (see `LICENSE`). The components below come from other projects and keep their own licenses.

## Included in this repository

| Component | Where | License | Full text |
|---|---|---|---|
| [Pretendard](https://github.com/orioncactus/pretendard) 1.3.9, variable | `src/fonts/PretendardVariable.woff2` | SIL Open Font License 1.1 | `src/fonts/LICENSE-Pretendard.txt` |
| [html-to-image](https://github.com/bubkoo/html-to-image) | `src/vendor/html-to-image.js` (PNG export) | MIT | `src/vendor/LICENSE-html-to-image.txt` |
| Icon shapes similar to [Lucide](https://github.com/lucide-icons/lucide) and [Feather](https://github.com/feathericons/feather) | some icons in `src/icons.js` | ISC and MIT | `src/LICENSE-icons.txt` |

### Pretendard

The font file is the original release file, unchanged (internal name "Pretendard Variable", version 1.309, © Kil Hyung-jin). The OFL allows it to be bundled with software and distributed with it, including in software that is sold, as long as the license is distributed with it. Its license file sits next to the font in the source and in every build. The font may not be sold on its own, and a modified version may not use the reserved names Pretendard, Source, Inter or M PLUS 1. Documents made with Vibe Magic, such as PDFs, may contain the font; the OFL places no conditions on them.

## Installed by npm (runtime)

`npm install` fetches these packages; they are not stored in this repository. A build copies them into `app\resources\app\node_modules`, each with its own license file.

| Package | Used for | License |
|---|---|---|
| [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | the Claude API chat panel and beginner mode | Apache-2.0 |
| [@opentelemetry/api](https://github.com/open-telemetry/opentelemetry-js) | dependency of the SDK | Apache-2.0 |
| [json-schema-to-ts](https://github.com/ThomasAribart/json-schema-to-ts), [ts-algebra](https://github.com/ThomasAribart/ts-algebra) | dependency of the SDK | MIT |
| [standardwebhooks](https://github.com/standard-webhooks/standard-webhooks), [@stablelib/base64](https://github.com/StableLib/stablelib) | dependency of the SDK | MIT |
| [@babel/runtime](https://github.com/babel/babel) | dependency of the SDK | MIT |
| [fast-sha256](https://github.com/dchest/fast-sha256-js) | dependency of the SDK | Unlicense |

## Part of a build

| Component | Where | License | Full text |
|---|---|---|---|
| [Electron](https://www.electronjs.org) and Chromium | `app\` in a build | MIT, plus the licenses of Chromium's parts | `app\LICENSE`, `app\LICENSES.chromium.html` |

### FFmpeg in Electron

Electron loads FFmpeg from `ffmpeg.dll` (LGPL 2.1); its notice is part of `LICENSES.chromium.html`. Electron's standard copy can play H.264 and AAC, which are covered by patents. Vibe Magic does not play audio or video, so `node scripts/build.js --free-ffmpeg` replaces that file with the copy Electron publishes without those codecs (`ffmpeg-v<version>-win32-x64.zip` from the Electron release). The build also uses that copy automatically when the zip is already in the Electron download cache.

## Used only for building

These tools are installed by the build into `%LOCALAPPDATA%\VibeMagic-build`. They are not part of the source or of the app.

| Component | Used for | License |
|---|---|---|
| [@electron/packager](https://github.com/electron/packager) | packaging the app | BSD-2-Clause |
| [acorn](https://github.com/acornjs/acorn) | generating the Korean UI (`scripts/i18n.js`) | MIT |
| C# compiler of the .NET Framework (part of Windows) | compiling the `VibeMagic.exe` launcher | Windows component; the launcher is Vibe Magic's own code |

## System fonts

The styles name Segoe UI, Malgun Gothic, Consolas, Cascadia Code, Apple SD Gothic Neo and D2Coding as fallbacks. None of these font files are included. When Vibe Magic makes a PDF, the glyphs it uses may be embedded in the file, which these fonts permit.

## Names of other products

Claude and Claude Code (Anthropic), Codex (OpenAI), Gemini (Google) and Visual Studio Code (Microsoft) are named only to say which tools Vibe Magic can connect to or open. Vibe Magic is not affiliated with or endorsed by their owners, and none of their logos are used.

## Artwork and media

The app icon in `assets/` and the screenshots in `media/` were made for this project.

The demo video in `media/` uses an original score. Its piano sound comes from the Salamander Grand Piano samples by Alexander Holm, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); the same credit is shown at the end of the video.
