# opencode binaries

This directory ships the platform-specific `opencode` CLI binary inside the
Electron installer via `extraResources`. The Electron backend-spawner sets
`CRUX_OPENCODE_PATH` to the right binary at runtime so the bundled backend
spawns sessions against it instead of falling back to whatever's on `$PATH`.

## Required files

```
resources/opencode/
  win32-x64/opencode.exe
  darwin-arm64/opencode      # Apple Silicon
  darwin-x64/opencode        # Intel Macs
  linux-x64/opencode
```

Without a binary in the matching slot, the spawner logs a warning and the
backend falls back to its `PATH` lookup — meaning a packaged install on a
machine without opencode globally installed will not be able to start chat
sessions.

## How to acquire

Download the latest release from
<https://github.com/sst/opencode/releases> for each target platform and
drop the binary into the corresponding folder. Make the Unix binaries
executable (`chmod +x`) before bundling.

This directory is intentionally git-ignored because the binaries are large
and platform-specific. CI (when added in a later commit) will fetch them
fresh per build.
