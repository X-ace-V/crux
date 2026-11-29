# Crux browser extension UI

Source of the extension's side panel (React + Vite). `npm run build` writes the
bundle into [`../Crux-Browser-MCP/`](../Crux-Browser-MCP/), the unpacked Chrome
extension, which is committed. CI fails if the committed bundle doesn't match
a fresh build, so rebuild and commit both together:

```sh
npm ci
npm run build
```

The rest of `Crux-Browser-MCP/` (background, content scripts) comes from the
open-source [mcp-chrome](https://github.com/hangwin/mcp-chrome) extension, see
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). How to install and pair
the extension is in the [root README](../README.md#browser-extension).
