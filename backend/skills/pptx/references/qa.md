# QA reference

Your first render is almost never correct. Approach QA as a bug hunt, not a confirmation step. **Assume there are problems. Your job is to find them.**

## Two-layer QA

1. **Content QA** — catches leftover placeholders, lorem ipsum, unreplaced variables.
2. **Visual QA** — catches overlaps, cut-off text, low contrast, broken alignment.

Both are mandatory. Both require at least one fix-and-verify cycle.

## Layer 1: Content QA

Run:
```bash
bash {{SKILL_DIR}}/scripts/content-qa.sh output.pptx
```

This extracts the deck's text via `markitdown` or `python-pptx` and greps for:

- `lorem|ipsum` — leftover filler
- `xxxx|TODO|PLACEHOLDER|FIXME` — unfilled prompts
- `this.*(page|slide).*layout` — unedited template copy
- `{{.*}}` — unsubstituted template variables
- `Your (company|name|title)` — stock template text

Zero hits = pass. Any hit = open the deck, fix the slide, re-run.

## Layer 2: Visual QA (subagent dispatch)

**Why a subagent, not self-inspection?** You've been staring at the HTML or the JSON spec. You will see what you expect to see. A fresh agent sees what's actually on the slide.

### Step 1: Render thumbnails

**Native route:**
```bash
soffice --headless --convert-to pdf output.pptx
pdftoppm -jpeg -r 150 output.pdf slide
# produces slide-1.jpg, slide-2.jpg, ...
```

**Image route:** PNGs already exist from the build phase; use them directly.

### Step 2: Dispatch a subagent with this exact prompt

```
You are reviewing a PowerPoint deck for quality issues. I am attaching JPG/PNG renders of each slide (slide-1.jpg, slide-2.jpg, ...).

Assume there are problems. Your job is to find them. Do not reassure me the deck looks fine — find issues.

For EACH slide, check every item on this list. Report "PASS" or a specific issue:

1. Overlapping elements (text through shapes, lines through words, two shapes stacked unintentionally)
2. Text overflow — text cut off at slide edge or container boundary
3. Text-too-close-to-edge — anything within 0.3" of the slide edge
4. Cramped spacing — gaps under 0.2" between elements that should be distinct
5. Uneven gaps — one huge empty area next to a cramped block
6. Contrast — any text/icon that's hard to read against its background (light-on-light, dark-on-dark, muted-on-muted)
7. Decorative elements broken by content — e.g., a divider line that was sized for a 1-line title but the title wrapped to 2 lines
8. Citation/source text colliding with other elements
9. Placeholder leftovers visible — "lorem ipsum", "xxxx", "your company", "[TBD]"
10. Text-only slides — flag any body slide with no visual (chart/image/icon/shape)
11. Palette inconsistency — slides using colors not from the deck's palette
12. Chart defaults unchanged — legends on single-series charts, default Excel blue, unformatted axes

After per-slide review, give a prioritized fix list:
- **Must fix** (blocks ship): overlaps, overflow, placeholder leftovers, contrast failures
- **Should fix** (quality): decorative mismatches, uneven spacing, palette drift
- **Nice to have**: minor alignment, typography polish

End with an overall verdict: SHIP / FIX-AND-RESHIP / REBUILD.
```

### Step 3: Fix and re-verify

- Apply every "must fix" item.
- Apply "should fix" items unless explicitly constrained on time.
- Re-render thumbnails.
- Re-dispatch the subagent (with the new renders) until verdict is `SHIP`.

**Do not declare the deck done until a subagent returns SHIP.** One pass is rarely enough. Two to three cycles is normal.

### Step 4: What to show the user

QA is internal machinery. The user wants a finished deck, not a tour of every draft. Keep user-facing output minimal:

- **While iterating**: at most one short line between drafts, e.g. *"Found 3 layout issues on first pass — fixing and re-rendering."* Not the full verdict, not the per-slide checklist, not the Should-Fix / Nice-to-Have bullets.
- **After SHIP**: present the final `.pptx` with a one-sentence summary of what's in it. Nothing about the QA loop, the intermediate drafts, or the subagent's earlier findings.
- **Do not paste the subagent's response into your message to the user.** The verdict, per-slide PASS/FAIL table, and "FIX-AND-RESHIP" label are for you to act on — they are not deliverables.
- **If QA fails after 3 cycles**, say so plainly in one or two sentences and surface the *final-draft* blockers only. Don't list everything that got fixed along the way.

Rule of thumb: if the user scrolled past the deck without reading your message, they should still have everything they need. If your message would waste their time on post-hoc process detail, trim it.

## Common failure modes (for self-check before dispatch)

These appear in roughly 80% of first renders. Scan for them before wasting a subagent cycle:

| Failure | Quick fix |
|---|---|
| Title wraps to 2 lines, underline/divider doesn't extend | Remove the divider, or make it span the full column |
| Bullet points run off the right edge | Left-align; reduce font size by 2pt; or split slide |
| Stat numbers too close to their labels | Increase line-height on the number block, not between blocks |
| Icon circles all the same size but icons inside are different sizes | Set all icon font-size to the same value |
| Chart bars are dark-blue Excel default | Set `chartColors` to palette primary |
| Two-column layout has nothing in right column | That's a text-only slide in disguise — add a visual |
| Section-break slide uses primary color, title slide also uses primary color | Title uses primary; sections use secondary (contrast them) |

## What NOT to do in QA

- Don't ask the subagent if the deck "looks good" — it'll say yes. Ask it to find problems.
- Don't skip the subagent because "only 3 slides." Three slides is enough to miss something.
- Don't trust your own inspection of the first render. You designed it — you have blind spots.
- Don't fix only some of the flagged issues. Fix all must-fixes; justify in writing any skipped should-fixes.
