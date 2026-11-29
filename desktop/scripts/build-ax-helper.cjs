// Compiles the Live Assist accessibility helper (backend axSnapshot.swift) for
// the macOS release. electron-builder ships it via mac.extraResources as
// Resources/bin/crux-ax-snapshot and code-signs it with the app. No-op off macOS.
// Built for the host arch, like the rest of the mac build (arm64-only deps).
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

if (process.platform !== 'darwin') process.exit(0);

const backend = path.resolve(__dirname, '..', '..', 'backend');
const source = path.join(backend, 'services', 'liveAssist', 'ax', 'axSnapshot.swift');
const out = path.join(backend, 'dist-local', 'bin', 'crux-ax-snapshot');
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';

fs.mkdirSync(path.dirname(out), { recursive: true });
// macos12 = Electron 40's minimum; without it swiftc targets the build host's OS.
execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch}-apple-macos12`, source, '-o', out], { stdio: 'inherit' });
console.log(`✓ ax helper → ${path.relative(process.cwd(), out)}`);
