#!/usr/bin/env node
// Dev-only: render each HTML in ../assets/examples/ to a PNG in ../assets/thumbnails/.
// Run after editing example HTMLs. Usage: node render-examples.cjs

const fs = require('fs');
const path = require('path');

const EXAMPLES_DIR = path.resolve(__dirname, '..', 'assets', 'examples');
const THUMBS_DIR = path.resolve(__dirname, '..', 'assets', 'thumbnails');

const SLIDE_W = 1920;
const SLIDE_H = 1080;

async function main() {
  const puppeteer = require('puppeteer');
  if (!fs.existsSync(THUMBS_DIR)) fs.mkdirSync(THUMBS_DIR, { recursive: true });

  const files = fs.readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.html'));
  if (files.length === 0) {
    console.log(`No .html files in ${EXAMPLES_DIR}`);
    return;
  }

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    defaultViewport: { width: SLIDE_W, height: SLIDE_H, deviceScaleFactor: 1 },
  });
  try {
    for (const file of files) {
      const src = path.join(EXAMPLES_DIR, file);
      const dest = path.join(THUMBS_DIR, file.replace(/\.html$/, '.png'));
      const page = await browser.newPage();
      await page.goto(`file://${src}`, { waitUntil: 'networkidle0', timeout: 30000 });
      await page.evaluateHandle('document.fonts.ready');
      await page.screenshot({
        path: dest, type: 'png',
        clip: { x: 0, y: 0, width: SLIDE_W, height: SLIDE_H },
      });
      await page.close();
      console.log(`  ${file} → thumbnails/${path.basename(dest)}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
