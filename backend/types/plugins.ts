// types/plugins.ts
// User-defined opencode plugin, stored per-user. Mirrors CustomMCPConfig.

export type CustomPluginSourceType = 'npm' | 'path' | 'code';

// A custom plugin the user added. opencode loads plugins at server startup,
// so a newly added plugin only takes effect in sessions started afterwards.
export interface CustomPluginConfig {
  id: string;
  name: string;
  sourceType: CustomPluginSourceType;
  // npm  -> package name (e.g. "my-plugin" or "@org/plugin")
  // path -> the absolute local file path the user provided
  // code -> unused (the pasted source lives in `code`)
  source: string;
  // Original pasted code, kept so the edit form can prefill it (sourceType 'code' only).
  code?: string;
  // For code/path plugins: the esbuild output (.mjs) with all imports inlined.
  // This is what gets loaded into opencode, so the import of @opencode-ai/plugin
  // resolves no matter where the file lives. npm plugins leave this undefined.
  bundlePath?: string;
  // Result of load-checking the built bundle at add/update time (code/path only).
  // 'error' means opencode will not be able to load it; statusMessage is a plain
  // reason to show the user. Left unset for npm plugins (not built here).
  status?: 'ok' | 'error';
  statusMessage?: string;
  // Whether the plugin is loaded into opencode. Disabled plugins stay saved but
  // are skipped at session start, so the user can pause one without re-adding it
  // later. Undefined is treated as enabled (plugins added before this existed).
  enabled?: boolean;
  isCustom: true;
  addedAt: string;
}
