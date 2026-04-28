// services/skills/extensionSkills.ts
//
// Skills that only make sense inside the browser extension agent's
// environment (live Chrome via the MCP bridge). The desktop agent has no
// way to actually execute them, so we hide them from:
//   • /api/skills/all (Settings → "By Crux")
//   • desktop `find_skills` tool
//   • desktop `use_skill` tool (explicit rejection)
//
// The extension's own `browser-skills-tools.ts` re-uses the same set as its
// allowlist — so this module is the single source of truth.

export const EXTENSION_ONLY_SKILLS: ReadonlySet<string> = new Set([
  'browser-skills',
  'excalidraw',
  'content-to-diagram',
  'modify-web',
]);

export const isExtensionOnlySkill = (name: string): boolean =>
  EXTENSION_ONLY_SKILLS.has(name);
