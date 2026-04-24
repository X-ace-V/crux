#!/usr/bin/env node
// Screenshot a single slide HTML at 1920×1080 (16:9) into a PNG.
// Usage: node html-to-image.cjs <input.html> <output.png>

const fs = require('fs');
const path = require('path');

const SLIDE_W = 1920;
const SLIDE_H = 1080;

async function run(inputPath, outputPath) {
  const puppeteer = require('puppeteer');
  const absInput = path.resolve(inputPath);
  if (!fs.existsSync(absInput)) throw new Error(`Input not found: ${absInput}`);

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    defaultViewport: { width: SLIDE_W, height: SLIDE_H, deviceScaleFactor: 2 },
  });
  try {
    const page = await browser.newPage();
    await page.goto(`file://${absInput}`, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.evaluateHandle('document.fonts.ready');
    await page.screenshot({
      path: path.resolve(outputPath),
      type: 'png',
      clip: { x: 0, y: 0, width: SLIDE_W, height: SLIDE_H },
    });
    console.log(`Wrote ${outputPath} (${SLIDE_W}×${SLIDE_H}@2x)`);
  } finally {
    await browser.close();
  }
}

const [, , inArg, outArg] = process.argv;
if (!inArg || !outArg) {
  console.error('Usage: node html-to-image.cjs <input.html> <output.png>');
  process.exit(1);
}
run(inArg, outArg).catch((err) => {
  console.error(err);
  process.exit(1);
});
