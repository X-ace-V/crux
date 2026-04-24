# Layout archetype catalog

Pick from these eight. Do not invent layouts unless the content genuinely doesn't fit any of them. For each archetype there is a ready-made example HTML in `assets/examples/` — copy it and adapt.

## 1. Title slide

**Use for:** Opening slide. First impression.

**Structure:** Primary (dark) background. Deck title in display font, 60–72 pt, left-aligned. Subtitle 24–28 pt in a muted tone. Small metadata row (author, date) at bottom. One shape motif in the accent color (e.g., large circle bleeding off the right edge).

**Native route:** background fill = primary, one large `addText` for title, one for subtitle, one shape for the motif.
**Image route:** see `assets/examples/title-terracotta.html`.

## 2. Section break

**Use for:** Transitioning between major sections in decks ≥ 8 slides.

**Structure:** Secondary-color background (softer than primary). Giant section number in accent color (120–180 pt, faded to ~30% opacity, positioned behind the text). Section name in display font over it.

**Native route:** background fill = secondary, one shape for number backdrop, one `addText` over it.
**Image route:** see `assets/examples/section-break-sage.html`.

## 3. Two column

**Use for:** Content with narrative + supporting visual (chart, image, icon). This is the workhorse — most body slides.

**Structure:** Title across the top. Body split 5/7 or 6/6. Left = 2–4 bullet points (12–16 pt). Right = chart, image, or icon cluster. 0.4 in gap between columns.

**Rules:**
- Bullets ≤ 12 words each, ≤ 4 total.
- Right column must be a real visual, not a second block of text.

**Native route:** `addText` for title, `addText` with bullet array for left, `addChart` / `addImage` / icon shapes for right.
**Image route:** see `assets/examples/two-column-midnight.html`.

## 4. Stat callout

**Use for:** 2–4 headline metrics. The "wow" slide in investor / performance decks.

**Structure:** Title states the assertion ("Revenue growth outpaced the category 3×"). Body = 2–4 stat blocks in a row, each with:
- Giant number (60–96 pt) in display font, primary or accent color
- Tiny label below (10–14 pt, muted)
- Optional delta arrow (▲ / ▼)

**Rules:**
- Maximum 4 stats. 3 is better than 4.
- Numbers are the hero — label is support.
- Use accent color on at most one stat (the most important).

**Native route:** one `addText` title, N `addText` for numbers, N for labels, optional `addShape` for chip/delta.
**Image route:** see `assets/examples/stat-callout-coral.html`.

## 5. Full-bleed quote

**Use for:** Customer quote, founder statement, pivotal insight. One per deck, maximum.

**Structure:** Primary-color full-bleed background. Quote in display font, 32–44 pt, left-aligned, starting with a giant decorative quote-mark in accent color. Attribution below in 14 pt, muted, with a small colored shape (circle avatar placeholder or colored bar).

**Native route:** full-slide shape with primary fill, `addText` for quote + attribution, decorative shape for quote mark.
**Image route:** see `assets/examples/full-bleed-quote-forest.html`.

## 6. 2×3 grid

**Use for:** 4–6 features, benefits, team members, case studies, or parallel items.

**Structure:** Title across top. 2 rows × 3 columns of cards (or 2 × 2 for 4 items). Each card:
- Icon in a colored circle (accent on primary, or primary on white)
- Bold header (16–18 pt)
- Short description (12–14 pt, 2 lines max)

**Rules:**
- All cards same height, same padding.
- Icons all same style (outline or filled — don't mix).
- Max 6 items. If you have 7+, split into two slides.

**Native route:** `addText` title, loop over items adding `addShape` (circle) + `addText` (icon-like glyph or placeholder) + `addText` (header) + `addText` (body).
**Image route:** see `assets/examples/2x3-grid-charcoal.html`.

## 7. Timeline

**Use for:** Process steps, roadmap quarters, milestone sequence. Best with 4–6 steps.

**Structure:** Title across top. Horizontal line at vertical center. Numbered circles on the line at equal intervals (primary fill, white number). Under each circle: short label (14 pt bold) + 1-line description (11 pt muted).

**Rules:**
- Numbers ascend left to right.
- Line should be thick (4–6 px) in the secondary color.
- Current/active step can use accent color for its circle.

**Native route:** `addText` title, `addShape` line, N `addShape` circles with text, N `addText` blocks below.
**Image route:** see `assets/examples/timeline-teal.html`.

## 8. Comparison

**Use for:** Before/after, us vs. them, old vs. new, pros vs. cons.

**Structure:** Title across top. Two columns, equal width, with a subtle vertical divider. Each column has:
- Column header (bold, primary or accent color to indicate sentiment)
- 3–5 checkmark/cross bullets

**Rules:**
- Same number of rows on both sides.
- Consistent iconography (✓ / ✗, or + / −).
- Winning side in accent/primary; other side muted.

**Native route:** title + divider line shape + 2 × N bullet `addText` entries + symbols.
**Image route:** see `assets/examples/comparison-berry.html`.

## Picking the right archetype

| Content shape | Archetype |
|---|---|
| "We grew X by Y%" (≤4 numbers) | Stat callout |
| "Three reasons / features / benefits" | 2×3 grid |
| "Step 1 → Step 2 → Step 3" | Timeline |
| "Us vs. them", "before vs. after" | Comparison |
| A single powerful quote or statement | Full-bleed quote |
| Narrative + chart / image / icons | Two column |
| Deck-opening | Title |
| Between sections in long deck | Section break |

If the content fits none of these cleanly, the content is probably two slides, not one. Split.
