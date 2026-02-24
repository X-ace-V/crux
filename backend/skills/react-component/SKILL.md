---
name: react-component
description: "Generate reusable React components with TypeScript and Tailwind CSS. Use when the user asks for a component, button, modal, dialog, form, card, navbar, sidebar, dropdown, menu, tooltip, popover, accordion, tabs, toggle, switch, badge, avatar, alert, toast, notification, breadcrumb, pagination, spinner, skeleton, input, select, checkbox, radio, textarea, table, list, or any standalone UI element. Also use when the user asks to build a widget, UI piece, or reusable element. Do NOT use for full-page layouts, landing pages, or dashboards — use the landing-page or dashboard-ui skills instead."
tags:
  - react
  - component
  - tailwind
  - typescript
  - ui
  - frontend
---

# React Component Generation

Generate production-ready React components with TypeScript and Tailwind CSS.

**No dependencies required** — components use only React and Tailwind CSS utility classes.

---

## When to Use

Use this skill when the user asks for:
- A **specific UI component**: button, modal, form, card, navbar, dropdown, table, toast, etc.
- A **reusable widget**: date picker, color picker, file upload, search bar, etc.
- A **pattern or element**: accordion, tabs, stepper, breadcrumb, pagination, etc.

Do **NOT** use for:
- Full landing pages or marketing pages → use `landing-page`
- Data dashboards or admin panels → use `dashboard-ui`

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

## CRITICAL: How to Generate Components

Every component MUST follow this structure:

```tsx
import { useState } from "react";

// Utility for conditional Tailwind classes (inline — no external package)
function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

// 1. Define props with TypeScript interface
interface ButtonProps {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  children: React.ReactNode;
  onClick?: () => void;
}

// 2. Export named function component with default props via destructuring
export function Button({
  variant = "primary",
  size = "md",
  disabled = false,
  children,
  onClick,
}: ButtonProps) {
  // 3. Use cn() for conditional classes
  const base = "inline-flex items-center justify-center font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2";

  const variants = {
    primary: "bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500",
    secondary: "bg-gray-100 text-gray-900 hover:bg-gray-200 focus:ring-gray-500",
    ghost: "bg-transparent text-gray-700 hover:bg-gray-100 focus:ring-gray-500",
    danger: "bg-red-600 text-white hover:bg-red-700 focus:ring-red-500",
  };

  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2 text-sm",
    lg: "px-6 py-3 text-base",
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        base,
        variants[variant],
        sizes[size],
        disabled && "opacity-50 cursor-not-allowed"
      )}
    >
      {children}
    </button>
  );
}
```

### Rules

1. **Always TypeScript** — `interface` for props, typed state, no `any`
2. **Always named exports** — `export function ComponentName`, not default exports
3. **`cn()` utility inline** — paste the helper at the top of the file, do not import from external packages
4. **Tailwind only** — no inline styles, no CSS modules, no styled-components
5. **Self-contained** — one file, no external dependencies beyond React
6. **Realistic defaults** — sensible default prop values via destructuring

---

## Tailwind Conventions

### Responsive Design (Mobile-First)
```
base        → mobile
sm:         → 640px+
md:         → 768px+
lg:         → 1024px+
xl:         → 1280px+
```

Always start with mobile layout and layer up:
```tsx
<div className="flex flex-col md:flex-row gap-4 md:gap-6">
```

### Dark Mode
Use the `dark:` prefix. Assume `class` strategy (not `media`):
```tsx
<div className="bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100">
```

### Spacing Scale
- Component padding: `p-4` (16px) or `p-6` (24px)
- Gap between items: `gap-2` to `gap-4`
- Section spacing: `py-8` or `py-12`

### Transitions
Always add transitions for interactive states:
```tsx
"transition-colors duration-150"
"transition-all duration-200"
"transition-transform duration-300"
```

### Shadows & Borders
```tsx
"shadow-sm border border-gray-200 dark:border-gray-700"   // subtle card
"shadow-lg border border-gray-200"                          // elevated card
"ring-2 ring-blue-500 ring-offset-2"                        // focus ring
```

---

## Accessibility

### Keyboard Support
- All interactive elements must be focusable
- Buttons: respond to Enter and Space
- Modals: trap focus, close on Escape
- Dropdowns: arrow key navigation

### ARIA
```tsx
// Modal
<div role="dialog" aria-modal="true" aria-labelledby="modal-title">
  <h2 id="modal-title">Title</h2>
</div>

// Dropdown
<button aria-expanded={open} aria-haspopup="true">
<ul role="listbox">
  <li role="option" aria-selected={selected}>

// Alert
<div role="alert" aria-live="polite">

// Loading
<div role="status" aria-label="Loading">
```

### Focus Rings
```tsx
"focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
```

### Semantic HTML
- Use `<button>` for actions, `<a>` for navigation
- Use `<nav>`, `<main>`, `<header>`, `<footer>`, `<section>`
- Use `<label>` with `htmlFor` for form inputs

---

## NEVER Do This

| Anti-Pattern | Why It's Wrong | Do This Instead |
|---|---|---|
| `<div onClick={...}>` as a button | Not focusable, no keyboard support | `<button>` element |
| `style={{ color: 'red' }}` | Breaks Tailwind convention, not responsive | `className="text-red-600"` |
| `any` type on props | Defeats TypeScript purpose | Explicit interface |
| `index` as `key` in lists | Causes rendering bugs on reorder | Use unique IDs |
| Hardcoded colors like `#3b82f6` | Inconsistent, not theme-aware | `bg-blue-500` Tailwind class |
| `className={"btn " + variant}` | Fragile string concat | `cn()` utility |
| Missing `aria-label` on icon buttons | Screen readers can't identify | `aria-label="Close"` |
| `useEffect` for derived state | Unnecessary re-renders | Compute during render |
| Giant monolithic component | Hard to read and maintain | Extract sub-components |
| `setTimeout` for animations | Janky, not interruptible | CSS transitions / Tailwind |

---

## Common Patterns

### Card
```tsx
interface CardProps {
  title: string;
  description: string;
  image?: string;
  children?: React.ReactNode;
}

export function Card({ title, description, image, children }: CardProps) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm overflow-hidden transition-shadow hover:shadow-md">
      {image && <img src={image} alt="" className="w-full h-48 object-cover" />}
      <div className="p-6">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{description}</p>
        {children && <div className="mt-4">{children}</div>}
      </div>
    </div>
  );
}
```

### Form Input
```tsx
interface InputProps {
  label: string;
  type?: string;
  placeholder?: string;
  error?: string;
  value: string;
  onChange: (value: string) => void;
}

export function Input({ label, type = "text", placeholder, error, value, onChange }: InputProps) {
  const id = label.toLowerCase().replace(/\s+/g, "-");
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          "mt-1 block w-full rounded-lg border px-3 py-2 text-sm shadow-sm transition-colors",
          "focus:outline-none focus:ring-2 focus:ring-offset-2",
          error
            ? "border-red-300 focus:ring-red-500"
            : "border-gray-300 dark:border-gray-600 focus:ring-blue-500",
          "bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
        )}
      />
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
```

### Dropdown
```tsx
interface DropdownProps {
  trigger: React.ReactNode;
  items: { label: string; onClick: () => void }[];
}

export function Dropdown({ trigger, items }: DropdownProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true">
        {trigger}
      </button>
      {open && (
        <>
          <div className="fixed inset-0" onClick={() => setOpen(false)} />
          <ul
            role="listbox"
            className="absolute right-0 mt-2 w-48 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg py-1 z-50"
          >
            {items.map((item) => (
              <li key={item.label}>
                <button
                  role="option"
                  onClick={() => { item.onClick(); setOpen(false); }}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
```

### Data Table
```tsx
interface Column<T> {
  key: keyof T;
  header: string;
  render?: (value: T[keyof T], row: T) => React.ReactNode;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
}

export function DataTable<T extends Record<string, unknown>>({ columns, data }: DataTableProps<T>) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
      <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
        <thead className="bg-gray-50 dark:bg-gray-800">
          <tr>
            {columns.map((col) => (
              <th key={String(col.key)} className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
          {data.map((row, i) => (
            <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
              {columns.map((col) => (
                <td key={String(col.key)} className="px-4 py-3 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">
                  {col.render ? col.render(row[col.key], row) : String(row[col.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

### Toast / Notification
```tsx
interface ToastProps {
  message: string;
  type?: "success" | "error" | "warning" | "info";
  onClose: () => void;
}

export function Toast({ message, type = "info", onClose }: ToastProps) {
  const styles = {
    success: "bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-300 border-green-200 dark:border-green-800",
    error: "bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800",
    warning: "bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800",
    info: "bg-blue-50 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800",
  };

  const icons = { success: "\u2713", error: "\u2717", warning: "\u26A0", info: "\u2139" };

  return (
    <div role="alert" className={cn("flex items-center gap-3 px-4 py-3 rounded-lg border shadow-lg", styles[type])}>
      <span className="text-lg">{icons[type]}</span>
      <p className="text-sm font-medium flex-1">{message}</p>
      <button onClick={onClose} className="text-current opacity-50 hover:opacity-100 transition-opacity" aria-label="Close">
        &times;
      </button>
    </div>
  );
}
```

---

## Complete Example: Multi-Variant Button

```tsx
import { forwardRef } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "outline";
  size?: "sm" | "md" | "lg" | "icon";
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", loading = false, disabled, className, children, ...props }, ref) => {
    const base = "inline-flex items-center justify-center font-medium rounded-lg transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed";

    const variants = {
      primary: "bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500 shadow-sm",
      secondary: "bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-700 focus:ring-gray-500",
      ghost: "bg-transparent text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 focus:ring-gray-500",
      danger: "bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 shadow-sm",
      outline: "border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 focus:ring-gray-500",
    };

    const sizes = {
      sm: "px-3 py-1.5 text-xs gap-1.5",
      md: "px-4 py-2 text-sm gap-2",
      lg: "px-6 py-3 text-base gap-2",
      icon: "p-2",
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(base, variants[variant], sizes[size], className)}
        {...props}
      >
        {loading && (
          <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
```

---

## Complete Example: Modal Dialog

```tsx
import { useEffect, useRef } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg";
}

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handleEsc);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleEsc);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  const sizes = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl" };

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      onClick={(e) => { if (e.target === overlayRef.current) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        aria-describedby={description ? "modal-desc" : undefined}
        className={cn(
          "w-full bg-white dark:bg-gray-900 rounded-xl shadow-xl",
          "animate-in fade-in zoom-in-95 duration-200",
          sizes[size]
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
          <div>
            <h2 id="modal-title" className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
            {description && <p id="modal-desc" className="mt-1 text-sm text-gray-500 dark:text-gray-400">{description}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            aria-label="Close"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-4 max-h-[60vh] overflow-y-auto">
          {children}
        </div>

        {/* Footer */}
        {footer && (
          <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200 dark:border-gray-700">
            {footer}
          </div>
        )}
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
- Unclosed JSX tags → Fix and re-run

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
   - Does the component render correctly?
   - Are Tailwind styles applied (not unstyled HTML)?
   - Are interactive elements working (hover states, transitions)?
5. If using BrowserMCP, use the browser tools to navigate and screenshot

### Step 4 — Fix Any Issues Found
If the page shows:
- **Blank white screen** → Check browser console. Usually a runtime error (undefined variable, bad import)
- **Unstyled HTML** → Tailwind not loaded. Check `index.css` has `@import "tailwindcss"` and `vite.config.ts` has `@tailwindcss/vite`
- **Console errors** → Fix the root cause, don't suppress
- **Visual bugs** → Fix layout/styling, re-check in browser

**After fixing, refresh the browser and re-verify. Repeat until the page renders correctly with zero console errors.**

### Step 5 — Cleanup
```bash
# Kill the dev server when done
kill %1 2>/dev/null || true
```

---

## Quality Checklist

Before delivering the component:

- [ ] TypeScript `interface` for all props
- [ ] `cn()` utility included at top of file
- [ ] Named export (`export function`)
- [ ] Tailwind-only styling, no inline styles
- [ ] Dark mode support (`dark:` variants)
- [ ] Responsive (`sm:`, `md:`, `lg:` breakpoints where needed)
- [ ] Focus rings on all interactive elements
- [ ] `aria-label` on icon-only buttons
- [ ] Semantic HTML (`<button>`, `<nav>`, `<label>`)
- [ ] Transitions on hover/focus/active states
- [ ] No `any` types, no `index` as `key` for dynamic lists
- [ ] Self-contained — works as a single file with React + Tailwind
