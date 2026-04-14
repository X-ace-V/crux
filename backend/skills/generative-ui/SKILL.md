---
name: generative-ui
description: "Create small, self-contained inline visualizations using the render_visualization tool — rendered as sandboxed iframe cards INSIDE the chat. Use ONLY for: a single chart (bar, line, pie, radar), a single diagram or flowchart, a KPI card with 2-5 metrics, an animated counter, a small data comparison, or a quick infographic. These are INLINE CARDS — not full pages. Do NOT use for: full-page layouts, multi-section dashboards, complete applications, landing pages, admin panels, or anything the user calls a 'page' or 'app' — use the frontend-design skill instead. Rule of thumb: if it needs navigation, sidebar, multiple sections, or would be its own HTML page → frontend-design. If it's a single visual that fits inside a chat message → generative-ui."
---

This skill guides creation of distinctive, production-quality visualizations rendered directly in chat via sandboxed iframes. Every card should feel intentionally designed — not like generic AI output.

## Tool Usage

Call `render_visualization({ html, title, description, marker_id })` with a self-contained HTML document. Then place `{ui_card:<marker_id>}` in your text response **exactly once** at the desired position. Never repeat the same marker — refer to it in prose afterwards ("the chart above", "as shown").

## Design Thinking

Before coding, commit to an aesthetic direction tailored to the content:
- **Purpose**: What data or concept is being communicated? What should the viewer understand at a glance?
- **Tone**: Choose a visual direction — editorial/clean, dark/dramatic, warm/organic, neon/cyberpunk, soft/pastel, bold/geometric, minimal/precise. A financial dashboard should feel different from a playful animation counter.
- **Differentiation**: What makes this card memorable? A striking color accent, an unexpected layout, a satisfying animation, a distinctive typographic choice?

**CRITICAL**: Every visualization should feel designed for its specific context. Choose a clear direction and execute it with precision.

## Theme Bridge

The iframe receives CSS variables from the parent theme. Always use these as the foundation:
- `var(--bg)` — background color
- `var(--text)` — text color
- `var(--font)` — font family

Build your aesthetic ON TOP of these — use them for base text and background, then layer distinctive choices over them. Define accent colors as CSS custom properties (e.g. `--accent`, `--accent-soft`, `--surface`) for palette cohesion.

## Aesthetics Guidelines

- **Typography**: Use `var(--font)` as base. Large bold numbers for KPIs (36px–56px, weight 800). Small muted labels (11px–13px, uppercase, letter-spacing 0.06em, opacity 0.5–0.7). Vary line-heights: tight for headings (1.1), relaxed for body (1.5).
- **Color & Theme**: Don't default to the same blue/purple/green every time. Pick colors that match the content's tone. One dominant accent with muted supporting tones outperforms evenly-distributed rainbow palettes. Use `opacity`, `rgba`, and subtle gradients for depth.
- **Motion**: Prioritize high-impact moments — a staggered fade-in on load (`@keyframes` + `animation-delay`) creates more delight than scattered micro-interactions. Animated counters should use ease-out, never linear. Keep total animation under 1.5s — cards should feel snappy.
- **Spatial Composition**: Generous padding (20px–32px) and spacing create breathing room. Consider asymmetric layouts: a large chart with sidebar KPIs, or a wide header stat with smaller detail cards below. Negative space is a design choice.
- **Backgrounds & Depth**: Transparent surface fills (`rgba(128,128,128,0.06)`) work in both light and dark mode. Subtle borders (`1px solid rgba(128,128,128,0.12)`) with `border-radius: 12px` for polished edges. Subtle `box-shadow` for elevation when appropriate.

## CDN Libraries (Allowed)

| Library | CDN URL | Best For |
|---------|---------|----------|
| Chart.js 4 | `https://cdn.jsdelivr.net/npm/chart.js@4` | Standard charts (bar, line, pie, radar) |
| D3.js 7 | `https://cdn.jsdelivr.net/npm/d3@7` | Custom data visualizations, force graphs |
| Three.js | `https://cdn.jsdelivr.net/npm/three@latest` | 3D visualizations |
| Mermaid | `https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js` | Sequence/flow diagrams from text |
| Anime.js | `https://cdn.jsdelivr.net/npm/animejs@3` | Complex animation sequences |

## Chart.js Quality Overrides

When using Chart.js, always apply these for a polished look:
- `borderRadius: 8` + `borderSkipped: false` for rounded bars
- Hide legend when there's only one dataset
- Custom tooltip: `backgroundColor: 'rgba(0,0,0,0.8)'`, `cornerRadius: 8`, padding 10
- Remove x-axis grid, soften y-axis grid to `rgba(128,128,128,0.08)`
- Animation: `duration: 800`, `easing: 'easeOutQuart'`
- Read text color from `getComputedStyle(document.body).color` for theme-aware labels

## SVG Diagrams

For flowcharts and diagrams, use inline SVG with intentional styling:
- Rounded rectangles with transparent fills and colored strokes
- `stroke-dasharray` for conditional/optional paths
- Animate paths with `stroke-dashoffset` for a draw-in effect
- Use `currentColor` for text so it adapts to theme
- Consistent spacing and grid-aligned coordinates

## Sandbox Constraints (Never Violate)

- **No fetch/XHR** — sandboxed, external requests fail
- **No localStorage/sessionStorage** — not available
- **No window.parent** — `allow-same-origin` is disabled
- **No external CSS** — inline all CSS, only CDN JS libraries allowed
- **No navigation or window.open** — links won't work
- **Under 50KB** — large HTML is slow to render

NEVER use the same palette on every card, skip animation entirely, cram content with no padding, use rainbow colors with equal weight, or ignore theme bridge variables. Every card must adapt to light/dark mode and feel distinct.

## Verification Checklist

- [ ] HTML is self-contained (no external CSS imports)
- [ ] Uses `var(--bg)`, `var(--text)`, `var(--font)` for base theming
- [ ] `marker_id` matches `{ui_card:ID}` in text, appearing exactly once
- [ ] Under 50KB, no fetch/localStorage/window.parent usage
- [ ] Chart labels use `getComputedStyle(document.body).color`
- [ ] Responsive (percentage widths, max-height)
- [ ] Has intentional animation (staggered fade-in, chart easing, or similar)
- [ ] Color palette is cohesive and context-appropriate
- [ ] Spatial composition has breathing room — generous padding, clear hierarchy
