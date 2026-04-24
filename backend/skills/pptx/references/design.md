# Design reference

## Palettes (pick one, commit to it)

Six palettes, curated for distinctiveness. Match the palette to the topic — a fintech deck isn't coral, a climate report isn't charcoal.

| Palette | Primary (dominant) | Secondary | Accent | Text | Background | Use for |
|---|---|---|---|---|---|---|
| **Midnight Executive** | `#1E2761` navy | `#CADCFC` ice | `#F5B700` gold | `#0B1030` near-black | `#FFFFFF` | Finance, strategy, IR decks |
| **Coral Energy** | `#F96167` coral | `#F9E795` butter | `#2F3C7E` deep navy | `#1A1A1A` | `#FFF8F3` | Launch, consumer, marketing |
| **Forest & Moss** | `#2C5F2D` forest | `#97BC62` moss | `#D4A574` tan | `#1F2A1F` | `#F5F3EC` | Sustainability, health, food |
| **Charcoal Minimal** | `#36454F` charcoal | `#F2F2F2` off-white | `#E63946` red-accent | `#151A1D` | `#FFFFFF` | Technical, research, dev tools |
| **Teal Trust** | `#028090` teal | `#00A896` seafoam | `#F08A4B` burnt orange | `#0A2B30` | `#F5FAFA` | Healthcare, education, infra |
| **Berry & Cream** | `#6D2E46` berry | `#A26769` dusty rose | `#E4B363` honey | `#2A1520` | `#FAF5EE` | Brand, lifestyle, editorial |

### Palette usage rules

- **Dominance, not equality.** Primary ≈ 60–70% of colored surface area. Secondary ≈ 20–30%. Accent < 10% (reserved for stats, callouts, one shape per slide).
- **Dark/light rhythm.** Title and conclusion slides on the primary (dark) color; body slides on the background (light). This "sandwich" structure reads like a designed deck, not a template.
- **Text always meets WCAG AA contrast** against its background. If the primary is light, use the dark `text` color on it; if dark, use the light background color.

## Typography

Default pairing: **Inter** (body) + **Fraunces** (display). Both are free, widely available, and don't scream "Microsoft Office." If Inter/Fraunces aren't available, fall back to the pairing matching the palette below.

| Palette | Display font | Body font |
|---|---|---|
| Midnight Executive | Fraunces | Inter |
| Coral Energy | Archivo Black | Inter |
| Forest & Moss | Fraunces | Source Sans 3 |
| Charcoal Minimal | Inter Tight (900) | Inter |
| Teal Trust | DM Serif Display | DM Sans |
| Berry & Cream | Playfair Display | Lato |

### Size scale

| Element | Size | Weight |
|---|---|---|
| Slide title (assertion) | 36–44 pt | 700 |
| Section header on slide | 20–24 pt | 600 |
| Body / bullets | 14–16 pt | 400 |
| Stat callout number | 60–96 pt | 800 |
| Stat callout label | 12–14 pt | 500 (muted) |
| Caption / source | 10–11 pt | 400 (muted) |

### Leading & tracking

- Titles: line-height 1.1, letter-spacing -0.01em
- Body: line-height 1.5, no letter-spacing change
- Stats: line-height 0.95 (tight — these are visual objects, not text)

## Spacing (16:9 at 13.33 × 7.5 in)

- **Outer margin**: 0.5 in (48 px at 96 dpi) minimum on all sides. Title slides can go 0.75 in for extra breathing room.
- **Between blocks**: 0.3–0.5 in. Pick one and be consistent within the deck.
- **Grid**: Most slides work on a 12-column grid with 0.15 in gutters. Two-column = 6/6 or 5/7. Stat rows = 3/3/3/3 or 4/4/4.

## Visual motifs (pick one, repeat across every slide)

Commit to **one** distinctive visual element so the deck feels cohesive:

- **Rounded corners** on all photos/cards (16–24 px radius)
- **Colored circles** behind icons (all icons treated the same way)
- **Thick single-side border** (e.g., 6 px left border on section headers, always primary color)
- **Number chips** in a specific shape (e.g., small squares with primary color, white number)
- **One-color highlight bar** under key stats

Don't mix motifs. Never use "accent lines under titles" — that's the hallmark of AI-generated slides.

## Anti-patterns (auto-fail)

| Anti-pattern | Why it fails |
|---|---|
| Default blue everywhere | Reads as "PowerPoint defaults" |
| Centered body text | Looks amateur; left-align paragraphs, center titles only |
| Underline accent bar under every title | AI-generated tell |
| Low-contrast icons (light gray on white) | Invisible at projector distance |
| Text-only slides | Forgettable; every slide needs a visual |
| Comic Sans, Times New Roman, plain Arial | Dead-giveaway of zero design effort |
| 40-pt paragraphs / 10-pt titles | Size contrast is the cheapest way to look designed — use it |
| All shapes same color | Kills the "dominance" principle — one accent only |
