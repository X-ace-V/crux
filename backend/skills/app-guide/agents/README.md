# Agents

Agents are specialized roles the model can act as or delegate to (e.g. `reviewer`, `debugger`, `researcher`). Each agent is a Markdown file with YAML frontmatter — the body becomes the agent's system prompt.

**Important:** Crux has **no Settings UI for Agents** (unlike Skills and MCPs). They live as files in a `.agents/` directory and are loaded at session-spawn time.

## Two locations, two purposes

There are two places agent files can live, with very different semantics:

### 1. Project-folder agents (preferred for user-defined agents)

`<your-connected-folder>/.agents/<name>/<name>.md`

OpenCode auto-discovers `.agents/` from the cwd when the chat session spawns. Crux spawns OpenCode with your connected folder as cwd, so anything you put here becomes available **in any chat session you start in that folder** — alongside Crux's bundled agents.

Why this is the preferred path:
- **No backend repo edits** — you don't need to touch Crux's source
- **Per-project scoping for free** — different folders can have different agent sets
- **Ships with your project** — commit the `.agents/` directory, anyone working in the folder gets the same agents
- **Works in production** — your project folder is writable; the bundled `.agents/` inside `Crux.app` is not

### 2. Bundled `.agents/` (Crux ships with these)

`<PROJECT_ROOT>/.agents/<name>/<name>.md` inside the Crux backend repo.

These ship in every Crux install. Add new ones here only when:
- The agent should be available globally (every session, every folder, including sandboxes)
- You're building Crux itself, not just using it
- You'll re-release Crux to distribute the agent

## Workflow paths

1. **Compose your own** — write a `.md` file from scratch in your project folder's `.agents/`.
2. **Download from a source** — fetch an existing agent file (URL, GitHub raw link, etc.) and drop it in your project folder's `.agents/`.

Both produce the same end state: a file the next chat session in that folder will find.

## Caveats up-front

- **Hot-loaded for new sessions / listings — not for in-flight chats.** Crux's `loadAgents()` re-reads `.agents/` whenever a new chat session spawns or the listing API is hit, so a freshly-created agent is visible to the next chat and to `GET /api/agents` immediately. **But the OpenCode SDK itself has no runtime agent-add API** — once an SDK subprocess is spawned, its agent set is locked until that subprocess restarts. So an agent created mid-chat can't be used in the chat where it was created without restarting the underlying subprocess (which would lose in-flight tool state). For "use it now in this same chat" workflows, the user has to either start a new chat or request a session restart (separate, heavier operation that's not exposed today).
- **PROJECT_ROOT writability** — in dev (`npm run dev`) `PROJECT_ROOT` is the source backend directory and is writable. In a packaged Crux desktop build the bundled `.agents/` lives inside the app bundle and is read-only. Verify the target path is writable before attempting to write.
- **No CRUD API** — `GET /api/agents` and `GET /api/agents/live` are read-only. There is no `POST /api/agents` today; new agents are added by writing files directly.
- **SDK-provided agents** — `build` and `planner` are baked into the SDK and don't need a `.agents/` file. They always exist.

## Agent file format — STRICT, DO NOT IMPROVISE

Agent files are parsed by a YAML frontmatter loader. **The format below is mandatory** — do not write the agent as plain Markdown with `## Mode` / `## Permissions` headings. The loader will silently skip the file and the agent will be invisible.

### The exact template (copy-paste this, fill in values)

```markdown
---
name: my-agent-id
displayName: My Agent
description: One sentence — what it does and when to delegate to it.
mode: subagent
color: "#F59E0B"
steps: 30
permission:
  edit: deny
  bash:
    "*": deny
    "git *": allow
    "gh *": allow
---

# My Agent

Free-form markdown body. This becomes the agent's system prompt.

## When you get called
...
```

### What the loader checks

The file MUST start with `---` on the very first line. Then YAML key:value pairs. Then a closing `---`. Then the markdown body.

If any of these are wrong, the loader logs an error and skips the file:

| Mistake | What goes wrong |
|---------|-----------------|
| File starts with `# Agent Name` (no `---`) | Loader reports "missing YAML frontmatter" → agent invisible |
| `mode: Expert Code Reviewer` (description in mode) | Validation fails — `mode` must be the literal string `subagent` or `primary` |
| `name: My Agent` (capitalized / spaces) | Doesn't match dir name; the loader prefers `name` so the id won't match the dir, breaking lookups |
| `permission` written as markdown bullets instead of nested YAML | Permission rules ignored |
| Missing any required field (`name`, `displayName`, `description`, `mode`, `color`) | Loader rejects the file |

### Required frontmatter fields

| Field | Type | Notes |
|-------|------|-------|
| `name` | string | Lowercase, hyphens. Must match the directory name. |
| `displayName` | string | Human-readable label shown in the UI. |
| `description` | string | One-line role description. Used by the orchestrator to decide when to delegate. |
| `mode` | exact string `"primary"` or `"subagent"` | `primary` = user-facing. `subagent` = invoked via the Task tool by another agent. No other values accepted. |
| `color` | string | Hex color for UI accents (e.g. `"#F59E0B"`). |

### Optional frontmatter fields

| Field | Type | Notes |
|-------|------|-------|
| `steps` | number | Max steps the agent can take per invocation. |
| `permission` | object | Per-tool permissions (see below). |

```markdown
---
name: reviewer
displayName: Code Reviewer
description: "Expert code reviewer — delegates here when the user asks for code review, security audit, bug hunting, or best-practices analysis. Read-only."
mode: subagent
color: "#F59E0B"
steps: 30
permission:
  edit: deny
  bash:
    "*": deny
    "git *": allow
---

You are a specialist Code Reviewer agent within the Crux platform.

## When You Get Called
...
```

### Required frontmatter fields

| Field | Type | Notes |
|-------|------|-------|
| `name` | string | Lowercase, hyphens. Must match the directory name. |
| `displayName` | string | Human-readable label shown in the UI. |
| `description` | string | One-line role description. Used by the orchestrator to decide when to delegate. |
| `mode` | `"primary"` \| `"subagent"` | `primary` = user-facing top-level agent. `subagent` = invoked via the Task tool by another agent. |
| `color` | string | Hex color for UI accents (e.g. `"#F59E0B"`). |

### Optional frontmatter fields

| Field | Type | Notes |
|-------|------|-------|
| `steps` | number | Max steps the agent can take per invocation. |
| `permission` | object | Per-tool permissions (see below). |

### Permission object

Each key controls one tool category. Values are `"ask"`, `"allow"`, `"deny"`, or — for `bash`, `read`, `edit`, `task`, `external_directory`, `glob`, `grep`, `list` — a per-pattern map (`{ "git *": "allow", "*": "deny" }`).

Available keys: `read`, `edit`, `bash`, `task`, `websearch`, `webfetch`, `external_directory`, `glob`, `grep`, `list`.

`websearch` and `webfetch` only accept the three string values, not pattern maps.

### Body

Free-form Markdown. The whole body becomes the agent's `prompt` (system prompt) — pass to the SDK as-is. There's no length limit enforced, but keep it focused.

## Guide mode — composing your own agent

1. Confirm there's a connected project folder. If not, tell the user to connect one first (project-folder path requires it; the bundled-backend path is dev-only).
2. Pick a short `<name>` (lowercase, hyphens, e.g. `security-auditor`).
3. Create the directory: `<connected-folder>/.agents/<name>/`.
4. Create the file: `<connected-folder>/.agents/<name>/<name>.md`.
5. Write the frontmatter using the strict template above. All required fields. `mode` must be exactly `subagent` or `primary`.
6. Write the body — what the agent does, when it's called, what it produces, what it must not do.
7. **Validate** by reading the file back: does it start with `---`, does the frontmatter have all five required fields with valid values?
8. Start a new chat session **in the same folder** to use the agent. OpenCode discovers `.agents/` from cwd at spawn. Existing sessions keep their original agent set.

## Guide mode — downloading an agent

1. Get the URL of the source `.md` file (raw GitHub URL, gist raw URL, etc.).
2. Download it to `<PROJECT_ROOT>/.agents/<name>/<name>.md`.
3. Open the file and verify the `name` frontmatter matches `<name>` (the directory name). Adjust if the source author used a different name.
4. Verify the file uses YAML frontmatter, not just markdown headings — apply the same strict-format check above before saving.
5. Review the `permission` block — downloaded agents may request more access than you want to grant.
6. Start a new chat to use it.

Treat downloaded agents like downloaded code: read the body and the permission block before accepting them.

## Agent mode — composing on the user's behalf

Default target is the **connected project folder**, not the bundled backend.

1. Confirm there's a connected project folder. If not, ask the user to connect one — that's the writable path that works in both dev and production.
2. Confirm the agent's purpose with the user in one sentence.
3. Derive a `<name>` (slug from the purpose) and confirm.
4. Pick the `mode`:
   - `primary` if the user wants to invoke it directly in the chat.
   - `subagent` if it should only be reached via delegation (default for specialist roles).
5. Pick a `color` (any hex; ask the user or pick one not already used).
6. Decide `permission` — start restrictive (`edit: deny`, `bash: { "*": deny }`) and ask the user what to relax.
7. Compose the body — clear sections for *when called*, *what to do*, *output format*, *constraints*.
8. Build the file content using the strict template above. **Do not invent a different format.** The file must start with `---`, contain valid YAML frontmatter with all required fields, and a closing `---` before the body.
9. Write the file to `<connected-folder>/.agents/<name>/<name>.md` using a filesystem tool.
10. **Validate**: read the file back, verify it starts with `---`, parse the frontmatter mentally, confirm `name` matches the directory and `mode` is exactly `subagent` or `primary`. If anything's off, fix and re-write before declaring done.
11. Tell the user to start a new chat **in the same folder** to use the agent. Existing chats keep their original agent set (SDK limitation — no runtime agent-add API).

## Agent mode — downloading on the user's behalf

1. Get the source URL from the user.
2. Fetch the file content (e.g. via the WebFetch tool).
3. Parse the YAML frontmatter — confirm it's actually YAML (not markdown headings), the required fields are present, and `mode` is exactly `subagent` or `primary`. If the file uses markdown headings instead of frontmatter, **rewrite it into the strict template** before saving.
4. Show the user the agent's `displayName`, `description`, and `permission` block. **Ask for confirmation** before writing — downloaded agents are untrusted.
5. Resolve the target path: `<PROJECT_ROOT>/.agents/<frontmatter.name>/<frontmatter.name>.md`. Ask the user to confirm the name (or rename it if they prefer).
6. Write the file.
7. Tell the user to start a new chat to use it.

## Agent mode — editing or removing

- **Edit**: read the file, modify, write back. New chats see the change immediately.
- **Remove**: delete `<PROJECT_ROOT>/.agents/<name>/` (the whole directory).

## API reference

Both endpoints are read-only. They re-read `.agents/` on every call, so changes are picked up live.

### `GET /api/agents`
Returns an array of agent definitions:
```json
[
  {
    "id": "reviewer",
    "displayName": "Code Reviewer",
    "role": "Expert code reviewer — ...",
    "mode": "subagent",
    "color": "#F59E0B",
    "steps": 30
  }
]
```

### `GET /api/agents/live`
Tries to query the running OpenCode server; falls back to the static registry if unavailable. Response shape:
```json
{ "source": "live" | "registry", "agents": [...] }
```

## Why no Settings UI yet

The loader now hot-reads `.agents/` on every call, so adding/editing agents is live. What's still missing for a full user-facing Settings UI:
- A writable user-agents directory (separate from the bundled `.agents/`) so packaged-app users can add agents without modifying the app bundle.
- CRUD endpoints (`POST/PUT/DELETE /api/agents/custom`).
- A Settings tab UI.

In dev today, the file-based workflow above works without restarts. In production (packaged Crux.app), the bundled `.agents/` is read-only, so adding agents requires a new release.
