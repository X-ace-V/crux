---
name: html-to-pptx
description: "Convert HTML to PowerPoint (PPTX) presentations. Use when the user asks to 'create a presentation', 'make slides', 'convert HTML to PowerPoint', 'generate PPTX', or needs to create PowerPoint files programmatically."
tags:
  - powerpoint
  - pptx
  - conversion
  - html
  - presentations
---

# HTML to PowerPoint Converter

Convert HTML to PowerPoint (.pptx) presentations using PptxGenJS. Supports text parsing and image-based conversion modes.

## Quick Usage

### Basic conversion:
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs input.html output.pptx
```

### Convert URL to PowerPoint:
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs https://example.com slides.pptx
```

### Complex HTML as images (pixel-perfect):
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs complex.html slides.pptx --mode=image
```

## Conversion Modes

| Mode | Description | Best For |
|------|-------------|----------|
| `text` | Parse HTML, create native PPTX elements | Simple HTML, editable text |
| `image` | Screenshot HTML, embed as images | Complex layouts, exact rendering |
| `auto` | Auto-detect best mode | Default |

## Options

| Option | Description | Default |
|--------|-------------|---------|
| `--mode=<mode>` | text, image, auto | auto |
| `--rtl` | Force RTL direction | auto-detect |
| `--title=<title>` | Presentation title | auto |
| `--layout=<layout>` | LAYOUT_16x9, LAYOUT_4x3 | LAYOUT_16x9 |
| `--background=<color>` | Background color (hex) | - |
| `--slide-per=<selector>` | Split slides by CSS selector | - |
| `--wait=<ms>` | Wait for rendering (image mode) | 2000 |

## Examples

### Split by sections:
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs doc.html slides.pptx --slide-per=section
```

### Custom styling:
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs doc.html slides.pptx --font=David --font-size=24 --background=F5F5F5
```

## RTL Support

If the content includes Hebrew or Arabic text, use the `--rtl` flag:
```bash
node {{SKILL_DIR}}/scripts/html-to-pptx.cjs document.html output.pptx --rtl
```

## Slide Structure

The converter auto-detects slide boundaries:
1. `<section>` elements
2. `<article>` elements
3. `.slide` class
4. `<hr>` elements

Or use `--slide-per=".my-slide"` for custom selectors.

---

## Design Ideas

**Don't create boring slides.** Plain bullets on a white background won't impress anyone. Consider ideas from this list for each slide.

### Before Starting

- **Pick a bold, content-informed color palette**: The palette should feel designed for THIS topic. If swapping your colors into a completely different presentation would still "work," you haven't made specific enough choices.
- **Dominance over equality**: One color should dominate (60-70% visual weight), with 1-2 supporting tones and one sharp accent. Never give all colors equal weight.
- **Dark/light contrast**: Dark backgrounds for title + conclusion slides, light for content ("sandwich" structure). Or commit to dark throughout for a premium feel.
- **Commit to a visual motif**: Pick ONE distinctive element and repeat it — rounded image frames, icons in colored circles, thick single-side borders. Carry it across every slide.

### Color Palettes

Choose colors that match your topic — don't default to generic blue. Use these palettes as inspiration:

| Theme | Primary | Secondary | Accent |
|-------|---------|-----------|--------|
| **Midnight Executive** | `1E2761` (navy) | `CADCFC` (ice blue) | `FFFFFF` (white) |
| **Forest & Moss** | `2C5F2D` (forest) | `97BC62` (moss) | `F5F5F5` (cream) |
| **Coral Energy** | `F96167` (coral) | `F9E795` (gold) | `2F3C7E` (navy) |
| **Warm Terracotta** | `B85042` (terracotta) | `E7E8D1` (sand) | `A7BEAE` (sage) |
| **Ocean Gradient** | `065A82` (deep blue) | `1C7293` (teal) | `21295C` (midnight) |
| **Charcoal Minimal** | `36454F` (charcoal) | `F2F2F2` (off-white) | `212121` (black) |
| **Teal Trust** | `028090` (teal) | `00A896` (seafoam) | `02C39A` (mint) |
| **Berry & Cream** | `6D2E46` (berry) | `A26769` (dusty rose) | `ECE2D0` (cream) |
| **Sage Calm** | `84B59F` (sage) | `69A297` (eucalyptus) | `50808E` (slate) |
| **Cherry Bold** | `990011` (cherry) | `FCF6F5` (off-white) | `2F3C7E` (navy) |

### For Each Slide

**Every slide needs a visual element** — image, chart, icon, or shape. Text-only slides are forgettable.

**Layout options:**
- Two-column (text left, illustration on right)
- Icon + text rows (icon in colored circle, bold header, description below)
- 2x2 or 2x3 grid (image on one side, grid of content blocks on other)
- Half-bleed image (full left or right side) with content overlay

**Data display:**
- Large stat callouts (big numbers 60-72pt with small labels below)
- Comparison columns (before/after, pros/cons, side-by-side options)
- Timeline or process flow (numbered steps, arrows)

**Visual polish:**
- Icons in small colored circles next to section headers
- Italic accent text for key stats or taglines

### Typography

**Choose an interesting font pairing** — don't default to Arial. Pick a header font with personality and pair it with a clean body font.

| Header Font | Body Font |
|-------------|-----------|
| Georgia | Calibri |
| Arial Black | Arial |
| Calibri | Calibri Light |
| Cambria | Calibri |
| Trebuchet MS | Calibri |
| Impact | Arial |
| Palatino | Garamond |
| Consolas | Calibri |

| Element | Size |
|---------|------|
| Slide title | 36-44pt bold |
| Section header | 20-24pt bold |
| Body text | 14-16pt |
| Captions | 10-12pt muted |

### Spacing

- 0.5" minimum margins
- 0.3-0.5" between content blocks
- Leave breathing room—don't fill every inch

### Avoid (Common Mistakes)

- **Don't repeat the same layout** — vary columns, cards, and callouts across slides
- **Don't center body text** — left-align paragraphs and lists; center only titles
- **Don't skimp on size contrast** — titles need 36pt+ to stand out from 14-16pt body
- **Don't default to blue** — pick colors that reflect the specific topic
- **Don't mix spacing randomly** — choose 0.3" or 0.5" gaps and use consistently
- **Don't style one slide and leave the rest plain** — commit fully or keep it simple throughout
- **Don't create text-only slides** — add images, icons, charts, or visual elements; avoid plain title + bullets
- **Don't forget text box padding** — when aligning lines or shapes with text edges, set `margin: 0` on the text box or offset the shape to account for padding
- **Don't use low-contrast elements** — icons AND text need strong contrast against the background; avoid light text on light backgrounds or dark text on dark backgrounds
- **NEVER use accent lines under titles** — these are a hallmark of AI-generated slides; use whitespace or background color instead

---

## Quality Assurance (MANDATORY)

**Assume there are problems. Your job is to find them.**

Your first render is almost never correct. Approach QA as a bug hunt, not a confirmation step.

### Verification Process

For EACH slide:

1. **Convert the slide to an image** (PNG/JPG) and save it in the user's project directory
2. **Use the `analyze_image` tool** to visually inspect the slide image
3. **Look for these issues:**
   - Overlapping elements (text through shapes, lines through words)
   - Text overflow or cut off at edges
   - Elements too close (< 0.3" gaps) or nearly touching
   - Uneven gaps (large empty area vs cramped)
   - Insufficient margin from slide edges (< 0.5")
   - Columns not aligned consistently
   - Low-contrast text or icons
   - Text boxes too narrow causing excessive wrapping
4. **If issues found → fix and regenerate that slide → re-verify**
5. **Only move to next slide when current slide passes inspection**

### Final Assembly

Once ALL individual slides pass inspection:

1. Combine all slides into the final `.pptx` file
2. **Clean up the user's directory** — delete ALL temporary files created during the process:
   - All slide images (PNG/JPG)
   - All intermediate HTML files
   - Any other temporary files
3. Only the final `.pptx` file should remain

### Verification Checklist

Before declaring success, confirm:
- [ ] Every slide was converted to image and visually inspected
- [ ] All identified issues were fixed and re-verified
- [ ] Final PPTX is assembled with all slides
- [ ] All temporary images deleted
- [ ] All temporary HTML files deleted
- [ ] User's directory is clean (only final output remains)

**Do not deliver the presentation until this checklist is complete.**