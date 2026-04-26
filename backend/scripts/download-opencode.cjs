// scripts/download-opencode.cjs
// Downloads pre-built opencode binaries for the platforms we ship and places
// them under ../resources/opencode/<platform-arch>/. electron-builder's
// extraResources rule then bundles them into the installer.
//
// Usage:
//   npm run download:opencode                  # download missing platforms
//   OPENCODE_FORCE_DOWNLOAD=1 npm run …        # re-download everything
//   OPENCODE_TAG=v1.14.25 npm run …            # pin a specific release
//
// Idempotent: if a binary already exists, it's skipped — safe to run repeatedly
// and as part of the prebuild step.

const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');
const AdmZip = require('adm-zip');

const REPO = process.env.OPENCODE_REPO || 'anomalyco/opencode';
const RELEASE_TAG = process.env.OPENCODE_TAG || 'latest';
const FORCE = process.env.OPENCODE_FORCE_DOWNLOAD === '1';

// Map: GitHub asset name → Node platform-arch folder + binary filename.
// We only ship Windows + Mac, so Linux is intentionally absent.
const PLATFORMS = [
  { asset: 'opencode-windows-x64.zip', folder: 'win32-x64',    binary: 'opencode.exe' },
  { asset: 'opencode-darwin-arm64.zip', folder: 'darwin-arm64', binary: 'opencode' },
  { asset: 'opencode-darwin-x64.zip',   folder: 'darwin-x64',   binary: 'opencode' },
];

const RESOURCES_DIR = path.resolve(__dirname, '..', '..', 'resources', 'opencode');

const buildAssetUrl = (assetName) => {
  if (RELEASE_TAG === 'latest') {
    return `https://github.com/${REPO}/releases/latest/download/${assetName}`;
  }
  return `https://github.com/${REPO}/releases/download/${RELEASE_TAG}/${assetName}`;
};

// Download a URL to a local file, following redirects.
const downloadFile = (url, destPath, redirects = 5) => new Promise((resolve, reject) => {
  if (redirects < 0) return reject(new Error(`Too many redirects: ${url}`));

  const file = fs.createWriteStream(destPath);
  https.get(url, (res) => {
    if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 307 || res.statusCode === 308) {
      file.close();
      try { fs.unlinkSync(destPath); } catch { /* */ }
      const next = res.headers.location;
      if (!next) return reject(new Error(`Redirect without location: ${url}`));
      return downloadFile(next, destPath, redirects - 1).then(resolve).catch(reject);
    }
    if (res.statusCode !== 200) {
      file.close();
      try { fs.unlinkSync(destPath); } catch { /* */ }
      return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
    }
    res.pipe(file);
    file.on('finish', () => file.close(resolve));
    file.on('error', reject);
  }).on('error', reject);
});

// Extract the binary out of the zip. Binaries may be at the root of the archive
// or nested in a single subfolder — we match by basename so either layout works.
const extractBinary = (zipPath, targetDir, binaryName) => {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  const binEntry = entries.find((e) => !e.isDirectory && path.basename(e.entryName) === binaryName);
  if (!binEntry) {
    const list = entries.map((e) => e.entryName).join(', ');
    throw new Error(`Binary "${binaryName}" not found in ${zipPath}. Entries: ${list}`);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, binaryName);
  fs.writeFileSync(targetPath, binEntry.getData());
  if (!binaryName.endsWith('.exe')) {
    fs.chmodSync(targetPath, 0o755);
  }
  return targetPath;
};

const downloadOne = async (platform) => {
  const targetDir = path.join(RESOURCES_DIR, platform.folder);
  const targetPath = path.join(targetDir, platform.binary);

  if (fs.existsSync(targetPath) && !FORCE) {
    console.log(`✓ ${platform.folder}/${platform.binary} (already present — set OPENCODE_FORCE_DOWNLOAD=1 to refresh)`);
    return;
  }

  const url = buildAssetUrl(platform.asset);
  console.log(`→ ${platform.folder}: downloading ${platform.asset}`);

  const tmpZip = path.join(os.tmpdir(), `opencode-${platform.folder}-${Date.now()}.zip`);
  try {
    await downloadFile(url, tmpZip);
    extractBinary(tmpZip, targetDir, platform.binary);
    console.log(`✓ ${platform.folder}/${platform.binary}`);
  } finally {
    try { fs.unlinkSync(tmpZip); } catch { /* */ }
  }
};

const main = async () => {
  console.log(`opencode binary fetcher`);
  console.log(`  repo:        ${REPO}`);
  console.log(`  release tag: ${RELEASE_TAG}`);
  console.log(`  output dir:  ${RESOURCES_DIR}`);
  console.log(``);

  for (const platform of PLATFORMS) {
    await downloadOne(platform);
  }

  console.log(`\nAll done. electron-builder will pick these up via extraResources.`);
};

main().catch((err) => {
  console.error(`\nFAILED: ${err.message}`);
  process.exit(1);
});
