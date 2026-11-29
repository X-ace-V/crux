// config/projectRoot.ts
// Side-effect-free PROJECT_ROOT resolver. Kept out of env.ts because the opencode
// custom plugin imports it: env.ts loads backend/.env and scrubs backend secrets,
// which must never run inside opencode's process (it would delete the
// INTERNAL_API_SECRET opencode was given).
//
// Walks up from this file's directory until it finds a package.json. Works in both:
//   dev:  backend/config/projectRoot.ts → walks up to backend/ (has package.json)
//   prod: bundled file under backend/    → walks up to backend/
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const findProjectRoot = (startDir: string): string => {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not resolve PROJECT_ROOT: walked from ${startDir} to filesystem root and found no package.json`
      );
    }
    dir = parent;
  }
};

export const PROJECT_ROOT = findProjectRoot(path.dirname(fileURLToPath(import.meta.url)));
