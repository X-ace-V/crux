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

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

if (git('status', '--porcelain')) {
  console.error('working tree is not clean; commit or stash first');
  process.exit(1);
}

execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['version', bump, '--no-git-tag-version'], {
  cwd: desktop,
  stdio: 'ignore',
  shell: process.platform === 'win32',
});
const { version } = JSON.parse(readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const tag = `v${version}`;

if (git('tag', '--list', tag)) {
  git('checkout', '--', 'desktop/package.json', 'desktop/package-lock.json');
  console.error(`tag ${tag} already exists; version bump reverted`);
  process.exit(1);
}

git('add', 'desktop/package.json', 'desktop/package-lock.json');
git('commit', '-m', `chore(release): ${tag}`);
git('tag', '-a', tag, '-m', tag);

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
console.log(`committed and tagged ${tag}. To publish:\n  git push origin ${branch} ${tag}`);
