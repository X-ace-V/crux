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
import { execFile } from 'child_process';
import { pathToFileURL } from 'url';
import { build } from 'esbuild';
import { getUserPaths } from '../../config.js';
import { PROJECT_ROOT, childProcessEnv } from '../../config/env.js';
import { isLocalRuntime } from '../../config/runtime.js';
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
  // `code`/`path` plugins bundle arbitrary user-supplied source and are then
  // load-checked with `await import()` (see validateBundle), which executes that
  // code in this process. On the hosted, multi-tenant server that is authenticated
  // RCE, and a `path` entry also reads any file on the server's disk. These paths
  // are only safe on the single-user local/desktop runtime, so reject them here.
  if (!isLocalRuntime()) {
    throw new PluginInputError(
      'Code and file-path plugins are only available on the desktop app. Use an npm package plugin here.',
    );
  }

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

// Load-check a freshly built bundle the way opencode will: importing it must not
// throw, and every export must be a function (opencode rejects the whole plugin
// otherwise). Returns a plain-language reason when it will not load, so the user
// is told up front instead of the failure only landing silently in opencode's log.
//
// The check runs in a fresh child process, NOT via a direct `await import()` here.
// The desktop backend ships as bytenode-compiled bytecode (server.jsc), and a
// dynamic import() evaluated from bytecode throws
// ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING ("A dynamic import callback was not
// specified") because the compiled script carries no import callback. That made
// this validator false-fail EVERY code/path plugin with "could not be loaded",
// even though opencode (a separate Bun process) loads the same bundle fine. A
// child running plain, un-compiled JS imports the bundle normally.
const validateBundle = async (bundlePath: string): Promise<{ ok: boolean; message?: string }> => {
  const url = pathToFileURL(bundlePath).href + `?v=${Date.now()}`;
  const MARKER = '__PLUGINCHECK__';
  // Emits a single verdict token after MARKER so any runtime preamble (deprecation
  // warnings, etc.) on stdout can't be mistaken for the result.
  const childScript = `
    (async () => {
      let out;
      try {
        const mod = await import(process.env.__CRUX_PLUGIN_URL__);
        const ex = Object.entries(mod);
        if (ex.length === 0) out = 'EMPTY';
        else if (ex.some(([, v]) => typeof v !== 'function')) out = 'NONFUNC';
        else out = 'OK';
      } catch (e) {
        out = 'THREW:' + (e && e.message ? e.message : String(e));
      }
      process.stdout.write('${MARKER}' + out);
    })();
  `;

  const stdout = await new Promise<string>((resolve) => {
    let done = false;
    const finish = (s: string): void => { if (!done) { done = true; resolve(s); } };
    const child = execFile(
      process.execPath,
      ['-e', childScript],
      {
        // ELECTRON_RUN_AS_NODE makes the packaged Electron binary behave as Node;
        // a plain node/bun execPath ignores it, so this is safe on every runtime.
        env: { ...childProcessEnv(), ELECTRON_RUN_AS_NODE: '1', __CRUX_PLUGIN_URL__: url },
        encoding: 'utf8',
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
      },
      (err, out) => finish(err && !out ? `SPAWN_ERR:${err.message}` : out || ''),
    );
    child.on('error', (e) => finish(`SPAWN_ERR:${e.message}`));
  });

  const idx = stdout.indexOf(MARKER);
  const verdict = (idx >= 0 ? stdout.slice(idx + MARKER.length) : stdout).trim();

  if (verdict === 'OK') return { ok: true };
  if (verdict === 'EMPTY') {
    return { ok: false, message: 'This plugin has nothing to load. It should export a plugin function.' };
  }
  if (verdict === 'NONFUNC') {
    return {
      ok: false,
      message: 'This plugin could not be loaded. The file should only export your plugin function, remove any other exports.',
    };
  }
  if (verdict.startsWith('THREW:')) {
    log.warn(`Plugin bundle failed to load: ${verdict.slice('THREW:'.length)}`);
    return { ok: false, message: 'This plugin could not be loaded. There may be an error in the plugin code.' };
  }
  // The check could not run (spawn failure / unexpected output). Do not block a
  // plugin we merely failed to verify — opencode's own load verdict at session
  // start (see pluginLoadStatus) remains the source of truth.
  log.warn(`Plugin validation could not run (${verdict || 'no output'}); treating as loadable.`);
  return { ok: true };
};

// The bare package name from a user's npm source, dropping any @version suffix.
// Handles scoped names (@scope/name, @scope/name@1.2.3).
const npmPackageName = (raw: string): string => {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.startsWith('@')) {
    const at = s.indexOf('@', 1);
    return at === -1 ? s : s.slice(0, at);
  }
  const at = s.indexOf('@');
  return at === -1 ? s : s.slice(0, at);
};

// Confirm an npm plugin package exists BEFORE saving it, so an obvious mistake (a
// typo or an unpublished name) is rejected up front with the error shown in the
// modal, instead of "connecting" and only failing when a session starts. Only a
// definitive 404 blocks: registry or network trouble is treated as "cannot
// confirm" and allowed through (the session-load check is the fallback), so being
// offline never blocks a valid package.
const validateNpmPackage = async (source: string): Promise<void> => {
  const name = npmPackageName(source);
  if (!name) return;
  const encoded = name.startsWith('@') ? `@${name.slice(1).replace('/', '%2F')}` : name;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://registry.npmjs.org/${encoded}`, {
      method: 'GET',
      signal: controller.signal,
      headers: { accept: 'application/vnd.npm.install-v1+json' },
    });
    if (res.status === 404) {
      throw new PluginInputError(`Package "${name}" was not found on npm. Check the name is correct.`);
    }
  } catch (err) {
    if (err instanceof PluginInputError) throw err;
    // Cannot reach the registry: do not block a possibly-valid package.
    log.warn(`npm existence check skipped for "${name}": ${(err as Error)?.message || err}`);
  } finally {
    clearTimeout(timer);
  }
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
    enabled: true,
    isCustom: true,
    addedAt: new Date().toISOString(),
  };

  if (input.sourceType === 'npm') {
    // Reject a clearly bad package name now, rather than saving it and only
    // failing at session start.
    await validateNpmPackage(config.source);
  } else {
    config.bundlePath = await bundlePlugin(username, id, input);
    const check = await validateBundle(config.bundlePath);
    config.status = check.ok ? 'ok' : 'error';
    if (!check.ok) config.statusMessage = check.message;
  }

  const stored = loadStored(username);
  stored[id] = config;
  saveStored(username, stored);

  log.info(`Added custom plugin: ${id} (${input.sourceType})${config.status === 'error' ? ' [does not load]' : ''}`);
  return config;
};

export const updateCustomPlugin = async (
  username: string,
  id: string,
  updates: Partial<PluginInput> & { enabled?: boolean },
): Promise<CustomPluginConfig | null> => {
  const stored = loadStored(username);
  const existing = stored[id];
  if (!existing) return null;

  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.enabled !== undefined) existing.enabled = updates.enabled;

  const nextType = updates.sourceType ?? existing.sourceType;
  const sourceChanged =
    updates.sourceType !== undefined || updates.source !== undefined || updates.code !== undefined;

  if (sourceChanged) {
    existing.sourceType = nextType;
    existing.source = nextType === 'code' ? '' : (updates.source ?? existing.source).trim();
    existing.code = nextType === 'code' ? (updates.code ?? existing.code) : undefined;

    if (nextType === 'npm') {
      await validateNpmPackage(existing.source);
      // Switched to npm: drop any stale bundle and its load status.
      removeBundleFile(username, id);
      existing.bundlePath = undefined;
      existing.status = undefined;
      existing.statusMessage = undefined;
    } else {
      existing.bundlePath = await bundlePlugin(username, id, {
        sourceType: nextType,
        source: existing.source,
        code: existing.code,
      });
      const check = await validateBundle(existing.bundlePath);
      existing.status = check.ok ? 'ok' : 'error';
      existing.statusMessage = check.ok ? undefined : check.message;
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
    // Disabled plugins stay saved but are not loaded (undefined = enabled).
    if (plugin.enabled === false) continue;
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
