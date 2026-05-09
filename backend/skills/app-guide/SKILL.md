---
name: app-guide
description: Use this skill when the user asks how to customize Crux itself — adding, editing, or removing custom Skills, MCP connectors, or Agents. Routes to per-category guides that cover both the Settings UI walkthrough (guide mode) and the backend API (agent mode).
---

# Crux App Guide

Helps users customize Crux. The same knowledge serves two purposes:

- **Guide mode** — the user wants to do it themselves. Walk them through the Settings UI step by step.
- **Agent mode** — the user wants Crux to do it for them. Call the backend API directly.

Pick the mode from the user's intent. When the request is ambiguous ("can I add a skill that…?"), ask which they prefer before acting.

## Categories

Each topic lives in its own folder under this skill. Read the relevant `README.md` before answering — it contains both guide-mode steps and the agent-mode API reference for that area.

| Topic | File | Status |
|-------|------|--------|
| Custom Skills | `{{SKILL_DIR}}/custom-skills/README.md` | Available |
| MCP Connectors | `{{SKILL_DIR}}/mcps/README.md` | Available |
| Agents | `{{SKILL_DIR}}/agents/README.md` | Available (file-based, no Settings UI) |

The paths above are absolute — pass them straight to the file-reading tool.

## How to use

1. Identify which topic the user's question is about.
2. Read the matching category file with the file-reading tool.
3. Decide guide-mode vs. agent-mode and answer accordingly.
4. For agent-mode actions, follow the confirm-then-act workflow described in the category file.
