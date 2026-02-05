---
name: html-to-pdf
description: Convert HTML to PDF with pixel-perfect rendering. Use when the user asks to 'convert HTML to PDF', 'generate PDF from HTML', 'create PDF from webpage', 'export to PDF', 'create a PDF report', or needs any HTML-to-PDF conversion.
tags:
  - pdf
  - conversion
  - html
allowed-tools: Bash, Read, Write, Glob
---

# HTML to PDF Converter

Pixel-perfect HTML to PDF conversion using Puppeteer (Chrome headless). Supports full CSS3/HTML5, custom fonts, RTL languages, and dynamic content rendering.

## Why Puppeteer?

- **Pixel-perfect rendering**: Uses actual Chrome engine
- **Full CSS3/HTML5 support**: Flexbox, Grid, custom fonts, backgrounds
- **JavaScript execution**: Renders dynamic content
- **RTL support**: Automatic detection for Hebrew/Arabic when needed
- **Web font support**: Loads custom fonts properly

## CRITICAL: Fit Content to Single Page

**Backgrounds on `html` or `body` cause extra pages!** Put backgrounds on a container element instead:

```css
@page { size: A4; margin: 0; }

html, body {
  width: 210mm;
  height: 297mm;
  margin: 0;
  padding: 0;
  overflow: hidden;
  /* NO background here! */
}

.container {
  width: 100%;
  height: 100%;
  padding: 20mm;
  box-sizing: border-box;
  background: linear-gradient(...); /* Background goes HERE */
}
```

**Common causes of extra pages:**
1. **Background on html/body** - always put on `.container` instead
2. Content overflow - use `overflow: hidden`
3. Margins/padding pushing content out

**Tips:**
- Use `--scale=0.75 --margin=0` if content still overflows
- For landscape: use `--landscape`

If the script fails with "Cannot find module", run:
```bash
cd {{SKILL_DIR}} && npm install --production
```
Then retry the command.

## Quick Usage

### Convert local HTML file:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs input.html output.pdf
```

### Convert URL to PDF:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs https://example.com page.pdf
```

## Options Reference

| Option | Description | Default |
|--------|-------------|---------|
| `--format=<format>` | Page format: A4, Letter, Legal, A3, A5 | A4 |
| `--landscape` | Use landscape orientation | false |
| `--margin=<value>` | Set all margins (e.g., "20mm", "1in") | 20mm |
| `--margin-top=<value>` | Top margin | 20mm |
| `--margin-right=<value>` | Right margin | 20mm |
| `--margin-bottom=<value>` | Bottom margin | 20mm |
| `--margin-left=<value>` | Left margin | 20mm |
| `--scale=<number>` | Scale factor 0.1-2.0 | 1 |
| `--background` | Print background graphics | true |
| `--no-background` | Don't print backgrounds | - |
| `--header=<html>` | Header HTML template | - |
| `--footer=<html>` | Footer HTML template | - |
| `--wait=<ms>` | Wait time for fonts/JS | 1000 |
| `--rtl` | Force RTL direction | auto-detect |

## Examples

### Basic conversion:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs report.html report.pdf
```

### Letter format with custom margins:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs doc.html doc.pdf --format=Letter --margin=1in
```

### Landscape presentation:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs slides.html slides.pdf --landscape --format=A4
```

### No margins (full bleed):
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs poster.html poster.pdf --margin=0
```

## RTL Support

If the content includes Hebrew or Arabic text, use the `--rtl` flag:
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs document.html output.pdf --rtl
```

The script also auto-detects RTL text. For manual control, add `dir="rtl"` and `direction: rtl` in your HTML/CSS.

## Troubleshooting

### Fonts not rendering correctly
- Add `--wait=2000` for more font loading time
- Ensure fonts are loaded via `@font-face` or Google Fonts

### Page breaks not working
Use CSS page-break properties:
```css
.page-break { page-break-after: always; }
.no-break { page-break-inside: avoid; }
```

### Backgrounds not showing
- Ensure `--background` is set (default is true)
- Use `--no-background` only if you want to exclude backgrounds

## Auto-Fit Content (MANDATORY VERIFICATION)

**CRITICAL - Crux MUST do this after EVERY PDF generation:**

1. **Read the PDF file** using the Read tool to visually inspect it
2. Check for **vertical overflow** (empty pages, content spilling to next page)
3. Check for **horizontal overflow** (text cut off at sides)
4. **If ANY issue found → FIX and regenerate** (max 5 attempts)
5. **Only deliver PDF to user after verification passes**

This is NOT optional. Never deliver a PDF without visual verification.

### Problems to Look For

| Problem | Symptom | Fix |
|---------|---------|-----|
| **Vertical overflow** | Empty space at page bottom, content on next page | Reduce `--scale` |
| **Horizontal cut-off** | Text cut at left/right edges | Reduce `--margin` AND fix HTML width |
| **Both issues** | Content cut AND extra pages | Fix HTML CSS first, then adjust scale |

### Fix Strategy (Max 5 Attempts)

**Attempt 1:** Default settings
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs input.html output.pdf
```

**Attempt 2:** If vertical overflow → reduce scale
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs input.html output.pdf --scale=0.9
```

**Attempt 3:** If horizontal cut-off → reduce margins
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs input.html output.pdf --scale=0.9 --margin=10mm
```

**Attempt 4:** If still issues → smaller scale + margins
```bash
node {{SKILL_DIR}}/scripts/html-to-pdf.cjs input.html output.pdf --scale=0.8 --margin=5mm
```

**Attempt 5:** If still failing → FIX THE HTML CSS:
```css
/* Add to HTML to prevent horizontal overflow */
.container {
  width: 100%;
  max-width: 100%;
  overflow-wrap: break-word;
  word-wrap: break-word;
  box-sizing: border-box;
}
```

**STOP after 5 attempts** - regenerate HTML with proper constraints.

### HTML Width Fix (Required for Horizontal Fit)

If content is cut at sides, the HTML MUST have:

```css
html, body {
  width: 210mm;  /* A4 width */
  margin: 0;
  padding: 0;
  overflow: hidden;
}

.container {
  width: 100%;
  max-width: 100%;
  padding: 15mm;
  box-sizing: border-box;
  overflow-wrap: break-word;
}
```

### Verification Checklist

After EVERY PDF generation, verify:
- [ ] All text visible (not cut at edges)
- [ ] No unnecessary empty pages
- [ ] Content fills pages properly
- [ ] No large gaps between sections

If ANY check fails → adjust and regenerate (max 5 times).

## Technical Notes

- Uses Puppeteer with Chrome headless for rendering
- Waits for `networkidle0` to ensure all resources load
- Automatically waits for `document.fonts.ready`
- Supports `@page` CSS rules for print styling
- Device scale factor set to 2 for crisp rendering