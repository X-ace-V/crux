// services/session/opencodeRuntime.ts
//
// Gives Crux's spawned opencode its OWN private data/config/cache/state tree,
// isolated from any opencode the user installs globally. Without this, Crux's
// bundled binary shares the default ~/.local/share/opencode dir — so if a user
// runs a newer global opencode once, its forward-only schema migration rewrites
// the shared opencode.db and Crux's binary can no longer read it (chat silently
// dies). Isolating the dirs makes Crux immune to whatever opencode the user
// installs or updates.
//
// opencode resolves its dirs from the four XDG base-dir vars (no OPENCODE_DATA_DIR
// exists in this fork), appending `/opencode` to each. We point all four at a
// Crux-owned root and pin OPENCODE_DB so the db filename is stable across build
// channels.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { getCruxDataDir } from '../../utils/cruxDataDir.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('OPENCODE_RUNTIME');

// ── Private dir layout (under the Crux data root) ──
// Each XDG home gets opencode's `/opencode` suffix appended by the binary, e.g.
// auth.json → <dataHome>/opencode/auth.json, models.json → <cacheHome>/opencode/models.json.
const runtimeRoot = (): string => path.join(getCruxDataDir(), 'opencode');
const dataHome = (): string => path.join(runtimeRoot(), 'data');
const configHome = (): string => path.join(runtimeRoot(), 'config');
const cacheHome = (): string => path.join(runtimeRoot(), 'cache');
const stateHome = (): string => path.join(runtimeRoot(), 'state');

const privateOpencodeDataDir = (): string => path.join(dataHome(), 'opencode');

export const getOpencodeAuthJsonPath = (): string => {
  ensureRuntime();
  return path.join(privateOpencodeDataDir(), 'auth.json');
};

export const getOpencodeCatalogPath = (): string => {
  ensureRuntime();
  return path.join(cacheHome(), 'opencode', 'models.json');
};

// Env injected into every spawned `opencode serve` so it reads/writes ONLY the
// private tree. Placed after `...process.env` at the call site to override any
// XDG vars inherited from the user's shell.
export const getOpencodeRuntimeEnv = (): Record<string, string> => {
  ensureRuntime();
  return {
    XDG_DATA_HOME: dataHome(),
    XDG_CONFIG_HOME: configHome(),
    XDG_CACHE_HOME: cacheHome(),
    XDG_STATE_HOME: stateHome(),
    // Pin the db filename: opencode otherwise names it opencode-<channel>.db for
    // non-release channels, which would silently strand a migrated db.
    OPENCODE_DB: 'opencode.db',
  };
};

// Where the old, shared opencode wrote before isolation — the migration source.
// Mirrors opencode's own default resolution (XDG_DATA_HOME || ~/.local/share).
// Read from the backend's env, which never carries our injected XDG overrides.
const legacyOpencodeDataDir = (): string => {
  const legacyDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(legacyDataHome, 'opencode');
};

let initialized = false;

const ensureRuntime = (): void => {
  if (initialized) return;
  initialized = true;

  for (const dir of [dataHome(), configHome(), cacheHome(), stateHome()]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // First launch after isolation: the private opencode data dir not existing is
  // the one-time signal to migrate the user's logins + history out of the shared
  // dir. Creating it here also sets the sentinel so this runs exactly once.
  const privateDir = privateOpencodeDataDir();
  if (!fs.existsSync(privateDir)) {
    fs.mkdirSync(privateDir, { recursive: true });
    try {
      migrateFromLegacy(privateDir);
    } catch (err) {
      log.warn(`Legacy opencode data migration skipped: ${(err as Error).message}`);
    }
  }
};

// Non-destructive copy of auth.json (provider logins) + opencode.db and its WAL
// sidecars (session history) from the shared dir. The shared dir is left intact.
const migrateFromLegacy = (privateDir: string): void => {
  const legacyDir = legacyOpencodeDataDir();
  if (!fs.existsSync(legacyDir) || legacyDir === privateDir) return;

  const migratable = fs
    .readdirSync(legacyDir)
    .filter(name => name === 'auth.json' || name.startsWith('opencode.db'));
  if (migratable.length === 0) return;

  for (const name of migratable) {
    fs.copyFileSync(path.join(legacyDir, name), path.join(privateDir, name));
  }
  log.info(`Migrated ${migratable.length} opencode file(s) from ${legacyDir} into the private runtime dir`);
};
