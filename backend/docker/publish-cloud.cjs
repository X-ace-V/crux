#!/usr/bin/env node
// docker/publish-cloud.cjs
//
// One-command cloud-image release. Builds the multi-arch Crux Cloud image and
// pushes it to GitHub Packages (ghcr). Run from backend/ via:
//
//   npm run cloud:release                          # tags :latest + :v<version>
//   IMAGE=ghcr.io/you/name npm run cloud:release   # override the image name
//   PLATFORMS=linux/arm64 npm run cloud:release    # single-arch (faster test)
//
// Requires a ONE-TIME `docker login ghcr.io -u <you>` first — credentials live
// in the OS keychain, and this script never reads or stores the PAT. If the PAT
// later expires, only the push fails; just re-run `docker login` (no change here).
//
// HOSTED_JWT_PUBLIC_KEY is read from backend/.env — the same RS256 public key
// the app already uses — so it's never typed on the command line.

const path = require('path');
const { spawnSync } = require('child_process');

const backendDir = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(backendDir, '.env') });

const pkg = require(path.join(backendDir, 'package.json'));

const IMAGE = process.env.IMAGE || 'ghcr.io/x-ace-v/crux-cloud';
const PLATFORMS = process.env.PLATFORMS || 'linux/amd64,linux/arm64';
const publicKey = process.env.HOSTED_JWT_PUBLIC_KEY;

if (!publicKey) {
  console.error('HOSTED_JWT_PUBLIC_KEY is missing from backend/.env — cannot build the cloud image.');
  process.exit(1);
}

const version = pkg.version || '0.0.0';
const args = [
  'buildx', 'build',
  '--platform', PLATFORMS,
  '--build-arg', `HOSTED_JWT_PUBLIC_KEY=${publicKey}`,
  '-t', `${IMAGE}:latest`,
  '-t', `${IMAGE}:v${version}`,
  '--push',
  '.',
];

console.log(`\n▶ Publishing ${IMAGE}\n  tags:      latest, v${version}\n  platforms: ${PLATFORMS}\n`);

const res = spawnSync('docker', args, { cwd: backendDir, stdio: 'inherit' });

if (res.error) {
  console.error('\n✗ Could not run docker — is Docker Desktop running?', res.error.message);
  process.exit(1);
}
if (res.status !== 0) {
  console.error(`\n✗ Publish failed (exit ${res.status}). If it stopped at the push with "denied/unauthorized", your ghcr login expired — run: docker login ghcr.io -u <you>`);
  process.exit(res.status ?? 1);
}
console.log(`\n✓ Pushed ${IMAGE}:latest and ${IMAGE}:v${version}`);
