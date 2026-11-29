# Third-party notices

Crux is MIT licensed (see [LICENSE](LICENSE)). It includes or ships the
third-party components below. Their licenses still apply to those parts.

The npm dependencies of `backend/`, `desktop/` and `Crux-Browser-Extension-UI/`
are not listed one by one. They are pinned in each package's `package-lock.json`,
and each package's license is in its folder under `node_modules/`. The backend
and renderer bundles (`backend/dist-local/server.cjs`, the opencode plugin
bundle, `desktop/dist`) contain code from those packages. The packaged app also
contains Electron and Chromium, whose license files come with the Electron
runtime inside the app.

## Chrome extension: mcp-chrome

`Crux-Browser-MCP/` (background script, content and inject scripts, manifest)
is a rebranded build of [mcp-chrome](https://github.com/hangwin/mcp-chrome).
The sidepanel in it is built from `Crux-Browser-Extension-UI/`. The native
messaging host the extension talks to is the npm package `mcp-chrome-bridge`
from the same project (a backend dependency). The manifest `key` is upstream's
public key, kept so the extension ID matches the one `mcp-chrome-bridge` allows.

Copyright (c) 2024 hangye. MIT License (full text below).

## Bundled programs and native modules

| Component | Where | License |
|---|---|---|
| [opencode](https://github.com/anomalyco/opencode) CLI binary, fetched by `backend/scripts/download-opencode.cjs` into `resources/opencode/` | app `Resources/opencode/` | MIT, Copyright (c) 2025 opencode |
| [Open Computer Use](https://github.com/QwenLM/open-computer-use) (`@qwen-code/open-computer-use`) | app `Resources/computer-use/` | MIT, Copyright (c) 2026 Leo |
| [ffprobe-static](https://github.com/joshwnj/ffprobe-static) wrapper | app `Resources/backend/node_modules/ffprobe-static` | MIT, Copyright (c) 2015 Josh Johnston |
| ffprobe binaries inside ffprobe-static 3.1.0 (from [FFmpeg](https://ffmpeg.org), see [ffprobe](#ffprobe) below) | same | GPL-3.0-or-later (built with `--enable-gpl --enable-version3`). Unmodified, run as a separate program |
| [sharp](https://github.com/lovell/sharp) + `@img/sharp-<platform>` | app `Resources/backend/node_modules` | Apache-2.0 |
| libvips (`@img/sharp-libvips-<platform>`) | same | LGPL-3.0-or-later, dynamically linked. Source: <https://github.com/libvips/libvips> |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) (includes SQLite, public domain) | same | MIT, Copyright (c) 2017 Joshua Wise |
| [esbuild](https://github.com/evanw/esbuild) | same | MIT, Copyright (c) 2020 Evan Wallace |
| [bindings](https://github.com/TooTallNate/node-bindings) | same | MIT, Copyright (c) 2012 Nathan Rajlich |
| [file-uri-to-path](https://github.com/TooTallNate/file-uri-to-path) | same | MIT, Copyright (c) 2014 Nathan Rajlich |
| [@img/colour](https://github.com/lovell/colour) | same | MIT, Copyright (c) 2012 Heather Arthur |
| detect-libc | same | Apache-2.0 |
| semver | same | ISC, Copyright (c) Isaac Z. Schlueter and Contributors |

## Vendored assets

| Asset | Where | License |
|---|---|---|
| File and folder icons from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) | `desktop/src/assets/file-icons/` | MIT, Copyright (c) 2025 Material Extensions |
| Geist Mono, Geist Pixel ([Vercel](https://github.com/vercel/geist-font)) | `desktop/src/assets/fonts/`, `Crux-Browser-MCP/assets/fonts/` | SIL Open Font License 1.1 |
| Montserrat ([source](https://github.com/JulietaUla/Montserrat)) | `desktop/src/assets/fonts/` | SIL Open Font License 1.1 |
| Excalifont ([Excalidraw](https://github.com/excalidraw/excalidraw)) | `desktop/src/assets/Excalifont-Regular.woff2` | SIL Open Font License 1.1 |
| Excalidraw drawing fonts, copied from `@excalidraw/excalidraw` 0.18.1 (`dist/prod/fonts`) | app renderer `excalidraw-assets/fonts/` | Excalifont, Virgil, Xiaolai SC (LXGW), Nunito, Lilita One, Assistant, Cascadia Code (Microsoft): SIL Open Font License 1.1. Comic Shanns: MIT, Copyright (c) 2018 Shannon Miwa, (c) 2023 Jesus Gonzalez, (c) 2023 Rodrigo Batista de Moraes, (c) 2024 Fini Jastrow, (c) 2024 Kyle Beechly. Liberation Sans 1.05 (Red Hat / Ascender): GPL-2.0 with the Liberation font exception |
| Satoshi ([Fontshare](https://www.fontshare.com/fonts/satoshi), Indian Type Foundry) | `desktop/src/assets/fonts/`, `Crux-Browser-MCP/assets/fonts/` | ITF Free Font License |

## ffprobe

`ffprobe-static` 3.1.0 ships prebuilt, unmodified FFmpeg `ffprobe` binaries.
Crux packages only these:

| Binary | Shipped in | Build |
|---|---|---|
| `bin/darwin/arm64/ffprobe` | macOS app | FFmpeg 4.4 (`4.4-tessus`), x86_64 build from [evermeet.cx](https://evermeet.cx/ffmpeg/) |
| `bin/darwin/x64/ffprobe` | macOS app | FFmpeg 4.0.2, Zeranoe static build (ffmpeg.zeranoe.com, now offline) |
| `bin/win32/x64/ffprobe.exe`, `bin/win32/ia32/ffprobe.exe` | Windows app | FFmpeg 4.0.2, Zeranoe static build (ffmpeg.zeranoe.com, now offline) |

FFmpeg source for these versions:
[ffmpeg-4.4.tar.xz](https://ffmpeg.org/releases/ffmpeg-4.4.tar.xz) and
[ffmpeg-4.0.2.tar.xz](https://ffmpeg.org/releases/ffmpeg-4.0.2.tar.xz). Each
binary prints its full build configuration with `ffprobe -buildconf`.

Written offer: for at least three years after we last distribute a Crux
release containing these binaries, anyone can get the complete corresponding
source code for them (FFmpeg and the libraries they were built with), for no
more than the cost of providing it, by opening an issue in this repository.

## MIT License text

Applies to every component above marked MIT, with its copyright line.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ISC License text

Applies to semver, with its copyright line.

```
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
