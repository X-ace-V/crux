# Native route: pptxgenjs reference

The native route produces editable PPTX via [pptxgenjs](https://gitbrent.github.io/PptxGenJS/). It reads a `deck.json` spec and outputs `.pptx` where every title, bullet, and chart is selectable and modifiable in PowerPoint.

## Running it

```bash
node {{SKILL_DIR}}/scripts/native-pptx.cjs deck.json output.pptx
```

## `deck.json` schema

```jsonc
{
  "palette": "coral",           // one of: midnight, coral, forest, charcoal, teal, berry
  "fonts": {                    // optional; defaults chosen from palette
    "display": "Inter",
    "body": "Inter"
  },
  "title": "Q3 2026 Business Review",
  "subtitle": "Finance Team",
  "author": "Jane Doe",
  "slides": [
    { "archetype": "title",         "title": "...", "subtitle": "...", "meta": "..." },
    { "archetype": "section",       "number": 1,    "label": "..." },
    { "archetype": "two-column",    "title": "...", "bullets": ["...", "..."], "visual": { "type": "chart", ... } },
    { "archetype": "stat-callout",  "title": "...", "stats": [{ "value": "47%", "label": "...", "delta": "up" }, ...] },
    { "archetype": "quote",         "quote": "...", "attribution": "..." },
    { "archetype": "grid",          "title": "...", "items": [{ "icon": "✓", "header": "...", "body": "..." }, ...] },
    { "archetype": "timeline",      "title": "...", "steps": [{ "label": "...", "body": "..." }, ...] },
    { "archetype": "comparison",    "title": "...", "left":  { "header": "...", "rows": ["..."] },
                                                    "right": { "header": "...", "rows": ["..."] } }
  ]
}
```

### Visual types (for `two-column`)

```jsonc
"visual": { "type": "chart", "chartType": "bar", "categories": ["Q1","Q2"], "series": [{ "name": "Revenue", "values": [120, 150] }] }
"visual": { "type": "chart", "chartType": "line", ... }
"visual": { "type": "chart", "chartType": "pie", ... }
"visual": { "type": "image", "src": "/abs/path/to/file.png" }
"visual": { "type": "icons", "items": [{ "icon": "▲", "label": "Revenue" }, ...] }
```

Supported `archetype` values match `references/layouts.md` exactly: `title`, `section`, `two-column`, `stat-callout`, `quote`, `grid`, `timeline`, `comparison`.

## Library pitfalls (read these — the library mutates state in place)

1. **No `#` on hex colors.** `color: "F96167"` ✅ / `color: "#F96167"` ❌ silently breaks.
2. **Fresh `new pptxgen()` per deck.** Reusing an instance across calls accumulates slides from the previous run.
3. **Options objects are mutated.** Don't define one shared `titleOpts` and reuse it across `addText` calls — clone (`{...titleOpts}`) each time.
4. **Chart sizes are in inches, not pixels.** `w: 5.5` means 5.5 inches. A 1920px-wide mental model will break.
5. **Rich-text arrays for mixed formatting.** Pass an array of `{ text, options }` to `addText`, not HTML: `[{ text: "47%", options: { bold: true, fontSize: 72 } }, { text: " growth", options: { fontSize: 14 } }]`.
6. **Bullet text needs explicit bullet option.** `{ text: "foo", options: { bullet: true } }`. Omitting it gives you text without bullets.
7. **Chart `chartColors` expects no-hash hex array.** `["F96167", "2F3C7E"]` — same rule as other colors.
8. **`slide.background` only accepts `{ color: "FFFFFF" }` or `{ path: "..." }`.** A full-bleed colored shape is more flexible and can be layered under other content.

## Minimal working snippets

### Title slide
```js
const slide = pres.addSlide();
slide.background = { color: palette.background };
slide.addShape(pres.ShapeType.ellipse, {
  x: 10.5, y: -1.5, w: 4, h: 4, fill: { color: palette.accent }, line: { color: palette.accent }
});
slide.addText(deck.title, {
  x: 0.75, y: 2.8, w: 9, h: 1.5,
  fontFace: fonts.display, fontSize: 60, bold: true, color: palette.onPrimary
});
slide.addText(deck.subtitle, {
  x: 0.75, y: 4.3, w: 9, h: 0.8,
  fontFace: fonts.body, fontSize: 24, color: palette.onPrimaryMuted
});
```

### Stat callout
```js
const stats = [
  { value: "47%", label: "YoY growth" },
  { value: "$12M", label: "ARR" },
  { value: "98", label: "NPS" }
];
slide.addText("Revenue growth outpaced the category 3×", {
  x: 0.5, y: 0.5, w: 12.3, h: 0.9,
  fontFace: fonts.display, fontSize: 36, bold: true, color: palette.text
});
stats.forEach((s, i) => {
  const x = 0.5 + i * (12.3 / stats.length);
  const w = 12.3 / stats.length - 0.4;
  slide.addText(s.value, {
    x, y: 2.4, w, h: 2,
    fontFace: fonts.display, fontSize: 84, bold: true,
    color: i === 0 ? palette.accent : palette.primary, align: "left"
  });
  slide.addText(s.label, {
    x, y: 4.6, w, h: 0.6,
    fontFace: fonts.body, fontSize: 13, color: palette.muted, align: "left"
  });
});
```

### Chart (bar)
```js
slide.addChart(pres.ChartType.bar, [
  { name: "Revenue", labels: ["Q1","Q2","Q3","Q4"], values: [120, 135, 158, 180] }
], {
  x: 6.8, y: 1.5, w: 6, h: 5,
  chartColors: [palette.primary.replace("#","")],
  catAxisLabelFontFace: fonts.body, catAxisLabelFontSize: 11,
  valAxisLabelFontFace: fonts.body, valAxisLabelFontSize: 11,
  showLegend: false,
  dataLabelFontFace: fonts.body, dataLabelFontSize: 10, showValue: true,
  barGapWidthPct: 50
});
```

## Chart styling: avoid the 2003 look

Defaults make charts look like Excel 2003. Override these every time:

| Option | Set to | Why |
|---|---|---|
| `showLegend` | `false` (single series) | Legend is noise when there's only one series |
| `catAxisLineShow` / `valAxisLineShow` | `false` | Axes lines clutter; rely on data labels |
| `showValue` | `true` | Put the number on the bar, not on an axis |
| `chartColors` | palette-matched | Default chart blue is the #1 AI-deck tell |
| `barGapWidthPct` | `50` | Defaults are too narrow; wider bars feel modern |
| `dataLabelFontFace` | body font | Otherwise falls back to Calibri |

## Deck specification workflow

1. Build a `deck.json` (can be done in-process without writing to disk).
2. Pass to `native-pptx.cjs`.
3. The script applies the palette/font tokens to every slide uniformly — you never set colors per-slide, only per-deck.
4. If an archetype doesn't exist, fall back to the **image route** for that specific slide and stitch it in with the hybrid approach (see SKILL.md).
