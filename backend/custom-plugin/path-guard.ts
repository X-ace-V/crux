// custom-plugin/path-guard.ts
// Central path boundary validator for plugin tools.
// Prevents tools from reading files outside the session CWD
// or specific allowed Crux data subdirectories.

import path from 'path';
import os from 'os';

const ALLOWED_CRUX_SUBDIRS = [
  'daily-summaries',
  'profiles',
];

const getCruxDir = (): string => {
  const platform = os.platform();
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppData, 'Crux');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
    default:
      return path.join(os.homedir(), '.local', 'share', 'crux');
  }
};

const CRUX_DATA_DIR = getCruxDir();

/**
 * Sensitive paths that are always blocked even with full filesystem access.
 * Prevents accidental exposure of credentials and keys.
 */
const SENSITIVE_PATTERNS = ['.ssh', '.aws', '.gnupg', '.env', 'credentials.json', '.npmrc', '.pypirc'];

/**
 * Assert that a target path is within allowed boundaries.
 *
 * Sandbox mode: allows reading any path EXCEPT sensitive directories.
 * Folder mode: strict CWD boundary enforcement.
 *
 * @param isSandbox - When true, allows full filesystem access (minus sensitive paths)
 */
export const assertReadAllowed = (
  targetPath: string,
  sessionCwd: string,
  isSandbox: boolean = false,
): void => {
  const resolved = path.resolve(targetPath);

  if (isSandbox) {
    // Full-access sandbox: block only sensitive paths
    const lower = resolved.toLowerCase();
    for (const pattern of SENSITIVE_PATTERNS) {
      const seg = `${path.sep}${pattern}`;
      if (lower.endsWith(seg) || lower.includes(seg + path.sep)) {
        throw new Error(`Access denied: sensitive path (${pattern})`);
      }
    }
    return;
  }

  // Folder mode: strict CWD boundary
  const normalizedCwd = path.resolve(sessionCwd);
  if (resolved === normalizedCwd || resolved.startsWith(normalizedCwd + path.sep)) return;

  // Allow: specific Crux data subdirectories (any user)
  for (const subdir of ALLOWED_CRUX_SUBDIRS) {
    if (isUnderCruxSubdir(resolved, subdir)) return;
  }

  throw new Error('Access denied: path outside allowed boundaries');
};

/**
 * Check if a path is under a Crux data subdirectory (for any user).
 * Matches: CRUX_DATA_DIR/daily-summaries/... or CRUX_DATA_DIR/{username}/daily-summaries/...
 */
const isUnderCruxSubdir = (resolved: string, subdir: string): boolean => {
  const normalizedCrux = path.resolve(CRUX_DATA_DIR);

  // Direct subdir: CRUX_DATA_DIR/{subdir}/...
  const directPath = path.join(normalizedCrux, subdir);
  if (resolved === directPath || resolved.startsWith(directPath + path.sep)) return true;

  // Per-user subdir: CRUX_DATA_DIR/{username}/{subdir}/...
  if (!resolved.startsWith(normalizedCrux + path.sep)) return false;
  const relative = path.relative(normalizedCrux, resolved);
  const parts = relative.split(path.sep);
  // parts[0] = username, parts[1] = subdir
  if (parts.length >= 2 && parts[1] === subdir) return true;

  return false;
};

/**
 * Validate that a file path is within a session's CWD boundary.
 * Returns the resolved absolute path, or null if outside boundary.
 */
export const resolveWithinCwd = (filePath: string, sessionCwd: string): string | null => {
  if (path.isAbsolute(filePath)) return null;

  const resolved = path.resolve(sessionCwd, filePath);
  const normalizedCwd = path.resolve(sessionCwd);

  if (!resolved.startsWith(normalizedCwd + path.sep) && resolved !== normalizedCwd) {
    return null;
  }

  return resolved;
};
