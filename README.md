# Crux

A desktop AI agent that runs entirely on your computer. Crux puts a chat,
terminal and file workspace on top of the [opencode](https://github.com/anomalyco/opencode)
agent, adds an on-screen assistant (Live Assist), connectors to your tools, a
Chrome extension, and lets you drive it from Telegram, Discord or WhatsApp.

No account, no telemetry, no Crux servers. You bring your own model keys.

- macOS (Apple silicon) and Windows (x64)
- MIT licensed

## Screenshots

_Coming soon._

## Features

- **Agent workspace.** Chat sessions per project folder, built on opencode
  (file edits, shell, web search). Pick any model from the providers you add,
  including local ones. Built-in terminal tabs and a file panel.
- **Live Assist.** An overlay (`Cmd/Ctrl+Shift+Space`) that sees your screen
  and hears your mic and system audio, then answers or points at what to click.
  On macOS it reads the Accessibility tree to place hints exactly. Speech uses
  your Deepgram key.
- **Connectors (MCP).** Google Workspace (Gmail, Drive, Calendar, Docs, Sheets,
  Slides) with your own OAuth client, GitHub, Notion, Canva, Context7,
  Excalidraw, Framer, Remotion, Playwright, Computer Use, Chrome, plus any
  custom MCP server or opencode plugin. See [docs/connectors.md](docs/connectors.md).
- **Remote channels.** Chat with your agent from your own Telegram bot,
  Discord bot, or WhatsApp "Message yourself" chat. Pairing limits each one to
  your account. See [docs/channels.md](docs/channels.md).
- **Browser extension.** A Chrome side panel agent that can drive the browser,
  based on [mcp-chrome](https://github.com/hangwin/mcp-chrome).
- **Skills and agents.** Bundled skills (docx, pdf, pptx, xlsx, frontend
  design, diagrams, generative UI, browser skills, code review, ...) and agent
  presets, plus your own skills from Settings → Skills or a project's
  `.opencode/skills`.
- **Memory.** The agent keeps short markdown memories (`USER.md`, `MEMORY.md`,
  `SOUL.md`) as plain files in your data folder.
- **Generative UI, images and video.** Inline charts and widgets rendered in a
  sandboxed frame, image generation (Gemini, OpenAI or OpenRouter key), and
  Remotion video compositions.

## Privacy

Crux has no backend of its own. There is no sign-up, no analytics, no crash
reporting. All data stays in a local folder:

| OS | Data folder |
|---|---|
| macOS | `~/Library/Application Support/Crux` |
| Windows | `%LOCALAPPDATA%\Crux` |

The app only talks to the network for:

- **The providers and services you set up**: model APIs (OpenAI, Anthropic,
  Google, xAI, OpenRouter, opencode Zen, any other provider you add, or local
  servers such as Ollama / LM Studio), Deepgram, Tavily, the connectors you
  enable, and Telegram / Discord / WhatsApp if you connect them.
- **App updates**: the packaged app checks this repo's GitHub Releases 10 s
  after launch and every 4 hours, downloads new versions and installs them on
  quit.
- **WhatsApp**: when connected, the Baileys library fetches the current
  WhatsApp Web version on connect.
- **Agent tools that reach the web by design**: opencode's built-in web search
  (Exa, enabled by Crux) when the agent searches, web fetches it makes, the
  image proxy for images in chat, and CDNs (jsDelivr, cdnjs, unpkg, esm.sh,
  Google Fonts) that generated UI and Remotion previews load from.
- **opencode itself**: it downloads its model catalog from models.dev; the
  provider logos also come from models.dev. The Playwright connector installs
  `@playwright/mcp` from npm on first use.

The backend listens on `127.0.0.1` only. CI boots it and fails if it opens any
non-loopback connection while idle.

## Download

Get the latest build from [Releases](https://github.com/X-ace-V/crux/releases/latest):

- macOS (Apple silicon): [`Crux-arm64.dmg`](https://github.com/X-ace-V/crux/releases/latest/download/Crux-arm64.dmg). Intel Macs are not supported.
- Windows (x64): [`Crux-Setup.exe`](https://github.com/X-ace-V/crux/releases/latest/download/Crux-Setup.exe)
- Chrome extension: `crux-browser-extension-vX.Y.Z.zip` on the same page.

Builds made without signing certificates are unsigned. On Windows,
SmartScreen then says "Windows protected your PC": click **More info → Run
anyway**. On macOS, an unsigned app opens via **System Settings → Privacy &
Security → Open Anyway**.

## Quick start

1. Install and open Crux. There is nothing to sign up for.
2. **Settings → Keys**: add at least one model provider key (OpenAI,
   Anthropic, Google, xAI, OpenRouter, opencode Zen/Go, or any provider from
   **Connect a provider**). Local servers (Ollama, LM Studio, llama.cpp, vLLM)
   on this machine are found automatically. Alternatively, link an existing
   ChatGPT, GitHub Copilot or Grok plan in **Settings → Subscriptions**.
3. Optional keys on the same page: Deepgram (Live Assist speech), Tavily (image
   search).
4. Start a chat, or pick a project folder first so the agent works there.
5. Optional: **Settings → Connectors** ([guide](docs/connectors.md)),
   **Settings → Remote** for channels ([guide](docs/channels.md)).

### Browser extension

1. Unzip `crux-browser-extension-vX.Y.Z.zip` (or use `Crux-Browser-MCP/` from
   a clone).
2. Open `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick
   the folder.
3. Open the Crux side panel and click **Connect**. Crux asks you to approve
   the connection. The extension gets its own token, which you can revoke in
   **Settings → General**.

Crux registers the `mcp-chrome-bridge` native messaging host for Chrome on
first use, which is how the agent drives the browser.

## Build from source

Prerequisites:

- Node.js 22 (what CI uses) and npm
- Git
- macOS: Xcode Command Line Tools (`xcode-select --install`), used for native
  modules and the Live Assist Accessibility helper
- Optional: Python 3 for the docx, pdf and xlsx skills' scripts

```sh
git clone https://github.com/X-ace-V/crux.git
cd crux

cd backend
npm ci
npm run download:opencode       # opencode binaries into resources/opencode/
npm run build:google-workspace  # only needed for the Google Workspace connector
cd ../desktop
npm ci
npm run electron:dev            # Vite renderer + Electron; starts the backend for you
```

`electron:dev` runs the backend from source with `tsx` and passes it its
secrets (install token, encryption key, OAuth state secret, opencode
password), which Electron keeps in OS secure storage. No `.env` is needed.

To run the backend alone (for API work or tests), copy
[`backend/.env.example`](backend/.env.example) to `backend/.env`, fill in
`CRUX_LOCAL_TOKEN`, `ENCRYPTION_KEY` and `OAUTH_STATE_SECRET`, then
`npm run dev` and check `curl http://127.0.0.1:47561/api/health`.

Checks (the same ones CI runs):

```sh
cd backend  && npx tsc --noEmit && npm test && npm run build:local
cd desktop  && npm run lint && npm run build
cd Crux-Browser-Extension-UI && npm ci && npm run build   # output must match Crux-Browser-MCP/
```

Package an installer for your platform:

```sh
cd desktop
npm run electron:prepare   # backend bundle, opencode, AX helper, renderer, native modules
# unsigned local build; drop the overrides if you have signing set up
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish never -c.mac.notarize=false
# Windows: npx electron-builder --win --x64 --publish never
npm run rebuild:dev        # restore the dev build of better-sqlite3
```

Output goes to `desktop/release/`.

## Repository layout

```
backend/                     Local Fastify server: sessions, opencode, MCP, channels, Live Assist
  custom-plugin/             opencode plugin with Crux's tools (memory, images, connectors, ...)
  google-workspace/          Local Google Workspace MCP server
  skills/  .agents/          Bundled skills and agent presets
  scripts/                   opencode download, smoke tests (npm test)
desktop/                     Electron app
  electron/                  Main process: windows, IPC, secrets, backend spawner, updater
  src/                       React renderer
Crux-Browser-Extension-UI/   Source of the extension side panel (builds into Crux-Browser-MCP/)
Crux-Browser-MCP/            The unpacked Chrome extension (committed build output)
resources/opencode/          opencode binaries per platform (downloaded, git-ignored)
scripts/release.mjs          Version bump + tag
.github/workflows/           ci.yml, release.yml
```

## Architecture

```text
 Electron main ──spawns──► Backend (Fastify, 127.0.0.1:47561-47570)
   │  secrets in OS              │  per-install bearer token on every request
   │  secure storage             ├──► opencode servers (localhost, password) ──► model providers
   ▼                             │        └── Crux plugin tools, MCP servers (connectors)
 Renderer (React) ◄─HTTP + SSE─► │
                                 ├──► Telegram / Discord / WhatsApp (your bot / linked device)
                                 ├──► Live Assist (WebSocket from the overlay; Deepgram, vision LLM)
 Chrome extension                │
   side panel ───extension token─┤  (paired via crux:// + approval in Crux)
   background ──native messaging──► mcp-chrome-bridge ◄── Chrome MCP tools in opencode
```

- Electron starts the backend as a child process and hands it its secrets via
  environment variables. The backend removes them from its own environment so
  child processes (opencode, the agent's shell) don't inherit them.
- Each chat session talks to an opencode server the backend spawns. Crux's
  extra tools run as an opencode plugin that calls back into the backend.
- Channels run inside the backend and feed messages into the same sessions.

## Security model

What it protects against: web pages and other origins reaching the local
backend, model-generated content getting app privileges, and secrets leaking.

- **Local API**: every request needs the per-install token. The Host header
  must be `127.0.0.1`, `localhost` or `[::1]` with the right port (DNS
  rebinding). Auth is decided on the matched route, with a short explicit
  list of exceptions (health check, OAuth callbacks that verify signed
  one-time state).
- **Extension**: its own token, issued once after you approve pairing in
  Crux, accepted only on the routes the side panel needs, revocable.
- **Renderer**: generated UI and Remotion previews run in
  `sandbox="allow-scripts"` iframes (opaque origin). Every IPC handler checks
  that the sender is the app's own top-level frame. Sub-frames can't navigate
  to the app origin.
- **Secrets at rest**: the encryption key, install token and other app secrets
  are held by Electron `safeStorage` (Keychain / DPAPI). Connector credentials,
  OAuth tokens and bot tokens are encrypted (AES-256-GCM) with that key. Data
  folders are `0700`, files `0600`. Model provider API keys are currently
  stored owner-only (`0600`) but not encrypted.
- **Channels**: a bot only answers the one account you paired with a one-time
  code (WhatsApp: only your own "Message yourself" chat). Everyone else is
  dropped before reaching the agent.

What it does not protect against: **the agent itself.** It runs shell commands
and edits files as you, with your permissions. Messages from a paired channel
run the agent **without asking you to approve each command**, so only pair
accounts you alone control. Connectors and custom MCP servers get the access
you grant them; add only ones you trust.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Releasing

1. Repo secrets (Settings → Secrets and variables → Actions), all optional;
   without them builds are unsigned:
   `MAC_CSC_LINK` (base64 Developer ID Application .p12), `MAC_CSC_KEY_PASSWORD`,
   `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (macOS signing +
   notarization), `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` (Windows signing),
   `CRUX_RELEASES_TOKEN` (only for the one-off bridge to the old
   [crux-releases](https://github.com/X-ace-V/crux-releases) update feed).
2. From a clean tree: `node scripts/release.mjs <patch|minor|major|X.Y.Z>`
   (or `npm run release:patch` in `desktop/`). It bumps `desktop/package.json`,
   commits `chore(release): vX.Y.Z` and creates the tag.
3. Push the branch and the tag (the script prints the command). The
   [release workflow](.github/workflows/release.yml) builds macOS arm64 and
   Windows x64, zips the extension, and publishes a GitHub Release with the
   files the auto-updater reads (`latest-mac.yml`, `latest.yml`).

## Contributing

Issues and pull requests are welcome. Keep changes focused, run the checks
above, and describe how you tested. If you change the extension side panel,
commit the rebuilt `Crux-Browser-MCP/` too. Security issues go through
[SECURITY.md](SECURITY.md), not public issues.

## License

[MIT](LICENSE). Third-party components and their licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
