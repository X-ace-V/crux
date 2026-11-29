#!/usr/bin/env node
// Cut a release: bump desktop/package.json (+ lockfile), commit
// `chore(release): vX.Y.Z`, tag `vX.Y.Z`. Pushing the tag runs
// .github/workflows/release.yml. Nothing is pushed here.
//
// Usage: node scripts/release.mjs <patch|minor|major|X.Y.Z>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(root, 'desktop');
const bump = process.argv[2];

if (!/^(patch|minor|major|\d+\.\d+\.\d+)$/.test(bump || '')) {
  console.error('usage: node scripts/release.mjs <patch|minor|major|X.Y.Z>');
  process.exit(1);
}

// Show the failing command's own message instead of a Node stack trace.
const run = (cmd, args, opts) => {
  try {
    return execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
  } catch (err) {
    console.error(String(err.stderr || '').trim() || err.message);
    console.error(`${cmd} ${args.join(' ')} failed`);
    process.exit(1);
  }
};
const git = (...args) => run('git', args, { stdio: ['ignore', 'pipe', 'pipe'] }).trim();

if (git('status', '--porcelain')) {
  console.error('working tree is not clean; commit or stash first');
  process.exit(1);
}

// Any failure from here until the commit puts the version files back.
let revertBump = true;
process.on('exit', () => {
  if (revertBump) execFileSync('git', ['checkout', '--', 'desktop/package.json', 'desktop/package-lock.json'], { cwd: root });
});
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['version', bump, '--no-git-tag-version'], {
  cwd: desktop,
  stdio: ['ignore', 'ignore', 'inherit'], // npm prints its errors to stderr
  shell: process.platform === 'win32',
});
const { version } = JSON.parse(readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const tag = `v${version}`;

const hasOrigin = git('remote').split('\n').includes('origin');
const where = git('tag', '--list', tag) ? 'locally'
  : hasOrigin && git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`) ? 'on origin' : '';
if (where) {
  console.error(`tag ${tag} already exists ${where}; version bump reverted`);
  process.exit(1);
}

git('add', 'desktop/package.json', 'desktop/package-lock.json');
git('commit', '-m', `chore(release): ${tag}`);
revertBump = false;
git('tag', '-a', tag, '-m', tag);

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
console.log(`committed and tagged ${tag}. To publish:\n  git push origin ${branch} ${tag}`);
