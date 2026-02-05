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

**Pre-installed packages** (do NOT install these, they are already available):
- `puppeteer` — for screenshots
- `python-pptx` — for assembling slides
- `pptxgenjs`, `cheerio` — for HTML-to-PPTX conversion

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

---

## Workflow (MANDATORY)

**Create ONE HTML file per slide.** Do not put all slides in a single HTML file.

### Step-by-Step Process

**For EACH slide:**

1. **Create HTML** — `slide-01.html` for slide 1, `slide-02.html` for slide 2, etc.
   - Each HTML is a complete standalone page
   - Design for exactly ONE slide (full viewport, no scrolling)
   - Apply Design Guidelines (color palette, typography, layout)

2. **Convert to image** — Take a screenshot or convert HTML to PNG/JPG
   - Save in user's project directory (e.g., `slide-01.png`)

3. **QA with analyze_image** — Use the `analyze_image` tool to inspect the screenshot
   - Look for: overlaps, cut-off text, alignment issues, low contrast, spacing problems
   - If issues found → fix the HTML → re-screenshot → re-analyze
   - Repeat until slide passes inspection

4. **Clean up HTML only** — Once slide passes QA:
   - Delete the HTML file (`slide-01.html`)
   - **Keep the screenshot** (`slide-01.png`) — needed for final assembly
   - Delete any helper scripts (like `screenshot.js`)

5. **Move to next slide** — Repeat steps 1-4 for each slide

### Final Assembly

After ALL slides pass QA individually:

1. **Keep the final screenshot** of each approved slide (don't delete the last set of PNGs)
2. **Combine PNGs into PPTX** using python-pptx (already installed):
```python
   from pptx import Presentation
   from pptx.util import Inches
   
   prs = Presentation()
   prs.slide_width = Inches(13.333)
   prs.slide_height = Inches(7.5)
   
   slides = ['slide-01.png', 'slide-02.png', ...]  # your slide images
   for img in slides:
       slide = prs.slides.add_slide(prs.slide_layouts[6])
       slide.shapes.add_picture(img, Inches(0), Inches(0), prs.slide_width, prs.slide_height)
   
   prs.save('presentation.pptx')
```
3. **Delete all temporary files** — PNGs and the Python script
4. **Deliver** the clean PPTX to the user

**Do NOT create a combined HTML file. Go directly from approved PNGs to PPTX.**

### Why This Workflow?

- One slide at a time = focused design, better quality
- Sequential QA = catch issues early, fix immediately
- Clean as you go = user's directory stays organized
- Final assembly = combines all approved slides into one polished presentation

**Do not skip this workflow. Do not create all slides at once without QA.**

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

### What to Look For

When using `analyze_image` to inspect each slide:

- Overlapping elements (text through shapes, lines through words)
- Text overflow or cut off at edges
- Elements too close (< 0.3" gaps) or nearly touching
- Uneven gaps (large empty area vs cramped)
- Insufficient margin from slide edges (< 0.5")
- Columns not aligned consistently
- Low-contrast text or icons
- Text boxes too narrow causing excessive wrapping
- Placeholder text that wasn't replaced
- Missing visual elements (every slide needs an image, icon, or shape)

**If ANY issue found → fix the HTML → re-screenshot → re-analyze.**

**Do not move to the next slide until the current slide passes inspection.**