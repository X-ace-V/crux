---
name: browser-skills
description: "Index of skills available to the browser extension agent. Lists every skill the extension can load via use_skill, with a one-line description and when to load each one. Use this as a catalog when deciding which full skill to load."
tags:
  - browser
  - extension
  - index
  - catalog
---

# Browser Skills Catalog

This is the authoritative list of skills the browser extension agent can load through `use_skill`. The extension prompt (`services/browser-extension/browserPrompt.ts`) references these names directly — keep this file in sync with that catalog.

Each entry below points to a dedicated skill folder containing the full `SKILL.md`. Load the target skill with `use_skill("<name>")` **before** attempting the task — skills contain tested patterns and complete examples that produce significantly better results than working from scratch.

## Skills

| Skill | Folder | When to Use |
|-------|--------|-------------|
| **excalidraw** | `skills/excalidraw` | User asks to draw, design, or create any visual diagram in Excalidraw: architecture charts, flowcharts, mind maps, system diagrams, wireframes. |
| **content-to-diagram** | `skills/content-to-diagram` | User provides content (articles, notes, data) and wants it turned into a visual diagram: mind maps, flowcharts, concept maps, timelines, or matrices. Delegates to `excalidraw` for the actual drawing step. |
| **modify-web** | `skills/modify-web` | User wants to alter the appearance or behavior of a live web page: change styles, remove elements, add features, inject scripts, manipulate DOM. |

## Loading Rule

Before attempting diagram creation, content visualization, or web-page modification, call `find_skills` first. If a matching skill appears in the list above, call `use_skill` to load its full instructions and follow them exactly. Never implement from scratch when a matching skill exists.

## Underlying Tools

All three skills ultimately drive the target page through the chrome-mcp bridge:

- **excalidraw** and **content-to-diagram** → `chrome_inject_script` + `chrome_send_command_to_inject_script` against `excalidraw.com`.
- **modify-web** → `chrome_get_web_content` (with `htmlContent: true`) to analyze the DOM, then `chrome_inject_script` (type `MAIN`) to apply modifications, then `chrome_screenshot` only for visual verification.

## Keeping This File in Sync

When a new skill is added to the browser extension agent, update both:

1. The table in `services/browser-extension/browserPrompt.ts` (Article VI — Skills Catalog).
2. The **Skills** table in this file.

Drift between the two will cause the agent to either miss a skill it should load, or call a name that does not resolve.
