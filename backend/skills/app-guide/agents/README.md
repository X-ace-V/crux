# Agents

Agents are specialized roles the model can act as or delegate to (e.g. `reviewer`, `debugger`, `researcher`). Each agent is a Markdown file with YAML frontmatter — the body becomes the agent's system prompt.

**Important:** Crux has **no Settings UI for Agents** (unlike Skills and MCPs). They live as files under a `.agents/` directory and are loaded at server start. The two ways to get a new agent into Crux are:

1. **Compose your own** — write a `.md` file from scratch.
2. **Download from a source** — fetch an existing agent file (URL, GitHub raw link, etc.) and drop it in.

Both paths produce the same end state: a file at `<PROJECT_ROOT>/.agents/<name>/<name>.md`.

## Caveats up-front

- **Restart required** — `loadAgents()` caches definitions in module memory on first call and never invalidates. A new or edited agent file is only picked up after the backend restarts.
- **PROJECT_ROOT writability** — in dev (`npm run dev`) `PROJECT_ROOT` is the source backend directory and is writable. In a packaged Crux desktop build it may live inside the app bundle and be read-only. Verify the target path is writable before attempting to write.
- **No CRUD API** — `GET /api/agents` and `GET /api/agents/live` are read-only. There is no `POST /api/agents` today; new agents are added by writing files directly.
- **SDK-provided agents** — `build` and `planner` are baked into the SDK and don't need a `.agents/` file. They always exist.

## Agent file format

Every agent is `<PROJECT_ROOT>/.agents/<name>/<name>.md`. The directory name and the `name` frontmatter field must match. Example:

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

1. Pick a short `<name>` (lowercase, hyphens, e.g. `security-auditor`).
2. Create the directory: `<PROJECT_ROOT>/.agents/<name>/`.
3. Create the file: `<PROJECT_ROOT>/.agents/<name>/<name>.md`.
4. Write the frontmatter (all required fields, plus any permissions you want to scope).
5. Write the body — what the agent does, when it's called, what it produces, what it must not do.
6. **Restart the backend** so `loadAgents()` re-runs and picks up the new file.
7. Verify it loaded: `GET /api/agents` should now include the agent's id.

## Guide mode — downloading an agent

1. Get the URL of the source `.md` file (raw GitHub URL, gist raw URL, etc.).
2. Download it to `<PROJECT_ROOT>/.agents/<name>/<name>.md`.
3. Open the file and verify the `name` frontmatter matches `<name>` (the directory name). Adjust if the source author used a different name.
4. Review the `permission` block — downloaded agents may request more access than you want to grant.
5. **Restart the backend.**
6. Verify with `GET /api/agents`.

Treat downloaded agents like downloaded code: read the body and the permission block before accepting them.

## Agent mode — composing on the user's behalf

1. Confirm the agent's purpose with the user in one sentence.
2. Derive a `<name>` (slug from the purpose) and confirm.
3. Pick the `mode`:
   - `primary` if the user wants to invoke it directly in the chat.
   - `subagent` if it should only be reached via delegation (default for specialist roles).
4. Pick a `color` (any hex; ask the user or pick one not already used).
5. Decide `permission` — start restrictive (`edit: deny`, `bash: { "*": deny }`) and ask the user what to relax.
6. Compose the body — clear sections for *when called*, *what to do*, *output format*, *constraints*.
7. Confirm path writability: `<PROJECT_ROOT>/.agents/<name>/` must be writable. If the install is a packaged desktop build and the path is read-only, stop and explain to the user.
8. Write the file using a filesystem tool.
9. Tell the user to restart the backend (or trigger a restart for them if the environment supports it). Until restart, the new agent will not appear in `GET /api/agents`.

## Agent mode — downloading on the user's behalf

1. Get the source URL from the user.
2. Fetch the file content (e.g. via the WebFetch tool).
3. Parse the YAML frontmatter — confirm the required fields are present and `mode` is valid.
4. Show the user the agent's `displayName`, `description`, and `permission` block. **Ask for confirmation** before writing — downloaded agents are untrusted.
5. Resolve the target path: `<PROJECT_ROOT>/.agents/<frontmatter.name>/<frontmatter.name>.md`. Ask the user to confirm the name (or rename it if they prefer).
6. Write the file.
7. Tell the user to restart.

## Agent mode — editing or removing

- **Edit**: read the file, modify, write back, restart.
- **Remove**: delete `<PROJECT_ROOT>/.agents/<name>/` (the whole directory, since the cache holds the id from the file). Restart.

## API reference

Both endpoints are read-only and return the *cached* registry — they will not show changes made after the last restart.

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

The current loader is read-once-at-boot, intended for built-in agents shipped with the backend. Adding user-managed agents through Settings would require:
- A writable user-agents directory (separate from the bundled `.agents/`).
- Cache invalidation on file changes.
- CRUD endpoints (`POST/PUT/DELETE /api/agents/custom`).
- A Settings tab UI.

None of these exist today. Until they do, the file-based workflow above is the only path.
