#!/usr/bin/env node
// Dev-only: render each HTML in ../assets/examples/ to a PNG in ../assets/thumbnails/.
// Uses the system's headless Chrome — no puppeteer dep required. Run manually
// whenever the examples change. Usage: node render-examples.cjs

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const EXAMPLES_DIR = path.resolve(__dirname, '..', 'assets', 'examples');
const THUMBS_DIR = path.resolve(__dirname, '..', 'assets', 'thumbnails');

const SLIDE_W = 1920;
const SLIDE_H = 1080;
const RENDER_TIMEOUT_MS = 30000;

// ── Locate a headless-capable browser across platforms ──
const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  process.env.CHROME_PATH,
].filter(Boolean);

function findBrowser() {
  for (const candidate of CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'No headless Chrome found. Install Google Chrome, or set CHROME_PATH to a Chromium-based binary.',
  );
}

// Chrome writes the screenshot to disk fast (usually <3s) but then lingers on
// Google Updater shutdown work. We poll for the output file to appear, then
// SIGKILL the process tree — no need to wait for Chrome's clean shutdown.
async function renderOne(browserPath, userDataDir, htmlPath, outPath) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-component-update',
    '--disable-breakpad',
    '--no-first-run',
    '--no-default-browser-check',
    '--force-device-scale-factor=1',
    `--window-size=${SLIDE_W},${SLIDE_H}`,
    `--user-data-dir=${userDataDir}`,
    `--screenshot=${outPath}`,
    `file://${htmlPath}`,
  ];
  const child = spawn(browserPath, args, {
    stdio: ['ignore', 'ignore', 'ignore'],
    detached: true,
  });
  const startedAt = Date.now();
  try {
    while (Date.now() - startedAt < RENDER_TIMEOUT_MS) {
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
        // Give the compositor one tick to finish flushing, then kill.
        await new Promise((r) => setTimeout(r, 400));
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  }
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    throw new Error('screenshot not written');
  }
}

async function main() {
  const browser = findBrowser();
  if (!fs.existsSync(THUMBS_DIR)) fs.mkdirSync(THUMBS_DIR, { recursive: true });

  const examples = fs.readdirSync(EXAMPLES_DIR).filter((name) => name.endsWith('.html')).sort();
  if (examples.length === 0) {
    console.log(`No .html files in ${EXAMPLES_DIR}`);
    return;
  }

  console.log(`Using: ${browser}`);
  for (const file of examples) {
    const src = path.join(EXAMPLES_DIR, file);
    const dest = path.join(THUMBS_DIR, file.replace(/\.html$/, '.png'));
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-render-'));
    try {
      await renderOne(browser, userDataDir, src, dest);
      const size = fs.statSync(dest).size;
      console.log(`  ${file} → thumbnails/${path.basename(dest)} (${Math.round(size / 1024)} KB)`);
    } catch (err) {
      console.error(`  ${file} — FAILED (${err.message})`);
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
