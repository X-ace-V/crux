# opencode binaries

The [opencode](https://github.com/anomalyco/opencode) CLI that Crux runs its
agent sessions on. The binaries are git-ignored; fetch them with:

```sh
cd backend
npm run download:opencode                    # missing platforms only
OPENCODE_FORCE_DOWNLOAD=1 npm run download:opencode   # re-download all
```

The script (`backend/scripts/download-opencode.cjs`) downloads the pinned
release (`OPENCODE_TAG`, default in the script) from GitHub for
`darwin-arm64`, `darwin-x64` and `win32-x64` into this folder.
`npm run prebuild:backend` in `desktop/` runs it before every packaged build.

- Development: the backend uses the binary for your platform from here, else
  `opencode` on your `PATH`. `CRUX_OPENCODE_PATH` overrides both.
- Packaged app: electron-builder copies only the folder for the build target
  to `Resources/opencode/` (`darwin-arm64` for macOS, `win32-x64` for
  Windows; `darwin-x64` is downloaded for Intel dev machines but never
  shipped), and the Electron spawner passes its path to the backend as
  `CRUX_OPENCODE_PATH`.

opencode is MIT licensed, see [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
