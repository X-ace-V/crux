// services/mcp/openComputerUseBinary.ts
// Resolves the native open-computer-use MCP server binary
// (@qwen-code/open-computer-use). The npm package bundles a prebuilt native
// runtime per platform; we spawn that binary directly with `mcp` (it speaks the
// stdio MCP protocol itself — no Node wrapper needed).
//
// The binary lives in two places depending on how the backend runs:
//   • dev (tsx):   PROJECT_ROOT/node_modules/@qwen-code/open-computer-use/dist/...
//   • packaged:    PROJECT_ROOT/computer-use/ocu/dist/...  (shipped via
//                  electron-builder extraResources, mirroring the package's own
//                  dist/ layout so the relative path is identical in both modes)
// We return the first candidate that exists. Mirrors the opencode binary
// resolver in config.ts.

import fs from 'fs';
import path from 'path';
import { PROJECT_ROOT } from '../../config/env.js';

// dist-relative path to the native executable for the current os/arch — matches
// the package's own scripts/postinstall.mjs platform map.
const distRelativeExecutable = (): string[] => {
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  switch (process.platform) {
    case 'win32':
      return ['dist', 'windows', arch, 'open-computer-use.exe'];
    case 'darwin':
      return ['dist', 'Open Computer Use.app', 'Contents', 'MacOS', 'OpenComputerUse'];
    case 'linux':
      return ['dist', 'linux', arch, 'open-computer-use'];
    default:
      return ['dist', process.platform, arch, 'open-computer-use'];
  }
};

/**
 * Absolute path to the open-computer-use native binary, or null if no bundled
 * runtime exists for this platform (caller should treat that as "connector
 * unavailable on this OS").
 */
export const resolveOpenComputerUseBinary = (): string | null => {
  const rel = distRelativeExecutable();
  const candidateRoots = [
    // packaged: shipped alongside the app (see frontend/package.json extraResources)
    path.join(PROJECT_ROOT, 'computer-use', 'ocu'),
    // dev: the installed npm package
    path.join(PROJECT_ROOT, 'node_modules', '@qwen-code', 'open-computer-use'),
  ];
  for (const root of candidateRoots) {
    const full = path.join(root, ...rel);
    if (fs.existsSync(full)) return full;
  }
  return null;
};
