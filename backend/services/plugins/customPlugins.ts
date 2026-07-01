// services/plugins/customPlugins.ts
// CRUD for user-defined opencode plugins, persisted per-user in custom-plugins.json.
//
// `code` and `path` plugins are BUNDLED with esbuild at add/update time into a
// single self-contained .mjs (all imports inlined, including @opencode-ai/plugin
// and zod). opencode loads plugins in its own Bun runtime from an arbitrary
// location that has no node_modules nearby, so a raw file importing
// `@opencode-ai/plugin` would fail to resolve and silently not register. Bundling
// removes every bare import, so the plugin loads from anywhere. This mirrors how
// the built-in custom-tools plugin ships as a pre-built bundle.
//
// `npm` plugins are passed through by package name — opencode installs them itself.
//
// Plugins are read fresh from disk at session spawn (see buildUserPluginUrls), so
// there is no runtime registry to keep in sync; a change only affects new sessions.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { build } from 'esbuild';
import { getUserPaths } from '../../config.js';
import { PROJECT_ROOT } from '../../config/env.js';
import { safeReadJSON, safeWriteJSON, ensureParentDir } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';
import type { CustomPluginConfig, CustomPluginSourceType } from '../../types/plugins.js';

const log = createLogger('PLUGINS');

// node_modules where @opencode-ai/plugin, zod, etc. live. Passed to esbuild as a
// resolution path so a plugin file located outside the backend tree still bundles.
const BACKEND_NODE_MODULES = path.join(PROJECT_ROOT, 'node_modules');

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const loadStored = (username: string): Record<string, CustomPluginConfig> => {
  const userPaths = getUserPaths(username);
  return safeReadJSON<Record<string, CustomPluginConfig>>(userPaths.customPluginsPath, {});
};

const saveStored = (username: string, configs: Record<string, CustomPluginConfig>): void => {
  const userPaths = getUserPaths(username);
  safeWriteJSON(userPaths.customPluginsPath, configs);
};

// The esbuild output for a code/path plugin.
const bundleFilePath = (username: string, id: string): string =>
  path.join(getUserPaths(username).customPluginsStorePath, `${id}.bundle.mjs`);

interface PluginInput {
  name: string;
  sourceType: CustomPluginSourceType;
  // npm/path: the package name or file path. code: ignored (use `code`).
  source?: string;
  // code: the pasted plugin source.
  code?: string;
}

// Thrown for expected, user-fixable plugin problems (a bad file path, invalid
// plugin code). The route logs these as a concise warning and returns 400,
// instead of dumping a stack trace that reads like a server crash.
export class PluginInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginInputError';
  }
}

// Bundle a code/path plugin into a standalone ESM file. Throws a readable error
// (esbuild's formatted message) when the source is invalid, so the route can 400.
const bundlePlugin = async (
  username: string,
  id: string,
  input: { sourceType: CustomPluginSourceType; source?: string; code?: string },
): Promise<string> => {
  const outfile = bundleFilePath(username, id);
  ensureParentDir(outfile);

  const common = {
    outfile,
    bundle: true,
    format: 'esm' as const,
    platform: 'node' as const,
    target: 'es2020',
    // Prefer Bun/Node export conditions so the right entry points are picked.
    conditions: ['bun', 'node', 'default'],
    // Let bare imports (@opencode-ai/plugin, zod) resolve from the backend's deps
    // even though the entry lives under the per-user data dir.
    nodePaths: [BACKEND_NODE_MODULES],
    logLevel: 'silent' as const,
  };

  // Validate a file-path plugin up front, with a clear user-facing message. Kept
  // outside the esbuild try/catch so a bad path is not wrapped in an opaque
  // "could not build" diagnostic.
  let entry: string | undefined;
  if (input.sourceType !== 'code') {
    entry = (input.source ?? '').trim();
    if (!entry) {
      throw new PluginInputError('No file path was provided for the plugin.');
    }
    if (!fs.existsSync(entry)) {
      throw new PluginInputError(
        `Plugin file not found: ${entry}. Check the path is exactly right, with no trailing dot or space.`,
      );
    }
  }

  try {
    if (input.sourceType === 'code') {
      await build({
        ...common,
        stdin: {
          contents: input.code ?? '',
          loader: 'ts',
          resolveDir: PROJECT_ROOT,
          sourcefile: `${id}.ts`,
        },
      });
    } else {
      await build({ ...common, entryPoints: [entry!] });
    }
  } catch (err) {
    // esbuild throws with a `.message` containing the formatted diagnostics. This
    // is an expected, user-fixable problem (for example a syntax error in code).
    throw new PluginInputError(`Could not build the plugin: ${(err as Error)?.message || String(err)}`);
  }

  return outfile;
};

export const getCustomPlugins = (username: string): CustomPluginConfig[] => {
  return Object.values(loadStored(username));
};

export const isCustomPlugin = (username: string, id: string): boolean => {
  return !!loadStored(username)[id];
};

// True when the user has at least one custom plugin. Used to skip pre-warmed
// boot-server adoption, whose frozen config predates any just-added plugin.
export const hasCustomPlugins = (username?: string | null): boolean => {
  if (!username) return false;
  return Object.keys(loadStored(username)).length > 0;
};

export const addCustomPlugin = async (username: string, input: PluginInput): Promise<CustomPluginConfig> => {
  const id = slugify(input.name);

  const config: CustomPluginConfig = {
    id,
    name: input.name,
    sourceType: input.sourceType,
    // npm keeps the package name; path keeps the original path (for edit prefill);
    // code stores its source in `code` and leaves this empty.
    source: input.sourceType === 'code' ? '' : (input.source ?? '').trim(),
    code: input.sourceType === 'code' ? input.code : undefined,
    isCustom: true,
    addedAt: new Date().toISOString(),
  };

  if (input.sourceType !== 'npm') {
    config.bundlePath = await bundlePlugin(username, id, input);
  }

  const stored = loadStored(username);
  stored[id] = config;
  saveStored(username, stored);

  log.info(`Added custom plugin: ${id} (${input.sourceType})`);
  return config;
};

export const updateCustomPlugin = async (
  username: string,
  id: string,
  updates: Partial<PluginInput>,
): Promise<CustomPluginConfig | null> => {
  const stored = loadStored(username);
  const existing = stored[id];
  if (!existing) return null;

  if (updates.name !== undefined) existing.name = updates.name;

  const nextType = updates.sourceType ?? existing.sourceType;
  const sourceChanged =
    updates.sourceType !== undefined || updates.source !== undefined || updates.code !== undefined;

  if (sourceChanged) {
    existing.sourceType = nextType;
    existing.source = nextType === 'code' ? '' : (updates.source ?? existing.source).trim();
    existing.code = nextType === 'code' ? (updates.code ?? existing.code) : undefined;

    if (nextType === 'npm') {
      // Switched to npm: drop any stale bundle.
      removeBundleFile(username, id);
      existing.bundlePath = undefined;
    } else {
      existing.bundlePath = await bundlePlugin(username, id, {
        sourceType: nextType,
        source: existing.source,
        code: existing.code,
      });
    }
  }

  stored[id] = existing;
  saveStored(username, stored);

  log.info(`Updated custom plugin: ${id}`);
  return existing;
};

const removeBundleFile = (username: string, id: string): void => {
  try {
    fs.rmSync(bundleFilePath(username, id), { force: true });
  } catch { /* file may already be gone */ }
};

export const removeCustomPlugin = (username: string, id: string): boolean => {
  const stored = loadStored(username);
  if (!stored[id]) return false;

  removeBundleFile(username, id);
  delete stored[id];
  saveStored(username, stored);

  log.info(`Removed custom plugin: ${id}`);
  return true;
};

// Maps each enabled plugin to the entry string opencode expects in its `plugin` array:
//   npm        -> the package name (opencode installs it at startup)
//   code/path  -> a file:// URL to the bundled .mjs (pathToFileURL avoids Windows
//                 backslash breakage in the Bun plugin loader)
// Returns [] for a missing/empty username so callers can spread it unconditionally.
export const buildUserPluginUrls = (username?: string | null): string[] => {
  if (!username) return [];
  const entries: string[] = [];
  for (const plugin of getCustomPlugins(username)) {
    if (plugin.sourceType === 'npm') {
      if (plugin.source) entries.push(plugin.source);
    } else if (plugin.bundlePath && fs.existsSync(plugin.bundlePath)) {
      entries.push(pathToFileURL(plugin.bundlePath).href);
    } else {
      log.warn(`Skipping plugin "${plugin.id}", bundle not found: ${plugin.bundlePath}`);
    }
  }
  return entries;
};
