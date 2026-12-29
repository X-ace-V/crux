<div align="center">

<img src="docs/brand/banner-dark.svg" alt="Crux" width="620">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/tagline-dark.svg">
  <img src="docs/brand/tagline-light.svg" alt="Making AI Personal" width="320">
</picture>

<p>
  <a href="https://qunt.in"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/social/website-dark.svg"><img src="docs/brand/social/website-light.svg" alt="Website" height="20"></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://x.com/cruxai_"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/social/x-dark.svg"><img src="docs/brand/social/x-light.svg" alt="X" height="20"></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.linkedin.com/company/cruxai-in/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/social/linkedin-dark.svg"><img src="docs/brand/social/linkedin-light.svg" alt="LinkedIn" height="20"></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.instagram.com/cruxai_/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/social/instagram-dark.svg"><img src="docs/brand/social/instagram-light.svg" alt="Instagram" height="20"></picture></a>
</p>

<br />

**A desktop AI agent that runs entirely on your computer.**<br />
No account, no telemetry, no Crux servers. Bring your own model keys, or start free.

<p>
  <a href="#download"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/chips/platform-dark.svg"><img src="docs/brand/chips/platform-light.svg" alt="Windows and macOS" height="30"></picture></a>
  &nbsp;&nbsp;
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/chips/opensource-dark.svg"><img src="docs/brand/chips/opensource-light.svg" alt="Free and open source" height="30"></picture></a>
  &nbsp;&nbsp;
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/chips/license-dark.svg"><img src="docs/brand/chips/license-light.svg" alt="MIT licensed" height="30"></picture></a>
</p>

[Download](#download) · [Quick start](#quick-start) · [Build from source](#build-from-source) · [Report a bug](#found-a-bug)

</div>

---

Crux puts a chat, terminal and file workspace on top of the
[opencode](https://github.com/anomalyco/opencode) agent, adds an on-screen
assistant (Live Assist) and connectors to your tools, and lets you drive it
from Telegram, Discord or WhatsApp.

> [!NOTE]
> Crux is an early open-source release and has just been rebuilt to run fully
> on your machine, so you will probably hit bugs and rough edges. If something breaks or behaves oddly, please
> [open an issue](https://github.com/X-ace-V/crux/issues/new). Every report
> helps.

## Screenshots

<p align="center">
  <img src="docs/images/workspace.png" alt="Crux building a small Python CLI: the chat with its steps on the left, the files it wrote open in the workspace panel on the right" width="900">
</p>

| Free models out of the box | Connectors to your tools |
|---|---|
| <img src="docs/images/chat.png" alt="A chat answered by a free model with a comparison table" width="440"> | <img src="docs/images/connectors.png" alt="Settings, Connectors: GitHub, Notion, Context7, Canva, Excalidraw, Remotion, Framer, Google Workspace" width="440"> |

<p align="center">
  <img src="docs/images/home.png" alt="The Crux home screen on a fresh install: no account, ready to chat" width="600">
</p>

## Why Crux

Most AI assistants live in a browser tab and send everything through someone
else's server. Crux is a desktop app that keeps everything on your computer:
your chats, files, memories and keys never pass through a Crux server, because
there isn't one. You choose the models: free ones to start, your own API keys,
a ChatGPT / Copilot / Grok plan you already pay for, or local models via
Ollama or LM Studio.

It is built for people who want one agent that can actually do things on their
computer (edit files, run commands, use their tools) and that they can reach
from anywhere, without handing their data to another service.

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
  Excalidraw, Framer, Remotion, Playwright, Computer Use, plus any
  custom MCP server or opencode plugin. See [docs/connectors.md](docs/connectors.md).
- **Remote channels.** Chat with your agent from your own Telegram bot,
  Discord bot, or WhatsApp "Message yourself" chat. Pairing limits each one to
  your account. See [docs/channels.md](docs/channels.md).
- **Skills and agents.** Bundled skills (docx, pdf, pptx, xlsx, frontend
  design, generative UI, code review, ...) and agent
  presets, plus your own skills from Settings → Skills or a project's
  `.opencode/skills`.
- **Memory.** The agent keeps short markdown memories (`USER.md`, `MEMORY.md`,
  `SOUL.md`) as plain files in your data folder.
- **Generative UI, images and video.** Inline charts and widgets rendered in a
  sandboxed frame, image generation (Gemini, OpenAI or OpenRouter key), and
  Remotion video compositions.

## Download

<table>
  <tr>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/download/apple-dark.svg"><img src="docs/brand/download/apple-light.svg" alt="macOS Apple silicon" height="24"></picture></td>
    <td><a href="https://github.com/X-ace-V/crux/releases/latest/download/Crux-arm64.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/download/btn-dark.svg"><img src="docs/brand/download/btn-light.svg" alt="Download Crux-arm64.dmg" height="34"></picture></a></td>
  </tr>
  <tr>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/download/windows-dark.svg"><img src="docs/brand/download/windows-light.svg" alt="Windows" height="24"></picture></td>
    <td><a href="https://github.com/X-ace-V/crux/releases/latest/download/Crux-Setup.exe"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/download/btn-dark.svg"><img src="docs/brand/download/btn-light.svg" alt="Download Crux-Setup.exe" height="34"></picture></a></td>
  </tr>
</table>

macOS needs Apple silicon (Intel Macs are not supported); Windows needs x64.
All versions: [Releases](https://github.com/X-ace-V/crux/releases).

- **macOS:** open the `.dmg` and drag Crux into Applications. The app is signed
  and notarized by Apple, so it opens without a warning.
- **Windows:** the installer is not code-signed yet, so SmartScreen says
  "Windows protected your PC". Click **More info → Run anyway**.

If you build your own unsigned Mac app, open it via **System Settings →
Privacy & Security → Open Anyway**.

## Quick start

1. Install and open Crux. There is nothing to sign up for.
2. Pick a model. The "opencode (Free)" models work out of the box with no
   key (they run on opencode's servers). For other models, add a provider key
   in **Settings → Keys** (OpenAI, Anthropic, Google, xAI, OpenRouter,
   opencode Zen/Go, or any provider from **Connect a provider**). Local
   servers (Ollama, LM Studio, llama.cpp, vLLM) on this machine are found
   automatically. You can also link an existing ChatGPT, GitHub Copilot or
   Grok plan in **Settings → Subscriptions**.
3. Optional keys on the same page: Deepgram (Live Assist speech), Tavily (image
   search).
4. Start a chat, or pick a project folder first so the agent works there.
5. Try Live Assist: press `Cmd+Shift+Space` (macOS) or `Ctrl+Shift+Space`
   (Windows) and talk or type. It needs a Deepgram key for speech, and on
   macOS it asks for Microphone, Screen Recording and Accessibility access the
   first time.
6. Optional: **Settings → Connectors** ([guide](docs/connectors.md)),
   **Settings → Remote** for channels ([guide](docs/channels.md)).

## Privacy

Crux has no backend of its own. There is no sign-up, no analytics, no crash
reporting. All data stays in a local folder:

| OS | Data folder |
|---|---|
| macOS | `~/Library/Application Support/Crux` |
| Windows | `%LOCALAPPDATA%\Crux` |

The app only talks to the network for:

- **The providers and services you set up**: model APIs (OpenAI, Anthropic,
  Google, xAI, OpenRouter, opencode Zen/Go, any other provider you add, or
  local servers such as Ollama / LM Studio), Deepgram, Tavily, the connectors
  you enable, and Telegram / Discord / WhatsApp if you connect them.
- **opencode's free models**: the "opencode (Free)" models in the model picker
  work without a key and run on opencode's gateway at `opencode.ai`. Chats with
  them go there.
- **App updates**: the packaged app checks this repo's GitHub Releases 10 s
  after launch and every 4 hours, downloads new versions and installs them on
  quit. Turn this off in **Settings → General → About → Check for updates
  automatically**; the **Check for updates** button still works.
- **Model catalog**: opencode downloads its model catalog from `models.dev`,
  and the provider logos come from `models.dev` too.
- **Agent tools that reach the web by design**:
  - opencode's built-in web search (Exa), which Crux always enables, when the
    agent searches, and web fetches the agent makes.
  - The image proxy for images in chat, and Google's favicon service for the
    icons next to image search results.
  - Generated UI widgets run in a sandboxed frame that may load scripts from
    jsDelivr, cdnjs, unpkg and `d3js.org`, styles and fonts from those CDNs and
    Google Fonts, and images from any `https://` address.
  - Remotion video previews load React and Remotion from `esm.sh`.
  - The Playwright connector installs `@playwright/mcp` from npm on first use.
- **Plugins**: adding an npm plugin in **Settings → Connectors → Plugins**
  checks that the package exists on `registry.npmjs.org`, and opencode installs
  it from npm.
- **Excalidraw fonts** ship with the app. Excalidraw falls back to `esm.sh`
  only if a local font file fails to load.

The opencode servers listen on this machine only. Crux turns off opencode's own self-update, LSP
downloads and session sharing.

The backend listens on `127.0.0.1` only. CI boots it and fails if it opens any
non-loopback connection while idle.

## Build from source

Prerequisites:

- Node.js 22 (what CI uses) and npm
- Git
- macOS: Xcode Command Line Tools (`xcode-select --install`), used for the
  Live Assist Accessibility helper
- Optional: Python 3 for the docx, pdf, pptx and xlsx skills' scripts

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

By default a dev build uses the same data folder as an installed Crux. To keep
them apart, point it at a scratch folder (dev builds only; the packaged app
always uses the standard folder):

```sh
CRUX_DATA_DIR=/tmp/crux-dev npm run electron:dev
```

To run the backend alone (for API work or tests):

1. Copy [`backend/.env.example`](backend/.env.example) to `backend/.env` and
   fill in `CRUX_LOCAL_TOKEN`, `ENCRYPTION_KEY` and `OAUTH_STATE_SECRET`.
2. Set `CRUX_DATA_DIR` to a scratch folder. Without it the backend uses the
   installed app's real data folder (it logs a warning) and refuses to start
   if your `ENCRYPTION_KEY` isn't the one that folder was set up with.
3. Set `CRUX_BACKEND_PORT` (for example 47600) so it doesn't collide with a
   running app on the default port 47561.
4. `npm run dev`, then `curl http://127.0.0.1:<port>/api/health`.

Checks (the same ones CI runs):

```sh
cd backend  && npx tsc --noEmit && npm test && npm run build:local
cd desktop  && npm run lint && npm run build
```

Package an installer for your platform:

```sh
cd desktop
npm run electron:prepare   # backend bundle, opencode, AX helper, renderer
# unsigned local build; drop the overrides if you have signing set up
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish never -c.mac.notarize=false
# Windows: npx electron-builder --win --x64 --publish never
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
resources/opencode/          opencode binaries per platform (downloaded, git-ignored)
scripts/release.mjs          Version bump + tag
.github/workflows/           ci.yml, release.yml
```

## Architecture

```text
 Electron main ──spawns──► Backend (Fastify, 127.0.0.1:47561-47570)
   │  secrets in OS              │  per-install bearer token (see Security model)
   │  secure storage             ├──► opencode servers (localhost, password) ──► model providers
   ▼                             │        └── Crux plugin tools, MCP servers (connectors)
 Renderer (React) ◄─HTTP + SSE─► │
                                 ├──► Telegram / Discord / WhatsApp (your bot / linked device)
                                 └──► Live Assist (WebSocket from the overlay; Deepgram, vision LLM)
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

- **Local API**: the Host header must be `127.0.0.1`, `localhost` or `[::1]`
  with the right port (DNS rebinding). Auth is decided on the matched route.
  Requests need the per-install token, except:
  - `/api/health` is open.
  - `/api/internal/*` and `/api/mcp-proxy/:mcpId`, which
    opencode and the Crux plugin call, need a separate internal secret
    instead of the token.
  - The OAuth callbacks (`/api/mcp/google/oauth/callback`,
    `/api/mcp/opencode-oauth/local-callback`) check their signed one-time
    state instead.

  Unknown paths answer 401 without a token.
- **Renderer**: generated UI and Remotion previews run in
  `sandbox="allow-scripts"` iframes (opaque origin). Every IPC handler checks
  that the sender is the app's own top-level frame. Sub-frames can't navigate
  to the app origin.
- **Secrets at rest**: the encryption key, install token and other app secrets
  are held by Electron `safeStorage` (Keychain / DPAPI). Model provider API
  keys, connector credentials, OAuth tokens and bot tokens are encrypted
  (AES-256-GCM) with that key. Data folders are `0700`, files `0600`. If the
  key doesn't match the data folder (for example a copied folder without its
  `.system/key.enc`), Crux shows an error and quits instead of overwriting
  the saved secrets. Restore the original key file, or delete
  `.system/key-check` to start over and enter the secrets again.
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
   Windows x64, and publishes a GitHub Release with the
   files the auto-updater reads (`latest-mac.yml`, `latest.yml`).

## Found a bug?

Crux is young, so bugs are expected, and reports are the fastest way to fix
them. Please [open an issue](https://github.com/X-ace-V/crux/issues/new) with:

- your Crux version (**Settings → General → About**) and OS
- what you did, what you expected, and what happened instead
- a screenshot or the exact error text, if there is one
- the model/provider you were using, if it's about a chat or Live Assist

Never paste API keys, bot tokens or other secrets into an issue. Security
problems go through [SECURITY.md](SECURITY.md) instead, privately.

## Contributing

Issues and pull requests are welcome. Keep changes focused, run the checks
above, and describe how you tested. Security issues go through
[SECURITY.md](SECURITY.md), not public issues.

## License

[MIT](LICENSE). Third-party components and their licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
