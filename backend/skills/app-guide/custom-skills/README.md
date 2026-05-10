# Custom Skills

A custom skill is a `SKILL.md` file (optionally bundled in a `.zip` with helper scripts) that extends what Crux can do. Skills are auto-loaded and become available to the agent at runtime.

## SKILL.md format — STRICT, DO NOT IMPROVISE

Skill files are validated server-side by `validateSkillMd`. The format below is mandatory — uploads with markdown headings (`## Name`, `## Description`) instead of YAML frontmatter are rejected with `400`.

### The exact template (copy-paste this, fill in values)

```markdown
---
name: my-skill
description: One sentence describing what this skill does and when to use it.
---

# My Skill

Body in Markdown — instructions, references, examples.
```

### What the validator checks

The file MUST start with `---` on the very first line. Then YAML key:value pairs. Then a closing `---`. Then the markdown body.

**Required fields:**
- `name` — lowercase, hyphens only (`^[a-z0-9]+(-[a-z0-9]+)*$`). Becomes the skill id (slugified).
- `description` — **single line**, plain text. Multi-line descriptions don't parse correctly.

The body can be any Markdown.

### Common mistakes that break validation

| Mistake | Result |
|---------|--------|
| File starts with `# Skill Name` (no `---`) | `400` "SKILL.md must start with YAML frontmatter" |
| Missing `name:` line | `400` "must include a name field" |
| Missing `description:` line | `400` "must include a description field" |
| `description:` on line 1, value on line 2 (multi-line) | Description parses as empty → skill loads with no description |
| `name: My Skill Name` (capitalized / spaces) | Slugified to `my-skill-name` — works but unexpected |

## Guide mode — adding a skill via Settings

1. Open **Settings** (gear icon in the sidebar).
2. Click **Skills** in the left sidebar.
3. Switch to the **Custom** sub-tab (next to "By Crux").
4. Click **Add a skill**.
5. In the modal, choose **Scope**:
   - **Global** — available in every project.
   - **Projects** — only in the projects you select. A second dropdown appears; tick the projects to include.
6. Drag a `.md` or `.zip` file into the upload box, or click to browse.
   - `.zip` archives may have `SKILL.md` at the root or one level deep, alongside helper scripts.
7. Click **Save**.

The skill name and description are taken from the `SKILL.md` frontmatter — not the filename.

## Guide mode — editing a custom skill

1. **Settings → Skills → Custom**.
2. Hover the skill card and click the edit icon.
3. Update the `SKILL.md` body, scope, or project assignments.
4. Click **Save**.

## Guide mode — removing a custom skill

1. **Settings → Skills → Custom**.
2. Hover the skill card and click the delete icon.

Deletion also unregisters the skill from any projects it was deployed to.

## Agent mode — backend API

All endpoints require an authenticated user session (the active Crux user).

### Create
`POST /api/skills/custom` — multipart form
- `scope` — `"global"` or `"project"`
- `projects` — JSON-stringified array of project paths (only when `scope=project`)
- file — the `SKILL.md` or `.zip`

Returns `{ success: true, skill: { id, name, description, scope, projects, hasScripts, addedAt } }`. Returns `409` if a skill with the same id (slugified name) already exists.

### List
- `GET /api/skills/custom` → `{ skills: CustomSkillConfig[] }`
- `GET /api/skills/all` → built-in + custom merged, each with `{ name, description, isCustom }`

### Read one with body
`GET /api/skills/custom/:id` → `{ skill, content }` — `content` is the raw `SKILL.md`.

### Update metadata
`PUT /api/skills/custom/:id`
Body: `{ name?, scope?, projects? }`

### Update body
`PUT /api/skills/custom/:id/content`
Body: `{ content: string }` — must be a valid `SKILL.md` (frontmatter is validated server-side).

### Delete
`DELETE /api/skills/custom/:id`

### Project picker helper
`GET /api/skills/projects` → list of registered project folders. Use this to populate options when `scope=project`.

## Agent-mode workflow

When the user asks Crux to add a custom skill on their behalf:

1. Confirm the skill **name** (or derive a slug from a topic the user gave).
2. Confirm a one-line **description**.
3. Ask whether the scope should be **global** or **project**. If project, call `GET /api/skills/projects` and ask which project(s) to include.
4. Compose the `SKILL.md` using the **strict template above**. The file must start with `---`, have `name:` and `description:` (single-line), and a closing `---` before the body. Do not write the skill as plain markdown headings.
5. Self-check: read your composed content, confirm it starts with `---` on line 1 and the frontmatter has both required keys.
6. Call `POST /api/skills/custom` with the file as a `Buffer` and the chosen scope/projects. The server validates the frontmatter; a `400` means the format is wrong — fix and retry, don't tell the user it succeeded.
7. Confirm success to the user with the returned `skill.id`.

Mirror this confirm-then-act pattern for edits (`PUT`) and deletions (`DELETE`).
