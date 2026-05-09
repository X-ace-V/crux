---
name: app-guide
description: Use this skill when the user asks how to use Crux — what features exist (overlay, live assist, folder connection, channels, etc.) or how to customize it (custom Skills, MCP connectors, Agents). Routes to per-category guides covering both the Settings UI walkthrough (guide mode) and the backend API (agent mode) where one exists.
---

# Crux App Guide

Helps users get more out of Crux. The same knowledge serves two purposes:

- **Guide mode** — the user wants to do it themselves. Walk them through the UI step by step.
- **Agent mode** — the user wants Crux to do it for them. Call the backend API directly. Only some features have an API; for the rest, guide mode is the only option.

Pick the mode from the user's intent. When the request is ambiguous ("can I add a skill that…?"), ask which they prefer before acting.

## Categories

Each topic lives in its own folder under this skill. Read the relevant `README.md` before answering — it contains both guide-mode steps and the agent-mode API reference for that area.

| Topic | File | What it covers |
|-------|------|----------------|
| Features | `{{SKILL_DIR}}/features/README.md` | Built-in capabilities: folder connection, chat, sessions, file sandbox, overlay, live assist, background mode, browser extension, channels, settings tabs |
| Custom Skills | `{{SKILL_DIR}}/custom-skills/README.md` | Add / edit / remove user-uploaded skills via Settings or the API |
| MCP Connectors | `{{SKILL_DIR}}/mcps/README.md` | Connect built-in connectors and add custom MCPs (URL or local-command) |
| Agents | `{{SKILL_DIR}}/agents/README.md` | File-based agent definitions; compose your own or download from a source (no Settings UI) |

The paths above are absolute — pass them straight to the file-reading tool.

## How to use

1. Identify which topic the user's question is about. If it's "what can Crux do?" or "how do I…", start with **Features**.
2. Read the matching category file with the file-reading tool.
3. Decide guide-mode vs. agent-mode and answer accordingly.
4. For agent-mode actions, follow the confirm-then-act workflow described in the category file.
