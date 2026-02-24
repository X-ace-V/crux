---
name: landing-page
description: "Build complete landing pages, marketing pages, and homepages with React and Tailwind CSS. Use when the user asks for a landing page, homepage, marketing page, product page, hero section, pricing page, pricing table, features section, testimonials section, call-to-action, CTA, sign-up page, launch page, waitlist page, or any full-page marketing layout. Also use when the user describes multiple sections like hero + features + pricing. Do NOT use for single reusable components (use react-component) or data dashboards (use dashboard-ui)."
tags:
  - landing-page
  - marketing
  - homepage
  - hero
  - pricing
  - frontend
---

# Landing Page Generation

Build complete, responsive landing pages with React and Tailwind CSS — single-file, no dependencies.

---

## When to Use

Use this skill when the user asks for:
- A **landing page**, homepage, or marketing page
- A page with **hero**, features, pricing, testimonials, or CTA sections
- A **product launch page**, waitlist, or sign-up page

Do **NOT** use for:
- Single reusable UI components → use `react-component`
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

## CRITICAL: How to Build Landing Pages

### Step 1 — Identify Sections

Ask yourself: which sections does the page need? Pick from the standard set:

1. **Navbar** — always include
2. **Hero** — always include
3. **Logos / Social Proof** — optional
4. **Features** — almost always
5. **How It Works** — optional
6. **Pricing** — if relevant
7. **Testimonials** — recommended
8. **FAQ** — optional
9. **CTA (Call-to-Action)** — always include
10. **Footer** — always include

### Step 2 — Choose Visual Style

- **Gradient hero**: bold gradient background, white text
- **Split hero**: image on one side, text on the other
- **Centered hero**: centered headline with illustration below
- **Video hero**: background video or embedded demo

### Step 3 — Generate as Single File

Output the entire page as **one React component file** with TypeScript. Include:
- `cn()` utility at the top
- All sections as local components within the same file
- `useState` for interactive elements (mobile nav, pricing toggle)
- Realistic placeholder content — never Lorem ipsum

```tsx
import { useState } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function LandingPage() {
  return (
    <div className="min-h-screen bg-white dark:bg-gray-950">
      <Navbar />
      <Hero />
      <Features />
      <Pricing />
      <Testimonials />
      <CTA />
      <Footer />
    </div>
  );
}

// ... section components defined below in the same file
```

---

## Page Structure Template

### Navbar
```tsx
function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <nav className="fixed top-0 w-full bg-white/80 dark:bg-gray-950/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <a href="#" className="text-xl font-bold text-gray-900 dark:text-white">Brand</a>

          {/* Desktop links */}
          <div className="hidden md:flex items-center gap-8">
            <a href="#features" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Features</a>
            <a href="#pricing" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Pricing</a>
            <a href="#testimonials" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Testimonials</a>
            <a href="#" className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors">Get Started</a>
          </div>

          {/* Mobile toggle */}
          <button onClick={() => setMobileOpen(!mobileOpen)} className="md:hidden p-2" aria-label="Toggle menu">
            <svg className="w-6 h-6 text-gray-900 dark:text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              {mobileOpen
                ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              }
            </svg>
          </button>
        </div>

        {/* Mobile menu */}
        {mobileOpen && (
          <div className="md:hidden py-4 border-t border-gray-200 dark:border-gray-800 flex flex-col gap-4">
            <a href="#features" className="text-sm text-gray-600 dark:text-gray-400">Features</a>
            <a href="#pricing" className="text-sm text-gray-600 dark:text-gray-400">Pricing</a>
            <a href="#" className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg text-center">Get Started</a>
          </div>
        )}
      </div>
    </nav>
  );
}
```

### Hero → Features → Pricing → Testimonials → CTA → Footer

Follow the section blueprints below.

---

## Section Blueprints

### Hero — Centered with Gradient

```tsx
function Hero() {
  return (
    <section className="pt-32 pb-20 px-4 sm:px-6 lg:px-8 bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800">
      <div className="max-w-4xl mx-auto text-center">
        <span className="inline-block px-4 py-1.5 text-sm font-medium text-blue-100 bg-white/10 rounded-full mb-6">
          Now in public beta
        </span>
        <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-white leading-tight tracking-tight">
          Ship faster with
          <br />
          <span className="text-blue-200">less complexity</span>
        </h1>
        <p className="mt-6 text-lg sm:text-xl text-blue-100 max-w-2xl mx-auto leading-relaxed">
          The modern platform that helps engineering teams build, deploy, and scale without the infrastructure headaches.
        </p>
        <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-4">
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-blue-700 bg-white rounded-lg hover:bg-blue-50 shadow-lg transition-all">
            Start for free
          </a>
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-white border border-white/30 rounded-lg hover:bg-white/10 transition-all">
            Watch demo
          </a>
        </div>
      </div>
    </section>
  );
}
```

### Hero — Split Layout (Variant)

```tsx
function HeroSplit() {
  return (
    <section className="pt-32 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto grid lg:grid-cols-2 gap-12 items-center">
        <div>
          <h1 className="text-4xl sm:text-5xl font-bold text-gray-900 dark:text-white leading-tight">
            Build products your customers <span className="text-blue-600">actually love</span>
          </h1>
          <p className="mt-6 text-lg text-gray-600 dark:text-gray-400 leading-relaxed">
            Collect feedback, prioritize features, and close the loop — all in one place.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <a href="#" className="px-6 py-3 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 shadow-sm transition-colors">
              Get started free
            </a>
            <a href="#" className="px-6 py-3 text-sm font-semibold text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
              See how it works
            </a>
          </div>
        </div>
        <div className="bg-gray-100 dark:bg-gray-800 rounded-2xl aspect-video flex items-center justify-center">
          <span className="text-gray-400 text-sm">Product screenshot or demo</span>
        </div>
      </div>
    </section>
  );
}
```

### Features — Icon Grid

```tsx
function Features() {
  const features = [
    { icon: "\u26A1", title: "Lightning Fast", description: "Sub-second deployments with edge caching and smart CDN routing across 200+ regions." },
    { icon: "\uD83D\uDD12", title: "Secure by Default", description: "SOC 2 compliant with automatic SSL, DDoS protection, and encrypted secrets management." },
    { icon: "\uD83D\uDCC8", title: "Auto Scaling", description: "Scale from zero to millions of requests without configuration. Pay only for what you use." },
    { icon: "\uD83D\uDD17", title: "Integrations", description: "Connect with GitHub, GitLab, Slack, and 50+ tools your team already uses." },
    { icon: "\uD83C\uDF0D", title: "Global Edge", description: "Deploy to 200+ edge locations worldwide. Your users get sub-50ms response times." },
    { icon: "\uD83D\uDEE0\uFE0F", title: "Developer Experience", description: "CLI tools, preview deployments, instant rollbacks, and real-time logs built in." },
  ];

  return (
    <section id="features" className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">Everything you need to ship</h2>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-400">
            A complete platform so you can focus on building, not configuring.
          </p>
        </div>
        <div className="mt-16 grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {features.map((f) => (
            <div key={f.title} className="p-6 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:shadow-md transition-shadow">
              <span className="text-3xl">{f.icon}</span>
              <h3 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">{f.title}</h3>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{f.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
```

### Pricing — Three Tiers with Toggle

```tsx
function Pricing() {
  const [annual, setAnnual] = useState(true);

  const plans = [
    { name: "Starter", price: annual ? 0 : 0, period: "Free forever", description: "For side projects", features: ["1 project", "1 GB storage", "Community support", "Basic analytics"], cta: "Get started", highlighted: false },
    { name: "Pro", price: annual ? 29 : 39, period: annual ? "/mo billed annually" : "/mo", description: "For growing teams", features: ["Unlimited projects", "50 GB storage", "Priority support", "Advanced analytics", "Custom domains", "Team collaboration"], cta: "Start free trial", highlighted: true },
    { name: "Enterprise", price: null, period: "Custom", description: "For large organizations", features: ["Everything in Pro", "Unlimited storage", "Dedicated support", "SLA guarantee", "SSO / SAML", "Custom contracts"], cta: "Contact sales", highlighted: false },
  ];

  return (
    <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">Simple, transparent pricing</h2>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-400">No hidden fees. No surprises. Cancel anytime.</p>

          {/* Toggle */}
          <div className="mt-8 inline-flex items-center gap-3 bg-gray-100 dark:bg-gray-800 rounded-full p-1">
            <button onClick={() => setAnnual(false)} className={cn("px-4 py-2 text-sm font-medium rounded-full transition-colors", !annual ? "bg-white dark:bg-gray-700 shadow text-gray-900 dark:text-white" : "text-gray-600 dark:text-gray-400")}>
              Monthly
            </button>
            <button onClick={() => setAnnual(true)} className={cn("px-4 py-2 text-sm font-medium rounded-full transition-colors", annual ? "bg-white dark:bg-gray-700 shadow text-gray-900 dark:text-white" : "text-gray-600 dark:text-gray-400")}>
              Annual <span className="text-green-600 text-xs font-semibold ml-1">Save 25%</span>
            </button>
          </div>
        </div>

        <div className="mt-12 grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
          {plans.map((plan) => (
            <div key={plan.name} className={cn(
              "rounded-2xl p-8 flex flex-col",
              plan.highlighted
                ? "bg-blue-600 text-white ring-2 ring-blue-600 shadow-xl scale-105"
                : "bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
            )}>
              <h3 className={cn("text-lg font-semibold", !plan.highlighted && "text-gray-900 dark:text-white")}>{plan.name}</h3>
              <p className={cn("mt-1 text-sm", plan.highlighted ? "text-blue-100" : "text-gray-500 dark:text-gray-400")}>{plan.description}</p>
              <div className="mt-6">
                {plan.price !== null ? (
                  <><span className="text-4xl font-bold">${plan.price}</span><span className={cn("text-sm ml-1", plan.highlighted ? "text-blue-200" : "text-gray-500")}>{plan.period}</span></>
                ) : (
                  <span className="text-4xl font-bold">Custom</span>
                )}
              </div>
              <ul className="mt-8 space-y-3 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-sm">
                    <svg className={cn("w-4 h-4 flex-shrink-0", plan.highlighted ? "text-blue-200" : "text-green-500")} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span className={!plan.highlighted ? "text-gray-700 dark:text-gray-300" : undefined}>{f}</span>
                  </li>
                ))}
              </ul>
              <a href="#" className={cn(
                "mt-8 block text-center px-6 py-3 text-sm font-semibold rounded-lg transition-colors",
                plan.highlighted
                  ? "bg-white text-blue-600 hover:bg-blue-50"
                  : "bg-blue-600 text-white hover:bg-blue-700"
              )}>
                {plan.cta}
              </a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
```

### Testimonials — Cards Grid

```tsx
function Testimonials() {
  const testimonials = [
    { quote: "We cut our deployment time from hours to seconds. The DX is incredible.", author: "Sarah Chen", role: "CTO at Flowbase", avatar: "SC" },
    { quote: "Finally a platform that doesn't require a DevOps team to operate. Our engineers love it.", author: "Marcus Rivera", role: "VP Engineering at Stackly", avatar: "MR" },
    { quote: "The auto-scaling saved us during our Product Hunt launch. Zero downtime with 50x traffic.", author: "Emily Zhang", role: "Founder at Pixelcraft", avatar: "EZ" },
  ];

  return (
    <section id="testimonials" className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto">
        <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white text-center">Loved by engineering teams</h2>
        <div className="mt-12 grid md:grid-cols-3 gap-8">
          {testimonials.map((t) => (
            <div key={t.author} className="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
              <p className="text-gray-700 dark:text-gray-300 leading-relaxed">"{t.quote}"</p>
              <div className="mt-6 flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-sm font-semibold text-blue-600 dark:text-blue-400">
                  {t.avatar}
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{t.author}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t.role}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
```

### CTA — Full Width

```tsx
function CTA() {
  return (
    <section className="py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto text-center bg-gradient-to-r from-blue-600 to-indigo-700 rounded-2xl px-8 py-16 sm:px-16">
        <h2 className="text-3xl sm:text-4xl font-bold text-white">Ready to get started?</h2>
        <p className="mt-4 text-lg text-blue-100">Join 10,000+ teams shipping faster with our platform.</p>
        <div className="mt-8 flex flex-col sm:flex-row justify-center gap-4">
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-blue-700 bg-white rounded-lg hover:bg-blue-50 transition-colors shadow-lg">
            Start for free
          </a>
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-white border border-white/30 rounded-lg hover:bg-white/10 transition-colors">
            Talk to sales
          </a>
        </div>
      </div>
    </section>
  );
}
```

### Footer — Multi-Column

```tsx
function Footer() {
  return (
    <footer className="py-12 px-4 sm:px-6 lg:px-8 bg-gray-900 text-gray-400">
      <div className="max-w-7xl mx-auto grid sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <span className="text-white font-bold text-lg">Brand</span>
          <p className="mt-4 text-sm leading-relaxed">The modern deployment platform for engineering teams.</p>
        </div>
        <div>
          <h4 className="text-white font-semibold text-sm mb-4">Product</h4>
          <ul className="space-y-2 text-sm">
            <li><a href="#" className="hover:text-white transition-colors">Features</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Pricing</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Changelog</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Documentation</a></li>
          </ul>
        </div>
        <div>
          <h4 className="text-white font-semibold text-sm mb-4">Company</h4>
          <ul className="space-y-2 text-sm">
            <li><a href="#" className="hover:text-white transition-colors">About</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Blog</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Careers</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Contact</a></li>
          </ul>
        </div>
        <div>
          <h4 className="text-white font-semibold text-sm mb-4">Legal</h4>
          <ul className="space-y-2 text-sm">
            <li><a href="#" className="hover:text-white transition-colors">Privacy</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Terms</a></li>
            <li><a href="#" className="hover:text-white transition-colors">Security</a></li>
          </ul>
        </div>
      </div>
      <div className="max-w-7xl mx-auto mt-12 pt-8 border-t border-gray-800 text-sm text-center">
        &copy; {new Date().getFullYear()} Brand. All rights reserved.
      </div>
    </footer>
  );
}
```

---

## Visual Design Guidelines

### Typography Scale
| Element | Classes |
|---------|---------|
| Hero headline | `text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight tracking-tight` |
| Section headline | `text-3xl sm:text-4xl font-bold` |
| Section subheadline | `text-lg text-gray-600 dark:text-gray-400` |
| Card title | `text-lg font-semibold` |
| Body text | `text-sm` or `text-base` |
| Caption / label | `text-xs text-gray-500 uppercase tracking-wider` |

### Section Spacing
- Each section: `py-20 px-4 sm:px-6 lg:px-8`
- Max width container: `max-w-7xl mx-auto`
- Between headline and content: `mt-12` to `mt-16`

### Color Strategy
- **Alternate section backgrounds**: white → gray-50 → white → gray-50
- **Hero**: gradient (`bg-gradient-to-br from-blue-600 to-indigo-800`) or white
- **CTA**: gradient card or colored background
- **Footer**: `bg-gray-900` dark
- **Accent**: one primary color (blue-600) consistently

### Gradients
```
bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800    // hero
bg-gradient-to-r from-blue-600 to-indigo-700                   // CTA
bg-gradient-to-b from-gray-50 to-white                         // subtle section
```

---

## NEVER Do This

| Anti-Pattern | Why It's Wrong | Do This Instead |
|---|---|---|
| Same background on adjacent sections | Sections blend together, no visual rhythm | Alternate white / gray-50 backgrounds |
| Hero text smaller than `text-4xl` | Doesn't grab attention | `text-4xl sm:text-5xl lg:text-6xl` |
| No mobile hamburger menu | Nav links overflow on small screens | Hamburger menu with `useState` |
| Lorem ipsum placeholder text | Looks unprofessional, user can't evaluate layout | Realistic copy for the product type |
| Missing `pt-32` on hero | Content hidden under fixed navbar | Account for navbar height |
| Pricing without toggle | Users expect monthly/annual option | Include billing toggle |
| All sections same width | Monotonous layout | Vary max-w-4xl, max-w-5xl, max-w-7xl |
| No hover states on cards/buttons | Feels static and unresponsive | `hover:shadow-md`, `hover:bg-*` transitions |
| CTA section identical to hero | Repetitive | Different layout or color treatment |
| Giant footer with 50 links | Overwhelming for a landing page | 3-4 columns, essential links only |

---

## Complete Example: SaaS Landing Page

```tsx
import { useState } from "react";

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function SaaSLandingPage() {
  return (
    <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      <Navbar />
      <Hero />
      <LogoCloud />
      <Features />
      <Pricing />
      <Testimonials />
      <CTA />
      <Footer />
    </div>
  );
}

function Navbar() {
  const [open, setOpen] = useState(false);
  return (
    <nav className="fixed top-0 w-full bg-white/80 dark:bg-gray-950/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
        <a href="#" className="text-xl font-bold">Acme</a>
        <div className="hidden md:flex items-center gap-8">
          <a href="#features" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Features</a>
          <a href="#pricing" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Pricing</a>
          <a href="#testimonials" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Customers</a>
          <a href="#" className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors">Docs</a>
          <a href="#" className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors">Get Started</a>
        </div>
        <button onClick={() => setOpen(!open)} className="md:hidden p-2" aria-label="Toggle menu">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            {open ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /> : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />}
          </svg>
        </button>
      </div>
      {open && (
        <div className="md:hidden px-4 py-4 border-t border-gray-200 dark:border-gray-800 flex flex-col gap-3">
          <a href="#features" className="text-sm text-gray-600">Features</a>
          <a href="#pricing" className="text-sm text-gray-600">Pricing</a>
          <a href="#" className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg text-center">Get Started</a>
        </div>
      )}
    </nav>
  );
}

function Hero() {
  return (
    <section className="pt-32 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 text-sm text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950 rounded-full mb-6">
          <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse" /> Now in public beta
        </div>
        <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-tight">
          The fastest way to
          <span className="bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent"> ship products</span>
        </h1>
        <p className="mt-6 text-lg sm:text-xl text-gray-600 dark:text-gray-400 max-w-2xl mx-auto leading-relaxed">
          Acme gives your team deployment, monitoring, and scaling in one platform — so you can focus on building features, not managing infrastructure.
        </p>
        <div className="mt-10 flex flex-col sm:flex-row justify-center gap-4">
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 shadow-lg shadow-blue-600/25 transition-all">Start for free</a>
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">View demo</a>
        </div>
        <p className="mt-4 text-xs text-gray-500">No credit card required. Free tier available forever.</p>
      </div>
    </section>
  );
}

function LogoCloud() {
  const logos = ["Vercel", "Stripe", "Linear", "Notion", "Figma"];
  return (
    <section className="py-12 px-4 sm:px-6 lg:px-8 border-y border-gray-200 dark:border-gray-800">
      <div className="max-w-5xl mx-auto text-center">
        <p className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-6">Trusted by teams at</p>
        <div className="flex flex-wrap justify-center gap-8 sm:gap-12">
          {logos.map((l) => (
            <span key={l} className="text-lg font-semibold text-gray-400 dark:text-gray-600">{l}</span>
          ))}
        </div>
      </div>
    </section>
  );
}

function Features() {
  const features = [
    { icon: "\u26A1", title: "Instant Deploys", desc: "Push to git and your app is live in under 10 seconds. Zero-config CI/CD built in." },
    { icon: "\uD83D\uDD12", title: "Enterprise Security", desc: "SOC 2 Type II, SSO/SAML, audit logs, and encrypted secrets management included." },
    { icon: "\uD83D\uDCC8", title: "Auto Scaling", desc: "Handle traffic spikes automatically. Scale to zero when idle — pay only for usage." },
    { icon: "\uD83C\uDF10", title: "Edge Network", desc: "Deploy to 200+ global edge locations. Sub-50ms latency for every user." },
    { icon: "\uD83D\uDEE0\uFE0F", title: "Developer Tools", desc: "CLI, preview deployments, instant rollbacks, real-time logs, and built-in analytics." },
    { icon: "\uD83E\uDD1D", title: "Integrations", desc: "GitHub, GitLab, Slack, PagerDuty, Datadog — connect your existing stack in minutes." },
  ];

  return (
    <section id="features" className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">Everything you need to ship</h2>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-400">One platform to build, deploy, and scale — no DevOps required.</p>
        </div>
        <div className="mt-16 grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {features.map((f) => (
            <div key={f.title} className="p-6 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:shadow-md transition-shadow">
              <span className="text-3xl">{f.icon}</span>
              <h3 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">{f.title}</h3>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  const [annual, setAnnual] = useState(true);
  const plans = [
    { name: "Hobby", price: 0, desc: "For side projects", features: ["1 project", "1 GB bandwidth", "Community support"], cta: "Get started", pop: false },
    { name: "Pro", price: annual ? 29 : 39, desc: "For growing teams", features: ["Unlimited projects", "100 GB bandwidth", "Priority support", "Custom domains", "Analytics"], cta: "Start free trial", pop: true },
    { name: "Enterprise", price: null, desc: "For large orgs", features: ["Everything in Pro", "Unlimited bandwidth", "SSO/SAML", "SLA", "Dedicated CSM"], cta: "Contact sales", pop: false },
  ];

  return (
    <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto text-center">
        <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">Simple pricing</h2>
        <p className="mt-4 text-lg text-gray-600 dark:text-gray-400">Start free, upgrade as you grow.</p>
        <div className="mt-8 inline-flex items-center gap-3 bg-gray-100 dark:bg-gray-800 rounded-full p-1">
          <button onClick={() => setAnnual(false)} className={cn("px-4 py-2 text-sm font-medium rounded-full transition-colors", !annual ? "bg-white dark:bg-gray-700 shadow text-gray-900 dark:text-white" : "text-gray-500")}>Monthly</button>
          <button onClick={() => setAnnual(true)} className={cn("px-4 py-2 text-sm font-medium rounded-full transition-colors", annual ? "bg-white dark:bg-gray-700 shadow text-gray-900 dark:text-white" : "text-gray-500")}>Annual <span className="text-green-600 text-xs ml-1">-25%</span></button>
        </div>
        <div className="mt-12 grid md:grid-cols-3 gap-8 max-w-5xl mx-auto text-left">
          {plans.map((p) => (
            <div key={p.name} className={cn("rounded-2xl p-8 flex flex-col", p.pop ? "bg-blue-600 text-white ring-2 ring-blue-600 shadow-xl" : "bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700")}>
              <h3 className={cn("text-lg font-semibold", !p.pop && "text-gray-900 dark:text-white")}>{p.name}</h3>
              <p className={cn("text-sm mt-1", p.pop ? "text-blue-100" : "text-gray-500")}>{p.desc}</p>
              <div className="mt-6">{p.price !== null ? <><span className="text-4xl font-bold">${p.price}</span><span className={cn("text-sm ml-1", p.pop ? "text-blue-200" : "text-gray-500")}>/mo</span></> : <span className="text-4xl font-bold">Custom</span>}</div>
              <ul className="mt-8 space-y-3 flex-1">{p.features.map((f) => <li key={f} className="flex items-center gap-2 text-sm"><svg className={cn("w-4 h-4", p.pop ? "text-blue-200" : "text-green-500")} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg><span className={!p.pop ? "text-gray-700 dark:text-gray-300" : undefined}>{f}</span></li>)}</ul>
              <a href="#" className={cn("mt-8 block text-center px-6 py-3 text-sm font-semibold rounded-lg transition-colors", p.pop ? "bg-white text-blue-600 hover:bg-blue-50" : "bg-blue-600 text-white hover:bg-blue-700")}>{p.cta}</a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Testimonials() {
  const items = [
    { quote: "We cut deploy time from 20 minutes to 8 seconds. Our engineers actually enjoy shipping now.", name: "Sarah Chen", role: "CTO, Flowbase", initials: "SC" },
    { quote: "The auto-scaling handled our Product Hunt launch without breaking a sweat. Zero config needed.", name: "Marcus Rivera", role: "Founder, Stackly", initials: "MR" },
    { quote: "Best developer experience we've ever used. Preview deployments changed how we do code review.", name: "Emily Zhang", role: "VP Eng, Pixelcraft", initials: "EZ" },
  ];
  return (
    <section id="testimonials" className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto">
        <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white text-center">Loved by developers</h2>
        <div className="mt-12 grid md:grid-cols-3 gap-8">
          {items.map((t) => (
            <div key={t.name} className="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
              <p className="text-gray-700 dark:text-gray-300 leading-relaxed">"{t.quote}"</p>
              <div className="mt-6 flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-sm font-semibold text-blue-600 dark:text-blue-400">{t.initials}</div>
                <div><p className="text-sm font-semibold text-gray-900 dark:text-white">{t.name}</p><p className="text-xs text-gray-500">{t.role}</p></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto text-center bg-gradient-to-r from-blue-600 to-indigo-700 rounded-2xl px-8 py-16 sm:px-16">
        <h2 className="text-3xl sm:text-4xl font-bold text-white">Ready to ship faster?</h2>
        <p className="mt-4 text-lg text-blue-100">Join 10,000+ teams already on Acme.</p>
        <div className="mt-8 flex flex-col sm:flex-row justify-center gap-4">
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-blue-700 bg-white rounded-lg hover:bg-blue-50 shadow-lg transition-all">Start for free</a>
          <a href="#" className="px-8 py-3.5 text-base font-semibold text-white border border-white/30 rounded-lg hover:bg-white/10 transition-colors">Talk to sales</a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="py-12 px-4 sm:px-6 lg:px-8 bg-gray-900 text-gray-400">
      <div className="max-w-7xl mx-auto grid sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <span className="text-white font-bold text-lg">Acme</span>
          <p className="mt-4 text-sm leading-relaxed">The modern deployment platform for engineering teams.</p>
        </div>
        {[
          { title: "Product", links: ["Features", "Pricing", "Changelog", "Docs"] },
          { title: "Company", links: ["About", "Blog", "Careers", "Contact"] },
          { title: "Legal", links: ["Privacy", "Terms", "Security"] },
        ].map((col) => (
          <div key={col.title}>
            <h4 className="text-white font-semibold text-sm mb-4">{col.title}</h4>
            <ul className="space-y-2 text-sm">{col.links.map((l) => <li key={l}><a href="#" className="hover:text-white transition-colors">{l}</a></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="max-w-7xl mx-auto mt-12 pt-8 border-t border-gray-800 text-sm text-center">&copy; {new Date().getFullYear()} Acme Inc. All rights reserved.</div>
    </footer>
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
- `X is not defined` → Ensure all section components (Navbar, Hero, etc.) are defined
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
   - Does the full page render (navbar through footer)?
   - Are Tailwind styles applied (gradients, spacing, colors — not unstyled HTML)?
   - Does the mobile hamburger menu work?
   - Does the pricing monthly/annual toggle switch values?
   - Are section backgrounds alternating (white / gray)?
   - Is the hero text large and prominent?
5. **Scroll the entire page** to verify all sections render
6. If using BrowserMCP, use the browser tools to navigate and screenshot

### Step 4 — Fix Any Issues Found
If the page shows:
- **Blank white screen** → Check browser console. Usually a runtime error (undefined component, bad import)
- **Unstyled HTML** → Tailwind not loaded. Check `index.css` has `@import "tailwindcss"` and `vite.config.ts` has `@tailwindcss/vite`
- **Missing sections** → A section component is undefined or not imported
- **Pricing toggle doesn't work** → Check `useState` wiring, ensure price values change
- **Console errors** → Fix the root cause, don't suppress

**After fixing, refresh the browser and re-verify. Repeat until the page renders correctly with zero console errors.**

### Step 5 — Cleanup
```bash
# Kill the dev server when done
kill %1 2>/dev/null || true
```

---

## Quality Checklist

Before delivering the landing page:

- [ ] All sections have alternating backgrounds (white/gray-50) for visual rhythm
- [ ] Hero text is `text-4xl` minimum, with `sm:` and `lg:` scale-ups
- [ ] Fixed navbar has `backdrop-blur-md` and mobile hamburger menu
- [ ] Hero has `pt-32` to clear the fixed navbar
- [ ] Pricing includes monthly/annual toggle with `useState`
- [ ] All interactive elements have hover/focus transitions
- [ ] Mobile responsive — stacks vertically on small screens
- [ ] Dark mode support with `dark:` variants
- [ ] Realistic copy — no Lorem ipsum
- [ ] CTA buttons have clear hierarchy (primary + secondary)
- [ ] Footer has reasonable link structure (3-4 columns)
- [ ] Single self-contained file with `cn()` utility
