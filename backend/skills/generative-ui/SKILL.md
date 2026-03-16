---
name: generative-ui
description: Create interactive inline visualizations (charts, diagrams, animations) using render_visualization tool with HTML/CSS/JS rendered in a sandboxed iframe
---

# Generative UI — Inline Visualizations

Use the `render_visualization` tool to render interactive HTML/CSS/JS visualizations directly in the chat.

## When to Use This Skill
- Charts and graphs (bar, line, pie, area, scatter)
- Diagrams and flowcharts (process flows, architecture, org charts)
- Data comparisons, dashboards, and KPI displays
- Interactive animations and visual explanations
- SVG illustrations and infographics

## Tool Usage

```
render_visualization({
  html: "<full HTML document>",
  title: "Chart Title",
  description: "Brief description",
  marker_id: "unique-id"
})
```

Then in your text response, place `{ui_card:unique-id}` where the card should appear.

## HTML Boilerplate Template

Always start with this structure:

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
  /* Your styles here */
</style>
</head>
<body>
  <!-- Your content here -->

  <!-- If using Chart.js -->
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
  <script>
    // Your JS here
  </script>
</body>
</html>
```

## Theme Bridge

The iframe receives CSS variables from the parent theme:
- `var(--bg)` — background color
- `var(--text)` — text color
- `var(--font)` — font family

Always use these for base styling so cards adapt to light/dark mode.

## CDN Libraries (Allowed)

| Library | CDN URL |
|---------|---------|
| Chart.js 4 | `https://cdn.jsdelivr.net/npm/chart.js@4` |
| D3.js 7 | `https://cdn.jsdelivr.net/npm/d3@7` |
| Three.js | `https://cdn.jsdelivr.net/npm/three@latest` |
| Mermaid | `https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js` |
| Anime.js | `https://cdn.jsdelivr.net/npm/animejs@3` |

## Chart.js Patterns

### Bar Chart

```html
<canvas id="chart" style="width:100%;max-height:350px"></canvas>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
<script>
new Chart(document.getElementById('chart'), {
  type: 'bar',
  data: {
    labels: ['Q1', 'Q2', 'Q3', 'Q4'],
    datasets: [{
      label: 'Revenue ($K)',
      data: [120, 190, 300, 250],
      backgroundColor: ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b'],
      borderRadius: 6,
    }]
  },
  options: {
    responsive: true,
    plugins: {
      legend: { labels: { color: getComputedStyle(document.body).color } }
    },
    scales: {
      x: { ticks: { color: getComputedStyle(document.body).color } },
      y: { ticks: { color: getComputedStyle(document.body).color }, grid: { color: 'rgba(128,128,128,0.15)' } }
    }
  }
});
</script>
```

### Line Chart

```html
<canvas id="chart" style="width:100%;max-height:350px"></canvas>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
<script>
new Chart(document.getElementById('chart'), {
  type: 'line',
  data: {
    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
    datasets: [{
      label: 'Users',
      data: [1200, 1900, 2400, 2100, 2800, 3200],
      borderColor: '#3b82f6',
      backgroundColor: 'rgba(59,130,246,0.1)',
      fill: true,
      tension: 0.3,
      pointRadius: 4,
    }]
  },
  options: {
    responsive: true,
    plugins: {
      legend: { labels: { color: getComputedStyle(document.body).color } }
    },
    scales: {
      x: { ticks: { color: getComputedStyle(document.body).color } },
      y: { ticks: { color: getComputedStyle(document.body).color }, grid: { color: 'rgba(128,128,128,0.15)' } }
    }
  }
});
</script>
```

### Pie / Doughnut Chart

```html
<canvas id="chart" style="width:100%;max-height:300px"></canvas>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
<script>
new Chart(document.getElementById('chart'), {
  type: 'doughnut',
  data: {
    labels: ['Desktop', 'Mobile', 'Tablet'],
    datasets: [{
      data: [55, 35, 10],
      backgroundColor: ['#3b82f6', '#10b981', '#f59e0b'],
      borderWidth: 0,
    }]
  },
  options: {
    responsive: true,
    plugins: {
      legend: {
        position: 'bottom',
        labels: { color: getComputedStyle(document.body).color, padding: 16 }
      }
    }
  }
});
</script>
```

## SVG Diagram Pattern

For flowcharts and diagrams, use inline SVG:

```html
<svg viewBox="0 0 600 200" style="width:100%;max-height:250px" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor"/>
    </marker>
  </defs>

  <!-- Boxes -->
  <rect x="10" y="70" width="120" height="60" rx="8" fill="#3b82f6" opacity="0.15" stroke="#3b82f6"/>
  <text x="70" y="105" text-anchor="middle" fill="currentColor" font-size="14">Input</text>

  <line x1="130" y1="100" x2="200" y2="100" stroke="currentColor" marker-end="url(#arrow)"/>

  <rect x="200" y="70" width="120" height="60" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981"/>
  <text x="260" y="105" text-anchor="middle" fill="currentColor" font-size="14">Process</text>

  <line x1="320" y1="100" x2="390" y2="100" stroke="currentColor" marker-end="url(#arrow)"/>

  <rect x="390" y="70" width="120" height="60" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b"/>
  <text x="450" y="105" text-anchor="middle" fill="currentColor" font-size="14">Output</text>
</svg>
```

## Color Palette

Use these consistent colors for charts:
- Blue: `#3b82f6`
- Purple: `#8b5cf6`
- Green: `#10b981`
- Amber: `#f59e0b`
- Red: `#ef4444`
- Cyan: `#06b6d4`
- Pink: `#ec4899`

## Anti-Patterns (NEVER DO)

- **No fetch/XHR**: The iframe is sandboxed — external requests will fail
- **No localStorage/sessionStorage**: Not available in sandbox
- **No window.parent access**: `allow-same-origin` is disabled for security
- **No external CSS files**: Only CDN JS libraries are allowed; inline all CSS
- **No window.open or navigation**: Links won't work in sandbox
- **Keep under 50KB**: Large HTML will be slow to render
- **No document.cookie**: Not available

## Complete Example 1: Sales Dashboard

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
  .kpi { padding: 16px; border-radius: 12px; background: rgba(128,128,128,0.08); }
  .kpi-value { font-size: 28px; font-weight: 700; }
  .kpi-label { font-size: 12px; opacity: 0.6; margin-top: 4px; }
  .kpi-trend { font-size: 13px; margin-top: 6px; }
  .up { color: #10b981; }
  .down { color: #ef4444; }
</style>
</head>
<body>
  <div class="grid">
    <div class="kpi">
      <div class="kpi-value">$48.2K</div>
      <div class="kpi-label">Revenue</div>
      <div class="kpi-trend up">↑ 12.5%</div>
    </div>
    <div class="kpi">
      <div class="kpi-value">1,284</div>
      <div class="kpi-label">Orders</div>
      <div class="kpi-trend up">↑ 8.3%</div>
    </div>
    <div class="kpi">
      <div class="kpi-value">$37.55</div>
      <div class="kpi-label">Avg Order</div>
      <div class="kpi-trend down">↓ 2.1%</div>
    </div>
  </div>
  <canvas id="chart" style="width:100%;max-height:250px"></canvas>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
  <script>
    var tc = getComputedStyle(document.body).color;
    new Chart(document.getElementById('chart'), {
      type: 'bar',
      data: {
        labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        datasets: [{
          label: 'Revenue ($)',
          data: [5200, 6800, 7100, 5900, 8200, 9100, 5900],
          backgroundColor: '#3b82f6',
          borderRadius: 6,
        }]
      },
      options: {
        responsive: true,
        plugins: { legend: { labels: { color: tc } } },
        scales: {
          x: { ticks: { color: tc } },
          y: { ticks: { color: tc }, grid: { color: 'rgba(128,128,128,0.15)' } }
        }
      }
    });
  </script>
</body>
</html>
```

## Complete Example 2: Process Flowchart

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); padding: 8px 0; }
</style>
</head>
<body>
<svg viewBox="0 0 700 300" style="width:100%" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0 0L10 5L0 10z" fill="currentColor"/>
    </marker>
  </defs>

  <rect x="20" y="40" width="140" height="50" rx="25" fill="#3b82f6" opacity="0.2" stroke="#3b82f6"/>
  <text x="90" y="70" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">User Request</text>

  <line x1="160" y1="65" x2="210" y2="65" stroke="currentColor" opacity="0.5" marker-end="url(#a)"/>

  <rect x="210" y="40" width="140" height="50" rx="8" fill="#8b5cf6" opacity="0.2" stroke="#8b5cf6"/>
  <text x="280" y="70" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">AI Processing</text>

  <line x1="350" y1="65" x2="400" y2="65" stroke="currentColor" opacity="0.5" marker-end="url(#a)"/>

  <polygon points="470,20 540,65 470,110 400,65" fill="#f59e0b" opacity="0.2" stroke="#f59e0b"/>
  <text x="470" y="70" text-anchor="middle" fill="currentColor" font-size="12" font-weight="600">Valid?</text>

  <line x1="540" y1="65" x2="580" y2="65" stroke="currentColor" opacity="0.5" marker-end="url(#a)"/>
  <text x="560" y="58" fill="#10b981" font-size="11">Yes</text>

  <rect x="580" y="40" width="100" height="50" rx="8" fill="#10b981" opacity="0.2" stroke="#10b981"/>
  <text x="630" y="70" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Output</text>

  <line x1="470" y1="110" x2="470" y2="160" stroke="currentColor" opacity="0.5" marker-end="url(#a)"/>
  <text x="485" y="140" fill="#ef4444" font-size="11">No</text>

  <rect x="400" y="160" width="140" height="50" rx="8" fill="#ef4444" opacity="0.2" stroke="#ef4444"/>
  <text x="470" y="190" text-anchor="middle" fill="currentColor" font-size="13" font-weight="600">Error Handler</text>

  <path d="M400 185 L90 185 L90 90" fill="none" stroke="currentColor" opacity="0.5" marker-end="url(#a)"/>
  <text x="240" y="178" fill="currentColor" font-size="11" opacity="0.5">Retry</text>
</svg>
</body>
</html>
```

## Complete Example 3: Animated Counter

```html
<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--font); color: var(--text); background: var(--bg); display: flex; justify-content: center; }
  .counter { text-align: center; padding: 24px; }
  .number { font-size: 48px; font-weight: 800; background: linear-gradient(135deg, #3b82f6, #8b5cf6); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
  .label { font-size: 14px; opacity: 0.6; margin-top: 8px; }
</style>
</head>
<body>
  <div class="counter">
    <div class="number" id="num">0</div>
    <div class="label">Active Users</div>
  </div>
  <script>
    var target = 12847;
    var duration = 1500;
    var start = performance.now();
    var el = document.getElementById('num');
    function tick(now) {
      var progress = Math.min((now - start) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.floor(eased * target).toLocaleString();
      if (progress < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  </script>
</body>
</html>
```

## Verification Checklist

Before submitting the visualization:
- [ ] HTML is self-contained (no external CSS imports)
- [ ] Uses `var(--bg)`, `var(--text)`, `var(--font)` for theme colors
- [ ] `marker_id` in tool call matches `{ui_card:ID}` in text
- [ ] Under 50KB total
- [ ] No fetch, localStorage, or window.parent usage
- [ ] Chart labels use `getComputedStyle(document.body).color` for readability
- [ ] Content is responsive (uses percentage widths, max-height)
