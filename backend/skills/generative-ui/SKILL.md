---
name: generative-ui
description: "Create small, self-contained inline visualizations using the render_visualization tool — rendered as sandboxed iframe cards INSIDE the chat. Use ONLY for: a single chart (bar, line, pie, radar), a single diagram or flowchart, a KPI card with 2-5 metrics, an animated counter, a small data comparison, or a quick infographic. These are INLINE CARDS — not full pages. Do NOT use for: full-page layouts, multi-section dashboards, complete applications, landing pages, admin panels, or anything the user calls a 'page' or 'app' — use the frontend-design skill instead. Rule of thumb: if it needs navigation, sidebar, multiple sections, or would be its own HTML page → frontend-design. If it's a single visual that fits inside a chat message → generative-ui."
---

# Generative UI — Distinctive Inline Visualizations

Create visually striking, production-quality visualizations rendered directly in chat via sandboxed iframes. Every card should feel intentionally designed — not like generic AI output.

## When to Use

- Charts and graphs (bar, line, pie, area, scatter, radar)
- Dashboards and KPI displays
- Flowcharts, process diagrams, architecture overviews
- Interactive animations and visual explanations
- SVG illustrations and infographics
- Data comparisons and trend breakdowns

## Tool Usage

```
render_visualization({
  html: "<full HTML document>",
  title: "Chart Title",
  description: "Brief description",
  marker_id: "unique-id"
})
```

Then place `{ui_card:unique-id}` in your text response **exactly once**, at the position where the card should appear inline. **Never repeat the same marker** — duplicates render duplicate cards. If you continue talking about the card afterwards, refer to it in prose ("the chart above", "as shown") rather than re-inserting the marker.

## Design Thinking (Before Writing Any Code)

Before building a visualization, commit to an aesthetic direction:

- **Purpose**: What data or concept is being communicated? What should the viewer understand at a glance?
- **Tone**: Choose a visual direction — editorial/clean, dark/dramatic, warm/organic, neon/cyberpunk, soft/pastel, bold/geometric, minimal/precise. The tone should match the content.
- **Differentiation**: What makes this card memorable? A striking color accent, an unexpected layout, a satisfying animation, a distinctive typographic choice?

**CRITICAL**: Every visualization should feel designed for its specific context. A financial dashboard should feel different from a playful animation counter. A process flowchart should feel different from a data comparison.

## Theme Bridge

The iframe receives CSS variables from the parent theme. Always use these as your foundation:

- `var(--bg)` — background color
- `var(--text)` — text color
- `var(--font)` — font family

Build your aesthetic ON TOP of these — use them for base text and background, then layer your distinctive choices over them.

## HTML Structure

Always start with this foundation:

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: var(--font);
    color: var(--text);
    background: var(--bg);
  }
</style>
</head>
<body>
  <!-- Content -->
  <script>
    // JS if needed
  </script>
</body>
</html>
```

## Aesthetics Guidelines

### Typography
- Use `var(--font)` as your base, but layer distinctive sizing, weight, and spacing choices.
- Large bold numbers for KPIs (36px–56px, font-weight 800). Small muted labels (11px–13px, opacity 0.5–0.7).
- Use `letter-spacing`, `text-transform: uppercase` for labels to add refinement.
- Vary line-heights: tight for headings (1.1), relaxed for body text (1.5).

### Color & Theme
- Don't default to the same blue/purple/green palette every time. Choose colors that match the content's tone.
- Use CSS variables for your accent colors so the palette is cohesive:
  ```css
  :root {
    --accent: #e85d04;
    --accent-soft: rgba(232, 93, 4, 0.12);
    --surface: rgba(128, 128, 128, 0.06);
  }
  ```
- Dominant accent with muted supporting tones outperforms evenly-distributed rainbow palettes.
- Use `opacity`, `rgba`, and subtle gradients for depth instead of flat solid colors.

### Motion & Animation
- Prioritize high-impact moments: a staggered fade-in on load creates more delight than scattered micro-interactions.
- Use CSS `@keyframes` and `animation-delay` for staggered reveals:
  ```css
  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(12px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .card { animation: fadeUp 0.4s ease both; }
  .card:nth-child(2) { animation-delay: 0.08s; }
  .card:nth-child(3) { animation-delay: 0.16s; }
  ```
- Animated counters should use easing (cubic ease-out) — never linear.
- Keep total animation under 1.5s. Cards should feel snappy, not sluggish.

### Spatial Composition
- Use CSS Grid and Flexbox for clean, intentional layouts.
- Generous padding (20px–32px) and spacing create breathing room.
- Don't cram everything together — negative space is a design choice.
- Consider asymmetric layouts: a large chart with a sidebar of KPIs, or a wide header stat with smaller detail cards below.

### Backgrounds & Depth
- Subtle background textures: `rgba` overlays, soft gradients, or faint borders create depth.
- Card surfaces: use `rgba(128,128,128,0.06)` or similar transparent fills that work in both light and dark mode.
- Borders: `1px solid rgba(128,128,128,0.12)` with `border-radius: 12px` for polished card edges.
- Subtle `box-shadow` for elevation when appropriate.

## CDN Libraries (Allowed)

| Library | CDN URL | Best For |
|---------|---------|----------|
| Chart.js 4 | `https://cdn.jsdelivr.net/npm/chart.js@4` | Standard charts (bar, line, pie, radar) |
| D3.js 7 | `https://cdn.jsdelivr.net/npm/d3@7` | Custom data visualizations, force graphs |
| Three.js | `https://cdn.jsdelivr.net/npm/three@latest` | 3D visualizations |
| Mermaid | `https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js` | Sequence/flow diagrams from text |
| Anime.js | `https://cdn.jsdelivr.net/npm/animejs@3` | Complex animation sequences |

## Chart.js — Styling for Quality

When using Chart.js, override defaults for a polished look:

```js
var textColor = getComputedStyle(document.body).color;
var gridColor = 'rgba(128,128,128,0.1)';

new Chart(document.getElementById('chart'), {
  type: 'bar',
  data: {
    labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    datasets: [{
      label: 'Sessions',
      data: [420, 680, 590, 810, 720],
      backgroundColor: 'var(--accent, #e85d04)',
      borderRadius: 8,
      borderSkipped: false,
    }]
  },
  options: {
    responsive: true,
    animation: { duration: 800, easing: 'easeOutQuart' },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(0,0,0,0.8)',
        cornerRadius: 8,
        padding: 10,
        titleFont: { weight: '600' },
      }
    },
    scales: {
      x: {
        ticks: { color: textColor, font: { size: 12 } },
        grid: { display: false },
      },
      y: {
        ticks: { color: textColor, font: { size: 11 } },
        grid: { color: gridColor },
        border: { display: false },
      }
    }
  }
});
```

Key Chart.js overrides for quality:
- `borderRadius: 8` + `borderSkipped: false` for rounded bars
- Hide legend when there's only one dataset
- Custom tooltip styling with `cornerRadius` and padding
- Remove x-axis grid lines, soften y-axis grid
- Use `easeOutQuart` animation easing

## SVG Diagrams — Clean, Not Clipart

For flowcharts and diagrams, use inline SVG with intentional styling:

- Rounded rectangles with subtle fills: `rx="10"`, `fill="rgba(accent, 0.1)"`, `stroke="accent"`
- Use `stroke-dasharray` for conditional/optional paths
- Consistent spacing and alignment — SVG coordinates should be on a grid
- Animate paths with `stroke-dashoffset` for a draw-in effect
- Use `currentColor` for text so it adapts to theme

## Sandbox Constraints (NEVER Violate)

- **No fetch/XHR** — the iframe is sandboxed, external requests fail
- **No localStorage/sessionStorage** — not available
- **No window.parent access** — `allow-same-origin` is disabled
- **No external CSS files** — inline all CSS, only CDN JS libraries allowed
- **No window.open or navigation** — links won't work
- **No document.cookie** — not available
- **Keep under 50KB** — large HTML is slow to render

## Example: Dashboard with Staggered Animation

```html
<!DOCTYPE html>
<html>
<head>
<style>
  :root {
    --accent: #0ea5e9;
    --accent-soft: rgba(14, 165, 233, 0.1);
    --surface: rgba(128, 128, 128, 0.06);
    --border: rgba(128, 128, 128, 0.12);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); padding: 20px; }

  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(16px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 20px; }
  .kpi {
    padding: 20px;
    border-radius: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    animation: fadeUp 0.5s ease both;
  }
  .kpi:nth-child(2) { animation-delay: 0.08s; }
  .kpi:nth-child(3) { animation-delay: 0.16s; }
  .kpi-value {
    font-size: 32px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .kpi-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.5;
    margin-top: 6px;
  }
  .kpi-trend {
    font-size: 13px;
    font-weight: 600;
    margin-top: 8px;
  }
  .up { color: #10b981; }
  .down { color: #ef4444; }

  .chart-wrap {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 20px;
    animation: fadeUp 0.5s ease both;
    animation-delay: 0.24s;
  }
  .chart-title {
    font-size: 13px;
    font-weight: 600;
    opacity: 0.7;
    margin-bottom: 14px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
</style>
</head>
<body>
  <div class="grid">
    <div class="kpi">
      <div class="kpi-value">$48.2K</div>
      <div class="kpi-label">Revenue</div>
      <div class="kpi-trend up">+12.5%</div>
    </div>
    <div class="kpi">
      <div class="kpi-value">1,284</div>
      <div class="kpi-label">Orders</div>
      <div class="kpi-trend up">+8.3%</div>
    </div>
    <div class="kpi">
      <div class="kpi-value">$37.55</div>
      <div class="kpi-label">Avg Order</div>
      <div class="kpi-trend down">-2.1%</div>
    </div>
  </div>

  <div class="chart-wrap">
    <div class="chart-title">Weekly Revenue</div>
    <canvas id="chart" style="width:100%;max-height:220px"></canvas>
  </div>

  <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
  <script>
    var tc = getComputedStyle(document.body).color;
    new Chart(document.getElementById('chart'), {
      type: 'bar',
      data: {
        labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        datasets: [{
          data: [5200, 6800, 7100, 5900, 8200, 9100, 5900],
          backgroundColor: 'rgba(14, 165, 233, 0.7)',
          hoverBackgroundColor: '#0ea5e9',
          borderRadius: 8,
          borderSkipped: false,
        }]
      },
      options: {
        responsive: true,
        animation: { duration: 800, easing: 'easeOutQuart', delay: 300 },
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: tc, font: { size: 11 } }, grid: { display: false } },
          y: { ticks: { color: tc, font: { size: 11 }, callback: function(v) { return '$' + (v/1000).toFixed(1) + 'k'; } }, grid: { color: 'rgba(128,128,128,0.08)' }, border: { display: false } }
        }
      }
    });
  </script>
</body>
</html>
```

## Example: Animated SVG Flowchart

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); padding: 12px 0; }

  @keyframes nodeIn {
    from { opacity: 0; transform: scale(0.9); }
    to { opacity: 1; transform: scale(1); }
  }
  @keyframes lineIn {
    from { stroke-dashoffset: 60; }
    to { stroke-dashoffset: 0; }
  }
  .node { animation: nodeIn 0.4s ease both; }
  .node:nth-child(3) { animation-delay: 0.15s; }
  .node:nth-child(5) { animation-delay: 0.3s; }
  .node:nth-child(7) { animation-delay: 0.45s; }
  .conn { stroke-dasharray: 60; animation: lineIn 0.4s ease both; }
  .conn:nth-child(2) { animation-delay: 0.1s; }
  .conn:nth-child(4) { animation-delay: 0.25s; }
  .conn:nth-child(6) { animation-delay: 0.4s; }
</style>
</head>
<body>
<svg viewBox="0 0 680 120" style="width:100%" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M0 0L10 5L0 10z" fill="currentColor" opacity="0.4"/>
    </marker>
  </defs>

  <g class="node">
    <rect x="10" y="30" width="140" height="56" rx="28" fill="rgba(14,165,233,0.1)" stroke="#0ea5e9" stroke-width="1.5"/>
    <text x="80" y="63" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Request</text>
  </g>

  <line class="conn" x1="150" y1="58" x2="200" y2="58" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>

  <g class="node">
    <rect x="200" y="30" width="140" height="56" rx="10" fill="rgba(139,92,246,0.1)" stroke="#8b5cf6" stroke-width="1.5"/>
    <text x="270" y="63" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Process</text>
  </g>

  <line class="conn" x1="340" y1="58" x2="390" y2="58" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>

  <g class="node">
    <rect x="390" y="30" width="140" height="56" rx="10" fill="rgba(245,158,11,0.1)" stroke="#f59e0b" stroke-width="1.5"/>
    <text x="460" y="63" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Validate</text>
  </g>

  <line class="conn" x1="530" y1="58" x2="570" y2="58" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>

  <g class="node">
    <rect x="570" y="30" width="100" height="56" rx="10" fill="rgba(16,185,129,0.1)" stroke="#10b981" stroke-width="1.5"/>
    <text x="620" y="63" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Done</text>
  </g>
</svg>
</body>
</html>
```

## Example: Branching Flowchart with Decision Node

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); padding: 8px 0; }

  @keyframes nodeIn {
    from { opacity: 0; transform: scale(0.92); }
    to { opacity: 1; transform: scale(1); }
  }
  @keyframes pathDraw {
    from { stroke-dashoffset: 80; }
    to { stroke-dashoffset: 0; }
  }
  .node { animation: nodeIn 0.4s ease both; }
  .node:nth-of-type(2) { animation-delay: 0.12s; }
  .node:nth-of-type(3) { animation-delay: 0.24s; }
  .node:nth-of-type(4) { animation-delay: 0.36s; }
  .node:nth-of-type(5) { animation-delay: 0.48s; }
  .path { stroke-dasharray: 80; animation: pathDraw 0.5s ease both; animation-delay: 0.1s; }
</style>
</head>
<body>
<svg viewBox="0 0 700 280" style="width:100%" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M0 0L10 5L0 10z" fill="currentColor" opacity="0.4"/>
    </marker>
  </defs>

  <!-- Start (pill shape) -->
  <g class="node">
    <rect x="20" y="35" width="140" height="50" rx="25" fill="rgba(14,165,233,0.1)" stroke="#0ea5e9" stroke-width="1.5"/>
    <text x="90" y="65" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">User Request</text>
  </g>

  <line class="path" x1="160" y1="60" x2="210" y2="60" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>

  <!-- Process -->
  <g class="node">
    <rect x="210" y="35" width="140" height="50" rx="10" fill="rgba(139,92,246,0.1)" stroke="#8b5cf6" stroke-width="1.5"/>
    <text x="280" y="65" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">AI Processing</text>
  </g>

  <line class="path" x1="350" y1="60" x2="400" y2="60" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>

  <!-- Decision diamond -->
  <g class="node">
    <polygon points="470,15 540,60 470,105 400,60" fill="rgba(245,158,11,0.1)" stroke="#f59e0b" stroke-width="1.5"/>
    <text x="470" y="65" text-anchor="middle" fill="currentColor" font-size="12" font-weight="600">Valid?</text>
  </g>

  <!-- Yes path → Output -->
  <line class="path" x1="540" y1="60" x2="580" y2="60" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>
  <text x="558" y="52" fill="#10b981" font-size="11" font-weight="600">Yes</text>

  <g class="node">
    <rect x="580" y="35" width="100" height="50" rx="10" fill="rgba(16,185,129,0.1)" stroke="#10b981" stroke-width="1.5"/>
    <text x="630" y="65" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Output</text>
  </g>

  <!-- No path → Error Handler -->
  <line class="path" x1="470" y1="105" x2="470" y2="155" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>
  <text x="484" y="135" fill="#ef4444" font-size="11" font-weight="600">No</text>

  <g class="node">
    <rect x="400" y="155" width="140" height="50" rx="10" fill="rgba(239,68,68,0.1)" stroke="#ef4444" stroke-width="1.5"/>
    <text x="470" y="185" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Error Handler</text>
  </g>

  <!-- Retry loop back to start -->
  <path class="path" d="M400 180 L90 180 L90 85" fill="none" stroke="currentColor" opacity="0.3" marker-end="url(#a)"/>
  <text x="240" y="172" fill="currentColor" font-size="11" opacity="0.5" font-weight="500">Retry</text>
</svg>
</body>
</html>
```

## NEVER Do This

- Use the same blue `#3b82f6` + green `#10b981` palette on every card
- Use flat solid backgrounds with no depth or texture
- Skip animation entirely — even subtle fade-ins make a difference
- Cram content with no padding or spacing
- Use rainbow colors with equal weight — pick a dominant accent
- Ignore the theme bridge variables — cards must adapt to light/dark mode
- Generate identical-looking cards regardless of content context

## Verification Checklist

Before submitting the visualization:

- [ ] HTML is self-contained (no external CSS imports)
- [ ] Uses `var(--bg)`, `var(--text)`, `var(--font)` for base theming
- [ ] `marker_id` in tool call matches `{ui_card:ID}` in text
- [ ] The marker `{ui_card:ID}` appears EXACTLY ONCE in the response (never repeated)
- [ ] Under 50KB total
- [ ] No fetch, localStorage, or window.parent usage
- [ ] Chart labels use `getComputedStyle(document.body).color` for readability
- [ ] Content is responsive (percentage widths, max-height)
- [ ] Has intentional animation (staggered fade-in, chart easing, or similar)
- [ ] Color palette is cohesive and context-appropriate, not default rainbow
- [ ] Spatial composition has breathing room — generous padding, clear hierarchy
