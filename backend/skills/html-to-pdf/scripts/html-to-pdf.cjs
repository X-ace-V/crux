#!/usr/bin/env node

const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

// --- Argument Parsing ---
const args = process.argv.slice(2);
const flags = {};
const positional = [];

for (const arg of args) {
  if (arg.startsWith('--')) {
    const [key, value] = arg.slice(2).split('=');
    if (value === undefined) {
      flags[key] = true;
    } else {
      flags[key] = value;
    }
  } else {
    positional.push(arg);
  }
}

const input = positional[0];
const output = positional[1];

if (!input || !output) {
  console.error('Usage: html-to-pdf.js <input.html|URL|-> <output.pdf> [options]');
  console.error('');
  console.error('Options:');
  console.error('  --format=A4|Letter|Legal|A3|A5   Page format (default: A4)');
  console.error('  --landscape                       Landscape orientation');
  console.error('  --margin=<value>                  All margins (e.g., 20mm)');
  console.error('  --margin-top=<value>              Top margin');
  console.error('  --margin-right=<value>            Right margin');
  console.error('  --margin-bottom=<value>           Bottom margin');
  console.error('  --margin-left=<value>             Left margin');
  console.error('  --scale=<number>                  Scale 0.1-2.0 (default: 1)');
  console.error('  --no-background                   Disable background graphics');
  console.error('  --header=<html>                   Header HTML template');
  console.error('  --footer=<html>                   Footer HTML template');
  console.error('  --wait=<ms>                       Extra wait time (default: 1000)');
  console.error('  --rtl                             Force RTL direction');
  process.exit(1);
}

// --- Options ---
const format = flags.format || 'A4';
const landscape = !!flags.landscape;
const scale = parseFloat(flags.scale) || 1;
const printBackground = !flags['no-background'];
const waitTime = parseInt(flags.wait) || 1000;
const forceRTL = !!flags.rtl;

// Margins
const defaultMargin = flags.margin || '20mm';
const margin = {
  top: flags['margin-top'] || defaultMargin,
  right: flags['margin-right'] || defaultMargin,
  bottom: flags['margin-bottom'] || defaultMargin,
  left: flags['margin-left'] || defaultMargin,
};

// Header / Footer
const hasHeaderFooter = !!(flags.header || flags.footer);
const headerTemplate = flags.header || '<span></span>';
const footerTemplate = flags.footer || '<span></span>';

// --- RTL Detection ---
function containsRTL(text) {
  // Hebrew: \u0590-\u05FF, Arabic: \u0600-\u06FF
  return /[\u0590-\u05FF\u0600-\u06FF]/.test(text);
}

function injectRTL(html) {
  // Add dir="rtl" to <html> tag if not present
  if (html.includes('dir="rtl"') || html.includes("dir='rtl'")) {
    return html;
  }

  if (html.includes('<html')) {
    return html.replace('<html', '<html dir="rtl"');
  }

  // No <html> tag — wrap
  return `<html dir="rtl"><head><style>body{direction:rtl;text-align:right;}</style></head><body>${html}</body></html>`;
}

// --- Read Input ---
async function getHTML() {
  // Stdin pipe
  if (input === '-') {
    return new Promise((resolve, reject) => {
      let data = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => (data += chunk));
      process.stdin.on('end', () => resolve(data));
      process.stdin.on('error', reject);
    });
  }

  // URL
  if (input.startsWith('http://') || input.startsWith('https://')) {
    return null; // Will use page.goto() instead
  }

  // File
  const filePath = path.resolve(input);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: File not found: ${filePath}`);
    process.exit(1);
  }
  return fs.readFileSync(filePath, 'utf-8');
}

// --- Main ---
async function main() {
  let html = await getHTML();
  const isURL = input.startsWith('http://') || input.startsWith('https://');

  // Apply RTL if needed
  if (html && (forceRTL || containsRTL(html))) {
    html = injectRTL(html);
    console.log('[html-to-pdf] RTL detected/forced, direction set.');
  }

  // Ensure output directory exists
  const outputDir = path.dirname(path.resolve(output));
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--font-render-hinting=none',
    ],
  });

  try {
    const page = await browser.newPage();

    // High DPI for crisp rendering
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });

    if (isURL) {
      console.log(`[html-to-pdf] Loading URL: ${input}`);
      await page.goto(input, { waitUntil: 'networkidle0', timeout: 30000 });

      // Force RTL on URL if requested
      if (forceRTL) {
        await page.evaluate(() => {
          document.documentElement.setAttribute('dir', 'rtl');
          document.body.style.direction = 'rtl';
          document.body.style.textAlign = 'right';
        });
      }
    } else {
      console.log(`[html-to-pdf] Loading HTML content (${html.length} chars)`);
      await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 });
    }

    // Wait for fonts to load
    await page.evaluate(() => document.fonts.ready);

    // Extra wait for custom fonts / JS rendering
    if (waitTime > 0) {
      await new Promise((r) => setTimeout(r, waitTime));
    }

    // Generate PDF
    const pdfOptions = {
      path: path.resolve(output),
      format,
      landscape,
      scale,
      printBackground,
      margin,
      displayHeaderFooter: hasHeaderFooter,
      ...(hasHeaderFooter && { headerTemplate, footerTemplate }),
    };

    await page.pdf(pdfOptions);

    // Report file size
    const stats = fs.statSync(path.resolve(output));
    const sizeKB = (stats.size / 1024).toFixed(1);
    console.log(`[html-to-pdf] PDF saved: ${path.resolve(output)} (${sizeKB} KB)`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`[html-to-pdf] Error: ${err.message}`);
  process.exit(1);
});