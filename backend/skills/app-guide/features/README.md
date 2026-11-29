# Features

This is a quick reference to Crux's built-in features so you can answer "how do I…" or "can Crux do X?" questions accurately. Most of these are UI-driven — the model's role is usually to **guide** the user. A few have backend APIs that allow direct action; those are noted.

## Feature index

| Feature | Where | What it's for |
|---------|-------|---------------|
| Folder connection | Welcome input or Overlay | Point Crux at a project folder so it has filesystem context |
| Chat | Main window | The primary interaction — type, attach files, get streamed answers |
| Sessions history & search | Sidebar | Browse and full-text search past conversations |
| File sandbox | Side panel | Preview / download files agents create or modify |
| File upload | Chat input | Attach images, docs, video, audio to a message |
| Overlay mode | Global hotkey | Floating quick-chat window over any app |
| Live Assist | Overlay | Real-time voice + screen-capture conversation |
| Background mode + tray | Settings → General | Auto-launch on login, system tray icon, always-on hotkey |
| Browser extension | Chrome | "Open in Crux" deep link from any web page |
| Messaging channels | Settings → Connectors → Apps | Chat with Crux from WhatsApp / Telegram / Discord |
| Settings tabs | gear icon | General / Appearance / Usage / Activity / Keys / Connectors / Skills |

---

## Folder connection

Crux works against a project folder. Registering one gives the agent filesystem context (read/write within that folder, `.opencode/skills/` deployment, etc.).

**How to connect:**
1. On the **Welcome** screen, click the folder picker (or in the **Overlay** settings bar, click the same).
2. Native dialog opens — pick the folder.
3. Crux registers it and starts a session there.

Registration happens automatically the first time a session initializes for a folder — there is no separate "Add a project" UI. Once registered, the folder appears in the project picker for skill scoping (`Settings → Skills → Custom → Add a skill → Scope: Projects`).

**Backend:** `services/skills/projectRegistry.ts`. The list of registered projects is read via `GET /api/skills/projects`. Removal is service-only — no public API today.

## Chat

Main window at `/` or `/c/:sessionId`. Streams responses, supports multi-turn, lets you switch model/provider via a dropdown.

- **Model switch** — provider dropdown in the input bar. The active provider is per-session.
- **Slash commands** — type `/` in the input to see available commands (e.g. `/sessions`, `/provider`).
- **Drag-drop files** — anywhere on the chat area to attach.

**Backend:** sessions and messages live under `/api/sessions/*` and `/api/messages/*`; responses stream over SSE.

## Sessions history & search

Sidebar buttons:
- **New chat** — start a fresh session.
- **Search chats** — modal at `/search` with debounced full-text search across all past sessions.

**Backend:** `GET /api/sessions/search?q=…`.

## File sandbox

Side panel (toggles open automatically when an agent creates or modifies files). Format-aware viewers:
- Code with syntax highlighting
- Images (preview)
- PDFs (inline)
- Markdown (rendered)
- Office docs (open externally)

Each file has a download icon. Clicking a file opens it in the appropriate viewer.

**Backend:** `GET /api/sessions/:id/files`, `GET /api/sessions/:id/file/:path`.

## File upload

Click the attach icon in the chat input, or drag files into the chat. The attachment tray shows progress and lets you remove items before sending. Files are uploaded as multipart form data and attached to the next user message.

## Overlay mode

A floating, transparent window for quick chats anywhere on the desktop.

**How to open:**
- Global hotkey: **`Cmd/Ctrl+Shift+Space`** (registered when Background mode is enabled and the user is signed in)
- System tray menu: "Show overlay"
- From the main window: enabled via the overlay toggle

**Inside the overlay:**
- Type into the input pill, hit Enter to send.
- Drag the pill to reposition it.
- Click the response box to expand it.
- Press the same hotkey again to return to the main window.

**Hotkey accelerator:** `CommandOrControl+Shift+Space` (`electron/background-mode.js:24`). If another app has claimed the same shortcut, Crux fails to register it silently — the Settings UI exposes the registration status.

## Live Assist

Real-time conversation mode that runs **inside the overlay**. Captures voice (mic + system audio loopback) and screen frames and streams them to a speech provider (Deepgram by default). The agent watches and responds in-stream.

**How to start:** Open the overlay (`Cmd/Ctrl+Shift+Space`), then trigger Live Assist from the input pill or its hotkey.

**Inside Live Assist:**
- Press-to-talk or open mic, depending on settings.
- Screen frames auto-stream while active.
- Toggle "lock cursor" if you don't want input focus to follow.

**Frontend hooks:** `src/context/LiveAssistContext.tsx`, `src/hooks/useLiveAssist.ts`. **Provider config:** `Settings → Keys` (Deepgram API key required).

## Background mode + system tray

Toggle in **`Settings → General`**. When enabled:
- Crux auto-launches on login.
- A system-tray icon appears (menu: Show overlay / Open Crux / Quit).
- The global hotkey is registered.

Disabling the toggle unregisters the hotkey and removes the tray icon.

## Browser extension

A Chrome extension that adds an "Open in Crux" action to any web page — sends the page URL or a highlighted selection to the desktop app via the `crux://` protocol or a deep link.

Setup is walked through by the **Chrome Extension Setup Modal** in the app the first time the user is prompted.

**Backend:** `services/browser-extension/`, with a WebSocket bridge for two-way sync.

## Messaging channels

Chat with Crux from **WhatsApp**, **Telegram**, or **Discord**. Linking is per-user — each user pairs their own account.

**Where:** `Settings → Connectors → Apps` section.

**How to link:**
- **WhatsApp** — click Connect, scan the QR code with WhatsApp on your phone.
- **Telegram** — click Connect, scan the QR or follow the deep link to start a chat with the Crux bot.
- **Discord** — click Connect, complete the OAuth flow.

Once linked, send any message to the channel and it routes into a Crux session. Typical commands like `/sessions` or `/provider` work over channels too.

**Backend:** `channelsApi.*` (separate from `/api/mcp/*`). Status is per-user (`/channels/<service>/link/me`).

## Settings tabs (quick reference)

The gear icon opens Settings. Tabs:

| Tab | Use it for |
|-----|------------|
| **General** | Profile name, work function, avatar, auto-launch toggle, app updates, disconnect browser extension |
| **Appearance** | Light/dark theme, accent color, overlay blur |
| **Usage** | Token + cost tracking by model, by provider, and for Live Assist |
| **Activity** | Calendar heatmap, message streaks, favorite model |
| **Keys** | LLM provider API keys (OpenRouter, etc.), Deepgram speech key, local models |
| **Subscriptions** | Link an existing ChatGPT, GitHub Copilot or Grok plan via OAuth |
| **Connectors** | MCP integrations and custom plugins (covered in `mcps/README.md`) |
| **Remote** | Telegram, Discord and WhatsApp channels |
| **Skills** | Built-in and custom skills (covered in `custom-skills/README.md`) |

---

## Agent-mode notes

Most features here are UI-driven (Electron IPC, click flows, OAuth windows) — the model can describe them but **cannot directly trigger them** from a chat session. Exceptions where the model *can* act via API:

- **Sessions** — list, create, search via `/api/sessions/*`.
- **Files in sessions** — read/list via `/api/sessions/:id/file*`.
- **Skills / MCPs / Agents** — see those category files.
- **Project list** — `GET /api/skills/projects` to see what's registered.

For everything else (overlay, live assist, channel linking, browser extension setup, settings toggles) — guide the user through the UI. Don't claim to do it for them.
