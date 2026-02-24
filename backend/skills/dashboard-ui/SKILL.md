---
name: dashboard-ui
description: "Create data dashboards, admin panels, and analytics interfaces with React, TypeScript, and Tailwind CSS. Use when the user asks for a dashboard, admin panel, analytics page, metrics view, KPI cards, data table, chart, reporting interface, monitoring page, activity feed, or any data-heavy UI with multiple widgets. Also use when the user mentions stats overview, performance metrics, or admin interface. Do NOT use for marketing landing pages (use landing-page) or individual reusable components (use react-component)."
tags:
  - dashboard
  - admin
  - analytics
  - charts
  - data-table
  - frontend
---

# Dashboard UI Generation

Create data-rich dashboards with KPI cards, SVG charts, sortable tables, and filters — all in a single React + Tailwind file with no external dependencies.

---

## When to Use

Use this skill when the user asks for:
- A **dashboard** or admin panel
- An **analytics** or metrics view
- **KPI cards**, charts, data tables, or activity feeds
- A **monitoring** or reporting interface

Do **NOT** use for:
- Marketing or landing pages → use `landing-page`
- Single UI components → use `react-component`

---

## Project Setup (when creating a new project)

If the user's directory is NOT already a React + Tailwind project, scaffold one first. **Tailwind CSS v4 uses a Vite plugin — NOT the old PostCSS plugin.**

### Quick Setup
```bash
npm create vite@latest . -- --template react-ts
npm install
npm install tailwindcss @tailwindcss/vite
```

### vite.config.ts (CRITICAL — Tailwind v4)
```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

### index.css (Tailwind v4 — single import, no directives)
```css
@import "tailwindcss";
```

### NEVER Do This for Project Setup
| Wrong (Tailwind v3 / broken) | Correct (Tailwind v4) |
|---|---|
| `postcss.config.js` with `tailwindcss` plugin | `@tailwindcss/vite` in `vite.config.ts` |
| `@tailwind base; @tailwind components; @tailwind utilities;` | `@import "tailwindcss";` |
| `tailwind.config.js` with `content: [...]` | Not needed — Tailwind v4 auto-detects |
| `npm install tailwindcss postcss autoprefixer` | `npm install tailwindcss @tailwindcss/vite` |

If the project already has a working React + Tailwind setup, do NOT change the config — just write the component file.

---

## CRITICAL: How to Build Dashboards

### Step 1 — Identify Dashboard Type

| Type | Layout | Key Widgets |
|------|--------|-------------|
| **Analytics** | Sidebar + header + main grid | KPI cards, line/bar charts, donut chart, date range filter |
| **Admin Panel** | Sidebar + header + data table | Sortable table, filters bar, bulk actions, pagination |
| **Monitoring** | Top header + full-width grid | Sparklines, status indicators, real-time feed, alerts |

### Step 2 — Build the Shell

Every dashboard has the same shell: sidebar + header + scrollable main content.

### Step 3 — Populate with Widgets

Use the widget blueprints below. Charts are **inline SVG** — no npm packages required.

### Step 4 — Add Mock Data

Define a centralized `MOCK_DATA` object at the top of the file with realistic numbers, names, and dates. Add a comment showing where to swap for real API calls.

### Output Format

Single `.tsx` file with:
- `cn()` utility at top
- `MOCK_DATA` object
- Main `Dashboard` export component
- Local sub-components (Sidebar, Header, KPICard, Chart, etc.) in the same file

```tsx
import { useState } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

// --- Mock Data (replace with API calls) ---
const MOCK_DATA = {
  kpis: [ /* ... */ ],
  chartData: [ /* ... */ ],
  tableData: [ /* ... */ ],
};

export function Dashboard() {
  return (
    <div className="flex h-screen bg-gray-100 dark:bg-gray-950">
      <Sidebar />
      <div className="flex-1 flex flex-col overflow-hidden">
        <Header />
        <main className="flex-1 overflow-y-auto p-6">
          {/* Dashboard widgets */}
        </main>
      </div>
    </div>
  );
}
```

---

## Dashboard Layout Template

### Sidebar

```tsx
function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const navItems = [
    { icon: "grid", label: "Dashboard", active: true },
    { icon: "chart", label: "Analytics", active: false },
    { icon: "users", label: "Customers", active: false },
    { icon: "inbox", label: "Orders", active: false },
    { icon: "settings", label: "Settings", active: false },
  ];

  const icons: Record<string, JSX.Element> = {
    grid: <path strokeLinecap="round" strokeLinejoin="round" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />,
    chart: <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0h6m4-10v10a2 2 0 01-2 2h-1" />,
    users: <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197" />,
    inbox: <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />,
    settings: <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />,
  };

  return (
    <aside className={cn("hidden lg:flex flex-col bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 transition-all duration-200", collapsed ? "w-16" : "w-64")}>
      <div className="h-16 flex items-center justify-between px-4 border-b border-gray-200 dark:border-gray-800">
        {!collapsed && <span className="text-lg font-bold text-gray-900 dark:text-white">Acme</span>}
        <button onClick={() => setCollapsed(!collapsed)} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors" aria-label="Toggle sidebar">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
          </svg>
        </button>
      </div>
      <nav className="flex-1 p-3 space-y-1">
        {navItems.map((item) => (
          <a key={item.label} href="#" className={cn(
            "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
            item.active
              ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-400"
              : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
          )}>
            <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              {icons[item.icon]}
            </svg>
            {!collapsed && item.label}
          </a>
        ))}
      </nav>
    </aside>
  );
}
```

### Header

```tsx
function Header() {
  return (
    <header className="h-16 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between px-6">
      <h1 className="text-lg font-semibold text-gray-900 dark:text-white">Dashboard</h1>
      <div className="flex items-center gap-4">
        <select className="text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-1.5 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300">
          <option>Last 7 days</option>
          <option>Last 30 days</option>
          <option>Last 90 days</option>
          <option>This year</option>
        </select>
        <button className="px-4 py-1.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors">Export</button>
        <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-sm font-semibold text-blue-600 dark:text-blue-400">JD</div>
      </div>
    </header>
  );
}
```

---

## Widget Blueprints

### KPI Card

```tsx
interface KPIProps {
  title: string;
  value: string;
  change: number;
  trend: "up" | "down";
}

function KPICard({ title, value, change, trend }: KPIProps) {
  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
      <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{title}</p>
      <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">{value}</p>
      <div className="mt-2 flex items-center gap-1">
        <span className={cn("text-sm font-medium", trend === "up" ? "text-green-600" : "text-red-600")}>
          {trend === "up" ? "\u2191" : "\u2193"} {Math.abs(change)}%
        </span>
        <span className="text-xs text-gray-500">vs last period</span>
      </div>
    </div>
  );
}
```

### Sparkline (Inline SVG)

```tsx
function Sparkline({ data, color = "#3b82f6" }: { data: number[]; color?: string }) {
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const w = 80;
  const h = 24;
  const points = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / range) * h}`).join(" ");

  return (
    <svg width={w} height={h} className="inline-block">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
```

### Bar Chart (SVG)

```tsx
interface BarChartProps {
  data: { label: string; value: number }[];
  height?: number;
}

function BarChart({ data, height = 200 }: BarChartProps) {
  const max = Math.max(...data.map((d) => d.value));
  const barWidth = 100 / data.length;

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Revenue by Month</h3>
      <svg viewBox={`0 0 100 ${height / 4}`} className="w-full" preserveAspectRatio="none">
        {data.map((d, i) => {
          const barH = (d.value / max) * (height / 4 - 8);
          return (
            <g key={d.label}>
              <rect
                x={i * barWidth + barWidth * 0.15}
                y={height / 4 - 8 - barH}
                width={barWidth * 0.7}
                height={barH}
                rx="1"
                className="fill-blue-500 dark:fill-blue-400 hover:fill-blue-600 dark:hover:fill-blue-300 transition-colors"
              />
            </g>
          );
        })}
      </svg>
      <div className="flex justify-between mt-2">
        {data.map((d) => (
          <span key={d.label} className="text-xs text-gray-500 dark:text-gray-400" style={{ width: `${barWidth}%`, textAlign: "center" }}>{d.label}</span>
        ))}
      </div>
    </div>
  );
}
```

### Line Chart (SVG)

```tsx
interface LineChartProps {
  data: { label: string; value: number }[];
  height?: number;
  color?: string;
}

function LineChart({ data, height = 160, color = "#3b82f6" }: LineChartProps) {
  const max = Math.max(...data.map((d) => d.value));
  const min = Math.min(...data.map((d) => d.value));
  const range = max - min || 1;
  const padding = 8;
  const chartW = 300;
  const chartH = height;

  const points = data.map((d, i) => ({
    x: padding + (i / (data.length - 1)) * (chartW - padding * 2),
    y: padding + (1 - (d.value - min) / range) * (chartH - padding * 2),
  }));

  const pathD = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  const areaD = `${pathD} L ${points[points.length - 1].x} ${chartH - padding} L ${points[0].x} ${chartH - padding} Z`;

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Trend Over Time</h3>
      <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full">
        <defs>
          <linearGradient id="lineGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.2" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaD} fill="url(#lineGrad)" />
        <path d={pathD} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="3" fill="white" stroke={color} strokeWidth="2" />
        ))}
      </svg>
      <div className="flex justify-between mt-2">
        {data.map((d) => <span key={d.label} className="text-xs text-gray-500 dark:text-gray-400">{d.label}</span>)}
      </div>
    </div>
  );
}
```

### Donut Chart (SVG)

```tsx
interface DonutProps {
  segments: { label: string; value: number; color: string }[];
  size?: number;
}

function DonutChart({ segments, size = 160 }: DonutProps) {
  const total = segments.reduce((s, seg) => s + seg.value, 0);
  const r = 50;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Distribution</h3>
      <div className="flex items-center gap-6">
        <svg width={size} height={size} viewBox="0 0 120 120">
          {segments.map((seg) => {
            const pct = seg.value / total;
            const dashArray = `${pct * circumference} ${circumference}`;
            const dashOffset = -offset * circumference;
            offset += pct;
            return (
              <circle key={seg.label} cx="60" cy="60" r={r} fill="none" stroke={seg.color} strokeWidth="16"
                strokeDasharray={dashArray} strokeDashoffset={dashOffset}
                transform="rotate(-90 60 60)" className="transition-all duration-500"
              />
            );
          })}
          <text x="60" y="56" textAnchor="middle" className="text-2xl font-bold fill-gray-900 dark:fill-white" fontSize="18">{total}</text>
          <text x="60" y="72" textAnchor="middle" className="fill-gray-500" fontSize="8">Total</text>
        </svg>
        <div className="space-y-2">
          {segments.map((seg) => (
            <div key={seg.label} className="flex items-center gap-2 text-sm">
              <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: seg.color }} />
              <span className="text-gray-600 dark:text-gray-400">{seg.label}</span>
              <span className="font-medium text-gray-900 dark:text-white ml-auto">{seg.value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
```

### Sortable Data Table

```tsx
function SortableTable<T extends Record<string, unknown>>({
  columns,
  data,
}: {
  columns: { key: keyof T; header: string; render?: (v: T[keyof T], row: T) => React.ReactNode }[];
  data: T[];
}) {
  const [sortKey, setSortKey] = useState<keyof T | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const perPage = 10;

  const sorted = [...data].sort((a, b) => {
    if (!sortKey) return 0;
    const av = a[sortKey], bv = b[sortKey];
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return sortDir === "asc" ? cmp : -cmp;
  });

  const paged = sorted.slice(page * perPage, (page + 1) * perPage);
  const totalPages = Math.ceil(data.length / perPage);

  const toggleSort = (key: keyof T) => {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("asc"); }
  };

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
          <thead className="bg-gray-50 dark:bg-gray-800/50">
            <tr>
              {columns.map((col) => (
                <th key={String(col.key)} onClick={() => toggleSort(col.key)}
                  className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer select-none hover:text-gray-700 dark:hover:text-gray-200 transition-colors">
                  <span className="inline-flex items-center gap-1">
                    {col.header}
                    {sortKey === col.key && <span>{sortDir === "asc" ? "\u25B2" : "\u25BC"}</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {paged.map((row, i) => (
              <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                {columns.map((col) => (
                  <td key={String(col.key)} className="px-4 py-3 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">
                    {col.render ? col.render(row[col.key], row) : String(row[col.key] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200 dark:border-gray-800">
          <span className="text-sm text-gray-500">Page {page + 1} of {totalPages}</span>
          <div className="flex gap-2">
            <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0}
              className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
              Previous
            </button>
            <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page === totalPages - 1}
              className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
```

### Filters Bar

```tsx
function FiltersBar({ onSearch }: { onSearch: (query: string) => void }) {
  return (
    <div className="flex flex-col sm:flex-row gap-3">
      <div className="relative flex-1">
        <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="text"
          placeholder="Search..."
          onChange={(e) => onSearch(e.target.value)}
          className="w-full pl-10 pr-4 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:outline-none transition-colors"
        />
      </div>
      <select className="text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300">
        <option>All Status</option>
        <option>Active</option>
        <option>Inactive</option>
      </select>
      <select className="text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300">
        <option>All Regions</option>
        <option>North America</option>
        <option>Europe</option>
        <option>Asia Pacific</option>
      </select>
    </div>
  );
}
```

### Activity Feed

```tsx
function ActivityFeed({ items }: { items: { user: string; action: string; time: string }[] }) {
  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Recent Activity</h3>
      <div className="space-y-4">
        {items.map((item, i) => (
          <div key={i} className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-xs font-semibold text-gray-600 dark:text-gray-400 flex-shrink-0">
              {item.user.split(" ").map((n) => n[0]).join("")}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-gray-900 dark:text-gray-100">
                <span className="font-medium">{item.user}</span> {item.action}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{item.time}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
```

---

## Data Patterns

### Centralized Mock Data

Always define mock data at the top of the file in a single object:

```tsx
const MOCK_DATA = {
  kpis: [
    { title: "Total Revenue", value: "$48,352", change: 12.5, trend: "up" as const },
    { title: "Active Users", value: "2,847", change: 8.2, trend: "up" as const },
    { title: "Conversion Rate", value: "3.24%", change: -2.1, trend: "down" as const },
    { title: "Avg Order Value", value: "$68.40", change: 4.7, trend: "up" as const },
  ],
  revenueByMonth: [
    { label: "Jan", value: 32000 },
    { label: "Feb", value: 28000 },
    { label: "Mar", value: 35000 },
    { label: "Apr", value: 42000 },
    { label: "May", value: 38000 },
    { label: "Jun", value: 48000 },
  ],
  channelBreakdown: [
    { label: "Organic", value: 42, color: "#3b82f6" },
    { label: "Paid", value: 28, color: "#8b5cf6" },
    { label: "Referral", value: 18, color: "#10b981" },
    { label: "Direct", value: 12, color: "#f59e0b" },
  ],
  orders: [
    { id: "ORD-7291", customer: "Sarah Chen", email: "sarah@flowbase.io", amount: 284.00, status: "Completed", date: "2026-02-23" },
    { id: "ORD-7290", customer: "Marcus Rivera", email: "marcus@stackly.com", amount: 1420.00, status: "Processing", date: "2026-02-23" },
    { id: "ORD-7289", customer: "Emily Zhang", email: "emily@pixelcraft.co", amount: 549.00, status: "Completed", date: "2026-02-22" },
    { id: "ORD-7288", customer: "David Kim", email: "david@waveco.io", amount: 89.00, status: "Cancelled", date: "2026-02-22" },
    { id: "ORD-7287", customer: "Lisa Park", email: "lisa@greentech.com", amount: 762.00, status: "Completed", date: "2026-02-21" },
  ],
  activity: [
    { user: "Sarah Chen", action: "placed order #ORD-7291", time: "2 minutes ago" },
    { user: "Marcus Rivera", action: "upgraded to Pro plan", time: "15 minutes ago" },
    { user: "Emily Zhang", action: "left a 5-star review", time: "1 hour ago" },
    { user: "David Kim", action: "submitted a support ticket", time: "3 hours ago" },
  ],
};
```

### Status Badges

```tsx
function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    Completed: "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400",
    Processing: "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400",
    Cancelled: "bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400",
    Pending: "bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400",
  };
  return (
    <span className={cn("inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium", styles[status] ?? "bg-gray-100 text-gray-700")}>
      {status}
    </span>
  );
}
```

---

## Color System

### Status Colors
| Status | Light Background | Text | Dark Background |
|--------|-----------------|------|-----------------|
| Success/Completed | `bg-green-50` | `text-green-700` | `bg-green-900/30` + `text-green-400` |
| Error/Cancelled | `bg-red-50` | `text-red-700` | `bg-red-900/30` + `text-red-400` |
| Warning/Pending | `bg-amber-50` | `text-amber-700` | `bg-amber-900/30` + `text-amber-400` |
| Info/Processing | `bg-blue-50` | `text-blue-700` | `bg-blue-900/30` + `text-blue-400` |

### Chart Palette
Use distinct, accessible colors for chart segments:
```
Blue:    #3b82f6
Purple:  #8b5cf6
Green:   #10b981
Amber:   #f59e0b
Red:     #ef4444
Cyan:    #06b6d4
Pink:    #ec4899
```

### Dashboard Chrome
| Element | Light | Dark |
|---------|-------|------|
| Page background | `bg-gray-100` | `bg-gray-950` |
| Sidebar / Cards | `bg-white` | `bg-gray-900` |
| Borders | `border-gray-200` | `border-gray-800` |
| Header background | `bg-white` | `bg-gray-900` |

---

## NEVER Do This

| Anti-Pattern | Why It's Wrong | Do This Instead |
|---|---|---|
| Dashboard without sidebar + header shell | Looks like a random page of widgets | Always wrap in the shell layout |
| KPI cards without trend indicators | Users can't tell if metrics are good or bad | Show % change with up/down arrow |
| Tables without sort capability | Users can't find data | Click-to-sort column headers |
| Hardcoded data scattered in JSX | Hard to maintain, no clear data boundary | Centralized `MOCK_DATA` object at top |
| Fixed sidebar on mobile | Consumes entire mobile screen | `hidden lg:flex` — hide on mobile |
| npm chart library for simple charts | Unnecessary dependency, adds bundle size | Inline SVG charts |
| Missing pagination on large tables | Performance and UX suffer | Paginate with 10 rows per page |
| All-white cards on white background | Widgets don't stand out | `bg-gray-100` page background, `bg-white` cards |
| No dark mode | Many dashboards are used in dark environments | Full `dark:` variant support |
| Static mock data with round numbers | Looks obviously fake | Realistic numbers: $48,352 not $50,000 |

---

## Complete Example: Analytics Dashboard

```tsx
import { useState } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

// --- Mock Data (replace with API calls) ---
const MOCK_DATA = {
  kpis: [
    { title: "Total Revenue", value: "$48,352", change: 12.5, trend: "up" as const },
    { title: "Active Users", value: "2,847", change: 8.2, trend: "up" as const },
    { title: "Conversion Rate", value: "3.24%", change: -2.1, trend: "down" as const },
    { title: "Avg Order Value", value: "$68.40", change: 4.7, trend: "up" as const },
  ],
  revenue: [
    { label: "Jan", value: 32000 }, { label: "Feb", value: 28000 }, { label: "Mar", value: 35000 },
    { label: "Apr", value: 42000 }, { label: "May", value: 38000 }, { label: "Jun", value: 48352 },
  ],
  channels: [
    { label: "Organic", value: 42, color: "#3b82f6" },
    { label: "Paid", value: 28, color: "#8b5cf6" },
    { label: "Referral", value: 18, color: "#10b981" },
    { label: "Direct", value: 12, color: "#f59e0b" },
  ],
  orders: [
    { id: "ORD-7291", customer: "Sarah Chen", amount: "$284.00", status: "Completed", date: "Feb 23" },
    { id: "ORD-7290", customer: "Marcus Rivera", amount: "$1,420.00", status: "Processing", date: "Feb 23" },
    { id: "ORD-7289", customer: "Emily Zhang", amount: "$549.00", status: "Completed", date: "Feb 22" },
    { id: "ORD-7288", customer: "David Kim", amount: "$89.00", status: "Cancelled", date: "Feb 22" },
    { id: "ORD-7287", customer: "Lisa Park", amount: "$762.00", status: "Completed", date: "Feb 21" },
    { id: "ORD-7286", customer: "Alex Johnson", amount: "$1,105.00", status: "Processing", date: "Feb 21" },
    { id: "ORD-7285", customer: "Nina Patel", amount: "$334.00", status: "Completed", date: "Feb 20" },
    { id: "ORD-7284", customer: "Tom Wilson", amount: "$198.00", status: "Completed", date: "Feb 20" },
  ],
  activity: [
    { user: "Sarah Chen", action: "placed order #ORD-7291", time: "2 min ago" },
    { user: "Marcus Rivera", action: "upgraded to Pro plan", time: "15 min ago" },
    { user: "Emily Zhang", action: "left a 5-star review", time: "1 hr ago" },
    { user: "David Kim", action: "requested a refund", time: "3 hr ago" },
  ],
};

export function AnalyticsDashboard() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className="flex h-screen bg-gray-100 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      {/* Sidebar */}
      <aside className={cn("hidden lg:flex flex-col bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 transition-all duration-200", sidebarCollapsed ? "w-16" : "w-60")}>
        <div className="h-16 flex items-center justify-between px-4 border-b border-gray-200 dark:border-gray-800">
          {!sidebarCollapsed && <span className="text-lg font-bold">Acme</span>}
          <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors" aria-label="Toggle sidebar">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" /></svg>
          </button>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {[
            { label: "Dashboard", active: true, d: "M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" },
            { label: "Analytics", active: false, d: "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0h6" },
            { label: "Customers", active: false, d: "M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197" },
            { label: "Orders", active: false, d: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" },
            { label: "Settings", active: false, d: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" },
          ].map((item) => (
            <a key={item.label} href="#" className={cn("flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors", item.active ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-400" : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800")}>
              <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d={item.d} /></svg>
              {!sidebarCollapsed && item.label}
            </a>
          ))}
        </nav>
      </aside>

      {/* Main Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-16 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between px-6 flex-shrink-0">
          <h1 className="text-lg font-semibold">Dashboard</h1>
          <div className="flex items-center gap-4">
            <select className="text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-1.5 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300">
              <option>Last 7 days</option><option>Last 30 days</option><option>Last 90 days</option>
            </select>
            <button className="px-4 py-1.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors">Export</button>
            <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-sm font-semibold text-blue-600 dark:text-blue-400">JD</div>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {MOCK_DATA.kpis.map((kpi) => (
              <div key={kpi.title} className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
                <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{kpi.title}</p>
                <p className="mt-2 text-3xl font-bold">{kpi.value}</p>
                <div className="mt-2 flex items-center gap-1">
                  <span className={cn("text-sm font-medium", kpi.trend === "up" ? "text-green-600" : "text-red-600")}>
                    {kpi.trend === "up" ? "\u2191" : "\u2193"} {Math.abs(kpi.change)}%
                  </span>
                  <span className="text-xs text-gray-500">vs last period</span>
                </div>
              </div>
            ))}
          </div>

          {/* Charts Row */}
          <div className="grid lg:grid-cols-3 gap-6">
            {/* Bar Chart */}
            <div className="lg:col-span-2 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
              <h3 className="text-sm font-semibold mb-4">Revenue by Month</h3>
              <div className="h-48 flex items-end gap-2">
                {MOCK_DATA.revenue.map((d) => {
                  const maxVal = Math.max(...MOCK_DATA.revenue.map((r) => r.value));
                  const pct = (d.value / maxVal) * 100;
                  return (
                    <div key={d.label} className="flex-1 flex flex-col items-center gap-1">
                      <span className="text-xs text-gray-500">${(d.value / 1000).toFixed(0)}k</span>
                      <div className="w-full bg-blue-500 dark:bg-blue-400 rounded-t-md hover:bg-blue-600 dark:hover:bg-blue-300 transition-colors" style={{ height: `${pct}%` }} />
                      <span className="text-xs text-gray-500">{d.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Donut Chart */}
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
              <h3 className="text-sm font-semibold mb-4">Traffic Sources</h3>
              <DonutChartInline segments={MOCK_DATA.channels} />
            </div>
          </div>

          {/* Table */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Recent Orders</h3>
              <a href="#" className="text-sm text-blue-600 hover:text-blue-700 font-medium">View all</a>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                <thead className="bg-gray-50 dark:bg-gray-800/50">
                  <tr>
                    {["Order", "Customer", "Amount", "Status", "Date"].map((h) => (
                      <th key={h} className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {MOCK_DATA.orders.map((order) => (
                    <tr key={order.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                      <td className="px-6 py-4 text-sm font-medium">{order.id}</td>
                      <td className="px-6 py-4 text-sm">{order.customer}</td>
                      <td className="px-6 py-4 text-sm font-medium">{order.amount}</td>
                      <td className="px-6 py-4"><StatusBadgeInline status={order.status} /></td>
                      <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400">{order.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Activity Feed */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6">
            <h3 className="text-sm font-semibold mb-4">Recent Activity</h3>
            <div className="space-y-4">
              {MOCK_DATA.activity.map((item, i) => (
                <div key={i} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-xs font-semibold text-gray-600 dark:text-gray-400 flex-shrink-0">
                    {item.user.split(" ").map((n) => n[0]).join("")}
                  </div>
                  <div>
                    <p className="text-sm"><span className="font-medium">{item.user}</span> {item.action}</p>
                    <p className="text-xs text-gray-500 mt-0.5">{item.time}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function DonutChartInline({ segments }: { segments: { label: string; value: number; color: string }[] }) {
  const total = segments.reduce((s, seg) => s + seg.value, 0);
  const r = 50;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4">
      <svg width="140" height="140" viewBox="0 0 120 120">
        {segments.map((seg) => {
          const pct = seg.value / total;
          const da = `${pct * circ} ${circ}`;
          const doff = -offset * circ;
          offset += pct;
          return <circle key={seg.label} cx="60" cy="60" r={r} fill="none" stroke={seg.color} strokeWidth="14" strokeDasharray={da} strokeDashoffset={doff} transform="rotate(-90 60 60)" />;
        })}
        <text x="60" y="58" textAnchor="middle" className="fill-gray-900 dark:fill-white" fontSize="16" fontWeight="bold">{total}%</text>
        <text x="60" y="72" textAnchor="middle" className="fill-gray-500" fontSize="8">Traffic</text>
      </svg>
      <div className="space-y-1.5 w-full">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: seg.color }} />
              <span className="text-gray-600 dark:text-gray-400">{seg.label}</span>
            </div>
            <span className="font-medium">{seg.value}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBadgeInline({ status }: { status: string }) {
  const styles: Record<string, string> = {
    Completed: "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400",
    Processing: "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400",
    Cancelled: "bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400",
  };
  return <span className={cn("inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium", styles[status] ?? "bg-gray-100 text-gray-700")}>{status}</span>;
}
```

---

## Complete Example: Sortable Data Table

```tsx
import { useState } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

interface Order {
  id: string;
  customer: string;
  email: string;
  amount: number;
  status: "Completed" | "Processing" | "Cancelled" | "Pending";
  date: string;
}

const ORDERS: Order[] = [
  { id: "ORD-7291", customer: "Sarah Chen", email: "sarah@flowbase.io", amount: 284, status: "Completed", date: "2026-02-23" },
  { id: "ORD-7290", customer: "Marcus Rivera", email: "marcus@stackly.com", amount: 1420, status: "Processing", date: "2026-02-23" },
  { id: "ORD-7289", customer: "Emily Zhang", email: "emily@pixelcraft.co", amount: 549, status: "Completed", date: "2026-02-22" },
  { id: "ORD-7288", customer: "David Kim", email: "david@waveco.io", amount: 89, status: "Cancelled", date: "2026-02-22" },
  { id: "ORD-7287", customer: "Lisa Park", email: "lisa@greentech.com", amount: 762, status: "Completed", date: "2026-02-21" },
  { id: "ORD-7286", customer: "Alex Johnson", email: "alex@rapidfire.dev", amount: 1105, status: "Pending", date: "2026-02-21" },
  { id: "ORD-7285", customer: "Nina Patel", email: "nina@cloudsmith.io", amount: 334, status: "Completed", date: "2026-02-20" },
];

export function OrdersTable() {
  const [sortKey, setSortKey] = useState<keyof Order>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [search, setSearch] = useState("");

  const filtered = ORDERS.filter((o) =>
    o.customer.toLowerCase().includes(search.toLowerCase()) || o.id.toLowerCase().includes(search.toLowerCase())
  );

  const sorted = [...filtered].sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return sortDir === "asc" ? cmp : -cmp;
  });

  const toggle = (key: keyof Order) => {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("asc"); }
  };

  const statusStyles: Record<string, string> = {
    Completed: "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400",
    Processing: "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400",
    Cancelled: "bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400",
    Pending: "bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400",
  };

  const headers: { key: keyof Order; label: string }[] = [
    { key: "id", label: "Order" },
    { key: "customer", label: "Customer" },
    { key: "amount", label: "Amount" },
    { key: "status", label: "Status" },
    { key: "date", label: "Date" },
  ];

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800">
      <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-800">
        <input
          type="text"
          placeholder="Search orders..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full sm:w-64 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
        />
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
          <thead className="bg-gray-50 dark:bg-gray-800/50">
            <tr>
              {headers.map((h) => (
                <th key={h.key} onClick={() => toggle(h.key)} className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer select-none hover:text-gray-700 dark:hover:text-gray-200">
                  {h.label} {sortKey === h.key && (sortDir === "asc" ? "\u25B2" : "\u25BC")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {sorted.map((o) => (
              <tr key={o.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                <td className="px-6 py-4 text-sm font-medium">{o.id}</td>
                <td className="px-6 py-4">
                  <p className="text-sm font-medium">{o.customer}</p>
                  <p className="text-xs text-gray-500">{o.email}</p>
                </td>
                <td className="px-6 py-4 text-sm font-medium">${o.amount.toLocaleString()}</td>
                <td className="px-6 py-4">
                  <span className={cn("inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium", statusStyles[o.status])}>{o.status}</span>
                </td>
                <td className="px-6 py-4 text-sm text-gray-500">{o.date}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
```

---

## CRITICAL: Verification After Writing

**You MUST verify the code actually builds AND renders in the browser before delivering.** Do NOT skip any step.

### Step 1 — Build Check
```bash
npx vite build 2>&1 | tail -20
```
If the build fails, fix all errors before proceeding. Common fixes:
- `tailwindcss directly as a PostCSS plugin` → Install `@tailwindcss/vite`, update `vite.config.ts` (see Project Setup)
- `@tailwind base` errors → Replace with `@import "tailwindcss";` in `index.css`
- `Cannot find module` → Check import paths, install missing packages
- `X is not defined` → Ensure all sub-components (Sidebar, DonutChart, StatusBadge, etc.) are defined
- Unclosed SVG/JSX tags → Fix and re-run

**Re-run `npx vite build` after every fix. Do NOT proceed until the build succeeds.**

### Step 2 — Start Dev Server
```bash
npx vite dev &
```
Note the port from the output (usually `http://localhost:5173`). If that port is busy, Vite will pick another — read the actual URL from the output.

### Step 3 — Browser Verification (MANDATORY)
Open the page in the browser and verify it works:

1. **Navigate** to the dev server URL (e.g., `http://localhost:5173`)
2. **Take a screenshot** of the rendered page
3. **Check the browser console** for errors — there should be zero errors
4. **Verify visually:**
   - Does the dashboard shell render (sidebar + header + main content)?
   - Are KPI cards showing values with trend indicators?
   - Are SVG charts rendering (bars, donut, lines — not empty boxes)?
   - Does the data table show rows with status badges?
   - Are Tailwind styles applied (card borders, backgrounds, spacing)?
   - Does the sidebar collapse toggle work?
   - Is the page scrollable with all widgets visible?
5. **Click interactive elements** — sort columns, collapse sidebar, check filters
6. If using BrowserMCP, use the browser tools to navigate and screenshot

### Step 4 — Fix Any Issues Found
If the page shows:
- **Blank white screen** → Check browser console. Usually a runtime error (undefined component, NaN in SVG)
- **Unstyled HTML** → Tailwind not loaded. Check `index.css` has `@import "tailwindcss"` and `vite.config.ts` has `@tailwindcss/vite`
- **Empty chart areas** → SVG math error (NaN values, wrong viewBox, division by zero in chart calculations)
- **Missing widgets** → A sub-component is undefined or MOCK_DATA is missing a key
- **Table not sortable** → Check sort state wiring, `onClick` on `<th>` headers
- **Console errors** → Fix the root cause, don't suppress

**After fixing, refresh the browser and re-verify. Repeat until the page renders correctly with zero console errors.**

### Step 5 — Cleanup
```bash
# Kill the dev server when done
kill %1 2>/dev/null || true
```

---

## Quality Checklist

Before delivering the dashboard:

- [ ] Dashboard shell present: sidebar + header + scrollable main area
- [ ] Sidebar hidden on mobile (`hidden lg:flex`), collapsible toggle included
- [ ] KPI cards show value + trend (% change with up/down indicator)
- [ ] Charts are inline SVG — no npm chart libraries
- [ ] Data table has click-to-sort column headers
- [ ] Pagination on tables with more than 10 rows
- [ ] Centralized `MOCK_DATA` object with realistic numbers
- [ ] Status badges use semantic colors (green/blue/red/amber)
- [ ] Dark mode support throughout (`dark:` variants)
- [ ] Responsive grid: `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` for KPIs
- [ ] Page background `bg-gray-100 dark:bg-gray-950`, cards `bg-white dark:bg-gray-900`
- [ ] Single self-contained `.tsx` file with `cn()` utility
