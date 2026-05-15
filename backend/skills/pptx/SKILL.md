---
name: pptx
description: "Create PowerPoint presentations. Use when the user asks to 'make a deck', 'create slides', 'build a presentation', 'generate a PPTX', or 'convert X to PowerPoint'. Supports native (editable) and image-based output."
tags:
  - powerpoint
  - pptx
  - presentations
  - slides
---

# PowerPoint (PPTX) Skill

You build presentations that look like they came from a design-literate human, not a template filler. Two routes are available; pick before you start.

## Quick start — native route (95% of decks)

**Pre-installed (do NOT install):**
- `pptxgenjs` (Node.js) — the renderer this skill uses
- `node` — the runtime

**Never do this:**

| Forbidden pattern | What actually happens |
|---|---|
| `pip install python-pptx` / `pipx install …` / `brew install python-pptx` / venv + pip | python-pptx is NOT installed and won't install (macOS Python is PEP 668-locked). Brew has no `python-pptx` formula. Guaranteed to burn 5+ turns producing nothing. |
| `from pptx import Presentation` (any python-pptx import) | ImportError. The renderer is `pptxgenjs` (Node), not python-pptx (Python). |
| Hand-writing a Python or Node script to build the deck | The renderer is already written. Use it. |

**One-step build:**
```bash
node {{SKILL_DIR}}/scripts/native-pptx.cjs deck.json output.pptx
```

Minimal `deck.json`:
```jsonc
{
  "palette": "coral",
  "title": "Q3 2026 Business Review",
  "slides": [
    { "archetype": "title", "title": "Q3 revenue grew 25%", "subtitle": "Finance Team" },
    { "archetype": "two-column",
      "title": "Pricing change drove the lift",
      "bullets": ["Tier B repricing rolled out July 1", "Net retention +6 pts"],
      "visual": { "type": "chart", "chartType": "bar",
                  "categories": ["Q1","Q2","Q3"],
                  "series": [{ "name": "Revenue", "values": [120, 130, 162] }] } },
    { "archetype": "stat-callout",
      "title": "Three numbers worth memorizing",
      "stats": [
        { "value": "+25%", "label": "Revenue YoY", "delta": "up" },
        { "value": "47",   "label": "New enterprise logos" },
        { "value": "$1.2M","label": "Bookings from Tier B" }
      ] }
  ]
}
```

Palette names, full archetype catalog, every visual option: `references/pptxgenjs.md`.

---

## Route selection

| Route | Use when | Output |
|---|---|---|
| **native** *(default)* | Business, product, or analytical decks. Charts, bullets, stats. | Editable text + shapes + charts |
| **image** | Pixel-perfect custom layouts, magazine-style, dense visual design | Flattened PNGs per slide |

Default to **native**. Only switch to **image** if the user explicitly asks for a custom layout the native route can't express (e.g. "make it look like a Stripe launch deck with overlapping photos and custom type"). When in doubt, ask.

## Non-negotiables (read before writing any slide)

1. **Every title is a complete sentence stating the takeaway.** "Q3 revenue grew 25%" — not "Q3 Revenue". This is the single biggest quality lever. See `references/content.md`.
2. **Every slide has a visual element** — chart, stat block, icon row, colored shape, typography as graphic. *Visual element ≠ photo.* See rule 6.
3. **Pick a palette and commit.** One dominant color (60–70% weight), 1–2 supporting tones, one accent. Never blue-by-default. See `references/design.md`.
4. **Pick archetypes from the catalog** in `references/layouts.md`. Do not invent layouts from scratch. Adapt an example from `assets/examples/`.
5. **QA is mandatory and uses fresh eyes.** After rendering, dispatch a subagent to inspect — you will miss your own bugs. See `references/qa.md`.
6. **Do NOT generate AI images** (`generate_image`, DALL-E, Gemini image gen, etc.) for slides. The built-in visuals — charts, stat blocks, icon circles, colored shapes, oversized type, gradient backgrounds — fulfill rule 2 for 95% of decks. AI photos look generic, inflate file size, and scream "AI deck." Only use real images when the user explicitly provides them (a logo, a product screenshot, a photo they asked you to include). If you catch yourself typing `generate_image`, stop and reach for a `chart`, `stat-callout`, or `grid` archetype instead.

## Workflow

### Phase 1 — Plan (before any code)

1. Read the user's content. Identify the deck's **one-sentence thesis** (what should the audience remember?).
2. Draft a slide outline: 1 title → 1 setup/context → 3–7 body slides → 1 conclusion. For each body slide, write:
   - **Assertion title** (complete sentence, ≤12 words)
   - **Archetype** from `references/layouts.md` (e.g. `stat-callout`, `two-column`, `timeline`)
   - **Visual** (chart type, icon set, image, or shape)
3. Run the **ghost-deck test**: read only the titles top-to-bottom. Do they tell the story without the body? If not, rewrite titles before doing anything else.
4. Pick a palette from `references/design.md` that fits the topic. Lock it.

### Phase 2 — Build

**Native route** (default):
```bash
node {{SKILL_DIR}}/scripts/native-pptx.cjs deck.json output.pptx
```
`deck.json` is a structured spec. Schema and full examples in `references/pptxgenjs.md`.

**Image route**:
1. For each slide `N`, create `slide-NN.html` by **copying the closest example from `assets/examples/`** and adapting content. Do not start from a blank file.
2. Render: `node {{SKILL_DIR}}/scripts/html-to-image.cjs slide-NN.html slide-NN.png`
3. After all slides render, assemble: `python3 {{SKILL_DIR}}/scripts/assemble-pptx.py output.pptx slide-*.png`

### Phase 3 — QA (mandatory, don't skip — and don't narrate)

1. **Content grep** for placeholder leftovers:
   ```bash
   bash {{SKILL_DIR}}/scripts/content-qa.sh output.pptx
   ```
2. **Visual QA.** Render thumbnails and dispatch a subagent with the prompt in `references/qa.md`. Subagent is non-optional for decks ≥3 slides — you have seen the HTML and will miss obvious issues a fresh reader catches.
3. **Fix and re-verify.** Do not declare done until you've completed at least one fix-and-verify cycle, even if you think the first pass is clean. It isn't.

**QA output is internal.** Do not paste the subagent's verdict, per-slide checklist, "FIX-AND-RESHIP" label, or "Should Fix / Nice to Have" bullets into your reply to the user. Between drafts show at most one short status line; after SHIP, show only the finished deck and a one-sentence summary. See `references/qa.md` § "What to show the user".

## Reference files (read on demand)

| File | Read when |
|---|---|
| `references/design.md` | Picking palette, typography, spacing |
| `references/layouts.md` | Choosing a slide archetype or adapting an example |
| `references/content.md` | Writing titles, structure, or feel stuck on narrative |
| `references/pptxgenjs.md` | Using the native route (API + pitfalls + deck.json schema) |
| `references/qa.md` | Running the QA pass — subagent prompt + failure-mode checklist |

## Examples (copy, don't start from scratch)

Each file in `assets/examples/` is a fully-designed standalone slide. Thumbnails in `assets/thumbnails/`. When picking an archetype, **read the example's HTML and use it as the starting point**, swapping content and optionally shifting palette.

| Archetype | Example | Palette |
|---|---|---|
| Title | `title-terracotta.html` | Warm Terracotta |
| Section break | `section-break-sage.html` | Sage Calm |
| Two column | `two-column-midnight.html` | Midnight Executive |
| Stat callout | `stat-callout-coral.html` | Coral Energy |
| Full-bleed quote | `full-bleed-quote-forest.html` | Forest & Moss |
| 2×3 grid | `2x3-grid-charcoal.html` | Charcoal Minimal |
| Timeline | `timeline-teal.html` | Teal Trust |
| Comparison | `comparison-berry.html` | Berry & Cream |

## Deliverable checklist

Before handing the PPTX back to the user:

- [ ] Titles form a coherent story on their own (ghost-deck test)
- [ ] Every slide has a visual element
- [ ] Palette applied consistently; one dominant color, no "every color equal"
- [ ] Subagent QA pass completed; all flagged issues fixed
- [ ] `content-qa.sh` returns no placeholder hits
- [ ] Temporary files cleaned up (intermediate HTMLs/PNGs removed unless user asked to keep)
- [ ] Final `.pptx` opens cleanly (`python3 -c "from pptx import Presentation; Presentation('output.pptx')"`)
